import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { BaseClient } from "@evex-dev/linejs/base";
import { Protocols } from "@evex-dev/linejs/thrift";
import { ArchiveDb } from "../src/db.ts";
import { LineSession, buildMentionMetadata, parseMentionRanges } from "../src/line/session.ts";
import type { MentionInput } from "../src/line/types.ts";
import { startTestApp } from "./helpers.ts";

const alice = "u" + "a".repeat(32);
const bob = "u" + "b".repeat(32);
const chatId = "c" + "c".repeat(32);

type Entry = { S: string; E: string; M?: string; A?: string };

function sample(parts: Array<string | { label: string; mid?: string; all?: boolean }>) {
  let text = "";
  const mentions: MentionInput[] = [];
  const labels: string[] = [];
  for (const p of parts) {
    const value = typeof p === "string" ? p : p.label;
    if (typeof p !== "string") {
      const start = text.length;
      const end = start + value.length;
      mentions.push(p.all ? { all: true, start, end } : { mid: p.mid!, start, end });
      labels.push(value);
    }
    text += value;
  }
  return { text, mentions, labels };
}

const A = { label: "@Alice 😀", mid: alice };
const B = { label: "@คุณบี", mid: bob };
const ALL = { label: "@All", all: true };

const cases = [
  {
    name: "multiple mentions at the end",
    ...sample([
      "ได้รับข้อมูลแล้วครับ มีคำถาม 2 เรื่อง\n",
      "ราคาสีสเปรย์ (18 เบอร์ยังเป็น 60 ฿) 😀\n",
      "ราคาชุดสี A+B / โหล (-DZ) 👨‍👩‍👧‍👦\n",
      A, " ", B, " ", ALL,
    ]),
  },
  {
    name: "mentions at start and middle",
    ...sample([A, " สวัสดีครับ 😀\nราคา 60 ฿ ", B, " และ ", ALL, "\nตรวจสอบด้วยครับ 👍🏽"]),
  },
];

function verify(json: string, text: string, mentions: MentionInput[], labels: string[]) {
  assert.equal(typeof json, "string");
  const parsed = JSON.parse(json) as { MENTIONEES: Entry[] };
  const expected = mentions.map((m) =>
    m.all
      ? { S: String(m.start), E: String(m.end), A: "1" }
      : { S: String(m.start), E: String(m.end), M: m.mid },
  );
  assert.deepEqual(parsed, { MENTIONEES: expected });
  parsed.MENTIONEES.forEach((m, i) => {
    assert.equal(typeof m.S, "string");
    assert.equal(typeof m.E, "string");
    const s = Number(m.S);
    const e = Number(m.E);
    assert.ok(0 <= s && s < e && e <= text.length);
    assert.equal(text.slice(s, e), labels[i]);
  });
}

