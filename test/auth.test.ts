import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { startTestApp } from "./helpers.ts";

describe("web auth and rate limiting", () => {
  it("rejects anonymous chat access and accepts a valid password", async () => {
    const app = await startTestApp();
    try {
      const denied = await fetch(`${app.baseUrl}/api/chats`);
      assert.equal(denied.status, 401);

      const bad = await fetch(`${app.baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "password=wrong",
        redirect: "manual",
      });
      assert.equal(bad.status, 401);

      const ok = await fetch(`${app.baseUrl}/login`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `password=${encodeURIComponent(app.password)}`,
        redirect: "manual",
      });
      assert.equal(ok.status, 302);
      const cookie = ok.headers.get("set-cookie") || "";
      assert.match(cookie, /HttpOnly/i);
      assert.match(cookie, /lwm_session=/);

      const chats = await fetch(`${app.baseUrl}/api/chats`, { headers: { Cookie: cookie.split(";")[0] } });
      assert.equal(chats.status, 200);
    } finally {
      await app.close();
    }
  });

  it("rate limits repeated failed logins", async () => {
    const app = await startTestApp();
    try {
      let last = 0;
      for (let i = 0; i < 4; i++) {
        const res = await fetch(`${app.baseUrl}/login`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: "password=wrong",
          redirect: "manual",
        });
        last = res.status;
      }
      assert.equal(last, 429);
    } finally {
      await app.close();
    }
  });
});
