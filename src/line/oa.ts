import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AccountRecord, ArchiveDb, ChatType } from "../db.js";
import { logError, logInfo } from "../log.js";
import { chmodPrivate, ensurePrivateDir } from "../secure-fs.js";
import type { ChatAlbumDetailResult, ChatAlbumsResult, ChatNotesResult, LinePublicStatus, LineRuntime, LineState } from "./types.js";

const LINE_API_BASE = "https://api.line.me/v2/bot";
const LINE_DATA_API_BASE = "https://api-data.line.me/v2/bot";
const REPLY_TOKEN_TTL_MS = 50_000;
const PUBLIC_MEDIA_TTL_MS = 10 * 60_000;

export interface OaBotInfo {
  userId: string;
  basicId?: string;
  displayName: string;
  pictureUrl?: string;
}

export interface PublicMediaEntry {
  path: string;
  mime: string;
  expiresAt: number;
}

export async function validateOaCredentials(
  channelAccessToken: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<OaBotInfo> {
  const token = String(channelAccessToken || "").trim();
  if (!token) {
    throw new Error("กรุณาระบุ Channel Access Token");
  }
  const res = await fetchImpl(`${LINE_API_BASE}/info`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `เชื่อมต่อ LINE OA ไม่สำเร็จ (HTTP ${res.status}): ตรวจสอบ Channel Access Token${detail ? "" : ""}`,
    );
  }
  const info = (await res.json()) as Partial<OaBotInfo>;
  if (!info.userId || !info.displayName) {
    throw new Error("LINE Messaging API ตอบกลับข้อมูลบอทไม่ครบถ้วน");
  }
  return {
    userId: String(info.userId),
    basicId: info.basicId ? String(info.basicId) : undefined,
    displayName: String(info.displayName),
    pictureUrl: info.pictureUrl ? String(info.pictureUrl) : undefined,
  };
}

export class LineOaSession implements LineRuntime {
  readonly accountId: string;
  private state: LineState = "starting";
  private detail = "Connecting LINE OA";
  private displayName: string | null = null;
  private mid: string | null = null;
  private lastError: string | null = null;
  private readonly channelSecret: string;
  private readonly accessToken: string;
  private readonly mediaDir: string;
  private readonly avatarDir: string;
  private readonly publicBaseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly replyTokens = new Map<string, { token: string; receivedAt: number }>();
  private readonly profileCache = new Map<string, { name: string; pictureUrl: string; fetchedAt: number }>();
  private readonly publicMedia: Map<string, PublicMediaEntry>;

  constructor(
    private readonly db: ArchiveDb,
    dataDir: string,
    account: AccountRecord,
    options?: {
      publicBaseUrl?: string;
      fetchImpl?: typeof fetch;
      publicMedia?: Map<string, PublicMediaEntry>;
    },
  ) {
    this.accountId = account.id;
    this.channelSecret = account.oaChannelSecret;
    this.accessToken = account.oaAccessToken;
    this.displayName = account.displayName || null;
    this.mid = account.lineMid || null;
    this.publicBaseUrl = String(options?.publicBaseUrl || "").replace(/\/+$/, "");
    this.fetchImpl = options?.fetchImpl || globalThis.fetch;
    this.publicMedia = options?.publicMedia || new Map();

    ensurePrivateDir(dataDir);
    this.mediaDir = join(dataDir, "media");
    this.avatarDir = join(dataDir, "avatars");
    mkdirSync(this.mediaDir, { recursive: true, mode: 0o700 });
    mkdirSync(this.avatarDir, { recursive: true, mode: 0o700 });
  }

  getPublicStatus(): LinePublicStatus {
    return {
      state: this.state,
      detail: this.detail,
      displayName: this.displayName,
      mid: this.mid,
      qrSvg: null,
      pin: null,
      listening: this.state === "ready",
      lastError: this.lastError,
      device: "MESSAGING_API",
      legyEncrypted: false,
      accountId: this.accountId,
      kind: "oa",
    };
  }

  getKeepMemoMid(): string | null {
    return null;
  }

