import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startTestApp, loginCookie } from "./helpers.ts";
import { attachmentDisposition, decodeMultipartFilename } from "../src/http/app.ts";
import { safeAttachmentName } from "../src/line/session.ts";
import { LineOaSession } from "../src/line/oa.ts";

describe("file attachments", () => {
  it("uploads a non-image file and downloads it with a Thai filename", async () => {
    const app = await startTestApp();
    try {
      app.line.completeLogin();
      const cookie = await loginCookie(app);
      const body = Buffer.from("%PDF-1.4 test file content");
      const form = new FormData();
      form.append("file", new Blob([body], { type: "application/pdf" }), "รายงานประจำปี.pdf");
      const res = await fetch(app.baseUrl + "/api/chats/u-friend/file", {
        method: "POST",
        headers: { Cookie: cookie },
        body: form,
      });
      assert.equal(res.status, 200);
      const sent = (await res.json()) as { id: string };
      assert.equal(app.line.sentFiles.length, 1);
      assert.equal(app.line.sentFiles[0].filename, "รายงานประจำปี.pdf");
      assert.equal(app.line.sentFiles[0].bytes, body.length);

      const list = await fetch(app.baseUrl + "/api/chats/u-friend/messages", { headers: { Cookie: cookie } });
      const data = (await list.json()) as { messages: Array<{ id: string; contentType: string; fileName?: string; fileSize?: number; mediaId?: string }> };
      const msg = data.messages.find((m) => m.id === sent.id);
      assert.ok(msg);
      assert.equal(msg!.contentType, "FILE");
      assert.equal(msg!.fileName, "รายงานประจำปี.pdf");
      assert.equal(msg!.fileSize, body.length);

      const dl = await fetch(app.baseUrl + "/api/media/" + encodeURIComponent(sent.id) + "?download=1", {
        headers: { Cookie: cookie },
      });
      assert.equal(dl.status, 200);
      const cd = dl.headers.get("content-disposition") || "";
      assert.match(cd, /^attachment;/);
      assert.match(cd, /filename\*=UTF-8''/);
      assert.ok(cd.includes(encodeURIComponent("รายงานประจำปี.pdf")));
      assert.equal(dl.headers.get("content-type"), "application/octet-stream");
      const bytes = Buffer.from(await dl.arrayBuffer());
      assert.deepEqual(bytes, body);
    } finally {
      await app.close();
    }
  });

  it("rejects a missing file with a Thai error", async () => {
    const app = await startTestApp();
    try {
      app.line.completeLogin();
      const cookie = await loginCookie(app);
      const form = new FormData();
      form.append("note", "no file");
      const res = await fetch(app.baseUrl + "/api/chats/u-friend/file", {
        method: "POST",
        headers: { Cookie: cookie },
        body: form,
      });
      assert.equal(res.status, 400);
      const data = (await res.json()) as { error: string };
      assert.match(data.error, /ไฟล์/);
    } finally {
      await app.close();
    }
  });

  it("builds RFC 5987 download headers and safe names", () => {
    const cd = attachmentDisposition("สรุป \"งบ\".xlsx");
    assert.match(cd, /filename="____ ____\.xlsx"/);
    assert.ok(cd.includes("filename*=UTF-8''" + encodeURIComponent("สรุป ") + "%22" + encodeURIComponent("งบ") + "%22.xlsx"));
    assert.equal(safeAttachmentName("../../etc/passwd"), "passwd");
    assert.equal(safeAttachmentName("C:\\temp\\a.docx"), "a.docx");
    assert.equal(decodeMultipartFilename("รายงาน.pdf"), "รายงาน.pdf");
  });

  it("explains that LINE OA cannot send generic files", async () => {
    assert.equal(typeof LineOaSession.prototype.sendFile, "function");
    await assert.rejects(
      () => LineOaSession.prototype.sendFile.call({}, "u1", { buffer: Buffer.from("x"), filename: "a.txt" }),
      /LINE OA/,
    );
  });

  it("adds a file attach button and file cards without Safari 13 incompatible syntax", () => {
    const html = readFileSync(join(process.cwd(), "src/http/html.ts"), "utf8");
    assert.match(html, /id="file-attach"[^>]*multiple/);
    assert.match(html, /แนบไฟล์/);
    const app = readFileSync(join(process.cwd(), "public/app.js"), "utf8");
    assert.match(app, /bubble-file/);
    assert.match(app, /\/file"/);
    assert.match(app, /กำลังส่งไฟล์ /);
    assert.equal(app.includes("?."), false);
    assert.equal(app.includes("??"), false);
  });
});
