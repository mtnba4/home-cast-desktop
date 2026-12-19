import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, screen, session, shell } from "electron";
import { writeFileSync } from "node:fs";
import path from "node:path";
import type {
  AtvKeyDirection,
  AtvKeyName,
  CastCommandPayload,
  CastState,
  HomeDevice,
  NewDeviceInput,
  ScreenSourceInfo,
  ThemeMode,
} from "../shared/types";
import {
  executeAssistantCommand,
  listenWithWindowsMic,
  speakWithWindowsTts,
  synthesizeTextTo8kPcm,
} from "./assistant";
import { AtvRemoteManager } from "./atvRemote";
import {
  discoverLanCastDevices,
  extractYouTubeVideoId,
  fetchEurekaInfo,
  fetchYouTubeOEmbed,
  sendCastV2Command,
} from "./castProtocol";
import { LocalMediaServer } from "./localMediaServer";
import { HomeStore } from "./store";

// Prevent invisible/stalled windows on Windows drivers with Chromium 134 GPU compositing errors
app.disableHardwareAcceleration();

let mainWindow: BrowserWindow | null = null;
let cloudWindow: BrowserWindow | null = null;
let store: HomeStore;
let atvRemote: AtvRemoteManager;
const mediaServer = new LocalMediaServer();

function makeDisconnectedCastPatch() {
  return {
    playerState: "IDLE" as const,
    statusText: "Not connected",
    currentTime: undefined,
    duration: undefined,
    mediaUpdatedAt: undefined,
    mediaTitle: undefined,
    mediaSubtitle: undefined,
    mediaThumbUrl: undefined,
    mediaVideoId: undefined,
  };
}

function getTitleBarColors(theme: ThemeMode) {
  return theme === "dark"
    ? { color: "#131314", symbolColor: "#e3e3e3" }
    : { color: "#f8f9fa", symbolColor: "#1f1f1f" };
}

async function performLanScan(): Promise<ReturnType<HomeStore["getState"]>> {
  const discovered = await discoverLanCastDevices(2200);
  const byHost = new Map(discovered.map((r) => [r.host, r]));

  // Also directly probe previously known LAN Cast hosts in case Windows mDNS multicast was quiet
  for (const dev of store.getState().devices) {
    if (dev.kind === "cast" && dev.cast?.isRealLan && !byHost.has(dev.cast.host)) {
      const liveCheck = await sendCastV2Command(dev.cast.host, dev.cast.port, {
        type: "REFRESH",
      }).catch(() => undefined);
      if (liveCheck) {
        byHost.set(dev.cast.host, {
          deviceId: dev.cast.deviceId,
          friendlyName: dev.name,
          model: dev.cast.model,
          host: dev.cast.host,
          port: dev.cast.port,
          statusText: liveCheck.statusText || dev.cast.statusText,
        });
      }
    }
  }

  const enriched = await Promise.all(
    [...byHost.values()].map(async (rec) => {
      const connected = atvRemote?.isConnected(rec.host) ?? false;
      const [eureka, livePatch] = await Promise.all([
        fetchEurekaInfo(rec.host),
        connected
          ? sendCastV2Command(rec.host, rec.port, { type: "REFRESH" }).catch(() => undefined)
          : Promise.resolve(makeDisconnectedCastPatch()),
      ]);
      return {
        ...rec,
        friendlyName: eureka.name || rec.friendlyName,
        statusText: connected ? rec.statusText : "Not connected",
        firmware: eureka.firmware,
        livePatch: connected ? livePatch : makeDisconnectedCastPatch(),
      };
    }),
  );
  const nextState = store.mergeLanCastDevices(enriched);
  mainWindow?.webContents.send("home:state-pushed", nextState);
  return nextState;
}

function openGoogleHomeWebBridge(): void {
  if (cloudWindow && !cloudWindow.isDestroyed()) {
    cloudWindow.focus();
    return;
  }
  cloudWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    title: "Google Home Cloud Bridge (home.google.com)",
    icon: path.join(__dirname, "../assets/icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      partition: "persist:google-home-cloud",
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  cloudWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://accounts.google.com") || url.startsWith("https://home.google.com")) {
      return { action: "allow" };
    }
    void shell.openExternal(url);
    return { action: "deny" };
  });
  void cloudWindow.loadURL("https://home.google.com/welcome");
  cloudWindow.on("closed", () => {
    cloudWindow = null;
  });
}

