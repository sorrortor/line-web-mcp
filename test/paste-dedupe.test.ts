import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";

const app = readFileSync(join(process.cwd(), "public/app.js"), "utf8");

function slice(from: string, to: string): string {
  const a = app.indexOf(from);
  const b = app.indexOf(to, a);
  assert.ok(a !== -1 && b !== -1, "missing " + from);
  return app.slice(a, b);
}

type FakeFile = { name: string; size: number; type: string; lastModified: number };

function file(name: string, size: number, type: string, lastModified: number): FakeFile {
  return { name, size, type, lastModified };
}

function item(f: FakeFile | null, type: string, kind = "file") {
  return { kind, type, getAsFile: () => f };
}

function loadClipboardFns() {
  const src =
    slice("  function isImageFile(file) {", "  function formatFileSize(") +
    slice("  function fileKey(file) {", "  function composerVisible() {") +
    "\nthis.imagesFromClipboard = imagesFromClipboard;";
  const ctx: Record<string, unknown> = {};
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return ctx.imagesFromClipboard as (cd: unknown) => FakeFile[];
}

function loadPasteHandler() {
  const src =
    slice("  function isImageFile(file) {", "  function formatFileSize(") +
    slice("  function fileKey(file) {", "  function composerVisible() {") +
    slice("  function composerVisible() {", "  function onPasteImage(event) {") +
    slice("  function onPasteImage(event) {", "  function dragHasFiles(event) {") +
    "\nthis.onPasteImage = onPasteImage; this.staged = function () { return staged; };";
  const ctx: Record<string, unknown> = {
    window: {},
    currentChatId: "c1",
    composer: { className: "composer" },
    stagedSending: false,
    pasteCalls: [] as FakeFile[][],
  };
  ctx.appendStagedImages = (files: FakeFile[]) => {
    (ctx.pasteCalls as FakeFile[][]).push(files);
    return files.length;
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  return {
    onPaste: ctx.onPasteImage as (e: unknown) => void,
    staged: () => ctx.pasteCalls as FakeFile[][],
  };
}

describe("Paste image dedupe in the web client", () => {
  it("queues one image when Chrome lists it in both files and items with lastModified 1 ms apart", () => {
    const imagesFromClipboard = loadClipboardFns();
    const fromFiles = file("image.png", 976244, "image/png", 1798444340837);
    const fromItems = file("image.png", 976244, "image/png", 1798444340838);
    const out = imagesFromClipboard({ files: [fromFiles], items: [item(fromItems, "image/png")] });
    assert.equal(out.length, 1);
    assert.equal(out[0], fromFiles);
  });

  it("falls back to items only when files has no image, and keeps one of png + tiff representations", () => {
    const imagesFromClipboard = loadClipboardFns();
    const png = file("image.png", 70000, "image/png", 10);
    const tiff = file("image.tiff", 4000000, "image/tiff", 11);
    const out = imagesFromClipboard({
      files: [],
      items: [item(null, "text/plain", "string"), item(tiff, "image/tiff"), item(png, "image/png")],
    });
    assert.equal(out.length, 1);
    assert.equal(out[0], png);
  });

  it("collapses png + tiff representations even when they are listed in files", () => {
    const imagesFromClipboard = loadClipboardFns();
    const png = file("image.png", 70000, "image/png", 10);
    const tiff = file("image.tiff", 4000000, "image/tiff", 10);
    const out = imagesFromClipboard({ files: [tiff, png], items: [item(tiff, "image/tiff"), item(png, "image/png")] });
    assert.equal(out.length, 1);
    assert.equal(out[0], png);
  });

  it("keeps every distinct image file copied together in Finder", () => {
    const imagesFromClipboard = loadClipboardFns();
    const a = file("Screenshot 1.png", 1000, "image/png", 5);
    const b = file("Screenshot 2.png", 2000, "image/png", 6);
    const c = file("photo.jpg", 3000, "image/jpeg", 7);
    const out = imagesFromClipboard({
      files: [a, b, c],
      items: [item(a, "image/png"), item(b, "image/png"), item(c, "image/jpeg")],
    });
    assert.equal(out.length, 3);
    assert.equal(out[0], a);
    assert.equal(out[1], b);
    assert.equal(out[2], c);
  });

  it("handles one paste event only once when nested paste listeners all receive it", () => {
    const h = loadPasteHandler();
    const f = file("image.png", 500, "image/png", 1);
    const event = {
      clipboardData: { files: [f], items: [item(file("image.png", 500, "image/png", 2), "image/png")] },
      preventDefault: () => {},
    };
    // textarea -> composer -> messages -> thread: the same event bubbles through 4 listeners.
    h.onPaste(event);
    h.onPaste(event);
    h.onPaste(event);
    h.onPaste(event);
    assert.equal(h.staged().length, 1);
    assert.equal(h.staged()[0].length, 1);
  });

  it("binds the paste listener in one place", () => {
    const binds = app.match(/addEventListener\("paste"/g) || [];
    assert.equal(binds.length, 1);
    assert.match(app, /if \(event\.__linePasteHandled\) return;/);
  });
});

