import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { DownloadMediaInput } from "../media/download.js";
import { registerDownloadTools, withAttachmentMetadata } from "./download-tool.js";

/**
 * Read-only MCP tools for AI clients. Every tool only issues HTTP GET requests
 * to the local LINE Chat server, and never passes markRead=1, so reading never
 * changes unread state, never sends, and never mutates LINE.
 */
export interface ReadOnlyMcpOptions {
  baseUrl: string;
  /** Direct local download handler used by the authenticated HTTP MCP server. */
  downloadMedia?: (input: DownloadMediaInput) => Promise<unknown>;
}

function jsonResult(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function errorResult(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

async function getJson(baseUrl: string, path: string, accountId?: string): Promise<unknown> {
  const url = new URL(path, baseUrl);
  if (accountId) url.searchParams.set("accountId", accountId);
  let res: Response;
  try {
    res = await fetch(url, { method: "GET", headers: { accept: "application/json" } });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`LINE Chat server is not reachable at ${baseUrl} (${detail}). Start it first.`);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const msg = data && typeof data === "object" && "error" in data ? String((data as { error: unknown }).error) : text;
    throw new Error(`HTTP ${res.status}: ${msg}`);
  }
  return data;
}

const accountParam = z.string().optional().describe("Optional account id (see list_accounts). Defaults to the active personal account.");

export function createReadOnlyMcpServer(options: ReadOnlyMcpOptions): McpServer {
  const base = options.baseUrl.replace(/\/+$/, "");
  const server = new McpServer({ name: "line-chat-readonly", version: "1.0.0" });
  const wrap =
    (fn: () => Promise<unknown>) =>
    async () => {
      try {
        return jsonResult(await fn());
      } catch (error) {
        return errorResult(error instanceof Error ? error.message : String(error));
      }
    };

  const status = wrap(() => getJson(base, "/api/status"));
  server.registerTool("get_status", { description: "Read-only: LINE session status (login state, display name)." }, status);
  server.registerTool("line_status", { description: "Read-only alias of get_status." }, status);

  const accounts = wrap(() => getJson(base, "/api/accounts"));
  server.registerTool("list_accounts", { description: "Read-only: list configured LINE accounts." }, accounts);

  const listChats = async ({ query, limit, account_id }: { query?: string; limit?: number; account_id?: string }) => {
    try {
      const data = (await getJson(base, `/api/chats?q=${encodeURIComponent(query || "")}`, account_id)) as { chats?: unknown[] };
      const chats = Array.isArray(data.chats) ? data.chats.slice(0, limit || 100) : [];
      return jsonResult({ chats });
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error));
    }
  };
  const chatListSchema = {
    query: z.string().optional().describe("Optional chat name / preview filter"),
    limit: z.number().int().min(1).max(500).optional(),
    account_id: accountParam,
  };
  server.registerTool(
    "list_chats",
    { description: "Read-only: list chats with unread counts, pin state and last preview.", inputSchema: chatListSchema },
    listChats,
  );
  server.registerTool(
    "line_list_chats",
    { description: "Read-only alias of list_chats.", inputSchema: chatListSchema },
    listChats,
  );

  const getMessages = async ({
    chat_id,
    before,
    account_id,
  }: {
    chat_id: string;
    before?: number;
    account_id?: string;
  }) => {
    try {
      const q = before ? `?before=${encodeURIComponent(String(before))}` : "";
      const data = await getJson(base, `/api/chats/${encodeURIComponent(chat_id)}/messages${q}`, account_id);
      return jsonResult(withAttachmentMetadata(data, "messages"));
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error));
    }
  };
  const messagesSchema = {
    chat_id: z.string().min(1),
    before: z.number().optional().describe("Unix ms timestamp; return older messages"),
    account_id: accountParam,
  };
  server.registerTool(
    "get_messages",
    {
      description:
        "Read-only: read messages of one chat, including replies (replyTo), reactions, read receipts (readCount), stickers, mentions and unsent flags. Does not mark the chat as read.",
      inputSchema: messagesSchema,
    },
    getMessages,
  );
  server.registerTool(
    "line_get_messages",
    { description: "Read-only alias of get_messages.", inputSchema: messagesSchema },
    getMessages,
  );

  const search = async ({
    query,
    chat_id,
    account_id,
  }: {
    query: string;
    chat_id?: string;
    account_id?: string;
  }) => {
    try {
      let path = `/api/search?q=${encodeURIComponent(query)}`;
      if (chat_id) path += `&chatId=${encodeURIComponent(chat_id)}`;
      return jsonResult(withAttachmentMetadata(await getJson(base, path, account_id), "results"));
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error));
    }
  };
  const searchSchema = {
    query: z.string().min(1),
    chat_id: z.string().optional(),
    account_id: accountParam,
  };
  server.registerTool(
    "search_messages",
    { description: "Read-only: search stored messages (text or file name), newest first, up to 50.", inputSchema: searchSchema },
    search,
  );
  server.registerTool(
    "line_search_messages",
    { description: "Read-only alias of search_messages.", inputSchema: searchSchema },
    search,
  );

  const chatOnly = async (suffix: string, chat_id: string, account_id?: string) => {
    try {
      return jsonResult(await getJson(base, `/api/chats/${encodeURIComponent(chat_id)}/${suffix}`, account_id));
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error));
    }
  };
  const chatSchema = { chat_id: z.string().min(1), account_id: accountParam };
  server.registerTool(
    "list_chat_members",
    { description: "Read-only: list members of a group or room chat.", inputSchema: chatSchema },
    ({ chat_id, account_id }) => chatOnly("members", chat_id, account_id),
  );
  server.registerTool(
    "get_chat_notes",
    { description: "Read-only: list notes posted in a chat.", inputSchema: chatSchema },
    ({ chat_id, account_id }) => chatOnly("notes", chat_id, account_id),
  );
  server.registerTool(
    "get_chat_albums",
    { description: "Read-only: list photo albums of a chat.", inputSchema: chatSchema },
    ({ chat_id, account_id }) => chatOnly("albums", chat_id, account_id),
  );
  server.registerTool(
    "get_album_photos",
    {
      description: "Read-only: list photos in one album of a chat.",
      inputSchema: { chat_id: z.string().min(1), album_id: z.string().min(1), account_id: accountParam },
    },
    async ({ chat_id, album_id, account_id }) => chatOnly(`albums/${encodeURIComponent(album_id)}`, chat_id, account_id),
  );

  registerDownloadTools(server, { baseUrl: base, downloadMedia: options.downloadMedia });

  return server;
}

export const READ_ONLY_TOOL_NAMES = [
  "get_status",
  "line_status",
  "list_accounts",
  "list_chats",
  "line_list_chats",
  "get_messages",
  "line_get_messages",
  "search_messages",
  "line_search_messages",
  "list_chat_members",
  "get_chat_notes",
  "get_chat_albums",
  "get_album_photos",
  "download_media",
  "line_download_media",
];
