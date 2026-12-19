import dgram from "node:dgram";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import tls from "node:tls";
import type { CastCommandPayload, CastState } from "../shared/types";

const MDNS_ADDR = "224.0.0.251";
const MDNS_PORT = 5353;
const CAST_SERVICE = "_googlecast._tcp.local";

const NS_CONNECTION = "urn:x-cast:com.google.cast.tp.connection";
const NS_HEARTBEAT = "urn:x-cast:com.google.cast.tp.heartbeat";
const NS_RECEIVER = "urn:x-cast:com.google.cast.receiver";
const NS_MEDIA = "urn:x-cast:com.google.cast.media";
export const DEFAULT_MEDIA_RECEIVER_APP_ID = "CC1AD845";

/** Extract an 11-character YouTube video ID from any youtube.com / youtu.be URL or raw ID. */
export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const m = trimmed.match(
    /(?:youtube\.com\/(?:watch\?.*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/,
  );
  return m?.[1] ?? null;
}

/** Fetch public YouTube title, channel, and thumbnail via oEmbed (no API key needed). */
export function fetchYouTubeOEmbed(
  videoId: string,
): Promise<{ title?: string; author?: string; thumbUrl: string }> {
  const thumbUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  return new Promise((resolve) => {
    const req = https.get(
      `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`,
      { timeout: 2500 },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => {
          try {
            const j = JSON.parse(raw);
            resolve({
              title: typeof j.title === "string" ? j.title : undefined,
              author: typeof j.author_name === "string" ? j.author_name : undefined,
              thumbUrl: typeof j.thumbnail_url === "string" ? j.thumbnail_url : thumbUrl,
            });
          } catch {
            resolve({ thumbUrl });
          }
        });
      },
    );
    req.on("error", () => resolve({ thumbUrl }));
    req.on("timeout", () => {
      req.destroy();
      resolve({ thumbUrl });
    });
  });
}

export function inferMediaContentType(urlOrPath: string): string {
  const lower = urlOrPath.split("?")[0]!.toLowerCase();
  if (lower.endsWith(".m3u8")) return "application/x-mpegurl";
  if (lower.endsWith(".mpd")) return "application/dash+xml";
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mkv")) return "video/x-matroska";
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".flac")) return "audio/flac";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".ogg")) return "audio/ogg";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  return "video/mp4";
}

export interface CastEnvelope {
  protocolVersion: number;
  sourceId: string;
  destinationId: string;
  namespace: string;
  payloadType: number;
  payloadUtf8: string;
}

function encodeVarint(value: number): Buffer {
  const bytes: number[] = [];
  let v = value >>> 0;
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  bytes.push(v);
  return Buffer.from(bytes);
}

function decodeVarint(buf: Buffer, offset: number): [number, number] {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length) {
    const b = buf[pos++]!;
    result |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) return [result >>> 0, pos];
    shift += 7;
  }
  return [result >>> 0, pos];
}

function encodeStringField(fieldNo: number, text: string): Buffer {
  const strBuf = Buffer.from(text, "utf8");
  return Buffer.concat([encodeVarint((fieldNo << 3) | 2), encodeVarint(strBuf.length), strBuf]);
}

/** Encode a CASTV2 CastMessage protobuf with 32-bit big-endian framing. */
export function encodeCastFrame(msg: Omit<CastEnvelope, "protocolVersion" | "payloadType">): Buffer {
  const body = Buffer.concat([
    Buffer.from([0x08, 0x00]), // field 1: protocol_version = CASTV2_1_0 (0)
    encodeStringField(2, msg.sourceId),
    encodeStringField(3, msg.destinationId),
    encodeStringField(4, msg.namespace),
    Buffer.from([0x28, 0x00]), // field 5: payload_type = STRING (0)
    encodeStringField(6, msg.payloadUtf8),
  ]);
  const header = Buffer.alloc(4);
  header.writeUInt32BE(body.length, 0);
  return Buffer.concat([header, body]);
}

