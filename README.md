# line-web-mcp

A self-hosted, LINE Desktop-style web chat for your own LINE account, plus an optional **read-only MCP server** so AI clients can read and search your chats. It runs as a single Node.js process with **no native addons** (no compiled `.node` modules), so the same codebase works on old and new Macs.

> Using an unofficial LINE client can violate LINE's terms of service and can put a personal account at risk. Prefer QR login, reuse the saved session, and never share `data/` (it holds your LINE auth tokens and E2EE keys).

## Two supported targets, one codebase

| Target | Environment | Notes |
| --- | --- | --- |
| **Legacy macOS** | MacBook Pro 2011, macOS 10.13.6 High Sierra, Intel x86_64, Node.js 18.18+ (tested on 18.20.8) | Browser UI written in ES2017 for Safari 13.0/13.1.2, Chrome 116 and Firefox 115 ESR. SQLite through `sql.js` (WASM). Image conversion through the built-in macOS `/usr/bin/sips`. Ships as a portable `LINE Chat.app` bundle inside `LINE-Chat-Pro2011.zip`, which creates its own `.env` with **MCP disabled by default** (`MCP_ENABLED=false`). |
| **Modern macOS** | Apple Silicon or Intel, Node.js 20 or Node.js 24+ | Full LINE Desktop-style web chat, plus the optional read-only MCP server over stdio or HTTP for AI clients. |

Both targets use `@evex-dev/linejs` as an `ANDROIDSECONDARY` device, keep Letter Sealing / E2EE message decryption, and store sessions and the chat archive under `data/` with `0600` permissions.

## Features

- **Multiple accounts**: add personal LINE accounts by **QR code + PIN** or by **email + password** (the password is used only for that login and is never stored or logged); cancel an unfinished pending account without affecting logged-in ones
- **LINE OA shortcut** to `chat.line.biz` from the account rail
- LINE Desktop-style layout: chat list, conversation view, text and photo sending (HEIC and large photos are converted server-side)
- **Per-account chat folders**, sorting, and **mark all as read**
- **Multi-image paste** (with duplicate-paste protection) and **file attachments**
- **Watch & send video**: inline video playback with HTTP `206` Range streaming (for both chat messages and album videos), fullscreen video lightbox, local download to `~/Downloads` → **เปิดโฟลเดอร์**, and sending MP4/MOV/M4V/WebM videos up to 200 MB (button or drag-and-drop) with automatic thumbnail & duration extraction (zero `.node` native addons)
- **1:1 Voice Call**: outgoing & incoming 1:1 audio calls via `@evex-dev/linejs` `CallClient` / `PlanetTransport` bridged over WebSocket (`/ws/call`) and WASM Opus (`opusscript`, zero `.node` addons), with floating incoming/active call bars, mute toggle, and live timer
- **Video Call via LINE Meeting**: creates, copies, opens, or posts a **LINE Meeting** URL (`createGroupCallUrl`) for 1:1 and group chats, and alerts on incoming 1:1 video calls (since `linejs` v3.6.14 does not implement native 1:1 video RTP)
- **Notes** and **photo albums** for both 1-on-1 and group chats
- **`@` mentions** of members in group chats
- **Read receipts** shown like LINE (`อ่านแล้ว` / `อ่านแล้ว N`), plus right-click mark as read / unread
- **Stickers**
- **6 emoji reactions** (NICE, LOVE, FUN, AMAZED, SAD, OMG)
- **Reply / quote** a specific message, with the quoted message shown above the reply and click-to-jump
- **Unsend** your own messages, enforcing LINE Thailand's **1-hour** limit; messages unsent by the other side show `ยกเลิกข้อความแล้ว`
- Message actions sit in a bar below each bubble (`☺+` · `ตอบกลับ` · `ยกเลิก`)
- **Pin chats** to the top of the list
- **Search messages** across history or within one chat
- **Inline video and audio playback**, served with HTTP Range requests (`206 Partial Content`)
- **Local download**: `ดาวน์โหลด` saves the file to `~/Downloads`, then the button becomes `เปิดโฟลเดอร์`, which reveals the file in Finder

Not included: desktop notifications and notification sounds.

## Quick start (local)

Requires Node.js 18.18 or newer.

```bash
git clone https://github.com/sorrortor/line-web-mcp.git
cd line-web-mcp
npm install
npm run build
bash scripts/generate-secrets.sh > .env
./start-pro2011-cap.sh        # starts detached on http://127.0.0.1:3000 with modest memory caps
```

Open `http://127.0.0.1:3000`, go to the status page, and log in with QR + PIN or email + password. `./stop.sh` stops the server. On macOS you can also double-click `LINE Chat.app` or `เปิด LINE Chat.command`, which start the server if needed and open it in the browser.

