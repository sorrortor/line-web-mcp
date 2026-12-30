import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readFileSync } from "node:fs";
import type { ArchiveDb } from "../db.js";
import type { LineRuntime } from "../line/types.js";
import { convertUploadToJpeg } from "../media/pipeline.js";
import type { DownloadMediaInput } from "../media/download.js";
import { registerDownloadTools } from "./download-tool.js";

export function createMcpServer(
  db: ArchiveDb,
  line: LineRuntime,
  downloadMedia?: (input: DownloadMediaInput) => Promise<unknown>,
): McpServer {
  const server = new McpServer({
    name: "line-web-mcp",
    version: "1.0.0",
  });

  server.registerTool(
    "line_status",
    {
      description: "Return LINE session health, login state, and whether the listener is running.",
    },
    async () => jsonResult(line.getPublicStatus()),
  );

  server.registerTool(
    "line_list_chats",
    {
      description: "List archived LINE chats.",
      inputSchema: {
        query: z.string().optional().describe("Optional name or preview filter"),
        limit: z.number().int().min(1).max(200).optional(),
      },
    },
    async ({ query, limit }) => {
      if (line.getPublicStatus().state === "ready") {
        try {
          await line.syncChats();
        } catch {
          // Serve the local archive if a live refresh fails.
        }
      }
      const chats = db.listChats(query || "").slice(0, limit || 50);
      return jsonResult({ chats });
    },
  );

  server.registerTool(
    "line_get_messages",
    {
      description: "Read archived messages from one chat.",
      inputSchema: {
        chat_id: z.string().min(1),
        limit: z.number().int().min(1).max(200).optional(),
        before: z.number().optional().describe("Unix ms timestamp; return older messages"),
      },
    },
    async ({ chat_id, limit, before }) => {
      if (line.getPublicStatus().state === "ready") {
        try {
          await line.fetchChatMessages(chat_id, limit || 40);
        } catch {
          // Fall back to archive.
        }
      }
      return jsonResult({ messages: db.listMessages(chat_id, limit || 50, before) });
    },
  );

  server.registerTool(
    "line_search_messages",
    {
      description: "Search archived message text.",
      inputSchema: {
        query: z.string().min(1),
        chat_id: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      },
    },
    async ({ query, chat_id, limit }) =>
      jsonResult({ messages: db.searchMessages(query, chat_id, limit || 50) }),
  );

  server.registerTool(
    "line_send_text",
    {
      description: "Send a text message to a LINE chat.",
      inputSchema: {
        chat_id: z.string().min(1),
        text: z.string().min(1).max(5000),
      },
    },
    async ({ chat_id, text }) => jsonResult(await line.sendText(chat_id, text)),
  );

  server.registerTool(
    "line_send_image",
    {
      description: "Send a photo to a LINE chat. image_base64 may be JPEG, PNG, WebP, GIF, or HEIC.",
      inputSchema: {
        chat_id: z.string().min(1),
        image_base64: z.string().min(1),
        filename: z.string().optional(),
      },
    },
    async ({ chat_id, image_base64, filename }) => {
      const raw = Buffer.from(image_base64, "base64");
      const converted = await convertUploadToJpeg(raw);
      const sent = await line.sendImage(chat_id, converted.jpeg, filename || "photo.jpg");
      return jsonResult({ ...sent, width: converted.width, height: converted.height });
    },
  );

  server.registerTool(
    "line_get_media",
    {
      description: "Fetch a decrypted photo from the archive. Returns base64 JPEG/PNG bytes.",
      inputSchema: {
        media_id: z.string().optional(),
        message_id: z.string().optional(),
      },
    },
    async ({ media_id, message_id }) => {
      const id = message_id || media_id;
      if (!id) {
        return {
          isError: true,
          content: [{ type: "text", text: "Provide media_id or message_id" }],
        };
      }
      const media = await line.ensureMedia(id);
      const bytes = readFileSync(media.path);
      if (bytes.length > 4 * 1024 * 1024) {
        return jsonResult({
          media_id: media.mediaId,
          mime: media.mime,
          too_large: true,
          bytes: bytes.length,
        });
      }
      return jsonResult({
        media_id: media.mediaId,
        mime: media.mime,
        base64: bytes.toString("base64"),
      });
    },
  );

  if (downloadMedia) registerDownloadTools(server, { downloadMedia });

  return server;
}

function jsonResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}
