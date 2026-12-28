// Node 18 (MacBook Pro 2011 / macOS 10.13) lacks some Web globals that Node 19/20+
// expose by default:
// - `crypto` (Web Crypto) unless --experimental-global-webcrypto is passed.
//   The MCP SDK calls crypto.randomUUID(); LINEJS uses globalThis.crypto.subtle.
// - `File` (added as a global in Node 20). LINEJS constructs `new File(...)`.
// Install Node's own implementations when they are missing. No-op on Node 24.
import { webcrypto } from "node:crypto";
import { File as NodeFile } from "node:buffer";

function defineGlobal(name: string, value: unknown): void {
  if (typeof (globalThis as Record<string, unknown>)[name] === "undefined") {
    Object.defineProperty(globalThis, name, {
      value,
      configurable: true,
      enumerable: true,
      writable: true,
    });
  }
}

defineGlobal("crypto", webcrypto);
defineGlobal("File", NodeFile);

export {};
