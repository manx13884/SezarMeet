import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, 'public');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number.parseInt(process.env.PORT || '18440', 10);
const LIVEKIT_INTERNAL_URL = process.env.LIVEKIT_INTERNAL_URL || 'http://127.0.0.1:18880';
const LIVEKIT_PUBLIC_URL = process.env.LIVEKIT_PUBLIC_URL || '';
const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY || '';
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET || '';
const HOST_PASSWORD = process.env.HOST_PASSWORD || '';
const GUEST_PASSWORD = process.env.GUEST_PASSWORD || '';
const MAX_PARTICIPANTS = Math.max(2, Math.min(16, Number.parseInt(process.env.MAX_PARTICIPANTS || '4', 10)));
const DEFAULT_ROOM = sanitizeRoom(process.env.DEFAULT_ROOM || 'team-room') || 'team-room';
const ALLOW_CUSTOM_ROOMS = (process.env.ALLOW_CUSTOM_ROOMS || 'true').toLowerCase() === 'true';

// Ephemeral HMAC key for short-lived host action tokens (never leaves server memory)
const HOST_SESSION_SECRET = crypto.randomBytes(32);

if (!LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) {
  console.error('FATAL: LIVEKIT_API_KEY and LIVEKIT_API_SECRET must be set.');
  process.exit(1);
}
if (!HOST_PASSWORD) {
  console.error('FATAL: HOST_PASSWORD must be set.');
  process.exit(1);
}

const roomService = new RoomServiceClient(
  LIVEKIT_INTERNAL_URL,
  LIVEKIT_API_KEY,
  LIVEKIT_API_SECRET
);

// In-memory state (minimal, zero disk persistence)
const lockedRooms = new Set();
const rateLimitBuckets = new Map();
const FORBIDDEN_E2EE_FIELDS = ['e2eeKey', 'encryptionKey', 'sharedKey', 'roomKey', 'passphrase', 'secretKey'];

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

function safeEqual(input, expected) {
  if (typeof input !== 'string' || typeof expected !== 'string' || expected.length === 0) {
    return false;
  }
  const a = crypto.createHash('sha256').update(input, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

function checkRateLimit(ip, bucket = 'auth', maxAttempts = 20, windowMs = 60_000) {
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const entry = rateLimitBuckets.get(key);
  if (!entry || now >= entry.resetAt) {
    rateLimitBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxAttempts) {
    return false;
  }
  entry.count += 1;
  return true;
}

// Periodically prune expired rate-limit entries
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitBuckets.entries()) {
    if (now >= entry.resetAt) rateLimitBuckets.delete(key);
  }
}, 120_000).unref();

function signHostToken(room, identity) {
  const payload = Buffer.from(
    JSON.stringify({
      r: room,
      i: identity,
      exp: Date.now() + 6 * 60 * 60 * 1000,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', HOST_SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyHostToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', HOST_SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  if (!safeEqual(sig, expectedSig)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || typeof data.r !== 'string' || typeof data.exp !== 'number') return null;
    if (Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

function resolvePublicLiveKitUrl(req) {
  if (LIVEKIT_PUBLIC_URL) return LIVEKIT_PUBLIC_URL;
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'wss' : 'ws';
  const host = req.headers.host || `127.0.0.1:${PORT}`;
  return `${proto}://${host}`;
}

function getClientIp(req) {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function requireHost(req, res, next) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const session = verifyHostToken(token);
  if (!session) {
    return res.status(403).json({ error: 'دسترسی میزبان نامعتبر یا منقضی شده است.' });
  }
  req.hostSession = session;
  next();
}

const app = express();
app.set('trust proxy', 'loopback');
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self)');
  next();
});

app.use(express.json({ limit: '32kb' }));

// Static assets (including local livekit-client bundle & E2EE worker)
app.use(
  '/vendor',
  express.static(path.join(publicDir, 'vendor'), {
    maxAge: '1d',
    immutable: false,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      }
    },
  })
);
app.use(express.static(publicDir, { maxAge: '1h' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'webinar-lk-web' });
});

app.get('/api/config', (_req, res) => {
  res.json({
    defaultRoom: DEFAULT_ROOM,
    allowCustomRooms: ALLOW_CUSTOM_ROOMS,
    maxParticipants: MAX_PARTICIPANTS,
    requiresPassword: true,
    e2eeRequired: true,
    e2eeKeySize: 256,
  });
});

