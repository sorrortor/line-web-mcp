import "./node18-globals.js";
import { loadConfig } from "./config.js";
import { ArchiveDb } from "./db.js";
import { AuthService } from "./auth.js";
import { AccountManager } from "./accounts/manager.js";
import { createAppServer } from "./http/app.js";
import { logError, logInfo } from "./log.js";
import { ensurePrivateDir } from "./secure-fs.js";

async function main(): Promise<void> {
  const config = loadConfig();
  ensurePrivateDir(config.dataDir);
  const db = new ArchiveDb(config.dataDir);
  const auth = new AuthService(config, db);
  const accounts = new AccountManager(db, {
    dataDir: config.dataDir,
    lineMinIntervalMs: config.lineMinIntervalMs,
    publicBaseUrl: config.publicBaseUrl,
  });
  await accounts.init();

  const line = accounts.getRuntime();
  const server = createAppServer({ config, db, auth, line, accounts });
  server.listen(config.port, config.host, () => {
    logInfo(`Listening on http://${config.host}:${config.port}`);
  });

  const shutdown = async () => {
    logInfo("Shutting down");
    server.close();
    await accounts.shutdown();
    db.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((error) => {
  logError("Fatal startup error", error);
  process.exit(1);
});