/** Decode an unframed CASTV2 CastMessage protobuf payload. */
export function decodeCastProtobuf(buf: Buffer): CastEnvelope {
  const out: CastEnvelope = {
    protocolVersion: 0,
    sourceId: "",
    destinationId: "",
    namespace: "",
    payloadType: 0,
    payloadUtf8: "",
  };
  let pos = 0;
  while (pos < buf.length) {
    const [tag, nextPos] = decodeVarint(buf, pos);
    pos = nextPos;
    const fieldNo = tag >>> 3;
    const wireType = tag & 0x07;
    if (wireType === 0) {
      const [val, p2] = decodeVarint(buf, pos);
      pos = p2;
      if (fieldNo === 1) out.protocolVersion = val;
      if (fieldNo === 5) out.payloadType = val;
    } else if (wireType === 2) {
      const [len, p2] = decodeVarint(buf, pos);
      const slice = buf.subarray(p2, p2 + len);
      pos = p2 + len;
      if (fieldNo === 2) out.sourceId = slice.toString("utf8");
      else if (fieldNo === 3) out.destinationId = slice.toString("utf8");
      else if (fieldNo === 4) out.namespace = slice.toString("utf8");
      else if (fieldNo === 6) out.payloadUtf8 = slice.toString("utf8");
    } else {
      break;
    }
  }
  return out;
}

/** Build an mDNS PTR query packet for _googlecast._tcp.local. */
export function buildMdnsQueryPacket(serviceName = CAST_SERVICE): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0); // ID
  header.writeUInt16BE(0, 2); // Standard query
  header.writeUInt16BE(1, 4); // QDCOUNT = 1
  const labels = serviceName.split(".").map((part) => {
    const b = Buffer.from(part, "utf8");
    return Buffer.concat([Buffer.from([b.length]), b]);
  });
  const tail = Buffer.from([0x00, 0x00, 0x0c, 0x00, 0x01]); // QTYPE=PTR(12), QCLASS=IN(1)
  return Buffer.concat([header, ...labels, tail]);
}

function readDnsName(buf: Buffer, startOffset: number): [string, number] {
  const parts: string[] = [];
  let pos = startOffset;
  let jumped = false;
  let endPos = startOffset;
  let safety = 0;
  while (pos < buf.length && safety++ < 64) {
    const len = buf[pos]!;
    if (len === 0) {
      if (!jumped) endPos = pos + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) break;
      const ptr = ((len & 0x3f) << 8) | buf[pos + 1]!;
      if (!jumped) endPos = pos + 2;
      pos = ptr;
      jumped = true;
    } else {
      const next = pos + 1 + len;
      if (next > buf.length) break;
      parts.push(buf.subarray(pos + 1, next).toString("utf8"));
      pos = next;
      if (!jumped) endPos = pos;
    }
  }
  return [parts.join("."), endPos];
}

export interface DiscoveredCastRecord {
  deviceId: string;
  friendlyName: string;
  model: string;
  host: string;
  port: number;
  statusText: string;
}

interface RawDnsState {
  ptrs: Set<string>;
  srvs: Map<string, { port: number; target: string }>;
  txts: Map<string, Record<string, string>>;
  ips: Map<string, string>;
}

export function parseMdnsPacket(buf: Buffer, senderIp: string, acc: RawDnsState): void {
  if (buf.length < 12) return;
  const qdCount = buf.readUInt16BE(4);
  const anCount = buf.readUInt16BE(6);
  const nsCount = buf.readUInt16BE(8);
  const arCount = buf.readUInt16BE(10);
  let pos = 12;

  for (let i = 0; i < qdCount && pos < buf.length; i++) {
    const [, next] = readDnsName(buf, pos);
    pos = next + 4;
  }

  const totalRr = anCount + nsCount + arCount;
  for (let i = 0; i < totalRr && pos + 10 <= buf.length; i++) {
    const [name, afterName] = readDnsName(buf, pos);
    if (afterName + 10 > buf.length) break;
    const type = buf.readUInt16BE(afterName);
    const rdLength = buf.readUInt16BE(afterName + 8);
    const rdataStart = afterName + 10;
    const rdataEnd = rdataStart + rdLength;
    if (rdataEnd > buf.length) break;

    if (type === 12 && name.toLowerCase() === CAST_SERVICE) {
      // PTR
      const [instance] = readDnsName(buf, rdataStart);
      if (instance) acc.ptrs.add(instance);
    } else if (type === 33 && rdLength >= 6) {
      // SRV
      const port = buf.readUInt16BE(rdataStart + 4);
      const [target] = readDnsName(buf, rdataStart + 6);
      acc.srvs.set(name, { port, target });
      if (name.toLowerCase().endsWith(CAST_SERVICE)) acc.ptrs.add(name);
    } else if (type === 16) {
      // TXT
      const kv: Record<string, string> = acc.txts.get(name) ?? {};
      let tPos = rdataStart;
      while (tPos < rdataEnd) {
        const sLen = buf[tPos++]!;
        if (tPos + sLen > rdataEnd) break;
        const entry = buf.subarray(tPos, tPos + sLen).toString("utf8");
        tPos += sLen;
        const eq = entry.indexOf("=");
        if (eq > 0) kv[entry.slice(0, eq)] = entry.slice(eq + 1);
      }
      acc.txts.set(name, kv);
      if (name.toLowerCase().endsWith(CAST_SERVICE)) acc.ptrs.add(name);
    } else if (type === 1 && rdLength === 4) {
      // A
      const ip = `${buf[rdataStart]}.${buf[rdataStart + 1]}.${buf[rdataStart + 2]}.${buf[rdataStart + 3]}`;
      acc.ips.set(name.toLowerCase(), ip);
    }

    if (name.toLowerCase().endsWith(CAST_SERVICE) && senderIp) {
      acc.ips.set(`__sender__:${name}`, senderIp);
    }
    pos = rdataEnd;
  }
}