  async restore(): Promise<void> {
    this.state = "starting";
    this.detail = "Validating LINE OA credentials";
    try {
      const info = await validateOaCredentials(this.accessToken, this.fetchImpl);
      this.mid = info.userId;
      if (!this.displayName) {
        this.displayName = info.displayName;
      }
      this.db.updateAccountProfile(this.accountId, {
        displayName: this.displayName || info.displayName,
        lineMid: info.userId,
        avatarUrl: info.pictureUrl || "",
      });
      if (info.pictureUrl) {
        await this.downloadAndCacheAvatar(info.userId, info.pictureUrl);
        await this.downloadAndCacheAvatar(this.accountId, info.pictureUrl);
      }
      this.state = "ready";
      this.detail = "LINE OA Messaging API ready";
      this.lastError = null;
      logInfo("LINE OA ready", { accountId: this.accountId, displayName: this.displayName || "" });
    } catch (error) {
      this.state = "error";
      this.detail = "LINE OA connection error";
      this.lastError = error instanceof Error ? error.message : String(error);
      logError("LINE OA restore failed", error);
    }
  }

  async startQrLogin(): Promise<void> {
    // Not applicable for LINE OA (uses Channel Access Token + Secret)
  }

  async syncChats(_force = false): Promise<void> {
    // LINE Messaging API delivers chats via Webhook events; no pull-list API exists.
  }

  async fetchChatMessages(_chatId: string, _limit = 50, _force = false): Promise<void> {
    // Messages are archived in SQLite as they arrive via Webhook or are sent.
  }

  verifySignature(rawBody: Buffer, signatureHeader: string): boolean {
    if (!this.channelSecret || !signatureHeader) return false;
    const expected = createHmac("sha256", this.channelSecret).update(rawBody).digest("base64");
    const a = Buffer.from(expected, "utf8");
    const b = Buffer.from(String(signatureHeader).trim(), "utf8");
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }

  async handleWebhookPayload(payload: unknown): Promise<void> {
    if (!payload || typeof payload !== "object") return;
    const events = (payload as { events?: unknown[] }).events;
    if (!Array.isArray(events)) return;

    for (const rawEvent of events) {
      if (!rawEvent || typeof rawEvent !== "object") continue;
      try {
        await this.handleSingleEvent(rawEvent as Record<string, unknown>);
      } catch (error) {
        logError("Failed to process LINE OA webhook event", error);
      }
    }
  }

