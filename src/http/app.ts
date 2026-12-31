import { copyFileSync, createReadStream, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { basename, dirname, extname as pathExtname, resolve as resolvePath, sep } from "node:path";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize } from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { WebSocketServer } from "ws";
import { createIdleCallStatus } from "../line/call-manager.js";
import { MAX_VIDEO_BYTES, extractVideoMetaAndThumbnail } from "../media/video.js";
import type { AccountManager } from "../accounts/manager.js";
import type { AppConfig } from "../config.js";
import { AuthService, applySecurityHeaders } from "../auth.js";
import { DEFAULT_ACCOUNT_ID, type ArchiveDb, type MessageRecord } from "../db.js";
import type { LineRuntime } from "../line/types.js";
import { logError } from "../log.js";
import { convertUploadToJpeg } from "../media/pipeline.js";
import { createMcpServer } from "../mcp/server.js";
import { createReadOnlyMcpServer } from "../mcp/readonly.js";
import { DownloadError, downloadMediaToDisk, type DownloadMediaInput } from "../media/download.js";
import { appPage, loginPage, statusPage } from "./html.js";
import { parseMultipart, type UploadedFile } from "./multipart.js";
import { MAX_FILE_BYTES, safeAttachmentName, parseMentionRanges } from "../line/session.js";
import { mkdirSync, writeFileSync } from "node:fs";
import type { MentionInput } from "../line/types.js";

const MAX_BODY = 12 * 1024 * 1024;
const LOCAL_KEEP_MEMO_ID = "local-keep-memo";

export interface AppContext {
  config: AppConfig;
  db: ArchiveDb;
  auth: AuthService;
  line: LineRuntime;
  accounts?: AccountManager;
  /** Test hook: replaces `/usr/bin/open` so tests never open Finder. */
  revealInFinder?: (args: string[]) => Promise<void>;
  downloadsDir?: string;
}

function resolveAccount(
  ctx: AppContext,
  requestedAccountId?: string | null,
): { accountId: string; runtime: LineRuntime } {
  if (ctx.accounts) {
    const accountId = ctx.accounts.resolveAccountId(requestedAccountId);
    return { accountId, runtime: ctx.accounts.getRuntime(accountId) };
  }
  return { accountId: DEFAULT_ACCOUNT_ID, runtime: ctx.line };
}

/** Account scope key for chat folders: uses LINE mid for personal-default (legacy compat) and accountId otherwise. */
function folderScope(
  ctx: AppContext,
  accountId: string,
  runtime: LineRuntime,
): { accountMid: string; accountId: string } {
  const st = runtime.getPublicStatus();
  const mid = st.mid || "";
  if (mid) ctx.db.setActiveAccountMid(mid, accountId);
  if (accountId === DEFAULT_ACCOUNT_ID) {
    return { accountMid: mid, accountId };
  }
  return { accountMid: mid || accountId, accountId };
}

export function createAppServer(ctx: AppContext) {
  const wss = new WebSocketServer({ noServer: true });
  const server = createServer((req, res) => {
    void handle(ctx, req, res).catch((error) => {
      logError("Unhandled HTTP error", error);
      if (!res.headersSent) {
        sendJson(res, 500, { error: "Internal server error" });
      } else {
        res.end();
      }
    });
  });

  server.on("upgrade", (req, socket, head) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      if (url.pathname !== "/ws/call") {
        socket.destroy();
        return;
      }
      if (!ctx.config.localNoAuth && !ctx.auth.isAuthenticated(req)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }
      const { runtime } = resolveAccount(ctx, url.searchParams.get("account"));
      wss.handleUpgrade(req, socket, head, (ws) => {
        const unsubStatus = runtime.onCallStatusChange
          ? runtime.onCallStatusChange((status) => {
              if (ws.readyState === ws.OPEN) {
                ws.send(JSON.stringify({ type: "status", status }));
              }
            })
          : null;
        const unsubSpeaker = runtime.subscribeCallSpeakerPcm
          ? runtime.subscribeCallSpeakerPcm((pcm) => {
              if (ws.readyState === ws.OPEN) {
                ws.send(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
              }
            })
          : null;

        if (runtime.getCallStatus && ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({ type: "status", status: runtime.getCallStatus() }));
        }

        ws.on("message", (data, isBinary) => {
          if (isBinary && runtime.pushCallMicPcm) {
            const buf = Buffer.isBuffer(data)
              ? data
              : Array.isArray(data)
                ? Buffer.concat(data)
                : Buffer.from(data as ArrayBuffer);
            const usable = buf.byteLength - (buf.byteLength % 2);
            if (usable >= 2) {
              const aligned = buf.byteOffset % 2 === 0 ? buf : Buffer.from(buf);
              const pcm = new Int16Array(aligned.buffer, aligned.byteOffset, usable / 2);
              runtime.pushCallMicPcm(pcm);
            }
          }
        });

        ws.on("close", () => {
          if (unsubStatus) unsubStatus();
          if (unsubSpeaker) unsubSpeaker();
        });
      });
    } catch {
      socket.destroy();
    }
  });

  server.on("close", () => {
    wss.close();
  });

  return server;
}

