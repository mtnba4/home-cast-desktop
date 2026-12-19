import type { GoogleHomeDesktopApi } from "../main/preload";
import { GHS_ICONS, GHS_PALETTE, LIGHT_SWATCHES, REA_EVIDENCE_SUMMARY } from "../shared/reaTokens";
import type {
  AtvKeyDirection,
  AtvKeyName,
  AtvStatusEvent,
  DeviceKind,
  HomeDevice,
  HomeState,
  NavTab,
  ScreenSourceInfo,
  ThermostatMode,
} from "../shared/types";

declare global {
  interface Window {
    googleHome: GoogleHomeDesktopApi;
  }
}

type SpaceFilter = "all" | "lighting" | "climate" | "security" | "cast";
type TvSubTab = "remote" | "cast" | "gamepad";

let state: HomeState | null = null;
let activeTab: NavTab = "favorites";
let spaceFilter: SpaceFilter = "all";
let activeOnly = true;
let searchQuery = "";
let selectedDeviceId: string | null = "thermostat-hall";
let isScanningLan = false;
let showAddModal = false;
const atvStatuses = new Map<string, AtvStatusEvent>();
let tvSubTab: TvSubTab = "remote";
let remoteInputMode: "dpad" | "trackpad" = "dpad";
let keyboardControlEnabled = true;
let remoteKeyScheme: "arrows" | "wasd" = "arrows";
let lastKeyFeedback = "";

type ControlsMode = "remote" | "gamepad";
type ControlBindings = Record<ControlsMode, Partial<Record<AtvKeyName, string>>>;

const CONTROLS_STORAGE_KEY = "homeCast.customControls.v1";

const DEFAULT_REMOTE_BINDINGS: Partial<Record<AtvKeyName, string>> = {
  UP: "ArrowUp",
  DOWN: "ArrowDown",
  LEFT: "ArrowLeft",
  RIGHT: "ArrowRight",
  SELECT: "Enter",
  BACK: "Escape",
  HOME: "Home",
  VOLUME_UP: "+",
  VOLUME_DOWN: "-",
  DEL: "Backspace",
};

const DEFAULT_GAMEPAD_BINDINGS: Partial<Record<AtvKeyName, string>> = {
  UP: "w",
  DOWN: "s",
  LEFT: "a",
  RIGHT: "d",
  BUTTON_A: "j",
  BUTTON_B: "k",
  BUTTON_X: "u",
  BUTTON_Y: "i",
  BUTTON_L1: "q",
  BUTTON_R1: "e",
  BUTTON_L2: "1",
  BUTTON_R2: "3",
  BUTTON_START: "Enter",
  BUTTON_SELECT: "Tab",
  BACK: "Escape",
};

const REMOTE_CONTROL_ACTIONS: AtvKeyName[] = [
  "UP",
  "DOWN",
  "LEFT",
  "RIGHT",
  "SELECT",
  "BACK",
  "HOME",
  "VOLUME_UP",
  "VOLUME_DOWN",
  "DEL",
];

const GAMEPAD_CONTROL_ACTIONS: AtvKeyName[] = [
  "UP",
  "DOWN",
  "LEFT",
  "RIGHT",
  "BUTTON_A",
  "BUTTON_B",
  "BUTTON_X",
  "BUTTON_Y",
  "BUTTON_L1",
  "BUTTON_R1",
  "BUTTON_L2",
  "BUTTON_R2",
  "BUTTON_START",
  "BUTTON_SELECT",
  "BACK",
];

const CONTROL_ACTION_LABELS: Partial<Record<AtvKeyName, string>> = {
  UP: "Up",
  DOWN: "Down",
  LEFT: "Left",
  RIGHT: "Right",
  SELECT: "OK / Select",
  BACK: "Back",
  HOME: "Home",
  VOLUME_UP: "Volume +",
  VOLUME_DOWN: "Volume −",
  DEL: "Backspace",
  BUTTON_A: "Button A",
  BUTTON_B: "Button B",
  BUTTON_X: "Button X",
  BUTTON_Y: "Button Y",
  BUTTON_L1: "L1",
  BUTTON_R1: "R1",
  BUTTON_L2: "L2",
  BUTTON_R2: "R2",
  BUTTON_START: "Start",
  BUTTON_SELECT: "Select",
};

function loadControlBindings(): ControlBindings {
  try {
    const raw = localStorage.getItem(CONTROLS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ControlBindings>;
      return {
        remote: { ...DEFAULT_REMOTE_BINDINGS, ...(parsed.remote ?? {}) },
        gamepad: { ...DEFAULT_GAMEPAD_BINDINGS, ...(parsed.gamepad ?? {}) },
      };
    }
  } catch {}
  return {
    remote: { ...DEFAULT_REMOTE_BINDINGS },
    gamepad: { ...DEFAULT_GAMEPAD_BINDINGS },
  };
}

function saveControlBindings(bindings: ControlBindings): void {
  try {
    localStorage.setItem(CONTROLS_STORAGE_KEY, JSON.stringify(bindings));
  } catch {}
}

function formatKeyLabel(key?: string): string {
  if (!key) return "Unbound";
  if (key === "ArrowUp") return "↑";
  if (key === "ArrowDown") return "↓";
  if (key === "ArrowLeft") return "←";
  if (key === "ArrowRight") return "→";
  if (key === " ") return "Space";
  if (key === "Escape") return "Esc";
  if (key === "Backspace") return "Bksp";
  if (key.length === 1) return key.toUpperCase();
  return key;
}

function buildKeyLookup(mode: ControlsMode): Record<string, AtvKeyName> {
  const map: Record<string, AtvKeyName> = {};
  const bindings = controlBindings[mode];
  for (const [action, key] of Object.entries(bindings) as Array<[AtvKeyName, string | undefined]>) {
    if (!key) continue;
    map[key] = action;
    if (key.length === 1) {
      map[key.toLowerCase()] = action;
      map[key.toUpperCase()] = action;
    }
    if (key === "+") map["="] = action;
  }
  if (mode === "gamepad") {
    const arrowFallbacks: Array<[string, AtvKeyName]> = [
      ["ArrowUp", "UP"],
      ["ArrowDown", "DOWN"],
      ["ArrowLeft", "LEFT"],
      ["ArrowRight", "RIGHT"],
    ];
    for (const [arrowKey, action] of arrowFallbacks) {
      if (!(arrowKey in map)) map[arrowKey] = action;
    }
    if (!(" " in map)) map[" "] = "BUTTON_A";
  }
  return map;
}

function isCastDeviceConnected(dev: HomeDevice): boolean {
  return !dev.cast?.isRealLan || atvStatuses.get(dev.cast.host)?.status === "connected";
}

function renderControlsEditor(mode: ControlsMode): string {
  const actions = mode === "remote" ? REMOTE_CONTROL_ACTIONS : GAMEPAD_CONTROL_ACTIONS;
  const bindings = controlBindings[mode];
  return `
    <div class="controls-editor">
      <div class="controls-editor-header">
        <strong>${mode === "remote" ? "Remote Controls" : "Gamepad Controls"}</strong>
        <div style="display:flex;gap:6px">
          <button type="button" class="pill-btn" id="btn-reset-controls" style="padding:4px 9px;font-size:11px">Reset Defaults</button>
          <button type="button" class="pill-btn primary" id="btn-close-controls" style="padding:4px 10px;font-size:11px">Done</button>
        </div>
      </div>
      <div class="controls-editor-grid">
        ${actions
          .map((action) => {
            const listening = listeningControlAction === action;
            const keyText = listening ? "Press a key…" : formatKeyLabel(bindings[action]);
            return `
              <div class="control-bind-row">
                <span class="control-bind-label">${CONTROL_ACTION_LABELS[action] ?? action}</span>
                <button type="button" class="control-bind-btn ${listening ? "listening" : ""}" data-rebind-action="${action}">
                  ${escapeHtml(keyText)}
                </button>
              </div>
            `;
          })
          .join("")}
      </div>
    </div>
  `;
}

let controlBindings: ControlBindings = loadControlBindings();
remoteKeyScheme =
  controlBindings.remote.UP?.toLowerCase() === "w" &&
  controlBindings.remote.DOWN?.toLowerCase() === "s" &&
  controlBindings.remote.LEFT?.toLowerCase() === "a" &&
  controlBindings.remote.RIGHT?.toLowerCase() === "d"
    ? "wasd"
    : "arrows";
let editingControlsMode: ControlsMode | null = null;
let listeningControlAction: AtvKeyName | null = null;
let castUrlDraft = "";
let ytUrlDraft = "";
let atvPinDraft = "";
let tvTypeDraft = "";
let assistantDraft = "";
let assistantListening = false;
let assistantTtsEnabled = true;
let lastAssistantResult: { transcript: string; reply: string } | null = null;
let isScrubbingMedia = false;
let scrubPreviewSec: number | null = null;

// Screen-casting live capture state (kept outside innerHTML re-renders)
let screenSources: ScreenSourceInfo[] = [];
let screenPickerOpen = false;
let screenMode: "mjpeg" | "vp8-fast" | "vp8-hd" = "vp8-fast";
let activeScreenStream: MediaStream | null = null;
let activeScreenRecorder: MediaRecorder | null = null;
let activeMjpegTimer: number | null = null;
let activeMirrorUrl = "";
let activeScreenDeviceId: string | null = null;
let activeScreenSourceName = "";

// Physical gamepad polling state
let detectedGamepadName = "";
const heldPhysicalButtons = new Set<string>();
const heldKeyboardKeys = new Set<string>();

// Android TV Google Assistant live PCM microphone streaming state
let tvVoiceActiveHost: string | null = null;
let tvVoiceStream: MediaStream | null = null;
let tvVoiceAudioCtx: AudioContext | null = null;
let tvVoiceSource: MediaStreamAudioSourceNode | null = null;
let tvVoiceProc: ScriptProcessorNode | null = null;
let tvVoiceAutoStop: number | null = null;

function downsampleTo8kInt16(input: Float32Array, inputSampleRate: number): Uint8Array {
  const ratio = inputSampleRate / 8000;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j]!;
    const avg = sum / (end - start);
    const boosted = Math.max(-1, Math.min(1, avg * 1.8));
    out[i] = boosted < 0 ? Math.round(boosted * 0x8000) : Math.round(boosted * 0x7fff);
  }
  return new Uint8Array(out.buffer);
}

async function stopTvVoiceStreaming(): Promise<void> {
  if (tvVoiceAutoStop !== null) {
    clearTimeout(tvVoiceAutoStop);
    tvVoiceAutoStop = null;
  }
  if (tvVoiceProc) {
    try {
      tvVoiceProc.onaudioprocess = null;
      tvVoiceProc.disconnect();
    } catch {}
    tvVoiceProc = null;
  }
  if (tvVoiceSource) {
    try {
      tvVoiceSource.disconnect();
    } catch {}
    tvVoiceSource = null;
  }
  if (tvVoiceAudioCtx) {
    try {
      await tvVoiceAudioCtx.close();
    } catch {}
    tvVoiceAudioCtx = null;
  }
  if (tvVoiceStream) {
    for (const t of tvVoiceStream.getTracks()) t.stop();
    tvVoiceStream = null;
  }
  const host = tvVoiceActiveHost;
  tvVoiceActiveHost = null;
  if (host) {
    await window.googleHome.atvVoiceStop(host);
    lastKeyFeedback = "Sent voice to TV Google Assistant";
  }
  render();
}

async function startTvVoiceStreaming(host: string): Promise<void> {
  if (tvVoiceActiveHost) {
    await stopTvVoiceStreaming();
    return;
  }
  lastKeyFeedback = "Opening PC microphone…";
  render();

  // Warm up the PC mic BEFORE triggering KEYCODE_SEARCH so we don't miss the first second of speech
  let stream: MediaStream;
  let ctx: AudioContext;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
      video: false,
    });
    ctx = new AudioContext();
    await ctx.resume();
  } catch (err) {
    lastKeyFeedback = `Mic access failed: ${err instanceof Error ? err.message : String(err)}`;
    render();
    return;
  }

  lastKeyFeedback = "Opening Google Assistant on TV…";
  render();

  const started = await window.googleHome.atvVoiceStart(host);
  if (!started.ok) {
    for (const t of stream.getTracks()) t.stop();
    try {
      await ctx.close();
    } catch {}
    lastKeyFeedback = started.message;
    atvStatuses.set(host, { host, status: "connected", message: started.message });
    render();
    return;
  }

  try {
    const source = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);

    // Keep strong module-level refs so Chromium/V8 never GCs ScriptProcessorNode mid-stream
    tvVoiceActiveHost = host;
    tvVoiceStream = stream;
    tvVoiceAudioCtx = ctx;
    tvVoiceSource = source;
    tvVoiceProc = proc;
    let totalBytesSent = 0;
    lastKeyFeedback = "🎙 Speak now — streaming 8kHz PCM to TV…";
    render();

    proc.onaudioprocess = (ev) => {
      // Zero output buffer directly so Chromium never prunes the audio graph and never plays echo
      ev.outputBuffer.getChannelData(0).fill(0);
      if (!tvVoiceActiveHost) return;
      const mono = ev.inputBuffer.getChannelData(0);
      let peak = 0;
      for (let i = 0; i < mono.length; i++) {
        const a = Math.abs(mono[i]!);
        if (a > peak) peak = a;
      }
      const pcm = downsampleTo8kInt16(mono, ctx.sampleRate);
      totalBytesSent += pcm.byteLength;
      window.googleHome.atvVoicePcm(host, pcm);
      const kb = (totalBytesSent / 1024).toFixed(1);
      const pct = Math.min(100, Math.round(peak * 200));
      lastKeyFeedback = `🎙 Streaming to TV • Mic ${pct}% • ${kb} KB`;
      const el = document.getElementById("tv-last-key");
      if (el) el.textContent = lastKeyFeedback;
    };

    source.connect(proc);
    proc.connect(ctx.destination);

    tvVoiceAutoStop = window.setTimeout(() => {
      void stopTvVoiceStreaming();
    }, 6500);
  } catch (err) {
    await stopTvVoiceStreaming();
    lastKeyFeedback = `Mic capture failed: ${err instanceof Error ? err.message : String(err)}`;
    render();
  }
}

