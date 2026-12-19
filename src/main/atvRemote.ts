import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import tls from "node:tls";
import type { AtvKeyDirection, AtvKeyName, AtvStatusEvent } from "../shared/types";

// Use androidtv-remote only for pairing + protobuf message encoding; we handle
// port-6466 TLS framing ourselves because androidtv-remote's RemoteManager uses
// readInt8(0) and stalls on multi-message or >127-byte packets, dropping pings.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { AndroidRemote } = require("androidtv-remote") as {
  AndroidRemote: new (
    host: string,
    options: { pairing_port: number; remote_port: number; name: string; cert?: unknown },
  ) => {
    on: (ev: string, fn: (...args: unknown[]) => void) => void;
    start: () => Promise<boolean>;
    stop: () => void;
    sendCode: (code: string) => void;
    getCertificate: () => { key: string; cert: string } | undefined;
  };
};

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { remoteMessageManager } = require("androidtv-remote/dist/remote/RemoteMessageManager.js") as {
  remoteMessageManager: {
    RemoteKeyCode: Record<string, number>;
    RemoteDirection: { SHORT: number; START_LONG: number; END_LONG: number };
    createRemoteConfigure: (c: number, m: string, v: string, u1: number, u2: string) => Uint8Array;
    createRemoteSetActive: (active: number) => Uint8Array;
    createRemotePingResponse: (val1: number) => Uint8Array;
    createRemoteKeyInject: (direction: number, keyCode: number) => Uint8Array;
    createRemoteRemoteAppLinkLaunchRequest: (url: string) => Uint8Array;
    parse: (buf: Uint8Array) => Record<string, any>;
  };
};

export const ATV_KEY_MAP: Record<AtvKeyName, string> = {
  POWER: "KEYCODE_POWER",
  UP: "KEYCODE_DPAD_UP",
  DOWN: "KEYCODE_DPAD_DOWN",
  LEFT: "KEYCODE_DPAD_LEFT",
  RIGHT: "KEYCODE_DPAD_RIGHT",
  SELECT: "KEYCODE_DPAD_CENTER",
  BACK: "KEYCODE_BACK",
  HOME: "KEYCODE_HOME",
  VOLUME_UP: "KEYCODE_VOLUME_UP",
  VOLUME_DOWN: "KEYCODE_VOLUME_DOWN",
  MUTE: "KEYCODE_VOLUME_MUTE",
  PLAY_PAUSE: "KEYCODE_MEDIA_PLAY_PAUSE",
  MEDIA_NEXT: "KEYCODE_MEDIA_NEXT",
  MEDIA_PREV: "KEYCODE_MEDIA_PREVIOUS",
  CHANNEL_UP: "KEYCODE_CHANNEL_UP",
  CHANNEL_DOWN: "KEYCODE_CHANNEL_DOWN",
  MENU: "KEYCODE_MENU",
  DEL: "KEYCODE_DEL",
  ENTER: "KEYCODE_ENTER",
  SPACE: "KEYCODE_SPACE",
  ASSIST: "KEYCODE_ASSIST",
  BUTTON_A: "KEYCODE_BUTTON_A",
  BUTTON_B: "KEYCODE_BUTTON_B",
  BUTTON_X: "KEYCODE_BUTTON_X",
  BUTTON_Y: "KEYCODE_BUTTON_Y",
  BUTTON_L1: "KEYCODE_BUTTON_L1",
  BUTTON_R1: "KEYCODE_BUTTON_R1",
  BUTTON_L2: "KEYCODE_BUTTON_L2",
  BUTTON_R2: "KEYCODE_BUTTON_R2",
  BUTTON_START: "KEYCODE_BUTTON_START",
  BUTTON_SELECT: "KEYCODE_BUTTON_SELECT",
  BUTTON_MODE: "KEYCODE_BUTTON_MODE",
  BUTTON_THUMBL: "KEYCODE_BUTTON_THUMBL",
  BUTTON_THUMBR: "KEYCODE_BUTTON_THUMBR",
};

