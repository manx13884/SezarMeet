# SezarMeet Native Client (Rust Core + Flutter UI)

Native desktop client for **SezarMeet v4.1.0** built with a **Rust core (`native/rust_core/`)** over C ABI FFI and a **Flutter UI (`native/flutter_app/`)** maintaining strict **1:1 visual parity** with the Electron and Web clients.

## Architecture

- **`native/rust_core/`**:
  - Official `livekit` Rust SDK with minimal surgical `key_size` patch (`scripts/prepare-patches.sh`) supporting dynamic **`AES-128-GCM` & `AES-256-GCM`** negotiated from server `/api/config`.
  - LiveKit **`PlatformAudio`** ADM microphone capture/publishing (with AEC/NS/AGC), live mic/speaker switching, auto-reconnecting `/events` WebSocket, `409` protocol auto-sync, and non-secret `prefs.json` persistence.
  - ECDH P-256 + HKDF-SHA256 + AES-GCM key wrapping matching the JS WebCrypto implementation (verified SAS test vectors).
  - Screen/window enumeration, PipeWire/WASAPI loopback status, and Mirror Shield (`off` / `blur` / `brand`).
  - InkZero `.inkz v3` binary codec, SVG export, and chunked E2EE image transfer.
  - *Note:* Native camera video capture, screen-share video frame publishing, remote video texture binding, and TURN-mesh audio/video tracks are still in progress; use the **Electron client** for full production video/screen-share meetings today.
- **`native/flutter_app/`**:
  - True frameless desktop window (`sezarmeet/window` native channel on Windows `WM_NCCALCSIZE` and Linux GTK) with working drag, double-click maximize/restore, resize borders, and minimize-to-tray.
  - Persistent off-UI Rust FFI worker isolate, 100% custom-styled Dark/Light/System controls (no native OS dropdown/dialog chrome), bundled `Vazirmatn` font, and exact SVG icon contract (`native/contracts/icons/`).
  - 3-section Lobby Hub (`DIRECT CALL`, `GROUP CALL`, `GROUP WEBINAR ROOMS`), real device dropdowns, 10-peer room grid, 3-tab `Settings`, `Admin` modal (`User` / `Host` / `Admin` + Copy Setup Code), masked `#k=` Invite modal, two-step Screen Picker, Mirror Shield veil, Room Chat (RTL/LTR + Markdown + Reactions), Companion DMs, 2-Player Chess (3 themes + coordinates), 6 Analog Wall Clocks, and zero-rebuild dual-layer InkZero Whiteboard (`Transform.scale` Zoom + Close).

## Build & Test

### 1. Rust Core
```bash
cd ../rust_core
cp Cargo.toml /tmp/Cargo.orig.toml
sed '/^\[patch\.crates-io\]/,$d' /tmp/Cargo.orig.toml > Cargo.toml
cargo fetch
cp /tmp/Cargo.orig.toml Cargo.toml
./scripts/prepare-patches.sh
cargo test --lib
cargo build --release --lib
```

### 2. Flutter App
```bash
cd ../flutter_app
flutter pub get
flutter analyze
flutter test
flutter build linux --release   # or: flutter build windows --release
```

## Automated Releases (GitHub Actions)
Pushing a `v*` tag triggers [`.github/workflows/native-build.yml`](../../.github/workflows/native-build.yml) to build and test both platforms and attach:
- `SezarMeet-native-<version>-x64-Setup.exe` (Windows Inno Setup installer + `sezarmeet://` protocol)
- `SezarMeet-native-windows-x64.zip` (Windows portable)
- `SezarMeet-native-<version>-amd64.deb` (Debian/Ubuntu installer)
- `SezarMeet-native-<version>-x86_64.AppImage` (Linux portable single-file)
- `SezarMeet-native-linux-x86_64.tar.gz` (Linux portable tarball)
- `SHA256SUMS-native.txt`

directly to the matching **[GitHub Release](https://github.com/manx13884/SezarMeet/releases)**.
