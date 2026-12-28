import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Client } from "@evex-dev/linejs";
import type {
  AudioDecoder,
  AudioEncoder,
  AudioSource,
  CallSession,
  CodecFactory,
  IncomingCallEvent,
  CancelCallEvent,
  PcmFrame,
} from "@evex-dev/linejs/call";
import { PlanetTransport, opusCodecFactory } from "@evex-dev/linejs/call";
import { logError, logInfo } from "../log.js";
import { chmodPrivate, ensurePrivateDir } from "../secure-fs.js";
import type { CallStatusSnapshot } from "./types.js";

const SAMPLE_RATE = 48000;
const CHANNELS = 1;
const FRAME_SAMPLES = 960; // 20 ms at 48 kHz mono

export type CallStatusListener = (status: CallStatusSnapshot) => void;
export type SpeakerPcmListener = (pcm: Int16Array) => void;

class LiveMicSource implements AudioSource {
  readonly sampleRate = SAMPLE_RATE;
  readonly channels = CHANNELS;
  private queue: Int16Array[] = [];
  private waiter: ((value: boolean) => void) | null = null;
  private closed = false;
  private remainder = new Int16Array(0);

  push(pcm: Int16Array): void {
    if (this.closed || !pcm.length) return;
    // Combine with remainder and slice into exact 960-sample (20ms) frames
    const combined = new Int16Array(this.remainder.length + pcm.length);
    combined.set(this.remainder, 0);
    combined.set(pcm, this.remainder.length);
    let offset = 0;
    while (offset + FRAME_SAMPLES <= combined.length) {
      // Cap backlog at ~200ms (10 frames) to avoid audio latency buildup
      if (this.queue.length >= 10) this.queue.shift();
      this.queue.push(combined.subarray(offset, offset + FRAME_SAMPLES).slice());
      offset += FRAME_SAMPLES;
    }
    this.remainder = combined.subarray(offset).slice();
    if (this.queue.length && this.waiter) {
      const resolve = this.waiter;
      this.waiter = null;
      resolve(true);
    }
  }

  close(): void {
    this.closed = true;
    this.queue = [];
    this.remainder = new Int16Array(0);
    if (this.waiter) {
      const resolve = this.waiter;
      this.waiter = null;
      resolve(false);
    }
  }

  frames(opts?: { signal?: AbortSignal }): AsyncIterable<PcmFrame> {
    const self = this;
    if (opts?.signal) {
      opts.signal.addEventListener("abort", () => self.close(), { once: true });
    }
    return { [Symbol.asyncIterator]: () => self.iterateFrames() };
  }

  private async *iterateFrames(): AsyncIterator<PcmFrame> {
    while (!this.closed) {
      if (this.queue.length) {
        const samples = this.queue.shift()!;
        yield { samples, sampleRate: SAMPLE_RATE, channels: CHANNELS };
        continue;
      }
      const more = await new Promise<boolean>((resolve) => {
        if (this.closed) {
          resolve(false);
          return;
        }
        this.waiter = resolve;
      });
      if (!more) break;
    }
  }
}

let cachedCodecFactoryPromise: Promise<CodecFactory> | null = null;

async function getOpusCodecFactory(): Promise<CodecFactory> {
  if (!cachedCodecFactoryPromise) {
    cachedCodecFactoryPromise = opusCodecFactory().catch((err: unknown) => {
      cachedCodecFactoryPromise = null;
      throw err;
    });
  }
  return cachedCodecFactoryPromise;
}

export function createIdleCallStatus(): CallStatusSnapshot {
  return {
    state: "idle",
    callId: null,
    peerMid: null,
    peerName: null,
    callType: null,
    direction: null,
    startedAt: null,
    connectedAt: null,
    muted: false,
    notice: null,
    error: null,
  };
}

export class VoiceCallManager {
  private status: CallStatusSnapshot = createIdleCallStatus();
  private statusListeners = new Set<CallStatusListener>();
  private speakerListeners = new Set<SpeakerPcmListener>();

  private activeSession: CallSession | null = null;
  private activeTransport: PlanetTransport | null = null;
  private incomingEncoder: AudioEncoder | null = null;
  private incomingDecoder: AudioDecoder | null = null;
  private incomingRemainder = new Int16Array(0);
  private micSource: LiveMicSource | null = null;
  private sendAbort: AbortController | null = null;
  private pendingIncoming: IncomingCallEvent | null = null;
  private deviceId: string;
  private resetTimer: NodeJS.Timeout | null = null;

  constructor(private readonly dataDir: string) {
    this.deviceId = this.loadOrCreateDeviceId();
  }

