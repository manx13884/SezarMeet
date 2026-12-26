import crypto from 'node:crypto';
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

const VERSION = '3.6.0';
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

const MAX_PARTICIPANTS = Math.max(2, Math.min(16, Number.parseInt(process.env.MAX_PARTICIPANTS || '4', 10)));
const DEFAULT_ROOM = sanitizeRoom(process.env.DEFAULT_ROOM || 'team-room') || 'team-room';
const ALLOW_CUSTOM_ROOMS = (process.env.ALLOW_CUSTOM_ROOMS || 'true').toLowerCase() === 'true';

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

function signTurnTicket({ room, identity, name, role }) {
  return hmacSign(TURN_TICKET_SECRET, {
    k: 'turn',
    r: room,
    i: identity,
    n: name,
    role,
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

function getRoomActiveSettings(room) {
  const entry = activeRoomSettings.get(room);
  if (entry && Date.now() - entry.updatedAt < 4 * 60 * 60 * 1000) {
    return { engine: entry.engine, transportMode: entry.transportMode };
  }
  const stored = store.getRoom(room);
  if (stored?.engine) {
    return {
      engine: stored.engine,
      transportMode: sanitizeTransportMode(stored.transportMode, DEFAULT_TRANSPORT_MODE),
    };
  }
  return null;
}

function getRoomActiveEngine(room) {
  return getRoomActiveSettings(room)?.engine || null;
}

function markRoomSettings(room, engine, transportMode) {
  const prev = activeRoomSettings.get(room);
  activeRoomSettings.set(room, {
    engine: engine === 'turn' ? 'turn' : 'livekit',
    transportMode: sanitizeTransportMode(transportMode, prev?.transportMode || DEFAULT_TRANSPORT_MODE),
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
    e2eeKeySize: 256,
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
        maxMeshParticipants: Math.min(4, MAX_PARTICIPANTS),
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
    store.updateUserPassword(req.params.id, String(req.body?.newPassword || ''));
    res.json({ ok: true });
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

  // Prevent engine mismatch conflicts: if room is already active on TURN, tell client to switch cleanly
  const existingSettings = getRoomActiveSettings(room);
  const existingTurnCount = turnSignal.countParticipants(room);
  if (TURN_ENABLED && body.forceEngine !== true && existingTurnCount > 0) {
    return res.status(409).json({
      error: 'This room is active on TURN/TURNS. Switching automatically…',
      engineConflict: true,
      activeEngine: 'turn',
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
  const canonicalSettings = getRoomActiveSettings(room) || { engine: 'livekit', transportMode: DEFAULT_TRANSPORT_MODE };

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

// ==================== REALTIME PRESENCE & CALL EVENTS WS + TURN/TURNS SIGNALING ====================
const server = http.createServer(app);
const turnSignal = attachTurnSignaling(server, {
  path: '/turn-rtc',
  verifyTicket: verifyTurnTicket,
  maxParticipants: Math.min(4, MAX_PARTICIPANTS),
  lockedRooms,
});
const eventsHub = attachEventsHub(server, {
  path: '/events',
  verifyUserSession,
});

app.post('/api/turn/session', async (req, res) => {
  if (!TURN_ENABLED) {
    return res.status(403).json({ error: 'TURN/TURNS engine is disabled on this server. Switch to LiveKit.' });
  }
  const ip = getClientIp(req);
  if (!checkRateLimit(ip, 'turn-session', 25, 60_000)) {
    return res.status(429).json({ error: 'Too many attempts. Please wait a minute.' });
  }
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rejectForbiddenKeys(body, res)) return;

  const auth = authorizeJoinBody(req, body, res);
  if (!auth) return;
  const { role, isHost, displayName, room, pendingInviteToken } = auth;

  // Prevent engine mismatch conflicts: if room is already active on LiveKit, auto-direct client there
  const existingSettings = getRoomActiveSettings(room);
  if (LIVEKIT_ENABLED && roomService && body.forceEngine !== true && turnSignal.countParticipants(room) === 0) {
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

  const meshCap = Math.min(4, MAX_PARTICIPANTS);
  const currentCount = turnSignal.countParticipants(room);
  if (currentCount >= meshCap && !isHost) {
    return res.status(403).json({ error: `TURN mesh capacity (${meshCap}) is full.` });
  }
  if (currentCount >= meshCap + 1 && isHost) {
    return res.status(403).json({ error: 'Room capacity is full.' });
  }

  if (pendingInviteToken && !store.verifyInvite(pendingInviteToken, true)) {
    return res.status(401).json({ error: 'Invite link is invalid, expired, or has reached its usage limit.' });
  }

  const reqTransportMode = sanitizeTransportMode(body.transportMode, '');
  if (currentCount === 0 || !existingSettings) {
    markRoomSettings(room, 'turn', reqTransportMode || existingSettings?.transportMode || DEFAULT_TRANSPORT_MODE);
  } else if (existingSettings.engine !== 'turn') {
    markRoomSettings(room, 'turn', existingSettings.transportMode || reqTransportMode || DEFAULT_TRANSPORT_MODE);
  }
  const canonicalSettings = getRoomActiveSettings(room) || { engine: 'turn', transportMode: DEFAULT_TRANSPORT_MODE };

  const identity = `${isHost ? 'h' : 'u'}-${crypto.randomBytes(5).toString('hex')}`;
  const ticket = signTurnTicket({ room, identity, name: displayName, role });
  const hostToken = isHost ? signHostToken(room, identity, 'turn') : null;

  return res.json({
    engine: 'turn',
    wsUrl: resolveTurnWsUrl(req),
    ticket,
    room,
    identity,
    name: displayName,
    role,
    locked: lockedRooms.has(room),
    maxParticipants: meshCap,
    hostToken,
    iceServers: buildMeshIceServers(identity),
    roomSettings: canonicalSettings,
    roomHasActivePeers: currentCount > 0,
    transport: {
      defaultMode: DEFAULT_TRANSPORT_MODE,
      forceMode: FORCE_TRANSPORT_MODE,
      turnTlsConfigured: TURN_TLS_ENABLED,
    },
  });
});

// ==================== ZERO-KNOWLEDGE GROUP ROOMS & 1:1 CALL RINGING ====================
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
      const liveEngine = turnCount > 0 ? 'turn' : (lkCount > 0 ? 'livekit' : (active?.engine || r.engine));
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
    const engine = body.engine === 'turn' && TURN_ENABLED ? 'turn' : (LIVEKIT_ENABLED ? 'livekit' : 'turn');
    const transportMode = sanitizeTransportMode(body.transportMode, DEFAULT_TRANSPORT_MODE);
    const members = Array.isArray(body.members) ? body.members.map(String) : [];
    const room = store.createRoom({
      id: body.id ? sanitizeRoom(body.id) : undefined,
      name: body.name,
      kind: body.kind === 'direct' ? 'direct' : 'group',
      engine,
      transportMode,
      createdBy: req.user.id,
      members,
      keyEnvelopes: body.keyEnvelopes || {},
    });
    markRoomSettings(room.id, engine, transportMode);
    for (const uid of room.members) {
      if (uid === req.user.id) continue;
      eventsHub.sendToUser(uid, {
        t: 'room:invite',
        roomId: room.id,
        name: room.name,
        engine: room.engine,
        transportMode: room.transportMode,
        fromName: req.user.displayName,
        keyEnvelope: room.keyEnvelopes?.[uid] || null,
      });
    }
    res.status(201).json({
      ok: true,
      room: { id: room.id, name: room.name, engine: room.engine, transportMode: room.transportMode, members: room.members },
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/rooms/:id/members', requireUser, (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rejectForbiddenKeys(body, res)) return;
  const room = store.getRoom(req.params.id);
  if (!room) return res.status(404).json({ error: 'Room not found.' });
  if (!room.members.includes(req.user.id) && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Only room members can invite others.' });
  }
  const targetUserId = String(body.userId || '');
  if (!targetUserId) return res.status(400).json({ error: 'userId is required.' });
  try {
    const updated = store.addRoomMember(room.id, targetUserId, body.keyEnvelope || null);
    const active = getRoomActiveSettings(updated.id);
    eventsHub.sendToUser(targetUserId, {
      t: 'room:invite',
      roomId: updated.id,
      name: updated.name,
      engine: active?.engine || updated.engine,
      transportMode: active?.transportMode || updated.transportMode || DEFAULT_TRANSPORT_MODE,
      fromName: req.user.displayName,
      keyEnvelope: updated.keyEnvelopes?.[targetUserId] || null,
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/rooms/:id', requireUser, (req, res) => {
  const room = store.getRoom(req.params.id);
  if (!room) return res.status(404).json({ error: 'Room not found.' });
  if (room.createdBy !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Only room creator or admin can delete this room.' });
  }
  store.deleteRoom(room.id);
  activeRoomSettings.delete(room.id);
  for (const uid of room.members) {
    eventsHub.sendToUser(uid, { t: 'room:deleted', roomId: room.id });
  }
  res.json({ ok: true });
});

// Ring a registered user (1:1 direct call OR add teammate to live group call)
app.post('/api/calls/ring', requireUser, (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (rejectForbiddenKeys(body, res)) return;
  const calleeId = String(body.calleeId || '');
  const room = sanitizeRoom(body.room) || `call-${crypto.randomBytes(4).toString('hex')}`;
  const requestedEngine = body.engine === 'turn' && TURN_ENABLED ? 'turn' : (LIVEKIT_ENABLED ? 'livekit' : 'turn');
  const requestedTransport = sanitizeTransportMode(body.transportMode, DEFAULT_TRANSPORT_MODE);
  const isGroupInvite = Boolean(body.isGroupInvite);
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
    calleeId: callee.id,
    video: body.video !== false,
    isGroupInvite,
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

  setTimeout(() => {
    const c = activeCalls.get(callId);
    if (c && c.status === 'ringing') {
      c.status = 'missed';
      eventsHub.sendToUser(c.callerId, { t: 'call:missed', callId });
      eventsHub.sendToUser(c.calleeId, { t: 'call:cancel', callId });
      activeCalls.delete(callId);
    }
  }, 45_000).unref?.();

  res.status(201).json({ ok: true, call, delivered, online: eventsHub.isOnline(callee.id) });
});

app.post('/api/calls/answer', requireUser, (req, res) => {
  const callId = String(req.body?.callId || '');
  const call = activeCalls.get(callId);
  if (!call || call.calleeId !== req.user.id) return res.status(404).json({ error: 'Call not found or expired.' });
  call.status = 'accepted';
  eventsHub.sendToUser(call.callerId, {
    t: 'call:accepted',
    callId,
    room: call.room,
    engine: call.engine,
    transportMode: call.transportMode,
    byName: req.user.displayName,
  });
  activeCalls.delete(callId);
  res.json({ ok: true, call });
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

  if (engine === 'turn') {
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
  if (engine === 'turn') {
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
  if (engine === 'turn') {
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

server.listen(PORT, HOST, () => {
  console.log(
    `webinar-lk-web v${VERSION} listening on http://${HOST}:${PORT} ` +
    `(mode=${AUTH_MODE}, webClient=${WEB_CLIENT_ENABLED}, livekit=${LIVEKIT_ENABLED}, turn=${TURN_ENABLED}, defaultEngine=${DEFAULT_CALL_ENGINE}, needsAdminSetup=${!store.hasUsers()})`
  );
  if (AUTH_MODE !== 'guest' && !store.hasUsers()) {
    console.log(`Initial Admin Setup Pairing Code: ${store.getPairingCode()} (enter once in the client UI to create the admin account)`);
  }
});
