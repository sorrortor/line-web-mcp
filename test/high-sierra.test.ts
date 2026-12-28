import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

const files = ["public/app.js", "public/status.js", "public/styles.css"];

describe("High Sierra client compatibility", () => {
  it("avoids syntax and CSS that Safari 13 cannot parse", () => {
    for (const file of files) {
      const text = readFileSync(join(process.cwd(), file), "utf8");
      assert.equal(text.includes("?."), false, `${file} uses optional chaining`);
      assert.equal(text.includes("??"), false, `${file} uses nullish coalescing`);
      assert.equal(/\bBigInt\b/.test(text), false, `${file} uses BigInt`);
      assert.equal(/:has\(/.test(text), false, `${file} uses :has()`);
      assert.equal(/\bgap\s*:/.test(text), false, `${file} uses flex/grid gap`);
      assert.equal(/<dialog/i.test(text), false, `${file} uses dialog`);
    }
  });

  it("keeps polling in the 3-5s window", () => {
    const app = readFileSync(join(process.cwd(), "public/app.js"), "utf8");
    const status = readFileSync(join(process.cwd(), "public/status.js"), "utf8");
    assert.match(app, /setInterval\(tick, 4000\)/);
    assert.match(status, /setInterval\(refresh, 3000\)/);
  });
});