function formatSec(sec?: number): string {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec < 0) return "0:00";
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${m < 10 ? "0" : ""}${m}:${s < 10 ? "0" : ""}${s}`;
  }
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

function getSelectedCastDevice(): HomeDevice | null {
  if (!state || !selectedDeviceId) return null;
  const d = state.devices.find((x) => x.id === selectedDeviceId);
  return d?.kind === "cast" && d.cast ? d : null;
}

async function dispatchAtvKey(
  dev: HomeDevice,
  key: AtvKeyName,
  direction: AtvKeyDirection = "SHORT",
): Promise<void> {
  if (!dev.cast) return;
  lastKeyFeedback = `${key}${direction === "START_LONG" ? " (hold)" : direction === "END_LONG" ? " (up)" : ""}`;
  const feedbackEl = document.getElementById("tv-last-key");
  if (feedbackEl) feedbackEl.textContent = lastKeyFeedback;
  if (!dev.cast.isRealLan) {
    atvStatuses.set(dev.cast.host, {
      host: dev.cast.host,
      status: "connected",
      message: `Simulated: ${lastKeyFeedback}`,
    });
    return;
  }
  const ev = await window.googleHome.atvSendKey(dev.cast.host, key, direction);
  atvStatuses.set(dev.cast.host, ev);
}

async function stopActiveScreenCast(): Promise<void> {
  if (activeMjpegTimer !== null) {
    clearInterval(activeMjpegTimer);
    activeMjpegTimer = null;
  }
  if (activeScreenRecorder) {
    try {
      activeScreenRecorder.stop();
    } catch {}
    activeScreenRecorder = null;
  }
  if (activeScreenStream) {
    for (const track of activeScreenStream.getTracks()) track.stop();
    activeScreenStream = null;
  }
  const devId = activeScreenDeviceId;
  const wasMjpeg = Boolean(activeMirrorUrl);
  activeScreenDeviceId = null;
  activeScreenSourceName = "";
  activeMirrorUrl = "";
  if (devId) {
    state = wasMjpeg
      ? await window.googleHome.stopMjpegMirror(devId)
      : await window.googleHome.stopScreenCast(devId);
  }
  render();
}

async function startDesktopScreenCast(deviceId: string, source: ScreenSourceInfo): Promise<void> {
  await stopActiveScreenCast();
  const isHd = screenMode === "vp8-hd";
  try {
    // Electron desktopCapturer constraint syntax
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: "desktop",
          chromeMediaSourceId: source.id,
          maxWidth: isHd ? 1280 : 854,
          maxHeight: isHd ? 720 : 480,
          maxFrameRate: screenMode === "mjpeg" ? 18 : isHd ? 30 : 24,
        },
      } as unknown as MediaTrackConstraints,
    });

    activeScreenStream = stream;
    activeScreenDeviceId = deviceId;
    activeScreenSourceName = source.name;
    screenPickerOpen = false;

    if (screenMode === "mjpeg") {
      const started = await window.googleHome.startMjpegMirror(deviceId, source.name);
      state = started.state;
      activeMirrorUrl = started.mirrorUrl;

      const hiddenVid = document.createElement("video");
      hiddenVid.srcObject = stream;
      hiddenVid.muted = true;
      await hiddenVid.play();

      const canvas = document.createElement("canvas");
      canvas.width = 854;
      canvas.height = 480;
      const ctx = canvas.getContext("2d");
      let encoding = false;

      activeMjpegTimer = window.setInterval(() => {
        if (!ctx || encoding || !activeScreenStream) return;
        encoding = true;
        ctx.drawImage(hiddenVid, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          async (blob) => {
            try {
              if (blob) {
                const bytes = new Uint8Array(await blob.arrayBuffer());
                window.googleHome.pushMjpegFrame(bytes);
              }
            } finally {
              encoding = false;
            }
          },
          "image/jpeg",
          0.62,
        );
      }, 60);
    } else {
      // VP8 has zero B-frames and flushes 60ms chunks immediately (avoids Chromium MP4 moof mux lag)
      const preferredMimes = ["video/webm;codecs=vp8", "video/webm", "video/mp4"];
      const mimeType = preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) ?? "video/webm";
      const baseContentType = mimeType.startsWith("video/mp4") ? "video/mp4" : "video/webm";

      const started = await window.googleHome.startScreenCast(deviceId, source.name, baseContentType);
      state = started.state;

      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: isHd ? 2_000_000 : 850_000,
      });
      recorder.ondataavailable = async (ev) => {
        if (ev.data && ev.data.size > 0) {
          const buf = new Uint8Array(await ev.data.arrayBuffer());
          window.googleHome.pushScreenChunk(buf);
        }
      };
      recorder.start(isHd ? 100 : 60);
      activeScreenRecorder = recorder;
    }

    stream.getVideoTracks()[0]?.addEventListener("ended", () => {
      void stopActiveScreenCast();
    });
    render();
  } catch (err) {
    const dev = state?.devices.find((d) => d.id === deviceId);
    if (dev?.cast) {
      atvStatuses.set(dev.cast.host, {
        host: dev.cast.host,
        status: "error",
        message: `Screen capture failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
    render();
  }
}