const CHAR_KEY_MAP: Record<string, { codeName: string; shift?: boolean }> = {
  " ": { codeName: "KEYCODE_SPACE" },
  ".": { codeName: "KEYCODE_PERIOD" },
  ",": { codeName: "KEYCODE_COMMA" },
  "-": { codeName: "KEYCODE_MINUS" },
  "_": { codeName: "KEYCODE_MINUS", shift: true },
  "=": { codeName: "KEYCODE_EQUALS" },
  "+": { codeName: "KEYCODE_PLUS" },
  "/": { codeName: "KEYCODE_SLASH" },
  "?": { codeName: "KEYCODE_SLASH", shift: true },
  "@": { codeName: "KEYCODE_AT" },
  ";": { codeName: "KEYCODE_SEMICOLON" },
  ":": { codeName: "KEYCODE_SEMICOLON", shift: true },
  "'": { codeName: "KEYCODE_APOSTROPHE" },
  "!": { codeName: "KEYCODE_1", shift: true },
  "#": { codeName: "KEYCODE_POUND" },
  "*": { codeName: "KEYCODE_STAR" },
  "\n": { codeName: "KEYCODE_ENTER" },
};

/** Map a single printable ASCII character to its Android RemoteKeyCode name + shift flag. */
export function mapCharToAndroidKey(ch: string): { codeName: string; shift: boolean } | null {
  if (!ch) return null;
  if (ch >= "a" && ch <= "z") return { codeName: `KEYCODE_${ch.toUpperCase()}`, shift: false };
  if (ch >= "A" && ch <= "Z") return { codeName: `KEYCODE_${ch}`, shift: true };
  if (ch >= "0" && ch <= "9") return { codeName: `KEYCODE_${ch}`, shift: false };
  const special = CHAR_KEY_MAP[ch];
  if (special) return { codeName: special.codeName, shift: Boolean(special.shift) };
  return null;
}

/** Decode a protobuf length-delimited varint prefix from a TCP stream buffer. */
export function readDelimitedVarint(buf: Buffer): { length: number; headerBytes: number } | null {
  let result = 0;
  let shift = 0;
  for (let i = 0; i < Math.min(5, buf.length); i++) {
    const b = buf[i]!;
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return { length: result >>> 0, headerBytes: i + 1 };
    shift += 7;
  }
  return null;
}

function encodePbVarint(value: number): Buffer {
  const out: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return Buffer.from(out);
}

function wrapDelimitedRemoteField(fieldNo: number, inner: Buffer): Buffer {
  const msg = Buffer.concat([
    encodePbVarint((fieldNo << 3) | 2),
    encodePbVarint(inner.length),
    inner,
  ]);
  return Buffer.concat([encodePbVarint(msg.length), msg]);
}

/**
 * Encode RemoteVoiceBegin (RemoteMessage field 30) matching Google Home 4.42 (Lawwg;):
 *   field 1  (0x08): session_id
 *   field 10 (0x50): sample_rate (8000 Hz)
 *   field 11 (0x58): channel_config (16 = AudioFormat.CHANNEL_IN_MONO)
 *   field 12 (0x60): audio_format (2 = AudioFormat.ENCODING_PCM_16BIT)
 */
export function encodeRemoteVoiceBegin(sessionId: number): Buffer {
  const inner = Buffer.concat([
    Buffer.from([0x08]),
    encodePbVarint(sessionId),
    Buffer.from([0x50]),
    encodePbVarint(8000),
    Buffer.from([0x58]),
    encodePbVarint(16),
    Buffer.from([0x60]),
    encodePbVarint(2),
  ]);
  return wrapDelimitedRemoteField(30, inner);
}

/**
 * Encode RemoteVoicePayload (RemoteMessage field 31) matching Google Home 4.42 (Lawvg;):
 *   field 31 is a direct `bytes` field (wire type 2) carrying raw 8kHz 16-bit LE mono PCM.
 */
export function encodeRemoteVoicePayload(_sessionId: number, pcmSamples: Buffer): Buffer {
  return wrapDelimitedRemoteField(31, pcmSamples);
}

/** Encode RemoteVoiceEnd (RemoteMessage field 32) with session_id (field 1). */
export function encodeRemoteVoiceEnd(sessionId: number): Buffer {
  const inner = Buffer.concat([Buffer.from([0x08]), encodePbVarint(sessionId)]);
  return wrapDelimitedRemoteField(32, inner);
}