  private loadOrCreateDeviceId(): string {
    try {
      ensurePrivateDir(this.dataDir);
      const path = join(this.dataDir, "call-device-id");
      if (existsSync(path)) {
        const existing = readFileSync(path, "utf8").trim();
        if (existing.length >= 32) return existing;
      }
      const created = randomBytes(32).toString("base64");
      writeFileSync(path, created, { mode: 0o600 });
      chmodPrivate(path);
      return created;
    } catch {
      return randomBytes(32).toString("base64");
    }
  }

  getStatus(): CallStatusSnapshot {
    return { ...this.status };
  }

  onStatusChange(listener: CallStatusListener): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  subscribeSpeakerPcm(listener: SpeakerPcmListener): () => void {
    this.speakerListeners.add(listener);
    return () => {
      this.speakerListeners.delete(listener);
    };
  }

  private emitStatus(): void {
    const snap = this.getStatus();
    for (const listener of this.statusListeners) {
      try {
        listener(snap);
      } catch {
        // ignore listener errors
      }
    }
  }

  private updateStatus(patch: Partial<CallStatusSnapshot>): void {
    if (this.resetTimer) {
      clearTimeout(this.resetTimer);
      this.resetTimer = null;
    }
    this.status = { ...this.status, ...patch };
    this.emitStatus();
  }

  private scheduleIdleReset(delayMs = 4500): void {
    if (this.resetTimer) clearTimeout(this.resetTimer);
    this.resetTimer = setTimeout(() => {
      this.resetTimer = null;
      if (this.status.state === "ended") {
        this.status = createIdleCallStatus();
        this.emitStatus();
      }
    }, delayMs);
    this.resetTimer.unref();
  }

  private emitSpeaker(pcm: Int16Array): void {
    if (!pcm.length || this.speakerListeners.size === 0) return;
    for (const listener of this.speakerListeners) {
      try {
        listener(pcm);
      } catch {
        // ignore listener errors
      }
    }
  }

  handleIncomingCall(event: IncomingCallEvent, peerName?: string): void {
    if (this.status.state === "active" || this.status.state === "ringing_out") {
      logInfo("Ignoring incoming call while another call is in progress", { from: event.from });
      return;
    }
    const rawKind = String(event.kind || "").toUpperCase();
    const isVideo = rawKind === "VIDEO" || (!event.audio && rawKind !== "AUDIO");
    const display = peerName || event.from || "ผู้ติดต่อ";
    this.pendingIncoming = event;
    this.updateStatus({
      state: "ringing_in",
      callId: event.callMid || `in-${Date.now()}`,
      peerMid: event.from || null,
      peerName: display,
      callType: isVideo ? "VIDEO" : "AUDIO",
      direction: "incoming",
      startedAt: Date.now(),
      connectedAt: null,
      muted: false,
      notice: isVideo
        ? `มีสายวิดีโอคอลเข้าจาก ${display} — รับสายวิดีโอคอลบนมือถือ หรือสร้างลิงก์ LINE Meeting`
        : `มีสายโทรเข้าจาก ${display}`,
      error: null,
    });
  }

  handleCancelCall(event: CancelCallEvent): void {
    const matchesPending =
      this.pendingIncoming &&
      ((event.callMid && this.pendingIncoming.callMid === event.callMid) ||
        (event.from && this.pendingIncoming.from === event.from));
    const matchesCurrent =
      (event.callMid && this.status.callId === event.callMid) ||
      (event.from && this.status.peerMid === event.from);
    if (!matchesPending && !matchesCurrent) return;
    void this.cleanupMedia();
    this.pendingIncoming = null;
    this.updateStatus({
      state: "ended",
      notice: "อีกฝ่ายวางสายแล้ว",
      error: null,
    });
    this.scheduleIdleReset();
  }