async function handle(ctx: AppContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  applySecurityHeaders(res);
  const url = new URL(req.url || "/", "http://localhost");
  const path = url.pathname;
  let method = (req.method || "GET").toUpperCase();
  if (method === "HEAD" && path !== "/mcp") {
    method = "GET";
    const end = res.end.bind(res);
    (res as unknown as { end: (...args: unknown[]) => ServerResponse }).end = () => end();
  }

  if (path === "/healthz") {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (path.startsWith("/assets/")) {
    serveStatic(ctx, req, res, path.slice("/assets/".length));
    return;
  }

  // LINE OA Webhook (bypasses web cookie auth; ALWAYS verifies HMAC-SHA256 X-Line-Signature)
  const webhookMatch = /^\/webhook\/line-oa\/([^/]+)$/.exec(path);
  if (webhookMatch && method === "POST") {
    const accountId = decodeURIComponent(webhookMatch[1]);
    const oa = ctx.accounts ? ctx.accounts.getOaRuntime(accountId) : null;
    if (!oa) {
      sendJson(res, 404, { error: "LINE OA account not found" });
      return;
    }
    const rawBody = await readBody(req);
    const sig = String(req.headers["x-line-signature"] || "");
    if (!oa.verifySignature(rawBody, sig)) {
      sendJson(res, 401, { error: "Invalid signature" });
      return;
    }
    let payload: unknown = {};
    try {
      payload = rawBody.length ? JSON.parse(rawBody.toString("utf8")) : {};
    } catch {
      sendJson(res, 400, { error: "Invalid JSON payload" });
      return;
    }
    try {
      await oa.handleWebhookPayload(payload);
    } catch (error) {
      logError("Webhook payload processing error", error);
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  // Signed temporary public media route for LINE OA outgoing images
  const publicMediaMatch = /^\/public-media\/([A-Za-z0-9_-]{16,128})$/.exec(path);
  if (publicMediaMatch && method === "GET") {
    const token = publicMediaMatch[1];
    const entry = ctx.accounts ? ctx.accounts.getPublicMedia(token) : null;
    if (!entry || !existsSync(entry.path)) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    const stat = statSync(entry.path);
    res.statusCode = 200;
    res.setHeader("Content-Type", entry.mime || "image/jpeg");
    res.setHeader("Content-Length", String(stat.size));
    res.setHeader("Cache-Control", "public, max-age=300");
    createReadStream(entry.path).pipe(res);
    return;
  }

  if (path === "/mcp") {
    if (ctx.config.mcpEnabled === false) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    await handleMcp(ctx, req, res);
    return;
  }

  if (path === "/login" && method === "GET") {
    if (ctx.config.localNoAuth || ctx.auth.isAuthenticated(req)) {
      redirect(res, "/");
      return;
    }
    sendHtml(res, 200, loginPage());
    return;
  }

  if (path === "/login" && method === "POST") {
    const body = await readBody(req);
    const params = new URLSearchParams(body.toString("utf8"));
    const result = ctx.auth.login(params.get("password") || "", ctx.auth.clientIp(req));
    if (!result.ok) {
      sendHtml(res, result.status, loginPage(result.error));
      return;
    }
    res.statusCode = 302;
    res.setHeader("Set-Cookie", result.cookie);
    res.setHeader("Location", "/");
    res.end();
    return;
  }

  if (path === "/logout" && method === "POST") {
    res.statusCode = 302;
    res.setHeader("Set-Cookie", ctx.auth.logout(req));
    res.setHeader("Location", ctx.config.localNoAuth ? "/" : "/login");
    res.end();
    return;
  }

  if (!ctx.auth.isAuthenticated(req)) {
    if (path.startsWith("/api/")) {
      sendJson(res, 401, { error: "Authentication required" });
      return;
    }
    redirect(res, "/login");
    return;
  }

  if (path === "/" && method === "GET") {
    sendHtml(res, 200, appPage());
    return;
  }

  if (path === "/status" && method === "GET") {
    sendHtml(res, 200, statusPage());
    return;
  }

  // --- Accounts API ---
  if (path === "/api/accounts" && method === "GET") {
    if (ctx.accounts) {
      sendJson(res, 200, {
        accounts: ctx.accounts.listAccounts(),
        publicBaseUrl: ctx.config.publicBaseUrl || "",
      });
      return;
    }
    const st = ctx.line.getPublicStatus();
    sendJson(res, 200, {
      accounts: [
        {
          id: DEFAULT_ACCOUNT_ID,
          kind: "personal",
          displayName: st.displayName || "LINE ส่วนตัว",
          lineMid: st.mid || "",
          state: st.state,
          detail: st.detail,
          unreadTotal: ctx.db.getUnreadTotal(DEFAULT_ACCOUNT_ID),
          webhookPath: null,
          webhookUrl: null,
          avatarUrl: st.mid ? `/api/avatar/${encodeURIComponent(st.mid)}` : null,
          isDefault: true,
        },
      ],
      publicBaseUrl: ctx.config.publicBaseUrl || "",
    });
    return;
  }

  if (path === "/api/accounts/personal" && method === "POST") {
    if (!ctx.accounts) {
      sendJson(res, 501, { error: "Multi-account manager is not enabled" });
      return;
    }
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as {
      displayName?: string;
    };
    const account = await ctx.accounts.addPersonalAccount(body.displayName || "");
    sendJson(res, 201, { account });
    return;
  }

  if (path === "/api/accounts/oa" && method === "POST") {
    if (!ctx.accounts) {
      sendJson(res, 501, { error: "Multi-account manager is not enabled" });
      return;
    }
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as {
      displayName?: string;
      name?: string;
      channelAccessToken?: string;
      channelSecret?: string;
    };
    try {
      const account = await ctx.accounts.addOaAccount({
        name: body.displayName || body.name || "",
        channelAccessToken: String(body.channelAccessToken || ""),
        channelSecret: String(body.channelSecret || ""),
      });
      sendJson(res, 201, { account });
    } catch (error) {
      const message = error instanceof Error ? error.message : "เชื่อมต่อ LINE OA ไม่สำเร็จ";
      sendJson(res, 400, { error: message });
    }
    return;
  }

  const accountQrMatch = /^\/api\/accounts\/([^/]+)\/qr\/start$/.exec(path);
  if (accountQrMatch && method === "POST") {
    const id = decodeURIComponent(accountQrMatch[1]);
    const rt = ctx.accounts ? ctx.accounts.getRuntimeExact(id) : id === DEFAULT_ACCOUNT_ID ? ctx.line : null;
    if (!rt) {
      sendJson(res, 404, { error: "Account not found" });
      return;
    }
    await rt.startQrLogin();
    sendJson(res, 200, rt.getPublicStatus());
    return;
  }

  const accountEmailMatch = /^\/api\/accounts\/([^/]+)\/login\/email$/.exec(path);
  if ((accountEmailMatch && method === "POST") || (path === "/api/line/login/email" && method === "POST")) {
    const id = accountEmailMatch
      ? decodeURIComponent(accountEmailMatch[1])
      : resolveAccount(ctx, url.searchParams.get("accountId")).accountId;
    const rt = ctx.accounts ? ctx.accounts.getRuntimeExact(id) : id === DEFAULT_ACCOUNT_ID ? ctx.line : null;
    if (!rt) {
      sendJson(res, 404, { error: "Account not found" });
      return;
    }
    let body: { email?: unknown; password?: unknown } = {};
    try {
      body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as { email?: unknown; password?: unknown };
    } catch {
      sendJson(res, 400, { error: "ข้อมูลไม่ถูกต้อง" });
      return;
    }
    const email = typeof body.email === "string" ? body.email.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    body.password = "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password) {
      sendJson(res, 400, { error: "กรุณากรอกอีเมลและรหัสผ่านให้ถูกต้อง" });
      return;
    }
    if (!rt.startEmailLogin) {
      sendJson(res, 400, { error: "บัญชีนี้เข้าสู่ระบบด้วยอีเมลไม่ได้" });
      return;
    }
    if (rt.getPublicStatus().state === "ready") {
      sendJson(res, 400, { error: "บัญชีนี้เข้าสู่ระบบแล้ว" });
      return;
    }
    try {
      await rt.startEmailLogin(email, password);
    } catch (error) {
      sendJson(res, 409, { error: error instanceof Error ? error.message : "เริ่มเข้าสู่ระบบไม่สำเร็จ" });
      return;
    }
    sendJson(res, 200, rt.getPublicStatus());
    return;
  }

  const accountCancelMatch = /^\/api\/accounts\/([^/]+)\/login\/cancel$/.exec(path);
  if (accountCancelMatch && method === "POST") {
    const id = decodeURIComponent(accountCancelMatch[1]);
    if (!ctx.accounts) {
      if (id === DEFAULT_ACCOUNT_ID && ctx.line.cancelLogin) await ctx.line.cancelLogin();
      sendJson(res, 200, { ok: true, deleted: false, switchTo: DEFAULT_ACCOUNT_ID, status: ctx.line.getPublicStatus() });
      return;
    }
    const rt = ctx.accounts.getRuntimeExact(id);
    const record = ctx.db.getAccount(id);
    if (!rt || !record) {
      sendJson(res, 404, { error: "Account not found" });
      return;
    }
    if (rt.cancelLogin) await rt.cancelLogin();
    const accounts = ctx.accounts.listAccounts();
    const neverLoggedIn = record.kind === "personal" && !record.lineMid && rt.getPublicStatus().state !== "ready" && !rt.getPublicStatus().mid;
    const others = accounts.filter((a) => a.id !== id);
    let deleted = false;
    if (neverLoggedIn && others.length > 0) {
      await ctx.accounts.removeAccount(id);
      deleted = true;
    }
    const remaining = ctx.accounts.listAccounts();
    const ready = remaining.find((a) => a.state === "ready");
    const switchTo = deleted ? (ready ? ready.id : remaining[0] ? remaining[0].id : null) : id;
    sendJson(res, 200, { ok: true, deleted, switchTo, accounts: remaining });
    return;
  }

  const accountAvatarMatch = /^\/api\/accounts\/([^/]+)\/avatar$/.exec(path);
  if (accountAvatarMatch && method === "GET") {
    const id = decodeURIComponent(accountAvatarMatch[1]);
    const rt = ctx.accounts ? ctx.accounts.getRuntimeExact(id) : id === DEFAULT_ACCOUNT_ID ? ctx.line : null;
    if (!rt) {
      sendJson(res, 404, { error: "Account not found" });
      return;
    }
    const st = rt.getPublicStatus();
    const lookupKey = st.mid || id;
    const avatar = (await rt.ensureAvatar(lookupKey)) || (lookupKey !== id ? await rt.ensureAvatar(id) : null);
    if (!avatar || !existsSync(avatar.path)) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.end(JSON.stringify({ error: "No profile picture" }));
      return;
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", avatar.mime || "image/jpeg");
    res.setHeader("Content-Length", String(statSync(avatar.path).size));
    res.setHeader("Cache-Control", "private, max-age=86400");
    createReadStream(avatar.path).pipe(res);
    return;
  }

  const accountDeleteMatch = /^\/api\/accounts\/([^/]+)$/.exec(path);
  if (accountDeleteMatch && method === "DELETE") {
    if (!ctx.accounts) {
      sendJson(res, 501, { error: "Multi-account manager is not enabled" });
      return;
    }
    const id = decodeURIComponent(accountDeleteMatch[1]);
    const deleted = await ctx.accounts.removeAccount(id);
    if (!deleted) {
      sendJson(res, 404, { error: "Account not found" });
      return;
    }
    sendJson(res, 200, { ok: true, accounts: ctx.accounts.listAccounts() });
    return;
  }

  // --- Account-scoped endpoints ---
  const requestedAccountId = url.searchParams.get("accountId");
  const { accountId, runtime } = resolveAccount(ctx, requestedAccountId);

  if (path === "/api/status" && method === "GET") {
    sendJson(res, 200, runtime.getPublicStatus());
    return;
  }

  if ((path === "/api/line/login" || path === "/api/line/login/qr") && method === "POST") {
    await runtime.startQrLogin();
    sendJson(res, 200, runtime.getPublicStatus());
    return;
  }

  if (path === "/api/chats" && method === "GET") {
    const forceRefresh = url.searchParams.get("refresh") === "1";
    if (runtime.getPublicStatus().state === "ready") {
      if (forceRefresh) {
        try {
          await runtime.syncChats(true);
        } catch (error) {
          logError("Chat sync failed", error);
        }
      } else {
        void runtime.syncChats(false).catch((error) => {
          logError("Background chat sync failed", error);
        });
      }
    }
    sendJson(res, 200, { chats: ctx.db.listChats(url.searchParams.get("q") || "", accountId) });
    return;
  }

  if (path === "/api/chats/mark-all-read" && method === "POST") {
    const updated = ctx.db.markAllChatsRead(accountId);
    sendJson(res, 200, { ok: true, updated });
    return;
  }

  if (path === "/api/folders" && method === "GET") {
    const scope = folderScope(ctx, accountId, runtime);
    sendJson(res, 200, {
      folders: ctx.db.listFolders(scope.accountMid, scope.accountId),
      accountMid: scope.accountMid,
      accountId: scope.accountId,
    });
    return;
  }

  if (path === "/api/folders" && method === "POST") {
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as {
      name?: string;
      chatIds?: string[];
    };
    const name = String(body.name || "").trim();
    if (!name) {
      sendJson(res, 400, { error: "Folder name is required" });
      return;
    }
    const chatIds = Array.isArray(body.chatIds) ? body.chatIds.map(String) : [];
    const scope = folderScope(ctx, accountId, runtime);
    const folder = ctx.db.createFolder(name, chatIds, scope.accountMid, scope.accountId);
    sendJson(res, 201, { folder });
    return;
  }

  const folderMatch = /^\/api\/folders\/([^/]+)$/.exec(path);
  if (folderMatch && method === "PUT") {
    const id = decodeURIComponent(folderMatch[1]);
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as {
      name?: string;
      chatIds?: string[];
    };
    const name = String(body.name || "").trim();
    if (!name) {
      sendJson(res, 400, { error: "Folder name is required" });
      return;
    }
    const chatIds = Array.isArray(body.chatIds) ? body.chatIds.map(String) : [];
    const scope = folderScope(ctx, accountId, runtime);
    const folder = ctx.db.updateFolder(id, name, chatIds, scope.accountMid, scope.accountId);
    if (!folder) {
      sendJson(res, 404, { error: "Folder not found" });
      return;
    }
    sendJson(res, 200, { folder });
    return;
  }

  if (folderMatch && method === "DELETE") {
    const id = decodeURIComponent(folderMatch[1]);
    const scope = folderScope(ctx, accountId, runtime);
    const deleted = ctx.db.deleteFolder(id, scope.accountMid, scope.accountId);
    if (!deleted) {
      sendJson(res, 404, { error: "Folder not found" });
      return;
    }
    sendJson(res, 200, { ok: true });
    return;
  }

  const messagesMatch = /^\/api\/chats\/([^/]+)\/messages$/.exec(path);
  if (messagesMatch && method === "GET") {
    const chatId = decodeURIComponent(messagesMatch[1]);
    const forceRefresh = url.searchParams.get("refresh") === "1";
    const before = url.searchParams.get("before");
    if (url.searchParams.get("markRead") === "1") {
      if (chatId !== LOCAL_KEEP_MEMO_ID && runtime.markChatRead && runtime.getPublicStatus().state === "ready") {
        runtime.markChatRead(chatId);
      } else {
        ctx.db.markChatRead(chatId, accountId);
      }
    }
    if (
      chatId !== LOCAL_KEEP_MEMO_ID &&
      runtime.getPublicStatus().state === "ready" &&
      !before
    ) {
      if (forceRefresh) {
        try {
          await runtime.fetchChatMessages(chatId, 50, true);
        } catch (error) {
          logError("Message fetch failed", error);
        }
      } else {
        void runtime.fetchChatMessages(chatId, 50, false).catch((error) => {
          logError("Background message fetch failed", error);
        });
      }
    }
    if (
      chatId !== LOCAL_KEEP_MEMO_ID &&
      runtime.refreshReadReceipts &&
      runtime.getPublicStatus().state === "ready"
    ) {
      // Best-effort, bounded wait so read receipts (อ่านแล้ว) show up without slowing the UI much.
      await Promise.race([
        runtime.refreshReadReceipts(chatId).catch((error) => logError("Read receipt refresh failed", error)),
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    }
    const listed = ctx.db
      .listMessages(chatId, 80, before ? Number(before) : undefined, accountId)
      .map(withMentions)
      .map(withSticker);
    const reactionMap = ctx.db.getReactionsForMessages(
      listed.map((m) => m.id),
      runtime.getPublicStatus().mid || "u-self",
      accountId,
    );
    const withReactions = listed.map((m) => (reactionMap[m.id] ? { ...m, reactions: reactionMap[m.id] } : m));
    const decorated = decorateReplies(ctx.db, withReactions, accountId);
    sendJson(res, 200, {
      chat: ctx.db.getChat(chatId, accountId),
      messages: annotateDownloaded(
        ctx,
        runtime.annotateReadCounts ? runtime.annotateReadCounts(chatId, decorated) : decorated,
        accountId,
      ),
    });
    return;
  }

  if (messagesMatch && method === "POST") {
    const chatId = decodeURIComponent(messagesMatch[1]);
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as {
      text?: string;
      mentions?: unknown;
      replyToMessageId?: unknown;
    };
    const replyToMessageId =
      typeof body.replyToMessageId === "string" && /^\d+$/.test(body.replyToMessageId) ? body.replyToMessageId : undefined;
    const rawText = typeof body.text === "string" ? body.text : "";
    const text = rawText.trim();
    const mentions = shiftMentionsForTrim(rawText, text, body.mentions);
    if (!text) {
      sendJson(res, 400, { error: "Message text is required" });
      return;
    }
    if (chatId === LOCAL_KEEP_MEMO_ID) {
      const id = `local-${Date.now()}`;
      ctx.db.upsertMessage(
        {
          id,
          chatId: LOCAL_KEEP_MEMO_ID,
          fromId: runtime.getPublicStatus().mid || "self",
          fromName: runtime.getPublicStatus().displayName || "Me",
          isMine: true,
          contentType: "NONE",
          text,
          createdAt: Date.now(),
          mediaId: null,
        },
        {},
        accountId,
      );
      sendJson(res, 200, { id });
      return;
    }
    try {
      const sent = await runtime.sendText(chatId, text, mentions.length ? mentions : undefined, replyToMessageId);
      ctx.db.markChatRead(chatId, accountId);
      sendJson(res, 200, sent);
    } catch (error) {
      const message = error instanceof Error ? error.message : "ส่งข้อความไม่สำเร็จ";
      sendJson(res, 400, { error: message });
    }
    return;
  }


  const readMatch = /^\/api\/chats\/([^/]+)\/read$/.exec(path);
  if (readMatch && method === "POST") {
    const chatId = decodeURIComponent(readMatch[1]);
    if (chatId !== LOCAL_KEEP_MEMO_ID && runtime.markChatRead && runtime.getPublicStatus().state === "ready") {
      runtime.markChatRead(chatId);
    } else {
      ctx.db.markChatRead(chatId, accountId);
    }
    sendJson(res, 200, { ok: true });
    return;
  }


  const stickerImageMatch = /^\/api\/sticker-image\/(\d{1,20})$/.exec(path);
  if (stickerImageMatch && method === "GET") {
    const file = await stickerImagePath(ctx.config.dataDir, stickerImageMatch[1]);
    if (!file) {
      sendJson(res, 404, { error: "Sticker not found" });
      return;
    }
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "private, max-age=604800" });
    createReadStream(file).pipe(res);
    return;
  }

  if (path === "/api/stickers" && method === "GET") {
    const recent = ctx.db.listRecentStickers(accountId);
    const packs: Array<{ packageId: string; name: string; stickers: Array<{ id: string; packageId: string; version: string }> }> = [];
    if (recent.length) packs.push({ packageId: "recent", name: "ล่าสุด", stickers: recent });
    const loaded = await Promise.all(BUILTIN_STICKER_PACKS.map((p) => loadBuiltinPack(p.packageId, p.name)));
    for (const pack of loaded) if (pack.stickers.length) packs.push(pack);
    sendJson(res, 200, { packs });
    return;
  }

  const stickerSendMatch = /^\/api\/chats\/([^/]+)\/sticker$/.exec(path);
  if (stickerSendMatch && method === "POST") {
    const chatId = decodeURIComponent(stickerSendMatch[1]);
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as {
      stickerId?: unknown;
      packageId?: unknown;
      version?: unknown;
    };
    const stickerId = String(body.stickerId || "");
    const packageId = String(body.packageId || "");
    const version = body.version == null ? "1" : String(body.version);
    if (!/^\d{1,20}$/.test(stickerId) || !/^\d{1,20}$/.test(packageId) || !/^\d{1,10}$/.test(version)) {
      sendJson(res, 400, { error: "สติกเกอร์ไม่ถูกต้อง" });
      return;
    }
    if (!runtime.sendSticker) {
      sendJson(res, 400, { error: "บัญชีนี้ส่งสติกเกอร์ไม่ได้" });
      return;
    }
    try {
      const sent = await runtime.sendSticker(chatId, { id: stickerId, packageId, version });
      ctx.db.markChatRead(chatId, accountId);
      sendJson(res, 200, sent);
    } catch (error) {
      const message = error instanceof Error ? error.message : "ส่งสติกเกอร์ไม่สำเร็จ";
      sendJson(res, 400, { error: message });
    }
    return;
  }


  const reactMatch = /^\/api\/chats\/([^/]+)\/messages\/([^/]+)\/react$/.exec(path);
  if (reactMatch && method === "POST") {
    const chatId = decodeURIComponent(reactMatch[1]);
    const messageId = decodeURIComponent(reactMatch[2]);
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as { reactionType?: unknown };
    const raw = body.reactionType;
    let reactionType: string | null;
    if (raw == null || raw === "" || raw === "NONE") {
      reactionType = null;
    } else if (typeof raw === "string" && ["NICE", "LOVE", "FUN", "AMAZED", "SAD", "OMG"].includes(raw)) {
      reactionType = raw;
    } else {
      sendJson(res, 400, { error: "อีโมจิไม่ถูกต้อง" });
      return;
    }
    if (!runtime.reactToMessage) {
      sendJson(res, 400, { error: "บัญชีนี้กดอีโมจิไม่ได้" });
      return;
    }
    try {
      await runtime.reactToMessage(chatId, messageId, reactionType);
      const selfMid = runtime.getPublicStatus().mid || "u-self";
      const reactions = ctx.db.getReactionsForMessages([messageId], selfMid, accountId)[messageId] || [];
      sendJson(res, 200, { ok: true, reactions });
    } catch (error) {
      const message = error instanceof Error ? error.message : "กดอีโมจิไม่สำเร็จ";
      sendJson(res, 400, { error: message });
    }
    return;
  }


  const pinMatch = /^\/api\/chats\/([^/]+)\/pin$/.exec(path);
  if (pinMatch && method === "POST") {
    const chatId = decodeURIComponent(pinMatch[1]);
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as { pinned?: unknown };
    if (typeof body.pinned !== "boolean") {
      sendJson(res, 400, { error: "pinned must be boolean" });
      return;
    }
    ctx.db.setChatPinned(chatId, body.pinned, accountId);
    sendJson(res, 200, { ok: true, chat: ctx.db.getChat(chatId, accountId) });
    return;
  }

  const unsendMatch = /^\/api\/chats\/([^/]+)\/messages\/([^/]+)\/unsend$/.exec(path);
  if (unsendMatch && method === "POST") {
    const chatId = decodeURIComponent(unsendMatch[1]);
    const messageId = decodeURIComponent(unsendMatch[2]);
    const stored = ctx.db.getMessage(messageId, accountId);
    if (!stored || stored.chatId !== chatId) {
      sendJson(res, 404, { error: "ไม่พบข้อความนี้" });
      return;
    }
    if (!stored.isMine) {
      sendJson(res, 403, { error: "ยกเลิกได้เฉพาะข้อความที่เราส่งเอง" });
      return;
    }
    if (!canUnsendMessage(stored)) {
      sendJson(res, 400, { error: UNSEND_EXPIRED_MESSAGE });
      return;
    }
    try {
      if (runtime.unsendMessage) {
        await runtime.unsendMessage(chatId, messageId);
      } else if (chatId === LOCAL_KEEP_MEMO_ID) {
        ctx.db.markMessageUnsent(messageId, accountId);
      } else {
        sendJson(res, 400, { error: "บัญชีนี้ยกเลิกข้อความไม่ได้" });
        return;
      }
      sendJson(res, 200, { ok: true });
    } catch (error) {
      const raw = error instanceof Error ? error.message : "";
      const message = /time|expired|limit|hour|period/i.test(raw)
        ? UNSEND_EXPIRED_MESSAGE
        : "ยกเลิกข้อความไม่สำเร็จ" + (raw && /[\u0E00-\u0E7F]/.test(raw) ? ": " + raw : " LINE ปฏิเสธคำขอ กรุณาลองใหม่อีกครั้ง");
      sendJson(res, 400, { error: message });
    }
    return;
  }

  if (path === "/api/search" && method === "GET") {
    const q = (url.searchParams.get("q") || "").trim();
    const chatId = url.searchParams.get("chatId") || undefined;
    if (!q) {
      sendJson(res, 200, { results: [] });
      return;
    }
    const rows = ctx.db.searchMessagesScoped(q, chatId, 50, accountId);
    sendJson(res, 200, {
      results: rows.map((m) => ({
        messageId: m.id,
        chatId: m.chatId,
        chatName: m.chatName || m.chatId,
        senderName: m.isMine ? "คุณ" : m.fromName || "",
        text: m.contentType === "FILE" && m.fileName ? m.fileName : m.text,
        type: m.contentType,
        createdAt: m.createdAt,
        mediaId: m.mediaId ?? null,
        contentType: m.contentType,
        fileName: m.fileName ?? null,
      })),
    });
    return;
  }

  const unreadMatch = /^\/api\/chats\/([^/]+)\/unread$/.exec(path);
  if (unreadMatch && method === "POST") {
    const chatId = decodeURIComponent(unreadMatch[1]);
    ctx.db.markChatUnread(chatId, accountId);
    sendJson(res, 200, { ok: true, chat: ctx.db.getChat(chatId, accountId) });
    return;
  }

  const membersMatch = /^\/api\/chats\/([^/]+)\/members$/.exec(path);
  if (membersMatch && method === "GET") {
    const chatId = decodeURIComponent(membersMatch[1]);
    if (
      chatId === LOCAL_KEEP_MEMO_ID ||
      (!chatId.startsWith("c") && !chatId.startsWith("r")) ||
      !runtime.listChatMembers
    ) {
      sendJson(res, 200, { members: [] });
      return;
    }
    if (runtime.getPublicStatus().state !== "ready") {
      sendJson(res, 503, { error: "กรุณาเข้าสู่ระบบ LINE ก่อน" });
      return;
    }
    try {
      const result = await runtime.listChatMembers(chatId);
      sendJson(res, 200, result);
    } catch (error) {
      logError("Failed to list chat members", error);
      sendJson(res, 502, { error: "โหลดรายชื่อสมาชิกไม่สำเร็จ" });
    }
    return;
  }

  const notesMatch = /^\/api\/chats\/([^/]+)\/notes$/.exec(path);
  if (notesMatch && method === "GET") {
    const chatId = decodeURIComponent(notesMatch[1]);
    if (chatId === LOCAL_KEEP_MEMO_ID) {
      sendJson(res, 200, { notes: [], notice: "Keep Memo (ในเครื่อง) ไม่มีโน้ต" });
      return;
    }
    if (runtime.getPublicStatus().state !== "ready") {
      sendJson(res, 503, { error: "กรุณาเข้าสู่ระบบ LINE ก่อนดูโน้ต" });
      return;
    }
    try {
      const result = await runtime.listChatNotes(chatId);
      sendJson(res, 200, result);
    } catch (error) {
      logError("Failed to list chat notes", error);
      const message = error instanceof Error ? error.message : "โหลดโน้ตไม่สำเร็จ";
      sendJson(res, 502, { error: message });
    }
    return;
  }

  const albumPhotosMatch = /^\/api\/chats\/([^/]+)\/albums\/([^/]+)$/.exec(path);
  if (albumPhotosMatch && method === "GET") {
    const chatId = decodeURIComponent(albumPhotosMatch[1]);
    const albumId = decodeURIComponent(albumPhotosMatch[2]);
    if (chatId === LOCAL_KEEP_MEMO_ID) {
      sendJson(res, 200, { albumId, chatId, photos: [], notice: "Keep Memo (ในเครื่อง) ไม่มีอัลบั้มรูป" });
      return;
    }
    if (runtime.getPublicStatus().state !== "ready") {
      sendJson(res, 503, { error: "กรุณาเข้าสู่ระบบ LINE ก่อนดูอัลบั้มรูป" });
      return;
    }
    try {
      const result = await runtime.listAlbumPhotos(chatId, albumId);
      sendJson(res, 200, result);
    } catch (error) {
      logError("Failed to list album photos", error);
      const message = error instanceof Error ? error.message : "โหลดรูปในอัลบั้มไม่สำเร็จ";
      sendJson(res, 502, { error: message });
    }
    return;
  }

  const albumsMatch = /^\/api\/chats\/([^/]+)\/albums$/.exec(path);
  if (albumsMatch && method === "GET") {
    const chatId = decodeURIComponent(albumsMatch[1]);
    if (chatId === LOCAL_KEEP_MEMO_ID) {
      sendJson(res, 200, { albums: [], notice: "Keep Memo (ในเครื่อง) ไม่มีอัลบั้มรูป" });
      return;
    }
    if (runtime.getPublicStatus().state !== "ready") {
      sendJson(res, 503, { error: "กรุณาเข้าสู่ระบบ LINE ก่อนดูอัลบั้มรูป" });
      return;
    }
    try {
      const result = await runtime.listChatAlbums(chatId);
      sendJson(res, 200, result);
    } catch (error) {
      logError("Failed to list chat albums", error);
      const message = error instanceof Error ? error.message : "โหลดอัลบั้มรูปไม่สำเร็จ";
      sendJson(res, 502, { error: message });
    }
    return;
  }

  const noteMediaMatch = /^\/api\/note-media\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(path);
  if (noteMediaMatch && method === "GET") {
    const serviceName = decodeURIComponent(noteMediaMatch[1]);
    const obsNamespace = decodeURIComponent(noteMediaMatch[2]);
    const oid = decodeURIComponent(noteMediaMatch[3]);
    const isDownload = url.searchParams.get("download") === "1";
    const etag = `"nm-${serviceName}-${obsNamespace}-${oid}"`;
    if (!isDownload && req.headers["if-none-match"] === etag) {
      res.statusCode = 304;
      res.setHeader("ETag", etag);
      res.setHeader("Cache-Control", "private, max-age=86400");
      res.end();
      return;
    }
    try {
      const media = await runtime.ensureNoteMedia({ serviceName, obsNamespace, oid });
      if (!existsSync(media.path)) {
        sendJson(res, 404, { error: "Note media not found" });
        return;
      }
      const stat = statSync(media.path);
      const detectedMime = detectMediaMime(media.mime, media.path);
      res.statusCode = 200;
      res.setHeader("Content-Type", detectedMime);
      res.setHeader("Content-Length", String(stat.size));
      res.setHeader("ETag", etag);
      res.setHeader("Cache-Control", "private, max-age=86400");
      if (isDownload) {
        const safeId = oid.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || "note";
        const ext = extForMime(detectedMime, media.path);
        res.setHeader("Content-Disposition", `attachment; filename="line-note-${safeId}.${ext}"`);
      }
      createReadStream(media.path).pipe(res);
    } catch (error) {
      logError("Failed to fetch note media", error);
      sendJson(res, 404, { error: "Note media not found" });
    }
    return;
  }

  const albumMediaMatch = /^\/api\/album-media\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(path);
  if (albumMediaMatch && method === "GET") {
    const chatId = decodeURIComponent(albumMediaMatch[1]);
    const albumId = decodeURIComponent(albumMediaMatch[2]);
    const oid = decodeURIComponent(albumMediaMatch[3]);
    const prefix = url.searchParams.get("prefix") === "album/v" ? "album/v" : "album/a";
    const isDownload = url.searchParams.get("download") === "1";
    const etag = `"am-${albumId}-${oid}"`;
    if (!isDownload && req.headers["if-none-match"] === etag) {
      res.statusCode = 304;
      res.setHeader("ETag", etag);
      res.setHeader("Cache-Control", "private, max-age=86400");
      res.end();
      return;
    }
    try {
      const media = await runtime.ensureAlbumPhoto({ chatId, albumId, oid, prefix });
      if (!existsSync(media.path)) {
        sendJson(res, 404, { error: "Album photo not found" });
        return;
      }
      const stat = statSync(media.path);
      const detectedMime = detectMediaMime(media.mime, media.path);
      const outMime = prefix === "album/v" && !detectedMime.startsWith("video/") ? "video/mp4" : detectedMime;
      res.setHeader("Accept-Ranges", "bytes");
      if (!isDownload && (outMime.startsWith("video/") || outMime.startsWith("audio/"))) {
        const range = req.headers.range ? parseByteRange(req.headers.range, stat.size) : null;
        if (range === "invalid") {
          res.statusCode = 416;
          res.setHeader("Content-Range", `bytes */${stat.size}`);
          res.end();
          return;
        }
        if (range) {
          res.statusCode = 206;
          res.setHeader("Content-Type", outMime);
          res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${stat.size}`);
          res.setHeader("Content-Length", String(range.end - range.start + 1));
          res.setHeader("Cache-Control", "private, max-age=86400");
          createReadStream(media.path, { start: range.start, end: range.end }).pipe(res);
          return;
        }
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", outMime);
      res.setHeader("Content-Length", String(stat.size));
      res.setHeader("ETag", etag);
      res.setHeader("Cache-Control", "private, max-age=86400");
      if (isDownload) {
        const safeId = oid.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || "album";
        const ext = extForMime(outMime, media.path);
        res.setHeader("Content-Disposition", `attachment; filename="line-album-${safeId}.${ext}"`);
      }
      createReadStream(media.path).pipe(res);
    } catch (error) {
      logError("Failed to fetch album photo", error);
      sendJson(res, 404, { error: "Album photo not found" });
    }
    return;
  }

  const photoMatch = /^\/api\/chats\/([^/]+)\/photo$/.exec(path);
  if (photoMatch && method === "POST") {
    const chatId = decodeURIComponent(photoMatch[1]);
    const contentType = String(req.headers["content-type"] || "");
    const raw = await readBody(req);
    const parsed = parseMultipart(raw, contentType);
    const file = parsed.files.photo;
    if (!file || !file.data.length) {
      sendJson(res, 400, { error: "Photo file is required" });
      return;
    }
    try {
      const converted = await convertUploadToJpeg(file.data);
      const sent = await runtime.sendImage(chatId, converted.jpeg, "photo.jpg");
      sendJson(res, 200, sent);
    } catch (error) {
      const message = error instanceof Error ? error.message : "ส่งรูปไม่สำเร็จ";
      sendJson(res, 400, { error: message });
    }
    return;
  }

  const fileMatch = /^\/api\/chats\/([^/]+)\/file$/.exec(path);
  if (fileMatch && method === "POST") {
    const chatId = decodeURIComponent(fileMatch[1]);
    const contentType = String(req.headers["content-type"] || "");
    let raw: Buffer;
    try {
      raw = await readBody(req, MAX_FILE_BYTES + 1024 * 1024);
    } catch (error) {
      const tooLarge = error instanceof Error && /too large/i.test(error.message);
      sendJson(res, tooLarge ? 413 : 400, {
        error: tooLarge ? "ไฟล์ใหญ่เกิน 50 MB ส่งไม่ได้" : "อ่านไฟล์ที่แนบไม่สำเร็จ",
      });
      return;
    }
    let file: UploadedFile | undefined;
    try {
      const parsed = parseMultipart(raw, contentType);
      file = parsed.files.file || parsed.files.attachment || Object.values(parsed.files)[0];
    } catch {
      sendJson(res, 400, { error: "รูปแบบไฟล์ที่อัปโหลดไม่ถูกต้อง" });
      return;
    }
    if (!file) {
      sendJson(res, 400, { error: "กรุณาเลือกไฟล์ที่จะส่ง" });
      return;
    }
    if (!file.data.length) {
      sendJson(res, 400, { error: "ไฟล์ว่างเปล่า ส่งไม่ได้" });
      return;
    }
    if (file.data.length > MAX_FILE_BYTES) {
      sendJson(res, 413, { error: "ไฟล์ใหญ่เกิน 50 MB ส่งไม่ได้" });
      return;
    }
    try {
      const sent = await runtime.sendFile(chatId, {
        buffer: file.data,
        filename: safeAttachmentName(decodeMultipartFilename(file.filename)),
        mimeType: file.mime || "application/octet-stream",
      });
      sendJson(res, 200, sent);
    } catch (error) {
      const message = error instanceof Error ? error.message : "ส่งไฟล์ไม่สำเร็จ";
      sendJson(res, 400, { error: message });
    }
    return;
  }


  const videoMatch = /^\/api\/chats\/([^/]+)\/video$/.exec(path);
  if (videoMatch && method === "POST") {
    const chatId = decodeURIComponent(videoMatch[1]);
    const contentType = String(req.headers["content-type"] || "");
    let raw: Buffer;
    try {
      raw = await readBody(req, MAX_VIDEO_BYTES + 2 * 1024 * 1024);
    } catch (error) {
      const tooLarge = error instanceof Error && /too large/i.test(error.message);
      sendJson(res, tooLarge ? 413 : 400, {
        error: tooLarge ? "วิดีโอใหญ่เกิน 200 MB ส่งไม่ได้" : "อ่านไฟล์วิดีโอไม่สำเร็จ",
      });
      return;
    }
    let file: UploadedFile | undefined;
    try {
      const parsed = parseMultipart(raw, contentType);
      file = parsed.files.video || parsed.files.file || Object.values(parsed.files)[0];
    } catch {
      sendJson(res, 400, { error: "รูปแบบไฟล์วิดีโอที่อัปโหลดไม่ถูกต้อง" });
      return;
    }
    if (!file || !file.data.length) {
      sendJson(res, 400, { error: "กรุณาเลือกไฟล์วิดีโอที่จะส่ง" });
      return;
    }
    if (file.data.length > MAX_VIDEO_BYTES) {
      sendJson(res, 413, { error: "วิดีโอใหญ่เกิน 200 MB ส่งไม่ได้" });
      return;
    }
    const filename = safeAttachmentName(decodeMultipartFilename(file.filename || "video.mp4"));
    try {
      const meta = await extractVideoMetaAndThumbnail(file.data, filename);
      if (chatId === LOCAL_KEEP_MEMO_ID) {
        const id = `local-vid-${Date.now()}`;
        const mediaDir = join(ctx.config.dataDir, "media");
        mkdirSync(mediaDir, { recursive: true });
        const ext = extForMime(meta.mimeType, filename) || "mp4";
        const filePath = join(mediaDir, `${id}.${ext}`);
        writeFileSync(filePath, file.data, { mode: 0o600 });
        ctx.db.upsertMessage(
          {
            id,
            chatId: LOCAL_KEEP_MEMO_ID,
            fromId: runtime.getPublicStatus().mid || "self",
            fromName: runtime.getPublicStatus().displayName || "Me",
            isMine: true,
            contentType: "VIDEO",
            text: "",
            createdAt: Date.now(),
            mediaId: id,
            fileName: filename,
            fileSize: file.data.length,
          },
          {},
          accountId,
        );
        ctx.db.saveMedia({ id, messageId: id, mime: meta.mimeType, path: filePath, createdAt: Date.now() }, accountId);
        sendJson(res, 200, { id, durationMs: meta.durationMs });
        return;
      }
      if (!runtime.sendVideo) {
        sendJson(res, 400, { error: "บัญชีนี้ไม่รองรับการส่งวิดีโอ" });
        return;
      }
      const sent = await runtime.sendVideo(chatId, {
        buffer: file.data,
        filename,
        mimeType: meta.mimeType,
        thumbnail: meta.thumbnail,
        durationMs: meta.durationMs,
      });
      sendJson(res, 200, { ...sent, durationMs: meta.durationMs });
    } catch (error) {
      const message = error instanceof Error ? error.message : "ส่งวิดีโอไม่สำเร็จ";
      sendJson(res, 400, { error: message });
    }
    return;
  }

  // ---- Voice Call APIs (1:1 via linejs CallClient + PlanetTransport) ----
  if (path === "/api/calls/status" && method === "GET") {
    const status = runtime.getCallStatus ? runtime.getCallStatus() : createIdleCallStatus();
    sendJson(res, 200, { status });
    return;
  }

  if (path === "/api/calls/events" && method === "GET") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    });
    const sendEvent = (status: unknown) => {
      res.write(`event: call\ndata: ${JSON.stringify(status)}\n\n`);
    };
    sendEvent(runtime.getCallStatus ? runtime.getCallStatus() : createIdleCallStatus());
    const unsub = runtime.onCallStatusChange ? runtime.onCallStatusChange(sendEvent) : null;
    const keepalive = setInterval(() => {
      res.write(": ping\n\n");
    }, 20000);
    req.on("close", () => {
      clearInterval(keepalive);
      if (unsub) unsub();
    });
    return;
  }

  if (path === "/api/calls/start" && method === "POST") {
    if (!runtime.startVoiceCall) {
      sendJson(res, 400, { error: "บัญชีนี้ไม่รองรับการโทรเสียง" });
      return;
    }
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as {
      chatId?: string;
      peerMid?: string;
      peerName?: string;
    };
    const peerMid = String(body.chatId || body.peerMid || "").trim();
    if (!peerMid) {
      sendJson(res, 400, { error: "กรุณาระบุคู่สนทนาที่จะโทรออก" });
      return;
    }
    try {
      const chat = ctx.db.getChat(peerMid, accountId);
      const status = await runtime.startVoiceCall(peerMid, body.peerName || chat?.name || peerMid);
      sendJson(res, 200, { ok: true, status });
    } catch (error) {
      sendJson(res, 400, { error: error instanceof Error ? error.message : "โทรออกไม่สำเร็จ" });
    }
    return;
  }

  if (path === "/api/calls/answer" && method === "POST") {
    if (!runtime.answerVoiceCall) {
      sendJson(res, 400, { error: "บัญชีนี้ไม่รองรับการรับสายเสียง" });
      return;
    }
    try {
      const status = await runtime.answerVoiceCall();
      sendJson(res, 200, { ok: true, status });
    } catch (error) {
      sendJson(res, 400, { error: error instanceof Error ? error.message : "รับสายไม่สำเร็จ" });
    }
    return;
  }

  if (path === "/api/calls/reject" && method === "POST") {
    if (!runtime.rejectVoiceCall) {
      sendJson(res, 200, { ok: true, status: createIdleCallStatus() });
      return;
    }
    try {
      const status = await runtime.rejectVoiceCall();
      sendJson(res, 200, { ok: true, status });
    } catch (error) {
      sendJson(res, 400, { error: error instanceof Error ? error.message : "ปฏิเสธสายไม่สำเร็จ" });
    }
    return;
  }

  if (path === "/api/calls/hangup" && method === "POST") {
    if (!runtime.hangupVoiceCall) {
      sendJson(res, 200, { ok: true, status: createIdleCallStatus() });
      return;
    }
    try {
      const status = await runtime.hangupVoiceCall();
      sendJson(res, 200, { ok: true, status });
    } catch {
      sendJson(res, 200, { ok: true, status: createIdleCallStatus() });
    }
    return;
  }

  if (path === "/api/calls/mute" && method === "POST") {
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as { muted?: boolean };
    const status = runtime.setCallMuted ? runtime.setCallMuted(Boolean(body.muted)) : createIdleCallStatus();
    sendJson(res, 200, { ok: true, status });
    return;
  }

  // ---- LINE Meeting / Video Call Link APIs ----
  const meetingMatch = /^\/api\/chats\/([^/]+)\/meeting$/.exec(path);
  if (meetingMatch && method === "GET") {
    const chatId = decodeURIComponent(meetingMatch[1]);
    const meeting = runtime.getMeetingLink ? runtime.getMeetingLink(chatId) : null;
    sendJson(res, 200, { meeting });
    return;
  }

  if (meetingMatch && method === "POST") {
    const chatId = decodeURIComponent(meetingMatch[1]);
    if (chatId === LOCAL_KEEP_MEMO_ID) {
      sendJson(res, 400, { error: "Keep Memo (ในเครื่อง) ไม่รองรับการสร้างลิงก์ LINE Meeting" });
      return;
    }
    if (!runtime.createMeetingLink) {
      sendJson(res, 400, { error: "บัญชีนี้ไม่รองรับการสร้างลิงก์ LINE Meeting" });
      return;
    }
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as {
      title?: string;
      sendToChat?: boolean;
    };
    try {
      const meeting = await runtime.createMeetingLink(chatId, {
        title: typeof body.title === "string" ? body.title : undefined,
        sendToChat: Boolean(body.sendToChat),
      });
      sendJson(res, 200, { ok: true, meeting });
    } catch (error) {
      sendJson(res, 400, { error: error instanceof Error ? error.message : "สร้างลิงก์ LINE Meeting ไม่สำเร็จ" });
    }
    return;
  }

  const forwardMatch = /^\/api\/messages\/([^/]+)\/forward$/.exec(path);
  if (forwardMatch && method === "POST") {
    const messageId = decodeURIComponent(forwardMatch[1]);
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as {
      targetChatId?: string;
    };
    const targetChatId = String(body.targetChatId || "").trim();
    if (!targetChatId) {
      sendJson(res, 400, { error: "targetChatId is required" });
      return;
    }
    const msg = ctx.db.getMessage(messageId, accountId);
    if (!msg) {
      sendJson(res, 404, { error: "Message not found" });
      return;
    }
    try {
      const sent = await sendMessageToTarget(runtime, msg, targetChatId);
      sendJson(res, 200, { ok: true, id: sent.id, targetChatId });
    } catch (error) {
      const message = error instanceof Error ? error.message : "ส่งต่อไม่สำเร็จ";
      sendJson(res, 400, { error: message });
    }
    return;
  }

  const keepMemoMatch = /^\/api\/messages\/([^/]+)\/keep-memo$/.exec(path);
  if (keepMemoMatch && method === "POST") {
    const messageId = decodeURIComponent(keepMemoMatch[1]);
    const msg = ctx.db.getMessage(messageId, accountId);
    if (!msg) {
      sendJson(res, 404, { error: "Message not found" });
      return;
    }
    const keepMid = runtime.getKeepMemoMid();
    if (keepMid) {
      try {
        const sent = await sendMessageToTarget(runtime, msg, keepMid);
        sendJson(res, 200, {
          ok: true,
          mode: "line",
          id: sent.id,
          targetMid: keepMid,
          message: "ส่งไปยัง Keep Memo แล้ว",
        });
        return;
      } catch (error) {
        logError("LINE Keep Memo send failed; falling back to local Keep Memo", error);
      }
    }
    const localId = await saveToLocalKeepMemo(ctx, accountId, runtime, msg);
    sendJson(res, 200, {
      ok: true,
      mode: "local",
      id: localId,
      targetMid: LOCAL_KEEP_MEMO_ID,
      message: "บันทึกลง Keep Memo (ในเครื่อง) แล้ว",
    });
    return;
  }

  if (path === "/api/mcp/download-media") {
    if (ctx.config.mcpEnabled === false) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    if ((req.method || "").toUpperCase() !== "GET") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    // Custom header prevents cross-site browser requests from writing local files.
    if (req.headers["x-line-mcp-download"] !== "1" || req.headers.origin || req.headers["sec-fetch-site"] === "cross-site") {
      sendJson(res, 403, { error: "Forbidden" });
      return;
    }
    const input: DownloadMediaInput = {};
    for (const key of ["mediaId", "messageId", "accountId", "outputDir", "filename"] as const) {
      const value = url.searchParams.get(key);
      if (value !== null) input[key] = value;
    }
    try {
      sendJson(res, 200, await mcpDownloadMedia(ctx, input));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sendJson(res, error instanceof DownloadError ? error.status : 500, { error: message });
    }
    return;
  }

  const saveLocalMatch = /^\/api\/media\/([^/]+)\/save-local$/.exec(path);
  if (saveLocalMatch && method === "POST") {
    const mediaId = decodeURIComponent(saveLocalMatch[1]);
    try {
      const saved = await saveMediaLocally(ctx, runtime, accountId, mediaId);
      sendJson(res, 200, { ok: true, savedPath: saved.savedPath, fileName: basename(saved.savedPath), downloaded: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : "บันทึกไฟล์ไม่สำเร็จ";
      sendJson(res, /not found|not available/i.test(message) ? 404 : 500, { error: message });
    }
    return;
  }

  const openFolderMatch = /^\/api\/media\/([^/]+)\/open-folder$/.exec(path);
  if (openFolderMatch && method === "POST") {
    const mediaId = decodeURIComponent(openFolderMatch[1]);
    const downloadsDir = resolveDownloadsDir(ctx);
    const record = findLocalDownload(ctx, accountId, mediaId);
    if (!record) {
      sendJson(res, 404, { error: "ยังไม่ได้ดาวน์โหลดไฟล์นี้", downloaded: false });
      return;
    }
    if (!isInsideDir(record.savedPath, downloadsDir)) {
      sendJson(res, 403, { error: "ตำแหน่งไฟล์ไม่อยู่ในโฟลเดอร์ดาวน์โหลด" });
      return;
    }
    const fileExists = existsSync(record.savedPath);
    const args = fileExists ? ["-R", record.savedPath] : [downloadsDir];
    try {
      if (!fileExists && !existsSync(downloadsDir)) mkdirSync(downloadsDir, { recursive: true });
      await revealPath(ctx, args);
      sendJson(res, 200, { ok: true, revealed: fileExists ? record.savedPath : downloadsDir, downloaded: fileExists });
    } catch (error) {
      sendJson(res, 500, { error: error instanceof Error ? error.message : "เปิดโฟลเดอร์ไม่สำเร็จ" });
    }
    return;
  }

  const mediaMatch = /^\/api\/media\/([^/]+)$/.exec(path);
  if (mediaMatch && method === "GET") {
    const mediaId = decodeURIComponent(mediaMatch[1]);
    const isDownload = url.searchParams.get("download") === "1";
    const etag = `"m-${mediaId}"`;
    if (!isDownload && !req.headers.range && req.headers["if-none-match"] === etag) {
      res.statusCode = 304;
      res.setHeader("ETag", etag);
      res.setHeader("Cache-Control", "private, max-age=86400, immutable");
      res.end();
      return;
    }
    let media: { mediaId: string; mime: string; path: string };
    try {
      media = await runtime.ensureMedia(mediaId);
    } catch {
      const dbMedia = ctx.db.getMedia(mediaId) || ctx.db.getMediaByMessage(mediaId);
      if (!dbMedia || !existsSync(dbMedia.path)) {
        sendJson(res, 404, { error: "Media not found" });
        return;
      }
      media = { mediaId: dbMedia.id, mime: dbMedia.mime, path: dbMedia.path };
    }
    if (!existsSync(media.path)) {
      sendJson(res, 404, { error: "Media not found" });
      return;
    }
    const stat = statSync(media.path);
    const detectedMime = detectMediaMime(media.mime, media.path);
    let outMime = detectedMime;
    const storedForType = ctx.db.getMessage(mediaId, accountId);
    if (storedForType && storedForType.contentType === "VIDEO" && !outMime.startsWith("video/")) outMime = "video/mp4";
    if (storedForType && storedForType.contentType === "AUDIO" && !outMime.startsWith("audio/")) outMime = "audio/mp4";
    if (outMime === "video/mp4" || outMime.startsWith("video/") || outMime.startsWith("audio/") || /ftyp/.test(sniffFtyp(media.path))) {
      if (!outMime.startsWith("video/") && !outMime.startsWith("audio/")) outMime = "video/mp4";
    }
    res.setHeader("Accept-Ranges", "bytes");
    const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : "";
    const range = parseByteRange(rangeHeader, stat.size);
    if (range === "invalid") {
      res.statusCode = 416;
      res.setHeader("Content-Range", `bytes */${stat.size}`);
      res.end();
      return;
    }
    if (range) {
      res.statusCode = 206;
      res.setHeader("Content-Type", outMime);
      res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${stat.size}`);
      res.setHeader("Content-Length", String(range.end - range.start + 1));
      res.setHeader("Cache-Control", "private, max-age=86400");
      createReadStream(media.path, { start: range.start, end: range.end }).pipe(res);
      return;
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", outMime);
    res.setHeader("Content-Length", String(stat.size));
    res.setHeader("ETag", etag);
    res.setHeader("Cache-Control", "private, max-age=86400, immutable");
    const mediaRow = ctx.db.getMedia(mediaId) || ctx.db.getMediaByMessage(mediaId);
    const storedMsg =
      ctx.db.getMessage(mediaId, accountId) ||
      (mediaRow ? ctx.db.getMessage(mediaRow.messageId, accountId) : null);
    const isFileMsg = Boolean(storedMsg && storedMsg.contentType === "FILE");
    if (isFileMsg) {
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("X-Content-Type-Options", "nosniff");
    }
    if (isDownload || isFileMsg) {
      if (isFileMsg) {
        const fallbackName = "line-file-" + (mediaId.replace(/[^A-Za-z0-9_-]/g, "") || "file");
        const name = safeAttachmentName((storedMsg && storedMsg.fileName) || fallbackName);
        res.setHeader("Content-Disposition", attachmentDisposition(name));
      } else {
        const safeId = mediaId.replace(/[^A-Za-z0-9_-]/g, "") || "image";
        const ext = extForMime(detectedMime, media.path);
        const prefixName = outMime.startsWith("video/") ? "line-video" : outMime.startsWith("audio/") ? "line-audio" : "line-photo";
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${prefixName}-${safeId}.${ext}"`,
        );
      }
    }
    createReadStream(media.path).pipe(res);
    return;
  }

  const avatarMatch = /^\/api\/avatar\/([^/]+)$/.exec(path);
  if (avatarMatch && method === "GET") {
    const mid = decodeURIComponent(avatarMatch[1]);
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(mid)) {
      sendJson(res, 400, { error: "Invalid id" });
      return;
    }
    try {
      const avatar = await runtime.ensureAvatar(mid);
      if (!avatar || !existsSync(avatar.path)) {
        res.statusCode = 404;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "private, max-age=3600");
        res.end(JSON.stringify({ error: "No profile picture" }));
        return;
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", avatar.mime || "image/jpeg");
      res.setHeader("Content-Length", String(statSync(avatar.path).size));
      res.setHeader("Cache-Control", "private, max-age=86400");
      createReadStream(avatar.path).pipe(res);
    } catch (error) {
      logError("Avatar fetch failed", error);
      if (!res.headersSent) sendJson(res, 404, { error: "No profile picture" });
    }
    return;
  }

  sendJson(res, 404, { error: "Not found" });
}

async function sendMessageToTarget(
  runtime: LineRuntime,
  msg: MessageRecord,
  targetChatId: string,
): Promise<{ id: string }> {
  if (msg.contentType === "FILE") {
    const media = await runtime.ensureMedia(msg.mediaId || msg.id);
    const raw = readFileSync(media.path);
    return runtime.sendFile(targetChatId, {
      buffer: raw,
      filename: msg.fileName || "file",
      mimeType: "application/octet-stream",
    });
  }
  if (msg.contentType === "VIDEO" && runtime.sendVideo) {
    const media = await runtime.ensureMedia(msg.mediaId || msg.id);
    const raw = readFileSync(media.path);
    return runtime.sendVideo(targetChatId, {
      buffer: raw,
      filename: msg.fileName || "video.mp4",
      mimeType: media.mime || "video/mp4",
    });
  }
  if (msg.contentType === "IMAGE" || msg.mediaId) {
    const media = await runtime.ensureMedia(msg.mediaId || msg.id);
    const raw = readFileSync(media.path);
    const isJpeg = raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xd8;
    const jpeg = isJpeg ? raw : (await convertUploadToJpeg(raw)).jpeg;
    return runtime.sendImage(targetChatId, jpeg, "photo.jpg");
  }
  const text = (msg.text || "").trim();
  if (!text) {
    throw new Error("Message has no text or media to forward");
  }
  return runtime.sendText(targetChatId, text);
}

async function saveToLocalKeepMemo(
  ctx: AppContext,
  accountId: string,
  runtime: LineRuntime,
  msg: MessageRecord,
): Promise<string> {
  const now = Date.now();
  const existing = ctx.db.getChat(LOCAL_KEEP_MEMO_ID, accountId);
  if (!existing) {
    ctx.db.upsertChat(
      {
        id: LOCAL_KEEP_MEMO_ID,
        name: "Keep Memo",
        kind: "user",
        chatType: "friend",
        lastMessageAt: now,
        lastPreview: msg.contentType === "IMAGE" || msg.mediaId ? "[Photo]" : msg.text,
        unread: 0,
        updatedAt: now,
      },
      accountId,
    );
  }
  const localId = `km-${now}-${Math.floor(Math.random() * 10000)}`;
  let mediaId: string | null = null;
  if (msg.contentType === "IMAGE" || msg.mediaId) {
    const media = await runtime.ensureMedia(msg.mediaId || msg.id);
    mediaId = media.mediaId;
  }
  ctx.db.upsertMessage(
    {
      id: localId,
      chatId: LOCAL_KEEP_MEMO_ID,
      fromId: runtime.getPublicStatus().mid || "self",
      fromName: runtime.getPublicStatus().displayName || "Me",
      isMine: true,
      contentType: msg.contentType,
      text: msg.text,
      createdAt: now,
      mediaId,
    },
    {},
    accountId,
  );
  return localId;
}

function sniffFtyp(filePath: string): string {
  try {
    return readFileSync(filePath).subarray(4, 8).toString("ascii");
  } catch {
    return "";
  }
}

/** Parses a single HTTP Range header. Returns null when absent, "invalid" when unsatisfiable. */
export function parseByteRange(
  header: string,
  size: number,
): { start: number; end: number } | null | "invalid" {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  if (size <= 0) return "invalid";
  let start: number;
  let end: number;
  if (m[1] === "" && m[2] === "") return null;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (!suffix) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return "invalid";
  return { start, end };
}

function detectMediaMime(storedMime: string, filePath: string): string {
  if (storedMime && storedMime !== "application/octet-stream") {
    return storedMime;
  }
  try {
    const head = readFileSync(filePath).subarray(0, 12);
    if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
      return "image/jpeg";
    }
    if (head.length >= 4 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) {
      return "image/png";
    }
    if (head.length >= 3 && head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46) {
      return "image/gif";
    }
    if (head.length >= 12 && head.subarray(0, 4).toString("ascii") === "RIFF" && head.subarray(8, 12).toString("ascii") === "WEBP") {
      return "image/webp";
    }
    if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
      return "video/webm";
    }
    if (head.length >= 12 && head.subarray(4, 8).toString("ascii") === "ftyp") {
      const brand = head.subarray(8, 12).toString("ascii");
      return brand.startsWith("M4A") ? "audio/mp4" : "video/mp4";
    }
  } catch {
    // Fall back to storedMime
  }
  return storedMime || "application/octet-stream";
}