app.post('/api/token', async (req, res) => {
  const ip = getClientIp(req);
  if (!checkRateLimit(ip, 'token', 20, 60_000)) {
    return res.status(429).json({ error: 'تعداد تلاش‌ها زیاد است. کمی صبر کنید.' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};

  // Strictly enforce zero-knowledge: refuse any payload attempting to send E2EE keys to server
  for (const field of FORBIDDEN_E2EE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(body, field)) {
      return res.status(400).json({
        error: 'کلید رمزنگاری سراسری (E2EE) هرگز نباید به سرور ارسال شود.',
      });
    }
  }

  const name = sanitizeDisplayName(body.name);
  const password = typeof body.password === 'string' ? body.password : '';
  const requestedRoom = ALLOW_CUSTOM_ROOMS ? sanitizeRoom(body.room) : DEFAULT_ROOM;
  const room = requestedRoom || DEFAULT_ROOM;

  if (!name || name.length < 2) {
    return res.status(400).json({ error: 'نام نمایشی باید حداقل ۲ کاراکتر باشد.' });
  }
  if (ALLOW_CUSTOM_ROOMS && body.room && !requestedRoom) {
    return res.status(400).json({
      error: 'نام اتاق فقط می‌تواند شامل حروف انگلیسی کوچک، عدد، خط تیره و زیرخط (۲ تا ۴۸ کاراکتر) باشد.',
    });
  }

  const isHost = safeEqual(password, HOST_PASSWORD);
  const isGuest = GUEST_PASSWORD ? safeEqual(password, GUEST_PASSWORD) : false;

  if (!isHost && !isGuest) {
    return res.status(401).json({ error: 'رمز عبور اتاق نادرست است.' });
  }

  if (lockedRooms.has(room) && !isHost) {
    return res.status(423).json({ error: 'این اتاق توسط میزبان قفل شده است.' });
  }

  // Enforce max participants via LiveKit SFU (best-effort if SFU is reachable)
  let currentCount = 0;
  try {
    const participants = await roomService.listParticipants(room);
    currentCount = Array.isArray(participants) ? participants.length : 0;
  } catch (err) {
    // LiveKit returns NotFound when room has not been created yet — safe to treat as 0
    const msg = String(err?.message || '').toLowerCase();
    if (!msg.includes('not found') && !msg.includes('does not exist') && err?.code !== 'not_found') {
      console.warn('Could not query room participant count:', err?.code || err?.name || 'error');
    }
  }

  if (currentCount >= MAX_PARTICIPANTS && !isHost) {
    return res.status(403).json({
      error: `ظرفیت اتاق (${MAX_PARTICIPANTS} نفر) تکمیل شده است.`,
    });
  }
  if (currentCount >= MAX_PARTICIPANTS + 1 && isHost) {
    return res.status(403).json({
      error: 'ظرفیت اتاق تکمیل شده است.',
    });
  }

  const identity = `${isHost ? 'h' : 'u'}-${crypto.randomBytes(5).toString('hex')}`;
  const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
    identity,
    name,
    ttl: '4h',
    metadata: JSON.stringify({ role: isHost ? 'host' : 'guest' }),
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
  const hostToken = isHost ? signHostToken(room, identity) : null;

  return res.json({
    token,
    url: resolvePublicLiveKitUrl(req),
    room,
    identity,
    name,
    role: isHost ? 'host' : 'guest',
    locked: lockedRooms.has(room),
    maxParticipants: MAX_PARTICIPANTS,
    hostToken,
  });
});

app.post('/api/host/lock', requireHost, (req, res) => {
  const locked = Boolean(req.body?.locked);
  const room = req.hostSession.r;
  if (locked) {
    lockedRooms.add(room);
  } else {
    lockedRooms.delete(room);
  }
  res.json({ ok: true, room, locked });
});

app.post('/api/host/mute', requireHost, async (req, res) => {
  const room = req.hostSession.r;
  const identity = typeof req.body?.identity === 'string' ? req.body.identity.trim() : '';
  const trackSid = typeof req.body?.trackSid === 'string' ? req.body.trackSid.trim() : '';
  const muted = req.body?.muted !== false;

  if (!identity || !trackSid) {
    return res.status(400).json({ error: 'شناسه کاربر و ترک الزامی است.' });
  }
  try {
    await roomService.mutePublishedTrack(room, identity, trackSid, muted);
    return res.json({ ok: true });
  } catch (err) {
    console.warn('mutePublishedTrack failed:', err?.code || err?.name || 'error');
    return res.status(502).json({ error: 'خطا در قطع صدای کاربر.' });
  }
});

app.post('/api/host/kick', requireHost, async (req, res) => {
  const room = req.hostSession.r;
  const identity = typeof req.body?.identity === 'string' ? req.body.identity.trim() : '';
  if (!identity || identity === req.hostSession.i) {
    return res.status(400).json({ error: 'شناسه کاربر نامعتبر است.' });
  }
  try {
    await roomService.removeParticipant(room, identity);
    return res.json({ ok: true });
  } catch (err) {
    console.warn('removeParticipant failed:', err?.code || err?.name || 'error');
    return res.status(502).json({ error: 'خطا در اخراج کاربر از اتاق.' });
  }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.listen(PORT, HOST, () => {
  console.log(`webinar-lk-web listening on http://${HOST}:${PORT} (max ${MAX_PARTICIPANTS} participants)`);
});
