import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { DownloadMediaInput } from "../media/download.js";

export function registerDownloadTools(
  server: McpServer,
  options: { baseUrl?: string; downloadMedia?: (input: DownloadMediaInput) => Promise<unknown> },
): void {
  const schema = {
    mediaId: z.string().min(1).optional().describe("Media id from get_messages or search_messages. Provide mediaId or messageId."),
    messageId: z.string().min(1).optional().describe("Message id; the attached media is looked up automatically. Provide mediaId or messageId."),
    accountId: z.string().optional().describe("Optional account id (see list_accounts). Defaults to the default account."),
    outputDir: z.string().optional().describe("Destination folder on the computer running LINE Chat. Defaults to ~/Downloads. Supports ~ and ~/ paths; created if missing."),
    filename: z.string().optional().describe("Optional output filename. Defaults to the original attachment name or a name with an extension inferred from the MIME type."),
  };
  const download = async (input: DownloadMediaInput) => {
    try {
      if (!input.mediaId && !input.messageId) throw new Error("Provide mediaId or messageId");
      let data: unknown;
      if (options.downloadMedia) {
        data = await options.downloadMedia(input);
      } else {
        const base = options.baseUrl || "";
        const url = new URL("/api/mcp/download-media", base);
        for (const [key, value] of Object.entries(input)) {
          if (typeof value === "string") url.searchParams.set(key, value);
        }
        let res: Response;
        try {
          res = await fetch(url, {
            method: "GET",
            headers: { accept: "application/json", "x-line-mcp-download": "1" },
            redirect: "error",
          });
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new Error("LINE Chat download request failed at " + base + " (" + detail + "). Start the server first.");
        }
        const text = await res.text();
        let parsed: unknown = null;
        try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
        if (!res.ok) {
          const msg = parsed && typeof parsed === "object" && "error" in parsed ? String((parsed as { error: unknown }).error) : text;
          throw new Error("HTTP " + res.status + ": " + msg);
        }
        if (!parsed) throw new Error("LINE Chat server returned an invalid download response");
        data = parsed;
      }
      return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }] };
    }
  };
  const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false };
  server.registerTool(
    "download_media",
    {
      description:
        "Read-only on LINE: download an image, file (PDF, DOCX, ZIP, etc.), video, or audio/voice message to a local folder (default ~/Downloads). Pass mediaId or messageId. Existing files are never overwritten. Does not send messages or mark chats as read.",
      inputSchema: schema,
      annotations,
    },
    download,
  );
  server.registerTool(
    "line_download_media",
    {
      description: "Read-only alias of download_media: save a LINE attachment locally without changing LINE.",
      inputSchema: schema,
      annotations,
    },
    download,
  );
}

export function withAttachmentMetadata(data: unknown, key: "messages" | "results"): unknown {
  if (!data || typeof data !== "object") return data;
  const obj = data as Record<string, unknown>;
  const rows = obj[key];
  if (!Array.isArray(rows)) return data;
  return {
    ...obj,
    [key]: rows.map((row) => {
      if (!row || typeof row !== "object") return row;
      const m = row as Record<string, unknown>;
      return {
        ...m,
        mediaId: m.mediaId ?? null,
        contentType: m.contentType ?? m.type ?? "NONE",
        fileName: m.fileName ?? null,
      };
    }),
  };
}