function extForMime(mime: string, filePath: string): string {
  if (mime.includes("png")) return "png";
  if (mime.includes("gif")) return "gif";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  if (mime.includes("webm")) return "webm";
  if (mime.includes("quicktime")) return "mov";
  if (mime.includes("mp4")) return "mp4";
  const fileExt = extname(filePath).replace(/^\./, "").toLowerCase();
  return fileExt || "jpg";
}

async function handleMcp(ctx: AppContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!ctx.auth.checkMcpBearer(req)) {
    res.statusCode = 401;
    res.setHeader("WWW-Authenticate", "Bearer");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Unauthorized" }));
    return;
  }

  const method = (req.method || "GET").toUpperCase();
  if (method === "GET" || method === "DELETE") {
    res.writeHead(405, { "Content-Type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Method not allowed." },
        id: null,
      }),
    );
    return;
  }

  const raw = await readBody(req);
  let parsed: unknown = undefined;
  if (raw.length) {
    parsed = JSON.parse(raw.toString("utf8"));
  }

  const downloadMedia = (input: DownloadMediaInput) => mcpDownloadMedia(ctx, input);
  const server =
    ctx.config.mcpReadOnly === false
      ? createMcpServer(ctx.db, ctx.line, downloadMedia)
      : createReadOnlyMcpServer({ downloadMedia, baseUrl: `http://127.0.0.1:${(req.socket.localPort || ctx.config.port)}` });
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, parsed);
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
}

