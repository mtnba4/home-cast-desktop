import { spawn } from "node:child_process";
import type { AssistantReply, CastCommandPayload, HomeDevice, ThermostatMode } from "../shared/types";
import type { AtvRemoteManager } from "./atvRemote";
import type { HomeStore } from "./store";

const COLOR_WORDS: Record<string, string> = {
  warm: "#ffe082",
  candle: "#ffb74d",
  daylight: "#fff8e1",
  white: "#e1f5fe",
  cool: "#e1f5fe",
  blue: "#64b5f6",
  ocean: "#64b5f6",
  red: "#ff8a65",
  coral: "#ff8a65",
  orange: "#ffb74d",
  purple: "#ba68c8",
  lavender: "#ba68c8",
  green: "#4db6ac",
  emerald: "#4db6ac",
};

/** Non-blocking Windows SAPI text-to-speech in background (never freezes Electron renderer). */
export function speakWithWindowsTts(text: string): void {
  const clean = text.replace(/['"`$]/g, " ").slice(0, 220);
  if (!clean.trim()) return;
  try {
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Rate = 1; $s.Speak('${clean}'); $s.Dispose()`,
      ],
      { stdio: "ignore", windowsHide: true, detached: true },
    );
    child.unref();
  } catch {}
}

/** Synthesize text to 8kHz 16-bit signed LE mono PCM via Windows SAPI TTS (in-memory, silent). */
export function synthesizeTextTo8kPcm(text: string): Promise<Buffer> {
  const clean = text.trim().slice(0, 220);
  if (!clean) return Promise.resolve(Buffer.alloc(0));
  return new Promise((resolve) => {
    const psScript = `
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$ms = New-Object System.IO.MemoryStream
try {
  $fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(8000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
  $s.SetOutputToAudioStream($ms, $fmt)
  $s.Rate = 0
  $s.Speak($env:GH_TTS_TEXT)
  [Convert]::ToBase64String($ms.ToArray())
} finally {
  $s.Dispose()
  $ms.Dispose()
}
`;
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psScript],
      {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: { ...process.env, GH_TTS_TEXT: clean },
      },
    );
    let out = "";
    let settled = false;
    const finish = (buf: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      resolve(buf);
    };
    const watchdog = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      finish(Buffer.alloc(0));
    }, 8000);

    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
    });
    child.on("error", () => finish(Buffer.alloc(0)));
    child.on("close", () => {
      const b64 = out.trim();
      if (!b64) return finish(Buffer.alloc(0));
      try {
        const speechPcm = Buffer.from(b64, "base64");
        if (speechPcm.length === 0) return finish(Buffer.alloc(0));
        // Wrap with 250ms leading silence and 400ms trailing silence at 8kHz 16-bit mono (16000 B/s)
        finish(Buffer.concat([Buffer.alloc(4000), speechPcm, Buffer.alloc(6400)]));
      } catch {
        finish(Buffer.alloc(0));
      }
    });
  });
}

/** Capture one spoken phrase from the default Windows microphone using Wait-Event (pumps events cleanly). */
export function listenWithWindowsMic(timeoutSec = 6): Promise<string> {
  return new Promise((resolve, reject) => {
    const sec = Math.max(3, Math.min(9, Math.round(timeoutSec)));
    const psScript = `
Add-Type -AssemblyName System.Speech
$rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine
try {
  $rec.SetInputToDefaultAudioDevice()
  $rec.InitialSilenceTimeout = [TimeSpan]::FromSeconds(${sec})
  $rec.BabbleTimeout = [TimeSpan]::FromSeconds(${sec})
  $rec.EndSilenceTimeout = [TimeSpan]::FromSeconds(0.6)
  $cmds = New-Object System.Speech.Recognition.Choices @(
    "turn on lights", "turn off lights", "lights on", "lights off",
    "turn on living room lights", "turn off living room lights",
    "turn on all lights", "turn off all lights",
    "turn on bedroom lamp", "turn off bedroom lamp",
    "dim lights to 30 percent", "dim lights to 50 percent",
    "set thermostat to 20", "set thermostat to 21", "set thermostat to 22", "set thermostat to 23",
    "lock front door", "unlock front door", "lock all doors",
    "open youtube", "open youtube on tv", "open netflix", "open spotify",
    "pause tv", "play tv", "mute tv", "unmute tv", "stop casting",
    "volume up", "volume down", "louder", "quieter",
    "go home", "go back", "go up", "go down", "go left", "go right", "press ok",
    "set tv volume to 10", "set tv volume to 20", "set tv volume to 30", "set tv volume to 40", "set tv volume to 50",
    "run good morning", "good morning", "run movie night", "movie night", "run leaving home", "leaving home",
    "home status", "what is the temperature", "what time is it", "tell me a joke"
  )
  $wake = New-Object System.Speech.Recognition.Choices @("hey google", "ok google")
  $gbDirect = New-Object System.Speech.Recognition.GrammarBuilder $cmds
  $gbWake = New-Object System.Speech.Recognition.GrammarBuilder $wake
  $gbWake.Append($cmds)
  $rec.LoadGrammar((New-Object System.Speech.Recognition.Grammar $gbDirect))
  $rec.LoadGrammar((New-Object System.Speech.Recognition.Grammar $gbWake))
  $rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
  Register-ObjectEvent -InputObject $rec -EventName SpeechRecognized -SourceIdentifier "GH_Heard" | Out-Null
  Register-ObjectEvent -InputObject $rec -EventName SpeechHypothesized -SourceIdentifier "GH_Hyp" | Out-Null
  $rec.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Single)
  $ev = Wait-Event -SourceIdentifier "GH_Heard" -Timeout ${sec}
  $rec.RecognizeAsyncCancel()
  if ($ev -and $ev.SourceEventArgs.Result -and $ev.SourceEventArgs.Result.Text) {
    Write-Output $ev.SourceEventArgs.Result.Text
  } else {
    $hyps = @(Get-Event -SourceIdentifier "GH_Hyp" -ErrorAction SilentlyContinue)
    if ($hyps.Count -gt 0) {
      $last = $hyps[$hyps.Count - 1].SourceEventArgs.Result.Text
      if ($last) { Write-Output $last }
    }
  }
} finally {
  Unregister-Event -SourceIdentifier "GH_Heard" -ErrorAction SilentlyContinue
  Unregister-Event -SourceIdentifier "GH_Hyp" -ErrorAction SilentlyContinue
  Remove-Event -SourceIdentifier "GH_Heard" -ErrorAction SilentlyContinue
  Remove-Event -SourceIdentifier "GH_Hyp" -ErrorAction SilentlyContinue
  try { $rec.Dispose() } catch {}
}
`;
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psScript],
      { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    let out = "";
    let err = "";
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      fn();
    };

    const watchdog = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      finish(() => resolve(out.trim()));
    }, (sec + 3) * 1000);

    child.stdout.on("data", (d) => (out += d.toString("utf8")));
    child.stderr.on("data", (d) => (err += d.toString("utf8")));
    child.on("error", (e) => finish(() => reject(e)));
    child.on("close", (code) => {
      const text = out.trim();
      finish(() => {
        if (text) resolve(text);
        else if (code !== 0 && err.trim()) reject(new Error(err.trim().split("\n")[0]));
        else resolve("");
      });
    });
  });
}

function findMatchingDevices(devices: HomeDevice[], kind: HomeDevice["kind"], query: string): HomeDevice[] {
  const byKind = devices.filter((d) => d.kind === kind);
  if (query.includes("all") || query.includes("every")) return byKind;
  const matched = byKind.filter(
    (d) =>
      query.includes(d.name.toLowerCase()) ||
      query.includes(d.room.toLowerCase()) ||
      d.name
        .toLowerCase()
        .split(/\s+/)
        .some((w) => w.length > 3 && query.includes(w)),
  );
  return matched.length > 0 ? matched : byKind.slice(0, 1);
}

const TV_APP_LINKS: Record<string, string> = {
  youtube: "https://www.youtube.com",
  netflix: "https://www.netflix.com",
  spotify: "https://open.spotify.com",
  prime: "https://www.primevideo.com",
  disney: "https://www.disneyplus.com",
  twitch: "https://www.twitch.tv",
};

/** Parse and execute natural-language voice or text commands across Smart Home, TV, and Cast. */
export async function executeAssistantCommand(
  rawText: string,
  store: HomeStore,
  atvRemote: AtvRemoteManager,
  runCastCommand: (deviceId: string, cmd: CastCommandPayload) => Promise<void>,
): Promise<AssistantReply> {
  const rawTrimmed = rawText.trim();
  const transcript = rawTrimmed.replace(/^(?:hey|ok|okay)\s+google[,!.\s]*/i, "").trim() || rawTrimmed;
  const q = transcript.toLowerCase();
  if (!q) {
    return {
      transcript: "",
      reply: "I didn't hear anything. Try 'Volume up', 'Open YouTube', or 'Lights off'.",
      ok: false,
      state: store.getState(),
    };
  }

  const stateNow = store.getState();

  // 0. Quick conversational / utility replies
  if (q === "hi" || q === "hello" || q === "hey" || q === "help") {
    return {
      transcript,
      reply:
        "Hi! Try: 'Volume up', 'Open YouTube', 'Pause TV', 'Go home', 'Lights off', 'Set thermostat to 22', or 'Run Movie Night'.",
      ok: true,
      state: stateNow,
    };
  }
  if (q.includes("what time") || q === "time") {
    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return { transcript, reply: `It is ${now}.`, ok: true, state: stateNow };
  }
  if (q.includes("what date") || q.includes("what day")) {
    const today = new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
    return { transcript, reply: `Today is ${today}.`, ok: true, state: stateNow };
  }
  if (q.includes("joke")) {
    return {
      transcript,
      reply: "Why did the smart light go to school? Because it wanted to be a little brighter!",
      ok: true,
      state: stateNow,
    };
  }
  if (q.includes("sing a song")) {
    const about = transcript.replace(/^.*sing a song\s*(?:about\s*)?/i, "").trim() || "your smart home";
    return {
      transcript,
      reply: `🎵 La-la-la, here's a quick tune for ${about}: lights are glowing, TV's flowing, ${about} keeps the good vibes going! 🎵`,
      ok: true,
      state: stateNow,
    };
  }

  // 1. Routines
  for (const r of stateNow.routines) {
    if (q.includes(r.name.toLowerCase())) {
      const next = store.runRoutine(r.id);
      return { transcript, reply: `Running ${r.name}: ${r.actionsSummary}.`, ok: true, state: next };
    }
  }

  const tv =
    stateNow.devices.find((d) => d.kind === "cast" && d.cast?.isRealLan) ??
    stateNow.devices.find((d) => d.kind === "cast");

  // 2. Type text on TV ("type <text> on tv" or "search <text> on tv")
  const typeMatch = transcript.match(/^(?:type|search(?:\s+for)?)\s+(.+?)(?:\s+on\s+(?:the\s+)?tv)?$/i);
  if (typeMatch && tv?.cast && (q.includes("type ") || q.includes("on tv") || q.includes("on the tv"))) {
    const textToType = typeMatch[1]!.trim();
    if (tv.cast.isRealLan) {
      const res = await atvRemote.sendText(tv.cast.host, textToType);
      if (res.status === "error") {
        return { transcript, reply: res.message || "Pair TV Remote first.", ok: false, state: store.getState() };
      }
    }
    return {
      transcript,
      reply: `Typed "${textToType}" on ${tv.name}.`,
      ok: true,
      state: store.getState(),
    };
  }

  // 3. TV App Launch (YouTube, Netflix, Spotify, Prime, Disney, Twitch)
  for (const [appKey, appUrl] of Object.entries(TV_APP_LINKS)) {
    if (q.includes(appKey) && tv?.cast) {
      if (appKey === "youtube") {
        await runCastCommand(tv.id, { type: "LAUNCH_APP", appId: "233637DE", appName: "YouTube" });
      } else if (tv.cast.isRealLan) {
        await atvRemote.sendAppLink(tv.cast.host, appUrl);
      }
      const pretty = appKey.charAt(0).toUpperCase() + appKey.slice(1);
      return { transcript, reply: `Opening ${pretty} on ${tv.name}.`, ok: true, state: store.getState() };
    }
  }

  // 4. TV Navigation, Power, Volume & Playback Controls
  if (tv?.cast) {
    const volNum = q.match(/volume\s*(?:to\s*)?(\d{1,3})/);
    if (volNum) {
      const level = Math.max(0, Math.min(100, Number(volNum[1])));
      await runCastCommand(tv.id, { type: "SET_VOLUME", level });
      return { transcript, reply: `Set ${tv.name} volume to ${level}%.`, ok: true, state: store.getState() };
    }
    if (q.includes("volume up") || q.includes("louder") || q.includes("turn up")) {
      if (tv.cast.isRealLan) await atvRemote.sendKey(tv.cast.host, "VOLUME_UP", "SHORT");
      await runCastCommand(tv.id, { type: "SET_VOLUME", level: Math.min(100, (tv.cast.volume ?? 20) + 10) });
      return { transcript, reply: `Turned up volume on ${tv.name}.`, ok: true, state: store.getState() };
    }
    if (q.includes("volume down") || q.includes("quieter") || q.includes("turn down") || q.includes("lower volume")) {
      if (tv.cast.isRealLan) await atvRemote.sendKey(tv.cast.host, "VOLUME_DOWN", "SHORT");
      await runCastCommand(tv.id, { type: "SET_VOLUME", level: Math.max(0, (tv.cast.volume ?? 20) - 10) });
      return { transcript, reply: `Turned down volume on ${tv.name}.`, ok: true, state: store.getState() };
    }
    if (q.includes("unmute")) {
      await runCastCommand(tv.id, { type: "SET_MUTED", muted: false });
      return { transcript, reply: `Unmuted ${tv.name}.`, ok: true, state: store.getState() };
    }
    if (q.includes("mute")) {
      await runCastCommand(tv.id, { type: "SET_MUTED", muted: true });
      return { transcript, reply: `Muted ${tv.name}.`, ok: true, state: store.getState() };
    }
    if (q.includes("test video") || q.includes("sample video")) {
      await runCastCommand(tv.id, {
        type: "CAST_URL",
        url: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
        title: "Big Buck Bunny (Cast Test)",
        contentType: "video/mp4",
      });
      return { transcript, reply: `Casting test video to ${tv.name}.`, ok: true, state: store.getState() };
    }
    if (q.includes("stop casting") || q === "stop" || q === "stop tv") {
      await runCastCommand(tv.id, { type: "STOP" });
      return { transcript, reply: `Stopped casting on ${tv.name}.`, ok: true, state: store.getState() };
    }
    if (q.includes("pause") || q.includes("resume") || q === "play" || q.includes("play tv")) {
      if (tv.cast.isRealLan) await atvRemote.sendKey(tv.cast.host, "PLAY_PAUSE", "SHORT");
      await runCastCommand(tv.id, { type: "MEDIA_TOGGLE" });
      return { transcript, reply: `Toggled playback on ${tv.name}.`, ok: true, state: store.getState() };
    }
    if (q.includes("channel up") || q.includes("next channel")) {
      if (tv.cast.isRealLan) await atvRemote.sendKey(tv.cast.host, "CHANNEL_UP", "SHORT");
      return { transcript, reply: `Channel up on ${tv.name}.`, ok: true, state: store.getState() };
    }
    if (q.includes("channel down") || q.includes("previous channel")) {
      if (tv.cast.isRealLan) await atvRemote.sendKey(tv.cast.host, "CHANNEL_DOWN", "SHORT");
      return { transcript, reply: `Channel down on ${tv.name}.`, ok: true, state: store.getState() };
    }
    if (q.includes("turn off tv") || q.includes("turn on tv") || q.includes("power tv") || q === "power") {
      if (tv.cast.isRealLan) await atvRemote.sendKey(tv.cast.host, "POWER", "SHORT");
      return { transcript, reply: `Toggled power on ${tv.name}.`, ok: true, state: store.getState() };
    }
    if (q.includes("tv assistant") || q.includes("assistant on tv")) {
      if (tv.cast.isRealLan) await atvRemote.sendKey(tv.cast.host, "ASSIST", "SHORT");
      return { transcript, reply: `Triggered Google Assistant on ${tv.name}.`, ok: true, state: store.getState() };
    }
    const navKeyMap: Array<[RegExp, Parameters<AtvRemoteManager["sendKey"]>[1], string]> = [
      [/\b(go home|press home|tv home)\b/, "HOME", "Home"],
      [/\b(go back|press back|tv back)\b/, "BACK", "Back"],
      [/\b(go up|press up|move up)\b/, "UP", "Up"],
      [/\b(go down|press down|move down)\b/, "DOWN", "Down"],
      [/\b(go left|press left|move left)\b/, "LEFT", "Left"],
      [/\b(go right|press right|move right)\b/, "RIGHT", "Right"],
      [/\b(press ok|click ok|select)\b/, "SELECT", "OK"],
    ];
    for (const [re, key, label] of navKeyMap) {
      if (re.test(q)) {
        if (tv.cast.isRealLan) await atvRemote.sendKey(tv.cast.host, key, "SHORT");
        return { transcript, reply: `Pressed ${label} on ${tv.name}.`, ok: true, state: store.getState() };
      }
    }
  }

  // 4. Thermostat / Climate
  if (
    q.includes("thermostat") ||
    q.includes("temperature") ||
    q.includes("temp") ||
    q.includes("degrees") ||
    q.includes("heat") ||
    q.includes("cool") ||
    q.includes("eco")
  ) {
    const thermo = stateNow.devices.find((d) => d.kind === "thermostat" && d.thermostat);
    if (thermo?.thermostat) {
      if (q.includes("what") || q.includes("status")) {
        const t = thermo.thermostat;
        return {
          transcript,
          reply: `${thermo.name} is ${t.mode} at ${t.targetTempC.toFixed(1)}°C (indoor ${t.ambientTempC.toFixed(1)}°C, ${t.humidityPct}% humidity).`,
          ok: true,
          state: store.getState(),
        };
      }
      const num = q.match(/(\d{2}(?:\.\d)?)/);
      let mode: ThermostatMode = thermo.thermostat.mode;
      if (q.includes("heat")) mode = "heat";
      else if (q.includes("cool")) mode = "cool";
      else if (q.includes("eco")) mode = "eco";
      else if (q.includes("off")) mode = "off";

      const targetTempC = num ? Math.max(10, Math.min(32, Number(num[1]))) : thermo.thermostat.targetTempC;
      const next = store.updateDevice(
        thermo.id,
        { thermostat: { ...thermo.thermostat, mode, targetTempC } },
        `Voice: ${mode} ${targetTempC.toFixed(1)}°C`,
      );
      return {
        transcript,
        reply: `Set ${thermo.name} to ${mode}${mode !== "off" ? ` at ${targetTempC.toFixed(1)}°C` : ""}.`,
        ok: true,
        state: next,
      };
    }
  }

  // 5. Locks
  if (q.includes("lock") || q.includes("door")) {
    const unlock = q.includes("unlock");
    const targets = findMatchingDevices(stateNow.devices, "lock", q);
    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    for (const d of targets) {
      if (d.lock) {
        store.updateDevice(
          d.id,
          { lock: { ...d.lock, locked: !unlock, lastActionAt: now } },
          unlock ? "Voice: Unlocked" : "Voice: Locked",
        );
      }
    }
    const names = targets.map((d) => d.name).join(", ");
    return {
      transcript,
      reply: `${unlock ? "Unlocked" : "Locked"} ${names}.`,
      ok: true,
      state: store.getState(),
    };
  }

  // 6. Lights (on/off, brightness %, color)
  if (q.includes("light") || q.includes("lamp") || q.includes("strip") || q.includes("dim") || q.includes("bright")) {
    const targets = findMatchingDevices(stateNow.devices, "light", q);
    const pctMatch = q.match(/(\d{1,3})\s*%?/);
    const colorEntry = Object.entries(COLOR_WORDS).find(([w]) => q.includes(w));
    const turnOff = q.includes("off");
    const turnOn = q.includes("on") || Boolean(pctMatch) || Boolean(colorEntry);

    for (const d of targets) {
      if (!d.light) continue;
      const nextLight = { ...d.light };
      if (turnOff) nextLight.on = false;
      else if (turnOn) nextLight.on = true;
      if (pctMatch) nextLight.brightness = Math.max(1, Math.min(100, Number(pctMatch[1])));
      if (colorEntry) nextLight.colorHex = colorEntry[1];
      store.updateDevice(d.id, { light: nextLight }, `Voice: ${transcript}`);
    }
    const names = targets.map((d) => d.name).join(", ");
    const detail = turnOff
      ? "turned off"
      : pctMatch
        ? `set to ${pctMatch[1]}%`
        : colorEntry
          ? `set to ${colorEntry[0]}`
          : "turned on";
    return { transcript, reply: `${names} ${detail}.`, ok: true, state: store.getState() };
  }

  // 7. Switches / Plugs
  if (q.includes("espresso") || q.includes("coffee") || q.includes("desk") || q.includes("plug") || q.includes("switch")) {
    const targets = findMatchingDevices(stateNow.devices, "switch", q);
    const nextOn = !q.includes("off");
    for (const d of targets) {
      if (d.switch) {
        store.updateDevice(d.id, { switch: { ...d.switch, on: nextOn } }, `Voice: ${nextOn ? "On" : "Off"}`);
      }
    }
    const names = targets.map((d) => d.name).join(", ");
    return {
      transcript,
      reply: `Turned ${nextOn ? "on" : "off"} ${names}.`,
      ok: true,
      state: store.getState(),
    };
  }

  // 8. Home status summary
  if (q.includes("status") || q.includes("what's on") || q.includes("summary")) {
    const lightsOn = stateNow.devices.filter((d) => d.kind === "light" && d.light?.on).length;
    const locked = stateNow.devices.filter((d) => d.kind === "lock" && d.lock?.locked).length;
    return {
      transcript,
      reply: `${lightsOn} lights are on, ${locked} doors are locked, and ${stateNow.lanDevicesFound} LAN Cast device(s) are online.`,
      ok: true,
      state: stateNow,
    };
  }

  return {
    transcript,
    reply: `I heard "${transcript}". Try: "Turn off living room lights", "Set thermostat to 22", "Open YouTube on TV", or "Run Movie Night".`,
    ok: false,
    state: stateNow,
  };
}
