/* Zero-knowledge E2EE helper for LiveKit WebRTC (media + data channels) */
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

  function generatePassphrase() {
    // 32 cryptographically random bytes -> 43-char URL-safe base64 string (256-bit entropy)
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function readKeyFromHash() {
    const raw = (global.location.hash || '').replace(/^#/, '');
    if (!raw) return '';
    const params = new URLSearchParams(raw);
    return (params.get('k') || '').trim();
  }

  function buildInviteLink(room, e2eeKey) {
    const url = new URL(global.location.href);
    url.search = '';
    url.hash = '';
    if (room) url.searchParams.set('room', room);
    // URL hash fragment (#k=...) is NEVER transmitted to Nginx or the backend server
    if (e2eeKey) url.hash = `k=${encodeURIComponent(e2eeKey)}`;
    return url.toString();
  }

  async function computeSafetyCode(roomName, passphrase) {
    const data = new TextEncoder().encode(`lk-e2ee-v1:${roomName}:${passphrase}`);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    const hex = Array.from(digest.slice(0, 8))
      .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
      .join('');
    return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
  }

  async function createEncryptedRoomSetup(passphrase, roomOptions = {}) {
    const support = checkSupport();
    if (!support.supported) {
      throw new Error(support.reason);
    }
    const cleanKey = (passphrase || '').trim();
    if (cleanKey.length < MIN_KEY_LENGTH) {
      throw new Error(`E2EE key must be at least ${MIN_KEY_LENGTH} characters.`);
    }

    const { ExternalE2EEKeyProvider } = LK();
    const keyProvider = new ExternalE2EEKeyProvider({
      keySize: 256,
    });
    const worker = new Worker('/vendor/livekit-client.e2ee.worker.js');

    await keyProvider.setKey(cleanKey);

    // Modern `encryption` field encrypts BOTH media tracks AND data channels by default
    const mergedOptions = {
      ...roomOptions,
      encryption: {
        keyProvider,
        worker,
      },
    };

    return {
      keyProvider,
      worker,
      roomOptions: mergedOptions,
      cleanup() {
        try {
          worker.terminate();
        } catch {}
      },
    };
  }

  global.WebinarE2EE = {
    MIN_KEY_LENGTH,
    checkSupport,
    generatePassphrase,
    readKeyFromHash,
    buildInviteLink,
    computeSafetyCode,
    createEncryptedRoomSetup,
  };
})(window);
