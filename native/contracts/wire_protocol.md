# SezarMeet Wire Protocol & Shared Contracts (`v4.0.0`)

Single source of truth shared between `app/` (Server + Web), `desktop/` (Electron), and `native/` (Rust Core + Flutter UI).

## 1. E2EE Cipher Policy (Zero-Knowledge)

- **Room Media & Room DataChannel:** Controlled by server env `E2EE_KEY_SIZE` (`256` default or `128`), returned in:
  - `GET /api/config` → `e2eeKeySize: 128 | 256`
  - `POST /api/token` → `e2eeKeySize: 128 | 256`, `roomSettings.e2eeKeySize: 128 | 256`
  - `POST /api/turn/session` → `e2eeKeySize: 128 | 256`, `roomSettings.e2eeKeySize: 128 | 256`
  - Room `e2eeKeySize` is **snapshotted** while the room has active peers; changing `E2EE_KEY_SIZE` on the server applies to new rooms only.
  - Clients **MUST** reject any value other than `128` or `256` loudly.
- **LiveKit Frame/Data Encryption:** `PBKDF2-SHA256(passphrase, salt="LKFrameEncryptionKey", iterations=100000, keyLen=128|256)` + `AES-128/256-GCM` (`sharedKey=true`, `ratchetWindowSize=0`, `failureTolerance=-1`).
- **TURN Mesh & P2P 1:1 DataChannel Encryption:** `PBKDF2-SHA256(passphrase, salt="turn-e2ee-v2:<roomName>", iterations=100000, keyLen=128|256)` + `AES-128/256-GCM` with 12-byte random IV.
- **Companion DM & Room-Key Envelopes:** Always `ECDH P-256 + HKDF-SHA256(salt="secure-room-dm-v2", info="aes-256-gcm-companion") + AES-256-GCM` (independent of `E2EE_KEY_SIZE`).
- **Safety Code (SAS):** First 8 bytes of `SHA-256("lk-e2ee-v2:<roomName>:<passphrase>")` formatted uppercase as `XXXX-XXXX-XXXX-XXXX`.
- **Forbidden Fields:** Never send room E2EE passphrases or raw keys in any HTTP/WS payload to the server.

Reference deterministic vectors: [`e2ee_vectors.json`](e2ee_vectors.json).

## 2. REST API (`app/server.js`)

- **Public / Config:** `GET /api/health`, `GET /api/config`, `GET /api/invites/check`
- **Auth:** `POST /api/auth/pair`, `POST /api/auth/setup-admin`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/change-password`, `POST /api/auth/logout`
- **Avatars (<= 4 MB):** `DELETE /api/profile/avatar`, `GET /api/users/:id/avatar` (upload via profile endpoint; `CSP: default-src 'none'`, `nosniff`)
- **Admin:** `GET /api/admin/users`, `POST /api/admin/users`, `POST /api/admin/users/:id/update`, `POST /api/admin/users/:id/reset-password`, `DELETE /api/admin/users/:id`, `POST /api/admin/pairing/rotate`
- **Invites:** `POST /api/invites`, `GET /api/invites`, `DELETE /api/invites/:id`
- **Sessions:** `POST /api/token` (LiveKit SFU), `POST /api/turn/session` (`turn` max 3 peers or `p2p` 1:1)
- **Rooms (RBAC Creator/Host-only edits):** `GET /api/rooms`, `POST /api/rooms`, `POST /api/rooms/:id/update`, `POST /api/rooms/:id/members`, `DELETE /api/rooms/:id/members/:userId`, `POST /api/rooms/:id/request-key`, `POST /api/rooms/:id/share-key`, `DELETE /api/rooms/:id`
- **Ringing:** `POST /api/calls/ring`, `POST /api/calls/ring-group`, `POST /api/calls/answer`, `POST /api/calls/decline`, `POST /api/calls/cancel`
- **Host Moderation:** `POST /api/host/lock`, `POST /api/host/mute`, `POST /api/host/mute-all`, `POST /api/host/kick`
- **Companion DM (E2EE):** `POST /api/messages/pubkey`, `GET /api/messages/peers`, `POST /api/messages/send`, `GET /api/messages/inbox`

## 3. WebSocket Endpoints

- **`/events`** (`app/lib/ws-events.js`):
  - Auth: `Authorization: Bearer <sessionToken>` header (preferred for native clients) or `?token=<sessionToken>` query parameter (web fallback).
  - Events: `presence:snapshot`, `presence:update`, `ping`/`pong`, call ring/answer/decline/cancel, room updates, key requests/shares, DM notifications, user-list updates.
- **`/turn-rtc`** (`app/lib/turn-signaling.js`):
  - Auth: `?ticket=<signedTurnTicket>`.
  - Signaling: `welcome`, `peer-joined`, `peer-left`, SDP/ICE relay, `room:escalate` (`p2p`/`turn` → `livekit` on 4th peer or 3rd P2P peer).

## 4. E2EE DataChannel Messages

- **Track metadata (`turn-room`):** `{ k: "meta", tracks: [{ id, source, muted }] }`
- **Whiteboard (`wb:*`, chunk <= 12,000 bytes):**
  - `wb:add`, `wb:update`, `wb:del`, `wb:replace`, `wb:clear`, `wb:preview`
  - `wb:img-start`, `wb:img-chunk`, `wb:img-end` (max image data URL 320,000 bytes)
  - `wb:page` (`switch` | `add` | `dup` | `del`), `wb:theme`, `wb:view`, `wb:bring`, `wb:cursor`, `wb:laser`, `wb:meta`, `wb:snapshot`
- **Chess (`chess:*`):**
  - `chess:seat`, `chess:leave-seat`, `chess:clock`, `chess:move`, `chess:draw-offer`, `chess:draw-reply`, `chess:resign`, `chess:timeout`, `chess:reset`, `chess:snapshot`
- **Room Chat / Hands / Reactions:** carried identically over the active engine's E2EE DataChannel.
