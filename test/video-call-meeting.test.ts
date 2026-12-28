import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import WebSocket from "ws";
import { VoiceCallManager } from "../src/line/call-manager.ts";
import { PlanetTransport } from "@evex-dev/linejs/call";
import {
  FALLBACK_VIDEO_THUMB_JPEG,
  detectVideoMime,
  extractVideoMetaAndThumbnail,
  parseMp4DurationMs,
} from "../src/media/video.ts";
import { loginCookie, startTestApp } from "./helpers.ts";
import { parseGroupCallUrlResponse } from "../src/line/session.ts";

function buildMinimalMp4WithDuration(durationSec: number): Buffer {
  // ftyp box (24 bytes)
  const ftyp = Buffer.alloc(24);
  ftyp.writeUInt32BE(24, 0);
  ftyp.write("ftypmp42", 4, "ascii");
  ftyp.write("mp42isom", 16, "ascii");

  // mvhd box (version 0, 108 bytes total)
  const mvhd = Buffer.alloc(108);
  mvhd.writeUInt32BE(108, 0);
  mvhd.write("mvhd", 4, "ascii");
  mvhd[8] = 0; // version 0
  mvhd.writeUInt32BE(1000, 20); // timescale = 1000
  mvhd.writeUInt32BE(Math.round(durationSec * 1000), 24); // duration in timescale units

  // moov box wrapping mvhd
  const moov = Buffer.alloc(8 + mvhd.length);
  moov.writeUInt32BE(moov.length, 0);
  moov.write("moov", 4, "ascii");
  mvhd.copy(moov, 8);

  return Buffer.concat([ftyp, moov, Buffer.from("0123456789abcdef-video-bytes", "ascii")]);
}

function buildMultipart(fieldName: string, filename: string, contentType: string, payload: Buffer): { body: Buffer; header: string } {
  const boundary = "----LineVideoTestBoundary12345";
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    "utf8",
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return {
    body: Buffer.concat([head, payload, tail]),
    header: `multipart/form-data; boundary=${boundary}`,
  };
}