async function mcpDownloadMedia(ctx: AppContext, input: DownloadMediaInput) {
  if (ctx.config.mcpEnabled === false) throw new DownloadError("MCP is disabled", 404);
  return downloadMediaToDisk(
    {
      db: ctx.db,
      defaultDir: resolveDownloadsDir(ctx),
      resolveAccount: (requested) => {
        if (requested) {
          const runtime = ctx.accounts
            ? ctx.accounts.getRuntimeExact(requested)
            : requested === DEFAULT_ACCOUNT_ID ? ctx.line : null;
          if (!runtime) throw new DownloadError("Account not found", 404);
          return { accountId: requested, runtime };
        }
        return resolveAccount(ctx);
      },
    },
    input,
  );
}

function serveStatic(ctx: AppContext, req: IncomingMessage, res: ServerResponse, rel: string): void {
  const safe = normalize(rel).replace(/^(\.\.(\/|\\|$))+/, "");
  const file = join(ctx.config.publicDir, safe);
  if (!file.startsWith(ctx.config.publicDir) || !existsSync(file) || !statSync(file).isFile()) {
    sendJson(res, 404, { error: "Not found" });
    return;
  }
  const stat = statSync(file);
  const etag = `"s-${stat.size}-${Math.floor(stat.mtimeMs)}"`;
  if (req.headers["if-none-match"] === etag) {
    res.statusCode = 304;
    res.setHeader("ETag", etag);
    res.setHeader("Cache-Control", "no-cache");
    res.end();
    return;
  }
  const types: Record<string, string> = {
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
  };
  res.statusCode = 200;
  res.setHeader("Content-Type", types[extname(file)] || "application/octet-stream");
  res.setHeader("ETag", etag);
  res.setHeader("Cache-Control", "no-cache");
  res.end(readFileSync(file));
}

