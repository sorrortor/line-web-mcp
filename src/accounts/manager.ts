import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_ACCOUNT_ID,
  type AccountRecord,
  type ArchiveDb,
} from "../db.js";
import { LineOaSession, validateOaCredentials, type PublicMediaEntry } from "../line/oa.js";
import { LineSession } from "../line/session.js";
import type { AccountKind, LineRuntime, LineState } from "../line/types.js";
import { logError } from "../log.js";

export interface PublicAccountSummary {
  id: string;
  kind: AccountKind;
  displayName: string;
  lineMid: string;
  state: LineState;
  detail: string;
  unreadTotal: number;
  webhookPath: string | null;
  webhookUrl: string | null;
  avatarUrl: string | null;
  isDefault: boolean;
}

export interface AccountManagerOptions {
  dataDir: string;
  lineMinIntervalMs: number;
  publicBaseUrl?: string;
  fetchImpl?: typeof fetch;
  createPersonalRuntime?: (account: AccountRecord) => LineRuntime;
}

export class AccountManager {
  private readonly runtimes = new Map<string, LineRuntime>();
  private readonly publicMedia = new Map<string, PublicMediaEntry>();
  private readonly publicBaseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly createPersonalRuntimeFn: (account: AccountRecord) => LineRuntime;

  constructor(
    private readonly db: ArchiveDb,
    private readonly options: AccountManagerOptions,
  ) {
    this.publicBaseUrl = String(options.publicBaseUrl || "").replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.createPersonalRuntimeFn =
      options.createPersonalRuntime ||
      ((account) =>
        new LineSession(this.db, this.options.dataDir, this.options.lineMinIntervalMs, {
          accountId: account.id,
          storagePath:
            account.id === DEFAULT_ACCOUNT_ID
              ? join(this.options.dataDir, "line-storage.json")
              : join(this.options.dataDir, "accounts", account.id, "line-storage.json"),
        }));
  }

  async init(): Promise<void> {
    let accounts = this.db.listAccounts();
    if (accounts.length === 0) {
      const defaultAccount: AccountRecord = {
        id: DEFAULT_ACCOUNT_ID,
        kind: "personal",
        displayName: "",
        lineMid: this.db.getKv("line_account_mid") || "",
        avatarUrl: "",
        oaChannelSecret: "",
        oaAccessToken: "",
        createdAt: Date.now(),
      };
      this.db.upsertAccount(defaultAccount);
      accounts = [defaultAccount];
    }

    const restoreTasks: Promise<void>[] = [];
    for (const account of accounts) {
      const rt = this.buildRuntime(account);
      this.runtimes.set(account.id, rt);
      restoreTasks.push(
        rt.restore().catch((error) => {
          logError(`Account ${account.id} restore failed`, error);
        }),
      );
    }
    await Promise.allSettled(restoreTasks);
  }

  private buildRuntime(account: AccountRecord): LineRuntime {
    if (account.kind === "oa") {
      return new LineOaSession(this.db, this.options.dataDir, account, {
        publicBaseUrl: this.publicBaseUrl,
        fetchImpl: this.fetchImpl,
        publicMedia: this.publicMedia,
      });
    }
    return this.createPersonalRuntimeFn(account);
  }

  getDefaultAccountId(): string {
    if (this.runtimes.has(DEFAULT_ACCOUNT_ID)) return DEFAULT_ACCOUNT_ID;
    const first = this.runtimes.keys().next().value;
    return first || DEFAULT_ACCOUNT_ID;
  }

  resolveAccountId(requested?: string | null): string {
    const clean = String(requested || "").trim();
    if (clean && this.runtimes.has(clean)) return clean;
    return this.getDefaultAccountId();
  }

  getRuntime(accountId?: string | null): LineRuntime {
    const id = this.resolveAccountId(accountId);
    const rt = this.runtimes.get(id);
    if (!rt) {
      throw new Error(`Account not found: ${id}`);
    }
    return rt;
  }

  getRuntimeExact(accountId: string): LineRuntime | null {
    return this.runtimes.get(accountId) || null;
  }

  getOaRuntime(accountId: string): LineOaSession | null {
    const rt = this.runtimes.get(accountId);
    return rt instanceof LineOaSession ? rt : null;
  }

