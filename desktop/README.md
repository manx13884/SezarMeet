# SezarMeet Desktop v3.0 (Windows & Linux)

A fast, dense, native-feeling **Electron** desktop client for **SezarMeet v3.0**, supporting **dual selectable call engines** (**LiveKit SFU** and **isolated Docker `coturn` TURN/TURNS WebRTC Mesh**), **1:1 ringing calls**, **automatic E2EE key wrapping**, and **in-client Admin User Management**.

## Highlights (v3.0)
- **First-run Admin Setup Wizard (No CLI needed):** On a fresh server, enter the server verification code once inside the desktop client and create the first Admin account graphically.
- **Simple User Login:** Regular teammates sign in directly with **username + password** only (no pairing code required).
- **Graphical Admin Panel:** Admins can create/list/reset-password/delete users and view/rotate the setup code right inside the app.
- **1:1 Ringing Calls & Group Escalation:** Real-time presence via `/events` WebSocket, incoming ring overlay + ringtone + native OS notifications, in-call **`+ Add`** button to ring teammates into a live call, and persistent Group Webinar Rooms.
- **Automatic Zero-Knowledge E2EE Key Wrapping:** Calls and groups automatically wrap room keys via non-extractable **ECDH P-256 + HKDF-SHA256 + AES-256-GCM** — no manual key copy/paste needed!
- **Dual Call Engines with Auto Conflict Sync:** Switch between **LiveKit SFU** and **TURN / TURNS Mesh** right from the lobby; joining an active room on a different engine automatically switches cleanly (HTTP `409 engineConflict` auto-sync).
- **Lower Latency & Fixed Transport Modes:** Single lean video stream (no 3-layer simulcast upload explosion), strict bidirectional **ICE/TCP** filtering (`tcp` mode actually uses TCP without `prflx` UDP bypass), and halved `coturn` allocations (`≤12` for 4-peer mesh).
- **Desktop Polish & Bug Fixes:**
  - Restored missing Chess `Slate`, `Wood`, and `Emerald` board theme CSS variables (no more black boards!).
  - Balanced tabbed **Screen Share Picker** (`Screens` / `Windows`) with sleek thin dark scrollbars and fast `240×135` JPEG thumbnails.
  - Fixed standalone **Desktop Audio Share** so microphone audio stays active.
  - In-memory static asset caching and reduced heavy blur/drop-shadow rendering for snappy clicks.
- **One-time Server URL setup**, **desktop-only server support** (`WEB_CLIENT_ENABLED=false`), **E2EE companion DMs**, **embedded 2-player E2EE Chess (`chess.js`)**, **collaborative whiteboard**, custom frameless titlebar (`30px`), system tray, global shortcuts (`Ctrl+Shift+M`, `Ctrl+Shift+V`), Push-to-Talk (`Space`), and `sezarmeet://` deep links.

## Build Commands

First install web dependencies once so shared `livekit-client` + `e2ee.worker` + `chess.js` assets exist:
```bash
cd ../app && npm ci --omit=dev
cd ../desktop && npm install
```

### Run in dev mode
```bash
npm start
```

### Build Linux packages (`AppImage` & `.deb`)
```bash
npm run build:linux
# Outputs in desktop/dist/:
#   SezarMeet-3.1.0-x86_64.AppImage
#   SezarMeet-3.1.0-amd64.deb
```

### Build Windows packages (`NSIS` installer & `Portable` `.exe`)
```bash
npm run build:win
# Outputs in desktop/dist/:
#   SezarMeet-3.1.0-x64-Setup.exe
#   SezarMeet-3.1.0-x64-Portable.exe
```

## Automated Releases (GitHub Actions)
Pushing a `v*` tag triggers [.github/workflows/desktop-build.yml](../.github/workflows/desktop-build.yml) to build native Windows and Linux installers and publish them + `SHA256SUMS.txt` directly to the **[GitHub Releases](https://github.com/manx13884/SezarMeet/releases)** page.
