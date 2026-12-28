// Runs the TypeScript test suite through tsx on Node 18 and Node 24.
// tsx needs esbuild's native binary. When dependencies were installed with
// omit=optional, the @esbuild/<platform> package is absent, so point esbuild at
// the binary that ships inside the esbuild package itself.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const env = { ...process.env };
const bundled = join(root, "node_modules", "esbuild", "bin", "esbuild");
if (!env.ESBUILD_BINARY_PATH && existsSync(bundled)) env.ESBUILD_BINARY_PATH = bundled;

const tests = readdirSync(join(root, "test"))
  .filter((f) => f.endsWith(".test.ts"))
  .sort()
  .map((f) => join("test", f));
const tsx = join(root, "node_modules", "tsx", "dist", "cli.mjs");
const result = spawnSync(
  process.execPath,
  [tsx, "--import", "./dist/node18-globals.js", "--test", ...tests, ...process.argv.slice(2)],
  { stdio: "inherit", env },
);
process.exit(result.status ?? 1);