function svgIcon(pathData: string, viewBox = "0 0 960 960"): string {
  return `<svg viewBox="${viewBox}" aria-hidden="true"><path d="${pathData}"/></svg>`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function applyThemeTokens(theme: "dark" | "light"): void {
  document.body.dataset.theme = theme;
  const p = GHS_PALETTE[theme];
  const root = document.documentElement.style;
  root.setProperty("--bg", p.bg);
  root.setProperty("--surface", p.surface);
  root.setProperty("--surface-elevated", p.surfaceElevated);
  root.setProperty("--surface-high", p.surfaceHigh);
  root.setProperty("--text-primary", p.textPrimary);
  root.setProperty("--text-secondary", p.textSecondary);
  root.setProperty("--outline", p.outline);
  root.setProperty("--active-container", p.activeContainer);
  root.setProperty("--active-accent", p.activeAccent);
  root.setProperty("--on-active", p.onActive);
  root.setProperty("--lighting-container", p.lightingContainer);
  root.setProperty("--lighting-fill", p.lightingFill);
  root.setProperty("--lighting-accent", p.lightingAccent);
  root.setProperty("--on-lighting", p.onLighting);
  root.setProperty("--heating-container", p.heatingContainer);
  root.setProperty("--heating-accent", p.heatingAccent);
  root.setProperty("--on-heating", p.onHeating);
  root.setProperty("--cooling-container", p.coolingContainer);
  root.setProperty("--cooling-accent", p.coolingAccent);
  root.setProperty("--on-cooling", p.onCooling);
  root.setProperty("--eco-container", p.ecoContainer);
  root.setProperty("--eco-accent", p.ecoAccent);
  root.setProperty("--caution-container", p.cautionContainer);
  root.setProperty("--caution-accent", p.cautionAccent);
  root.setProperty("--cast-container", p.castContainer);
  root.setProperty("--cast-accent", p.castAccent);
}

function isDeviceActive(d: HomeDevice): boolean {
  if (!d.online) return false;
  if (d.kind === "light") return Boolean(d.light?.on);
  if (d.kind === "switch") return Boolean(d.switch?.on);
  if (d.kind === "thermostat") return Boolean(d.thermostat && d.thermostat.mode !== "off");
  if (d.kind === "lock") return Boolean(d.lock && !d.lock.locked);
  if (d.kind === "cast") {
    return Boolean(
      d.cast &&
        d.cast.online &&
        (d.cast.playerState === "PLAYING" ||
          d.cast.playerState === "BUFFERING" ||
          d.cast.playerState === "PAUSED" ||
          d.cast.isRealLan),
    );
  }
  return d.online;
}

function deviceMatchesSpace(d: HomeDevice, filter: SpaceFilter): boolean {
  if (filter === "all") return true;
  if (filter === "lighting") return d.kind === "light";
  if (filter === "climate") return d.kind === "thermostat";
  if (filter === "security") return d.kind === "lock" || d.kind === "switch";
  if (filter === "cast") return d.kind === "cast";
  return true;
}

function getDeviceIcon(d: HomeDevice): string {
  if (d.kind === "light") {
    return svgIcon(d.light?.on ? GHS_ICONS.lightbulbFilled : GHS_ICONS.lightbulbOutline);
  }
  if (d.kind === "thermostat") return svgIcon(GHS_ICONS.thermostat);
  if (d.kind === "lock") {
    return svgIcon(d.lock?.locked ? GHS_ICONS.lockClosed : GHS_ICONS.lockOpen);
  }
  if (d.kind === "switch") return svgIcon(GHS_ICONS.power);
  if (d.cast?.model.toLowerCase().includes("tv")) return svgIcon(GHS_ICONS.tv);
  return svgIcon(GHS_ICONS.speaker);
}

function getDeviceTileClasses(d: HomeDevice): string {
  const cls = ["device-tile", `kind-${d.kind}`];
  if (d.id === selectedDeviceId) cls.push("selected-tile");
  if (d.kind === "light" && d.light?.on) cls.push("is-on");
  if (d.kind === "switch" && d.switch?.on) cls.push("is-on");
  if (d.kind === "lock") cls.push(d.lock?.locked ? "is-locked" : "is-unlocked");
  if (d.kind === "thermostat" && d.thermostat) cls.push(`mode-${d.thermostat.mode}`);
  if (d.kind === "cast" && d.cast?.playerState === "PLAYING" && isCastDeviceConnected(d)) cls.push("is-playing");
  return cls.join(" ");
}

function getDeviceStatusLine(d: HomeDevice): string {
  if (d.kind === "light" && d.light) {
    return d.light.on ? `On • ${d.light.brightness}%` : "Off";
  }
  if (d.kind === "thermostat" && d.thermostat) {
    const t = d.thermostat;
    if (t.mode === "off") return `Off • Indoor ${t.ambientTempC.toFixed(1)}°`;
    const verb = t.mode === "heat" ? "Heating" : t.mode === "cool" ? "Cooling" : "Eco";
    return `${verb} to ${t.targetTempC.toFixed(1)}° • Now ${t.ambientTempC.toFixed(1)}°`;
  }
  if (d.kind === "lock" && d.lock) {
    return d.lock.locked ? "Locked" : "Unlocked";
  }
  if (d.kind === "switch" && d.switch) {
    return d.switch.on ? `On • ${d.switch.watts} W` : "Off";
  }
  if (d.kind === "cast" && d.cast) {
    if (!d.online) return "Offline";
    if (!isCastDeviceConnected(d)) return "Not connected";
    const vol = d.cast.muted ? "Muted" : `${d.cast.volume}%`;
    return `${d.cast.statusText} • ${vol}`;
  }
  return d.online ? "Online" : "Offline";
}

function renderDeviceTile(d: HomeDevice): string {
  const fillStyle =
    d.kind === "light" && d.light?.on ? `width:${d.light.brightness}%` : "width:0%";

  let rightControls = "";
  if (d.kind === "thermostat" && d.thermostat && d.thermostat.mode !== "off") {
    rightControls = `
      <span class="inline-stepper">
        <button class="mini-round-btn" data-step-temp="-0.5" data-id="${d.id}" title="Lower 0.5°">−</button>
        <button class="mini-round-btn" data-step-temp="0.5" data-id="${d.id}" title="Raise 0.5°">+</button>
      </span>`;
  } else if (d.kind === "cast" && d.cast && isCastDeviceConnected(d)) {
    const label = d.cast.playerState === "PLAYING" ? "❚❚" : "▶";
    rightControls = `<button class="mini-round-btn" data-cast-toggle="${d.id}" title="Play / Pause">${label}</button>`;
  }

  const badge =
    d.kind === "cast" && d.cast
      ? `<span class="micro-badge">${d.cast.isRealLan ? "LAN" : "SIM"}</span>`
      : d.kind === "light" && d.light?.on
        ? `<span class="micro-badge" style="background:${d.light.colorHex};color:#1f1f1f">●</span>`
        : "";

  return `
    <div class="${getDeviceTileClasses(d)}" role="button" tabindex="0" aria-label="${escapeHtml(d.name)}, ${escapeHtml(getDeviceStatusLine(d))}" data-select-device="${d.id}" ${
      d.kind === "light" ? `data-drag-light="${d.id}"` : ""
    }>
      <div class="tile-fill-bar" style="${fillStyle}"></div>
      <div class="tile-top">
        <button class="tile-icon-btn" data-primary-toggle="${d.id}" title="Toggle ${escapeHtml(d.name)}">
          ${getDeviceIcon(d)}
        </button>
        <div class="tile-badges">
          ${badge}
          <button class="mini-round-btn" data-fav-toggle="${d.id}" title="${
            d.favorite ? "Remove from Favorites" : "Pin to Favorites"
          }" style="width:28px;height:28px">
            ${svgIcon(d.favorite ? GHS_ICONS.starFilled : GHS_ICONS.starOutline)}
          </button>
        </div>
      </div>
      <div class="tile-bottom">
        <div class="tile-name">${escapeHtml(d.name)}</div>
        <div class="tile-meta">
          <span>${escapeHtml(getDeviceStatusLine(d))}</span>
          ${rightControls}
        </div>
      </div>
    </div>
  `;
}

function renderThermostatDial(d: HomeDevice): string {
  const t = d.thermostat!;
  const min = 10;
  const max = 32;
  const pct = Math.max(0, Math.min(1, (t.targetTempC - min) / (max - min)));
  const r = 84;
  const cx = 105;
  const cy = 105;
  const startDeg = 135;
  const sweepDeg = 270;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const pt = (deg: number) => ({
    x: cx + r * Math.cos(toRad(deg)),
    y: cy + r * Math.sin(toRad(deg)),
  });

  const arcPath = (endFraction: number) => {
    const endDeg = startDeg + Math.max(0.01, endFraction) * sweepDeg;
    const p1 = pt(startDeg);
    const p2 = pt(endDeg);
    const largeArc = endDeg - startDeg > 180 ? 1 : 0;
    return `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} A ${r} ${r} 0 ${largeArc} 1 ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  };

  const strokeColor =
    t.mode === "heat"
      ? "var(--heating-accent)"
      : t.mode === "cool"
        ? "var(--cooling-accent)"
        : t.mode === "eco"
          ? "var(--eco-accent)"
          : "var(--outline)";

  const modes: ThermostatMode[] = ["heat", "cool", "eco", "off"];

  return `
    <div class="inspector-card">
      <div class="dial-wrapper">
        <div class="nest-dial">
          <svg viewBox="0 0 210 210">
            <path d="${arcPath(1)}" fill="none" stroke="var(--outline)" stroke-width="14" stroke-linecap="round" opacity="0.45"/>
            ${
              t.mode !== "off"
                ? `<path d="${arcPath(pct)}" fill="none" stroke="${strokeColor}" stroke-width="14" stroke-linecap="round"/>`
                : ""
            }
          </svg>
          <div class="dial-center">
            <span class="dial-mode-label">${t.mode}</span>
            <span class="dial-temp">${t.mode === "off" ? "Off" : `${t.targetTempC.toFixed(1)}°`}</span>
            <span class="dial-ambient">Indoor ${t.ambientTempC.toFixed(1)}° • ${t.humidityPct}% RH</span>
          </div>
        </div>
        <div style="display:flex;gap:12px">
          <button class="pill-btn" data-step-temp="-0.5" data-id="${d.id}">− 0.5°C</button>
          <button class="pill-btn" data-step-temp="0.5" data-id="${d.id}">+ 0.5°C</button>
        </div>
        <div class="mode-pills">
          ${modes
            .map(
              (m) => `
            <button class="mode-pill ${t.mode === m ? "active" : ""}" data-thermo-mode="${m}" data-id="${d.id}">
              ${m.charAt(0).toUpperCase() + m.slice(1)}
            </button>`,
            )
            .join("")}
        </div>
      </div>
    </div>
  `;
}

function getEffectiveMediaSec(c: NonNullable<HomeDevice["cast"]>): number {
  const base = c.currentTime ?? 0;
  if (c.playerState !== "PLAYING" || !c.mediaUpdatedAt) return base;
  const elapsed = (Date.now() - c.mediaUpdatedAt) / 1000;
  const next = base + Math.max(0, elapsed);
  return typeof c.duration === "number" && c.duration > 0 ? Math.min(c.duration, next) : next;
}

function renderNowPlayingCard(dev: HomeDevice): string {
  const c = dev.cast!;
  const hasDuration = typeof c.duration === "number" && c.duration > 0;
  const curSec =
    isScrubbingMedia && scrubPreviewSec !== null ? scrubPreviewSec : getEffectiveMediaSec(c);
  const pct = hasDuration ? Math.max(0, Math.min(100, (curSec / c.duration!) * 100)) : 0;
  const displayTitle = c.mediaTitle || c.statusText || c.appName;
  const displaySub = c.mediaSubtitle || c.appName;

  return `
    <div class="now-playing-card">
      ${
        c.mediaThumbUrl
          ? `<div class="np-art-wrap">
              <img class="np-art-img" src="${escapeHtml(c.mediaThumbUrl)}" alt="${escapeHtml(displayTitle)}" />
              <span class="np-art-badge">${escapeHtml(c.appName)} · ${c.playerState === "PLAYING" ? "Playing" : c.playerState === "PAUSED" ? "Paused" : "Ready"}</span>
            </div>`
          : ""
      }
      <div class="np-body">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
          <div style="min-width:0">
            <div class="np-title">${escapeHtml(displayTitle)}</div>
            <div class="np-subtitle">${escapeHtml(displaySub)}</div>
          </div>
          <button class="mini-round-btn" data-cast-refresh="${dev.id}" aria-label="Refresh Now Playing" title="Refresh Now Playing">↻</button>
        </div>

        ${
          hasDuration
            ? `<div class="np-progress-wrap">
                <div class="np-time-row">
                  <span id="np-cur-time">${formatSec(curSec)}</span>
                  <span id="np-rem-time" class="np-rem-time">-${formatSec(Math.max(0, c.duration! - curSec))}</span>
                  <span id="np-dur-time">${formatSec(c.duration)}</span>
                </div>
                <input type="range" id="np-scrub" class="np-progress-range" aria-label="Video timeline" min="0" max="${Math.round(c.duration!)}" value="${Math.round(curSec)}" style="--progress-pct:${pct.toFixed(2)}%" data-cast-scrub="${dev.id}" />
              </div>`
            : typeof c.currentTime === "number"
              ? `<div class="np-progress-wrap">
                  <div class="np-time-row">
                    <span id="np-cur-time">${formatSec(curSec)}</span>
                    <span class="np-rem-time">${c.playerState === "PLAYING" ? "LIVE" : c.playerState}</span>
                  </div>
                </div>`
              : ""
        }

        <div class="np-controls">
          <button class="transport-btn" data-cast-prev="${dev.id}" aria-label="Previous video" title="Previous">⏮</button>
          <button class="transport-btn" data-cast-seek="-15" data-id="${dev.id}" aria-label="Rewind 15 seconds" title="Rewind 15s">−15s</button>
          <button class="transport-btn primary" data-cast-toggle="${dev.id}" aria-label="${c.playerState === "PLAYING" ? "Pause" : "Play"}" title="Play / Pause">
            ${c.playerState === "PLAYING" ? "❚❚" : "▶"}
          </button>
          <button class="transport-btn" data-cast-seek="15" data-id="${dev.id}" aria-label="Forward 15 seconds" title="Forward 15s">+15s</button>
          <button class="transport-btn" data-cast-next="${dev.id}" aria-label="Next video" title="Next">⏭</button>
        </div>

        <div style="display:flex;align-items:center;gap:8px">
          <button class="transport-btn" data-cast-mute="${dev.id}" style="padding:6px 10px" aria-label="${c.muted ? "Unmute" : "Mute"}">${c.muted ? "Unmute" : "Mute"}</button>
          <input type="range" aria-label="TV Volume" min="0" max="100" value="${c.volume}" data-cast-volume="${dev.id}" style="flex:1" />
          <span style="font-size:12px;min-width:34px;text-align:right;font-variant-numeric:tabular-nums">${c.muted ? "0%" : `${c.volume}%`}</span>
          <button class="transport-btn" data-cast-stop="${dev.id}" style="padding:6px 10px" aria-label="Stop casting" title="Stop">■</button>
        </div>

        <form class="cast-url-row" id="yt-play-form" data-device-id="${dev.id}">
          <input class="cast-url-input" id="yt-url-input" aria-label="YouTube video link or ID" placeholder="Paste YouTube link or video ID to play on TV…" value="${escapeHtml(ytUrlDraft)}" />
          <button type="submit" class="pill-btn primary" style="padding:7px 12px">Play</button>
        </form>
      </div>
    </div>
  `;
}

function renderInspector(current: HomeState): string {
  const dev = current.devices.find((d) => d.id === selectedDeviceId);
  if (!dev) return `<aside class="inspector hidden"></aside>`;

  let controlsHtml = "";

  if (dev.kind === "light" && dev.light) {
    controlsHtml = `
      <div class="inspector-card">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <span style="font-weight:600">${dev.light.on ? "Light is On" : "Light is Off"}</span>
          <button class="pill-btn primary" data-primary-toggle="${dev.id}">
            ${dev.light.on ? "Turn Off" : "Turn On"}
          </button>
        </div>
        <div class="slider-row">
          <div class="slider-label">
            <span>Brightness</span>
            <span>${dev.light.brightness}%</span>
          </div>
          <input type="range" min="1" max="100" value="${dev.light.brightness}" data-light-slider="${dev.id}" />
        </div>
        <div>
          <div class="slider-label" style="margin-bottom:8px"><span>Color & Temperature</span></div>
          <div class="swatch-grid">
            ${LIGHT_SWATCHES.map(
              (s) => `
              <button
                class="color-swatch ${dev.light?.colorHex === s.hex ? "active" : ""}"
                style="background:${s.hex}"
                title="${s.label}"
                data-light-color="${s.hex}"
                data-id="${dev.id}"
              ></button>`,
            ).join("")}
          </div>
        </div>
      </div>
    `;
  } else if (dev.kind === "thermostat" && dev.thermostat) {
    controlsHtml = renderThermostatDial(dev);
  } else if (dev.kind === "lock" && dev.lock) {
    controlsHtml = `
      <div class="inspector-card">
        <div style="display:flex;align-items:center;justify-content:space-between">
          <div>
            <div style="font-size:20px;font-weight:700">${dev.lock.locked ? "Locked" : "Unlocked"}</div>
            <div style="font-size:12px;color:var(--text-secondary)">Last changed ${escapeHtml(dev.lock.lastActionAt)}</div>
          </div>
          <button class="pill-btn primary" data-primary-toggle="${dev.id}">
            ${dev.lock.locked ? "Unlock Door" : "Lock Door"}
          </button>
        </div>
        <div style="display:flex;justify-content:space-between;font-size:13px">
          <span>Battery Level</span>
          <strong>${dev.lock.batteryPct}%</strong>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:13px">
          <span>Auto-lock after 3 min</span>
          <button class="pill-btn" data-lock-autolock="${dev.id}">
            ${dev.lock.autoLock ? "Enabled" : "Disabled"}
          </button>
        </div>
      </div>
    `;
  } else if (dev.kind === "switch" && dev.switch) {
    controlsHtml = `
      <div class="inspector-card">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <div>
            <div style="font-size:18px;font-weight:700">${dev.switch.on ? "Power On" : "Power Off"}</div>
            <div style="font-size:12.5px;color:var(--text-secondary)">Real-time load: ${dev.switch.watts} W</div>
          </div>
          <button class="pill-btn primary" data-primary-toggle="${dev.id}">
            ${dev.switch.on ? "Turn Off" : "Turn On"}
          </button>
        </div>
      </div>
    `;
  } else if (dev.kind === "cast" && dev.cast) {
    const atvSt = atvStatuses.get(dev.cast.host) ?? {
      host: dev.cast.host,
      status: "disconnected" as const,
      message: dev.cast.isRealLan
        ? "Click Pair / Connect once to enable Remote, Keyboard & Gamepad"
        : "Simulated TV ready — try Remote, Typing & Gamepad",
    };
    const isConnected = isCastDeviceConnected(dev);
    const isCastingScreenHere = activeScreenDeviceId === dev.id && Boolean(activeScreenStream);
    const hasActiveMedia =
      isConnected &&
      (dev.cast.playerState === "PLAYING" ||
        dev.cast.playerState === "PAUSED" ||
        Boolean(dev.cast.mediaThumbUrl));

    const connectionBanner = `
      <div class="inspector-card" style="gap:10px">
        <div class="remote-status-bar">
          <div>
            <div style="font-size:12px;font-weight:600;color:var(--text-primary)">${escapeHtml(dev.cast.model)}</div>
            <div style="font-size:11.5px;color:var(--text-secondary)">${escapeHtml(atvSt.message || dev.cast.statusText)}</div>
          </div>
          ${
            dev.cast.isRealLan
              ? isConnected
                ? `<div style="display:flex;align-items:center;gap:6px">
                    <span class="micro-badge" style="color:var(--active-accent)">● Connected</span>
                    <button class="pill-btn" data-atv-disconnect="${escapeHtml(dev.cast.host)}" style="padding:5px 10px;font-size:11.5px">Disconnect</button>
                  </div>`
                : `<button class="pill-btn ${atvSt.status === "pairing" ? "" : "primary"}" data-atv-connect="${escapeHtml(dev.cast.host)}" style="padding:6px 12px;font-size:12px">
                    ${atvSt.status === "pairing" ? "Pairing…" : "Pair / Connect"}
                  </button>`
              : `<span class="micro-badge">SIM TV</span>`
          }
        </div>
        ${
          atvSt.status === "pairing"
            ? `<div class="cast-url-row">
                <input class="cast-url-input" id="atv-pin-input" aria-label="6-character TV pairing PIN" placeholder="6-char TV PIN (e.g. A1B2C3)" value="${escapeHtml(atvPinDraft)}" />
                <button class="pill-btn primary" data-atv-pin-go="${escapeHtml(dev.cast.host)}">Pair</button>
              </div>`
            : ""
        }
        ${
          isConnected
            ? `<div class="tv-tabs">
                <button class="tv-tab-btn ${tvSubTab === "remote" ? "active" : ""}" data-tv-tab="remote">Remote & Keys</button>
                <button class="tv-tab-btn ${tvSubTab === "cast" ? "active" : ""}" data-tv-tab="cast">Cast & Screen</button>
                <button class="tv-tab-btn ${tvSubTab === "gamepad" ? "active" : ""}" data-tv-tab="gamepad">Gamepad</button>
              </div>`
            : ""
        }
      </div>
    `;

    let tabBody = "";

    if (tvSubTab === "remote") {
      tabBody = `
        <div class="inspector-card">
          <div class="kbd-banner">
            <div>
              <strong>PC Keyboard Control</strong>
              <div style="font-size:11px;opacity:0.85" id="tv-last-key">${
                lastKeyFeedback ||
                (keyboardControlEnabled
                  ? `Active (${remoteKeyScheme === "wasd" ? "WASD" : "Arrows"}, Enter, Esc, Backspace)`
                  : "Paused")
              }</div>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end">
              <button class="pill-btn" id="btn-switch-controls" title="Switch TV navigation keys between Arrows and WASD" style="padding:5px 10px;font-size:11.5px">
                ${remoteKeyScheme === "wasd" ? "Keys: WASD" : "Keys: Arrows"}
              </button>
              <button class="pill-btn ${editingControlsMode === "remote" ? "primary" : ""}" data-edit-controls="remote" style="padding:5px 10px;font-size:11.5px">
                Change Controls
              </button>
              <button class="pill-btn ${keyboardControlEnabled ? "primary" : ""}" id="toggle-kbd-control" style="padding:5px 11px;font-size:11.5px">
                ${keyboardControlEnabled ? "ON" : "OFF"}
              </button>
            </div>
          </div>
          ${editingControlsMode === "remote" ? renderControlsEditor("remote") : ""}
          <div class="kbd-hint-grid">
            <span><span class="kbd-key">${escapeHtml(formatKeyLabel(controlBindings.remote.UP))}${escapeHtml(formatKeyLabel(controlBindings.remote.DOWN))}${escapeHtml(formatKeyLabel(controlBindings.remote.LEFT))}${escapeHtml(formatKeyLabel(controlBindings.remote.RIGHT))}</span> Navigate</span>
            <span><span class="kbd-key">${escapeHtml(formatKeyLabel(controlBindings.remote.SELECT))}</span> OK</span>
            <span><span class="kbd-key">${escapeHtml(formatKeyLabel(controlBindings.remote.BACK))}</span> Back</span>
            <span><span class="kbd-key">${escapeHtml(formatKeyLabel(controlBindings.remote.HOME))}</span> Home</span>
            <span><span class="kbd-key">${escapeHtml(formatKeyLabel(controlBindings.remote.VOLUME_UP))}/${escapeHtml(formatKeyLabel(controlBindings.remote.VOLUME_DOWN))}</span> Vol</span>
          </div>

          <form class="cast-url-row" id="tv-type-form">
            <input class="cast-url-input" id="tv-type-input" aria-label="Type text to send to TV" placeholder="Ask TV Assistant or paste a URL…" value="${escapeHtml(tvTypeDraft)}" />
            <button type="submit" class="pill-btn primary" style="padding:7px 12px">Send</button>
            <button type="button" class="pill-btn" data-atv-key="DEL" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}" aria-label="Backspace on TV" title="Backspace on TV" style="padding:7px 10px">⌫</button>
          </form>

          <div style="display:flex;justify-content:center;gap:6px">
            <button class="pill-btn ${remoteInputMode === "dpad" ? "primary" : ""}" id="btn-mode-dpad" style="padding:5px 12px;font-size:12px">D-Pad</button>
            <button class="pill-btn ${remoteInputMode === "trackpad" ? "primary" : ""}" id="btn-mode-trackpad" style="padding:5px 12px;font-size:12px">Mouse Trackpad</button>
          </div>

          ${
            remoteInputMode === "trackpad"
              ? `<div class="trackpad-surface" id="tv-trackpad" role="application" aria-label="TV mouse trackpad">
                  <div class="trackpad-dir" id="trackpad-dir">Trackpad</div>
                  <div style="font-size:12px;font-weight:600">Drag or Scroll to Navigate</div>
                  <div style="font-size:11px;color:var(--text-secondary)">Left-click: OK • Right-click: Back • Middle-click: Home</div>
                </div>`
              : `<div class="dpad-shell">
                  <div></div>
                  <button class="dpad-btn" data-atv-key="UP" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}" title="Up">▲</button>
                  <div></div>
                  <button class="dpad-btn" data-atv-key="LEFT" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}" title="Left">◀</button>
                  <button class="dpad-btn ok" data-atv-key="SELECT" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}" title="Select / OK">OK</button>
                  <button class="dpad-btn" data-atv-key="RIGHT" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}" title="Right">▶</button>
                  <div></div>
                  <button class="dpad-btn" data-atv-key="DOWN" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}" title="Down">▼</button>
                  <div></div>
                </div>`
          }

          <div class="remote-action-grid">
            <button class="transport-btn" data-atv-key="BACK" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">← Back</button>
            <button class="transport-btn" data-atv-key="HOME" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">⌂ Home</button>
            <button class="transport-btn" data-atv-key="POWER" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">⏻ Power</button>
            <button class="transport-btn" data-atv-key="VOLUME_DOWN" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">Vol −</button>
            <button class="transport-btn" data-atv-key="MUTE" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">Mute</button>
            <button class="transport-btn" data-atv-key="VOLUME_UP" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">Vol +</button>
            <button class="transport-btn" data-atv-key="CHANNEL_DOWN" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">Ch −</button>
            <button class="transport-btn ${tvVoiceActiveHost === dev.cast.host ? "primary" : "primary"}" data-atv-voice="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}" style="${tvVoiceActiveHost === dev.cast.host ? "background:#c5221f;color:#fff" : ""}" title="Stream PC microphone directly to TV Google Assistant">
              ${tvVoiceActiveHost === dev.cast.host ? "Stop Voice" : "TV Assist"}
            </button>
            <button class="transport-btn" data-atv-key="CHANNEL_UP" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">Ch +</button>
          </div>
        </div>
      `;
    } else if (tvSubTab === "cast") {
      tabBody = `
        <div class="inspector-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
            <strong style="font-size:13.5px">Cast PC Screen</strong>
            <div style="display:flex;gap:6px;align-items:center">
              <button class="pill-btn" id="btn-screen-quality" style="padding:5px 9px;font-size:11px" title="Switch codec: VP8 Fast (60ms), Instant MJPEG (~200ms), or VP8 HD">
                ${
                  screenMode === "mjpeg"
                    ? "MJPEG (~200ms)"
                    : screenMode === "vp8-fast"
                      ? "VP8 Fast"
                      : "VP8 HD 720p"
                }
              </button>
              ${
                isCastingScreenHere
                  ? `<button class="pill-btn" id="btn-stop-screen" style="color:#f28b82;padding:5px 11px;font-size:12px">■ Stop</button>`
                  : `<button class="pill-btn primary" id="btn-pick-screen" style="padding:6px 12px;font-size:12px">${svgIcon(GHS_ICONS.castFilled)} Pick Screen</button>`
              }
            </div>
          </div>
          ${
            isCastingScreenHere
              ? `<video id="screen-preview-video" class="screen-preview-video" autoplay muted playsinline></video>
                 <div style="font-size:11.5px;color:var(--text-secondary)">Live: <strong>${escapeHtml(activeScreenSourceName)}</strong> (${
                   activeMirrorUrl
                     ? `MJPEG → <code>${escapeHtml(activeMirrorUrl)}</code>`
                     : screenMode === "vp8-fast"
                       ? "VP8 480p 60ms"
                       : "VP8 720p"
                 })</div>`
              : screenPickerOpen
                ? `<div class="screen-grid">
                    ${screenSources
                      .map(
                        (s, idx) => `
                      <button class="screen-source-btn" data-start-screen="${idx}" data-device-id="${dev.id}">
                        <img src="${s.thumbnailDataUrl}" alt="${escapeHtml(s.name)}" />
                        <span>${escapeHtml(s.name)}</span>
                      </button>`,
                      )
                      .join("")}
                  </div>`
                : `<div style="font-size:12px;color:var(--text-secondary)">Mirror any monitor or app window live to ${escapeHtml(dev.name)} over local Wi-Fi.</div>`
          }
        </div>

        <div class="inspector-card">
          <div style="font-size:13.5px;font-weight:600">Cast Local Media & URLs</div>
          <button class="pill-btn primary" data-cast-file="${dev.id}" style="justify-content:center">
            ${svgIcon(GHS_ICONS.castFilled)} Cast Local Video / Audio / Photo…
          </button>
          <div class="cast-url-row">
            <input class="cast-url-input" id="cast-url-input" aria-label="Media URL to cast" placeholder="Paste MP4, M3U8, MP3 or image URL…" value="${escapeHtml(castUrlDraft)}" />
            <button class="pill-btn" data-cast-url-go="${dev.id}">Cast</button>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="pill-btn" data-cast-app="233637DE" data-app-name="YouTube" data-id="${dev.id}">YouTube</button>
            <button class="pill-btn" data-cast-app="CC1AD845" data-app-name="Media Receiver" data-id="${dev.id}">Receiver</button>
            <button class="pill-btn" data-cast-sample="${dev.id}">Test Video</button>
          </div>
        </div>
      `;
    } else {
      tabBody = `
        <div class="inspector-card">
          <div class="kbd-banner">
            <div>
              <strong>Gamepad Mode Active</strong>
              <div style="font-size:11px;opacity:0.85" id="tv-last-key">${
                detectedGamepadName
                  ? `Controller: ${escapeHtml(detectedGamepadName)}`
                  : lastKeyFeedback || "Plug in Xbox/PS controller OR use WASD + J/K/U/I"
              }</div>
            </div>
            <div style="display:flex;align-items:center;gap:6px">
              <button class="pill-btn ${editingControlsMode === "gamepad" ? "primary" : ""}" data-edit-controls="gamepad" style="padding:5px 10px;font-size:11.5px">
                Change Controls
              </button>
              <span class="micro-badge">${detectedGamepadName ? "USB/BT" : "KBD"}</span>
            </div>
          </div>
          ${editingControlsMode === "gamepad" ? renderControlsEditor("gamepad") : ""}

          <div class="gamepad-shoulders">
            <button class="transport-btn" data-atv-hold="BUTTON_L2" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">L2</button>
            <button class="transport-btn" data-atv-hold="BUTTON_L1" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">L1</button>
            <button class="transport-btn" data-atv-hold="BUTTON_R1" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">R1</button>
            <button class="transport-btn" data-atv-hold="BUTTON_R2" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">R2</button>
          </div>

          <div class="gamepad-body">
            <div class="gamepad-dpad-mini">
              <div></div>
              <button class="dpad-btn" data-atv-hold="UP" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">▲</button>
              <div></div>
              <button class="dpad-btn" data-atv-hold="LEFT" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">◀</button>
              <button class="dpad-btn" data-atv-hold="BUTTON_THUMBL" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}" style="font-size:11px">L3</button>
              <button class="dpad-btn" data-atv-hold="RIGHT" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">▶</button>
              <div></div>
              <button class="dpad-btn" data-atv-hold="DOWN" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">▼</button>
              <div></div>
            </div>

            <div class="abxy-diamond">
              <div></div>
              <button class="gp-face-btn gp-btn-y" data-atv-hold="BUTTON_Y" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">Y</button>
              <div></div>
              <button class="gp-face-btn gp-btn-x" data-atv-hold="BUTTON_X" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">X</button>
              <div></div>
              <button class="gp-face-btn gp-btn-b" data-atv-hold="BUTTON_B" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">B</button>
              <div></div>
              <button class="gp-face-btn gp-btn-a" data-atv-hold="BUTTON_A" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">A</button>
              <div></div>
            </div>
          </div>

          <div class="remote-action-grid">
            <button class="transport-btn" data-atv-hold="BUTTON_SELECT" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">Select</button>
            <button class="transport-btn" data-atv-key="HOME" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">⌂ Home</button>
            <button class="transport-btn" data-atv-hold="BUTTON_START" data-host="${escapeHtml(dev.cast.host)}" data-real="${dev.cast.isRealLan}">Start</button>
          </div>

          <div class="kbd-hint-grid">
            <span><span class="kbd-key">${escapeHtml(formatKeyLabel(controlBindings.gamepad.UP))}${escapeHtml(formatKeyLabel(controlBindings.gamepad.LEFT))}${escapeHtml(formatKeyLabel(controlBindings.gamepad.DOWN))}${escapeHtml(formatKeyLabel(controlBindings.gamepad.RIGHT))}</span> Move</span>
            <span><span class="kbd-key">${escapeHtml(formatKeyLabel(controlBindings.gamepad.BUTTON_A))}</span> A</span>
            <span><span class="kbd-key">${escapeHtml(formatKeyLabel(controlBindings.gamepad.BUTTON_B))}</span> B</span>
            <span><span class="kbd-key">${escapeHtml(formatKeyLabel(controlBindings.gamepad.BUTTON_X))}</span> X</span>
            <span><span class="kbd-key">${escapeHtml(formatKeyLabel(controlBindings.gamepad.BUTTON_Y))}</span> Y</span>
            <span><span class="kbd-key">${escapeHtml(formatKeyLabel(controlBindings.gamepad.BUTTON_L1))}/${escapeHtml(formatKeyLabel(controlBindings.gamepad.BUTTON_R1))}</span> L1/R1</span>
            <span><span class="kbd-key">${escapeHtml(formatKeyLabel(controlBindings.gamepad.BUTTON_L2))}/${escapeHtml(formatKeyLabel(controlBindings.gamepad.BUTTON_R2))}</span> L2/R2</span>
            <span><span class="kbd-key">${escapeHtml(formatKeyLabel(controlBindings.gamepad.BUTTON_START))}</span> Start</span>
          </div>
        </div>
      `;
    }

    controlsHtml = `
      ${connectionBanner}
      ${
        isConnected
          ? `${hasActiveMedia || tvSubTab === "cast" ? renderNowPlayingCard(dev) : ""}${tabBody}`
          : `<div class="inspector-card" style="text-align:center;align-items:center;padding:24px 18px">
              <div style="font-size:15px;font-weight:600">TV Not Connected</div>
              <div style="font-size:12.5px;color:var(--text-secondary)">
                Click Pair / Connect to view what's playing and control your TV.
              </div>
              <button class="pill-btn primary" data-atv-connect="${escapeHtml(dev.cast.host)}" style="margin-top:4px;padding:8px 18px">
                ${atvSt.status === "pairing" ? "Pairing…" : "Pair / Connect"}
              </button>
            </div>`
      }
      <div class="inspector-card" style="font-size:11.5px;color:var(--text-secondary);gap:3px">
        <div>Endpoint: <code>${escapeHtml(dev.cast.host)}:${dev.cast.port}</code> • ${dev.cast.isRealLan ? "Live LAN" : "Simulator"}</div>
        ${dev.cast.firmware ? `<div>Eureka Firmware: <code>${escapeHtml(dev.cast.firmware)}</code></div>` : ""}
      </div>
    `;
  }

  return `
    <aside class="inspector">
      <div class="inspector-header">
        <div>
          <h2 class="inspector-title">${escapeHtml(dev.name)}</h2>
          <div class="inspector-room">${escapeHtml(dev.room)}</div>
        </div>
        <button class="mini-round-btn" id="close-inspector" title="Close">✕</button>
      </div>
      ${controlsHtml}
      <div class="inspector-card">
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:13px">
          <span>Pinned to Favorites</span>
          <button class="pill-btn" data-fav-toggle="${dev.id}">
            ${dev.favorite ? "★ Favorited" : "☆ Pin Favorite"}
          </button>
        </div>
        ${
          !dev.cast?.isRealLan
            ? `<button class="pill-btn" data-delete-device="${dev.id}" style="justify-content:center;color:#f28b82">Remove Device</button>`
            : ""
        }
      </div>
    </aside>
  `;
}

function renderDashboardBody(current: HomeState, favoritesOnly: boolean): string {
  const activeCount = current.devices.filter(isDeviceActive).length;
  const lightsOn = current.devices.filter((d) => d.kind === "light" && d.light?.on).length;
  const thermo = current.devices.find((d) => d.kind === "thermostat")?.thermostat;
  const unlockedCount = current.devices.filter((d) => d.kind === "lock" && !d.lock?.locked).length;
  const totalLocks = current.devices.filter((d) => d.kind === "lock").length;
  const playingCast = current.devices.filter(
    (d) => d.kind === "cast" && d.cast?.playerState === "PLAYING",
  ).length;

  const chipsHtml = `
    <div class="category-strip">
      <button class="space-chip ${spaceFilter === "all" ? "selected" : ""}" data-space="all">
        ${svgIcon(GHS_ICONS.homeLogo)}
        <div class="space-chip-text">
          <span class="space-chip-title">All Spaces</span>
          <span class="space-chip-sub">${current.devices.length} devices</span>
        </div>
      </button>
      <button class="space-chip ${activeOnly ? "selected has-active" : ""}" data-toggle-active-only="1" aria-pressed="${activeOnly}">
        ${svgIcon(GHS_ICONS.power)}
        <div class="space-chip-text">
          <span class="space-chip-title">Active Only</span>
          <span class="space-chip-sub">${activeCount} active</span>
        </div>
      </button>
      <button class="space-chip lighting ${lightsOn > 0 ? "has-active" : ""} ${spaceFilter === "lighting" ? "selected" : ""}" data-space="lighting">
        ${svgIcon(GHS_ICONS.lightbulbFilled)}
        <div class="space-chip-text">
          <span class="space-chip-title">Lighting</span>
          <span class="space-chip-sub">${lightsOn > 0 ? `${lightsOn} on` : "All off"}</span>
        </div>
      </button>
      <button class="space-chip climate ${thermo && thermo.mode !== "off" ? "has-active" : ""} ${spaceFilter === "climate" ? "selected" : ""}" data-space="climate">
        ${svgIcon(GHS_ICONS.thermostat)}
        <div class="space-chip-text">
          <span class="space-chip-title">Climate</span>
          <span class="space-chip-sub">${thermo ? `${thermo.ambientTempC.toFixed(1)}° → ${thermo.targetTempC.toFixed(1)}°` : "No sensor"}</span>
        </div>
      </button>
      <button class="space-chip security ${unlockedCount > 0 ? "has-caution" : ""} ${spaceFilter === "security" ? "selected" : ""}" data-space="security">
        ${svgIcon(unlockedCount > 0 ? GHS_ICONS.lockOpen : GHS_ICONS.lockClosed)}
        <div class="space-chip-text">
          <span class="space-chip-title">Locks & Plugs</span>
          <span class="space-chip-sub">${unlockedCount > 0 ? `${unlockedCount} unlocked` : `${totalLocks} locked`}</span>
        </div>
      </button>
      <button class="space-chip cast ${playingCast > 0 ? "has-active" : ""} ${spaceFilter === "cast" ? "selected" : ""}" data-space="cast">
        ${svgIcon(GHS_ICONS.castFilled)}
        <div class="space-chip-text">
          <span class="space-chip-title">Cast & Media</span>
          <span class="space-chip-sub">${playingCast > 0 ? `${playingCast} playing` : `${current.lanDevicesFound} LAN found`}</span>
        </div>
      </button>
    </div>
  `;

  const q = searchQuery.trim().toLowerCase();
  const filtered = current.devices.filter((d) => {
    if (favoritesOnly && !d.favorite) return false;
    if (activeOnly && !isDeviceActive(d)) return false;
    if (!deviceMatchesSpace(d, spaceFilter)) return false;
    if (q && !`${d.name} ${d.room} ${d.kind}`.toLowerCase().includes(q)) return false;
    return true;
  });

  if (filtered.length === 0) {
    return `
      ${chipsHtml}
      <div class="wide-card">
        <div>
          <h3>No matching devices</h3>
          <p>${
            activeOnly
              ? "No active devices match the current filters. Turn off Active Only to see inactive or offline devices."
              : favoritesOnly
                ? "Star any device in the Devices tab or click + Add Device to pin it here."
                : "Try clearing your search filter or scanning your Wi-Fi network for Cast devices."
          }</p>
        </div>
      </div>
    `;
  }

  if (favoritesOnly) {
    return `
      ${chipsHtml}
      <section class="room-section">
        <div class="room-header">
          <h2>Favorites</h2>
          <span class="room-count">Tip: Drag horizontally across any Light tile to dim</span>
        </div>
        <div class="tiles-grid">
          ${filtered.map(renderDeviceTile).join("")}
        </div>
      </section>
    `;
  }

  const roomsWithDevices = current.rooms.filter((r) => filtered.some((d) => d.room === r));
  return `
    ${chipsHtml}
    ${roomsWithDevices
      .map((room) => {
        const list = filtered.filter((d) => d.room === room);
        return `
          <section class="room-section">
            <div class="room-header">
              <h2>${escapeHtml(room)}</h2>
              <span class="room-count">${list.length} device${list.length === 1 ? "" : "s"}</span>
            </div>
            <div class="tiles-grid">
              ${list.map(renderDeviceTile).join("")}
            </div>
          </section>
        `;
      })
      .join("")}
  `;
}

function renderAutomationsTab(current: HomeState): string {
  return `
    <div class="list-stack">
      ${current.routines
        .map(
          (r) => `
        <div class="wide-card">
          <div>
            <h3>${escapeHtml(r.name)}</h3>
            <p>${escapeHtml(r.trigger)}</p>
            <p style="margin-top:4px;color:var(--active-accent)">${escapeHtml(r.actionsSummary)}</p>
          </div>
          <button class="pill-btn primary" data-run-routine="${r.id}">
            ${svgIcon(GHS_ICONS.bolt)} Run
          </button>
        </div>`,
        )
        .join("")}
    </div>
  `;
}

function renderActivityTab(current: HomeState): string {
  return `
    <div class="list-stack">
      ${current.activity
        .map(
          (ev) => `
        <div class="wide-card">
          <div>
            <h3>${escapeHtml(ev.title)}</h3>
            <p>${escapeHtml(ev.detail)}</p>
          </div>
          <span class="room-count">${escapeHtml(ev.timestamp)}</span>
        </div>`,
        )
        .join("")}
    </div>
  `;
}

function renderSettingsTab(current: HomeState): string {
  return `
    <div class="list-stack">
      <div class="wide-card">
        <div>
          <h3>Google Home Cloud Bridge (home.google.com)</h3>
          <p>Sign into your Google Account in a persistent desktop window for Nest cameras & cloud-only routines.</p>
        </div>
        <button class="pill-btn primary" id="settings-open-web">Open Google Home Web</button>
      </div>

      <div class="wide-card">
        <div>
          <h3>Simulated Smart Home Devices</h3>
          <p>Show interactive simulated rooms alongside real mDNS-discovered LAN Cast/Nest devices.</p>
        </div>
        <button class="pill-btn" id="toggle-simulator">
          ${current.simulatorEnabled ? "Enabled (Sim + Real LAN)" : "Disabled (Real LAN Only)"}
        </button>
      </div>

      <div class="wide-card" style="flex-direction:column;align-items:flex-start">
        <div>
          <h3>REA Reverse-Engineering Provenance</h3>
          <p>
            Extracted from <code>${REA_EVIDENCE_SUMMARY.packageName}</code>
            v${REA_EVIDENCE_SUMMARY.versionName} (${REA_EVIDENCE_SUMMARY.versionCode}) using
            <strong>REA ${REA_EVIDENCE_SUMMARY.reaVersion}</strong> (${REA_EVIDENCE_SUMMARY.jadxEngine} + Apktool ${REA_EVIDENCE_SUMMARY.apktoolVersion}).
          </p>
          <p style="margin-top:6px">
            Indexed <strong>${REA_EVIDENCE_SUMMARY.totalClasses.toLocaleString()}</strong> DEX classes,
            <strong>${REA_EVIDENCE_SUMMARY.totalResources.toLocaleString()}</strong> resources,
            <strong>${REA_EVIDENCE_SUMMARY.manifestComponents}</strong> manifest components •
            SHA-256 <code>${REA_EVIDENCE_SUMMARY.apkSha256.slice(0, 20)}…</code>
          </p>
        </div>
        <div class="code-chip-list">
          ${REA_EVIDENCE_SUMMARY.keyDiscoveredClasses
            .map((c) => `<span class="code-chip">${escapeHtml(c)}</span>`)
            .join("")}
        </div>
      </div>
    </div>
  `;
}

function renderAddModal(current: HomeState): string {
  if (!showAddModal) return "";
  return `
    <div class="modal-backdrop" id="modal-backdrop">
      <form class="modal-card" id="add-device-form">
        <h3 style="margin:0;font-size:18px">Add Smart Device</h3>
        <label class="form-field">
          <span>Device Name</span>
          <input name="name" required placeholder="e.g. Hallway Sconce" />
        </label>
        <label class="form-field">
          <span>Device Type</span>
          <select name="kind">
            <option value="light">Smart Light (Dimmable + RGB)</option>
            <option value="thermostat">Nest Thermostat</option>
            <option value="lock">Smart Door Lock</option>
            <option value="switch">Smart Plug / Switch</option>
          </select>
        </label>
        <label class="form-field">
          <span>Room</span>
          <select name="room">
            ${current.rooms.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join("")}
          </select>
        </label>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:6px">
          <button type="button" class="pill-btn" id="cancel-add-modal">Cancel</button>
          <button type="submit" class="pill-btn primary">Add to Home</button>
        </div>
      </form>
    </div>
  `;
}

function render(): void {
  if (!state) return;
  applyThemeTokens(state.theme);

  const navItems: Array<{ id: NavTab; label: string; icon: string }> = [
    {
      id: "favorites",
      label: "Favorites",
      icon: activeTab === "favorites" ? GHS_ICONS.starFilled : GHS_ICONS.starOutline,
    },
    { id: "devices", label: "Devices", icon: GHS_ICONS.devices },
    {
      id: "automations",
      label: "Automations",
      icon: activeTab === "automations" ? GHS_ICONS.automationFilled : GHS_ICONS.automationOutline,
    },
    { id: "activity", label: "Activity", icon: GHS_ICONS.history },
    {
      id: "settings",
      label: "Settings",
      icon: activeTab === "settings" ? GHS_ICONS.settingsFilled : GHS_ICONS.settingsOutline,
    },
  ];

  const tabHeading: Record<NavTab, string> = {
    favorites: state.structureName,
    devices: "All Devices",
    automations: "Automations",
    activity: "Activity",
    settings: "Home Settings",
  };

  let mainBody = "";
  if (activeTab === "favorites") mainBody = renderDashboardBody(state, true);
  else if (activeTab === "devices") mainBody = renderDashboardBody(state, false);
  else if (activeTab === "automations") mainBody = renderAutomationsTab(state);
  else if (activeTab === "activity") mainBody = renderActivityTab(state);
  else mainBody = renderSettingsTab(state);

  const lightsOnCount = state.devices.filter((d) => d.kind === "light" && d.light?.on).length;
  const lockedCount = state.devices.filter((d) => d.kind === "lock" && d.lock?.locked).length;
  const liveSummaryLine = `${lightsOnCount} light${lightsOnCount === 1 ? "" : "s"} on · ${lockedCount} locked · ${state.lanDevicesFound} LAN device${state.lanDevicesFound === 1 ? "" : "s"}`;

  const root = document.getElementById("app")!;
  root.innerHTML = `
    <header class="titlebar">
      <div class="titlebar-brand">
        <img src="../assets/icon.png" alt="Home Cast" />
        <span>Home Cast</span>
      </div>
      <div class="titlebar-actions">
        <button class="pill-btn" id="btn-scan-lan" title="Scan local Wi-Fi via mDNS (_googlecast._tcp.local)">
          ${svgIcon(GHS_ICONS.wifi)}
          <span>${isScanningLan ? "Scanning LAN…" : `Scan LAN (${state.lanDevicesFound})`}</span>
        </button>
        <button class="pill-btn" id="btn-cloud-web" title="Open Google Home Web (home.google.com)">
          ${svgIcon(GHS_ICONS.castOutline)}
          <span>Cloud Sign-In</span>
        </button>
        <button class="pill-btn" id="btn-theme" title="Switch Dark / Light theme">
          <span>${state.theme === "dark" ? "Light Theme" : "Dark Theme"}</span>
        </button>
      </div>
    </header>

    <div class="workspace">
      <nav class="nav-rail" aria-label="Primary navigation">
        <div class="nav-list">
          ${navItems
            .map(
              (item) => `
            <button class="nav-item ${activeTab === item.id ? "active" : ""}" data-nav="${item.id}">
              ${svgIcon(item.icon)}
              <span>${item.label}</span>
            </button>`,
            )
            .join("")}
        </div>
        <div class="nav-footer">
          <div class="lan-status-line">
            ${svgIcon(GHS_ICONS.wifi)}
            <span>${
              isScanningLan
                ? "Scanning LAN…"
                : state.lastLanScanAt
                  ? `${state.lanDevicesFound} LAN Cast · ${state.lastLanScanAt}`
                  : "LAN ready"
            }</span>
          </div>
        </div>
      </nav>

      <main class="main-content">
        <div class="hero-bar">
          <div class="home-title-group">
            <h1>${escapeHtml(tabHeading[activeTab])}</h1>
            <p class="home-subtitle">${escapeHtml(liveSummaryLine)}</p>
          </div>
          <div class="toolbar-controls">
            ${
              activeTab === "favorites" || activeTab === "devices"
                ? `<input class="search-input" id="search-box" aria-label="Filter devices or rooms" placeholder="Filter devices or rooms…" value="${escapeHtml(searchQuery)}" />
                   <button class="pill-btn primary" id="btn-add-device">+ Add Device</button>`
                : ""
            }
          </div>
        </div>
        <div class="assistant-bar">
          <form class="assistant-form" id="assistant-form">
            <button type="button" class="mic-btn ${assistantListening ? "listening" : ""}" id="btn-assistant-mic" title="Speak a command using your PC microphone">
              <span>${assistantListening ? "Listening…" : "Speak"}</span>
            </button>
            <input
              class="assistant-input"
              id="assistant-input"
              aria-label="Ask Home command"
              placeholder='Ask Home: "Turn off living room lights", "Set thermostat to 22", "Open YouTube"…'
              value="${escapeHtml(assistantDraft)}"
            />
            <button type="submit" class="pill-btn primary">Ask</button>
            <button type="button" class="pill-btn" id="btn-assistant-tts" aria-label="Toggle spoken voice replies" title="Toggle spoken voice replies">
              ${assistantTtsEnabled ? "Voice On" : "Voice Off"}
            </button>
          </form>
          <div class="kbd-hint-grid">
            ${["Volume up", "Open YouTube", "Pause TV", "Lights off", "Movie Night", "Home status"]
              .map(
                (cmd) =>
                  `<button type="button" class="kbd-key" data-quick-ask="${cmd}" style="cursor:pointer">${cmd}</button>`,
              )
              .join("")}
          </div>
          ${
            lastAssistantResult
              ? `<div class="assistant-reply">
                  <span>${
                    lastAssistantResult.transcript
                      ? `<strong>You:</strong> "${escapeHtml(lastAssistantResult.transcript)}" → `
                      : ""
                  }${escapeHtml(lastAssistantResult.reply)}</span>
                  <button type="button" class="mini-round-btn" id="btn-clear-assistant" style="width:22px;height:22px;font-size:12px">✕</button>
                </div>`
              : ""
          }
        </div>
        ${mainBody}
      </main>

      ${activeTab === "favorites" || activeTab === "devices" ? renderInspector(state) : ""}
    </div>
    ${renderAddModal(state)}
  `;

  bindEvents();
}

async function togglePrimaryAction(deviceId: string): Promise<void> {
  if (!state) return;
  const dev = state.devices.find((d) => d.id === deviceId);
  if (!dev) return;

  if (dev.kind === "light" && dev.light) {
    const nextOn = !dev.light.on;
    state = await window.googleHome.updateDevice(
      dev.id,
      { light: { ...dev.light, on: nextOn } },
      nextOn ? `Turned on (${dev.light.brightness}%)` : "Turned off",
    );
  } else if (dev.kind === "switch" && dev.switch) {
    const nextOn = !dev.switch.on;
    state = await window.googleHome.updateDevice(
      dev.id,
      { switch: { ...dev.switch, on: nextOn } },
      nextOn ? "Switched on" : "Switched off",
    );
  } else if (dev.kind === "lock" && dev.lock) {
    const nextLocked = !dev.lock.locked;
    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    state = await window.googleHome.updateDevice(
      dev.id,
      { lock: { ...dev.lock, locked: nextLocked, lastActionAt: now } },
      nextLocked ? "Door locked" : "Door unlocked",
    );
  } else if (dev.kind === "thermostat" && dev.thermostat) {
    const nextMode: ThermostatMode = dev.thermostat.mode === "off" ? "heat" : "off";
    state = await window.googleHome.updateDevice(
      dev.id,
      { thermostat: { ...dev.thermostat, mode: nextMode } },
      `Mode set to ${nextMode}`,
    );
  } else if (dev.kind === "cast") {
    state = await window.googleHome.sendCastCommand(dev.id, { type: "MEDIA_TOGGLE" });
  }
  render();
}

function bindEvents(): void {
  document.querySelectorAll<HTMLElement>("[data-nav]").forEach((btn) => {
    btn.onclick = () => {
      activeTab = btn.dataset.nav as NavTab;
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-space]").forEach((chip) => {
    chip.onclick = () => {
      spaceFilter = chip.dataset.space as SpaceFilter;
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-toggle-active-only]").forEach((chip) => {
    chip.onclick = () => {
      activeOnly = !activeOnly;
      render();
    };
  });

  const searchBox = document.getElementById("search-box") as HTMLInputElement | null;
  if (searchBox) {
    searchBox.oninput = () => {
      const pos = searchBox.selectionStart ?? searchBox.value.length;
      searchQuery = searchBox.value;
      render();
      const nextBox = document.getElementById("search-box") as HTMLInputElement | null;
      if (nextBox) {
        nextBox.focus();
        nextBox.setSelectionRange(pos, pos);
      }
    };
  }

  document.getElementById("btn-theme")?.addEventListener("click", async () => {
    if (!state) return;
    state = await window.googleHome.setTheme(state.theme === "dark" ? "light" : "dark");
    render();
  });

  document.getElementById("btn-scan-lan")?.addEventListener("click", async () => {
    if (isScanningLan) return;
    isScanningLan = true;
    render();
    state = await window.googleHome.scanLan();
    isScanningLan = false;
    render();
  });

  document.getElementById("btn-cloud-web")?.addEventListener("click", () => {
    void window.googleHome.openGoogleHomeWeb();
  });
  document.getElementById("settings-open-web")?.addEventListener("click", () => {
    void window.googleHome.openGoogleHomeWeb();
  });

  document.getElementById("toggle-simulator")?.addEventListener("click", async () => {
    if (!state) return;
    state = await window.googleHome.setSimulator(!state.simulatorEnabled);
    render();
  });

  document.getElementById("btn-add-device")?.addEventListener("click", () => {
    showAddModal = true;
    render();
  });
  document.getElementById("cancel-add-modal")?.addEventListener("click", () => {
    showAddModal = false;
    render();
  });

  const addForm = document.getElementById("add-device-form") as HTMLFormElement | null;
  if (addForm) {
    addForm.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(addForm);
      state = await window.googleHome.addDevice({
        name: String(fd.get("name") ?? ""),
        kind: (fd.get("kind") as Exclude<DeviceKind, "cast">) ?? "light",
        room: String(fd.get("room") ?? "Living Room"),
        favorite: true,
      });
      showAddModal = false;
      selectedDeviceId = state.devices[0]?.id ?? selectedDeviceId;
      render();
    };
  }

  document.getElementById("close-inspector")?.addEventListener("click", () => {
    selectedDeviceId = null;
    render();
  });

  document.querySelectorAll<HTMLElement>("[data-select-device]").forEach((tile) => {
    tile.onclick = (e) => {
      if ((e.target as HTMLElement).closest("button")) return;
      selectedDeviceId = tile.dataset.selectDevice ?? null;
      render();
    };
    tile.onkeydown = (e) => {
      if ((e.target as HTMLElement).closest("button")) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        selectedDeviceId = tile.dataset.selectDevice ?? null;
        render();
      }
    };
  });

  // Google Home signature drag-to-dim gesture on Light tiles (pointer-captured, zero window listener leak)
  document.querySelectorAll<HTMLElement>("[data-drag-light]").forEach((tile) => {
    let dragging = false;
    let startX = 0;
    let moved = false;

    tile.addEventListener("pointerdown", (e) => {
      if ((e.target as HTMLElement).closest("button")) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      try {
        tile.setPointerCapture(e.pointerId);
      } catch {}
    });

    tile.addEventListener("pointermove", (e) => {
      if (!dragging || !state) return;
      if (Math.abs(e.clientX - startX) < 8 && !moved) return;
      moved = true;
      const rect = tile.getBoundingClientRect();
      const pct = Math.max(1, Math.min(100, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
      const bar = tile.querySelector<HTMLElement>(".tile-fill-bar");
      if (bar) bar.style.width = `${pct}%`;
      const meta = tile.querySelector<HTMLElement>(".tile-meta span");
      if (meta) meta.textContent = `On • ${pct}%`;
      tile.dataset.pendingBrightness = String(pct);
    });

    const endDrag = async () => {
      if (!dragging) return;
      dragging = false;
      const pending = tile.dataset.pendingBrightness;
      delete tile.dataset.pendingBrightness;
      if (moved && pending && state) {
        const id = tile.dataset.dragLight!;
        const dev = state.devices.find((d) => d.id === id);
        if (dev?.light) {
          selectedDeviceId = id;
          state = await window.googleHome.updateDevice(
            id,
            { light: { ...dev.light, on: true, brightness: Number(pending) } },
            `Dimmed to ${pending}%`,
          );
          render();
        }
      }
    };
    tile.addEventListener("pointerup", () => void endDrag());
    tile.addEventListener("pointercancel", () => void endDrag());
  });

  document.querySelectorAll<HTMLElement>("[data-primary-toggle]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      void togglePrimaryAction(btn.dataset.primaryToggle!);
    };
  });

  document.querySelectorAll<HTMLElement>("[data-fav-toggle]").forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      if (!state) return;
      const id = btn.dataset.favToggle!;
      const dev = state.devices.find((d) => d.id === id);
      if (!dev) return;
      state = await window.googleHome.updateDevice(
        id,
        { favorite: !dev.favorite },
        !dev.favorite ? "Pinned to Favorites" : "Unpinned from Favorites",
      );
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-step-temp]").forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      if (!state) return;
      const id = btn.dataset.id!;
      const delta = Number(btn.dataset.stepTemp);
      const dev = state.devices.find((d) => d.id === id);
      if (!dev?.thermostat) return;
      const nextTemp = Math.max(10, Math.min(32, dev.thermostat.targetTempC + delta));
      state = await window.googleHome.updateDevice(
        id,
        { thermostat: { ...dev.thermostat, targetTempC: nextTemp } },
        `Target temperature ${nextTemp.toFixed(1)}°C`,
      );
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-thermo-mode]").forEach((btn) => {
    btn.onclick = async () => {
      if (!state) return;
      const id = btn.dataset.id!;
      const mode = btn.dataset.thermoMode as ThermostatMode;
      const dev = state.devices.find((d) => d.id === id);
      if (!dev?.thermostat) return;
      state = await window.googleHome.updateDevice(
        id,
        { thermostat: { ...dev.thermostat, mode } },
        `Thermostat mode: ${mode.toUpperCase()}`,
      );
      render();
    };
  });

  document.querySelectorAll<HTMLInputElement>("[data-light-slider]").forEach((slider) => {
    slider.onchange = async () => {
      if (!state) return;
      const id = slider.dataset.lightSlider!;
      const dev = state.devices.find((d) => d.id === id);
      if (!dev?.light) return;
      const brightness = Number(slider.value);
      state = await window.googleHome.updateDevice(
        id,
        { light: { ...dev.light, on: true, brightness } },
        `Brightness ${brightness}%`,
      );
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-light-color]").forEach((sw) => {
    sw.onclick = async () => {
      if (!state) return;
      const id = sw.dataset.id!;
      const colorHex = sw.dataset.lightColor!;
      const dev = state.devices.find((d) => d.id === id);
      if (!dev?.light) return;
      state = await window.googleHome.updateDevice(
        id,
        { light: { ...dev.light, on: true, colorHex } },
        `Changed light color`,
      );
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-lock-autolock]").forEach((btn) => {
    btn.onclick = async () => {
      if (!state) return;
      const id = btn.dataset.lockAutolock!;
      const dev = state.devices.find((d) => d.id === id);
      if (!dev?.lock) return;
      state = await window.googleHome.updateDevice(
        id,
        { lock: { ...dev.lock, autoLock: !dev.lock.autoLock } },
        `Auto-lock ${!dev.lock.autoLock ? "enabled" : "disabled"}`,
      );
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-cast-toggle]").forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      state = await window.googleHome.sendCastCommand(btn.dataset.castToggle!, {
        type: "MEDIA_TOGGLE",
      });
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-cast-mute]").forEach((btn) => {
    btn.onclick = async () => {
      if (!state) return;
      const id = btn.dataset.castMute!;
      const dev = state.devices.find((d) => d.id === id);
      if (!dev?.cast) return;
      state = await window.googleHome.sendCastCommand(id, {
        type: "SET_MUTED",
        muted: !dev.cast.muted,
      });
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-cast-stop]").forEach((btn) => {
    btn.onclick = async () => {
      state = await window.googleHome.sendCastCommand(btn.dataset.castStop!, { type: "STOP" });
      render();
    };
  });

  document.querySelectorAll<HTMLInputElement>("[data-cast-volume]").forEach((slider) => {
    slider.onchange = async () => {
      slider.blur();
      state = await window.googleHome.sendCastCommand(slider.dataset.castVolume!, {
        type: "SET_VOLUME",
        level: Number(slider.value),
      });
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-cast-next]").forEach((btn) => {
    btn.onclick = async () => {
      state = await window.googleHome.sendCastCommand(btn.dataset.castNext!, { type: "NEXT" });
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-cast-prev]").forEach((btn) => {
    btn.onclick = async () => {
      state = await window.googleHome.sendCastCommand(btn.dataset.castPrev!, { type: "PREV" });
      render();
    };
  });

  const ytUrlInput = document.getElementById("yt-url-input") as HTMLInputElement | null;
  if (ytUrlInput) {
    ytUrlInput.oninput = () => {
      ytUrlDraft = ytUrlInput.value;
    };
  }

  const ytPlayForm = document.getElementById("yt-play-form") as HTMLFormElement | null;
  if (ytPlayForm) {
    ytPlayForm.onsubmit = async (e) => {
      e.preventDefault();
      const inputEl = document.getElementById("yt-url-input") as HTMLInputElement | null;
      const url = (inputEl?.value ?? ytUrlDraft).trim();
      const devId = ytPlayForm.dataset.deviceId;
      if (!url || !devId) return;
      ytUrlDraft = "";
      state = await window.googleHome.sendCastCommand(devId, { type: "PLAY_YOUTUBE", url });
      render();
    };
  }

  document.querySelectorAll<HTMLElement>("[data-cast-refresh]").forEach((btn) => {
    btn.onclick = async () => {
      state = await window.googleHome.sendCastCommand(btn.dataset.castRefresh!, {
        type: "REFRESH",
      });
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-cast-seek]").forEach((btn) => {
    btn.onclick = async () => {
      state = await window.googleHome.sendCastCommand(btn.dataset.id!, {
        type: "SEEK",
        deltaSec: Number(btn.dataset.castSeek),
      });
      render();
    };
  });

  document.querySelectorAll<HTMLInputElement>("[data-cast-scrub]").forEach((slider) => {
    const startScrub = () => {
      isScrubbingMedia = true;
    };
    slider.onpointerdown = startScrub;
    slider.onmousedown = startScrub;
    slider.oninput = () => {
      isScrubbingMedia = true;
      const val = Number(slider.value);
      const max = Number(slider.max) || 0;
      scrubPreviewSec = val;
      const pct = max > 0 ? Math.max(0, Math.min(100, (val / max) * 100)) : 0;
      slider.style.setProperty("--progress-pct", `${pct.toFixed(2)}%`);
      const curEl = document.getElementById("np-cur-time");
      const remEl = document.getElementById("np-rem-time");
      if (curEl) curEl.textContent = formatSec(val);
      if (remEl && max > 0) remEl.textContent = `-${formatSec(Math.max(0, max - val))}`;
    };
    slider.onchange = async () => {
      const targetSec = Number(slider.value);
      isScrubbingMedia = false;
      scrubPreviewSec = null;
      slider.blur();
      state = await window.googleHome.sendCastCommand(slider.dataset.castScrub!, {
        type: "SEEK",
        positionSec: targetSec,
      });
      render();
    };
    slider.onblur = () => {
      isScrubbingMedia = false;
      scrubPreviewSec = null;
    };
  });

  document.querySelectorAll<HTMLElement>("[data-cast-file]").forEach((btn) => {
    btn.onclick = async () => {
      state = await window.googleHome.castLocalFile(btn.dataset.castFile!);
      render();
    };
  });

  const castUrlInput = document.getElementById("cast-url-input") as HTMLInputElement | null;
  if (castUrlInput) {
    castUrlInput.oninput = () => {
      castUrlDraft = castUrlInput.value;
    };
  }

  document.querySelectorAll<HTMLElement>("[data-cast-url-go]").forEach((btn) => {
    btn.onclick = async () => {
      const url = castUrlDraft.trim();
      if (!url) return;
      state = await window.googleHome.sendCastCommand(btn.dataset.castUrlGo!, {
        type: "CAST_URL",
        url,
      });
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-cast-app]").forEach((btn) => {
    btn.onclick = async () => {
      state = await window.googleHome.sendCastCommand(btn.dataset.id!, {
        type: "LAUNCH_APP",
        appId: btn.dataset.castApp!,
        appName: btn.dataset.appName,
      });
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-cast-sample]").forEach((btn) => {
    btn.onclick = async () => {
      state = await window.googleHome.sendCastCommand(btn.dataset.castSample!, {
        type: "CAST_URL",
        url: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
        title: "Big Buck Bunny (Cast Test)",
        contentType: "video/mp4",
      });
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-atv-connect]").forEach((btn) => {
    btn.onclick = async () => {
      const host = btn.dataset.atvConnect!;
      const ev = await window.googleHome.atvConnect(host);
      atvStatuses.set(host, ev);
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-atv-disconnect]").forEach((btn) => {
    btn.onclick = async () => {
      const host = btn.dataset.atvDisconnect!;
      const ev = await window.googleHome.atvDisconnect(host);
      atvStatuses.set(host, ev);
      editingControlsMode = null;
      listeningControlAction = null;
      render();
    };
  });

  const atvPinInput = document.getElementById("atv-pin-input") as HTMLInputElement | null;
  if (atvPinInput) {
    atvPinInput.oninput = () => {
      atvPinDraft = atvPinInput.value;
    };
  }

  document.querySelectorAll<HTMLElement>("[data-atv-pin-go]").forEach((btn) => {
    btn.onclick = async () => {
      const host = btn.dataset.atvPinGo!;
      const pin = atvPinDraft.trim();
      if (!pin) return;
      const ev = await window.googleHome.atvSubmitPin(host, pin);
      atvPinDraft = "";
      atvStatuses.set(host, ev);
      render();
    };
  });

  const assistantInput = document.getElementById("assistant-input") as HTMLInputElement | null;
  if (assistantInput) {
    assistantInput.oninput = () => {
      assistantDraft = assistantInput.value;
    };
  }

  const assistantForm = document.getElementById("assistant-form") as HTMLFormElement | null;
  if (assistantForm) {
    assistantForm.onsubmit = async (e) => {
      e.preventDefault();
      const inputEl = document.getElementById("assistant-input") as HTMLInputElement | null;
      const text = (inputEl?.value ?? assistantDraft).trim();
      if (!text) return;
      assistantDraft = "";
      lastAssistantResult = { transcript: text, reply: "Working…" };
      render();
      try {
        const res = await window.googleHome.askAssistant(text, assistantTtsEnabled);
        state = res.state;
        lastAssistantResult = { transcript: res.transcript, reply: res.reply };
      } catch (err) {
        lastAssistantResult = {
          transcript: text,
          reply: `Error: ${err instanceof Error ? err.message : String(err)}`,
        };
      } finally {
        render();
      }
    };
  }

  document.getElementById("btn-assistant-mic")?.addEventListener("click", async () => {
    if (assistantListening) return;
    assistantListening = true;
    lastAssistantResult = { transcript: "", reply: "Listening on your Windows microphone (5s)…" };
    render();
    try {
      const res = await window.googleHome.listenAssistantMic(assistantTtsEnabled);
      state = res.state;
      lastAssistantResult = { transcript: res.transcript, reply: res.reply };
    } catch (err) {
      lastAssistantResult = {
        transcript: "",
        reply: `Mic error: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      assistantListening = false;
      render();
    }
  });

  document.getElementById("btn-assistant-tts")?.addEventListener("click", () => {
    assistantTtsEnabled = !assistantTtsEnabled;
    render();
  });

  document.getElementById("btn-clear-assistant")?.addEventListener("click", () => {
    lastAssistantResult = null;
    render();
  });

  document.querySelectorAll<HTMLElement>("[data-quick-ask]").forEach((btn) => {
    btn.onclick = async () => {
      const cmd = btn.dataset.quickAsk!;
      lastAssistantResult = { transcript: cmd, reply: "Working…" };
      render();
      try {
        const res = await window.googleHome.askAssistant(cmd, assistantTtsEnabled);
        state = res.state;
        lastAssistantResult = { transcript: res.transcript, reply: res.reply };
      } catch (err) {
        lastAssistantResult = {
          transcript: cmd,
          reply: `Error: ${err instanceof Error ? err.message : String(err)}`,
        };
      } finally {
        render();
      }
    };
  });

  document.querySelectorAll<HTMLElement>("[data-tv-tab]").forEach((btn) => {
    btn.onclick = () => {
      tvSubTab = btn.dataset.tvTab as TvSubTab;
      listeningControlAction = null;
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-edit-controls]").forEach((btn) => {
    btn.onclick = () => {
      const mode = btn.dataset.editControls as ControlsMode;
      editingControlsMode = editingControlsMode === mode ? null : mode;
      listeningControlAction = null;
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-rebind-action]").forEach((btn) => {
    btn.onclick = () => {
      const action = btn.dataset.rebindAction as AtvKeyName;
      listeningControlAction = listeningControlAction === action ? null : action;
      render();
    };
  });

  document.getElementById("btn-reset-controls")?.addEventListener("click", () => {
    if (!editingControlsMode) return;
    controlBindings[editingControlsMode] =
      editingControlsMode === "remote"
        ? { ...DEFAULT_REMOTE_BINDINGS }
        : { ...DEFAULT_GAMEPAD_BINDINGS };
    if (editingControlsMode === "remote") remoteKeyScheme = "arrows";
    saveControlBindings(controlBindings);
    listeningControlAction = null;
    lastKeyFeedback = "Reset controls to defaults";
    render();
  });

  document.getElementById("btn-close-controls")?.addEventListener("click", () => {
    editingControlsMode = null;
    listeningControlAction = null;
    render();
  });

  document.getElementById("btn-switch-controls")?.addEventListener("click", () => {
    remoteKeyScheme = remoteKeyScheme === "arrows" ? "wasd" : "arrows";
    if (remoteKeyScheme === "wasd") {
      controlBindings.remote.UP = "w";
      controlBindings.remote.DOWN = "s";
      controlBindings.remote.LEFT = "a";
      controlBindings.remote.RIGHT = "d";
    } else {
      controlBindings.remote.UP = "ArrowUp";
      controlBindings.remote.DOWN = "ArrowDown";
      controlBindings.remote.LEFT = "ArrowLeft";
      controlBindings.remote.RIGHT = "ArrowRight";
    }
    saveControlBindings(controlBindings);
    lastKeyFeedback =
      remoteKeyScheme === "wasd"
        ? "Switched controls to WASD (arrow keys scroll app)"
        : "Switched controls to Arrow keys (locked to TV)";
    render();
  });

  document.getElementById("toggle-kbd-control")?.addEventListener("click", () => {
    keyboardControlEnabled = !keyboardControlEnabled;
    render();
  });

  const tvTypeInput = document.getElementById("tv-type-input") as HTMLInputElement | null;
  if (tvTypeInput) {
    tvTypeInput.oninput = () => {
      tvTypeDraft = tvTypeInput.value;
    };
    // Live keystroke pass-through while focused in the TV Type box (Backspace / Enter / single chars)
    tvTypeInput.onkeydown = (e) => {
      const dev = getSelectedCastDevice();
      if (!dev?.cast) return;
      if (e.key === "Backspace" && tvTypeInput.value.length === 0) {
        e.preventDefault();
        void dispatchAtvKey(dev, "DEL", "SHORT");
      }
    };
  }

  document.getElementById("btn-mode-dpad")?.addEventListener("click", () => {
    remoteInputMode = "dpad";
    render();
  });
  document.getElementById("btn-mode-trackpad")?.addEventListener("click", () => {
    remoteInputMode = "trackpad";
    render();
  });

  const trackpad = document.getElementById("tv-trackpad");
  if (trackpad) {
    let dragging = false;
    let movedDuringDrag = false;
    let accX = 0;
    let accY = 0;
    let lastX = 0;
    let lastY = 0;
    const STEP_PX = 36;
    const flashDir = (sym: string) => {
      const el = document.getElementById("trackpad-dir");
      if (el) el.textContent = sym;
    };

    trackpad.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const dev = getSelectedCastDevice();
      if (dev) {
        flashDir("← Back");
        void dispatchAtvKey(dev, "BACK", "SHORT");
      }
    });

    trackpad.addEventListener("pointerdown", (e) => {
      if (e.button === 1) {
        e.preventDefault();
        const dev = getSelectedCastDevice();
        if (dev) {
          flashDir("⌂ Home");
          void dispatchAtvKey(dev, "HOME", "SHORT");
        }
        return;
      }
      if (e.button !== 0) return;
      dragging = true;
      movedDuringDrag = false;
      accX = 0;
      accY = 0;
      lastX = e.clientX;
      lastY = e.clientY;
      trackpad.classList.add("active");
      try {
        trackpad.setPointerCapture(e.pointerId);
      } catch {}
    });

    trackpad.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dev = getSelectedCastDevice();
      if (!dev) return;
      accX += e.clientX - lastX;
      accY += e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;

      if (Math.abs(accX) >= STEP_PX) {
        const key: AtvKeyName = accX > 0 ? "RIGHT" : "LEFT";
        accX = 0;
        accY = 0;
        movedDuringDrag = true;
        flashDir(key === "RIGHT" ? "▶" : "◀");
        void dispatchAtvKey(dev, key, "SHORT");
      } else if (Math.abs(accY) >= STEP_PX) {
        const key: AtvKeyName = accY > 0 ? "DOWN" : "UP";
        accX = 0;
        accY = 0;
        movedDuringDrag = true;
        flashDir(key === "DOWN" ? "▼" : "▲");
        void dispatchAtvKey(dev, key, "SHORT");
      }
    });

    const endTrackpad = () => {
      if (!dragging) return;
      dragging = false;
      trackpad.classList.remove("active");
      if (!movedDuringDrag) {
        const dev = getSelectedCastDevice();
        if (dev) {
          flashDir("OK");
          void dispatchAtvKey(dev, "SELECT", "SHORT");
        }
      }
    };
    trackpad.addEventListener("pointerup", endTrackpad);
    trackpad.addEventListener("pointercancel", endTrackpad);

    trackpad.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const dev = getSelectedCastDevice();
        if (!dev) return;
        const key: AtvKeyName = e.shiftKey
          ? e.deltaY > 0
            ? "RIGHT"
            : "LEFT"
          : e.deltaY > 0
            ? "DOWN"
            : "UP";
        flashDir(key === "UP" ? "▲" : key === "DOWN" ? "▼" : key === "LEFT" ? "◀" : "▶");
        void dispatchAtvKey(dev, key, "SHORT");
      },
      { passive: false },
    );
  }

  document.getElementById("btn-screen-quality")?.addEventListener("click", () => {
    screenMode =
      screenMode === "vp8-fast" ? "mjpeg" : screenMode === "mjpeg" ? "vp8-hd" : "vp8-fast";
    render();
  });

  const tvTypeForm = document.getElementById("tv-type-form") as HTMLFormElement | null;
  if (tvTypeForm) {
    tvTypeForm.onsubmit = async (e) => {
      e.preventDefault();
      const dev = getSelectedCastDevice();
      const inputEl = document.getElementById("tv-type-input") as HTMLInputElement | null;
      const text = (inputEl?.value ?? tvTypeDraft).trim();
      if (!dev?.cast || !text) return;
      tvTypeDraft = "";
      lastKeyFeedback = `Sending "${text}"…`;
      render();
      try {
        const directUrl = /^https?:\/\//i.test(text);

        if (dev.cast.isRealLan) {
          if (directUrl) {
            const ev = await window.googleHome.atvOpenUrl(dev.cast.host, text);
            atvStatuses.set(dev.cast.host, ev);
            lastKeyFeedback =
              ev.status === "error" ? ev.message || "Pair TV first" : `Opened URL: "${text}"`;
          } else {
            const res = await window.googleHome.atvVoiceText(dev.cast.host, text);
            lastKeyFeedback = res.message;
            if (!res.ok) {
              atvStatuses.set(dev.cast.host, {
                host: dev.cast.host,
                status: "error",
                message: res.message,
              });
            }
          }
        } else {
          lastKeyFeedback = `Simulated TV Assistant: "${text}"`;
          atvStatuses.set(dev.cast.host, {
            host: dev.cast.host,
            status: "connected",
            message: lastKeyFeedback,
          });
        }
      } catch (err) {
        lastKeyFeedback = `Send failed: ${err instanceof Error ? err.message : String(err)}`;
      } finally {
        render();
        document.getElementById("tv-type-input")?.focus();
      }
    };
  }

  document.getElementById("btn-pick-screen")?.addEventListener("click", async () => {
    screenSources = await window.googleHome.getScreenSources();
    screenPickerOpen = true;
    render();
  });

  document.getElementById("btn-stop-screen")?.addEventListener("click", () => {
    void stopActiveScreenCast();
  });

  document.querySelectorAll<HTMLElement>("[data-start-screen]").forEach((btn) => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.startScreen);
      const src = screenSources[idx];
      const devId = btn.dataset.deviceId!;
      if (src) void startDesktopScreenCast(devId, src);
    };
  });

  const previewVideo = document.getElementById("screen-preview-video") as HTMLVideoElement | null;
  if (previewVideo && activeScreenStream) {
    previewVideo.srcObject = activeScreenStream;
  }

  // Press-and-hold buttons (D-Pad & Gamepad) send START_LONG on down, END_LONG on up
  document.querySelectorAll<HTMLElement>("[data-atv-hold]").forEach((btn) => {
    let down = false;
    const key = btn.dataset.atvHold as AtvKeyName;
    const onDown = (e: PointerEvent) => {
      e.preventDefault();
      if (down) return;
      down = true;
      btn.classList.add("pressed");
      const dev = getSelectedCastDevice();
      if (dev) void dispatchAtvKey(dev, key, "START_LONG");
    };
    const onUp = () => {
      if (!down) return;
      down = false;
      btn.classList.remove("pressed");
      const dev = getSelectedCastDevice();
      if (dev) void dispatchAtvKey(dev, key, "END_LONG");
    };
    btn.addEventListener("pointerdown", onDown);
    btn.addEventListener("pointerup", onUp);
    btn.addEventListener("pointerleave", onUp);
    btn.addEventListener("pointercancel", onUp);
  });

  document.querySelectorAll<HTMLElement>("[data-atv-voice]").forEach((btn) => {
    btn.onclick = () => {
      const host = btn.dataset.atvVoice!;
      if (btn.dataset.real !== "true") {
        lastKeyFeedback = "TV Voice Assistant requires a real LAN Android TV";
        render();
        return;
      }
      void startTvVoiceStreaming(host);
    };
  });

  document.querySelectorAll<HTMLElement>("[data-atv-key]").forEach((btn) => {
    btn.onclick = async () => {
      const dev = getSelectedCastDevice();
      const key = btn.dataset.atvKey as AtvKeyName;
      if (dev) {
        await dispatchAtvKey(dev, key, "SHORT");
        render();
      }
    };
  });

  document.querySelectorAll<HTMLElement>("[data-delete-device]").forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.dataset.deleteDevice!;
      selectedDeviceId = null;
      state = await window.googleHome.deleteDevice(id);
      render();
    };
  });

  document.querySelectorAll<HTMLElement>("[data-run-routine]").forEach((btn) => {
    btn.onclick = async () => {
      state = await window.googleHome.runRoutine(btn.dataset.runRoutine!);
      activeTab = "favorites";
      render();
    };
  });
}