/** Extract session_id from a length-delimited RemoteMessage carrying remote_voice_begin (field 30). */
export function extractVoiceBeginSessionId(frame: Buffer): number | null {
  const prefix = readDelimitedVarint(frame);
  if (!prefix) return null;
  let pos = prefix.headerBytes;
  const end = Math.min(frame.length, prefix.headerBytes + prefix.length);
  while (pos < end) {
    const tagRes = readDelimitedVarint(frame.subarray(pos));
    if (!tagRes) break;
    pos += tagRes.headerBytes;
    const fieldNo = tagRes.length >>> 3;
    const wireType = tagRes.length & 0x07;
    if (wireType === 0) {
      const val = readDelimitedVarint(frame.subarray(pos));
      if (!val) break;
      pos += val.headerBytes;
    } else if (wireType === 2) {
      const len = readDelimitedVarint(frame.subarray(pos));
      if (!len) break;
      pos += len.headerBytes;
      const slice = frame.subarray(pos, pos + len.length);
      pos += len.length;
      if (fieldNo === 30) {
        let ip = 0;
        while (ip < slice.length) {
          const it = readDelimitedVarint(slice.subarray(ip));
          if (!it) break;
          ip += it.headerBytes;
          const ifn = it.length >>> 3;
          const iwt = it.length & 0x07;
          if (iwt === 0) {
            const iv = readDelimitedVarint(slice.subarray(ip));
            if (!iv) break;
            ip += iv.headerBytes;
            if (ifn === 1) return iv.length;
          } else if (iwt === 2) {
            const il = readDelimitedVarint(slice.subarray(ip));
            if (!il) break;
            ip += il.headerBytes + il.length;
          } else {
            break;
          }
        }
        return 0;
      }
    } else {
      break;
    }
  }
  return null;
}

interface CertPair {
  key: string;
  cert: string;
}

// Google Home 4.42 (Lawuc.a) streams 1600-byte (100ms @ 8kHz 16-bit mono) PCM frames
export const VOICE_CHUNK_MIN_BYTES = 1600;
export const VOICE_CHUNK_MAX_BYTES = 8 * 1024;

interface SessionEntry {
  socket?: tls.TLSSocket;
  pairingRemote?: InstanceType<typeof AndroidRemote>;
  status: AtvStatusEvent["status"];
  message?: string;
  voiceSessionId?: number | null;
  voicePcmBuffer?: Buffer;
  onVoiceReady?: (sessionId: number) => void;
}

/** Manages Android TV Remote Protocol v2 (ports 6466/6467) pairing, keepalive, typing, & gamepad keys. */
export class AtvRemoteManager {
  private readonly certsPath: string;
  private certs: Record<string, CertPair>;
  private sessions = new Map<string, SessionEntry>();
  private readonly onStatus: (ev: AtvStatusEvent) => void;

  constructor(certsPath: string, onStatus: (ev: AtvStatusEvent) => void) {
    this.certsPath = certsPath;
    this.onStatus = onStatus;
    this.certs = this.loadCerts();
  }

  private loadCerts(): Record<string, CertPair> {
    try {
      if (existsSync(this.certsPath)) {
        return JSON.parse(readFileSync(this.certsPath, "utf8")) as Record<string, CertPair>;
      }
    } catch {}
    return {};
  }

  private saveCerts(): void {
    try {
      mkdirSync(dirname(this.certsPath), { recursive: true });
      writeFileSync(this.certsPath, JSON.stringify(this.certs, null, 2), "utf8");
    } catch {}
  }

  private emit(host: string, status: AtvStatusEvent["status"], message?: string): AtvStatusEvent {
    const entry = this.sessions.get(host);
    if (entry) {
      entry.status = status;
      entry.message = message;
    }
    const ev: AtvStatusEvent = { host, status, message };
    this.onStatus(ev);
    return ev;
  }

  getStatus(host: string): AtvStatusEvent {
    const entry = this.sessions.get(host);
    if (entry) return { host, status: entry.status, message: entry.message };
    return {
      host,
      status: "disconnected",
      message: this.certs[host] ? "Previously paired — click Connect" : "Not paired yet",
    };
  }

