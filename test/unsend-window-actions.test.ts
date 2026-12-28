import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LINE_UNSEND_WINDOW_MS, canUnsendMessage } from "../src/http/app.ts";
import { startTestApp } from "./helpers.ts";

describe("Unsend window and message actions", () => {
  it("uses LINE Thailand's 1 hour unsend window", () => {
    assert.equal(LINE_UNSEND_WINDOW_MS, 60 * 60 * 1000);
    const now = Date.now();
    assert.equal(canUnsendMessage({ isMine: true, createdAt: now - 10 * 60 * 1000 }, now), true);
    assert.equal(canUnsendMessage({ isMine: true, createdAt: now - 2 * 60 * 60 * 1000 }, now), false);
    assert.equal(canUnsendMessage({ isMine: false, createdAt: now }, now), false);
  });

  it("allows unsend within 1 hour and rejects older own messages with 400", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      const now = Date.now();
      app.db.upsertChat({ id: "c-w", name: "W", kind: "user", lastMessageAt: now, lastPreview: "", unread: 0, updatedAt: 1 });
      app.db.upsertMessage({ id: "3001", chatId: "c-w", fromId: "me", fromName: "Me", isMine: true, contentType: "NONE", text: "ใหม่", createdAt: now - 5 * 60 * 1000, mediaId: null });
      app.db.upsertMessage({ id: "3002", chatId: "c-w", fromId: "me", fromName: "Me", isMine: true, contentType: "NONE", text: "เก่า", createdAt: now - 2 * 60 * 60 * 1000, mediaId: null });

      const listed = (await (await fetch(`${app.baseUrl}/api/chats/c-w/messages`)).json()) as {
        messages: Array<{ id: string; canUnsend?: boolean }>;
      };
      assert.equal(listed.messages.find((m) => m.id === "3001")?.canUnsend, true);
      assert.equal(listed.messages.find((m) => m.id === "3002")?.canUnsend, false);

      let res = await fetch(`${app.baseUrl}/api/chats/c-w/messages/3002/unsend`, { method: "POST", body: "{}" });
      assert.equal(res.status, 400);
      const err = (await res.json()) as { error: string };
      assert.match(err.error, /1 ชั่วโมง/);
      assert.equal(app.db.getMessage("3002")?.unsent, false);
      assert.equal(app.line.unsentIds.includes("3002"), false);

      res = await fetch(`${app.baseUrl}/api/chats/c-w/messages/3001/unsend`, { method: "POST", body: "{}" });
      assert.equal(res.status, 200);
      assert.equal(app.db.getMessage("3001")?.unsent, true);
    } finally {
      await app.close();
    }
  });

  it("places .msg-actions below the bubble inside .bubble-stack", () => {
    const app = readFileSync(join(process.cwd(), "public/app.js"), "utf8");
    const css = readFileSync(join(process.cwd(), "public/styles.css"), "utf8");
    assert.match(app, /class="msg-actions"/);
    assert.match(app, /bubble-stack bubble-stack-mine/);
    assert.match(app, /bubble-stack bubble-stack-other/);
    const mine = app.indexOf("bubble-stack bubble-stack-mine");
    const actions = app.indexOf("actionsHtml +", mine);
    const bubble = app.indexOf("msg-bubble-line", mine);
    assert.ok(bubble > mine && actions > bubble);
    assert.match(css, /\.msg-actions/);
    assert.match(css, /\.bubble-stack-mine \.msg-actions \{ text-align: right; \}/);
    assert.equal(app.includes("?\."), false);
    assert.equal(css.includes("gap:"), false);
  });
});