describe("Video playback/upload, Voice Call, and LINE Meeting (LWM-003)", () => {
  it("extracts MP4 mvhd duration and produces valid JPEG thumbnail fallback", async () => {
    const mp4 = buildMinimalMp4WithDuration(12.5);
    assert.equal(detectVideoMime("clip.mp4", mp4), "video/mp4");
    assert.equal(parseMp4DurationMs(mp4), 12500);

    const meta = await extractVideoMetaAndThumbnail(mp4, "clip.mp4");
    assert.equal(meta.mimeType, "video/mp4");
    assert.equal(meta.durationMs, 12500);
    assert.ok(meta.thumbnail.length > 20);
    assert.equal(meta.thumbnail[0], 0xff);
    assert.equal(meta.thumbnail[1], 0xd8);
    assert.equal(FALLBACK_VIDEO_THUMB_JPEG[0], 0xff);
    assert.equal(FALLBACK_VIDEO_THUMB_JPEG[1], 0xd8);
  });

  it("uploads video, streams with HTTP 206 Range, supports album video 206, and forwards video", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.completeLogin();
      const mp4 = buildMinimalMp4WithDuration(5);
      const mp = buildMultipart("video", "demo-clip.mp4", "video/mp4", mp4);

      const uploadRes = await fetch(`${app.baseUrl}/api/chats/u-alice/video`, {
        method: "POST",
        headers: { "Content-Type": mp.header },
        body: mp.body,
      });
      assert.equal(uploadRes.status, 200);
      const uploaded = (await uploadRes.json()) as { id: string; durationMs: number | null };
      assert.ok(uploaded.id);
      assert.equal(uploaded.durationMs, 5000);
      assert.equal(app.line.sentVideos.length, 1);
      assert.equal(app.line.sentVideos[0].filename, "demo-clip.mp4");

      // Stream video with HTTP 206 Range
      const rangeRes = await fetch(`${app.baseUrl}/api/media/${encodeURIComponent(uploaded.id)}`, {
        headers: { Range: "bytes=0-15" },
      });
      assert.equal(rangeRes.status, 206);
      assert.equal(rangeRes.headers.get("accept-ranges"), "bytes");
      assert.equal(rangeRes.headers.get("content-type"), "video/mp4");
      assert.match(String(rangeRes.headers.get("content-range")), /^bytes 0-15\//);
      const chunk = Buffer.from(await rangeRes.arrayBuffer());
      assert.equal(chunk.length, 16);

      // Album video HTTP 206 Range
      const albumRes = await fetch(`${app.baseUrl}/api/album-media/c-group/alb-1/vid-oid?prefix=album/v`, {
        headers: { Range: "bytes=0-11" },
      });
      assert.equal(albumRes.status, 206);
      assert.equal(albumRes.headers.get("accept-ranges"), "bytes");
      assert.equal(albumRes.headers.get("content-type"), "video/mp4");
      const albumChunk = Buffer.from(await albumRes.arrayBuffer());
      assert.equal(albumChunk.length, 12);

      // Local Keep Memo video upload
      const kmRes = await fetch(`${app.baseUrl}/api/chats/local-keep-memo/video`, {
        method: "POST",
        headers: { "Content-Type": mp.header },
        body: mp.body,
      });
      assert.equal(kmRes.status, 200);
      const kmData = (await kmRes.json()) as { id: string };
      assert.match(kmData.id, /^local-vid-/);

      // Forward video message -> sends as VIDEO, not JPEG
      const fwdRes = await fetch(`${app.baseUrl}/api/messages/${encodeURIComponent(uploaded.id)}/forward`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetChatId: "u-bob" }),
      });
      assert.equal(fwdRes.status, 200);
      assert.equal(app.line.sentVideos.length, 2);
      assert.equal(app.line.sentVideos[1].chatId, "u-bob");

      // Reject empty video upload
      const emptyMp = buildMultipart("video", "empty.mp4", "video/mp4", Buffer.alloc(0));
      const emptyRes = await fetch(`${app.baseUrl}/api/chats/u-alice/video`, {
        method: "POST",
        headers: { "Content-Type": emptyMp.header },
        body: emptyMp.body,
      });
      assert.equal(emptyRes.status, 400);
    } finally {
      await app.close();
    }
  });

  it("handles 1:1 voice call lifecycle, incoming audio/video calls, and /ws/call PCM audio bridge", async () => {
    const app = await startTestApp({ localNoAuth: false });
    try {
      app.line.completeLogin();
      const cookie = await loginCookie(app);

      // Initial idle status
      const st0 = await (await fetch(`${app.baseUrl}/api/calls/status`, { headers: { Cookie: cookie } })).json() as { status: { state: string } };
      assert.equal(st0.status.state, "idle");

      // Group chat voice call rejected (1:1 only)
      const grpRes = await fetch(`${app.baseUrl}/api/calls/start`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: "c-group-1" }),
      });
      assert.equal(grpRes.status, 400);

      // Outgoing 1:1 voice call -> active -> mute -> WebSocket PCM -> hangup
      const startRes = await fetch(`${app.baseUrl}/api/calls/start`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: "u-alice", peerName: "Alice" }),
      });
      assert.equal(startRes.status, 200);
      const started = (await startRes.json()) as { status: { state: string; peerMid: string } };
      assert.equal(started.status.state, "active");
      assert.equal(started.status.peerMid, "u-alice");

      // Connect authenticated /ws/call and send binary PCM Int16 frame
      const wsUrl = app.baseUrl.replace("http://", "ws://") + "/ws/call";
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(wsUrl, { headers: { Cookie: cookie } });
        ws.on("open", () => {
          const pcm = new Int16Array(960);
          pcm[0] = 1234;
          ws.send(Buffer.from(pcm.buffer));
          setTimeout(() => {
            ws.close();
            resolve();
          }, 80);
        });
        ws.on("error", reject);
      });
      assert.ok(app.line.receivedMicChunks >= 1);

      // Mute toggle
      const muteRes = await fetch(`${app.baseUrl}/api/calls/mute`, {
        method: "POST",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ muted: true }),
      });
      assert.equal(muteRes.status, 200);
      const muted = (await muteRes.json()) as { status: { muted: boolean } };
      assert.equal(muted.status.muted, true);

      // Hangup
      const hangRes = await fetch(`${app.baseUrl}/api/calls/hangup`, {
        method: "POST",
        headers: { Cookie: cookie },
      });
      assert.equal(hangRes.status, 200);
      const hung = (await hangRes.json()) as { status: { state: string; error: string | null; peerMid: string | null } };
      assert.equal(hung.status.state, "idle");
      assert.equal(hung.status.error, null);
      assert.equal(hung.status.peerMid, null);

      // Incoming AUDIO call -> answer -> hangup
      app.line.simulateIncomingCall({ peerMid: "u-bob", peerName: "Bob", callType: "AUDIO" });
      const ansRes = await fetch(`${app.baseUrl}/api/calls/answer`, {
        method: "POST",
        headers: { Cookie: cookie },
      });
      assert.equal(ansRes.status, 200);
      const answered = (await ansRes.json()) as { status: { state: string; peerMid: string } };
      assert.equal(answered.status.state, "active");
      assert.equal(answered.status.peerMid, "u-bob");

      // Incoming VIDEO call -> clear Thai notice, answer returns 400, reject works
      app.line.simulateIncomingCall({ peerMid: "u-carol", peerName: "Carol", callType: "VIDEO" });
      const stVid = await (await fetch(`${app.baseUrl}/api/calls/status`, { headers: { Cookie: cookie } })).json() as { status: { callType: string; notice: string } };
      assert.equal(stVid.status.callType, "VIDEO");
      assert.match(stVid.status.notice, /LINE Meeting/);
      const ansVidRes = await fetch(`${app.baseUrl}/api/calls/answer`, {
        method: "POST",
        headers: { Cookie: cookie },
      });
      assert.equal(ansVidRes.status, 400);
      const rejRes = await fetch(`${app.baseUrl}/api/calls/reject`, {
        method: "POST",
        headers: { Cookie: cookie },
      });
      assert.equal(rejRes.status, 200);
    } finally {
      await app.close();
    }
  });

  it("VoiceCallManager handles incoming audio/video events and cancel events", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lwm-cm-"));
    const cm = new VoiceCallManager(dir);
    const states: string[] = [];
    cm.onStatusChange((s) => states.push(s.state));

    cm.handleIncomingCall(
      { callMid: "call-vid-1", from: "u-friend", kind: "VIDEO", raw: {} as never },
      "Friend",
    );
    assert.equal(cm.getStatus().state, "ringing_in");
    assert.equal(cm.getStatus().callType, "VIDEO");
    assert.match(String(cm.getStatus().notice), /วิดีโอคอล/);

    cm.handleCancelCall({ callMid: "call-vid-1", from: "u-friend", raw: {} as never });
    assert.equal(cm.getStatus().state, "ended");
    assert.ok(states.includes("ringing_in"));
    assert.ok(states.includes("ended"));
    await cm.shutdown();
  });

  it("configures PlanetTransport on outgoing startSession so connect is not the stub", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lwm-cm-transport-"));
    const cm = new VoiceCallManager(dir);
    let captured: { transport?: unknown; to?: string; kind?: string } | null = null;
    const fakeSession = {
      on() { return fakeSession; },
      async start() { return {}; },
      async end() {},
      async sendStream() {},
      async *received() {},
    };
    const client = {
      base: { profile: { mid: "u-local" } },
      call: {
        setCodecFactory() {},
        startSession(opts: { transport?: unknown; to?: string; kind?: string }) {
          captured = opts;
          return fakeSession;
        },
      },
    };
    const status = await cm.startOutgoingCall(client as never, "u-peer", "Peer");
    assert.equal(status.state, "ringing_out");
    assert.ok(captured, "startSession was not called");
    assert.equal(captured!.to, "u-peer");
    assert.equal(captured!.kind, "AUDIO");
    assert.ok(captured!.transport instanceof PlanetTransport, "outgoing call must pass PlanetTransport");
    const transport = captured!.transport as PlanetTransport;
    assert.equal(typeof transport.connect, "function");
    assert.equal(typeof transport.invite, "function");
    assert.equal(typeof transport.waitForAnswer, "function");
    await cm.shutdown();
  });

  it("hangup resets an errored or ended call back to idle", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.completeLogin();
      app.line.simulateIncomingCall({ peerMid: "u-bob", peerName: "Bob", callType: "AUDIO" });
      await app.line.rejectVoiceCall();
      const ended = app.line.getCallStatus();
      assert.equal(ended.state, "ended");

      const hangRes = await fetch(app.baseUrl + "/api/calls/hangup", { method: "POST" });
      assert.equal(hangRes.status, 200);
      const hung = (await hangRes.json()) as { ok: boolean; status: { state: string; error: string | null; peerMid: string | null; peerName: string | null } };
      assert.equal(hung.ok, true);
      assert.equal(hung.status.state, "idle");
      assert.equal(hung.status.error, null);
      assert.equal(hung.status.peerMid, null);
      assert.equal(hung.status.peerName, null);

      const again = await fetch(app.baseUrl + "/api/calls/hangup", { method: "POST" });
      assert.equal(again.status, 200);
      const idleAgain = (await again.json()) as { status: { state: string } };
      assert.equal(idleAgain.status.state, "idle");
    } finally {
      await app.close();
    }
  });

  it("builds a real https meeting URL from nested linejs GroupCallUrl objects", () => {
    const nested = parseGroupCallUrlResponse({
      url: { urlId: "abc123Ticket", title: "LINE Meeting", createdTimeMillis: 1 },
    });
    assert.equal(nested.ticket, "abc123Ticket");
    assert.equal(nested.url, "https://line.me/R/meeting/abc123Ticket");
    assert.equal(nested.url.includes("[object Object]"), false);

    const wrapped = parseGroupCallUrlResponse({
      success: { url: { urlId: "xyz789", title: "Sync" } },
    });
    assert.equal(wrapped.url, "https://line.me/R/meeting/xyz789");
    assert.match(wrapped.url, /^https:\/\//);

    const already = parseGroupCallUrlResponse({ url: "https://line.me/R/meeting/plain" });
    assert.equal(already.url, "https://line.me/R/meeting/plain");
    assert.equal(already.ticket, "plain");

    assert.throws(() => parseGroupCallUrlResponse({ url: { title: "no id" } }), /LINE Meeting/);
  });

  it("creates, caches, and optionally sends LINE Meeting links", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.completeLogin();
      const get0 = await (await fetch(`${app.baseUrl}/api/chats/u-alice/meeting`)).json() as { meeting: unknown };
      assert.equal(get0.meeting, null);

      const postRes = await fetch(`${app.baseUrl}/api/chats/u-alice/meeting`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Sync", sendToChat: true }),
      });
      assert.equal(postRes.status, 200);
      const created = (await postRes.json()) as { meeting: { url: string; sentMessageId?: string } };
      assert.match(created.meeting.url, /^https:\/\/line\.me\/R\/meeting\//);
      assert.ok(created.meeting.sentMessageId);
      assert.equal(app.line.sentTexts.length, 1);
      assert.ok(app.line.sentTexts[0].text.includes(created.meeting.url));

      const get1 = await (await fetch(`${app.baseUrl}/api/chats/u-alice/meeting`)).json() as { meeting: { url: string } };
      assert.equal(get1.meeting.url, created.meeting.url);

      // Keep Memo rejected
      const kmRes = await fetch(`${app.baseUrl}/api/chats/local-keep-memo/meeting`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      assert.equal(kmRes.status, 400);
    } finally {
      await app.close();
    }
  });

  it("ships Thai UI controls for video fullscreen, video attach, voice call, and LINE Meeting", () => {
    const html = readFileSync(join(process.cwd(), "src/http/html.ts"), "utf8");
    const appJs = readFileSync(join(process.cwd(), "public/app.js"), "utf8");
    assert.ok(html.includes('id="call-audio-btn"'));
    assert.ok(html.includes('id="call-meeting-btn"'));
    assert.ok(html.includes('id="video-attach"'));
    assert.ok(html.includes('id="lightbox-video"'));
    assert.ok(html.includes('id="incoming-call-bar"'));
    assert.ok(html.includes('id="active-call-bar"'));
    assert.ok(html.includes('id="meeting-modal"'));
    assert.ok(appJs.includes('data-action="video-full"'));
    assert.ok(appJs.includes("album-photo-video-el"));
    assert.ok(appJs.includes("/ws/call"));
    assert.ok(html.includes('id="incoming-call-meeting"'));
    assert.ok(html.includes("ย้ายไป LINE Meeting"));
    assert.ok(html.includes('id="active-call-meeting"'));
    assert.ok(html.includes("สลับเป็นวิดีโอ"));
    assert.ok(appJs.includes("รับแบบเสียง"));
    assert.ok(appJs.includes("openMeetingHandoffWindow"));
    assert.ok(appJs.includes('window.open("about:blank", "_blank")'));
    assert.ok(appJs.includes("sendToChat: true"));
    assert.ok(appJs.includes("เปิดห้องอย่างเดียว"));
  });
});
