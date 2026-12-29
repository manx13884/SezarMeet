/* Zero-knowledge E2EE helper for LiveKit WebRTC + ECDH companion messenger */
(function (global) {
  'use strict';

  const MIN_KEY_LENGTH = 16;
  const LK = () => global.LivekitClient;

  function checkSupport() {
    const lk = LK();
    if (!lk || typeof lk.isE2EESupported !== 'function') {
      return { supported: false, reason: 'LiveKit client library failed to load.' };
    }
    if (!global.isSecureContext || !global.crypto || !global.crypto.subtle) {
      return {
        supported: false,
        reason: 'End-to-end encryption requires HTTPS (or localhost).',
      };
    }
    if (typeof global.Worker === 'undefined') {
      return { supported: false, reason: 'This browser does not support Web Workers.' };
    }
    if (!lk.isE2EESupported()) {
      return {
        supported: false,
        reason: 'This browser does not support WebRTC Encoded Transform required for E2EE. Use a current version of Chrome, Edge, Firefox, or Safari.',
      };
    }
    return { supported: true, reason: '' };
  }

  function bytesToBase64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function generatePassphrase() {
    // 32 cryptographically random bytes -> 43-char URL-safe base64 (256-bit entropy)
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function readInviteFromUrl() {
    const params = new URLSearchParams(global.location.search || '');
    const hashParams = new URLSearchParams((global.location.hash || '').replace(/^#/, ''));
    return {
      room: (params.get('room') || '').trim().toLowerCase(),
      inviteToken: (params.get('invite') || '').trim(),
      key: (hashParams.get('k') || '').trim(),
    };
  }

  function readKeyFromHash() {
    return readInviteFromUrl().key;
  }

  function buildInviteLink(room, e2eeKey, inviteToken = '', baseOrigin = '') {
    const url = baseOrigin ? new URL('/', baseOrigin) : new URL(global.location.href);
    url.pathname = '/';
    url.search = '';
    url.hash = '';
    if (room) url.searchParams.set('room', room);
    if (inviteToken) url.searchParams.set('invite', inviteToken);
    // URL hash fragment (#k=...) is NEVER transmitted to Nginx or the backend server
    if (e2eeKey) url.hash = `k=${encodeURIComponent(e2eeKey)}`;
    return url.toString();
  }

  async function computeSafetyCode(roomName, passphrase) {
    const data = new TextEncoder().encode(`lk-e2ee-v2:${roomName}:${passphrase}`);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    const hex = Array.from(digest.slice(0, 8))
      .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
      .join('');
    return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
  }

  function normalizeKeySize(value = 256) {
    if (value == null || value === '') return 256;
    const n = Number(value);
    if (n === 128 || n === 256) return n;
    throw new Error(`Unsupported E2EE key size: ${value}. Expected 128 or 256.`);
  }

  async function createEncryptedRoomSetup(passphrase, roomOptions = {}, keySize = 256) {
    const support = checkSupport();
    if (!support.supported) {
      throw new Error(support.reason);
    }
    const cleanKey = (passphrase || '').trim();
    if (cleanKey.length < MIN_KEY_LENGTH) {
      throw new Error(`E2EE key must be at least ${MIN_KEY_LENGTH} characters.`);
    }
    const validKeySize = normalizeKeySize(keySize);

    const { ExternalE2EEKeyProvider } = LK();
    const keyProvider = new ExternalE2EEKeyProvider({
      keySize: validKeySize,
    });
    const worker = new Worker('/vendor/livekit-client.e2ee.worker.js');

    await keyProvider.setKey(cleanKey);

    const mergedOptions = {
      ...roomOptions,
      encryption: {
        keyProvider,
        worker,
      },
    };

    return {
      keyProvider,
      keySize: validKeySize,
      worker,
      roomOptions: mergedOptions,
      cleanup() {
        try {
          worker.terminate();
        } catch {}
      },
    };
  }

  // ==================== COMPANION MESSENGER E2EE (ECDH P-256 + HKDF + AES-256-GCM) ====================
  const IDB_NAME = 'sezarmeet-e2ee-keys';
  const IDB_STORE = 'identity';

  function openKeyDb() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) return reject(new Error('IndexedDB unavailable'));
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(key) {
    const db = await openKeyDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const r = tx.objectStore(IDB_STORE).get(key);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    });
  }

  async function idbSet(key, val) {
    const db = await openKeyDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const r = tx.objectStore(IDB_STORE).put(val, key);
      r.onsuccess = () => resolve();
      r.onerror = () => reject(r.error);
    });
  }

  async function getOrCreateIdentityKeyPair(storageKey) {
    try {
      const existing = await idbGet(storageKey);
      if (existing && existing.privateKey && existing.publicKey && existing.publicJwk) {
        return existing;
      }
    } catch {}

    // Non-extractable private key keeps raw private bytes unreadable even by JS!
    const kp = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits']
    );
    const publicJwkRaw = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const publicJwk = {
      kty: publicJwkRaw.kty,
      crv: publicJwkRaw.crv,
      x: publicJwkRaw.x,
      y: publicJwkRaw.y,
    };
    const record = { privateKey: kp.privateKey, publicKey: kp.publicKey, publicJwk };
    try {
      await idbSet(storageKey, record);
    } catch {}
    return record;
  }

  async function derivePairAesKey(privateKey, peerPublicJwk) {
    const peerPub = await crypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: peerPublicJwk.x, y: peerPublicJwk.y },
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    );
    const sharedBits = await crypto.subtle.deriveBits(
      { name: 'ECDH', public: peerPub },
      privateKey,
      256
    );
    const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: new TextEncoder().encode('secure-room-dm-v2'),
        info: new TextEncoder().encode('aes-256-gcm-companion'),
      },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptDirectMessage(privateKey, recipientPubJwk, plaintext) {
    const aesKey = await derivePairAesKey(privateKey, recipientPubJwk);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        aesKey,
        new TextEncoder().encode(plaintext)
      )
    );
    return {
      ciphertext: bytesToBase64(ct),
      iv: bytesToBase64(iv),
    };
  }

  async function decryptDirectMessage(privateKey, peerPubJwk, ciphertextB64, ivB64) {
    const aesKey = await derivePairAesKey(privateKey, peerPubJwk);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(ivB64) },
      aesKey,
      base64ToBytes(ciphertextB64)
    );
    return new TextDecoder().decode(plainBuf);
  }

  async function wrapRoomKey(senderPrivateKey, senderPublicJwk, recipientPubJwk, rawRoomKey) {
    const enc = await encryptDirectMessage(senderPrivateKey, recipientPubJwk, rawRoomKey);
    return {
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      senderPubJwk: { kty: senderPublicJwk.kty, crv: senderPublicJwk.crv, x: senderPublicJwk.x, y: senderPublicJwk.y },
    };
  }

  async function unwrapRoomKey(recipientPrivateKey, keyEnvelope) {
    if (!keyEnvelope || !keyEnvelope.senderPubJwk || !keyEnvelope.ciphertext || !keyEnvelope.iv) {
      throw new Error('Missing encrypted room key envelope.');
    }
    return decryptDirectMessage(
      recipientPrivateKey,
      keyEnvelope.senderPubJwk,
      keyEnvelope.ciphertext,
      keyEnvelope.iv
    );
  }

  global.WebinarE2EE = {
    MIN_KEY_LENGTH,
    normalizeKeySize,
    checkSupport,
    generatePassphrase,
    readInviteFromUrl,
    readKeyFromHash,
    buildInviteLink,
    computeSafetyCode,
    createEncryptedRoomSetup,
    getOrCreateIdentityKeyPair,
    encryptDirectMessage,
    decryptDirectMessage,
    wrapRoomKey,
    unwrapRoomKey,
  };
})(window);
