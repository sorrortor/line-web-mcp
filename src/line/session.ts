import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  Client,
  TalkMessage,
  loginWithAuthToken,
  loginWithQR,
  loginWithPassword,
} from "@evex-dev/linejs";
import QRCode from "qrcode";
import { DEFAULT_ACCOUNT_ID, compareMessageIds, readCountForMessage, type ArchiveDb, type ChatType, type MessageRecord } from "../db.js";
import { logError, logInfo } from "../log.js";
import { IntervalLimiter, withBackoff } from "../rate-limit.js";
import { chmodPrivate, ensurePrivateDir } from "../secure-fs.js";
import { SecureFileStorage } from "./storage.js";
import { VoiceCallManager } from "./call-manager.js";
import { MAX_VIDEO_BYTES, detectVideoMime, extractVideoMetaAndThumbnail } from "../media/video.js";
import type { AlbumPhotoItem, CallStatusSnapshot, ChatAlbumDetailResult, ChatAlbumItem, ChatAlbumsResult, ChatMemberItem, ChatMembersResult, ChatNoteItem, ChatNotesResult, LinePublicStatus, LineRuntime, LineState, MeetingLinkResult, MentionInput, NoteMediaItem } from "./types.js";

const TOKEN_KEY = "userAuthToken";
const CHATS_SYNC_TTL_MS = 60_000;
const MESSAGES_FETCH_TTL_MS = 60_000;
const NOTE_CHANNEL_ID = "1655599932";
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** Keeps a basename only, strips control characters and path separators. */
export function safeAttachmentName(name: string): string {
  let n = String(name || "").split(/[\\/]/).pop() || "";
  n = n.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!n || n === "." || n === "..") n = "file";
  return n.slice(0, 200);
}

export function safeExtension(name: string): string {
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(String(name || ""));
  return m ? m[1].toLowerCase() : "";
}

export function fileMetaFromMetadata(
  meta: Record<string, string> | undefined,
): { fileName: string | null; fileSize: number | null } {
  const m = meta || {};
  const fileName = m.FILE_NAME || m.fileName || "";
  const size = Number(m.FILE_SIZE || m.fileSize || 0);
  return {
    fileName: fileName ? String(fileName) : null,
    fileSize: Number.isFinite(size) && size > 0 ? size : null,
  };
}


/** LINE Meeting links are opened as https://line.me/R/meeting/<urlId>. */
export const LINE_MEETING_URL_PREFIX = "https://line.me/R/meeting/";

function asTrimmedString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text : null;
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

/**
 * createGroupCallUrl returns CreateGroupCallUrlResponse:
 *   { url: GroupCallUrl } where GroupCallUrl is { urlId, title, createdTimeMillis }.
 * response.url is therefore an object, not a URL string. Never String() an object.
 */
