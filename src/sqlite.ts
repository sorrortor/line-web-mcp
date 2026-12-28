/**
 * Pure WebAssembly SQLite (sql.js) with a small node:sqlite-compatible facade.
 *
 * sql.js keeps the whole database in memory, so writes are persisted back to the
 * file atomically (write <file>.tmp, then rename). No native addons are needed,
 * which lets the app run on macOS 10.13 High Sierra with Node 18/20.
 */
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import initSqlJs from "sql.js";
import type { BindParams, Database as SqlJsDatabase, SqlJsStatic, SqlValue } from "sql.js";
import { chmodPrivate } from "./secure-fs.js";

const require = createRequire(import.meta.url);

function locateWasm(file: string): string {
  // sql.js ships sql-wasm.wasm next to its JS entry (dist/).
  try {
    return join(dirname(require.resolve("sql.js")), file);
  } catch {
    return join(process.cwd(), "node_modules", "sql.js", "dist", file);
  }
}

const SQL: SqlJsStatic = await initSqlJs({ locateFile: locateWasm });

export type SqlParam = SqlValue | boolean | undefined;

export interface RunResult {
  changes: number;
  lastInsertRowid: number;
}

const PERSIST_DEBOUNCE_MS = 250;

const openDatabases = new Set<CompatDatabase>();
let exitHookInstalled = false;

function installExitHook(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  // Runs on normal exit and after the app's SIGINT/SIGTERM handler calls process.exit().
  process.on("exit", () => {
    for (const db of openDatabases) {
      try {
        db.flush();
      } catch {
        // Best effort during process exit.
      }
    }
  });
}

function normalizeParams(params: SqlParam[]): SqlValue[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    return p;
  });
}

function firstKeyword(sql: string): string {
  const m = /^\s*(?:--[^\n]*\n\s*)*([A-Za-z]+)/.exec(sql);
  return m ? m[1].toUpperCase() : "";
}

function isReadOnly(sql: string): boolean {
  const kw = firstKeyword(sql);
  if (kw === "SELECT" || kw === "EXPLAIN") return true;
  if (kw === "PRAGMA") return !sql.includes("=");
  if (kw === "WITH") return !/\b(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql);
  return false;
}

export class CompatStatement {
  constructor(
    private readonly owner: CompatDatabase,
    private readonly sql: string,
  ) {}

  private bind(stmt: ReturnType<SqlJsDatabase["prepare"]>, params: SqlParam[]): void {
    if (params.length > 0) stmt.bind(normalizeParams(params) as BindParams);
  }

  all(...params: SqlParam[]): Array<Record<string, unknown>> {
    const raw = this.owner.raw;
    const stmt = raw.prepare(this.sql);
    const rows: Array<Record<string, unknown>> = [];
    try {
      this.bind(stmt, params);
      while (stmt.step()) rows.push(stmt.getAsObject() as Record<string, unknown>);
    } finally {
      stmt.free();
    }
    if (!isReadOnly(this.sql)) this.owner.markDirty();
    return rows;
  }

  get(...params: SqlParam[]): Record<string, unknown> | undefined {
    const raw = this.owner.raw;
    const stmt = raw.prepare(this.sql);
    let row: Record<string, unknown> | undefined;
    try {
      this.bind(stmt, params);
      if (stmt.step()) row = stmt.getAsObject() as Record<string, unknown>;
    } finally {
      stmt.free();
    }
    if (!isReadOnly(this.sql)) this.owner.markDirty();
    return row;
  }

  run(...params: SqlParam[]): RunResult {
    const raw = this.owner.raw;
    const stmt = raw.prepare(this.sql);
    try {
      this.bind(stmt, params);
      while (stmt.step()) {
        // Drain any returned rows (e.g. RETURNING).
      }
    } finally {
      stmt.free();
    }
    const changes = raw.getRowsModified();
    const idRes = raw.exec("SELECT last_insert_rowid()");
    const lastInsertRowid = Number(idRes[0]?.values?.[0]?.[0] ?? 0);
    if (!isReadOnly(this.sql)) this.owner.markDirty();
    return { changes, lastInsertRowid };
  }
}

export class CompatDatabase {
  raw: SqlJsDatabase;
  private dirty = false;
  private closed = false;
  private txDepth = 0;
  private timer: NodeJS.Timeout | null = null;

  constructor(readonly path: string) {
    let data: Uint8Array | undefined;
    if (path !== ":memory:" && existsSync(path) && statSync(path).size > 0) {
      data = new Uint8Array(readFileSync(path));
    }
    this.raw = new SQL.Database(data);
    if (path !== ":memory:") {
      openDatabases.add(this);
      installExitHook();
    }
  }

  prepare(sql: string): CompatStatement {
    return new CompatStatement(this, sql);
  }

  exec(sql: string): void {
    const kw = firstKeyword(sql);
    this.raw.exec(sql);
    if (kw === "BEGIN" || kw === "SAVEPOINT") this.txDepth++;
    else if (kw === "COMMIT" || kw === "END" || kw === "ROLLBACK") this.txDepth = Math.max(0, this.txDepth - 1);
    if (!isReadOnly(sql)) this.markDirty();
  }

  markDirty(): void {
    if (this.path === ":memory:" || this.closed) return;
    this.dirty = true;
    if (this.txDepth > 0) return; // persisted after COMMIT/ROLLBACK
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      try {
        this.flush();
      } catch (error) {
        console.error("[db] failed to persist sqlite file", error);
      }
    }, PERSIST_DEBOUNCE_MS);
    this.timer.unref?.();
  }

  /** Write the database to disk atomically if there are unsaved changes. */
  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.dirty || this.path === ":memory:" || this.closed) return;
    const bytes = Buffer.from(this.raw.export());
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, bytes, { mode: 0o600 });
    renameSync(tmp, this.path);
    chmodPrivate(this.path);
    this.dirty = false;
  }

  close(): void {
    if (this.closed) return;
    this.flush();
    this.closed = true;
    openDatabases.delete(this);
    this.raw.close();
  }
}

/** Create (or overwrite) a SQLite file by running SQL against it. Used by tests/tools. */
export function writeSqliteFile(path: string, sql: string): void {
  const db = new CompatDatabase(existsSync(path) ? path : ":memory:");
  db.exec(sql);
  if (db.path === ":memory:") {
    writeFileSync(path, Buffer.from(db.raw.export()), { mode: 0o600 });
    db.raw.close();
  } else {
    db.close();
  }
}