For development with auto-reload from TypeScript:

```bash
COOKIE_SECURE=false DATA_DIR=./data npm run dev
```

### Legacy MacBook Pro 2011 bundle

The portable bundle `LINE-Chat-Pro2011.zip` contains the built app, production dependencies, the universal (x86_64 + arm64) `LINE Chat.app` launcher, and a short Thai setup guide. It contains no personal data, and on first start it writes an `.env` with `MCP_ENABLED=false`, so no MCP endpoint or stdio server is available on that machine.

## Read-only MCP server

The MCP server is **read-only by default** (`MCP_READ_ONLY=true`): it exposes only read tools and has **no send, delete, or edit tools**. Every tool calls the running local LINE Chat server with HTTP GET and never marks chats as read.

`MCP_ENABLED=false` turns MCP off completely: `POST /mcp` returns 404 and the stdio entrypoint refuses to start.

### Tools

| Tool | What it reads |
| --- | --- |
| `get_status` | LINE session status (login state, display name) |
| `list_accounts` | Configured LINE accounts |
| `list_chats` | Chat list, with optional name/preview filter and limit |
| `get_messages` | Messages in a chat, including replies, reactions, read receipts, stickers, mentions and unsent state |
| `search_messages` | Message search |
| `list_chat_members` | Members of a chat |
| `get_chat_notes` | Notes of a chat |
| `get_chat_albums` | Photo albums of a chat |
| `get_album_photos` | Photos in an album |
| `download_media` | Save an image, file (PDF, DOCX, ZIP, etc.), video, or audio/voice message to a local folder |
| `line_download_media` | Alias of `download_media` |

Legacy read aliases are also registered: `line_status`, `line_list_chats`, `line_get_messages`, `line_search_messages`, `line_download_media`.

### Downloading attachments

Both HTTP MCP (`/mcp`) and stdio MCP provide `download_media` and `line_download_media`. Use `get_messages` or `search_messages` to find attachments; their results include `mediaId`, `contentType`, and `fileName`.

- `mediaId` or `messageId`: provide at least one. A `messageId` is resolved to its attached media automatically.
- `accountId` (optional): account to read from; defaults to the default account.
- `outputDir` (optional): destination folder on the computer running the LINE Chat server. Defaults to `~/Downloads`. Accepts an absolute path, `~`, or `~/...`, and creates the folder if needed. Allowed locations are the home directory, temporary directories, and mounted volumes on macOS.
- `filename` (optional): override the output filename. Otherwise the original attachment filename is used, or the extension is inferred from the MIME type.

Files are saved with collision-safe names such as `report (1).pdf`; existing files are never overwritten. The result is JSON: `{ ok: true, savedPath, fileName, mimeType, bytes, mediaId, messageId, accountId }`. Downloading only reads from LINE: it does not send messages or mark chats as read.

### stdio

```bash
npm run build
npm run mcp:readonly      # runs node dist/mcp/stdio.js
```

Example client configuration (the LINE Chat server must already be running):

```json
{
  "mcpServers": {
    "line-chat-readonly": {
      "command": "/path/to/node",
      "args": ["/path/to/line-web-mcp/dist/mcp/stdio.js"],
      "env": { "LINE_CHAT_URL": "http://127.0.0.1:3000" }
    }
  }
}
```

### HTTP

```text
POST http://127.0.0.1:3000/mcp
Authorization: Bearer <MCP_BEARER_TOKEN>
```

With `MCP_READ_ONLY=true` (the default) this endpoint also exposes only the read-only tools.

## Optional: Docker Compose + Caddy

The app can also run behind Caddy on a server. Set `DOMAIN` in `.env` to a hostname that points at the server, then:

```bash
bash scripts/generate-secrets.sh > .env
docker compose up -d --build
```

Caddy terminates HTTPS and keeps TLS 1.2 enabled for older browsers. The Node process stays on the internal Compose network.

## Data

`data/` (or `DATA_DIR`) holds the SQLite chat archive, the LINE session (`line-storage.json`: auth token, refresh material and E2EE keys), account data and the media cache. Treat it as secret and back it up privately. If the LINE session expires, the web UI asks you to log in again; the process never retries login by itself. Database changes are additive (`ALTER TABLE` adds missing columns) and never delete `data/`.

## Tests

Tests mock LINEJS and never contact LINE servers or send real messages.

```bash
npm run typecheck
npm test
npm run build
```

## More detail

See [REQUIREMENTS.md](REQUIREMENTS.md) for target machines, implemented features, exclusions and MCP connection notes.

## License

Application code in this repository is provided for personal self-hosting. `@evex-dev/linejs` is MIT-licensed by its authors.