export function parseGroupCallUrlResponse(response: unknown): { url: string; ticket: string } {
  let foundUrl: string | null = null;
  let foundTicket: string | null = null;
  const seen = new Set<unknown>();

  const visit = (node: unknown, depth: number): void => {
    if (node == null || depth > 6) return;
    if (typeof node === "string") {
      const text = node.trim();
      if (!foundUrl && isHttpUrl(text)) foundUrl = text;
      return;
    }
    if (typeof node !== "object") return;
    if (seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    const rec = node as Record<string, unknown>;
    for (const key of ["urlId", "ticket", "groupCallUrlTicket"]) {
      const text = asTrimmedString(rec[key]);
      if (text && !foundTicket) {
        foundTicket = isHttpUrl(text) ? (text.split("/").filter(Boolean).pop() || text) : text;
      }
    }
    const urlField = asTrimmedString(rec.url);
    if (urlField) {
      if (isHttpUrl(urlField)) {
        if (!foundUrl) foundUrl = urlField;
      } else if (!foundTicket) {
        foundTicket = urlField;
      }
    }
    for (const value of Object.values(rec)) visit(value, depth + 1);
  };

  visit(response, 0);

  const httpUrl: string = foundUrl || "";
  let ticket: string = foundTicket || "";
  if (!ticket && httpUrl) {
    ticket = httpUrl.split("/").filter(Boolean).pop() || "";
  }
  const url = httpUrl || (ticket ? LINE_MEETING_URL_PREFIX + encodeURIComponent(ticket) : "");
  if (!url || !isHttpUrl(url) || url.includes("[object Object]")) {
    throw new Error("สร้างลิงก์ LINE Meeting ไม่สำเร็จ");
  }
  return { url, ticket };
}

export class LineSession implements LineRuntime {
  private client: Client | null = null;
  private state: LineState = "starting";
  private detail = "Starting";
  private qrSvg: string | null = null;
  private pin: string | null = null;
  private lastError: string | null = null;
  private listening = false;
  private loginInFlight = false;
  private loginEpoch = 0;
  loginMethod: "qr" | "email" | null = null;
  private displayName: string | null = null;
  private mid: string | null = null;
  private names = new Map<string, string>();
  private chatTypes = new Map<string, ChatType>();
  private liveMessages = new Map<string, TalkMessage>();
  private syncChatsInFlight: Promise<void> | null = null;
  private lastChatsSyncAt = 0;
  private fetchMessagesInFlight = new Map<string, Promise<void>>();
  private lastChatFetchAt = new Map<string, number>();
  private mediaInFlight = new Map<string, Promise<{ mediaId: string; mime: string; path: string }>>();
  private healthTimer: NodeJS.Timeout | null = null;
  private readonly writeLimiter: IntervalLimiter;
  private readonly readLimiter: IntervalLimiter;
  private readonly storage: SecureFileStorage;
  private readonly mediaDir: string;
  private readonly avatarDir: string;
  private readonly noteMediaDir: string;
  private readonly albumMediaDir: string;
  private avatarInFlight = new Map<string, Promise<{ path: string; mime: string } | null>>();
  private noteMediaInFlight = new Map<string, Promise<{ path: string; mime: string }>>();
  private albumMediaInFlight = new Map<string, Promise<{ path: string; mime: string }>>();
  private noteChannelToken: string | null = null;
  private otoGroupIds = new Map<string, string>();
  private otoSyncInFlight: Promise<void> | null = null;
  private lastOtoSyncAt = 0;
  /** chatId -> lastMessageAt at the moment this app marked the chat read/answered. */
  private localReadAt = new Map<string, number>();
  /** chatId -> last message id already sent to LINE via sendChatChecked. */
  private checkedMessageIds = new Map<string, string>();
  private memberCache = new Map<string, { at: number; result: ChatMembersResult }>();
  private pendingSave = Promise.resolve();
  private readonly callManager: VoiceCallManager;
  private readonly meetingCache = new Map<string, MeetingLinkResult>();
  readonly accountId: string;

  constructor(
    private readonly db: ArchiveDb,
    dataDir: string,
    minIntervalMs: number,
    options?: { accountId?: string; storagePath?: string },
  ) {
    this.accountId = options?.accountId || DEFAULT_ACCOUNT_ID;
    this.writeLimiter = new IntervalLimiter(minIntervalMs);
    this.readLimiter = new IntervalLimiter(Math.min(minIntervalMs, 80));
    ensurePrivateDir(dataDir);
    this.callManager = new VoiceCallManager(dataDir);
    this.mediaDir = join(dataDir, "media");
    this.avatarDir = join(dataDir, "avatars");
    mkdirSync(this.avatarDir, { recursive: true, mode: 0o700 });
    mkdirSync(this.mediaDir, { recursive: true, mode: 0o700 });
    this.noteMediaDir = join(dataDir, "note-media");
    this.albumMediaDir = join(dataDir, "album-media");
    mkdirSync(this.noteMediaDir, { recursive: true, mode: 0o700 });
    mkdirSync(this.albumMediaDir, { recursive: true, mode: 0o700 });
    const storagePath =
      options?.storagePath ||
      (this.accountId === DEFAULT_ACCOUNT_ID
        ? join(dataDir, "line-storage.json")
        : join(dataDir, "accounts", this.accountId, "line-storage.json"));
    this.storage = new SecureFileStorage(storagePath);
    this.seedNamesFromDb();
  }

  private seedNamesFromDb(): void {
    try {
      for (const chat of this.db.listChats("", this.accountId)) {
        if (chat.name && chat.name !== chat.id) {
          this.names.set(chat.id, chat.name);
        }
        if (chat.chatType) {
          this.chatTypes.set(chat.id, chat.chatType);
        }
      }
    } catch {
      // Ignore on fresh DB
    }
  }

  getPublicStatus(): LinePublicStatus {
    return {
      state: this.state,
      detail: this.detail,
      displayName: this.displayName,
      mid: this.mid,
      qrSvg: this.qrSvg,
      pin: this.pin,
      loginMethod: this.loginMethod,
      listening: this.listening,
      lastError: this.lastError,
      device: "ANDROIDSECONDARY",
      legyEncrypted: false,
      accountId: this.accountId,
      kind: "personal",
    };
  }

  getKeepMemoMid(): string | null {
    return this.state === "ready" ? this.mid : null;
  }

  async restore(): Promise<void> {
    this.state = "starting";
    this.detail = "Checking saved LINE session";
    const saved = await this.storage.get(TOKEN_KEY);
    if (typeof saved !== "string" || !saved) {
      this.markNeedsLogin("No saved LINE session. Start QR login from this page.");
      return;
    }
    try {
      const client = await this.writeLimiter.schedule(() =>
        loginWithAuthToken(saved, this.clientInit()),
      );
      await this.onLoggedIn(client);
    } catch (error) {
      this.markExpired(
        "Saved LINE session is no longer valid. Start QR login again. Automatic re-login is disabled.",
        error,
      );
    }
  }

  async startQrLogin(): Promise<void> {
    if (this.loginInFlight) return;
    if (this.state === "ready") return;
    this.loginInFlight = true;
    this.loginMethod = "qr";
    this.state = "qr_pending";
    this.detail = "Waiting for QR scan";
    this.lastError = null;
    this.pin = null;
    this.qrSvg = null;

    void this.runQrLogin();
  }


  /** Starts LINE email + password login. The password is used only for this call and is never stored or logged. */
  async startEmailLogin(email: string, password: string): Promise<void> {
    if (this.state === "ready") return;
    if (this.loginInFlight) throw new Error("กำลังเข้าสู่ระบบอยู่แล้ว กรุณารอหรือกดยกเลิกก่อน");
    this.loginEpoch += 1;
    this.loginInFlight = true;
    this.loginMethod = "email";
    this.state = "email_pending";
    this.detail = "กำลังเข้าสู่ระบบด้วยอีเมล";
    this.lastError = null;
    this.pin = null;
    this.qrSvg = null;
    void this.runEmailLogin(email, password, this.loginEpoch);
  }

  private async runEmailLogin(email: string, password: string, epoch: number): Promise<void> {
    try {
      const client = await loginWithPassword(
        {
          email,
          password,
          onPincodeRequest: (pin: string) => {
            if (epoch !== this.loginEpoch) return;
            this.pin = pin;
            this.state = "pin_pending";
            this.detail = "Enter this PIN in the LINE app";
          },
        },
        this.clientInit(),
      );
      password = "";
      if (epoch !== this.loginEpoch) {
        await this.discardLateLogin();
        return;
      }
      await this.onLoggedIn(client);
    } catch (error) {
      password = "";
      if (epoch !== this.loginEpoch) return;
      this.loginMethod = null;
      this.markNeedsLogin(describeEmailLoginError(error), error);
    } finally {
      password = "";
      if (epoch === this.loginEpoch) this.loginInFlight = false;
    }
  }

  /** Stops a pending QR/email login. A login that finishes afterwards is discarded. */
  async cancelLogin(): Promise<void> {
    if (this.state === "ready") return;
    this.loginEpoch += 1;
    this.loginInFlight = false;
    this.loginMethod = null;
    this.pin = null;
    this.qrSvg = null;
    this.state = "needs_login";
    this.detail = "Login cancelled";
    this.lastError = null;
  }

  private async discardLateLogin(): Promise<void> {
    try {
      await this.storage.clear();
    } catch {
      // Best effort: a cancelled login must not leave a saved session behind.
    }
  }

  async syncChats(force = false): Promise<void> {
    if (this.syncChatsInFlight) return this.syncChatsInFlight;
    const now = Date.now();
    if (!force && now - this.lastChatsSyncAt < CHATS_SYNC_TTL_MS && this.db.listChats("", this.accountId).length > 0) {
      return;
    }

    const run = (async () => {
      const client = this.requireClient();
      // Only real active conversations (LINE "Chat" tab) come from message boxes.
      // Do NOT dump every joined group / friend here.
      const boxes = await this.fetchActiveMessageBoxes(client);
      if (boxes.length === 0) {
        logInfo("Message box sync returned no active chats; keeping current chat list");
        return;
      }

      type BoxInfo = {
        id: string;
        lastMessageAt: number;
        lastPreview: string;
        unread: number;
        lastMessageId: string;
        lastFromSelf: boolean;
      };
      const selfAnswered: Array<{ id: string; lastMessageId: string }> = [];
      const infos: BoxInfo[] = [];
      for (const box of boxes) {
        const id = String(box.id || "");
        if (!id) continue;
        if (isHiddenBox(box)) continue;
        const last = pickLastMessage(box);
        let lastMessageAt = 0;
        let lastPreview = "";
        let lastFrom = "";
        let lastMessageId = "";
        if (last) {
          const decoded = await this.decodeBoxMessage(client, last);
          lastMessageAt = toNumber(decoded.createdTime) || toNumber(box.lastDeliveredMessageId?.deliveredTime);
          lastPreview = previewFor(decoded.contentType, decoded.text);
          lastFrom = String((decoded as { from?: unknown }).from || (last as { from?: unknown }).from || "");
          lastMessageId = String(decoded.id || last.id || "");
        } else {
          lastMessageAt = toNumber(box.lastDeliveredMessageId?.deliveredTime);
        }
        if (!lastMessageId && box.lastDeliveredMessageId?.messageId != null) {
          lastMessageId = String(box.lastDeliveredMessageId.messageId);
        }
        let unread = Math.max(0, toNumber(box.unreadCount));
        let lastFromSelf = Boolean(this.mid && lastFrom && lastFrom === this.mid);
        if (!lastFrom) {
          // Sender unknown (e.g. could not decode): fall back to our local copy.
          const localLatest = this.db.getLatestMessage(id, this.accountId);
          if (localLatest && localLatest.isMine && localLatest.createdAt >= lastMessageAt) lastFromSelf = true;
        }
        if (lastFromSelf) {
          // The newest message is ours, so everything before it has been seen.
          if (unread > 0 && lastMessageId) selfAnswered.push({ id, lastMessageId });
          unread = 0;
        } else {
          const readAt = this.localReadAt.get(id);
          if (readAt != null) {
            if (lastMessageAt <= readAt) {
              // Opened/answered in this app; don't let a stale server count resurrect the badge.
              unread = 0;
            } else {
              this.localReadAt.delete(id);
            }
          }
        }
        infos.push({
          id,
          lastMessageAt,
          lastPreview,
          unread,
          lastMessageId,
          lastFromSelf,
        });
      }
      if (infos.length === 0) {
        logInfo("Message box sync had no visible chats; keeping current chat list");
        return;
      }

      await this.resolveNamesFor(client, infos.map((info) => info.id));

      const ts = Date.now();
      for (const info of infos) {
        const existing = this.db.getChat(info.id, this.accountId);
        const cachedName = this.names.get(info.id);
        const name =
          cachedName ||
          (existing?.name && existing.name !== info.id ? existing.name : "") ||
          info.id;
        const chatType =
          this.chatTypes.get(info.id) ||
          existing?.chatType ||
          classifyContactChatType(info.id);
        this.db.upsertChat({
          id: info.id,
          name,
          kind: kindFromMid(info.id),
          chatType,
          lastMessageAt: info.lastMessageAt,
          lastPreview: info.lastPreview || existing?.lastPreview || "",
          unread: info.unread === 0 && this.db.isManualUnread(info.id, this.accountId) ? 1 : info.unread,
          updatedAt: ts,
        }, this.accountId);
      }
      const pruned = this.db.pruneChatsNotIn(infos.map((info) => info.id), this.accountId);
      for (const item of selfAnswered) {
        void this.sendChatChecked(item.id, item.lastMessageId);
      }
      logInfo("Active chat sync complete", { chats: infos.length, pruned });
      this.lastChatsSyncAt = Date.now();
    })();

    this.syncChatsInFlight = run;
    try {
      await run;
    } finally {
      this.syncChatsInFlight = null;
    }
  }

  async fetchChatMessages(chatId: string, limit = 40, force = false): Promise<void> {
    const existingFlight = this.fetchMessagesInFlight.get(chatId);
    if (existingFlight) return existingFlight;

    const lastAt = this.lastChatFetchAt.get(chatId) || 0;
    if (!force && Date.now() - lastAt < MESSAGES_FETCH_TTL_MS) {
      return;
    }

    const run = (async () => {
      try {
        const client = this.requireClient();
        // Works for every message-box id: 1-on-1 friend/OA (u...), group (c...), room (r...).
        // client.getChat() only works for groups and throws
        // "Cannot read properties of undefined (reading 'chatMid')" for u... chats.
        const rawMessages = await this.readCall(() =>
          client.base.talk.getRecentMessagesV2({
            messageBoxId: chatId,
            messagesCount: limit,
          }),
        );
        const list = Array.isArray(rawMessages) ? rawMessages : [];
        for (const raw of list) {
          const normalized = normalizeTalkRaw(raw);
          if (!normalized || !normalized.id) continue;
          try {
            const message = await TalkMessage.fromRawTalk(normalized as never, client);
            await this.archiveTalkMessage(message, false, chatId);
          } catch (error) {
            logError("Could not decode a fetched message; storing it without decryption", error);
            this.archiveRawMessage(chatId, normalized);
          }
        }
      } finally {
        this.lastChatFetchAt.set(chatId, Date.now());
      }
    })();

    this.fetchMessagesInFlight.set(chatId, run);
    try {
      await run;
    } finally {
      this.fetchMessagesInFlight.delete(chatId);
    }
  }

  async sendText(
    chatId: string,
    text: string,
    mentions?: MentionInput[],
    replyToMessageId?: string,
  ): Promise<{ id: string }> {
    const client = this.requireClient();
    const startedAt = Date.now();
    const mentionMeta = buildMentionMetadata(text, mentions);
    const extra: { contentMetadata?: { MENTION: string }; relatedMessageId?: string } = mentionMeta
      ? { contentMetadata: { MENTION: mentionMeta } }
      : {};
    if (replyToMessageId && /^\d+$/.test(replyToMessageId)) extra.relatedMessageId = replyToMessageId;
    // Send straight to the chat mid so groups, rooms, friends and OAs all work
    // (client.getChat() only supports groups).
    let sent: unknown;
    try {
      sent = await this.writeCall(() =>
        client.base.talk.sendMessage({ to: chatId, text, e2ee: true, ...extra }),
      );
    } catch (error) {
      if (!isE2EEUnavailableError(error)) throw error;
      // Chat cannot use E2EE (missing keys / Letter Sealing off): send plainly.
      logInfo("E2EE send unavailable for this chat; sending without E2EE");
      sent = await this.writeCall(() =>
        client.base.talk.sendMessage({ to: chatId, text, e2ee: false, ...extra }),
      );
    }
    // LINE has accepted the message at this point. Never report failure just
    // because the response could not be parsed/decrypted.
    const id = await this.recordSentMessage(client, chatId, sent, {
      text,
      contentType: "NONE",
      startedAt,
    });
    if (mentionMeta) this.db.setMessageMentions(id, mentionMeta, this.accountId);
    if (extra.relatedMessageId) this.db.setMessageReplyTo(id, extra.relatedMessageId, this.accountId);
    this.noteOwnMessageSent(chatId, id);
    return { id };
  }

  async sendImage(chatId: string, jpeg: Buffer, filename: string): Promise<{ id: string }> {
    const client = this.requireClient();
    const startedAt = Date.now();
    const blob = new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" });
    const raw = await this.writeCall(() =>
      client.base.obs.uploadMediaByE2EE({
        to: chatId,
        oType: "image",
        data: blob,
        filename,
      }),
    );
    const id = await this.recordSentMessage(client, chatId, raw, {
      text: "",
      contentType: "IMAGE",
      startedAt,
    });
    const mediaPath = join(this.mediaDir, `${id}.jpg`);
    writeFileSync(mediaPath, jpeg, { mode: 0o600 });
    chmodPrivate(mediaPath);
    this.db.saveMedia({
      id,
      messageId: id,
      mime: "image/jpeg",
      path: mediaPath,
      createdAt: Date.now(),
    }, this.accountId);
    this.noteOwnMessageSent(chatId, id);
    return { id };
  }


  /** Sends a LINE sticker (contentType STICKER with STKID / STKPKGID / STKVER). */
  async sendSticker(chatId: string, sticker: { id: string; packageId: string; version?: string }): Promise<{ id: string }> {
    const client = this.requireClient();
    if (!/^\d{1,20}$/.test(sticker.id) || !/^\d{1,20}$/.test(sticker.packageId)) {
      throw new Error("สติกเกอร์ไม่ถูกต้อง");
    }
    const startedAt = Date.now();
    const contentMetadata: Record<string, string> = {
      STKID: sticker.id,
      STKPKGID: sticker.packageId,
      STKVER: sticker.version && /^\d{1,10}$/.test(sticker.version) ? sticker.version : "1",
    };
    let sent: unknown;
    try {
      sent = await this.writeCall(() =>
        client.base.talk.sendMessage({ to: chatId, contentType: "STICKER", contentMetadata, e2ee: false }),
      );
    } catch (error) {
      if (!isE2EEUnavailableError(error)) throw error;
      sent = await this.writeCall(() =>
        client.base.talk.sendMessage({ to: chatId, contentType: "STICKER", contentMetadata }),
      );
    }
    const id = await this.recordSentMessage(client, chatId, sent, {
      text: "",
      contentType: "STICKER",
      startedAt,
    });
    this.db.setMessageSticker(
      id,
      JSON.stringify({ id: sticker.id, packageId: sticker.packageId, version: contentMetadata.STKVER }),
      this.accountId,
    );
    this.noteOwnMessageSent(chatId, id);
    return { id };
  }

  /**
   * Sends a generic file (PDF, Office document, ZIP, TXT, ...) as a LINE FILE message.
   * Primary path: E2EE media upload (same as images). If this chat cannot use
   * E2EE, fall back to a plain OBS upload in "reqseq" mode, which makes the LINE
   * server create the FILE message itself (so the file is never sent twice).
   */
  async sendFile(
    chatId: string,
    input: { buffer: Buffer; filename: string; mimeType?: string },
  ): Promise<{ id: string }> {
    const client = this.requireClient();
    const buffer = input.buffer;
    const filename = safeAttachmentName(input.filename);
    if (!buffer.length) throw new Error("ไฟล์ว่างเปล่า ส่งไม่ได้");
    if (buffer.length > MAX_FILE_BYTES) {
      throw new Error("ไฟล์ใหญ่เกิน " + Math.round(MAX_FILE_BYTES / (1024 * 1024)) + " MB ส่งไม่ได้");
    }
    const startedAt = Date.now();
    const mime = input.mimeType && /^[\w.+-]+\/[\w.+-]+$/.test(input.mimeType)
      ? input.mimeType
      : "application/octet-stream";
    const blob = new Blob([new Uint8Array(buffer)], { type: mime });
    let raw: unknown;
    let plain = false;
    try {
      raw = await this.writeCall(() =>
        client.base.obs.uploadMediaByE2EE({
          to: chatId,
          oType: "file",
          data: blob,
          filename,
        }),
      );
    } catch (error) {
      if (!isE2EEUnavailableError(error) && !/Invalid mid/i.test(error instanceof Error ? error.message : String(error))) {
        throw error;
      }
      logInfo("E2EE file send unavailable for this chat; uploading without E2EE");
      plain = true;
      const uploaded = await this.writeCall(() =>
        client.base.obs.uploadObjTalk(chatId, "file", blob, undefined, filename),
      );
      if (!uploaded || !uploaded.objId) {
        throw new Error("อัปโหลดไฟล์ไปยัง LINE ไม่สำเร็จ");
      }
      raw = { id: uploaded.objId };
    }
    const id = await this.recordSentMessage(client, chatId, raw, {
      text: "",
      contentType: "FILE",
      startedAt,
    });
    const ext = safeExtension(filename);
    const mediaPath = join(this.mediaDir, id.replace(/[^A-Za-z0-9_-]/g, "") + ".file" + (ext ? "." + ext : ""));
    writeFileSync(mediaPath, buffer, { mode: 0o600 });
    chmodPrivate(mediaPath);
    this.db.upsertMessage({
      id,
      chatId,
      fromId: this.mid || "self",
      fromName: this.displayName || this.mid || "Me",
      isMine: true,
      contentType: "FILE",
      text: "",
      createdAt: Date.now(),
      mediaId: id,
      fileName: filename,
      fileSize: buffer.length,
    }, {}, this.accountId);
    this.db.saveMedia({
      id,
      messageId: id,
      mime,
      path: mediaPath,
      createdAt: Date.now(),
    }, this.accountId);
    void plain;
    this.noteOwnMessageSent(chatId, id);
    return { id };
  }

  /**
   * Sends a video file (MP4, MOV, M4V, WebM) as a LINE VIDEO message.
   * Primary path: E2EE chunked video upload with JPEG preview thumbnail and duration.
   * Fallback path (chats without E2EE): plain OBS uploadObjTalk("video").
   */
  async sendVideo(
    chatId: string,
    input: {
      buffer: Buffer;
      filename: string;
      mimeType?: string;
      thumbnail?: Buffer;
      durationMs?: number | null;
    },
  ): Promise<{ id: string }> {
    const client = this.requireClient();
    const buffer = input.buffer;
    const filename = safeAttachmentName(input.filename || "video.mp4");
    if (!buffer.length) throw new Error("ไฟล์วิดีโอว่างเปล่า ส่งไม่ได้");
    if (buffer.length > MAX_VIDEO_BYTES) {
      throw new Error("วิดีโอใหญ่เกิน " + Math.round(MAX_VIDEO_BYTES / (1024 * 1024)) + " MB ส่งไม่ได้");
    }
    const startedAt = Date.now();
    let thumbnail = input.thumbnail;
    let durationMs = input.durationMs ?? null;
    let mime = input.mimeType && /^video\/[\w.+-]+$/.test(input.mimeType)
      ? input.mimeType
      : detectVideoMime(filename, buffer);
    if (!thumbnail || !thumbnail.length) {
      const meta = await extractVideoMetaAndThumbnail(buffer, filename);
      thumbnail = meta.thumbnail;
      if (durationMs === null) durationMs = meta.durationMs;
      if (!input.mimeType) mime = meta.mimeType;
    }

    const videoBlob = new Blob([new Uint8Array(buffer)], { type: mime });
    const previewBlob = new Blob([new Uint8Array(thumbnail)], { type: "image/jpeg" });
    let raw: unknown;
    try {
      raw = await this.writeCall(() =>
        client.base.obs.uploadMediaByE2EE({
          to: chatId,
          oType: "video",
          data: videoBlob,
          filename,
          preview: previewBlob,
          durationMs: durationMs && durationMs > 0 ? durationMs : undefined,
        }),
      );
    } catch (error) {
      if (!isE2EEUnavailableError(error) && !/Invalid mid/i.test(error instanceof Error ? error.message : String(error))) {
        throw error;
      }
      logInfo("E2EE video send unavailable for this chat; uploading without E2EE");
      const uploaded = await this.writeCall(() =>
        client.base.obs.uploadObjTalk(chatId, "video", videoBlob, undefined, filename, durationMs ?? undefined),
      );
      if (!uploaded || !uploaded.objId) {
        throw new Error("อัปโหลดวิดีโอไปยัง LINE ไม่สำเร็จ");
      }
      raw = { id: uploaded.objId };
    }

    const id = await this.recordSentMessage(client, chatId, raw, {
      text: "",
      contentType: "VIDEO",
      startedAt,
    });
    const ext = safeExtension(filename) || "mp4";
    const mediaPath = join(this.mediaDir, id.replace(/[^A-Za-z0-9_-]/g, "") + "." + ext);
    writeFileSync(mediaPath, buffer, { mode: 0o600 });
    chmodPrivate(mediaPath);
    this.db.upsertMessage({
      id,
      chatId,
      fromId: this.mid || "self",
      fromName: this.displayName || this.mid || "Me",
      isMine: true,
      contentType: "VIDEO",
      text: "",
      createdAt: Date.now(),
      mediaId: id,
      fileName: filename,
      fileSize: buffer.length,
    }, {}, this.accountId);
    this.db.saveMedia({
      id,
      messageId: id,
      mime,
      path: mediaPath,
      createdAt: Date.now(),
    }, this.accountId);
    this.noteOwnMessageSent(chatId, id);
    return { id };
  }

  getCallStatus(): CallStatusSnapshot {
    return this.callManager.getStatus();
  }

  onCallStatusChange(listener: (status: CallStatusSnapshot) => void): () => void {
    return this.callManager.onStatusChange(listener);
  }

  async startVoiceCall(peerMid: string, peerName?: string): Promise<CallStatusSnapshot> {
    const client = this.requireClient();
    const resolvedName = peerName || this.db.getChat(peerMid, this.accountId)?.name || peerMid;
    return this.callManager.startOutgoingCall(client, peerMid, resolvedName);
  }

  async answerVoiceCall(): Promise<CallStatusSnapshot> {
    const client = this.requireClient();
    return this.callManager.answerIncomingCall(client);
  }

  async rejectVoiceCall(): Promise<CallStatusSnapshot> {
    return this.callManager.rejectCall();
  }

  async hangupVoiceCall(): Promise<CallStatusSnapshot> {
    return this.callManager.hangupCall();
  }

  setCallMuted(muted: boolean): CallStatusSnapshot {
    return this.callManager.setMuted(muted);
  }

  pushCallMicPcm(pcm: Int16Array): void {
    this.callManager.pushMicPcm(pcm);
  }

  subscribeCallSpeakerPcm(listener: (pcm: Int16Array) => void): () => void {
    return this.callManager.subscribeSpeakerPcm(listener);
  }

  getMeetingLink(chatId: string): MeetingLinkResult | null {
    return this.meetingCache.get(chatId) || null;
  }

  async createMeetingLink(
    chatId: string,
    opts?: { title?: string; sendToChat?: boolean },
  ): Promise<MeetingLinkResult> {
    const client = this.requireClient();
    const chat = this.db.getChat(chatId, this.accountId);
    const title = (opts?.title || "").trim() || (chat?.name ? "LINE Meeting — " + chat.name : "LINE Meeting");
    const response = await this.writeCall(() =>
      client.call.createGroupCallUrl({ request: { title } } as never),
    ) as unknown as Record<string, unknown>;

    const { url, ticket } = parseGroupCallUrlResponse(response);

    const result: MeetingLinkResult = {
      url,
      ticket,
      title,
      chatId,
    };
    this.meetingCache.set(chatId, result);

    if (opts?.sendToChat) {
      const sent = await this.sendText(chatId, "ลิงก์วิดีโอคอล LINE Meeting: " + url);
      result.sentMessageId = sent.id;
    }
    return result;
  }


  /**
   * Stores a message that LINE accepted. Uses the send response when it is
   * usable, otherwise finds the echo saved by the listener / recent history,
   * and finally stores a local copy so the UI always shows the sent message.
   */
  private async recordSentMessage(
    client: Client,
    chatId: string,
    sent: unknown,
    info: { text: string; contentType: string; startedAt: number },
  ): Promise<string> {
    const normalized = normalizeTalkRaw(sent);
    if (normalized && normalized.id) {
      try {
        const message = await TalkMessage.fromRawTalk(
          { ...normalized, to: normalized.to || chatId } as never,
          client,
        );
        await this.archiveTalkMessage(message, false, chatId);
        if (info.text && !message.text) {
          this.db.upsertMessage({
            id: String(normalized.id),
            chatId,
            fromId: this.mid || String(normalized.from || "self"),
            fromName: this.displayName || this.mid || "Me",
            isMine: true,
            contentType: info.contentType,
            text: info.text,
            createdAt: toNumber(normalized.createdTime) || Date.now(),
            mediaId: null,
          }, {}, this.accountId);
        }
        return String(normalized.id);
      } catch (error) {
        logError("Sent message response could not be decoded; saving it directly", error);
        this.archiveRawMessage(chatId, { ...normalized, text: info.text || normalized.text }, true);
        return String(normalized.id);
      }
    }

    // Response had no message body: look for the echo (listener or history).
    const matches = (m: MessageRecord) =>
      m.isMine &&
      m.createdAt >= info.startedAt - 15_000 &&
      (info.contentType === "IMAGE" || info.contentType === "FILE"
        ? m.contentType === info.contentType
        : m.text === info.text);
    const fromDb = this.db
      .listMessages(chatId, 20)
      .find((m) => matches(m) && !m.id.startsWith("local-sent-"));
    if (fromDb) return fromDb.id;
    try {
      const recent = await this.readCall(() =>
        client.base.talk.getRecentMessagesV2({ messageBoxId: chatId, messagesCount: 5 }),
      );
      for (const raw of Array.isArray(recent) ? recent : []) {
        const item = normalizeTalkRaw(raw);
        if (!item || !item.id) continue;
        try {
          const message = await TalkMessage.fromRawTalk(item as never, client);
          await this.archiveTalkMessage(message, false, chatId);
        } catch {
          this.archiveRawMessage(chatId, item);
        }
      }
      const found = this.db
        .listMessages(chatId, 20)
        .find((m) => matches(m) && !m.id.startsWith("local-sent-"));
      if (found) return found.id;
    } catch (error) {
      logError("Could not look up the sent message in recent history", error);
    }

    const localId = `local-sent-${info.startedAt}-${Math.random().toString(36).slice(2, 8)}`;
    this.db.upsertMessage({
      id: localId,
      chatId,
      fromId: this.mid || "self",
      fromName: this.displayName || this.mid || "Me",
      isMine: true,
      contentType: info.contentType,
      text: info.text,
      createdAt: Date.now(),
      mediaId: info.contentType === "IMAGE" || info.contentType === "FILE" ? localId : null,
    }, {}, this.accountId);
    return localId;
  }

  private archiveRawMessage(chatId: string, raw: RawTalkLike, forceMine = false): void {
    if (!raw.id) return;
    const fromId = String(raw.from || "");
    const isMine = forceMine || (this.mid !== null && fromId === this.mid);
    const contentType = contentTypeName(raw.contentType);
    const text = typeof raw.text === "string" ? raw.text : "";
    const fileMeta = contentType === "FILE" ? fileMetaFromMetadata(raw.contentMetadata) : null;
    this.db.upsertMessage({
      id: String(raw.id),
      chatId,
      fromId: fromId || (isMine ? this.mid || "self" : chatId),
      fromName: this.names.get(fromId) || fromId || "",
      isMine,
      contentType,
      text,
      createdAt: toNumber(raw.createdTime) || Date.now(),
      mediaId: isMediaContentType(contentType) ? String(raw.id) : null,
      fileName: fileMeta ? fileMeta.fileName : null,
      fileSize: fileMeta ? fileMeta.fileSize : null,
      mentionJson: mentionJsonFromMetadata(raw.contentMetadata),
      stickerJson: stickerJsonFromMetadata(contentType, raw.contentMetadata),
      replyToMessageId: replyTargetFromRaw(raw as unknown as Record<string, unknown>),
    }, {}, this.accountId);
    this.storeReactionsFromRaw(chatId, String(raw.id), raw.reactions);
  }


  private markReadLocally(chatId: string, at?: number): void {
    this.db.markChatRead(chatId, this.accountId);
    const chat = this.db.getChat(chatId, this.accountId);
    const stamp = Math.max(at || 0, chat ? chat.lastMessageAt : 0, this.localReadAt.get(chatId) || 0);
    this.localReadAt.set(chatId, stamp);
  }

  /**
   * Tells LINE this chat has been read up to lastMessageId (same call the LINE
   * apps make), so the server-side unread count from getMessageBoxes clears.
   */
  private async sendChatChecked(chatId: string, lastMessageId?: string): Promise<void> {
    const client = this.client;
    if (!client || !chatId || chatId === "local-keep-memo") return;
    let id = lastMessageId || "";
    if (!id || id.startsWith("local-")) {
      const latest = this.db.getLatestMessage(chatId, this.accountId);
      id = latest && !latest.id.startsWith("local-") ? latest.id : "";
    }
    if (!id || !/^\d+$/.test(id)) return;
    if (this.checkedMessageIds.get(chatId) === id) return;
    this.checkedMessageIds.set(chatId, id);
    try {
      await this.writeCall(async () =>
        client.base.talk.sendChatChecked({
          chatMid: chatId,
          lastMessageId: id,
          seq: await client.base.getReqseq(),
        }),
      );
    } catch (error) {
      this.checkedMessageIds.delete(chatId);
      logError("Could not mark chat as read on LINE", error);
    }
  }

  /** After this account sends something: clear the unread badge and tell LINE. */
  private noteOwnMessageSent(chatId: string, messageId: string): void {
    this.markReadLocally(chatId);
    void this.sendChatChecked(chatId, messageId);
  }

  /**
   * The user opened/selected a chat: clear locally right away and notify LINE in
   * the background so later syncChats() polls don't bring the badge back.
   */
  markChatRead(chatId: string): void {
    if (!chatId || chatId === "local-keep-memo") {
      if (chatId) this.db.markChatRead(chatId, this.accountId);
      return;
    }
    this.markReadLocally(chatId);
    void this.sendChatChecked(chatId);
  }


  /**
   * Live read receipts. NOTIFIED_READ_MESSAGE (55): param1 = chat, param2 = reader,
   * param3 = last read message id. SEND_CHAT_CHECKED (40) is this account reading
   * on another device, which also clears our unread badge.
   */
  private handleReadOperation(op: { type?: unknown; param1?: unknown; param2?: unknown; param3?: unknown }): void {
    const type = op.type;
    const isRead = type === "NOTIFIED_READ_MESSAGE" || type === 55;
    const isDestroy =
      type === "NOTIFIED_DESTROY_MESSAGE" || type === 65 || type === "DESTROY_MESSAGE" || type === 64;
    if (isDestroy) {
      // Unsend: param2 is the unsent message id (param1 is the chat).
      const candidates = [op.param2, op.param3, op.param1].map((v) => (v == null ? "" : String(v)));
      for (const c of candidates) {
        if (/^\d+$/.test(c) && this.db.getMessage(c, this.accountId)) {
          this.db.markMessageUnsent(c, this.accountId);
          break;
        }
      }
      return;
    }
    const isChecked = type === "SEND_CHAT_CHECKED" || type === 40;
    const isReaction =
      type === "SEND_REACTION" || type === 139 || type === "NOTIFIED_SEND_REACTION" || type === 140;
    if (isReaction) {
      this.handleReactionOperation(op);
      return;
    }
    if (!isRead && !isChecked) return;
    const chatId = String(op.param1 || "");
    if (!chatId) return;
    if (isChecked) {
      this.markReadLocally(chatId);
      return;
    }
    const reader = String(op.param2 || "");
    const messageId = String(op.param3 || "");
    if (!reader || !/^\d+$/.test(messageId)) return;
    if (this.mid && reader === this.mid) {
      this.markReadLocally(chatId);
      return;
    }
    this.db.setReadCursor(chatId, reader, messageId, this.accountId);
  }


  /**
   * Live reaction updates. Reaction ops carry a JSON payload (chat mid, message id,
   * reactor, current/previous reaction). Parsed defensively; unknown shapes are ignored.
   */
  private handleReactionOperation(op: { type?: unknown; param1?: unknown; param2?: unknown; param3?: unknown }): void {
    const candidates = [op.param3, op.param2, op.param1].map((v) => (v == null ? "" : String(v)));
    let payload: Record<string, unknown> | null = null;
    for (const c of candidates) {
      if (!c.startsWith("{")) continue;
      try {
        payload = JSON.parse(c) as Record<string, unknown>;
        break;
      } catch {
        // ignore
      }
    }
    if (!payload) {
      logInfo("Reaction event without JSON payload", { p1: candidates[2].slice(0, 40), p2: candidates[1].slice(0, 40), p3: candidates[0].slice(0, 200) });
      return;
    }
    const messageId = String(payload.messageId ?? payload.msgId ?? "");
    if (!/^\d+$/.test(messageId)) return;
    const stored = this.db.getMessage(messageId, this.accountId);
    const chatFromParams = candidates.find((c) => /^[cur][0-9a-f]{32}$/.test(c)) || "";
    const chatId = stored ? stored.chatId : chatFromParams;
    if (!chatId) return;
    const reactor = String(payload.fromMid ?? payload.reactorMid ?? payload.from ?? (op.type === "SEND_REACTION" || op.type === 139 ? this.mid || "self" : ""));
    if (!reactor) return;
    const curr = payload.curr as { reactionType?: { predefinedReactionType?: unknown } | unknown } | undefined;
    const rawType = curr && typeof curr === "object"
      ? (curr.reactionType && typeof curr.reactionType === "object"
          ? (curr.reactionType as { predefinedReactionType?: unknown }).predefinedReactionType
          : curr.reactionType)
      : payload.predefinedReactionType;
    const type = normalizeReactionType(rawType);
    this.db.setMessageReaction(chatId, messageId, reactor, type, this.accountId);
  }

  private readRangeFetchedAt = new Map<string, number>();

  /** Best-effort refresh of who has read what in a chat (getMessageReadRange). */
  async refreshReadReceipts(chatId: string): Promise<void> {
    const client = this.client;
    if (!client || !chatId || chatId === "local-keep-memo") return;
    const last = this.readRangeFetchedAt.get(chatId) || 0;
    if (Date.now() - last < 4000) return;
    this.readRangeFetchedAt.set(chatId, Date.now());
    try {
      const res = (await this.readCall(() =>
        client.base.talk.getMessageReadRange({ chatIds: [chatId], syncReason: "INTERNAL" }),
      )) as unknown as Array<{ chatId?: string; ranges?: Record<string, unknown> }>;
      for (const entry of res || []) {
        const cid = String(entry.chatId || chatId);
        const ranges = entry.ranges || {};
        for (const reader of Object.keys(ranges)) {
          const list = ranges[reader];
          const items = Array.isArray(list) ? list : list ? [list] : [];
          let best = "";
          for (const item of items as Array<{ endMessageId?: unknown }>) {
            const end = item && item.endMessageId != null ? String(item.endMessageId) : "";
            if (!/^\d+$/.test(end)) continue;
            if (!best || compareMessageIds(end, best) > 0) best = end;
          }
          if (best) this.db.setReadCursor(cid, reader, best, this.accountId);
        }
      }
    } catch (error) {
      logError("Could not fetch read receipts", error);
    }
  }

  /** Adds readCount to my outgoing messages. */
  annotateReadCounts(chatId: string, messages: MessageRecord[]): Array<MessageRecord & { readCount?: number }> {
    const cursors = this.db.getReadCursors(chatId, this.accountId);
    if (!cursors.length) return messages;
    return messages.map((m) => (m.isMine ? { ...m, readCount: readCountForMessage(m.id, cursors, this.mid) } : m));
  }


  /** Saves the reaction list LINE attached to a fetched/received message (only when present). */
  private storeReactionsFromRaw(chatId: string, messageId: string, reactions: unknown): void {
    if (!Array.isArray(reactions)) return;
    const list: Array<{ reactorMid: string; type: string }> = [];
    for (const r of reactions as Array<{ fromUserMid?: unknown; reactionType?: { predefinedReactionType?: unknown } | unknown }>) {
      const mid = r && r.fromUserMid != null ? String(r.fromUserMid) : "";
      const rt = r ? (r.reactionType as { predefinedReactionType?: unknown } | undefined) : undefined;
      const rawType = rt && typeof rt === "object" ? rt.predefinedReactionType : rt;
      const type = normalizeReactionType(rawType);
      if (mid && type) list.push({ reactorMid: mid, type });
    }
    this.db.replaceMessageReactions(chatId, messageId, list, this.accountId);
  }


  /** Unsends one of my own messages on LINE and marks it unsent locally. */
  async unsendMessage(chatId: string, messageId: string): Promise<void> {
    const client = this.requireClient();
    const stored = this.db.getMessage(messageId, this.accountId);
    if (!stored || stored.chatId !== chatId) throw new Error("ไม่พบข้อความนี้");
    if (!stored.isMine) throw new Error("ยกเลิกได้เฉพาะข้อความที่เราส่งเอง");
    if (!/^\d+$/.test(messageId)) throw new Error("ข้อความนี้ยังยกเลิกไม่ได้");
    if (!stored.unsent) {
      await this.writeCall(async () =>
        client.base.talk.unsendMessage({ seq: await client.base.getReqseq(), messageId }),
      );
    }
    this.db.markMessageUnsent(messageId, this.accountId);
  }

  /** React to a message (or remove my reaction when reactionType is null). */
  async reactToMessage(chatId: string, messageId: string, reactionType: string | null): Promise<void> {
    const client = this.requireClient();
    if (!/^\d+$/.test(messageId)) throw new Error("ข้อความนี้ยังกดอีโมจิไม่ได้");
    const self = this.mid || "self";
    if (reactionType == null) {
      await this.writeCall(async () =>
        client.base.talk.cancelReaction({ cancelReactionRequest: { messageId, reqSeq: await client.base.getReqseq() } } as never),
      );
      this.db.setMessageReaction(chatId, messageId, self, null, this.accountId);
      return;
    }
    const lineType = reactionType === "AMAZED" ? "AMAZING" : reactionType;
    if (!["NICE", "LOVE", "FUN", "AMAZING", "SAD", "OMG"].includes(lineType)) {
      throw new Error("อีโมจิไม่ถูกต้อง");
    }
    await this.writeCall(() =>
      client.base.talk.react({ id: messageId as never, reaction: lineType as never }),
    );
    this.db.setMessageReaction(chatId, messageId, self, reactionType === "AMAZING" ? "AMAZED" : reactionType, this.accountId);
  }

  /** Members of a group/room chat for @mention autocomplete (cached ~5 minutes). */
  async listChatMembers(chatId: string): Promise<ChatMembersResult> {
    if (!chatId.startsWith("c") && !chatId.startsWith("r")) return { members: [] };
    const cached = this.memberCache.get(chatId);
    if (cached && Date.now() - cached.at < 5 * 60_000) return cached.result;
    const client = this.requireClient();
    let mids: string[] = [];
    const names = new Map<string, string>();
    if (chatId.startsWith("c")) {
      const res = await this.readCall(() =>
        client.base.talk.getChats({ chatMids: [chatId], withMembers: true, withInvitees: false }),
      );
      const chat = (res.chats || [])[0] as
        | { extra?: { groupExtra?: { memberMids?: Record<string, unknown> | string[] } } }
        | undefined;
      const raw = chat && chat.extra && chat.extra.groupExtra ? chat.extra.groupExtra.memberMids : undefined;
      if (Array.isArray(raw)) mids = raw.map(String);
      else if (raw && typeof raw === "object") mids = Object.keys(raw);
    } else {
      const rooms = (await this.readCall(() =>
        client.base.talk.getRoomsV2({ roomIds: [chatId] }),
      )) as Array<{ mid?: string; contacts?: Array<{ mid?: string; displayName?: string; displayNameOverridden?: string }>; memberMids?: string[] }>;
      const room = (rooms || [])[0];
      if (room) {
        for (const c of room.contacts || []) {
          if (!c.mid) continue;
          const label = c.displayNameOverridden || c.displayName;
          if (label) names.set(c.mid, label);
        }
        mids = (room.memberMids && room.memberMids.length ? room.memberMids : (room.contacts || []).map((c) => c.mid || "")).map(String);
      }
    }
    mids = Array.from(new Set(mids.filter((m) => m && m !== this.mid)));
    for (let i = 0; i < mids.length; i += 50) {
      const batch = mids.slice(i, i + 50);
      try {
        const contacts = (await this.readCall(() => client.base.talk.getContacts({ mids: batch }))) as Array<{
          mid?: string;
          displayName?: string;
          displayNameOverridden?: string;
        }>;
        for (const c of contacts || []) {
          const label = c.displayNameOverridden || c.displayName;
          if (c.mid && label) names.set(c.mid, label);
        }
      } catch (error) {
        logError("Could not resolve group member names", error);
      }
      const missing = batch.filter((m) => !names.get(m));
      if (missing.length) {
        try {
          const v3 = (await this.readCall(() => client.base.relation.getContactsV3({ mids: missing }))) as unknown as {
            responses?: Array<{ targetUserMid?: string; targetProfileDetail?: { profileName?: string } }>;
          };
          for (const item of (v3 && v3.responses) || []) {
            const label = item.targetProfileDetail && item.targetProfileDetail.profileName;
            if (item.targetUserMid && label) names.set(item.targetUserMid, label);
          }
        } catch (error) {
          logError("Could not resolve group member profiles", error);
        }
      }
    }
    const members: ChatMemberItem[] = mids.map((mid) => ({
      mid,
      displayName: names.get(mid) || this.names.get(mid) || mid,
      avatarUrl: "/api/avatar/" + encodeURIComponent(mid),
    }));
    members.sort((a, b) => a.displayName.localeCompare(b.displayName, "th"));
    const result: ChatMembersResult = {
      members: [{ mid: "", all: true, displayName: "ทั้งหมด", avatarUrl: "" }, ...members],
    };
    this.memberCache.set(chatId, { at: Date.now(), result });
    return result;
  }

  async ensureMedia(messageId: string): Promise<{ mediaId: string; mime: string; path: string }> {
    const cached = this.db.getMediaByMessage(messageId) || this.db.getMedia(messageId);
    if (cached && existsSync(cached.path)) {
      return { mediaId: cached.id, mime: cached.mime, path: cached.path };
    }

    const inFlight = this.mediaInFlight.get(messageId);
    if (inFlight) return inFlight;

    const run = (async () => {
      const live = this.liveMessages.get(messageId);
      if (!live) {
        throw new Error("Media is not available yet. Open the chat to refresh messages.");
      }
      const blob = await this.readCall(() => live.getData());
      const bytes = Buffer.from(await blob.arrayBuffer());
      const stored = this.db.getMessage(messageId, this.accountId);
      const isFile = Boolean(stored && stored.contentType === "FILE");
      const isVideo = Boolean(stored && stored.contentType === "VIDEO");
      const isAudio = Boolean(stored && stored.contentType === "AUDIO");
      let mime = isFile ? "application/octet-stream" : blob.type || "application/octet-stream";
      if (isVideo && !mime.startsWith("video/")) mime = "video/mp4";
      if (isAudio && !mime.startsWith("audio/")) mime = "audio/mp4";
      const fileExt = isFile && stored ? safeExtension(stored.fileName || (blob as { name?: string }).name || "") : "";
      const ext = isFile
        ? "file" + (fileExt ? "." + fileExt : "")
        : isVideo
          ? "mp4"
          : isAudio
            ? "m4a"
            : mime.includes("png") ? "png" : mime.includes("gif") ? "gif" : "jpg";
      const mediaPath = join(this.mediaDir, `${messageId}.${ext}`);
      writeFileSync(mediaPath, bytes, { mode: 0o600 });
      chmodPrivate(mediaPath);
      this.db.saveMedia({
        id: messageId,
        messageId,
        mime,
        path: mediaPath,
        createdAt: Date.now(),
      }, this.accountId);
      return { mediaId: messageId, mime, path: mediaPath };
    })();

    this.mediaInFlight.set(messageId, run);
    try {
      return await run;
    } finally {
      this.mediaInFlight.delete(messageId);
    }
  }

  async shutdown(): Promise<void> {
    if (this.healthTimer) clearInterval(this.healthTimer);
    await this.callManager.shutdown();
    this.listening = false;
    await this.pendingSave;
  }

  private clientInit() {
    return {
      device: "ANDROIDSECONDARY" as const,
      storage: this.storage,
      legy: { encrypted: false as const },
    };
  }

  private async runQrLogin(): Promise<void> {
    const epoch = this.loginEpoch;
    try {
      const client = await loginWithQR(
        {
          onReceiveQRUrl: async (url: string) => {
            if (epoch !== this.loginEpoch) return;
            this.qrSvg = await QRCode.toString(url, { type: "svg", margin: 1, width: 256 });
            this.state = "qr_pending";
            this.detail = "Scan this QR code with the LINE app";
          },
          onPincodeRequest: (pin: string) => {
            if (epoch !== this.loginEpoch) return;
            this.pin = pin;
            this.state = "pin_pending";
            this.detail = "Enter this PIN in the LINE app";
          },
        },
        this.clientInit(),
      );
      if (epoch !== this.loginEpoch) {
        await this.discardLateLogin();
        return;
      }
      await this.onLoggedIn(client);
    } catch (error) {
      if (epoch !== this.loginEpoch) return;
      this.markNeedsLogin(
        "QR login did not complete. Start QR login again when you are ready.",
        error,
      );
    } finally {
      this.loginInFlight = false;
    }
  }

  private async onLoggedIn(client: Client): Promise<void> {
    this.attachTokenPersistence(client);
    this.client = client;
    const profile = await this.readCall(() => client.getMyProfile());
    this.displayName = profile.displayName || null;
    this.mid = profile.mid || null;
    if (profile.mid) {
      const pic = (profile as { picturePath?: string }).picturePath || "";
      this.db.setAvatarPath(profile.mid, pic ? pic : "");
    }
    if (profile.mid) this.db.setActiveAccountMid(profile.mid, this.accountId);
    this.db.updateAccountProfile(this.accountId, {
      displayName: this.displayName || "",
      lineMid: this.mid || "",
    });
    if (profile.mid && profile.displayName) this.names.set(profile.mid, profile.displayName);
    await this.persistToken(client.authToken);
    await this.disableNotificationSuppression(client);
    this.state = "ready";
    this.detail = "LINE session is active";
    this.qrSvg = null;
    this.pin = null;
    this.lastError = null;
    this.bindClient(client);
    // Sync chats in the background so server starts immediately
    void this.syncChats(true).catch((error) => {
      logError("Initial chat sync failed", error);
    });
    this.startHealthCheck();
    logInfo("LINE session ready", { displayName: this.displayName || "" });
  }

  private bindClient(client: Client): void {
    client.on("message", (message: TalkMessage) => {
      void this.archiveTalkMessage(message, true).catch((error) => {
        logError("Failed to archive incoming message", error);
      });
    });
    client.on("message:edit", (message: TalkMessage) => {
      void this.archiveTalkMessage(message, false).catch((error) => {
        logError("Failed to archive edited message", error);
      });
    });
    client.on("event", (event) => {
      try {
        this.handleReadOperation(event as unknown as { type?: unknown; param1?: unknown; param2?: unknown; param3?: unknown });
      } catch (error) {
        logError("Failed to handle read receipt event", error);
      }
    });
    client.on("call:incoming", (event) => {
      try {
        const peerName = this.db.getChat(event.from, this.accountId)?.name || this.names.get(event.from) || event.from;
        this.callManager.handleIncomingCall(event, peerName);
      } catch (error) {
        logError("Failed to handle incoming call event", error);
      }
    });
    client.on("call:cancel", (event) => {
      try {
        this.callManager.handleCancelCall(event);
      } catch (error) {
        logError("Failed to handle cancel call event", error);
      }
    });
    client.listen({ talk: true, square: false });
    this.listening = true;
  }

  private attachTokenPersistence(client: Client): void {
    client.base.on("update:authtoken", (token: string) => {
      this.pendingSave = this.pendingSave
        .then(() => this.persistToken(token))
        .catch(() => {
          logError("Could not persist the LINE session token.");
        });
    });
  }

  private async persistToken(token: string): Promise<void> {
    await this.storage.set(TOKEN_KEY, token);
  }

  private async disableNotificationSuppression(client: Client): Promise<void> {
    try {
      await this.writeCall(() =>
        client.base.talk.updateSettingsAttributes2({
          reqSeq: 0,
          settings: { notificationDisabledWithSub: false },
          attributesToUpdate: ["NOTIFICATION_DISABLED_WITH_SUB"],
        } as never),
      );
      logInfo("Phone push notifications kept enabled while this secondary device listens");
    } catch (error) {
      logError("Could not update notificationDisabledWithSub", error);
    }
  }

  private startHealthCheck(): void {
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.healthTimer = setInterval(() => {
      void this.checkHealth();
    }, 5 * 60 * 1000);
    this.healthTimer.unref();
  }

  private async checkHealth(): Promise<void> {
    if (!this.client || this.state !== "ready") return;
    try {
      await this.readCall(() => this.client!.getMyProfile());
    } catch (error) {
      this.markExpired(
        "LINE session expired or was revoked. Start QR login again. Automatic re-login is disabled.",
        error,
      );
    }
  }

  private async archiveTalkMessage(
    message: TalkMessage,
    isRealtime = false,
    knownChatId?: string,
  ): Promise<void> {
    this.liveMessages.set(message.raw.id, message);
    const chatId = knownChatId || chatIdFromMessage(message);
    const fromId = message.from.id;
    const contentType = contentTypeName(message.raw.contentType);
    const createdAt = Number(message.raw.createdTime || Date.now());
    let fileMeta: { fileName: string | null; fileSize: number | null } | null = null;
    if (contentType === "FILE") {
      fileMeta = fileMetaFromMetadata(message.raw.contentMetadata as Record<string, string> | undefined);
      const rawAny = message.raw as unknown as RawTalkLike;
      if (!fileMeta.fileName && rawAny.chunks && rawAny.contentMetadata?.e2eeVersion && this.client) {
        // E2EE FILE messages carry the filename inside the encrypted chunks.
        try {
          const decrypted = (await this.client.base.e2ee.decryptE2EEDataMessage(
            rawAny as never,
          )) as { fileName?: unknown };
          if (decrypted && typeof decrypted.fileName === "string" && decrypted.fileName) {
            fileMeta.fileName = decrypted.fileName;
          }
        } catch (error) {
          logError("Could not read the filename of an encrypted FILE message", error);
        }
      }
    }
    const record: MessageRecord = {
      id: message.raw.id,
      chatId,
      fromId,
      fromName: this.names.get(fromId) || fromId,
      isMine: message.isMyMessage,
      contentType,
      text: message.text || "",
      createdAt,
      mediaId: isMediaContentType(contentType) ? message.raw.id : null,
      fileName: fileMeta ? fileMeta.fileName : null,
      fileSize: fileMeta ? fileMeta.fileSize : null,
      mentionJson: mentionJsonFromMetadata(message.raw.contentMetadata as Record<string, string> | undefined),
      stickerJson: stickerJsonFromMetadata(contentType, message.raw.contentMetadata as Record<string, string> | undefined),
      replyToMessageId: replyTargetFromRaw(message.raw as unknown as Record<string, unknown>),
    };
    this.db.upsertMessage(record, { incrementUnread: isRealtime }, this.accountId);
    this.storeReactionsFromRaw(chatId, String(message.raw.id), (message.raw as unknown as { reactions?: unknown }).reactions);
    if (record.isMine) {
      const latest = this.db.getLatestMessage(chatId, this.accountId);
      if (isRealtime || !latest || latest.createdAt <= createdAt) {
        this.markReadLocally(chatId, createdAt);
        if (isRealtime) void this.sendChatChecked(chatId, String(message.raw.id));
      }
    }
    if (!this.db.getChat(chatId, this.accountId)) {
      this.db.upsertChat({
        id: chatId,
        name: this.names.get(chatId) || chatId,
        kind: chatId.startsWith("c") ? "group" : chatId.startsWith("r") ? "room" : "user",
        lastMessageAt: createdAt,
        lastPreview: contentType === "IMAGE" ? "[Photo]" : record.text,
        unread: isRealtime && !message.isMyMessage ? 1 : 0,
        updatedAt: Date.now(),
      }, this.accountId);
    }
  }

  private async fetchActiveMessageBoxes(client: Client): Promise<MessageBoxLike[]> {
    const out: MessageBoxLike[] = [];
    const seen = new Set<string>();
    let minChatId: string | undefined;
    for (let page = 0; page < 10; page++) {
      const request: Record<string, unknown> = {
        activeOnly: true,
        messageBoxCountLimit: 100,
        withUnreadCount: true,
        lastMessagesPerMessageBoxCount: 1,
      };
      if (minChatId) request.minChatId = minChatId;
      const res = await this.readCall(() =>
        client.base.talk.getMessageBoxes({ messageBoxListRequest: request as never }),
      );
      const pageBoxes = (res?.messageBoxes || []) as unknown as MessageBoxLike[];
      let added = 0;
      for (const box of pageBoxes) {
        const id = String(box?.id || "");
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push(box);
        added++;
      }
      if (!res?.hasNext || pageBoxes.length === 0 || added === 0) break;
      const next = String(pageBoxes[pageBoxes.length - 1]?.id || "");
      if (!next || next === minChatId) break;
      minChatId = next;
      if (out.length >= 300) break;
    }
    return out;
  }

  private async decodeBoxMessage(client: Client, raw: RawBoxMessage): Promise<RawBoxMessage> {
    if (!raw.chunks || !raw.contentMetadata?.e2eeVersion) return raw;
    try {
      const decoded = await TalkMessage.fromRawTalk(raw as never, client);
      return decoded.raw as unknown as RawBoxMessage;
    } catch (error) {
      logError("Could not decrypt last message preview", error);
      return { ...raw, text: "" };
    }
  }

  private async resolveNamesFor(client: Client, ids: string[]): Promise<void> {
    const groups = ids.filter((id) => id.startsWith("c"));
    const rooms = ids.filter((id) => id.startsWith("r"));
    const users = ids.filter((id) => !id.startsWith("c") && !id.startsWith("r"));

    for (let i = 0; i < groups.length; i += 50) {
      const batch = groups.slice(i, i + 50);
      try {
        const res = await this.readCall(() => client.base.talk.getChats({ chatMids: batch }));
        for (const chat of res.chats || []) {
          if (chat.chatMid && chat.chatName) this.names.set(chat.chatMid, chat.chatName);
          if (chat.chatMid) this.db.setAvatarPath(chat.chatMid, (chat as { picturePath?: string }).picturePath || "");
        }
      } catch (error) {
        logError("Could not resolve group names", error);
      }
    }

    for (let i = 0; i < rooms.length; i += 50) {
      const batch = rooms.slice(i, i + 50);
      try {
        const roomsRes = await this.readCall(() => client.base.talk.getRoomsV2({ roomIds: batch }));
        for (const room of roomsRes || []) {
          const label = (room.contacts || [])
            .map((c) => c.displayNameOverridden || c.displayName)
            .filter(Boolean)
            .slice(0, 4)
            .join(", ");
          if (room.mid && label) this.names.set(room.mid, label);
        }
      } catch (error) {
        logError("Could not resolve room names", error);
      }
    }

    for (let i = 0; i < users.length; i += 50) {
      const batch = users.slice(i, i + 50);
      try {
        const contacts = await this.readCall(() => client.base.talk.getContacts({ mids: batch }));
        for (const contact of contacts || []) {
          const label = contact.displayNameOverridden || contact.displayName;
          if (contact.mid && label) this.names.set(contact.mid, label);
          if (contact.mid) {
            this.chatTypes.set(contact.mid, classifyContactChatType(contact.mid, contact));
            const c = contact as { picturePath?: string; pictureStatus?: string };
            this.db.setAvatarPath(contact.mid, c.picturePath || c.pictureStatus || "");
          }
        }
      } catch (error) {
        logError("Could not resolve contact names", error);
      }
    }
  }

  /**
   * Return a cached local avatar image for a mid (user, official account, group),
   * downloading it from LINE's profile CDN on first use. Null = no picture.
   */
  async ensureAvatar(mid: string): Promise<{ path: string; mime: string } | null> {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(mid)) return null;
    const file = join(this.avatarDir, mid + ".img");
    const known = this.db.getAvatarPath(mid);
    const fresh = known !== null && Date.now() - known.checkedAt < 24 * 60 * 60 * 1000;
    if (known && known.picturePath && existsSync(file)) {
      const mime = this.avatarMime(file);
      if (fresh) return { path: file, mime };
    }
    if (known && !known.picturePath && fresh) return null;
    if (!this.client || this.state !== "ready") {
      if (known && known.picturePath && existsSync(file)) return { path: file, mime: this.avatarMime(file) };
      return null;
    }
    const pending = this.avatarInFlight.get(mid);
    if (pending) return pending;
    const run = this.loadAvatar(mid, file, known ? known.picturePath : null);
    this.avatarInFlight.set(mid, run);
    try {
      return await run;
    } finally {
      this.avatarInFlight.delete(mid);
    }
  }

  private avatarMime(file: string): string {
    try {
      const head = readFileSync(file).subarray(0, 12);
      if (head[0] === 0x89 && head[1] === 0x50) return "image/png";
      if (head[0] === 0x47 && head[1] === 0x49) return "image/gif";
      if (head.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
    } catch {
      // fall through
    }
    return "image/jpeg";
  }

  private async lookupPicturePath(mid: string): Promise<string> {
    const client = this.requireClient();
    try {
      if (this.mid && mid === this.mid) {
        const profile = (await this.readCall(() => client.getMyProfile())) as { picturePath?: string; pictureStatus?: string };
        return profile.picturePath || profile.pictureStatus || "";
      }
      if (mid.startsWith("c")) {
        const res = await this.readCall(() => client.base.talk.getChats({ chatMids: [mid] }));
        const chat = (res.chats || [])[0] as { picturePath?: string } | undefined;
        return (chat && chat.picturePath) || "";
      }
      if (mid.startsWith("r")) return "";
      const contacts = (await this.readCall(() => client.base.talk.getContacts({ mids: [mid] }))) as Array<{
        picturePath?: string;
        pictureStatus?: string;
      }>;
      const contact = (contacts || [])[0];
      return (contact && (contact.picturePath || contact.pictureStatus)) || "";
    } catch (error) {
      logError("Could not look up profile picture", error);
      return "";
    }
  }

  private async loadAvatar(
    mid: string,
    file: string,
    cachedPath: string | null,
  ): Promise<{ path: string; mime: string } | null> {
    let picturePath = cachedPath || "";
    if (!picturePath || !existsSync(file)) {
      const looked = await this.lookupPicturePath(mid);
      if (looked) picturePath = looked;
    }
    if (!picturePath) {
      this.db.setAvatarPath(mid, "");
      return existsSync(file) ? { path: file, mime: this.avatarMime(file) } : null;
    }
    const clean = picturePath.replace(/^\/+/, "");
    const urls = [
      "https://profile.line-scdn.net/" + clean,
      "https://profile.line-scdn.net/" + clean + "/preview",
      "https://obs.line-scdn.net/" + clean,
    ];
    for (const url of urls) {
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const type = res.headers.get("content-type") || "";
        if (type && type.indexOf("image/") !== 0) continue;
        const bytes = Buffer.from(await res.arrayBuffer());
        if (bytes.length < 32) continue;
        writeFileSync(file, bytes, { mode: 0o600 });
        chmodPrivate(file);
        this.db.setAvatarPath(mid, picturePath);
        return { path: file, mime: type.split(";")[0] || this.avatarMime(file) };
      } catch (error) {
        logError("Avatar download failed", error);
      }
    }
    // Fall back to authenticated OBS profile object.
    try {
      const client = this.requireClient();
      const res = await client.base.obs["client"].fetch("https://obs.line-apps.com/r/talk/p/" + mid + "/preview", {
        headers: { "x-Line-access": client.authToken || "" },
      });
      if (res.ok) {
        const bytes = Buffer.from(await res.arrayBuffer());
        if (bytes.length >= 32) {
          writeFileSync(file, bytes, { mode: 0o600 });
          chmodPrivate(file);
          this.db.setAvatarPath(mid, picturePath);
          return { path: file, mime: this.avatarMime(file) };
        }
      }
    } catch {
      // ignore
    }
    if (existsSync(file)) return { path: file, mime: this.avatarMime(file) };
    return null;
  }

  private requireClient(): Client {
    if (!this.client || this.state !== "ready") {
      throw new Error("LINE is not logged in. Use the Web UI to complete QR login.");
    }
    return this.client;
  }

  private readCall<T>(fn: () => Promise<T>): Promise<T> {
    return this.readLimiter.schedule(() => withBackoff(fn));
  }

  private writeCall<T>(fn: () => Promise<T>): Promise<T> {
    return this.writeLimiter.schedule(() => withBackoff(fn));
  }

  private markNeedsLogin(detail: string, error?: unknown): void {
    this.otoGroupIds.clear();
    this.lastOtoSyncAt = 0;
    this.noteChannelToken = null;
    this.client = null;
    this.listening = false;
    this.state = "needs_login";
    this.detail = detail;
    this.qrSvg = null;
    this.pin = null;
    this.lastError = error ? safeError(error) : null;
    if (error) logError(detail, error);
  }


  private accountQuery(prefix: "?" | "&" = "?"): string {
    if (!this.accountId || this.accountId === DEFAULT_ACCOUNT_ID) return "";
    return `${prefix}accountId=${encodeURIComponent(this.accountId)}`;
  }

  private async getNoteChannelToken(client: Client, forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.noteChannelToken) return this.noteChannelToken;
    const issued = await this.readLimiter.schedule(() =>
      client.base.channel.approveChannelAndIssueChannelToken({ channelId: NOTE_CHANNEL_ID }),
    );
    const token = issued?.channelAccessToken;
    if (typeof token !== "string" || !token) {
      throw new Error("ไม่สามารถออก Channel Token สำหรับโน้ตได้");
    }
    this.noteChannelToken = token;
    return token;
  }

  private buildNoteHeaders(client: Client, noteToken: string): Record<string, string> {
    return {
      ...client.base.request.getHeader("GET"),
      "x-line-channeltoken": noteToken,
      "x-line-mid": client.base.profile?.mid || this.mid || "",
      "x-line-access": client.base.authToken || "",
      "content-type": "application/json; charset=UTF-8",
      accept: "application/json",
      "x-lal": "th_TH",
      "x-lpv": "1",
    };
  }

  private async syncOtoAccounts(client: Client, force = false): Promise<void> {
    const now = Date.now();
    if (!force && this.lastOtoSyncAt > 0 && now - this.lastOtoSyncAt < 5 * 60 * 1000) {
      return;
    }
    if (this.otoSyncInFlight) return this.otoSyncInFlight;

    const myMid = client.base.profile?.mid || this.mid || "";
    if (!myMid) return;

    const job = (async () => {
      const doSync = async (retryOnAuth = true): Promise<void> => {
        const token = await this.getNoteChannelToken(client, !retryOnAuth);
        const url = `https://${client.base.endpoint}/ext/note/nt/api/v57/otoaccount/sync.json?userMid=${encodeURIComponent(myMid)}`;
        const res = await this.readLimiter.schedule(() =>
          client.base.fetch(url, {
            method: "GET",
            headers: this.buildNoteHeaders(client, token),
          }),
        );
        if (!res.ok) {
          if (res.status === 401 && retryOnAuth) {
            this.noteChannelToken = null;
            return doSync(false);
          }
          throw new Error(`ซิงก์ข้อมูลแชท 1 ต่อ 1 ไม่สำเร็จ (HTTP ${res.status})`);
        }
        const json = (await res.json()) as {
          code?: number;
          message?: string;
          result?: {
            updated?: Array<{ userMid?: string; groupId?: string }>;
            deleted?: Array<{ userMid?: string; groupId?: string }>;
          } | null;
        };
        if (json.code === 401 && retryOnAuth) {
          this.noteChannelToken = null;
          return doSync(false);
        }
        if (json.code !== 0) {
          logError(`otoaccount/sync returned code ${json.code}: ${json.message || ""}`);
          return;
        }
        const updated = Array.isArray(json.result?.updated) ? json.result!.updated! : [];
        for (const entry of updated) {
          if (entry?.userMid && entry?.groupId) {
            this.otoGroupIds.set(entry.userMid, entry.groupId);
          }
        }
        const deleted = Array.isArray(json.result?.deleted) ? json.result!.deleted! : [];
        for (const entry of deleted) {
          if (entry?.userMid) {
            this.otoGroupIds.delete(entry.userMid);
          }
        }
        this.lastOtoSyncAt = Date.now();
      };

      await doSync();
    })();

    this.otoSyncInFlight = job;
    try {
      await job;
    } finally {
      this.otoSyncInFlight = null;
    }
  }

  private async resolveNoteAlbumTargetId(client: Client, chatId: string): Promise<string | null> {
    if (!chatId.startsWith("u")) return chatId;
    const myMid = client.base.profile?.mid || this.mid || "";
    if (myMid && chatId === myMid) return null;
    const cached = this.otoGroupIds.get(chatId);
    if (cached && Date.now() - this.lastOtoSyncAt < 5 * 60 * 1000) {
      return cached;
    }
    const shouldForce = this.lastOtoSyncAt === 0 || Date.now() - this.lastOtoSyncAt > 30_000;
    await this.syncOtoAccounts(client, shouldForce);
    return this.otoGroupIds.get(chatId) || null;
  }

  async listChatNotes(chatId: string): Promise<ChatNotesResult> {
    const client = this.requireClient();
    const homeId = await this.resolveNoteAlbumTargetId(client, chatId);
    if (!homeId) {
      return { notes: [], notice: null };
    }
    const fetchPage = async (
      params: { postId?: string; updatedTime?: number },
      retryOnAuth = true,
    ): Promise<{ code?: number; message?: string; result?: Record<string, unknown> | null }> => {
      const token = await this.getNoteChannelToken(client, !retryOnAuth);
      const q = new URLSearchParams({
        homeId,
        sourceType: "TALKROOM",
        likeLimit: "0",
        commentLimit: "0",
      });
      if (params.postId) q.set("postId", params.postId);
      if (params.updatedTime) q.set("updatedTime", String(params.updatedTime));
      const url = `https://${client.base.endpoint}/ext/note/nt/api/v57/post/list.json?${q.toString()}`;
      const res = await this.readLimiter.schedule(() =>
        client.base.fetch(url, {
          method: "GET",
          headers: this.buildNoteHeaders(client, token),
        }),
      );
      if (!res.ok) {
        if (res.status === 401 && retryOnAuth) {
          this.noteChannelToken = null;
          return fetchPage(params, false);
        }
        throw new Error(`ดึงโน้ตไม่สำเร็จ (HTTP ${res.status})`);
      }
      const json = (await res.json()) as { code?: number; message?: string; result?: Record<string, unknown> | null };
      if (json.code === 401 && retryOnAuth) {
        this.noteChannelToken = null;
        return fetchPage(params, false);
      }
      return json;
    };

    const allNotes: ChatNoteItem[] = [];
    const seenIds = new Set<string>();
    let nextPostId: string | undefined;
    let nextUpdatedTime: number | undefined;

    for (let page = 0; page < 2; page++) {
      const json = await fetchPage({ postId: nextPostId, updatedTime: nextUpdatedTime });
      if (json.code !== 0) {
        if (page === 0) {

          if (json.code === 403 || json.code === 404 || json.code === 101) {
            return {
              notes: [],
              notice: "ไม่พบโน้ตหรือไม่มีสิทธิ์เข้าถึงโน้ตในห้องแชทนี้",
            };
          }
          throw new Error(`LINE ตอบกลับรหัส ${json.code}: ${json.message || "ไม่สามารถโหลดโน้ตได้"}`);
        }
        break;
      }

      const result = (json.result || {}) as {
        feeds?: Array<{ post?: Record<string, unknown> } & Record<string, unknown>>;
        scrollInfo?: { postId?: string; updatedTime?: number };
      };
      const feeds = Array.isArray(result.feeds) ? result.feeds : [];
      for (const feed of feeds) {
        const post = (feed.post || feed) as {
          postInfo?: {
            postId?: string;
            createdTime?: number;
            updatedTime?: number;
            likeCount?: number;
            commentCount?: number;
            status?: string;
          };
          userInfo?: {
            mid?: string;
            writerMid?: string;
            nickname?: string;
          };
          contents?: {
            text?: string;
            media?: Array<{
              objectId?: string;
              serviceName?: string;
              obsNamespace?: string;
              type?: string;
              width?: number;
              height?: number;
            }>;
          };
        };
        const id = String(post.postInfo?.postId || "");
        if (!id || seenIds.has(id)) continue;
        seenIds.add(id);

        const authorMid = String(post.userInfo?.mid || post.userInfo?.writerMid || "");
        const authorName = String(
          post.userInfo?.nickname || (authorMid ? this.names.get(authorMid) : "") || authorMid || "ไม่ระบุชื่อ",
        );
        const rawMedia = Array.isArray(post.contents?.media) ? post.contents.media : [];
        const media: NoteMediaItem[] = [];
        for (const m of rawMedia) {
          const oid = String(m.objectId || "").trim();
          const svc = String(m.serviceName || "myhome").trim();
          const sid = String(m.obsNamespace || "h").trim();
          if (!oid || !isSafeMediaSegment(svc) || !isSafeMediaSegment(sid) || !isSafeOidSegment(oid)) continue;
          const base = `/api/note-media/${encodeURIComponent(svc)}/${encodeURIComponent(sid)}/${encodeURIComponent(oid)}`;
          media.push({
            objectId: oid,
            serviceName: svc,
            obsNamespace: sid,
            type: String(m.type || "PHOTO"),
            width: Number(m.width || 0),
            height: Number(m.height || 0),
            url: `${base}${this.accountQuery("?")}`,
            downloadUrl: `${base}?download=1${this.accountQuery("&")}`,
          });
        }

        const createdTime = Number(post.postInfo?.createdTime || 0);
        const updatedTime = Number(post.postInfo?.updatedTime || createdTime || 0);
        allNotes.push({
          id,
          authorMid,
          authorName,
          authorAvatarUrl: authorMid
            ? `/api/avatar/${encodeURIComponent(authorMid)}${this.accountQuery("?")}`
            : null,
          createdTime,
          updatedTime,
          text: String(post.contents?.text || ""),
          media,
          likeCount: Number(post.postInfo?.likeCount || 0),
          commentCount: Number(post.postInfo?.commentCount || 0),
        });
      }

      const scroll = result.scrollInfo;
      if (feeds.length < 10 || !scroll?.postId || scroll.postId === nextPostId) break;
      nextPostId = String(scroll.postId);
      nextUpdatedTime = scroll.updatedTime ? Number(scroll.updatedTime) : undefined;
    }

    allNotes.sort((a, b) => b.createdTime - a.createdTime);
    return { notes: allNotes, notice: null };
  }

  async listChatAlbums(chatId: string): Promise<ChatAlbumsResult> {
    const client = this.requireClient();
    const targetChatId = await this.resolveNoteAlbumTargetId(client, chatId);
    if (!targetChatId) {
      return { albums: [], notice: null };
    }
    const fetchAlbums = async (retryOnAuth = true): Promise<{ code?: number; message?: string; result?: Record<string, unknown> | null }> => {
      const token = await this.readLimiter.schedule(() => client.base.moa.getAlbumChannelToken());
      const headers: Record<string, string> = {
        ...client.base.request.getHeader("GET"),
        accept: "application/json",
        "content-type": "application/json; charset=UTF-8",
        "X-Line-ChannelToken": token,
        "X-Line-Mid": client.base.profile?.mid || this.mid || "",
        "X-Line-Chat-Id": targetChatId,
      };
      const url = `https://${client.base.endpoint}/ext/album/api/v6/albums?include=all`;
      const res = await this.readLimiter.schedule(() =>
        client.base.fetch(url, { method: "GET", headers }),
      );
      if (!res.ok) {
        if (res.status === 401 && retryOnAuth) {
          client.base.moa.clearAlbumChannelToken();
          return fetchAlbums(false);
        }
        throw new Error(`ดึงอัลบั้มไม่สำเร็จ (HTTP ${res.status})`);
      }
      const json = (await res.json()) as { code?: number; message?: string; result?: Record<string, unknown> | null };
      if (json.code === 401 && retryOnAuth) {
        client.base.moa.clearAlbumChannelToken();
        return fetchAlbums(false);
      }
      return json;
    };

    const json = await fetchAlbums();
    if (json.code !== 0) {

      if (json.code === 302 || json.code === 403 || json.code === 404) {
        return {
          albums: [],
          notice: "ไม่พบอัลบั้มรูปหรือไม่มีสิทธิ์เข้าถึงอัลบั้มในห้องแชทนี้",
        };
      }
      throw new Error(`LINE ตอบกลับรหัส ${json.code}: ${json.message || "ไม่สามารถโหลดอัลบั้มได้"}`);
    }

    const result = (json.result || {}) as {
      albums?: Array<{
        albumId?: string | number;
        title?: string;
        photoCount?: number;
        createTime?: number;
        updateTime?: number;
        recentObsResourceInfos?: Array<{
          obsResourceId?: { svc?: string; sid?: string; oid?: string };
          resourceType?: string;
        }>;
      }>;
    };
    const rawAlbums = Array.isArray(result.albums) ? result.albums : [];
    const albums: ChatAlbumItem[] = [];
    for (const a of rawAlbums) {
      const id = String(a.albumId || "");
      if (!id) continue;
      const recent = Array.isArray(a.recentObsResourceInfos) ? a.recentObsResourceInfos : [];
      let coverOid: string | null = null;
      let coverPrefix: "album/a" | "album/v" = "album/a";
      for (const info of recent) {
        const oid = String(info?.obsResourceId?.oid || "").trim();
        const sid = String(info?.obsResourceId?.sid || "a");
        if (oid && isSafeOidSegment(oid)) {
          coverOid = oid;
          coverPrefix = sid === "v" ? "album/v" : "album/a";
          if (coverPrefix === "album/a") break;
        }
      }
      const coverUrl =
        coverOid && coverPrefix === "album/a"
          ? `/api/album-media/${encodeURIComponent(chatId)}/${encodeURIComponent(id)}/${encodeURIComponent(coverOid)}?prefix=${encodeURIComponent(coverPrefix)}${this.accountQuery("&")}`
          : null;
      const createdTime = Number(a.createTime || 0);
      const updatedTime = Number(a.updateTime || createdTime || 0);
      albums.push({
        id,
        chatId,
        title: String(a.title || "ไม่มีชื่ออัลบั้ม"),
        photoCount: Number(a.photoCount || 0),
        createdTime,
        updatedTime,
        coverUrl,
        coverOid,
        coverPrefix,
      });
    }

    albums.sort((a, b) => b.updatedTime - a.updatedTime);
    return { albums, notice: null };
  }

  async listAlbumPhotos(chatId: string, albumId: string): Promise<ChatAlbumDetailResult> {
    const client = this.requireClient();
    const targetChatId = await this.resolveNoteAlbumTargetId(client, chatId);
    if (!targetChatId) {
      return { albumId, chatId, photos: [], notice: null };
    }
    const photos: AlbumPhotoItem[] = [];
    const seen = new Set<string>();
    let cursor = "";

    for (let page = 0; page < 3; page++) {
      const res = await this.readLimiter.schedule(() =>
        client.base.moa.getPhotos({
          chatId: targetChatId,
          albumId,
          pageSize: 100,
          cursor,
        }),
      );
      const list = Array.isArray(res?.result?.photos) ? res.result.photos : [];
      for (const p of list) {
        const oid = String(p.oid || p.obsResourceId?.oid || "").trim();
        if (!oid || !isSafeOidSegment(oid)) continue;
        const pid = String(p.photoId || p.id || oid);
        if (seen.has(pid)) continue;
        seen.add(pid);
        const prefix: "album/a" | "album/v" = p.obsResourceId?.sid === "v" ? "album/v" : "album/a";
        const resourceType = String(p.resourceType || (prefix === "album/v" ? "VIDEO" : "IMAGE"));
        const authorMid = String(p.createUserMid || p.ownerMid || "");
        const authorName = (authorMid && this.names.get(authorMid)) || authorMid || "";
        const base = `/api/album-media/${encodeURIComponent(chatId)}/${encodeURIComponent(albumId)}/${encodeURIComponent(oid)}`;
        const pRec = p as unknown as { createTime?: number; shotTime?: number };
        photos.push({
          id: pid,
          oid,
          prefix,
          resourceType,
          width: Number(p.width || 0),
          height: Number(p.height || 0),
          createdTime: Number(pRec.createTime || p.shotTime || 0),
          shotTime: Number(p.shotTime || pRec.createTime || 0),
          authorMid,
          authorName,
          url: `${base}?prefix=${encodeURIComponent(prefix)}${this.accountQuery("&")}`,
          downloadUrl: `${base}?prefix=${encodeURIComponent(prefix)}&download=1${this.accountQuery("&")}`,
        });
      }
      const next = res?.result?.nextCursor;
      if (!next || next === cursor || list.length === 0) break;
      cursor = next;
    }

    return { albumId, chatId, photos, notice: null };
  }

  async ensureNoteMedia(params: {
    serviceName: string;
    obsNamespace: string;
    oid: string;
  }): Promise<{ path: string; mime: string }> {
    const { serviceName, obsNamespace, oid } = params;
    if (!isSafeMediaSegment(serviceName) || !isSafeMediaSegment(obsNamespace) || !isSafeOidSegment(oid)) {
      throw new Error("Invalid note media parameters");
    }
    const hash = createHash("sha256").update(`${serviceName}/${obsNamespace}/${oid}`).digest("hex");
    const dest = join(this.noteMediaDir, `${hash}.bin`);
    if (existsSync(dest)) {
      const stat = statSync(dest);
      if (stat.size > 0) {
        return { path: dest, mime: sniffImageMime(dest) };
      }
    }
    const inflight = this.noteMediaInFlight.get(hash);
    if (inflight) return inflight;

    const job = (async () => {
      const client = this.requireClient();
      const doFetch = async (retryOnAuth = true): Promise<Buffer> => {
        const token = await this.getNoteChannelToken(client, !retryOnAuth);
        const url = `https://${client.base.endpoint}/oa/r/${encodeURIComponent(serviceName)}/${encodeURIComponent(obsNamespace)}/${encodeURIComponent(oid)}`;
        const res = await this.readLimiter.schedule(() =>
          client.base.fetch(url, {
            method: "GET",
            headers: {
              ...client.base.request.getHeader("GET"),
              "x-line-channeltoken": token,
              "x-line-mid": client.base.profile?.mid || this.mid || "",
            },
          }),
        );
        if (!res.ok) {
          if (res.status === 401 && retryOnAuth) {
            this.noteChannelToken = null;
            return doFetch(false);
          }
          throw new Error(`Note media download HTTP ${res.status}`);
        }
        return Buffer.from(await res.arrayBuffer());
      };
      const bytes = await doFetch();
      if (bytes.length === 0) throw new Error("Empty note media");
      writeFileSync(dest, bytes, { mode: 0o600 });
      chmodPrivate(dest);
      return { path: dest, mime: sniffImageMimeFromBuffer(bytes) };
    })();

    this.noteMediaInFlight.set(hash, job);
    try {
      return await job;
    } finally {
      this.noteMediaInFlight.delete(hash);
    }
  }

  async ensureAlbumPhoto(params: {
    chatId: string;
    albumId: string;
    oid: string;
    prefix?: "album/a" | "album/v";
  }): Promise<{ path: string; mime: string }> {
    const { chatId, albumId, oid } = params;
    const prefix: "album/a" | "album/v" = params.prefix === "album/v" ? "album/v" : "album/a";
    if (!isSafeMediaSegment(chatId) || !isSafeMediaSegment(albumId) || !isSafeOidSegment(oid)) {
      throw new Error("Invalid album media parameters");
    }
    const hash = createHash("sha256").update(`${chatId}/${albumId}/${prefix}/${oid}`).digest("hex");
    const dest = join(this.albumMediaDir, `${hash}.bin`);
    if (existsSync(dest)) {
      const stat = statSync(dest);
      if (stat.size > 0) {
        return { path: dest, mime: sniffImageMime(dest, prefix === "album/v" ? "video/mp4" : "image/jpeg") };
      }
    }
    const inflight = this.albumMediaInFlight.get(hash);
    if (inflight) return inflight;

    const job = (async () => {
      const client = this.requireClient();
      const targetChatId = await this.resolveNoteAlbumTargetId(client, chatId);
      if (!targetChatId) throw new Error("Album chat not found");
      const bytes = await this.readLimiter.schedule(() =>
        client.base.moa.downloadPhoto({ chatId: targetChatId, albumId, oid, prefix }),
      );
      const buf = Buffer.from(bytes);
      if (buf.length === 0) throw new Error("Empty album photo");
      writeFileSync(dest, buf, { mode: 0o600 });
      chmodPrivate(dest);
      return {
        path: dest,
        mime: sniffImageMimeFromBuffer(buf, prefix === "album/v" ? "video/mp4" : "image/jpeg"),
      };
    })();

    this.albumMediaInFlight.set(hash, job);
    try {
      return await job;
    } finally {
      this.albumMediaInFlight.delete(hash);
    }
  }

  private markExpired(detail: string, error?: unknown): void {
    this.otoGroupIds.clear();
    this.lastOtoSyncAt = 0;
    this.noteChannelToken = null;
    this.client = null;
    this.listening = false;
    this.state = "expired";
    this.detail = detail;
    this.qrSvg = null;
    this.pin = null;
    this.lastError = error ? safeError(error) : null;
    if (error) logError(detail, error);
  }
}