function getLocalIpv4Interfaces(): string[] {
  const nets = os.networkInterfaces();
  const ips: string[] = [];
  for (const list of Object.values(nets)) {
    for (const item of list ?? []) {
      if (item.family === "IPv4" && !item.internal) ips.push(item.address);
    }
  }
  return ips;
}

/** Query local Eureka info endpoint (com.google.android.gms.cast.internal.CastEurekaInfo). */
export function fetchEurekaInfo(host: string): Promise<{ firmware?: string; name?: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: { firmware?: string; name?: string }) => {
      if (!settled) {
        settled = true;
        resolve(res);
      }
    };

    const parseBody = (raw: string) => {
      try {
        const data = JSON.parse(raw);
        finish({
          firmware: data.cast_build_revision ?? data.build_version,
          name: data.name,
        });
      } catch {
        finish({});
      }
    };

    const req = http.get(
      { host, port: 8008, path: "/setup/eureka_info?options=detail", timeout: 1200 },
      (res) => {
        let raw = "";
        res.on("data", (c) => (raw += c));
        res.on("end", () => (res.statusCode === 200 ? parseBody(raw) : tryTls()));
      },
    );
    req.on("error", () => tryTls());
    req.on("timeout", () => {
      req.destroy();
      tryTls();
    });

    function tryTls() {
      const reqTls = https.get(
        {
          host,
          port: 8443,
          path: "/setup/eureka_info?options=detail",
          rejectUnauthorized: false, // Cast devices use self-signed device certs on LAN
          timeout: 1200,
        },
        (res) => {
          let raw = "";
          res.on("data", (c) => (raw += c));
          res.on("end", () => (res.statusCode === 200 ? parseBody(raw) : finish({})));
        },
      );
      reqTls.on("error", () => finish({}));
      reqTls.on("timeout", () => {
        reqTls.destroy();
        finish({});
      });
    }
  });
}

