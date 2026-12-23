/* Zero-knowledge E2EE helper for LiveKit WebRTC (media + data channels) */
(function (global) {
  'use strict';

  const LK = () => global.LivekitClient;

  function checkSupport() {
    const lk = LK();
    if (!lk || typeof lk.isE2EESupported !== 'function') {
      return { supported: false, reason: 'کتابخانه LiveKit بارگذاری نشده است.' };
    }
    if (!global.isSecureContext || !global.crypto || !global.crypto.subtle) {
      return {
        supported: false,
        reason: 'رمزنگاری سراسری نیازمند اتصال امن HTTPS (یا localhost) است.',
      };
    }
    if (typeof global.Worker === 'undefined') {
      return { supported: false, reason: 'مرورگر از Web Worker پشتیبانی نمی‌کند.' };
    }
    if (!lk.isE2EESupported()) {
      return {
        supported: false,
        reason: 'مرورگر شما از WebRTC Encoded Transform برای E2EE پشتیبانی نمی‌کند. از آخرین نسخه Chrome، Edge، Firefox یا Safari استفاده کنید.',
      };
    }
    return { supported: true, reason: '' };
  }

  function generatePassphrase() {
    // 24 cryptographically random bytes -> 32-char URL-safe base64 string (192-bit entropy)
    const bytes = new Uint8Array(24);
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
    // Hash fragment (#k=...) is NEVER sent to Nginx or the backend server
    if (e2eeKey) url.hash = `k=${encodeURIComponent(e2eeKey)}`;
    return url.toString();
  }

  async function computeSafetyCode(roomName, passphrase) {
    const data = new TextEncoder().encode(`lk-e2ee-v1:${roomName}:${passphrase}`);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    const hex = Array.from(digest.slice(0, 8))
      .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
      .join('');
    // Group into readable 4-char blocks: e.g. A4F2-91C8-0B3E-7D1A
    return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
  }

  async function createEncryptedRoomSetup(passphrase, roomOptions = {}) {
    const support = checkSupport();
    if (!support.supported) {
      throw new Error(support.reason);
    }
    const cleanKey = (passphrase || '').trim();
    if (cleanKey.length < 12) {
      throw new Error('کلید رمزنگاری سراسری باید حداقل ۱۲ کاراکتر باشد.');
    }

    const { ExternalE2EEKeyProvider } = LK();
    const keyProvider = new ExternalE2EEKeyProvider({
      keySize: 256,
    });
    const worker = new Worker('/vendor/livekit-client.e2ee.worker.js');

    await keyProvider.setKey(cleanKey);

    // Use modern `encryption` field (encrypts media tracks AND data channels by default)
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
    checkSupport,
    generatePassphrase,
    readKeyFromHash,
    buildInviteLink,
    computeSafetyCode,
    createEncryptedRoomSetup,
  };
})(window);