const PHYSICAL_GP_BUTTON_MAP: Array<[number, AtvKeyName]> = [
  [0, "BUTTON_A"],
  [1, "BUTTON_B"],
  [2, "BUTTON_X"],
  [3, "BUTTON_Y"],
  [4, "BUTTON_L1"],
  [5, "BUTTON_R1"],
  [6, "BUTTON_L2"],
  [7, "BUTTON_R2"],
  [8, "BUTTON_SELECT"],
  [9, "BUTTON_START"],
  [10, "BUTTON_THUMBL"],
  [11, "BUTTON_THUMBR"],
  [12, "UP"],
  [13, "DOWN"],
  [14, "LEFT"],
  [15, "RIGHT"],
  [16, "HOME"],
];

function installGlobalKeyboardAndGamepad(): void {
  const isTypingInInput = (target: EventTarget | null) => {
    const el = target as HTMLElement | null;
    if (!el) return false;
    if (el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
    if (el.tagName === "INPUT") {
      const t = ((el as HTMLInputElement).type || "text").toLowerCase();
      return !["range", "button", "checkbox", "radio", "submit", "reset"].includes(t);
    }
    return false;
  };

  document.addEventListener(
    "keydown",
    (e) => {
      if (listeningControlAction && editingControlsMode) {
        e.preventDefault();
        e.stopPropagation();
        const newKey = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        const modeMap = controlBindings[editingControlsMode];
        for (const [act, existingKey] of Object.entries(modeMap) as Array<[AtvKeyName, string | undefined]>) {
          if (act !== listeningControlAction && existingKey === newKey) {
            modeMap[act] = undefined;
          }
        }
        modeMap[listeningControlAction] = newKey;
        saveControlBindings(controlBindings);
        lastKeyFeedback = `Bound ${CONTROL_ACTION_LABELS[listeningControlAction] ?? listeningControlAction} → ${formatKeyLabel(newKey)}`;
        listeningControlAction = null;
        render();
        return;
      }
      if (showAddModal) return;
      if (isTypingInInput(e.target)) {
        if (e.key === "Escape" && (e.target as HTMLElement | null)?.id === "tv-type-input") {
          (e.target as HTMLElement).blur();
        }
        return;
      }
      const dev = getSelectedCastDevice();
      if (!dev || !isCastDeviceConnected(dev)) return;

      if (tvSubTab === "gamepad") {
        const mapped = buildKeyLookup("gamepad")[e.key];
        if (!mapped) return;
        e.preventDefault();
        e.stopPropagation();
        if (heldKeyboardKeys.has(mapped)) return;
        heldKeyboardKeys.add(mapped);
        void dispatchAtvKey(dev, mapped, "START_LONG");
        return;
      }

      if (keyboardControlEnabled) {
        const mapped = buildKeyLookup("remote")[e.key];
        if (mapped) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) void dispatchAtvKey(dev, mapped, "SHORT");
          return;
        }
        // Printable letters/digits typed directly in Remote Mode go straight to the TV
        if (tvSubTab === "remote" && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          if (dev.cast?.isRealLan) {
            void window.googleHome.atvSendText(dev.cast.host, e.key);
          }
          lastKeyFeedback = `Typed: "${e.key}"`;
          const el = document.getElementById("tv-last-key");
          if (el) el.textContent = lastKeyFeedback;
        }
      }
    },
    { capture: true, passive: false },
  );

  window.addEventListener("keyup", (e) => {
    if (tvSubTab !== "gamepad") return;
    const dev = getSelectedCastDevice();
    if (!dev || !isCastDeviceConnected(dev)) return;
    const mapped = buildKeyLookup("gamepad")[e.key];
    if (!mapped || !heldKeyboardKeys.has(mapped)) return;
    heldKeyboardKeys.delete(mapped);
    void dispatchAtvKey(dev, mapped, "END_LONG");
  });

  // 60Hz W3C Gamepad API poller for Xbox / PlayStation / USB / Bluetooth controllers
  const pollGamepads = () => {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads.find((p): p is Gamepad => Boolean(p && p.connected));
    const nextName = pad ? pad.id.slice(0, 34) : "";
    if (nextName !== detectedGamepadName) {
      detectedGamepadName = nextName;
      if (tvSubTab === "gamepad") render();
    }

    const dev = tvSubTab === "gamepad" ? getSelectedCastDevice() : null;
    if (pad && dev && isCastDeviceConnected(dev)) {
      const activeNow = new Set<AtvKeyName>();
      for (const [idx, keyName] of PHYSICAL_GP_BUTTON_MAP) {
        if (pad.buttons[idx]?.pressed) activeNow.add(keyName);
      }
      const lx = pad.axes[0] ?? 0;
      const ly = pad.axes[1] ?? 0;
      if (lx < -0.45) activeNow.add("LEFT");
      if (lx > 0.45) activeNow.add("RIGHT");
      if (ly < -0.45) activeNow.add("UP");
      if (ly > 0.45) activeNow.add("DOWN");

      for (const k of activeNow) {
        if (!heldPhysicalButtons.has(k)) {
          heldPhysicalButtons.add(k);
          void dispatchAtvKey(dev, k, "START_LONG");
        }
      }
      for (const k of [...heldPhysicalButtons]) {
        if (!activeNow.has(k as AtvKeyName)) {
          heldPhysicalButtons.delete(k);
          void dispatchAtvKey(dev, k as AtvKeyName, "END_LONG");
        }
      }
    }
    requestAnimationFrame(pollGamepads);
  };
  requestAnimationFrame(pollGamepads);
}

