import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const MAX_VIDEO_BYTES = 200 * 1024 * 1024; // 200 MB

export const ALLOWED_VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"]);

/**
 * Valid minimal 1x1 dark-gray baseline JPEG (SOI..EOI) used as a last-resort
 * thumbnail fallback so video sending never fails on systems without ffmpeg or qlmanage.
 */
export const FALLBACK_VIDEO_THUMB_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAABv/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AH//Z",
  "base64",
);

export function isVideoFilename(filename: string): boolean {
  const ext = extname(filename || "").toLowerCase();
  return ALLOWED_VIDEO_EXTENSIONS.has(ext);
}

export function detectVideoMime(filename: string, buffer?: Buffer): string {
  if (buffer && buffer.length >= 12) {
    // EBML header -> WebM / Matroska
    if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
      return extname(filename || "").toLowerCase() === ".mkv" ? "video/x-matroska" : "video/webm";
    }
    // ISO Base Media File Format (ftyp)
    if (buffer.subarray(4, 8).toString("ascii") === "ftyp") {
      const brand = buffer.subarray(8, 12).toString("ascii");
      if (brand === "qt  ") return "video/quicktime";
      return "video/mp4";
    }
  }
  const ext = extname(filename || "").toLowerCase();
  if (ext === ".mov") return "video/quicktime";
  if (ext === ".webm") return "video/webm";
  if (ext === ".m4v") return "video/x-m4v";
  if (ext === ".mkv") return "video/x-matroska";
  if (ext === ".avi") return "video/x-msvideo";
  return "video/mp4";
}

/**
 * Pure-JS ISO BMFF / MP4 mvhd box parser for duration in milliseconds.
 * Works with zero external binaries on macOS High Sierra, Linux, and Windows.
 */
export function parseMp4DurationMs(buffer: Buffer): number | null {
  try {
    const len = buffer.length;
    const scanContainer = (start: number, end: number, depth: number): number | null => {
      if (depth > 4) return null;
      let offset = start;
      while (offset + 8 <= end) {
        let size = buffer.readUInt32BE(offset);
        const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
        let headerSize = 8;
        if (size === 1) {
          if (offset + 16 > end) break;
          const hi = buffer.readUInt32BE(offset + 8);
          const lo = buffer.readUInt32BE(offset + 12);
          size = hi * 0x100000000 + lo;
          headerSize = 16;
        } else if (size === 0) {
          size = end - offset;
        }
        if (size < headerSize || offset + size > end) break;
        const bodyStart = offset + headerSize;
        const boxEnd = offset + size;

        if (type === "moov") {
          const found = scanContainer(bodyStart, boxEnd, depth + 1);
          if (found !== null) return found;
        } else if (type === "mvhd") {
          if (bodyStart + 20 <= boxEnd) {
            const version = buffer[bodyStart];
            if (version === 0 && bodyStart + 20 <= boxEnd) {
              const timescale = buffer.readUInt32BE(bodyStart + 12);
              const duration = buffer.readUInt32BE(bodyStart + 16);
              if (timescale > 0 && duration > 0) {
                return Math.round((duration / timescale) * 1000);
              }
            } else if (version === 1 && bodyStart + 32 <= boxEnd) {
              const timescale = buffer.readUInt32BE(bodyStart + 20);
              const hi = buffer.readUInt32BE(bodyStart + 24);
              const lo = buffer.readUInt32BE(bodyStart + 28);
              const duration = hi * 0x100000000 + lo;
              if (timescale > 0 && duration > 0) {
                return Math.round((duration / timescale) * 1000);
              }
            }
          }
        }
        offset = boxEnd;
      }
      return null;
    };
    return scanContainer(0, len, 0);
  } catch {
    return null;
  }
}

async function probeDurationWithFfprobe(inputPath: string): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", inputPath],
      { timeout: 6000 },
    );
    const sec = Number(String(stdout || "").trim());
    if (Number.isFinite(sec) && sec > 0) return Math.round(sec * 1000);
  } catch {
    // ffprobe not installed or failed
  }
  return null;
}

async function probeDurationWithMdls(inputPath: string): Promise<number | null> {
  if (process.platform !== "darwin") return null;
  try {
    const { stdout } = await execFileAsync("mdls", ["-raw", "-name", "kMDItemDurationSeconds", inputPath], {
      timeout: 4000,
    });
    const sec = Number(String(stdout || "").trim());
    if (Number.isFinite(sec) && sec > 0) return Math.round(sec * 1000);
  } catch {
    // mdls unavailable
  }
  return null;
}

async function extractThumbWithFfmpeg(inputPath: string, outPath: string): Promise<Buffer | null> {
  try {
    await execFileAsync(
      "ffmpeg",
      ["-y", "-ss", "00:00:00.5", "-i", inputPath, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", outPath],
      { timeout: 10000 },
    );
    const buf = readFileSync(outPath);
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return buf;
  } catch {
    // Retry at t=0 for very short clips
    try {
      await execFileAsync(
        "ffmpeg",
        ["-y", "-i", inputPath, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "4", outPath],
        { timeout: 10000 },
      );
      const buf = readFileSync(outPath);
      if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return buf;
    } catch {
      // ffmpeg not available
    }
  }
  return null;
}

async function extractThumbWithQuickLook(inputPath: string, workDir: string, outJpg: string): Promise<Buffer | null> {
  if (process.platform !== "darwin") return null;
  try {
    await execFileAsync("qlmanage", ["-t", "-s", "480", "-o", workDir, inputPath], { timeout: 8000 });
    const pngs = readdirSync(workDir).filter((f) => f.toLowerCase().endsWith(".png"));
    if (!pngs.length) return null;
    const pngPath = join(workDir, pngs[0]);
    await execFileAsync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "80", pngPath, "--out", outJpg], {
      timeout: 6000,
    });
    const buf = readFileSync(outJpg);
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return buf;
  } catch {
    // qlmanage / sips failed or headless
  }
  return null;
}

export interface VideoMetaResult {
  thumbnail: Buffer;
  durationMs: number | null;
  mimeType: string;
}

export async function extractVideoMetaAndThumbnail(buffer: Buffer, filename: string): Promise<VideoMetaResult> {
  const mimeType = detectVideoMime(filename, buffer);
  const ext = extname(filename || "").toLowerCase();
  const safeExt = ALLOWED_VIDEO_EXTENSIONS.has(ext) ? ext : ".mp4";
  const workDir = mkdtempSync(join(tmpdir(), "line-video-"));
  const inputPath = join(workDir, `input-${randomUUID()}${safeExt}`);
  const thumbPath = join(workDir, "thumb.jpg");

  try {
    writeFileSync(inputPath, buffer, { mode: 0o600 });

    let durationMs = parseMp4DurationMs(buffer);
    if (durationMs === null) {
      durationMs = await probeDurationWithFfprobe(inputPath);
    }
    if (durationMs === null) {
      durationMs = await probeDurationWithMdls(inputPath);
    }

    let thumbnail = await extractThumbWithFfmpeg(inputPath, thumbPath);
    if (!thumbnail) {
      thumbnail = await extractThumbWithQuickLook(inputPath, workDir, thumbPath);
    }
    if (!thumbnail) {
      thumbnail = Buffer.from(FALLBACK_VIDEO_THUMB_JPEG);
    }

    return { thumbnail, durationMs, mimeType };
  } finally {
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}
