import { randomUUID } from "node:crypto";
import { CompatDatabase } from "./sqlite.js";
import { chmodPrivate, ensurePrivateDir } from "./secure-fs.js";
import { join } from "node:path";
import type { AccountKind } from "./line/types.js";

export const DEFAULT_ACCOUNT_ID = "personal-default";

export type ChatType = "friend" | "group" | "official" | "room";

export interface AccountRecord {
  id: string;
  kind: AccountKind;
  displayName: string;
  lineMid: string;
  avatarUrl: string;
  oaChannelSecret: string;
  oaAccessToken: string;
  createdAt: number;
}

export interface ChatRecord {
  id: string;
  accountId?: string;
  name: string;
  kind: string;
  chatType: ChatType;
  lastMessageAt: number;
  lastPreview: string;
  unread: number;
  updatedAt: number;
  pinned?: boolean;
  pinnedAt?: number;
}

export type ChatUpsertInput = Omit<ChatRecord, "chatType"> & {
  chatType?: ChatType;
};

export interface ChatFolderRecord {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: number;
  chatIds: string[];
  accountMid: string;
  accountId: string;
}

export interface MessageRecord {
  id: string;
  accountId?: string;
  chatId: string;
  fromId: string;
  fromName: string;
  isMine: boolean;
  contentType: string;
  text: string;
  createdAt: number;
  mediaId: string | null;
  /** Original filename for FILE messages. */
  fileName?: string | null;
  /** Size in bytes for FILE messages. */
  fileSize?: number | null;
  /** LINE contentMetadata.MENTION JSON, when the message tags people. */
  mentionJson?: string | null;
  /** JSON { id, packageId, version } for STICKER messages. */
  stickerJson?: string | null;
  /** Id of the quoted message when this message is a reply. */
  replyToMessageId?: string | null;
  /** True when the message was unsent (ยกเลิกข้อความแล้ว). */
  unsent?: boolean;
}

export interface MediaRecord {
  id: string;
  messageId: string;
  mime: string;
  path: string;
  createdAt: number;
}

export class ArchiveDb {
  readonly db: CompatDatabase;
  readonly path: string;

