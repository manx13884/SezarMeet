# LiveKit E2EE Secure Room

A lightweight, low-latency, **zero-knowledge end-to-end encrypted (E2EE)** webinar/meeting workspace built on LiveKit. Engineered for **up to 4 concurrent participants** on a shared **2 vCPU / 4 GB RAM** server running alongside **Matrix Synapse**, **coturn**, **Element LiveKit**, and **Nginx** with zero port conflicts.

## Features
- **Full E2EE (AES-256-GCM):** Audio, camera, screen share, whiteboard drawings, and chat messages are encrypted client-side via `ExternalE2EEKeyProvider` (`keySize: 256`) and LiveKit's official WebRTC Encoded Transform worker (`livekit-client.e2ee.worker.js`).
- **Zero-knowledge key handling:** The E2EE key stays strictly inside the URL `#k=...` fragment (never transmitted to Nginx or the backend). The backend explicitly rejects requests attempting to send E2EE key fields (`400 Bad Request`).
- **Fail-closed & Safety Code:** Browsers without WebRTC Encoded Transform support cannot join. Participants can compare a SHA-256 Safety Code inside the room to rule out MITM substitution.
- **Dense, zero-bloat UI:** English LTR dark studio interface with compact controls, local-only vendor assets (zero external CDN dependency), live `RTT / UDP Direct` diagnostics, host controls (`lock`, `mute`, `kick`), E2EE chat, and a lightweight HTML5 Canvas vector whiteboard (pen, laser pointer, shapes, text, eraser, pan/zoom, per-user undo/redo, local PNG export, E2EE snapshot sync).
- **Hardened HTTP headers:** Strict CSP, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `COOP`/`CORP: same-origin`, `Cache-Control: no-store` on `/api/*`.
- **Tiny footprint:** Only 2 containers (`webinar-lk-sfu` capped at `512m` and `webinar-lk-web` capped at `192m`, ~38 MiB idle total).

## Isolated Port Plan

| Service | Port | Notes |
| :--- | :--- | :--- |
| Web UI & token API (`webinar-lk-web`) | `127.0.0.1:18440` | Localhost only; exposed via Nginx `443/tcp` |
| LiveKit signaling (`webinar-lk-sfu`) | `127.0.0.1:18880` | Only `/rtc` proxied via Nginx (`/twirp` stays private) |
| ICE/TCP fallback | `18881/tcp` | Open in firewall (used only if UDP is blocked) |
| Primary media (**UDP Mux**) | `18882/udp` | Open in firewall (single port, zero overlap with coturn `49152-65535`) |

Avoids Nginx (`80/443`), Synapse (`8008/8448/8090/9000`), coturn (`3478/5349/49152-65535`), Element LiveKit (`7880-7882/50000-60000`), and Linux ephemeral ports (`32768-60999`).

## Quick Deployment

### 1. Generate configs & verify ports are free
```bash
./setup.sh --domain webinar.yourdomain.com
# Or with explicit public IP if behind NAT / restricted outbound STUN:
./setup.sh --domain webinar.yourdomain.com --node-ip YOUR_SERVER_IP
```

### 2. Open firewall ports
```bash
sudo ufw allow 18881/tcp comment "webinar-livekit-tcp"
sudo ufw allow 18882/udp comment "webinar-livekit-udp"
```

### 3. Enable the isolated Nginx vhost & TLS
(Does not modify `nginx.conf`, Synapse, coturn, or Element LiveKit.)
```bash
sudo cp nginx/livekit-webinar.conf /etc/nginx/sites-available/livekit-webinar.conf
sudo ln -sf /etc/nginx/sites-available/livekit-webinar.conf /etc/nginx/sites-enabled/livekit-webinar.conf
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d webinar.yourdomain.com
```
After Certbot enables HTTPS, optionally uncomment the `Strict-Transport-Security` header in `/etc/nginx/sites-available/livekit-webinar.conf` and reload Nginx.

### 4. Start the stack
```bash
docker compose up -d --build
docker compose ps
docker stats --no-stream webinar-lk-sfu webinar-lk-web
```

## Packet-Level E2EE Verification Test
This repository includes [tests/verify-e2ee.py](tests/verify-e2ee.py), which launches a real local `livekit/livekit-server:v1.13.4` + real Google Chrome peers using Playwright and verifies:
1. Plaintext chat and whiteboard payloads are **encrypted into ciphertext** before hitting the wire (plaintext absent in raw WebRTC/DataChannel frames).
2. Peer B (matching E2EE key) cleanly decrypts chat, whiteboard elements, **and** encoded video frames.
3. Peer C (wrong E2EE key) **cannot decrypt** chat, whiteboard, or video frames and raises `EncryptionError`.

```bash
python3 tests/verify-e2ee.py
```

## Desktop App (Windows & Linux)
A hardened, dense, native-feeling Electron client lives in [desktop/](desktop/) — featuring a custom `30px` frameless titlebar, native screen/window picker with thumbnails, system tray, global shortcuts (`Ctrl+Shift+M`, `Ctrl+Shift+V`), zero-knowledge IPC API bridge (no server CORS changes needed), and `secureroom://` / Paste Invite support. See [desktop/README.md](desktop/README.md) and [.github/workflows/desktop-build.yml](.github/workflows/desktop-build.yml).

## Optional Tuning
- **Media on `443/udp`:** Only if `ss -uln | grep ':443 '` is empty (Nginx not using HTTP/3 QUIC), you can change `18882` to `443` in `.env` and `livekit/livekit.yaml`.
- **Reusing existing coturn:** `turn.enabled` is `false` by default to avoid touching coturn. If a participant is behind a firewall blocking both `18882/udp` and `18881/tcp`, you can add `rtc.turn_servers` in `livekit/livekit.yaml` pointing to your existing coturn with a dedicated `static-auth-secret`.
- **Reusing Element's LiveKit server:** You can run only the `web` service and point `LIVEKIT_INTERNAL_URL`, `LIVEKIT_PUBLIC_URL`, and API keys to Element's existing LiveKit instance if you want to skip running a second SFU process.
