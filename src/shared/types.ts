export type DeviceKind = "light" | "thermostat" | "switch" | "lock" | "cast";

export type ThermostatMode = "heat" | "cool" | "eco" | "off";

export type ThemeMode = "dark" | "light";

export type NavTab = "favorites" | "devices" | "automations" | "activity" | "settings";

export interface LightState {
  on: boolean;
  brightness: number; // 1..100
  colorHex: string;
  colorTempK?: number;
}

export interface ThermostatState {
  mode: ThermostatMode;
  targetTempC: number; // 10..32
  ambientTempC: number;
  humidityPct: number;
  ecoTempC: number;
}

export interface SwitchState {
  on: boolean;
  watts: number;
}

export interface LockState {
  locked: boolean;
  autoLock: boolean;
  batteryPct: number;
  jammed?: boolean;
  lastActionAt: string;
}

export interface CastState {
  online: boolean;
  host: string;
  port: number;
  model: string;
  deviceId: string;
  volume: number; // 0..100
  muted: boolean;
  appName: string;
  statusText: string;
  playerState: "IDLE" | "PLAYING" | "PAUSED" | "BUFFERING";
  mediaTitle?: string;
  mediaSubtitle?: string;
  mediaThumbUrl?: string;
  mediaVideoId?: string;
  currentTime?: number;
  duration?: number;
  mediaUpdatedAt?: number;
  firmware?: string;
  isRealLan: boolean;
}

export interface HomeDevice {
  id: string;
  name: string;
  room: string;
  kind: DeviceKind;
  favorite: boolean;
  online: boolean;
  light?: LightState;
  thermostat?: ThermostatState;
  switch?: SwitchState;
  lock?: LockState;
  cast?: CastState;
}

export interface AutomationRoutine {
  id: string;
  name: string;
  trigger: string;
  enabled: boolean;
  actionsSummary: string;
  actions: Array<{
    deviceId: string;
    patch: Partial<Pick<HomeDevice, "light" | "thermostat" | "switch" | "lock">>;
  }>;
}

export interface ActivityEvent {
  id: string;
  timestamp: string;
  title: string;
  detail: string;
  kind: DeviceKind | "routine" | "lan";
}

export interface HomeState {
  structureName: string;
  theme: ThemeMode;
  simulatorEnabled: boolean;
  lastLanScanAt: string | null;
  lanDevicesFound: number;
  rooms: string[];
  devices: HomeDevice[];
  routines: AutomationRoutine[];
  activity: ActivityEvent[];
}

export type CastCommandPayload =
  | { type: "SET_VOLUME"; level: number }
  | { type: "SET_MUTED"; muted: boolean }
  | { type: "MEDIA_TOGGLE" }
  | { type: "NEXT" }
  | { type: "PREV" }
  | { type: "SEEK"; deltaSec?: number; positionSec?: number }
  | { type: "CAST_URL"; url: string; title?: string; contentType?: string }
  | { type: "PLAY_YOUTUBE"; url: string }
  | { type: "LAUNCH_APP"; appId: string; appName?: string }
  | { type: "STOP" }
  | { type: "REFRESH" };

export type AtvKeyName =
  | "POWER"
  | "UP"
  | "DOWN"
  | "LEFT"
  | "RIGHT"
  | "SELECT"
  | "BACK"
  | "HOME"
  | "VOLUME_UP"
  | "VOLUME_DOWN"
  | "MUTE"
  | "PLAY_PAUSE"
  | "MEDIA_NEXT"
  | "MEDIA_PREV"
  | "CHANNEL_UP"
  | "CHANNEL_DOWN"
  | "MENU"
  | "DEL"
  | "ENTER"
  | "SPACE"
  | "ASSIST"
  | "BUTTON_A"
  | "BUTTON_B"
  | "BUTTON_X"
  | "BUTTON_Y"
  | "BUTTON_L1"
  | "BUTTON_R1"
  | "BUTTON_L2"
  | "BUTTON_R2"
  | "BUTTON_START"
  | "BUTTON_SELECT"
  | "BUTTON_MODE"
  | "BUTTON_THUMBL"
  | "BUTTON_THUMBR";

export type AtvKeyDirection = "SHORT" | "START_LONG" | "END_LONG";

export interface AssistantReply {
  transcript: string;
  reply: string;
  ok: boolean;
  state: HomeState;
}

export interface ScreenSourceInfo {
  id: string;
  name: string;
  thumbnailDataUrl: string;
}

export interface AtvStatusEvent {
  host: string;
  status: "disconnected" | "pairing" | "connected" | "error";
  message?: string;
}

export interface NewDeviceInput {
  name: string;
  room: string;
  kind: Exclude<DeviceKind, "cast">;
  favorite: boolean;
}
