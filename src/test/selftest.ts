import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { executeAssistantCommand } from "../main/assistant";
import {
  ATV_KEY_MAP,
  AtvRemoteManager,
  encodeRemoteVoiceBegin,
  encodeRemoteVoiceEnd,
  encodeRemoteVoicePayload,
  extractVoiceBeginSessionId,
  mapCharToAndroidKey,
  readDelimitedVarint,
} from "../main/atvRemote";
import {
  buildMdnsQueryPacket,
  decodeCastProtobuf,
  encodeCastFrame,
  extractYouTubeVideoId,
  inferMediaContentType,
  parseMdnsPacket,
} from "../main/castProtocol";
import { LocalMediaServer } from "../main/localMediaServer";
import { HomeStore } from "../main/store";
import { GHS_ICONS, GHS_PALETTE, REA_EVIDENCE_SUMMARY } from "../shared/reaTokens";

// 1. Verify REA-extracted Google Home 4.42.29.0 tokens & icons
assert.equal(REA_EVIDENCE_SUMMARY.packageName, "com.google.android.apps.chromecast.app");
assert.equal(REA_EVIDENCE_SUMMARY.versionName, "4.42.29.0");
assert.ok(GHS_PALETTE.dark.lightingAccent === "#f1c100");
assert.ok(GHS_ICONS.homeLogo.startsWith("M480,533Z"));

// 2. Verify CASTV2 CastMessage protobuf framing roundtrip
const payload = JSON.stringify({ type: "SET_VOLUME", requestId: 7, volume: { level: 0.65 } });
const frame = encodeCastFrame({
  sourceId: "sender-0",
  destinationId: "receiver-0",
  namespace: "urn:x-cast:com.google.cast.receiver",
  payloadUtf8: payload,
});
assert.equal(frame.readUInt32BE(0), frame.length - 4);
const decoded = decodeCastProtobuf(frame.subarray(4));
assert.equal(decoded.protocolVersion, 0);
assert.equal(decoded.sourceId, "sender-0");
assert.equal(decoded.destinationId, "receiver-0");
assert.equal(decoded.namespace, "urn:x-cast:com.google.cast.receiver");
assert.equal(decoded.payloadUtf8, payload);

// 3. Verify mDNS _googlecast._tcp.local query packet & TXT response parser
const queryPkt = buildMdnsQueryPacket("_googlecast._tcp.local");
assert.equal(queryPkt.readUInt16BE(4), 1); // QDCOUNT = 1

function dnsName(name: string): Buffer {
  return Buffer.concat([
    ...name.split(".").map((p) => Buffer.concat([Buffer.from([p.length]), Buffer.from(p)])),
    Buffer.from([0]),
  ]);
}
const instName = "Nest-Audio-123._googlecast._tcp.local";
const txtEntries = ["id=abcd1234", "fn=Studio Speaker", "md=Google Nest Audio", "rs=Spotify"].map(
  (s) => Buffer.concat([Buffer.from([Buffer.byteLength(s)]), Buffer.from(s)]),
);
const txtData = Buffer.concat(txtEntries);
const hdr = Buffer.alloc(12);
hdr.writeUInt16BE(1, 6); // ANCOUNT = 1
const rrMeta = Buffer.alloc(10);
rrMeta.writeUInt16BE(16, 0); // TXT
rrMeta.writeUInt16BE(1, 2); // IN
rrMeta.writeUInt32BE(120, 4);
rrMeta.writeUInt16BE(txtData.length, 8);
const mdnsResp = Buffer.concat([hdr, dnsName(instName), rrMeta, txtData]);

const acc = {
  ptrs: new Set<string>(),
  srvs: new Map<string, { port: number; target: string }>(),
  txts: new Map<string, Record<string, string>>(),
  ips: new Map<string, string>(),
};
parseMdnsPacket(mdnsResp, "192.168.1.77", acc);
assert.ok(acc.ptrs.has(instName));
assert.equal(acc.txts.get(instName)?.fn, "Studio Speaker");
assert.equal(acc.txts.get(instName)?.md, "Google Nest Audio");
assert.equal(acc.ips.get(`__sender__:${instName}`), "192.168.1.77");

// 4. Verify HomeStore state persistence, device mutations, routines & LAN merging
const tmpDir = mkdtempSync(path.join(os.tmpdir(), "gh-desktop-test-"));
try {
  const store = new HomeStore(path.join(tmpDir, "home-state.json"));
  assert.ok(store.getState().devices.length >= 8);

  store.updateDevice("light-living-ceiling", {
    light: { on: true, brightness: 42, colorHex: "#64b5f6" },
  });
  assert.equal(store.getDevice("light-living-ceiling")?.light?.brightness, 42);

  store.runRoutine("routine-leaving-home");
  assert.equal(store.getDevice("light-living-ceiling")?.light?.on, false);
  assert.equal(store.getDevice("thermostat-hall")?.thermostat?.mode, "eco");
  assert.equal(store.getDevice("lock-front-door")?.lock?.locked, true);

  const afterLan = store.mergeLanCastDevices([
    {
      deviceId: "abcd1234",
      friendlyName: "Studio Speaker",
      model: "Google Nest Audio",
      host: "192.168.1.77",
      port: 8009,
      statusText: "Spotify",
      firmware: "1.56.324896",
    },
  ]);
  assert.equal(afterLan.lanDevicesFound, 1);
  assert.equal(store.getDevice("lan-cast-abcd1234")?.cast?.isRealLan, true);
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}

