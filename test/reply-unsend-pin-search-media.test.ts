import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ArchiveDb } from "../src/db.ts";
import { replyTargetFromRaw } from "../src/line/session.ts";
import { parseByteRange } from "../src/http/app.ts";
import { startTestApp } from "./helpers.ts";

describe("Reply, unsend, pin, search, media range", () => {
  it("parses reply targets from LINE raw messages", () => {
    assert.equal(replyTargetFromRaw({ relatedMessageId: "111", messageRelationType: "REPLY" }), "111");
    assert.equal(replyTargetFromRaw({ relatedMessageId: "111", messageRelationType: 3 }), "111");
    assert.equal(replyTargetFromRaw({ relatedMessageId: "111" }), "111");
    assert.equal(replyTargetFromRaw({ relatedMessageId: "111", messageRelationType: "FORWARD" }), null);
    assert.equal(replyTargetFromRaw({}), null);
  });

  it("migrates reply/unsend/pin columns without dropping existing rows", () => {
    const dir = mkdtempSync(join(tmpdir(), "lwm-mig-"));
    const db = new ArchiveDb(dir);
    db.upsertChat({ id: "c-keep", name: "Keep", kind: "user", lastMessageAt: 5, lastPreview: "x", unread: 0, updatedAt: 1 });
    db.upsertMessage({ id: "900", chatId: "c-keep", fromId: "a", fromName: "A", isMine: false, contentType: "NONE", text: "hello", createdAt: 5, mediaId: null });
    db.close();
    const again = new ArchiveDb(dir);
    try {
      assert.equal(again.getChat("c-keep")?.name, "Keep");
      const m = again.getMessage("900");
      assert.equal(m?.text, "hello");
      assert.equal(m?.unsent, false);
      assert.equal(again.getChat("c-keep")?.pinned, false);
    } finally {
      again.close();
    }
  });

  it("sends a reply and returns replyTo on GET messages", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      app.db.upsertChat({ id: "c-r", name: "Reply", kind: "user", lastMessageAt: 1, lastPreview: "", unread: 0, updatedAt: 1 });
      app.db.upsertMessage({ id: "501", chatId: "c-r", fromId: "a", fromName: "Ann", isMine: false, contentType: "NONE", text: "ต้นฉบับ", createdAt: 1, mediaId: null });
      const res = await fetch(`${app.baseUrl}/api/chats/c-r/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "ตอบนะ", replyToMessageId: "501" }),
      });
      assert.equal(res.status, 200);
      assert.equal(app.line.sentReplies[0]?.replyToMessageId, "501");
      const body = (await (await fetch(`${app.baseUrl}/api/chats/c-r/messages`)).json()) as {
        messages: Array<{ text: string; replyTo?: { id: string; senderName: string; text: string; type: string } }>;
      };
      const reply = body.messages.find((m) => m.text === "ตอบนะ");
      assert.ok(reply?.replyTo);
      assert.equal(reply?.replyTo?.id, "501");
      assert.equal(reply?.replyTo?.senderName, "Ann");
      assert.equal(reply?.replyTo?.text, "ต้นฉบับ");
    } finally {
      await app.close();
    }
  });

  it("unsends only own messages and hides content", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      app.db.upsertChat({ id: "c-u", name: "U", kind: "user", lastMessageAt: 2, lastPreview: "", unread: 0, updatedAt: 1 });
      app.db.upsertMessage({ id: "601", chatId: "c-u", fromId: "me", fromName: "Me", isMine: true, contentType: "NONE", text: "ลบฉัน", createdAt: Date.now() - 1000, mediaId: null });
      app.db.upsertMessage({ id: "602", chatId: "c-u", fromId: "a", fromName: "A", isMine: false, contentType: "NONE", text: "ของคนอื่น", createdAt: Date.now() - 500, mediaId: null });
      let res = await fetch(`${app.baseUrl}/api/chats/c-u/messages/602/unsend`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      assert.equal(res.status, 403);
      res = await fetch(`${app.baseUrl}/api/chats/c-u/messages/999/unsend`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      assert.equal(res.status, 404);
      res = await fetch(`${app.baseUrl}/api/chats/c-u/messages/601/unsend`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      assert.equal(res.status, 200);
      assert.deepEqual(app.line.unsentIds, ["601"]);
      const body = (await (await fetch(`${app.baseUrl}/api/chats/c-u/messages`)).json()) as {
        messages: Array<{ id: string; text: string; unsent?: boolean }>;
      };
      const gone = body.messages.find((m) => m.id === "601");
      assert.equal(gone?.unsent, true);
      assert.equal(gone?.text, "");
      const search = (await (await fetch(`${app.baseUrl}/api/search?q=` + encodeURIComponent("ลบฉัน"))).json()) as { results: unknown[] };
      assert.equal(search.results.length, 0);
    } finally {
      await app.close();
    }
  });

  it("pins a chat and lists pinned chats first", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      app.db.upsertChat({ id: "c-old", name: "Old", kind: "user", lastMessageAt: 10, lastPreview: "", unread: 0, updatedAt: 1 });
      app.db.upsertChat({ id: "c-new", name: "New", kind: "user", lastMessageAt: 20, lastPreview: "", unread: 0, updatedAt: 1 });
      let res = await fetch(`${app.baseUrl}/api/chats/c-old/pin`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pinned: true }),
      });
      assert.equal(res.status, 200);
      res = await fetch(`${app.baseUrl}/api/chats/c-old/pin`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pinned: "yes" }),
      });
      assert.equal(res.status, 400);
      const chats = (await (await fetch(`${app.baseUrl}/api/chats`)).json()) as { chats: Array<{ id: string; pinned?: boolean; pinnedAt?: number }> };
      const old = chats.chats.find((c) => c.id === "c-old");
      assert.equal(old?.pinned, true);
      assert.ok((old?.pinnedAt || 0) > 0);
      res = await fetch(`${app.baseUrl}/api/chats/c-old/pin`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pinned: false }),
      });
      assert.equal(res.status, 200);
      const after = app.db.getChat("c-old");
      assert.equal(after?.pinned, false);
    } finally {
      await app.close();
    }
  });

  it("searches message text and file names", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      app.db.upsertChat({ id: "c-s", name: "Search Room", kind: "user", lastMessageAt: 3, lastPreview: "", unread: 0, updatedAt: 1 });
      app.db.upsertMessage({ id: "701", chatId: "c-s", fromId: "a", fromName: "Bee", isMine: false, contentType: "NONE", text: "Hello World", createdAt: 3, mediaId: null });
      app.db.upsertMessage({ id: "702", chatId: "c-s", fromId: "a", fromName: "Bee", isMine: false, contentType: "FILE", text: "[ไฟล์] Report.PDF", fileName: "Report.PDF", createdAt: 4, mediaId: null });
      const hit = (await (await fetch(`${app.baseUrl}/api/search?q=hello`)).json()) as {
        results: Array<{ messageId: string; chatId: string; chatName: string; senderName: string; text: string; type: string }>;
      };
      assert.equal(hit.results.length, 1);
      assert.equal(hit.results[0].messageId, "701");
      assert.equal(hit.results[0].chatName, "Search Room");
      assert.equal(hit.results[0].senderName, "Bee");
      const file = (await (await fetch(`${app.baseUrl}/api/search?q=report&chatId=c-s`)).json()) as { results: Array<{ messageId: string }> };
      assert.equal(file.results[0]?.messageId, "702");
      const none = (await (await fetch(`${app.baseUrl}/api/search?q=report&chatId=other`)).json()) as { results: unknown[] };
      assert.equal(none.results.length, 0);
    } finally {
      await app.close();
    }
  });

  it("parses byte ranges", () => {
    assert.deepEqual(parseByteRange("bytes=0-1", 10), { start: 0, end: 1 });
    assert.deepEqual(parseByteRange("bytes=5-", 10), { start: 5, end: 9 });
    assert.deepEqual(parseByteRange("bytes=-3", 10), { start: 7, end: 9 });
    assert.equal(parseByteRange("bytes=20-30", 10), "invalid");
    assert.equal(parseByteRange("", 10), null);
  });

  it("serves video with Range and video/mp4", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      const dir = mkdtempSync(join(tmpdir(), "lwm-vid-"));
      const file = join(dir, "clip.mp4");
      const bytes = Buffer.alloc(64, 7);
      bytes.write("ftyp", 4, "ascii");
      bytes.write("isom", 8, "ascii");
      writeFileSync(file, bytes);
      app.db.upsertChat({ id: "c-v", name: "V", kind: "user", lastMessageAt: 1, lastPreview: "", unread: 0, updatedAt: 1 });
      app.db.upsertMessage({ id: "801", chatId: "c-v", fromId: "a", fromName: "A", isMine: false, contentType: "VIDEO", text: "[วิดีโอ]", createdAt: 1, mediaId: "801" });
      app.db.saveMedia({ id: "801", messageId: "801", mime: "application/octet-stream", path: file, createdAt: 1 });
      const full = await fetch(`${app.baseUrl}/api/media/801`);
      assert.equal(full.status, 200);
      assert.equal(full.headers.get("accept-ranges"), "bytes");
      assert.equal(full.headers.get("content-type"), "video/mp4");
      assert.equal(full.headers.get("content-length"), "64");
      const part = await fetch(`${app.baseUrl}/api/media/801`, { headers: { range: "bytes=4-11" } });
      assert.equal(part.status, 206);
      assert.equal(part.headers.get("content-range"), "bytes 4-11/64");
      assert.equal(part.headers.get("content-length"), "8");
      assert.equal(part.headers.get("content-type"), "video/mp4");
      const got = Buffer.from(await part.arrayBuffer());
      assert.equal(got.length, 8);
      assert.equal(got.subarray(0, 4).toString("ascii"), "ftyp");
      const bad = await fetch(`${app.baseUrl}/api/media/801`, { headers: { range: "bytes=100-200" } });
      assert.equal(bad.status, 416);
    } finally {
      await app.close();
    }
  });

  it("frontend includes reply, unsend, pin, search and players", () => {
    const app = readFileSync(join(process.cwd(), "public/app.js"), "utf8");
    assert.match(app, /ตอบกลับ/);
    assert.match(app, /data-unsend/);
    assert.match(app, /ปักหมุดแชท/);
    assert.match(app, /ข้อความที่พบ/);
    assert.match(app, /<video class="chat-video" controls playsinline preload="metadata"/);
    assert.match(app, /<audio class="chat-audio" controls preload="metadata"/);
    assert.equal(app.includes("?\."), false);
  });
});
