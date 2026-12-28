import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ArchiveDb } from "../db.js";
import { ensurePrivateDir } from "../secure-fs.js";
import type { AlbumPhotoItem, CallStatusSnapshot, ChatAlbumDetailResult, ChatAlbumItem, ChatAlbumsResult, ChatMembersResult, ChatNoteItem, ChatNotesResult, LinePublicStatus, LineRuntime, LineState, MeetingLinkResult, MentionInput } from "./types.js";
import { createIdleCallStatus } from "./call-manager.js";
import { MAX_VIDEO_BYTES, detectVideoMime } from "../media/video.js";

export class MockLineRuntime implements LineRuntime {
  state: LineState = "needs_login";
  qrStarts = 0;
  sentTexts: Array<{ chatId: string; text: string }> = [];
  sentImages: Array<{ chatId: string; bytes: number }> = [];
  mockNotes = new Map<string, ChatNoteItem[]>();
  mockAlbums = new Map<string, ChatAlbumItem[]>();
  mockAlbumPhotos = new Map<string, AlbumPhotoItem[]>();
  private mediaDir: string;

  constructor(
    private readonly db: ArchiveDb,
    dataDir: string,
  ) {
    ensurePrivateDir(dataDir);
    this.mediaDir = join(dataDir, "media");
    mkdirSync(this.mediaDir, { recursive: true });
    this.seed();
  }

  getPublicStatus(): LinePublicStatus {
    return {
      state: this.state,
      detail: this.state === "ready" ? "Mock LINE session" : "Mock LINE needs login",
      displayName: this.state === "ready" ? "Mock User" : null,
      mid: this.state === "ready" ? "u-self" : null,
      qrSvg: this.state === "qr_pending" ? "<svg xmlns='http://www.w3.org/2000/svg'></svg>" : null,
      pin: this.state === "pin_pending" ? "123456" : null,
      loginMethod: this.loginMethod,
      listening: this.state === "ready",
      lastError: null,
      device: "ANDROIDSECONDARY",
      legyEncrypted: false,
    };
  }

  getKeepMemoMid(): string | null {
    return this.state === "ready" ? "u-self" : null;
  }

  async restore(): Promise<void> {
    this.state = "needs_login";
  }

  emailLogins: string[] = [];
  cancelCount = 0;
  loginMethod: "qr" | "email" | null = null;

  async startEmailLogin(email: string, _password: string): Promise<void> {
    if (this.state === "ready") return;
    this.emailLogins.push(email);
    this.loginMethod = "email";
    this.state = "pin_pending";
  }

  async cancelLogin(): Promise<void> {
    if (this.state === "ready") return;
    this.cancelCount += 1;
    this.loginMethod = null;
    this.state = "needs_login";
  }

  async startQrLogin(): Promise<void> {
    this.qrStarts += 1;
    this.state = "qr_pending";
  }

  completeLogin(): void {
    this.state = "ready";
  }

  async syncChats(): Promise<void> {
    this.seed();
  }

  async fetchChatMessages(_chatId: string, _limit?: number): Promise<void> {
    this.seed();
  }

  sentReplies: Array<{ chatId: string; replyToMessageId: string }> = [];
  unsentIds: string[] = [];

  async unsendMessage(chatId: string, messageId: string): Promise<void> {
    this.ensureReady();
    const stored = this.db.getMessage(messageId);
    if (!stored || stored.chatId !== chatId) throw new Error("ไม่พบข้อความนี้");
    if (!stored.isMine) throw new Error("ยกเลิกได้เฉพาะข้อความที่เราส่งเอง");
    this.unsentIds.push(messageId);
    this.db.markMessageUnsent(messageId);
  }

  sentMentions: Array<{ chatId: string; mentions: MentionInput[] }> = [];
  readMarks: string[] = [];

  async sendText(chatId: string, text: string, mentions?: MentionInput[], replyToMessageId?: string): Promise<{ id: string }> {
    if (replyToMessageId) this.sentReplies.push({ chatId, replyToMessageId });
    if (mentions && mentions.length) this.sentMentions.push({ chatId, mentions });
    this.ensureReady();
    this.sentTexts.push({ chatId, text });
    const id = `m-${Date.now()}-${this.sentTexts.length}`;
    this.db.upsertMessage({
      id,
      chatId,
      fromId: "u-self",
      fromName: "Mock User",
      isMine: true,
      contentType: "NONE",
      text,
      createdAt: Date.now(),
      mediaId: null,
      replyToMessageId: replyToMessageId || null,
    });
    return { id };
  }

