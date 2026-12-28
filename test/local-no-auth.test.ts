import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { startTestApp } from "./helpers.ts";

describe("LOCAL_NO_AUTH local mode", () => {
  it("opens / and /api/* without a web password, but keeps /mcp Bearer auth", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      const home = await fetch(app.baseUrl + "/", { redirect: "manual" });
      assert.equal(home.status, 200);
      const html = await home.text();
      assert.match(html, /เข้าสู่ระบบ LINE/);
      assert.match(html, /แสดง QR Code เข้าสู่ระบบ LINE/);
      assert.match(html, /id="login-screen"/);
      assert.match(html, /id="chat-screen"/);
      assert.doesNotMatch(html, /MCP|mcp/);
      assert.doesNotMatch(html, /href="\/status"/);
      assert.doesNotMatch(html, /action="\/logout"/);

      const status = await fetch(app.baseUrl + "/api/status");
      assert.equal(status.status, 200);

      const chats = await fetch(app.baseUrl + "/api/chats");
      assert.equal(chats.status, 200);

      const login = await fetch(app.baseUrl + "/login", { redirect: "manual" });
      assert.equal(login.status, 302);
      assert.equal(login.headers.get("location"), "/");

      const mcp = await fetch(app.baseUrl + "/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      assert.equal(mcp.status, 401);
    } finally {
      await app.close();
    }
  });

  it("still requires the web password when LOCAL_NO_AUTH is off", async () => {
    const app = await startTestApp();
    try {
      const home = await fetch(app.baseUrl + "/", { redirect: "manual" });
      assert.equal(home.status, 302);
      assert.equal(home.headers.get("location"), "/login");
    } finally {
      await app.close();
    }
  });
});
