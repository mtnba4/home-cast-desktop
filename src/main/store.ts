import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type {
  ActivityEvent,
  HomeDevice,
  HomeState,
  NewDeviceInput,
  ThemeMode,
} from "../shared/types";
import type { DiscoveredCastRecord } from "./castProtocol";

const DEFAULT_ROOMS = ["Living Room", "Bedroom", "Kitchen", "Entryway", "Office"];

export function createInitialState(): HomeState {
  const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return {
    structureName: "My Home",
    theme: "dark",
    simulatorEnabled: true,
    lastLanScanAt: null,
    lanDevicesFound: 0,
    rooms: [...DEFAULT_ROOMS],
    devices: [
      {
        id: "light-living-ceiling",
        name: "Living Room Lights",
        room: "Living Room",
        kind: "light",
        favorite: true,
        online: true,
        light: { on: true, brightness: 78, colorHex: "#ffe082", colorTempK: 2700 },
      },
      {
        id: "thermostat-hall",
        name: "Nest Thermostat",
        room: "Living Room",
        kind: "thermostat",
        favorite: true,
        online: true,
        thermostat: {
          mode: "heat",
          targetTempC: 21.5,
          ambientTempC: 20.0,
          humidityPct: 44,
          ecoTempC: 17.5,
        },
      },
      {
        id: "lock-front-door",
        name: "Front Door Lock",
        room: "Entryway",
        kind: "lock",
        favorite: true,
        online: true,
        lock: {
          locked: true,
          autoLock: true,
          batteryPct: 92,
          lastActionAt: now,
        },
      },
      {
        id: "cast-living-tv",
        name: "Living Room Google TV",
        room: "Living Room",
        kind: "cast",
        favorite: true,
        online: true,
        cast: {
          online: true,
          host: "192.168.1.42 (sim)",
          port: 8009,
          model: "Chromecast with Google TV",
          deviceId: "sim-cast-tv",
          volume: 45,
          muted: false,
          appName: "YouTube",
          statusText: "Lo-Fi Beats Radio • Live",
          playerState: "PLAYING",
          firmware: "STTE.250912.003",
          isRealLan: false,
        },
      },
      {
        id: "switch-coffee",
        name: "Espresso Machine",
        room: "Kitchen",
        kind: "switch",
        favorite: true,
        online: true,
        switch: { on: false, watts: 0 },
      },
      {
        id: "light-bedroom-lamp",
        name: "Bedside Lamp",
        room: "Bedroom",
        kind: "light",
        favorite: true,
        online: true,
        light: { on: true, brightness: 35, colorHex: "#ffb74d", colorTempK: 2200 },
      },
      {
        id: "cast-kitchen-display",
        name: "Kitchen Nest Hub",
        room: "Kitchen",
        kind: "cast",
        favorite: false,
        online: true,
        cast: {
          online: true,
          host: "192.168.1.58 (sim)",
          port: 8009,
          model: "Google Nest Hub Max",
          deviceId: "sim-nest-hub",
          volume: 30,
          muted: false,
          appName: "Photo Frame",
          statusText: "Ambient Clock & Weather",
          playerState: "IDLE",
          firmware: "38.2026.11",
          isRealLan: false,
        },
      },
      {
        id: "switch-office-desk",
        name: "Desk Power Strip",
        room: "Office",
        kind: "switch",
        favorite: false,
        online: true,
        switch: { on: true, watts: 118 },
      },
      {
        id: "light-office-strip",
        name: "Desk Bias Strip",
        room: "Office",
        kind: "light",
        favorite: false,
        online: true,
        light: { on: true, brightness: 90, colorHex: "#64b5f6" },
      },
      {
        id: "lock-patio",
        name: "Back Patio Lock",
        room: "Kitchen",
        kind: "lock",
        favorite: false,
        online: true,
        lock: {
          locked: true,
          autoLock: false,
          batteryPct: 78,
          lastActionAt: now,
        },
      },
    ],
    routines: [
      {
        id: "routine-good-morning",
        name: "Good Morning",
        trigger: "7:00 AM • Weekdays or manual start",
        enabled: true,
        actionsSummary: "Lights 85%, Thermostat Heat 22°C, Espresso On",
        actions: [
          {
            deviceId: "light-living-ceiling",
            patch: { light: { on: true, brightness: 85, colorHex: "#fff8e1", colorTempK: 4500 } },
          },
          {
            deviceId: "thermostat-hall",
            patch: {
              thermostat: {
                mode: "heat",
                targetTempC: 22,
                ambientTempC: 20.5,
                humidityPct: 44,
                ecoTempC: 17.5,
              },
            },
          },
          { deviceId: "switch-coffee", patch: { switch: { on: true, watts: 1250 } } },
        ],
      },
      {
        id: "routine-leaving-home",
        name: "Leaving Home",
        trigger: "Presence sensing • Everyone left",
        enabled: true,
        actionsSummary: "All lights & coffee off, Eco 17.5°C, Lock all doors",
        actions: [
          {
            deviceId: "light-living-ceiling",
            patch: { light: { on: false, brightness: 78, colorHex: "#ffe082" } },
          },
          {
            deviceId: "light-bedroom-lamp",
            patch: { light: { on: false, brightness: 35, colorHex: "#ffb74d" } },
          },
          {
            deviceId: "light-office-strip",
            patch: { light: { on: false, brightness: 90, colorHex: "#64b5f6" } },
          },
          { deviceId: "switch-coffee", patch: { switch: { on: false, watts: 0 } } },
          {
            deviceId: "thermostat-hall",
            patch: {
              thermostat: {
                mode: "eco",
                targetTempC: 17.5,
                ambientTempC: 20.0,
                humidityPct: 44,
                ecoTempC: 17.5,
              },
            },
          },
          {
            deviceId: "lock-front-door",
            patch: { lock: { locked: true, autoLock: true, batteryPct: 92, lastActionAt: now } },
          },
          {
            deviceId: "lock-patio",
            patch: { lock: { locked: true, autoLock: false, batteryPct: 78, lastActionAt: now } },
          },
        ],
      },
      {
        id: "routine-movie-night",
        name: "Movie Night",
        trigger: "Manual or 'Hey Google, movie time'",
        enabled: true,
        actionsSummary: "Dim Living Room to 20% warm, Lock front door",
        actions: [
          {
            deviceId: "light-living-ceiling",
            patch: { light: { on: true, brightness: 20, colorHex: "#ffb74d", colorTempK: 2200 } },
          },
          {
            deviceId: "lock-front-door",
            patch: { lock: { locked: true, autoLock: true, batteryPct: 92, lastActionAt: now } },
          },
        ],
      },
    ],
    activity: [
      {
        id: "ev-init-1",
        timestamp: now,
        title: "Google Home Desktop Ready",
        detail: "Loaded REA 7.1.0 Material 3 tokens from Google Home 4.42.29.0",
        kind: "lan",
      },
    ],
  };
}

