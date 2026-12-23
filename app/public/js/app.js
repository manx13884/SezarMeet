/* Main application controller for Secure Room (LiveKit v2.26+ E2EE) */
(function () {
  'use strict';

  const LK = window.LivekitClient;
  const E2EE = window.WebinarE2EE;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const $ = (id) => document.getElementById(id);

  const state = {
    config: {
      defaultRoom: 'team-room',
      allowCustomRooms: true,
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
    }, 3000);
  }

  function formatTime(ts) {
    try {
      return new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ts));
    } catch {
      return '';
    }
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

  function parseRole(participant) {
    try {
      const m = participant.metadata ? JSON.parse(participant.metadata) : {};
      return m.role === 'host' ? 'host' : 'guest';
    } catch {
      return 'guest';
    }
  }

  function openModal(id) {
    $(id).classList.remove('hidden');
  }

  function closeModal(id) {
    $(id).classList.add('hidden');
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    }
  }

  /* ==================== INIT & LOBBY ==================== */
  async function init() {
    bindModals();
    bindLobbyEvents();
    bindRoomEvents();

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

    const hashKey = E2EE.readKeyFromHash();
    if (hashKey) {
      $('join-e2ee-key').value = hashKey;
    }
    window.addEventListener('hashchange', () => {
      const nextKey = E2EE.readKeyFromHash();
      if (nextKey && !state.room) {
        $('join-e2ee-key').value = nextKey;
      }
    });

    try {
      const res = await fetch('/api/config', { cache: 'no-store' });
      if (res.ok) {
        state.config = await res.json();
      }
    } catch {
      showLobbyError('Unable to reach server.');
    }

    $('lobby-max-users').textContent = String(state.config.maxParticipants || 4);

    const params = new URLSearchParams(window.location.search);
    const urlRoom = params.get('room');
    const roomInput = $('join-room');
    roomInput.value = (state.config.allowCustomRooms && urlRoom) ? urlRoom : state.config.defaultRoom;
    roomInput.readOnly = !state.config.allowCustomRooms;

    const savedName = sessionStorage.getItem('webinar_display_name') || '';
    if (savedName) $('join-name').value = savedName;

    await startLobbyPreview();
  }

  function bindModals() {
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });
  }

  async function populateDeviceSelects(micSelId, camSelId, spkSelId) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    const devices = await navigator.mediaDevices.enumerateDevices();
    const fill = (id, kind, fallbackLabel) => {
      const el = $(id);
      if (!el) return;
      const prev = el.value;
      el.innerHTML = '';
      const list = devices.filter((d) => d.kind === kind);
      if (list.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = fallbackLabel;
        el.appendChild(opt);
        return;
      }
      list.forEach((d, idx) => {
        const opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || `${fallbackLabel} ${idx + 1}`;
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
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $('preview-status-text').textContent = 'Camera/mic unavailable in this context';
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

      const videoEl = $('preview-video');
      videoEl.srcObject = stream;
      const hasVideo = stream.getVideoTracks().length > 0;
      $('preview-placeholder').classList.toggle('hidden', hasVideo && state.previewCamOn);
      if (!hasVideo) $('preview-status-text').textContent = 'Camera is off';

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
    if (state.previewRaf) {
      cancelAnimationFrame(state.previewRaf);
      state.previewRaf = null;
    }
    if (state.previewAudioCtx) {
      state.previewAudioCtx.close().catch(() => {});
      state.previewAudioCtx = null;
    }
    if (state.previewStream) {
      state.previewStream.getTracks().forEach((t) => t.stop());
      state.previewStream = null;
    }
    const videoEl = $('preview-video');
    if (videoEl) videoEl.srcObject = null;
  }

  function bindLobbyEvents() {
    $('preview-mic-btn').addEventListener('click', () => {
      state.previewMicOn = !state.previewMicOn;
      $('preview-mic-btn').classList.toggle('active', state.previewMicOn);
      $('preview-mic-btn').classList.toggle('off', !state.previewMicOn);
      if (state.previewStream) {
        state.previewStream.getAudioTracks().forEach((t) => { t.enabled = state.previewMicOn; });
      }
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
      const k = E2EE.generatePassphrase();
      $('join-e2ee-key').value = k;
      $('join-e2ee-key').type = 'text';
      toast('Generated 256-bit key. Copy the invite link to share it.', 'ok');
    });

    $('toggle-key-vis-btn').addEventListener('click', () => {
      const inp = $('join-e2ee-key');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });

    $('lobby-copy-invite-btn').addEventListener('click', async () => {
      const room = $('join-room').value.trim();
      const key = $('join-e2ee-key').value.trim();
      if (!key || key.length < E2EE.MIN_KEY_LENGTH) {
        toast(`Enter or generate an E2EE key (min. ${E2EE.MIN_KEY_LENGTH} chars).`, 'err');
        return;
      }
      const ok = await copyText(E2EE.buildInviteLink(room, key));
      toast(ok ? 'Invite link (#k=...) copied.' : 'Clipboard copy failed.', ok ? 'ok' : 'err');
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
    if (!support.supported) {
      showLobbyError(support.reason);
      return;
    }

    const name = $('join-name').value.trim();
    const room = $('join-room').value.trim().toLowerCase();
    const password = $('join-password').value;
    const e2eeKey = $('join-e2ee-key').value.trim();

    if (name.length < 2) {
      showLobbyError('Display name must be at least 2 characters.');
      return;
    }
    if (e2eeKey.length < E2EE.MIN_KEY_LENGTH) {
      showLobbyError(`E2EE key must be at least ${E2EE.MIN_KEY_LENGTH} characters.`);
      return;
    }

    const btn = $('join-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Connecting…';

    try {
      // Strictly never transmit e2eeKey to the backend server
      const res = await fetch('/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, room, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Authentication failed.');
      }

      sessionStorage.setItem('webinar_display_name', name);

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

      const inviteUrl = E2EE.buildInviteLink(data.room, e2eeKey);
      window.history.replaceState(null, '', inviteUrl);

      if (state.micOn) {
        try {
          await lkRoom.localParticipant.setMicrophoneEnabled(true);
        } catch {
          state.micOn = false;
          toast('Could not enable microphone.', 'err');
        }
      }
      if (state.camOn) {
        try {
          await lkRoom.localParticipant.setCameraEnabled(true);
        } catch {
          state.camOn = false;
          toast('Could not enable camera.', 'err');
        }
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

    sendData({ t: 'wb:req' }, true);
  }

  function updateLockUI() {
    const btn = $('host-lock-btn');
    const txt = $('host-lock-text');
    btn.classList.toggle('warn', state.locked);
    txt.textContent = state.locked ? 'Locked' : 'Open';
  }

  function initWhiteboard() {
    if (state.whiteboard) state.whiteboard.destroy();
    const wbHost = $('whiteboard-panel');
    state.whiteboard = new window.E2EEWhiteboard(wbHost, {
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
        if (items.length > 0) {
          sendData({ t: 'wb:snapshot', items }, true, [p.identity]);
        }
      }
    });

    room.on(LK.RoomEvent.ParticipantDisconnected, (p) => {
      toast(`${p.name || 'Participant'} left.`);
      state.decryptionErrorPeers.delete(p.identity);
      if (state.activeScreenOwner === p.identity) {
        clearScreenShare();
      }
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
      if (track.kind === LK.Track.Kind.Audio) {
        track.detach().forEach((el) => el.remove());
      } else if (track.source === LK.Track.Source.ScreenShare) {
        clearScreenShare();
      }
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
        if (state.activeScreenOwner === room.localParticipant.identity) {
          clearScreenShare();
        }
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
          appendChatMessage({
            sender: senderName,
            text: String(msg.text || '').slice(0, 1000),
            ts: msg.ts || Date.now(),
            self: false,
          });
          if (!state.chatOpen) {
            state.unreadChat += 1;
            updateChatBadge();
          }
        } else if (msg.t === 'wb:req' && senderId && shouldSendSnapshot()) {
          const items = state.whiteboard?.getSnapshot() || [];
          if (items.length > 0) {
            sendData({ t: 'wb:snapshot', items }, true, [senderId]);
          }
        } else if (msg.t && msg.t.startsWith('wb:')) {
          state.whiteboard?.handleMessage(msg, senderId);
          if (msg.t === 'wb:add' && !state.wbOpen) {
            toast(`${senderName} drew on the whiteboard.`);
          }
        } else if (msg.t === 'ui:wb' && typeof msg.open === 'boolean') {
          if (msg.open && !state.wbOpen && !state.activeScreenTrack) {
            state.wbOpen = true;
            updateStageMode();
            syncDockUI();
          }
        }
      } catch {
        // Malformed or undecryptable payload safely ignored
      }
    });

    room.on(LK.RoomEvent.EncryptionError, (err, participantIdentity) => {
      console.warn('E2EE EncryptionError:', participantIdentity || '', err?.message || err);
      $('e2ee-alert-text').textContent =
        'E2EE decryption failed: a participant may be using a different key. Compare Safety Codes.';
      $('e2ee-alert-strip').classList.remove('hidden');
      const badge = $('e2ee-badge-btn');
      badge.classList.remove('secure');
      badge.classList.add('bad');
      const offenderId =
        (typeof participantIdentity === 'string' && participantIdentity) ||
        (String(err?.message || '').match(/\b([hu]-[0-9a-f]{10})\b/i) || [])[1] ||
        (String(err?.message || '').match(/for\s+([^\s:]+)/i) || [])[1] ||
        '';
      if (offenderId) {
        state.decryptionErrorPeers.add(offenderId);
        renderAllParticipants();
      }
    });

    room.on(LK.RoomEvent.Disconnected, () => {
      if (state.room) {
        leaveRoom(false);
        toast('Disconnected from session.');
      }
    });
  }

  function shouldSendSnapshot() {
    if (!state.room) return false;
    if (state.role === 'host') return true;
    const allIds = [
      state.room.localParticipant.identity,
      ...Array.from(state.room.remoteParticipants.keys()),
    ].sort();
    return allIds[0] === state.room.localParticipant.identity;
  }

  async function sendData(obj, reliable = true, destinationIdentities = undefined) {
    if (!state.room || state.room.state !== LK.ConnectionState.Connected) return;
    try {
      const bytes = encoder.encode(JSON.stringify(obj));
      await state.room.localParticipant.publishData(bytes, {
        reliable,
        destinationIdentities,
      });
    } catch {}
  }

  /* ==================== PARTICIPANTS & STAGE ==================== */
  function updateParticipantCount() {
    if (!state.room) return;
    const count = 1 + state.room.remoteParticipants.size;
    $('participant-count-text').textContent = `${count} / ${state.config.maxParticipants}`;
  }

  function renderAllParticipants() {
    if (!state.room) return;
    const area = $('video-area');
    const participants = [
      state.room.localParticipant,
      ...Array.from(state.room.remoteParticipants.values()),
    ];
    area.dataset.count = String(Math.min(4, Math.max(1, participants.length)));
    area.innerHTML = '';

    for (const p of participants) {
      area.appendChild(buildParticipantTile(p));
    }
  }

  function buildParticipantTile(p) {
    const isLocal = p.isLocal;
    const tile = document.createElement('div');
    tile.className = `video-tile${isLocal ? ' local' : ''}`;
    tile.dataset.identity = p.identity;

    const camPub = p.getTrackPublication(LK.Track.Source.Camera);
    const micPub = p.getTrackPublication(LK.Track.Source.Microphone);
    const hasActiveVideo = camPub && camPub.track && !camPub.isMuted;

    if (hasActiveVideo) {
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
      const errOverlay = document.createElement('div');
      errOverlay.className = 'tile-error-overlay';
      errOverlay.textContent = 'E2EE key mismatch';
      tile.appendChild(errOverlay);
    }

    if (state.role === 'host' && state.hostToken && !isLocal) {
      const hostBar = document.createElement('div');
      hostBar.className = 'tile-host-actions';
      if (micPub && !micPub.isMuted) {
        const muteBtn = document.createElement('button');
        muteBtn.type = 'button';
        muteBtn.className = 'mini-badge';
        muteBtn.title = 'Mute participant';
        muteBtn.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.6"/></svg>';
        muteBtn.addEventListener('click', () => hostAction('/api/host/mute', {
          identity: p.identity,
          trackSid: micPub.trackSid,
          muted: true,
        }));
        hostBar.appendChild(muteBtn);
      }
      const kickBtn = document.createElement('button');
      kickBtn.type = 'button';
      kickBtn.className = 'mini-badge muted';
      kickBtn.title = 'Remove participant';
      kickBtn.textContent = '×';
      kickBtn.addEventListener('click', () => {
        if (confirm(`Remove ${p.name || 'this participant'} from the room?`)) {
          hostAction('/api/host/kick', { identity: p.identity });
        }
      });
      hostBar.appendChild(kickBtn);
      tile.appendChild(hostBar);
    }

    const footer = document.createElement('div');
    footer.className = 'tile-footer';

    const nameEl = document.createElement('span');
    nameEl.className = 'tile-name';
    const roleTag = parseRole(p) === 'host' ? ' · Host' : '';
    nameEl.textContent = `${p.name || 'Participant'}${isLocal ? ' (You)' : ''}${roleTag}`;

    const badges = document.createElement('span');
    badges.className = 'tile-badges';
    if (!micPub || micPub.isMuted) {
      const m = document.createElement('span');
      m.className = 'mini-badge muted';
      m.title = 'Microphone muted';
      m.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="1" y1="1" x2="23" y2="23"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.6"/><path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/><line x1="12" y1="19" x2="12" y2="22"/></svg>';
      badges.appendChild(m);
    }

    footer.append(nameEl, badges);
    tile.appendChild(footer);
    return tile;
  }

  function showScreenShare(track, participant) {
    state.activeScreenTrack = track;
    state.activeScreenOwner = participant.identity;
    const videoEl = $('screenshare-video');
    track.attach(videoEl);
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
    const wbPanel = $('whiteboard-panel');
    const ssPanel = $('screenshare-panel');

    stage.classList.remove('mode-grid', 'mode-whiteboard', 'mode-screenshare');
    wbPanel.classList.add('hidden');
    ssPanel.classList.add('hidden');

    if (state.wbOpen) {
      stage.classList.add('mode-whiteboard');
      wbPanel.classList.remove('hidden');
      setTimeout(() => state.whiteboard?.resize(), 30);
    } else if (state.activeScreenTrack) {
      stage.classList.add('mode-screenshare');
      ssPanel.classList.remove('hidden');
    } else {
      stage.classList.add('mode-grid');
    }
  }

  /* ==================== CHAT ==================== */
  function appendChatMessage({ sender, text, ts, self }) {
    const list = $('chat-messages');
    const empty = list.querySelector('.chat-empty');
    if (empty) empty.remove();

    const box = document.createElement('div');
    box.className = `chat-msg${self ? ' self' : ''}`;

    const meta = document.createElement('div');
    meta.className = 'chat-msg-meta';
    const s = document.createElement('strong');
    s.textContent = sender;
    const t = document.createElement('span');
    t.textContent = formatTime(ts);
    meta.append(s, t);

    const body = document.createElement('div');
    body.className = 'chat-msg-text';
    body.dir = 'auto';
    body.textContent = text;

    box.append(meta, body);
    list.appendChild(box);
    list.scrollTop = list.scrollHeight;
  }

  function updateChatBadge() {
    const b = $('chat-unread-badge');
    if (state.unreadChat > 0) {
      b.textContent = String(state.unreadChat);
      b.classList.remove('hidden');
    } else {
      b.classList.add('hidden');
    }
  }

  /* ==================== HOST ACTIONS ==================== */
  async function hostAction(endpoint, payload) {
    if (!state.hostToken) return null;
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${state.hostToken}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast(data.error || 'Host action failed.', 'err');
        return null;
      }
      return data;
    } catch {
      toast('Unable to reach server.', 'err');
      return null;
    }
  }

  /* ==================== ROOM CONTROLS ==================== */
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
    $('dock-mic-btn').addEventListener('click', async () => {
      if (!state.room) return;
      state.micOn = !state.micOn;
      try {
        await state.room.localParticipant.setMicrophoneEnabled(state.micOn);
      } catch {
        state.micOn = !state.micOn;
        toast('Failed to toggle microphone.', 'err');
      }
      syncDockUI();
      renderAllParticipants();
    });

    $('dock-cam-btn').addEventListener('click', async () => {
      if (!state.room) return;
      state.camOn = !state.camOn;
      try {
        await state.room.localParticipant.setCameraEnabled(state.camOn);
      } catch {
        state.camOn = !state.camOn;
        toast('Failed to toggle camera.', 'err');
      }
      syncDockUI();
      renderAllParticipants();
    });

    $('dock-screen-btn').addEventListener('click', async () => {
      if (!state.room) return;
      const next = !state.screenOn;
      try {
        await state.room.localParticipant.setScreenShareEnabled(next, {
          audio: true,
          contentHint: 'detail',
        });
        state.screenOn = next;
        if (next && state.wbOpen) {
          state.wbOpen = false;
          updateStageMode();
        }
      } catch (err) {
        if (err?.name !== 'NotAllowedError') {
          toast('Failed to share screen.', 'err');
        }
      }
      syncDockUI();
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
      if (state.chatOpen) {
        state.unreadChat = 0;
        updateChatBadge();
        $('chat-input').focus();
      }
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

    $('room-mic-select').addEventListener('change', (e) => {
      if (state.room && e.target.value) state.room.switchActiveDevice('audioinput', e.target.value).catch(() => {});
    });
    $('room-cam-select').addEventListener('change', (e) => {
      if (state.room && e.target.value) state.room.switchActiveDevice('videoinput', e.target.value).catch(() => {});
    });
    $('room-speaker-select').addEventListener('change', (e) => {
      if (state.room && e.target.value) state.room.switchActiveDevice('audiooutput', e.target.value).catch(() => {});
    });

    $('e2ee-badge-btn').addEventListener('click', () => openModal('security-modal'));
    $('stats-pill-btn').addEventListener('click', () => openModal('stats-modal'));
    $('e2ee-alert-close').addEventListener('click', () => $('e2ee-alert-strip').classList.add('hidden'));

    const doCopyInvite = async () => {
      const ok = await copyText(E2EE.buildInviteLink(state.roomName, state.e2eeKey));
      toast(ok ? 'Invite link (#k=...) copied.' : 'Clipboard copy failed.', ok ? 'ok' : 'err');
    };
    $('room-copy-invite-btn').addEventListener('click', doCopyInvite);
    $('modal-copy-invite-btn').addEventListener('click', doCopyInvite);

    $('host-lock-btn').addEventListener('click', async () => {
      const res = await hostAction('/api/host/lock', { locked: !state.locked });
      if (res) {
        state.locked = res.locked;
        updateLockUI();
        toast(state.locked ? 'Room locked.' : 'Room unlocked.', 'ok');
      }
    });

    $('dock-leave-btn').addEventListener('click', () => leaveRoom(true));

    document.addEventListener('keydown', (e) => {
      if (!state.wbOpen || !state.whiteboard) return;
      if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) state.whiteboard.redo();
        else state.whiteboard.undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        state.whiteboard.redo();
      }
    });
  }

  /* ==================== LIVE LATENCY / NETWORK STATS ==================== */
  function startStatsLoop() {
    if (state.statsTimer) clearInterval(state.statsTimer);
    state.prevBytesSent = 0;
    state.prevBytesRecv = 0;
    state.prevStatsTs = Date.now();

    state.statsTimer = setInterval(async () => {
      if (!state.room || state.room.state !== LK.ConnectionState.Connected) return;
      try {
        const pc =
          state.room.engine?.pcManager?.subscriber?.pc ||
          state.room.engine?.pcManager?.publisher?.pc;
        if (!pc || typeof pc.getStats !== 'function') return;

        const stats = await pc.getStats();
        let rttMs = null;
        let proto = '';
        let candType = '';
        let bytesSent = 0;
        let bytesRecv = 0;
        let packetsRecv = 0;
        let packetsLost = 0;

        const candidates = new Map();
        stats.forEach((r) => {
          if (r.type === 'local-candidate' || r.type === 'remote-candidate') {
            candidates.set(r.id, r);
          }
        });

        stats.forEach((r) => {
          if (r.type === 'candidate-pair' && (r.nominated || r.state === 'succeeded') && r.currentRoundTripTime !== undefined) {
            rttMs = Math.round(r.currentRoundTripTime * 1000);
            const lc = candidates.get(r.localCandidateId);
            const rc = candidates.get(r.remoteCandidateId);
            proto = (rc?.protocol || lc?.protocol || '').toUpperCase();
            candType = lc?.candidateType || rc?.candidateType || '';
          } else if (r.type === 'outbound-rtp' && typeof r.bytesSent === 'number') {
            bytesSent += r.bytesSent;
          } else if (r.type === 'inbound-rtp' && typeof r.bytesReceived === 'number') {
            bytesRecv += r.bytesReceived;
            packetsRecv += r.packetsReceived || 0;
            packetsLost += r.packetsLost || 0;
          }
        });

        const pubPc = state.room.engine?.pcManager?.publisher?.pc;
        if (pubPc && pubPc !== pc) {
          const pubStats = await pubPc.getStats();
          pubStats.forEach((r) => {
            if (r.type === 'outbound-rtp' && typeof r.bytesSent === 'number') bytesSent += r.bytesSent;
            if (rttMs === null && r.type === 'candidate-pair' && r.nominated && r.currentRoundTripTime !== undefined) {
              rttMs = Math.round(r.currentRoundTripTime * 1000);
              const lc = pubStats.get(r.localCandidateId);
              const rc = pubStats.get(r.remoteCandidateId);
              proto = (rc?.protocol || lc?.protocol || '').toUpperCase();
              candType = lc?.candidateType || rc?.candidateType || '';
            }
          });
        }

        const now = Date.now();
        const dtSec = Math.max(0.5, (now - state.prevStatsTs) / 1000);
        const txKbps = state.prevBytesSent > 0 ? Math.max(0, Math.round(((bytesSent - state.prevBytesSent) * 8) / dtSec / 1000)) : 0;
        const rxKbps = state.prevBytesRecv > 0 ? Math.max(0, Math.round(((bytesRecv - state.prevBytesRecv) * 8) / dtSec / 1000)) : 0;
        state.prevBytesSent = bytesSent;
        state.prevBytesRecv = bytesRecv;
        state.prevStatsTs = now;

        const lossPct = packetsRecv + packetsLost > 0 ? ((packetsLost / (packetsRecv + packetsLost)) * 100).toFixed(1) : '0.0';
        const transportLabel = proto
          ? candType === 'relay'
            ? `${proto} Relay`
            : `${proto} Direct`
          : '--';

        $('latency-text').textContent = rttMs !== null ? `${rttMs} ms` : '-- ms';
        $('transport-text').textContent = transportLabel;
        $('stat-rtt').textContent = rttMs !== null ? `${rttMs} ms` : '-- ms';
        $('stat-transport').textContent = transportLabel;
        $('stat-tx').textContent = `${txKbps} kbps`;
        $('stat-rx').textContent = `${rxKbps} kbps`;
        $('stat-loss').textContent = `${lossPct} %`;

        const pill = $('stats-pill-btn');
        pill.classList.remove('secure', 'warn', 'bad');
        if (rttMs !== null) {
          if (rttMs < 90) pill.classList.add('secure');
          else if (rttMs < 200) pill.classList.add('warn');
          else pill.classList.add('bad');
        }
      } catch {}
    }, 2000);
  }

  /* ==================== CLEANUP / LEAVE ==================== */
  function cleanupSession() {
    if (state.statsTimer) {
      clearInterval(state.statsTimer);
      state.statsTimer = null;
    }
    if (state.whiteboard) {
      state.whiteboard.destroy();
      state.whiteboard = null;
    }
    if (state.e2eeCtx) {
      state.e2eeCtx.cleanup();
      state.e2eeCtx = null;
    }
    $('audio-container').innerHTML = '';
    clearScreenShare();
  }

  async function leaveRoom(callDisconnect) {
    const r = state.room;
    state.room = null;
    if (r && callDisconnect) {
      try { await r.disconnect(); } catch {}
    }
    cleanupSession();

    $('room-screen').classList.add('hidden');
    $('lobby-screen').classList.remove('hidden');
    $('chat-messages').innerHTML = '<div class="chat-empty">Messages are encrypted client-side and never stored on the server.</div>';
    $('chat-drawer').classList.add('hidden');
    const badge = $('e2ee-badge-btn');
    badge.classList.add('secure');
    badge.classList.remove('bad');
    state.hostToken = null;
    await startLobbyPreview();
  }

  window.addEventListener('DOMContentLoaded', init);
})();
