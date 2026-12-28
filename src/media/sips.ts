import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** macOS ships sips in /usr/bin (including High Sierra 10.13.6). */
export const SIPS_PATH = process.env.LINE_CHAT_SIPS || "/usr/bin/sips";

export interface ImageSize {
  width: number;
  height: number;
}

export function sipsAvailable(): boolean {
  return process.platform === "darwin" && existsSync(SIPS_PATH);
}

async function runSips(args: string[]): Promise<string> {
  // Argument array only: never interpolate into a shell string.
  const { stdout } = await execFileAsync(SIPS_PATH, args, {
    timeout: 60_000,
    maxBuffer: 4 * 1024 * 1024,
    encoding: "utf8",
  });
  return stdout;
}

export async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "line-chat-img-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Pure-JS dimension reader for JPEG, PNG, GIF and WebP headers. */
export function readImageSizeFromHeader(buf: Buffer): ImageSize | null {
  // PNG
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.toString("ascii", 12, 16) === "IHDR") {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // GIF
  if (buf.length >= 10 && (buf.toString("ascii", 0, 6) === "GIF87a" || buf.toString("ascii", 0, 6) === "GIF89a")) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  // WebP
  if (buf.length >= 30 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    const chunk = buf.toString("ascii", 12, 16);
    if (chunk === "VP8 ") {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    if (chunk === "VP8L") {
      const b0 = buf[21];
      const b1 = buf[22];
      const b2 = buf[23];
      const b3 = buf[24];
      return {
        width: 1 + (((b1 & 0x3f) << 8) | b0),
        height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
      };
    }
    if (chunk === "VP8X") {
      return {
        width: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)),
        height: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)),
      };
    }
    return null;
  }
  // JPEG
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buf[offset + 1];
      if (marker === 0xff) {
        offset++;
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      if (marker === 0xda || marker === 0xd9) break;
      const len = buf.readUInt16BE(offset + 2);
      const isSof =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
      }
      offset += 2 + len;
    }
  }
  return null;
}

/** EXIF orientation (1-8) of a JPEG, or 1 when absent/unreadable. */
export function readJpegOrientation(buf: Buffer): number {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return 1;
  let offset = 2;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) return 1;
    const marker = buf[offset + 1];
    if (marker === 0xda || marker === 0xd9) return 1;
    const len = buf.readUInt16BE(offset + 2);
    if (marker === 0xe1 && buf.toString("ascii", offset + 4, offset + 10) === "Exif\0\0") {
      const tiff = offset + 10;
      if (tiff + 8 > buf.length) return 1;
      const le = buf.toString("ascii", tiff, tiff + 2) === "II";
      const u16 = (o: number) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
      const u32 = (o: number) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
      const ifd = tiff + u32(tiff + 4);
      if (ifd + 2 > buf.length) return 1;
      const count = u16(ifd);
      for (let i = 0; i < count; i++) {
        const entry = ifd + 2 + i * 12;
        if (entry + 12 > buf.length) return 1;
        if (u16(entry) === 0x0112) {
          const value = u16(entry + 8);
          return value >= 1 && value <= 8 ? value : 1;
        }
      }
      return 1;
    }
    offset += 2 + len;
  }
  return 1;
}

async function sipsSize(file: string): Promise<ImageSize | null> {
  if (!sipsAvailable()) return null;
  try {
    const out = await runSips(["-g", "pixelWidth", "-g", "pixelHeight", file]);
    const w = /pixelWidth:\s*(\d+)/.exec(out);
    const h = /pixelHeight:\s*(\d+)/.exec(out);
    if (w && h) return { width: Number(w[1]), height: Number(h[1]) };
  } catch {
    // fall through to header parser
  }
  return null;
}

export async function imageSize(file: string, bytes?: Buffer): Promise<ImageSize> {
  const viaSips = await sipsSize(file);
  if (viaSips && viaSips.width > 0 && viaSips.height > 0) return viaSips;
  const data = bytes ?? (await readFile(file));
  const parsed = readImageSizeFromHeader(data);
  if (!parsed) throw new Error("Unsupported or unreadable image");
  return parsed;
}

export interface SipsConvertOptions {
  format: "jpeg" | "png";
  /** Longest edge; image is only shrunk, never enlarged. */
  maxEdge?: number;
  /** JPEG quality 1-100. */
  quality?: number;
  /** Extra sips args applied before resampling (e.g. rotate/flip). */
  pre?: string[];
}

/** Convert/resize an image file with sips. */
export async function sipsConvert(input: string, output: string, opts: SipsConvertOptions): Promise<void> {
  const args: string[] = [...(opts.pre ?? [])];
  if (opts.maxEdge && opts.maxEdge > 0) args.push("-Z", String(Math.round(opts.maxEdge)));
  args.push("-s", "format", opts.format);
  if (opts.format === "jpeg" && opts.quality) args.push("-s", "formatOptions", String(Math.round(opts.quality)));
  args.push(input, "--out", output);
  await runSips(args);
}

/** sips arguments that bake an EXIF orientation into the pixels. */
export function orientationToSipsArgs(orientation: number): string[] {
  switch (orientation) {
    case 2:
      return ["-f", "horizontal"];
    case 3:
      return ["-r", "180"];
    case 4:
      return ["-f", "vertical"];
    case 5:
      return ["-r", "90", "-f", "horizontal"];
    case 6:
      return ["-r", "90"];
    case 7:
      return ["-r", "270", "-f", "horizontal"];
    case 8:
      return ["-r", "270"];
    default:
      return [];
  }
}

export function tempName(ext: string): string {
  return `${randomUUID()}.${ext}`;
}

export { writeFile as writeTempFile };
