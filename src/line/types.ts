import type { MessageRecord } from "../db.js";
export type AccountKind = "personal" | "oa";

export type LineState =
  | "starting"
  | "needs_login"
  | "qr_pending"
  | "email_pending"
  | "pin_pending"
  | "ready"
  | "expired"
  | "error";

export interface LinePublicStatus {
  state: LineState;
  detail: string;
  displayName: string | null;
  mid: string | null;
  qrSvg: string | null;
  pin: string | null;
  loginMethod?: "qr" | "email" | null;
  listening: boolean;
  lastError: string | null;
  device: "ANDROIDSECONDARY" | "MESSAGING_API";
  legyEncrypted: false;
  accountId?: string;
  kind?: AccountKind;
}

export interface NoteMediaItem {
  objectId: string;
  serviceName: string;
  obsNamespace: string;
  type: string;
  width: number;
  height: number;
  url: string;
  downloadUrl: string;
}

export interface ChatNoteItem {
  id: string;
  authorMid: string;
  authorName: string;
  authorAvatarUrl: string | null;
  createdTime: number;
  updatedTime: number;
  text: string;
  media: NoteMediaItem[];
  likeCount: number;
  commentCount: number;
}

export interface ChatNotesResult {
  notes: ChatNoteItem[];
  notice?: string | null;
}

export interface AlbumPhotoItem {
  id: string;
  oid: string;
  prefix: "album/a" | "album/v";
  resourceType: string;
  width: number;
  height: number;
  createdTime: number;
  shotTime: number;
  authorMid: string;
  authorName: string;
  url: string;
  downloadUrl: string;
}

export interface ChatAlbumItem {
  id: string;
  chatId: string;
  title: string;
  photoCount: number;
  createdTime: number;
  updatedTime: number;
  coverUrl: string | null;
  coverOid: string | null;
  coverPrefix: "album/a" | "album/v";
}

export interface ChatAlbumsResult {
  albums: ChatAlbumItem[];
  notice?: string | null;
}

export interface ChatAlbumDetailResult {
  albumId: string;
  chatId: string;
  photos: AlbumPhotoItem[];
  notice?: string | null;
}

export interface LineRuntime {
  getPublicStatus(): LinePublicStatus;
  getKeepMemoMid(): string | null;
  restore(): Promise<void>;
  startQrLogin(): Promise<void>;
  startEmailLogin?(email: string, password: string): Promise<void>;
  cancelLogin?(): Promise<void>;
  syncChats(force?: boolean): Promise<void>;
  fetchChatMessages(chatId: string, limit?: number, force?: boolean): Promise<void>;
  sendText(chatId: string, text: string, mentions?: MentionInput[], replyToMessageId?: string): Promise<{ id: string }>;
  sendImage(chatId: string, jpeg: Buffer, filename: string): Promise<{ id: string }>;
  sendFile(
    chatId: string,
    input: { buffer: Buffer; filename: string; mimeType?: string },
  ): Promise<{ id: string }>;
  ensureMedia(messageId: string): Promise<{ mediaId: string; mime: string; path: string }>;
  ensureAvatar(mid: string): Promise<{ path: string; mime: string } | null>;
  listChatNotes(chatId: string): Promise<ChatNotesResult>;
  listChatAlbums(chatId: string): Promise<ChatAlbumsResult>;
  listAlbumPhotos(chatId: string, albumId: string): Promise<ChatAlbumDetailResult>;
  ensureNoteMedia(params: {
    serviceName: string;
    obsNamespace: string;
    oid: string;
  }): Promise<{ path: string; mime: string }>;
  ensureAlbumPhoto(params: {
    chatId: string;
    albumId: string;
    oid: string;
    prefix?: "album/a" | "album/v";
  }): Promise<{ path: string; mime: string }>;
  shutdown(): Promise<void>;
  /** Members of a group/room for @mention autocomplete. Optional (OA sessions omit it). */
  listChatMembers?(chatId: string): Promise<ChatMembersResult>;
  /** Clear unread locally and tell LINE (sendChatChecked) in the background. */
  markChatRead?(chatId: string): void;
  reactToMessage?(chatId: string, messageId: string, reactionType: string | null): Promise<void>;
  unsendMessage?(chatId: string, messageId: string): Promise<void>;
  sendSticker?(chatId: string, sticker: { id: string; packageId: string; version?: string }): Promise<{ id: string }>;
  refreshReadReceipts?(chatId: string): Promise<void>;
  annotateReadCounts?(chatId: string, messages: MessageRecord[]): Array<MessageRecord & { readCount?: number }>;
  sendVideo?(
    chatId: string,
    input: {
      buffer: Buffer;
      filename: string;
      mimeType?: string;
      thumbnail?: Buffer;
      durationMs?: number | null;
    },
  ): Promise<{ id: string }>;
  getCallStatus?(): CallStatusSnapshot;
  onCallStatusChange?(listener: (status: CallStatusSnapshot) => void): () => void;
  startVoiceCall?(peerMid: string, peerName?: string): Promise<CallStatusSnapshot>;
  answerVoiceCall?(): Promise<CallStatusSnapshot>;
  rejectVoiceCall?(): Promise<CallStatusSnapshot>;
  hangupVoiceCall?(): Promise<CallStatusSnapshot>;
  setCallMuted?(muted: boolean): CallStatusSnapshot;
  pushCallMicPcm?(pcm: Int16Array): void;
  subscribeCallSpeakerPcm?(listener: (pcm: Int16Array) => void): () => void;
  createMeetingLink?(chatId: string, opts?: { title?: string; sendToChat?: boolean }): Promise<MeetingLinkResult>;
  getMeetingLink?(chatId: string): MeetingLinkResult | null;
}

export type VoiceCallState = "idle" | "ringing_out" | "ringing_in" | "active" | "ended";

export interface CallStatusSnapshot {
  state: VoiceCallState;
  callId: string | null;
  peerMid: string | null;
  peerName: string | null;
  callType: "AUDIO" | "VIDEO" | null;
  direction: "outgoing" | "incoming" | null;
  startedAt: number | null;
  connectedAt: number | null;
  muted: boolean;
  notice: string | null;
  error: string | null;
}

export interface MeetingLinkResult {
  url: string;
  ticket: string;
  title: string;
  chatId: string;
  sentMessageId?: string;
  notice?: string;
}

export interface MentionInput {
  mid?: string;
  all?: boolean;
  start: number;
  end: number;
}

export interface ChatMemberItem {
  mid: string;
  displayName: string;
  avatarUrl: string;
  all?: boolean;
}

export interface ChatMembersResult {
  members: ChatMemberItem[];
}