  async sendImage(chatId: string, jpeg: Buffer, _filename: string): Promise<{ id: string }> {
    this.ensureReady();
    this.sentImages.push({ chatId, bytes: jpeg.length });
    const id = `img-${Date.now()}`;
    const path = join(this.mediaDir, `${id}.jpg`);
    writeFileSync(path, jpeg);
    this.db.upsertMessage({
      id,
      chatId,
      fromId: "u-self",
      fromName: "Mock User",
      isMine: true,
      contentType: "IMAGE",
      text: "",
      createdAt: Date.now(),
      mediaId: id,
    });
    this.db.saveMedia({
      id,
      messageId: id,
      mime: "image/jpeg",
      path,
      createdAt: Date.now(),
    });
    return { id };
  }

  sentFiles: Array<{ chatId: string; filename: string; bytes: number; mimeType: string }> = [];

  async sendFile(
    chatId: string,
    input: { buffer: Buffer; filename: string; mimeType?: string },
  ): Promise<{ id: string }> {
    this.ensureReady();
    if (!input.buffer.length) throw new Error("ไฟล์ว่างเปล่า ส่งไม่ได้");
    if (input.buffer.length > 50 * 1024 * 1024) throw new Error("ไฟล์ใหญ่เกิน 50 MB ส่งไม่ได้");
    const filename = input.filename || "file";
    this.sentFiles.push({
      chatId,
      filename,
      bytes: input.buffer.length,
      mimeType: input.mimeType || "application/octet-stream",
    });
    const id = "file-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
    const path = join(this.mediaDir, id + ".bin");
    writeFileSync(path, input.buffer);
    this.db.upsertMessage({
      id,
      chatId,
      fromId: "u-self",
      fromName: "Mock User",
      isMine: true,
      contentType: "FILE",
      text: "",
      createdAt: Date.now(),
      mediaId: id,
      fileName: filename,
      fileSize: input.buffer.length,
    });
    this.db.saveMedia({
      id,
      messageId: id,
      mime: input.mimeType || "application/octet-stream",
      path,
      createdAt: Date.now(),
    });
    return { id };
  }

  async ensureMedia(messageId: string): Promise<{ mediaId: string; mime: string; path: string }> {
    const media = this.db.getMediaByMessage(messageId) || this.db.getMedia(messageId);
    if (!media) throw new Error("media not found");
    return { mediaId: media.id, mime: media.mime, path: media.path };
  }

  async ensureAvatar(_mid: string): Promise<{ path: string; mime: string } | null> {
    return null;
  }

  async shutdown(): Promise<void> {}

  private ensureReady(): void {
    if (this.state !== "ready") throw new Error("LINE is not logged in");
  }

  private seed(): void {
    this.db.upsertChat({
      id: "u-friend",
      name: "สมชาย",
      kind: "user",
      lastMessageAt: 1000,
      lastPreview: "สวัสดี",
      unread: 0,
      updatedAt: Date.now(),
    });
    this.db.upsertMessage({
      id: "msg-1",
      chatId: "u-friend",
      fromId: "u-friend",
      fromName: "สมชาย",
      isMine: false,
      contentType: "NONE",
      text: "สวัสดี",
      createdAt: 1000,
      mediaId: null,
    });
  }

  sentStickers: Array<{ chatId: string; id: string; packageId: string; version: string }> = [];

  async sendSticker(chatId: string, sticker: { id: string; packageId: string; version?: string }): Promise<{ id: string }> {
    this.ensureReady();
    const version = sticker.version || "1";
    this.sentStickers.push({ chatId, id: sticker.id, packageId: sticker.packageId, version });
    const id = "stk-" + Date.now() + "-" + this.sentStickers.length;
    this.db.upsertMessage({
      id,
      chatId,
      fromId: "u-self",
      fromName: "Mock User",
      isMine: true,
      contentType: "STICKER",
      text: "",
      createdAt: Date.now(),
      mediaId: null,
      stickerJson: JSON.stringify({ id: sticker.id, packageId: sticker.packageId, version }),
    });
    return { id };
  }

  sentReactions: Array<{ chatId: string; messageId: string; reactionType: string | null }> = [];

  async reactToMessage(chatId: string, messageId: string, reactionType: string | null): Promise<void> {
    this.ensureReady();
    this.sentReactions.push({ chatId, messageId, reactionType });
    this.db.setMessageReaction(chatId, messageId, "u-self", reactionType);
  }

  async listChatMembers(chatId: string): Promise<ChatMembersResult> {
    this.ensureReady();
    if (!chatId.startsWith("c") && !chatId.startsWith("r")) return { members: [] };
    return {
      members: [
        { mid: "", all: true, displayName: "ทั้งหมด", avatarUrl: "" },
        { mid: "u-alice", displayName: "Alice", avatarUrl: "/api/avatar/u-alice" },
        { mid: "u-bob", displayName: "Bob", avatarUrl: "/api/avatar/u-bob" },
      ],
    };
  }

