import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { AccountManager } from "../src/accounts/manager.ts";
import { AuthService } from "../src/auth.ts";
import { hashPassword, type AppConfig } from "../src/config.ts";
import { ArchiveDb, DEFAULT_ACCOUNT_ID } from "../src/db.ts";
import { createAppServer } from "../src/http/app.ts";
import { MockLineRuntime } from "../src/line/mock.ts";
import { describeEmailLoginError } from "../src/line/session.ts";

async function startMulti() {
  const dataDir = mkdtempSync(join(tmpdir(), "lwm-email-"));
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
  const runtimes = new Map<string, MockLineRuntime>();
  const accounts = new AccountManager(db, {
    dataDir,
    lineMinIntervalMs: 0,
    publicBaseUrl: "",
    createPersonalRuntime: (acct) => {
      const rt = new MockLineRuntime(db, dataDir);
      runtimes.set(acct.id, rt);
      return rt;
    },
  });
  await accounts.init();
  const auth = new AuthService(config, db);
  const server = createAppServer({ config, db, auth, line: accounts.getRuntime(), accounts });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    db,
    dataDir,
    runtimes,
    close: async () => {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      db.close();
    },
  };
}

function filesContain(dir: string, needle: string): boolean {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (filesContain(p, needle)) return true;
    } else if (readFileSync(p).includes(needle)) {
      return true;
    }
  }
  return false;
}

describe("Email login and cancel pending account", () => {
  it("maps LINE email login errors without echoing secrets", () => {
    assert.match(describeEmailLoginError(new Error("invalid password")), /รหัสผ่าน/);
    assert.match(describeEmailLoginError(new Error("too many requests")), /บ่อยเกินไป/);
  });

  it("validates email login, exposes PIN, and never stores the password", async () => {
    const app = await startMulti();
    try {
      const secret = "NeverStoreThisPassword!";
      let res = await fetch(`${app.baseUrl}/api/accounts/${DEFAULT_ACCOUNT_ID}/login/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "not-an-email", password: secret }),
      });
      assert.equal(res.status, 400);

      const added = await fetch(`${app.baseUrl}/api/accounts/personal`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      assert.equal(added.status, 201);
      const created = (await added.json()) as { account: { id: string } };
      const id = created.account.id;

      res = await fetch(`${app.baseUrl}/api/accounts/${id}/login/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "user@example.com", password: secret }),
      });
      assert.equal(res.status, 200);
      const status = (await res.json()) as { state: string; pin: string | null; loginMethod?: string };
      assert.equal(status.state, "pin_pending");
      assert.equal(status.pin, "123456");
      assert.equal(status.loginMethod, "email");
      assert.deepEqual(app.runtimes.get(id)?.emailLogins, ["user@example.com"]);
      assert.equal(JSON.stringify(status).includes(secret), false);
      assert.equal(filesContain(app.dataDir, secret), false);

      res = await fetch(`${app.baseUrl}/api/line/login/email?accountId=${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "", password: "" }),
      });
      assert.equal(res.status, 400);
    } finally {
      await app.close();
    }
  });

  it("cancels a pending account slot and keeps the logged-in account", async () => {
    const app = await startMulti();
    try {
      const def = app.runtimes.get(DEFAULT_ACCOUNT_ID);
      if (def) def.state = "ready";
      app.db.updateAccountProfile(DEFAULT_ACCOUNT_ID, { displayName: "Owner", lineMid: "u-keep" });
      app.db.upsertChat({ id: "c-keep", name: "Keep", kind: "user", lastMessageAt: 1, lastPreview: "", unread: 0, updatedAt: 1 });

      const added = await fetch(`${app.baseUrl}/api/accounts/personal`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      const id = ((await added.json()) as { account: { id: string } }).account.id;
      await fetch(`${app.baseUrl}/api/accounts/${id}/qr/start`, { method: "POST" });

      const cancel = await fetch(`${app.baseUrl}/api/accounts/${id}/login/cancel`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      assert.equal(cancel.status, 200);
      const body = (await cancel.json()) as { deleted: boolean; switchTo: string; accounts: Array<{ id: string }> };
      assert.equal(body.deleted, true);
      assert.equal(body.switchTo, DEFAULT_ACCOUNT_ID);
      assert.equal(body.accounts.some((a) => a.id === id), false);
      assert.equal(body.accounts.some((a) => a.id === DEFAULT_ACCOUNT_ID), true);
      assert.equal(app.db.getAccount(id), null);
      assert.equal(app.db.getChat("c-keep")?.name, "Keep");
      assert.ok(app.db.listChats("", DEFAULT_ACCOUNT_ID).some((c) => c.id === "c-keep"));
    } finally {
      await app.close();
    }
  });

  it("frontend has email tab and cancel button", () => {
    const html = readFileSync(join(process.cwd(), "src/http/html.ts"), "utf8");
    const app = readFileSync(join(process.cwd(), "public/app.js"), "utf8");
    assert.match(html, /เข้าสู่ระบบด้วยอีเมล/);
    assert.match(html, /id="login-cancel"/);
    assert.match(app, /login\/cancel/);
    assert.match(app, /data-cancel-account/);
  });
});
