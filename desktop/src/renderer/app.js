/* SezarMeet v4.0 — Native Desktop E2EE Webinar Client */
(function () {
  'use strict';

  const API = window.desktopAPI;
  const LK = window.LivekitClient;
  const E2EE = window.WebinarE2EE;
  const Transport = window.WebinarTransport;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const $ = (id) => document.getElementById(id);

  const state = {
    appInfo: { version: '4.0.0', platform: 'linux', supportsLoopbackAudio: false },
    serverUrl: '',
    serverConnected: false,
    config: {
      serverName: 'SezarMeet',
      webClientEnabled: true,
      authMode: 'both',
      requiresPairing: false,
      hasLegacyPasswords: true,
      defaultRoom: 'team-room',
      allowCustomRooms: true,
      maxParticipants: 10,
      e2eeMinKeyLength: 16,
      defaultEngine: 'livekit',
      engines: {
        livekit: { enabled: true },
        turn: { enabled: false, tlsEnabled: false, maxMeshParticipants: 3 },
        p2p: { enabled: false, maxParticipants: 2, stunConfigured: false },
      },
      transport: { defaultMode: 'auto', forceMode: false, turnTlsConfigured: false },
    },
    callEngine: 'livekit',
    activeEngine: 'livekit',
    activeTab: 'account',
    deviceToken: '',
    sessionToken: '',
    transportOverride: '',
    minimizeToTray: false,
    user: null,
    inviteToken: '',

    previewStream: null,
    previewAudioCtx: null,
    previewRaf: null,
    previewMicOn: true,
    previewCamOn: true,

    room: null,
    e2eeCtx: null,
    e2eeKey: '',
    roomName: '',
    displayName: '',
    role: 'guest',
    hostToken: null,
    locked: false,
    safetyCode: '',
    effectiveTransportMode: 'auto',

    micOn: true,
    camOn: true,
    selectedMicId: '',
    selectedCamId: '',
    selectedSpeakerId: '',
    screenOn: false,
    audioShareTrack: null,
    audioShareOn: false,
    handRaised: false,
    raisedHands: new Set(),
    pinnedIdentity: '',
    wbOpen: false,
    chessOpen: false,
    chatOpen: false,
    participantsOpen: false,
    unreadChat: 0,
    whiteboard: null,
    chess: null,
    clock: null,
    chat: null,
    hadRemotePeer: false,
    endingCall: false,
    escalating: false,
    autoEndTimer: null,
    peekSelfShare: false,
    veilDismissed: false,
    sharingSelfWindow: false,
    statsTimer: null,
    sessionTimer: null,
    sessionStartedAt: 0,
    prevBytesSent: 0,
    prevBytesRecv: 0,
    prevStatsTs: 0,
    activeScreenTrack: null,
    activeScreenOwner: '',
    desktopAudioPeers: new Set(),
    decryptionErrorPeers: new Set(),
    pttActive: false,

    // Companion E2EE Messenger
    dmKeyPair: null,
    dmPeers: [],
    dmActivePeer: null,
    dmPollTimer: null,
  };

  function toast(text, type = '') {
    const stack = $('toast-stack');
    const el = document.createElement('div');
    el.className = `toast ${type}`.trim();
    el.textContent = text;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 180ms ease';
      setTimeout(() => el.remove(), 200);
    }, 2900);
  }

  function formatTime(ts) {
    try {
      return new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ts));
    } catch { return ''; }
  }

  function formatElapsed(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function showLobbyError(msg) {
    const el = $('lobby-error');
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  function openModal(id) { $(id).classList.remove('hidden'); }
  function closeModal(id) { $(id).classList.add('hidden'); }

  function normalizeOrigin(raw) {
    let s = (raw || '').trim();
    if (!s) return '';
    if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
    return new URL(s).origin;
  }

  function buildDesktopDeepLink(serverUrl, room, key, inviteToken = '') {
    const u = new URL('sezarmeet://join');
    if (serverUrl) u.searchParams.set('server', serverUrl);
    if (room) u.searchParams.set('room', room);
    if (inviteToken) u.searchParams.set('invite', inviteToken);
    if (key) u.hash = `k=${encodeURIComponent(key)}`;
    return u.toString();
  }

  function parseRole(p) {
    try { return JSON.parse(p.metadata || '{}').role === 'host' ? 'host' : 'guest'; } catch { return 'guest'; }
  }

  async function apiReq(apiPath, opts = {}) {
    if (!state.serverUrl) {
      return { ok: false, status: 0, data: { error: 'Server URL is not configured.' } };
    }
    return API.apiRequest({
      serverUrl: state.serverUrl,
      path: apiPath,
      method: opts.method || 'GET',
      authorization: opts.authorization || '',
      deviceToken: opts.deviceToken || '',
      body: opts.body,
    });
  }

  function pushCallState() {
    API.setCallState({ inRoom: Boolean(state.room), micOn: state.micOn, camOn: state.camOn });
  }

  function parseUid(p) {
    if (p?.uid) return p.uid;
    try { return JSON.parse(p?.metadata || '{}').uid || ''; } catch { return ''; }
  }

  function showNetworkBanner(msg) {
    const el = $('room-network-banner');
    const txt = $('room-network-text');
    if (!el || !txt) return;
    txt.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  function syncEngineUI() {
    const lkOn = state.config.engines?.livekit?.enabled !== false;
    const turnOn = Boolean(state.config.engines?.turn?.enabled);
    const p2pOn = Boolean(state.config.engines?.p2p?.enabled);
    if (state.callEngine === 'livekit' && !lkOn) state.callEngine = turnOn ? 'turn' : (p2pOn ? 'p2p' : 'livekit');
    if (state.callEngine === 'turn' && !turnOn) state.callEngine = lkOn ? 'livekit' : (p2pOn ? 'p2p' : 'turn');
    if (state.callEngine === 'p2p' && !p2pOn) state.callEngine = lkOn ? 'livekit' : 'turn';
    const keySize = Number(state.activeKeySize || state.config?.e2eeKeySize) === 128 ? 128 : 256;
    const cipherLabel = `AES-${keySize}-GCM`;
    const lkBtn = $('engine-livekit-btn');
    const turnBtn = $('engine-turn-btn');
    const p2pBtn = $('engine-p2p-btn');
    if (lkBtn) {
      lkBtn.disabled = !lkOn;
      lkBtn.title = lkOn ? `LiveKit SFU (up to 10 peers · ${cipherLabel} E2EE)` : 'Disabled on this server';
      lkBtn.classList.toggle('active', state.callEngine === 'livekit' && lkOn);
      lkBtn.textContent = lkOn ? 'LiveKit' : 'LiveKit (Off)';
    }
    if (turnBtn) {
      turnBtn.disabled = !turnOn;
      const tlsLabel = state.config.engines?.turn?.tlsEnabled ? 'TLS/DTLS' : 'TURN';
      turnBtn.title = turnOn ? `TURN Mesh via isolated coturn (max 3 peers · auto-scales · ${tlsLabel})` : 'Disabled on this server';
      turnBtn.classList.toggle('active', state.callEngine === 'turn' && turnOn);
      turnBtn.textContent = turnOn ? 'TURN' : 'TURN (Off)';
    }
    if (p2pBtn) {
      p2pBtn.classList.toggle('hidden', !p2pOn);
      p2pBtn.disabled = !p2pOn;
      p2pBtn.title = 'Optional direct P2P for 1:1 calls only (internal STUN)';
      p2pBtn.classList.toggle('active', state.callEngine === 'p2p' && p2pOn);
    }
    const hint = $('engine-status-hint');
    if (hint) {
      hint.textContent = state.callEngine === 'p2p'
        ? '1:1 Direct · internal STUN'
        : (state.callEngine === 'turn'
          ? 'Mesh max 3 · auto-scales'
          : `SFU · max ${state.config.maxParticipants || 10}`);
    }
  }

  function updateTransportChip() {
    const eff = Transport.resolveEffectiveMode(state.transportOverride, state.config.transport);
    const label = Transport.MODES[eff]?.label || eff;
    $('transport-summary-chip').textContent = `Transport: ${label}`;
    $('setting-transport').value = state.transportOverride || '';
    const note = [];
    if (state.config.transport.forceMode) {
      note.push(`Server policy enforces ${state.config.transport.defaultMode.toUpperCase()}.`);
    }
    if (!state.config.transport.turnTlsConfigured) {
      note.push('TURN/TLS is not configured on this server; TCP/TLS falls back to ICE/TCP.');
    }
    $('setting-transport-note').textContent = note.join(' ');
  }

  /* ==================== INIT & TITLEBAR ==================== */
  function bindTitlebar() {
    $('win-min-btn').addEventListener('click', () => API.windowMinimize());
    $('win-max-btn').addEventListener('click', async () => {
      const isMax = await API.windowToggleMaximize();
      updateMaxIcon(isMax);
    });
    $('win-close-btn').addEventListener('click', () => API.windowClose());
    API.onMaximizeChanged(updateMaxIcon);
  }

  function updateMaxIcon(isMax) {
    $('win-max-icon').innerHTML = isMax
      ? '<rect x="6" y="4" width="14" height="14" rx="1"/><path d="M4 8v12h12"/>'
      : '<rect x="4" y="4" width="16" height="16" rx="1"/>';
  }

  function bindModals() {
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.closeModal;
        closeModal(id);
        if (id === 'dm-modal') stopDmPoll();
        if (id === 'screen-picker-modal') API.clearScreenSource();
      });
    });
    document.querySelectorAll('.modal-backdrop').forEach((bd) => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd) {
          bd.classList.add('hidden');
          if (bd.id === 'dm-modal') stopDmPoll();
          if (bd.id === 'screen-picker-modal') API.clearScreenSource();
        }
      });
    });
  }

  async function init() {
    bindTitlebar();
    bindModals();
    bindLobbyEvents();
    bindRoomEvents();
    bindSettingsEvents();
    bindDmEvents();
    $('room-network-close')?.addEventListener('click', () => showNetworkBanner(''));

    const support = E2EE.checkSupport();
    const chip = $('e2ee-support-chip');
    if (support.supported) {
      chip.className = 'status-chip ok';
      chip.textContent = 'E2EE Ready (AES-256-GCM)';
    } else {
      chip.className = 'status-chip err';
      chip.textContent = 'E2EE Unsupported';
      showLobbyError(support.reason);
    }

    state.appInfo = await API.getAppInfo();
    $('app-version-note').textContent = `SezarMeet Desktop v${state.appInfo.version} · ${state.appInfo.platform} · Electron ${state.appInfo.electron}`;
    $('picker-audio-row').classList.toggle('hidden', !state.appInfo.supportsLoopbackAudio);
    if (!state.appInfo.supportsLoopbackAudio) {
      $('picker-share-audio').checked = false;
    }

    const prefs = await API.getPrefs();
    state.serverUrl = prefs.serverUrl || '';
    state.deviceToken = prefs.deviceToken || '';
    state.sessionToken = prefs.sessionToken || '';
    state.transportOverride = prefs.transportOverride || '';
    state.minimizeToTray = Boolean(prefs.minimizeToTray);

    if (prefs.displayName) $('join-name').value = prefs.displayName;
    if (prefs.lastRoom) $('join-room').value = prefs.lastRoom;
    $('setting-min-tray').checked = state.minimizeToTray;
    $('setting-server-url').value = state.serverUrl;
    $('lobby-server-input').value = state.serverUrl;
    $('join-e2ee-key').value = E2EE.generatePassphrase();

    API.onToggleMic(() => { if (state.room) toggleMic(); });
    API.onToggleCam(() => { if (state.room) toggleCam(); });
    API.onDeepLink(async (link) => {
      if (!link) return;
      if (link.serverUrl) {
        await applyServerUrl(link.serverUrl, true);
      }
      if (link.room) $('join-room').value = link.room;
      if (link.key) $('join-e2ee-key').value = link.key;
      if (link.inviteToken) {
        state.inviteToken = link.inviteToken;
        state.activeTab = 'guest';
        if (state.serverConnected) await verifyLoadedInvite(link.inviteToken);
        updateAuthUI();
      }
      toast('Invite link loaded from system handler.', 'ok');
    });

    if (state.serverUrl) {
      await connectToServer(state.serverUrl, false);
    } else {
      updateAuthUI();
      updateTransportChip();
    }

    await startLobbyPreview();
  }

  async function applyServerUrl(rawUrl, silentToast = false) {
    let origin;
    try {
      origin = normalizeOrigin(rawUrl);
    } catch {
      showLobbyError('Enter a valid HTTPS server URL (or http://localhost for local testing).');
      return false;
    }
    const changed = origin !== state.serverUrl;
    state.serverUrl = origin;
    if (changed) {
      state.deviceToken = '';
      state.sessionToken = '';
      state.user = null;
      state.dmKeyPair = null;
      state.dmActivePeer = null;
      state.dmPeers = [];
      stopDmPoll();
    }
    await API.setPrefs({ serverUrl: origin });
    $('setting-server-url').value = origin;
    $('lobby-server-input').value = origin;
    const ok = await connectToServer(origin, !silentToast);
    return ok;
  }

  async function connectToServer(origin, showToast = true) {
    showLobbyError('');
    state.serverConnected = false;
    $('titlebar-server').textContent = origin;

    const res = await API.apiRequest({ serverUrl: origin, path: '/api/config', method: 'GET' });
    if (!res.ok) {
      showLobbyError(res.data?.error || 'Unable to reach server /api/config.');
      updateAuthUI();
      return false;
    }
    state.config = res.data;
    state.serverConnected = true;

    state.activeKeySize = Number(state.config.e2eeKeySize) === 128 ? 128 : 256;
    const cipherLabel = `AES-${state.activeKeySize}-GCM`;
    const e2eeChip = $('e2ee-support-chip');
    if (e2eeChip && e2eeChip.classList.contains('ok')) {
      e2eeChip.textContent = `E2EE Ready (${cipherLabel})`;
    }
    const cipherChip = $('e2ee-cipher-chip');
    if (cipherChip) cipherChip.textContent = cipherLabel;
    const zkNote = $('desktop-zk-cipher-note');
    if (zkNote) zkNote.textContent = `Zero-knowledge E2EE · ${cipherLabel}.`;
    const secCipherCode = $('security-modal-cipher-code');
    if (secCipherCode) secCipherCode.textContent = cipherLabel;

    const brand = state.config.serverName || 'SezarMeet';
    $('server-brand-title').textContent = brand;
    $('tb-brand').textContent = brand;
    $('lobby-max-users').textContent = String(state.config.maxParticipants || 10);
    $('desktop-only-chip').classList.toggle('hidden', state.config.webClientEnabled !== false);
    $('connected-server-url').textContent = origin;
    if (!state.config.allowCustomRooms) {
      $('join-room').value = state.config.defaultRoom;
      $('join-room').readOnly = true;
    } else {
      $('join-room').readOnly = false;
      if (!$('join-room').value) $('join-room').value = state.config.defaultRoom;
    }

    if (state.inviteToken) {
      await verifyLoadedInvite(state.inviteToken);
    }

    if (state.sessionToken && state.config.authMode !== 'guest') {
      const me = await apiReq('/api/auth/me', { authorization: `Bearer ${state.sessionToken}` });
      if (me.ok && me.data?.user) {
        state.user = me.data.user;
        if (me.data.eventsWsUrl) state.config.eventsWsUrl = me.data.eventsWsUrl;
        await initCompanionCrypto();
        initHub();
        state.hub?.connectEvents();
        state.hub?.refresh();
      } else {
        state.sessionToken = '';
        state.user = null;
        await API.setPrefs({ sessionToken: '' });
      }
    }
    initHub();

    if (state.config.authMode === 'registered') state.activeTab = 'account';
    else if (state.config.authMode === 'guest') state.activeTab = 'guest';
    else state.activeTab = state.inviteToken ? 'guest' : 'account';

    state.callEngine = state.config.defaultEngine === 'turn' ? 'turn' : 'livekit';

    updateAuthUI();
    syncEngineUI();
    updateTransportChip();
    if (showToast) toast(`Connected to ${brand}.`, 'ok');
    return true;
  }

  function initHub() {
    if (state.hub || !window.SezarHub) return;
    state.hub = new window.SezarHub({
      api: (path, init = {}) => apiReq(path, init),
      fetchAvatar: async (userId, updatedAt) => {
        if (!state.sessionToken || !state.serverUrl || !API.fetchAvatar) return null;
        const res = await API.fetchAvatar({
          serverUrl: state.serverUrl,
          authorization: `Bearer ${state.sessionToken}`,
          userId,
          updatedAt,
        });
        if (!res?.ok || !res.bytes) return null;
        return URL.createObjectURL(new Blob([res.bytes], { type: res.mime || 'image/png' }));
      },
      uploadAvatar: async (file) => {
        if (!state.sessionToken || !state.serverUrl || !API.uploadAvatar) {
          return { ok: false, status: 400, data: { error: 'Not signed in.' } };
        }
        const buf = new Uint8Array(await file.arrayBuffer());
        return API.uploadAvatar({
          serverUrl: state.serverUrl,
          authorization: `Bearer ${state.sessionToken}`,
          mime: file.type || 'application/octet-stream',
          bytes: buf,
        });
      },
      getSessionToken: () => state.sessionToken,
      setSessionToken: async (tok) => {
        state.sessionToken = tok || '';
        await API.setPrefs({ sessionToken: state.sessionToken });
      },
      getUser: () => state.user,
      getConfig: () => state.config,
      getKeyPair: () => state.dmKeyPair,
      getDefaultEngine: () => state.callEngine,
      getTransportMode: () => Transport.resolveEffectiveMode(state.transportOverride, state.config.transport),
      getEventsWsUrl: () => {
        if (state.config.eventsWsUrl) return state.config.eventsWsUrl;
        if (!state.serverUrl) return '';
        const u = new URL(state.serverUrl);
        u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
        u.pathname = '/events';
        return u.toString();
      },
      getActiveRoom: () => ({
        inRoom: Boolean(state.room),
        room: state.roomName,
        engine: state.activeEngine,
        transportMode: state.effectiveTransportMode || 'auto',
        e2eeKey: state.e2eeKey,
      }),
      onJoinRoom: async ({ room, engine, transportMode, e2eeKey, video }) => {
        if (state.room) return toast('Leave the current call first to switch rooms.', 'err');
        $('join-room').value = room;
        $('join-e2ee-key').value = e2eeKey;
        const targetEngine = engine === 'p2p' && state.config.engines?.p2p?.enabled
          ? 'p2p'
          : (engine === 'turn' && state.config.engines?.turn?.enabled ? 'turn' : 'livekit');
        state.activeTab = 'account';
        await joinRoom({
          overrideRoom: room,
          overrideEngine: targetEngine,
          overrideTransportMode: transportMode,
          overrideKey: e2eeKey,
          overrideVideo: video,
        });
      },
      copyText: (t) => API.copyText(t),
      onToast: (m, t) => toast(m, t),
      onNotify: (title, body) => API.showNotification?.(title, body),
      onDmEvent: () => { if (state.dmActivePeer) loadDmMessages(); },
      openModal: (id) => openModal(id),
      closeModal: (id) => closeModal(id),
    });
  }

  async function verifyLoadedInvite(token) {
    const res = await apiReq(`/api/invites/check?token=${encodeURIComponent(token)}`);
    if (res.ok && res.data?.valid) {
      $('invite-badge').classList.remove('hidden');
      $('invite-badge-text').textContent = `Invite valid · room: ${res.data.room} (${res.data.remainingUses} left)`;
      $('join-room').value = res.data.room;
      $('join-password-field').classList.add('hidden');
    } else {
      state.inviteToken = '';
      $('invite-badge').classList.add('hidden');
      showLobbyError(res.data?.error || 'Invite link is invalid or expired.');
    }
  }

  function updateAuthUI() {
    $('server-connect-form').classList.toggle('hidden', state.serverConnected);
    $('connected-server-bar').classList.toggle('hidden', !state.serverConnected);
    $('setup-admin-form')?.classList.add('hidden');
    $('pair-form').classList.add('hidden');
    $('login-form').classList.add('hidden');
    $('join-form').classList.add('hidden');
    $('signed-in-bar').classList.add('hidden');
    $('signed-in-hub')?.classList.add('hidden');
    $('guest-room-fields')?.classList.add('hidden');
    $('open-admin-btn')?.classList.add('hidden');
    $('guest-access-fields').classList.add('hidden');
    $('lobby-dm-btn').classList.toggle('hidden', !state.user || !state.serverConnected);
    $('change-pw-form').classList.toggle('hidden', !state.user || !state.serverConnected);

    if (!state.serverConnected) {
      $('auth-tabs').classList.add('hidden');
      return;
    }

    const mode = state.config.authMode;
    const needsSetup = Boolean(state.config.needsAdminSetup && mode !== 'guest' && !state.user);
    const showTabs = mode === 'both' && (!needsSetup || state.config.hasLegacyPasswords);
    $('auth-tabs').classList.toggle('hidden', !showTabs);
    $('tab-account').classList.toggle('active', state.activeTab === 'account');
    $('tab-guest').classList.toggle('active', state.activeTab === 'guest');

    if (needsSetup && (state.activeTab === 'account' || !state.config.hasLegacyPasswords)) {
      $('setup-admin-form')?.classList.remove('hidden');
      return;
    }

    if (state.activeTab === 'account' && mode !== 'guest') {
      if (state.user) {
        $('join-form').classList.remove('hidden');
        $('signed-in-bar').classList.remove('hidden');
        $('signed-in-hub')?.classList.remove('hidden');
        $('open-admin-btn')?.classList.toggle('hidden', state.user.role !== 'admin');
        $('signed-in-name').textContent = `${state.user.displayName} (@${state.user.username})`;
        $('signed-in-role').textContent = state.user.role;
        $('join-name-field').classList.add('hidden');
        $('join-name').required = false;
        state.hub?.renderMyAvatar();
      } else {
        $('login-form').classList.remove('hidden');
      }
    } else {
      $('join-form').classList.remove('hidden');
      $('guest-room-fields')?.classList.remove('hidden');
      $('join-name-field').classList.remove('hidden');
      $('join-name').required = true;
      $('guest-access-fields').classList.remove('hidden');
      $('join-password-field').classList.toggle('hidden', Boolean(state.inviteToken) || !state.config.hasLegacyPasswords);
    }
  }

  /* ==================== LOBBY PREVIEW & DEVICES ==================== */
  async function populateDeviceSelects(micId, camId, spkId) {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    const fill = (id, kind, fallback) => {
      const el = $(id); if (!el) return;
      const prev = el.value; el.innerHTML = '';
      const list = devices.filter((d) => d.kind === kind);
      if (!list.length) { const o = document.createElement('option'); o.value = ''; o.textContent = fallback; el.appendChild(o); return; }
      list.forEach((d, idx) => { const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || `${fallback} ${idx + 1}`; el.appendChild(o); });
      if (prev && list.some((d) => d.deviceId === prev)) el.value = prev;
    };
    fill(micId, 'audioinput', 'Default microphone');
    fill(camId, 'videoinput', 'Default camera');
    if (spkId) fill(spkId, 'audiooutput', 'Default output');
  }

  async function startLobbyPreview() {
    stopLobbyPreview();
    if (!navigator.mediaDevices?.getUserMedia) return;
    const audioId = $('lobby-mic-select').value;
    const videoId = $('lobby-cam-select').value;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: state.previewMicOn ? (audioId ? { deviceId: { exact: audioId } } : true) : false,
        video: state.previewCamOn ? (videoId ? { deviceId: { exact: videoId }, width: { ideal: 640 }, height: { ideal: 360 } } : { width: { ideal: 640 }, height: { ideal: 360 } }) : false,
      });
      state.previewStream = stream;
      $('preview-video').srcObject = stream;
      $('preview-placeholder').classList.toggle('hidden', stream.getVideoTracks().length > 0 && state.previewCamOn);
      const aTracks = stream.getAudioTracks();
      if (aTracks.length > 0 && window.AudioContext) {
        try {
          const ctx = new AudioContext();
          const analyser = ctx.createAnalyser(); analyser.fftSize = 256;
          ctx.createMediaStreamSource(new MediaStream([aTracks[0]])).connect(analyser);
          state.previewAudioCtx = ctx;
          const bins = new Uint8Array(analyser.frequencyBinCount);
          const pump = () => {
            if (!state.previewAudioCtx) return;
            analyser.getByteFrequencyData(bins);
            let sum = 0; for (let i = 0; i < bins.length; i++) sum += bins[i];
            $('mic-meter-fill').style.width = `${state.previewMicOn ? Math.min(100, Math.round((sum / bins.length / 90) * 100)) : 0}%`;
            state.previewRaf = requestAnimationFrame(pump);
          };
          pump();
        } catch {}
      }
      await populateDeviceSelects('lobby-mic-select', 'lobby-cam-select');
    } catch {
      $('preview-placeholder').classList.remove('hidden');
      $('preview-status-text').textContent = 'Camera/mic unavailable';
      await populateDeviceSelects('lobby-mic-select', 'lobby-cam-select');
    }
  }

  function stopLobbyPreview() {
    if (state.previewRaf) { cancelAnimationFrame(state.previewRaf); state.previewRaf = null; }
    if (state.previewAudioCtx) { state.previewAudioCtx.close().catch(() => {}); state.previewAudioCtx = null; }
    if (state.previewStream) { state.previewStream.getTracks().forEach((t) => t.stop()); state.previewStream = null; }
    if ($('preview-video')) $('preview-video').srcObject = null;
  }

  function bindLobbyEvents() {
    $('server-connect-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await applyServerUrl($('lobby-server-input').value);
    });

    $('change-server-btn').addEventListener('click', () => {
      state.serverConnected = false;
      $('lobby-server-input').value = state.serverUrl;
      updateAuthUI();
    });

    $('tab-account').addEventListener('click', () => { state.activeTab = 'account'; showLobbyError(''); updateAuthUI(); });
    $('tab-guest').addEventListener('click', () => { state.activeTab = 'guest'; showLobbyError(''); updateAuthUI(); });
    $('engine-livekit-btn').addEventListener('click', () => {
      if (state.config.engines?.livekit?.enabled === false) return;
      state.callEngine = 'livekit'; syncEngineUI();
    });
    $('engine-turn-btn').addEventListener('click', () => {
      if (!state.config.engines?.turn?.enabled) return;
      state.callEngine = 'turn'; syncEngineUI();
    });
    $('engine-p2p-btn')?.addEventListener('click', () => {
      if (!state.config.engines?.p2p?.enabled) return;
      state.callEngine = 'p2p'; syncEngineUI();
    });

    $('preview-mic-btn').addEventListener('click', () => {
      state.previewMicOn = !state.previewMicOn;
      $('preview-mic-btn').classList.toggle('active', state.previewMicOn);
      $('preview-mic-btn').classList.toggle('off', !state.previewMicOn);
      if (state.previewStream) state.previewStream.getAudioTracks().forEach((t) => { t.enabled = state.previewMicOn; });
    });
    $('preview-cam-btn').addEventListener('click', async () => {
      state.previewCamOn = !state.previewCamOn;
      $('preview-cam-btn').classList.toggle('active', state.previewCamOn);
      $('preview-cam-btn').classList.toggle('off', !state.previewCamOn);
      await startLobbyPreview();
    });
    $('lobby-mic-select').addEventListener('change', startLobbyPreview);
    $('lobby-cam-select').addEventListener('change', startLobbyPreview);

    $('gen-key-btn').addEventListener('click', () => {
      $('join-e2ee-key').value = E2EE.generatePassphrase();
      toast('Rotated 256-bit E2EE room key.', 'ok');
    });
    $('toggle-key-vis-btn').addEventListener('click', () => {
      const inp = $('join-e2ee-key');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
    $('clear-invite-btn').addEventListener('click', () => {
      state.inviteToken = '';
      $('invite-badge').classList.add('hidden');
      updateAuthUI();
    });

    $('setup-admin-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      showLobbyError('');
      const pairingCode = $('setup-pairing-code').value.trim();
      const username = $('setup-username').value.trim();
      const displayName = $('setup-display-name').value.trim();
      const password = $('setup-password').value;
      const res = await apiReq('/api/auth/setup-admin', {
        method: 'POST',
        body: { pairingCode, username, displayName, password },
      });
      if (!res.ok) return showLobbyError(res.data?.error || 'Admin setup failed.');
      state.config.needsAdminSetup = false;
      state.sessionToken = res.data.sessionToken;
      state.deviceToken = res.data.deviceToken || '';
      state.user = res.data.user;
      if (res.data.eventsWsUrl) state.config.eventsWsUrl = res.data.eventsWsUrl;
      await API.setPrefs({ sessionToken: state.sessionToken, deviceToken: state.deviceToken });
      $('setup-password').value = '';
      await initCompanionCrypto();
      initHub();
      state.hub?.connectEvents();
      state.hub?.refresh();
      toast(`Admin account @${state.user.username} created! Click "Users" to add teammates.`, 'ok');
      updateAuthUI();
    });

    $('pair-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      showLobbyError('');
      const code = $('pair-code-input').value.trim();
      const res = await apiReq('/api/auth/pair', { method: 'POST', body: { code } });
      if (!res.ok) return showLobbyError(res.data?.error || 'Verification failed.');
      state.deviceToken = res.data.deviceToken;
      await API.setPrefs({ deviceToken: state.deviceToken });
      $('pair-code-input').value = '';
      toast('Server verified and paired.', 'ok');
      updateAuthUI();
    });

    $('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      showLobbyError('');
      const username = $('login-username').value.trim();
      const password = $('login-password').value;
      const res = await apiReq('/api/auth/login', {
        method: 'POST',
        body: { username, password },
      });
      if (!res.ok) return showLobbyError(res.data?.error || 'Sign-in failed.');
      state.sessionToken = res.data.sessionToken;
      state.user = res.data.user;
      if (res.data.eventsWsUrl) state.config.eventsWsUrl = res.data.eventsWsUrl;
      await API.setPrefs({ sessionToken: state.sessionToken });
      $('login-password').value = '';
      await initCompanionCrypto();
      initHub();
      state.hub?.connectEvents();
      state.hub?.refresh();
      toast(`Signed in as ${state.user.displayName}.`, 'ok');
      updateAuthUI();
    });

    $('sign-out-btn').addEventListener('click', async () => {
      if (state.sessionToken) {
        apiReq('/api/auth/logout', { method: 'POST', authorization: `Bearer ${state.sessionToken}` }).catch(() => {});
      }
      state.sessionToken = ''; state.user = null;
      state.dmKeyPair = null; state.dmActivePeer = null; state.dmPeers = [];
      state.hub?.disconnectEvents();
      window.SezarAvatars?.clear?.();
      stopDmPoll();
      await API.setPrefs({ sessionToken: '' });
      updateAuthUI();
      toast('Signed out.');
    });

    $('lobby-copy-invite-btn').addEventListener('click', async () => {
      const room = $('join-room').value.trim();
      const key = $('join-e2ee-key').value.trim();
      const link = state.config.webClientEnabled === false
        ? buildDesktopDeepLink(state.serverUrl, room, key, state.inviteToken)
        : E2EE.buildInviteLink(room, key, state.inviteToken, state.serverUrl);
      await API.copyText(link);
      toast('Invite link (#k=...) copied.', 'ok');
    });

    $('join-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await joinRoom();
    });
  }

  function bindSettingsEvents() {
    $('lobby-settings-btn').addEventListener('click', () => {
      populateDeviceSelects('room-mic-select', 'room-cam-select', 'room-speaker-select');
      $('setting-server-url').value = state.serverUrl;
      updateTransportChip();
      openModal('settings-modal');
    });
    $('room-settings-btn').addEventListener('click', () => {
      populateDeviceSelects('room-mic-select', 'room-cam-select', 'room-speaker-select');
      $('setting-server-url').value = state.serverUrl;
      updateTransportChip();
      openModal('settings-modal');
    });
    $('save-server-url-btn').addEventListener('click', async () => {
      const ok = await applyServerUrl($('setting-server-url').value);
      if (ok) toast('Server URL updated.', 'ok');
    });
    $('setting-transport').addEventListener('change', async (e) => {
      state.transportOverride = e.target.value;
      await API.setPrefs({ transportOverride: state.transportOverride });
      updateTransportChip();
      toast('Transport mode saved (applies on next join).', 'ok');
    });
    $('setting-min-tray').addEventListener('change', async (e) => {
      state.minimizeToTray = Boolean(e.target.checked);
      await API.setPrefs({ minimizeToTray: state.minimizeToTray });
    });
    $('room-mic-select').addEventListener('change', (e) => {
      state.selectedMicId = e.target.value || '';
      if ($('lobby-mic-select')) $('lobby-mic-select').value = state.selectedMicId;
      if (state.room && state.selectedMicId) state.room.switchActiveDevice('audioinput', state.selectedMicId).catch(() => {});
    });
    $('room-cam-select').addEventListener('change', (e) => {
      state.selectedCamId = e.target.value || '';
      if ($('lobby-cam-select')) $('lobby-cam-select').value = state.selectedCamId;
      if (state.room && state.selectedCamId) state.room.switchActiveDevice('videoinput', state.selectedCamId).catch(() => {});
    });
    $('room-speaker-select').addEventListener('change', (e) => {
      state.selectedSpeakerId = e.target.value || '';
      if (state.room && state.selectedSpeakerId) state.room.switchActiveDevice('audiooutput', state.selectedSpeakerId).catch(() => {});
    });

    $('change-pw-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPassword = $('cp-current').value;
      const newPassword = $('cp-new').value;
      const res = await apiReq('/api/auth/change-password', {
        method: 'POST',
        authorization: `Bearer ${state.sessionToken}`,
        body: { currentPassword, newPassword },
      });
      if (!res.ok) return toast(res.data?.error || 'Password change failed.', 'err');
      state.sessionToken = res.data.sessionToken;
      await API.setPrefs({ sessionToken: state.sessionToken });
      $('cp-current').value = ''; $('cp-new').value = '';
      toast('Password updated and old sessions revoked.', 'ok');
    });
  }

  /* ==================== JOIN ROOM ==================== */
  async function joinRoom(opts = {}) {
    showLobbyError('');
    if (!state.serverConnected) return showLobbyError('Connect to a server first.');
    const support = E2EE.checkSupport();
    if (!support.supported) return showLobbyError(support.reason);

    const isAccount = Boolean(state.user && state.activeTab === 'account');
    const name = isAccount ? state.user.displayName : $('join-name').value.trim();
    const room = (opts.overrideRoom || $('join-room').value).trim().toLowerCase();
    const password = $('join-password').value;
    let e2eeKey = (opts.overrideKey || $('join-e2ee-key').value).trim();
    if (!e2eeKey || e2eeKey.length < E2EE.MIN_KEY_LENGTH) {
      e2eeKey = E2EE.generatePassphrase();
      $('join-e2ee-key').value = e2eeKey;
    }
    const desiredCam = opts.overrideVideo !== undefined ? Boolean(opts.overrideVideo) : state.previewCamOn;
    if (!isAccount && name.length < 2) return showLobbyError('Display name must be at least 2 characters.');

    const btn = $('join-submit-btn');
    btn.disabled = true; btn.textContent = 'Connecting…';

    try {
      const requestedTransport = opts.overrideTransportMode || Transport.resolveEffectiveMode(state.transportOverride, state.config.transport);
      const body = { name, room, transportMode: requestedTransport };
      let authorization = '';
      if (isAccount) authorization = `Bearer ${state.sessionToken}`;
      else if (state.inviteToken) body.inviteToken = state.inviteToken;
      else body.password = password;

      let chosenEngine = opts.overrideEngine || state.callEngine;
      if (chosenEngine === 'p2p' && !opts.overrideRoom && !opts.overrideEngine) {
        chosenEngine = state.config.engines?.livekit?.enabled !== false ? 'livekit' : 'turn';
      }
      let isP2p = chosenEngine === 'p2p' && Boolean(state.config.engines?.p2p?.enabled);
      let isTurn = chosenEngine === 'turn' && Boolean(state.config.engines?.turn?.enabled);
      let isMesh = isTurn || isP2p;
      let endpoint = isMesh ? '/api/turn/session' : '/api/token';
      let conflictTransportMode = '';
      let didConflictToast = false;
      if (isMesh) body.engine = isP2p ? 'p2p' : 'turn';

      // Zero-knowledge IPC bridge strictly forbids e2eeKey fields!
      let res = await apiReq(endpoint, { method: 'POST', authorization, body });
      const redirectEngine = res.data?.escalateTo || (res.data?.engineConflict ? res.data?.activeEngine : '');
      if (res.status === 409 && redirectEngine) {
        chosenEngine = redirectEngine;
        conflictTransportMode = res.data.activeTransportMode || '';
        isP2p = chosenEngine === 'p2p';
        isTurn = chosenEngine === 'turn';
        isMesh = isTurn || isP2p;
        endpoint = isMesh ? '/api/turn/session' : '/api/token';
        const modeTag = conflictTransportMode ? ` · ${(Transport.MODES[conflictTransportMode]?.label || conflictTransportMode.toUpperCase())}` : '';
        const engLabel = isP2p ? 'Direct P2P' : (isTurn ? 'TURN/TURNS' : 'LiveKit SFU');
        toast(
          res.data?.escalateTo
            ? `Scaling call to ${engLabel}${modeTag}…`
            : `Room is active on ${engLabel}${modeTag} — switching automatically.`,
          'ok'
        );
        didConflictToast = true;
        const retryBody = {
          ...body,
          forceEngine: true,
          transportMode: conflictTransportMode || requestedTransport,
        };
        if (isMesh) retryBody.engine = isP2p ? 'p2p' : 'turn';
        else delete retryBody.engine;
        res = await apiReq(endpoint, {
          method: 'POST',
          authorization,
          body: retryBody,
        });
      }
      if (!res.ok) throw new Error(res.data?.error || 'Authentication failed.');
      const data = res.data;

      await API.setPrefs({
        displayName: isAccount ? '' : name,
        lastRoom: data.room,
      });

      const selectedMic = $('lobby-mic-select').value || undefined;
      const selectedCam = $('lobby-cam-select').value || undefined;
      state.selectedMicId = selectedMic || '';
      state.selectedCamId = selectedCam || '';
      stopLobbyPreview();

      const savedEffMode = Transport.resolveEffectiveMode(state.transportOverride, data.transport);
      const syncedTransport = data.transport?.forceMode
        ? data.transport.defaultMode
        : (conflictTransportMode
          || (data.roomHasActivePeers && data.roomSettings?.transportMode ? data.roomSettings.transportMode : '')
          || opts.overrideTransportMode
          || state.transportOverride);
      const effMode = Transport.resolveEffectiveMode(syncedTransport, data.transport);
      state.effectiveTransportMode = effMode;
      state.activeEngine = isP2p ? 'p2p' : (isTurn ? 'turn' : 'livekit');
      if (!didConflictToast && !data.transport?.forceMode && (effMode !== savedEffMode || (opts.overrideEngine && opts.overrideEngine !== state.callEngine))) {
        const engLabel = isP2p ? 'P2P 1:1' : (isTurn ? 'TURN/TURNS' : 'LiveKit SFU');
        const modeLabel = Transport.MODES[effMode]?.label || effMode.toUpperCase();
        toast(`Synced with room protocol: ${engLabel} · ${modeLabel}`, 'ok');
      }

      const rawRoomKeySize = data.roomSettings?.e2eeKeySize ?? data.e2eeKeySize ?? state.config.e2eeKeySize ?? 256;
      const roomKeySize = E2EE.normalizeKeySize(rawRoomKeySize);
      if (opts.preserveState && state.activeKeySize && state.activeKeySize !== roomKeySize) {
        throw new Error(`Room cipher mismatch (expected AES-${state.activeKeySize}-GCM, server returned AES-${roomKeySize}-GCM).`);
      }
      state.activeKeySize = roomKeySize;
      const roomCipherLabel = `AES-${roomKeySize}-GCM`;
      const cipherChip = $('e2ee-cipher-chip');
      if (cipherChip) cipherChip.textContent = roomCipherLabel;
      const zkNote = $('desktop-zk-cipher-note');
      if (zkNote) zkNote.textContent = `Zero-knowledge E2EE · ${roomCipherLabel}.`;
      const secCipherCode = $('security-modal-cipher-code');
      if (secCipherCode) secCipherCode.textContent = roomCipherLabel;
      const supportChip = $('e2ee-support-chip');
      if (supportChip && supportChip.classList.contains('ok')) {
        supportChip.textContent = `E2EE Ready (${roomCipherLabel})`;
      }

      let activeRoom;
      let e2eeCtx = null;

      if (isMesh) {
        activeRoom = new window.TurnMeshRoom({
          roomName: data.room,
          identity: data.identity,
          name: data.name,
          role: data.role,
          uid: state.user?.id || '',
          engineMode: isP2p ? 'p2p' : 'turn',
          passphrase: e2eeKey,
          e2eeKeySize: roomKeySize,
          iceServers: data.iceServers || [],
          transportMode: effMode,
          audioCaptureDefaults: { deviceId: selectedMic },
          videoCaptureDefaults: { deviceId: selectedCam },
        });
        if (!isP2p && activeRoom.rtcConfig.usedFallbackTcp) {
          toast('TURNS TLS cert not active on server; using TURN TCP relay.', 'err');
        }
      } else {
        const { connectOptions, usedFallbackTcp } = Transport.buildConnectOptions(effMode, data.transport?.turnServers || []);
        if (usedFallbackTcp) {
          toast('TURN/TLS not configured on server; using ICE/TCP mode.', 'err');
        }
        const publishDefaults = Transport.tunePublishDefaults(effMode, {
          videoCodec: 'vp8',
          simulcast: false,
          screenShareEncoding: LK.ScreenSharePresets.h1080fps15.encoding,
          dtx: true,
          red: true,
        }, 2);
        e2eeCtx = await E2EE.createEncryptedRoomSetup(e2eeKey, {
          adaptiveStream: true,
          dynacast: true,
          singlePeerConnection: true,
          stopLocalTrackOnUnpublish: true,
          audioCaptureDefaults: { deviceId: selectedMic, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          videoCaptureDefaults: { deviceId: selectedCam, resolution: LK.VideoPresets.h540.resolution },
          publishDefaults,
        }, roomKeySize);
        activeRoom = new LK.Room(e2eeCtx.roomOptions);
        await activeRoom.setE2EEEnabled(true);
        activeRoom._lkConnectOptions = connectOptions;
      }

      state.room = activeRoom; state.e2eeCtx = e2eeCtx; state.e2eeKey = e2eeKey;
      state.roomName = data.room; state.displayName = data.name; state.role = data.role;
      state.hostToken = data.hostToken; state.locked = Boolean(data.locked);
      state.micOn = opts.preserveState ? state.micOn : state.previewMicOn;
      state.camOn = opts.preserveState ? state.camOn : desiredCam;
      if (!opts.preserveState) {
        state.screenOn = false; state.audioShareOn = false; state.audioShareTrack = null;
        state.handRaised = false; state.raisedHands.clear(); state.pinnedIdentity = '';
        state.wbOpen = false; state.chessOpen = false; state.chatOpen = false; state.participantsOpen = false;
        state.unreadChat = 0; state.desktopAudioPeers.clear(); state.decryptionErrorPeers.clear();
      }
      state.safetyCode = await E2EE.computeSafetyCode(data.room, e2eeKey);

      wireLiveKitRoom(activeRoom);
      if (isMesh) {
        await activeRoom.connect(data.wsUrl, data.ticket);
      } else {
        await activeRoom.connect(data.url, data.token, activeRoom._lkConnectOptions);
      }

      if (state.micOn) { try { await activeRoom.localParticipant.setMicrophoneEnabled(true); } catch { state.micOn = false; } }
      if (state.camOn) { try { await activeRoom.localParticipant.setCameraEnabled(true); } catch { state.camOn = false; } }

      showNetworkBanner('');
      if (!opts.preserveState) {
        enterRoomUI();
      } else {
        $('stat-mode').textContent = state.effectiveTransportMode.toUpperCase();
        syncDockUI();
        renderAllParticipants();
        updateStageMode();
        if (opts.restoreWb?.length && state.whiteboard?.sendSnapshotTo) {
          sendData({ t: 'wb:snapshot', items: opts.restoreWb }, true);
        }
        if (opts.restoreChess) {
          sendData({ t: 'chess:snapshot', state: opts.restoreChess }, true);
        }
      }
    } catch (err) {
      cleanupSession();
      const rawMsg = err?.message || 'Connection failed.';
      const friendly = rawMsg.toLowerCase().includes('pc connection') ||
        rawMsg.toLowerCase().includes('signaling') ||
        rawMsg.toLowerCase().includes('websocket') ||
        rawMsg.toLowerCase().includes('ice')
        ? Transport.classifyNetworkError(err, state.activeEngine || state.callEngine, state.effectiveTransportMode)
        : rawMsg;
      showLobbyError(friendly);
      startLobbyPreview();
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Join Webinar'; }
    }
  }

  function enterRoomUI() {
    $('lobby-screen').classList.add('hidden');
    $('room-screen').classList.remove('hidden');
    $('room-title').textContent = state.roomName;
    $('safety-code-short').textContent = state.safetyCode.slice(0, 9);
    $('modal-sas-code').textContent = state.safetyCode;
    $('stat-mode').textContent = state.effectiveTransportMode.toUpperCase();
    $('e2ee-alert-strip').classList.add('hidden');

    const isHost = state.role === 'host' && state.hostToken;
    $('host-lock-btn').classList.toggle('hidden', !isHost);
    $('mute-all-btn').classList.toggle('hidden', !isHost);
    $('add-people-btn')?.classList.toggle('hidden', !state.user);
    if (isHost) updateLockUI();

    state.sessionStartedAt = Date.now();
    $('session-timer').textContent = '00:00';
    state.sessionTimer = setInterval(() => {
      $('session-timer').textContent = formatElapsed(Math.floor((Date.now() - state.sessionStartedAt) / 1000));
    }, 1000);

    initWhiteboard();
    initChess();
    initClockIfNeeded();
    $('chess-active-dot')?.classList.add('hidden');
    syncDockUI();
    pushCallState();
    renderAllParticipants();
    updateStageMode();
    startStatsLoop();
    populateDeviceSelects('room-mic-select', 'room-cam-select', 'room-speaker-select');
    sendData({ t: 'wb:req' }, true);
    sendData({ t: 'chess:req' }, true);
  }

  function updateLockUI() {
    $('host-lock-btn').classList.toggle('warn', state.locked);
    $('host-lock-text').textContent = state.locked ? 'Room: Locked' : 'Room: Open';
  }

  function initWhiteboard() {
    if (state.whiteboard) state.whiteboard.destroy();
    state.whiteboard = new window.E2EEWhiteboard($('whiteboard-panel'), {
      onSend: (msg, reliable, dest) => sendData(msg, reliable, dest),
      getLocalId: () => state.room?.localParticipant?.identity || 'local',
      getLocalName: () => state.displayName,
      onToast: (m, t) => toast(m, t),
    });
  }

  function initClockIfNeeded() {
    if (state.clock || !window.AnalogWallClock) return;
    const root = $('analog-clock-root');
    if (!root) return;
    state.clock = new window.AnalogWallClock(root, {
      assetBase: '/shared/clocks',
      onVisibilityChange: () => syncDockUI(),
    });
  }

  function initChess() {
    if (state.chess) state.chess.destroy();
    state.chess = new window.E2EEChess($('chess-panel'), {
      onSend: (msg, reliable) => sendData(msg, reliable),
      getLocalId: () => state.room?.localParticipant?.identity || 'local',
      getLocalName: () => state.displayName,
      onToast: (m, t) => toast(m, t),
      onActivity: (note) => {
        if (!state.chessOpen) {
          $('chess-active-dot')?.classList.remove('hidden');
          if (note && !note.startsWith('Chess move')) toast(note);
        }
      },
    });
  }

  function ensureChat() {
    if (state.chat || !window.SezarFeatures?.Chat) return state.chat;
    state.chat = new window.SezarFeatures.Chat({
      onSend: (msg, reliable) => sendData(msg, reliable),
      getLocalId: () => state.room?.localParticipant?.identity || 'self',
      getLocalName: () => state.displayName || 'You',
      onToast: (m, t) => toast(m, t),
      onCopy: (t) => API.copyText(t),
    });
    return state.chat;
  }

  /* ==================== LIVEKIT / MESH EVENTS & AUTO-ESCALATION ==================== */
  function adaptPublishBitrate() {
    if (!state.room || state.activeEngine !== 'livekit') return;
    const count = 1 + (state.room.remoteParticipants?.size || 0);
    const tier = Transport.getBitrateTier?.(state.effectiveTransportMode, count);
    if (!tier) return;
    try {
      const camPub = state.room.localParticipant?.getTrackPublication?.(LK.Track.Source.Camera);
      const sender = camPub?.track?.sender;
      if (sender && typeof sender.getParameters === 'function') {
        const params = sender.getParameters();
        if (params.encodings && params.encodings.length) {
          params.encodings[0].maxBitrate = tier.maxBitrate;
          params.encodings[0].maxFramerate = tier.maxFramerate;
          sender.setParameters(params).catch(() => {});
        }
      }
    } catch {}
  }

  async function escalateToEngine(targetEngine, transportMode, reason) {
    if (!state.room || state.escalating) return;
    state.escalating = true;
    clearTimeout(state.autoEndTimer);
    const oldRoom = state.room;
    const savedRoomName = state.roomName;
    const savedKey = state.e2eeKey;
    const savedWb = state.whiteboard?.getSnapshot?.() || [];
    const savedChess = state.chess?.hasActiveState?.() ? state.chess.getSnapshot() : null;
    const savedTransport = transportMode || state.effectiveTransportMode || 'auto';

    toast(`Scaling call to ${targetEngine === 'livekit' ? 'LiveKit SFU' : 'TURN Mesh'} (${reason || '4+ participants'})…`, 'ok');
    showNetworkBanner(`Scaling call to ${targetEngine === 'livekit' ? 'LiveKit SFU' : 'TURN Mesh'}…`);

    state.room = null;
    try { await oldRoom.disconnect(); } catch {}
    if (state.e2eeCtx) { state.e2eeCtx.cleanup(); state.e2eeCtx = null; }
    $('audio-container').innerHTML = '';

    try {
      await joinRoom({
        overrideRoom: savedRoomName,
        overrideEngine: targetEngine,
        overrideTransportMode: savedTransport,
        overrideKey: savedKey,
        overrideVideo: state.camOn,
        preserveState: true,
        restoreWb: savedWb,
        restoreChess: savedChess,
      });
      toast(`Connected on ${targetEngine === 'livekit' ? 'LiveKit SFU' : 'TURN Mesh'} with the same E2EE key.`, 'ok');
    } catch (err) {
      showNetworkBanner(err?.message || 'Escalation failed. Please rejoin the call.');
    } finally {
      state.escalating = false;
    }
  }

  function wireLiveKitRoom(room) {
    state.endingCall = false;
    state.hadRemotePeer = room.remoteParticipants.size > 0;
    clearTimeout(state.autoEndTimer);
    ensureChat();

    room.on('escalate', (msg) => {
      if (msg?.targetEngine && msg.targetEngine !== state.activeEngine) {
        escalateToEngine(msg.targetEngine, msg.transportMode, msg.reason);
      }
    });

    room.on('networkError', (info) => {
      const msg = info?.message || Transport.classifyNetworkError('', state.activeEngine, state.effectiveTransportMode);
      showNetworkBanner(msg);
      toast(msg, 'err');
    });

    room.on(LK.RoomEvent.ParticipantConnected, (p) => {
      state.hadRemotePeer = true;
      clearTimeout(state.autoEndTimer);
      toast(`${p.name || 'Participant'} joined.`, 'ok');
      renderAllParticipants();
      adaptPublishBitrate();
      if (shouldSendSnapshot()) {
        if (state.whiteboard?.sendSnapshotTo) state.whiteboard.sendSnapshotTo(p.identity);
        else {
          const items = state.whiteboard?.getSnapshot() || [];
          if (items.length) sendData({ t: 'wb:snapshot', items }, true, [p.identity]);
        }
        if (state.chess?.hasActiveState()) sendData({ t: 'chess:snapshot', state: state.chess.getSnapshot() }, true, [p.identity]);
      }
      if (state.handRaised) sendData({ t: 'hand', raised: true }, true, [p.identity]);
    });

    room.on(LK.RoomEvent.ParticipantDisconnected, (p) => {
      state.decryptionErrorPeers.delete(p.identity);
      state.raisedHands.delete(p.identity);
      state.desktopAudioPeers.delete(p.identity);
      state.chess?.handlePeerDisconnected(p.identity);
      if (state.pinnedIdentity === p.identity) state.pinnedIdentity = '';
      if (state.activeScreenOwner === p.identity) clearScreenShare();
      updateDesktopAudioPill();
      renderAllParticipants();
      adaptPublishBitrate();
      if (!state.escalating && state.hadRemotePeer && state.room && state.room.remoteParticipants.size === 0 && !state.endingCall) {
        clearTimeout(state.autoEndTimer);
        state.autoEndTimer = setTimeout(() => {
          if (!state.escalating && state.room && state.room.remoteParticipants.size === 0 && !state.endingCall) {
            state.endingCall = true;
            window.SezarFeatures?.SFX?.playCallEnd?.();
            leaveRoom(true);
            toast('Call ended — the other participant left.');
          }
        }, 1500);
      }
    });

    room.on(LK.RoomEvent.TrackSubscribed, (track, pub, participant) => {
      if (track.kind === LK.Track.Kind.Audio) {
        const el = track.attach();
        el.dataset.sid = pub.trackSid;
        el.dataset.source = track.source;
        if (track.source === LK.Track.Source.ScreenShareAudio) {
          el.volume = Number($('desktop-audio-volume').value || 100) / 100;
          state.desktopAudioPeers.add(participant.identity);
          updateDesktopAudioPill();
          toast(`${participant.name || 'Participant'} is sharing desktop audio.`, 'ok');
        }
        $('audio-container').appendChild(el);
        if (typeof el.play === 'function') {
          try { el.play().catch(() => {}); } catch {}
        }
      } else if (track.source === LK.Track.Source.ScreenShare) {
        showScreenShare(track, participant);
      }
      renderAllParticipants();
    });

    room.on(LK.RoomEvent.TrackUnsubscribed, (track, _pub, participant) => {
      if (track.kind === LK.Track.Kind.Audio) {
        track.detach().forEach((el) => el.remove());
        if (track.source === LK.Track.Source.ScreenShareAudio) {
          state.desktopAudioPeers.delete(participant.identity);
          updateDesktopAudioPill();
        }
      } else if (track.source === LK.Track.Source.ScreenShare) {
        clearScreenShare();
      }
      renderAllParticipants();
    });

    room.on(LK.RoomEvent.LocalTrackPublished, (pub) => {
      if (pub.source === LK.Track.Source.ScreenShare && pub.track) {
        state.screenOn = true; showScreenShare(pub.track, room.localParticipant); syncDockUI();
      }
      renderAllParticipants();
    });
    room.on(LK.RoomEvent.LocalTrackUnpublished, (pub) => {
      if (pub.source === LK.Track.Source.ScreenShare) {
        state.screenOn = false;
        state.sharingSelfWindow = false;
        if (state.activeScreenOwner === room.localParticipant.identity) clearScreenShare();
        syncDockUI();
        updateSelfShareShieldUI();
      }
      renderAllParticipants();
    });

    room.on(LK.RoomEvent.TrackMuted, renderAllParticipants);
    room.on(LK.RoomEvent.TrackUnmuted, renderAllParticipants);
    room.on(LK.RoomEvent.ActiveSpeakersChanged, (speakers) => {
      const ids = new Set(speakers.map((s) => s.identity));
      document.querySelectorAll('.video-tile').forEach((tile) => tile.classList.toggle('speaking', ids.has(tile.dataset.identity)));
    });

    room.on(LK.RoomEvent.DataReceived, (payload, participant) => {
      try {
        const msg = JSON.parse(decoder.decode(payload));
        const senderId = participant?.identity || '';
        const senderName = participant?.name || 'Member';
        if (msg.t === 'call:end') {
          if (state.room && !state.endingCall && (1 + state.room.remoteParticipants.size <= 2)) {
            state.endingCall = true;
            clearTimeout(state.autoEndTimer);
            window.SezarFeatures?.SFX?.playCallEnd?.();
            leaveRoom(true);
            toast('Call ended — the other participant hung up.');
          }
        } else if (msg.t === 'chat' || (msg.t && msg.t.startsWith('chat:'))) {
          ensureChat()?.handleIncoming(msg, senderId, senderName);
          if (msg.t === 'chat' && !state.chatOpen) { state.unreadChat += 1; updateChatBadge(); }
        } else if (msg.t === 'hand') {
          if (msg.raised) { state.raisedHands.add(senderId); toast(`${senderName} raised their hand.`); }
          else state.raisedHands.delete(senderId);
          renderAllParticipants();
        } else if (msg.t === 'react' && typeof msg.emoji === 'string') {
          showReaction(msg.emoji.slice(0, 4), senderName);
        } else if (msg.t === 'wb:req' && senderId && shouldSendSnapshot()) {
          if (state.whiteboard?.sendSnapshotTo) state.whiteboard.sendSnapshotTo(senderId);
          else {
            const items = state.whiteboard?.getSnapshot() || [];
            if (items.length) sendData({ t: 'wb:snapshot', items }, true, [senderId]);
          }
        } else if (msg.t && msg.t.startsWith('wb:')) {
          state.whiteboard?.handleMessage(msg, senderId);
        } else if (msg.t === 'chess:req' && senderId && shouldSendSnapshot() && state.chess?.hasActiveState()) {
          sendData({ t: 'chess:snapshot', state: state.chess.getSnapshot() }, true, [senderId]);
        } else if (msg.t && msg.t.startsWith('chess:')) {
          state.chess?.handleMessage(msg, senderId);
        } else if (msg.t === 'ui:wb' && msg.open && !state.wbOpen && !state.chessOpen && !state.activeScreenTrack) {
          state.wbOpen = true; updateStageMode(); syncDockUI();
        }
      } catch {}
    });

    room.on(LK.RoomEvent.EncryptionError, (err, participantIdentity) => {
      $('e2ee-alert-strip').classList.remove('hidden');
      const badge = $('e2ee-badge-btn');
      badge.classList.remove('secure'); badge.classList.add('bad');
      const id = (typeof participantIdentity === 'string' && participantIdentity) || (String(err?.message || '').match(/\b([hu]-[0-9a-f]{10})\b/i) || [])[1] || '';
      if (id) { state.decryptionErrorPeers.add(id); renderAllParticipants(); }
    });

    room.on(LK.RoomEvent.Disconnected, () => {
      if (state.room && !state.endingCall) { leaveRoom(false); toast('Disconnected from session.'); }
    });
  }

  function updateDesktopAudioPill() {
    $('desktop-audio-pill').classList.toggle('hidden', state.desktopAudioPeers.size === 0);
  }

  function showReaction(emoji, name) {
    window.SezarFeatures?.SFX?.playReaction?.(emoji);
    const layer = $('reaction-layer');
    const el = document.createElement('div');
    el.className = 'reaction-float';
    el.style.left = `${15 + Math.random() * 70}%`;
    const e = document.createTextNode(emoji + ' ');
    const n = document.createElement('span'); n.textContent = name;
    el.append(e, n);
    layer.appendChild(el);
    setTimeout(() => el.remove(), 2650);
  }

  function shouldSendSnapshot() {
    if (!state.room) return false;
    if (state.role === 'host') return true;
    const ids = [state.room.localParticipant.identity, ...Array.from(state.room.remoteParticipants.keys())].sort();
    return ids[0] === state.room.localParticipant.identity;
  }

  async function sendData(obj, reliable = true, destinationIdentities = undefined) {
    if (!state.room || state.room.state !== LK.ConnectionState.Connected) return;
    try { await state.room.localParticipant.publishData(encoder.encode(JSON.stringify(obj)), { reliable, destinationIdentities }); } catch {}
  }

  /* ==================== NATIVE SCREEN / SINGLE-WINDOW SHARE ==================== */
  async function openScreenPicker() {
    if (!state.room) return;
    if (state.screenOn) {
      try { await state.room.localParticipant.setScreenShareEnabled(false); } catch {}
      state.screenOn = false;
      state.sharingSelfWindow = false;
      syncDockUI();
      updateSelfShareShieldUI();
      return;
    }
    const sources = await API.listScreenSources();
    const screens = sources.filter((s) => s.kind === 'screen');
    const windows = sources.filter((s) => s.kind === 'window');

    let selectedSource = null;
    const statusLabel = $('picker-selected-label');
    const startBtn = $('picker-start-btn');
    const hintEl = $('picker-quality-hint');
    const syncHint = () => {
      if (!hintEl) return;
      const q = window.SezarFeatures?.ScreenPrefs?.getQuality?.() || 'medium';
      hintEl.textContent = q === 'low'
        ? '720p · 15fps · 800 kbps'
        : (q === 'high' ? '1440p · 60fps · 4.5 Mbps' : '1080p · 30fps · 2.0 Mbps');
    };
    const syncSelection = () => {
      document.querySelectorAll('#screen-picker-modal .source-card').forEach((el) => {
        el.classList.toggle('selected', Boolean(selectedSource && el.dataset.sourceId === selectedSource.id));
      });
      if (statusLabel) {
        statusLabel.textContent = selectedSource
          ? `Selected: ${selectedSource.name}`
          : 'Select a screen or window to share.';
      }
      if (startBtn) startBtn.disabled = !selectedSource;
    };

    const setTab = (tab) => {
      const showScreens = tab === 'screens';
      selectedSource = null;
      $('picker-tab-screens')?.classList.toggle('active', showScreens);
      $('picker-tab-windows')?.classList.toggle('active', !showScreens);
      $('picker-screens-grid').classList.toggle('hidden', !showScreens);
      $('picker-windows-grid').classList.toggle('hidden', showScreens);
      syncSelection();
    };

    const renderGroup = (container, list, emptyText) => {
      container.innerHTML = '';
      if (!list.length) {
        const e = document.createElement('div');
        e.className = 'chat-empty';
        e.style.gridColumn = '1 / -1';
        e.textContent = emptyText;
        container.appendChild(e);
        return;
      }
      for (const s of list) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'source-card';
        card.dataset.sourceId = s.id;
        if (s.thumbnail) {
          const thumb = document.createElement('img');
          thumb.className = 'source-thumb';
          thumb.src = s.thumbnail;
          thumb.alt = s.name;
          card.appendChild(thumb);
        }
        const meta = document.createElement('div');
        meta.className = 'source-meta';
        if (s.appIcon) {
          const ico = document.createElement('img');
          ico.className = 'source-icon';
          ico.src = s.appIcon;
          meta.appendChild(ico);
        }
        const name = document.createElement('span');
        name.className = 'source-name';
        name.textContent = s.name;
        meta.appendChild(name);
        card.appendChild(meta);
        card.addEventListener('click', () => {
          selectedSource = s;
          syncSelection();
        });
        card.addEventListener('dblclick', () => startSelectedScreenShare(s.id));
        container.appendChild(card);
      }
    };

    renderGroup($('picker-screens-grid'), screens, 'No displays found.');
    renderGroup($('picker-windows-grid'), windows, 'No open application windows found.');
    if ($('picker-tab-screens')) $('picker-tab-screens').onclick = () => setTab('screens');
    if ($('picker-tab-windows')) $('picker-tab-windows').onclick = () => setTab('windows');
    document.querySelectorAll('#screen-picker-modal [data-screen-quality]').forEach((b) => {
      b.addEventListener('click', () => setTimeout(syncHint, 0));
    });
    if (startBtn) {
      startBtn.onclick = () => {
        if (selectedSource) startSelectedScreenShare(selectedSource.id);
      };
    }
    syncHint();
    setTab('screens');
    openModal('screen-picker-modal');
  }

  async function startSelectedScreenShare(sourceId) {
    closeModal('screen-picker-modal');
    if (!state.room) return;
    const sp = window.SezarFeatures?.ScreenPrefs;
    const preset = sp?.getPreset?.() || { id: 'medium', width: 1920, height: 1080, frameRate: 30, maxBitrate: 2_000_000 };
    const sh = sp?.getShield?.() || { enabled: true, mode: 'blur', osExclude: false };
    const includeAudio = state.appInfo.supportsLoopbackAudio && $('picker-share-audio').checked;
    try {
      state.sharingSelfWindow = Boolean(state.appInfo.mediaSourceId && sourceId === state.appInfo.mediaSourceId);
      if (sh.osExclude && API.setContentProtection) await API.setContentProtection(true);
      await API.selectScreenSource({ id: sourceId, audio: includeAudio, audioOnly: false });
      await state.room.localParticipant.setScreenShareEnabled(true, {
        quality: preset.id,
        resolution: { width: preset.width, height: preset.height, frameRate: preset.frameRate },
        audio: includeAudio
          ? { echoCancellation: true, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false }
          : false,
        contentHint: 'detail',
        selfBrowserSurface: 'exclude',
        systemAudio: includeAudio ? 'include' : 'exclude',
      });
      await sp?.applyToRoom?.(state.room, preset.id);
      if (state.micOn) {
        try { await state.room.localParticipant.setMicrophoneEnabled(true); } catch {}
      }
      state.screenOn = true;
      if (state.wbOpen || state.chessOpen) { state.wbOpen = false; state.chessOpen = false; updateStageMode(); }
      syncDockUI();
      updateSelfShareShieldUI();
      toast(includeAudio ? `Sharing (${preset.label}) with audio (E2EE).` : `Sharing (${preset.label}, E2EE).`, 'ok');
    } catch (err) {
      state.sharingSelfWindow = false;
      await API.clearScreenSource();
      if (err?.name !== 'NotAllowedError') toast('Screen share failed.', 'err');
    }
  }

  /* ==================== STANDALONE DESKTOP AUDIO SHARE ==================== */
  async function toggleAudioShare() {
    if (!state.room) return;
    if (state.audioShareOn) {
      if (state.audioShareTrack) {
        try { await state.room.localParticipant.unpublishTrack(state.audioShareTrack, true); } catch {}
        try { state.audioShareTrack.stop(); } catch {}
        state.audioShareTrack = null;
      }
      state.audioShareOn = false;
      syncDockUI();
      toast('Stopped sharing desktop audio.');
      return;
    }

    if (!state.appInfo.supportsLoopbackAudio) {
      return toast('Standalone loopback desktop audio capture is natively supported on Windows. On Linux, use PipeWire/PulseAudio monitor input.', 'err');
    }

    try {
      await API.selectScreenSource({ id: 'primary-screen', audio: true, audioOnly: true });
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: {
          echoCancellation: true,
          noiseSuppression: false,
          autoGainControl: false,
          suppressLocalAudioPlayback: false,
        },
        selfBrowserSurface: 'exclude',
        systemAudio: 'include',
      });
      // Discard video track immediately so ONLY standalone desktop audio is transmitted!
      stream.getVideoTracks().forEach((vt) => vt.stop());
      const audioTrack = stream.getAudioTracks()[0];
      if (!audioTrack) {
        return toast('No loopback audio track returned by OS.', 'err');
      }
      audioTrack.addEventListener('ended', () => {
        if (state.audioShareOn) toggleAudioShare();
      });
      await state.room.localParticipant.publishTrack(audioTrack, {
        name: 'desktop-audio',
        source: LK.Track.Source.ScreenShareAudio,
        dtx: false,
        red: false,
      });
      // Re-assert microphone enabled state so publishing loopback audio never mutes/ducks mic
      if (state.micOn) {
        try { await state.room.localParticipant.setMicrophoneEnabled(true); } catch {}
      }
      state.audioShareTrack = audioTrack;
      state.audioShareOn = true;
      syncDockUI();
      toast('Sharing standalone desktop audio (E2EE, no video).', 'ok');
    } catch (err) {
      await API.clearScreenSource();
      if (err?.name !== 'NotAllowedError') toast('Desktop audio share failed.', 'err');
    }
  }

  /* ==================== PARTICIPANTS & STAGE ==================== */
  function renderAllParticipants() {
    if (!state.room) return;
    const participants = [state.room.localParticipant, ...Array.from(state.room.remoteParticipants.values())];
    $('participant-count-text').textContent = `${participants.length} / ${state.config.maxParticipants}`;

    const area = $('video-area');
    area.dataset.count = String(Math.min(10, Math.max(1, participants.length)));
    area.classList.toggle('has-pin', Boolean(state.pinnedIdentity));
    area.innerHTML = '';

    const ordered = state.pinnedIdentity
      ? [...participants].sort((a, b) => (a.identity === state.pinnedIdentity ? -1 : b.identity === state.pinnedIdentity ? 1 : 0))
      : participants;

    for (const p of ordered) area.appendChild(buildParticipantTile(p));

    const list = $('participants-list');
    list.innerHTML = '';
    for (const p of participants) {
      const row = document.createElement('div');
      row.className = 'part-row';
      const hand = state.raisedHands.has(p.identity) ? '✋ ' : '';
      const role = parseRole(p) === 'host' ? ' · Host' : '';
      const label = document.createElement('span');
      label.textContent = `${hand}${p.name || 'User'}${p.isLocal ? ' (You)' : ''}${role}`;
      const acts = document.createElement('div');
      acts.className = 'part-row-actions';
      const micPub = p.getTrackPublication(LK.Track.Source.Microphone);
      if (state.role === 'host' && state.hostToken && !p.isLocal) {
        if (micPub && !micPub.isMuted) {
          const mb = document.createElement('button'); mb.type = 'button'; mb.className = 'link-btn'; mb.textContent = 'Mute';
          mb.addEventListener('click', () => hostAction('/api/host/mute', { identity: p.identity, trackSid: micPub.trackSid, muted: true }));
          acts.appendChild(mb);
        }
        const kb = document.createElement('button'); kb.type = 'button'; kb.className = 'link-btn danger-link'; kb.textContent = 'Kick';
        kb.addEventListener('click', () => hostAction('/api/host/kick', { identity: p.identity }));
        acts.appendChild(kb);
      }
      row.append(label, acts);
      list.appendChild(row);
    }
  }

  function buildParticipantTile(p) {
    const isLocal = p.isLocal;
    const tile = document.createElement('div');
    tile.className = `video-tile${isLocal ? ' local' : ''}${state.pinnedIdentity === p.identity ? ' pinned' : ''}`;
    tile.dataset.identity = p.identity;

    const camPub = p.getTrackPublication(LK.Track.Source.Camera);
    const micPub = p.getTrackPublication(LK.Track.Source.Microphone);
    if (camPub?.track && !camPub.isMuted) {
      const v = camPub.track.attach(); v.autoplay = true; v.playsInline = true; v.muted = true;
      tile.appendChild(v);
    } else {
      const av = document.createElement('div'); av.className = 'tile-avatar';
      const uid = isLocal ? (state.user?.id || '') : parseUid(p);
      const avTs = uid && state.hub ? state.hub.getPeerAvatarUpdatedAt(uid) : 0;
      if (window.SezarAvatars && uid && avTs > 0) {
        av.appendChild(window.SezarAvatars.createElement({
          userId: uid,
          displayName: p.name || '?',
          avatarUpdatedAt: avTs,
          size: 'tile',
          ring: false,
        }));
      } else {
        const c = document.createElement('div'); c.className = 'avatar-circle';
        c.textContent = (p.name || '?').trim().charAt(0).toUpperCase();
        av.appendChild(c);
      }
      tile.appendChild(av);
    }

    if (state.raisedHands.has(p.identity)) {
      const h = document.createElement('div'); h.className = 'tile-hand-badge'; h.textContent = '✋ Hand';
      tile.appendChild(h);
    }
    if (state.decryptionErrorPeers.has(p.identity)) {
      const e = document.createElement('div'); e.className = 'tile-error-overlay'; e.textContent = 'E2EE key mismatch';
      tile.appendChild(e);
    }

    const actions = document.createElement('div'); actions.className = 'tile-actions';
    const pinBtn = document.createElement('button'); pinBtn.type = 'button'; pinBtn.className = 'mini-badge';
    pinBtn.title = state.pinnedIdentity === p.identity ? 'Unpin' : 'Pin speaker';
    pinBtn.textContent = state.pinnedIdentity === p.identity ? '◆' : '◇';
    pinBtn.addEventListener('click', () => {
      state.pinnedIdentity = state.pinnedIdentity === p.identity ? '' : p.identity;
      renderAllParticipants();
    });
    actions.appendChild(pinBtn);
    if (state.role === 'host' && state.hostToken && !isLocal) {
      const kb = document.createElement('button'); kb.type = 'button'; kb.className = 'mini-badge muted'; kb.textContent = '×';
      kb.addEventListener('click', async () => {
        const ok = await window.SezarConfirm({
          title: 'Remove Participant',
          message: `Remove ${p.name || 'participant'} from this room?`,
          okText: 'Remove',
          danger: true,
        });
        if (ok) hostAction('/api/host/kick', { identity: p.identity });
      });
      actions.appendChild(kb);
    }
    tile.appendChild(actions);

    const footer = document.createElement('div'); footer.className = 'tile-footer';
    const nm = document.createElement('span'); nm.className = 'tile-name';
    nm.textContent = `${p.name || 'User'}${isLocal ? ' (You)' : ''}${parseRole(p) === 'host' ? ' · Host' : ''}`;
    const badges = document.createElement('span'); badges.className = 'tile-badges';
    if (!micPub || micPub.isMuted) {
      const m = document.createElement('span'); m.className = 'mini-badge muted';
      m.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/></svg>';
      badges.appendChild(m);
    }
    footer.append(nm, badges); tile.appendChild(footer);
    return tile;
  }

  function syncScreenSharePrefsUI() {
    const sp = window.SezarFeatures?.ScreenPrefs;
    const sfx = window.SezarFeatures?.SFX;
    if (!sp) return;
    const q = sp.getQuality();
    const sh = sp.getShield();
    document.querySelectorAll('[data-screen-quality]').forEach((b) => {
      b.classList.toggle('active', b.dataset.screenQuality === q);
    });
    document.querySelectorAll('[data-shield-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.shieldMode === sh.mode);
    });
    document.querySelectorAll('[data-shield-quick]').forEach((b) => {
      const m = b.dataset.shieldQuick;
      b.classList.toggle('active', (m === 'off' && !sh.enabled) || (sh.enabled && m === sh.mode));
    });
    if ($('setting-shield-enabled')) $('setting-shield-enabled').checked = sh.enabled;
    if ($('setting-shield-os')) $('setting-shield-os').checked = Boolean(sh.osExclude);
    if ($('setting-sfx-enabled') && sfx) $('setting-sfx-enabled').checked = sfx.isEnabled();
    if ($('react-sfx-toggle') && sfx) $('react-sfx-toggle').classList.toggle('active', sfx.isEnabled());
  }

  function updateSelfShareShieldUI() {
    const sp = window.SezarFeatures?.ScreenPrefs;
    const localId = state.room?.localParticipant?.identity || '';
    const isSelfShare = Boolean(state.activeScreenTrack && state.activeScreenOwner && state.activeScreenOwner === localId);
    const sh = sp ? sp.getShield() : { enabled: true, mode: 'blur', osExclude: false };

    const wantProtect = Boolean(state.screenOn && sh.osExclude);
    if (API.setContentProtection && state._contentProtectionOn !== wantProtect) {
      state._contentProtectionOn = wantProtect;
      API.setContentProtection(wantProtect).catch?.(() => {});
    }

    $('screenshare-self-controls')?.classList.toggle('hidden', !isSelfShare);
    const shieldEl = $('screenshare-shield');
    if (shieldEl) {
      const showPanelShield = isSelfShare && sh.enabled && !state.peekSelfShare;
      shieldEl.classList.toggle('hidden', !showPanelShield);
      shieldEl.classList.toggle('mode-blur', sh.mode === 'blur');
      shieldEl.classList.toggle('mode-brand', sh.mode === 'brand');
      if ($('shield-sub')) {
        $('shield-sub').textContent = sh.mode === 'brand'
          ? 'Sharing your screen · SezarMEET cover active'
          : 'Sharing your screen · Blur mirror shield active';
      }
      if ($('shield-peek-btn')) {
        $('shield-peek-btn').textContent = state.peekSelfShare ? 'Hide preview' : 'Peek preview';
      }
    }

    // Background anti-mirror veil when user shares screen & switches away (or shares this window unfocused)
    const veil = $('self-share-veil');
    if (veil) {
      const unfocused = !document.hasFocus() || document.hidden;
      const showVeil = state.screenOn && sh.enabled && unfocused && !state.veilDismissed;
      veil.classList.toggle('hidden', !showVeil);
      veil.classList.toggle('mode-blur', sh.mode === 'blur');
      veil.classList.toggle('mode-brand', sh.mode === 'brand');
    }
    syncScreenSharePrefsUI();
  }

  function showScreenShare(track, participant) {
    state.activeScreenTrack = track; state.activeScreenOwner = participant.identity;
    state.peekSelfShare = false;
    track.attach($('screenshare-video'));
    const isSelf = participant.identity === state.room?.localParticipant?.identity;
    $('screenshare-label').textContent = isSelf ? 'Your screen' : `${participant.name || 'Participant'}'s screen`;
    updateStageMode();
    updateSelfShareShieldUI();
  }

  function clearScreenShare() {
    if (state.activeScreenTrack) { try { state.activeScreenTrack.detach($('screenshare-video')); } catch {} }
    state.activeScreenTrack = null; state.activeScreenOwner = '';
    state.peekSelfShare = false; state.veilDismissed = false;
    $('screenshare-video').srcObject = null;
    updateStageMode();
    updateSelfShareShieldUI();
  }

  function updateStageMode() {
    const stage = $('stage');
    stage.classList.remove('mode-grid', 'mode-whiteboard', 'mode-chess', 'mode-screenshare');
    $('whiteboard-panel').classList.add('hidden');
    $('chess-panel').classList.add('hidden');
    $('screenshare-panel').classList.add('hidden');
    if (state.wbOpen) {
      stage.classList.add('mode-whiteboard'); $('whiteboard-panel').classList.remove('hidden');
      setTimeout(() => state.whiteboard?.resize(), 30);
    } else if (state.chessOpen) {
      stage.classList.add('mode-chess'); $('chess-panel').classList.remove('hidden');
      $('chess-active-dot')?.classList.add('hidden');
    } else if (state.activeScreenTrack) {
      stage.classList.add('mode-screenshare'); $('screenshare-panel').classList.remove('hidden');
    } else {
      stage.classList.add('mode-grid');
    }
  }

  function updateChatBadge() {
    const b = $('chat-unread-badge');
    b.textContent = String(state.unreadChat);
    b.classList.toggle('hidden', state.unreadChat <= 0);
  }

  async function hostAction(endpoint, body = {}) {
    if (!state.hostToken) return null;
    const res = await apiReq(endpoint, {
      method: 'POST',
      authorization: `Bearer ${state.hostToken}`,
      body,
    });
    if (!res.ok) { toast(res.data?.error || 'Host action failed.', 'err'); return null; }
    return res.data;
  }

  async function toggleMic() {
    if (!state.room) return;
    state.micOn = !state.micOn;
    try { await state.room.localParticipant.setMicrophoneEnabled(state.micOn); } catch { state.micOn = !state.micOn; }
    syncDockUI(); pushCallState(); renderAllParticipants();
  }

  async function toggleCam() {
    if (!state.room) return;
    state.camOn = !state.camOn;
    try { await state.room.localParticipant.setCameraEnabled(state.camOn); } catch { state.camOn = !state.camOn; }
    syncDockUI(); pushCallState(); renderAllParticipants();
  }

  function closeDevicePopovers() {
    $('dock-mic-popover')?.classList.add('hidden');
    $('dock-cam-popover')?.classList.add('hidden');
    $('dock-screen-popover')?.classList.add('hidden');
    $('dock-mic-menu-btn')?.setAttribute('aria-expanded', 'false');
    $('dock-cam-menu-btn')?.setAttribute('aria-expanded', 'false');
    $('dock-screen-menu-btn')?.setAttribute('aria-expanded', 'false');
  }

  async function renderDevicePopover(kind) {
    const popId = kind === 'mic' ? 'dock-mic-popover' : kind === 'screen' ? 'dock-screen-popover' : 'dock-cam-popover';
    const pop = $(popId);
    if (!pop) return;
    pop.innerHTML = '';

    if (kind === 'screen') {
      const sp = window.SezarFeatures?.ScreenPrefs;
      if (!sp) return;
      const qHead = document.createElement('div');
      qHead.className = 'device-group-title';
      qHead.textContent = 'Stream Quality';
      pop.appendChild(qHead);
      const qWrap = document.createElement('div');
      sp.buildQualityOptions(qWrap, async (id) => {
        const p = sp.setQuality(id);
        syncScreenSharePrefsUI();
        if (state.screenOn && state.room) await sp.applyToRoom(state.room, p.id);
        toast(`Screen share quality: ${p.label} (${p.short})`, 'ok');
        closeDevicePopovers();
      });
      pop.appendChild(qWrap);

      const sep = document.createElement('div');
      sep.className = 'device-group-sep';
      pop.appendChild(sep);

      const sHead = document.createElement('div');
      sHead.className = 'device-group-title';
      sHead.textContent = 'Self-Share Mirror Shield';
      pop.appendChild(sHead);
      const sh = sp.getShield();
      [
        { key: 'off', label: 'Off', desc: 'Show raw preview' },
        { key: 'blur', label: 'Blur', desc: 'Frosted anti-mirror blur' },
        { key: 'brand', label: 'SezarMEET', desc: 'Branded privacy cover' },
      ].forEach((opt) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        const isSel = (opt.key === 'off' && !sh.enabled) || (sh.enabled && sh.mode === opt.key);
        btn.className = `device-item${isSel ? ' selected' : ''}`;
        const radio = document.createElement('span');
        radio.className = 'device-radio';
        const lbl = document.createElement('span');
        lbl.className = 'device-item-label';
        const st = document.createElement('strong');
        st.textContent = opt.label;
        const sub = document.createElement('span');
        sub.className = 'device-sub';
        sub.textContent = ` · ${opt.desc}`;
        lbl.append(st, sub);
        btn.append(radio, lbl);
        btn.addEventListener('click', () => {
          if (opt.key === 'off') sp.setShield({ enabled: false });
          else sp.setShield({ enabled: true, mode: opt.key });
          state.peekSelfShare = false;
          updateSelfShareShieldUI();
          closeDevicePopovers();
        });
        pop.appendChild(btn);
      });
      return;
    }

    if (!navigator.mediaDevices?.enumerateDevices) {
      const e = document.createElement('div');
      e.className = 'device-group-title';
      e.textContent = 'Unavailable';
      pop.appendChild(e);
      return;
    }
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    const addGroup = (title, devKind, fallback, selectedId, onPick) => {
      const head = document.createElement('div');
      head.className = 'device-group-title';
      head.textContent = title;
      pop.appendChild(head);
      const list = devices.filter((d) => d.kind === devKind);
      const items = list.length ? list : [{ deviceId: '', label: fallback }];
      const curId = selectedId || (items[0]?.deviceId || '');
      items.forEach((d, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        const isSel = d.deviceId === curId || (!selectedId && idx === 0);
        btn.className = `device-item${isSel ? ' selected' : ''}`;
        const radio = document.createElement('span');
        radio.className = 'device-radio';
        const lbl = document.createElement('span');
        lbl.className = 'device-item-label';
        lbl.textContent = d.label || `${fallback} ${idx + 1}`;
        btn.append(radio, lbl);
        btn.addEventListener('click', async () => {
          await onPick(d.deviceId, lbl.textContent);
          closeDevicePopovers();
        });
        pop.appendChild(btn);
      });
    };

    if (kind === 'mic') {
      addGroup('Microphone', 'audioinput', 'Default microphone', state.selectedMicId, async (id) => {
        state.selectedMicId = id;
        if ($('room-mic-select')) $('room-mic-select').value = id;
        if ($('lobby-mic-select')) $('lobby-mic-select').value = id;
        if (state.room && id) { try { await state.room.switchActiveDevice('audioinput', id); } catch {} }
      });
      const sep = document.createElement('div');
      sep.className = 'device-group-sep';
      pop.appendChild(sep);
      addGroup('Speaker', 'audiooutput', 'Default speaker', state.selectedSpeakerId, async (id) => {
        state.selectedSpeakerId = id;
        if ($('room-speaker-select')) $('room-speaker-select').value = id;
        if (state.room && id) { try { await state.room.switchActiveDevice('audiooutput', id); } catch {} }
      });
    } else {
      addGroup('Camera', 'videoinput', 'Default camera', state.selectedCamId, async (id) => {
        state.selectedCamId = id;
        if ($('room-cam-select')) $('room-cam-select').value = id;
        if ($('lobby-cam-select')) $('lobby-cam-select').value = id;
        if (state.room && id) { try { await state.room.switchActiveDevice('videoinput', id); } catch {} }
      });
    }
  }

  function bindDevicePopovers() {
    const toggle = async (kind) => {
      const pop = $(kind === 'mic' ? 'dock-mic-popover' : kind === 'screen' ? 'dock-screen-popover' : 'dock-cam-popover');
      const btn = $(kind === 'mic' ? 'dock-mic-menu-btn' : kind === 'screen' ? 'dock-screen-menu-btn' : 'dock-cam-menu-btn');
      if (!pop) return;
      const open = pop.classList.contains('hidden');
      closeDevicePopovers();
      if (open) {
        await renderDevicePopover(kind);
        pop.classList.remove('hidden');
        btn?.setAttribute('aria-expanded', 'true');
      }
    };
    $('dock-mic-menu-btn')?.addEventListener('click', (e) => { e.stopPropagation(); toggle('mic'); });
    $('dock-cam-menu-btn')?.addEventListener('click', (e) => { e.stopPropagation(); toggle('cam'); });
    $('dock-screen-menu-btn')?.addEventListener('click', (e) => { e.stopPropagation(); toggle('screen'); });
    document.addEventListener('click', (e) => {
      if (!e.target.closest?.('.dock-split-wrap')) closeDevicePopovers();
    });
    document.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') closeDevicePopovers();
    });
  }

  function bindScreenAndSoundPrefs() {
    const sp = window.SezarFeatures?.ScreenPrefs;
    const sfx = window.SezarFeatures?.SFX;
    document.querySelectorAll('[data-screen-quality]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!sp) return;
        const p = sp.setQuality(btn.dataset.screenQuality);
        syncScreenSharePrefsUI();
        if (state.screenOn && state.room) await sp.applyToRoom(state.room, p.id);
        toast(`Screen share quality: ${p.label} (${p.short})`, 'ok');
      });
    });
    document.querySelectorAll('[data-shield-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sp?.setShield({ mode: btn.dataset.shieldMode });
        state.peekSelfShare = false;
        updateSelfShareShieldUI();
      });
    });
    document.querySelectorAll('[data-shield-quick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = btn.dataset.shieldQuick;
        if (m === 'off') sp?.setShield({ enabled: false });
        else sp?.setShield({ enabled: true, mode: m });
        state.peekSelfShare = false;
        updateSelfShareShieldUI();
      });
    });
    $('setting-shield-enabled')?.addEventListener('change', (e) => {
      sp?.setShield({ enabled: Boolean(e.target.checked) });
      state.peekSelfShare = false;
      updateSelfShareShieldUI();
    });
    $('setting-shield-os')?.addEventListener('change', (e) => {
      const osExclude = Boolean(e.target.checked);
      sp?.setShield({ osExclude });
      updateSelfShareShieldUI();
      toast(osExclude ? 'OS capture exclusion enabled while sharing (Windows/macOS).' : 'OS capture exclusion disabled.');
    });
    $('shield-peek-btn')?.addEventListener('click', () => {
      state.peekSelfShare = !state.peekSelfShare;
      updateSelfShareShieldUI();
    });
    $('self-share-veil')?.addEventListener('click', () => {
      state.veilDismissed = true;
      updateSelfShareShieldUI();
    });
    window.addEventListener('blur', () => { state.veilDismissed = false; updateSelfShareShieldUI(); });
    window.addEventListener('focus', () => updateSelfShareShieldUI());
    document.addEventListener('visibilitychange', () => updateSelfShareShieldUI());
    window.addEventListener('pagehide', () => {
      const r = state.room;
      if (!r) return;
      try {
        if (!state.endingCall && r.remoteParticipants?.size >= 1 && (1 + r.remoteParticipants.size <= 2)) {
          state.endingCall = true;
          r.localParticipant?.publishData?.(encoder.encode(JSON.stringify({ t: 'call:end', reason: 'tab_closed', by: state.displayName })), { reliable: true });
        }
      } catch {}
      try { r.disconnect(); } catch {}
    });

    $('setting-sfx-enabled')?.addEventListener('change', (e) => {
      sfx?.setEnabled(Boolean(e.target.checked));
      syncScreenSharePrefsUI();
    });
    $('react-sfx-toggle')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!sfx) return;
      const next = !sfx.isEnabled();
      sfx.setEnabled(next);
      syncScreenSharePrefsUI();
      toast(next ? 'Reaction sounds ON' : 'Reaction sounds OFF');
    });
    syncScreenSharePrefsUI();
  }

  function syncDockUI() {
    $('dock-mic-btn').classList.toggle('active', state.micOn);
    $('dock-mic-btn').classList.toggle('off', !state.micOn);
    $('dock-mic-split')?.classList.toggle('active', state.micOn);
    $('dock-mic-split')?.classList.toggle('off', !state.micOn);
    $('dock-cam-btn').classList.toggle('active', state.camOn);
    $('dock-cam-btn').classList.toggle('off', !state.camOn);
    $('dock-cam-split')?.classList.toggle('active', state.camOn);
    $('dock-cam-split')?.classList.toggle('off', !state.camOn);
    $('dock-screen-btn').classList.toggle('active', state.screenOn);
    $('dock-screen-split')?.classList.toggle('active', state.screenOn);
    $('dock-audio-share-btn').classList.toggle('active', state.audioShareOn);
    $('dock-wb-btn').classList.toggle('active', state.wbOpen);
    $('dock-chess-btn')?.classList.toggle('active', state.chessOpen);
    $('dock-clock-btn')?.classList.toggle('active', Boolean(state.clock?.visible));
    $('dock-hand-btn').classList.toggle('warn', state.handRaised);
    $('dock-chat-btn').classList.toggle('active', state.chatOpen);
  }

  function bindRoomEvents() {
    ensureChat();
    bindScreenAndSoundPrefs();
    $('dock-mic-btn').addEventListener('click', toggleMic);
    $('dock-cam-btn').addEventListener('click', toggleCam);
    bindDevicePopovers();
    $('dock-screen-btn').addEventListener('click', openScreenPicker);
    $('dock-audio-share-btn').addEventListener('click', toggleAudioShare);
    $('desktop-audio-volume').addEventListener('input', (e) => {
      const vol = Number(e.target.value) / 100;
      document.querySelectorAll('#audio-container audio[data-source="screen_share_audio"]').forEach((a) => { a.volume = vol; });
    });

    $('dock-wb-btn').addEventListener('click', () => {
      state.wbOpen = !state.wbOpen;
      if (state.wbOpen) state.chessOpen = false;
      updateStageMode(); syncDockUI();
      if (state.wbOpen) sendData({ t: 'ui:wb', open: true }, true);
    });
    $('dock-chess-btn')?.addEventListener('click', () => {
      state.chessOpen = !state.chessOpen;
      if (state.chessOpen) {
        state.wbOpen = false;
        $('chess-active-dot')?.classList.add('hidden');
      }
      updateStageMode(); syncDockUI();
    });
    $('dock-clock-btn')?.addEventListener('click', () => {
      initClockIfNeeded();
      state.clock?.toggle();
      syncDockUI();
    });
    $('dock-hand-btn').addEventListener('click', () => {
      state.handRaised = !state.handRaised;
      const id = state.room?.localParticipant?.identity;
      if (id) {
        if (state.handRaised) state.raisedHands.add(id);
        else state.raisedHands.delete(id);
      }
      sendData({ t: 'hand', raised: state.handRaised }, true);
      syncDockUI(); renderAllParticipants();
    });
    $('dock-react-btn').addEventListener('click', () => $('react-popover').classList.toggle('hidden'));
    document.querySelectorAll('[data-react]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const emoji = btn.dataset.react;
        showReaction(emoji, 'You');
        sendData({ t: 'react', emoji }, false);
        $('react-popover').classList.add('hidden');
      });
    });

    $('participants-btn').addEventListener('click', () => {
      state.participantsOpen = !state.participantsOpen;
      $('participants-drawer').classList.toggle('hidden', !state.participantsOpen);
      if (state.participantsOpen) { state.chatOpen = false; $('chat-drawer').classList.add('hidden'); syncDockUI(); }
    });
    $('participants-close-btn').addEventListener('click', () => { state.participantsOpen = false; $('participants-drawer').classList.add('hidden'); });
    $('mute-all-btn').addEventListener('click', async () => {
      const res = await hostAction('/api/host/mute-all', {});
      if (res) toast(`Muted ${res.mutedCount} participant(s).`, 'ok');
    });

    $('dock-chat-btn').addEventListener('click', () => {
      state.chatOpen = !state.chatOpen;
      $('chat-drawer').classList.toggle('hidden', !state.chatOpen);
      if (state.chatOpen) {
        state.participantsOpen = false; $('participants-drawer').classList.add('hidden');
        state.unreadChat = 0; updateChatBadge(); $('chat-input').focus();
      }
      syncDockUI();
    });
    $('chat-close-btn').addEventListener('click', () => { state.chatOpen = false; $('chat-drawer').classList.add('hidden'); syncDockUI(); });

    $('e2ee-badge-btn').addEventListener('click', () => openModal('security-modal'));
    $('stats-pill-btn').addEventListener('click', () => openModal('stats-modal'));
    $('e2ee-alert-close').addEventListener('click', () => $('e2ee-alert-strip').classList.add('hidden'));
    $('host-lock-btn').addEventListener('click', async () => {
      const res = await hostAction('/api/host/lock', { locked: !state.locked });
      if (res) { state.locked = res.locked; updateLockUI(); toast(state.locked ? 'Room locked.' : 'Room unlocked.', 'ok'); }
    });

    $('room-copy-invite-btn').addEventListener('click', () => {
      $('create-signed-invite-btn').classList.toggle('hidden', !(state.role === 'host' && state.hostToken));
      $('copy-web-invite-btn').classList.toggle('hidden', state.config.webClientEnabled === false);
      openModal('invite-modal');
    });
    $('copy-web-invite-btn').addEventListener('click', async () => {
      await API.copyText(E2EE.buildInviteLink(state.roomName, state.e2eeKey, '', state.serverUrl));
      toast('Web invite link (#k=...) copied.', 'ok');
    });
    $('copy-desktop-invite-btn').addEventListener('click', async () => {
      await API.copyText(buildDesktopDeepLink(state.serverUrl, state.roomName, state.e2eeKey));
      toast('Desktop deep link (sezarmeet://) copied.', 'ok');
    });
    $('create-signed-invite-btn').addEventListener('click', async () => {
      const ttlHours = Number($('inv-ttl').value) || 24;
      const maxUses = Number($('inv-uses').value) || 4;
      const res = await hostAction('/api/invites', { room: state.roomName, role: 'guest', ttlHours, maxUses });
      if (res?.invite?.token) {
        const link = state.config.webClientEnabled === false
          ? buildDesktopDeepLink(state.serverUrl, res.invite.room, state.e2eeKey, res.invite.token)
          : E2EE.buildInviteLink(res.invite.room, state.e2eeKey, res.invite.token, state.serverUrl);
        await API.copyText(link);
        closeModal('invite-modal');
        toast('Expiring guest invite link copied.', 'ok');
      }
    });

    $('dock-leave-btn').addEventListener('click', () => leaveRoom(true));

    document.addEventListener('keydown', async (e) => {
      if (!state.room) return;
      if (document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
      if (e.code === 'Space' && !e.repeat && !state.micOn && !state.pttActive) {
        e.preventDefault(); state.pttActive = true;
        try { await state.room.localParticipant.setMicrophoneEnabled(true); } catch {}
        toast('Push-to-Talk active');
      } else if (state.wbOpen && state.whiteboard && (e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault(); if (e.shiftKey) state.whiteboard.redo(); else state.whiteboard.undo();
      } else if (state.wbOpen && state.whiteboard && (e.ctrlKey || e.metaKey) && e.code === 'KeyY') {
        e.preventDefault(); state.whiteboard.redo();
      }
    });
    document.addEventListener('keyup', async (e) => {
      if (e.code === 'Space' && state.pttActive && state.room) {
        state.pttActive = false;
        try { await state.room.localParticipant.setMicrophoneEnabled(false); } catch {}
      }
    });

    registerAppContextMenus();
  }

  function registerAppContextMenus() {
    if (!window.SezarUI?.registerContextMenu || window.__szCtxRegistered) return;
    window.__szCtxRegistered = true;

    window.SezarUI.registerContextMenu((target) => {
      const tile = target.closest?.('.video-tile');
      if (!tile || !state.room) return null;
      const id = tile.dataset.identity;
      const isLocal = id === state.room.localParticipant.identity;
      const p = isLocal ? state.room.localParticipant : state.room.remoteParticipants.get(id);
      if (!p) return null;
      const pinned = state.pinnedIdentity === id;
      const items = [
        { type: 'header', label: `${p.name || 'Participant'}${isLocal ? ' (You)' : ''}` },
        {
          label: pinned ? 'Unpin speaker' : 'Pin speaker',
          icon: 'pin',
          onClick: () => { state.pinnedIdentity = pinned ? '' : id; renderAllParticipants(); },
        },
      ];
      if (state.role === 'host' && state.hostToken && !isLocal) {
        const micPub = p.getTrackPublication?.(LK.Track.Source.Microphone);
        items.push({ type: 'sep' });
        if (micPub && !micPub.isMuted) {
          items.push({
            label: 'Mute microphone',
            icon: 'micOff',
            onClick: () => hostAction('/api/host/mute', { identity: id, trackSid: micPub.trackSid, muted: true }),
          });
        }
        items.push({
          label: 'Remove from room',
          icon: 'trash',
          danger: true,
          onClick: async () => {
            const ok = await window.SezarConfirm({
              title: 'Remove Participant',
              message: `Remove ${p.name || 'participant'} from this room?`,
              okText: 'Remove',
              danger: true,
            });
            if (ok) hostAction('/api/host/kick', { identity: id });
          },
        });
      }
      return items;
    }, 25);

    window.SezarUI.registerContextMenu((target) => {
      if (!target.closest?.('#whiteboard-panel') || !state.whiteboard) return null;
      if (target.closest?.('input, textarea, select')) return null;
      const wb = state.whiteboard;
      return [
        { type: 'header', label: 'Whiteboard' },
        { label: 'Undo', icon: 'undo', shortcut: 'Ctrl+Z', onClick: () => wb.undo() },
        { label: 'Redo', icon: 'redo', shortcut: 'Ctrl+Y', onClick: () => wb.redo() },
        { type: 'sep' },
        { label: 'Cycle grid (Dots / Lines / Off)', icon: 'grid', onClick: () => wb.cycleGrid() },
        { label: 'Toggle board theme', icon: 'sun', onClick: () => wb.toggleTheme(true) },
        { label: 'Reset zoom (100%)', icon: 'zoom', onClick: () => wb.resetView() },
        { label: 'Fit to content', icon: 'zoom', onClick: () => wb.fitToContent() },
        { label: 'Bring everyone here', icon: 'target', onClick: () => wb.bringEveryoneHere() },
        { type: 'sep' },
        { label: 'Export PNG', icon: 'copy', onClick: () => wb.exportPng() },
        { label: 'Clear page', icon: 'trash', danger: true, onClick: () => wb.clearWithConfirm() },
      ];
    }, 25);

    window.SezarUI.registerContextMenu((target) => {
      if (!target.closest?.('#chess-panel') || !state.chess) return null;
      const panel = $('chess-panel');
      return [
        { type: 'header', label: 'Chess Table' },
        { label: 'Flip board', icon: 'flip', onClick: () => panel?.querySelector('[data-act="flip"]')?.click() },
        { label: 'Toggle sounds', icon: 'sound', onClick: () => panel?.querySelector('[data-act="sound"]')?.click() },
        { type: 'sep' },
        { label: 'New game', icon: 'undo', onClick: () => panel?.querySelector('[data-act="new"]')?.click() },
      ];
    }, 25);

    window.SezarUI.registerContextMenu((target) => {
      if (!target.closest?.('#analog-clock-root') || !state.clock) return null;
      const models = window.ANALOG_CLOCK_MODELS || [];
      const cur = state.clock.getState();
      const items = [{ type: 'header', label: 'Analog Wall Clock' }];
      for (const m of models) {
        items.push({
          label: m.label,
          checked: cur.style === m.id,
          onClick: () => state.clock.setStyle(m.id),
        });
      }
      items.push({ type: 'sep' });
      items.push({ label: 'Larger (+24px)', icon: 'plus', onClick: () => state.clock.setSize(cur.size + 24) });
      items.push({ label: 'Smaller (−24px)', icon: 'minus', onClick: () => state.clock.setSize(cur.size - 24) });
      items.push({ type: 'sep' });
      items.push({ label: 'Hide clock', icon: 'eyeOff', onClick: () => state.clock.setVisible(false) });
      return items;
    }, 35);
  }

  /* ==================== COMPANION E2EE MESSENGER ==================== */
  async function initCompanionCrypto() {
    if (!state.user || !state.sessionToken) return;
    try {
      state.dmKeyPair = await E2EE.getOrCreateIdentityKeyPair(`dm-${state.serverUrl}-${state.user.id}`);
      await apiReq('/api/messages/pubkey', {
        method: 'POST',
        authorization: `Bearer ${state.sessionToken}`,
        body: { pubKeyJwk: state.dmKeyPair.publicJwk },
      });
    } catch {}
  }

  function bindDmEvents() {
    $('lobby-dm-btn').addEventListener('click', async () => {
      openModal('dm-modal');
      await loadDmPeers();
      startDmPoll();
    });
    $('dm-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.dmActivePeer || !state.dmActivePeer.pubKeyJwk || !state.dmKeyPair) return;
      const text = $('dm-input').value.trim(); if (!text) return;
      $('dm-input').value = '';
      try {
        const enc = await E2EE.encryptDirectMessage(state.dmKeyPair.privateKey, state.dmActivePeer.pubKeyJwk, text);
        const res = await apiReq('/api/messages/send', {
          method: 'POST',
          authorization: `Bearer ${state.sessionToken}`,
          body: { to: state.dmActivePeer.id, ciphertext: enc.ciphertext, iv: enc.iv, senderPubJwk: state.dmKeyPair.publicJwk },
        });
        if (!res.ok) return toast('Failed to send encrypted message.', 'err');
        await loadDmMessages();
      } catch { toast('Encryption error.', 'err'); }
    });
  }

  async function loadDmPeers() {
    if (!state.sessionToken) return;
    const res = await apiReq('/api/messages/peers', { authorization: `Bearer ${state.sessionToken}` });
    if (!res.ok) return;
    state.dmPeers = res.data?.peers || [];
    const list = $('dm-peer-list'); list.innerHTML = '';
    if (!state.dmPeers.length) {
      const e = document.createElement('div'); e.className = 'chat-empty'; e.textContent = 'No other registered users yet.';
      list.appendChild(e); return;
    }
    for (const peer of state.dmPeers) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `dm-peer-btn${state.dmActivePeer?.id === peer.id ? ' active' : ''}`;
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.alignItems = 'center';
      row.style.gap = '7px';
      if (window.SezarAvatars) {
        row.appendChild(window.SezarAvatars.createElement({
          userId: peer.id,
          displayName: peer.displayName,
          avatarUpdatedAt: peer.avatarUpdatedAt || 0,
          size: 'xs',
          online: Boolean(peer.online),
          ring: true,
        }));
      }
      const txt = document.createElement('div');
      txt.style.display = 'flex';
      txt.style.flexDirection = 'column';
      txt.style.minWidth = '0';
      const nm = document.createElement('strong'); nm.textContent = peer.displayName;
      const sub = document.createElement('span'); sub.className = 'dm-peer-sub';
      sub.textContent = peer.keyFingerprint ? `🔑 ${peer.keyFingerprint}` : 'No key yet';
      txt.append(nm, sub);
      row.appendChild(txt);
      b.appendChild(row);
      b.addEventListener('click', async () => {
        state.dmActivePeer = peer;
        $('dm-thread-header').textContent = `${peer.displayName}${peer.keyFingerprint ? ` · ${peer.keyFingerprint}` : ''}`;
        const ready = Boolean(peer.pubKeyJwk);
        $('dm-input').disabled = !ready; $('dm-send-btn').disabled = !ready;
        await loadDmPeers();
        await loadDmMessages();
      });
      list.appendChild(b);
    }
  }

  async function loadDmMessages() {
    if (!state.dmActivePeer || !state.dmKeyPair) return;
    const res = await apiReq(`/api/messages/inbox?with=${encodeURIComponent(state.dmActivePeer.id)}`, {
      authorization: `Bearer ${state.sessionToken}`,
    });
    if (!res.ok) return;
    const msgs = res.data?.messages || [];
    const box = $('dm-messages'); box.innerHTML = '';
    if (!msgs.length) {
      const e = document.createElement('div'); e.className = 'chat-empty'; e.textContent = 'No messages yet.';
      box.appendChild(e); return;
    }
    for (const m of msgs) {
      const isSelf = m.from === state.user.id;
      const peerKey = isSelf ? state.dmActivePeer.pubKeyJwk : m.senderPubJwk;
      let text = '[Undecryptable]';
      try {
        if (peerKey) text = await E2EE.decryptDirectMessage(state.dmKeyPair.privateKey, peerKey, m.ciphertext, m.iv);
      } catch {}
      const item = document.createElement('div'); item.className = `chat-msg${isSelf ? ' self' : ''}`;
      const meta = document.createElement('div'); meta.className = 'chat-msg-meta';
      const s = document.createElement('strong'); s.textContent = isSelf ? 'You' : state.dmActivePeer.displayName;
      const t = document.createElement('span'); t.textContent = formatTime(m.ts);
      meta.append(s, t);
      const body = document.createElement('div'); body.className = 'chat-msg-text'; body.dir = 'auto'; body.textContent = text;
      item.append(meta, body); box.appendChild(item);
    }
    box.scrollTop = box.scrollHeight;
  }

  function startDmPoll() {
    stopDmPoll();
    state.dmPollTimer = setInterval(() => {
      if (state.dmActivePeer) loadDmMessages();
    }, 3000);
  }
  function stopDmPoll() {
    if (state.dmPollTimer) { clearInterval(state.dmPollTimer); state.dmPollTimer = null; }
  }

  /* ==================== STATS & CLEANUP ==================== */
  function startStatsLoop() {
    if (state.statsTimer) clearInterval(state.statsTimer);
    state.prevBytesSent = 0; state.prevBytesRecv = 0; state.prevStatsTs = Date.now();
    state.statsTimer = setInterval(async () => {
      if (!state.room || state.room.state !== LK.ConnectionState.Connected) return;
      try {
        let rttMs = null, transport = '--', tx = 0, rx = 0, pr = 0, pl = 0;
        const isMeshActive = state.activeEngine === 'turn' || state.activeEngine === 'p2p';
        if (isMeshActive && typeof state.room.getStatsSnapshot === 'function') {
          const snap = await state.room.getStatsSnapshot();
          if (!snap) return;
          ({ rttMs, tx, rx, pr, pl } = snap);
          transport = snap.transportLabel || (state.activeEngine === 'p2p' ? 'P2P' : 'TURN');
        } else {
          const pc = state.room.engine?.pcManager?.subscriber?.pc || state.room.engine?.pcManager?.publisher?.pc;
          if (!pc?.getStats) return;
          const stats = await pc.getStats();
          let proto = '', candType = '';
          const cands = new Map();
          stats.forEach((r) => { if (r.type === 'local-candidate' || r.type === 'remote-candidate') cands.set(r.id, r); });
          stats.forEach((r) => {
            if (r.type === 'candidate-pair' && (r.nominated || r.state === 'succeeded') && r.currentRoundTripTime !== undefined) {
              rttMs = Math.round(r.currentRoundTripTime * 1000);
              const lc = cands.get(r.localCandidateId), rc = cands.get(r.remoteCandidateId);
              proto = (rc?.protocol || lc?.protocol || '').toUpperCase();
              candType = lc?.candidateType || rc?.candidateType || '';
            } else if (r.type === 'outbound-rtp' && typeof r.bytesSent === 'number') tx += r.bytesSent;
            else if (r.type === 'inbound-rtp' && typeof r.bytesReceived === 'number') { rx += r.bytesReceived; pr += r.packetsReceived || 0; pl += r.packetsLost || 0; }
          });
          transport = proto
            ? (candType === 'relay' ? (state.effectiveTransportMode === 'tls' ? 'TCP/TLS Relay' : `${proto} Relay`) : `${proto} Direct`)
            : '--';
        }
        const now = Date.now(), dt = Math.max(0.5, (now - state.prevStatsTs) / 1000);
        const txK = state.prevBytesSent > 0 ? Math.max(0, Math.round(((tx - state.prevBytesSent) * 8) / dt / 1000)) : 0;
        const rxK = state.prevBytesRecv > 0 ? Math.max(0, Math.round(((rx - state.prevBytesRecv) * 8) / dt / 1000)) : 0;
        state.prevBytesSent = tx; state.prevBytesRecv = rx; state.prevStatsTs = now;
        const loss = pr + pl > 0 ? ((pl / (pr + pl)) * 100).toFixed(1) : '0.0';
        const prefix = state.activeEngine === 'turn' ? 'TURN · ' : (state.activeEngine === 'p2p' ? 'P2P · ' : '');
        $('latency-text').textContent = rttMs !== null ? `${rttMs} ms` : '-- ms';
        $('transport-text').textContent = `${prefix}${transport}`;
        $('stat-rtt').textContent = rttMs !== null ? `${rttMs} ms` : '-- ms';
        $('stat-transport').textContent = `${prefix}${transport}`;
        $('stat-tx').textContent = `${txK} kbps`;
        $('stat-rx').textContent = `${rxK} kbps`;
        $('stat-loss').textContent = `${loss} %`;
        const pill = $('stats-pill-btn');
        pill.classList.remove('secure', 'warn', 'bad');
        if (rttMs !== null) pill.classList.add(rttMs < 90 ? 'secure' : rttMs < 200 ? 'warn' : 'bad');
      } catch {}
    }, 2000);
  }

  function cleanupSession() {
    clearTimeout(state.autoEndTimer); state.autoEndTimer = null;
    if (state.statsTimer) { clearInterval(state.statsTimer); state.statsTimer = null; }
    if (state.sessionTimer) { clearInterval(state.sessionTimer); state.sessionTimer = null; }
    if (state.whiteboard) { state.whiteboard.destroy(); state.whiteboard = null; }
    if (state.chess) { state.chess.destroy(); state.chess = null; }
    if (state.e2eeCtx) { state.e2eeCtx.cleanup(); state.e2eeCtx = null; }
    if (state.audioShareTrack) { try { state.audioShareTrack.stop(); } catch {} state.audioShareTrack = null; }
    state.hadRemotePeer = false;
    state.escalating = false;
    state.screenOn = false;
    state.sharingSelfWindow = false;
    state.peekSelfShare = false;
    state.veilDismissed = false;
    if (API.setContentProtection && state._contentProtectionOn) {
      state._contentProtectionOn = false;
      API.setContentProtection(false).catch?.(() => {});
    }
    Transport.clearCandidateFilter();
    closeDevicePopovers();
    showNetworkBanner('');
    $('audio-container').innerHTML = '';
    $('self-share-veil')?.classList.add('hidden');
    clearScreenShare();
  }

  async function leaveRoom(disconnect) {
    if ($('calling-overlay') && !$('calling-overlay').classList.contains('hidden')) {
      try { state.hub?.cancelOutgoing(); } catch {}
    }
    const r = state.room;
    if (r && disconnect && !state.endingCall && r.remoteParticipants?.size >= 1 && (1 + r.remoteParticipants.size <= 2)) {
      state.endingCall = true;
      try {
        await sendData({ t: 'call:end', reason: 'peer_left', by: state.displayName }, true);
        await new Promise((resolve) => setTimeout(resolve, 110));
      } catch {}
    }
    state.room = null;
    if (r && disconnect) { try { await r.disconnect(); } catch {} }
    cleanupSession();
    state.endingCall = false;
    state.effectiveTransportMode = Transport.resolveEffectiveMode(state.transportOverride, state.config.transport);
    pushCallState();
    $('room-screen').classList.add('hidden');
    $('lobby-screen').classList.remove('hidden');
    state.unreadChat = 0; updateChatBadge();
    if (state.chat) state.chat.reset();
    else $('chat-messages').innerHTML = '<div class="chat-empty">Room messages are encrypted locally and never stored on the server.</div>';
    $('chat-drawer').classList.add('hidden');
    $('participants-drawer').classList.add('hidden');
    $('desktop-audio-pill').classList.add('hidden');
    $('chess-active-dot')?.classList.add('hidden');
    $('latency-text').textContent = '-- ms';
    $('transport-text').textContent = '--';
    $('stat-rtt').textContent = '-- ms';
    $('stat-transport').textContent = '--';
    $('stat-tx').textContent = '-- kbps';
    $('stat-rx').textContent = '-- kbps';
    $('stat-loss').textContent = '-- %';
    $('stats-pill-btn')?.classList.remove('secure', 'warn', 'bad');
    $('e2ee-badge-btn').classList.add('secure');
    $('e2ee-badge-btn').classList.remove('bad');
    state.hostToken = null;
    await startLobbyPreview();
  }

  window.addEventListener('DOMContentLoaded', init);
})();
