import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, statSync, unlinkSync, writeSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, isAbsolute, join, parse, resolve, sep } from "node:path";
import { DEFAULT_ACCOUNT_ID, type ArchiveDb, type MessageRecord } from "../db.js";
import type { LineRuntime } from "../line/types.js";

export interface DownloadMediaInput {
  mediaId?: string;
  messageId?: string;
  accountId?: string;
  outputDir?: string;
  filename?: string;
}

export interface DownloadMediaResult {
  ok: true;
  savedPath: string;
  fileName: string;
  mimeType: string;
  bytes: number;
  mediaId: string;
  messageId: string | null;
  accountId: string;
}

export class DownloadError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/bmp": "bmp",
  "image/svg+xml": "svg",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-msvideo": "avi",
  "video/x-matroska": "mkv",
  "video/3gpp": "3gp",
  "audio/mp4": "m4a",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/ogg": "ogg",
  "audio/opus": "opus",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/webm": "webm",
  "audio/flac": "flac",
  "application/pdf": "pdf",
  "application/zip": "zip",
  "application/x-zip-compressed": "zip",
  "application/gzip": "gz",
  "application/x-7z-compressed": "7z",
  "application/vnd.rar": "rar",
  "application/x-rar-compressed": "rar",
  "application/json": "json",
  "application/xml": "xml",
  "text/plain": "txt",
  "text/csv": "csv",
  "text/html": "html",
  "text/markdown": "md",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/rtf": "rtf",
};

function inside(target: string, dir: string): boolean {
  return target === dir || target.startsWith(dir.endsWith(sep) ? dir : dir + sep);
}

function safeRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    if (parent === path) return path;
    // A dangling symlink must not redirect a later write.
    try {
      if (lstatSync(path).isSymbolicLink()) throw new DownloadError("Invalid outputDir: broken symbolic link");
    } catch (error) {
      if (error instanceof DownloadError) throw error;
    }
    return join(safeRealpath(parent), path.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)));
  }
}

export function resolveDownloadOutputDir(outputDir: string | undefined, defaultDir = join(homedir(), "Downloads")): string {
  const home = resolve(homedir());
  let value = outputDir === undefined ? defaultDir : outputDir.trim();
  if (!value) throw new DownloadError("Invalid outputDir: directory is empty");
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new DownloadError("Invalid outputDir: control characters are not allowed");
  if (value.split(/[\\/]/).some((part) => part === "..")) {
    throw new DownloadError("Invalid outputDir: parent path segments (..) are not allowed");
  }
  if (value === "~") value = home;
  else if (value.startsWith("~/") || (process.platform === "win32" && value.startsWith("~\\"))) {
    value = join(home, value.slice(2));
  } else if (value.startsWith("~")) {
    throw new DownloadError("Invalid outputDir: only ~ and ~/ paths are supported");
  }
  if (!isAbsolute(value)) {
    throw new DownloadError("Invalid outputDir: use an absolute path, ~, or a ~/ path");
  }
  const dir = resolve(value);
  const real = safeRealpath(dir);
  const roots = [
    home,
    tmpdir(),
    resolve(defaultDir),
    ...(process.platform === "win32" ? [] : ["/tmp", "/private/tmp"]),
    ...(process.platform === "darwin" ? ["/Volumes"] : []),
  ];
  const allowed = (p: string, canonical: boolean) =>
    roots.some((r) => inside(p, canonical ? safeRealpath(resolve(r)) : resolve(r)));
  if (!allowed(dir, false) && !allowed(dir, true)) {
    throw new DownloadError("Invalid outputDir: choose a folder in your home directory, a temporary directory, or a mounted volume");
  }
  if (!allowed(real, true)) {
    throw new DownloadError("Invalid outputDir: symbolic link points outside allowed folders");
  }
  for (const p of [dir, real]) {
    if (p === parse(p).root) throw new DownloadError("Invalid outputDir: filesystem root is not allowed");
    for (const h of [home, safeRealpath(home)]) {
      if (p !== h && inside(p, h)) {
        const parts = p.slice(h.length + 1).split(sep);
        const first = parts[0] || "";
        if (first.startsWith(".") || (first === "Library" && ["LaunchAgents", "LaunchDaemons"].includes(parts[1] || ""))) {
          throw new DownloadError("Invalid outputDir: configuration and startup folders are not allowed");
        }
      }
    }
  }
  if (existsSync(dir) && !statSync(dir).isDirectory()) {
    throw new DownloadError("Invalid outputDir: path exists and is not a directory");
  }
  return real;
}

function truncateBytes(text: string, max: number): string {
  let out = "";
  let size = 0;
  for (const ch of text) {
    const n = Buffer.byteLength(ch, "utf8");
    if (size + n > max) break;
    out += ch;
    size += n;
  }
  return out;
}

