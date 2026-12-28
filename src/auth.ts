import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AppConfig } from "./config.js";
import { verifyPassword } from "./config.js";
import type { ArchiveDb } from "./db.js";
import { SlidingWindowLimiter } from "./rate-limit.js";

const COOKIE = "lwm_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export class AuthService {
  readonly loginLimiter: SlidingWindowLimiter;

  constructor(
    private readonly config: AppConfig,
    private readonly db: ArchiveDb,
  ) {
    this.loginLimiter = new SlidingWindowLimiter(
      config.loginMaxAttempts,
      config.loginWindowMs,
    );
  }

  clientIp(req: IncomingMessage): string {
    if (this.config.trustProxy) {
      const forwarded = req.headers["x-forwarded-for"];
      if (typeof forwarded === "string" && forwarded.trim()) {
        return forwarded.split(",")[0].trim();
      }
    }
    return req.socket.remoteAddress || "unknown";
  }

  login(password: string, ip: string): { ok: true; cookie: string } | { ok: false; status: number; error: string } {
    if (!this.loginLimiter.allow(ip)) {
      return { ok: false, status: 429, error: "Too many login attempts. Try again later." };
    }
    if (!verifyPassword(password, this.config.webPasswordHash)) {
      return { ok: false, status: 401, error: "Invalid password." };
    }
    const id = randomBytes(32).toString("hex");
    this.db.createSession(id, SESSION_TTL_MS);
    return { ok: true, cookie: this.serializeCookie(id) };
  }

  logout(req: IncomingMessage): string {
    const id = this.readSessionId(req);
    if (id) this.db.deleteSession(id);
    return this.clearCookie();
  }

  isAuthenticated(req: IncomingMessage): boolean {
    if (this.config.localNoAuth) return true;
    const id = this.readSessionId(req);
    return Boolean(id && this.db.getSession(id));
  }

  checkMcpBearer(req: IncomingMessage): boolean {
    const header = req.headers.authorization || "";
    const prefix = "Bearer ";
    if (!header.startsWith(prefix)) return false;
    const token = header.slice(prefix.length).trim();
    const a = Buffer.from(token);
    const b = Buffer.from(this.config.mcpBearerToken);
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }

  private readSessionId(req: IncomingMessage): string | null {
    const raw = req.headers.cookie;
    if (!raw) return null;
    const parts = raw.split(";");
    for (const part of parts) {
      const [name, ...rest] = part.trim().split("=");
      if (name === COOKIE) {
        const value = rest.join("=");
        return this.unsign(value);
      }
    }
    return null;
  }

  private serializeCookie(sessionId: string): string {
    const signed = this.sign(sessionId);
    const flags = [
      `${COOKIE}=${signed}`,
      "Path=/",
      "HttpOnly",
      "SameSite=Lax",
      `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
    ];
    if (this.config.cookieSecure) flags.push("Secure");
    return flags.join("; ");
  }

  private clearCookie(): string {
    const flags = [`${COOKIE}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
    if (this.config.cookieSecure) flags.push("Secure");
    return flags.join("; ");
  }

  private sign(sessionId: string): string {
    const mac = createHmac("sha256", this.config.sessionSecret).update(sessionId).digest("hex");
    return `${sessionId}.${mac}`;
  }

  private unsign(value: string): string | null {
    const dot = value.lastIndexOf(".");
    if (dot <= 0) return null;
    const sessionId = value.slice(0, dot);
    const mac = value.slice(dot + 1);
    const expected = createHmac("sha256", this.config.sessionSecret).update(sessionId).digest("hex");
    const a = Buffer.from(mac);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return null;
    if (!timingSafeEqual(a, b)) return null;
    return sessionId;
  }
}

export function applySecurityHeaders(res: ServerResponse): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
}
