/* SezarMeet v4.0 Shared Hub: AvatarManager, 3-Section Lobby (Direct Call, Group Call, Webinar Rooms),
 * Presence WS, Auto-Synced Ringing, Zero-Knowledge Open-Room Key Exchange, Creator-Only RBAC & Admin Panel.
 */
(function (global) {
  'use strict';

  const E2EE = () => global.WebinarE2EE;
  const $ = (id) => document.getElementById(id);

  const SVG_PHONE =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1.02l-2.2 2.2z"/></svg>';
  const SVG_VIDEO =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<rect x="2" y="6" width="14" height="12" rx="3"/>' +
    '<path d="M17.5 10.2 21.3 7.6a1 1 0 0 1 1.55.83v7.14a1 1 0 0 1-1.55.83l-3.8-2.6a1 1 0 0 1 0-1.66v-1.94z"/></svg>';
  const SVG_EDIT =
    '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>';
  const SVG_COPY =
    '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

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

  // ==================== SHARED AVATAR CACHE (AUTH-SAFE BLOB URLS) ====================
  class AvatarManager {
    constructor() {
      this.fetcher = null;
      this.cache = new Map(); // `${uid}:${updatedAt}` -> blobUrl | null
      this.pending = new Map();
    }

    configure(fetcher) {
      this.fetcher = fetcher;
    }

    clear() {
      for (const url of this.cache.values()) {
        if (url && typeof url === 'string' && url.startsWith('blob:')) {
          try { URL.revokeObjectURL(url); } catch {}
        }
      }
      this.cache.clear();
      this.pending.clear();
    }

    async loadUrl(userId, updatedAt) {
      if (!userId || !updatedAt || !this.fetcher) return null;
      const key = `${userId}:${updatedAt}`;
      if (this.cache.has(key)) return this.cache.get(key);
      if (this.pending.has(key)) return this.pending.get(key);
      const p = Promise.resolve()
        .then(() => this.fetcher(userId, updatedAt))
        .then((url) => {
          // Revoke any older cached version for this userId
          for (const [k, oldUrl] of Array.from(this.cache.entries())) {
            if (k.startsWith(`${userId}:`) && k !== key) {
              if (oldUrl && oldUrl.startsWith('blob:')) {
                try { URL.revokeObjectURL(oldUrl); } catch {}
              }
              this.cache.delete(k);
            }
          }
          this.cache.set(key, url || null);
          this.pending.delete(key);
          return url || null;
        })
        .catch(() => {
          this.pending.delete(key);
          return null;
        });
      this.pending.set(key, p);
      return p;
    }

    createElement({ userId, displayName = '?', avatarUpdatedAt = 0, size = 'sm', online = false, ring = false }) {
      const wrap = document.createElement('span');
      const cls = ['avatar-wrap', `sz-${size}`];
      if (ring) {
        cls.push('avatar-ring', online ? 'online' : 'offline');
      }
      wrap.className = cls.join(' ');
      const fallback = document.createElement('span');
      fallback.className = 'avatar-fallback';
      fallback.textContent = (String(displayName || '?').trim().charAt(0) || '?').toUpperCase();
      wrap.appendChild(fallback);

      if (userId && avatarUpdatedAt > 0 && this.fetcher) {
        const key = `${userId}:${avatarUpdatedAt}`;
        const applyImg = (url) => {
          if (!url || !wrap.isConnected && !wrap.parentNode) {
            if (url) {
              const img = document.createElement('img');
              img.className = 'avatar-img';
              img.alt = '';
              img.src = url;
              wrap.innerHTML = '';
              wrap.appendChild(img);
            }
            return;
          }
          const img = document.createElement('img');
          img.className = 'avatar-img';
          img.alt = '';
          img.src = url;
          wrap.innerHTML = '';
          wrap.appendChild(img);
        };
        if (this.cache.has(key)) {
          const cached = this.cache.get(key);
          if (cached) applyImg(cached);
        } else {
          this.loadUrl(userId, avatarUpdatedAt).then((url) => {
            if (url) applyImg(url);
          });
        }
      }
      return wrap;
    }

    renderInto(container, opts) {
      if (!container) return;
      container.innerHTML = '';
      const el = this.createElement({ ...opts, ring: false });
      el.style.width = '100%';
      el.style.height = '100%';
      el.style.border = 'none';
      container.appendChild(el);
    }
  }

  const avatarManager = new AvatarManager();
  global.SezarAvatars = avatarManager;

  class SezarHub {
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
      this.editingGroupCall = null;
      this.editingWebinarRoom = null;
      this.keyWaiters = new Map(); // roomId -> { resolve, reject, timer }
      this.destroyed = false;

      if (typeof opts.fetchAvatar === 'function') {
        avatarManager.configure(opts.fetchAvatar);
      }
      this._bindUI();
    }

    _bindUI() {
      $('hub-refresh-btn')?.addEventListener('click', () => this.refresh());
      $('open-new-group-call-btn')?.addEventListener('click', () => this.openGroupCallModal(null));
      $('open-new-webinar-btn')?.addEventListener('click', () => this.openWebinarModal(null));
      $('open-admin-btn')?.addEventListener('click', () => this.openAdminModal());
      $('add-people-btn')?.addEventListener('click', () => this.openAddPeopleModal());

      $('group-call-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        this.saveGroupCallFromForm();
      });
      $('webinar-room-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        this.saveWebinarFromForm();
      });
      $('admin-create-user-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        this.createUserFromAdminForm();
      });
      $('admin-rotate-code-btn')?.addEventListener('click', () => this.rotateSetupCode());

      // Avatar upload menu
      const avBtn = $('my-avatar-btn');
      const avMenu = $('avatar-menu');
      const fileInp = $('avatar-file-input');
      if (avBtn && avMenu) {
        avBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const me = this.opts.getUser();
          $('avatar-remove-btn')?.classList.toggle('hidden', !me?.avatarUpdatedAt);
          avMenu.classList.toggle('hidden');
        });
        document.addEventListener('click', (e) => {
          if (!avMenu.classList.contains('hidden') && !avMenu.contains(e.target) && !avBtn.contains(e.target)) {
            avMenu.classList.add('hidden');
          }
        });
      }
      $('avatar-upload-btn')?.addEventListener('click', () => {
        avMenu?.classList.add('hidden');
        fileInp?.click();
      });
      $('avatar-remove-btn')?.addEventListener('click', async () => {
        avMenu?.classList.add('hidden');
        await this.removeMyAvatar();
      });
      fileInp?.addEventListener('change', async () => {
        const file = fileInp.files?.[0];
        fileInp.value = '';
        if (file) await this.uploadMyAvatar(file);
      });

      $('ring-decline-btn')?.addEventListener('click', () => this.declineIncoming());
      $('ring-accept-audio-btn')?.addEventListener('click', () => this.acceptIncoming(false));
      $('ring-accept-video-btn')?.addEventListener('click', () => this.acceptIncoming(true));
      $('calling-cancel-btn')?.addEventListener('click', () => this.cancelOutgoing());
    }

    renderMyAvatar() {
      const mount = $('my-avatar-mount');
      const me = this.opts.getUser();
      if (!mount || !me) return;
      avatarManager.renderInto(mount, {
        userId: me.id,
        displayName: me.displayName,
        avatarUpdatedAt: me.avatarUpdatedAt || 0,
        size: 'sm',
      });
    }

    async uploadMyAvatar(file) {
      if (!file) return;
      const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
      if (!allowed.includes(file.type)) {
        return this.opts.onToast('Use JPEG, PNG, WebP, or GIF image.', 'err');
      }
      if (file.size > 4 * 1024 * 1024) {
        return this.opts.onToast('Avatar must be 4 MB or smaller.', 'err');
      }
      if (typeof this.opts.uploadAvatar !== 'function') {
        return this.opts.onToast('Avatar upload is unavailable.', 'err');
      }
      const res = await this.opts.uploadAvatar(file);
      if (!res?.ok) return this.opts.onToast(res?.data?.error || 'Avatar upload failed.', 'err');
      const me = this.opts.getUser();
      if (me) me.avatarUpdatedAt = res.data.avatarUpdatedAt || Date.now();
      this.renderMyAvatar();
      this.opts.onToast('Profile photo updated.', 'ok');
    }

    async removeMyAvatar() {
      const res = await this.opts.api('/api/profile/avatar', {
        method: 'DELETE',
        authorization: `Bearer ${this.opts.getSessionToken()}`,
      });
      if (!res.ok) return this.opts.onToast(res.data?.error || 'Could not remove photo.', 'err');
      const me = this.opts.getUser();
      if (me) me.avatarUpdatedAt = 0;
      this.renderMyAvatar();
      this.opts.onToast('Profile photo removed.', 'ok');
    }

    getPeerAvatarUpdatedAt(userId) {
      const me = this.opts.getUser();
      if (me && me.id === userId) return me.avatarUpdatedAt || 0;
      const p = this.peers.find((x) => x.id === userId);
      return p?.avatarUpdatedAt || 0;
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

    async _handleEvent(msg) {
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
        this.refreshRooms();
      } else if (msg.t === 'dm:new') {
        this.opts.onDmEvent?.();
      } else if (msg.t === 'room:invite' || msg.t === 'room:deleted' || msg.t === 'room:updated' || msg.t === 'room:member_removed') {
        this.refreshRooms();
        if (msg.t === 'room:invite') {
          const label = msg.kind === 'group_call' ? 'group call' : 'webinar room';
          this.opts.onToast(`${msg.fromName || 'A teammate'} added you to ${label} "${msg.name}".`, 'ok');
        } else if (msg.t === 'room:member_removed') {
          this.opts.onToast(`You were removed from "${msg.name}".`);
        }
      } else if (msg.t === 'room:key_request' && msg.roomId && msg.requesterId && msg.requesterPubJwk) {
        await this._fulfillOpenRoomKeyRequest(msg);
      } else if (msg.t === 'room:key_share' && msg.roomId && msg.keyEnvelope) {
        const waiter = this.keyWaiters.get(msg.roomId);
        if (waiter) {
          clearTimeout(waiter.timer);
          this.keyWaiters.delete(msg.roomId);
          waiter.resolve(msg.keyEnvelope);
        }
        this.refreshRooms();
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

    async _fulfillOpenRoomKeyRequest(msg) {
      const kp = this.opts.getKeyPair();
      if (!kp) return;
      const room = this.rooms.find((r) => r.id === msg.roomId);
      if (!room?.keyEnvelope) return;
      try {
        const rawKey = await E2EE().unwrapRoomKey(kp.privateKey, room.keyEnvelope);
        const env = await E2EE().wrapRoomKey(kp.privateKey, kp.publicJwk, msg.requesterPubJwk, rawKey);
        await this.opts.api(`/api/rooms/${encodeURIComponent(msg.roomId)}/share-key`, {
          method: 'POST',
          authorization: `Bearer ${this.opts.getSessionToken()}`,
          body: { targetUserId: msg.requesterId, keyEnvelope: env },
        });
      } catch {}
    }

    async refresh() {
      if (!this.opts.getSessionToken()) return;
      this.renderMyAvatar();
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
        this.renderGroupCalls();
        this.renderWebinarRooms();
      }
    }

    // ==================== SECTION 1: CONTACTS / DIRECT CALL ====================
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
        row.dataset.peerId = peer.id;

        const info = document.createElement('div');
        info.className = 'hub-row-info';
        const avatar = avatarManager.createElement({
          userId: peer.id,
          displayName: peer.displayName,
          avatarUpdatedAt: peer.avatarUpdatedAt || 0,
          size: 'sm',
          online,
          ring: true,
        });
        const txt = document.createElement('div');
        txt.style.minWidth = '0';
        const nm = document.createElement('div');
        nm.className = 'hub-row-name';
        nm.textContent = peer.displayName;
        const sub = document.createElement('div');
        sub.className = 'hub-row-sub';
        sub.textContent = `@${peer.username}${online ? ' · online' : ''}${peer.pubKeyJwk ? '' : ' · no key'}`;
        txt.append(nm, sub);
        info.append(avatar, txt);

        const acts = document.createElement('div');
        acts.className = 'hub-row-actions';
        const audioBtn = document.createElement('button');
        audioBtn.type = 'button';
        audioBtn.className = 'call-ico-btn voice';
        audioBtn.title = `Voice call ${peer.displayName}`;
        audioBtn.setAttribute('aria-label', `Voice call ${peer.displayName}`);
        audioBtn.innerHTML = SVG_PHONE;
        audioBtn.addEventListener('click', () => this.startDirectCall(peer, false));

        const videoBtn = document.createElement('button');
        videoBtn.type = 'button';
        videoBtn.className = 'call-ico-btn video';
        videoBtn.title = `Video call ${peer.displayName}`;
        videoBtn.setAttribute('aria-label', `Video call ${peer.displayName}`);
        videoBtn.innerHTML = SVG_VIDEO;
        videoBtn.addEventListener('click', () => this.startDirectCall(peer, true));

        acts.append(audioBtn, videoBtn);
        row.append(info, acts);
        box.appendChild(row);
      }
    }

    // ==================== SECTION 2: GROUP CALL PROFILES ====================
    renderGroupCalls() {
      const box = $('group-calls-list');
      if (!box) return;
      box.innerHTML = '';
      const groups = this.rooms.filter((r) => r.kind === 'group_call');
      if (!groups.length) {
        const e = document.createElement('div');
        e.className = 'chat-empty';
        e.textContent = 'No group call profiles. Click "+ New" to save a calling list.';
        box.appendChild(e);
        return;
      }
      const me = this.opts.getUser();
      for (const grp of groups) {
        const row = document.createElement('div');
        row.className = 'hub-row';
        row.dataset.roomId = grp.id;

        const info = document.createElement('div');
        info.className = 'hub-row-info';

        const stack = document.createElement('div');
        stack.className = 'avatar-stack';
        for (const m of grp.members.slice(0, 3)) {
          stack.appendChild(avatarManager.createElement({
            userId: m.id,
            displayName: m.displayName,
            avatarUpdatedAt: m.avatarUpdatedAt || 0,
            size: 'xs',
            ring: false,
          }));
        }

        const txt = document.createElement('div');
        txt.style.minWidth = '0';
        const nm = document.createElement('div');
        nm.className = 'hub-row-name';
        nm.textContent = grp.name;
        const sub = document.createElement('div');
        sub.className = 'hub-row-sub';
        sub.textContent = `${grp.members.length} members`;
        txt.append(nm, sub);
        info.append(stack, txt);

        const acts = document.createElement('div');
        acts.className = 'hub-row-actions';

        const audioBtn = document.createElement('button');
        audioBtn.type = 'button';
        audioBtn.className = 'call-ico-btn voice';
        audioBtn.title = `Voice group call ${grp.name}`;
        audioBtn.innerHTML = SVG_PHONE;
        audioBtn.addEventListener('click', () => this.startGroupCall(grp, false));

        const videoBtn = document.createElement('button');
        videoBtn.type = 'button';
        videoBtn.className = 'call-ico-btn video';
        videoBtn.title = `Video group call ${grp.name}`;
        videoBtn.innerHTML = SVG_VIDEO;
        videoBtn.addEventListener('click', () => this.startGroupCall(grp, true));

        acts.append(audioBtn, videoBtn);

        // Creator-only Edit members/name RBAC
        if (grp.createdBy === me?.id) {
          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'icon-btn sm tiny-edit-btn';
          editBtn.title = 'Edit group call';
          editBtn.innerHTML = SVG_EDIT;
          editBtn.addEventListener('click', () => this.openGroupCallModal(grp));
          acts.appendChild(editBtn);
        }

        // Creator OR Admin may delete
        if (grp.createdBy === me?.id || me?.role === 'admin') {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'link-btn danger-link';
          delBtn.textContent = '×';
          delBtn.title = 'Delete group call';
          delBtn.addEventListener('click', () => this._confirmDeleteRoom(grp, 'group call profile'));
          acts.appendChild(delBtn);
        }

        row.append(info, acts);
        box.appendChild(row);
      }
    }

    // ==================== SECTION 3: GROUP WEBINAR ROOMS (JOINABLE) ====================
    renderWebinarRooms() {
      const box = $('webinar-rooms-list');
      if (!box) return;
      box.innerHTML = '';
      const webinars = this.rooms.filter((r) => r.kind === 'webinar' || r.kind === 'group');
      if (!webinars.length) {
        const e = document.createElement('div');
        e.className = 'chat-empty';
        e.textContent = 'No webinar rooms yet. Click "+ New" to create one.';
        box.appendChild(e);
        return;
      }
      const me = this.opts.getUser();
      for (const room of webinars) {
        const card = document.createElement('div');
        card.className = 'webinar-card';
        card.dataset.roomId = room.id;

        const top = document.createElement('div');
        top.className = 'webinar-card-top';
        const info = document.createElement('div');
        info.style.minWidth = '0';

        const titleRow = document.createElement('div');
        titleRow.className = 'webinar-title-row';
        const nm = document.createElement('div');
        nm.className = 'hub-row-name';
        nm.textContent = room.name;
        titleRow.appendChild(nm);
        if (room.visibility === 'members') {
          const priv = document.createElement('span');
          priv.className = 'room-chip';
          priv.textContent = 'Private';
          titleRow.appendChild(priv);
        }
        info.appendChild(titleRow);

        const engRaw = room.activeEngine || room.engine || 'livekit';
        const engLabel = engRaw === 'turn' ? 'TURN' : (engRaw === 'p2p' ? 'P2P' : 'LiveKit');
        const modeLabel = (room.activeTransportMode || room.transportMode || 'auto').toUpperCase();
        const count = Number(room.onlineCount || 0);
        const cap = Number(room.maxParticipants || 10);
        const sub = document.createElement('div');
        sub.className = 'hub-row-sub';
        sub.textContent = `${room.id} · ${engLabel} · ${modeLabel} · ${count}/${cap}`;
        info.appendChild(sub);

        if (room.description) {
          const desc = document.createElement('div');
          desc.className = 'webinar-desc';
          desc.textContent = room.description;
          info.appendChild(desc);
        }

        const topActs = document.createElement('div');
        topActs.className = 'hub-row-actions';
        if (count > 0) {
          const live = document.createElement('span');
          live.className = 'live-badge';
          live.textContent = `${count} live`;
          topActs.appendChild(live);
        }
        // Creator-only Edit RBAC
        if (room.createdBy === me?.id) {
          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'icon-btn sm tiny-edit-btn';
          editBtn.title = 'Edit room';
          editBtn.innerHTML = SVG_EDIT;
          editBtn.addEventListener('click', () => this.openWebinarModal(room));
          topActs.appendChild(editBtn);
        }
        if (room.createdBy === me?.id || me?.role === 'admin') {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'link-btn danger-link';
          delBtn.textContent = '×';
          delBtn.title = 'Delete room';
          delBtn.addEventListener('click', () => this._confirmDeleteRoom(room, 'webinar room'));
          topActs.appendChild(delBtn);
        }

        top.append(info, topActs);

        // Compact bottom row: Copy Invite + Join Webinar
        const footer = document.createElement('div');
        footer.className = 'webinar-card-footer';
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'btn btn-secondary btn-xs-icon';
        copyBtn.innerHTML = `${SVG_COPY}<span>Copy Invite</span>`;
        copyBtn.addEventListener('click', () => this.copyWebinarInvite(room));

        const joinBtn = document.createElement('button');
        joinBtn.type = 'button';
        joinBtn.className = 'btn btn-primary btn-xs-icon';
        joinBtn.textContent = 'Join Webinar';
        joinBtn.addEventListener('click', () => this.joinWebinarRoom(room));

        footer.append(copyBtn, joinBtn);
        card.append(top, footer);
        box.appendChild(card);
      }
    }

    async _confirmDeleteRoom(room, label) {
      const ok = await global.SezarConfirm({
        title: `Delete ${label}`,
        message: `Delete "${room.name}"?`,
        okText: 'Delete',
        danger: true,
      });
      if (!ok) return;
      const r = await this.opts.api(`/api/rooms/${encodeURIComponent(room.id)}`, {
        method: 'DELETE',
        authorization: `Bearer ${this.opts.getSessionToken()}`,
      });
      if (!r.ok) return this.opts.onToast(r.data?.error || 'Delete failed.', 'err');
      await this.refreshRooms();
    }

    async _wrapForPeer(peer, rawKey) {
      const kp = this.opts.getKeyPair();
      if (!kp || !peer?.pubKeyJwk) return null;
      return E2EE().wrapRoomKey(kp.privateKey, kp.publicJwk, peer.pubKeyJwk, rawKey);
    }

    async _unwrapRoomKey(room) {
      const kp = this.opts.getKeyPair();
      if (!kp) throw new Error('Encryption identity not ready yet.');
      if (room.keyEnvelope) {
        return E2EE().unwrapRoomKey(kp.privateKey, room.keyEnvelope);
      }
      // Open webinar room: request ECDH-wrapped key live from an online creator/member
      if (room.visibility === 'open') {
        const req = await this.opts.api(`/api/rooms/${encodeURIComponent(room.id)}/request-key`, {
          method: 'POST',
          authorization: `Bearer ${this.opts.getSessionToken()}`,
        });
        if (req.ok && req.data?.notified) {
          const env = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              this.keyWaiters.delete(room.id);
              reject(new Error('Key holder did not respond in time. Ask the host for an invite link.'));
            }, 6000);
            this.keyWaiters.set(room.id, { resolve, reject, timer });
          });
          return E2EE().unwrapRoomKey(kp.privateKey, env);
        }
        throw new Error('No online key holder available right now. Ask the host for a Copy Invite link.');
      }
      throw new Error('No encrypted key envelope found for this room.');
    }

    // ==================== 1:1 DIRECT CALL ====================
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
      const effEngine = res.data.call?.engine || engine;
      const engTag = effEngine === 'p2p' ? 'P2P 1:1' : (effEngine === 'turn' ? 'TURN' : 'LiveKit');
      if (!res.data.online) {
        this.opts.onToast(`${peer.displayName} is offline right now.`, 'err');
      } else {
        avatarManager.renderInto($('calling-avatar'), {
          userId: peer.id,
          displayName: peer.displayName,
          avatarUpdatedAt: peer.avatarUpdatedAt || 0,
          size: 'lg',
        });
        $('calling-target').textContent = `Calling ${peer.displayName}…`;
        $('calling-sub').textContent = `Ringing (${engTag} · ${transportMode.toUpperCase()} · E2EE)`;
        $('calling-overlay')?.classList.remove('hidden');
        startRinging();
      }
      await this.opts.onJoinRoom({ room, engine: effEngine, transportMode, e2eeKey: rawKey, video });
    }

    // ==================== SIMULTANEOUS GROUP CALL ====================
    async startGroupCall(group, video = true) {
      await this.refreshPeers();
      const me = this.opts.getUser();
      const targetIds = group.members.map((m) => m.id).filter((id) => id !== me?.id);
      if (!targetIds.length) {
        return this.opts.onToast('Add at least one teammate to this group call profile.', 'err');
      }
      const room = `gcall-${Math.random().toString(36).slice(2, 10)}`;
      const selectedEng = this.opts.getDefaultEngine();
      // P2P is strictly 1:1 only; fall back to livekit (or turn if <= 3 total)
      const engine = selectedEng === 'p2p'
        ? (this.opts.getConfig?.()?.engines?.livekit?.enabled !== false ? 'livekit' : 'turn')
        : selectedEng;
      const transportMode = this.opts.getTransportMode?.() || 'auto';
      const rawKey = E2EE().generatePassphrase();

      const keyEnvelopes = {};
      const validIds = [];
      for (const uid of targetIds) {
        const peer = this.peers.find((x) => x.id === uid);
        if (peer?.pubKeyJwk) {
          keyEnvelopes[uid] = await this._wrapForPeer(peer, rawKey);
          validIds.push(uid);
        }
      }
      if (!validIds.length) {
        return this.opts.onToast('Members must sign in once before receiving auto-encrypted calls.', 'err');
      }

      const res = await this.opts.api('/api/calls/ring-group', {
        method: 'POST',
        authorization: `Bearer ${this.opts.getSessionToken()}`,
        body: {
          room,
          groupName: group.name,
          calleeIds: validIds,
          engine,
          transportMode,
          video,
          keyEnvelopes,
        },
      });
      if (!res.ok) return this.opts.onToast(res.data?.error || 'Could not start group call.', 'err');

      const onlineCount = (res.data.calls || []).filter((c) => c.online).length;
      const effEngine = res.data.engine || engine;
      this.opts.onToast(
        onlineCount > 0
          ? `Ringing ${onlineCount} teammate${onlineCount === 1 ? '' : 's'} in "${group.name}"…`
          : `No members are online right now in "${group.name}".`,
        onlineCount > 0 ? 'ok' : 'err'
      );
      await this.opts.onJoinRoom({ room, engine: effEngine, transportMode, e2eeKey: rawKey, video });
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
      const engTag = call.engine === 'p2p' ? 'P2P 1:1' : (call.engine === 'turn' ? 'TURN' : 'LiveKit');
      avatarManager.renderInto($('ring-avatar'), {
        userId: call.callerId,
        displayName: call.callerName || '?',
        avatarUpdatedAt: call.callerAvatarUpdatedAt || this.getPeerAvatarUpdatedAt(call.callerId),
        size: 'lg',
      });
      $('ring-caller').textContent = call.isGroupCall ? `${call.groupName || call.roomName}` : `${call.callerName}`;
      const badge = $('ring-kind-badge');
      if (badge) badge.textContent = isVideo ? 'Video Call' : 'Voice Call';
      $('ring-sub').textContent = call.isGroupCall
        ? `Group call from ${call.callerName} · ${engTag} · ${modeTag}`
        : (call.isGroupInvite
          ? `Call invite · ${engTag} · ${modeTag}`
          : `${engTag} · ${modeTag} · E2EE`);

      const audioBtn = $('ring-accept-audio-btn');
      const videoBtn = $('ring-accept-video-btn');
      if (audioBtn) {
        audioBtn.classList.remove('hidden');
        audioBtn.classList.toggle('btn-secondary', isVideo);
        audioBtn.classList.toggle('btn-primary', !isVideo);
        audioBtn.textContent = isVideo ? 'Audio Only' : 'Answer Voice';
      }
      if (videoBtn) {
        videoBtn.classList.toggle('hidden', !isVideo);
        videoBtn.textContent = 'Accept Video';
      }
      $('ring-overlay')?.classList.remove('hidden');
      startRinging();
      this.opts.onNotify?.(
        call.isGroupCall ? `Group call: ${call.groupName || call.roomName}` : (isVideo ? 'Incoming video call' : 'Incoming voice call'),
        `${call.callerName} is calling…`
      );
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
      if (!roomKey) return this.opts.onToast('Missing encrypted call key envelope.', 'err');

      const ans = await this.opts.api('/api/calls/answer', {
        method: 'POST',
        authorization: `Bearer ${this.opts.getSessionToken()}`,
        body: { callId: c.id },
      });
      if (!ans.ok) return this.opts.onToast(ans.data?.error || 'Could not answer call.', 'err');

      const targetEngine = ans.data?.escalateTo || ans.data?.call?.engine || c.engine;
      const targetTransport = ans.data?.call?.transportMode || c.transportMode || 'auto';
      if (ans.data?.escalateTo) {
        this.opts.onToast(`Scaling call to ${targetEngine === 'livekit' ? 'LiveKit SFU' : 'TURN Mesh'}…`, 'ok');
      }

      await this.opts.onJoinRoom({
        room: c.room,
        engine: targetEngine,
        transportMode: targetTransport,
        e2eeKey: roomKey,
        video,
      });
    }

    // ==================== CREATE / EDIT GROUP CALL PROFILE ====================
    _renderMemberCheckboxes(containerId, existingIds = new Set()) {
      const box = $(containerId);
      if (!box) return;
      box.innerHTML = '';
      if (!this.peers.length) {
        box.innerHTML = '<div class="chat-empty">No other registered users yet.</div>';
        return;
      }
      for (const p of this.peers) {
        const lbl = document.createElement('label');
        lbl.className = 'member-check-row';
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.value = p.id;
        chk.checked = existingIds.has(p.id);
        chk.disabled = !p.pubKeyJwk && !existingIds.has(p.id);
        const av = avatarManager.createElement({
          userId: p.id,
          displayName: p.displayName,
          avatarUpdatedAt: p.avatarUpdatedAt || 0,
          size: 'xs',
          ring: false,
        });
        const span = document.createElement('span');
        span.textContent = `${p.displayName} (@${p.username})${p.pubKeyJwk ? '' : ' — sign in once'}`;
        lbl.append(chk, av, span);
        box.appendChild(lbl);
      }
    }

    async openGroupCallModal(existing = null) {
      this.editingGroupCall = existing;
      await this.refreshPeers();
      const existingIds = new Set((existing?.members || []).map((m) => m.id));
      $('group-call-modal-title').textContent = existing ? 'Edit Group Call Profile' : 'New Group Call Profile';
      $('gc-submit-btn').textContent = existing ? 'Save Changes' : 'Create Group Call';
      $('gc-name-input').value = existing?.name || '';
      this._renderMemberCheckboxes('gc-members-list', existingIds);
      this.opts.openModal('group-call-modal');
    }

    async saveGroupCallFromForm() {
      const name = $('gc-name-input').value.trim();
      if (!name) return;
      const checked = Array.from(document.querySelectorAll('#gc-members-list input:checked')).map((el) => el.value);
      const kp = this.opts.getKeyPair();
      const me = this.opts.getUser();
      if (!kp || !me) return this.opts.onToast('Encryption identity not ready yet.', 'err');

      if (!this.editingGroupCall) {
        const rawKey = E2EE().generatePassphrase();
        const keyEnvelopes = { [me.id]: await E2EE().wrapRoomKey(kp.privateKey, kp.publicJwk, kp.publicJwk, rawKey) };
        for (const uid of checked) {
          const peer = this.peers.find((x) => x.id === uid);
          if (peer?.pubKeyJwk) keyEnvelopes[uid] = await this._wrapForPeer(peer, rawKey);
        }
        const cfgEngine = this.opts.getDefaultEngine();
        const safeEngine = cfgEngine === 'turn' && checked.length + 1 <= 3 ? 'turn' : 'livekit';
        const res = await this.opts.api('/api/rooms', {
          method: 'POST',
          authorization: `Bearer ${this.opts.getSessionToken()}`,
          body: {
            name,
            kind: 'group_call',
            engine: safeEngine,
            transportMode: this.opts.getTransportMode?.() || 'auto',
            members: [me.id, ...checked],
            keyEnvelopes,
          },
        });
        if (!res.ok) return this.opts.onToast(res.data?.error || 'Could not create group call.', 'err');
        this.opts.closeModal('group-call-modal');
        this.opts.onToast(`Group call "${name}" saved.`, 'ok');
        await this.refreshRooms();
        return;
      }

      const grp = this.editingGroupCall;
      const upd = await this.opts.api(`/api/rooms/${encodeURIComponent(grp.id)}/update`, {
        method: 'POST',
        authorization: `Bearer ${this.opts.getSessionToken()}`,
        body: { name },
      });
      if (!upd.ok) return this.opts.onToast(upd.data?.error || 'Update failed.', 'err');
      await this._syncMemberEdits(grp, checked);
      this.opts.closeModal('group-call-modal');
      this.editingGroupCall = null;
      this.opts.onToast(`Updated "${name}".`, 'ok');
      await this.refreshRooms();
    }

    // ==================== CREATE / EDIT GROUP WEBINAR ROOM ====================
    async openWebinarModal(existing = null) {
      this.editingWebinarRoom = existing;
      await this.refreshPeers();
      const existingIds = new Set((existing?.members || []).map((m) => m.id));
      const cfg = this.opts.getConfig?.() || {};
      const maxCap = cfg.maxParticipants || 10;

      $('webinar-modal-title').textContent = existing ? 'Edit Webinar Room' : 'New Webinar Room';
      $('wr-submit-btn').textContent = existing ? 'Save Changes' : 'Create Webinar Room';
      $('wr-name-input').value = existing?.name || '';
      $('wr-id-input').value = existing?.id || '';
      $('wr-id-input').readOnly = Boolean(existing);
      $('wr-desc-input').value = existing?.description || '';
      $('wr-visibility-select').value = existing?.visibility || 'open';
      $('wr-max-input').max = String(maxCap);
      $('wr-max-input').value = String(existing?.maxParticipants || maxCap);
      $('wr-engine-select').value = existing?.engine || (cfg.defaultEngine === 'turn' ? 'turn' : 'livekit');
      $('wr-transport-select').value = existing?.transportMode || this.opts.getTransportMode?.() || 'auto';
      // Sync custom SezarSelect triggers after value update
      ['wr-visibility-select', 'wr-engine-select', 'wr-transport-select'].forEach((id) => {
        const el = $(id);
        if (el) el.dispatchEvent(new Event('change', { bubbles: false }));
      });
      this._renderMemberCheckboxes('wr-members-list', existingIds);
      this.opts.openModal('webinar-room-modal');
    }

    async saveWebinarFromForm() {
      const name = $('wr-name-input').value.trim();
      const id = $('wr-id-input').value.trim().toLowerCase();
      const description = $('wr-desc-input').value.trim();
      const visibility = $('wr-visibility-select').value;
      const engine = $('wr-engine-select').value;
      const transportMode = $('wr-transport-select').value;
      const maxParticipants = Number.parseInt($('wr-max-input').value || '10', 10) || 10;
      if (!name) return;

      const checked = Array.from(document.querySelectorAll('#wr-members-list input:checked')).map((el) => el.value);
      const kp = this.opts.getKeyPair();
      const me = this.opts.getUser();
      if (!kp || !me) return this.opts.onToast('Encryption identity not ready yet.', 'err');

      if (!this.editingWebinarRoom) {
        const rawKey = E2EE().generatePassphrase();
        const keyEnvelopes = { [me.id]: await E2EE().wrapRoomKey(kp.privateKey, kp.publicJwk, kp.publicJwk, rawKey) };
        const wrapTargets = new Set(checked);
        if (visibility === 'open') {
          for (const p of this.peers) {
            if (p.pubKeyJwk) wrapTargets.add(p.id);
          }
        }
        for (const uid of wrapTargets) {
          const peer = this.peers.find((x) => x.id === uid);
          if (peer?.pubKeyJwk) keyEnvelopes[uid] = await this._wrapForPeer(peer, rawKey);
        }
        const res = await this.opts.api('/api/rooms', {
          method: 'POST',
          authorization: `Bearer ${this.opts.getSessionToken()}`,
          body: {
            id: id || undefined,
            name,
            description,
            kind: 'webinar',
            visibility,
            engine,
            transportMode,
            maxParticipants,
            members: [me.id, ...checked],
            keyEnvelopes,
          },
        });
        if (!res.ok) return this.opts.onToast(res.data?.error || 'Could not create webinar room.', 'err');
        this.opts.closeModal('webinar-room-modal');
        this.opts.onToast(`Webinar room "${name}" created.`, 'ok');
        await this.refreshRooms();
        return;
      }

      const room = this.editingWebinarRoom;
      const upd = await this.opts.api(`/api/rooms/${encodeURIComponent(room.id)}/update`, {
        method: 'POST',
        authorization: `Bearer ${this.opts.getSessionToken()}`,
        body: { name, description, visibility, engine, transportMode, maxParticipants },
      });
      if (!upd.ok) return this.opts.onToast(upd.data?.error || 'Update failed.', 'err');
      await this._syncMemberEdits(room, checked);
      this.opts.closeModal('webinar-room-modal');
      this.editingWebinarRoom = null;
      this.opts.onToast(`Updated "${name}".`, 'ok');
      await this.refreshRooms();
    }

    async _syncMemberEdits(room, nextMemberIds) {
      const me = this.opts.getUser();
      const prevSet = new Set((room.members || []).map((m) => m.id));
      const nextSet = new Set(nextMemberIds.filter((id) => id && id !== me?.id));

      let roomKey = '';
      if (room.keyEnvelope && this.opts.getKeyPair()) {
        try { roomKey = await E2EE().unwrapRoomKey(this.opts.getKeyPair().privateKey, room.keyEnvelope); } catch {}
      }

      for (const uid of nextSet) {
        if (!prevSet.has(uid)) {
          const peer = this.peers.find((x) => x.id === uid);
          const env = roomKey && peer?.pubKeyJwk ? await this._wrapForPeer(peer, roomKey) : null;
          await this.opts.api(`/api/rooms/${encodeURIComponent(room.id)}/members`, {
            method: 'POST',
            authorization: `Bearer ${this.opts.getSessionToken()}`,
            body: { userId: uid, keyEnvelope: env },
          });
        }
      }
      for (const uid of prevSet) {
        if (uid !== me?.id && uid !== room.createdBy && !nextSet.has(uid)) {
          await this.opts.api(`/api/rooms/${encodeURIComponent(room.id)}/members/${encodeURIComponent(uid)}`, {
            method: 'DELETE',
            authorization: `Bearer ${this.opts.getSessionToken()}`,
          });
        }
      }
    }

    async copyWebinarInvite(room) {
      let roomKey = '';
      try {
        roomKey = await this._unwrapRoomKey(room);
      } catch (err) {
        return this.opts.onToast(err.message || 'Could not retrieve room key for invite.', 'err');
      }
      const link = E2EE().buildInviteLink(room.id, roomKey);
      const ok = await (this.opts.copyText ? this.opts.copyText(link) : navigator.clipboard.writeText(link).then(() => true, () => false));
      this.opts.onToast(ok ? `Invite link copied for "${room.name}".` : 'Copy failed.', ok ? 'ok' : 'err');
    }

    async joinWebinarRoom(room) {
      let roomKey = '';
      try {
        roomKey = await this._unwrapRoomKey(room);
      } catch (err) {
        return this.opts.onToast(err.message || 'Failed to unwrap room E2EE key.', 'err');
      }
      let target = room;
      try {
        await this.refreshRooms();
        const fresh = this.rooms.find((r) => r.id === room.id);
        if (fresh) target = fresh;
      } catch {}
      const hasPeers = Number(target.onlineCount || 0) > 0;
      const engine = hasPeers ? (target.activeEngine || target.engine) : (target.engine || this.opts.getDefaultEngine());
      const transportMode = hasPeers
        ? (target.activeTransportMode || target.transportMode || 'auto')
        : (target.transportMode || this.opts.getTransportMode?.() || 'auto');
      await this.opts.onJoinRoom({
        room: target.id,
        engine,
        transportMode,
        e2eeKey: roomKey,
        video: true,
      });
    }

    // ==================== IN-CALL INVITE (WORKS IN ALL 3 MODES) ====================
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
          info.appendChild(avatarManager.createElement({
            userId: peer.id,
            displayName: peer.displayName,
            avatarUpdatedAt: peer.avatarUpdatedAt || 0,
            size: 'xs',
            online,
            ring: true,
          }));
          const nm = document.createElement('span');
          nm.className = 'hub-row-name';
          nm.textContent = `${peer.displayName} (@${peer.username})`;
          info.appendChild(nm);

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
        const uWrap = document.createElement('div');
        uWrap.style.display = 'flex';
        uWrap.style.alignItems = 'center';
        uWrap.style.gap = '7px';
        uWrap.appendChild(avatarManager.createElement({
          userId: u.id,
          displayName: u.displayName,
          avatarUpdatedAt: u.avatarUpdatedAt || 0,
          size: 'xs',
          online: Boolean(u.online),
          ring: true,
        }));
        const uTxt = document.createElement('div');
        const strong = document.createElement('strong');
        strong.textContent = u.displayName;
        const small = document.createElement('div');
        small.className = 'hub-row-sub';
        small.textContent = `@${u.username}`;
        uTxt.append(strong, small);
        uWrap.appendChild(uTxt);
        tdUser.appendChild(uWrap);

        const tdRole = document.createElement('td');
        const pill = document.createElement('span');
        pill.className = `role-pill ${u.role}`;
        pill.textContent = u.role ? (u.role[0].toUpperCase() + u.role.slice(1)) : 'User';
        tdRole.appendChild(pill);

        const tdStatus = document.createElement('td');
        const st = document.createElement('span');
        st.className = 'hub-row-sub';
        st.textContent = u.online ? '● Online' : 'Offline';
        if (u.online) st.style.color = '#22c55e';
        tdStatus.appendChild(st);

        const tdAct = document.createElement('td');
        tdAct.style.display = 'flex';
        tdAct.style.gap = '6px';
        tdAct.style.flexWrap = 'wrap';
        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'btn btn-secondary btn-xs';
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
          if (!np) return;
          if (np.length < 8) {
            return this.opts.onToast('Password must be at least 8 characters.', 'err');
          }
          const r = await this.opts.api(`/api/admin/users/${encodeURIComponent(u.id)}/reset-password`, {
            method: 'POST',
            authorization: `Bearer ${this.opts.getSessionToken()}`,
            body: { newPassword: np },
          });
          if (r.ok && r.data?.sessionToken && typeof this.opts.setSessionToken === 'function') {
            // Keep admin signed in after resetting their own password
            this.opts.setSessionToken(r.data.sessionToken);
            this.connectEvents();
          }
          this.opts.onToast(
            r.ok ? `Password reset for @${u.username}.` : (r.data?.error || 'Password reset failed.'),
            r.ok ? 'ok' : 'err'
          );
        });
        tdAct.appendChild(resetBtn);

        if (u.id !== me?.id) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'btn btn-danger btn-xs';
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
      avatarManager.clear();
    }
  }

  global.SezarHub = SezarHub;
})(window);
