<div align="center">

# 🔒 SezarMeet — E2EE Webinar Platform (v4.1)

**Lightweight, ultra-low-latency, zero-knowledge End-to-End Encrypted webinar platform for Web, Electron Desktop & Native Rust + Flutter (Windows & Linux)**  
Powered by **LiveKit SFU** + an **isolated Docker `coturn` (TURN / TURNS TLS) WebRTC Mesh** + optional **1:1 P2P** — built to run smoothly on a **2 vCPU / 4 GB RAM** VPS alongside Matrix Synapse, coturn, Element LiveKit, and Nginx with **zero conflicts**.

<p>
  <a href="README.md"><strong>🇬🇧 English</strong></a> •
  <a href="README.fa.md"><strong>🇮🇷 فارسی (Persian)</strong></a> •
  <a href="MANUAL_SETUP_FA.md"><strong>📖 راهنمای کامل دستی (فارسی)</strong></a> •
  <a href="native/flutter_app/README.md"><strong>🦀 Native (Rust + Flutter)</strong></a>
</p>

<p>
  <a href="https://github.com/manx13884/SezarMeet/releases/latest">
    <img src="https://img.shields.io/badge/Download-v4.1.0_Installers-14b8a6?style=for-the-badge&logo=github" alt="Download v4.1.0" />
  </a>
  <img src="https://img.shields.io/badge/E2EE-AES--128_%2F_256--GCM-0d9488?style=for-the-badge" alt="AES-128/256-GCM" />
  <img src="https://img.shields.io/badge/Max_Users-10_Concurrent-334155?style=for-the-badge" alt="Max 10 Users" />
  <img src="https://img.shields.io/badge/Clients-Web_%7C_Electron_%7C_Rust%2BFlutter-2496ed?style=for-the-badge" alt="Clients" />
  <img src="https://img.shields.io/badge/Desktop-Windows_%7C_Linux-475569?style=for-the-badge" alt="Windows and Linux" />
</p>

</div>

---

