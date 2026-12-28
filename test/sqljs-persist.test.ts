import { existsSync, mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ArchiveDb, DEFAULT_ACCOUNT_ID } from "../src/db.ts";
import { CompatDatabase } from "../src/sqlite.ts";

describe("sql.js persistence", () => {
  it("persists writes across close and reopen, atomically, without WAL files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lwm-sqljs-"));
    const db = new ArchiveDb(dir);
    for (let i = 0; i < 99; i++) {
      db.upsertChat({
        id: `c-${i}`,
        name: `Chat ${i}`,
        kind: "user",
        lastMessageAt: 1000 + i,
        lastPreview: `preview ${i}`,
        unread: i % 3,
        updatedAt: 1000 + i,
      });
    }
    db.upsertMessage({
      id: "m-1",
      chatId: "c-1",
      fromId: "u-1",
      fromName: "A",
      isMine: false,
      contentType: "NONE",
      text: "สวัสดี sql.js",
      createdAt: 2000,
      mediaId: null,
    });
    db.close();

    const file = join(dir, "archive.sqlite");
    assert.equal(existsSync(file), true);
    assert.ok(statSync(file).size > 0);
    assert.equal(existsSync(`${file}.tmp`), false);
    assert.equal(existsSync(`${file}-wal`), false);

    const again = new ArchiveDb(dir);
    assert.equal(again.listChats("", DEFAULT_ACCOUNT_ID).length, 99);
    assert.equal(again.getMessage("m-1")?.text, "สวัสดี sql.js");
    const fk = again.db.prepare("PRAGMA foreign_keys").get() as Record<string, unknown>;
    assert.equal(Number(Object.values(fk)[0]), 1);
    again.close();
    assert.deepEqual(
      readdirSync(dir).filter((f) => f.endsWith(".tmp")),
      [],
    );
  });

  it("flushes debounced writes on process-exit style flush and reports changes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lwm-sqljs-"));
    const db = new ArchiveDb(dir);
    db.setKv("k", "v1");
    // Not closed: explicit flush must persist.
    db.flush();
    const raw = new CompatDatabase(join(dir, "archive.sqlite"));
    const row = raw.prepare("SELECT value FROM kv WHERE key = ?").get("k") as { value: string };
    assert.equal(row.value, "v1");
    const res = raw.prepare("UPDATE kv SET value = ? WHERE key = ?").run("v2", "k");
    assert.equal(res.changes, 1);
    raw.close();
    db.close();
  });
});
