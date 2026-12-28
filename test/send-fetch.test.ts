import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TalkMessage } from "@evex-dev/linejs";
import { ArchiveDb } from "../src/db.ts";
import { LineSession, normalizeTalkRaw, isE2EEUnavailableError } from "../src/line/session.ts";

describe("LINEJS edge cases behind the send/fetch bugs", () => {
  it("reproduces the e2eeVersion crash when contentMetadata is missing", async () => {
    await assert.rejects(
      () => TalkMessage.fromRawTalk({ to: "c-group" } as never, {} as never),
      /e2eeVersion/,
    );
    const fixed = normalizeTalkRaw({ id: "1", to: "c-group", text: "test" });
    assert.deepEqual(fixed?.contentMetadata, {});
    const msg = await TalkMessage.fromRawTalk(fixed as never, {} as never);
    assert.equal(msg.raw.id, "1");
  });

  it("normalizes empty, wrapped and numeric-keyed send responses", () => {
    assert.equal(normalizeTalkRaw(undefined), null);
    assert.equal(normalizeTalkRaw({ to: "c-group" }), null);
    const wrapped = normalizeTalkRaw({ success: { id: "9", contentMetadata: { e2eeVersion: "2" } } });
    assert.equal(wrapped?.id, "9");
    assert.equal(wrapped?.contentMetadata?.e2eeVersion, "2");
    const numeric = normalizeTalkRaw({ 1: "u-me", 2: "c-group", 4: "77", 10: "hi", 15: 0 });
    assert.equal(numeric?.id, "77");
    assert.equal(numeric?.from, "u-me");
    assert.equal(numeric?.text, "hi");
    assert.deepEqual(numeric?.contentMetadata, {});
  });

  it("detects E2EE-unavailable errors but not unrelated failures", () => {
    assert.equal(isE2EEUnavailableError(new Error("E2EE_INVALID_PROTOCOL")), true);
    assert.equal(isE2EEUnavailableError(new Error("NOT_A_MEMBER")), false);
  });
});

type AnySession = Record<string, unknown> & {
  fetchChatMessages(chatId: string, limit?: number, force?: boolean): Promise<void>;
  sendText(chatId: string, text: string): Promise<{ id: string }>;
};

function makeSession(talk: Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), "lwm-sess-"));
  const db = new ArchiveDb(dir);
  const session = new LineSession(db, dir, 0) as unknown as AnySession;
  const client = {
    base: {
      talk,
      e2ee: {
        decryptE2EEMessage: async (raw: { text?: string }) => ({ ...raw, text: "decrypted" }),
      },
    },
    getChat: async () => {
      throw new Error("getChat must not be used");
    },
  };
  session.client = client;
  session.state = "ready";
  session.mid = "u-me";
  return { session, db };
}

describe("fetchChatMessages works for every chat type", () => {
  for (const chatId of ["u-friend", "u-official", "c-group", "r-room"]) {
    it("fetches " + chatId + " via getRecentMessagesV2 without getChat", async () => {
      const calls: unknown[] = [];
      const { session, db } = makeSession({
        getRecentMessagesV2: async (req: unknown) => {
          calls.push(req);
          return [
            { id: "m1", from: "u-friend", to: chatId, text: "hello", contentType: "NONE", createdTime: 1000 },
            { id: "m2", from: "u-friend", to: chatId, chunks: ["x"], contentMetadata: { e2eeVersion: "2" }, createdTime: 2000 },
          ];
        },
      });
      await session.fetchChatMessages(chatId, 50, true);
      assert.deepEqual(calls, [{ messageBoxId: chatId, messagesCount: 50 }]);
      const stored = db.listMessages(chatId, 10);
      assert.equal(stored.length, 2);
      assert.ok(stored.every((m) => m.chatId === chatId));
      db.close();
    });
  }
});

describe("sendText survives an unparsable send response", () => {
  it("saves the sent text and returns an id when LINE returns no message body", async () => {
    const sends: unknown[] = [];
    const { session, db } = makeSession({
      sendMessage: async (req: unknown) => {
        sends.push(req);
        return undefined;
      },
      getRecentMessagesV2: async () => [],
    });
    const result = await session.sendText("c-trash", "test");
    assert.equal(sends.length, 1);
    assert.ok(result.id);
    const stored = db.listMessages("c-trash", 10);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].text, "test");
    assert.equal(stored[0].isMine, true);
    db.close();
  });

  it("uses the echo already archived by the listener instead of duplicating", async () => {
    const { session, db } = makeSession({
      sendMessage: async () => undefined,
      getRecentMessagesV2: async () => [],
    });
    db.upsertMessage({
      id: "real-1",
      chatId: "c-trash",
      fromId: "u-me",
      fromName: "Me",
      isMine: true,
      contentType: "NONE",
      text: "test",
      createdAt: Date.now(),
      mediaId: null,
    });
    const result = await session.sendText("c-trash", "test");
    assert.equal(result.id, "real-1");
    assert.equal(db.listMessages("c-trash", 10).length, 1);
    db.close();
  });

  it("stores a response that has no contentMetadata", async () => {
    const { session, db } = makeSession({
      sendMessage: async () => ({ id: "555", from: "u-me", to: "c-trash", text: "test", createdTime: Date.now() }),
    });
    const result = await session.sendText("c-trash", "test");
    assert.equal(result.id, "555");
    assert.equal(db.listMessages("c-trash", 10)[0].text, "test");
    db.close();
  });

  it("falls back to a plain send when E2EE is unavailable", async () => {
    const flags: unknown[] = [];
    const { session, db } = makeSession({
      sendMessage: async (req: { e2ee?: boolean }) => {
        flags.push(req.e2ee);
        if (req.e2ee) throw new Error("E2EE key not found");
        return { id: "777", from: "u-me", to: "u-oa", text: "hi", createdTime: Date.now() };
      },
    });
    const result = await session.sendText("u-oa", "hi");
    assert.deepEqual(flags, [true, false]);
    assert.equal(result.id, "777");
    db.close();
  });

  it("does not resend when the failure is unrelated to E2EE", async () => {
    let count = 0;
    const { session, db } = makeSession({
      sendMessage: async () => {
        count++;
        throw new Error("NOT_A_MEMBER");
      },
    });
    await assert.rejects(() => session.sendText("c-trash", "x"), /NOT_A_MEMBER/);
    assert.equal(count, 1);
    db.close();
  });
});