  private async handleSingleEvent(event: Record<string, unknown>): Promise<void> {
    const type = String(event.type || "");
    const source = (event.source || {}) as Record<string, unknown>;
    const sourceType = String(source.type || "user");
    const userId = source.userId ? String(source.userId) : "";
    const groupId = source.groupId ? String(source.groupId) : "";
    const roomId = source.roomId ? String(source.roomId) : "";

    let chatId = userId;
    let kind = "user";
    let chatType: ChatType = "friend";
    if (sourceType === "group" && groupId) {
      chatId = groupId;
      kind = "group";
      chatType = "group";
    } else if (sourceType === "room" && roomId) {
      chatId = roomId;
      kind = "room";
      chatType = "room";
    }
    if (!chatId) return;

    const timestamp = Number(event.timestamp || Date.now());
    const replyToken = event.replyToken ? String(event.replyToken) : "";
    if (replyToken && replyToken !== "00000000000000000000000000000000") {
      this.replyTokens.set(chatId, { token: replyToken, receivedAt: Date.now() });
    }

    // Resolve chat & sender names/avatars
    let chatName = chatId;
    let senderName = userId || chatId;
    if (sourceType === "group" && groupId) {
      const grp = await this.fetchGroupSummary(groupId);
      if (grp?.name) chatName = grp.name;
      if (userId) {
        const sender = await this.fetchUserProfile(userId);
        if (sender?.name) senderName = sender.name;
      }
    } else if (userId) {
      const prof = await this.fetchUserProfile(userId);
      if (prof?.name) {
        chatName = prof.name;
        senderName = prof.name;
      }
    }

    const existing = this.db.getChat(chatId, this.accountId);
    if (!existing || existing.name === chatId) {
      this.db.upsertChat(
        {
          id: chatId,
          name: chatName,
          kind,
          chatType,
          lastMessageAt: existing?.lastMessageAt || timestamp,
          lastPreview: existing?.lastPreview || "",
          unread: existing?.unread || 0,
          updatedAt: Date.now(),
        },
        this.accountId,
      );
    }

    if (type === "follow") {
      const msgId = `oa-follow-${timestamp}-${chatId.slice(-6)}`;
      this.db.upsertMessage(
        {
          id: msgId,
          chatId,
          fromId: userId || chatId,
          fromName: senderName,
          isMine: false,
          contentType: "NONE",
          text: "เพิ่มเพื่อนใหม่",
          createdAt: timestamp,
          mediaId: null,
        },
        { incrementUnread: true },
        this.accountId,
      );
      return;
    }

    if (type !== "message") return;
    const msg = (event.message || {}) as Record<string, unknown>;
    const rawMsgId = String(msg.id || `oa-${Date.now()}-${randomBytes(3).toString("hex")}`);
    const msgType = String(msg.type || "text");

    let contentType = "NONE";
    let text = "";
    let mediaId: string | null = null;
    let oaFileName = "";
    let oaFileSize: number | null = null;

    if (msgType === "text") {
      contentType = "NONE";
      text = String(msg.text || "");
    } else if (msgType === "image") {
      contentType = "IMAGE";
      text = "";
      mediaId = await this.downloadIncomingMedia(rawMsgId);
    } else if (msgType === "sticker") {
      contentType = "STICKER";
      text = "[สติกเกอร์]";
    } else if (msgType === "video") {
      contentType = "VIDEO";
      text = "[วิดีโอ]";
    } else if (msgType === "audio") {
      contentType = "AUDIO";
      text = "[ข้อความเสียง]";
    } else if (msgType === "file") {
      contentType = "FILE";
      const fileName = msg.fileName ? String(msg.fileName) : "";
      oaFileName = fileName;
      oaFileSize = Number(msg.fileSize) > 0 ? Number(msg.fileSize) : null;
      mediaId = await this.downloadIncomingMedia(rawMsgId, true);
      text = fileName ? `[ไฟล์] ${fileName}` : "[ไฟล์]";
    } else if (msgType === "location") {
      contentType = "LOCATION";
      const addr = msg.address ? String(msg.address) : msg.title ? String(msg.title) : "";
      text = addr ? `[ตำแหน่ง] ${addr}` : "[ตำแหน่ง]";
    } else {
      contentType = msgType.toUpperCase();
      text = `[${contentType}]`;
    }

    this.db.upsertMessage(
      {
        id: rawMsgId,
        chatId,
        fromId: userId || chatId,
        fromName: senderName,
        isMine: false,
        contentType,
        text,
        createdAt: timestamp,
        mediaId,
        fileName: oaFileName || null,
        fileSize: oaFileSize,
      },
      { incrementUnread: true },
      this.accountId,
    );
  }

  async sendText(chatId: string, text: string): Promise<{ id: string }> {
    const clean = text.trim();
    if (!clean) throw new Error("Message text is required");
    await this.dispatchLineMessages(chatId, [{ type: "text", text: clean }]);
    const id = `oa-out-${Date.now()}-${randomBytes(3).toString("hex")}`;
    this.db.upsertMessage(
      {
        id,
        chatId,
        fromId: this.mid || this.accountId,
        fromName: this.displayName || "LINE OA",
        isMine: true,
        contentType: "NONE",
        text: clean,
        createdAt: Date.now(),
        mediaId: null,
      },
      {},
      this.accountId,
    );
    return { id };
  }