  getPublicMedia(token: string): PublicMediaEntry | null {
    const entry = this.publicMedia.get(token);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.publicMedia.delete(token);
      return null;
    }
    return entry;
  }

  listAccounts(): PublicAccountSummary[] {
    const rows = this.db.listAccounts();
    return rows.map((row) => this.toPublicSummary(row));
  }

  private toPublicSummary(row: AccountRecord): PublicAccountSummary {
    const rt = this.runtimes.get(row.id);
    const st = rt ? rt.getPublicStatus() : null;
    const lineMid = (st && st.mid) || row.lineMid || "";
    const displayName =
      (st && st.displayName) ||
      row.displayName ||
      (row.kind === "oa" ? "LINE OA" : "LINE ส่วนตัว");
    const webhookPath = row.kind === "oa" ? `/webhook/line-oa/${encodeURIComponent(row.id)}` : null;
    const webhookUrl =
      webhookPath && this.publicBaseUrl ? `${this.publicBaseUrl}${webhookPath}` : null;
    const avatarUrl =
      row.kind === "oa"
        ? `/api/accounts/${encodeURIComponent(row.id)}/avatar`
        : lineMid
          ? `/api/avatar/${encodeURIComponent(lineMid)}?accountId=${encodeURIComponent(row.id)}`
          : null;

    return {
      id: row.id,
      kind: row.kind,
      displayName,
      lineMid,
      state: st ? st.state : "needs_login",
      detail: st ? st.detail : "",
      unreadTotal: this.db.getUnreadTotal(row.id),
      webhookPath,
      webhookUrl,
      avatarUrl,
      isDefault: row.id === DEFAULT_ACCOUNT_ID,
    };
  }

  async addPersonalAccount(displayName = ""): Promise<PublicAccountSummary> {
    const id = `personal-${randomBytes(4).toString("hex")}`;
    const record: AccountRecord = {
      id,
      kind: "personal",
      displayName: displayName.trim(),
      lineMid: "",
      avatarUrl: "",
      oaChannelSecret: "",
      oaAccessToken: "",
      createdAt: Date.now(),
    };
    this.db.upsertAccount(record);
    const rt = this.buildRuntime(record);
    this.runtimes.set(id, rt);
    await rt.restore().catch(() => {});
    return this.toPublicSummary(record);
  }

  async addOaAccount(input: {
    name?: string;
    channelAccessToken: string;
    channelSecret: string;
  }): Promise<PublicAccountSummary> {
    const token = String(input.channelAccessToken || "").trim();
    const secret = String(input.channelSecret || "").trim();
    if (!token || !secret) {
      throw new Error("กรุณาระบุ Channel Access Token และ Channel Secret");
    }
    const info = await validateOaCredentials(token, this.fetchImpl);
    const id = `oa-${randomBytes(4).toString("hex")}`;
    const record: AccountRecord = {
      id,
      kind: "oa",
      displayName: String(input.name || "").trim() || info.displayName,
      lineMid: info.userId,
      avatarUrl: info.pictureUrl || "",
      oaChannelSecret: secret,
      oaAccessToken: token,
      createdAt: Date.now(),
    };
    this.db.upsertAccount(record);
    const rt = this.buildRuntime(record);
    this.runtimes.set(id, rt);
    await rt.restore();
    const updated = this.db.getAccount(id) || record;
    return this.toPublicSummary(updated);
  }

  async removeAccount(id: string): Promise<boolean> {
    const existing = this.db.getAccount(id);
    if (!existing) return false;
    const rt = this.runtimes.get(id);
    if (rt) {
      await rt.shutdown().catch(() => {});
      this.runtimes.delete(id);
    }
    this.db.deleteAccount(id);
    if (existing.kind === "personal" && id !== DEFAULT_ACCOUNT_ID) {
      try {
        rmSync(join(this.options.dataDir, "accounts", id), { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
    // Ensure at least one account slot always exists
    if (this.db.listAccounts().length === 0) {
      const fresh: AccountRecord = {
        id: DEFAULT_ACCOUNT_ID,
        kind: "personal",
        displayName: "",
        lineMid: "",
        avatarUrl: "",
        oaChannelSecret: "",
        oaAccessToken: "",
        createdAt: Date.now(),
      };
      this.db.upsertAccount(fresh);
      const freshRt = this.buildRuntime(fresh);
      this.runtimes.set(fresh.id, freshRt);
      await freshRt.restore().catch(() => {});
    }
    return true;
  }

  async shutdown(): Promise<void> {
    const tasks: Promise<void>[] = [];
    for (const rt of this.runtimes.values()) {
      tasks.push(rt.shutdown().catch(() => {}));
    }
    await Promise.allSettled(tasks);
  }
}
