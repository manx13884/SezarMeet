import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { AccessToken, RoomServiceClient, TrackSource, TrackType } from 'livekit-server-sdk';
import {
  StateStore,
  safeEqualString,
  verifyPasswordHash,
} from './lib/store.js';
import { attachTurnSignaling } from './lib/ws-signal.js';
import { attachEventsHub } from './lib/ws-events.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, 'public');

const VERSION = '4.1.0';
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number.parseInt(process.env.PORT || '18440', 10);
const SERVER_NAME = (process.env.SERVER_NAME || 'SezarMeet').trim().slice(0, 60);
const WEB_CLIENT_ENABLED = (process.env.WEB_CLIENT_ENABLED || 'true').toLowerCase() !== 'false';

// ==================== CALL ENGINE SWITCHES ====================
const LIVEKIT_INTERNAL_URL = process.env.LIVEKIT_INTERNAL_URL || 'http://127.0.0.1:18880';
const LIVEKIT_PUBLIC_URL = process.env.LIVEKIT_PUBLIC_URL || '';
const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || '';
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET || '';
const LIVEKIT_FLAG = (process.env.LIVEKIT_ENABLED || 'true').toLowerCase() !== 'false';
const LIVEKIT_ENABLED = LIVEKIT_FLAG && Boolean(LIVEKIT_API_KEY && LIVEKIT_API_SECRET);

// Isolated Docker coturn (TURN/TURNS TLS+DTLS) settings
const TURN_FLAG = (process.env.TURN_ENABLED || 'false').toLowerCase() === 'true';
const TURN_HOST = (process.env.TURN_HOST || process.env.APP_DOMAIN || '').trim();
const TURN_PORT = Number.parseInt(process.env.TURN_PORT || '18900', 10);
const TURN_TLS_PORT = Number.parseInt(process.env.TURN_TLS_PORT || '18901', 10);
const TURN_TLS_ENABLED = (process.env.TURN_TLS_ENABLED || 'true').toLowerCase() !== 'false';
const TURN_SECRET = process.env.TURN_SECRET || '';
const TURN_TTL_SECONDS = Math.max(300, Math.min(86400, Number.parseInt(process.env.TURN_TTL_SECONDS || '43200', 10)));
const TURN_ENABLED = TURN_FLAG && Boolean(TURN_HOST && TURN_SECRET);

// Optional 1:1 Direct P2P mode (default OFF; internal STUN only — zero third-party STUN leaks)
const P2P_DIRECT_ENABLED = (process.env.P2P_DIRECT_ENABLED || 'false').toLowerCase() === 'true';
const P2P_STUN_URLS = (process.env.P2P_STUN_URLS || '')
  .split(',')
  .map((s) => s.trim())
  .filter((s) => s.startsWith('stun:') || s.startsWith('stuns:'));

// Optional legacy external TURN/TLS relay override for LiveKit tls mode
const TURN_TLS_HOST = (process.env.TURN_TLS_HOST || '').trim();
const TURN_TLS_SECRET = process.env.TURN_TLS_SECRET || '';
const LEGACY_TURN_TLS_CONFIGURED = Boolean(TURN_TLS_HOST && TURN_TLS_SECRET);
const ANY_TURN_TLS_CONFIGURED = LEGACY_TURN_TLS_CONFIGURED || (TURN_ENABLED && TURN_TLS_ENABLED);

const rawDefaultEngine = (process.env.DEFAULT_CALL_ENGINE || 'livekit').toLowerCase().trim();
const DEFAULT_CALL_ENGINE =
  rawDefaultEngine === 'turn' && TURN_ENABLED
    ? 'turn'
    : LIVEKIT_ENABLED
      ? 'livekit'
      : TURN_ENABLED
        ? 'turn'
        : 'livekit';

if (LIVEKIT_FLAG && (!LIVEKIT_API_KEY || !LIVEKIT_API_SECRET)) {
  console.warn('WARN: LIVEKIT_ENABLED=true but LIVEKIT_API_KEY/SECRET missing; LiveKit engine disabled.');
}
if (TURN_FLAG && (!TURN_HOST || !TURN_SECRET)) {
  console.warn('WARN: TURN_ENABLED=true but TURN_HOST/TURN_SECRET missing; TURN engine disabled.');
}
if (!LIVEKIT_ENABLED && !TURN_ENABLED) {
  console.error('FATAL: At least one call engine (LIVEKIT_ENABLED or TURN_ENABLED) must be configured and enabled.');
  process.exit(1);
}

const HOST_PASSWORD = process.env.HOST_PASSWORD || '';
const GUEST_PASSWORD = process.env.GUEST_PASSWORD || '';

const rawAuthMode = (process.env.AUTH_MODE || 'both').toLowerCase().trim();
const AUTH_MODE = ['both', 'registered', 'guest'].includes(rawAuthMode) ? rawAuthMode : 'both';
const REQUIRE_PAIRING_CODE = (process.env.REQUIRE_PAIRING_CODE || 'true').toLowerCase() !== 'false';

const rawTransport = (process.env.DEFAULT_TRANSPORT_MODE || 'auto').toLowerCase().trim();
const DEFAULT_TRANSPORT_MODE = ['auto', 'tcp', 'tls'].includes(rawTransport) ? rawTransport : 'auto';
const FORCE_TRANSPORT_MODE = (process.env.FORCE_TRANSPORT_MODE || 'false').toLowerCase() === 'true';

const MAX_PARTICIPANTS = Math.max(2, Math.min(20, Number.parseInt(process.env.MAX_PARTICIPANTS || '10', 10)));
// TURN Mesh is strictly < 4 participants (max 3 peers) and escalates to LiveKit SFU on 4th peer
const TURN_MESH_CAP = Math.min(3, MAX_PARTICIPANTS);
const DEFAULT_ROOM = sanitizeRoom(process.env.DEFAULT_ROOM || 'team-room') || 'team-room';
const ALLOW_CUSTOM_ROOMS = (process.env.ALLOW_CUSTOM_ROOMS || 'true').toLowerCase() === 'true';

const rawE2eeKeySize = String(process.env.E2EE_KEY_SIZE || '256').trim();
const E2EE_KEY_SIZE = Number.parseInt(rawE2eeKeySize, 10);
if (rawE2eeKeySize !== String(E2EE_KEY_SIZE) || (E2EE_KEY_SIZE !== 128 && E2EE_KEY_SIZE !== 256)) {
  console.error(`FATAL: E2EE_KEY_SIZE must be 128 or 256 (got "${process.env.E2EE_KEY_SIZE}").`);
  process.exit(1);
}

const store = new StateStore();
const SESSION_SECRET = store.getSessionSecret();
const HOST_SESSION_SECRET = crypto.randomBytes(32);
const TURN_TICKET_SECRET = crypto.randomBytes(32);

const roomService = LIVEKIT_ENABLED
  ? new RoomServiceClient(LIVEKIT_INTERNAL_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET)
  : null;

const lockedRooms = new Set();
const rateLimitBuckets = new Map();

const FORBIDDEN_E2EE_FIELDS = [
  'e2eeKey',
  'e2ee_key',
  'encryptionKey',
  'encryption_key',
  'sharedKey',
  'shared_key',
  'roomKey',
  'room_key',
  'passphrase',
  'secretKey',
  'secret_key',
  'privateKey',
  'private_key',
];

const FORBIDDEN_PLAINTEXT_MSG_FIELDS = ['text', 'message', 'body', 'content', 'plaintext'];

function sanitizeRoom(value) {
  if (typeof value !== 'string') return '';
  const cleaned = value.trim().toLowerCase();
  if (!/^[a-z0-9_-]{2,48}$/.test(cleaned)) return '';
  return cleaned;
}

function sanitizeDisplayName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
}

function checkRateLimit(ip, bucket = 'auth', maxAttempts = 20, windowMs = 60_000) {
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const entry = rateLimitBuckets.get(key);
  if (!entry || now >= entry.resetAt) {
    rateLimitBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxAttempts) return false;
  entry.count += 1;
  return true;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitBuckets.entries()) {
    if (now >= entry.resetAt) rateLimitBuckets.delete(key);
  }
  store.pruneExpired();
}, 120_000).unref();