  async startOutgoingCall(client: Client, peerMid: string, peerName?: string): Promise<CallStatusSnapshot> {
    if (!peerMid || !peerMid.startsWith("u")) {
      throw new Error("โทรเสียง 1:1 ใช้ได้เฉพาะแชทส่วนตัวเท่านั้น (สำหรับกลุ่มใช้ลิงก์ LINE Meeting)");
    }
    if (this.status.state === "active" || this.status.state === "ringing_out") {
      throw new Error("กำลังอยู่ในสายอื่นอยู่แล้ว");
    }
    await this.cleanupMedia();
    this.pendingIncoming = null;

    const factory = await getOpusCodecFactory();
    client.call.setCodecFactory(factory);
    // startSession() falls back to linejs stubTransport, whose connect() throws
    // "CallTransport not configured". Outgoing 1:1 AUDIO calls need PlanetTransport,
    // the same transport answerIncoming() builds for incoming audio calls.
    const localMid = client.base.profile?.mid || "";
    const transport = new PlanetTransport({
      localMid,
      deviceId: this.deviceId,
      timeoutMs: 15000,
      keepaliveIntervalMs: 10000,
    });
    const session = client.call.startSession({
      to: peerMid,
      kind: "AUDIO",
      codecs: factory,
      transport,
    });
    this.activeTransport = transport;

    this.activeSession = session;
    const mic = new LiveMicSource();
    this.micSource = mic;
    const abort = new AbortController();
    this.sendAbort = abort;

    this.updateStatus({
      state: "ringing_out",
      callId: `out-${Date.now()}`,
      peerMid,
      peerName: peerName || peerMid,
      callType: "AUDIO",
      direction: "outgoing",
      startedAt: Date.now(),
      connectedAt: null,
      muted: false,
      notice: "กำลังโทรออก…",
      error: null,
    });

    session.on("ended", (reason) => {
      if (this.activeSession !== session) return;
      void this.cleanupMedia();
      this.updateStatus({
        state: "ended",
        notice: reason ? `วางสายแล้ว (${reason})` : "วางสายแล้ว",
      });
      this.scheduleIdleReset();
    });

    session.on("error", (err) => {
      if (this.activeSession !== session) return;
      logError("Outgoing call session error", err);
      void this.cleanupMedia();
      this.updateStatus({
        state: "ended",
        notice: null,
        error: `เชื่อมต่อสายไม่สำเร็จ: ${err.message || String(err)}`,
      });
      this.scheduleIdleReset(6000);
    });

    // Start signaling + media in background so the HTTP response returns ringing_out immediately
    void (async () => {
      try {
        await session.start();
        if (this.activeSession !== session) return;
        this.updateStatus({
          state: "active",
          connectedAt: Date.now(),
          notice: "เชื่อมต่อแล้ว",
          error: null,
        });
        // Pump mic -> LINE
        void session.sendStream(mic, { signal: abort.signal }).catch((err) => {
          if (!abort.signal.aborted) logError("Call mic sendStream ended", err);
        });
        // Pump LINE -> speaker
        for await (const frame of session.received()) {
          if (this.activeSession !== session) break;
          if (frame && frame.samples && frame.samples.length) {
            this.emitSpeaker(frame.samples);
          }
        }
      } catch (err) {
        if (this.activeSession !== session) return;
        const msg = err instanceof Error ? err.message : String(err);
        logError("Outgoing call start failed", err);
        await this.cleanupMedia();
        this.updateStatus({
          state: "ended",
          notice: null,
          error: `โทรออกไม่สำเร็จ: ${msg}`,
        });
        this.scheduleIdleReset(6000);
      }
    })();

    return this.getStatus();
  }

  async answerIncomingCall(client: Client): Promise<CallStatusSnapshot> {
    if (this.status.state !== "ringing_in" || !this.pendingIncoming) {
      throw new Error("ไม่มีสายเรียกเข้าในขณะนี้");
    }
    if (this.status.callType === "VIDEO" || !this.pendingIncoming.audio) {
      throw new Error("ยังไม่รองรับรับสายวิดีโอคอล 1:1 บนเว็บ กรุณารับสายบนมือถือ หรือสร้างลิงก์ LINE Meeting");
    }

    const event = this.pendingIncoming;
    const factory = await getOpusCodecFactory();
    const encoder = factory.newEncoder({
      sampleRate: SAMPLE_RATE,
      channels: CHANNELS,
      frameDurationMs: 20,
      signal: "voice",
      bitrate: 32000,
      vbr: true,
    });
    const decoder = factory.newDecoder({
      sampleRate: SAMPLE_RATE,
      channels: CHANNELS,
    });

    const abort = new AbortController();
    this.sendAbort = abort;
    try {
      const transport = await client.call.answerIncoming(event, {
        deviceId: this.deviceId,
        signal: abort.signal,
        timeoutMs: 15000,
      });
      this.activeTransport = transport;
      this.incomingEncoder = encoder;
      this.incomingDecoder = decoder;
      this.incomingRemainder = new Int16Array(0);
      this.pendingIncoming = null;

      this.updateStatus({
        state: "active",
        connectedAt: Date.now(),
        notice: "เชื่อมต่อแล้ว",
        error: null,
      });

      // Pump incoming Opus packets -> PCM speaker
      void (async () => {
        try {
          for await (const packet of transport.receive()) {
            if (this.activeTransport !== transport) break;
            if (!packet || !packet.length) continue;
            try {
              const frame = decoder.decode(packet);
              if (frame && frame.samples && frame.samples.length) {
                this.emitSpeaker(frame.samples);
              }
            } catch {
              // ignore malformed packet
            }
          }
        } catch (err) {
          if (this.activeTransport === transport) {
            logError("Incoming call receive loop ended", err);
          }
        } finally {
          if (this.activeTransport === transport) {
            await this.cleanupMedia();
            this.updateStatus({
              state: "ended",
              notice: "วางสายแล้ว",
            });
            this.scheduleIdleReset();
          }
        }
      })();

      return this.getStatus();
    } catch (err) {
      encoder.close?.();
      decoder.close?.();
      this.pendingIncoming = null;
      const msg = err instanceof Error ? err.message : String(err);
      this.updateStatus({
        state: "ended",
        notice: null,
        error: `รับสายไม่สำเร็จ: ${msg}`,
      });
      this.scheduleIdleReset(6000);
      throw new Error(`รับสายไม่สำเร็จ: ${msg}`);
    }
  }

