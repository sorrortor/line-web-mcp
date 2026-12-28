import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { makePng } from "./png.ts";
import { convertUploadToJpeg, isHeic, jpegMagicOk } from "../src/media/pipeline.ts";
import { readImageSizeFromHeader, readJpegOrientation } from "../src/media/sips.ts";
import { loginCookie, startTestApp } from "./helpers.ts";

describe("photo pipeline", () => {
  it("converts PNG uploads to resized JPEG", async () => {
    const png = makePng(2400, 1200, [0x33, 0x66, 0x99]);
    const out = await convertUploadToJpeg(png);
    assert.equal(jpegMagicOk(out.jpeg), true);
    assert.equal(out.width, 2048);
    assert.equal(out.height, 1024);
    assert.deepEqual(readImageSizeFromHeader(out.jpeg), { width: 2048, height: 1024 });
  });

  it("does not enlarge small images (sips -Z would otherwise upscale)", async () => {
    const png = makePng(300, 200, [0xaa, 0x00, 0x00]);
    const out = await convertUploadToJpeg(png);
    assert.equal(jpegMagicOk(out.jpeg), true);
    assert.equal(out.width, 300);
    assert.equal(out.height, 200);
  });

  it("bakes EXIF orientation into the JPEG pixels", async () => {
    const png = makePng(300, 200, [0x00, 0xaa, 0x00]);
    const base = (await convertUploadToJpeg(png)).jpeg;
    // Insert an APP1 Exif segment with Orientation = 6 (rotate 90 CW).
    const tiff = Buffer.alloc(26);
    tiff.write("II", 0, "ascii");
    tiff.writeUInt16LE(42, 2);
    tiff.writeUInt32LE(8, 4);
    tiff.writeUInt16LE(1, 8);
    tiff.writeUInt16LE(0x0112, 10);
    tiff.writeUInt16LE(3, 12);
    tiff.writeUInt32LE(1, 14);
    tiff.writeUInt16LE(6, 18);
    tiff.writeUInt32LE(0, 22);
    const exif = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
    const app1 = Buffer.alloc(4);
    app1[0] = 0xff;
    app1[1] = 0xe1;
    app1.writeUInt16BE(exif.length + 2, 2);
    const oriented = Buffer.concat([base.subarray(0, 2), app1, exif, base.subarray(2)]);
    assert.equal(readJpegOrientation(oriented), 6);
    const out = await convertUploadToJpeg(oriented);
    assert.equal(out.width, 200);
    assert.equal(out.height, 300);
  });

  it("reads dimensions from PNG/JPEG headers without sips", () => {
    assert.deepEqual(readImageSizeFromHeader(makePng(17, 9, [1, 2, 3])), { width: 17, height: 9 });
  });

  it("detects HEIC brand headers", () => {
    const header = Buffer.alloc(16);
    header.write("xxxxftypheic", 0, "ascii");
    assert.equal(isHeic(header), true);
    assert.equal(isHeic(Buffer.from("not-heic")), false);
  });

  it("accepts multipart photo upload through the web API", async () => {
    const app = await startTestApp();
    try {
      app.line.completeLogin();
      const cookie = await loginCookie(app);
      const png = makePng(32, 32, [0xaa, 0x00, 0x00]);
      const form = new FormData();
      form.append("photo", new Blob([png], { type: "image/png" }), "tiny.png");
      const res = await fetch(`${app.baseUrl}/api/chats/u-friend/photo`, {
        method: "POST",
        headers: { Cookie: cookie },
        body: form,
      });
      assert.equal(res.status, 200);
      assert.equal(app.line.sentImages.length, 1);
      const sent = (await res.json()) as { id: string };
      const media = await fetch(`${app.baseUrl}/api/media/${sent.id}`, {
        headers: { Cookie: cookie },
      });
      assert.equal(media.status, 200);
      const bytes = Buffer.from(await media.arrayBuffer());
      assert.equal(jpegMagicOk(bytes), true);
    } finally {
      await app.close();
    }
  });
});
