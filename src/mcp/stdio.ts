import "./../node18-globals.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createReadOnlyMcpServer } from "./readonly.js";

// Read-only stdio MCP entrypoint. stdout is reserved for JSON-RPC.
const port = process.env.PORT || "3000";
const baseUrl = process.env.LINE_CHAT_URL || `http://127.0.0.1:${port}`;

async function main(): Promise<void> {
  if (String(process.env.MCP_ENABLED || "true").toLowerCase() === "false") {
    process.stderr.write("MCP is disabled (MCP_ENABLED=false)\n");
    process.exit(1);
  }
  const server = createReadOnlyMcpServer({ baseUrl });
  await server.connect(new StdioServerTransport());
}

main().catch((error) => {
  process.stderr.write(`mcp-stdio failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