  private openDirectRemoteSocket(host: string, cert: CertPair): Promise<AtvStatusEvent> {
    return new Promise((resolve) => {
      const prev = this.sessions.get(host);
      if (prev?.socket && !prev.socket.destroyed) {
        try {
          prev.socket.destroy();
        } catch {}
      }

      const socket = tls.connect({
        host,
        port: 6466,
        key: cert.key,
        cert: cert.cert,
        rejectUnauthorized: false,
      });
      socket.setNoDelay(true);
      socket.setKeepAlive(true, 5000);

      const entry: SessionEntry = { socket, status: "disconnected", message: "Connecting to TV…" };
      this.sessions.set(host, entry);

      let rxBuf = Buffer.alloc(0);
      let resolved = false;
      const done = (ev: AtvStatusEvent) => {
        if (!resolved) {
          resolved = true;
          clearTimeout(connectTimer);
          resolve(ev);
        }
      };

      const connectTimer = setTimeout(() => {
        done(this.emit(host, "error", "TV remote handshake timed out"));
      }, 6000);

      socket.on("data", (chunk) => {
        rxBuf = Buffer.concat([rxBuf, chunk]);
        while (rxBuf.length > 0) {
          const prefix = readDelimitedVarint(rxBuf);
          if (!prefix) break;
          const totalFrame = prefix.headerBytes + prefix.length;
          if (rxBuf.length < totalFrame) break;
          const frame = rxBuf.subarray(0, totalFrame);
          rxBuf = rxBuf.subarray(totalFrame);

          try {
            const msg = remoteMessageManager.parse(frame);
            if (msg.remoteConfigure) {
              socket.write(
                remoteMessageManager.createRemoteConfigure(
                  622,
                  "GoogleHomeDesktop",
                  "Windows",
                  1,
                  "10",
                ),
              );
              done(this.emit(host, "connected", "Connected — live TV remote, typing & gamepad active"));
            } else if (msg.remoteSetActive) {
              socket.write(remoteMessageManager.createRemoteSetActive(622));
            } else if (msg.remotePingRequest) {
              socket.write(remoteMessageManager.createRemotePingResponse(msg.remotePingRequest.val1));
            } else if (msg.remoteVoiceBegin) {
              const sid = extractVoiceBeginSessionId(frame) ?? 0;
              entry.voiceSessionId = sid;
              // Echo RemoteVoiceBegin with the TV's session_id to authorize PCM streaming
              socket.write(encodeRemoteVoiceBegin(sid));
              const cb = entry.onVoiceReady;
              entry.onVoiceReady = undefined;
              if (cb) cb(sid);
            } else if (msg.remoteVoiceEnd) {
              entry.voiceSessionId = null;
    entry.voicePcmBuffer = Buffer.alloc(0);
            }
          } catch {}
        }
      });

      socket.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "ECONNRESET") {
          delete this.certs[host];
          this.saveCerts();
          done(this.emit(host, "disconnected", "TV unpaired — click Pair / Connect again"));
        } else {
          done(this.emit(host, "error", err.message || "TV remote connection error"));
        }
      });

