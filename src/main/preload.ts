import { contextBridge, ipcRenderer } from "electron";
import type {
  AssistantReply,
  AtvKeyDirection,
  AtvKeyName,
  AtvStatusEvent,
  CastCommandPayload,
  HomeDevice,
  HomeState,
  NewDeviceInput,
  ScreenSourceInfo,
  ThemeMode,
} from "../shared/types";

export interface GoogleHomeDesktopApi {
  getState: () => Promise<HomeState>;
  setTheme: (theme: ThemeMode) => Promise<HomeState>;
  setSimulator: (enabled: boolean) => Promise<HomeState>;
  updateDevice: (id: string, patch: Partial<HomeDevice>, logMessage?: string) => Promise<HomeState>;
  addDevice: (input: NewDeviceInput) => Promise<HomeState>;
  deleteDevice: (id: string) => Promise<HomeState>;
  runRoutine: (routineId: string) => Promise<HomeState>;
  scanLan: () => Promise<HomeState>;
  sendCastCommand: (deviceId: string, command: CastCommandPayload) => Promise<HomeState>;
  castLocalFile: (deviceId: string) => Promise<HomeState>;
  getScreenSources: () => Promise<ScreenSourceInfo[]>;
  startScreenCast: (
    deviceId: string,
    sourceName: string,
    contentType: string,
  ) => Promise<{ url: string; state: HomeState }>;
  pushScreenChunk: (chunk: Uint8Array) => void;
  stopScreenCast: (deviceId: string) => Promise<HomeState>;
  startMjpegMirror: (
    deviceId: string,
    sourceName: string,
  ) => Promise<{ mirrorUrl: string; state: HomeState }>;
  pushMjpegFrame: (jpeg: Uint8Array) => void;
  stopMjpegMirror: (deviceId: string) => Promise<HomeState>;
  askAssistant: (text: string, speak?: boolean) => Promise<AssistantReply>;
  listenAssistantMic: (speak?: boolean) => Promise<AssistantReply>;
  atvConnect: (host: string) => Promise<AtvStatusEvent>;
  atvDisconnect: (host: string) => Promise<AtvStatusEvent>;
  atvSubmitPin: (host: string, pin: string) => Promise<AtvStatusEvent>;
  atvSendKey: (host: string, key: AtvKeyName, direction?: AtvKeyDirection) => Promise<AtvStatusEvent>;
  atvSendText: (host: string, text: string) => Promise<AtvStatusEvent>;
  atvGetStatus: (host: string) => Promise<AtvStatusEvent>;
  atvOpenUrl: (host: string, url: string) => Promise<AtvStatusEvent>;
  atvVoiceStart: (host: string) => Promise<{ ok: boolean; sessionId?: number; message: string }>;
  atvVoicePcm: (host: string, pcm: Uint8Array) => void;
  atvVoiceStop: (host: string) => Promise<void>;
  atvVoiceText: (host: string, text: string) => Promise<{ ok: boolean; message: string }>;
  onAtvStatus: (listener: (ev: AtvStatusEvent) => void) => () => void;
  openGoogleHomeWeb: () => Promise<void>;
  onStateUpdated: (listener: (state: HomeState) => void) => () => void;
}

const api: GoogleHomeDesktopApi = {
  getState: () => ipcRenderer.invoke("home:get-state"),
  setTheme: (theme) => ipcRenderer.invoke("home:set-theme", theme),
  setSimulator: (enabled) => ipcRenderer.invoke("home:set-simulator", enabled),
  updateDevice: (id, patch, logMessage) =>
    ipcRenderer.invoke("home:update-device", id, patch, logMessage),
  addDevice: (input) => ipcRenderer.invoke("home:add-device", input),
  deleteDevice: (id) => ipcRenderer.invoke("home:delete-device", id),
  runRoutine: (routineId) => ipcRenderer.invoke("home:run-routine", routineId),
  scanLan: () => ipcRenderer.invoke("home:scan-lan"),
  sendCastCommand: (deviceId, command) =>
    ipcRenderer.invoke("home:cast-command", deviceId, command),
  castLocalFile: (deviceId) => ipcRenderer.invoke("home:cast-local-file", deviceId),
  getScreenSources: () => ipcRenderer.invoke("screen:sources"),
  startScreenCast: (deviceId, sourceName, contentType) =>
    ipcRenderer.invoke("screen:start", deviceId, sourceName, contentType),
  pushScreenChunk: (chunk) => ipcRenderer.send("screen:chunk", chunk),
  stopScreenCast: (deviceId) => ipcRenderer.invoke("screen:stop", deviceId),
  startMjpegMirror: (deviceId, sourceName) =>
    ipcRenderer.invoke("mjpeg:start", deviceId, sourceName),
  pushMjpegFrame: (jpeg) => ipcRenderer.send("mjpeg:frame", jpeg),
  stopMjpegMirror: (deviceId) => ipcRenderer.invoke("mjpeg:stop", deviceId),
  askAssistant: (text, speak = false) => ipcRenderer.invoke("assistant:ask", text, speak),
  listenAssistantMic: (speak = false) => ipcRenderer.invoke("assistant:listen", speak),
  atvConnect: (host) => ipcRenderer.invoke("atv:connect", host),
  atvDisconnect: (host) => ipcRenderer.invoke("atv:disconnect", host),
  atvSubmitPin: (host, pin) => ipcRenderer.invoke("atv:submit-pin", host, pin),
  atvSendKey: (host, key, direction = "SHORT") =>
    ipcRenderer.invoke("atv:send-key", host, key, direction),
  atvSendText: (host, text) => ipcRenderer.invoke("atv:send-text", host, text),
  atvGetStatus: (host) => ipcRenderer.invoke("atv:status", host),
  atvOpenUrl: (host, url) => ipcRenderer.invoke("atv:open-url", host, url),
  atvVoiceStart: (host) => ipcRenderer.invoke("atv:voice-start", host),
  atvVoicePcm: (host, pcm) => ipcRenderer.send("atv:voice-pcm", host, pcm),
  atvVoiceStop: (host) => ipcRenderer.invoke("atv:voice-stop", host),
  atvVoiceText: (host, text) => ipcRenderer.invoke("atv:voice-text", host, text),
  onAtvStatus: (listener) => {
    const handler = (_event: unknown, ev: AtvStatusEvent) => listener(ev);
    ipcRenderer.on("atv:status-pushed", handler);
    return () => ipcRenderer.removeListener("atv:status-pushed", handler);
  },
  openGoogleHomeWeb: () => ipcRenderer.invoke("home:open-web"),
  onStateUpdated: (listener) => {
    const handler = (_event: unknown, state: HomeState) => listener(state);
    ipcRenderer.on("home:state-pushed", handler);
    return () => ipcRenderer.removeListener("home:state-pushed", handler);
  },
};

contextBridge.exposeInMainWorld("googleHome", api);