/** Discover Google Cast / Nest devices on the local Wi-Fi/LAN via mDNS (_googlecast._tcp.local). */
export async function discoverLanCastDevices(timeoutMs = 2400): Promise<DiscoveredCastRecord[]> {
  const acc: RawDnsState = {
    ptrs: new Set(),
    srvs: new Map(),
    txts: new Map(),
    ips: new Map(),
  };

  await new Promise<void>((resolve) => {
    const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
    const query = buildMdnsQueryPacket();

    sock.on("message", (msg, rinfo) => {
      parseMdnsPacket(msg, rinfo.address, acc);
    });
    sock.on("error", () => {
      try {
        sock.close();
      } catch {}
      resolve();
    });

    sock.bind(MDNS_PORT, "0.0.0.0", () => {
      for (const iface of getLocalIpv4Interfaces()) {
        try {
          sock.addMembership(MDNS_ADDR, iface);
        } catch {}
      }
      try {
        sock.addMembership(MDNS_ADDR);
      } catch {}

      const sendQuery = () => {
        try {
          sock.send(query, MDNS_PORT, MDNS_ADDR);
        } catch {}
      };
      sendQuery();
      const resend = setTimeout(sendQuery, 750);

      setTimeout(() => {
        clearTimeout(resend);
        try {
          sock.close();
        } catch {}
        resolve();
      }, timeoutMs);
    });
  });

  const found = new Map<string, DiscoveredCastRecord>();
  for (const instance of acc.ptrs) {
    const txt = acc.txts.get(instance) ?? {};
    const srv = acc.srvs.get(instance);
    const host =
      (srv?.target ? acc.ips.get(srv.target.toLowerCase()) : undefined) ??
      acc.ips.get(`__sender__:${instance}`);
    if (!host) continue;

    const deviceId = txt.id ?? instance.split(".")[0] ?? host;
    const friendlyName = txt.fn ?? instance.replace(`.${CAST_SERVICE}`, "");
    const model = txt.md ?? "Google Cast Device";
    const statusText = txt.rs ?? "Ready to cast";
    found.set(deviceId, {
      deviceId,
      friendlyName,
      model,
      host,
      port: srv?.port ?? 8009,
      statusText,
    });
  }

  return [...found.values()];
}