/** RFC 5987 Content-Disposition with ASCII fallback + UTF-8 filename* (Thai names download cleanly). */
export function attachmentDisposition(filename: string): string {
  const clean = safeAttachmentName(filename);
  const ascii = clean.replace(/[^ -~]/g, "_").replace(/["\\]/g, "_") || "file";
  const encoded = encodeURIComponent(clean).replace(
    /['()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export function decodeMultipartFilename(name: string): string {
  let n = String(name || "");
  const star = /^UTF-8''(.+)$/i.exec(n);
  if (star) {
    try {
      n = decodeURIComponent(star[1]);
    } catch {
      /* keep */
    }
  } else if (/%[0-9A-Fa-f]{2}/.test(n) && !/[^ -]/.test(n)) {
    try {
      n = decodeURIComponent(n);
    } catch {
      /* keep */
    }
  }
  if (/[\u00c0-\u00ff]/.test(n) && !/[^\u0000-\u00ff]/.test(n)) {
    const fixed = Buffer.from(n, "latin1").toString("utf8");
    if (!fixed.includes("\uFFFD")) n = fixed;
  }
  return n;
}

function readBody(req: IncomingMessage, maxBytes = MAX_BODY): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendHtml(res: ServerResponse, status: number, html: string): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(html);
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(data));
}

function redirect(res: ServerResponse, location: string): void {
  res.statusCode = 302;
  res.setHeader("Location", location);
  res.end();
}

function withMentions(message: MessageRecord): MessageRecord & { mentions?: ReturnType<typeof parseMentionRanges> } {
  const mentions = parseMentionRanges(message.mentionJson);
  if (!mentions.length) return message;
  return { ...message, mentions };
}

/**
 * Mention offsets are UTF-16 indexes into the text the browser sent. The server
 * trims whitespace, so shift offsets by the removed leading whitespace and drop
 * any mention that no longer fits.
 */
function shiftMentionsForTrim(rawText: string, trimmed: string, input: unknown): MentionInput[] {
  if (!Array.isArray(input) || !trimmed) return [];
  const lead = rawText.length - rawText.replace(/^\s+/, "").length;
  const out: MentionInput[] = [];
  for (const item of input.slice(0, 50)) {
    if (!item || typeof item !== "object") continue;
    const m = item as { mid?: unknown; all?: unknown; start?: unknown; end?: unknown };
    if ((typeof m.start !== "number" && typeof m.start !== "string") ||
        (typeof m.end !== "number" && typeof m.end !== "string")) continue;
    if (m.start === "" || m.end === "") continue;
    const start = Number(m.start) - lead;
    const end = Number(m.end) - lead;
    if (!Number.isInteger(start) || !Number.isInteger(end)) continue;
    if (start < 0 || end <= start || end > trimmed.length) continue;
    if (m.all === true) {
      out.push({ all: true, start, end });
    } else if (typeof m.mid === "string" && m.mid) {
      out.push({ mid: m.mid, start, end });
    }
  }
  return out;
}

function withSticker<T extends MessageRecord>(message: T): T & { stickerId?: string; stickerPackageId?: string } {
  if (message.contentType !== "STICKER" || !message.stickerJson) return message;
  try {
    const s = JSON.parse(message.stickerJson) as { id?: string; packageId?: string };
    if (s && s.id && /^\d{1,20}$/.test(String(s.id))) {
      return { ...message, stickerId: String(s.id), stickerPackageId: String(s.packageId || "") };
    }
  } catch {
    // ignore
  }
  return message;
}

interface StickerPack {
  packageId: string;
  name: string;
  stickers: Array<{ id: string; packageId: string; version: string }>;
}

const BUILTIN_STICKER_PACKS: Array<{ packageId: string; name: string }> = [
  { packageId: "1", name: "Moon & James" },
  { packageId: "2", name: "Brown & Cony" },
  { packageId: "3", name: "Cherry Coco" },
  { packageId: "446", name: "Moon: Special Edition" },
  { packageId: "789", name: "Sally: Special Edition" },
];
const stickerPackCache = new Map<string, { at: number; pack: StickerPack }>();

async function loadBuiltinPack(packageId: string, name: string): Promise<StickerPack> {
  const cached = stickerPackCache.get(packageId);
  if (cached && Date.now() - cached.at < 24 * 3600_000) return cached.pack;
  const fallback = cached ? cached.pack : { packageId, name, stickers: [] };
  try {
    const res = await fetch(`https://stickershop.line-scdn.net/stickershop/v1/product/${packageId}/iphone/productInfo.meta`);
    if (!res.ok) return fallback;
    const meta = (await res.json()) as { stickers?: Array<{ id: number | string }> };
    const stickers = (meta.stickers || [])
      .map((x) => String(x.id))
      .filter((id) => /^\d{1,20}$/.test(id))
      .slice(0, 40)
      .map((id) => ({ id, packageId, version: "1" }));
    const pack = { packageId, name, stickers };
    stickerPackCache.set(packageId, { at: Date.now(), pack });
    return pack;
  } catch {
    return fallback;
  }
}

async function stickerImagePath(dataDir: string, stickerId: string): Promise<string | null> {
  const dir = join(dataDir, "sticker-cache");
  const file = join(dir, `${stickerId}.png`);
  if (existsSync(file) && statSync(file).size > 0) return file;
  const urls = [
    `https://stickershop.line-scdn.net/stickershop/v1/sticker/${stickerId}/android/sticker.png`,
    `https://stickershop.line-scdn.net/stickershop/v1/sticker/${stickerId}/iPhone/sticker.png`,
  ];
  for (const url of urls) {
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 8) continue;
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, buf);
      return file;
    } catch {
      // try next
    }
  }
  return null;
}

