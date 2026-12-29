# SezarMeet Desktop v4.1 (Electron — Windows & Linux)

A fast, dense, native-feeling **Electron** desktop client for **SezarMeet v4.1.0**, maintaining **strict 1:1 UI parity** with both the **Web client** and the **Native Rust + Flutter** client (`native/flutter_app/`).

## Highlights (v4.1.0)
- **Strict 1:1 UI Parity with Flutter Native:** 3-tab **Settings** (`General | Audio & Video | Account`), two-step **Screen Picker** with live resolution/bitrate hint (`720p·15fps` / `1080p·30fps` / `1440p·60fps`), `Decline | Audio Only | Accept Video` incoming video ring, password visibility eye toggles, masked invite keys (`#k=••••••••••••`), `Room: Open` / `Room: Locked`, `Switch Protocol` banner button, Mirror Shield `Stop Sharing` buttons, monochrome SVG dock icons, and `32×32` modal close buttons.
- **3-Section Hub (Max 10 Peers):** `1) CONTACTS / DIRECT CALL`, `2) GROUP CALL`, and `3) GROUP WEBINAR ROOMS` with creator-only RBAC editing and optional `P2P 1:1`.
- **Dynamic E2EE (`AES-128-GCM` / `AES-256-GCM`):** Server-configurable cipher synced automatically across Web, Electron, and Rust + Flutter clients.
- **Built-in Room Apps:** Zero-lag **InkZero Whiteboard** (`.inkz v3`, high-DPI PNG export, FA/EN physical keybindings, Zoom & Close controls), **6 Analog Wall Clocks**, **2-Player E2EE Chess** (`Slate`/`Wood`/`Emerald` with `1–8` / `a–h` coordinates), **RTL/LTR Room Chat** (`Vazirmatn`), and **Companion E2EE DMs**.
- **Desktop Integration:** Custom `30px` frameless titlebar, system tray, global shortcuts (`Ctrl+Shift+M`, `Ctrl+Shift+V`), Push-to-Talk (`Space`), and `sezarmeet://` deep links.

## Build Commands

First install web dependencies once so shared `livekit-client` + `e2ee.worker` + `chess.js` assets exist:
```bash
cd ../app && npm ci --omit=dev
cd ../desktop && npm install
npm run sync-assets
```

### Run in dev mode
```bash
npm start
```

### Build Linux packages (`AppImage` & `.deb`)
```bash
npm run build:linux
# Outputs in desktop/dist/:
#   SezarMeet-4.1.0-x86_64.AppImage
#   SezarMeet-4.1.0-amd64.deb
```

### Build Windows packages (`NSIS` installer & `Portable` `.exe`)
```bash
npm run build:win
# Outputs in desktop/dist/:
#   SezarMeet-4.1.0-x64-Setup.exe
#   SezarMeet-4.1.0-x64-Portable.exe
```

## Automated Releases (GitHub Actions)
Pushing a `v*` tag triggers both [.github/workflows/desktop-build.yml](../.github/workflows/desktop-build.yml) (Electron) and [.github/workflows/native-build.yml](../.github/workflows/native-build.yml) (Rust + Flutter) to build Windows and Linux packages and publish them + SHA256 checksums directly to the **[GitHub Releases](https://github.com/manx13884/SezarMeet/releases)** page.
