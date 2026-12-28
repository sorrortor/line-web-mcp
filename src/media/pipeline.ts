import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  imageSize,
  orientationToSipsArgs,
  readJpegOrientation,
  sipsAvailable,
  sipsConvert,
  tempName,
  withTempDir,
  writeTempFile,
} from "./sips.js";

const require = createRequire(import.meta.url);
const heicConvert = require("heic-convert") as (opts: {
  buffer: Buffer;
  format: "JPEG" | "PNG";
  quality?: number;
}) => Promise<ArrayBuffer>;

const MAX_EDGE = 2048;
const JPEG_QUALITY = 82;

export function isHeic(buffer: Buffer): boolean {
  if (buffer.length < 12) return false;
  const brand = buffer.subarray(4, 12).toString("ascii");
  if (!brand.startsWith("ftyp")) return false;
  const major = buffer.subarray(8, 12).toString("ascii").toLowerCase();
  return ["heic", "heix", "heif", "mif1", "msf1", "hevc"].includes(major);
}

function extFor(buffer: Buffer): string {
  if (isHeic(buffer)) return "heic";
  if (buffer.length > 8 && buffer.readUInt32BE(0) === 0x89504e47) return "png";
  if (buffer.length > 6 && buffer.toString("ascii", 0, 3) === "GIF") return "gif";
  if (buffer.length > 12 && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
  return "jpg";
}

/**
 * Convert an uploaded image to a JPEG whose longest edge is at most 2048px
 * (never enlarged), baking in EXIF orientation. Uses macOS built-in
 * /usr/bin/sips (no native Node addons); HEIC falls back to heic-convert.
 */
export async function convertUploadToJpeg(input: Buffer): Promise<{
  jpeg: Buffer;
  width: number;
  height: number;
}> {
  if (!sipsAvailable()) {
    throw new Error("Image conversion requires macOS /usr/bin/sips");
  }
  return withTempDir(async (dir) => {
    let source = input;
    let srcPath = join(dir, tempName(extFor(input)));
    await writeTempFile(srcPath, input);

    if (isHeic(input)) {
      const heicJpg = join(dir, tempName("jpg"));
      try {
        await sipsConvert(srcPath, heicJpg, { format: "jpeg", quality: 90 });
        source = await readFile(heicJpg);
        srcPath = heicJpg;
      } catch {
        const converted = await heicConvert({ buffer: input, format: "JPEG", quality: 0.9 });
        source = Buffer.from(converted);
        srcPath = join(dir, tempName("jpg"));
        await writeTempFile(srcPath, source);
      }
    }

    const size = await imageSize(srcPath, source);
    const orientation = readJpegOrientation(source);
    const swap = orientation >= 5 && orientation <= 8;
    const width = swap ? size.height : size.width;
    const height = swap ? size.width : size.height;
    const longest = Math.max(size.width, size.height);

    const outPath = join(dir, tempName("jpg"));
    await sipsConvert(srcPath, outPath, {
      format: "jpeg",
      quality: JPEG_QUALITY,
      pre: orientationToSipsArgs(orientation),
      // sips -Z enlarges smaller images, so only pass it when shrinking is needed.
      maxEdge: longest > MAX_EDGE ? MAX_EDGE : undefined,
    });
    const jpeg = await readFile(outPath);
    const outSize = await imageSize(outPath, jpeg);
    return {
      jpeg,
      width: outSize.width || width,
      height: outSize.height || height,
    };
  });
}

export function jpegMagicOk(buffer: Buffer): boolean {
  return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
}