## ✨ Table of Contents
1. [🎯 What Is SezarMeet?](#-what-is-sezarmeet)
2. [🏗️ Architecture & Traffic Flow](#️-architecture--traffic-flow)
3. [🛡️ Security & End-to-End Encryption (E2EE)](#️-security--end-to-end-encryption-e2ee)
4. [🔌 Completely Isolated Port Plan](#-completely-isolated-port-plan)
5. [⚙️ Key Features (v4.1)](#️-key-features-v41)
6. [🚀 Zero-to-Hero Deployment Guide](#-zero-to-hero-deployment-guide)
7. [🔄 Dual-Engine Toggles (LiveKit / TURN / Web Client)](#-dual-engine-toggles-livekit--turn--web-client)
8. [🌐 Transport Modes Explained (Auto / UDP / TCP / TURNS TLS)](#-transport-modes-explained-auto--udp--tcp--turns-tls)
9. [👤 Admin Setup Wizard & CLI (Users, Setup Code & Invites)](#-admin-setup-wizard--cli-users-setup-code--invites)
10. [💻 Desktop Apps (Electron & Native Rust+Flutter)](#-desktop-apps-electron--native-rustflutter)
11. [🧪 Automated E2EE Verification](#-automated-e2ee-verification)
12. [🧰 Maintenance, Backup & Troubleshooting](#-maintenance-backup--troubleshooting)
13. [🧹 Clean Uninstall](#-clean-uninstall)

---

## 🎯 What Is SezarMeet?

**SezarMeet** is a minimal, zero-bloat private webinar workspace designed for small teams (**up to 10 concurrent participants**), with **1:1 visual parity** across its **Web**, **Electron Desktop**, and **Native Rust + Flutter** clients.

Instead of heavy suites like BigBlueButton, the backend ships as **3 lightweight Docker containers** (2 of which can be toggled off independently to save RAM and ports):

- **🧠 `webinar-lk-web`** — Node.js 22 API, hot-reloading user/room store, graphical Admin backend, `/events` presence & call-ringing WebSocket, `/turn-rtc` signaling, avatars (`≤4 MB`), and optional browser client (`192 MB` RAM limit).
- **⚡ `webinar-lk-sfu`** — LiveKit SFU for ultra-low-latency calls with encoded-frame **`AES-128-GCM` / `AES-256-GCM`** E2EE (`512 MB` RAM limit).
- **🔁 `webinar-turn`** — Isolated `coturn` container on non-default ports with **TLS** support for fallback relaying and standalone TURN/TURNS Mesh calls up to 3 peers (auto-escalates to LiveKit SFU at 4+ peers; `384 MB` RAM limit).

---

## 🏗️ Architecture & Traffic Flow

Only **HTTP/HTTPS and WebSocket signaling** go through Nginx on port `443`. Real-time media connects **directly** to the isolated ports so latency stays as low as possible and UDP works natively.

```mermaid
flowchart LR
    C["💻 Web / Windows / Linux Client\n(Auto ECDH Key Wrapping + AES-256-GCM)"]

    subgraph VPS["🖥️ Shared VPS (2 vCPU / 4 GB RAM)"]
        N["🌐 Nginx (Port 443)\nIsolated vhost"]
        W["🧠 webinar-lk-web\n127.0.0.1:18440"]
        LK["⚡ webinar-lk-sfu\n127.0.0.1:18880"]
        T["🔁 webinar-turn (coturn)\n18900 / 18901 TLS"]
        EX["🟣 Existing Services\nSynapse • Host coturn • Element\n(100% untouched)"]
    end

    C -- "HTTPS / API & Web UI" --> N
    C -- "WSS /events (Presence & Ringing)" --> N
    C -- "WSS /rtc (LiveKit Signaling)" --> N
    C -- "WSS /turn-rtc (TURN Mesh Signaling)" --> N
    N -- "/" --> W
    N -- "/events" --> W
    N -- "/turn-rtc" --> W
    N -- "/rtc (/twirp stays private)" --> LK
    C <-- "UDP 18882 / TCP 18881\n(LiveKit Media)" --> LK
    C <-- "TURN 18900 / TURNS 18901\nRelay 18910–18999/udp" --> T
```

---

## 🛡️ Security & End-to-End Encryption (E2EE)

| Layer | LiveKit SFU Engine | TURN / TURNS Mesh Engine |
| :--- | :--- | :--- |
| **Audio / Video / Screen Share** | `AES-256-GCM` encoded-frame E2EE (`livekit-client.e2ee.worker.js`) | Peer-to-peer **DTLS-SRTP** (`coturn` relays opaque ciphertext only) |
| **Room Chat, Whiteboard, Chess, Hands & Reactions** | `AES-256-GCM` inside LiveKit encrypted data channel | **PBKDF2-SHA256 (100k) + AES-256-GCM** encrypted WebRTC DataChannel |
| **Automatic Room Key Exchange (1:1 & Groups)** | Non-extractable **ECDH P-256 + HKDF-SHA256 + AES-256-GCM** key wrapping | Non-extractable **ECDH P-256 + HKDF-SHA256 + AES-256-GCM** key wrapping |
| **Companion Direct Messages (registered users)** | Non-extractable **ECDH P-256 + HKDF-SHA256 + AES-256-GCM** | Non-extractable **ECDH P-256 + HKDF-SHA256 + AES-256-GCM** |
| **Server Knowledge of Room Keys** | **ZERO** (`#k=` fragment & wrapped envelopes only; API rejects plaintext key fields with `400`) | **ZERO** (`#k=` fragment & wrapped envelopes only; API rejects plaintext key fields with `400`) |
| **MITM Verification** | SHA-256 **Safety Code** displayed in room | SHA-256 **Safety Code** displayed in room |
| **Fail-Closed Behavior** | Browsers without Encoded Transform cannot join; wrong-key peers are rejected | Wrong-key peers cannot decrypt data and trigger mismatch alerts |

**Hardened Server & Desktop Defaults:**
- Strict `Content-Security-Policy`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `COOP`/`CORP: same-origin`, `Cache-Control: no-store` on `/api/*`.
- Zero external CDN dependencies — all vendor scripts are bundled locally.
- Electron desktop client runs on a privileged `app://sezarmeet` scheme (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`) with a **zero-knowledge IPC bridge** (no CORS changes needed on your server).

---

## 🔌 Completely Isolated Port Plan

| Service | Port / Range | Protocol | Exposed? |
| :--- | :--- | :--- | :--- |
| Web UI, API, `/events` & `/turn-rtc` (`webinar-lk-web`) | `127.0.0.1:18440` | TCP | Localhost only (via Nginx `443`) |
| LiveKit signaling (`webinar-lk-sfu`) | `127.0.0.1:18880` | TCP | Localhost only (only `/rtc` via Nginx; `/twirp` private) |
| LiveKit ICE/TCP fallback | `18881` | TCP | Firewall (only if `LIVEKIT_ENABLED=true`) |
| LiveKit primary media (**UDP Mux**) | `18882` | UDP | Firewall (only if `LIVEKIT_ENABLED=true`) |
| Isolated `coturn` STUN/TURN (`webinar-turn`) | `18900` | UDP + TCP | Firewall (only if `TURN_ENABLED=true`) |
| Isolated `coturn` **TURNS (TLS)** | `18901` | TCP (+ UDP) | Firewall (only if `TURN_ENABLED=true` & certs mounted) |
| Isolated `coturn` relay range | `18910–18999` | UDP | Firewall (90 ports, only if `TURN_ENABLED=true`) |

✅ **Zero overlap with:** Nginx (`80/443`), Matrix Synapse (`8008/8448/8090/9000`), host `coturn` (`3478/5349/49152–65535`), Element LiveKit (`7880–7882/50000–60000`), and Linux ephemeral ports (`32768–60999`).

---

## ⚙️ Key Features (v4.1)

- 🗂️ **3-Section Hub (Max 10 Peers):** `1) CONTACTS / DIRECT CALL`, `2) GROUP CALL` (reusable ring profiles), and `3) GROUP WEBINAR ROOMS` (persistent joinable rooms) with creator-only RBAC member editing and optional `P2P 1:1`.
- 🦀 **Two Desktop Clients — 1:1 Visual Parity:** Choose between **Electron Desktop** (`desktop/`) and **Native Rust + Flutter** (`native/flutter_app/`) — identical layouts, themes, icons, and protocols connected to the exact same backend, with real OS mic/cam/speaker enumeration & hot-refresh (Windows `winmm`/`setupapi`/DirectShow & Linux `pactl`/ALSA/V4L2), guest invite/password flow, mid-call `+ Add`, and Push-to-Talk (`Space`). *(See [`native/flutter_app/README.md`](native/flutter_app/README.md) for current native video/screen-share status.)*
- 🔐 **Dynamic E2EE (`AES-128-GCM` / `AES-256-GCM`) & Auto Key Wrapping:** Server-configurable cipher synced across Web, Electron, and Rust + Flutter; automatic ECDH P-256 + HKDF-SHA256 + AES-GCM room key exchange with zero manual passphrases.
- 🚀 **First-Run Admin Setup Wizard & Hot Reload:** Create the first Admin graphically inside the client; `state.json` hot-reloads CLI edits with zero restarts; Admins manage users (`User` / `Host` / `Admin`), reset passwords, and copy/rotate the setup code.
- 🎨 **InkZero Whiteboard (`.inkz v3`):** Zero-rebuild dual-layer canvas, 3 pen slots, shapes + dashed, highlighter, auto-fading laser, jitter-free pan/zoom, select/drag/delete, color/smoothing/eraser popover, Windows coalesced stylus hook, FA/EN physical keybindings, multi-page per-page undo/redo/delete, full `wb:*` peer sync, draggable sticky notes, peer cursors, custom Clear confirmation, and real high-DPI 3x PNG & `.inkz v3` disk export.
- 🕰️ **6 Analog Wall Clocks & 2-Player E2EE Chess:** Draggable/resizable real-time clocks (`Vintage`, `Bronze`, `Quartz`, `School`, `Yin-Yang`, `Oak`) with `SWP`/`TCK`/`S`/`×` controls; Chess (`Slate`, `Wood`, `Emerald`) with high-contrast `1–8` / `a–h` coordinates.
- 🖥️ **Screen Share, Mirror Shield & RTL Chat:** Two-step Screen Picker (`720p·15fps` / `1080p·30fps` / `1440p·60fps`), Mirror Shield (`Off` / `Blur` / `SezarMeet`) with `Stop Sharing` buttons, `Vazirmatn` RTL/LTR Room Chat with Markdown & SFX reactions, and Companion E2EE DMs.
- 🔁 **Dual Call Engines with Auto-Escalation:** Switch between **LiveKit SFU** and **TURN/TURNS Mesh** (auto-escalates from TURN Mesh to LiveKit SFU at 4+ peers); strict bidirectional ICE/TCP filtering; automatic `409 engineConflict` sync; `Switch Protocol` banner button.

---

## 🚀 Zero-to-Hero Deployment Guide

### Prerequisites
- Ubuntu / Debian VPS (2 vCPU / 4 GB RAM recommended)
- Docker & Docker Compose v2 (`docker compose version`)
- Existing Nginx + a DNS **A record** pointing to your server (e.g. `webinar.yourdomain.com`)

### Step 1 — Clone the Repository
```bash
sudo git clone https://github.com/manx13884/SezarMeet.git /opt/livekit-webinar
cd /opt/livekit-webinar
```

### Step 2 — Generate Configs & Check Port Conflicts
```bash
chmod +x setup.sh coturn/entrypoint.sh

# Standard setup (Web + Desktop, Both Engines, Dual Auth):
./setup.sh --domain webinar.yourdomain.com

# Example: Desktop-only + Registered accounts only + explicit public IP:
./setup.sh --domain webinar.yourdomain.com \
  --node-ip YOUR_SERVER_IP \
  --auth-mode registered \
  --web-client false
```
> `setup.sh` verifies that ports `18440`, `18880`, `18881`, and `18882` are completely free before writing any files, and auto-generates strong random API/TURN secrets and room passwords.

### Step 3 — Mount TLS Certificates for Isolated `coturn` (Enables TLS + DTLS on `18901`)
```bash
sudo cp /etc/letsencrypt/live/webinar.yourdomain.com/fullchain.pem coturn/certs/fullchain.pem
sudo cp /etc/letsencrypt/live/webinar.yourdomain.com/privkey.pem coturn/certs/privkey.pem
sudo chmod 644 coturn/certs/fullchain.pem coturn/certs/privkey.pem
```
*(If omitted, `coturn` gracefully starts on port `18900` without TLS/DTLS.)*

### Step 4 — Open Firewall Ports (Only for Enabled Engines)
```bash
# If LIVEKIT_ENABLED=true:
sudo ufw allow 18881/tcp comment "webinar-livekit-tcp"
sudo ufw allow 18882/udp comment "webinar-livekit-udp"

# If TURN_ENABLED=true:
sudo ufw allow 18900/tcp comment "webinar-turn-tcp"
sudo ufw allow 18900/udp comment "webinar-turn-udp"
sudo ufw allow 18901/tcp comment "webinar-turns-tls"
sudo ufw allow 18910:18999/udp comment "webinar-turn-relay"
```
*(Also open the same ports in your VPS cloud firewall / security group if you use one.)*

### Step 5 — Install the Isolated Nginx Virtual Host & SSL
```bash
sudo cp nginx/livekit-webinar.conf /etc/nginx/sites-available/livekit-webinar.conf
sudo ln -sf /etc/nginx/sites-available/livekit-webinar.conf /etc/nginx/sites-enabled/livekit-webinar.conf
sudo nginx -t && sudo systemctl reload nginx

# Option A: Certbot (automatic Let's Encrypt)
sudo certbot --nginx -d webinar.yourdomain.com

# Option B: Manual SSL cert? Add ssl_certificate / ssl_certificate_key in a 443 server block.
```
After HTTPS is active, uncomment `add_header Strict-Transport-Security ...` inside `/etc/nginx/sites-available/livekit-webinar.conf` and reload Nginx.

> **Upgrading from v2.x?** Be sure to add the new `location /events` WebSocket block from `nginx/livekit-webinar.conf.tpl` to `/etc/nginx/sites-available/livekit-webinar.conf` and reload Nginx so real-time presence and 1:1 call ringing work over port `443`.

### Step 6 — Start the Stack
```bash
docker compose up -d --build
docker compose ps
docker stats --no-stream
```

### Step 7 — Verify Everything Is Healthy
```bash
curl -sf https://webinar.yourdomain.com/api/health
sudo ss -tulnp | grep -E ':(18440|18880|18881|18882|18900|18901)\b'
```

---

## 🔄 Dual-Engine Toggles (LiveKit / TURN / Web Client)

Edit `.env`, then apply with `docker compose up -d --build --remove-orphans`:

| Scenario | `.env` Settings |
| :--- | :--- |
| **Both engines enabled** (default) | `COMPOSE_PROFILES=livekit,turn` · `LIVEKIT_ENABLED=true` · `TURN_ENABLED=true` · `DEFAULT_CALL_ENGINE=livekit` |
| **LiveKit SFU only** (stops `coturn`) | `COMPOSE_PROFILES=livekit` · `LIVEKIT_ENABLED=true` · `TURN_ENABLED=false` |
| **TURN/TURNS Mesh only** (stops LiveKit) | `COMPOSE_PROFILES=turn` · `LIVEKIT_ENABLED=false` · `TURN_ENABLED=true` · `DEFAULT_CALL_ENGINE=turn` |
| **Desktop-client-only server** | `WEB_CLIENT_ENABLED=false` |

Both web and desktop clients read `/api/config` automatically and **disable** whichever engine is turned off on the server. When joining an active room started on the other engine, clients auto-switch cleanly.

---

## 🌐 Transport Modes Explained (`auto` / `tcp` / `tls`)

| Mode | Protocol & Ports | Best For | Trade-off |
| :--- | :--- | :--- | :--- |
| **`auto`** *(default)* | UDP Direct (`18882`) first (no TCP/TLS relay injected), single lean stream | Normal networks | **Lowest latency** |
| **`tcp`** | Strict bidirectional **ICE/TCP** (`18881`, blocks both local & remote UDP candidates to prevent `prflx` bypass) | Networks blocking UDP | Slight head-of-line delay |
| **`tls`** | Encapsulated in **TLS over TCP** (`18901` or external `443`) | Restrictive firewalls | Looks like encrypted TLS traffic; minor relay overhead |

- Configure defaults on the server via `DEFAULT_TRANSPORT_MODE=auto|tcp|tls` and `FORCE_TRANSPORT_MODE=true|false`.
- Users can still manually select their mode inside **Settings → Connection / Transport mode** (unless `FORCE_TRANSPORT_MODE=true` is enforced by the server).

> **Honest note on DTLS vs TCP/TLS:** Chromium/Electron browsers ignore `turns:...?transport=udp` (DTLS) and silently connect over `turns:...?transport=tcp` (**TCP/TLS**). SezarMeet v3.0 removes duplicate `?transport=udp` URLs so `coturn` allocations are cut in half (`≤12` vs `24` for a 4-peer mesh) and labels the mode truthfully. For traffic to look indistinguishable from regular HTTPS on port `443`, configure an external/shared `coturn` listener on TCP `443` via `TURN_TLS_HOST`, `TURN_TLS_PORT=443`, and `TURN_TLS_SECRET`.

---

## 👤 Admin Setup Wizard & CLI (Users, Setup Code & Invites)

**Recommended (v3.0 Graphical Setup — zero CLI needed):**
1. Open the SezarMeet web or desktop client pointing at your fresh server (`0` users).
2. Enter the **Server Verification Code** once (run `show-pairing-code` below if you didn't save it from `setup.sh`) and create the **first Admin account**.
3. Click **`Users`** inside the lobby to graphically create, reset passwords, delete users, and rotate the setup code. Regular teammates sign in with **`username` + `password` only**!

**Optional CLI Backup** *(changes hot-reload automatically — **zero container restart needed!**)*:
```bash
# View or rotate the one-time server verification/setup code
docker exec -it webinar-lk-web node scripts/admin.js show-pairing-code
docker exec -it webinar-lk-web node scripts/admin.js rotate-pairing-code

# Create & manage registered users
# Syntax: add-user <username> <password> [admin|host|user] [displayName]
docker exec -it webinar-lk-web node scripts/admin.js add-user alice 'StrongPass123!' admin "Alice"
docker exec -it webinar-lk-web node scripts/admin.js add-user bob 'StrongPass456!' user "Bob"
docker exec -it webinar-lk-web node scripts/admin.js list-users
docker exec -it webinar-lk-web node scripts/admin.js reset-password bob 'NewPass789!'
docker exec -it webinar-lk-web node scripts/admin.js delete-user bob

# Create, list & revoke expiring guest invite links
# Syntax: create-invite <room> [ttlHours=24] [maxUses=4] [guest|host]
docker exec -it webinar-lk-web node scripts/admin.js create-invite team-room 24 4 guest
docker exec -it webinar-lk-web node scripts/admin.js list-invites
docker exec -it webinar-lk-web node scripts/admin.js revoke-invite <INVITE_ID>
```

---

## 💻 Desktop Apps (Electron & Native Rust+Flutter)

Prebuilt, checksum-verified installers for **both clients** are automatically built on GitHub Actions and attached to **[GitHub Releases](https://github.com/manx13884/SezarMeet/releases/latest)**:

| Client | Platform | File | Notes |
| :--- | :--- | :--- | :--- |
| **Electron** | 🪟 Windows (Installer) | `SezarMeet-4.1.0-x64-Setup.exe` | NSIS installer with shortcuts |
| **Electron** | 🪟 Windows (Portable) | `SezarMeet-4.1.0-x64-Portable.exe` | Standalone `.exe`, no install |
| **Electron** | 🐧 Linux (AppImage) | `SezarMeet-4.1.0-x86_64.AppImage` | `chmod +x` and run |
| **Electron** | 🐧 Linux (Debian/Ubuntu) | `SezarMeet-4.1.0-amd64.deb` | `sudo apt install ./SezarMeet-4.1.0-amd64.deb` |
| **Native (Rust+Flutter)** | 🪟 Windows (Installer) | `SezarMeet-native-4.1.0-x64-Setup.exe` | Inno Setup installer + `sezarmeet://` handler |
| **Native (Rust+Flutter)** | 🪟 Windows (Portable) | `SezarMeet-native-windows-x64.zip` | Extract & run `sezarmeet_app.exe` |
| **Native (Rust+Flutter)** | 🐧 Linux (AppImage) | `SezarMeet-native-4.1.0-x86_64.AppImage` | `chmod +x` and run |
| **Native (Rust+Flutter)** | 🐧 Linux (Debian/Ubuntu) | `SezarMeet-native-4.1.0-amd64.deb` | `sudo apt install ./SezarMeet-native-4.1.0-amd64.deb` |
| **Native (Rust+Flutter)** | 🐧 Linux (Tarball) | `SezarMeet-native-linux-x86_64.tar.gz` | Extract & run `./sezarmeet_app` |
| **Verification** | 🔍 Checksums | `SHA256SUMS.txt` / `SHA256SUMS-native.txt` | Verify download integrity |

**Desktop Features & Shortcuts:**
- Enter your **Server URL once** (editable anytime in **Settings → General**)
- Custom `30px` frameless titlebar, System Tray & native incoming call notifications
- Global shortcuts: `Ctrl+Shift+M` (Mute/Unmute), `Ctrl+Shift+V` (Camera On/Off)
- Push-to-Talk: Hold `Space` while muted
- Deep links: `sezarmeet://join?server=https://...&room=...#k=...`
- Native Rust+Flutter client now includes live camera/screen-share capture, binary RGBA video rendering (`LiveKit` & `TURN/P2P`), real `get_stats()`, Linux `parec` desktop audio loopback, system tray + menu, notifications, and `sezarmeet://` CLI launch handling *(honest caveats: Windows WASAPI loopback PCM publishing and Linux unfocused global shortcuts are not yet wired; Linux camera capture uses `ffmpeg`)*.
- Build from source: [desktop/README.md](desktop/README.md) · [native/flutter_app/README.md](native/flutter_app/README.md)

---

## 🧪 Automated E2EE Verification

Run the included packet-level proof against real `livekit/livekit-server:v1.13.4` + real Google Chrome peers:

```bash
python3 tests/verify-e2ee.py
```

It proves:
- Zero plaintext chat or whiteboard markers exist in raw outgoing/incoming WebRTC DataChannel bytes.
- `/api/token` explicitly rejects any `e2eeKey` payload (`400 Bad Request`).
- Authorized peer **Bob** decrypts chat, whiteboard ink, and VP8 video frames with `0` errors.
- Unauthorized peer **Eve** (wrong key) decodes `0` frames, `0` ink pixels, receives no chat, and triggers mismatch alerts symmetrically.

---

## 🧰 Maintenance, Backup & Troubleshooting

### Update Containers
```bash
cd /opt/livekit-webinar
git pull
docker compose pull livekit coturn
docker compose up -d --build --remove-orphans
```

### Backup Config & State
```bash
tar -czf ~/webinar-backup-$(date +%F).tar.gz \
  /opt/livekit-webinar/.env \
  /opt/livekit-webinar/livekit/livekit.yaml \
  /etc/nginx/sites-available/livekit-webinar.conf
chmod 600 ~/webinar-backup-*.tar.gz
```
*(Persistent user/invite/room/ciphertext data lives in Docker volume `webinar-livekit_webinar_data`.)*

### Quick Troubleshooting
| Symptom | Likely Cause | Fix |
| :--- | :--- | :--- |
| `could not resolve external IP` | Outbound STUN blocked on VPS | Set `use_external_ip: false` + `node_ip: YOUR_IP` in `livekit/livekit.yaml` |
| `502 Bad Gateway` | Container stopped or wrong port | Check `docker compose ps` & `docker compose logs` |
| Incoming calls don't ring / no online dots | Missing `/events` block in Nginx | Add `location /events` from `nginx/livekit-webinar.conf.tpl` and reload Nginx |
| `TCP Direct` instead of `UDP Direct` | Port `18882/udp` blocked | Allow `18882/udp` in `ufw` & VPS cloud firewall |
| `coturn` runs without TLS | Missing certs in `coturn/certs/` | Copy `fullchain.pem` & `privkey.pem`, `chmod 644`, restart `coturn` |
| `403 Web client is disabled` in browser | `WEB_CLIENT_ENABLED=false` | Intended desktop-only mode — use Windows/Linux app or set `true` |
| `E2EE key mismatch` banner | Peer used a different `#k=` key | Rejoin using the exact same invite link & compare Safety Code |

---

## 🧹 Clean Uninstall

Removes only this stack without touching Matrix Synapse, host `coturn`, or Element LiveKit:

```bash
cd /opt/livekit-webinar
docker compose --profile livekit --profile turn down -v --rmi local
sudo rm -f /etc/nginx/sites-enabled/livekit-webinar.conf /etc/nginx/sites-available/livekit-webinar.conf
sudo nginx -t && sudo systemctl reload nginx
sudo ufw delete allow 18881/tcp
sudo ufw delete allow 18882/udp
sudo ufw delete allow 18900/tcp
sudo ufw delete allow 18900/udp
sudo ufw delete allow 18901/tcp
sudo ufw delete allow 18901/udp
sudo ufw delete allow 18910:18999/udp
```

---

<div align="center">
  <sub>Made for small teams who care about low latency, simplicity, and real end-to-end privacy.</sub>
</div>