interface RawTalkLike {
  id?: string | number;
  from?: string;
  to?: string;
  toType?: string | number;
  text?: string;
  createdTime?: number | bigint;
  contentType?: string | number;
  contentMetadata?: Record<string, string>;
  chunks?: unknown[];
  [key: string]: unknown;
}

const THRIFT_MESSAGE_FIELDS: Record<string, string> = {
  "1": "from",
  "2": "to",
  "3": "toType",
  "4": "id",
  "5": "createdTime",
  "6": "deliveredTime",
  "10": "text",
  "15": "contentType",
  "18": "contentMetadata",
  "20": "chunks",
};

/**
 * Makes a raw LINE message safe for TalkMessage.fromRawTalk, which reads
 * raw.contentMetadata.e2eeVersion without checking that contentMetadata exists.
 * Also unwraps { success } / numeric-keyed thrift shapes and guarantees
 * contentMetadata is an object.
 */
export function normalizeTalkRaw(raw: unknown): RawTalkLike | null {
  if (!raw || typeof raw !== "object") return null;
  let obj = raw as Record<string, unknown>;
  if (obj.id == null && obj["4"] == null && obj.success && typeof obj.success === "object") {
    obj = obj.success as Record<string, unknown>;
  }
  if (obj.id == null && obj["4"] != null) {
    const mapped: Record<string, unknown> = {};
    for (const [fid, name] of Object.entries(THRIFT_MESSAGE_FIELDS)) {
      if (obj[fid] !== undefined) mapped[name] = obj[fid];
    }
    obj = mapped;
  }
  if (obj.id == null) return null;
  const meta = obj.contentMetadata;
  return {
    ...obj,
    id: String(obj.id),
    contentMetadata: meta && typeof meta === "object" ? (meta as Record<string, string>) : {},
  } as RawTalkLike;
}

