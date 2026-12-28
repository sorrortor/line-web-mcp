import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ArchiveDb } from "../src/db.ts";

describe("SQLite archive", () => {
  it("stores chats, messages, search, and media metadata", () => {
    const db = new ArchiveDb(mkdtempSync(join(tmpdir(), "lwm-db-")));
    db.upsertChat({
      id: "u-friend",
      name: "สมชาย",
      kind: "user",
      lastMessageAt: 1,
      lastPreview: "",
      unread: 0,
      updatedAt: 1,
    });
    db.upsertMessage({
      id: "m1",
      chatId: "u-friend",
      fromId: "u-friend",
      fromName: "สมชาย",
      isMine: false,
      contentType: "NONE",
      text: "สวัสดีครับ",
      createdAt: 10,
      mediaId: null,
    });
    db.upsertMessage({
      id: "m2",
      chatId: "u-friend",
      fromId: "u-self",
      fromName: "Me",
      isMine: true,
      contentType: "IMAGE",
      text: "",
      createdAt: 20,
      mediaId: "m2",
    });
    db.saveMedia({
      id: "m2",
      messageId: "m2",
      mime: "image/jpeg",
      path: "/tmp/m2.jpg",
      createdAt: 20,
    });

    const chats = db.listChats();
    assert.equal(chats.length, 1);
    assert.equal(chats[0].name, "สมชาย");
    assert.equal(chats[0].lastPreview, "[Photo]");

    const messages = db.listMessages("u-friend");
    assert.equal(messages.length, 2);
    assert.equal(messages[0].text, "สวัสดีครับ");
    assert.equal(db.searchMessages("สวัสดี")[0].id, "m1");
    assert.equal(db.getMedia("m2")?.mime, "image/jpeg");
    db.close();
  });
});