function hmacSign(secret, obj) {
  const payload = Buffer.from(JSON.stringify(obj)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function hmacVerify(secret, token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  if (!safeEqualString(sig, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || typeof data.exp !== 'number' || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

function signDeviceToken() {
  return hmacSign(SESSION_SECRET, {
    k: 'dev',
    pv: store.getPairingVersion(),
    exp: Date.now() + 365 * 24 * 60 * 60 * 1000,
  });
}

function verifyDeviceToken(token) {
  const data = hmacVerify(SESSION_SECRET, token);
  if (!data || data.k !== 'dev') return false;
  return data.pv === store.getPairingVersion();
}

function signUserSession(user) {
  return hmacSign(SESSION_SECRET, {
    k: 'usr',
    uid: user.id,
    tv: user.tokenVersion || 1,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  });
}

function verifyUserSession(token) {
  const data = hmacVerify(SESSION_SECRET, token);
  if (!data || data.k !== 'usr' || !data.uid) return null;
  const user = store.findUserById(data.uid);
  if (!user) return null;
  if ((user.tokenVersion || 1) !== data.tv) return null;
  return user;
}

function signHostToken(room, identity, engine = 'livekit') {
  return hmacSign(HOST_SESSION_SECRET, {
    r: room,
    i: identity,
    e: engine,
    exp: Date.now() + 6 * 60 * 60 * 1000,
  });
}

function verifyHostToken(token) {
  const data = hmacVerify(HOST_SESSION_SECRET, token);
  if (!data || typeof data.r !== 'string') return null;
  return data;
}

function signTurnTicket({ room, identity, name, role, uid = '', maxParticipants = TURN_MESH_CAP }) {
  return hmacSign(TURN_TICKET_SECRET, {
    k: 'turn',
    r: room,
    i: identity,
    n: name,
    role,
    uid: uid || '',
    mp: maxParticipants,
    exp: Date.now() + 120_000, // 2-minute single-purpose WebSocket handshake ticket
  });
}

function verifyTurnTicket(token) {
  const data = hmacVerify(TURN_TICKET_SECRET, token);
  if (!data || data.k !== 'turn' || typeof data.r !== 'string' || typeof data.i !== 'string') return null;
  return data;
}

function extractBearer(req) {
  const auth = req.headers.authorization || '';
  return auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
}

function requireUser(req, res, next) {
  const user = verifyUserSession(extractBearer(req));
  if (!user) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  const user = verifyUserSession(extractBearer(req));
  if (!user) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  if (user.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator privileges required.' });
  }
  req.user = user;
  next();
}

function requireHost(req, res, next) {
  const bearer = extractBearer(req);
  if (!bearer) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  const hostSess = verifyHostToken(bearer);
  if (hostSess) {
    req.hostSession = hostSess;
    return next();
  }
  const user = verifyUserSession(bearer);
  if (user) {
    if (user.role === 'admin' || user.role === 'host') {
      const room = sanitizeRoom(req.body?.room) || DEFAULT_ROOM;
      req.hostSession = { r: room, i: user.id, e: req.body?.engine || DEFAULT_CALL_ENGINE };
      return next();
    }
    return res.status(403).json({ error: 'Host privileges required.' });
  }
  return res.status(401).json({ error: 'Invalid or expired host session.' });
}

function buildCoturnCreds(secret, identity) {
  const expiry = Math.floor(Date.now() / 1000) + TURN_TTL_SECONDS;
  const username = `${expiry}:${identity}`;
  const credential = crypto.createHmac('sha1', secret).update(username).digest('base64');
  return { username, credential };
}

function buildLiveKitTurnCredentials(identity) {
  if (LEGACY_TURN_TLS_CONFIGURED) {
    const { username, credential } = buildCoturnCreds(TURN_TLS_SECRET, identity);
    return [{ urls: [`turns:${TURN_TLS_HOST}:443?transport=tcp`], username, credential }];
  }
  if (TURN_ENABLED && TURN_TLS_ENABLED) {
    const { username, credential } = buildCoturnCreds(TURN_SECRET, identity);
    // Chromium uses TCP/TLS for turns: (ignores DTLS); sending single TCP URL prevents doubling coturn allocations
    return [
      {
        urls: [`turns:${TURN_HOST}:${TURN_TLS_PORT}?transport=tcp`],
        username,
        credential,
      },
    ];
  }
  return [];
}

function buildMeshIceServers(identity) {
  if (!TURN_ENABLED) return [];
  const { username, credential } = buildCoturnCreds(TURN_SECRET, identity);
  const servers = [
    { urls: [`stun:${TURN_HOST}:${TURN_PORT}`] },
    {
      urls: [
        `turn:${TURN_HOST}:${TURN_PORT}?transport=udp`,
        `turn:${TURN_HOST}:${TURN_PORT}?transport=tcp`,
      ],
      username,
      credential,
    },
  ];
  if (TURN_TLS_ENABLED) {
    // Keep TURNS TCP/TLS available for mode='tls' without placing it ahead of UDP in auto mode
    servers.push({
      urls: [`turns:${TURN_HOST}:${TURN_TLS_PORT}?transport=tcp`],
      username,
      credential,
    });
  }
  return servers;
}

// Strictly internal STUN only (zero third-party STUN leakage) for optional 1:1 P2P calls
function buildP2pIceServers() {
  if (P2P_STUN_URLS.length > 0) {
    return [{ urls: P2P_STUN_URLS }];
  }
  if (TURN_ENABLED && TURN_HOST) {
    return [{ urls: [`stun:${TURN_HOST}:${TURN_PORT}`] }];
  }
  return [];
}

function detectImageFormat(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  // GIF: GIF87a / GIF89a
  const gifSig = buf.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { ext: 'gif', mime: 'image/gif' };
  }
  return null;
}

function resolvePublicLiveKitUrl(req) {
  if (LIVEKIT_PUBLIC_URL) return LIVEKIT_PUBLIC_URL;
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'wss' : 'ws';
  const host = req.headers.host || `127.0.0.1:${PORT}`;
  return `${proto}://${host}`;
}

function resolveTurnWsUrl(req) {
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'wss' : 'ws';
  const host = req.headers.host || `127.0.0.1:${PORT}`;
  return `${proto}://${host}/turn-rtc`;
}

function resolveEventsWsUrl(req) {
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'wss' : 'ws';
  const host = req.headers.host || `127.0.0.1:${PORT}`;
  return `${proto}://${host}/events`;
}

const activeRoomSettings = new Map(); // room -> { engine, transportMode, updatedAt }
const activeCalls = new Map(); // callId -> { id, room, engine, transportMode, callerId, callerName, calleeId, video, status, createdAt }

function sanitizeTransportMode(value, fallback = '') {
  if (value === 'auto' || value === 'tcp' || value === 'tls') return value;
  return fallback;
}

function sanitizeEngine(value, fallback = DEFAULT_CALL_ENGINE) {
  if (value === 'livekit' || value === 'turn' || value === 'p2p') return value;
  return fallback;
}

function sanitizeKeySize(value, fallback = E2EE_KEY_SIZE) {
  const n = Number(value);
  return (n === 128 || n === 256) ? n : fallback;
}

function getRoomActiveSettings(room) {
  const entry = activeRoomSettings.get(room);
  if (entry && Date.now() - entry.updatedAt < 4 * 60 * 60 * 1000) {
    return {
      engine: entry.engine,
      transportMode: entry.transportMode,
      e2eeKeySize: sanitizeKeySize(entry.e2eeKeySize, E2EE_KEY_SIZE),
    };
  }
  const stored = store.getRoom(room);
  if (stored?.engine) {
    return {
      engine: sanitizeEngine(stored.engine, DEFAULT_CALL_ENGINE),
      transportMode: sanitizeTransportMode(stored.transportMode, DEFAULT_TRANSPORT_MODE),
      e2eeKeySize: E2EE_KEY_SIZE,
    };
  }
  return null;
}

function getRoomActiveEngine(room) {
  return getRoomActiveSettings(room)?.engine || null;
}

function markRoomSettings(room, engine, transportMode, e2eeKeySize = null) {
  const prev = activeRoomSettings.get(room);
  const keepActive = prev && Date.now() - prev.updatedAt < 4 * 60 * 60 * 1000;
  activeRoomSettings.set(room, {
    engine: sanitizeEngine(engine, 'livekit'),
    transportMode: sanitizeTransportMode(transportMode, prev?.transportMode || DEFAULT_TRANSPORT_MODE),
    e2eeKeySize: sanitizeKeySize(e2eeKeySize, keepActive ? sanitizeKeySize(prev.e2eeKeySize, E2EE_KEY_SIZE) : E2EE_KEY_SIZE),
    updatedAt: Date.now(),
  });
}

function getClientIp(req) {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function rejectForbiddenKeys(body, res) {
  for (const field of FORBIDDEN_E2EE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      res.status(400).json({
        error: 'E2EE encryption keys must never be sent to the server.',
      });
      return true;
    }
  }
  return false;
}

function authorizeJoinBody(req, body, res) {
  let role = null;
  let displayName = sanitizeDisplayName(body.name);
  let room = ALLOW_CUSTOM_ROOMS ? sanitizeRoom(body.room) : DEFAULT_ROOM;
  let userId = null;
  let pendingInviteToken = '';

  const bearer = extractBearer(req);
  if (bearer && AUTH_MODE !== 'guest') {
    const user = verifyUserSession(bearer);
    if (user) {
      role = user.role === 'admin' || user.role === 'host' ? 'host' : 'guest';
      displayName = displayName || user.displayName;
      userId = user.id;
    }
  }

  if (!role && body.inviteToken && AUTH_MODE !== 'registered') {
    const inv = store.verifyInvite(String(body.inviteToken), false);
    if (!inv) {
      res.status(401).json({ error: 'Invite link is invalid, expired, or has reached its usage limit.' });
      return null;
    }
    role = inv.role;
    room = inv.room;
    pendingInviteToken = String(body.inviteToken);
  }

  if (!role && body.password && AUTH_MODE !== 'registered') {
    const isHostPw = HOST_PASSWORD && safeEqualString(String(body.password), HOST_PASSWORD);
    const isGuestPw = GUEST_PASSWORD && safeEqualString(String(body.password), GUEST_PASSWORD);
    if (isHostPw) role = 'host';
    else if (isGuestPw) role = 'guest';
  }

  if (!role) {
    if (AUTH_MODE === 'registered') {
      res.status(401).json({ error: 'Please sign in with your registered account.' });
    } else if (AUTH_MODE === 'guest') {
      res.status(401).json({ error: 'A valid invite link or room password is required.' });
    } else {
      res.status(401).json({ error: 'Invalid credentials or invite link.' });
    }
    return null;
  }

  room = room || DEFAULT_ROOM;
  if (!displayName || displayName.length < 2) {
    res.status(400).json({ error: 'Display name must be at least 2 characters.' });
    return null;
  }
  if (ALLOW_CUSTOM_ROOMS && body.room && !pendingInviteToken && !sanitizeRoom(body.room)) {
    res.status(400).json({
      error: 'Room name may only contain lowercase letters, digits, hyphens, and underscores (2-48 chars).',
    });
    return null;
  }

  // Enforce membership RBAC on persistent members-only rooms for registered users
  if (userId && !pendingInviteToken) {
    const storedRoom = store.getRoom(room);
    if (
      storedRoom &&
      storedRoom.visibility === 'members' &&
      storedRoom.createdBy !== userId &&
      !storedRoom.members.includes(userId)
    ) {
      res.status(403).json({ error: 'This room is restricted to invited members only.' });
      return null;
    }
  }

  const isHost = role === 'host';
  if (lockedRooms.has(room) && !isHost) {
    res.status(423).json({ error: 'This room is currently locked by the host.' });
    return null;
  }

  return { role, isHost, displayName, room, userId, pendingInviteToken };
}

const app = express();
app.set('trust proxy', 'loopback');
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self' ws: wss:; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self)');
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

app.use(express.json({ limit: '64kb' }));

if (WEB_CLIENT_ENABLED) {
  app.use(
    '/vendor',
    express.static(path.join(publicDir, 'vendor'), {
      maxAge: '1d',
      setHeaders(res, filePath) {
        if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) {
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        }
      },
    })
  );
  app.use(express.static(publicDir, { maxAge: '1h' }));
} else {
  const disabledHtml = `<!doctype html>
<html lang="en" dir="ltr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Desktop Client Required</title>
  <style>
    :root { color-scheme: dark; }
    body { margin:0; min-height:100vh; display:grid; place-items:center; background:#0b0f14; color:#e6edf3; font-family:system-ui,-apple-system,sans-serif; padding:24px; }
    .card { max-width:420px; border:1px solid #26303d; background:#121821; border-radius:10px; padding:24px; }
    h1 { margin:0 0 8px; font-size:17px; }
    p { margin:0; color:#9aa7b4; font-size:13px; line-height:1.6; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Web client is disabled</h1>
    <p>This server is configured for installed desktop clients only. Open the SezarMeet desktop app (Windows / Linux) and connect using this server URL.</p>
  </div>
</body>
</html>`;
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.setHeader('Cache-Control', 'no-store');
    if (req.accepts('html')) {
      return res.status(403).type('html').send(disabledHtml);
    }
    return res.status(403).json({
      error: 'Web client is disabled on this server. Please use the SezarMeet desktop client.',
    });
  });
}

