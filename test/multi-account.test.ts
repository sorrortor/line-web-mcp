import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeSqliteFile } from "../src/sqlite.ts";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { AccountManager } from "../src/accounts/manager.ts";
import { AuthService } from "../src/auth.ts";
import { hashPassword, type AppConfig } from "../src/config.ts";
import { ArchiveDb, DEFAULT_ACCOUNT_ID } from "../src/db.ts";
import { createAppServer } from "../src/http/app.ts";
import { MockLineRuntime } from "../src/line/mock.ts";

// Minimal 1x1 JPEG bytes for testing image webhook & upload
const TINY_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
  "base64",
);

function signLineBody(body: string, secret: string): string {
  return createHmac("sha256", secret).update(Buffer.from(body, "utf8")).digest("base64");
}

describe("Multi-account SQLite migration & isolation", () => {
  it("migrates legacy archive.sqlite cleanly into personal-default without losing data or colliding with new accounts", () => {
    const dir = mkdtempSync(join(tmpdir(), "lwm-mig-"));
    const rawPath = join(dir, "archive.sqlite");
    writeSqliteFile(rawPath, `
      CREATE TABLE chats (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        chat_type TEXT NOT NULL DEFAULT 'friend',
        last_message_at INTEGER NOT NULL DEFAULT 0,
        last_preview TEXT NOT NULL DEFAULT '',
        unread INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL,
        from_id TEXT NOT NULL DEFAULT '',
        from_name TEXT NOT NULL DEFAULT '',
        is_mine INTEGER NOT NULL DEFAULT 0,
        content_type TEXT NOT NULL DEFAULT 'NONE',
        text TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL DEFAULT 0,
        media_id TEXT
      );
      CREATE TABLE chat_folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL DEFAULT 0,
        account_mid TEXT NOT NULL DEFAULT ''
      );
      INSERT INTO chats (id, name, kind, chat_type, last_message_at, last_preview, unread, updated_at)
        VALUES ('u-shared-customer', 'คุณลูกค้า', 'user', 'friend', 5000, 'เดิม', 2, 5000);
      INSERT INTO messages (id, chat_id, from_id, from_name, is_mine, content_type, text, created_at)
        VALUES ('m-same-id', 'u-shared-customer', 'u-shared-customer', 'คุณลูกค้า', 0, 'NONE', 'ข้อความบัญชีเดิม', 5000);
    `);

    const db = new ArchiveDb(dir);
    try {
      // Existing data preserved under personal-default
      const defChats = db.listChats("", DEFAULT_ACCOUNT_ID);
      assert.equal(defChats.length, 1);
      assert.equal(defChats[0].id, "u-shared-customer");
      assert.equal(defChats[0].unread, 2);

      // A second account can store the EXACT same chat_id and message_id with zero collision
      db.upsertMessage(
        {
          id: "m-same-id",
          chatId: "u-shared-customer",
          fromId: "u-shared-customer",
          fromName: "คุณลูกค้า (OA)",
          isMine: false,
          contentType: "NONE",
          text: "ข้อความบัญชีใหม่",
          createdAt: 6000,
          mediaId: null,
        },
        { incrementUnread: true },
        "oa-shop1",
      );

      assert.equal(db.listChats("", DEFAULT_ACCOUNT_ID).length, 1);
      assert.equal(db.listChats("", "oa-shop1").length, 1);
      assert.equal(
        db.listMessages("u-shared-customer", 50, undefined, DEFAULT_ACCOUNT_ID)[0].text,
        "ข้อความบัญชีเดิม",
      );
      assert.equal(
        db.listMessages("u-shared-customer", 50, undefined, "oa-shop1")[0].text,
        "ข้อความบัญชีใหม่",
      );
    } finally {
      db.close();
    }
  });
});

