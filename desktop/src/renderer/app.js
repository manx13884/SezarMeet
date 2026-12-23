/* Native desktop renderer controller for Secure Room (Electron + LiveKit E2EE) */
(function () {
  'use strict';

  const api = window.desktopAPI;
  const LK = window.LivekitClient;
  const E2EE = window.WebinarE2EE;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const $ = (id) => document.getElementById(id);

  const state = {
    serverUrl: '',
    platform: 'linux',
    config: {
      defaultRoom: 'team-room',
      maxParticipants: 4,
      e2eeMinKeyLength: 16,
    },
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

    micOn: true,
    camOn: true,
    screenOn: false,
    wbOpen: false,
    chatOpen: false,
    unreadChat: 0,
    whiteboard: null,
    statsTimer: null,
    prevBytesSent: 0,
    prevBytesRecv: 0,
    prevStatsTs: 0,
    activeScreenTrack: null,
    activeScreenOwner: '',
    decryptionErrorPeers: new Set(),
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
    }, 2800);
  }

  function formatTime(ts) {
    try {
      return new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ts));
    } catch {
      return '';
    }
  }

  function normalizeOrigin(raw) {
    let val = (raw || '').trim();
    if (!val) return '';
    if (!/^https?:\/\//i.test(val)) val = `https://${val}`;
    const u = new URL(val);
    return u.origin;
  }

  function buildWebInviteLink(serverOrigin, room, key) {
    const u = new URL(serverOrigin);
    u.pathname = '/';
    u.search = '';
    if (room) u.searchParams.set('room', room);
    if (key) u.hash = `k=${encodeURIComponent(key)}`;
    return u.toString();
  }

  function parseInviteString(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const text = raw.trim();
    try {
      const u = new URL(text);
      if (u.protocol === 'secureroom:') {
        const hp = new URLSearchParams((u.hash || '').replace(/^#/, ''));
        return {
          serverUrl: u.searchParams.get('server') || '',
          room: u.searchParams.get('room') || '',
          key: hp.get('k') || '',
        };
      }
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        const hp = new URLSearchParams((u.hash || '').replace(/^#/, ''));
        return {
          serverUrl: u.origin,
          room: u.searchParams.get('room') || '',
          key: hp.get('k') || '',
        };
      }
    } catch {}
    return null;
  }

  function applyInvite(parsed) {
    if (!parsed) return false;
    if (parsed.serverUrl) $('join-server').value = parsed.serverUrl;
    if (parsed.room) $('join-room').value = parsed.room;
    if (parsed.key) $('join-e2ee-key').value = parsed.key;
    return true;
  }

  function showLobbyError(msg) {
    const el = $('lobby-error');
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function openModal(id) { $(id).classList.remove('hidden'); }
  function closeModal(id) { $(id).classList.add('hidden'); }

  function parseRole(participant) {
    try {
      const m = participant.metadata ? JSON.parse(participant.metadata) : {};
      return m.role === 'host' ? 'host' : 'guest';
    } catch {
      return 'guest';
    }
  }

  function updateTrayState() {
    api?.setCallState({
      inRoom: Boolean(state.room),
      micOn: state.micOn,
      camOn: state.camOn,
    });
  }

  /* ==================== INIT ==================== */
  async function init() {
    bindWindowChrome();
    bindModals();
    bindLobbyEvents();
    bindRoomEvents();

    const info = await api.getAppInfo();
    state.platform = info.platform;
    $('tb-version').textContent = `v${info.version}`;
    if (info.platform !== 'win32') {
      $('picker-audio-wrap').classList.add('hidden');
    }

    const support = E2EE.checkSupport();
    const chip = $('e2ee-support-chip');
    if (support.supported) {
      chip.className = 'status-chip ok';
      chip.textContent = 'E2EE Ready (AES-256-GCM)';
    } else {
      chip.className = 'status-chip err';
      chip.textContent = 'E2EE Unsupported';
      showLobbyError(support.reason);
      $('join-submit-btn').disabled = true;
    }

    const prefs = await api.getPrefs();
    if (prefs.serverUrl) $('join-server').value = prefs.serverUrl;
    if (prefs.displayName) $('join-name').value = prefs.displayName;
    if (prefs.lastRoom) $('join-room').value = prefs.lastRoom;
    $('pref-tray-checkbox').checked = Boolean(prefs.minimizeToTray);

    api.onDeepLink((data) => {
      if (applyInvite(data)) {
        toast('Invite link loaded (E2EE key kept in memory only).', 'ok');
      }
    });
    api.onToggleMic(() => { if (state.room) toggleMic(); });
    api.onToggleCam(() => { if (state.room) toggleCam(); });

    await startLobbyPreview();
  }

  function bindWindowChrome() {
    $('win-min-btn').addEventListener('click', () => api.windowMinimize());
    $('win-max-btn').addEventListener('click', () => api.windowToggleMaximize());
    $('win-close-btn').addEventListener('click', () => api.windowClose());
    api.onMaximizeChanged((isMax) => {
      $('win-max-btn').title = isMax ? 'Restore' : 'Maximize';
    });
  }

  function bindModals() {
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach((bd) => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd) bd.classList.add('hidden');
      });
    });
  }

  async function populateDeviceSelects(micSelId, camSelId, spkSelId) {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    const fill = (id, kind, fallback) => {
      const el = $(id);
      if (!el) return;
      const prev = el.value;
      el.innerHTML = '';
      const list = devices.filter((d) => d.kind === kind);
      if (list.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = fallback;
        el.appendChild(opt);
        return;
      }
      list.forEach((d, idx) => {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || `${fallback} ${idx + 1}`;
        el.appendChild(opt);
      });
      if (prev && list.some((d) => d.deviceId === prev)) el.value = prev;
    };
    fill(micSelId, 'audioinput', 'Default microphone');
    fill(camSelId, 'videoinput', 'Default camera');
    if (spkSelId) fill(spkSelId, 'audiooutput', 'Default output');
  }

  async function startLobbyPreview() {
    stopLobbyPreview();
    if (!navigator.mediaDevices?.getUserMedia) {
      $('preview-status-text').textContent = 'Camera/mic unavailable';
      return;
    }
    const audioId = $('lobby-mic-select').value;
    const videoId = $('lobby-cam-select').value;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: state.previewMicOn ? (audioId ? { deviceId: { exact: audioId } } : true) : false,
        video: state.previewCamOn
          ? (videoId ? { deviceId: { exact: videoId }, width: { ideal: 640 }, height: { ideal: 360 } } : { width: { ideal: 640 }, height: { ideal: 360 } })
          : false,
      });
      state.previewStream = stream;
      $('preview-video').srcObject = stream;
      const hasVideo = stream.getVideoTracks().length > 0;
      $('preview-placeholder').classList.toggle('hidden', hasVideo && state.previewCamOn);

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length > 0 && window.AudioContext) {
        try {
          const ctx = new AudioContext();
          const src = ctx.createMediaStreamSource(new MediaStream([audioTracks[0]]));
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          state.previewAudioCtx = ctx;
          const bins = new Uint8Array(analyser.frequencyBinCount);
          const pump = () => {
            if (!state.previewAudioCtx) return;
            analyser.getByteFrequencyData(bins);
            let sum = 0;
            for (let i = 0; i < bins.length; i++) sum += bins[i];
            const pct = Math.min(100, Math.round((sum / bins.length / 90) * 100));
            $('mic-meter-fill').style.width = `${state.previewMicOn ? pct : 0}%`;
            state.previewRaf = requestAnimationFrame(pump);
          };
          pump();
        } catch {}
      }
      await populateDeviceSelects('lobby-mic-select', 'lobby-cam-select');
    } catch {
      $('preview-placeholder').classList.remove('hidden');
      $('preview-status-text').textContent = 'Camera or mic permission denied';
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

    $('pref-tray-checkbox').addEventListener('change', (e) => {
      api.setPrefs({ minimizeToTray: e.target.checked });
    });

    $('gen-key-btn').addEventListener('click', () => {
      $('join-e2ee-key').value = E2EE.generatePassphrase();
      $('join-e2ee-key').type = 'text';
      toast('Generated 256-bit key. Share via Copy Invite.', 'ok');
    });

    $('toggle-key-vis-btn').addEventListener('click', () => {
      const inp = $('join-e2ee-key');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    $('paste-invite-btn').addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        const parsed = parseInviteString(text);
        if (parsed && (parsed.serverUrl || parsed.key)) {
          applyInvite(parsed);
          toast('Invite link parsed into form.', 'ok');
        } else {
          toast('No valid invite URL found in clipboard.', 'err');
        }
      } catch {
        toast('Could not read clipboard.', 'err');
      }
    });

    $('lobby-copy-invite-btn').addEventListener('click', async () => {
      try {
        const origin = normalizeOrigin($('join-server').value);
        const room = $('join-room').value.trim();
        const key = $('join-e2ee-key').value.trim();
        if (!origin) return toast('Enter a Server URL first.', 'err');
        if (key.length < E2EE.MIN_KEY_LENGTH) return toast(`E2EE key must be at least ${E2EE.MIN_KEY_LENGTH} chars.`, 'err');
        await api.copyText(buildWebInviteLink(origin, room, key));
        toast('Invite link (#k=...) copied.', 'ok');
      } catch {
        toast('Invalid Server URL.', 'err');
      }
    });

    $('join-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await joinRoom();
    });
  }

  /* ==================== JOIN ROOM ==================== */
  async function joinRoom() {
    showLobbyError('');
    const support = E2EE.checkSupport();
    if (!support.supported) return showLobbyError(support.reason);

    let serverOrigin;
    try {
      serverOrigin = normalizeOrigin($('join-server').value);
    } catch {
      return showLobbyError('Enter a valid HTTPS server URL (e.g. https://webinar.yourdomain.com).');
    }

    const name = $('join-name').value.trim();
    const room = $('join-room').value.trim().toLowerCase();
    const password = $('join-password').value;
    const e2eeKey = $('join-e2ee-key').value.trim();

    if (name.length < 2) return showLobbyError('Display name must be at least 2 characters.');
    if (e2eeKey.length < E2EE.MIN_KEY_LENGTH) return showLobbyError(`E2EE key must be at least ${E2EE.MIN_KEY_LENGTH} characters.`);

    const btn = $('join-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Connecting…';

    try {
      // Save non-secret preferences only (NEVER save password or E2EE key!)
      await api.setPrefs({ serverUrl: serverOrigin, displayName: name, lastRoom: room });

      // Token request goes via hardened main-process IPC bridge (no CORS needed, rejects E2EE key fields)
      const res = await api.apiRequest({
        serverUrl: serverOrigin,
        path: '/api/token',
        method: 'POST',
        body: { name, room, password },
      });

      if (!res.ok) {
        throw new Error(res.data?.error || 'Authentication failed.');
      }

      const data = res.data;
      state.config.maxParticipants = data.maxParticipants || 4;
      const selectedMic = $('lobby-mic-select').value || undefined;
      const selectedCam = $('lobby-cam-select').value || undefined;
      stopLobbyPreview();

      const e2eeCtx = await E2EE.createEncryptedRoomSetup(e2eeKey, {
        adaptiveStream: true,
        dynacast: true,
        singlePeerConnection: true,
        stopLocalTrackOnUnpublish: true,
        audioCaptureDefaults: {
          deviceId: selectedMic,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        videoCaptureDefaults: {
          deviceId: selectedCam,
          resolution: LK.VideoPresets.h720.resolution,
        },
        publishDefaults: {
          videoCodec: 'vp8',
          simulcast: true,
          screenShareEncoding: LK.ScreenSharePresets.h1080fps15.encoding,
          dtx: true,
          red: true,
        },
      });

      const lkRoom = new LK.Room(e2eeCtx.roomOptions);
      await lkRoom.setE2EEEnabled(true);

      state.serverUrl = serverOrigin;
      state.room = lkRoom;
      state.e2eeCtx = e2eeCtx;
      state.e2eeKey = e2eeKey;
      state.roomName = data.room;
      state.displayName = data.name;
      state.role = data.role;
      state.hostToken = data.hostToken;
      state.locked = Boolean(data.locked);
      state.micOn = state.previewMicOn;
      state.camOn = state.previewCamOn;
      state.screenOn = false;
      state.wbOpen = false;
      state.chatOpen = false;
      state.unreadChat = 0;
      state.decryptionErrorPeers.clear();
      state.safetyCode = await E2EE.computeSafetyCode(data.room, e2eeKey);

      wireLiveKitRoom(lkRoom);
      await lkRoom.connect(data.url, data.token);

      if (state.micOn) {
        try { await lkRoom.localParticipant.setMicrophoneEnabled(true); } catch { state.micOn = false; }
      }
      if (state.camOn) {
        try { await lkRoom.localParticipant.setCameraEnabled(true); } catch { state.camOn = false; }
      }

      enterRoomUI();
    } catch (err) {
      cleanupSession();
      showLobbyError(err?.message || 'Connection failed.');
      startLobbyPreview();
    } finally {
      btn.disabled = false;
      btn.textContent = 'Join Secure Room';
    }
  }

  function enterRoomUI() {
    $('lobby-screen').classList.add('hidden');
    $('room-screen').classList.remove('hidden');

    const hostOnly = state.serverUrl.replace(/^https?:\/\//, '');
    $('tb-session').textContent = `${hostOnly} / ${state.roomName}`;
    $('tb-session').classList.remove('hidden');

    $('room-title').textContent = state.roomName;
    $('safety-code-short').textContent = state.safetyCode.slice(0, 9);
    $('modal-sas-code').textContent = state.safetyCode;
    $('e2ee-alert-strip').classList.add('hidden');

    const lockBtn = $('host-lock-btn');
    if (state.role === 'host' && state.hostToken) {
      lockBtn.classList.remove('hidden');
      updateLockUI();
    } else {
      lockBtn.classList.add('hidden');
    }

    initWhiteboard();
    syncDockUI();
    renderAllParticipants();
    updateParticipantCount();
    updateStageMode();
    startStatsLoop();
    populateDeviceSelects('room-mic-select', 'room-cam-select', 'room-speaker-select');
    updateTrayState();
    sendData({ t: 'wb:req' }, true);
  }

  function updateLockUI() {
    $('host-lock-btn').classList.toggle('warn', state.locked);
    $('host-lock-text').textContent = state.locked ? 'Locked' : 'Open';
  }

  function initWhiteboard() {
    if (state.whiteboard) state.whiteboard.destroy();
    state.whiteboard = new window.E2EEWhiteboard($('whiteboard-panel'), {
      onSend: (msg, reliable) => sendData(msg, reliable),
      getLocalId: () => state.room?.localParticipant?.identity || 'local',
      getLocalName: () => state.displayName,
      onToast: (m, t) => toast(m, t),
    });
  }

  /* ==================== LIVEKIT EVENTS ==================== */
  function wireLiveKitRoom(room) {
    room.on(LK.RoomEvent.ParticipantConnected, (p) => {
      toast(`${p.name || 'Participant'} joined.`, 'ok');
      renderAllParticipants();
      updateParticipantCount();
      if (shouldSendSnapshot()) {
        const items = state.whiteboard?.getSnapshot() || [];
        if (items.length > 0) sendData({ t: 'wb:snapshot', items }, true, [p.identity]);
      }
    });

    room.on(LK.RoomEvent.ParticipantDisconnected, (p) => {
      toast(`${p.name || 'Participant'} left.`);
      state.decryptionErrorPeers.delete(p.identity);
      if (state.activeScreenOwner === p.identity) clearScreenShare();
      renderAllParticipants();
      updateParticipantCount();
    });

    room.on(LK.RoomEvent.TrackSubscribed, (track, pub, participant) => {
      if (track.kind === LK.Track.Kind.Audio) {
        const el = track.attach();
        el.dataset.sid = pub.trackSid;
        $('audio-container').appendChild(el);
      } else if (track.source === LK.Track.Source.ScreenShare) {
        showScreenShare(track, participant);
      }
      renderAllParticipants();
    });

    room.on(LK.RoomEvent.TrackUnsubscribed, (track) => {
      if (track.kind === LK.Track.Kind.Audio) track.detach().forEach((el) => el.remove());
      else if (track.source === LK.Track.Source.ScreenShare) clearScreenShare();
      renderAllParticipants();
    });

    room.on(LK.RoomEvent.LocalTrackPublished, (pub) => {
      if (pub.source === LK.Track.Source.ScreenShare && pub.track) {
        state.screenOn = true;
        showScreenShare(pub.track, room.localParticipant);
        syncDockUI();
      }
      renderAllParticipants();
    });

    room.on(LK.RoomEvent.LocalTrackUnpublished, (pub) => {
      if (pub.source === LK.Track.Source.ScreenShare) {
        state.screenOn = false;
        if (state.activeScreenOwner === room.localParticipant.identity) clearScreenShare();
        syncDockUI();
      }
      renderAllParticipants();
    });

    room.on(LK.RoomEvent.TrackMuted, () => renderAllParticipants());
    room.on(LK.RoomEvent.TrackUnmuted, () => renderAllParticipants());
    room.on(LK.RoomEvent.ActiveSpeakersChanged, (speakers) => {
      const ids = new Set(speakers.map((s) => s.identity));
      document.querySelectorAll('.video-tile').forEach((tile) => {
        tile.classList.toggle('speaking', ids.has(tile.dataset.identity));
      });
    });

    room.on(LK.RoomEvent.DataReceived, (payload, participant) => {
      try {
        const msg = JSON.parse(decoder.decode(payload));
        const senderId = participant?.identity || '';
        const senderName = participant?.name || 'Member';
        if (msg.t === 'chat') {
          appendChatMessage({ sender: senderName, text: String(msg.text || '').slice(0, 1000), ts: msg.ts || Date.now(), self: false });
          if (!state.chatOpen) { state.unreadChat += 1; updateChatBadge(); }
        } else if (msg.t === 'wb:req' && senderId && shouldSendSnapshot()) {
          const items = state.whiteboard?.getSnapshot() || [];
          if (items.length > 0) sendData({ t: 'wb:snapshot', items }, true, [senderId]);
        } else if (msg.t && msg.t.startsWith('wb:')) {
          state.whiteboard?.handleMessage(msg, senderId);
          if (msg.t === 'wb:add' && !state.wbOpen) toast(`${senderName} drew on the whiteboard.`);
        } else if (msg.t === 'ui:wb' && msg.open && !state.wbOpen && !state.activeScreenTrack) {
          state.wbOpen = true;
          updateStageMode();
          syncDockUI();
        }
      } catch {}
    });

    room.on(LK.RoomEvent.EncryptionError, (err, participantIdentity) => {
      console.warn('E2EE EncryptionError:', participantIdentity || '', err?.message || err);
      $('e2ee-alert-text').textContent = 'E2EE decryption failed: a participant may be using a different key. Compare Safety Codes.';
      $('e2ee-alert-strip').classList.remove('hidden');
      const badge = $('e2ee-badge-btn');
      badge.classList.remove('secure');
      badge.classList.add('bad');
      const offenderId =
        (typeof participantIdentity === 'string' && participantIdentity) ||
        (String(err?.message || '').match(/\b([hu]-[0-9a-f]{10})\b/i) || [])[1] ||
        '';
      if (offenderId) {
        state.decryptionErrorPeers.add(offenderId);
        renderAllParticipants();
      }
    });

    room.on(LK.RoomEvent.Disconnected, () => {
      if (state.room) { leaveRoom(false); toast('Disconnected from session.'); }
    });
  }

  function shouldSendSnapshot() {
    if (!state.room) return false;
    if (state.role === 'host') return true;
    const allIds = [state.room.localParticipant.identity, ...Array.from(state.room.remoteParticipants.keys())].sort();
    return allIds[0] === state.room.localParticipant.identity;
  }

  async function sendData(obj, reliable = true, destinationIdentities = undefined) {
    if (!state.room || state.room.state !== LK.ConnectionState.Connected) return;
    try {
      await state.room.localParticipant.publishData(encoder.encode(JSON.stringify(obj)), { reliable, destinationIdentities });
    } catch {}
  }

  /* ==================== PARTICIPANTS / SCREEN PICKER / CHAT ==================== */
  function updateParticipantCount() {
    if (!state.room) return;
    $('participant-count-text').textContent = `${1 + state.room.remoteParticipants.size} / ${state.config.maxParticipants}`;
  }

  function renderAllParticipants() {
    if (!state.room) return;
    const area = $('video-area');
    const participants = [state.room.localParticipant, ...Array.from(state.room.remoteParticipants.values())];
    area.dataset.count = String(Math.min(4, Math.max(1, participants.length)));
    area.innerHTML = '';
    for (const p of participants) area.appendChild(buildParticipantTile(p));
  }

  function buildParticipantTile(p) {
    const isLocal = p.isLocal;
    const tile = document.createElement('div');
    tile.className = `video-tile${isLocal ? ' local' : ''}`;
    tile.dataset.identity = p.identity;

    const camPub = p.getTrackPublication(LK.Track.Source.Camera);
    const micPub = p.getTrackPublication(LK.Track.Source.Microphone);
    if (camPub?.track && !camPub.isMuted) {
      const v = camPub.track.attach();
      v.autoplay = true;
      v.playsInline = true;
      v.muted = true;
      tile.appendChild(v);
    } else {
      const avatar = document.createElement('div');
      avatar.className = 'tile-avatar';
      const circle = document.createElement('div');
      circle.className = 'avatar-circle';
      circle.textContent = (p.name || '?').trim().charAt(0).toUpperCase();
      avatar.appendChild(circle);
      tile.appendChild(avatar);
    }

    if (state.decryptionErrorPeers.has(p.identity)) {
      const overlay = document.createElement('div');
      overlay.className = 'tile-error-overlay';
      overlay.textContent = 'E2EE key mismatch';
      tile.appendChild(overlay);
    }

    if (state.role === 'host' && state.hostToken && !isLocal) {
      const bar = document.createElement('div');
      bar.className = 'tile-host-actions';
      if (micPub && !micPub.isMuted) {
        const muteBtn = document.createElement('button');
        muteBtn.type = 'button';
        muteBtn.className = 'mini-badge';
        muteBtn.title = 'Mute participant';
        muteBtn.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/></svg>';
        muteBtn.addEventListener('click', () => hostAction('/api/host/mute', { identity: p.identity, trackSid: micPub.trackSid, muted: true }));
        bar.appendChild(muteBtn);
      }
      const kickBtn = document.createElement('button');
      kickBtn.type = 'button';
      kickBtn.className = 'mini-badge muted';
      kickBtn.title = 'Remove participant';
      kickBtn.textContent = '×';
      kickBtn.addEventListener('click', () => {
        if (confirm(`Remove ${p.name || 'this participant'}?`)) hostAction('/api/host/kick', { identity: p.identity });
      });
      bar.appendChild(kickBtn);
      tile.appendChild(bar);
    }

    const footer = document.createElement('div');
    footer.className = 'tile-footer';
    const nameEl = document.createElement('span');
    nameEl.className = 'tile-name';
    nameEl.textContent = `${p.name || 'Participant'}${isLocal ? ' (You)' : ''}${parseRole(p) === 'host' ? ' · Host' : ''}`;
    const badges = document.createElement('span');
    badges.className = 'tile-badges';
    if (!micPub || micPub.isMuted) {
      const m = document.createElement('span');
      m.className = 'mini-badge muted';
      m.innerHTML = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/></svg>';
      badges.appendChild(m);
    }
    footer.append(nameEl, badges);
    tile.appendChild(footer);
    return tile;
  }

  async function openNativeScreenPicker() {
    try {
      const sources = await api.listScreenSources();
      const grid = $('picker-grid');
      grid.innerHTML = '';
      if (!sources.length) return toast('No screens or windows available.', 'err');

      for (const s of sources) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'picker-item';
        const img = document.createElement('img');
        img.className = 'picker-thumb';
        img.src = s.thumbnail;
        img.alt = s.name;
        const meta = document.createElement('div');
        meta.className = 'picker-meta';
        const tag = document.createElement('span');
        tag.className = 'picker-tag';
        tag.textContent = s.kind === 'screen' ? 'Screen' : 'Window';
        const label = document.createElement('span');
        label.textContent = s.name;
        meta.append(tag, label);
        btn.append(img, meta);

        btn.addEventListener('click', async () => {
          closeModal('screen-picker-modal');
          const shareAudio = $('picker-audio-checkbox').checked && state.platform === 'win32';
          await api.selectScreenSource({ id: s.id, audio: shareAudio });
          try {
            await state.room.localParticipant.setScreenShareEnabled(true, {
              audio: shareAudio,
              contentHint: 'detail',
            });
            state.screenOn = true;
            if (state.wbOpen) { state.wbOpen = false; updateStageMode(); }
          } catch {
            await api.clearScreenSource();
            toast('Screen sharing cancelled or failed.', 'err');
          }
          syncDockUI();
        });
        grid.appendChild(btn);
      }
      openModal('screen-picker-modal');
    } catch {
      toast('Failed to enumerate screens/windows.', 'err');
    }
  }

  function showScreenShare(track, participant) {
    state.activeScreenTrack = track;
    state.activeScreenOwner = participant.identity;
    track.attach($('screenshare-video'));
    $('screenshare-label').textContent = `${participant.name || 'Participant'}'s screen`;
    updateStageMode();
  }

  function clearScreenShare() {
    if (state.activeScreenTrack) {
      try { state.activeScreenTrack.detach($('screenshare-video')); } catch {}
    }
    state.activeScreenTrack = null;
    state.activeScreenOwner = '';
    $('screenshare-video').srcObject = null;
    updateStageMode();
  }

  function updateStageMode() {
    const stage = $('stage');
    stage.classList.remove('mode-grid', 'mode-whiteboard', 'mode-screenshare');
    $('whiteboard-panel').classList.add('hidden');
    $('screenshare-panel').classList.add('hidden');
    if (state.wbOpen) {
      stage.classList.add('mode-whiteboard');
      $('whiteboard-panel').classList.remove('hidden');
      setTimeout(() => state.whiteboard?.resize(), 30);
    } else if (state.activeScreenTrack) {
      stage.classList.add('mode-screenshare');
      $('screenshare-panel').classList.remove('hidden');
    } else {
      stage.classList.add('mode-grid');
    }
  }

  function appendChatMessage({ sender, text, ts, self }) {
    const list = $('chat-messages');
    const empty = list.querySelector('.chat-empty');
    if (empty) empty.remove();
    const box = document.createElement('div');
    box.className = `chat-msg${self ? ' self' : ''}`;
    const meta = document.createElement('div');
    meta.className = 'chat-msg-meta';
    const s = document.createElement('strong'); s.textContent = sender;
    const t = document.createElement('span'); t.textContent = formatTime(ts);
    meta.append(s, t);
    const body = document.createElement('div');
    body.className = 'chat-msg-text'; body.dir = 'auto'; body.textContent = text;
    box.append(meta, body);
    list.appendChild(box);
    list.scrollTop = list.scrollHeight;
  }

  function updateChatBadge() {
    const b = $('chat-unread-badge');
    b.textContent = String(state.unreadChat);
    b.classList.toggle('hidden', state.unreadChat <= 0);
  }

  async function hostAction(endpoint, body) {
    if (!state.hostToken) return null;
    const res = await api.apiRequest({
      serverUrl: state.serverUrl,
      path: endpoint,
      method: 'POST',
      authorization: `Bearer ${state.hostToken}`,
      body,
    });
    if (!res.ok) {
      toast(res.data?.error || 'Host action failed.', 'err');
      return null;
    }
    return res.data;
  }

  async function toggleMic() {
    if (!state.room) return;
    state.micOn = !state.micOn;
    try { await state.room.localParticipant.setMicrophoneEnabled(state.micOn); }
    catch { state.micOn = !state.micOn; toast('Failed to toggle microphone.', 'err'); }
    syncDockUI();
    renderAllParticipants();
    updateTrayState();
  }

  async function toggleCam() {
    if (!state.room) return;
    state.camOn = !state.camOn;
    try { await state.room.localParticipant.setCameraEnabled(state.camOn); }
    catch { state.camOn = !state.camOn; toast('Failed to toggle camera.', 'err'); }
    syncDockUI();
    renderAllParticipants();
    updateTrayState();
  }

  function syncDockUI() {
    $('dock-mic-btn').classList.toggle('active', state.micOn);
    $('dock-mic-btn').classList.toggle('off', !state.micOn);
    $('dock-cam-btn').classList.toggle('active', state.camOn);
    $('dock-cam-btn').classList.toggle('off', !state.camOn);
    $('dock-screen-btn').classList.toggle('active', state.screenOn);
    $('dock-wb-btn').classList.toggle('active', state.wbOpen);
    $('dock-chat-btn').classList.toggle('active', state.chatOpen);
  }

  function bindRoomEvents() {
    $('dock-mic-btn').addEventListener('click', toggleMic);
    $('dock-cam-btn').addEventListener('click', toggleCam);

    $('dock-screen-btn').addEventListener('click', async () => {
      if (!state.room) return;
      if (state.screenOn) {
        try { await state.room.localParticipant.setScreenShareEnabled(false); } catch {}
        state.screenOn = false;
        syncDockUI();
      } else {
        await openNativeScreenPicker();
      }
    });

    $('dock-wb-btn').addEventListener('click', () => {
      state.wbOpen = !state.wbOpen;
      updateStageMode();
      syncDockUI();
      if (state.wbOpen) sendData({ t: 'ui:wb', open: true }, true);
    });

    $('dock-chat-btn').addEventListener('click', () => {
      state.chatOpen = !state.chatOpen;
      $('chat-drawer').classList.toggle('hidden', !state.chatOpen);
      if (state.chatOpen) { state.unreadChat = 0; updateChatBadge(); $('chat-input').focus(); }
      syncDockUI();
    });

    $('chat-close-btn').addEventListener('click', () => {
      state.chatOpen = false;
      $('chat-drawer').classList.add('hidden');
      syncDockUI();
    });

    $('chat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('chat-input');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      const ts = Date.now();
      appendChatMessage({ sender: 'You', text, ts, self: true });
      await sendData({ t: 'chat', text, ts }, true);
    });

    $('dock-devices-btn').addEventListener('click', () => {
      populateDeviceSelects('room-mic-select', 'room-cam-select', 'room-speaker-select');
      openModal('devices-modal');
    });

    $('room-mic-select').addEventListener('change', (e) => { if (state.room && e.target.value) state.room.switchActiveDevice('audioinput', e.target.value).catch(() => {}); });
    $('room-cam-select').addEventListener('change', (e) => { if (state.room && e.target.value) state.room.switchActiveDevice('videoinput', e.target.value).catch(() => {}); });
    $('room-speaker-select').addEventListener('change', (e) => { if (state.room && e.target.value) state.room.switchActiveDevice('audiooutput', e.target.value).catch(() => {}); });

    $('e2ee-badge-btn').addEventListener('click', () => openModal('security-modal'));
    $('stats-pill-btn').addEventListener('click', () => openModal('stats-modal'));
    $('e2ee-alert-close').addEventListener('click', () => $('e2ee-alert-strip').classList.add('hidden'));

    const doCopyInvite = async () => {
      await api.copyText(buildWebInviteLink(state.serverUrl, state.roomName, state.e2eeKey));
      toast('Invite link (#k=...) copied.', 'ok');
    };
    $('room-copy-invite-btn').addEventListener('click', doCopyInvite);
    $('modal-copy-invite-btn').addEventListener('click', doCopyInvite);

    $('host-lock-btn').addEventListener('click', async () => {
      const res = await hostAction('/api/host/lock', { locked: !state.locked });
      if (res) { state.locked = res.locked; updateLockUI(); toast(state.locked ? 'Room locked.' : 'Room unlocked.', 'ok'); }
    });

    $('dock-leave-btn').addEventListener('click', () => leaveRoom(true));

    document.addEventListener('keydown', (e) => {
      if (!state.wbOpen || !state.whiteboard) return;
      if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) state.whiteboard.redo(); else state.whiteboard.undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        state.whiteboard.redo();
      }
    });
  }

  function startStatsLoop() {
    if (state.statsTimer) clearInterval(state.statsTimer);
    state.prevBytesSent = 0; state.prevBytesRecv = 0; state.prevStatsTs = Date.now();
    state.statsTimer = setInterval(async () => {
      if (!state.room || state.room.state !== LK.ConnectionState.Connected) return;
      try {
        const pc = state.room.engine?.pcManager?.subscriber?.pc || state.room.engine?.pcManager?.publisher?.pc;
        if (!pc?.getStats) return;
        const stats = await pc.getStats();
        let rttMs = null, proto = '', candType = '', tx = 0, rx = 0, pr = 0, pl = 0;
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
        const now = Date.now(), dt = Math.max(0.5, (now - state.prevStatsTs) / 1000);
        const txK = state.prevBytesSent > 0 ? Math.max(0, Math.round(((tx - state.prevBytesSent) * 8) / dt / 1000)) : 0;
        const rxK = state.prevBytesRecv > 0 ? Math.max(0, Math.round(((rx - state.prevBytesRecv) * 8) / dt / 1000)) : 0;
        state.prevBytesSent = tx; state.prevBytesRecv = rx; state.prevStatsTs = now;
        const loss = pr + pl > 0 ? ((pl / (pr + pl)) * 100).toFixed(1) : '0.0';
        const transport = proto ? (candType === 'relay' ? `${proto} Relay` : `${proto} Direct`) : '--';
        $('latency-text').textContent = rttMs !== null ? `${rttMs} ms` : '-- ms';
        $('transport-text').textContent = transport;
        $('stat-rtt').textContent = rttMs !== null ? `${rttMs} ms` : '-- ms';
        $('stat-transport').textContent = transport;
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
    if (state.statsTimer) { clearInterval(state.statsTimer); state.statsTimer = null; }
    if (state.whiteboard) { state.whiteboard.destroy(); state.whiteboard = null; }
    if (state.e2eeCtx) { state.e2eeCtx.cleanup(); state.e2eeCtx = null; }
    $('audio-container').innerHTML = '';
    clearScreenShare();
  }

  async function leaveRoom(disconnect) {
    const r = state.room;
    state.room = null;
    if (r && disconnect) { try { await r.disconnect(); } catch {} }
    cleanupSession();
    $('room-screen').classList.add('hidden');
    $('lobby-screen').classList.remove('hidden');
    $('tb-session').classList.add('hidden');
    $('chat-messages').innerHTML = '<div class="chat-empty">Messages are encrypted client-side and never stored on the server.</div>';
    $('chat-drawer').classList.add('hidden');
    $('e2ee-badge-btn').classList.add('secure');
    $('e2ee-badge-btn').classList.remove('bad');
    state.hostToken = null;
    state.e2eeKey = '';
    updateTrayState();
    await startLobbyPreview();
  }

  window.addEventListener('DOMContentLoaded', init);
})();
