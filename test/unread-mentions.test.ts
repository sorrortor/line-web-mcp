import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ArchiveDb } from "../src/db.ts";
import { buildMentionMetadata, parseMentionRanges } from "../src/line/session.ts";
import { loginCookie, startTestApp } from "./helpers.ts";

function chat(db: ArchiveDb, id: string) {
  const c = db.getChat(id);
  assert.ok(c, "chat exists");
  return c!;
}

describe("Unread badge on chats answered by me", () => {
  it("clears unread when my own message is the newest, never increments for my messages", () => {
    const db = new ArchiveDb(mkdtempSync(join(tmpdir(), "lwm-unread-")));
    try {
      const id = "u-sample-chat";
      db.upsertChat({ id, name: "Sample Chat", kind: "user", lastMessageAt: 1000, lastPreview: "", unread: 0, updatedAt: 1 });
      // Two incoming realtime messages -> unread 2
      db.upsertMessage({ id: "m1", chatId: id, fromId: id, fromName: "Sample Chat", isMine: false, contentType: "NONE", text: "a", createdAt: 2000, mediaId: null }, { incrementUnread: true });
      db.upsertMessage({ id: "m2", chatId: id, fromId: id, fromName: "Sample Chat", isMine: false, contentType: "NONE", text: "b", createdAt: 3000, mediaId: null }, { incrementUnread: true });
      assert.equal(chat(db, id).unread, 2);
      // I reply (realtime echo of my own message) -> unread must be 0
      db.upsertMessage({ id: "m3", chatId: id, fromId: "me", fromName: "Me", isMine: true, contentType: "NONE", text: "จัดไปไฮคูล", createdAt: 4000, mediaId: null }, { incrementUnread: true });
      assert.equal(chat(db, id).unread, 0);
      // History fetch of an older own message must not change anything
      db.upsertMessage({ id: "m0", chatId: id, fromId: "me", fromName: "Me", isMine: true, contentType: "NONE", text: "old", createdAt: 500, mediaId: null });
      assert.equal(chat(db, id).unread, 0);
    } finally {
      db.close();
    }
  });

  it("an older own message does not clear unread from newer incoming messages", () => {
    const db = new ArchiveDb(mkdtempSync(join(tmpdir(), "lwm-unread2-")));
    try {
      const id = "c-group";
      db.upsertMessage({ id: "a", chatId: id, fromId: "me", fromName: "Me", isMine: true, contentType: "NONE", text: "mine", createdAt: 1000, mediaId: null });
      db.upsertMessage({ id: "b", chatId: id, fromId: "x", fromName: "X", isMine: false, contentType: "NONE", text: "hi", createdAt: 2000, mediaId: null }, { incrementUnread: true });
      assert.equal(chat(db, id).unread, 1);
      db.upsertMessage({ id: "a", chatId: id, fromId: "me", fromName: "Me", isMine: true, contentType: "NONE", text: "mine", createdAt: 1000, mediaId: null });
      assert.equal(chat(db, id).unread, 1);
    } finally {
      db.close();
    }
  });

  it("POST /api/chats/:mid/read and opening a chat clear unread and notify the runtime", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      app.db.upsertChat({ id: "u-x", name: "X", kind: "user", lastMessageAt: 1, lastPreview: "", unread: 3, updatedAt: 1 });
      const res = await fetch(`${app.baseUrl}/api/chats/u-x/read`, { method: "POST" });
      assert.equal(res.status, 200);
      assert.equal(chat(app.db, "u-x").unread, 0);
      assert.ok(app.line.readMarks.includes("u-x"));

      app.db.upsertChat({ id: "u-y", name: "Y", kind: "user", lastMessageAt: 1, lastPreview: "", unread: 2, updatedAt: 1 });
      const open = await fetch(`${app.baseUrl}/api/chats/u-y/messages?markRead=1`);
      assert.equal(open.status, 200);
      assert.equal(chat(app.db, "u-y").unread, 0);
      assert.ok(app.line.readMarks.includes("u-y"));
    } finally {
      await app.close();
    }
  });
});

describe("Group @mentions", () => {
  it("builds exact LINE MENTION contentMetadata", () => {
    const text = "@Alice สวัสดี @All";
    const meta = buildMentionMetadata(text, [
      { mid: "u-alice", start: 0, end: 6 },
      { all: true, start: 14, end: 18 },
    ]);
    assert.equal(meta, JSON.stringify({ MENTIONEES: [{ S: "0", E: "6", M: "u-alice" }, { S: "14", E: "18", A: "1" }] }));
    assert.equal(buildMentionMetadata("hi", [{ mid: "u-alice", start: 0, end: 9 }]), null);
    assert.equal(buildMentionMetadata("hi", []), null);
    assert.deepEqual(parseMentionRanges(meta), [
      { start: 0, end: 6, mid: "u-alice", all: false },
      { start: 14, end: 18, mid: "", all: true },
    ]);
  });

  it("GET /api/chats/:mid/members lists group members and is empty for 1-on-1", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      const g = await fetch(`${app.baseUrl}/api/chats/c-group-1/members`);
      assert.equal(g.status, 200);
      const body = (await g.json()) as { members: Array<{ displayName: string; all?: boolean }> };
      assert.equal(body.members[0].all, true);
      assert.deepEqual(body.members.map((m) => m.displayName), ["ทั้งหมด", "Alice", "Bob"]);
      const u = await fetch(`${app.baseUrl}/api/chats/u-person/members`);
      assert.deepEqual(await u.json(), { members: [] });
    } finally {
      await app.close();
    }
  });

  it("POST /api/chats/:mid/messages forwards mentions (adjusted for trimming) and clears unread", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      app.db.upsertChat({ id: "c-group-1", name: "G", kind: "group", lastMessageAt: 1, lastPreview: "", unread: 4, updatedAt: 1 });
      const res = await fetch(`${app.baseUrl}/api/chats/c-group-1/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: "  @Alice hi @All ",
          mentions: [
            { mid: "u-alice", start: 2, end: 8 },
            { all: true, start: 12, end: 16 },
            { mid: "u-bad", start: 0, end: 99 },
          ],
        }),
      });
      assert.equal(res.status, 200);
      assert.equal(app.line.sentMentions.length, 1);
      assert.deepEqual(app.line.sentMentions[0].mentions, [
        { mid: "u-alice", start: 0, end: 6 },
        { all: true, start: 10, end: 14 },
      ]);
      assert.equal(chat(app.db, "c-group-1").unread, 0);
    } finally {
      await app.close();
    }
  });

  it("frontend has the @mention autocomplete hooks", async () => {
    const { readFileSync } = await import("node:fs");
    const app = readFileSync(join(process.cwd(), "public/app.js"), "utf8");
    assert.match(app, /\/members/);
    assert.match(app, /mention-popover/);
    assert.match(app, /collectMentions/);
    void loginCookie;
  });
});
