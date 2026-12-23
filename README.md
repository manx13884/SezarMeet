# LiveKit + coturn E2EE Secure Room (v2.1)

A lightweight, low-latency, **zero-knowledge end-to-end encrypted (E2EE)** webinar platform featuring **dual selectable call engines**: **LiveKit SFU** and an **isolated Docker `coturn` (TURN / TURNS TLS+DTLS) WebRTC Mesh** — engineered for **up to 4 concurrent participants** on a shared **2 vCPU / 4 GB RAM** server running alongside **Matrix Synapse**, **host coturn**, **Element LiveKit**, and **Nginx** with zero port conflicts.

## Key Features (v2.1)
- **Dual Call Engines (Independently Toggleable on Server):**
  - **Engine 1 — LiveKit SFU (`LIVEKIT_ENABLED=true|false`):** Ultra-low-latency SFU with `AES-256-GCM` encoded-frame E2EE (`ExternalE2EEKeyProvider` + `livekit-client.e2ee.worker.js`).
  - **Engine 2 — Isolated Docker `coturn` (`TURN_ENABLED=true|false`):** Self-contained `coturn/coturn:4.6.3` container on non-default ports (`18900`, `18901` TLS/DTLS, relay `18910–18940`) running **1-to-1 or up to 4-user WebRTC Mesh** with DTLS-SRTP media encryption + `PBKDF2-SHA256 / AES-256-GCM` DataChannel E2EE.
  - Uses **Docker Compose profiles** (`COMPOSE_PROFILES=livekit,turn`) so disabling either engine genuinely **stops its container, frees RAM/CPU, and avoids opening extra ports**. Clients auto-adapt and disable unavailable engines.
- **Focused Webinar Platform (Web + Windows/Linux Desktop):** Clean, dense English dark interface with zero bloat.
- **Toggleable Web Client (`WEB_CLIENT_ENABLED=true|false`):** Run browser + desktop together, or set `WEB_CLIENT_ENABLED=false` for **desktop-client-only servers** (blocks browser UI with HTTP `403` while keeping `/api/*`, `/rtc`, and `/turn-rtc` active).
- **Flexible Authentication Modes (`AUTH_MODE=both|registered|guest`):**
  - **Admin-registered accounts:** First-time connection requires **Server URL → Server Verification/Pairing Code → Username & Password**. Users can change their password anytime (old sessions are immediately revoked).
  - **Guest / Invite links:** Join purely via expiring, usage-limited invite links (`?room=...&invite=...#k=...`) or optional room passwords.
- **Zero-Knowledge E2EE:** Auto-generated 256-bit keys stay strictly in `#k=` fragments (never sent to Nginx or the backend). `/api/token`, `/api/turn/session`, and desktop IPC reject any payload containing E2EE key fields (`400 Bad Request`).
- **Screen & Desktop Audio Sharing:** Single-window / app share + **Standalone Desktop Audio Share** (independent audio track without video) + combined screen+audio share with remote audio volume slider.
- **Lightweight E2EE Companion Messenger:** Basic direct messages for **registered users**, encrypted client-side with non-extractable **ECDH P-256 + HKDF-SHA256 + AES-256-GCM** (server stores ciphertext only).
- **Firewall Bypass & TLS/DTLS Encapsulation:** Server sets default/enforced transport mode (`auto`, `tcp`, `tls`); client **Settings** lets users manually override anytime.
- **Essential Webinar Controls:** Raise hand, quick reactions, pin speaker, participants drawer, **Mute All**, room lock, Push-to-Talk (`Space` when muted), session timer, expiring invites, and HTML5 Canvas vector whiteboard.

## Isolated Port Plan

| Service | Port | Notes |
| :--- | :--- | :--- |
| Web UI, API & `/turn-rtc` WS (`webinar-lk-web`) | `127.0.0.1:18440` | Localhost only; exposed via Nginx `443/tcp` |
| LiveKit signaling (`webinar-lk-sfu`) | `127.0.0.1:18880` | Only `/rtc` proxied via Nginx (`/twirp` stays private) |
| LiveKit ICE/TCP fallback | `18881/tcp` | Open only if `LIVEKIT_ENABLED=true` |
| LiveKit media (**UDP Mux**) | `18882/udp` | Open only if `LIVEKIT_ENABLED=true` |
| Isolated `coturn` STUN/TURN (`webinar-turn`) | `18900/udp+tcp` | Open only if `TURN_ENABLED=true` |
| Isolated `coturn` **TURNS (TLS + DTLS)** | `18901/tcp+udp` | Open only if `TURN_ENABLED=true` & TLS certs mounted |
| Isolated `coturn` relay range | `18910–18940/udp` | Open only if `TURN_ENABLED=true` (31 ports, max 4 users) |

Completely avoids Nginx (`80/443`), Synapse (`8008/8448/8090/9000`), host `coturn` (`3478/5349/49152-65535`), Element LiveKit (`7880-7882/50000-60000`), and Linux ephemeral ports (`32768-60999`).

## Quick Deployment

### 1. Generate configs & verify ports are free
```bash
./setup.sh --domain webinar.yourdomain.com
# Desktop-only + registered-users-only example:
./setup.sh --domain webinar.yourdomain.com --auth-mode registered --web-client false
```

### 2. Mount TLS certificates for isolated `coturn` (optional, enables TURNS TLS/DTLS on `18901`)
```bash
sudo cp /etc/letsencrypt/live/webinar.yourdomain.com/fullchain.pem coturn/certs/fullchain.pem
sudo cp /etc/letsencrypt/live/webinar.yourdomain.com/privkey.pem coturn/certs/privkey.pem
sudo chmod 644 coturn/certs/fullchain.pem coturn/certs/privkey.pem
```

### 3. Open firewall ports (only for the engines you enable)
```bash
# If LiveKit is enabled:
sudo ufw allow 18881/tcp comment "webinar-livekit-tcp"
sudo ufw allow 18882/udp comment "webinar-livekit-udp"

# If isolated Docker coturn is enabled:
sudo ufw allow 18900/tcp comment "webinar-turn-tcp"
sudo ufw allow 18900/udp comment "webinar-turn-udp"
sudo ufw allow 18901/tcp comment "webinar-turns-tls"
sudo ufw allow 18901/udp comment "webinar-turns-dtls"
sudo ufw allow 18910:18940/udp comment "webinar-turn-relay"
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