interface ReplyInfo {
  id: string;
  senderName: string;
  text: string;
  type: string;
}

function replyPreviewText(m: MessageRecord): string {
  if (m.unsent) return "ยกเลิกข้อความแล้ว";
  if (m.contentType === "IMAGE") return "รูปภาพ";
  if (m.contentType === "VIDEO") return "วิดีโอ";
  if (m.contentType === "AUDIO") return "ข้อความเสียง";
  if (m.contentType === "STICKER") return "สติกเกอร์";
  if (m.contentType === "FILE") return m.fileName ? "ไฟล์ " + m.fileName : "ไฟล์";
  return m.text || "";
}

function decorateReplies<T extends MessageRecord>(
  db: ArchiveDb,
  messages: T[],
  accountId: string,
): Array<T & { replyTo?: ReplyInfo }> {
  const ids = Array.from(new Set(messages.map((m) => m.replyToMessageId || "").filter(Boolean)));
  const quoted = ids.length ? db.getMessagesByIds(ids, accountId) : {};
  return messages.map((m) => {
    const base = m.unsent ? { ...m, text: "", mediaId: null, mentions: undefined } : m;
    if (!m.replyToMessageId) return base;
    const q = quoted[m.replyToMessageId];
    const replyTo: ReplyInfo = q
      ? {
          id: q.id,
          senderName: q.isMine ? "คุณ" : q.fromName || "",
          text: replyPreviewText(q),
          type: q.unsent ? "UNSENT" : q.contentType,
        }
      : { id: m.replyToMessageId, senderName: "", text: "ข้อความต้นฉบับ", type: "UNKNOWN" };
    return { ...base, replyTo };
  });
}