describe("Multiline Thai mention payloads", () => {
  for (const c of cases) {
    it("trims and preserves UTF-16 mention ranges: " + c.name, async () => {
      const app = await startTestApp({ localNoAuth: true });
      try {
        app.line.state = "ready";
        app.db.upsertChat({ id: chatId, name: "Test group", kind: "group", lastMessageAt: 1000, lastPreview: "", unread: 0, updatedAt: 1 });
        const leading = " \n\t\u00a0";
        const raw = leading + c.text + " \n ";
        const mentions = c.mentions.map((m) => ({
          ...m,
          start: m.start + leading.length,
          end: m.end + leading.length,
        }));
        const res = await fetch(app.baseUrl + "/api/chats/" + chatId + "/messages", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            text: raw,
            mentions: [
              ...mentions,
              { mid: alice, start: null, end: 5 },
              { mid: alice, start: leading.length, end: raw.length + 10 },
            ],
          }),
        });
        assert.equal(res.status, 200);
        assert.equal(app.line.sentMentions.length, 1);
        const sent = app.line.sentMentions[0];
        assert.deepEqual(sent.mentions, c.mentions);
        assert.equal(app.line.sentTexts[0].text, c.text);
        verify(buildMentionMetadata(c.text, sent.mentions)!, c.text, c.mentions, c.labels);
        const stored = app.db.listMessages(chatId, 10);
        assert.equal(stored[stored.length - 1].text, c.text);
      } finally {
        await app.close();
      }
    });

    for (const mode of ["e2ee", "plain"] as const) {
      it("sends intact text through linejs (" + mode + "): " + c.name, async () => {
        const dir = mkdtempSync(join(tmpdir(), "lwm-mention-"));
        const db = new ArchiveDb(dir);
        try {
          const base: any = new BaseClient({
            device: "ANDROIDSECONDARY",
            fetch: (() => { throw new Error("Network is disabled in this test"); }) as never,
          });
          const key = Buffer.alloc(32, 7);
          const self = "u" + "d".repeat(32);
          base.getReqseq = async () => 1;
          base.e2ee.encryptE2EEMessage = async (_to: string, text: string) =>
            base.e2ee.encryptE2EETextMessage(1, 2, key, 2, text, chatId, self);

          const wire: Array<Record<number, any>> = [];
          base.request.request = async (request: any, method: string, protocol: number) => {
            if (method === "sendChatChecked") return {};
            assert.equal(method, "sendMessage");
            const fields: Record<number, any> = {};
            const message = request.find((f: any) => f[1] === 2)[2];
            for (const f of message) fields[f[1]] = f[0] === 13 ? f[2][2] : f[0] === 15 ? f[2][1] : f[2];
            const encoded = base.thrift.writeThrift(request, method, (Protocols as any)[protocol]);
            if (mode === "plain" && fields[20]) throw new Error("Unexpected encrypted fallback");
            if (mode === "plain" && fields[18].e2eeVersion) throw new Error("E2EE unavailable");
            assert.ok(Buffer.from(encoded).includes(Buffer.from(fields[18].MENTION, "utf8")), "Thrift payload contains mention metadata");
            wire.push(fields);
            const text = fields[20] ? decrypt(fields[20], fields[18]) : fields[10];
            return { id: "1001", from: self, to: chatId, text, contentType: "NONE", contentMetadata: fields[18], createdTime: Date.now() };
          };
          const decrypt = (chunks: Buffer[], meta: Record<string, string>) => {
            const aad = base.e2ee.generateAAD(chatId, self, 1, 2, 2, 0);
            const decipher = createDecipheriv("aes-256-gcm", base.e2ee.getSHA256Sum(key, chunks[0], Buffer.from("Key")), chunks[2]);
            decipher.setAAD(aad);
            const enc = chunks[1];
            decipher.setAuthTag(enc.subarray(enc.length - 16));
            const plain = JSON.parse(Buffer.concat([decipher.update(enc.subarray(0, enc.length - 16)), decipher.final()]).toString("utf8"));
            assert.deepEqual(plain, { text: c.text });
            assert.equal(meta.e2eeVersion, "2");
            return plain.text as string;
          };
          if (mode === "plain") {
            base.e2ee.encryptE2EEMessage = async () => { throw new Error("E2EE unavailable"); };
          }

          const session: any = new LineSession(db, dir, 0);
          session.client = { base };
          session.state = "ready";
          session.mid = self;
          const result = await session.sendText(chatId, c.text, c.mentions);
          assert.equal(wire.length, 1);
          const fields = wire[0];
          if (mode === "e2ee") {
            assert.equal(fields[10], undefined);
            assert.equal(decrypt(fields[20], fields[18]), c.text);
          } else {
            assert.equal(fields[20], undefined);
            assert.equal(fields[10], c.text);
            assert.equal(fields[18].e2eeVersion, undefined);
          }
          verify(fields[18].MENTION, c.text, c.mentions, c.labels);
          const stored = db.listMessages(chatId, 10).find((m) => m.id === result.id)!;
          assert.equal(stored.text, c.text);
          assert.deepEqual(parseMentionRanges(stored.mentionJson).map((m) => c.text.slice(m.start, m.end)), c.labels);
        } finally {
          db.close();
        }
      });
    }
  }

  it("drops overlapping mentions and ranges that do not match whole @ labels", () => {
    const text = "😀 @Alice @Bob";
    const a = text.indexOf("@Alice");
    const b = text.indexOf("@Bob");
    const result = buildMentionMetadata(text, [
      { mid: bob, start: b, end: text.length },
      { mid: alice, start: a, end: a + 6 },
      { mid: bob, start: a + 1, end: a + 6 },
      { mid: bob, start: a, end: b + 2 },
      { mid: alice, start: b, end: b + 1.5 },
    ]);
    assert.deepEqual(JSON.parse(result!), {
      MENTIONEES: [
        { S: String(a), E: String(a + 6), M: alice },
        { S: String(b), E: String(text.length), M: bob },
      ],
    });
    const emoji = "@😀!";
    assert.equal(buildMentionMetadata(emoji, [{ mid: alice, start: 0, end: 2 }]), null);
    assert.equal(buildMentionMetadata(emoji, [{ mid: alice, start: -1, end: 1 }]), null);
    assert.equal(buildMentionMetadata(emoji, [{ mid: alice, start: 1, end: 1 }]), null);
  });

  it("frontend collects trimmed mentions without overlapping ranges", () => {
    const source = readFileSync(join(process.cwd(), "public/app.js"), "utf8");
    const begin = source.indexOf("  function collectMentions(");
    const end = source.indexOf("  function renderTextWithMentions(", begin);
    assert.ok(begin >= 0 && end > begin);
    for (const c of cases) {
      const leading = "  \n";
      const raw = leading + c.text + "  ";
      const tracked = c.mentions.slice().reverse().map((m, j) => {
        const i = c.mentions.length - 1 - j;
        return { mid: m.mid || "", all: Boolean(m.all), label: c.labels[i], start: m.start + leading.length };
      });
      const context: any = { trackedMentions: tracked };
      runInNewContext(source.slice(begin, end), context);
      const collected = JSON.parse(JSON.stringify(context.collectMentions(raw, raw.trim())));
      assert.deepEqual(collected, c.mentions.map((m) =>
        m.all ? { start: m.start, end: m.end, all: true } : { start: m.start, end: m.end, mid: m.mid },
      ));
    }
    const context: any = {
      trackedMentions: [
        { mid: alice, all: false, label: "@Alice", start: 0 },
        { mid: bob, all: false, label: "@Alice", start: 0 },
      ],
    };
    runInNewContext(source.slice(begin, end), context);
    assert.deepEqual(
      JSON.parse(JSON.stringify(context.collectMentions("@Alice", "@Alice"))),
      [{ start: 0, end: 6, mid: alice }],
    );
  });
});

