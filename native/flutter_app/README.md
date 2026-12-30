# SezarMeet Native Client (Rust Core + Flutter UI)

Native desktop client for **SezarMeet v4.1.0** built with a **Rust core (`native/rust_core/`)** over C ABI FFI and a **Flutter UI (`native/flutter_app/`)** maintaining strict **1:1 visual parity** with the Electron and Web clients.

## Architecture

- **`native/rust_core/`**:
  - Official `livekit` Rust SDK with minimal surgical `key_size` patch (`scripts/prepare-patches.sh`) supporting dynamic **`AES-128-GCM` & `AES-256-GCM`** negotiated from server `/api/config`.
  - LiveKit **`PlatformAudio`** ADM microphone capture/publishing (with AEC/NS/AGC), live mic/speaker switching (including `"default"` reset and immediate Lobby choice application on connect), auto-reconnecting `/events` WebSocket, `409` protocol auto-sync, `calls.ring` active `roomKey` preservation for mid-call `+ Add`, optional room `password` forwarding, and hardened non-secret `prefs.json` persistence.
  - **Real OS Device Enumeration & Hot-Refresh (`media.list_devices`):**
    - **Windows:** `CoInitializeEx(COINIT_MULTITHREADED)` before `PlatformAudio`, pure Win32 `winmm.dll` (`waveIn`/`waveOut`) fallback, Win32 `setupapi.dll` (`GUID_DEVCLASS_CAMERA` + `GUID_DEVCLASS_IMAGE`, skipping scanners/printers/WIA) + DirectShow registry virtual camera scan (OBS, etc.), and case-insensitive deduplication.
    - **Linux:** verbose `pactl list sources`/`sinks` human-readable `Description:` (skipping `.monitor`), ALSA `arecord -l`/`aplay -l` fallback, and V4L2 `/sys/class/video4linux/videoN/name` scan skipping metadata nodes.
  - ECDH P-256 + HKDF-SHA256 + AES-GCM key wrapping matching the JS WebCrypto implementation (verified SAS test vectors).
  - Screen/window enumeration, PipeWire/WASAPI loopback status, and Mirror Shield (`off` / `blur` / `brand`).
  - InkZero `.inkz v3` binary codec, SVG export, and chunked E2EE image transfer.
  - *Honest gaps:* Native camera video capture, screen-share video frame publishing, remote video texture binding, and TURN-mesh audio/video tracks are still in progress; Electron also uniquely provides OS global shortcuts (`Ctrl+Shift+M`/`V`), native desktop notifications, tray context menu, and automatic `sezarmeet://` CLI launch handling. Use the **Electron client** for full production video/screen-share meetings today.
- **`native/flutter_app/`**:
  - True frameless desktop window (`sezarmeet/window` native channel on Windows `WM_NCCALCSIZE` and Linux GTK) with working drag, double-click maximize/restore, resize borders, and minimize-to-tray.
  - Persistent off-UI Rust FFI worker isolate, 100% custom-styled Dark/Light/System controls (no native OS dropdown/dialog chrome), bundled `Vazirmatn` font, and exact SVG icon contract (`native/contracts/icons/`).
  - 3-section Lobby Hub (`DIRECT CALL`, `GROUP CALL`, `GROUP WEBINAR ROOMS`) with balanced left-column Quick Controls (`AUDIO & STREAM DEFAULTS` + `SESSION & SECURITY`), live `X mic · Y cam · Z spk` chip + `Refresh devices` button, `(unavailable)` badge for unplugged saved device IDs, clickable signed-in avatar photo menu (`Upload photo` / `Remove photo`, fixed `mime` key), Guest `Paste Invite` URL/deep-link parser (`room`/`invite`/`#k=`) + `Invite loaded`/`Clear` badge + `Room password` + collapsible `Advanced E2EE key`, crisp non-clipped group avatars, 10-peer room grid, mid-call `+ Add` teammate ring modal, Push-to-Talk (`Space`, suppressed in Whiteboard & text inputs), dock device carets with tooltips & auto-refresh, Chess active dot indicator, 3-tab `Settings` (with live `Refresh devices`), `Admin` modal (`User` / `Host` / `Admin` + Copy Setup Code), masked `#k=` Invite modal, two-step Screen Picker, Mirror Shield veil, Room Chat (RTL/LTR + Markdown + Reactions), Companion DMs, 2-Player Chess (3 themes + coordinates), 6 Analog Wall Clocks, and completed zero-rebuild dual-layer InkZero Whiteboard (Windows `stylus_history` coalescing, shapes + dashed, auto-fading laser, jitter-free pan/zoom, select/drag/delete, draggable/deletable sticky notes, per-page undo/redo/delete, color & smoothing popover, full `wb:*` peer sync, and real 3x PNG & `.inkz v3` disk export).
  - Verified by **48/48 Flutter unit, widget, and live E2E tests** (including `test/full_e2e_flutter_test.dart` covering window chrome, balanced Lobby, Guest invite/password flow, real `media.list_devices` & hot-refresh, `(unavailable)` device badge, `+ Add` active `roomKey` reuse, Push-to-Talk `Space`, live `Rust FFI ↔ Node` auth/admin/prefs/calls/RBAC, `RoomScreen`, and full InkZero whiteboard workflows).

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