// 5. Verify media content-type inference & LocalMediaServer HTTP Range streaming
assert.equal(inferMediaContentType("movie.mp4"), "video/mp4");
assert.equal(inferMediaContentType("live.m3u8?token=1"), "application/x-mpegurl");
assert.equal(inferMediaContentType("song.mp3"), "audio/mpeg");
assert.equal(extractYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
assert.equal(extractYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ?t=42"), "dQw4w9WgXcQ");
assert.equal(extractYouTubeVideoId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");

// 6. Verify Android TV keyboard character & gamepad keycode mappings
assert.deepEqual(mapCharToAndroidKey("a"), { codeName: "KEYCODE_A", shift: false });
assert.deepEqual(mapCharToAndroidKey("Z"), { codeName: "KEYCODE_Z", shift: true });
assert.deepEqual(mapCharToAndroidKey("7"), { codeName: "KEYCODE_7", shift: false });
assert.deepEqual(mapCharToAndroidKey(" "), { codeName: "KEYCODE_SPACE", shift: false });
assert.equal(ATV_KEY_MAP.BUTTON_A, "KEYCODE_BUTTON_A");
assert.equal(ATV_KEY_MAP.BUTTON_R2, "KEYCODE_BUTTON_R2");
assert.deepEqual(readDelimitedVarint(Buffer.from([0x1a, 0x00])), { length: 26, headerBytes: 1 });
assert.deepEqual(readDelimitedVarint(Buffer.from([0x96, 0x01, 0x00])), {
  length: 150,
  headerBytes: 2,
});
const vb = encodeRemoteVoiceBegin(42);
assert.equal(extractVoiceBeginSessionId(vb), 42);
assert.ok(encodeRemoteVoicePayload(42, Buffer.from([1, 2, 3, 4])).length >= 8);
assert.ok(encodeRemoteVoiceEnd(42).length > 4);

async function testMediaServer(): Promise<void> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "gh-media-test-"));
  const file = path.join(dir, "clip.mp4");
  writeFileSync(file, Buffer.from("0123456789ABCDEF"));
  const srv = new LocalMediaServer();
  try {
    const exposed = await srv.exposeFile(file);
    assert.equal(exposed.contentType, "video/mp4");
    const body = await new Promise<{ status: number; data: string }>((resolve, reject) => {
      const req = http.get(exposed.url, { headers: { Range: "bytes=2-7" } }, (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, data }));
      });
      req.on("error", reject);
    });
    assert.equal(body.status, 206);
    assert.equal(body.data, "234567");

    // Live H.264 MP4 screen-cast init chunk streaming check
    let readyFired = false;
    const live = await srv.startLiveStream(undefined, "video/mp4", () => {
      readyFired = true;
    });
    srv.pushLiveChunk(Buffer.from("MP4_FTYP_MOOV"));
    assert.equal(readyFired, true);
    const liveData = await new Promise<{ contentType: string; chunk: string }>((resolve, reject) => {
      const req = http.get(live.url, (res) => {
        res.once("data", (c) => {
          req.destroy();
          resolve({ contentType: String(res.headers["content-type"]), chunk: c.toString("utf8") });
        });
      });
      req.on("error", reject);
    });
    assert.equal(liveData.contentType, "video/mp4");
    assert.equal(liveData.chunk, "MP4_FTYP_MOOV");

    // Live MJPEG ultra-low-latency mirror check
    const mjpeg = await srv.startMjpegMirror();
    srv.pushMjpegFrame(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    const mjpegRes = await new Promise<{ contentType: string; len: number }>((resolve, reject) => {
      const req = http.get(mjpeg.mjpegUrl, (res) => {
        res.once("data", (c) => {
          req.destroy();
          resolve({ contentType: String(res.headers["content-type"]), len: c.length });
        });
      });
      req.on("error", reject);
    });
    assert.ok(mjpegRes.contentType.includes("multipart/x-mixed-replace"));
    assert.ok(mjpegRes.len > 0);

    // 7. Verify Ask Home Voice & Text Assistant intent engine
    const store2 = new HomeStore(path.join(dir, "assistant-state.json"));
    const dummyAtv = new AtvRemoteManager(path.join(dir, "certs.json"), () => {});
    const res1 = await executeAssistantCommand("Set thermostat to 23", store2, dummyAtv, async () => {});
    assert.equal(res1.ok, true);
    assert.equal(store2.getDevice("thermostat-hall")?.thermostat?.targetTempC, 23);

    const res2 = await executeAssistantCommand("Turn off living room lights", store2, dummyAtv, async () => {});
    assert.equal(res2.ok, true);
    assert.equal(store2.getDevice("light-living-ceiling")?.light?.on, false);

    const res3 = await executeAssistantCommand("Hey Google, volume up", store2, dummyAtv, async () => {});
    assert.equal(res3.ok, true);
    const res4 = await executeAssistantCommand("Ok Google, sing a song about amjad", store2, dummyAtv, async () => {});
    assert.equal(res4.ok, true);
    assert.ok(res4.reply.includes("amjad"));
  } finally {
    srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

void testMediaServer().then(() => {
  console.log("All Google Home Desktop self-tests passed.");
});