describe("Message bubble alignment", () => {
  it("left-aligns text in incoming and outgoing bubbles while keeping outgoing bubbles on the right", () => {
    const css = readFileSync(join(process.cwd(), "public/styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const rules: Array<{ selectors: string[]; body: string }> = [];
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(css))) {
      rules.push({ selectors: match[1].split(",").map((s) => s.trim()), body: match[2] });
    }
    const declarations = (selector: string) =>
      rules.filter((r) => r.selectors.includes(selector)).map((r) => r.body).join(";");
    for (const selector of [
      ".bubble",
      ".bubble-stack-mine .bubble",
      ".bubble-stack-other .bubble",
      ".bubble-stack-mine .quote-block",
      ".bubble-stack-other .quote-block",
      ".bubble .mention-tag",
    ]) {
      assert.match(declarations(selector), /text-align\s*:\s*left\s*;/, selector);
    }
    assert.match(declarations(".msg-row.mine"), /justify-content\s*:\s*flex-end/);
    assert.match(declarations(".msg-row.mine .msg-col"), /align-items\s*:\s*flex-end/);
    assert.match(declarations(".bubble-stack-mine .msg-bubble-line"), /justify-content\s*:\s*flex-end/);
    assert.match(declarations(".msg-meta"), /align-items\s*:\s*flex-end/);
    for (const r of rules) {
      if (r.selectors.some((s) => /(?:^|\s)\.bubble(?:\.|$|:)/.test(s))) {
        assert.doesNotMatch(r.body, /text-align\s*:\s*right/);
      }
    }
  });
});
