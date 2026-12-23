# SezarMeet Desktop v2.3 (Windows & Linux)

A fast, dense, native-feeling **Electron** desktop client for **SezarMeet v2.3**, supporting **dual selectable call engines** (**LiveKit SFU** and **isolated Docker `coturn` TURN/TURNS TLS+DTLS WebRTC Mesh**).

## Highlights (v2.3)
- **Dual Call Engines (Auto-Adapts to Server):** Switch cleanly between **LiveKit SFU** and **TURN / TURNS Mesh** right from the lobby; if the server disables either engine, the client automatically locks out that option and uses the active one.
- **One-time Server URL setup:** Enter your webinar server URL once on first launch; edit anytime inside **Settings** (changing server URL cleanly resets server-scoped pairing/session tokens).
- **Works on desktop-only servers:** Connects directly to `/api/*` via the hardened IPC bridge even when the server sets `WEB_CLIENT_ENABLED=false`.
- **Dual Auth Modes (`both` | `registered` | `guest`):**
  - **Account mode:** Server pairing/verification code → Username & Password → change password anytime in Settings.
  - **Guest / Invite mode:** Join with expiring invite links (`sezarmeet://` deep links or room passwords).
- **Auto-generated 256-bit E2EE keys** (zero-knowledge IPC bridge blocks E2EE keys from ever leaving the client).
- **Transport Mode Override:** Uses server default/enforced mode (`auto`, `tcp`, `tls`) automatically, with manual override in **Settings** (`Auto Direct UDP`, `TCP Only`, `TLS / DTLS`).
- **Native Screen, Single-Window & Standalone Audio Sharing:**
  - `desktopCapturer` thumbnail picker for entire screens or **single application windows**.
  - Dedicated **Audio** dock button for **standalone desktop audio share** (no video, Windows loopback native) plus combined screen+audio share and remote audio volume slider.
- **Companion E2EE Messenger:** Basic encrypted direct messages (non-extractable **ECDH P-256 + HKDF-SHA256 + AES-256-GCM**) for registered users.
- **Embedded 2-Player E2EE Chess Table:** Built on `chess.js` (zero external CDNs) with inline Staunton SVGs, 3 board themes (`Slate`, `Wood`, `Emerald`), click/drag moves, legal move hints, promotion picker, clocks (`∞`, `3+2`, `5+0`, `10+0`), captured pieces, SAN history, draw/resign/rematch (swap colors), synthesized Web Audio SFX, and live spectators.
- **Custom frameless titlebar** (`30px`), system tray, global shortcuts (`Ctrl+Shift+M`, `Ctrl+Shift+V`), Push-to-Talk (`Space` when muted), raise hand, reactions, pin speaker, Mute All, and `sezarmeet://` deep links.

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
#   SezarMeet-2.3.0-x86_64.AppImage
#   SezarMeet-2.3.0-amd64.deb
```

### Build Windows packages (`NSIS` installer & `Portable` `.exe`)
```bash
npm run build:win
# Outputs in desktop/dist/:
#   SezarMeet-2.3.0-x64-Setup.exe
#   SezarMeet-2.3.0-x64-Portable.exe
```

## Automated Releases (GitHub Actions)
Pushing a `v*` tag triggers [.github/workflows/desktop-build.yml](../.github/workflows/desktop-build.yml) to build native Windows and Linux installers and publish them + `SHA256SUMS.txt` directly to the **[GitHub Releases](https://github.com/manx13884/SezarMeet/releases)** page.