const CONTENT_TYPE_BY_NUMBER: Record<string, string> = {
  "0": "NONE",
  "1": "IMAGE",
  "2": "VIDEO",
  "3": "AUDIO",
  "7": "STICKER",
  "13": "CONTACT",
  "14": "FILE",
  "15": "LOCATION",
};

function contentTypeName(value: unknown): string {
  if (value == null) return "NONE";
  const s = String(value);
  return CONTENT_TYPE_BY_NUMBER[s] || s;
}

export function isE2EEUnavailableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const data = (error as { data?: { code?: unknown } } | null)?.data;
  const code = data && data.code != null ? String(data.code) : "";
  return /E2EE|e2ee|encrypt/i.test(message + " " + code);
}


export interface MentionInputLike {
  mid?: string;
  all?: boolean;
  start: number;
  end: number;
}

/**
 * Builds LINE's contentMetadata.MENTION value from UTF-16 offsets into `text`.
 * Invalid entries (out of range, missing mid) are dropped. Returns null if none remain.
 */
export function buildMentionMetadata(text: string, mentions: MentionInputLike[] | undefined | null): string | null {
  if (!Array.isArray(mentions) || mentions.length === 0) return null;
  const mentionees: Array<Record<string, string>> = [];
  for (const m of mentions) {
    if (!m || typeof m !== "object") continue;
    const start = Number(m.start);
    const end = Number(m.end);
    if (!Number.isInteger(start) || !Number.isInteger(end)) continue;
    if (start < 0 || end <= start || end > text.length) continue;
    // Mentions cover an @ label and must not split a UTF-16 surrogate pair.
    if (text.charAt(start) !== "@") continue;
    const splitsPair = (i: number): boolean => {
      if (i <= 0 || i >= text.length) return false;
      const before = text.charCodeAt(i - 1);
      const after = text.charCodeAt(i);
      return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
    };
    if (splitsPair(start) || splitsPair(end)) continue;
    if (m.all === true) {
      mentionees.push({ S: String(start), E: String(end), A: "1" });
      continue;
    }
    const mid = typeof m.mid === "string" ? m.mid : "";
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(mid)) continue;
    mentionees.push({ S: String(start), E: String(end), M: mid });
  }
  if (!mentionees.length) return null;
  mentionees.sort((a, b) => Number(a.S) - Number(b.S));
  const disjoint: Array<Record<string, string>> = [];
  let previousEnd = 0;
  for (const m of mentionees) {
    if (Number(m.S) < previousEnd) continue;
    disjoint.push(m);
    previousEnd = Number(m.E);
  }
  return JSON.stringify({ MENTIONEES: disjoint });
}

