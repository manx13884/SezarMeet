# LiveKit E2EE Secure Room (v2.0)

A lightweight, low-latency, **zero-knowledge end-to-end encrypted (E2EE)** webinar platform built on LiveKit — engineered for **up to 4 concurrent participants** on a shared **2 vCPU / 4 GB RAM** server running alongside **Matrix Synapse**, **coturn**, **Element LiveKit**, and **Nginx** with zero port conflicts.

## Key Features (v2.0)
- **Focused Webinar Platform (Web + Windows/Linux Desktop):** Clean, dense English dark interface with zero bloat.
- **Toggleable Web Client (`WEB_CLIENT_ENABLED=true|false`):** Run browser + desktop together, or set `WEB_CLIENT_ENABLED=false` for **desktop-client-only servers** (blocks browser UI with HTTP `403` while keeping `/api/*` and `/rtc` fully functional).
- **Flexible Authentication Modes (`AUTH_MODE=both|registered|guest`):**
  - **Admin-registered accounts:** First-time connection requires **Server URL → Server Verification/Pairing Code → Username & Password**. Users can change their password anytime (old sessions are immediately revoked).
  - **Guest / Invite links:** Join purely via expiring, usage-limited invite links (`?room=...&invite=...#k=...`) or optional room passwords.
- **Full End-to-End Encryption (`AES-256-GCM`):**
  - **Auto-generated 256-bit keys** client-side (no manual click per meeting).
  - Audio, camera, screen/window share, **standalone desktop audio**, whiteboard, and room chat are encrypted locally via `ExternalE2EEKeyProvider` (`keySize: 256`) and `livekit-client.e2ee.worker.js`.
  - **Zero-knowledge:** Room keys stay strictly in `#k=` fragments (never sent to Nginx or the backend). `/api/token` and the desktop IPC bridge reject any payload containing E2EE key fields (`400 Bad Request`).
  - **Fail-closed & Safety Code:** Compare the SHA-256 Safety Code inside the room to detect MITM substitution.
- **Screen & Desktop Audio Sharing:**
  - Single-window / app share (native `desktopCapturer` thumbnail picker on desktop; browser picker on web).
  - **Standalone Desktop Audio Share** (independent audio track without video, Windows loopback native on desktop / tab-system audio on web) **and** combined screen+audio share, with a remote desktop audio volume slider.
- **Lightweight E2EE Companion Messenger:** Basic direct messages for **registered users**, encrypted client-side with non-extractable **ECDH P-256 + HKDF-SHA256 + AES-256-GCM** (server stores ciphertext only and rejects plaintext `text`/`message` fields).
- **Firewall Bypass & TCP/TLS Encapsulation:**
  - Server configures default/enforced transport mode (`DEFAULT_TRANSPORT_MODE=auto|tcp|tls`, `FORCE_TRANSPORT_MODE=true|false`).
  - Client **Settings** allows manual override (`Auto UDP Direct`, `TCP Only ICE/TCP`, `TCP/TLS Port 443`) to bypass restrictive firewalls with minimal latency overhead (`tcp_nodelay on`, tuned bitrates, `singlePeerConnection`).
- **Essential Webinar Controls:** Raise hand, quick reactions, pin speaker, participants drawer, **Mute All**, room lock, Push-to-Talk (hold `Space` when muted), elapsed session timer, expiring invites, and a lightweight HTML5 Canvas vector whiteboard (pen, shapes, text, laser, eraser, pan/zoom, per-user undo/redo, PNG export, E2EE snapshot sync).
- **Tiny Server Footprint:** 2 containers (`webinar-lk-sfu` capped at `512m` and `webinar-lk-web` capped at `192m`), persistent `webinar_data:/data` volume (`0600` atomic `state.json`).

## Isolated Port Plan

| Service | Port | Notes |
| :--- | :--- | :--- |
| Web UI & API (`webinar-lk-web`) | `127.0.0.1:18440` | Localhost only; exposed via Nginx `443/tcp` |
| LiveKit signaling (`webinar-lk-sfu`) | `127.0.0.1:18880` | Only `/rtc` proxied via Nginx (`/twirp` stays private) |
| ICE/TCP fallback | `18881/tcp` | Open in firewall (used when UDP is blocked) |
| Primary media (**UDP Mux**) | `18882/udp` | Open in firewall (single port, zero overlap with coturn `49152-65535`) |

Avoids Nginx (`80/443`), Synapse (`8008/8448/8090/9000`), coturn (`3478/5349/49152-65535`), Element LiveKit (`7880-7882/50000-60000`), and Linux ephemeral ports (`32768-60999`).

## Quick Deployment

### 1. Generate configs & verify ports are free
```bash
./setup.sh --domain webinar.yourdomain.com
# Desktop-only + registered-users-only example:
./setup.sh --domain webinar.yourdomain.com --auth-mode registered --web-client false
```

### 2. Open firewall ports
```bash
sudo ufw allow 18881/tcp comment "webinar-livekit-tcp"
sudo ufw allow 18882/udp comment "webinar-livekit-udp"
```

### 3. Enable the isolated Nginx vhost & TLS
```bash
sudo cp nginx/livekit-webinar.conf /etc/nginx/sites-available/livekit-webinar.conf
sudo ln -sf /etc/nginx/sites-available/livekit-webinar.conf /etc/nginx/sites-enabled/livekit-webinar.conf
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d webinar.yourdomain.com
```

### 4. Start the stack
```bash
docker compose up -d --build
docker compose ps
```

### 5. Admin CLI (Users, Pairing Code & Invites)
```bash
# Show or rotate the server pairing/verification code
docker exec -it webinar-lk-web node scripts/admin.js show-pairing-code
docker exec -it webinar-lk-web node scripts/admin.js rotate-pairing-code

# Create & manage registered users
docker exec -it webinar-lk-web node scripts/admin.js add-user alice 'StrongPass123!' "Alice" admin
docker exec -it webinar-lk-web node scripts/admin.js list-users
docker exec -it webinar-lk-web node scripts/admin.js reset-password alice 'NewPass456!'

# Create & manage expiring guest invites
docker exec -it webinar-lk-web node scripts/admin.js create-invite team-room guest 24 4
docker exec -it webinar-lk-web node scripts/admin.js list-invites
```

## Optional TURN/TLS (Port 443) for Restrictive Networks
To enable `tls` encapsulation over TCP port `443` (looks like standard TLS/HTTPS traffic), reuse your existing `coturn` with a separate `static-auth-secret` and configure `.env`:
```env
DEFAULT_TRANSPORT_MODE=auto
FORCE_TRANSPORT_MODE=false
TURN_TLS_HOST=turn.yourdomain.com
TURN_TLS_PORT=443
TURN_TLS_SECRET=YOUR_COTURN_STATIC_AUTH_SECRET
```
When set, `/api/token` issues short-lived HMAC-SHA1 `turns:` credentials automatically.

## Desktop Downloads (Windows & Linux)
Ready-to-install Windows (`Setup.exe`, `Portable.exe`) and Linux (`.AppImage`, `.deb`) binaries are built and published automatically on every release tag via GitHub Actions — see the **[Releases](https://github.com/manx13884/livekit-webinar-e2ee/releases)** page and [desktop/README.md](desktop/README.md).

## Manual Setup Guide (Persian)
A complete step-by-step manual setup guide (no automation script) is available in [MANUAL_SETUP_FA.md](MANUAL_SETUP_FA.md).

## Automated Verification
```bash
# Full packet-level E2EE proof against real livekit-server + real Chrome peers
python3 tests/verify-e2ee.py
```