function createMainWindow(): void {
  const initialTheme = store.getState().theme;
  const tb = getTitleBarColors(initialTheme);
  const isCapture = process.argv.some((a) => a.startsWith("--capture="));
  const wa = screen.getPrimaryDisplay().workArea;
  const width = isCapture ? 1440 : Math.min(1220, wa.width - 40);
  const height = isCapture ? 860 : Math.min(760, wa.height - 40);
  const x = Math.round(wa.x + (wa.width - width) / 2);
  const y = Math.round(wa.y + (wa.height - height) / 2);

  mainWindow = new BrowserWindow({
    x: isCapture ? 0 : x,
    y: isCapture ? 0 : y,
    width,
    height,
    minWidth: 900,
    minHeight: 580,
    show: !isCapture,
    autoHideMenuBar: true,
    title: "Home Cast",
    icon: path.join(__dirname, "../assets/icon.png"),
    backgroundColor: tb.color,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      offscreen: isCapture,
    },
  });

  const bringToFront = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.moveTop();
    mainWindow.setAlwaysOnTop(true);
    mainWindow.focus();
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setAlwaysOnTop(false);
    }, 350);
  };

  mainWindow.once("ready-to-show", () => {
    bringToFront();
    const b = mainWindow?.getBounds();
    console.log(`[Google Home] Window visible at (${b?.x}, ${b?.y}) ${b?.width}x${b?.height}`);
  });

  mainWindow.webContents.on("did-fail-load", (_e, code, desc) => {
    console.error(`[Google Home] Renderer failed to load (${code}): ${desc}`);
  });
  mainWindow.webContents.on("render-process-gone", (_e, details) => {
    console.error(`[Google Home] Renderer crashed:`, details);
  });
  mainWindow.webContents.on("console-message", (_e, level, message) => {
    if (level >= 2) console.error(`[Renderer] ${message}`);
  });

  void mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  if (!isCapture) bringToFront();

  if (process.argv.includes("--smoke-exit")) {
    mainWindow.webContents.once("did-finish-load", async () => {
      await new Promise((r) => setTimeout(r, isCapture ? 1800 : 800));
      const appLen = await mainWindow!.webContents.executeJavaScript(
        'document.getElementById("app")?.innerHTML?.length ?? 0',
      );
      const captureArg = process.argv.find((a) => a.startsWith("--capture="));
      if (captureArg) {
        const img = await mainWindow!.webContents.capturePage();
        writeFileSync(captureArg.slice("--capture=".length), img.toPNG());
      }
      console.log(`[Google Home] Smoke check OK: rendered ${appLen} chars`);
      app.quit();
    });
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === "media" || permission === "display-capture");
  });
  store = new HomeStore(path.join(app.getPath("userData"), "home-state.json"));
  atvRemote = new AtvRemoteManager(path.join(app.getPath("userData"), "atv-certs.json"), (ev) => {
    mainWindow?.webContents.send("atv:status-pushed", ev);
    const matching = store
      .getState()
      .devices.find((d) => d.kind === "cast" && d.cast?.isRealLan && d.cast.host === ev.host);
    if (!matching?.cast) return;
    if (ev.status === "connected") {
      setTimeout(() => {
        void runCastCommandInternal(matching.id, { type: "REFRESH" }).then((nextState) => {
          mainWindow?.webContents.send("home:state-pushed", nextState);
        });
      }, 0);
    } else if (ev.status === "disconnected" || ev.status === "error") {
      const nextState = store.updateDevice(matching.id, {
        cast: { ...matching.cast, ...makeDisconnectedCastPatch() },
      });
      mainWindow?.webContents.send("home:state-pushed", nextState);
    }
  });

  ipcMain.handle("home:get-state", () => store.getState());

  ipcMain.handle("home:set-theme", (_e, theme: ThemeMode) => {
    const tb = getTitleBarColors(theme);
    mainWindow?.setBackgroundColor(tb.color);
    return store.setTheme(theme);
  });

  ipcMain.handle("home:set-simulator", (_e, enabled: boolean) => store.setSimulator(enabled));

  ipcMain.handle(
    "home:update-device",
    (_e, id: string, patch: Partial<HomeDevice>, logMessage?: string) =>
      store.updateDevice(id, patch, logMessage),
  );

  ipcMain.handle("home:add-device", (_e, input: NewDeviceInput) => store.addDevice(input));

  ipcMain.handle("home:delete-device", (_e, id: string) => store.deleteDevice(id));

  ipcMain.handle("home:run-routine", (_e, routineId: string) => store.runRoutine(routineId));

  ipcMain.handle("home:scan-lan", () => performLanScan());

  ipcMain.handle("home:open-web", () => {
    openGoogleHomeWebBridge();
  });

  const runCastCommandInternal = async (deviceId: string, command: CastCommandPayload) => {
    const dev = store.getDevice(deviceId);
    if (!dev?.cast) return store.getState();

    if (dev.cast.isRealLan && !atvRemote.isConnected(dev.cast.host)) {
      return store.updateDevice(deviceId, {
        online: true,
        cast: {
          ...dev.cast,
          ...makeDisconnectedCastPatch(),
          statusText: "Not connected — click Pair / Connect",
        },
      });
    }

    // Play any YouTube video URL/ID directly on Android TV + fetch oEmbed title/channel/thumbnail
    if (command.type === "PLAY_YOUTUBE") {
      const videoId = extractYouTubeVideoId(command.url);
      if (!videoId) {
        return store.updateDevice(deviceId, {
          cast: { ...dev.cast, statusText: "Invalid YouTube URL or video ID" },
        });
      }
      const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
      const meta = await fetchYouTubeOEmbed(videoId);
      if (dev.cast.isRealLan) {
        await atvRemote.sendAppLink(dev.cast.host, watchUrl);
      }
      return store.updateDevice(
        deviceId,
        {
          online: true,
          cast: {
            ...dev.cast,
            appName: "YouTube",
            statusText: meta.title || watchUrl,
            mediaTitle: meta.title || `YouTube (${videoId})`,
            mediaSubtitle: meta.author || "YouTube",
            mediaThumbUrl: meta.thumbUrl,
            mediaVideoId: videoId,
            playerState: "PLAYING",
            currentTime: 0,
            duration: undefined,
            mediaUpdatedAt: Date.now(),
          },
        },
        `Playing YouTube: ${meta.title || videoId}`,
      );
    }

    if (dev.cast.isRealLan) {
      try {
        const patch = await sendCastV2Command(
          dev.cast.host,
          dev.cast.port,
          command,
          dev.cast.playerState,
        );
        // If YouTube is running natively without a Cast media session, also mirror Play/Next/Prev/Seek via ATV remote
        if (
          (command.type === "MEDIA_TOGGLE" || command.type === "NEXT" || command.type === "PREV") &&
          !patch.mediaUpdatedAt
        ) {
          const atvKey =
            command.type === "NEXT"
              ? "MEDIA_NEXT"
              : command.type === "PREV"
                ? "MEDIA_PREV"
                : "PLAY_PAUSE";
          await atvRemote.sendKey(dev.cast.host, atvKey, "SHORT");
        } else if (
          command.type === "SEEK" &&
          !patch.mediaUpdatedAt &&
          typeof command.deltaSec === "number" &&
          command.deltaSec !== 0
        ) {
          await atvRemote.sendKey(dev.cast.host, command.deltaSec < 0 ? "LEFT" : "RIGHT", "SHORT");
        }
        const finalPatch: Partial<CastState> =
          command.type === "STOP" || command.type === "LAUNCH_APP"
            ? {
                currentTime: undefined,
                duration: undefined,
                mediaUpdatedAt: undefined,
                mediaTitle: undefined,
                mediaSubtitle: undefined,
                mediaThumbUrl: undefined,
                mediaVideoId: undefined,
                ...patch,
              }
            : patch;
        return store.updateDevice(
          deviceId,
          { online: true, cast: { ...dev.cast, ...finalPatch } },
          command.type === "REFRESH" ? undefined : `Cast ${command.type}`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Cast device unreachable on LAN";
        return store.updateDevice(
          deviceId,
          { cast: { ...dev.cast, statusText: msg } },
          msg,
        );
      }
    }

    // Simulated Cast device response
    const getSimCurrentTime = (c: CastState): number => {
      const base = c.currentTime ?? 0;
      const elapsed =
        c.playerState === "PLAYING" && c.mediaUpdatedAt
          ? Math.max(0, (Date.now() - c.mediaUpdatedAt) / 1000)
          : 0;
      const next = base + elapsed;
      return typeof c.duration === "number" && c.duration > 0 ? Math.min(c.duration, next) : next;
    };

    const nextCast = { ...dev.cast };
    let msg = "";
    if (command.type === "SET_VOLUME") {
      nextCast.volume = Math.max(0, Math.min(100, Math.round(command.level)));
      nextCast.muted = false;
      msg = `Volume set to ${nextCast.volume}%`;
    } else if (command.type === "SET_MUTED") {
      nextCast.muted = command.muted;
      msg = command.muted ? "Muted audio" : "Unmuted audio";
    } else if (command.type === "MEDIA_TOGGLE") {
      nextCast.currentTime = getSimCurrentTime(nextCast);
      nextCast.playerState = nextCast.playerState === "PLAYING" ? "PAUSED" : "PLAYING";
      nextCast.mediaUpdatedAt = Date.now();
      msg = nextCast.playerState === "PLAYING" ? "Resumed playback" : "Paused playback";
    } else if (command.type === "SEEK") {
      const cur = getSimCurrentTime(nextCast);
      let target =
        typeof command.positionSec === "number"
          ? Math.max(0, command.positionSec)
          : Math.max(0, cur + (command.deltaSec ?? 0));
      if (typeof nextCast.duration === "number" && nextCast.duration > 0) {
        target = Math.min(nextCast.duration, target);
      }
      nextCast.currentTime = target;
      nextCast.mediaUpdatedAt = Date.now();
      msg = `Seeked to ${Math.round(nextCast.currentTime)}s`;
    } else if (command.type === "CAST_URL") {
      nextCast.appName = "Default Media Receiver";
      nextCast.statusText = command.title || command.url;
      nextCast.playerState = "PLAYING";
      nextCast.currentTime = 0;
      nextCast.duration = 240;
      nextCast.mediaUpdatedAt = Date.now();
      msg = `Casting ${nextCast.statusText}`;
    } else if (command.type === "LAUNCH_APP") {
      nextCast.appName = command.appName || command.appId;
      nextCast.statusText = `${nextCast.appName} launched`;
      nextCast.playerState = "PLAYING";
      msg = `Launched ${nextCast.appName}`;
    } else if (command.type === "STOP") {
      nextCast.playerState = "IDLE";
      nextCast.appName = "Backdrop / Idle";
      nextCast.statusText = "Ready to cast";
      nextCast.currentTime = undefined;
      nextCast.duration = undefined;
      nextCast.mediaUpdatedAt = undefined;
      msg = "Stopped casting";
    }
    return store.updateDevice(deviceId, { cast: nextCast }, msg || undefined);
  };

  ipcMain.handle(
    "home:cast-command",
    (_e, deviceId: string, command: CastCommandPayload) => runCastCommandInternal(deviceId, command),
  );

  ipcMain.handle("home:cast-local-file", async (_e, deviceId: string) => {
    const dev = store.getDevice(deviceId);
    if (!dev?.cast || !mainWindow) return store.getState();
    if (dev.cast.isRealLan && !atvRemote.isConnected(dev.cast.host)) {
      return store.updateDevice(deviceId, {
        cast: { ...dev.cast, statusText: "Connect to TV first to cast files" },
      });
    }
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: `Cast local media to ${dev.name}`,
      properties: ["openFile"],
      filters: [
        {
          name: "Media Files",
          extensions: ["mp4", "mkv", "webm", "mp3", "flac", "wav", "ogg", "jpg", "jpeg", "png", "webp"],
        },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    if (picked.canceled || !picked.filePaths[0]) return store.getState();
    const served = await mediaServer.exposeFile(
      picked.filePaths[0],
      dev.cast.isRealLan ? dev.cast.host : undefined,
    );
    if (dev.cast.isRealLan) {
      try {
        const patch = await sendCastV2Command(dev.cast.host, dev.cast.port, {
          type: "CAST_URL",
          url: served.url,
          title: served.title,
          contentType: served.contentType,
        });
        return store.updateDevice(
          deviceId,
          { online: true, cast: { ...dev.cast, ...patch } },
          `Casting local file: ${served.title}`,
        );
      } catch (err) {
        const reason = err instanceof Error ? err.message : "check Windows Firewall";
        return store.updateDevice(
          deviceId,
          { cast: { ...dev.cast, statusText: `Cast failed: ${reason}` } },
          `Failed casting ${served.title}: ${reason}`,
        );
      }
    }
    return store.updateDevice(
      deviceId,
      {
        cast: {
          ...dev.cast,
          appName: "Local File Cast",
          statusText: served.title,
          playerState: "PLAYING",
          currentTime: 0,
          duration: 180,
          mediaUpdatedAt: Date.now(),
        },
      },
      `Casting local file: ${served.title}`,
    );
  });

  ipcMain.handle("screen:sources", async (): Promise<ScreenSourceInfo[]> => {
    const sources = await desktopCapturer.getSources({
      types: ["screen", "window"],
      thumbnailSize: { width: 320, height: 180 },
    });
    return sources.slice(0, 12).map((s) => ({
      id: s.id,
      name: s.name,
      thumbnailDataUrl: s.thumbnail.toDataURL(),
    }));
  });

  ipcMain.handle("screen:start", async (_e, deviceId: string, sourceName: string, contentType: string) => {
    const dev = store.getDevice(deviceId);
    const mime = contentType?.includes("mp4") ? "video/mp4" : "video/webm";
    let liveUrl = "";
    const live = await mediaServer.startLiveStream(
      dev?.cast?.isRealLan ? dev.cast.host : undefined,
      mime,
      () => {
        if (dev?.cast?.isRealLan && liveUrl) {
          void sendCastV2Command(dev.cast.host, dev.cast.port, {
            type: "CAST_URL",
            url: liveUrl,
            title: `PC Screen: ${sourceName}`,
            contentType: mime,
          })
            .then((patch) => {
              const cur = store.getDevice(deviceId);
              if (cur?.cast) {
                const updated = store.updateDevice(deviceId, {
                  online: true,
                  cast: { ...cur.cast, ...patch },
                });
                mainWindow?.webContents.send("home:state-pushed", updated);
              }
            })
            .catch((err) => {
              const cur = store.getDevice(deviceId);
              if (cur?.cast) {
                const msg = err instanceof Error ? err.message : "Screen cast failed";
                const updated = store.updateDevice(
                  deviceId,
                  { cast: { ...cur.cast, statusText: msg } },
                  msg,
                );
                mainWindow?.webContents.send("home:state-pushed", updated);
              }
            });
        }
      },
    );
    liveUrl = live.url;
    const nextState = dev?.cast
      ? store.updateDevice(
          deviceId,
          {
            cast: {
              ...dev.cast,
              appName: "Cast Screen",
              statusText: `Mirroring: ${sourceName}`,
              playerState: "PLAYING",
            },
          },
          `Started casting screen (${sourceName})`,
        )
      : store.getState();
    return { url: live.url, state: nextState };
  });

  ipcMain.on("screen:chunk", (_e, chunk: Uint8Array) => {
    mediaServer.pushLiveChunk(Buffer.from(chunk));
  });

  ipcMain.handle("screen:stop", async (_e, deviceId: string) => {
    mediaServer.stopLiveStream();
    const dev = store.getDevice(deviceId);
    if (dev?.cast?.isRealLan) {
      await sendCastV2Command(dev.cast.host, dev.cast.port, { type: "STOP" }).catch(() => {});
    }
    return dev?.cast
      ? store.updateDevice(
          deviceId,
          {
            cast: {
              ...dev.cast,
              appName: "Backdrop / Idle",
              statusText: "Ready to cast",
              playerState: "IDLE",
            },
          },
          "Stopped casting screen",
        )
      : store.getState();
  });

  ipcMain.handle("mjpeg:start", async (_e, deviceId: string, sourceName: string) => {
    const dev = store.getDevice(deviceId);
    const urls = await mediaServer.startMjpegMirror(
      dev?.cast?.isRealLan ? dev.cast.host : undefined,
    );
    if (dev?.cast?.isRealLan) {
      void atvRemote.sendAppLink(dev.cast.host, urls.mirrorUrl);
    }
    const nextState = dev?.cast
      ? store.updateDevice(
          deviceId,
          {
            cast: {
              ...dev.cast,
              appName: "Instant MJPEG Mirror",
              statusText: `${sourceName} (${urls.mirrorUrl})`,
              playerState: "PLAYING",
            },
          },
          `Started low-latency MJPEG mirror (${sourceName})`,
        )
      : store.getState();
    return { mirrorUrl: urls.mirrorUrl, state: nextState };
  });

  ipcMain.on("mjpeg:frame", (_e, jpeg: Uint8Array) => {
    mediaServer.pushMjpegFrame(Buffer.from(jpeg));
  });

  ipcMain.handle("mjpeg:stop", async (_e, deviceId: string) => {
    mediaServer.stopMjpegMirror();
    const dev = store.getDevice(deviceId);
    if (dev?.cast?.isRealLan) {
      await atvRemote.sendKey(dev.cast.host, "HOME", "SHORT");
    }
    return dev?.cast
      ? store.updateDevice(
          deviceId,
          {
            cast: {
              ...dev.cast,
              appName: "Backdrop / Idle",
              statusText: "Ready to cast",
              playerState: "IDLE",
            },
          },
          "Stopped MJPEG mirror",
        )
      : store.getState();
  });

  ipcMain.handle("assistant:ask", async (_e, text: string, speak = false) => {
    const res = await executeAssistantCommand(text, store, atvRemote, async (id, cmd) => {
      await runCastCommandInternal(id, cmd);
    });
    if (speak) speakWithWindowsTts(res.reply);
    return res;
  });

  ipcMain.handle("assistant:listen", async (_e, speak = false) => {
    try {
      const spoken = await listenWithWindowsMic(5);
      if (!spoken) {
        return {
          transcript: "",
          reply: "No speech detected. Check your Windows microphone or type a command instead.",
          ok: false,
          state: store.getState(),
        };
      }
      const res = await executeAssistantCommand(spoken, store, atvRemote, async (id, cmd) => {
        await runCastCommandInternal(id, cmd);
      });
      if (speak) speakWithWindowsTts(res.reply);
      return res;
    } catch (err) {
      return {
        transcript: "",
        reply: `Mic error: ${err instanceof Error ? err.message : String(err)}`,
        ok: false,
        state: store.getState(),
      };
    }
  });

  const clearCastMediaForHost = (host: string): void => {
    const dev = store.getState().devices.find((d) => d.kind === "cast" && d.cast?.host === host);
    if (!dev?.cast) return;
    const nextState = store.updateDevice(dev.id, {
      cast: {
        ...dev.cast,
        currentTime: undefined,
        duration: undefined,
        mediaUpdatedAt: undefined,
        mediaTitle: undefined,
        mediaSubtitle: undefined,
        mediaThumbUrl: undefined,
        mediaVideoId: undefined,
      },
    });
    mainWindow?.webContents.send("home:state-pushed", nextState);
    setTimeout(() => {
      void runCastCommandInternal(dev.id, { type: "REFRESH" }).then((refreshed) => {
        mainWindow?.webContents.send("home:state-pushed", refreshed);
      });
    }, 2500);
  };

  ipcMain.handle("atv:connect", (_e, host: string) => atvRemote.connect(host));
  ipcMain.handle("atv:disconnect", (_e, host: string) => atvRemote.disconnect(host));
  ipcMain.handle("atv:submit-pin", (_e, host: string, pin: string) => atvRemote.submitPin(host, pin));
  ipcMain.handle("atv:send-key", (_e, host: string, key: AtvKeyName, direction?: AtvKeyDirection) =>
    atvRemote.sendKey(host, key, direction),
  );
  ipcMain.handle("atv:send-text", (_e, host: string, text: string) =>
    atvRemote.sendText(host, text),
  );
  ipcMain.handle("atv:status", (_e, host: string) => atvRemote.getStatus(host));
  ipcMain.handle("atv:open-url", async (_e, host: string, url: string) => {
    const res = await atvRemote.sendAppLink(host, url);
    clearCastMediaForHost(host);
    return res;
  });
  ipcMain.handle("atv:voice-start", (_e, host: string) => atvRemote.startVoiceSession(host));
  ipcMain.on("atv:voice-pcm", (_e, host: string, pcm: Uint8Array) =>
    atvRemote.pushVoicePcm(host, Buffer.from(pcm)),
  );
  ipcMain.handle("atv:voice-stop", (_e, host: string) => {
    atvRemote.endVoiceSession(host);
  });
  ipcMain.handle("atv:voice-text", async (_e, host: string, text: string) => {
    const pcm = await synthesizeTextTo8kPcm(text);
    if (pcm.length === 0) {
      return { ok: false, message: "Could not synthesize speech for text" };
    }
    const started = await atvRemote.startVoiceSession(host);
    if (!started.ok) {
      return { ok: false, message: started.message };
    }
    for (let offset = 0; offset < pcm.length; offset += 8192) {
      atvRemote.pushVoicePcm(host, pcm.subarray(offset, offset + 8192));
      await new Promise((r) => setTimeout(r, 60));
    }
    await new Promise((r) => setTimeout(r, 120));
    atvRemote.endVoiceSession(host);
    clearCastMediaForHost(host);
    return { ok: true, message: `Sent to TV Assistant: "${text}"` };
  });

  createMainWindow();
  // Non-blocking initial LAN mDNS scan on launch
  setTimeout(() => {
    void performLanScan();
  }, 600);
});

app.on("before-quit", () => {
  atvRemote?.disposeAll();
  mediaServer.close();
});

app.on("window-all-closed", () => {
  app.quit();
});