/** Execute a live CASTV2 command or status query over TLS port 8009. */
export async function sendCastV2Command(
  host: string,
  port: number,
  command: CastCommandPayload,
  currentPlayerState?: CastState["playerState"],
): Promise<Partial<CastState>> {
  const isSlowOp = command.type === "CAST_URL" || command.type === "LAUNCH_APP";
  const opTimeoutMs = isSlowOp ? 14000 : 3500;

  return new Promise((resolve, reject) => {
    // Cast devices present self-signed Cast ICA certificates on local port 8009
    const socket = tls.connect({ host, port, rejectUnauthorized: false, timeout: opTimeoutMs });
    let rxBuf = Buffer.alloc(0);
    let requestId = 1;
    let transportId: string | null = null;
    let mediaSessionId: number | null = null;
    let launchedForCast = false;
    let loadSent = false;
    let latestPatch: Partial<CastState> = { online: true };
    let settled = false;

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      try {
        socket.end();
        socket.destroy();
      } catch {}
      if (err) reject(err);
      else resolve(latestPatch);
    };

    const sendJson = (destinationId: string, namespace: string, payload: Record<string, unknown>) => {
      socket.write(
        encodeCastFrame({
          sourceId: "sender-0",
          destinationId,
          namespace,
          payloadUtf8: JSON.stringify(payload),
        }),
      );
    };

    const timer = setTimeout(() => {
      if (loadSent) finish();
      else finish();
    }, opTimeoutMs);

    socket.on("secureConnect", () => {
      sendJson("receiver-0", NS_CONNECTION, { type: "CONNECT" });
      if (command.type === "SET_VOLUME") {
        sendJson("receiver-0", NS_RECEIVER, {
          type: "SET_VOLUME",
          requestId: requestId++,
          volume: { level: Math.max(0, Math.min(1, command.level / 100)) },
        });
      } else if (command.type === "SET_MUTED") {
        sendJson("receiver-0", NS_RECEIVER, {
          type: "SET_VOLUME",
          requestId: requestId++,
          volume: { muted: command.muted },
        });
      } else if (command.type === "STOP") {
        sendJson("receiver-0", NS_RECEIVER, { type: "STOP", requestId: requestId++ });
      } else if (command.type === "LAUNCH_APP") {
        sendJson("receiver-0", NS_RECEIVER, {
          type: "LAUNCH",
          appId: command.appId,
          requestId: requestId++,
        });
      }
      sendJson("receiver-0", NS_RECEIVER, { type: "GET_STATUS", requestId: requestId++ });
    });

    socket.on("data", (chunk) => {
      rxBuf = Buffer.concat([rxBuf, chunk]);
      while (rxBuf.length >= 4) {
        const frameLen = rxBuf.readUInt32BE(0);
        if (frameLen > 1024 * 1024) {
          clearTimeout(timer);
          return finish(new Error("Invalid CastV2 frame size"));
        }
        if (rxBuf.length < 4 + frameLen) break;
        const payloadBuf = rxBuf.subarray(4, 4 + frameLen);
        rxBuf = rxBuf.subarray(4 + frameLen);
        const env = decodeCastProtobuf(payloadBuf);

        if (env.namespace === NS_HEARTBEAT && env.payloadUtf8.includes('"PING"')) {
          sendJson("receiver-0", NS_HEARTBEAT, { type: "PONG" });
          continue;
        }
        if (!env.payloadUtf8) continue;
        try {
          const msg = JSON.parse(env.payloadUtf8);

          if (msg.type === "LOAD_FAILED" || msg.type === "LAUNCH_ERROR" || msg.type === "INVALID_REQUEST") {
            const reason = msg.reason || msg.detailedErrorCode || msg.type;
            latestPatch.statusText = `Cast error: ${reason}`;
            clearTimeout(timer);
            return finish(new Error(`Cast error: ${reason}`));
          }

          if (msg.type === "RECEIVER_STATUS" && msg.status) {
            const vol = msg.status.volume;
            const app = msg.status.applications?.[0];
            const isIdle = !app || Boolean(app.isIdleScreen);
            latestPatch = {
              ...latestPatch,
              online: true,
              volume: typeof vol?.level === "number" ? Math.round(vol.level * 100) : undefined,
              muted: typeof vol?.muted === "boolean" ? vol.muted : undefined,
              appName: app?.displayName ?? "Backdrop / Idle",
              statusText: app?.statusText || app?.displayName || "Ready to cast",
              playerState: !isIdle ? (currentPlayerState ?? "PLAYING") : "IDLE",
              ...(isIdle
                ? {
                    mediaTitle: undefined,
                    mediaSubtitle: undefined,
                    mediaThumbUrl: undefined,
                    mediaVideoId: undefined,
                    currentTime: undefined,
                    duration: undefined,
                    mediaUpdatedAt: undefined,
                  }
                : {}),
            };

            if (command.type === "CAST_URL" && !loadSent) {
              if (app?.appId === DEFAULT_MEDIA_RECEIVER_APP_ID && app?.transportId) {
                loadSent = true;
                transportId = app.transportId as string;
                const contentType = command.contentType || inferMediaContentType(command.url);
                const title =
                  command.title || command.url.split("/").pop()?.split("?")[0] || "Cast Media";
                const streamType = contentType.startsWith("image/")
                  ? "NONE"
                  : contentType.includes("mpegurl") || command.url.includes("/screen/")
                    ? "LIVE"
                    : "BUFFERED";
                sendJson(transportId, NS_CONNECTION, { type: "CONNECT" });
                sendJson(transportId, NS_MEDIA, {
                  type: "LOAD",
                  requestId: requestId++,
                  autoplay: true,
                  currentTime: 0,
                  media: {
                    contentId: command.url,
                    contentType,
                    streamType,
                    metadata: { metadataType: 0, title },
                  },
                });
                latestPatch.appName = "Default Media Receiver";
                latestPatch.statusText = title;
                latestPatch.playerState = "PLAYING";
              } else if (!launchedForCast) {
                launchedForCast = true;
                sendJson("receiver-0", NS_RECEIVER, {
                  type: "LAUNCH",
                  appId: DEFAULT_MEDIA_RECEIVER_APP_ID,
                  requestId: requestId++,
                });
              }
            } else if (
              (command.type === "MEDIA_TOGGLE" ||
                command.type === "SEEK" ||
                command.type === "NEXT" ||
                command.type === "PREV" ||
                command.type === "REFRESH") &&
              app?.transportId &&
              !app.isIdleScreen &&
              !transportId
            ) {
              transportId = app.transportId as string;
              sendJson(transportId, NS_CONNECTION, { type: "CONNECT" });
              sendJson(transportId, NS_MEDIA, { type: "GET_STATUS", requestId: requestId++ });
            } else if (command.type === "LAUNCH_APP" && app?.appId === command.appId) {
              clearTimeout(timer);
              finish();
            } else if (
              command.type !== "MEDIA_TOGGLE" &&
              command.type !== "SEEK" &&
              command.type !== "NEXT" &&
              command.type !== "PREV" &&
              command.type !== "CAST_URL" &&
              command.type !== "LAUNCH_APP" &&
              !(command.type === "REFRESH" && app?.transportId && !app.isIdleScreen)
            ) {
              clearTimeout(timer);
              finish();
            }
          } else if (msg.type === "MEDIA_STATUS" && Array.isArray(msg.status) && msg.status.length === 0) {
            latestPatch.playerState = "IDLE";
            latestPatch.currentTime = undefined;
            latestPatch.duration = undefined;
            latestPatch.mediaUpdatedAt = undefined;
            if (command.type === "REFRESH" || command.type === "SEEK") {
              clearTimeout(timer);
              finish();
            }
          } else if (msg.type === "MEDIA_STATUS" && Array.isArray(msg.status) && msg.status[0]) {
            const st = msg.status[0];
            const pState = (st.playerState as CastState["playerState"]) ?? "IDLE";
            latestPatch.playerState = pState;
            latestPatch.mediaUpdatedAt = Date.now();
            latestPatch.currentTime = typeof st.currentTime === "number" ? st.currentTime : undefined;
            if (st.media) {
              latestPatch.duration =
                typeof st.media.duration === "number" ? st.media.duration : undefined;
              const meta = st.media.metadata;
              latestPatch.mediaTitle = meta?.title ? String(meta.title) : undefined;
              if (meta?.title) {
                latestPatch.statusText = String(meta.title);
              }
              latestPatch.mediaSubtitle =
                meta?.subtitle || meta?.artist ? String(meta.subtitle || meta.artist) : undefined;
              const imgUrl = Array.isArray(meta?.images) ? meta.images[0]?.url : undefined;
              const ytId =
                typeof st.media.contentId === "string"
                  ? extractYouTubeVideoId(st.media.contentId)
                  : null;
              latestPatch.mediaVideoId = ytId ?? undefined;
              if (typeof imgUrl === "string" && imgUrl.startsWith("http")) {
                latestPatch.mediaThumbUrl = imgUrl;
              } else if (ytId) {
                latestPatch.mediaThumbUrl = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
              } else {
                latestPatch.mediaThumbUrl = undefined;
              }
            }

            if (command.type === "CAST_URL" && loadSent) {
              clearTimeout(timer);
              finish();
            } else if (command.type === "MEDIA_TOGGLE" && transportId && mediaSessionId === null) {
              mediaSessionId = st.mediaSessionId as number;
              const nextCmd = pState === "PLAYING" ? "PAUSE" : "PLAY";
              sendJson(transportId, NS_MEDIA, {
                type: nextCmd,
                mediaSessionId,
                requestId: requestId++,
              });
              latestPatch.playerState = nextCmd === "PAUSE" ? "PAUSED" : "PLAYING";
              setTimeout(() => {
                clearTimeout(timer);
                finish();
              }, 80);
            } else if (
              (command.type === "NEXT" || command.type === "PREV") &&
              transportId &&
              mediaSessionId === null
            ) {
              mediaSessionId = st.mediaSessionId as number;
              sendJson(transportId, NS_MEDIA, {
                type: command.type === "NEXT" ? "QUEUE_NEXT" : "QUEUE_PREV",
                mediaSessionId,
                requestId: requestId++,
              });
              setTimeout(() => {
                clearTimeout(timer);
                finish();
              }, 120);
            } else if (command.type === "SEEK" && transportId && mediaSessionId === null) {
              mediaSessionId = st.mediaSessionId as number;
              const cur = typeof st.currentTime === "number" ? st.currentTime : 0;
              let target =
                typeof command.positionSec === "number"
                  ? Math.max(0, command.positionSec)
                  : Math.max(0, cur + (command.deltaSec ?? 0));
              if (typeof st.media?.duration === "number" && st.media.duration > 0) {
                target = Math.min(st.media.duration, target);
              }
              sendJson(transportId, NS_MEDIA, {
                type: "SEEK",
                mediaSessionId,
                currentTime: target,
                requestId: requestId++,
              });
              latestPatch.currentTime = target;
              latestPatch.mediaUpdatedAt = Date.now();
              setTimeout(() => {
                clearTimeout(timer);
                finish();
              }, 80);
            } else if (command.type === "REFRESH") {
              clearTimeout(timer);
              finish();
            }
          }
        } catch {}
      }
    });

    socket.on("error", (err) => {
      clearTimeout(timer);
      finish(err);
    });
    socket.on("timeout", () => {
      clearTimeout(timer);
      if (loadSent) finish();
      else finish(new Error("CastV2 connection timeout"));
    });
  });
}
