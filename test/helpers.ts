import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { hashPassword, type AppConfig } from "../src/config.ts";
import { ArchiveDb } from "../src/db.ts";
import { AuthService } from "../src/auth.ts";
import { MockLineRuntime } from "../src/line/mock.ts";
import { createAppServer } from "../src/http/app.ts";

export interface TestApp {
  baseUrl: string;
  password: string;
  mcpToken: string;
  db: ArchiveDb;
  line: MockLineRuntime;
  close: () => Promise<void>;
}

export async function startTestApp(options: { localNoAuth?: boolean; mcpReadOnly?: boolean; mcpEnabled?: boolean } = {}): Promise<TestApp> {
  const dataDir = mkdtempSync(join(tmpdir(), "lwm-"));
  const password = "test-password";
  const mcpToken = "mcp-test-token-value";
  const config: AppConfig = {
    host: "127.0.0.1",
    port: 0,
    dataDir,
    publicDir: join(process.cwd(), "public"),
    webPasswordHash: hashPassword(password),
    mcpBearerToken: mcpToken,
    sessionSecret: "session-secret-for-tests",
    cookieSecure: false,
    trustProxy: false,
    loginMaxAttempts: 3,
    loginWindowMs: 60_000,
    lineMinIntervalMs: 0,
    publicBaseUrl: "",
    localNoAuth: options.localNoAuth ?? false,
    mcpReadOnly: options.mcpReadOnly ?? true,
    mcpEnabled: options.mcpEnabled ?? true,
  };
  const db = new ArchiveDb(dataDir);
  const auth = new AuthService(config, db);
  const line = new MockLineRuntime(db, dataDir);
  const server = createAppServer({ config, db, auth, line });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    password,
    mcpToken,
    db,
    line,
    close: async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      db.close();
    },
  };
}

export async function loginCookie(app: TestApp): Promise<string> {
  const res = await fetch(`${app.baseUrl}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `password=${encodeURIComponent(app.password)}`,
    redirect: "manual",
  });
  const cookie = res.headers.get("set-cookie");
  if (!cookie) throw new Error("missing session cookie");
  return cookie.split(";")[0];
}

export { createServer };