export class HomeStore {
  private state: HomeState;
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.state = this.load();
  }

  private load(): HomeState {
    try {
      if (existsSync(this.filePath)) {
        const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as HomeState;
        if (parsed && Array.isArray(parsed.devices)) return parsed;
      }
    } catch {}
    return createInitialState();
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), "utf8");
    } catch {}
  }

  private logActivity(title: string, detail: string, kind: ActivityEvent["kind"]): void {
    const timestamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    this.state.activity = [
      { id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, timestamp, title, detail, kind },
      ...this.state.activity,
    ].slice(0, 40);
  }

  getState(): HomeState {
    const visibleDevices = this.state.simulatorEnabled
      ? this.state.devices
      : this.state.devices.filter((d) => d.kind !== "cast" || d.cast?.isRealLan);
    return { ...this.state, devices: visibleDevices };
  }

  getDevice(id: string): HomeDevice | undefined {
    return this.state.devices.find((d) => d.id === id);
  }

  setTheme(theme: ThemeMode): HomeState {
    this.state.theme = theme;
    this.save();
    return this.getState();
  }

  setSimulator(enabled: boolean): HomeState {
    this.state.simulatorEnabled = enabled;
    this.logActivity(
      enabled ? "Simulator Devices Enabled" : "Live LAN Only Mode",
      enabled ? "Showing simulated + real LAN devices" : "Hiding simulated Cast receivers",
      "lan",
    );
    this.save();
    return this.getState();
  }

  updateDevice(id: string, patch: Partial<HomeDevice>, logMessage?: string): HomeState {
    const idx = this.state.devices.findIndex((d) => d.id === id);
    if (idx === -1) return this.getState();
    const prev = this.state.devices[idx]!;
    const next: HomeDevice = {
      ...prev,
      ...patch,
      light: patch.light ? { ...prev.light!, ...patch.light } : prev.light,
      thermostat: patch.thermostat ? { ...prev.thermostat!, ...patch.thermostat } : prev.thermostat,
      switch: patch.switch ? { ...prev.switch!, ...patch.switch } : prev.switch,
      lock: patch.lock ? { ...prev.lock!, ...patch.lock } : prev.lock,
      cast: patch.cast ? { ...prev.cast!, ...patch.cast } : prev.cast,
    };
    if (next.switch) {
      next.switch.watts = next.switch.on ? (next.switch.watts || 95) : 0;
    }
    this.state.devices[idx] = next;
    if (logMessage) this.logActivity(next.name, logMessage, next.kind);
    this.save();
    return this.getState();
  }

  addDevice(input: NewDeviceInput): HomeState {
    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const id = `${input.kind}-${Date.now()}`;
    if (!this.state.rooms.includes(input.room)) {
      this.state.rooms.push(input.room);
    }
    const base: HomeDevice = {
      id,
      name: input.name.trim() || "New Smart Device",
      room: input.room,
      kind: input.kind,
      favorite: input.favorite,
      online: true,
    };
    if (input.kind === "light") {
      base.light = { on: true, brightness: 80, colorHex: "#ffe082", colorTempK: 2700 };
    } else if (input.kind === "thermostat") {
      base.thermostat = {
        mode: "heat",
        targetTempC: 21,
        ambientTempC: 20,
        humidityPct: 45,
        ecoTempC: 17.5,
      };
    } else if (input.kind === "switch") {
      base.switch = { on: true, watts: 60 };
    } else if (input.kind === "lock") {
      base.lock = { locked: true, autoLock: true, batteryPct: 100, lastActionAt: now };
    }
    this.state.devices.unshift(base);
    this.logActivity(`Added ${base.name}`, `Assigned to ${base.room}`, base.kind);
    this.save();
    return this.getState();
  }

  deleteDevice(id: string): HomeState {
    const target = this.getDevice(id);
    if (!target) return this.getState();
    this.state.devices = this.state.devices.filter((d) => d.id !== id);
    this.logActivity(`Removed ${target.name}`, `Removed from ${target.room}`, target.kind);
    this.save();
    return this.getState();
  }

  runRoutine(routineId: string): HomeState {
    const routine = this.state.routines.find((r) => r.id === routineId);
    if (!routine) return this.getState();
    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    for (const act of routine.actions) {
      const patch = structuredClone(act.patch);
      if (patch.lock) patch.lock.lastActionAt = now;
      this.updateDevice(act.deviceId, patch);
    }
    this.logActivity(`Routine: ${routine.name}`, routine.actionsSummary, "routine");
    this.save();
    return this.getState();
  }

  mergeLanCastDevices(
    records: Array<DiscoveredCastRecord & { firmware?: string; livePatch?: Partial<HomeDevice["cast"]> }>,
  ): HomeState {
    const scanTime = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    this.state.lastLanScanAt = scanTime;
    this.state.lanDevicesFound = records.length;

    for (const rec of records) {
      const id = `lan-cast-${rec.deviceId}`;
      const existing = this.getDevice(id);
      const castState = {
        online: true,
        host: rec.host,
        port: rec.port,
        model: rec.model,
        deviceId: rec.deviceId,
        volume: rec.livePatch?.volume ?? existing?.cast?.volume ?? 50,
        muted: rec.livePatch?.muted ?? existing?.cast?.muted ?? false,
        appName: rec.livePatch?.appName ?? existing?.cast?.appName ?? "Ready",
        statusText: rec.livePatch?.statusText ?? rec.statusText,
        playerState: rec.livePatch?.playerState ?? existing?.cast?.playerState ?? "IDLE",
        firmware: rec.firmware ?? existing?.cast?.firmware,
        isRealLan: true,
      } as const;

      if (existing) {
        this.updateDevice(id, { name: rec.friendlyName, online: true, cast: { ...castState } });
      } else {
        const roomGuess =
          this.state.rooms.find((r) => rec.friendlyName.toLowerCase().includes(r.toLowerCase())) ??
          "Living Room";
        this.state.devices.unshift({
          id,
          name: rec.friendlyName,
          room: roomGuess,
          kind: "cast",
          favorite: true,
          online: true,
          cast: { ...castState },
        });
        this.logActivity(
          `Discovered ${rec.friendlyName}`,
          `${rec.model} at ${rec.host}:${rec.port}`,
          "lan",
        );
      }
    }

    this.save();
    return this.getState();
  }
}