      socket.on("close", () => {
        if (this.sessions.get(host)?.socket === socket) {
          this.emit(host, "disconnected", "TV connection closed — click Connect");
        }
      });
    });
  }

  async connect(host: string): Promise<AtvStatusEvent> {
    const existing = this.sessions.get(host);
    if (existing?.status === "connected" && existing.socket && !existing.socket.destroyed) {
      return { host, status: existing.status, message: existing.message };
    }
    if (existing?.status === "pairing") {
      return { host, status: existing.status, message: existing.message };
    }

    // Already paired: connect directly with our varint-framed TLS client
    const savedCert = this.certs[host];
    if (savedCert?.key && savedCert?.cert) {
      return this.openDirectRemoteSocket(host, savedCert);
    }

    // Not paired yet: run PairingManager via androidtv-remote, then switch to our direct TLS client
    const pairingRemote = new AndroidRemote(host, {
      pairing_port: 6467,
      remote_port: 6466,
      name: "Google Home Desktop",
    });

    const entry: SessionEntry = { pairingRemote, status: "disconnected" };
    this.sessions.set(host, entry);

    pairingRemote.on("secret", () => {
      this.emit(host, "pairing", "Enter the 6-character code shown on your TV");
    });

    pairingRemote.on("ready", () => {
      const cert = pairingRemote.getCertificate();
      try {
        pairingRemote.stop();
      } catch {}
      if (cert?.key && cert?.cert) {
        this.certs[host] = cert;
        this.saveCerts();
        void this.openDirectRemoteSocket(host, cert);
      }
    });

    pairingRemote.on("error", (err) => {
      const msg = err instanceof Error ? err.message : String(err ?? "Pairing error");
      this.emit(host, "error", msg);
    });

    try {
      await pairingRemote.start();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return this.emit(host, "error", msg);
    }
    return this.getStatus(host);
  }

  submitPin(host: string, code: string): AtvStatusEvent {
    const entry = this.sessions.get(host);
    if (!entry?.pairingRemote) return this.emit(host, "error", "Click Pair / Connect first");
    entry.pairingRemote.sendCode(code.trim().toUpperCase());
    return this.emit(host, "pairing", "Verifying PIN with TV…");
  }

  isConnected(host: string): boolean {
    const entry = this.sessions.get(host);
    return Boolean(
      entry?.status === "connected" &&
        entry.socket &&
        !entry.socket.destroyed &&
        entry.socket.writable,
    );
  }

  disconnect(host: string): AtvStatusEvent {
    const entry = this.sessions.get(host);
    if (entry) {
      try {
        entry.socket?.destroy();
      } catch {}
      try {
        entry.pairingRemote?.stop();
      } catch {}
      entry.socket = undefined;
      entry.pairingRemote = undefined;
      entry.voiceSessionId = null;
      entry.voicePcmBuffer = Buffer.alloc(0);
    }
    return this.emit(host, "disconnected", "Disconnected — click Pair / Connect");
  }

  private async ensureLiveSocket(host: string): Promise<tls.TLSSocket | null> {
    const entry = this.sessions.get(host);
    if (entry?.status === "connected" && entry.socket && !entry.socket.destroyed && entry.socket.writable) {
      return entry.socket;
    }
    return null;
  }

  async sendKey(
    host: string,
    key: AtvKeyName,
    direction: AtvKeyDirection = "SHORT",
  ): Promise<AtvStatusEvent> {
    const sock = await this.ensureLiveSocket(host);
    if (!sock) return this.emit(host, "error", "Click Pair / Connect on your TV first");
    const keyCodeName = ATV_KEY_MAP[key];
    const code = remoteMessageManager.RemoteKeyCode[keyCodeName];
    const dir = remoteMessageManager.RemoteDirection[direction] ?? remoteMessageManager.RemoteDirection.SHORT;
    if (typeof code === "number") {
      try {
        sock.write(remoteMessageManager.createRemoteKeyInject(dir, code));
      } catch (err) {
        return this.emit(host, "error", err instanceof Error ? err.message : "TV remote write failed");
      }
    }
    return this.getStatus(host);
  }

  async sendText(host: string, text: string): Promise<AtvStatusEvent> {
    const sock = await this.ensureLiveSocket(host);
    if (!sock) return this.emit(host, "error", "Click Pair / Connect on your TV first");
    const shiftCode = remoteMessageManager.RemoteKeyCode.KEYCODE_SHIFT_LEFT;
    const clipped = text.slice(0, 120);
    for (const ch of clipped) {
      const mapped = mapCharToAndroidKey(ch);
      if (!mapped) continue;
      const code = remoteMessageManager.RemoteKeyCode[mapped.codeName];
      if (typeof code !== "number") continue;
      try {
        if (mapped.shift && typeof shiftCode === "number") {
          sock.write(
            remoteMessageManager.createRemoteKeyInject(
              remoteMessageManager.RemoteDirection.START_LONG,
              shiftCode,
            ),
          );
          sock.write(
            remoteMessageManager.createRemoteKeyInject(remoteMessageManager.RemoteDirection.SHORT, code),
          );
          sock.write(
            remoteMessageManager.createRemoteKeyInject(
              remoteMessageManager.RemoteDirection.END_LONG,
              shiftCode,
            ),
          );
        } else {
          sock.write(
            remoteMessageManager.createRemoteKeyInject(remoteMessageManager.RemoteDirection.SHORT, code),
          );
        }
      } catch (err) {
        return this.emit(host, "error", err instanceof Error ? err.message : "TV remote write failed");
      }
      await new Promise((r) => setTimeout(r, 48));
    }
    return this.getStatus(host);
  }

  async sendAppLink(host: string, url: string): Promise<AtvStatusEvent> {
    const sock = await this.ensureLiveSocket(host);
    if (!sock) return this.emit(host, "error", "Click Pair / Connect on your TV first");
    try {
      sock.write(remoteMessageManager.createRemoteRemoteAppLinkLaunchRequest(url));
    } catch (err) {
      return this.emit(host, "error", err instanceof Error ? err.message : "App link failed");
    }
    return this.getStatus(host);
  }

  /** Initiate Android TV Voice Assistant (KEYCODE_SEARCH -> await TV RemoteVoiceBegin -> echo session_id). */
  async startVoiceSession(host: string): Promise<{ ok: boolean; sessionId?: number; message: string }> {
    const sock = await this.ensureLiveSocket(host);
    const entry = this.sessions.get(host);
    if (!sock || !entry) {
      return { ok: false, message: "Click Pair / Connect on your TV first" };
    }
    entry.voiceSessionId = null;
    entry.voicePcmBuffer = Buffer.alloc(0);

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        entry.onVoiceReady = undefined;
        resolve({
          ok: false,
          message: "TV did not open a voice session (try pressing TV Assist again)",
        });
      }, 4000);

      entry.onVoiceReady = (sessionId) => {
        clearTimeout(timer);
        resolve({ ok: true, sessionId, message: `TV Google Assistant listening (session ${sessionId})…` });
      };

      const searchCode = remoteMessageManager.RemoteKeyCode.KEYCODE_SEARCH ?? 84;
      try {
        sock.write(
          remoteMessageManager.createRemoteKeyInject(remoteMessageManager.RemoteDirection.SHORT, searchCode),
        );
      } catch (err) {
        clearTimeout(timer);
        entry.onVoiceReady = undefined;
        resolve({ ok: false, message: err instanceof Error ? err.message : "Voice trigger failed" });
      }
    });
  }

  /** Buffer and stream 8kHz 16-bit signed LE mono PCM in >=8 KiB chunks (required by Android TV). */
  pushVoicePcm(host: string, pcmSamples: Buffer): void {
    const entry = this.sessions.get(host);
    if (!entry?.socket || entry.socket.destroyed || entry.voiceSessionId == null) return;
    entry.voicePcmBuffer = Buffer.concat([entry.voicePcmBuffer ?? Buffer.alloc(0), pcmSamples]);
    while (entry.voicePcmBuffer.length >= VOICE_CHUNK_MIN_BYTES) {
      const size = Math.min(VOICE_CHUNK_MAX_BYTES, entry.voicePcmBuffer.length);
      const chunk = entry.voicePcmBuffer.subarray(0, size);
      entry.voicePcmBuffer = entry.voicePcmBuffer.subarray(size);
      try {
        entry.socket.write(encodeRemoteVoicePayload(entry.voiceSessionId, chunk));
      } catch {
        break;
      }
    }
  }

  /** Flush remaining buffered PCM (padded to >=8 KiB) and close the active Android TV voice session. */
  endVoiceSession(host: string): void {
    const entry = this.sessions.get(host);
    if (!entry?.socket || entry.socket.destroyed || entry.voiceSessionId == null) return;
    const sid = entry.voiceSessionId;
    const remaining = entry.voicePcmBuffer;
    entry.voiceSessionId = null;
    entry.voicePcmBuffer = Buffer.alloc(0);
    try {
      if (remaining && remaining.length > 0) {
        const finalBuf =
          remaining.length < VOICE_CHUNK_MIN_BYTES
            ? Buffer.concat([remaining, Buffer.alloc(VOICE_CHUNK_MIN_BYTES - remaining.length)])
            : remaining;
        entry.socket.write(encodeRemoteVoicePayload(sid, finalBuf));
      }
      entry.socket.write(encodeRemoteVoiceEnd(sid));
    } catch {}
  }

  disposeAll(): void {
    for (const entry of this.sessions.values()) {
      try {
        entry.socket?.destroy();
        entry.pairingRemote?.stop();
      } catch {}
    }
    this.sessions.clear();
  }
}