// ==================== PUBLIC CONFIG & HEALTH ====================
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'webinar-lk-web',
    version: VERSION,
    webClientEnabled: WEB_CLIENT_ENABLED,
    engines: {
      livekit: LIVEKIT_ENABLED,
      turn: TURN_ENABLED,
      p2p: P2P_DIRECT_ENABLED,
    },
  });
});

app.get('/api/config', (req, res) => {
  const needsAdminSetup = !store.hasUsers() && AUTH_MODE !== 'guest';
  res.json({
    version: VERSION,
    serverName: SERVER_NAME,
    webClientEnabled: WEB_CLIENT_ENABLED,
    authMode: AUTH_MODE,
    needsAdminSetup,
    // Normal registered users log in directly with username + password (no pairing code required!)
    requiresPairing: false,
    setupRequiresPairing: REQUIRE_PAIRING_CODE && needsAdminSetup,
    hasLegacyPasswords: Boolean(HOST_PASSWORD || GUEST_PASSWORD),
    defaultRoom: DEFAULT_ROOM,
    allowCustomRooms: ALLOW_CUSTOM_ROOMS,
    maxParticipants: MAX_PARTICIPANTS,
    e2eeRequired: true,
    e2eeKeySize: E2EE_KEY_SIZE,
    e2eeMinKeyLength: 16,
    defaultEngine: DEFAULT_CALL_ENGINE,
    eventsWsUrl: resolveEventsWsUrl(req),
    engines: {
      livekit: { enabled: LIVEKIT_ENABLED },
      turn: {
        enabled: TURN_ENABLED,
        tlsEnabled: TURN_ENABLED && TURN_TLS_ENABLED,
        port: TURN_PORT,
        tlsPort: TURN_TLS_PORT,
        maxMeshParticipants: TURN_MESH_CAP,
      },
      p2p: {
        enabled: P2P_DIRECT_ENABLED,
        maxParticipants: 2,
        stunConfigured: buildP2pIceServers().length > 0,
      },
    },
    transport: {
      defaultMode: DEFAULT_TRANSPORT_MODE,
      forceMode: FORCE_TRANSPORT_MODE,
      turnTlsConfigured: ANY_TURN_TLS_CONFIGURED,
    },
  });
});

// ==================== FIRST-RUN ADMIN SETUP, PAIRING & REGISTERED AUTH ====================
app.post('/api/auth/pair', (req, res) => {
  const ip = getClientIp(req);
  if (!checkRateLimit(ip, 'pair', 12, 60_000)) {
    return res.status(429).json({ error: 'Too many verification attempts. Please wait a minute.' });
  }
  const code = String(req.body?.code || '').trim().toUpperCase();
  if (!safeEqualString(code, store.getPairingCode())) {
    return res.status(401).json({ error: 'Invalid server verification code.' });
  }
  return res.json({ ok: true, deviceToken: signDeviceToken() });
});

