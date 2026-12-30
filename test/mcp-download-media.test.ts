import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AccountManager } from "../src/accounts/manager.ts";
import { AuthService } from "../src/auth.ts";
import { hashPassword, type AppConfig } from "../src/config.ts";
import { ArchiveDb, DEFAULT_ACCOUNT_ID } from "../src/db.ts";
import { createAppServer } from "../src/http/app.ts";
import { MockLineRuntime } from "../src/line/mock.ts";
import { resolveDownloadOutputDir } from "../src/media/download.ts";

const TOKEN = "mcp-test-token-value";

const TEST_PASSWORD_HASH = hashPassword("pw");

describe("MCP download_media", () => {
  let dir: string;
  let home: string;
  let db: ArchiveDb;
  let line: MockLineRuntime;
  let accounts: AccountManager;
  let baseUrl: string;
  let close: () => Promise<void>;
  let oldHome: string | undefined;
  let oldDownloads: string | undefined;
  let otherAccount: string;

  async function start(options: { mcpEnabled?: boolean; localNoAuth?: boolean } = {}) {
    const dataDir = join(dir, "data");
    mkdirSync(dataDir, { recursive: true });
    const config: AppConfig = {
      host: "127.0.0.1",
      port: 0,
      dataDir,
      publicDir: join(process.cwd(), "public"),
      webPasswordHash: TEST_PASSWORD_HASH,
      mcpBearerToken: TOKEN,
      sessionSecret: "session-secret-for-tests",
      cookieSecure: false,
      trustProxy: false,
      loginMaxAttempts: 3,
      loginWindowMs: 60_000,
      lineMinIntervalMs: 0,
      publicBaseUrl: "",
      localNoAuth: options.localNoAuth ?? true,
      mcpReadOnly: true,
      mcpEnabled: options.mcpEnabled ?? true,
    };
    db = new ArchiveDb(dataDir);
    accounts = new AccountManager(db, {
      dataDir,
      lineMinIntervalMs: 0,
      createPersonalRuntime: () => new MockLineRuntime(db, dataDir),
    });
    await accounts.init();
    line = accounts.getRuntime() as MockLineRuntime;
    otherAccount = (await accounts.addPersonalAccount("Second")).id;
    const server = createAppServer({ config, db, auth: new AuthService(config, db), line, accounts });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    baseUrl = "http://127.0.0.1:" + address.port;
    close = async () => {
      const closed = new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      server.closeAllConnections();
      await closed;
      db.close();
    };
    seed("m-doc", "media-doc", "FILE", "report.pdf", "application/octet-stream", Buffer.from("%PDF-1.4 test"));
  }

  let seq = 0;
  function seed(id: string, mediaId: string, contentType: string, fileName: string | null, mime: string, bytes: Buffer, accountId = DEFAULT_ACCOUNT_ID) {
    const path = join(dir, "cache-" + ++seq);
    writeFileSync(path, bytes);
    db.upsertMessage({
      id, chatId: "c-download", fromId: "a", fromName: "A", isMine: false,
      contentType, text: "attachment " + id, createdAt: ++seq, mediaId, fileName,
    }, { incrementUnread: true }, accountId);
    db.saveMedia({ id: mediaId, messageId: id, mime, path, createdAt: 1 }, accountId);
  }

  async function rpc(method: string, params?: unknown) {
    const res = await fetch(baseUrl + "/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer " + TOKEN,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (!res.ok) return { status: res.status } as any;
    return await res.json() as any;
  }

  async function call(args: Record<string, unknown>, name = "download_media") {
    const response = await rpc("tools/call", { name, arguments: args });
    const result = response.result;
    const failed = Boolean(response.error || result?.isError);
    const text = result?.content?.[0]?.text || response.error?.message || "";
    return { failed, text, data: failed ? null : JSON.parse(text) };
  }

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "lwm-mcp-download-"));
    home = join(dir, "home");
    mkdirSync(home);
    oldHome = process.env.HOME;
    oldDownloads = process.env.DOWNLOADS_DIR;
    process.env.HOME = home;
    delete process.env.DOWNLOADS_DIR;
    close = async () => {};
  });

  afterEach(async () => {
    await close();
    if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome;
    if (oldDownloads === undefined) delete process.env.DOWNLOADS_DIR; else process.env.DOWNLOADS_DIR = oldDownloads;
    rmSync(dir, { recursive: true, force: true });
  });

  it("downloads by mediaId to ~/Downloads by default", async () => {
    await start();
    const r = await call({ mediaId: "media-doc" });
    assert.equal(r.failed, false, r.text);
    assert.deepEqual(r.data, {
      ok: true,
      savedPath: join(realpathSync(home), "Downloads", "report.pdf"),
      fileName: "report.pdf",
      mimeType: "application/pdf",
      bytes: Buffer.byteLength("%PDF-1.4 test"),
      mediaId: "media-doc",
      messageId: "m-doc",
      accountId: DEFAULT_ACCOUNT_ID,
    });
    assert.equal(readFileSync(r.data.savedPath, "utf8"), "%PDF-1.4 test");
  });

  it("downloads by messageId with the alias and respects accountId", async () => {
    await start();
    seed("other-msg", "other-media", "IMAGE", null, "image/png", Buffer.from("other"), otherAccount);
    seed("m-doc", "second-doc", "FILE", "second.txt", "text/plain", Buffer.from("second"), otherAccount);
    const r = await call({ messageId: "m-doc", outputDir: "~/nested/files" }, "line_download_media");
    assert.equal(r.failed, false, r.text);
    assert.equal(r.data.mediaId, "media-doc");
    assert.equal(r.data.savedPath, join(realpathSync(home), "nested", "files", "report.pdf"));

    const other = await call({ messageId: "m-doc", accountId: otherAccount, outputDir: "~", filename: "renamed.txt" });
    assert.equal(other.failed, false, other.text);
    assert.equal(other.data.accountId, otherAccount);
    assert.equal(other.data.fileName, "renamed.txt");
    assert.equal(readFileSync(other.data.savedPath, "utf8"), "second");

    assert.equal((await call({ mediaId: "other-media" })).failed, true);
    assert.equal((await call({ messageId: "other-msg", accountId: otherAccount })).failed, false);
    assert.equal((await call({ messageId: "m-doc", accountId: "unknown-account" })).failed, true);
    assert.equal((await call({ messageId: "m-doc", mediaId: "other-media" })).failed, true);
  });

  it("supports documents, images, video and audio and infers extensions", async () => {
    await start();
    const samples: Array<[string, string | null, string, Buffer, string]> = [
      ["IMAGE", null, "image/png", Buffer.from("png"), ".png"],
      ["VIDEO", null, "video/mp4", Buffer.from("video"), ".mp4"],
      ["AUDIO", null, "audio/mp4", Buffer.from("voice"), ".m4a"],
      ["IMAGE", null, "application/octet-stream", Buffer.from([0xff, 0xd8, 0xff, 0xe0]), ".jpg"],
      ["FILE", "document.docx", "application/octet-stream", Buffer.from("docx"), "document.docx"],
      ["FILE", "archive.zip", "application/zip", Buffer.from("zip"), "archive.zip"],
    ];
    const out = join(dir, "out");
    for (let i = 0; i < samples.length; i++) {
      const [type, name, mime, bytes, expected] = samples[i];
      seed("sample-" + i, "sample-media-" + i, type, name, mime, bytes);
      const r = await call({ messageId: "sample-" + i, outputDir: out });
      assert.equal(r.failed, false, r.text);
      assert.ok(r.data.fileName.endsWith(expected), r.data.fileName);
      assert.deepEqual(readFileSync(r.data.savedPath), bytes);
      assert.equal(r.data.bytes, bytes.length);
    }
  });

  it("fetches uncached media through the existing media pipeline", async () => {
    await start();
    db.upsertMessage({
      id: "uncached", chatId: "c-download", fromId: "a", fromName: "A", isMine: false,
      contentType: "IMAGE", text: "", createdAt: 100, mediaId: "uncached",
    });
    const calls: string[] = [];
    line.ensureMedia = async (id: string) => {
      calls.push(id);
      const path = join(dir, "fetched.gif");
      writeFileSync(path, "GIF89a");
      db.saveMedia({ id, messageId: id, mime: "image/gif", path, createdAt: 1 });
      return { mediaId: id, mime: "image/gif", path };
    };
    const r = await call({ messageId: "uncached" });
    assert.equal(r.failed, false, r.text);
    assert.deepEqual(calls, ["uncached"]);
    assert.equal(r.data.fileName, "LINE_uncached.gif");
  });

  it("never overwrites existing files, including concurrent downloads and symlinks", async () => {
    await start();
    const out = join(dir, "collisions");
    mkdirSync(out);
    writeFileSync(join(out, "report.pdf"), "existing");
    const victim = join(dir, "victim.txt");
    symlinkSync(victim, join(out, "report (1).pdf"));
    const results = await Promise.all([
      call({ mediaId: "media-doc", outputDir: out }),
      call({ messageId: "m-doc", outputDir: out }, "line_download_media"),
    ]);
    for (const r of results) assert.equal(r.failed, false, r.text);
    assert.deepEqual(results.map((r) => r.data.fileName).sort(), ["report (2).pdf", "report (3).pdf"]);
    assert.equal(readFileSync(join(out, "report.pdf"), "utf8"), "existing");
    assert.equal(existsSync(victim), false);
  });

  it("sanitizes filenames and rejects unsafe output directories", async () => {
    await start();
    const out = join(dir, "safe");
    seed("evil", "evil-media", "FILE", "../../outside.txt", "application/octet-stream", Buffer.from("x"));
    const a = await call({ messageId: "evil", outputDir: out });
    assert.equal(a.failed, false, a.text);
    assert.equal(a.data.fileName, "outside.txt");
    assert.equal(dirname(a.data.savedPath), realpathSync(out));

    const b = await call({ mediaId: "media-doc", outputDir: out, filename: "..\\..\\escape.pdf" }, "line_download_media");
    assert.equal(b.failed, false, b.text);
    assert.equal(b.data.fileName, "escape.pdf");

    const c = await call({ mediaId: "media-doc", outputDir: out, filename: ".." });
    assert.equal(c.failed, false, c.text);
    assert.equal(dirname(c.data.savedPath), realpathSync(out));

    symlinkSync("/etc", join(dir, "etc-link"));
    mkdirSync(join(home, ".ssh"));
    symlinkSync(join(home, ".ssh"), join(home, "hidden-link"));
    for (const outputDir of [
      "~/Downloads/../../escape", "..", "relative", "/", "/etc", "~someone/Downloads",
      "~/.ssh", "~/Library/LaunchAgents", join(dir, "etc-link"), "~/hidden-link", "~/bad\u0000dir",
    ]) {
      const r = await call({ mediaId: "media-doc", outputDir });
      assert.equal(r.failed, true, outputDir);
    }
    assert.deepEqual(readdirSync(join(home, ".ssh")), []);
    assert.equal(resolveDownloadOutputDir("~"), realpathSync(home));
  });

  it("returns errors for missing, non-media and unsent messages", async () => {
    await start();
    db.upsertMessage({
      id: "plain", chatId: "c-download", fromId: "a", fromName: "A", isMine: false,
      contentType: "NONE", text: "hello", createdAt: 100, mediaId: null,
    });
    for (const args of [{}, { mediaId: "missing" }, { messageId: "missing" }, { messageId: "plain" }]) {
      assert.equal((await call(args)).failed, true, JSON.stringify(args));
    }
    db.markMessageUnsent("m-doc");
    assert.equal((await call({ messageId: "m-doc" })).failed, true);
    assert.equal((await call({ mediaId: "media-doc" })).failed, true);
  });

  it("exposes attachment metadata and preserves the read-only policy", async () => {
    await start();
    const listed = await rpc("tools/list", {});
    const names: string[] = listed.result.tools.map((t: { name: string }) => t.name);
    assert.ok(names.includes("download_media"));
    assert.ok(names.includes("line_download_media"));
    assert.equal(names.some((n) => /send|unsend|react|pin|delete|forward/.test(n)), false);

    for (const name of ["get_messages", "line_get_messages"]) {
      const r = await call({ chat_id: "c-download" }, name);
      assert.equal(r.failed, false, r.text);
      const msg = r.data.messages.find((m: any) => m.id === "m-doc");
      assert.equal(msg.mediaId, "media-doc");
      assert.equal(msg.contentType, "FILE");
      assert.equal(msg.fileName, "report.pdf");
    }
    for (const name of ["search_messages", "line_search_messages"]) {
      const r = await call({ query: "report.pdf" }, name);
      assert.equal(r.failed, false, r.text);
      assert.equal(r.data.results[0].mediaId, "media-doc");
      assert.equal(r.data.results[0].contentType, "FILE");
      assert.equal(r.data.results[0].fileName, "report.pdf");
    }

    const before = db.getChat("c-download")?.unread;
    assert.ok((before || 0) > 0);
    assert.equal((await call({ messageId: "m-doc" })).failed, false);
    assert.equal(db.getChat("c-download")?.unread, before);
    assert.deepEqual(line.sentTexts, []);
    assert.deepEqual(line.sentImages, []);
    assert.deepEqual(line.sentFiles, []);
    assert.deepEqual(line.readMarks, []);
    assert.equal((await call({ chat_id: "c-download", text: "no" }, "line_send_text")).failed, true);

    const browser = await fetch(baseUrl + "/api/mcp/download-media?mediaId=media-doc");
    assert.equal(browser.status, 403);
    const cross = await fetch(baseUrl + "/api/mcp/download-media?mediaId=media-doc", {
      headers: { "x-line-mcp-download": "1", origin: "https://example.com" },
    });
    assert.equal(cross.status, 403);
  });

  it("works over authenticated HTTP MCP when web login is enabled", async () => {
    await start({ localNoAuth: false });
    const r = await call({ messageId: "m-doc" });
    assert.equal(r.failed, false, r.text);
    const unauth = await fetch(baseUrl + "/api/mcp/download-media?mediaId=media-doc", {
      headers: { "x-line-mcp-download": "1" },
    });
    assert.equal(unauth.status, 401);
  });

  it("does not expose downloads when MCP is disabled", async () => {
    await start({ mcpEnabled: false });
    assert.equal((await rpc("tools/list", {})).status, 404);
    const res = await fetch(baseUrl + "/api/mcp/download-media?mediaId=media-doc", {
      headers: { "x-line-mcp-download": "1" },
    });
    assert.equal(res.status, 404);
  });

  it("downloads over stdio with both tool names", async () => {
    await start();
    const child = spawn(process.execPath, ["--import", "tsx", "src/mcp/stdio.ts"], {
      cwd: process.cwd(),
      env: { ...process.env, HOME: home, LINE_CHAT_URL: baseUrl, MCP_ENABLED: "true" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let buf = "";
    let id = 0;
    const pending = new Map<number, (v: any) => void>();
    child.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const text = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!text) continue;
        const msg = JSON.parse(text);
        pending.get(msg.id)?.(msg);
      }
    });
    const request = (method: string, params?: unknown) => new Promise<any>((resolve, reject) => {
      const current = ++id;
      const timer = setTimeout(() => reject(new Error("timeout " + method)), 15000);
      pending.set(current, (v) => { clearTimeout(timer); resolve(v); });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: current, method, params }) + "\n");
    });
    try {
      await request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
      const listed = await request("tools/list", {});
      const names = listed.result.tools.map((t: any) => t.name);
      assert.ok(names.includes("download_media"));
      assert.ok(names.includes("line_download_media"));
      const first = await request("tools/call", { name: "download_media", arguments: { mediaId: "media-doc" } });
      assert.equal(Boolean(first.result.isError), false, first.result.content[0].text);
      assert.equal(JSON.parse(first.result.content[0].text).fileName, "report.pdf");
      const second = await request("tools/call", { name: "line_download_media", arguments: { messageId: "m-doc" } });
      assert.equal(Boolean(second.result.isError), false, second.result.content[0].text);
      assert.equal(JSON.parse(second.result.content[0].text).fileName, "report (1).pdf");
    } finally {
      child.kill();
    }
  });
});