export function sanitizeDownloadFilename(name: string): string {
  let n = String(name || "").split(/[\\/]/).pop() || "";
  n = n
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[:<>"|?*]/g, "_")
    .trim()
    .replace(/[. ]+$/g, "");
  if (!n || /^\.+$/.test(n)) return "";
  if (n.startsWith(".")) n = "_" + n.replace(/^\.+/, "");
  if (!n || n === "_") return "";
  let ext = extname(n);
  if (Buffer.byteLength(ext) > 20) ext = "";
  let stem = ext ? n.slice(0, -ext.length) : n;
  stem = truncateBytes(stem, 200 - Buffer.byteLength(ext));
  return stem + ext;
}

function headBytes(path: string): Buffer {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(16);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

function sniffMime(path: string, contentType?: string): string {
  const h = headBytes(path);
  if (h.length >= 3 && h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return "image/jpeg";
  if (h.length >= 8 && h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (/^GIF8[79]a$/.test(h.subarray(0, 6).toString("ascii"))) return "image/gif";
  if (h.subarray(0, 4).toString("ascii") === "RIFF") {
    const kind = h.subarray(8, 12).toString("ascii");
    if (kind === "WEBP") return "image/webp";
    if (kind === "WAVE") return "audio/wav";
    if (kind === "AVI ") return "video/x-msvideo";
  }
  if (h.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (h.length >= 4 && h[0] === 0x50 && h[1] === 0x4b && h[2] === 0x03 && h[3] === 0x04) return "application/zip";
  if (h.subarray(0, 4).toString("ascii") === "OggS") return "audio/ogg";
  if (h.subarray(0, 3).toString("ascii") === "ID3") return "audio/mpeg";
  if (h.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = h.subarray(8, 12).toString("ascii");
    if (brand.startsWith("M4A") || contentType === "AUDIO") return "audio/mp4";
    if (/^(heic|heix|heif|mif1)$/.test(brand)) return "image/heic";
    if (brand === "qt  ") return "video/quicktime";
    return "video/mp4";
  }
  if (h.length >= 4 && h.readUInt32BE(0) === 0x1a45dfa3) return contentType === "AUDIO" ? "audio/webm" : "video/webm";
  return "";
}

function mimeByFilename(name: string): string {
  const ext = extname(name).replace(/^\./, "").toLowerCase();
  if (!ext) return "";
  if (ext === "jpeg") return "image/jpeg";
  for (const [mime, value] of Object.entries(MIME_EXT)) {
    if (value === ext) return mime;
  }
  return "";
}

function determineMime(stored: string, path: string, message: MessageRecord | null): string {
  let mime = String(stored || "").split(";")[0].trim().toLowerCase();
  const type = message?.contentType;
  if (type === "FILE") {
    const byName = message?.fileName ? mimeByFilename(message.fileName) : "";
    if (byName) return byName;
  }
  if (!mime || mime === "application/octet-stream") mime = sniffMime(path, type);
  if (!mime && message?.fileName) mime = mimeByFilename(message.fileName);
  if (type === "AUDIO" && !mime.startsWith("audio/")) mime = "audio/mp4";
  if (type === "VIDEO" && !mime.startsWith("video/")) mime = "video/mp4";
  return mime || "application/octet-stream";
}

function extensionFor(mime: string, path: string, contentType?: string): string {
  if (MIME_EXT[mime]) return MIME_EXT[mime];
  const ext = extname(path).replace(/^\./, "").toLowerCase();
  if (/^[a-z0-9]{1,10}$/.test(ext) && !["bin", "file", "tmp"].includes(ext)) return ext;
  if (contentType === "AUDIO") return "m4a";
  if (contentType === "VIDEO") return "mp4";
  if (contentType === "IMAGE") return "jpg";
  return "bin";
}

export function saveDownloadExclusive(source: string, dir: string, name: string): { savedPath: string; fileName: string; bytes: number } {
  const safe = sanitizeDownloadFilename(name) || "LINE_media.bin";
  const ext = extname(safe);
  const stem = ext ? safe.slice(0, -ext.length) : safe;
  for (let i = 0; ; i++) {
    const fileName = i === 0 ? safe : `${stem} (${i})${ext}`;
    const target = resolve(dir, fileName);
    if (dirname(target) !== resolve(dir)) throw new DownloadError("Invalid filename");
    let out: number;
    try {
      out = openSync(target, "wx", 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw error;
    }
    let input: number | undefined;
    try {
      input = openSync(source, "r");
      const buf = Buffer.allocUnsafe(256 * 1024);
      let bytes = 0;
      for (;;) {
        const n = readSync(input, buf, 0, buf.length, null);
        if (n === 0) break;
        let offset = 0;
        while (offset < n) offset += writeSync(out, buf, offset, n - offset);
        bytes += n;
      }
      return { savedPath: target, fileName, bytes };
    } catch (error) {
      try { unlinkSync(target); } catch { /* ignore */ }
      throw error;
    } finally {
      if (input !== undefined) closeSync(input);
      closeSync(out);
    }
  }
}

const MEDIA_TYPES = new Set(["IMAGE", "FILE", "VIDEO", "AUDIO"]);

export async function downloadMediaToDisk(
  deps: {
    db: ArchiveDb;
    defaultDir: string;
    resolveAccount: (requested?: string) => { accountId: string; runtime: LineRuntime };
  },
  input: DownloadMediaInput,
): Promise<DownloadMediaResult> {
  const { db } = deps;
  const requestedMedia = input.mediaId?.trim() || "";
  const requestedMessage = input.messageId?.trim() || "";
  if (!requestedMedia && !requestedMessage) throw new DownloadError("Provide mediaId or messageId");
  const dir = resolveDownloadOutputDir(input.outputDir, deps.defaultDir);
  const { accountId, runtime } = deps.resolveAccount(input.accountId?.trim() || undefined);

  let message: MessageRecord | null = null;
  let mediaId = "";
  if (requestedMessage) {
    message = db.getMessage(requestedMessage, accountId);
    if (!message) throw new DownloadError("Message not found", 404);
    if (message.unsent) throw new DownloadError("Message was unsent; media is not available", 404);
    const cached = db.getMediaByMessage(message.id);
    mediaId = message.mediaId || (MEDIA_TYPES.has(message.contentType) && cached ? cached.id : "");
    if (!mediaId && MEDIA_TYPES.has(message.contentType)) mediaId = message.id;
    if (!mediaId) throw new DownloadError("Message has no downloadable media", 404);
    if (requestedMedia && requestedMedia !== mediaId && requestedMedia !== message.id) {
      throw new DownloadError("mediaId does not belong to the specified messageId");
    }
  } else {
    message = db.getMessageByMediaId(requestedMedia, accountId);
    const cached = db.getMedia(requestedMedia);
    if (!message && cached) {
      const owner = db.getMessage(cached.messageId, accountId);
      if (owner && (!owner.mediaId || owner.mediaId === cached.id)) message = owner;
    }
    // Allow an archived message id to also be passed as mediaId.
    if (!message) {
      const byId = db.getMessage(requestedMedia, accountId);
      if (byId && (byId.mediaId || MEDIA_TYPES.has(byId.contentType) || byId.unsent)) message = byId;
    }
    if (message) {
      if (message.unsent) throw new DownloadError("Message was unsent; media is not available", 404);
      mediaId = message.mediaId || requestedMedia;
    } else {
      // Preserve access to standalone cached media only when it has no owning message in any account.
      if (!cached || db.messageExistsInAnyAccount(cached.messageId) || db.messageExistsInAnyAccount(requestedMedia) || accountId !== DEFAULT_ACCOUNT_ID) {
        throw new DownloadError("Media not found", 404);
      }
      mediaId = cached.id;
    }
  }

  let media: { mediaId: string; mime: string; path: string } | null = null;
  // Prefer the exact cached attachment: different accounts can share a message id.
  const exact = db.getMedia(mediaId);
  if (exact && existsSync(exact.path)) {
    try {
      const got = await runtime.ensureMedia(mediaId);
      if (got && got.path === exact.path && existsSync(got.path)) media = got;
    } catch {
      // Use the exact local cache below.
    }
    if (!media) media = { mediaId: exact.id, mime: exact.mime, path: exact.path };
  }
  const fetchIds = Array.from(new Set([message?.id || "", mediaId].filter(Boolean)));
  for (const id of media ? [] : fetchIds) {
    try {
      const got = await runtime.ensureMedia(id);
      if (got && existsSync(got.path)) {
        media = got;
        break;
      }
    } catch {
      // Try the alternate identifier, then the local cache.
    }
  }
  if (!media) {
    const cached = db.getMedia(mediaId) || (message ? db.getMediaByMessage(message.id) : null);
    if (cached && existsSync(cached.path)) media = { mediaId: cached.id, mime: cached.mime, path: cached.path };
  }
  if (!media || !statSync(media.path).isFile()) throw new DownloadError("Media not found", 404);

  const mimeType = determineMime(media.mime, media.path, message);
  const ext = extensionFor(mimeType, media.path, message?.contentType);
  const override = input.filename?.trim();
  let name = override ? sanitizeDownloadFilename(override) : message?.fileName ? sanitizeDownloadFilename(message.fileName) : "";
  if (name) {
    if (!extname(name) && (override || message?.contentType !== "FILE")) name = `${name}.${ext}`;
  } else {
    const shortId = (message?.id || mediaId).replace(/[^A-Za-z0-9_-]/g, "").slice(-24) || "media";
    name = `LINE_${shortId}.${ext}`;
  }
  name = sanitizeDownloadFilename(name);
  // Do not expand the maximum length when an inferred extension was appended.
  mkdirSync(dir, { recursive: true });
  const finalDir = resolveDownloadOutputDir(input.outputDir, deps.defaultDir);
  if (finalDir !== dir) throw new DownloadError("Invalid outputDir: directory changed during download");
  const saved = saveDownloadExclusive(media.path, dir, name);

  // Update only the local web UI download indicator; never touch LINE state.
  if (dir === safeRealpath(resolve(deps.defaultDir))) {
    const keys = Array.from(new Set([message?.id || "", mediaId].filter(Boolean)));
    for (const key of keys) {
      const previous = db.getLocalDownload(key, accountId);
      if (!previous || !existsSync(previous.savedPath)) db.setLocalDownload(key, saved.savedPath, accountId);
    }
  }

  return {
    ok: true,
    ...saved,
    mimeType,
    mediaId,
    messageId: message ? message.id : null,
    accountId,
  };
}