app.post('/api/auth/setup-admin', (req, res) => {
  const ip = getClientIp(req);
  if (!checkRateLimit(ip, 'setup-admin', 10, 60_000)) {
    return res.status(429).json({ error: 'Too many setup attempts. Please wait a minute.' });
  }
  if (store.hasUsers()) {
    return res.status(403).json({ error: 'Initial admin account already exists. Please sign in.' });
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rejectForbiddenKeys(body, res)) return;

  if (REQUIRE_PAIRING_CODE) {
    const devToken = String(req.headers['x-device-token'] || body.deviceToken || '');
    const code = String(body.pairingCode || '').trim().toUpperCase();
    const okDev = verifyDeviceToken(devToken);
    const okCode = code && safeEqualString(code, store.getPairingCode());
    if (!okDev && !okCode) {
      return res.status(401).json({ error: 'Invalid server verification code.' });
    }
  }

  try {
    const created = store.createUser({
      username: body.username,
      password: body.password,
      displayName: body.displayName || body.username,
      role: 'admin',
    });
    const fullUser = store.findUserById(created.id);
    const sessionToken = signUserSession(fullUser);
    return res.status(201).json({
      ok: true,
      sessionToken,
      deviceToken: signDeviceToken(),
      eventsWsUrl: resolveEventsWsUrl(req),
      user: created,
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/login', (req, res) => {
  const ip = getClientIp(req);
  if (!checkRateLimit(ip, 'login', 20, 60_000)) {
    return res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
  }
  if (AUTH_MODE === 'guest') {
    return res.status(403).json({ error: 'Registered user sign-in is disabled on this server.' });
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rejectForbiddenKeys(body, res)) return;

  const user = store.findUserByUsername(body.username);
  if (!user || !verifyPasswordHash(body.password, user.passHash)) {
    return res.status(401).json({ error: 'Invalid username or password.' });
  }

  const sessionToken = signUserSession(user);
  return res.json({
    sessionToken,
    eventsWsUrl: resolveEventsWsUrl(req),
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      keyFingerprint: user.keyFingerprint || '',
      avatarUpdatedAt: user.avatar?.updatedAt || 0,
    },
  });
});

app.get('/api/auth/me', requireUser, (req, res) => {
  const u = req.user;
  res.json({
    eventsWsUrl: resolveEventsWsUrl(req),
    user: {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      keyFingerprint: u.keyFingerprint || '',
      avatarUpdatedAt: u.avatar?.updatedAt || 0,
    },
  });
});

app.post('/api/auth/change-password', requireUser, (req, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  if (!verifyPasswordHash(currentPassword, req.user.passHash)) {
    return res.status(401).json({ error: 'Current password is incorrect.' });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  }
  const updated = store.updateUserPassword(req.user.id, newPassword);
  return res.json({ ok: true, sessionToken: signUserSession(updated) });
});

app.post('/api/auth/logout', requireUser, (req, res) => {
  store.incrementTokenVersion(req.user.id);
  res.json({ ok: true });
});

// ==================== USER PROFILE AVATARS (MAX 4 MB, MAGIC-BYTE VALIDATED) ====================
const MAX_AVATAR_BYTES = 4 * 1024 * 1024;
app.post(
  '/api/profile/avatar',
  requireUser,
  express.raw({
    type: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/octet-stream'],
    limit: MAX_AVATAR_BYTES,
  }),
  (req, res) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length === 0) {
      return res.status(400).json({ error: 'Avatar image payload is empty.' });
    }
    if (buf.length > MAX_AVATAR_BYTES) {
      return res.status(413).json({ error: 'Avatar image must be 4 MB or smaller.' });
    }
    const fmt = detectImageFormat(buf);
    if (!fmt) {
      return res.status(415).json({ error: 'Unsupported image format. Use JPEG, PNG, WebP, or GIF.' });
    }
    fs.mkdirSync(store.avatarsDir, { recursive: true, mode: 0o700 });
    const destPath = path.join(store.avatarsDir, `${req.user.id}.${fmt.ext}`);
    const tmpPath = `${destPath}.tmp.${process.pid}.${crypto.randomBytes(3).toString('hex')}`;
    try {
      fs.writeFileSync(tmpPath, buf, { mode: 0o600 });
      fs.renameSync(tmpPath, destPath);
    } catch {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
      return res.status(500).json({ error: 'Failed to store avatar image.' });
    }
    const meta = store.setUserAvatar(req.user.id, fmt.ext, fmt.mime);
    eventsHub?.broadcastAll({ t: 'peers:changed' });
    return res.json({ ok: true, avatarUpdatedAt: meta.avatarUpdatedAt });
  }
);

