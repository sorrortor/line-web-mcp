import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { writeSqliteFile } from "../src/sqlite.ts";
import { ArchiveDb } from "../src/db.ts";
import { startTestApp } from "./helpers.ts";

describe("Per-account chat folders (account_mid)", () => {
  it("isolates folders by LINE account mid", () => {
    const db = new ArchiveDb(mkdtempSync(join(tmpdir(), "lwm-acct-")));
    const a = db.createFolder("TOA", ["c-1"], "u-account-a");
    const b = db.createFolder("Card", ["c-2"], "u-account-b");
    assert.equal(a.accountMid, "u-account-a");
    assert.deepEqual(db.listFolders("u-account-a").map((f) => f.name), ["TOA"]);
    assert.deepEqual(db.listFolders("u-account-b").map((f) => f.name), ["Card"]);
    assert.equal(db.listFolders("").length, 0);
    assert.equal(db.listFolders().length, 2);

    // Other account cannot read, update or delete
    assert.equal(db.getFolder(a.id, "u-account-b"), null);
    assert.equal(db.updateFolder(a.id, "Hacked", [], "u-account-b"), null);
    assert.equal(db.deleteFolder(a.id, "u-account-b"), false);
    assert.equal(db.getFolder(a.id, "u-account-a")?.name, "TOA");

    const upd = db.updateFolder(b.id, "Cards", ["c-2", "c-3"], "u-account-b");
    assert.equal(upd?.name, "Cards");
    assert.equal(db.deleteFolder(b.id, "u-account-b"), true);
    db.close();
  });

  it("migrates a legacy chat_folders table and backfills rows to the recorded account", () => {
    const dir = mkdtempSync(join(tmpdir(), "lwm-legacy-"));
    const rawPath = join(dir, "archive.sqlite");
    writeSqliteFile(rawPath, 
      "CREATE TABLE chat_folders (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0);" +
        "CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);" +
        "INSERT INTO chat_folders (id, name) VALUES ('f-legacy', 'TOAC');" +
        "INSERT INTO kv (key, value) VALUES ('line_account_mid', 'u-old-account');",
    );

    const db = new ArchiveDb(dir);
    const cols = db.db.prepare("PRAGMA table_info(chat_folders)").all() as Array<{ name: string }>;
    assert.ok(cols.some((c) => c.name === "account_mid"));
    const mine = db.listFolders("u-old-account");
    assert.equal(mine.length, 1);
    assert.equal(mine[0].name, "TOAC");
    assert.equal(db.listFolders("u-other").length, 0);
    db.close();

    // Re-opening is idempotent
    const again = new ArchiveDb(dir);
    assert.equal(again.listFolders("u-old-account").length, 1);
    again.close();
  });

  it("claims unscoped legacy folders when an account logs in", () => {
    const db = new ArchiveDb(mkdtempSync(join(tmpdir(), "lwm-claim-")));
    db.createFolder("Legacy", []);
    assert.equal(db.listFolders("").length, 1);
    db.setActiveAccountMid("u-now");
    assert.equal(db.listFolders("").length, 0);
    assert.equal(db.listFolders("u-now").length, 1);
    assert.equal(db.getKv("line_account_mid"), "u-now");
    db.close();
  });

  it("serves /api/folders scoped to the logged-in account", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.completeLogin();
      const post = await fetch(app.baseUrl + "/api/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "TOA", chatIds: ["c-work"] }),
      });
      assert.equal(post.status, 201);
      const { folder } = (await post.json()) as { folder: { id: string; accountMid: string } };
      assert.equal(folder.accountMid, "u-self");

      // Folder owned by another account is invisible and cannot be modified
      const other = app.db.createFolder("Other", [], "u-someone-else");
      const get = await fetch(app.baseUrl + "/api/folders");
      assert.equal(get.status, 200);
      const list = (await get.json()) as { folders: Array<{ id: string }>; accountMid: string };
      assert.equal(list.accountMid, "u-self");
      assert.deepEqual(list.folders.map((f) => f.id), [folder.id]);

      const put = await fetch(app.baseUrl + "/api/folders/" + other.id, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "X", chatIds: [] }),
      });
      assert.equal(put.status, 404);
      const del = await fetch(app.baseUrl + "/api/folders/" + other.id, { method: "DELETE" });
      assert.equal(del.status, 404);
      assert.equal(app.db.getFolder(other.id)?.name, "Other");
    } finally {
      await app.close();
    }
  });
});

describe("Multi-image staging in the web client", () => {
  const app = readFileSync(join(process.cwd(), "public/app.js"), "utf8");
  const html = readFileSync(join(process.cwd(), "src/http/html.ts"), "utf8");
  const css = readFileSync(join(process.cwd(), "public/styles.css"), "utf8");

  it("allows picking multiple images and renders a thumbnail strip", () => {
    assert.match(html, /<input id="photo" name="photo" type="file" accept="image\/\*" multiple>/);
    assert.match(html, /id="attach-preview-strip"/);
    assert.match(html, /id="attach-preview-clear"/);
    assert.match(html, /ล้างทั้งหมด/);
    assert.match(css, /\.attach-preview-strip \{[^}]*overflow-x: auto/);
    assert.match(css, /\.attach-thumb \{[^}]*width: 64px/);
  });

  it("collects every clipboard image, dedupes, and appends to the staged list", () => {
    assert.match(app, /var stagedImages = \[\]/);
    assert.match(app, /function imagesFromClipboard\(cd\)/);
    assert.match(app, /function appendStagedImages\(files\)/);
    assert.match(app, /appendStagedImages\(files\);/);
    assert.match(app, /appendStagedImages\(images\);/);
    assert.match(app, /URL\.revokeObjectURL/);
    assert.match(app, /กำลังส่งรูป /);
    assert.equal(/\bstagedImage\b/.test(app), false);
  });
});