/** Returns the MENTION metadata JSON if it parses and has mentionees. */
export function mentionJsonFromMetadata(meta: Record<string, string> | undefined | null): string | null {
  if (!meta || typeof meta.MENTION !== "string" || !meta.MENTION) return null;
  try {
    const parsed = JSON.parse(meta.MENTION) as { MENTIONEES?: unknown };
    if (!parsed || !Array.isArray(parsed.MENTIONEES) || parsed.MENTIONEES.length === 0) return null;
    return meta.MENTION;
  } catch {
    return null;
  }
}

/** Converts stored MENTION JSON into UI-friendly ranges. */
export function parseMentionRanges(json: string | null | undefined): Array<{ start: number; end: number; mid: string; all: boolean }> {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as { MENTIONEES?: Array<{ S?: unknown; E?: unknown; M?: unknown; A?: unknown }> };
    const list = parsed && Array.isArray(parsed.MENTIONEES) ? parsed.MENTIONEES : [];
    const out: Array<{ start: number; end: number; mid: string; all: boolean }> = [];
    for (const e of list) {
      const start = Number(e.S);
      const end = Number(e.E);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      out.push({ start, end, mid: e.M != null ? String(e.M) : "", all: e.A != null && String(e.A) !== "0" && String(e.A) !== "" });
    }
    return out.sort((a, b) => a.start - b.start);
  } catch {
    return [];
  }
}


