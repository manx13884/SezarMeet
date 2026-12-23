# Secure Room Desktop v2.1 (Windows & Linux)

A fast, dense, native-feeling **Electron** desktop client for **LiveKit + coturn E2EE Secure Room v2.1**, supporting **dual selectable call engines** (**LiveKit SFU** and **isolated Docker `coturn` TURN/TURNS TLS+DTLS WebRTC Mesh**).

## Highlights (v2.1)
- **Dual Call Engines (Auto-Adapts to Server):** Switch cleanly between **LiveKit SFU** and **TURN / TURNS Mesh** right from the lobby; if the server disables either engine, the client automatically locks out that option and uses the active one.
- **One-time Server URL setup:** Enter your webinar server URL once on first launch; edit anytime inside **Settings** (changing server URL cleanly resets server-scoped pairing/session tokens).
- **Works on desktop-only servers:** Connects directly to `/api/*` via the hardened IPC bridge even when the server sets `WEB_CLIENT_ENABLED=false`.
- **Dual Auth Modes (`both` | `registered` | `guest`):**
  - **Account mode:** Server pairing/verification code → Username & Password → change password anytime in Settings.
  - **Guest / Invite mode:** Join with expiring invite links (`secureroom://` deep links or room passwords).
- **Auto-generated 256-bit E2EE keys** (zero-knowledge IPC bridge blocks E2EE keys from ever leaving the client).
- **Transport Mode Override:** Uses server default/enforced mode (`auto`, `tcp`, `tls`) automatically, with manual override in **Settings** (`Auto Direct UDP`, `TCP Only`, `TLS / DTLS`).
- **Native Screen, Single-Window & Standalone Audio Sharing:**
  - `desktopCapturer` thumbnail picker for entire screens or **single application windows**.
  - Dedicated **Audio** dock button for **standalone desktop audio share** (no video, Windows loopback native) plus combined screen+audio share and remote audio volume slider.
- **Companion E2EE Messenger:** Basic encrypted direct messages (non-extractable **ECDH P-256 + HKDF-SHA256 + AES-256-GCM**) for registered users.
- **Custom frameless titlebar** (`30px`), system tray, global shortcuts (`Ctrl+Shift+M`, `Ctrl+Shift+V`), Push-to-Talk (`Space` when muted), raise hand, reactions, pin speaker, Mute All, and `secureroom://` deep links.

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
#   SecureRoom-2.1.0-x86_64.AppImage
#   SecureRoom-2.1.0-amd64.deb
```

### Build Windows packages (`NSIS` installer & `Portable` `.exe`)
```bash
npm run build:win
# Outputs in desktop/dist/:
#   SecureRoom-2.1.0-x64-Setup.exe
#   SecureRoom-2.1.0-x64-Portable.exe
```

## Automated Releases (GitHub Actions)
Pushing a `v*` tag triggers [.github/workflows/desktop-build.yml](../.github/workflows/desktop-build.yml) to build native Windows and Linux installers and publish them + `SHA256SUMS.txt` directly to the **[GitHub Releases](https://github.com/manx13884/livekit-webinar-e2ee/releases)** page.
