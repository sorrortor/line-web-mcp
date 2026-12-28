import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loginCookie, startTestApp } from "./helpers.ts";

describe("Web UI routes", () => {
  it("serves login, chat, and status pages", async () => {
    const app = await startTestApp();
    try {
      const login = await fetch(`${app.baseUrl}/login`);
      assert.equal(login.status, 200);
      const loginHtml = await login.text();
      assert.match(loginHtml, /password/);
      assert.match(loginHtml, /utf-8/);

      const cookie = await loginCookie(app);
      const home = await fetch(`${app.baseUrl}/`, { headers: { Cookie: cookie } });
      const homeHtml = await home.text();
      assert.equal(home.status, 200);
      assert.match(homeHtml, /accept="image\/\*"/);
      assert.match(homeHtml, /\/assets\/app.js/);
      assert.doesNotMatch(homeHtml, /<dialog/i);

      const status = await fetch(`${app.baseUrl}/status`, { headers: { Cookie: cookie } });
      assert.equal(status.status, 200);
      assert.match(await status.text(), /Start QR login/);

      const chats = await fetch(`${app.baseUrl}/api/chats`, { headers: { Cookie: cookie } });
      const chatJson = (await chats.json()) as { chats: Array<{ name: string }> };
      assert.equal(chatJson.chats[0].name, "สมชาย");

      const messages = await fetch(`${app.baseUrl}/api/chats/u-friend/messages`, {
        headers: { Cookie: cookie },
      });
      const messageJson = (await messages.json()) as { messages: Array<{ text: string }> };
      assert.equal(messageJson.messages[0].text, "สวัสดี");
    } finally {
      await app.close();
    }
  });

  it("starts QR login only when requested", async () => {
    const app = await startTestApp();
    try {
      const cookie = await loginCookie(app);
      assert.equal(app.line.qrStarts, 0);
      const started = await fetch(`${app.baseUrl}/api/line/login`, {
        method: "POST",
        headers: { Cookie: cookie },
      });
      assert.equal(started.status, 200);
      assert.equal(app.line.qrStarts, 1);
      const body = (await started.json()) as { state: string };
      assert.equal(body.state, "qr_pending");
    } finally {
      await app.close();
    }
  });
});
