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

function defaultState() {
  return {
    version: 2,
    pairingCode: (process.env.SERVER_PAIRING_CODE || '').trim().toUpperCase() || randomPairingCode(),
    pairingVersion: 1,
    sessionSecret: crypto.randomBytes(32).toString('hex'),
    users: [],
    invites: [],
    messages: [],
  };
}

export class StateStore {
  constructor(filePath = STATE_FILE) {
    this.filePath = filePath;
    this.state = this._load();
    this._bootstrapAdmin();
    this.pruneExpired();
  }

  _load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        const base = defaultState();
        return {
          version: 2,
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
        };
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
    const tmp = `${this.filePath}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {}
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
    return this.state.pairingCode;
  }

  getPairingVersion() {
    return this.state.pairingVersion;
  }

  getSessionSecret() {
    return this.state.sessionSecret;
  }

  rotatePairingCode() {
    this.state.pairingCode = randomPairingCode();
    this.state.pairingVersion += 1;
    this._persist();
    return this.state.pairingCode;
  }

  // ==================== USERS ====================
  listUsers() {
    return this.state.users.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      hasPubKey: Boolean(u.pubKeyJwk),
      keyFingerprint: u.keyFingerprint || '',
      createdAt: u.createdAt,
    }));
  }

  findUserById(id) {
    return this.state.users.find((u) => u.id === id) || null;
  }

  findUserByUsername(username) {
    const norm = normalizeUsername(username);
    if (!norm) return null;
    return this.state.users.find((u) => u.username === norm) || null;
  }

  createUser({ username, password, displayName, role = 'user' }) {
    const norm = normalizeUsername(username);
    if (!norm) throw new Error('Username must be 2-32 chars (a-z, 0-9, ., _, -).');
    if (typeof password !== 'string' || password.length < 8) {
      throw new Error('Password must be at least 8 characters.');
    }
    if (this.findUserByUsername(norm)) {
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
      createdAt: Date.now(),
    };
    this.state.users.push(user);
    this._persist();
    return {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      createdAt: user.createdAt,
    };
  }

  updateUserPassword(userId, newPassword) {
    const user = this.findUserById(userId);
    if (!user) throw new Error('User not found.');
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      throw new Error('New password must be at least 8 characters.');
    }
    user.passHash = hashPassword(newPassword);
    user.tokenVersion = (user.tokenVersion || 1) + 1;
    this._persist();
    return user;
  }

  incrementTokenVersion(userId) {
    const user = this.findUserById(userId);
    if (!user) return;
    user.tokenVersion = (user.tokenVersion || 1) + 1;
    this._persist();
  }

  setUserRole(userId, role) {
    const user = this.findUserById(userId);
    if (!user) throw new Error('User not found.');
    if (!['admin', 'host', 'user'].includes(role)) throw new Error('Invalid role.');
    user.role = role;
    user.tokenVersion = (user.tokenVersion || 1) + 1;
    this._persist();
    return user;
  }

  deleteUser(userId) {
    const idx = this.state.users.findIndex((u) => u.id === userId);
    if (idx === -1) return false;
    this.state.users.splice(idx, 1);
    this.state.messages = this.state.messages.filter((m) => m.from !== userId && m.to !== userId);
    this._persist();
    return true;
  }

  setUserPubKey(userId, pubKeyJwk) {
    const user = this.findUserById(userId);
    if (!user) throw new Error('User not found.');
    if (
      !pubKeyJwk ||
      pubKeyJwk.kty !== 'EC' ||
      pubKeyJwk.crv !== 'P-256' ||
      typeof pubKeyJwk.x !== 'string' ||
      typeof pubKeyJwk.y !== 'string'
    ) {
      throw new Error('Invalid ECDH P-256 public key JWK.');
    }
    // Store ONLY public fields (never accept private 'd' parameter!)
    if ('d' in pubKeyJwk) {
      throw new Error('Private key material must never be uploaded to the server.');
    }
    const clean = { kty: 'EC', crv: 'P-256', x: pubKeyJwk.x, y: pubKeyJwk.y };
    user.pubKeyJwk = clean;
    user.keyFingerprint = computeJwkFingerprint(clean);
    this._persist();
    return { pubKeyJwk: clean, keyFingerprint: user.keyFingerprint };
  }

  listMessengerPeers(excludeUserId) {
    return this.state.users
      .filter((u) => u.id !== excludeUserId)
      .map((u) => ({
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        role: u.role,
        pubKeyJwk: u.pubKeyJwk || null,
        keyFingerprint: u.keyFingerprint || '',
      }));
  }

  // ==================== INVITES ====================
  createInvite({ room, role = 'guest', ttlHours = 24, maxUses = 4, createdBy = 'admin' }) {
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
    const rec = this.state.invites.find((i) => i.id === id);
    if (!rec) return false;
    rec.revoked = true;
    this._persist();
    return true;
  }

  // ==================== E2EE COMPANION MESSAGES (CIPHERTEXT ONLY) ====================
  saveEncryptedMessage({ from, to, ciphertext, iv, senderPubJwk }) {
    if (!this.findUserById(from) || !this.findUserById(to)) {
      throw new Error('Sender or recipient not found.');
    }
    if (typeof ciphertext !== 'string' || ciphertext.length < 16 || ciphertext.length > 16384) {
      throw new Error('Invalid ciphertext payload.');
    }
    if (typeof iv !== 'string' || iv.length < 8 || iv.length > 64) {
      throw new Error('Invalid IV.');
    }
    if (
      !senderPubJwk ||
      senderPubJwk.kty !== 'EC' ||
      senderPubJwk.crv !== 'P-256' ||
      'd' in senderPubJwk
    ) {
      throw new Error('Invalid sender public key JWK.');
    }
    const msg = {
      id: `msg_${crypto.randomBytes(6).toString('hex')}`,
      from,
      to,
      ciphertext,
      iv,
      senderPubJwk: { kty: 'EC', crv: 'P-256', x: senderPubJwk.x, y: senderPubJwk.y },
      ts: Date.now(),
    };
    this.state.messages.push(msg);

    // Cap history per conversation pair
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
