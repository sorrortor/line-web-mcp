import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { AuthService } from "../src/auth.ts";
import { hashPassword, type AppConfig } from "../src/config.ts";
import { ArchiveDb } from "../src/db.ts";
import { createAppServer } from "../src/http/app.ts";
import { MockLineRuntime } from "../src/line/mock.ts";

async function start(downloadsDir: string, reveal: (args: string[]) => Promise<void>) {
  const dataDir = mkdtempSync(join(tmpdir(), "lwm-dl-"));
  const config: AppConfig = {
    host: "127.0.0.1",
    port: 0,
    dataDir,
    publicDir: join(process.cwd(), "public"),
    webPasswordHash: hashPassword("pw"),
    mcpBearerToken: "mcp-test-token-value",
    sessionSecret: "session-secret-for-tests",
    cookieSecure: false,
    trustProxy: false,
    loginMaxAttempts: 3,
    loginWindowMs: 60_000,
    lineMinIntervalMs: 0,
    publicBaseUrl: "",
    localNoAuth: true,
    mcpEnabled: true,
    mcpReadOnly: true,
  };
  const db = new ArchiveDb(dataDir);
  const line = new MockLineRuntime(db, dataDir);
  line.state = "ready";
  const server = createAppServer({ config, db, auth: new AuthService(config, db), line, downloadsDir, revealInFinder: reveal });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    db,
    dataDir,
    close: async () => {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      db.close();
    },
  };
}

function seedPhoto(db: ArchiveDb, dir: string, id: string, fileName: string | null, contentType = "IMAGE") {
  const file = join(dir, id + ".bin");
  writeFileSync(file, Buffer.from("photo-" + id));
  db.upsertChat({ id: "c-dl", name: "DL", kind: "user", lastMessageAt: 1, lastPreview: "", unread: 0, updatedAt: 1 });
  db.upsertMessage({
    id,
    chatId: "c-dl",
    fromId: "a",
    fromName: "A",
    isMine: false,
    contentType,
    text: "",
    createdAt: 1,
    mediaId: id,
    fileName,
  });
  db.saveMedia({ id, messageId: id, mime: "image/jpeg", path: file, createdAt: 1 });
}

describe("Download to Downloads and reveal in Finder", () => {
  it("saves locally, avoids collisions, reuses the same message, and falls back when deleted", async () => {
    const downloads = mkdtempSync(join(tmpdir(), "lwm-downloads-"));
    const calls: string[][] = [];
    const app = await start(downloads, async (args) => {
      calls.push(args);
    });
    try {
      seedPhoto(app.db, app.dataDir, "1001", "photo.jpg");
      seedPhoto(app.db, app.dataDir, "1002", "photo.jpg");
      writeFileSync(join(downloads, "photo.jpg"), "existing");

      let res = await fetch(`${app.baseUrl}/api/media/1001/save-local`, { method: "POST", body: "{}" });
      assert.equal(res.status, 200);
      const first = (await res.json()) as { ok: boolean; savedPath: string; fileName: string };
      assert.equal(first.ok, true);
      assert.equal(first.fileName, "photo (1).jpg");
      assert.equal(readFileSync(first.savedPath, "utf8"), "photo-1001");

      res = await fetch(`${app.baseUrl}/api/media/1001/save-local`, { method: "POST", body: "{}" });
      const again = (await res.json()) as { savedPath: string };
      assert.equal(again.savedPath, first.savedPath);

      res = await fetch(`${app.baseUrl}/api/media/1002/save-local`, { method: "POST", body: "{}" });
      const second = (await res.json()) as { fileName: string };
      assert.equal(second.fileName, "photo (2).jpg");

      let msgs = (await (await fetch(`${app.baseUrl}/api/chats/c-dl/messages`)).json()) as {
        messages: Array<{ id: string; downloaded?: boolean }>;
      };
      assert.equal(msgs.messages.find((m) => m.id === "1001")?.downloaded, true);

      unlinkSync(first.savedPath);
      msgs = (await (await fetch(`${app.baseUrl}/api/chats/c-dl/messages`)).json()) as {
        messages: Array<{ id: string; downloaded?: boolean }>;
      };
      assert.equal(msgs.messages.find((m) => m.id === "1001")?.downloaded, false);
    } finally {
      await app.close();
    }
  });

  it("reveals the saved file with open -R and rejects paths outside Downloads", async () => {
    const downloads = mkdtempSync(join(tmpdir(), "lwm-downloads-"));
    const calls: string[][] = [];
    const app = await start(downloads, async (args) => {
      calls.push(args);
    });
    try {
      seedPhoto(app.db, app.dataDir, "2001", null);
      const saved = (await (await fetch(`${app.baseUrl}/api/media/2001/save-local`, { method: "POST", body: "{}" })).json()) as {
        savedPath: string;
        fileName: string;
      };
      assert.match(saved.fileName, /^LINE_/);
      let res = await fetch(`${app.baseUrl}/api/media/2001/open-folder`, { method: "POST", body: "{}" });
      assert.equal(res.status, 200);
      assert.deepEqual(calls[0], ["-R", saved.savedPath]);

      const outside = join(app.dataDir, "outside.jpg");
      writeFileSync(outside, "x");
      app.db.setLocalDownload("2001", outside);
      res = await fetch(`${app.baseUrl}/api/media/2001/open-folder`, { method: "POST", body: "{}" });
      assert.equal(res.status, 403);
      assert.equal(calls.length, 1);
    } finally {
      await app.close();
    }
  });

  it("frontend stacks reply quotes and uses open-folder", () => {
    const app = readFileSync(join(process.cwd(), "public/app.js"), "utf8");
    const css = readFileSync(join(process.cwd(), "public/styles.css"), "utf8");
    assert.match(app, /bubble-stack/);
    assert.match(app, /เปิดโฟลเดอร์/);
    assert.match(app, /save-local/);
    assert.match(css, /\.bubble-stack/);
  });
});