  markChatRead(chatId: string): void {
    this.readMarks.push(chatId);
    this.db.markChatRead(chatId);
  }

  async listChatNotes(chatId: string): Promise<ChatNotesResult> {
    return { notes: this.mockNotes.get(chatId) || [], notice: null };
  }

  async listChatAlbums(chatId: string): Promise<ChatAlbumsResult> {
    return { albums: this.mockAlbums.get(chatId) || [], notice: null };
  }

  async listAlbumPhotos(chatId: string, albumId: string): Promise<ChatAlbumDetailResult> {
    const key = `${chatId}:${albumId}`;
    return { albumId, chatId, photos: this.mockAlbumPhotos.get(key) || [], notice: null };
  }

  async ensureNoteMedia(params: {
    serviceName: string;
    obsNamespace: string;
    oid: string;
  }): Promise<{ path: string; mime: string }> {
    const safe = params.oid.replace(/[^A-Za-z0-9_-]/g, "") || "note";
    const file = join(this.mediaDir, `mock-note-${safe}.png`);
    if (!existsSync(file)) {
      // 1x1 valid PNG
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      );
      writeFileSync(file, png);
    }
    return { path: file, mime: "image/png" };
  }

  async ensureAlbumPhoto(params: {
    chatId: string;
    albumId: string;
    oid: string;
    prefix?: "album/a" | "album/v";
  }): Promise<{ path: string; mime: string }> {
    const safe = params.oid.replace(/[^A-Za-z0-9_-]/g, "") || "album";
    if (params.prefix === "album/v") {
      const vfile = join(this.mediaDir, "mock-album-" + safe + ".mp4");
      if (!existsSync(vfile)) {
        const fakeMp4 = Buffer.concat([
          Buffer.from([0x00, 0x00, 0x00, 0x18]),
          Buffer.from("ftypmp42", "ascii"),
          Buffer.alloc(12, 0),
          Buffer.from("mock-album-video-payload-bytes", "ascii"),
        ]);
        writeFileSync(vfile, fakeMp4);
      }
      return { path: vfile, mime: "video/mp4" };
    }
    const file = join(this.mediaDir, `mock-album-${safe}.png`);
    if (!existsSync(file)) {
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      );
      writeFileSync(file, png);
    }
    return { path: file, mime: "image/png" };
  }

  sentVideos: Array<{ chatId: string; filename: string; bytes: number; mimeType: string; durationMs: number | null }> = [];
  private callStatus: CallStatusSnapshot = createIdleCallStatus();
  private callListeners = new Set<(status: CallStatusSnapshot) => void>();
  private speakerListeners = new Set<(pcm: Int16Array) => void>();
  receivedMicChunks = 0;
  private meetingLinks = new Map<string, MeetingLinkResult>();

  async sendVideo(
    chatId: string,
    input: { buffer: Buffer; filename: string; mimeType?: string; thumbnail?: Buffer; durationMs?: number | null },
  ): Promise<{ id: string }> {
    this.ensureReady();
    if (!input.buffer.length) throw new Error("ไฟล์วิดีโอว่างเปล่า ส่งไม่ได้");
    if (input.buffer.length > MAX_VIDEO_BYTES) {
      throw new Error("วิดีโอใหญ่เกิน 200 MB ส่งไม่ได้");
    }
    const filename = input.filename || "video.mp4";
    const mime = input.mimeType || detectVideoMime(filename, input.buffer);
    this.sentVideos.push({
      chatId,
      filename,
      bytes: input.buffer.length,
      mimeType: mime,
      durationMs: input.durationMs ?? null,
    });
    const id = "vid-" + Date.now() + "-" + this.sentVideos.length;
    const filePath = join(this.mediaDir, id + ".mp4");
    writeFileSync(filePath, input.buffer);
    this.db.upsertMessage({
      id,
      chatId,
      fromId: "u-self",
      fromName: "Mock User",
      isMine: true,
      contentType: "VIDEO",
      text: "",
      createdAt: Date.now(),
      mediaId: id,
      fileName: filename,
      fileSize: input.buffer.length,
    });
    this.db.saveMedia({
      id,
      messageId: id,
      mime,
      path: filePath,
      createdAt: Date.now(),
    });
    return { id };
  }

  private emitCallStatus(): void {
    const snap = { ...this.callStatus };
    for (const cb of this.callListeners) cb(snap);
  }

  getCallStatus(): CallStatusSnapshot {
    return { ...this.callStatus };
  }

  onCallStatusChange(listener: (status: CallStatusSnapshot) => void): () => void {
    this.callListeners.add(listener);
    return () => {
      this.callListeners.delete(listener);
    };
  }

  simulateIncomingCall(opts: { peerMid: string; peerName?: string; callType?: "AUDIO" | "VIDEO"; callId?: string }): CallStatusSnapshot {
    const callType = opts.callType || "AUDIO";
    const name = opts.peerName || opts.peerMid;
    this.callStatus = {
      state: "ringing_in",
      callId: opts.callId || "mock-in-" + Date.now(),
      peerMid: opts.peerMid,
      peerName: name,
      callType,
      direction: "incoming",
      startedAt: Date.now(),
      connectedAt: null,
      muted: false,
      notice: callType === "VIDEO"
        ? "มีสายวิดีโอคอลเข้าจาก " + name + " — รับสายวิดีโอคอลบนมือถือ หรือสร้างลิงก์ LINE Meeting"
        : "มีสายโทรเข้าจาก " + name,
      error: null,
    };
    this.emitCallStatus();
    return this.getCallStatus();
  }

  simulateCancelCall(): CallStatusSnapshot {
    this.callStatus = {
      ...this.callStatus,
      state: "ended",
      notice: "อีกฝ่ายวางสายแล้ว",
      error: null,
    };
    this.emitCallStatus();
    return this.getCallStatus();
  }

  async startVoiceCall(peerMid: string, peerName?: string): Promise<CallStatusSnapshot> {
    this.ensureReady();
    if (!peerMid.startsWith("u")) {
      throw new Error("โทรเสียง 1:1 ใช้ได้เฉพาะแชทส่วนตัวเท่านั้น");
    }
    this.callStatus = {
      state: "active",
      callId: "mock-out-" + Date.now(),
      peerMid,
      peerName: peerName || peerMid,
      callType: "AUDIO",
      direction: "outgoing",
      startedAt: Date.now(),
      connectedAt: Date.now(),
      muted: false,
      notice: "เชื่อมต่อแล้ว",
      error: null,
    };
    this.emitCallStatus();
    return this.getCallStatus();
  }

  async answerVoiceCall(): Promise<CallStatusSnapshot> {
    this.ensureReady();
    if (this.callStatus.state !== "ringing_in") {
      throw new Error("ไม่มีสายเรียกเข้าในขณะนี้");
    }
    if (this.callStatus.callType === "VIDEO") {
      throw new Error("ยังไม่รองรับรับสายวิดีโอคอล 1:1 บนเว็บ กรุณารับสายบนมือถือ หรือสร้างลิงก์ LINE Meeting");
    }
    this.callStatus = {
      ...this.callStatus,
      state: "active",
      connectedAt: Date.now(),
      notice: "เชื่อมต่อแล้ว",
      error: null,
    };
    this.emitCallStatus();
    return this.getCallStatus();
  }

  async rejectVoiceCall(): Promise<CallStatusSnapshot> {
    this.callStatus = {
      ...this.callStatus,
      state: "ended",
      notice: "ปฏิเสธสายแล้ว",
      error: null,
    };
    this.emitCallStatus();
    return this.getCallStatus();
  }

  async hangupVoiceCall(): Promise<CallStatusSnapshot> {
    this.callStatus = {
      ...this.callStatus,
      state: "ended",
      notice: "วางสายแล้ว",
      error: null,
    };
    this.emitCallStatus();
    return this.getCallStatus();
  }

  setCallMuted(muted: boolean): CallStatusSnapshot {
    this.callStatus = { ...this.callStatus, muted: Boolean(muted) };
    this.emitCallStatus();
    return this.getCallStatus();
  }

  pushCallMicPcm(pcm: Int16Array): void {
    if (this.callStatus.state === "active" && !this.callStatus.muted && pcm.length) {
      this.receivedMicChunks += 1;
    }
  }

  subscribeCallSpeakerPcm(listener: (pcm: Int16Array) => void): () => void {
    this.speakerListeners.add(listener);
    return () => {
      this.speakerListeners.delete(listener);
    };
  }

  getMeetingLink(chatId: string): MeetingLinkResult | null {
    return this.meetingLinks.get(chatId) || null;
  }

  async createMeetingLink(
    chatId: string,
    opts?: { title?: string; sendToChat?: boolean },
  ): Promise<MeetingLinkResult> {
    this.ensureReady();
    const ticket = "mock-" + chatId.replace(/[^A-Za-z0-9]/g, "") + "-" + Date.now().toString(36);
    const url = "https://line.me/R/meeting/" + ticket;
    const title = (opts?.title || "").trim() || "LINE Meeting";
    const result: MeetingLinkResult = { url, ticket, title, chatId };
    this.meetingLinks.set(chatId, result);
    if (opts?.sendToChat) {
      const sent = await this.sendText(chatId, "ลิงก์วิดีโอคอล LINE Meeting: " + url);
      result.sentMessageId = sent.id;
    }
    return result;
  }

}