function didSelectedCastMediaChange(prev: HomeState | null, next: HomeState): boolean {
  if (!prev || !selectedDeviceId) return false;
  const prevCast = prev.devices.find((d) => d.id === selectedDeviceId)?.cast;
  const nextCast = next.devices.find((d) => d.id === selectedDeviceId)?.cast;
  if (!prevCast || !nextCast) return false;
  return (
    prevCast.mediaTitle !== nextCast.mediaTitle ||
    prevCast.mediaVideoId !== nextCast.mediaVideoId ||
    prevCast.duration !== nextCast.duration
  );
}

async function boot(): Promise<void> {
  installGlobalKeyboardAndGamepad();
  state = await window.googleHome.getState();
  const firstLanCast = state.devices.find((d) => d.kind === "cast" && d.cast?.isRealLan);
  if (firstLanCast) selectedDeviceId = firstLanCast.id;
  for (const d of state.devices) {
    if (d.kind === "cast" && d.cast?.isRealLan) {
      void window.googleHome.atvGetStatus(d.cast.host).then((ev) => {
        atvStatuses.set(ev.host, ev);
        render();
      });
    }
  }
  window.googleHome.onStateUpdated((pushed) => {
    if (didSelectedCastMediaChange(state, pushed)) {
      isScrubbingMedia = false;
      scrubPreviewSec = null;
    }
    state = pushed;
    render();
  });
  window.googleHome.onAtvStatus((ev) => {
    atvStatuses.set(ev.host, ev);
    render();
  });
  // Smooth 250ms local elapsed-time tick + 3s live CastV2 Now Playing sync for selected LAN TV
  window.setInterval(() => {
    if (isScrubbingMedia) return;
    const dev = getSelectedCastDevice();
    if (!dev?.cast || !isCastDeviceConnected(dev) || dev.cast.playerState !== "PLAYING") return;
    const curEl = document.getElementById("np-cur-time");
    const remEl = document.getElementById("np-rem-time");
    const scrubEl = document.getElementById("np-scrub") as HTMLInputElement | null;
    if (curEl || remEl || scrubEl) {
      const sec = getEffectiveMediaSec(dev.cast);
      const dur = typeof dev.cast.duration === "number" && dev.cast.duration > 0 ? dev.cast.duration : 0;
      if (curEl) curEl.textContent = formatSec(sec);
      if (remEl && dur > 0) remEl.textContent = `-${formatSec(Math.max(0, dur - sec))}`;
      if (scrubEl && document.activeElement !== scrubEl) {
        scrubEl.value = String(Math.round(sec));
        if (dur > 0) {
          const pct = Math.max(0, Math.min(100, (sec / dur) * 100));
          scrubEl.style.setProperty("--progress-pct", `${pct.toFixed(2)}%`);
        }
      }
    }
  }, 250);

  window.setInterval(() => {
    if (isScrubbingMedia) return;
    const dev = getSelectedCastDevice();
    if (!dev?.cast?.isRealLan || !isCastDeviceConnected(dev) || document.hidden) return;
    const activeTag = document.activeElement?.tagName;
    if (activeTag === "INPUT" || activeTag === "TEXTAREA") return;
    void window.googleHome
      .sendCastCommand(dev.id, { type: "REFRESH" })
      .then((next) => {
        if (didSelectedCastMediaChange(state, next)) {
          isScrubbingMedia = false;
          scrubPreviewSec = null;
        }
        if (!isScrubbingMedia) {
          state = next;
          render();
        }
      })
      .catch(() => {});
  }, 3000);

  render();
}

void boot();
