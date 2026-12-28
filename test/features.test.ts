import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ArchiveDb } from "../src/db.ts";
import { classifyContactChatType } from "../src/line/session.ts";
import { startTestApp } from "./helpers.ts";

describe("Chat classification", () => {
  it("distinguishes friend, group, room, and official accounts", () => {
    assert.equal(classifyContactChatType("c12345"), "group");
    assert.equal(classifyContactChatType("r12345"), "room");
    assert.equal(classifyContactChatType("u12345"), "friend");
    assert.equal(classifyContactChatType("u12345", { capableBuddy: false, attributes: 0 }), "friend");
    assert.equal(classifyContactChatType("u12345", { capableBuddy: true, attributes: 0 }), "official");
    assert.equal(classifyContactChatType("u12345", { capableBuddy: false, attributes: 32 }), "official");
    assert.equal(classifyContactChatType("u12345", { capableBuddy: false, attributes: 35 }), "official");
    assert.equal(classifyContactChatType("u12345", { type: "OFFICIAL" }), "official");
  });
});

describe("Folders, mark-all-read, media download, forward, and Keep Memo", () => {
  it("preserves chatType across upsertMessage and supports folder CRUD + markAllChatsRead", () => {
    const db = new ArchiveDb(mkdtempSync(join(tmpdir(), "lwm-feat-db-")));
    db.upsertChat({
      id: "u-oa",
      name: "KBank Live",
      kind: "user",
      chatType: "official",
      lastMessageAt: 100,
      lastPreview: "แจ้งเตือน",
      unread: 3,
      updatedAt: 100,
    });
    db.upsertChat({
      id: "c-team",
      name: "TOA Team",
      kind: "group",
      chatType: "group",
      lastMessageAt: 200,
      lastPreview: "โอเค",
      unread: 5,
      updatedAt: 200,
    });

    // upsertMessage should not overwrite official back to friend
    db.upsertMessage({
      id: "m-oa-1",
      chatId: "u-oa",
      fromId: "u-oa",
      fromName: "KBank Live",
      isMine: false,
      contentType: "NONE",
      text: "ยอดเงินเข้า",
      createdAt: 300,
      mediaId: null,
    });
    assert.equal(db.getChat("u-oa")?.chatType, "official");

    // markAllChatsRead
    const cleared = db.markAllChatsRead();
    assert.equal(cleared, 2);
    assert.equal(db.getChat("u-oa")?.unread, 0);
    assert.equal(db.getChat("c-team")?.unread, 0);

    // Folders CRUD
    const created = db.createFolder("TOA", ["c-team", "u-oa", "c-team"]);
    assert.equal(created.name, "TOA");
    assert.deepEqual(created.chatIds, ["c-team", "u-oa"]);
    assert.equal(db.listFolders().length, 1);

    const updated = db.updateFolder(created.id, "TOAC", ["c-team"]);
    assert.equal(updated?.name, "TOAC");
    assert.deepEqual(updated?.chatIds, ["c-team"]);

    assert.equal(db.deleteFolder(created.id), true);
    assert.equal(db.listFolders().length, 0);
    db.close();
  });

  it("exposes folder, mark-all-read, download, forward, and keep-memo HTTP endpoints", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.completeLogin();
      app.db.upsertChat({
        id: "c-work",
        name: "Work Group",
        kind: "group",
        chatType: "group",
        lastMessageAt: 2000,
        lastPreview: "hi",
        unread: 4,
        updatedAt: 2000,
      });

      // Mark all read
      const mar = await fetch(`${app.baseUrl}/api/chats/mark-all-read`, { method: "POST" });
      assert.equal(mar.status, 200);
      const marJson = (await mar.json()) as { ok: boolean; updated: number };
      assert.equal(marJson.ok, true);
      assert.equal(marJson.updated, 1);
      assert.equal(app.db.getChat("c-work")?.unread, 0);

      // Folders HTTP CRUD
      const fPost = await fetch(`${app.baseUrl}/api/folders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "TOA", chatIds: ["c-work"] }),
      });
      assert.equal(fPost.status, 201);
      const { folder } = (await fPost.json()) as { folder: { id: string; name: string; chatIds: string[] } };
      assert.equal(folder.name, "TOA");
      assert.deepEqual(folder.chatIds, ["c-work"]);

      const fGet = await fetch(`${app.baseUrl}/api/folders`);
      assert.equal(fGet.status, 200);
      const fList = (await fGet.json()) as { folders: Array<{ id: string }> };
      assert.equal(fList.folders.length, 1);

      const fPut = await fetch(`${app.baseUrl}/api/folders/${folder.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "TOAC", chatIds: ["u-friend", "c-work"] }),
      });
      assert.equal(fPut.status, 200);
      const fPutJson = (await fPut.json()) as { folder: { name: string; chatIds: string[] } };
      assert.equal(fPutJson.folder.name, "TOAC");
      assert.equal(fPutJson.folder.chatIds.length, 2);

      // Seed a fake JPEG media message
      const tmpImg = join(mkdtempSync(join(tmpdir(), "lwm-img-")), "sample.jpg");
      writeFileSync(tmpImg, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]));
      app.db.upsertMessage({
        id: "img-msg-1",
        chatId: "u-friend",
        fromId: "u-friend",
        fromName: "สมชาย",
        isMine: false,
        contentType: "IMAGE",
        text: "",
        createdAt: 3000,
        mediaId: "img-msg-1",
      });
      app.db.saveMedia({
        id: "img-msg-1",
        messageId: "img-msg-1",
        mime: "application/octet-stream",
        path: tmpImg,
        createdAt: 3000,
      });

      // Download endpoint
      const dl = await fetch(`${app.baseUrl}/api/media/img-msg-1?download=1`);
      assert.equal(dl.status, 200);
      assert.equal(dl.headers.get("content-type"), "image/jpeg");
      assert.match(dl.headers.get("content-disposition") || "", /attachment; filename="line-photo-img-msg-1\.jpg"/);

      // Forward photo
      const fwd = await fetch(`${app.baseUrl}/api/messages/img-msg-1/forward`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetChatId: "c-work" }),
      });
      assert.equal(fwd.status, 200);
      assert.equal(app.line.sentImages.length, 1);
      assert.equal(app.line.sentImages[0].chatId, "c-work");

      // Send to Keep Memo
      const km = await fetch(`${app.baseUrl}/api/messages/img-msg-1/keep-memo`, {
        method: "POST",
      });
      assert.equal(km.status, 200);
      const kmJson = (await km.json()) as { ok: boolean; mode: string; targetMid: string };
      assert.equal(kmJson.ok, true);
      assert.equal(kmJson.mode, "line");
      assert.equal(kmJson.targetMid, "u-self");

      // Delete folder
      const fDel = await fetch(`${app.baseUrl}/api/folders/${folder.id}`, { method: "DELETE" });
      assert.equal(fDel.status, 200);
    } finally {
      await app.close();
    }
  });
});
