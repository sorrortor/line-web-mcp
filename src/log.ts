const SECRET_KEYS = [
  "token",
  "password",
  "secret",
  "authorization",
  "cookie",
  "auth",
  "refresh",
  "e2ee",
  "keymaterial",
  "pin",
];

function redactValue(key: string, value: unknown): unknown {
  const lower = key.toLowerCase();
  if (SECRET_KEYS.some((part) => lower.includes(part))) return "[redacted]";
  if (typeof value === "string" && value.length > 240) return `${value.slice(0, 80)}…`;
  return value;
}

export function logInfo(message: string, extra?: Record<string, unknown>): void {
  if (!extra) {
    console.log(`[line-web-mcp] ${message}`);
    return;
  }
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(extra)) safe[key] = redactValue(key, value);
  console.log(`[line-web-mcp] ${message}`, safe);
}

export function logError(message: string, error?: unknown): void {
  const detail =
    error instanceof Error ? error.message : error === undefined ? "" : String(error);
  console.error(`[line-web-mcp] ${message}${detail ? `: ${detail}` : ""}`);
}
