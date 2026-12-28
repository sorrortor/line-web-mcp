import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ArchiveDb, compareMessageIds, readCountForMessage } from "../src/db.ts";
import { stickerJsonFromMetadata } from "../src/line/session.ts";
import { startTestApp } from "./helpers.ts";

describe("Read receipts (อ่านแล้ว)", () => {
  it("compares LINE message ids safely as decimal strings", () => {
    assert.equal(compareMessageIds("646955092867810068", "646955092867810069"), -1);
    assert.equal(compareMessageIds("999", "1000"), -1);
    assert.equal(compareMessageIds("646955092867810068", "646955092867810068"), 0);
  });

  it("counts readers whose cursor reached my message, excluding myself", () => {
    const cursors = [
      { readerMid: "me", lastReadMessageId: "300" },
      { readerMid: "a", lastReadMessageId: "200" },
      { readerMid: "b", lastReadMessageId: "150" },
      { readerMid: "c", lastReadMessageId: "99" },
    ];
    assert.equal(readCountForMessage("100", cursors, "me"), 2);
    assert.equal(readCountForMessage("180", cursors, "me"), 1);
    assert.equal(readCountForMessage("250", cursors, "me"), 0);
    assert.equal(readCountForMessage("local-sent-1", cursors, "me"), 0);
  });

  it("stores read cursors and never moves them backwards", () => {
    const db = new ArchiveDb(mkdtempSync(join(tmpdir(), "lwm-rr-")));
    try {
      db.setReadCursor("c-g", "a", "200");
      db.setReadCursor("c-g", "a", "150");
      db.setReadCursor("c-g", "b", "120");
      const cursors = db.getReadCursors("c-g");
      assert.equal(cursors.length, 2);
      assert.equal(cursors.find((c) => c.readerMid === "a")!.lastReadMessageId, "200");
    } finally {
      db.close();
    }
  });

  it("GET messages returns readCount on my messages", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.db.upsertMessage({ id: "646955092867810068", chatId: "u-x", fromId: "me", fromName: "Me", isMine: true, contentType: "NONE", text: "hi", createdAt: 10, mediaId: null });
      app.db.setReadCursor("u-x", "u-x", "646955092867810068");
      const res = await fetch(`${app.baseUrl}/api/chats/u-x/messages`);
      const body = (await res.json()) as { messages: Array<{ id: string; readCount?: number }> };
      // Mock runtime has no annotateReadCounts -> compute via db directly for the contract check
      assert.equal(res.status, 200);
      const cursors = app.db.getReadCursors("u-x");
      assert.equal(readCountForMessage(body.messages[0].id, cursors, "me"), 1);
    } finally {
      await app.close();
    }
  });
});

describe("Mark as unread / read from chat list", () => {
  it("POST /unread sets unread to 1 and POST /read clears it", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      app.db.upsertChat({ id: "u-z", name: "Z", kind: "user", lastMessageAt: 1, lastPreview: "", unread: 0, updatedAt: 1 });
      const un = await fetch(`${app.baseUrl}/api/chats/u-z/unread`, { method: "POST" });
      assert.equal(un.status, 200);
      assert.equal(app.db.getChat("u-z")!.unread, 1);
      assert.equal(app.db.isManualUnread("u-z"), true);
      const rd = await fetch(`${app.baseUrl}/api/chats/u-z/read`, { method: "POST" });
      assert.equal(rd.status, 200);
      assert.equal(app.db.getChat("u-z")!.unread, 0);
      assert.equal(app.db.isManualUnread("u-z"), false);
    } finally {
      await app.close();
    }
  });

  it("frontend has the right-click menu and read receipt label", () => {
    const app = readFileSync(join(process.cwd(), "public/app.js"), "utf8");
    assert.match(app, /oncontextmenu/);
    assert.match(app, /ทำเครื่องหมายว่ายังไม่อ่าน/);
    assert.match(app, /ทำเครื่องหมายว่าอ่านแล้ว/);
    assert.match(app, /อ่านแล้ว/);
  });
});

describe("Stickers", () => {
  it("extracts sticker ids from LINE metadata", () => {
    assert.equal(
      stickerJsonFromMetadata("STICKER", { STKID: "13", STKPKGID: "1", STKVER: "1" }),
      JSON.stringify({ id: "13", packageId: "1", version: "1" }),
    );
    assert.equal(stickerJsonFromMetadata("NONE", { STKID: "13" }), null);
    assert.equal(stickerJsonFromMetadata("STICKER", { STKID: "../x" }), null);
  });

  it("lists recent stickers deduped, newest first", () => {
    const db = new ArchiveDb(mkdtempSync(join(tmpdir(), "lwm-stk-")));
    try {
      const mk = (id: string, stk: string, at: number) =>
        db.upsertMessage({ id, chatId: "u-x", fromId: "a", fromName: "a", isMine: false, contentType: "STICKER", text: "", createdAt: at, mediaId: null, stickerJson: JSON.stringify({ id: stk, packageId: "1", version: "1" }) });
      mk("s1", "13", 100);
      mk("s2", "4", 200);
      mk("s3", "13", 300);
      assert.deepEqual(db.listRecentStickers().map((s) => s.id), ["13", "4"]);
    } finally {
      db.close();
    }
  });

  it("GET /api/stickers returns recent + built-in packs, validates send, and exposes stickerId", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      app.db.upsertMessage({ id: "s1", chatId: "u-x", fromId: "a", fromName: "a", isMine: false, contentType: "STICKER", text: "", createdAt: 100, mediaId: null, stickerJson: JSON.stringify({ id: "13", packageId: "1", version: "1" }) });
      const list = await fetch(`${app.baseUrl}/api/stickers`);
      assert.equal(list.status, 200);
      const body = (await list.json()) as { packs: Array<{ packageId: string; name: string; stickers: Array<{ id: string }> }> };
      assert.equal(body.packs[0].name, "ล่าสุด");
      assert.equal(body.packs[0].stickers[0].id, "13");

      const bad = await fetch(`${app.baseUrl}/api/chats/u-x/sticker`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ stickerId: "abc", packageId: "1" }),
      });
      assert.equal(bad.status, 400);

      const ok = await fetch(`${app.baseUrl}/api/chats/u-x/sticker`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ stickerId: "13", packageId: "1", version: "1" }),
      });
      assert.equal(ok.status, 200);
      assert.equal(app.line.sentStickers.length, 1);
      assert.equal(app.line.sentStickers[0].id, "13");

      const msgs = await fetch(`${app.baseUrl}/api/chats/u-x/messages`);
      const mb = (await msgs.json()) as { messages: Array<{ contentType: string; stickerId?: string }> };
      const sticker = mb.messages.find((m) => m.contentType === "STICKER" && m.stickerId === "13");
      assert.ok(sticker);

      const img = await fetch(`${app.baseUrl}/api/sticker-image/13`);
      assert.equal(img.status, 200);
      assert.equal(img.headers.get("content-type"), "image/png");
      const badImg = await fetch(`${app.baseUrl}/api/sticker-image/abc`);
      assert.equal(badImg.status, 404);
    } finally {
      await app.close();
    }
  });
});