app.delete('/api/profile/avatar', requireUser, (req, res) => {
  try {
    store.clearUserAvatar(req.user.id);
    eventsHub?.broadcastAll({ t: 'peers:changed' });
    return res.json({ ok: true, avatarUpdatedAt: 0 });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.get('/api/users/:id/avatar', requireUser, (req, res) => {
  const uid = String(req.params.id || '');
  if (!/^usr_[a-f0-9]{12}$/.test(uid)) {
    return res.status(404).json({ error: 'Avatar not found.' });
  }
  const info = store.getAvatarInfo(uid);
  if (!info) return res.status(404).json({ error: 'Avatar not found.' });
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.type(info.mime);
  return res.sendFile(info.filePath);
});

// ==================== ADMIN USER MANAGEMENT (GRAPHICAL + API) ====================
app.get('/api/admin/users', requireAdmin, (_req, res) => {
  const onlineSet = new Set(eventsHub ? eventsHub.getOnlineUserIds() : []);
  const users = store.listUsers().map((u) => ({ ...u, online: onlineSet.has(u.id) }));
  res.json({ users, pairingCode: store.getPairingCode() });
});

app.post('/api/admin/users', requireAdmin, (req, res) => {
  try {
    const user = store.createUser({
      username: req.body?.username,
      password: req.body?.password,
      displayName: req.body?.displayName,
      role: req.body?.role || 'user',
    });
    eventsHub?.broadcastAll({ t: 'peers:changed' });
    res.status(201).json({ user });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/admin/users/:id/update', requireAdmin, (req, res) => {
  try {
    const user = store.updateUser(req.params.id, {
      role: req.body?.role,
      displayName: req.body?.displayName,
    });
    eventsHub?.broadcastAll({ t: 'peers:changed' });
    res.json({ ok: true, user });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/admin/users/:id/reset-password', requireAdmin, (req, res) => {
  try {
    const updated = store.updateUserPassword(req.params.id, String(req.body?.newPassword || ''));
    const payload = { ok: true };
    if (updated.id === req.user.id) {
      payload.sessionToken = signUserSession(updated);
    }
    res.json(payload);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/admin/users/:id', requireAdmin, (req, res) => {
  if (req.params.id === req.user.id) {
    return res.status(400).json({ error: 'You cannot delete your own admin account.' });
  }
  const ok = store.deleteUser(req.params.id);
  if (ok) eventsHub?.broadcastAll({ t: 'peers:changed' });
  res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: 'User not found.' });
});

app.post('/api/admin/pairing/rotate', requireAdmin, (_req, res) => {
  res.json({ ok: true, pairingCode: store.rotatePairingCode() });
});

// ==================== INVITE LINKS ====================
app.get('/api/invites/check', (req, res) => {
  const inv = store.verifyInvite(String(req.query.token || ''), false);
  if (!inv) {
    return res.status(404).json({ valid: false, error: 'Invite link is invalid, expired, or exhausted.' });
  }
  res.json({
    valid: true,
    room: inv.room,
    role: inv.role,
    expiresAt: inv.expiresAt,
    remainingUses: Math.max(0, inv.maxUses - inv.uses),
  });
});

app.post('/api/invites', requireHost, (req, res) => {
  const room = ALLOW_CUSTOM_ROOMS ? sanitizeRoom(req.body?.room) || DEFAULT_ROOM : DEFAULT_ROOM;
  const inv = store.createInvite({
    room,
    role: req.body?.role === 'host' ? 'host' : 'guest',
    ttlHours: Number(req.body?.ttlHours) || 24,
    maxUses: Number(req.body?.maxUses) || 4,
    createdBy: req.hostSession.i || 'host',
  });
  res.status(201).json({ invite: inv });
});

app.get('/api/invites', requireHost, (_req, res) => {
  res.json({ invites: store.listInvites() });
});

app.delete('/api/invites/:id', requireHost, (req, res) => {
  const ok = store.revokeInvite(req.params.id);
  res.status(ok ? 200 : 404).json(ok ? { ok: true } : { error: 'Invite not found.' });
});

// ==================== ENGINE 1: LIVEKIT SFU TOKEN ====================
app.post('/api/token', async (req, res) => {
  if (!LIVEKIT_ENABLED || !roomService) {
    return res.status(403).json({ error: 'LiveKit engine is disabled on this server. Switch to TURN/TURNS.' });
  }
  const ip = getClientIp(req);
  if (!checkRateLimit(ip, 'token', 25, 60_000)) {
    return res.status(429).json({ error: 'Too many attempts. Please wait a minute.' });
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rejectForbiddenKeys(body, res)) return;

  const auth = authorizeJoinBody(req, body, res);
  if (!auth) return;
  const { role, isHost, displayName, room, userId, pendingInviteToken } = auth;

  // Prevent engine mismatch conflicts: if room is already active on TURN/P2P (and not mid-escalation to LiveKit), switch cleanly
  const existingSettings = getRoomActiveSettings(room);
  const existingTurnCount = turnSignal.countParticipants(room);
  const isEscalatingToLiveKit = existingSettings?.engine === 'livekit';
  if (
    (TURN_ENABLED || P2P_DIRECT_ENABLED) &&
    body.forceEngine !== true &&
    existingTurnCount > 0 &&
    !isEscalatingToLiveKit
  ) {
    const conflictEngine = existingSettings?.engine === 'p2p' ? 'p2p' : 'turn';
    return res.status(409).json({
      error: `This room is active on ${conflictEngine === 'p2p' ? 'Direct P2P' : 'TURN/TURNS'}. Switching automatically…`,
      engineConflict: true,
      activeEngine: conflictEngine,
      activeTransportMode: existingSettings?.transportMode || DEFAULT_TRANSPORT_MODE,
    });
  }

  let currentCount = 0;
  try {
    const participants = await roomService.listParticipants(room);
    currentCount = Array.isArray(participants) ? participants.length : 0;
  } catch (err) {
    const msg = String(err?.message || '').toLowerCase();
    if (!msg.includes('not found') && !msg.includes('does not exist') && err?.code !== 'not_found') {
      console.warn('Could not query room participant count:', err?.code || err?.name || 'error');
    }
  }

  if (currentCount >= MAX_PARTICIPANTS && !isHost) {
    return res.status(403).json({ error: `Room capacity (${MAX_PARTICIPANTS}) is full.` });
  }
  if (currentCount >= MAX_PARTICIPANTS + 1 && isHost) {
    return res.status(403).json({ error: 'Room capacity is full.' });
  }

  if (pendingInviteToken && !store.verifyInvite(pendingInviteToken, true)) {
    return res.status(401).json({ error: 'Invite link is invalid, expired, or has reached its usage limit.' });
  }

  const reqTransportMode = sanitizeTransportMode(body.transportMode, '');
  if (currentCount === 0 || !existingSettings) {
    markRoomSettings(room, 'livekit', reqTransportMode || existingSettings?.transportMode || DEFAULT_TRANSPORT_MODE);
  } else if (existingSettings.engine !== 'livekit') {
    markRoomSettings(room, 'livekit', existingSettings.transportMode || reqTransportMode || DEFAULT_TRANSPORT_MODE);
  }
  const canonicalSettings = getRoomActiveSettings(room) || { engine: 'livekit', transportMode: DEFAULT_TRANSPORT_MODE, e2eeKeySize: E2EE_KEY_SIZE };

  const identity = `${isHost ? 'h' : 'u'}-${crypto.randomBytes(5).toString('hex')}`;
  const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
    identity,
    name: displayName,
    ttl: '4h',
    metadata: JSON.stringify({ role, uid: userId }),
  });
  at.addGrant({
    roomJoin: true,
    room,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    canUpdateOwnMetadata: false,
    roomAdmin: isHost,
  });

  const token = await at.toJwt();
  const hostToken = isHost ? signHostToken(room, identity, 'livekit') : null;

  return res.json({
    engine: 'livekit',
    token,
    url: resolvePublicLiveKitUrl(req),
    room,
    identity,
    name: displayName,
    role,
    locked: lockedRooms.has(room),
    maxParticipants: MAX_PARTICIPANTS,
    e2eeKeySize: canonicalSettings.e2eeKeySize,
    hostToken,
    roomSettings: canonicalSettings,
    roomHasActivePeers: currentCount > 0,
    transport: {
      defaultMode: DEFAULT_TRANSPORT_MODE,
      forceMode: FORCE_TRANSPORT_MODE,
      turnServers: buildLiveKitTurnCredentials(identity),
    },
  });
});

// ==================== REALTIME PRESENCE & CALL EVENTS WS + TURN/TURNS/P2P SIGNALING ====================
const server = http.createServer(app);
const turnSignal = attachTurnSignaling(server, {
  path: '/turn-rtc',
  verifyTicket: verifyTurnTicket,
  maxParticipants: TURN_MESH_CAP,
  lockedRooms,
});
const eventsHub = attachEventsHub(server, {
  path: '/events',
  verifyUserSession,
});

function escalateMeshRoom(room, fromEngine, transportMode, reason = 'capacity') {
  const targetEngine = LIVEKIT_ENABLED
    ? 'livekit'
    : (fromEngine === 'p2p' && TURN_ENABLED ? 'turn' : null);
  if (!targetEngine) return null;
  markRoomSettings(room, targetEngine, transportMode);
  turnSignal.broadcastToRoom(room, {
    t: 'room:escalate',
    room,
    fromEngine,
    targetEngine,
    transportMode,
    reason,
  });
  return targetEngine;
}

app.post('/api/turn/session', async (req, res) => {
  const ip = getClientIp(req);
  if (!checkRateLimit(ip, 'turn-session', 25, 60_000)) {
    return res.status(429).json({ error: 'Too many attempts. Please wait a minute.' });
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rejectForbiddenKeys(body, res)) return;

  const requestedEngine = body.engine === 'p2p' ? 'p2p' : 'turn';
  if (requestedEngine === 'p2p' && !P2P_DIRECT_ENABLED) {
    return res.status(403).json({ error: 'Direct 1:1 P2P mode is disabled on this server.' });
  }
  if (requestedEngine === 'turn' && !TURN_ENABLED) {
    return res.status(403).json({ error: 'TURN/TURNS engine is disabled on this server. Switch to LiveKit.' });
  }

  const auth = authorizeJoinBody(req, body, res);
  if (!auth) return;
  const { role, isHost, displayName, room, userId, pendingInviteToken } = auth;

  // Prevent engine mismatch conflicts: if room is already active on LiveKit, auto-direct client there
  const existingSettings = getRoomActiveSettings(room);
  const currentCount = turnSignal.countParticipants(room);
  if (LIVEKIT_ENABLED && roomService && body.forceEngine !== true && currentCount === 0) {
    try {
      const lkParts = await roomService.listParticipants(room);
      if (Array.isArray(lkParts) && lkParts.length > 0) {
        return res.status(409).json({
          error: 'This room is active on LiveKit SFU. Switching automatically…',
          engineConflict: true,
          activeEngine: 'livekit',
          activeTransportMode: existingSettings?.transportMode || DEFAULT_TRANSPORT_MODE,
        });
      }
    } catch {}
  }

  const effectiveEngine = currentCount > 0 && existingSettings?.engine === 'p2p'
    ? 'p2p'
    : (currentCount > 0 && existingSettings?.engine === 'turn' ? 'turn' : requestedEngine);

  // If room already escalated to LiveKit, redirect joining peer immediately
  if (currentCount > 0 && existingSettings?.engine === 'livekit' && LIVEKIT_ENABLED) {
    return res.status(409).json({
      error: 'Call scaled to LiveKit SFU for 4+ participants. Switching automatically…',
      escalateTo: 'livekit',
      activeEngine: 'livekit',
      activeTransportMode: existingSettings.transportMode || DEFAULT_TRANSPORT_MODE,
    });
  }

  const reqTransportMode = sanitizeTransportMode(body.transportMode, '');
  const resolvedTransport = currentCount > 0 && existingSettings?.transportMode
    ? existingSettings.transportMode
    : (reqTransportMode || existingSettings?.transportMode || DEFAULT_TRANSPORT_MODE);

  // Strictly enforce P2P cap = 2 and TURN Mesh cap < 4 (max 3), auto-escalating cleanly!
  const engineCap = effectiveEngine === 'p2p' ? 2 : TURN_MESH_CAP;
  if (currentCount >= engineCap) {
    const reason = effectiveEngine === 'p2p'
      ? 'P2P direct call expanded beyond 2 participants.'
      : 'TURN Mesh is limited to 3 participants (< 4).';
    const targetEngine = escalateMeshRoom(room, effectiveEngine, resolvedTransport, reason);
    if (targetEngine) {
      return res.status(409).json({
        error: `Scaling call to ${targetEngine === 'livekit' ? 'LiveKit SFU' : 'TURN Mesh'}…`,
        escalateTo: targetEngine,
        activeEngine: targetEngine,
        activeTransportMode: resolvedTransport,
        reason,
      });
    }
    return res.status(409).json({
      error: effectiveEngine === 'p2p'
        ? 'Direct P2P is limited to 2 participants. Enable LiveKit SFU or TURN on the server.'
        : 'TURN Mesh is limited to 3 participants. Enable LiveKit SFU on the server for 4–10 participant calls.',
    });
  }

  if (pendingInviteToken && !store.verifyInvite(pendingInviteToken, true)) {
    return res.status(401).json({ error: 'Invite link is invalid, expired, or has reached its usage limit.' });
  }

  if (currentCount === 0 || !existingSettings) {
    markRoomSettings(room, effectiveEngine, resolvedTransport);
  }
  const canonicalSettings = getRoomActiveSettings(room) || { engine: effectiveEngine, transportMode: DEFAULT_TRANSPORT_MODE, e2eeKeySize: E2EE_KEY_SIZE };

  const identity = `${isHost ? 'h' : 'u'}-${crypto.randomBytes(5).toString('hex')}`;
  const ticket = signTurnTicket({
    room,
    identity,
    name: displayName,
    role,
    uid: userId || '',
    maxParticipants: engineCap,
  });
  const hostToken = isHost ? signHostToken(room, identity, effectiveEngine) : null;

  return res.json({
    engine: effectiveEngine,
    wsUrl: resolveTurnWsUrl(req),
    ticket,
    room,
    identity,
    name: displayName,
    role,
    locked: lockedRooms.has(room),
    maxParticipants: engineCap,
    e2eeKeySize: canonicalSettings.e2eeKeySize,
    hostToken,
    iceServers: effectiveEngine === 'p2p' ? buildP2pIceServers() : buildMeshIceServers(identity),
    roomSettings: canonicalSettings,
    roomHasActivePeers: currentCount > 0,
    transport: {
      defaultMode: DEFAULT_TRANSPORT_MODE,
      forceMode: FORCE_TRANSPORT_MODE,
      turnTlsConfigured: TURN_TLS_ENABLED,
    },
  });
});

// ==================== ZERO-KNOWLEDGE GROUP CALL PROFILES, WEBINAR ROOMS & RINGING ====================
app.get('/api/rooms', requireUser, async (req, res) => {
  const rooms = store.listRoomsForUser(req.user.id);
  const list = await Promise.all(
    rooms.map(async (r) => {
      const active = getRoomActiveSettings(r.id);
      const turnCount = turnSignal.countParticipants(r.id);
      let lkCount = 0;
      if (turnCount === 0 && LIVEKIT_ENABLED && roomService) {
        try {
          const lkParts = await roomService.listParticipants(r.id);
          lkCount = Array.isArray(lkParts) ? lkParts.length : 0;
        } catch {}
      }
      const onlineCount = turnCount + lkCount;
      const liveEngine = turnCount > 0
        ? (active?.engine === 'p2p' ? 'p2p' : 'turn')
        : (lkCount > 0 ? 'livekit' : (active?.engine || r.engine));
      return {
        ...r,
        activeEngine: liveEngine,
        activeTransportMode: active?.transportMode || r.transportMode || DEFAULT_TRANSPORT_MODE,
        onlineCount,
      };
    })
  );
  res.json({ rooms: list });
});

app.post('/api/rooms', requireUser, (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rejectForbiddenKeys(body, res)) return;
  try {
    if (body.engine === 'p2p') {
      return res.status(400).json({ error: 'P2P engine is available only for 1:1 Direct Calls.' });
    }
    const kind = body.kind === 'group_call' ? 'group_call' : (body.kind === 'direct' ? 'direct' : 'webinar');
    const engine = body.engine === 'turn' && TURN_ENABLED ? 'turn' : (LIVEKIT_ENABLED ? 'livekit' : 'turn');
    const transportMode = sanitizeTransportMode(body.transportMode, DEFAULT_TRANSPORT_MODE);
    const visibility = kind === 'webinar' ? (body.visibility === 'members' ? 'members' : 'open') : 'members';
    const members = Array.isArray(body.members) ? body.members.map(String) : [];
    const maxParticipants = Math.max(2, Math.min(MAX_PARTICIPANTS, Number.parseInt(String(body.maxParticipants || MAX_PARTICIPANTS), 10) || MAX_PARTICIPANTS));
    const room = store.createRoom({
      id: body.id ? sanitizeRoom(body.id) : undefined,
      name: body.name,
      description: body.description || '',
      kind,
      visibility,
      engine,
      transportMode,
      maxParticipants,
      createdBy: req.user.id,
      members,
      keyEnvelopes: body.keyEnvelopes || {},
    });
    if (kind === 'webinar') {
      markRoomSettings(room.id, engine, transportMode);
    }
    const notifyPayload = {
      t: 'room:invite',
      roomId: room.id,
      kind: room.kind,
      name: room.name,
      engine: room.engine,
      transportMode: room.transportMode,
      fromName: req.user.displayName,
    };
    if (kind === 'webinar' && visibility === 'open') {
      eventsHub.broadcastAll({ t: 'room:updated', roomId: room.id }, req.user.id);
    } else {
      for (const uid of room.members) {
        if (uid === req.user.id) continue;
        eventsHub.sendToUser(uid, {
          ...notifyPayload,
          keyEnvelope: room.keyEnvelopes?.[uid] || null,
        });
      }
    }
    res.status(201).json({
      ok: true,
      room: {
        id: room.id,
        name: room.name,
        description: room.description,
        kind: room.kind,
        visibility: room.visibility,
        engine: room.engine,
        transportMode: room.transportMode,
        maxParticipants: room.maxParticipants,
        createdBy: room.createdBy,
        members: room.members,
      },
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Creator-only RBAC: update room / group_call metadata & protocol settings
app.post('/api/rooms/:id/update', requireUser, (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rejectForbiddenKeys(body, res)) return;
  const room = store.getRoom(req.params.id);
  if (!room) return res.status(404).json({ error: 'Room not found.' });
  if (room.createdBy !== req.user.id) {
    return res.status(403).json({ error: 'Only the creator can edit this room or group.' });
  }
  try {
    if (body.engine === 'turn' && !TURN_ENABLED) {
      return res.status(400).json({ error: 'TURN engine is disabled on this server.' });
    }
    if (body.engine === 'livekit' && !LIVEKIT_ENABLED) {
      return res.status(400).json({ error: 'LiveKit engine is disabled on this server.' });
    }
    const maxP = body.maxParticipants !== undefined
      ? Math.max(2, Math.min(MAX_PARTICIPANTS, Number.parseInt(String(body.maxParticipants), 10) || MAX_PARTICIPANTS))
      : undefined;
    const updated = store.updateRoom(room.id, {
      name: body.name,
      description: body.description,
      engine: body.engine,
      transportMode: body.transportMode,
      visibility: body.visibility,
      maxParticipants: maxP,
    });
    if (updated.kind === 'webinar' && turnSignal.countParticipants(updated.id) === 0) {
      markRoomSettings(updated.id, updated.engine, updated.transportMode);
    }
    eventsHub.broadcastAll({ t: 'room:updated', roomId: updated.id });
    res.json({ ok: true, room: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Creator-only RBAC: add member to GROUP CALL or GROUP WEBINAR ROOM
app.post('/api/rooms/:id/members', requireUser, (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rejectForbiddenKeys(body, res)) return;
  const room = store.getRoom(req.params.id);
  if (!room) return res.status(404).json({ error: 'Room not found.' });
  if (room.createdBy !== req.user.id) {
    return res.status(403).json({ error: 'Only the creator can add or manage members.' });
  }
  const targetUserId = String(body.userId || '');
  if (!targetUserId) return res.status(400).json({ error: 'userId is required.' });
  try {
    const updated = store.addRoomMember(room.id, targetUserId, body.keyEnvelope || null);
    const active = getRoomActiveSettings(updated.id);
    eventsHub.sendToUser(targetUserId, {
      t: 'room:invite',
      roomId: updated.id,
      kind: updated.kind,
      name: updated.name,
      engine: active?.engine || updated.engine,
      transportMode: active?.transportMode || updated.transportMode || DEFAULT_TRANSPORT_MODE,
      fromName: req.user.displayName,
      keyEnvelope: updated.keyEnvelopes?.[targetUserId] || null,
    });
    eventsHub.broadcastAll({ t: 'room:updated', roomId: updated.id });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Creator-only RBAC: remove member from GROUP CALL or GROUP WEBINAR ROOM
app.delete('/api/rooms/:id/members/:userId', requireUser, (req, res) => {
  const room = store.getRoom(req.params.id);
  if (!room) return res.status(404).json({ error: 'Room not found.' });
  if (room.createdBy !== req.user.id) {
    return res.status(403).json({ error: 'Only the creator can remove members.' });
  }
  try {
    const targetId = String(req.params.userId || '');
    store.removeRoomMember(room.id, targetId);
    eventsHub.sendToUser(targetId, { t: 'room:member_removed', roomId: room.id, name: room.name });
    eventsHub.broadcastAll({ t: 'room:updated', roomId: room.id });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Open-webinar zero-knowledge ECDH key request / share relay (server never sees plaintext keys)
app.post('/api/rooms/:id/request-key', requireUser, (req, res) => {
  const room = store.getRoom(req.params.id);
  if (!room) return res.status(404).json({ error: 'Room not found.' });
  if (room.kind !== 'webinar' || room.visibility !== 'open') {
    if (room.createdBy !== req.user.id && !room.members.includes(req.user.id)) {
      return res.status(403).json({ error: 'This room is members-only.' });
    }
  }
  const pub = req.user.pubKeyJwk;
  if (!pub) return res.status(400).json({ error: 'Register your device encryption key first.' });
  let notified = false;
  const targets = new Set([room.createdBy, ...room.members]);
  for (const uid of targets) {
    if (uid === req.user.id) continue;
    if (room.keyEnvelopes?.[uid] && eventsHub.isOnline(uid)) {
      eventsHub.sendToUser(uid, {
        t: 'room:key_request',
        roomId: room.id,
        requesterId: req.user.id,
        requesterName: req.user.displayName,
        requesterPubJwk: pub,
      });
      notified = true;
    }
  }
  res.json({ ok: true, notified });
});

app.post('/api/rooms/:id/share-key', requireUser, (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rejectForbiddenKeys(body, res)) return;
  const room = store.getRoom(req.params.id);
  if (!room) return res.status(404).json({ error: 'Room not found.' });
  const isAuthorizedSharer =
    room.createdBy === req.user.id ||
    room.members.includes(req.user.id) ||
    Boolean(room.keyEnvelopes?.[req.user.id]);
  if (!isAuthorizedSharer) {
    return res.status(403).json({ error: 'Not authorized to share this room key.' });
  }
  const targetUserId = String(body.targetUserId || '');
  if (!targetUserId) return res.status(400).json({ error: 'targetUserId is required.' });
  try {
    const updated = store.setRoomKeyEnvelope(room.id, targetUserId, body.keyEnvelope);
    eventsHub.sendToUser(targetUserId, {
      t: 'room:key_share',
      roomId: updated.id,
      keyEnvelope: updated.keyEnvelopes?.[targetUserId] || null,
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Creator OR Admin may delete a room/group (confirmed by operator policy)
app.delete('/api/rooms/:id', requireUser, (req, res) => {
  const room = store.getRoom(req.params.id);
  if (!room) return res.status(404).json({ error: 'Room not found.' });
  if (room.createdBy !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Only room creator or admin can delete this room.' });
  }
  store.deleteRoom(room.id);
  activeRoomSettings.delete(room.id);
  eventsHub.broadcastAll({ t: 'room:deleted', roomId: room.id });
  res.json({ ok: true });
});

function resolveCallEngine(requested, { allowP2p = false } = {}) {
  if (requested === 'p2p' && allowP2p && P2P_DIRECT_ENABLED) return 'p2p';
  if (requested === 'turn' && TURN_ENABLED) return 'turn';
  if (LIVEKIT_ENABLED) return 'livekit';
  if (TURN_ENABLED) return 'turn';
  return 'livekit';
}

function scheduleCallTimeout(callId) {
  setTimeout(() => {
    const c = activeCalls.get(callId);
    if (c && c.status === 'ringing') {
      c.status = 'missed';
      eventsHub.sendToUser(c.callerId, { t: 'call:missed', callId });
      eventsHub.sendToUser(c.calleeId, { t: 'call:cancel', callId });
      activeCalls.delete(callId);
    }
  }, 45_000).unref?.();
}

// Ring a registered user (1:1 direct call OR add teammate to live call)
app.post('/api/calls/ring', requireUser, (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rejectForbiddenKeys(body, res)) return;
  const calleeId = String(body.calleeId || '');
  const room = sanitizeRoom(body.room) || `call-${crypto.randomBytes(4).toString('hex')}`;
  const isGroupInvite = Boolean(body.isGroupInvite);
  const requestedEngine = resolveCallEngine(body.engine, { allowP2p: !isGroupInvite });
  const requestedTransport = sanitizeTransportMode(body.transportMode, DEFAULT_TRANSPORT_MODE);
  const existing = getRoomActiveSettings(room);
  const engine = isGroupInvite && existing?.engine ? existing.engine : requestedEngine;
  const transportMode = isGroupInvite && existing?.transportMode ? existing.transportMode : requestedTransport;
  const callee = store.findUserById(calleeId);
  if (!callee) return res.status(404).json({ error: 'User not found.' });
  if (callee.id === req.user.id) return res.status(400).json({ error: 'Cannot call yourself.' });

  const keyEnvelope = body.keyEnvelope || null;
  if (keyEnvelope && ('d' in (keyEnvelope.senderPubJwk || {}))) {
    return res.status(400).json({ error: 'Private key material rejected.' });
  }

  const callId = `call_${crypto.randomBytes(6).toString('hex')}`;
  const call = {
    id: callId,
    room,
    roomName: sanitizeDisplayName(body.roomName) || `${req.user.displayName}'s call`,
    engine,
    transportMode,
    callerId: req.user.id,
    callerName: req.user.displayName,
    callerAvatarUpdatedAt: req.user.avatar?.updatedAt || 0,
    calleeId: callee.id,
    video: body.video !== false,
    isGroupInvite,
    isGroupCall: false,
    status: 'ringing',
    createdAt: Date.now(),
  };
  activeCalls.set(callId, call);
  markRoomSettings(room, engine, transportMode);

  const delivered = eventsHub.sendToUser(callee.id, {
    t: 'call:ring',
    call,
    keyEnvelope,
  });
  scheduleCallTimeout(callId);

  res.status(201).json({ ok: true, call, delivered, online: eventsHub.isOnline(callee.id) });
});

// Simultaneous GROUP CALL ringing (all members ring at once into an auto-generated room)
app.post('/api/calls/ring-group', requireUser, (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rejectForbiddenKeys(body, res)) return;
  const calleeIdsRaw = Array.isArray(body.calleeIds) ? body.calleeIds : [];
  const uniqueIds = Array.from(new Set(calleeIdsRaw.map(String))).filter((uid) => uid && uid !== req.user.id);
  if (uniqueIds.length === 0) {
    return res.status(400).json({ error: 'Select at least one member to call.' });
  }
  if (uniqueIds.length >= MAX_PARTICIPANTS) {
    return res.status(400).json({ error: `Group call cannot exceed ${MAX_PARTICIPANTS} participants.` });
  }

  const room = sanitizeRoom(body.room) || `gcall-${crypto.randomBytes(4).toString('hex')}`;
  const groupName = sanitizeDisplayName(body.groupName) || 'Group Call';
  const transportMode = sanitizeTransportMode(body.transportMode, DEFAULT_TRANSPORT_MODE);
  let engine = resolveCallEngine(body.engine, { allowP2p: false });
  // Auto-upgrade group calls of 4+ total peers (caller + 3+ callees) to LiveKit SFU
  if (engine === 'turn' && uniqueIds.length + 1 >= 4) {
    if (LIVEKIT_ENABLED) engine = 'livekit';
    else return res.status(409).json({ error: 'TURN Mesh is limited to 3 participants. Enable LiveKit SFU on the server for 4–10 participant calls.' });
  }

  const envelopes = body.keyEnvelopes && typeof body.keyEnvelopes === 'object' ? body.keyEnvelopes : {};
  markRoomSettings(room, engine, transportMode);

  const results = [];
  for (const calleeId of uniqueIds) {
    const callee = store.findUserById(calleeId);
    if (!callee) continue;
    const env = envelopes[calleeId] || null;
    if (env && ('d' in (env.senderPubJwk || {}))) {
      return res.status(400).json({ error: 'Private key material rejected.' });
    }
    const callId = `call_${crypto.randomBytes(6).toString('hex')}`;
    const call = {
      id: callId,
      room,
      roomName: groupName,
      groupName,
      engine,
      transportMode,
      callerId: req.user.id,
      callerName: req.user.displayName,
      callerAvatarUpdatedAt: req.user.avatar?.updatedAt || 0,
      calleeId: callee.id,
      video: body.video !== false,
      isGroupInvite: true,
      isGroupCall: true,
      status: 'ringing',
      createdAt: Date.now(),
    };
    activeCalls.set(callId, call);
    const delivered = eventsHub.sendToUser(callee.id, { t: 'call:ring', call, keyEnvelope: env });
    scheduleCallTimeout(callId);
    results.push({ userId: callee.id, callId, delivered, online: eventsHub.isOnline(callee.id) });
  }

  res.status(201).json({ ok: true, room, engine, transportMode, calls: results });
});

app.post('/api/calls/answer', requireUser, (req, res) => {
  const callId = String(req.body?.callId || '');
  const call = activeCalls.get(callId);
  if (!call || call.calleeId !== req.user.id) return res.status(404).json({ error: 'Call not found or expired.' });
  call.status = 'accepted';

  let escalateTo = null;
  let effectiveEngine = call.engine;
  const active = getRoomActiveSettings(call.room);
  const currentMeshCount = turnSignal.countParticipants(call.room);
  const roomEngine = active?.engine || call.engine;
  const roomTransport = active?.transportMode || call.transportMode || DEFAULT_TRANSPORT_MODE;

  // Escalate cleanly right when the 3rd peer answers P2P or 4th peer answers TURN
  if (
    (roomEngine === 'p2p' && currentMeshCount >= 2) ||
    (roomEngine === 'turn' && currentMeshCount >= TURN_MESH_CAP)
  ) {
    const reason = roomEngine === 'p2p'
      ? 'P2P direct call expanded beyond 2 participants.'
      : 'TURN Mesh reached 4 participants; scaling to LiveKit SFU.';
    const target = escalateMeshRoom(call.room, roomEngine, roomTransport, reason);
    if (!target) {
      activeCalls.delete(callId);
      return res.status(409).json({
        error: roomEngine === 'p2p'
          ? 'Direct P2P is limited to 2 participants. Enable LiveKit SFU or TURN on the server.'
          : 'TURN Mesh is limited to 3 participants. Enable LiveKit SFU on the server for 4–10 participants.',
      });
    }
    escalateTo = target;
    effectiveEngine = target;
  } else if (active?.engine === 'livekit' && call.engine !== 'livekit') {
    effectiveEngine = 'livekit';
  }

  eventsHub.sendToUser(call.callerId, {
    t: 'call:accepted',
    callId,
    room: call.room,
    engine: effectiveEngine,
    transportMode: roomTransport,
    escalateTo,
    byName: req.user.displayName,
  });
  activeCalls.delete(callId);
  res.json({
    ok: true,
    call: { ...call, engine: effectiveEngine, transportMode: roomTransport },
    escalateTo,
  });
});

app.post('/api/calls/decline', requireUser, (req, res) => {
  const callId = String(req.body?.callId || '');
  const call = activeCalls.get(callId);
  if (!call || call.calleeId !== req.user.id) return res.status(404).json({ error: 'Call not found.' });
  call.status = 'declined';
  eventsHub.sendToUser(call.callerId, { t: 'call:declined', callId, byName: req.user.displayName });
  activeCalls.delete(callId);
  res.json({ ok: true });
});

app.post('/api/calls/cancel', requireUser, (req, res) => {
  const callId = String(req.body?.callId || '');
  const call = activeCalls.get(callId);
  if (!call || call.callerId !== req.user.id) return res.status(404).json({ error: 'Call not found.' });
  call.status = 'cancelled';
  eventsHub.sendToUser(call.calleeId, { t: 'call:cancel', callId });
  activeCalls.delete(callId);
  res.json({ ok: true });
});

// ==================== HOST MODERATION (DUAL-ENGINE) ====================
app.post('/api/host/lock', requireHost, (req, res) => {
  const locked = Boolean(req.body?.locked);
  const room = req.hostSession.r;
  if (locked) lockedRooms.add(room);
  else lockedRooms.delete(room);
  res.json({ ok: true, room, locked });
});

app.post('/api/host/mute', requireHost, async (req, res) => {
  const room = req.hostSession.r;
  const engine = req.hostSession.e || 'livekit';
  const identity = typeof req.body?.identity === 'string' ? req.body.identity.trim() : '';
  const trackSid = typeof req.body?.trackSid === 'string' ? req.body.trackSid.trim() : '';
  const muted = req.body?.muted !== false;
  if (!identity) return res.status(400).json({ error: 'Participant identity is required.' });

  if (engine === 'turn' || engine === 'p2p') {
    turnSignal.muteParticipant(room, identity, muted);
    return res.json({ ok: true });
  }
  if (!roomService || !trackSid) {
    return res.status(400).json({ error: 'Participant identity and trackSid are required.' });
  }
  try {
    await roomService.mutePublishedTrack(room, identity, trackSid, muted);
    return res.json({ ok: true });
  } catch (err) {
    console.warn('mutePublishedTrack failed:', err?.code || err?.name || 'error');
    return res.status(502).json({ error: 'Failed to update participant mute state.' });
  }
});

app.post('/api/host/mute-all', requireHost, async (req, res) => {
  const room = req.hostSession.r;
  const engine = req.hostSession.e || 'livekit';
  if (engine === 'turn' || engine === 'p2p') {
    const mutedCount = turnSignal.muteAll(room, req.hostSession.i);
    return res.json({ ok: true, mutedCount });
  }
  if (!roomService) return res.status(502).json({ error: 'LiveKit service unavailable.' });
  try {
    const participants = await roomService.listParticipants(room);
    let mutedCount = 0;
    for (const p of participants || []) {
      if (p.identity === req.hostSession.i) continue;
      for (const track of p.tracks || []) {
        if (track.type === TrackType.AUDIO && track.source === TrackSource.MICROPHONE && !track.muted) {
          await roomService.mutePublishedTrack(room, p.identity, track.sid, true).catch(() => {});
          mutedCount += 1;
        }
      }
    }
    return res.json({ ok: true, mutedCount });
  } catch (err) {
    console.warn('mute-all failed:', err?.code || err?.name || 'error');
    return res.status(502).json({ error: 'Failed to mute participants.' });
  }
});

app.post('/api/host/kick', requireHost, async (req, res) => {
  const room = req.hostSession.r;
  const engine = req.hostSession.e || 'livekit';
  const identity = typeof req.body?.identity === 'string' ? req.body.identity.trim() : '';
  if (!identity || identity === req.hostSession.i) {
    return res.status(400).json({ error: 'Invalid participant identity.' });
  }
  if (engine === 'turn' || engine === 'p2p') {
    const ok = turnSignal.kickParticipant(room, identity);
    return res.json({ ok });
  }
  if (!roomService) return res.status(502).json({ error: 'LiveKit service unavailable.' });
  try {
    await roomService.removeParticipant(room, identity);
    return res.json({ ok: true });
  } catch (err) {
    console.warn('removeParticipant failed:', err?.code || err?.name || 'error');
    return res.status(502).json({ error: 'Failed to remove participant from room.' });
  }
});

// ==================== LIGHTWEIGHT E2EE COMPANION MESSENGER ====================
app.post('/api/messages/pubkey', requireUser, (req, res) => {
  try {
    const saved = store.setUserPubKey(req.user.id, req.body?.pubKeyJwk);
    eventsHub.broadcastAll({ t: 'peers:changed' }, req.user.id);
    res.json({ ok: true, ...saved });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/messages/peers', requireUser, (req, res) => {
  const onlineSet = new Set(eventsHub.getOnlineUserIds());
  const peers = store.listMessengerPeers(req.user.id).map((p) => ({
    ...p,
    online: onlineSet.has(p.id),
  }));
  res.json({ peers });
});

app.post('/api/messages/send', requireUser, (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  for (const field of FORBIDDEN_PLAINTEXT_MSG_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      return res.status(400).json({
        error: 'Plaintext messages are forbidden. Encrypt client-side with ECDH+AES-256-GCM.',
      });
    }
  }
  if (rejectForbiddenKeys(body, res)) return;

  try {
    const saved = store.saveEncryptedMessage({
      from: req.user.id,
      to: String(body.to || ''),
      ciphertext: body.ciphertext,
      iv: body.iv,
      senderPubJwk: body.senderPubJwk,
    });
    eventsHub.sendToUser(saved.to, { t: 'dm:new', from: saved.from, messageId: saved.id });
    res.status(201).json({ ok: true, message: saved });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/messages/inbox', requireUser, (req, res) => {
  const peerId = String(req.query.with || '');
  const since = Number(req.query.since || 0);
  if (!peerId) return res.status(400).json({ error: 'Query param "with" is required.' });
  res.json({ messages: store.getEncryptedMessages(req.user.id, peerId, since) });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use((err, _req, res, _next) => {
  if (err && (err.type === 'entity.too.large' || err.status === 413)) {
    return res.status(413).json({ error: 'Payload too large (avatars are limited to 4 MB).' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON payload.' });
  }
  return res.status(500).json({ error: 'Internal server error.' });
});

server.listen(PORT, HOST, () => {
  console.log(
    `webinar-lk-web v${VERSION} listening on http://${HOST}:${PORT} ` +
    `(mode=${AUTH_MODE}, webClient=${WEB_CLIENT_ENABLED}, livekit=${LIVEKIT_ENABLED}, turn=${TURN_ENABLED}, p2p=${P2P_DIRECT_ENABLED}, maxP=${MAX_PARTICIPANTS}, turnCap=${TURN_MESH_CAP}, e2eeKeySize=${E2EE_KEY_SIZE}, defaultEngine=${DEFAULT_CALL_ENGINE}, needsAdminSetup=${!store.hasUsers()})`
  );
  if (AUTH_MODE !== 'guest' && !store.hasUsers()) {
    console.log(`Initial Admin Setup Pairing Code: ${store.getPairingCode()} (enter once in the client UI to create the admin account)`);
  }
});