export function stickerJsonFromMetadata(contentType: string, meta: Record<string, string> | undefined | null): string | null {
  if (contentType !== "STICKER" || !meta) return null;
  const id = String(meta.STKID || "");
  if (!/^\d{1,20}$/.test(id)) return null;
  return JSON.stringify({
    id,
    packageId: String(meta.STKPKGID || ""),
    version: String(meta.STKVER || "1"),
  });
}


/** Maps LINE predefined reaction (number or name) to our UI names. */
export function normalizeReactionType(value: unknown): string | null {
  const map: Record<string, string> = {
    "2": "NICE",
    "3": "LOVE",
    "4": "FUN",
    "5": "AMAZED",
    "6": "SAD",
    "7": "OMG",
    NICE: "NICE",
    LOVE: "LOVE",
    FUN: "FUN",
    AMAZING: "AMAZED",
    AMAZED: "AMAZED",
    SAD: "SAD",
    OMG: "OMG",
  };
  if (value == null) return null;
  return map[String(value)] || null;
}


export function isMediaContentType(contentType: string): boolean {
  return contentType === "IMAGE" || contentType === "FILE" || contentType === "VIDEO" || contentType === "AUDIO";
}

/** Returns the quoted message id when a raw LINE message is a reply. */
export function replyTargetFromRaw(raw: Record<string, unknown> | null | undefined): string | null {
  if (!raw) return null;
  const related = raw.relatedMessageId;
  if (related == null || related === "" || String(related) === "0") return null;
  const rel = raw.messageRelationType;
  if (rel != null && !(rel === 3 || rel === "REPLY" || rel === "3")) return null;
  const id = String(related);
  return /^\d+$/.test(id) ? id : null;
}