describe("Multi-account HTTP API: Personal + LINE OA Messaging API", () => {
  it("runs multiple personal accounts and LINE OA concurrently with HMAC webhook, media download, and reply/push", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "lwm-multi-"));
    const db = new ArchiveDb(dataDir);
    const sentApiCalls: Array<{ url: string; body: unknown }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      const auth = headers.get("authorization") || "";

      if (url === "https://api.line.me/v2/bot/info") {
        if (auth !== "Bearer valid-oa-token") {
          return new Response(JSON.stringify({ message: "Invalid token" }), { status: 401 });
        }
        return new Response(
          JSON.stringify({
            userId: "U-oa-bot-1",
            displayName: "My Shop OA",
            pictureUrl: "https://example.test/oa-avatar.jpg",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.startsWith("https://api.line.me/v2/bot/profile/")) {
        return new Response(
          JSON.stringify({
            userId: "U-cust-1",
            displayName: "ลูกค้า สมหญิง",
            pictureUrl: "https://example.test/cust-avatar.jpg",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.startsWith("https://api-data.line.me/v2/bot/message/") && url.endsWith("/content")) {
        return new Response(TINY_JPEG, {
          status: 200,
          headers: { "Content-Type": "image/jpeg" },
        });
      }

      if (url.startsWith("https://example.test/")) {
        return new Response(TINY_JPEG, {
          status: 200,
          headers: { "Content-Type": "image/jpeg" },
        });
      }

      if (
        url === "https://api.line.me/v2/bot/message/reply" ||
        url === "https://api.line.me/v2/bot/message/push"
      ) {
        sentApiCalls.push({ url, body: JSON.parse(String(init?.body || "{}")) });
        return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
      }

      return new Response("not found", { status: 404 });
    };

    const config: AppConfig = {
      host: "127.0.0.1",
      port: 0,
      dataDir,
      publicDir: join(process.cwd(), "public"),
      webPasswordHash: hashPassword("pw"),
      mcpBearerToken: "mcp-tok",
      sessionSecret: "sess-sec",
      cookieSecure: false,
      trustProxy: false,
      loginMaxAttempts: 5,
      loginWindowMs: 60_000,
      lineMinIntervalMs: 0,
      publicBaseUrl: "",
      localNoAuth: true,
    };

    const personalRuntimes = new Map<string, MockLineRuntime>();
    const accounts = new AccountManager(db, {
      dataDir,
      lineMinIntervalMs: 0,
      publicBaseUrl: config.publicBaseUrl,
      fetchImpl: mockFetch,
      createPersonalRuntime: (acct) => {
        const rt = new MockLineRuntime(db, dataDir);
        personalRuntimes.set(acct.id, rt);
        return rt;
      },
    });
    await accounts.init();

    const auth = new AuthService(config, db);
    const server = createAppServer({
      config,
      db,
      auth,
      line: accounts.getRuntime(),
      accounts,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("no port");
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. Default personal account exists
      const list1 = await (await fetch(`${baseUrl}/api/accounts`)).json() as {
        accounts: Array<Record<string, unknown>>;
      };
      assert.equal(list1.accounts.length, 1);
      assert.equal(list1.accounts[0].id, DEFAULT_ACCOUNT_ID);

      // 2. Add a second personal account & start its QR independently
      const addP = await fetch(`${baseUrl}/api/accounts/personal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: "น้องสาว" }),
      });
      assert.equal(addP.status, 201);
      const { account: personal2 } = await addP.json() as { account: { id: string } };
      assert.ok(personal2.id.startsWith("personal-"));

      const qrRes = await fetch(`${baseUrl}/api/accounts/${personal2.id}/qr/start`, { method: "POST" });
      assert.equal(qrRes.status, 200);
      assert.equal(personalRuntimes.get(personal2.id)?.qrStarts, 1);
      assert.equal(personalRuntimes.get(DEFAULT_ACCOUNT_ID)?.qrStarts, 0);

      // 3. Reject invalid OA token
      const badOa = await fetch(`${baseUrl}/api/accounts/oa`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelAccessToken: "bad-tok", channelSecret: "sec" }),
      });
      assert.equal(badOa.status, 400);

      // 4. Add valid LINE OA account — verify secrets are NEVER returned
      const channelSecret = "my-oa-secret-123";
      const addOa = await fetch(`${baseUrl}/api/accounts/oa`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channelAccessToken: "valid-oa-token",
          channelSecret,
        }),
      });
      assert.equal(addOa.status, 201);
      const { account: oaAcct } = await addOa.json() as {
        account: { id: string; kind: string; displayName: string; webhookPath: string };
      };
      assert.equal(oaAcct.kind, "oa");
      assert.equal(oaAcct.displayName, "My Shop OA");
      assert.equal(oaAcct.webhookPath, `/webhook/line-oa/${oaAcct.id}`);

      const listRaw = await (await fetch(`${baseUrl}/api/accounts`)).text();
      assert.equal(listRaw.includes("valid-oa-token"), false, "access token leaked in /api/accounts");
      assert.equal(listRaw.includes(channelSecret), false, "channel secret leaked in /api/accounts");

      // 5. OA Webhook rejects invalid HMAC signature with 401
      const textWebhookBody = JSON.stringify({
        events: [
          {
            type: "message",
            replyToken: "rt-fresh-1",
            timestamp: 1700000000000,
            source: { type: "user", userId: "U-cust-1" },
            message: { id: "oa-msg-1", type: "text", text: "สนใจสินค้าครับ" },
          },
        ],
      });
      const badSigRes = await fetch(`${baseUrl}${oaAcct.webhookPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Line-Signature": "invalid-signature",
        },
        body: textWebhookBody,
      });
      assert.equal(badSigRes.status, 401);

      // 6. OA Webhook accepts valid HMAC signature and ingests text + image
      const okSigRes = await fetch(`${baseUrl}${oaAcct.webhookPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Line-Signature": signLineBody(textWebhookBody, channelSecret),
        },
        body: textWebhookBody,
      });
      assert.equal(okSigRes.status, 200);

      const imgWebhookBody = JSON.stringify({
        events: [
          {
            type: "message",
            timestamp: 1700000005000,
            source: { type: "user", userId: "U-cust-1" },
            message: { id: "oa-img-2", type: "image" },
          },
        ],
      });
      const imgSigRes = await fetch(`${baseUrl}${oaAcct.webhookPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Line-Signature": signLineBody(imgWebhookBody, channelSecret),
        },
        body: imgWebhookBody,
      });
      assert.equal(imgSigRes.status, 200);

      // Verify OA chats are isolated from personal-default
      const oaChats = await (await fetch(`${baseUrl}/api/chats?accountId=${oaAcct.id}`)).json() as {
        chats: Array<{ id: string; name: string; unread: number }>;
      };
      assert.equal(oaChats.chats.length, 1);
      assert.equal(oaChats.chats[0].id, "U-cust-1");
      assert.equal(oaChats.chats[0].name, "ลูกค้า สมหญิง");
      assert.equal(oaChats.chats[0].unread, 2);

      const oaMsgs = await (
        await fetch(`${baseUrl}/api/chats/U-cust-1/messages?accountId=${oaAcct.id}`)
      ).json() as { messages: Array<{ id: string; contentType: string; text: string; mediaId: string | null }> };
      assert.equal(oaMsgs.messages.length, 2);
      assert.equal(oaMsgs.messages[0].text, "สนใจสินค้าครับ");
      assert.equal(oaMsgs.messages[1].contentType, "IMAGE");
      assert.ok(oaMsgs.messages[1].mediaId);

      // Downloaded OA image is servable via /api/media/:id
      const mediaRes = await fetch(
        `${baseUrl}/api/media/${encodeURIComponent(oaMsgs.messages[1].mediaId || "")}?accountId=${oaAcct.id}`,
      );
      assert.equal(mediaRes.status, 200);

      // 7. First outgoing reply uses free /message/reply with cached replyToken, second falls back to /message/push
      const send1 = await fetch(`${baseUrl}/api/chats/U-cust-1/messages?accountId=${oaAcct.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "สวัสดีครับ ยินดีให้บริการ" }),
      });
      assert.equal(send1.status, 200);
      assert.equal(sentApiCalls[0].url, "https://api.line.me/v2/bot/message/reply");

      const send2 = await fetch(`${baseUrl}/api/chats/U-cust-1/messages?accountId=${oaAcct.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "ส่งเพิ่มอีกข้อความครับ" }),
      });
      assert.equal(send2.status, 200);
      assert.equal(sentApiCalls[1].url, "https://api.line.me/v2/bot/message/push");

      // 8. Sending image from OA without PUBLIC_BASE_URL returns clear Thai error
      const form = new FormData();
      form.append("photo", new Blob([TINY_JPEG], { type: "image/jpeg" }), "test.jpg");
      const photoRes = await fetch(`${baseUrl}/api/chats/U-cust-1/photo?accountId=${oaAcct.id}`, {
        method: "POST",
        body: form,
      });
      assert.equal(photoRes.status, 400);
      const photoErr = await photoRes.json() as { error: string };
      assert.match(photoErr.error, /PUBLIC_BASE_URL/);

      // 9. Deleting an account cleans it up cleanly
      const delRes = await fetch(`${baseUrl}/api/accounts/${personal2.id}`, { method: "DELETE" });
      assert.equal(delRes.status, 200);
      const listAfter = await (await fetch(`${baseUrl}/api/accounts`)).json() as {
        accounts: Array<{ id: string }>;
      };
      assert.equal(listAfter.accounts.length, 2);
    } finally {
      await accounts.shutdown();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      db.close();
    }
  });
});