function resolveDownloadsDir(ctx: AppContext): string {
  return resolvePath(ctx.downloadsDir || process.env.DOWNLOADS_DIR || join(homedir(), "Downloads"));
}

function isInsideDir(target: string, dir: string): boolean {
  const resolvedDir = resolvePath(dir);
  const resolvedTarget = resolvePath(target);
  if (!resolvedTarget.startsWith(resolvedDir + sep)) return false;
  try {
    if (existsSync(resolvedTarget) && existsSync(resolvedDir)) {
      const realDir = realpathSync(resolvedDir);
      const realTarget = realpathSync(resolvedTarget);
      return realTarget.startsWith(realDir + sep);
    }
  } catch {
    return false;
  }
  return true;
}

function findLocalDownload(ctx: AppContext, accountId: string, mediaId: string): { savedPath: string } | null {
  const direct = ctx.db.getLocalDownload(mediaId, accountId);
  if (direct) return direct;
  const mediaRow = ctx.db.getMedia(mediaId) || ctx.db.getMediaByMessage(mediaId);
  if (mediaRow) {
    return ctx.db.getLocalDownload(mediaRow.messageId, accountId) || ctx.db.getLocalDownload(mediaRow.id, accountId);
  }
  return null;
}

async function revealPath(ctx: AppContext, args: string[]): Promise<void> {
  if (ctx.revealInFinder) {
    await ctx.revealInFinder(args);
    return;
  }
  if (process.platform !== "darwin") throw new Error("เปิดโฟลเดอร์ได้เฉพาะบน macOS");
  await new Promise<void>((resolve, reject) => {
    execFile("/usr/bin/open", args, (error) => (error ? reject(error) : resolve()));
  });
}