function chatIdFromMessage(message: TalkMessage): string {
  if (message.to.type === "GROUP" || message.to.type === "ROOM") return message.to.id;
  return message.isMyMessage ? message.to.id : message.from.id;
}

function safeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/[A-Za-z0-9+/=_-]{24,}/g, "[redacted]");
}

interface RawBoxMessage {
  id?: string;
  text?: string;
  createdTime?: number | bigint;
  contentType?: string | number;
  contentMetadata?: Record<string, string>;
  chunks?: unknown[];
}

interface MessageBoxLike {
  id: string;
  midType?: string | number;
  lastDeliveredMessageId?: { deliveredTime?: number | bigint; messageId?: number | bigint };
  unreadCount?: number | bigint;
  lastMessages?: RawBoxMessage[];
  hiddenAtMessageId?: number | bigint;
}

function toNumber(value: unknown): number {
  if (value == null) return 0;
  const n = typeof value === "bigint" ? Number(value) : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toBigInt(value: unknown): bigint {
  try {
    return value == null ? 0n : BigInt(value as never);
  } catch {
    return 0n;
  }
}

function isHiddenBox(box: MessageBoxLike): boolean {
  const hiddenAt = toBigInt(box.hiddenAtMessageId);
  if (hiddenAt <= 0n) return false;
  const lastId = toBigInt(box.lastDeliveredMessageId?.messageId);
  return lastId <= hiddenAt;
}

function pickLastMessage(box: MessageBoxLike): RawBoxMessage | null {
  const list = box.lastMessages || [];
  let best: RawBoxMessage | null = null;
  for (const m of list) {
    if (!best || toNumber(m.createdTime) >= toNumber(best.createdTime)) best = m;
  }
  return best;
}

export function classifyContactChatType(
  id: string,
  contact?: { capableBuddy?: boolean; attributes?: number; type?: unknown } | null,
): ChatType {
  if (id.startsWith("c")) return "group";
  if (id.startsWith("r")) return "room";
  if (contact) {
    if (contact.capableBuddy === true) return "official";
    if ((Number(contact.attributes || 0) & 32) !== 0) return "official";
    const t = String(contact.type || "").toUpperCase();
    if (t.includes("BOT") || t.includes("OFFICIAL") || t.includes("BUDDY")) return "official";
  }
  return "friend";
}

function kindFromMid(id: string): string {
  if (id.startsWith("c")) return "group";
  if (id.startsWith("r")) return "room";
  return "user";
}

const CONTENT_TYPE_NAMES: Record<string, string> = {
  "0": "NONE",
  "1": "IMAGE",
  "2": "VIDEO",
  "3": "AUDIO",
  "7": "STICKER",
  "14": "FILE",
  "15": "LOCATION",
  "13": "CONTACT",
  "6": "CALL",
};

export function previewFor(contentType: unknown, text: unknown): string {
  let ct = String(contentType ?? "NONE");
  ct = CONTENT_TYPE_NAMES[ct] || ct;
  if (ct === "IMAGE") return "[Photo]";
  if (ct === "STICKER") return "[STICKER]";
  if (ct === "VIDEO") return "[VIDEO]";
  if (ct === "AUDIO") return "[AUDIO]";
  if (ct === "FILE") return "[FILE]";
  const t = typeof text === "string" ? text : "";
  if (t) return t;
  if (ct === "LOCATION") return "ส่งตำแหน่ง";
  if (ct === "CONTACT") return "ส่งรายชื่อผู้ติดต่อ";
  if (ct && ct !== "NONE") return "[" + ct + "]";
  return "";
}


function isSafeMediaSegment(value: string): boolean {
  return /^[A-Za-z0-9_-]{1,80}$/.test(value);
}

function isSafeOidSegment(value: string): boolean {
  return /^[A-Za-z0-9._-]{1,200}$/.test(value) && value !== "." && value !== ".." && !value.includes("..");
}

function sniffImageMimeFromBuffer(buf: Buffer, fallback = "image/jpeg"): string {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf.length >= 4 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return "image/gif";
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (buf.length >= 8 && buf.subarray(4, 8).toString("ascii") === "ftyp") return "video/mp4";
  return fallback;
}

function sniffImageMime(filePath: string, fallback = "image/jpeg"): string {
  try {
    const head = readFileSync(filePath).subarray(0, 16);
    return sniffImageMimeFromBuffer(head, fallback);
  } catch {
    return fallback;
  }
}


/** Maps LINE email-login failures to a Thai message. Never includes the password. */
export function describeEmailLoginError(error: unknown): string {
  const raw = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  const text = raw.toLowerCase();
  if (text.includes("regexpunmatch") && text.includes("password")) {
    return "รหัสผ่านไม่ถูกต้องตามรูปแบบที่ LINE รับ (อย่างน้อย 8 ตัว และใช้ได้เฉพาะตัวอักษรอังกฤษ ตัวเลข และสัญลักษณ์)";
  }
  if (text.includes("regexpunmatch")) return "รูปแบบอีเมลไม่ถูกต้อง";
  if (/password|credential|authentication failed|invalid.*(email|account)|wrong/.test(text)) {
    return "อีเมลหรือรหัสผ่านไม่ถูกต้อง";
  }
  if (/rate|too many|limit|exceed/.test(text)) return "ลองเข้าสู่ระบบบ่อยเกินไป กรุณารอสักครู่แล้วลองใหม่";
  if (/block|suspend|banned|not allowed|unsupported|qr/.test(text)) {
    return "LINE ไม่อนุญาตให้เข้าสู่ระบบด้วยอีเมลบนอุปกรณ์นี้ กรุณาใช้ QR Code แทน";
  }
  return "เข้าสู่ระบบด้วยอีเมลไม่สำเร็จ กรุณาลองใหม่ หรือใช้ QR Code แทน";
}