  async sendImage(chatId: string, jpeg: Buffer, _filename: string): Promise<{ id: string }> {
    if (!this.publicBaseUrl) {
      throw new Error(
        "ส่งรูปจาก LINE OA ต้องตั้งค่า PUBLIC_BASE_URL (เช่น Cloudflare Tunnel) ก่อน",
      );
    }
    const id = `oa-img-${Date.now()}-${randomBytes(3).toString("hex")}`;
    const mediaId = `${this.accountId}-${id}`;
    const mediaPath = join(this.mediaDir, `${mediaId}.jpg`);
    writeFileSync(mediaPath, jpeg, { mode: 0o600 });
    chmodPrivate(mediaPath);

    const token = randomBytes(20).toString("hex");
    this.publicMedia.set(token, {
      path: mediaPath,
      mime: "image/jpeg",
      expiresAt: Date.now() + PUBLIC_MEDIA_TTL_MS,
    });
    const imageUrl = `${this.publicBaseUrl}/public-media/${token}`;

    await this.dispatchLineMessages(chatId, [
      {
        type: "image",
        originalContentUrl: imageUrl,
        previewImageUrl: imageUrl,
      },
    ]);

    this.db.upsertMessage(
      {
        id,
        chatId,
        fromId: this.mid || this.accountId,
        fromName: this.displayName || "LINE OA",
        isMine: true,
        contentType: "IMAGE",
        text: "",
        createdAt: Date.now(),
        mediaId,
      },
      {},
      this.accountId,
    );
    this.db.saveMedia(
      {
        id: mediaId,
        messageId: id,
        mime: "image/jpeg",
        path: mediaPath,
        createdAt: Date.now(),
      },
      this.accountId,
    );
    return { id };
  }

  async sendFile(
    _chatId: string,
    _input: { buffer: Buffer; filename: string; mimeType?: string },
  ): Promise<{ id: string }> {
    throw new Error(
      "LINE OA ผ่าน Messaging API ส่งไฟล์ทั่วไป (PDF, Word, Excel, ZIP ฯลฯ) ไม่ได้ รองรับเฉพาะข้อความ รูปภาพ วิดีโอ และเสียง",
    );
  }

  async ensureMedia(messageId: string): Promise<{ mediaId: string; mime: string; path: string }> {
    const cached =
      this.db.getMedia(messageId) ||
      this.db.getMediaByMessage(messageId) ||
      this.db.getMedia(`${this.accountId}-${messageId}`);
    if (cached && existsSync(cached.path)) {
      return { mediaId: cached.id, mime: cached.mime, path: cached.path };
    }
    throw new Error("Media not found");
  }

  async ensureAvatar(mid: string): Promise<{ path: string; mime: string } | null> {
    const candidates = [join(this.avatarDir, `${mid}.img`)];
    if (mid === this.accountId && this.mid) {
      candidates.push(join(this.avatarDir, `${this.mid}.img`));
    }
    if (mid === this.mid) {
      candidates.push(join(this.avatarDir, `${this.accountId}.img`));
    }
    for (const file of candidates) {
      if (existsSync(file)) {
        return { path: file, mime: "image/jpeg" };
      }
    }
    return null;
  }

  async shutdown(): Promise<void> {
    this.replyTokens.clear();
  }

