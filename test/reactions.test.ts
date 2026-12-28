import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ArchiveDb } from "../src/db.ts";
import { normalizeReactionType } from "../src/line/session.ts";
import { startTestApp } from "./helpers.ts";

describe("Message reactions", () => {
  it("normalizes LINE reaction types", () => {
    assert.equal(normalizeReactionType(2), "NICE");
    assert.equal(normalizeReactionType("AMAZING"), "AMAZED");
    assert.equal(normalizeReactionType(7), "OMG");
    assert.equal(normalizeReactionType(1), null);
  });

  it("aggregates reactions with bySelf", () => {
    const db = new ArchiveDb(mkdtempSync(join(tmpdir(), "lwm-react-")));
    try {
      db.replaceMessageReactions("c-g", "100", [
        { reactorMid: "a", type: "LOVE" },
        { reactorMid: "me", type: "NICE" },
        { reactorMid: "b", type: "LOVE" },
      ]);
      const agg = db.getReactionsForMessages(["100"], "me");
      assert.deepEqual(agg["100"], [
        { type: "NICE", count: 1, bySelf: true },
        { type: "LOVE", count: 2, bySelf: false },
      ]);
      db.setMessageReaction("c-g", "100", "me", null);
      assert.deepEqual(db.getReactionsForMessages(["100"], "me")["100"], [{ type: "LOVE", count: 2, bySelf: false }]);
    } finally {
      db.close();
    }
  });

  it("POST react sets, changes and removes my reaction; GET messages includes reactions", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      app.db.upsertMessage({ id: "646955092867810068", chatId: "c-g", fromId: "a", fromName: "A", isMine: false, contentType: "NONE", text: "hi", createdAt: 1, mediaId: null });
      const url = `${app.baseUrl}/api/chats/c-g/messages/646955092867810068/react`;
      const post = (body: unknown) =>
        fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      let res = await post({ reactionType: "LOVE" });
      assert.equal(res.status, 200);
      let msgs = (await (await fetch(`${app.baseUrl}/api/chats/c-g/messages`)).json()) as { messages: Array<{ reactions?: unknown }> };
      assert.deepEqual(msgs.messages[0].reactions, [{ type: "LOVE", count: 1, bySelf: true }]);

      res = await post({ reactionType: "FUN" });
      assert.equal(res.status, 200);
      msgs = (await (await fetch(`${app.baseUrl}/api/chats/c-g/messages`)).json()) as { messages: Array<{ reactions?: unknown }> };
      assert.deepEqual(msgs.messages[0].reactions, [{ type: "FUN", count: 1, bySelf: true }]);

      res = await post({ reactionType: null });
      assert.equal(res.status, 200);
      msgs = (await (await fetch(`${app.baseUrl}/api/chats/c-g/messages`)).json()) as { messages: Array<{ reactions?: unknown }> };
      assert.equal(msgs.messages[0].reactions, undefined);

      res = await post({ reactionType: "ANGRY" });
      assert.equal(res.status, 400);
      assert.deepEqual(app.line.sentReactions.map((r) => r.reactionType), ["LOVE", "FUN", null]);
    } finally {
      await app.close();
    }
  });

  it("frontend has reaction trigger and picker", () => {
    const app = readFileSync(join(process.cwd(), "public/app.js"), "utf8");
    assert.match(app, /reaction-trigger/);
    assert.match(app, /data-react-pick/);
    assert.match(app, /reaction-badge/);
  });
});
