import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR || '/data';
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const MAX_MESSAGES_PER_PAIR = 200;
const MESSAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function randomPairingCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(10);
  let out = '';
  for (let i = 0; i < 10; i++) {
    out += alphabet[bytes[i] % alphabet.length];
    if (i === 4) out += '-';
  }
  return out;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPasswordHash(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  try {
    const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function safeEqualString(input, expected) {
  if (typeof input !== 'string' || typeof expected !== 'string' || expected.length === 0) {
    return false;
  }
  const a = crypto.createHash('sha256').update(input, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

export function normalizeUsername(u) {
  if (typeof u !== 'string') return '';
  const clean = u.trim().toLowerCase();
  if (!/^[a-z0-9._-]{2,32}$/.test(clean)) return '';
  return clean;
}

export function computeJwkFingerprint(jwk) {
  const canonical = JSON.stringify({ kty: jwk?.kty, crv: jwk?.crv, x: jwk?.x, y: jwk?.y });
  const digest = crypto.createHash('sha256').update(canonical).digest('hex').toUpperCase();
  return `${digest.slice(0, 4)}-${digest.slice(4, 8)}-${digest.slice(8, 12)}`;
}

function sanitizePublicJwk(pubKeyJwk) {
  if (
    !pubKeyJwk ||
    typeof pubKeyJwk !== 'object' ||
    pubKeyJwk.kty !== 'EC' ||
    pubKeyJwk.crv !== 'P-256' ||
    typeof pubKeyJwk.x !== 'string' ||
    typeof pubKeyJwk.y !== 'string'
  ) {
    throw new Error('Invalid ECDH P-256 public key JWK.');
  }
  if ('d' in pubKeyJwk) {
    throw new Error('Private key material must never be uploaded to the server.');
  }
  return { kty: 'EC', crv: 'P-256', x: pubKeyJwk.x, y: pubKeyJwk.y };
}

function sanitizeKeyEnvelope(env) {
  if (!env || typeof env !== 'object') throw new Error('Invalid encrypted key envelope.');
  if (typeof env.ciphertext !== 'string' || env.ciphertext.length < 16 || env.ciphertext.length > 4096) {
    throw new Error('Invalid key envelope ciphertext.');
  }
  if (typeof env.iv !== 'string' || env.iv.length < 8 || env.iv.length > 64) {
    throw new Error('Invalid key envelope IV.');
  }
  const senderPubJwk = sanitizePublicJwk(env.senderPubJwk);
  return { ciphertext: env.ciphertext, iv: env.iv, senderPubJwk, ts: Date.now() };
}

function defaultState() {
  return {
    version: 3,
    pairingCode: (process.env.SERVER_PAIRING_CODE || '').trim().toUpperCase() || randomPairingCode(),
    pairingVersion: 1,
    sessionSecret: crypto.randomBytes(32).toString('hex'),
    users: [],
    invites: [],
    messages: [],
    rooms: [],
  };
}

export class StateStore {
  constructor(filePath = STATE_FILE) {
    this.filePath = filePath;
    this.avatarsDir = path.join(path.dirname(filePath), 'avatars');
    this._lastIno = 0;
    this._lastMtimeMs = 0;
    this._lastSize = 0;
    this.state = this._load();
    try { fs.mkdirSync(this.avatarsDir, { recursive: true, mode: 0o700 }); } catch {}
    this._bootstrapAdmin();
    this.pruneExpired();
  }

  _normalizeRoom(r) {
    if (!r || typeof r !== 'object') return null;
    const rawKind = r.kind === 'group' ? 'webinar' : r.kind;
    const kind = ['group_call', 'webinar', 'direct'].includes(rawKind) ? rawKind : 'webinar';
    const visibility = kind === 'webinar'
      ? (r.visibility === 'members' ? 'members' : 'open')
      : 'members';
    const engine = r.engine === 'turn' ? 'turn' : 'livekit';
    const transportMode = ['auto', 'tcp', 'tls'].includes(r.transportMode) ? r.transportMode : 'auto';
    const maxP = Number.isInteger(r.maxParticipants)
      ? Math.max(2, Math.min(20, r.maxParticipants))
      : 10;
    return {
      ...r,
      kind,
      visibility,
      description: typeof r.description === 'string' ? r.description.slice(0, 200) : '',
      engine,
      transportMode,
      maxParticipants: maxP,
      members: Array.isArray(r.members) ? r.members : [],
      keyEnvelopes: r.keyEnvelopes && typeof r.keyEnvelopes === 'object' ? r.keyEnvelopes : {},
      updatedAt: Number(r.updatedAt || r.createdAt || Date.now()),
    };
  }

  _normalizeParsed(parsed) {
    const base = defaultState();
    const rawRooms = Array.isArray(parsed.rooms) ? parsed.rooms : [];
    return {
      version: 4,
      pairingCode:
        (process.env.SERVER_PAIRING_CODE || '').trim().toUpperCase() ||
        parsed.pairingCode ||
        base.pairingCode,
      pairingVersion: Number.isInteger(parsed.pairingVersion) ? parsed.pairingVersion : 1,
      sessionSecret:
        typeof parsed.sessionSecret === 'string' && parsed.sessionSecret.length >= 32
          ? parsed.sessionSecret
          : base.sessionSecret,
      users: Array.isArray(parsed.users) ? parsed.users : [],
      invites: Array.isArray(parsed.invites) ? parsed.invites : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      rooms: rawRooms.map((r) => this._normalizeRoom(r)).filter(Boolean),
    };
  }

  _updateStat() {
    try {
      const st = fs.statSync(this.filePath);
      this._lastIno = st.ino || 0;
      this._lastMtimeMs = st.mtimeMs;
      this._lastSize = st.size;
    } catch {
      this._lastIno = 0;
      this._lastMtimeMs = 0;
      this._lastSize = 0;
    }
  }

  // Hot-reload state.json whenever an external CLI (admin.js) modifies it — ZERO restart needed!
  _syncFromDisk() {
    try {
      const st = fs.statSync(this.filePath);
      if ((st.ino || 0) !== this._lastIno || st.mtimeMs !== this._lastMtimeMs || st.size !== this._lastSize) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        this.state = this._normalizeParsed(parsed);
        this._lastIno = st.ino || 0;
        this._lastMtimeMs = st.mtimeMs;
        this._lastSize = st.size;
      }
    } catch {}
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        this._updateStat();
        return this._normalizeParsed(parsed);
      }
    } catch (err) {
      console.warn('StateStore: failed to load existing state, initializing fresh:', err?.message);
    }
    const fresh = defaultState();
    this._persist(fresh);
    return fresh;
  }

  _persist(data = this.state) {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.tmp.${process.pid}.${crypto.randomBytes(3).toString('hex')}`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {}
    this._updateStat();
  }

  _bootstrapAdmin() {
    const adminUser = normalizeUsername(process.env.ADMIN_USERNAME || '');
    const adminPass = process.env.ADMIN_PASSWORD || '';
    if (adminUser && adminPass && adminPass.length >= 8 && this.state.users.length === 0) {
      this.createUser({
        username: adminUser,
        password: adminPass,
        displayName: 'Administrator',
        role: 'admin',
      });
      console.log(`Bootstrapped initial admin user "${adminUser}"`);
    }
  }

  getPairingCode() {
    this._syncFromDisk();
    return this.state.pairingCode;
  }

  getPairingVersion() {
    this._syncFromDisk();
    return this.state.pairingVersion;
  }

  getSessionSecret() {
    this._syncFromDisk();
    return this.state.sessionSecret;
  }

  rotatePairingCode() {
    this._syncFromDisk();
    this.state.pairingCode = randomPairingCode();
    this.state.pairingVersion += 1;
    this._persist();
    return this.state.pairingCode;
  }

  hasUsers() {
    this._syncFromDisk();
    return this.state.users.length > 0;
  }

  // ==================== USERS ====================
  _formatUserSummary(u) {
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      hasPubKey: Boolean(u.pubKeyJwk),
      keyFingerprint: u.keyFingerprint || '',
      avatarUpdatedAt: u.avatar?.updatedAt || 0,
      createdAt: u.createdAt,
    };
  }

  listUsers() {
    this._syncFromDisk();
    return this.state.users.map((u) => this._formatUserSummary(u));
  }

  findUserById(id) {
    this._syncFromDisk();
    return this.state.users.find((u) => u.id === id) || null;
  }

  findUserByUsername(username) {
    this._syncFromDisk();
    const norm = normalizeUsername(username);
    if (!norm) return null;
    return this.state.users.find((u) => u.username === norm) || null;
  }

  createUser({ username, password, displayName, role = 'user' }) {
    this._syncFromDisk();
    const norm = normalizeUsername(username);
    if (!norm) throw new Error('Username must be 2-32 chars (a-z, 0-9, ., _, -).');
    if (typeof password !== 'string' || password.length < 8) {
      throw new Error('Password must be at least 8 characters.');
    }
    if (this.state.users.find((u) => u.username === norm)) {
      throw new Error(`Username "${norm}" already exists.`);
    }
    const validRole = ['admin', 'host', 'user'].includes(role) ? role : 'user';
    const user = {
      id: `usr_${crypto.randomBytes(6).toString('hex')}`,
      username: norm,
      displayName: String(displayName || norm).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) || norm,
      role: validRole,
      passHash: hashPassword(password),
      tokenVersion: 1,
      pubKeyJwk: null,
      keyFingerprint: '',
      avatar: null,
      createdAt: Date.now(),
    };
    this.state.users.push(user);
    this._persist();
    return this._formatUserSummary(user);
  }

  updateUserPassword(userId, newPassword) {
    this._syncFromDisk();
    const user = this.state.users.find((u) => u.id === userId);
    if (!user) throw new Error('User not found.');
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      throw new Error('New password must be at least 8 characters.');
    }
    user.passHash = hashPassword(newPassword);
    user.tokenVersion = (user.tokenVersion || 1) + 1;
    this._persist();
    return user;
  }

  updateUser(userId, { role, displayName }) {
    this._syncFromDisk();
    const user = this.state.users.find((u) => u.id === userId);
    if (!user) throw new Error('User not found.');
    if (role !== undefined) {
      if (!['admin', 'host', 'user'].includes(role)) throw new Error('Invalid role.');
      if (user.role !== role) {
        user.role = role;
        user.tokenVersion = (user.tokenVersion || 1) + 1;
      }
    }
    if (displayName !== undefined) {
      const clean = String(displayName).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
      if (clean.length >= 2) user.displayName = clean;
    }
    this._persist();
    return this._formatUserSummary(user);
  }

  _removeAvatarFile(user) {
    if (!user?.avatar?.ext) return;
    const ext = user.avatar.ext;
    if (!['jpg', 'png', 'webp', 'gif'].includes(ext)) return;
    try {
      const fp = path.join(this.avatarsDir, `${user.id}.${ext}`);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    } catch {}
  }

  setUserAvatar(userId, ext, mime) {
    this._syncFromDisk();
    const user = this.state.users.find((u) => u.id === userId);
    if (!user) throw new Error('User not found.');
    if (!['jpg', 'png', 'webp', 'gif'].includes(ext)) throw new Error('Unsupported avatar format.');
    if (user.avatar?.ext && user.avatar.ext !== ext) this._removeAvatarFile(user);
    const updatedAt = Date.now();
    user.avatar = { ext, mime, updatedAt };
    this._persist();
    return { avatarUpdatedAt: updatedAt, ext, mime };
  }

  clearUserAvatar(userId) {
    this._syncFromDisk();
    const user = this.state.users.find((u) => u.id === userId);
    if (!user) throw new Error('User not found.');
    this._removeAvatarFile(user);
    user.avatar = null;
    this._persist();
    return true;
  }

  getAvatarInfo(userId) {
    this._syncFromDisk();
    const user = this.state.users.find((u) => u.id === userId);
    if (!user?.avatar?.ext || !['jpg', 'png', 'webp', 'gif'].includes(user.avatar.ext)) return null;
    const filePath = path.join(this.avatarsDir, `${user.id}.${user.avatar.ext}`);
    if (!fs.existsSync(filePath)) return null;
    return { filePath, mime: user.avatar.mime, updatedAt: user.avatar.updatedAt || 0 };
  }

  incrementTokenVersion(userId) {
    this._syncFromDisk();
    const user = this.state.users.find((u) => u.id === userId);
    if (!user) return;
    user.tokenVersion = (user.tokenVersion || 1) + 1;
    this._persist();
  }

  setUserRole(userId, role) {
    return this.updateUser(userId, { role });
  }

  deleteUser(userId) {
    this._syncFromDisk();
    const idx = this.state.users.findIndex((u) => u.id === userId);
    if (idx === -1) return false;
    const [removed] = this.state.users.splice(idx, 1);
    this._removeAvatarFile(removed);
    this.state.messages = this.state.messages.filter((m) => m.from !== userId && m.to !== userId);
    for (const r of this.state.rooms) {
      r.members = r.members.filter((id) => id !== userId);
      if (r.keyEnvelopes) delete r.keyEnvelopes[userId];
    }
    this.state.rooms = this.state.rooms.filter((r) => r.members.length > 0);
    this._persist();
    return true;
  }

  setUserPubKey(userId, pubKeyJwk) {
    this._syncFromDisk();
    const user = this.state.users.find((u) => u.id === userId);
    if (!user) throw new Error('User not found.');
    const clean = sanitizePublicJwk(pubKeyJwk);
    user.pubKeyJwk = clean;
    user.keyFingerprint = computeJwkFingerprint(clean);
    this._persist();
    return { pubKeyJwk: clean, keyFingerprint: user.keyFingerprint };
  }

  listMessengerPeers(excludeUserId) {
    this._syncFromDisk();
    return this.state.users
      .filter((u) => u.id !== excludeUserId)
      .map((u) => ({
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        role: u.role,
        pubKeyJwk: u.pubKeyJwk || null,
        keyFingerprint: u.keyFingerprint || '',
        avatarUpdatedAt: u.avatar?.updatedAt || 0,
      }));
  }

  // ==================== PERSISTENT GROUP CALL PROFILES & WEBINAR ROOMS (ZERO-KNOWLEDGE) ====================
  createRoom({
    id,
    name,
    description = '',
    kind = 'webinar',
    visibility = 'open',
    engine = 'livekit',
    transportMode = 'auto',
    maxParticipants = 10,
    createdBy,
    members = [],
    keyEnvelopes = {},
  }) {
    this._syncFromDisk();
    const validKind = kind === 'group_call' ? 'group_call' : (kind === 'direct' ? 'direct' : 'webinar');
    const prefix = validKind === 'group_call' ? 'gc' : 'web';
    const roomId = typeof id === 'string' && /^[a-z0-9_-]{2,48}$/.test(id)
      ? id
      : `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
    const existing = this.state.rooms.find((r) => r.id === roomId);
    if (existing) throw new Error('Room ID already exists.');

    const cleanName = String(name || roomId).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 48) || roomId;
    const cleanDesc = String(description || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
    if (engine === 'p2p') throw new Error('P2P engine is restricted to 1:1 direct calls.');
    const validEngine = engine === 'turn' ? 'turn' : 'livekit';
    const validTransport = ['auto', 'tcp', 'tls'].includes(transportMode) ? transportMode : 'auto';
    const validVisibility = validKind === 'webinar' ? (visibility === 'members' ? 'members' : 'open') : 'members';
    const clampedMax = Math.max(2, Math.min(20, Number.parseInt(String(maxParticipants || 10), 10) || 10));

    const memberSet = new Set([createdBy, ...(Array.isArray(members) ? members : [])].filter((uid) =>
      this.state.users.some((u) => u.id === uid)
    ));
    const cleanEnvelopes = {};
    if (keyEnvelopes && typeof keyEnvelopes === 'object') {
      for (const [uid, env] of Object.entries(keyEnvelopes)) {
        const allowUser = memberSet.has(uid) || (validKind === 'webinar' && validVisibility === 'open' && this.state.users.some((u) => u.id === uid));
        if (allowUser) {
          cleanEnvelopes[uid] = sanitizeKeyEnvelope(env);
        }
      }
    }
    const now = Date.now();
    const room = {
      id: roomId,
      name: cleanName,
      description: cleanDesc,
      kind: validKind,
      visibility: validVisibility,
      engine: validEngine,
      transportMode: validTransport,
      maxParticipants: clampedMax,
      createdBy,
      members: Array.from(memberSet),
      keyEnvelopes: cleanEnvelopes,
      createdAt: now,
      updatedAt: now,
    };
    this.state.rooms.push(room);
    this._persist();
    return room;
  }

  getRoom(roomId) {
    this._syncFromDisk();
    return this.state.rooms.find((r) => r.id === roomId) || null;
  }

  updateRoom(roomId, patch = {}) {
    this._syncFromDisk();
    const room = this.state.rooms.find((r) => r.id === roomId);
    if (!room) throw new Error('Room not found.');
    if (patch.name !== undefined) {
      const cleanName = String(patch.name).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 48);
      if (cleanName.length >= 2) room.name = cleanName;
      else throw new Error('Name must be at least 2 characters.');
    }
    if (patch.description !== undefined) {
      room.description = String(patch.description).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
    }
    if (patch.engine !== undefined) {
      if (patch.engine === 'p2p') throw new Error('P2P engine is restricted to 1:1 direct calls.');
      if (patch.engine === 'turn' || patch.engine === 'livekit') room.engine = patch.engine;
    }
    if (patch.transportMode !== undefined && ['auto', 'tcp', 'tls'].includes(patch.transportMode)) {
      room.transportMode = patch.transportMode;
    }
    if (room.kind === 'webinar' && (patch.visibility === 'open' || patch.visibility === 'members')) {
      room.visibility = patch.visibility;
    }
    if (patch.maxParticipants !== undefined) {
      const mp = Number.parseInt(String(patch.maxParticipants), 10);
      if (Number.isFinite(mp)) room.maxParticipants = Math.max(2, Math.min(20, mp));
    }
    room.updatedAt = Date.now();
    this._persist();
    return room;
  }

  listRoomsForUser(userId) {
    this._syncFromDisk();
    return this.state.rooms
      .filter((r) => {
        if (r.kind === 'webinar' && r.visibility === 'open') return true;
        return r.createdBy === userId || r.members.includes(userId);
      })
      .map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description || '',
        kind: r.kind,
        visibility: r.visibility || (r.kind === 'webinar' ? 'open' : 'members'),
        engine: r.engine,
        transportMode: ['auto', 'tcp', 'tls'].includes(r.transportMode) ? r.transportMode : 'auto',
        maxParticipants: r.maxParticipants || 10,
        createdBy: r.createdBy,
        members: r.members.map((mid) => {
          const u = this.state.users.find((x) => x.id === mid);
          return u
            ? {
                id: u.id,
                username: u.username,
                displayName: u.displayName,
                avatarUpdatedAt: u.avatar?.updatedAt || 0,
                hasPubKey: Boolean(u.pubKeyJwk),
              }
            : { id: mid, username: mid, displayName: mid, avatarUpdatedAt: 0, hasPubKey: false };
        }),
        hasKeyEnvelope: Boolean(r.keyEnvelopes?.[userId]),
        keyEnvelope: r.keyEnvelopes?.[userId] || null,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt || r.createdAt,
      }));
  }

  addRoomMember(roomId, userId, keyEnvelope = null) {
    this._syncFromDisk();
    const room = this.state.rooms.find((r) => r.id === roomId);
    if (!room) throw new Error('Room not found.');
    if (!this.state.users.some((u) => u.id === userId)) throw new Error('User not found.');
    if (!room.members.includes(userId)) room.members.push(userId);
    if (!room.keyEnvelopes) room.keyEnvelopes = {};
    if (keyEnvelope) room.keyEnvelopes[userId] = sanitizeKeyEnvelope(keyEnvelope);
    room.updatedAt = Date.now();
    this._persist();
    return room;
  }

  removeRoomMember(roomId, userId) {
    this._syncFromDisk();
    const room = this.state.rooms.find((r) => r.id === roomId);
    if (!room) throw new Error('Room not found.');
    if (userId === room.createdBy) throw new Error('Creator cannot be removed from the room.');
    const before = room.members.length;
    room.members = room.members.filter((id) => id !== userId);
    if (room.keyEnvelopes) delete room.keyEnvelopes[userId];
    if (room.members.length !== before) {
      room.updatedAt = Date.now();
      this._persist();
    }
    return room;
  }

  setRoomKeyEnvelope(roomId, userId, keyEnvelope) {
    this._syncFromDisk();
    const room = this.state.rooms.find((r) => r.id === roomId);
    if (!room) throw new Error('Room not found.');
    const isAllowed =
      room.createdBy === userId ||
      room.members.includes(userId) ||
      (room.kind === 'webinar' && room.visibility === 'open' && this.state.users.some((u) => u.id === userId));
    if (!isAllowed) throw new Error('User is not authorized for this room.');
    if (!room.keyEnvelopes) room.keyEnvelopes = {};
    room.keyEnvelopes[userId] = sanitizeKeyEnvelope(keyEnvelope);
    this._persist();
    return room;
  }

  deleteRoom(roomId) {
    this._syncFromDisk();
    const idx = this.state.rooms.findIndex((r) => r.id === roomId);
    if (idx === -1) return false;
    this.state.rooms.splice(idx, 1);
    this._persist();
    return true;
  }

  // ==================== INVITES ====================
  createInvite({ room, role = 'guest', ttlHours = 24, maxUses = 4, createdBy = 'admin' }) {
    this._syncFromDisk();
    const id = `inv_${crypto.randomBytes(6).toString('hex')}`;
    const secret = crypto.randomBytes(18).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(secret).digest('hex');
    const clampedHours = Math.max(1, Math.min(720, Number(ttlHours) || 24));
    const clampedUses = Math.max(1, Math.min(100, Number(maxUses) || 4));
    const validRole = role === 'host' ? 'host' : 'guest';
    const record = {
      id,
      tokenHash,
      room,
      role: validRole,
      maxUses: clampedUses,
      uses: 0,
      expiresAt: Date.now() + clampedHours * 60 * 60 * 1000,
      createdBy,
      createdAt: Date.now(),
      revoked: false,
    };
    this.state.invites.push(record);
    this._persist();
    return {
      id: record.id,
      token: `${id}.${secret}`,
      room: record.room,
      role: record.role,
      maxUses: record.maxUses,
      expiresAt: record.expiresAt,
    };
  }

  listInvites() {
    this._syncFromDisk();
    this.pruneExpired();
    return this.state.invites.map((i) => ({
      id: i.id,
      room: i.room,
      role: i.role,
      maxUses: i.maxUses,
      uses: i.uses,
      expiresAt: i.expiresAt,
      createdBy: i.createdBy,
      revoked: i.revoked,
    }));
  }

  verifyInvite(rawToken, consume = false) {
    this._syncFromDisk();
    if (typeof rawToken !== 'string' || !rawToken.includes('.')) return null;
    const [id, secret] = rawToken.split('.');
    if (!id || !secret) return null;
    const rec = this.state.invites.find((i) => i.id === id);
    if (!rec || rec.revoked) return null;
    if (Date.now() > rec.expiresAt) return null;
    if (rec.uses >= rec.maxUses) return null;
    const providedHash = crypto.createHash('sha256').update(secret).digest('hex');
    if (!safeEqualString(providedHash, rec.tokenHash)) return null;
    if (consume) {
      rec.uses += 1;
      this._persist();
    }
    return rec;
  }

  revokeInvite(id) {
    this._syncFromDisk();
    const rec = this.state.invites.find((i) => i.id === id);
    if (!rec) return false;
    rec.revoked = true;
    this._persist();
    return true;
  }

  // ==================== E2EE COMPANION MESSAGES (CIPHERTEXT ONLY) ====================
  saveEncryptedMessage({ from, to, ciphertext, iv, senderPubJwk }) {
    this._syncFromDisk();
    if (!this.state.users.some((u) => u.id === from) || !this.state.users.some((u) => u.id === to)) {
      throw new Error('Sender or recipient not found.');
    }
    if (typeof ciphertext !== 'string' || ciphertext.length < 16 || ciphertext.length > 16384) {
      throw new Error('Invalid ciphertext payload.');
    }
    if (typeof iv !== 'string' || iv.length < 8 || iv.length > 64) {
      throw new Error('Invalid IV.');
    }
    const cleanPub = sanitizePublicJwk(senderPubJwk);
    const msg = {
      id: `msg_${crypto.randomBytes(6).toString('hex')}`,
      from,
      to,
      ciphertext,
      iv,
      senderPubJwk: cleanPub,
      ts: Date.now(),
    };
    this.state.messages.push(msg);

    const pairKey = [from, to].sort().join(':');
    const pairMsgs = this.state.messages.filter((m) => [m.from, m.to].sort().join(':') === pairKey);
    if (pairMsgs.length > MAX_MESSAGES_PER_PAIR) {
      const dropIds = new Set(pairMsgs.slice(0, pairMsgs.length - MAX_MESSAGES_PER_PAIR).map((m) => m.id));
      this.state.messages = this.state.messages.filter((m) => !dropIds.has(m.id));
    }
    this._persist();
    return msg;
  }

  getEncryptedMessages(userA, userB, sinceTs = 0) {
    this._syncFromDisk();
    const cutoff = Math.max(Number(sinceTs) || 0, Date.now() - MESSAGE_TTL_MS);
    return this.state.messages
      .filter(
        (m) =>
          m.ts > cutoff &&
          ((m.from === userA && m.to === userB) || (m.from === userB && m.to === userA))
      )
      .sort((a, b) => a.ts - b.ts);
  }

  pruneExpired() {
    this._syncFromDisk();
    const now = Date.now();
    const beforeInv = this.state.invites.length;
    this.state.invites = this.state.invites.filter((i) => !i.revoked && i.expiresAt > now - 86_400_000);
    const beforeMsg = this.state.messages.length;
    this.state.messages = this.state.messages.filter((m) => m.ts > now - MESSAGE_TTL_MS);
    if (this.state.invites.length !== beforeInv || this.state.messages.length !== beforeMsg) {
      this._persist();
    }
  }
}