  private async dispatchLineMessages(
    chatId: string,
    messages: Array<Record<string, unknown>>,
  ): Promise<void> {
    const cached = this.replyTokens.get(chatId);
    if (cached && Date.now() - cached.receivedAt < REPLY_TOKEN_TTL_MS) {
      this.replyTokens.delete(chatId);
      const replyRes = await this.fetchImpl(`${LINE_API_BASE}/message/reply`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.accessToken}`,
        },
        body: JSON.stringify({
          replyToken: cached.token,
          messages,
        }),
      });
      if (replyRes.ok) return;
      // If replyToken expired or already used, fall back to push
      if (replyRes.status !== 400) {
        const text = await replyRes.text().catch(() => "");
        throw new Error(`LINE OA reply failed (HTTP ${replyRes.status}): ${text}`);
      }
    }

    const pushRes = await this.fetchImpl(`${LINE_API_BASE}/message/push`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.accessToken}`,
      },
      body: JSON.stringify({
        to: chatId,
        messages,
      }),
    });
    if (!pushRes.ok) {
      const text = await pushRes.text().catch(() => "");
      throw new Error(`LINE OA push failed (HTTP ${pushRes.status}): ${text}`);
    }
  }

  private async fetchUserProfile(
    userId: string,
  ): Promise<{ name: string; pictureUrl: string } | null> {
    const cached = this.profileCache.get(userId);
    if (cached && Date.now() - cached.fetchedAt < 30 * 60_000) {
      return { name: cached.name, pictureUrl: cached.pictureUrl };
    }
    try {
      const res = await this.fetchImpl(`${LINE_API_BASE}/profile/${encodeURIComponent(userId)}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${this.accessToken}` },
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { displayName?: string; pictureUrl?: string };
      const name = String(data.displayName || userId);
      const pictureUrl = String(data.pictureUrl || "");
      this.profileCache.set(userId, { name, pictureUrl, fetchedAt: Date.now() });
      if (pictureUrl) {
        void this.downloadAndCacheAvatar(userId, pictureUrl);
      }
      return { name, pictureUrl };
    } catch {
      return null;
    }
  }

  private async fetchGroupSummary(
    groupId: string,
  ): Promise<{ name: string; pictureUrl: string } | null> {
    const cached = this.profileCache.get(groupId);
    if (cached && Date.now() - cached.fetchedAt < 30 * 60_000) {
      return { name: cached.name, pictureUrl: cached.pictureUrl };
    }
    try {
      const res = await this.fetchImpl(
        `${LINE_API_BASE}/group/${encodeURIComponent(groupId)}/summary`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${this.accessToken}` },
        },
      );
      if (!res.ok) return null;
      const data = (await res.json()) as { groupName?: string; pictureUrl?: string };
      const name = String(data.groupName || groupId);
      const pictureUrl = String(data.pictureUrl || "");
      this.profileCache.set(groupId, { name, pictureUrl, fetchedAt: Date.now() });
      if (pictureUrl) {
        void this.downloadAndCacheAvatar(groupId, pictureUrl);
      }
      return { name, pictureUrl };
    } catch {
      return null;
    }
  }

  private async downloadIncomingMedia(messageId: string, asFile = false): Promise<string | null> {
    try {
      const res = await this.fetchImpl(
        `${LINE_DATA_API_BASE}/message/${encodeURIComponent(messageId)}/content`,
        {
          method: "GET",
          headers: { Authorization: `Bearer ${this.accessToken}` },
        },
      );
      if (!res.ok) return null;
      const mime = res.headers.get("content-type") || "image/jpeg";
      const ext = asFile ? "bin" : mime.includes("png") ? "png" : mime.includes("gif") ? "gif" : "jpg";
      const mediaId = `${this.accountId}-${messageId}`;
      const mediaPath = join(this.mediaDir, `${mediaId}.${ext}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      writeFileSync(mediaPath, bytes, { mode: 0o600 });
      chmodPrivate(mediaPath);
      this.db.saveMedia(
        {
          id: mediaId,
          messageId,
          mime,
          path: mediaPath,
          createdAt: Date.now(),
        },
        this.accountId,
      );
      return mediaId;
    } catch (error) {
      logError("Failed to download LINE OA incoming media", error);
      return null;
    }
  }

  private async downloadAndCacheAvatar(key: string, url: string): Promise<void> {
    if (!key || !url) return;
    const dest = join(this.avatarDir, `${key}.img`);
    try {
      const res = await this.fetchImpl(url, { method: "GET" });
      if (!res.ok) return;
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > 0 && bytes.length < 5 * 1024 * 1024) {
        writeFileSync(dest, bytes, { mode: 0o600 });
        chmodPrivate(dest);
      }
    } catch {
      // Ignore avatar download failure
    }
  }

  async listChatNotes(_chatId: string): Promise<ChatNotesResult> {
    return {
      notes: [],
      notice: "บัญชี LINE OA (Messaging API) ไม่รองรับการดึงโน้ตในแชท",
    };
  }

  async listChatAlbums(_chatId: string): Promise<ChatAlbumsResult> {
    return {
      albums: [],
      notice: "บัญชี LINE OA (Messaging API) ไม่รองรับการดึงอัลบั้มรูปในแชท",
    };
  }

  async listAlbumPhotos(chatId: string, albumId: string): Promise<ChatAlbumDetailResult> {
    return {
      albumId,
      chatId,
      photos: [],
      notice: "บัญชี LINE OA (Messaging API) ไม่รองรับการดึงอัลบั้มรูปในแชท",
    };
  }

  async ensureNoteMedia(): Promise<{ path: string; mime: string }> {
    throw new Error("บัญชี LINE OA ไม่รองรับรูปภาพจากโน้ต");
  }

  async ensureAlbumPhoto(): Promise<{ path: string; mime: string }> {
    throw new Error("บัญชี LINE OA ไม่รองรับรูปภาพจากอัลบั้ม");
  }
}