async function resolveMediaFile(
  ctx: AppContext,
  runtime: LineRuntime,
  mediaId: string,
): Promise<{ path: string; mime: string }> {
  try {
    const media = await runtime.ensureMedia(mediaId);
    if (existsSync(media.path)) return { path: media.path, mime: media.mime };
  } catch {
    // Fall back to the local cache below.
  }
  const dbMedia = ctx.db.getMedia(mediaId) || ctx.db.getMediaByMessage(mediaId);
  if (!dbMedia || !existsSync(dbMedia.path)) throw new Error("Media not found");
  return { path: dbMedia.path, mime: dbMedia.mime };
}

async function saveMediaLocally(
  ctx: AppContext,
  runtime: LineRuntime,
  accountId: string,
  mediaId: string,
): Promise<{ savedPath: string }> {
  const downloadsDir = resolveDownloadsDir(ctx);
  const mediaRow = ctx.db.getMedia(mediaId) || ctx.db.getMediaByMessage(mediaId);
  const storedMsg =
    ctx.db.getMessage(mediaId, accountId) || (mediaRow ? ctx.db.getMessage(mediaRow.messageId, accountId) : null);
  const key = storedMsg ? storedMsg.id : mediaRow ? mediaRow.messageId : mediaId;
  const previous = ctx.db.getLocalDownload(key, accountId) || ctx.db.getLocalDownload(mediaId, accountId);
  if (previous && existsSync(previous.savedPath) && isInsideDir(previous.savedPath, downloadsDir)) {
    return { savedPath: previous.savedPath };
  }
  const media = await resolveMediaFile(ctx, runtime, mediaId);
  mkdirSync(downloadsDir, { recursive: true });
  const extFromPath = pathExtname(media.path).replace(/^\./, "").toLowerCase();
  const fallbackExt =
    storedMsg && storedMsg.contentType === "VIDEO" ? "mp4"
      : storedMsg && storedMsg.contentType === "AUDIO" ? "m4a"
      : storedMsg && storedMsg.contentType === "IMAGE" ? "jpg"
      : extFromPath || "bin";
  let name = storedMsg && storedMsg.fileName ? safeAttachmentName(storedMsg.fileName) : "";
  if (!name || name === "file") {
    const shortId = key.replace(/[^A-Za-z0-9]/g, "").slice(-8) || "media";
    name = `LINE_${shortId}.${fallbackExt}`;
  }
  name = name.replace(/[\\/:]/g, "_");
  const ext = pathExtname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  let candidate = join(downloadsDir, name);
  for (let i = 1; existsSync(candidate); i++) {
    candidate = join(downloadsDir, `${stem} (${i})${ext}`);
  }
  copyFileSync(media.path, candidate);
  ctx.db.setLocalDownload(key, candidate, accountId);
  if (mediaId !== key) ctx.db.setLocalDownload(mediaId, candidate, accountId);
  return { savedPath: candidate };
}

function annotateDownloaded<T extends MessageRecord>(ctx: AppContext, messages: T[], accountId: string): Array<T & { downloaded: boolean; canUnsend: boolean }> {
  const saved = ctx.db.listLocalDownloads(accountId);
  const downloadsDir = resolveDownloadsDir(ctx);
  return messages.map((m) => {
    const p = saved[m.id] || (m.mediaId ? saved[m.mediaId] : undefined);
    const downloaded = Boolean(p && existsSync(p) && isInsideDir(p, downloadsDir));
    return { ...m, downloaded, canUnsend: canUnsendMessage(m) };
  });
}

/** LINE Thailand standard unsend limit: within 1 hour of sending (help.line.me contentId 20007159). */
export const LINE_UNSEND_WINDOW_MS = 60 * 60 * 1000;
export const UNSEND_EXPIRED_MESSAGE = "ยกเลิกข้อความได้เฉพาะข้อความที่ส่งภายใน 1 ชั่วโมงเท่านั้น";

export function canUnsendMessage(m: { isMine?: boolean; unsent?: boolean; createdAt?: number }, now = Date.now()): boolean {
  if (!m.isMine || m.unsent) return false;
  const created = Number(m.createdAt || 0);
  if (!created) return false;
  return now - created <= LINE_UNSEND_WINDOW_MS;
}
