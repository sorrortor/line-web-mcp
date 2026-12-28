import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export function ensurePrivateDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  try {
    chmodSync(path, 0o700);
  } catch {
    // Best-effort on filesystems that ignore POSIX modes.
  }
}

export function chmodPrivate(path: string): void {
  if (!existsSync(path)) return;
  try {
    chmodSync(path, 0o600);
  } catch {
    // Best-effort.
  }
}

export function ensurePrivateFileParent(path: string): void {
  ensurePrivateDir(dirname(path));
}