  constructor(dataDir: string) {
    ensurePrivateDir(dataDir);
    this.path = join(dataDir, "archive.sqlite");
    this.db = new CompatDatabase(this.path);
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.migrate();
    this.protectFiles();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        display_name TEXT NOT NULL DEFAULT '',
        line_mid TEXT NOT NULL DEFAULT '',
        avatar_url TEXT NOT NULL DEFAULT '',
        oa_channel_secret TEXT NOT NULL DEFAULT '',
        oa_access_token TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS chats (
        account_id TEXT NOT NULL DEFAULT 'personal-default',
        id TEXT NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        chat_type TEXT NOT NULL DEFAULT 'friend',
        last_message_at INTEGER NOT NULL DEFAULT 0,
        last_preview TEXT NOT NULL DEFAULT '',
        unread INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (account_id, id)
      );
      CREATE TABLE IF NOT EXISTS messages (
        account_id TEXT NOT NULL DEFAULT 'personal-default',
        id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        from_id TEXT NOT NULL DEFAULT '',
        from_name TEXT NOT NULL DEFAULT '',
        is_mine INTEGER NOT NULL DEFAULT 0,
        content_type TEXT NOT NULL DEFAULT 'NONE',
        text TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL DEFAULT 0,
        media_id TEXT,
        PRIMARY KEY (account_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_messages_chat_created
        ON messages(chat_id, created_at);
      CREATE TABLE IF NOT EXISTS media (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        mime TEXT NOT NULL,
        path TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chat_folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL DEFAULT 0,
        account_mid TEXT NOT NULL DEFAULT '',
        account_id TEXT NOT NULL DEFAULT 'personal-default'
      );
      CREATE TABLE IF NOT EXISTS avatars (
        mid TEXT PRIMARY KEY,
        picture_path TEXT NOT NULL DEFAULT '',
        checked_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS chat_folder_items (
        folder_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        PRIMARY KEY (folder_id, chat_id),
        FOREIGN KEY (folder_id) REFERENCES chat_folders(id) ON DELETE CASCADE
      );
    `);

    // Migrate legacy chats table (missing chat_type or missing composite PK on account_id)
    const chatCols = this.db.prepare("PRAGMA table_info(chats)").all() as Array<{
      name: string;
      pk: number;
    }>;
    const hasChatType = chatCols.some((c) => c.name === "chat_type");
    if (!hasChatType) {
      this.db.exec("ALTER TABLE chats ADD COLUMN chat_type TEXT NOT NULL DEFAULT 'friend';");
      this.db.exec(`
        UPDATE chats
        SET chat_type = CASE
          WHEN kind = 'group' THEN 'group'
          WHEN kind = 'room' THEN 'room'
          ELSE 'friend'
        END
      `);
    }
    const chatAcctCol = chatCols.find((c) => c.name === "account_id");
    if (!chatAcctCol || Number(chatAcctCol.pk) === 0) {
      const hasCol = Boolean(chatAcctCol);
      this.db.exec("BEGIN");
      try {
        this.db.exec(`
          CREATE TABLE chats_v2 (
            account_id TEXT NOT NULL DEFAULT 'personal-default',
            id TEXT NOT NULL,
            name TEXT NOT NULL,
            kind TEXT NOT NULL,
            chat_type TEXT NOT NULL DEFAULT 'friend',
            last_message_at INTEGER NOT NULL DEFAULT 0,
            last_preview TEXT NOT NULL DEFAULT '',
            unread INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (account_id, id)
          );
          INSERT INTO chats_v2 (account_id, id, name, kind, chat_type, last_message_at, last_preview, unread, updated_at)
          SELECT ${hasCol ? "COALESCE(NULLIF(account_id, ''), 'personal-default')" : "'personal-default'"},
                 id, name, kind, chat_type, last_message_at, last_preview, unread, updated_at
          FROM chats;
          DROP TABLE chats;
          ALTER TABLE chats_v2 RENAME TO chats;
        `);
        this.db.exec("COMMIT");
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    }
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_chats_account ON chats(account_id, last_message_at DESC);");

    // Migrate legacy messages table (missing composite PK on account_id)
    const msgCols = this.db.prepare("PRAGMA table_info(messages)").all() as Array<{
      name: string;
      pk: number;
    }>;
    const msgAcctCol = msgCols.find((c) => c.name === "account_id");
    if (!msgAcctCol || Number(msgAcctCol.pk) === 0) {
      const hasCol = Boolean(msgAcctCol);
      this.db.exec("BEGIN");
      try {
        this.db.exec(`
          CREATE TABLE messages_v2 (
            account_id TEXT NOT NULL DEFAULT 'personal-default',
            id TEXT NOT NULL,
            chat_id TEXT NOT NULL,
            from_id TEXT NOT NULL DEFAULT '',
            from_name TEXT NOT NULL DEFAULT '',
            is_mine INTEGER NOT NULL DEFAULT 0,
            content_type TEXT NOT NULL DEFAULT 'NONE',
            text TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL DEFAULT 0,
            media_id TEXT,
            PRIMARY KEY (account_id, id)
          );
          INSERT INTO messages_v2 (account_id, id, chat_id, from_id, from_name, is_mine, content_type, text, created_at, media_id)
          SELECT ${hasCol ? "COALESCE(NULLIF(account_id, ''), 'personal-default')" : "'personal-default'"},
                 id, chat_id, from_id, from_name, is_mine, content_type, text, created_at, media_id
          FROM messages;
          DROP TABLE messages;
          ALTER TABLE messages_v2 RENAME TO messages;
        `);
        this.db.exec("COMMIT");
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    }
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_messages_chat_created ON messages(chat_id, created_at);");
    // FILE attachments: keep the original filename and size.
    const msgColsNow = this.db.prepare("PRAGMA table_info(messages)").all() as Array<{ name: string }>;
    if (!msgColsNow.some((c) => c.name === "file_name")) {
      this.db.exec("ALTER TABLE messages ADD COLUMN file_name TEXT;");
    }
    if (!msgColsNow.some((c) => c.name === "file_size")) {
      this.db.exec("ALTER TABLE messages ADD COLUMN file_size INTEGER;");
    }
    if (!msgColsNow.some((c) => c.name === "mention_json")) {
      this.db.exec("ALTER TABLE messages ADD COLUMN mention_json TEXT;");
    }
    if (!msgColsNow.some((c) => c.name === "sticker_json")) {
      this.db.exec("ALTER TABLE messages ADD COLUMN sticker_json TEXT;");
    }
    if (!msgColsNow.some((c) => c.name === "reply_to_message_id")) {
      this.db.exec("ALTER TABLE messages ADD COLUMN reply_to_message_id TEXT;");
    }
    if (!msgColsNow.some((c) => c.name === "unsent")) {
      this.db.exec("ALTER TABLE messages ADD COLUMN unsent INTEGER NOT NULL DEFAULT 0;");
    }
    const chatColsNow = this.db.prepare("PRAGMA table_info(chats)").all() as Array<{ name: string }>;
    if (!chatColsNow.some((c) => c.name === "manual_unread")) {
      this.db.exec("ALTER TABLE chats ADD COLUMN manual_unread INTEGER NOT NULL DEFAULT 0;");
    }
    if (!chatColsNow.some((c) => c.name === "pinned")) {
      this.db.exec("ALTER TABLE chats ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;");
    }
    if (!chatColsNow.some((c) => c.name === "pinned_at")) {
      this.db.exec("ALTER TABLE chats ADD COLUMN pinned_at INTEGER NOT NULL DEFAULT 0;");
    }
    this.db.exec(`CREATE TABLE IF NOT EXISTS message_reactions (
      account_id TEXT NOT NULL DEFAULT 'personal-default',
      chat_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      reactor_mid TEXT NOT NULL,
      reaction_type TEXT NOT NULL,
      updated_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (account_id, message_id, reactor_mid)
    );`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS local_downloads (
      account_id TEXT NOT NULL DEFAULT 'personal-default',
      media_key TEXT NOT NULL,
      saved_path TEXT NOT NULL,
      downloaded_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (account_id, media_key)
    );`);
    this.db.exec(`CREATE TABLE IF NOT EXISTS chat_read_cursors (
      account_id TEXT NOT NULL DEFAULT 'personal-default',
      chat_id TEXT NOT NULL,
      reader_mid TEXT NOT NULL,
      last_read_message_id TEXT NOT NULL DEFAULT '0',
      updated_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (account_id, chat_id, reader_mid)
    );`);
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_messages_account_chat_created ON messages(account_id, chat_id, created_at);");

    // Per-account chat folders: scope chat_folders by account_mid and account_id.
    const folderColumns = this.db.prepare("PRAGMA table_info(chat_folders)").all() as Array<{ name: string }>;
    if (!folderColumns.some((c) => c.name === "account_mid")) {
      this.db.exec("ALTER TABLE chat_folders ADD COLUMN account_mid TEXT NOT NULL DEFAULT '';");
    }
    if (!folderColumns.some((c) => c.name === "account_id")) {
      this.db.exec("ALTER TABLE chat_folders ADD COLUMN account_id TEXT NOT NULL DEFAULT 'personal-default';");
    }
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_chat_folders_account ON chat_folders(account_mid);");
    this.db.exec("CREATE INDEX IF NOT EXISTS idx_chat_folders_account_id ON chat_folders(account_id);");

    const lastMid = this.getKv("line_account_mid");
    if (lastMid) {
      this.db
        .prepare("UPDATE chat_folders SET account_mid = ? WHERE account_mid = '' AND account_id = ?")
        .run(lastMid, DEFAULT_ACCOUNT_ID);
    }
  }

  // --- Accounts CRUD ---

  listAccounts(): AccountRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM accounts ORDER BY created_at ASC, id ASC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map(mapAccount);
  }

  getAccount(id: string): AccountRecord | null {
    const row = this.db.prepare(`SELECT * FROM accounts WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? mapAccount(row) : null;
  }

  upsertAccount(account: AccountRecord): void {
    this.db
      .prepare(
        `INSERT INTO accounts
          (id, kind, display_name, line_mid, avatar_url, oa_channel_secret, oa_access_token, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           kind = excluded.kind,
           display_name = CASE WHEN excluded.display_name <> '' THEN excluded.display_name ELSE accounts.display_name END,
           line_mid = CASE WHEN excluded.line_mid <> '' THEN excluded.line_mid ELSE accounts.line_mid END,
           avatar_url = CASE WHEN excluded.avatar_url <> '' THEN excluded.avatar_url ELSE accounts.avatar_url END,
           oa_channel_secret = CASE WHEN excluded.oa_channel_secret <> '' THEN excluded.oa_channel_secret ELSE accounts.oa_channel_secret END,
           oa_access_token = CASE WHEN excluded.oa_access_token <> '' THEN excluded.oa_access_token ELSE accounts.oa_access_token END`,
      )
      .run(
        account.id,
        account.kind,
        account.displayName || "",
        account.lineMid || "",
        account.avatarUrl || "",
        account.oaChannelSecret || "",
        account.oaAccessToken || "",
        account.createdAt || Date.now(),
      );
  }

  updateAccountProfile(
    id: string,
    fields: { displayName?: string; lineMid?: string; avatarUrl?: string },
  ): void {
    const existing = this.getAccount(id);
    if (!existing) return;
    this.db
      .prepare(
        `UPDATE accounts
         SET display_name = ?, line_mid = ?, avatar_url = ?
         WHERE id = ?`,
      )
      .run(
        fields.displayName !== undefined ? fields.displayName : existing.displayName,
        fields.lineMid !== undefined ? fields.lineMid : existing.lineMid,
        fields.avatarUrl !== undefined ? fields.avatarUrl : existing.avatarUrl,
        id,
      );
  }

  deleteAccount(id: string): boolean {
    this.db.exec("BEGIN");
    try {
      this.db.prepare(`DELETE FROM chats WHERE account_id = ?`).run(id);
      this.db.prepare(`DELETE FROM messages WHERE account_id = ?`).run(id);
      this.db.prepare(`DELETE FROM chat_folders WHERE account_id = ?`).run(id);
      const info = this.db.prepare(`DELETE FROM accounts WHERE id = ?`).run(id);
      this.db.exec("COMMIT");
      return Number(info.changes || 0) > 0;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  getUnreadTotal(accountId = DEFAULT_ACCOUNT_ID): number {
    const row = this.db
      .prepare(`SELECT COALESCE(SUM(unread), 0) AS total FROM chats WHERE account_id = ?`)
      .get(accountId) as { total: number } | undefined;
    return Number(row?.total || 0);
  }

  /**
   * Remember which LINE account is logged in and claim any legacy folders that
   * were created before folders were scoped per account.
   */
  setActiveAccountMid(mid: string, accountId = DEFAULT_ACCOUNT_ID): void {
    const clean = String(mid || "").trim();
    if (!clean) return;
    if (accountId === DEFAULT_ACCOUNT_ID) {
      this.setKv("line_account_mid", clean);
    }
    this.db
      .prepare("UPDATE chat_folders SET account_mid = ? WHERE account_mid = '' AND account_id = ?")
      .run(clean, accountId);
  }

  /** Record the LINE picture path for a mid ("" = known to have no picture). */
  setAvatarPath(mid: string, picturePath: string): void {
    if (!mid) return;
    this.db
      .prepare(
        `INSERT INTO avatars (mid, picture_path, checked_at) VALUES (?, ?, ?)
         ON CONFLICT(mid) DO UPDATE SET picture_path = excluded.picture_path, checked_at = excluded.checked_at`,
      )
      .run(mid, picturePath || "", Date.now());
  }

  getAvatarPath(mid: string): { picturePath: string; checkedAt: number } | null {
    const row = this.db.prepare(`SELECT picture_path, checked_at FROM avatars WHERE mid = ?`).get(mid) as
      | { picture_path: string; checked_at: number }
      | undefined;
    if (!row) return null;
    return { picturePath: String(row.picture_path || ""), checkedAt: Number(row.checked_at || 0) };
  }

  protectFiles(): void {
    chmodPrivate(this.path);
    chmodPrivate(`${this.path}-wal`);
    chmodPrivate(`${this.path}-shm`);
  }

  upsertChat(chat: ChatUpsertInput, accountId = DEFAULT_ACCOUNT_ID): void {
    const acct = chat.accountId || accountId || DEFAULT_ACCOUNT_ID;
    const inferred = defaultChatType(chat.id, chat.kind);
    const hasExplicitType = Boolean(chat.chatType);
    const chatType = chat.chatType || inferred;
    this.db
      .prepare(
        `INSERT INTO chats (account_id, id, name, kind, chat_type, last_message_at, last_preview, unread, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, id) DO UPDATE SET
           name = excluded.name,
           kind = excluded.kind,
           chat_type = CASE WHEN ? = 1 THEN excluded.chat_type ELSE chats.chat_type END,
           last_message_at = MAX(chats.last_message_at, excluded.last_message_at),
           last_preview = CASE
             WHEN excluded.last_message_at >= chats.last_message_at THEN excluded.last_preview
             ELSE chats.last_preview
           END,
           unread = excluded.unread,
           updated_at = excluded.updated_at`,
      )
      .run(
        acct,
        chat.id,
        chat.name,
        chat.kind,
        chatType,
        chat.lastMessageAt,
        chat.lastPreview,
        chat.unread,
        chat.updatedAt,
        hasExplicitType ? 1 : 0,
      );
  }

  /**
   * Remove chat-list rows that are not real active LINE chats (e.g. old rows
   * created by dumping every joined group / contact). Archived messages are kept.
   * Refuses to wipe the list when given an empty set.
   */
  pruneChatsNotIn(activeIds: string[], accountId = DEFAULT_ACCOUNT_ID): number {
    if (activeIds.length === 0) return 0;
    const keep = new Set(activeIds);
    keep.add("local-keep-memo");
    const stale = (
      this.db.prepare("SELECT id FROM chats WHERE account_id = ?").all(accountId) as { id: string }[]
    )
      .map((row) => String(row.id))
      .filter((id) => !keep.has(id));
    if (stale.length === 0) return 0;
    const del = this.db.prepare("DELETE FROM chats WHERE account_id = ? AND id = ?");
    this.db.exec("BEGIN");
    try {
      for (const id of stale) del.run(accountId, id);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return stale.length;
  }

  markChatRead(chatId: string, accountId = DEFAULT_ACCOUNT_ID): void {
    this.db
      .prepare(`UPDATE chats SET unread = 0, manual_unread = 0 WHERE account_id = ? AND id = ? AND (unread > 0 OR manual_unread > 0)`)
      .run(accountId, chatId);
  }

  /** Right-click "mark as unread": show a badge of at least 1 until the chat is opened/answered. */
  markChatUnread(chatId: string, accountId = DEFAULT_ACCOUNT_ID): void {
    this.db
      .prepare(`UPDATE chats SET manual_unread = 1, unread = CASE WHEN unread > 0 THEN unread ELSE 1 END WHERE account_id = ? AND id = ?`)
      .run(accountId, chatId);
  }

  isManualUnread(chatId: string, accountId = DEFAULT_ACCOUNT_ID): boolean {
    const row = this.db
      .prepare(`SELECT manual_unread FROM chats WHERE account_id = ? AND id = ?`)
      .get(accountId, chatId) as { manual_unread?: number } | undefined;
    return Boolean(row && Number(row.manual_unread) > 0);
  }

  /** Stores a reader's read cursor; never moves a cursor backwards. */
  setReadCursor(chatId: string, readerMid: string, lastReadMessageId: string, accountId = DEFAULT_ACCOUNT_ID): void {
    if (!chatId || !readerMid || !/^\d+$/.test(lastReadMessageId)) return;
    const row = this.db
      .prepare(`SELECT last_read_message_id FROM chat_read_cursors WHERE account_id = ? AND chat_id = ? AND reader_mid = ?`)
      .get(accountId, chatId, readerMid) as { last_read_message_id?: string } | undefined;
    if (row && row.last_read_message_id && compareMessageIds(String(row.last_read_message_id), lastReadMessageId) > 0) return;
    this.db
      .prepare(
        `INSERT INTO chat_read_cursors (account_id, chat_id, reader_mid, last_read_message_id, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(account_id, chat_id, reader_mid) DO UPDATE SET
           last_read_message_id = excluded.last_read_message_id,
           updated_at = excluded.updated_at`,
      )
      .run(accountId, chatId, readerMid, lastReadMessageId, Date.now());
  }

  getReadCursors(chatId: string, accountId = DEFAULT_ACCOUNT_ID): Array<{ readerMid: string; lastReadMessageId: string }> {
    const rows = this.db
      .prepare(`SELECT reader_mid, last_read_message_id FROM chat_read_cursors WHERE account_id = ? AND chat_id = ?`)
      .all(accountId, chatId) as Array<{ reader_mid: string; last_read_message_id: string }>;
    return rows.map((r) => ({ readerMid: String(r.reader_mid), lastReadMessageId: String(r.last_read_message_id) }));
  }

  /** Recent stickers seen/sent in this account, deduped by sticker id, newest first. */
  listRecentStickers(accountId = DEFAULT_ACCOUNT_ID, limit = 40): StickerRef[] {
    const rows = this.db.prepare(
      `SELECT sticker_json, MAX(created_at) AS last_at FROM messages
       WHERE account_id = ? AND content_type = 'STICKER' AND sticker_json IS NOT NULL AND sticker_json <> ''
       GROUP BY sticker_json ORDER BY last_at DESC LIMIT ?`,
    ).all(accountId, limit * 2) as Array<Record<string, unknown>>;
    const out: StickerRef[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      try {
        const s = JSON.parse(String(row.sticker_json)) as StickerRef;
        if (!s || !/^\d+$/.test(String(s.id)) || seen.has(String(s.id))) continue;
        seen.add(String(s.id));
        out.push({ id: String(s.id), packageId: String(s.packageId || ""), version: String(s.version || "1") });
        if (out.length >= limit) break;
      } catch {
        // ignore bad rows
      }
    }
    return out;
  }

  /** Replaces the stored reactions of one message with the list LINE returned. */
  replaceMessageReactions(
    chatId: string,
    messageId: string,
    reactions: Array<{ reactorMid: string; type: string }>,
    accountId = DEFAULT_ACCOUNT_ID,
  ): void {
    this.db.prepare(`DELETE FROM message_reactions WHERE account_id = ? AND message_id = ?`).run(accountId, messageId);
    const ins = this.db.prepare(
      `INSERT OR REPLACE INTO message_reactions (account_id, chat_id, message_id, reactor_mid, reaction_type, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const r of reactions) {
      if (!r.reactorMid || !r.type) continue;
      ins.run(accountId, chatId, messageId, r.reactorMid, r.type, Date.now());
    }
  }

  /** Sets (or clears when type is null) one reactor's reaction on a message. */
  setMessageReaction(
    chatId: string,
    messageId: string,
    reactorMid: string,
    type: string | null,
    accountId = DEFAULT_ACCOUNT_ID,
  ): void {
    if (!type) {
      this.db
        .prepare(`DELETE FROM message_reactions WHERE account_id = ? AND message_id = ? AND reactor_mid = ?`)
        .run(accountId, messageId, reactorMid);
      return;
    }
    this.db
      .prepare(
        `INSERT OR REPLACE INTO message_reactions (account_id, chat_id, message_id, reactor_mid, reaction_type, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(accountId, chatId, messageId, reactorMid, type, Date.now());
  }

  /** Aggregated reactions per message: [{ type, count, bySelf }] in a stable order. */
  getReactionsForMessages(
    messageIds: string[],
    selfMid: string | null,
    accountId = DEFAULT_ACCOUNT_ID,
  ): Record<string, Array<{ type: string; count: number; bySelf: boolean }>> {
    const out: Record<string, Array<{ type: string; count: number; bySelf: boolean }>> = {};
    if (!messageIds.length) return out;
    const order = ["NICE", "LOVE", "FUN", "AMAZED", "SAD", "OMG"];
    for (let i = 0; i < messageIds.length; i += 80) {
      const batch = messageIds.slice(i, i + 80);
      const rows = this.db
        .prepare(
          `SELECT message_id, reactor_mid, reaction_type FROM message_reactions
           WHERE account_id = ? AND message_id IN (${batch.map(() => "?").join(",")})`,
        )
        .all(accountId, ...batch) as Array<{ message_id: string; reactor_mid: string; reaction_type: string }>;
      for (const row of rows) {
        const list = (out[row.message_id] = out[row.message_id] || []);
        let entry = list.find((e) => e.type === row.reaction_type);
        if (!entry) {
          entry = { type: row.reaction_type, count: 0, bySelf: false };
          list.push(entry);
        }
        entry.count++;
        if (selfMid && row.reactor_mid === selfMid) entry.bySelf = true;
      }
    }
    for (const id of Object.keys(out)) {
      out[id].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
    }
    return out;
  }



  getLocalDownload(mediaKey: string, accountId = DEFAULT_ACCOUNT_ID): { savedPath: string; downloadedAt: number } | null {
    const row = this.db
      .prepare(`SELECT saved_path, downloaded_at FROM local_downloads WHERE account_id = ? AND media_key = ?`)
      .get(accountId, mediaKey) as { saved_path?: string; downloaded_at?: number } | undefined;
    if (!row || !row.saved_path) return null;
    return { savedPath: String(row.saved_path), downloadedAt: Number(row.downloaded_at || 0) };
  }

  setLocalDownload(mediaKey: string, savedPath: string, accountId = DEFAULT_ACCOUNT_ID): void {
    this.db
      .prepare(
        `INSERT INTO local_downloads (account_id, media_key, saved_path, downloaded_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(account_id, media_key) DO UPDATE SET saved_path = excluded.saved_path, downloaded_at = excluded.downloaded_at`,
      )
      .run(accountId, mediaKey, savedPath, Date.now());
  }

  listLocalDownloads(accountId = DEFAULT_ACCOUNT_ID): Record<string, string> {
    const rows = this.db
      .prepare(`SELECT media_key, saved_path FROM local_downloads WHERE account_id = ?`)
      .all(accountId) as Array<{ media_key: string; saved_path: string }>;
    const out: Record<string, string> = {};
    for (const row of rows) out[String(row.media_key)] = String(row.saved_path);
    return out;
  }

  setChatPinned(chatId: string, pinned: boolean, accountId = DEFAULT_ACCOUNT_ID): void {
    this.db
      .prepare(`UPDATE chats SET pinned = ?, pinned_at = ? WHERE account_id = ? AND id = ?`)
      .run(pinned ? 1 : 0, pinned ? Date.now() : 0, accountId, chatId);
  }

  /** Marks a message unsent and clears its content/media references. */
  markMessageUnsent(messageId: string, accountId = DEFAULT_ACCOUNT_ID): boolean {
    const info = this.db
      .prepare(
        `UPDATE messages SET unsent = 1, text = '', media_id = NULL, file_name = NULL, mention_json = NULL, sticker_json = NULL
         WHERE account_id = ? AND id = ?`,
      )
      .run(accountId, messageId);
    return Number(info.changes || 0) > 0;
  }

  getMessagesByIds(ids: string[], accountId = DEFAULT_ACCOUNT_ID): Record<string, MessageRecord> {
    const out: Record<string, MessageRecord> = {};
    for (let i = 0; i < ids.length; i += 80) {
      const batch = ids.slice(i, i + 80);
      if (!batch.length) continue;
      const rows = this.db
        .prepare(`SELECT * FROM messages WHERE account_id = ? AND id IN (${batch.map(() => "?").join(",")})`)
        .all(accountId, ...batch);
      for (const row of rows) {
        const m = mapMessage(row);
        out[m.id] = m;
      }
    }
    return out;
  }

  /** Full-text-ish search over stored messages (text or file name), newest first, excluding unsent. */
  searchMessagesScoped(
    query: string,
    chatId: string | undefined,
    limit = 50,
    accountId = DEFAULT_ACCOUNT_ID,
  ): Array<MessageRecord & { chatName: string }> {
    const q = query.trim();
    if (!q) return [];
    const like = "%" + q.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
    const rows = chatId
      ? this.db
          .prepare(
            `SELECT m.*, c.name AS chat_name FROM messages m
             LEFT JOIN chats c ON c.account_id = m.account_id AND c.id = m.chat_id
             WHERE m.account_id = ? AND m.chat_id = ? AND COALESCE(m.unsent, 0) = 0
               AND (m.text LIKE ? ESCAPE '\\' OR m.file_name LIKE ? ESCAPE '\\')
             ORDER BY m.created_at DESC LIMIT ?`,
          )
          .all(accountId, chatId, like, like, limit)
      : this.db
          .prepare(
            `SELECT m.*, c.name AS chat_name FROM messages m
             LEFT JOIN chats c ON c.account_id = m.account_id AND c.id = m.chat_id
             WHERE m.account_id = ? AND COALESCE(m.unsent, 0) = 0
               AND (m.text LIKE ? ESCAPE '\\' OR m.file_name LIKE ? ESCAPE '\\')
             ORDER BY m.created_at DESC LIMIT ?`,
          )
          .all(accountId, like, like, limit);
    return rows.map((row) => ({ ...mapMessage(row), chatName: row.chat_name == null ? "" : String(row.chat_name) }));
  }

  /** Newest stored message of a chat (by created_at), or null. */
  getLatestMessage(chatId: string, accountId = DEFAULT_ACCOUNT_ID): MessageRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM messages WHERE account_id = ? AND chat_id = ?
         ORDER BY created_at DESC, id DESC LIMIT 1`,
      )
      .get(accountId, chatId);
    return row ? mapMessage(row) : null;
  }

  setMessageReplyTo(messageId: string, replyTo: string, accountId = DEFAULT_ACCOUNT_ID): void {
    this.db
      .prepare(`UPDATE messages SET reply_to_message_id = ? WHERE account_id = ? AND id = ?`)
      .run(replyTo, accountId, messageId);
  }

  setMessageSticker(messageId: string, stickerJson: string | null, accountId = DEFAULT_ACCOUNT_ID): void {
    this.db
      .prepare(`UPDATE messages SET sticker_json = ? WHERE account_id = ? AND id = ?`)
      .run(stickerJson, accountId, messageId);
  }

  setMessageMentions(messageId: string, mentionJson: string | null, accountId = DEFAULT_ACCOUNT_ID): void {
    this.db
      .prepare(`UPDATE messages SET mention_json = ? WHERE account_id = ? AND id = ?`)
      .run(mentionJson, accountId, messageId);
  }

  markAllChatsRead(accountId = DEFAULT_ACCOUNT_ID): number {
    const info = this.db
      .prepare(`UPDATE chats SET unread = 0, manual_unread = 0 WHERE account_id = ? AND (unread > 0 OR manual_unread > 0)`)
      .run(accountId);
    return Number(info.changes || 0);
  }

  listChats(query = "", accountId = DEFAULT_ACCOUNT_ID): ChatRecord[] {
    const rows = query
      ? this.db
          .prepare(
            `SELECT * FROM chats
             WHERE account_id = ? AND (name LIKE ? OR last_preview LIKE ?)
             ORDER BY last_message_at DESC, name ASC`,
          )
          .all(accountId, `%${query}%`, `%${query}%`)
      : this.db
          .prepare(`SELECT * FROM chats WHERE account_id = ? ORDER BY last_message_at DESC, name ASC`)
          .all(accountId);
    return rows.map(mapChat);
  }

  getChat(id: string, accountId = DEFAULT_ACCOUNT_ID): ChatRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM chats WHERE account_id = ? AND id = ?`)
      .get(accountId, id);
    return row ? mapChat(row) : null;
  }

  listFolders(accountMid?: string, accountId?: string): ChatFolderRecord[] {
    let folders: Array<Record<string, unknown>>;
    if (accountId !== undefined && accountMid !== undefined) {
      folders = this.db
        .prepare(
          `SELECT * FROM chat_folders WHERE account_id = ? AND account_mid = ? ORDER BY sort_order ASC, created_at ASC`,
        )
        .all(accountId, accountMid) as Array<Record<string, unknown>>;
    } else if (accountId !== undefined) {
      folders = this.db
        .prepare(`SELECT * FROM chat_folders WHERE account_id = ? ORDER BY sort_order ASC, created_at ASC`)
        .all(accountId) as Array<Record<string, unknown>>;
    } else if (accountMid !== undefined) {
      folders = this.db
        .prepare(`SELECT * FROM chat_folders WHERE account_mid = ? ORDER BY sort_order ASC, created_at ASC`)
        .all(accountMid) as Array<Record<string, unknown>>;
    } else {
      folders = this.db
        .prepare(`SELECT * FROM chat_folders ORDER BY sort_order ASC, created_at ASC`)
        .all() as Array<Record<string, unknown>>;
    }
    const items = this.db
      .prepare(`SELECT folder_id, chat_id FROM chat_folder_items`)
      .all() as Array<{ folder_id: string; chat_id: string }>;
    const byFolder = new Map<string, string[]>();
    for (const item of items) {
      const fid = String(item.folder_id);
      const list = byFolder.get(fid) || [];
      list.push(String(item.chat_id));
      byFolder.set(fid, list);
    }
    return folders.map((row) => {
      const id = String(row.id);
      return {
        id,
        name: String(row.name),
        sortOrder: Number(row.sort_order),
        createdAt: Number(row.created_at),
        chatIds: byFolder.get(id) || [],
        accountMid: String(row.account_mid || ""),
        accountId: String(row.account_id || DEFAULT_ACCOUNT_ID),
      };
    });
  }

  getFolder(id: string, accountMid?: string, accountId?: string): ChatFolderRecord | null {
    const row = this.db.prepare(`SELECT * FROM chat_folders WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    if (accountMid !== undefined && String(row.account_mid || "") !== accountMid) return null;
    if (accountId !== undefined && String(row.account_id || DEFAULT_ACCOUNT_ID) !== accountId) return null;
    const items = this.db
      .prepare(`SELECT chat_id FROM chat_folder_items WHERE folder_id = ?`)
      .all(id) as Array<{ chat_id: string }>;
    return {
      id: String(row.id),
      name: String(row.name),
      sortOrder: Number(row.sort_order),
      createdAt: Number(row.created_at),
      chatIds: items.map((i) => String(i.chat_id)),
      accountMid: String(row.account_mid || ""),
      accountId: String(row.account_id || DEFAULT_ACCOUNT_ID),
    };
  }

  createFolder(
    name: string,
    chatIds: string[] = [],
    accountMid = "",
    accountId = DEFAULT_ACCOUNT_ID,
  ): ChatFolderRecord {
    const cleanName = name.trim();
    const id = randomUUID();
    const now = Date.now();
    const maxRow = this.db
      .prepare(
        `SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM chat_folders WHERE account_id = ? AND account_mid = ?`,
      )
      .get(accountId, accountMid) as { max_order: number } | undefined;
    const sortOrder = Number(maxRow?.max_order ?? -1) + 1;
    const uniqueChats = Array.from(new Set(chatIds.map((c) => String(c)).filter(Boolean)));
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(
          `INSERT INTO chat_folders (id, name, sort_order, created_at, account_mid, account_id) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(id, cleanName, sortOrder, now, accountMid, accountId);
      const ins = this.db.prepare(
        `INSERT OR IGNORE INTO chat_folder_items (folder_id, chat_id) VALUES (?, ?)`,
      );
      for (const cid of uniqueChats) ins.run(id, cid);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return {
      id,
      name: cleanName,
      sortOrder,
      createdAt: now,
      chatIds: uniqueChats,
      accountMid,
      accountId,
    };
  }

  updateFolder(
    id: string,
    name: string,
    chatIds: string[] = [],
    accountMid?: string,
    accountId?: string,
  ): ChatFolderRecord | null {
    const existing = this.getFolder(id, accountMid, accountId);
    if (!existing) return null;
    const cleanName = name.trim();
    const uniqueChats = Array.from(new Set(chatIds.map((c) => String(c)).filter(Boolean)));
    this.db.exec("BEGIN");
    try {
      this.db.prepare(`UPDATE chat_folders SET name = ? WHERE id = ?`).run(cleanName, id);
      this.db.prepare(`DELETE FROM chat_folder_items WHERE folder_id = ?`).run(id);
      const ins = this.db.prepare(
        `INSERT OR IGNORE INTO chat_folder_items (folder_id, chat_id) VALUES (?, ?)`,
      );
      for (const cid of uniqueChats) ins.run(id, cid);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return {
      ...existing,
      name: cleanName,
      chatIds: uniqueChats,
    };
  }

  deleteFolder(id: string, accountMid?: string, accountId?: string): boolean {
    let info;
    if (accountId !== undefined && accountMid !== undefined) {
      info = this.db
        .prepare(`DELETE FROM chat_folders WHERE id = ? AND account_id = ? AND account_mid = ?`)
        .run(id, accountId, accountMid);
    } else if (accountId !== undefined) {
      info = this.db
        .prepare(`DELETE FROM chat_folders WHERE id = ? AND account_id = ?`)
        .run(id, accountId);
    } else if (accountMid !== undefined) {
      info = this.db
        .prepare(`DELETE FROM chat_folders WHERE id = ? AND account_mid = ?`)
        .run(id, accountMid);
    } else {
      info = this.db.prepare(`DELETE FROM chat_folders WHERE id = ?`).run(id);
    }
    return Number(info.changes || 0) > 0;
  }

  upsertMessage(
    message: MessageRecord,
    options: { incrementUnread?: boolean } = {},
    accountId = DEFAULT_ACCOUNT_ID,
  ): void {
    const acct = message.accountId || accountId || DEFAULT_ACCOUNT_ID;
    const alreadyExists = options.incrementUnread
      ? Boolean(
          this.db
            .prepare(`SELECT 1 FROM messages WHERE account_id = ? AND id = ?`)
            .get(acct, message.id),
        )
      : false;

    this.db
      .prepare(
        `INSERT INTO messages
          (account_id, id, chat_id, from_id, from_name, is_mine, content_type, text, created_at, media_id, file_name, file_size, mention_json, sticker_json, reply_to_message_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, id) DO UPDATE SET
           mention_json = COALESCE(NULLIF(excluded.mention_json, ''), messages.mention_json),
           sticker_json = COALESCE(NULLIF(excluded.sticker_json, ''), messages.sticker_json),
           reply_to_message_id = COALESCE(NULLIF(excluded.reply_to_message_id, ''), messages.reply_to_message_id),
           file_name = COALESCE(NULLIF(excluded.file_name, ''), messages.file_name),
           file_size = COALESCE(NULLIF(excluded.file_size, 0), messages.file_size),
           chat_id = excluded.chat_id,
           from_id = excluded.from_id,
           from_name = excluded.from_name,
           is_mine = excluded.is_mine,
           content_type = excluded.content_type,
           text = excluded.text,
           created_at = excluded.created_at,
           media_id = COALESCE(excluded.media_id, messages.media_id)`,
      )
      .run(
        acct,
        message.id,
        message.chatId,
        message.fromId,
        message.fromName,
        message.isMine ? 1 : 0,
        message.contentType,
        message.text,
        message.createdAt,
        message.mediaId,
        message.fileName || null,
        message.fileSize ? Number(message.fileSize) : null,
        message.mentionJson || null,
        message.stickerJson || null,
        message.replyToMessageId || null,
      );

    const preview =
      message.contentType === "IMAGE"
        ? "[Photo]"
        : message.contentType === "FILE"
          ? message.fileName
            ? "[ไฟล์] " + message.fileName
            : message.text || "[ไฟล์]"
          : message.text || `[${message.contentType}]`;
    const existing = this.getChat(message.chatId, acct);
    // A message sent by this account means the chat has been answered/read:
    // never add to the unread badge, and clear it when this is the newest message.
    const ownIsLatest = message.isMine && message.createdAt >= (existing?.lastMessageAt || 0);
    const nextUnread = message.isMine
      ? ownIsLatest
        ? 0
        : existing?.unread || 0
      : options.incrementUnread && !alreadyExists
        ? (existing?.unread || 0) + 1
        : existing?.unread || 0;
    this.upsertChat(
      {
        id: message.chatId,
        name: existing?.name || message.fromName || message.chatId,
        kind: existing?.kind || kindFromMid(message.chatId),
        lastMessageAt: message.createdAt,
        lastPreview: preview,
        unread: nextUnread,
        updatedAt: Date.now(),
      },
      acct,
    );
  }

  listMessages(
    chatId: string,
    limit = 50,
    before?: number,
    accountId = DEFAULT_ACCOUNT_ID,
  ): MessageRecord[] {
    const rows = before
      ? this.db
          .prepare(
            `SELECT * FROM messages
             WHERE account_id = ? AND chat_id = ? AND created_at < ?
             ORDER BY created_at DESC
             LIMIT ?`,
          )
          .all(accountId, chatId, before, limit)
      : this.db
          .prepare(
            `SELECT * FROM messages
             WHERE account_id = ? AND chat_id = ?
             ORDER BY created_at DESC
             LIMIT ?`,
          )
          .all(accountId, chatId, limit);
    return rows.map(mapMessage).reverse();
  }

  getMessage(id: string, accountId = DEFAULT_ACCOUNT_ID): MessageRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM messages WHERE account_id = ? AND id = ?`)
      .get(accountId, id);
    return row ? mapMessage(row) : null;
  }

  searchMessages(
    query: string,
    chatId?: string,
    limit = 50,
    accountId = DEFAULT_ACCOUNT_ID,
  ): MessageRecord[] {
    const like = `%${query}%`;
    const rows = chatId
      ? this.db
          .prepare(
            `SELECT * FROM messages
             WHERE account_id = ? AND chat_id = ? AND text LIKE ?
             ORDER BY created_at DESC
             LIMIT ?`,
          )
          .all(accountId, chatId, like, limit)
      : this.db
          .prepare(
            `SELECT * FROM messages
             WHERE account_id = ? AND text LIKE ?
             ORDER BY created_at DESC
             LIMIT ?`,
          )
          .all(accountId, like, limit);
    return rows.map(mapMessage);
  }

  saveMedia(media: MediaRecord, accountId = DEFAULT_ACCOUNT_ID): void {
    this.db
      .prepare(
        `INSERT INTO media (id, message_id, mime, path, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           mime = excluded.mime,
           path = excluded.path`,
      )
      .run(media.id, media.messageId, media.mime, media.path, media.createdAt);
    this.db
      .prepare(`UPDATE messages SET media_id = ? WHERE account_id = ? AND id = ?`)
      .run(media.id, accountId, media.messageId);
  }

  getMedia(id: string): MediaRecord | null {
    const row = this.db.prepare(`SELECT * FROM media WHERE id = ?`).get(id);
    return row ? mapMedia(row) : null;
  }

  getMessageByMediaId(mediaId: string, accountId = DEFAULT_ACCOUNT_ID): MessageRecord | null {
    const row = this.db
      .prepare("SELECT * FROM messages WHERE account_id = ? AND media_id = ? LIMIT 1")
      .get(accountId, mediaId);
    return row ? mapMessage(row) : null;
  }

  messageExistsInAnyAccount(id: string): boolean {
    return Boolean(this.db.prepare("SELECT 1 FROM messages WHERE id = ? OR media_id = ? LIMIT 1").get(id, id));
  }

  getMediaByMessage(messageId: string): MediaRecord | null {
    const row = this.db.prepare(`SELECT * FROM media WHERE message_id = ?`).get(messageId);
    return row ? mapMedia(row) : null;
  }

  createSession(id: string, ttlMs: number): void {
    const now = Date.now();
    this.db
      .prepare(`INSERT INTO sessions (id, created_at, expires_at) VALUES (?, ?, ?)`)
      .run(id, now, now + ttlMs);
  }

  getSession(id: string): boolean {
    const row = this.db
      .prepare(`SELECT expires_at FROM sessions WHERE id = ?`)
      .get(id) as { expires_at: number } | undefined;
    if (!row) return false;
    if (row.expires_at < Date.now()) {
      this.deleteSession(id);
      return false;
    }
    return true;
  }

  deleteSession(id: string): void {
    this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(id);
  }

  setKv(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO kv (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  getKv(key: string): string | null {
    const row = this.db.prepare(`SELECT value FROM kv WHERE key = ?`).get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  /** Persist pending changes to archive.sqlite immediately. */
  flush(): void {
    this.db.flush();
  }

  close(): void {
    this.db.flush();
    this.protectFiles();
    this.db.close();
  }
}

function kindFromMid(id: string): string {
  if (id.startsWith("c") || id.startsWith("C")) return "group";
  if (id.startsWith("r") || id.startsWith("R")) return "room";
  return "user";
}

function defaultChatType(id: string, kind?: string): ChatType {
  if (kind === "group" || id.startsWith("c") || id.startsWith("C")) return "group";
  if (kind === "room" || id.startsWith("r") || id.startsWith("R")) return "room";
  return "friend";
}

function normalizeChatType(value: unknown, id: string, kind: string): ChatType {
  const s = String(value || "");
  if (s === "friend" || s === "group" || s === "official" || s === "room") return s;
  return defaultChatType(id, kind);
}

function mapAccount(row: Record<string, unknown>): AccountRecord {
  return {
    id: String(row.id),
    kind: String(row.kind) === "oa" ? "oa" : "personal",
    displayName: String(row.display_name || ""),
    lineMid: String(row.line_mid || ""),
    avatarUrl: String(row.avatar_url || ""),
    oaChannelSecret: String(row.oa_channel_secret || ""),
    oaAccessToken: String(row.oa_access_token || ""),
    createdAt: Number(row.created_at || 0),
  };
}

function mapChat(row: Record<string, unknown>): ChatRecord {
  const id = String(row.id);
  const kind = String(row.kind);
  return {
    id,
    accountId: String(row.account_id || DEFAULT_ACCOUNT_ID),
    name: String(row.name),
    kind,
    chatType: normalizeChatType(row.chat_type, id, kind),
    lastMessageAt: Number(row.last_message_at),
    lastPreview: String(row.last_preview),
    unread: Number(row.unread),
    updatedAt: Number(row.updated_at),
    pinned: Number(row.pinned || 0) === 1,
    pinnedAt: Number(row.pinned_at || 0),
  };
}

function mapMessage(row: Record<string, unknown>): MessageRecord {
  return {
    id: String(row.id),
    accountId: String(row.account_id || DEFAULT_ACCOUNT_ID),
    chatId: String(row.chat_id),
    fromId: String(row.from_id),
    fromName: String(row.from_name),
    isMine: Number(row.is_mine) === 1,
    contentType: String(row.content_type),
    text: String(row.text),
    createdAt: Number(row.created_at),
    mediaId: row.media_id == null ? null : String(row.media_id),
    fileName: row.file_name == null || row.file_name === "" ? null : String(row.file_name),
    fileSize: row.file_size == null ? null : Number(row.file_size),
    mentionJson: row.mention_json == null || row.mention_json === "" ? null : String(row.mention_json),
    stickerJson: row.sticker_json == null || row.sticker_json === "" ? null : String(row.sticker_json),
    replyToMessageId:
      row.reply_to_message_id == null || row.reply_to_message_id === "" ? null : String(row.reply_to_message_id),
    unsent: Number(row.unsent || 0) === 1,
  };
}

function mapMedia(row: Record<string, unknown>): MediaRecord {
  return {
    id: String(row.id),
    messageId: String(row.message_id),
    mime: String(row.mime),
    path: String(row.path),
    createdAt: Number(row.created_at),
  };
}

/** Compares LINE numeric message ids (decimal strings) without precision loss. */
export interface StickerRef {
  id: string;
  packageId: string;
  version: string;
}

export function compareMessageIds(a: string, b: string): number {
  const x = String(a || "0").replace(/^0+(?=\d)/, "");
  const y = String(b || "0").replace(/^0+(?=\d)/, "");
  if (!/^\d+$/.test(x) || !/^\d+$/.test(y)) return x === y ? 0 : x < y ? -1 : 1;
  if (x.length !== y.length) return x.length < y.length ? -1 : 1;
  return x === y ? 0 : x < y ? -1 : 1;
}

/**
 * Read receipt count for one of my messages: how many other members have read
 * up to (or past) this message id.
 */
export function readCountForMessage(
  messageId: string,
  cursors: Array<{ readerMid: string; lastReadMessageId: string }>,
  selfMid: string | null,
): number {
  if (!/^\d+$/.test(String(messageId || ""))) return 0;
  let count = 0;
  for (const c of cursors) {
    if (selfMid && c.readerMid === selfMid) continue;
    if (compareMessageIds(c.lastReadMessageId, messageId) >= 0) count++;
  }
  return count;
}

