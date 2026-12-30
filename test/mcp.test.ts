import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { startTestApp } from "./helpers.ts";

async function mcp(appBase: string, token: string | null, body: unknown) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${appBase}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

describe("MCP bearer auth and tools", () => {
  it("rejects missing or wrong bearer tokens", async () => {
    const app = await startTestApp({ mcpReadOnly: false });
    try {
      const missing = await mcp(app.baseUrl, null, { jsonrpc: "2.0", id: 1, method: "tools/list" });
      assert.equal(missing.status, 401);
      const wrong = await mcp(app.baseUrl, "nope", { jsonrpc: "2.0", id: 1, method: "tools/list" });
      assert.equal(wrong.status, 401);
    } finally {
      await app.close();
    }
  });

  it("lists and calls LINE tools after initialize", async () => {
    const app = await startTestApp({ mcpReadOnly: false });
    try {
      app.line.completeLogin();
      const init = await mcp(app.baseUrl, app.mcpToken, {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "test", version: "1.0.0" },
        },
      });
      assert.equal(init.status, 200);
      const initJson = (await init.json()) as { result?: { serverInfo?: { name?: string } } };
      assert.equal(initJson.result?.serverInfo?.name, "line-web-mcp");

      const listed = await mcp(app.baseUrl, app.mcpToken, {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
      });
      assert.equal(listed.status, 200);
      const listedJson = (await listed.json()) as { result?: { tools?: Array<{ name: string }> } };
      const names = (listedJson.result?.tools || []).map((tool) => tool.name).sort();
      assert.deepEqual(names, [
        "download_media",
        "line_download_media",
        "line_get_media",
        "line_get_messages",
        "line_list_chats",
        "line_search_messages",
        "line_send_image",
        "line_send_text",
        "line_status",
      ]);

      const status = await mcp(app.baseUrl, app.mcpToken, {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "line_status", arguments: {} },
      });
      const statusJson = (await status.json()) as {
        result?: { content?: Array<{ text: string }> };
      };
      assert.match(statusJson.result?.content?.[0].text || "", /ANDROIDSECONDARY/);

      const send = await mcp(app.baseUrl, app.mcpToken, {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "line_send_text", arguments: { chat_id: "u-friend", text: "hello from mcp" } },
      });
      assert.equal(send.status, 200);
      assert.equal(app.line.sentTexts[0].text, "hello from mcp");
    } finally {
      await app.close();
    }
  });
});
