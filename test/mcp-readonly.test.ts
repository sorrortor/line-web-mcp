import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { startTestApp } from "./helpers.ts";

async function mcp(appBase: string, token: string, body: unknown) {
  return fetch(`${appBase}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
}

describe("Read-only MCP", () => {
  it("HTTP /mcp lists only read-only tools by default", async () => {
    const app = await startTestApp();
    try {
      const listed = await mcp(app.baseUrl, app.mcpToken, { jsonrpc: "2.0", id: 1, method: "tools/list" });
      assert.equal(listed.status, 200);
      const json = (await listed.json()) as { result?: { tools?: Array<{ name: string }> } };
      const names = (json.result?.tools || []).map((t) => t.name);
      for (const n of ["list_chats", "get_messages", "search_messages", "list_chat_members", "get_chat_notes", "get_chat_albums", "get_status", "list_accounts"]) {
        assert.ok(names.includes(n), n);
      }
      assert.equal(names.some((n) => /send|unsend|react|pin|delete|forward/.test(n)), false);
    } finally {
      await app.close();
    }
  });

  it("MCP_ENABLED=false hides /mcp", async () => {
    const app = await startTestApp({ mcpEnabled: false });
    try {
      const res = await mcp(app.baseUrl, app.mcpToken, { jsonrpc: "2.0", id: 1, method: "tools/list" });
      assert.equal(res.status, 404);
    } finally {
      await app.close();
    }
  });

  it("stdio initialize, tools/list, list_chats and search_messages", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      app.db.upsertChat({ id: "c-mcp", name: "MCP Room", kind: "user", lastMessageAt: 1, lastPreview: "", unread: 0, updatedAt: 1 });
      app.db.upsertMessage({ id: "901", chatId: "c-mcp", fromId: "a", fromName: "A", isMine: false, contentType: "NONE", text: "mcp needle", createdAt: 1, mediaId: null });
      const child = spawn(process.execPath, ["--import", "tsx", "src/mcp/stdio.ts"], {
        cwd: process.cwd(),
        env: { ...process.env, LINE_CHAT_URL: app.baseUrl, ESBUILD_BINARY_PATH: process.env.ESBUILD_BINARY_PATH || "" },
        stdio: ["pipe", "pipe", "pipe"],
      });
      let buf = "";
      const pending = new Map<number, (v: any) => void>();
      child.stdout.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        let idx;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          const msg = JSON.parse(line);
          const done = pending.get(msg.id);
          if (done) {
            pending.delete(msg.id);
            done(msg);
          }
        }
      });
      const call = (id: number, method: string, params?: unknown) =>
        new Promise<any>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("timeout " + method)), 15000);
          pending.set(id, (v) => {
            clearTimeout(timer);
            resolve(v);
          });
          child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
        });
      try {
        const init = await call(1, "initialize", {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "test", version: "1" },
        });
        assert.equal(init.result.serverInfo.name, "line-chat-readonly");
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
        const listed = await call(2, "tools/list", {});
        const names = listed.result.tools.map((t: { name: string }) => t.name);
        assert.ok(names.includes("list_chats"));
        assert.ok(names.includes("search_messages"));
        assert.equal(names.includes("line_send_text"), false);
        const chats = await call(3, "tools/call", { name: "list_chats", arguments: {} });
        assert.match(chats.result.content[0].text, /MCP Room/);
        const found = await call(4, "tools/call", { name: "search_messages", arguments: { query: "needle" } });
        assert.match(found.result.content[0].text, /mcp needle/);
      } finally {
        child.kill();
      }
    } finally {
      await app.close();
    }
  });
});
