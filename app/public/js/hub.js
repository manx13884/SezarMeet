/* SezarMeet v3.0 Shared Hub: Presence WS, 1:1 Ringing Calls, Group Rooms, Auto E2EE Key Wrap, Graphical Admin Panel */
(function (global) {
  'use strict';

  const E2EE = () => global.WebinarE2EE;
  const $ = (id) => document.getElementById(id);

  // Subtle Web Audio ringtone (zero external audio files!)
  let ringTimer = null;
  let ringCtx = null;
  function playRingTone() {
    try {
      if (!ringCtx) ringCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (ringCtx.state === 'suspended') ringCtx.resume().catch(() => {});
      const now = ringCtx.currentTime;
      const playBeep = (offset, freq) => {
        const osc = ringCtx.createOscillator();
        const gain = ringCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + offset);
        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.08, now + offset + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.36);
        osc.connect(gain);
        gain.connect(ringCtx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.38);
      };
      playBeep(0, 523.25);
      playBeep(0.42, 659.25);
    } catch {}
  }

  function startRinging() {
    stopRinging();
    playRingTone();
    ringTimer = setInterval(playRingTone, 2400);
  }

  function stopRinging() {
    if (ringTimer) {
      clearInterval(ringTimer);
      ringTimer = null;
    }
  }

  class SezarHub {
    /**
     * @param {object} opts
     * @param {(path: string, init?: object) => Promise<{ok:boolean,status:number,data:any}>} opts.api
     * @param {() => string} opts.getSessionToken
     * @param {() => object|null} opts.getUser
     * @param {() => object|null} opts.getKeyPair
     * @param {() => string} opts.getDefaultEngine
     * @param {() => string} opts.getEventsWsUrl
     * @param {() => { inRoom: boolean, room: string, engine: string, e2eeKey: string }} opts.getActiveRoom
     * @param {(opts: { room: string, engine: string, e2eeKey: string, video: boolean }) => Promise<void>} opts.onJoinRoom
     * @param {(msg: string, type?: string) => void} opts.onToast
     * @param {(title: string, body: string) => void} opts.onNotify
     * @param {() => void} opts.onDmEvent
     * @param {(modalId: string) => void} opts.openModal
     * @param {(modalId: string) => void} opts.closeModal
     */
    constructor(opts) {
      this.opts = opts;
      this.ws = null;
      this.reconnectTimer = null;
      this.onlineIds = new Set();
      this.peers = [];
      this.rooms = [];
      this.incomingCall = null;
      this.incomingKeyEnvelope = null;
      this.outgoingCall = null;
      this.destroyed = false;
      this._bindUI();
    }

    _bindUI() {
      $('hub-refresh-btn')?.addEventListener('click', () => this.refresh());
      $('open-new-group-btn')?.addEventListener('click', () => this.openCreateGroupModal());
      $('open-admin-btn')?.addEventListener('click', () => this.openAdminModal());
      $('add-people-btn')?.addEventListener('click', () => this.openAddPeopleModal());

      $('group-create-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        this.createGroupFromForm();
      });

      $('admin-create-user-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        this.createUserFromAdminForm();
      });

      $('admin-rotate-code-btn')?.addEventListener('click', () => this.rotateSetupCode());

      $('ring-decline-btn')?.addEventListener('click', () => this.declineIncoming());
      $('ring-accept-audio-btn')?.addEventListener('click', () => this.acceptIncoming(false));
      $('ring-accept-video-btn')?.addEventListener('click', () => this.acceptIncoming(true));
      $('calling-cancel-btn')?.addEventListener('click', () => this.cancelOutgoing());
    }

    connectEvents() {
      this.disconnectEvents();
      const token = this.opts.getSessionToken();
      const baseWs = this.opts.getEventsWsUrl();
      if (!token || !baseWs) return;
      try {
        const u = new URL(baseWs);
        u.searchParams.set('token', token);
        const ws = new WebSocket(u.toString());
        this.ws = ws;

        ws.addEventListener('message', (ev) => {
          let msg;
          try { msg = JSON.parse(ev.data); } catch { return; }
          this._handleEvent(msg);
        });

        ws.addEventListener('close', () => {
          if (this.ws === ws) this.ws = null;
          if (!this.destroyed && this.opts.getSessionToken()) {
            this.reconnectTimer = setTimeout(() => this.connectEvents(), 3500);
          }
        });
      } catch {}
    }

    disconnectEvents() {
      if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
      if (this.ws) {
        try { this.ws.close(); } catch {}
        this.ws = null;
      }
      stopRinging();
    }

    _handleEvent(msg) {
      if (!msg || !msg.t) return;
      if (msg.t === 'presence:snapshot' && Array.isArray(msg.onlineIds)) {
        this.onlineIds = new Set(msg.onlineIds);
        this.renderContacts();
      } else if (msg.t === 'presence:update' && msg.userId) {
        if (msg.online) this.onlineIds.add(msg.userId);
        else this.onlineIds.delete(msg.userId);
        this.renderContacts();
      } else if (msg.t === 'peers:changed') {
        this.refreshPeers();
      } else if (msg.t === 'dm:new') {
        this.opts.onDmEvent?.();
      } else if (msg.t === 'room:invite' || msg.t === 'room:deleted') {
        this.refreshRooms();
        if (msg.t === 'room:invite') {
          this.opts.onToast(`${msg.fromName || 'A teammate'} invited you to "${msg.name}".`, 'ok');
        }
      } else if (msg.t === 'call:ring' && msg.call) {
        this._showIncomingCall(msg.call, msg.keyEnvelope || null);
      } else if (msg.t === 'call:cancel' && this.incomingCall?.id === msg.callId) {
        this._hideIncoming();
      } else if (msg.t === 'call:accepted' && this.outgoingCall?.id === msg.callId) {
        stopRinging();
        $('calling-overlay')?.classList.add('hidden');
        this.outgoingCall = null;
        this.opts.onToast(`${msg.byName || 'Teammate'} joined the call.`, 'ok');
      } else if (msg.t === 'call:declined' && this.outgoingCall?.id === msg.callId) {
        stopRinging();
        $('calling-overlay')?.classList.add('hidden');
        this.outgoingCall = null;
        this.opts.onToast(`${msg.byName || 'Teammate'} declined the call.`, 'err');
      } else if (msg.t === 'call:missed' && this.outgoingCall?.id === msg.callId) {
        stopRinging();
        $('calling-overlay')?.classList.add('hidden');
        this.outgoingCall = null;
        this.opts.onToast('No answer.', 'err');
      }
    }

    async refresh() {
      if (!this.opts.getSessionToken()) return;
      await Promise.all([this.refreshPeers(), this.refreshRooms()]);
    }

    async refreshPeers() {
      const tok = this.opts.getSessionToken();
      if (!tok) return;
      const res = await this.opts.api('/api/messages/peers', { method: 'GET', authorization: `Bearer ${tok}` });
      if (res.ok && Array.isArray(res.data?.peers)) {
        this.peers = res.data.peers;
        for (const p of this.peers) {
          if (p.online) this.onlineIds.add(p.id);
        }
        this.renderContacts();
      }
    }

    async refreshRooms() {
      const tok = this.opts.getSessionToken();
      if (!tok) return;
      const res = await this.opts.api('/api/rooms', { method: 'GET', authorization: `Bearer ${tok}` });
      if (res.ok && Array.isArray(res.data?.rooms)) {
        this.rooms = res.data.rooms;
        this.renderGroups();
      }
    }

    renderContacts() {
      const box = $('contacts-list');
      if (!box) return;
      box.innerHTML = '';
      if (!this.peers.length) {
        const e = document.createElement('div');
        e.className = 'chat-empty';
        e.textContent = this.opts.getUser()?.role === 'admin'
          ? 'No teammates yet. Click "Users" above to create accounts.'
          : 'No other users registered yet.';
        box.appendChild(e);
        return;
      }
      for (const peer of this.peers) {
        const online = this.onlineIds.has(peer.id) || Boolean(peer.online);
        const row = document.createElement('div');
        row.className = 'hub-row';

        const info = document.createElement('div');
        info.className = 'hub-row-info';
        const dot = document.createElement('span');
        dot.className = `presence-dot${online ? ' online' : ''}`;
        const txt = document.createElement('div');
        txt.style.minWidth = '0';
        const nm = document.createElement('div');
        nm.className = 'hub-row-name';
        nm.textContent = peer.displayName;
        const sub = document.createElement('div');
        sub.className = 'hub-row-sub';
        sub.textContent = `@${peer.username}${online ? ' · online' : ''}${peer.pubKeyJwk ? '' : ' · no E2EE key yet'}`;
        txt.append(nm, sub);
        info.append(dot, txt);

        const acts = document.createElement('div');
        acts.className = 'hub-row-actions';
        const audioBtn = document.createElement('button');
        audioBtn.type = 'button';
        audioBtn.className = 'call-ico-btn voice';
        audioBtn.title = `Voice call ${peer.displayName}`;
        audioBtn.setAttribute('aria-label', `Voice call ${peer.displayName}`);
        audioBtn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1.02l-2.2 2.2z"/></svg>';
        audioBtn.addEventListener('click', () => this.startDirectCall(peer, false));

        const videoBtn = document.createElement('button');
        videoBtn.type = 'button';
        videoBtn.className = 'call-ico-btn video';
        videoBtn.title = `Video call ${peer.displayName}`;
        videoBtn.setAttribute('aria-label', `Video call ${peer.displayName}`);
        videoBtn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="3"/><path d="M17.5 10.2 21.3 7.6a1 1 0 0 1 1.55.83v7.14a1 1 0 0 1-1.55.83l-3.8-2.6a1 1 0 0 1 0-1.66v-1.94z"/></svg>';
        videoBtn.addEventListener('click', () => this.startDirectCall(peer, true));

        acts.append(audioBtn, videoBtn);
        row.append(info, acts);
        box.appendChild(row);
      }
    }

    renderGroups() {
      const box = $('groups-list');
      if (!box) return;
      box.innerHTML = '';
      if (!this.rooms.length) {
        const e = document.createElement('div');
        e.className = 'chat-empty';
        e.textContent = 'No group rooms yet. Click "+ New Group" to create one.';
        box.appendChild(e);
        return;
      }
      const me = this.opts.getUser();
      for (const room of this.rooms) {
        const row = document.createElement('div');
        row.className = 'hub-row';

        const info = document.createElement('div');
        info.className = 'hub-row-info';
        const txt = document.createElement('div');
        txt.style.minWidth = '0';
        const nm = document.createElement('div');
        nm.className = 'hub-row-name';
        nm.textContent = room.name;
        const sub = document.createElement('div');
        sub.className = 'hub-row-sub';
        const modeLabel = (room.activeTransportMode || room.transportMode || 'auto').toUpperCase();
        sub.textContent = `${room.members.length} members · ${room.activeEngine === 'turn' ? 'TURN' : 'LiveKit'} · ${modeLabel}`;
        txt.append(nm, sub);
        info.append(txt);

        const acts = document.createElement('div');
        acts.className = 'hub-row-actions';
        const joinBtn = document.createElement('button');
        joinBtn.type = 'button';
        joinBtn.className = 'btn btn-primary btn-xs-icon';
        joinBtn.textContent = 'Join';
        joinBtn.addEventListener('click', () => this.joinGroupRoom(room));
        acts.appendChild(joinBtn);

        if (room.createdBy === me?.id || me?.role === 'admin') {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'link-btn danger-link';
          delBtn.textContent = '×';
          delBtn.title = 'Delete group';
          delBtn.addEventListener('click', async () => {
            await this.opts.api(`/api/rooms/${encodeURIComponent(room.id)}`, {
              method: 'DELETE',
              authorization: `Bearer ${this.opts.getSessionToken()}`,
            });
            await this.refreshRooms();
          });
          acts.appendChild(delBtn);
        }

        row.append(info, acts);
        box.appendChild(row);
      }
    }

    async _wrapForPeer(peer, rawKey) {
      const kp = this.opts.getKeyPair();
      if (!kp || !peer?.pubKeyJwk) return null;
      return E2EE().wrapRoomKey(kp.privateKey, kp.publicJwk, peer.pubKeyJwk, rawKey);
    }

    async startDirectCall(peer, video = true) {
      if (!peer.pubKeyJwk) {
        return this.opts.onToast(`${peer.displayName} must sign in once before receiving auto-encrypted calls.`, 'err');
      }
      const room = `call-${Math.random().toString(36).slice(2, 10)}`;
      const engine = this.opts.getDefaultEngine();
      const transportMode = this.opts.getTransportMode?.() || 'auto';
      const rawKey = E2EE().generatePassphrase();
      let keyEnvelope;
      try {
        keyEnvelope = await this._wrapForPeer(peer, rawKey);
      } catch {
        return this.opts.onToast('Failed to encrypt call key.', 'err');
      }

      const res = await this.opts.api('/api/calls/ring', {
        method: 'POST',
        authorization: `Bearer ${this.opts.getSessionToken()}`,
        body: { calleeId: peer.id, room, roomName: peer.displayName, engine, transportMode, video, keyEnvelope },
      });
      if (!res.ok) return this.opts.onToast(res.data?.error || 'Could not place call.', 'err');

      this.outgoingCall = res.data.call;
      if (!res.data.online) {
        this.opts.onToast(`${peer.displayName} is offline right now.`, 'err');
      } else {
        $('calling-avatar').textContent = (peer.displayName || '?').charAt(0).toUpperCase();
        $('calling-target').textContent = `Calling ${peer.displayName}…`;
        $('calling-sub').textContent = `Ringing (${engine === 'turn' ? 'TURN' : 'LiveKit'} · ${transportMode.toUpperCase()} · automatic E2EE)`;
        $('calling-overlay')?.classList.remove('hidden');
        startRinging();
      }
      // Join the call room right away so audio/video is warm when callee picks up!
      await this.opts.onJoinRoom({ room, engine, transportMode, e2eeKey: rawKey, video });
    }

    async cancelOutgoing() {
      stopRinging();
      $('calling-overlay')?.classList.add('hidden');
      const c = this.outgoingCall;
      this.outgoingCall = null;
      if (c?.id) {
        await this.opts.api('/api/calls/cancel', {
          method: 'POST',
          authorization: `Bearer ${this.opts.getSessionToken()}`,
          body: { callId: c.id },
        });
      }
    }

    _showIncomingCall(call, keyEnvelope) {
      this.incomingCall = call;
      this.incomingKeyEnvelope = keyEnvelope;
      const isVideo = Boolean(call.video);
      const modeTag = (call.transportMode || 'auto').toUpperCase();
      const engTag = call.engine === 'turn' ? 'TURN' : 'LiveKit';
      $('ring-avatar').textContent = (call.callerName || '?').charAt(0).toUpperCase();
      $('ring-caller').textContent = `${call.callerName}`;
      const badge = $('ring-kind-badge');
      if (badge) badge.textContent = isVideo ? 'Video Call' : 'Voice Call';
      $('ring-sub').textContent = call.isGroupInvite
        ? `Group invite · ${engTag} · ${modeTag}`
        : `${engTag} · ${modeTag} · E2EE`;

      // Match Element/Matrix UX: show ONLY the matching call answer button (mic/cam still toggleable inside!)
      const audioBtn = $('ring-accept-audio-btn');
      const videoBtn = $('ring-accept-video-btn');
      if (audioBtn) {
        audioBtn.classList.toggle('hidden', isVideo);
        audioBtn.textContent = 'Answer Voice';
      }
      if (videoBtn) {
        videoBtn.classList.toggle('hidden', !isVideo);
        videoBtn.textContent = 'Answer Video';
      }
      $('ring-overlay')?.classList.remove('hidden');
      startRinging();
      this.opts.onNotify?.(isVideo ? 'Incoming video call' : 'Incoming voice call', `${call.callerName} is calling…`);
    }

    _hideIncoming() {
      stopRinging();
      $('ring-overlay')?.classList.add('hidden');
      this.incomingCall = null;
      this.incomingKeyEnvelope = null;
    }

    async declineIncoming() {
      const c = this.incomingCall;
      this._hideIncoming();
      if (c?.id) {
        await this.opts.api('/api/calls/decline', {
          method: 'POST',
          authorization: `Bearer ${this.opts.getSessionToken()}`,
          body: { callId: c.id },
        });
      }
    }

    async acceptIncoming(video) {
      const c = this.incomingCall;
      const env = this.incomingKeyEnvelope;
      this._hideIncoming();
      if (!c) return;

      let roomKey = '';
      if (env && this.opts.getKeyPair()) {
        try {
          roomKey = await E2EE().unwrapRoomKey(this.opts.getKeyPair().privateKey, env);
        } catch {
          return this.opts.onToast('Could not decrypt call key. Ask caller to sign in again.', 'err');
        }
      }
      if (!roomKey) {
        return this.opts.onToast('Missing encrypted call key envelope.', 'err');
      }

      await this.opts.api('/api/calls/answer', {
        method: 'POST',
        authorization: `Bearer ${this.opts.getSessionToken()}`,
        body: { callId: c.id },
      });

      await this.opts.onJoinRoom({
        room: c.room,
        engine: c.engine,
        transportMode: c.transportMode || 'auto',
        e2eeKey: roomKey,
        video,
      });
    }

    async openCreateGroupModal() {
      await this.refreshPeers();
      const box = $('group-members-list');
      box.innerHTML = '';
      if (!this.peers.length) {
        box.innerHTML = '<div class="chat-empty">No other registered users yet.</div>';
      } else {
        for (const p of this.peers) {
          const lbl = document.createElement('label');
          lbl.className = 'member-check-row';
          const chk = document.createElement('input');
          chk.type = 'checkbox';
          chk.value = p.id;
          chk.disabled = !p.pubKeyJwk;
          const span = document.createElement('span');
          span.textContent = `${p.displayName} (@${p.username})${p.pubKeyJwk ? '' : ' — sign in once first'}`;
          lbl.append(chk, span);
          box.appendChild(lbl);
        }
      }
      $('group-name-input').value = '';
      this.opts.openModal('group-modal');
    }

    async createGroupFromForm() {
      const name = $('group-name-input').value.trim();
      if (!name) return;
      const checked = Array.from(document.querySelectorAll('#group-members-list input:checked')).map((el) => el.value);
      const rawKey = E2EE().generatePassphrase();
      const kp = this.opts.getKeyPair();
      const me = this.opts.getUser();
      if (!kp || !me) return this.opts.onToast('Encryption identity not ready yet.', 'err');

      const keyEnvelopes = {};
      keyEnvelopes[me.id] = await E2EE().wrapRoomKey(kp.privateKey, kp.publicJwk, kp.publicJwk, rawKey);
      for (const uid of checked) {
        const peer = this.peers.find((x) => x.id === uid);
        if (peer?.pubKeyJwk) {
          keyEnvelopes[uid] = await this._wrapForPeer(peer, rawKey);
        }
      }

      const res = await this.opts.api('/api/rooms', {
        method: 'POST',
        authorization: `Bearer ${this.opts.getSessionToken()}`,
        body: {
          name,
          kind: 'group',
          engine: this.opts.getDefaultEngine(),
          transportMode: this.opts.getTransportMode?.() || 'auto',
          members: [me.id, ...checked],
          keyEnvelopes,
        },
      });
      if (!res.ok) return this.opts.onToast(res.data?.error || 'Could not create group.', 'err');
      this.opts.closeModal('group-modal');
      this.opts.onToast(`Group "${name}" created.`, 'ok');
      await this.refreshRooms();
    }

    async joinGroupRoom(room) {
      const kp = this.opts.getKeyPair();
      if (!kp) return this.opts.onToast('Encryption identity not ready.', 'err');
      let roomKey = '';
      if (room.keyEnvelope) {
        try {
          roomKey = await E2EE().unwrapRoomKey(kp.privateKey, room.keyEnvelope);
        } catch {
          return this.opts.onToast('Failed to unwrap group E2EE key (new device?). Ask creator to re-invite you.', 'err');
        }
      } else {
        return this.opts.onToast('No encrypted key envelope found for this group.', 'err');
      }
      // Refresh live room occupancy: if someone is already inside, auto-sync to them;
      // if the room is empty, let this initiator start it with their current settings.
      let target = room;
      try {
        await this.refreshRooms();
        const fresh = this.rooms.find((r) => r.id === room.id);
        if (fresh) target = fresh;
      } catch {}
      const hasPeers = Number(target.onlineCount || 0) > 0;
      const engine = hasPeers
        ? (target.activeEngine || target.engine)
        : this.opts.getDefaultEngine();
      const transportMode = hasPeers
        ? (target.activeTransportMode || target.transportMode || 'auto')
        : (this.opts.getTransportMode?.() || 'auto');
      await this.opts.onJoinRoom({
        room: target.id,
        engine,
        transportMode,
        e2eeKey: roomKey,
        video: true,
      });
    }

    async openAddPeopleModal() {
      const active = this.opts.getActiveRoom();
      if (!active?.inRoom) return;
      await this.refreshPeers();
      const box = $('add-people-list');
      box.innerHTML = '';
      if (!this.peers.length) {
        box.innerHTML = '<div class="chat-empty">No teammates registered.</div>';
      } else {
        for (const peer of this.peers) {
          const online = this.onlineIds.has(peer.id) || Boolean(peer.online);
          const row = document.createElement('div');
          row.className = 'hub-row';
          const info = document.createElement('div');
          info.className = 'hub-row-info';
          const dot = document.createElement('span');
          dot.className = `presence-dot${online ? ' online' : ''}`;
          const nm = document.createElement('span');
          nm.className = 'hub-row-name';
          nm.textContent = `${peer.displayName} (@${peer.username})`;
          info.append(dot, nm);

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn btn-primary btn-xs-icon';
          btn.textContent = 'Ring';
          btn.disabled = !peer.pubKeyJwk;
          btn.addEventListener('click', async () => {
            const env = await this._wrapForPeer(peer, active.e2eeKey);
            const r = await this.opts.api('/api/calls/ring', {
              method: 'POST',
              authorization: `Bearer ${this.opts.getSessionToken()}`,
              body: {
                calleeId: peer.id,
                room: active.room,
                roomName: active.room,
                engine: active.engine,
                transportMode: active.transportMode || 'auto',
                video: true,
                isGroupInvite: true,
                keyEnvelope: env,
              },
            });
            if (!r.ok) return this.opts.onToast(r.data?.error || 'Invite failed.', 'err');
            this.opts.onToast(`Ringing ${peer.displayName}…`, 'ok');
            this.opts.closeModal('add-people-modal');
          });
          row.append(info, btn);
          box.appendChild(row);
        }
      }
      this.opts.openModal('add-people-modal');
    }

    // ==================== GRAPHICAL ADMIN USER MANAGEMENT ====================
    async openAdminModal() {
      this.opts.openModal('admin-modal');
      await this.loadAdminUsers();
    }

    async loadAdminUsers() {
      const res = await this.opts.api('/api/admin/users', {
        method: 'GET',
        authorization: `Bearer ${this.opts.getSessionToken()}`,
      });
      if (!res.ok) return this.opts.onToast(res.data?.error || 'Failed to load users.', 'err');
      $('admin-pairing-code').textContent = res.data.pairingCode || '-----';
      const tbody = $('admin-users-tbody');
      tbody.innerHTML = '';
      const me = this.opts.getUser();
      for (const u of res.data.users || []) {
        const tr = document.createElement('tr');
        const tdUser = document.createElement('td');
        tdUser.innerHTML = '';
        const strong = document.createElement('strong');
        strong.textContent = u.displayName;
        const small = document.createElement('div');
        small.className = 'hub-row-sub';
        small.textContent = `@${u.username}`;
        tdUser.append(strong, small);

        const tdRole = document.createElement('td');
        const pill = document.createElement('span');
        pill.className = `role-pill ${u.role}`;
        pill.textContent = u.role;
        tdRole.appendChild(pill);

        const tdStatus = document.createElement('td');
        const st = document.createElement('span');
        st.className = 'hub-row-sub';
        st.textContent = u.online ? '🟢 Online' : 'Offline';
        tdStatus.appendChild(st);

        const tdAct = document.createElement('td');
        tdAct.style.display = 'flex';
        tdAct.style.gap = '6px';
        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'link-btn';
        resetBtn.textContent = 'Reset PW';
        resetBtn.addEventListener('click', async () => {
          const np = await global.SezarPrompt({
            title: 'Reset Password',
            message: `Set a new password for @${u.username} (min. 8 characters).`,
            placeholder: 'New password',
            inputType: 'password',
            minLength: 8,
            okText: 'Reset Password',
          });
          if (!np || np.length < 8) return;
          const r = await this.opts.api(`/api/admin/users/${encodeURIComponent(u.id)}/reset-password`, {
            method: 'POST',
            authorization: `Bearer ${this.opts.getSessionToken()}`,
            body: { newPassword: np },
          });
          this.opts.onToast(r.ok ? `Password reset for @${u.username}.` : (r.data?.error || 'Failed.'), r.ok ? 'ok' : 'err');
        });
        tdAct.appendChild(resetBtn);

        if (u.id !== me?.id) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'link-btn danger-link';
          delBtn.textContent = 'Delete';
          delBtn.addEventListener('click', async () => {
            const ok = await global.SezarConfirm({
              title: 'Delete User',
              message: `Delete account @${u.username}?`,
              okText: 'Delete',
              danger: true,
            });
            if (!ok) return;
            const r = await this.opts.api(`/api/admin/users/${encodeURIComponent(u.id)}`, {
              method: 'DELETE',
              authorization: `Bearer ${this.opts.getSessionToken()}`,
            });
            if (r.ok) {
              this.opts.onToast(`Deleted @${u.username}.`, 'ok');
              await this.loadAdminUsers();
              await this.refreshPeers();
            } else {
              this.opts.onToast(r.data?.error || 'Delete failed.', 'err');
            }
          });
          tdAct.appendChild(delBtn);
        }

        tr.append(tdUser, tdRole, tdStatus, tdAct);
        tbody.appendChild(tr);
      }
    }

    async createUserFromAdminForm() {
      const username = $('adm-username').value.trim();
      const displayName = $('adm-display-name').value.trim();
      const password = $('adm-password').value;
      const role = $('adm-role').value;
      const res = await this.opts.api('/api/admin/users', {
        method: 'POST',
        authorization: `Bearer ${this.opts.getSessionToken()}`,
        body: { username, displayName, password, role },
      });
      if (!res.ok) return this.opts.onToast(res.data?.error || 'Could not create user.', 'err');
      $('adm-username').value = '';
      $('adm-display-name').value = '';
      $('adm-password').value = '';
      this.opts.onToast(`Created @${res.data.user.username}.`, 'ok');
      await this.loadAdminUsers();
      await this.refreshPeers();
    }

    async rotateSetupCode() {
      const res = await this.opts.api('/api/admin/pairing/rotate', {
        method: 'POST',
        authorization: `Bearer ${this.opts.getSessionToken()}`,
      });
      if (res.ok) {
        $('admin-pairing-code').textContent = res.data.pairingCode;
        this.opts.onToast('Setup verification code rotated.', 'ok');
      }
    }

    destroy() {
      this.destroyed = true;
      this.disconnectEvents();
    }
  }

  global.SezarHub = SezarHub;
})(window);
