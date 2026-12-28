import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface AppConfig {
  host: string;
  port: number;
  dataDir: string;
  publicDir: string;
  webPasswordHash: string;
  mcpBearerToken: string;
  sessionSecret: string;
  cookieSecure: boolean;
  trustProxy: boolean;
  loginMaxAttempts: number;
  loginWindowMs: number;
  lineMinIntervalMs: number;
  publicBaseUrl: string;
  /** When true, the web UI and /api/* skip the web password (local/LAN use). /mcp still needs its Bearer token. */
  localNoAuth: boolean;
  /** When false, /mcp returns 404 and the stdio MCP refuses to start. */
  mcpEnabled: boolean;
  /** When true (default), MCP exposes only read-only tools. */
  mcpReadOnly: boolean;
}

function loadDotEnv(path: string): void {
  if (!existsSync(path)) return;
  const text = readFileSync(path, "utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export function hashPassword(password: string, salt = randomBytes(16)): string {
  const hash = scryptSync(password, salt, 32);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1], "hex");
  const expected = Buffer.from(parts[2], "hex");
  const actual = scryptSync(password, salt, expected.length);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

function required(name: string): string {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable ${name}`);
  }
  return value.trim();
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  loadDotEnv(resolve(process.cwd(), ".env"));

  const webPasswordHash =
    overrides.webPasswordHash ||
    process.env.WEB_PASSWORD_HASH ||
    (process.env.WEB_PASSWORD ? hashPassword(process.env.WEB_PASSWORD) : "");

  if (!webPasswordHash) {
    throw new Error("Set WEB_PASSWORD_HASH or WEB_PASSWORD");
  }

  const mcpBearerToken = overrides.mcpBearerToken || required("MCP_BEARER_TOKEN");
  const sessionSecret =
    overrides.sessionSecret || process.env.SESSION_SECRET || randomBytes(32).toString("hex");

  return {
    host: overrides.host || process.env.HOST || "0.0.0.0",
    port: overrides.port ?? Number(process.env.PORT || 3000),
    dataDir: overrides.dataDir || process.env.DATA_DIR || resolve(process.cwd(), "data"),
    publicDir: overrides.publicDir || process.env.PUBLIC_DIR || resolve(process.cwd(), "public"),
    webPasswordHash,
    mcpBearerToken,
    sessionSecret,
    cookieSecure:
      overrides.cookieSecure ??
      String(process.env.COOKIE_SECURE || "true").toLowerCase() !== "false",
    trustProxy:
      overrides.trustProxy ??
      String(process.env.TRUST_PROXY || "true").toLowerCase() !== "false",
    loginMaxAttempts: overrides.loginMaxAttempts ?? Number(process.env.LOGIN_MAX_ATTEMPTS || 8),
    loginWindowMs: overrides.loginWindowMs ?? Number(process.env.LOGIN_WINDOW_MS || 15 * 60 * 1000),
    lineMinIntervalMs:
      overrides.lineMinIntervalMs ?? Number(process.env.LINE_MIN_INTERVAL_MS || 350),
    publicBaseUrl: overrides.publicBaseUrl || process.env.PUBLIC_BASE_URL || "",
    mcpEnabled: String(process.env.MCP_ENABLED || "true").toLowerCase() !== "false",
    mcpReadOnly: String(process.env.MCP_READ_ONLY || "true").toLowerCase() !== "false",
    localNoAuth:
      overrides.localNoAuth ??
      ["true", "1", "yes"].includes(String(process.env.LOCAL_NO_AUTH || "").trim().toLowerCase()),
  };
}
