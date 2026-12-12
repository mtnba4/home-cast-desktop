# Home Cast Desktop

An unofficial Windows desktop smart-home dashboard and Android TV / Chromecast controller built with Electron, TypeScript, and Material 3 design tokens.

![Home Cast Desktop Screenshot](docs/screenshot.png)

> **Disclaimer:** This is an independent, unofficial open-source project and is not affiliated with, endorsed by, or sponsored by Google LLC. Google Home, Chromecast, and Android TV are trademarks of Google LLC.

## Features

- **LAN Cast & Device Discovery** — Automatic mDNS (`_googlecast._tcp.local`) discovery and native CastV2 TLS (`port 8009`) control (play, pause, seek, volume, mute, stop, YouTube/media metadata).
- **Android TV Remote (Protocol v2)** — Pair and control Android TV / Google TV over LAN (`ports 6466/6467`) with:
  - **Remote & Keys:** D-Pad, volume/channel/power, full PC keyboard navigation & direct text typing
  - **Mouse Trackpad:** Drag-to-move cursor & click support on TV
  - **Gamepad Mode:** Physical USB/Bluetooth controller (`navigator.getGamepads()`), keyboard, or on-screen hold buttons
- **Cast & Screen Mirroring** — Cast remote media URLs, stream local PC video/audio/image files via a built-in LAN HTTP (`206 Partial Content`) server, or mirror your desktop screen (low-latency VP8 WebM or MJPEG).
- **Ask Home Voice & Text Assistant** — Control smart-home tiles and TV commands via text or voice (offline Windows speech recognition + Android TV voice assistant PCM streaming).
- **Material 3 Dashboard** — Favorites, Devices, Automations, Activity, Settings, Dark/Light themes, inline light dimming, and an optional Cloud Web (`home.google.com`) bridge window.

## Requirements

- **Windows 10/11**
- **Node.js 20+**
- Android TV / Chromecast device on the same local network (for live LAN features)

## Download (Windows)

Grab the latest **`Setup.exe`** or **`Portable.exe`** from the [GitHub Releases](https://github.com/mtnba4/home-cast-desktop/releases) page.

> **Windows SmartScreen:** Releases are unsigned. If SmartScreen appears on first launch, click **More info** → **Run anyway**, or build from source below.

## Quick Start (From Source)

```bash
git clone https://github.com/mtnba4/home-cast-desktop.git
cd home-cast-desktop
npm install
npm start
```

Or double-click `Launch Google Home.bat` after installing dependencies.

## Scripts

- `npm run build` — Compile main, preload, renderer, and test bundles with `esbuild`
- `npm start` — Build and launch the Electron desktop app
- `npm run typecheck` — Run TypeScript type checking (`tsc --noEmit`)
- `npm test` — Run the built-in self-test suite (CastV2 protobufs, mDNS parser, Android TV protocol, HTTP 206 streaming, Assistant intents)
- `npm run dist:win` — Package Windows x64 Setup and Portable `.exe` installers into `release/`

## License

[MIT](LICENSE)
