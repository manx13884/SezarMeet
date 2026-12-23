# Secure Room Desktop (Windows & Linux)

A fast, dense, native-feeling **Electron** desktop client for **LiveKit E2EE Secure Room**, fully wire-compatible with the web app (`AES-256-GCM` via `RTCRtpScriptTransform` + `livekit-client.e2ee.worker.js`).

## Highlights
- **Custom frameless titlebar** (`30px` chrome with window controls and active `server / room` breadcrumb).
- **Native screen & window picker** via `desktopCapturer` with live thumbnails (plus optional Windows system audio loopback).
- **System tray & global shortcuts:** `Ctrl+Shift+M` (mute/unmute), `Ctrl+Shift+V` (camera on/off), optional minimize-to-tray on close.
- **Zero-knowledge & hardened:**
  - `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`.
  - Runs from privileged local `app://secure-room` origin (zero open local ports, full `isSecureContext`).
  - Zero-knowledge IPC API bridge: requires HTTPS (except `127.0.0.1`/`localhost`), rejects forbidden E2EE key fields before any HTTP request leaves the app, and needs **no CORS changes** on your server.
  - Only saves non-secret preferences (`serverUrl`, `displayName`, `lastRoom`, `minimizeToTray`) — **passwords and E2EE keys stay strictly in RAM**.
- **Paste Invite & Deep Links:** Click **Paste Invite** (or open a `secureroom://join?server=https://...&room=...#k=...` link) to populate Server URL, Room ID, and E2EE key in one click.

## Build Commands

First install web dependencies once so shared `livekit-client` + `e2ee.worker` assets exist:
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
#   SecureRoom-1.0.0-x64.AppImage
#   SecureRoom-1.0.0-x64.deb
```

### Build Windows packages (`NSIS` installer & `Portable` `.exe`)
Run on Windows (or via the included GitHub Actions workflow `.github/workflows/desktop-build.yml`):
```bash
npm run build:win
# Outputs in desktop/dist/:
#   SecureRoom-1.0.0-x64-nsis.exe
#   SecureRoom-1.0.0-x64-portable.exe
```

## Automated Cross-Platform Builds (CI)
Push a version tag (`git tag v1.0.0 && git push --tags`) or manually trigger **Build Desktop Apps (Windows & Linux)** in GitHub Actions to produce ready-to-download Windows `.exe` and Linux `.AppImage` / `.deb` artifacts.