  async rejectCall(): Promise<CallStatusSnapshot> {
    this.pendingIncoming = null;
    await this.cleanupMedia();
    this.updateStatus({
      state: "ended",
      notice: "ปฏิเสธสายแล้ว",
      error: null,
    });
    this.scheduleIdleReset(2500);
    return this.getStatus();
  }

  async hangupCall(): Promise<CallStatusSnapshot> {
    this.pendingIncoming = null;
    if (this.resetTimer) {
      clearTimeout(this.resetTimer);
      this.resetTimer = null;
    }
    try {
      await this.cleanupMedia();
    } catch {
      // Hangup must still clear the UI even if media teardown fails.
    }
    this.status = createIdleCallStatus();
    this.emitStatus();
    return this.getStatus();
  }

  setMuted(muted: boolean): CallStatusSnapshot {
    this.updateStatus({ muted: Boolean(muted) });
    return this.getStatus();
  }

  pushMicPcm(pcm: Int16Array): void {
    if (this.status.state !== "active" || this.status.muted || !pcm.length) return;
    if (this.micSource) {
      this.micSource.push(pcm);
      return;
    }
    if (this.activeTransport && this.incomingEncoder) {
      const combined = new Int16Array(this.incomingRemainder.length + pcm.length);
      combined.set(this.incomingRemainder, 0);
      combined.set(pcm, this.incomingRemainder.length);
      let offset = 0;
      while (offset + FRAME_SAMPLES <= combined.length) {
        const slice = combined.subarray(offset, offset + FRAME_SAMPLES);
        try {
          const pkt = this.incomingEncoder.encode({
            samples: slice,
            sampleRate: SAMPLE_RATE,
            channels: CHANNELS,
          });
          if (pkt && pkt.length) {
            void this.activeTransport.send(pkt);
          }
        } catch {
          // ignore single frame error
        }
        offset += FRAME_SAMPLES;
      }
      this.incomingRemainder = combined.subarray(offset).slice();
    }
  }

  private async cleanupMedia(): Promise<void> {
    if (this.sendAbort) {
      try {
        this.sendAbort.abort();
      } catch {
        // ignore
      }
      this.sendAbort = null;
    }
    if (this.micSource) {
      this.micSource.close();
      this.micSource = null;
    }
    if (this.incomingEncoder) {
      try {
        this.incomingEncoder.close?.();
      } catch {
        // ignore
      }
      this.incomingEncoder = null;
    }
    if (this.incomingDecoder) {
      try {
        this.incomingDecoder.close?.();
      } catch {
        // ignore
      }
      this.incomingDecoder = null;
    }
    this.incomingRemainder = new Int16Array(0);

    const session = this.activeSession;
    this.activeSession = null;
    if (session) {
      try {
        await Promise.race([
          session.end("hangup"),
          new Promise((resolve) => setTimeout(resolve, 2500)),
        ]);
      } catch {
        // ignore
      }
    }

    const transport = this.activeTransport;
    this.activeTransport = null;
    if (transport) {
      try {
        await transport.close();
      } catch {
        // ignore
      }
    }
  }

  async shutdown(): Promise<void> {
    if (this.resetTimer) {
      clearTimeout(this.resetTimer);
      this.resetTimer = null;
    }
    this.pendingIncoming = null;
    await this.cleanupMedia();
    this.status = createIdleCallStatus();
  }
}
