/* SezarMeet Shared Features Module — Synthesized Reaction SFX, Screen Quality/Shield Prefs & Rich E2EE Chat */
(function (global) {
  'use strict';

  const LS_SFX = 'sezar_sfx_enabled';
  const LS_QUALITY = 'sezar_screen_quality';
  const LS_SHIELD_ON = 'sezar_self_share_shield';
  const LS_SHIELD_MODE = 'sezar_self_share_mode'; // 'blur' | 'brand'
  const LS_SHIELD_OS = 'sezar_self_share_os_exclude';

  /* ==================== WEB AUDIO REACTION SFX (ZERO BLOAT, 100% OFFLINE) ==================== */
  const SezarSFX = {
    _ctx: null,
    isEnabled() {
      try {
        const v = localStorage.getItem(LS_SFX);
        return v === null ? true : v !== 'false';
      } catch { return true; }
    },
    setEnabled(on) {
      try { localStorage.setItem(LS_SFX, on ? 'true' : 'false'); } catch {}
    },
    _ensureCtx() {
      if (!this.isEnabled()) return null;
      try {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (!AudioCtx) return null;
        if (!this._ctx || this._ctx.state === 'closed') this._ctx = new AudioCtx();
        if (this._ctx.state === 'suspended') this._ctx.resume().catch(() => {});
        return this._ctx;
      } catch { return null; }
    },
    _tone(ctx, freq, start, dur, type = 'sine', vol = 0.08, endFreq = null) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);
      if (endFreq && endFreq > 0) {
        osc.frequency.exponentialRampToValueAtTime(endFreq, start + dur);
      }
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(vol, start + Math.min(0.014, dur * 0.2));
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    },
    _noiseBurst(ctx, start, dur, filterFreq = 1800, vol = 0.065) {
      const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.35));
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(filterFreq, start);
      bp.Q.setValueAtTime(1.4, start);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(vol, start);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      src.connect(bp);
      bp.connect(gain);
      gain.connect(ctx.destination);
      src.start(start);
      src.stop(start + dur + 0.02);
    },
    playReaction(emoji) {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      try {
        const t = ctx.currentTime + 0.01;
        switch (emoji) {
          case '👍': // Crisp warm ascending pop
            this._tone(ctx, 460, t, 0.09, 'sine', 0.085, 690);
            this._tone(ctx, 690, t + 0.055, 0.14, 'triangle', 0.065, 880);
            break;
          case '👏': // Soft rhythmic double clap
            this._noiseBurst(ctx, t, 0.075, 1650, 0.09);
            this._noiseBurst(ctx, t + 0.105, 0.075, 1850, 0.085);
            this._noiseBurst(ctx, t + 0.21, 0.095, 1550, 0.065);
            break;
          case '❤️': // Warm harmonic chime
            this._tone(ctx, 523.25, t, 0.24, 'sine', 0.075);
            this._tone(ctx, 659.25, t + 0.045, 0.28, 'sine', 0.07);
            this._tone(ctx, 783.99, t + 0.095, 0.34, 'triangle', 0.045);
            break;
          case '😂': // Playful rising chirp
            this._tone(ctx, 540, t, 0.07, 'triangle', 0.065, 760);
            this._tone(ctx, 660, t + 0.075, 0.07, 'triangle', 0.065, 920);
            this._tone(ctx, 780, t + 0.15, 0.09, 'sine', 0.06, 1080);
            break;
          case '🎉': // Bright celebratory arpeggio
            this._tone(ctx, 523.25, t, 0.16, 'triangle', 0.07);
            this._tone(ctx, 659.25, t + 0.06, 0.16, 'triangle', 0.07);
            this._tone(ctx, 783.99, t + 0.12, 0.18, 'triangle', 0.07);
            this._tone(ctx, 1046.5, t + 0.18, 0.28, 'sine', 0.08);
            this._noiseBurst(ctx, t + 0.16, 0.12, 3400, 0.035);
            break;
          case '🔥': // Warm spark whoosh
            this._noiseBurst(ctx, t, 0.18, 950, 0.06);
            this._tone(ctx, 330, t + 0.02, 0.15, 'sawtooth', 0.025, 620);
            this._tone(ctx, 660, t + 0.08, 0.16, 'sine', 0.05, 880);
            break;
          case '❓': // Inquisitive gentle interval
            this._tone(ctx, 440, t, 0.11, 'sine', 0.065, 480);
            this._tone(ctx, 587.33, t + 0.09, 0.16, 'sine', 0.065, 659.25);
            break;
          default: // Soft universal pluck
            this._tone(ctx, 580, t, 0.12, 'sine', 0.06, 720);
            break;
        }
      } catch {}
    },
    playChatPop(isSelf = false) {
      if (isSelf) return;
      const ctx = this._ensureCtx();
      if (!ctx) return;
      try {
        const t = ctx.currentTime + 0.005;
        this._tone(ctx, 620, t, 0.065, 'sine', 0.045, 760);
      } catch {}
    },
    playCallEnd() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      try {
        const t = ctx.currentTime + 0.01;
        this._tone(ctx, 480, t, 0.14, 'sine', 0.065, 390);
        this._tone(ctx, 360, t + 0.13, 0.22, 'sine', 0.06, 260);
      } catch {}
    },
  };

  /* ==================== SCREEN SHARE QUALITY & PRIVACY SHIELD PREFS ==================== */
  const SCREEN_PRESETS = {
    low:    { id: 'low',    label: 'Low',    short: '720p · 15fps',  width: 1280, height: 720,  frameRate: 15, maxBitrate: 800_000 },
    medium: { id: 'medium', label: 'Medium', short: '1080p · 30fps', width: 1920, height: 1080, frameRate: 30, maxBitrate: 2_000_000 },
    high:   { id: 'high',   label: 'High',   short: '1440p · 60fps', width: 2560, height: 1440, frameRate: 60, maxBitrate: 4_500_000 },
  };

  const SezarScreenPrefs = {
    PRESETS: SCREEN_PRESETS,
    getQuality() {
      try {
        const q = localStorage.getItem(LS_QUALITY) || 'medium';
        return SCREEN_PRESETS[q] ? q : 'medium';
      } catch { return 'medium'; }
    },
    setQuality(id) {
      const q = SCREEN_PRESETS[id] ? id : 'medium';
      try { localStorage.setItem(LS_QUALITY, q); } catch {}
      return SCREEN_PRESETS[q];
    },
    getPreset(id) {
      return SCREEN_PRESETS[id || this.getQuality()] || SCREEN_PRESETS.medium;
    },
    getShield() {
      try {
        const enabled = localStorage.getItem(LS_SHIELD_ON);
        const mode = localStorage.getItem(LS_SHIELD_MODE);
        const osExclude = localStorage.getItem(LS_SHIELD_OS);
        return {
          enabled: enabled === null ? true : enabled !== 'false',
          mode: mode === 'brand' ? 'brand' : 'blur',
          osExclude: osExclude === 'true',
        };
      } catch {
        return { enabled: true, mode: 'blur', osExclude: false };
      }
    },
    setShield(partial = {}) {
      const cur = this.getShield();
      const next = {
        enabled: typeof partial.enabled === 'boolean' ? partial.enabled : cur.enabled,
        mode: partial.mode === 'brand' || partial.mode === 'blur' ? partial.mode : cur.mode,
        osExclude: typeof partial.osExclude === 'boolean' ? partial.osExclude : cur.osExclude,
      };
      try {
        localStorage.setItem(LS_SHIELD_ON, next.enabled ? 'true' : 'false');
        localStorage.setItem(LS_SHIELD_MODE, next.mode);
        localStorage.setItem(LS_SHIELD_OS, next.osExclude ? 'true' : 'false');
      } catch {}
      return next;
    },
    async applyToRoom(room, qualityId) {
      const p = this.getPreset(qualityId);
      if (!room) return p;
      // Best-effort live update on active ScreenShare video track + RTCRtpSender
      try {
        const lp = room.localParticipant;
        const pubs = lp?.videoTrackPublications ? Array.from(lp.videoTrackPublications.values()) : [];
        const ssPub = pubs.find((pub) => pub.source === 'screen_share' || pub.source === global.LivekitClient?.Track?.Source?.ScreenShare);
        const mst = ssPub?.track?.mediaStreamTrack || room.localStreams?.screen;
        if (mst && typeof mst.applyConstraints === 'function') {
          await mst.applyConstraints({
            width: { ideal: p.width, max: p.width },
            height: { ideal: p.height, max: p.height },
            frameRate: { ideal: p.frameRate, max: p.frameRate },
          }).catch(() => {});
        }
        // Apply RTCRtpSender bitrate/fps cap on LiveKit publisher PC or TURN mesh PCs
        const pcs = [];
        if (room.engine?.pcManager?.publisher?.pc) pcs.push(room.engine.pcManager.publisher.pc);
        if (room.peers?.values) {
          for (const peer of room.peers.values()) { if (peer?.pc) pcs.push(peer.pc); }
        }
        for (const pc of pcs) {
          for (const sender of pc.getSenders?.() || []) {
            if (sender.track && mst && sender.track.id === mst.id) {
              const params = sender.getParameters();
              if (!params.encodings || !params.encodings.length) params.encodings = [{}];
              params.encodings[0].maxBitrate = p.maxBitrate;
              params.encodings[0].maxFramerate = p.frameRate;
              params.degradationPreference = p.id === 'low' ? 'maintain-resolution' : 'balanced';
              sender.setParameters(params).catch(() => {});
            }
          }
        }
      } catch {}
      return p;
    },
    buildQualityOptions(container, onPick) {
      if (!container) return;
      container.innerHTML = '';
      const cur = this.getQuality();
      ['low', 'medium', 'high'].forEach((id) => {
        const p = SCREEN_PRESETS[id];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `device-item${id === cur ? ' selected' : ''}`;
        btn.dataset.quality = id;
        const radio = document.createElement('span');
        radio.className = 'device-radio';
        const wrap = document.createElement('span');
        wrap.className = 'device-item-label';
        const strong = document.createElement('strong');
        strong.textContent = p.label;
        const sub = document.createElement('span');
        sub.className = 'device-sub';
        sub.textContent = ` · ${p.short}`;
        wrap.append(strong, sub);
        btn.append(radio, wrap);
        btn.addEventListener('click', () => onPick?.(id));
        container.appendChild(btn);
      });
    },
  };

  /* ==================== RICH ZERO-KNOWLEDGE E2EE CHAT CONTROLLER ==================== */
  const CHAT_QUICK_REACTIONS = ['👍', '❤️', '😂', '👏', '🎉', '🔥'];
  const CHAT_EMOJI_PICKER = [
    '😀', '😂', '😍', '😎', '🤔', '😅', '🙌', '👏',
    '👍', '👎', '❤️', '🔥', '🎉', '💯', '🚀', '⭐',
    '✅', '🙏', '👀', '🤝', '📌', '💡', '⚡', '❓',
  ];

  function uid() {
    if (global.crypto?.randomUUID) return `m_${crypto.randomUUID().slice(0, 10)}`;
    return `m_${Math.random().toString(36).slice(2, 12)}`;
  }

  function formatTime(ts) {
    return new Date(ts || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function isRtlText(str) {
    return /[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/.test(str || '');
  }

  function renderRichTextSafe(container, rawText) {
    const text = String(rawText || '');
    // Parse fenced ```code``` blocks first safely with textContent (zero innerHTML XSS risk!)
    const parts = text.split(/(```[\s\S]*?```)/g);
    for (const part of parts) {
      if (!part) continue;
      if (part.startsWith('```') && part.endsWith('```') && part.length >= 6) {
        const pre = document.createElement('pre');
        pre.className = 'chat-code-block';
        pre.dir = 'ltr';
        pre.textContent = part.slice(3, -3).replace(/^\w*\n/, '');
        container.appendChild(pre);
        continue;
      }
      // Inline `code` and safe https?:// links
      const tokens = part.split(/(`[^`\n]+`|https?:\/\/[^\s<>'"]+)/g);
      for (const tok of tokens) {
        if (!tok) continue;
        if (tok.startsWith('`') && tok.endsWith('`') && tok.length >= 3) {
          const code = document.createElement('code');
          code.className = 'chat-inline-code';
          code.dir = 'ltr';
          code.textContent = tok.slice(1, -1);
          container.appendChild(code);
        } else if (/^https?:\/\//i.test(tok)) {
          const a = document.createElement('a');
          a.className = 'chat-link';
          a.href = tok;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.dir = 'ltr';
          a.textContent = tok;
          container.appendChild(a);
        } else {
          container.appendChild(document.createTextNode(tok));
        }
      }
    }
  }

  class SezarChat {
    constructor(opts = {}) {
      this.onSend = opts.onSend || (() => {});
      this.getLocalId = opts.getLocalId || (() => 'self');
      this.getLocalName = opts.getLocalName || (() => 'You');
      this.onToast = opts.onToast || (() => {});
      this.onCopy = opts.onCopy || (async (t) => { try { await navigator.clipboard.writeText(t); } catch {} });
      this.messages = []; // { id, sender, senderId, text, ts, self, replyTo, reactions: Map<emoji, Set<id>>, edited, deleted }
      this.replyTarget = null;
      this.editingId = null;
      this.searchQuery = '';
      this.typingPeers = new Map(); // id -> { name, timer }
      this.lastTypingTx = 0;
      this.localTypingStopTimer = null;
      this._bound = false;
      this._bindUI();
    }

    _el(id) { return document.getElementById(id); }

    _bindUI() {
      if (this._bound) return;
      const form = this._el('chat-form');
      const input = this._el('chat-input');
      const list = this._el('chat-messages');
      if (!form || !input || !list || form.dataset.sezarChatBound === '1') return;
      form.dataset.sezarChatBound = '1';
      this._bound = true;

      // Multi-line Enter=send, Shift+Enter=newline + auto-resize
      const autoResize = () => {
        input.style.height = 'auto';
        input.style.height = `${Math.min(92, Math.max(32, input.scrollHeight))}px`;
      };
      input.addEventListener('input', () => {
        autoResize();
        this._emitTyping(input.value.trim().length > 0);
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true }));
        } else if (e.key === 'Escape') {
          this.cancelComposerMode();
          this._el('chat-emoji-popover')?.classList.add('hidden');
        }
      });

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        input.value = '';
        autoResize();
        this._emitTyping(false);
        this._el('chat-emoji-popover')?.classList.add('hidden');

        if (this.editingId) {
          const target = this.messages.find((m) => m.id === this.editingId);
          this.editingId = null;
          this._renderComposerBanner();
          if (target && target.self && !target.deleted && target.text !== text) {
            target.text = text.slice(0, 1500);
            target.edited = true;
            this.render();
            await this.onSend({ t: 'chat:edit', msgId: target.id, text: target.text }, true);
          }
          return;
        }

        const msg = {
          id: uid(),
          sender: this.getLocalName() || 'You',
          senderId: this.getLocalId(),
          text: text.slice(0, 1500),
          ts: Date.now(),
          self: true,
          replyTo: this.replyTarget ? { id: this.replyTarget.id, sender: this.replyTarget.sender, snippet: this.replyTarget.text.slice(0, 90) } : null,
          reactions: new Map(),
          edited: false,
          deleted: false,
        };
        this.replyTarget = null;
        this._renderComposerBanner();
        this.messages.push(msg);
        this.render(true);
        await this.onSend({ t: 'chat', id: msg.id, text: msg.text, ts: msg.ts, replyTo: msg.replyTo }, true);
      });

      // Cancel banner button
      this._el('chat-compose-cancel')?.addEventListener('click', () => this.cancelComposerMode());

      // Search toggle & input
      this._el('chat-search-toggle')?.addEventListener('click', () => {
        const bar = this._el('chat-search-bar');
        if (!bar) return;
        const hidden = bar.classList.toggle('hidden');
        if (hidden) {
          this.searchQuery = '';
          const inp = this._el('chat-search-input');
          if (inp) inp.value = '';
          this.render();
        } else {
          this._el('chat-search-input')?.focus();
        }
      });
      this._el('chat-search-input')?.addEventListener('input', (e) => {
        this.searchQuery = (e.target.value || '').trim().toLowerCase();
        this.render();
      });

      // Emoji picker popover
      const picker = this._el('chat-emoji-popover');
      if (picker && !picker.children.length) {
        CHAT_EMOJI_PICKER.forEach((em) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'chat-emoji-opt';
          b.textContent = em;
          b.addEventListener('click', () => {
            const start = input.selectionStart ?? input.value.length;
            const end = input.selectionEnd ?? input.value.length;
            input.value = input.value.slice(0, start) + em + input.value.slice(end);
            input.focus();
            input.setSelectionRange(start + em.length, start + em.length);
            autoResize();
            picker.classList.add('hidden');
          });
          picker.appendChild(b);
        });
      }
      this._el('chat-emoji-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        picker?.classList.toggle('hidden');
      });
      document.addEventListener('click', (e) => {
        if (!e.target.closest?.('.chat-emoji-wrap')) picker?.classList.add('hidden');
      });

      // Scroll-to-bottom button
      const jumpBtn = this._el('chat-scroll-btn');
      list.addEventListener('scroll', () => {
        const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 64;
        jumpBtn?.classList.toggle('hidden', atBottom);
      });
      jumpBtn?.addEventListener('click', () => {
        list.scrollTop = list.scrollHeight;
        jumpBtn.classList.add('hidden');
      });

      // Custom right-click context menu on chat messages
      global.SezarUI?.registerContextMenu?.((target) => {
        const msgEl = target.closest?.('#chat-messages .chat-msg');
        if (!msgEl) return null;
        const msg = this.messages.find((x) => x.id === msgEl.dataset.msgId);
        if (!msg || msg.deleted) return null;
        const items = [
          {
            type: 'react-row',
            emojis: CHAT_QUICK_REACTIONS.slice(0, 5),
            onPick: (em) => this.toggleReaction(msg.id, em),
          },
          { type: 'sep' },
          { label: 'Reply', icon: 'reply', onClick: () => this.startReply(msg) },
          {
            label: 'Copy message', icon: 'copy', shortcut: 'Ctrl+C',
            onClick: async () => { await this.onCopy(msg.text); this.onToast('Copied message.', 'ok'); },
          },
        ];
        if (msg.self) {
          items.push({ type: 'sep' });
          items.push({ label: 'Edit', icon: 'edit', onClick: () => this.startEdit(msg) });
          items.push({ label: 'Delete', icon: 'trash', danger: true, onClick: () => this.deleteOwn(msg.id) });
        }
        return items;
      }, 30);
    }

    _emitTyping(active) {
      const now = Date.now();
      clearTimeout(this.localTypingStopTimer);
      if (active) {
        if (now - this.lastTypingTx > 1800) {
          this.lastTypingTx = now;
          this.onSend({ t: 'chat:typing', active: true }, false);
        }
        this.localTypingStopTimer = setTimeout(() => {
          this.onSend({ t: 'chat:typing', active: false }, false);
        }, 2800);
      } else if (now - this.lastTypingTx > 100) {
        this.lastTypingTx = 0;
        this.onSend({ t: 'chat:typing', active: false }, false);
      }
    }

    handleIncoming(msg, senderId, senderName) {
      if (!msg || typeof msg.t !== 'string') return false;
      if (msg.t === 'chat') {
        const text = String(msg.text || '').slice(0, 1500);
        if (!text) return false;
        const id = typeof msg.id === 'string' && msg.id ? msg.id : uid();
        if (this.messages.some((m) => m.id === id)) return true;
        const item = {
          id,
          sender: senderName || 'Member',
          senderId: senderId || 'peer',
          text,
          ts: msg.ts || Date.now(),
          self: false,
          replyTo: msg.replyTo && typeof msg.replyTo.snippet === 'string'
            ? { id: String(msg.replyTo.id || ''), sender: String(msg.replyTo.sender || ''), snippet: msg.replyTo.snippet.slice(0, 90) }
            : null,
          reactions: new Map(),
          edited: false,
          deleted: false,
        };
        this._clearTypingPeer(senderId);
        this.messages.push(item);
        const list = this._el('chat-messages');
        const wasNearBottom = list ? (list.scrollHeight - list.scrollTop - list.clientHeight < 90) : true;
        this.render(wasNearBottom);
        if (!wasNearBottom) this._el('chat-scroll-btn')?.classList.remove('hidden');
        SezarSFX.playChatPop(false);
        return true;
      }
      if (msg.t === 'chat:react' && typeof msg.msgId === 'string' && typeof msg.emoji === 'string') {
        const m = this.messages.find((x) => x.id === msg.msgId);
        if (m && !m.deleted) {
          const em = msg.emoji.slice(0, 4);
          let set = m.reactions.get(em);
          if (!set) { set = new Set(); m.reactions.set(em, set); }
          const pid = senderId || 'peer';
          if (set.has(pid)) {
            set.delete(pid);
            if (!set.size) m.reactions.delete(em);
          } else {
            set.add(pid);
            SezarSFX.playReaction(em);
          }
          this.render(false);
        }
        return true;
      }
      if (msg.t === 'chat:edit' && typeof msg.msgId === 'string') {
        const m = this.messages.find((x) => x.id === msg.msgId && x.senderId === senderId);
        if (m && !m.deleted) {
          m.text = String(msg.text || '').slice(0, 1500);
          m.edited = true;
          this.render(false);
        }
        return true;
      }
      if (msg.t === 'chat:del' && typeof msg.msgId === 'string') {
        const m = this.messages.find((x) => x.id === msg.msgId && x.senderId === senderId);
        if (m) {
          m.deleted = true;
          m.text = '';
          m.reactions.clear();
          this.render(false);
        }
        return true;
      }
      if (msg.t === 'chat:typing') {
        if (msg.active) {
          this._clearTypingPeer(senderId);
          const timer = setTimeout(() => this._clearTypingPeer(senderId), 3500);
          this.typingPeers.set(senderId || 'peer', { name: senderName || 'Member', timer });
        } else {
          this._clearTypingPeer(senderId);
        }
        this._renderTypingIndicator();
        return true;
      }
      return false;
    }

    _clearTypingPeer(id) {
      const rec = this.typingPeers.get(id);
      if (rec) {
        clearTimeout(rec.timer);
        this.typingPeers.delete(id);
      }
      this._renderTypingIndicator();
    }

    _renderTypingIndicator() {
      const el = this._el('chat-typing-bar');
      if (!el) return;
      const names = Array.from(this.typingPeers.values()).map((r) => r.name);
      if (!names.length) {
        el.classList.add('hidden');
        el.textContent = '';
        return;
      }
      el.classList.remove('hidden');
      el.textContent = names.length === 1 ? `${names[0]} is typing…` : `${names.join(', ')} are typing…`;
    }

    toggleReaction(msgId, emoji) {
      const m = this.messages.find((x) => x.id === msgId);
      if (!m || m.deleted) return;
      const myId = this.getLocalId() || 'self';
      let set = m.reactions.get(emoji);
      if (!set) { set = new Set(); m.reactions.set(emoji, set); }
      if (set.has(myId)) {
        set.delete(myId);
        if (!set.size) m.reactions.delete(emoji);
      } else {
        set.add(myId);
        SezarSFX.playReaction(emoji);
      }
      this.render(false);
      this.onSend({ t: 'chat:react', msgId, emoji }, true);
    }

    startReply(msg) {
      this.editingId = null;
      this.replyTarget = msg;
      this._renderComposerBanner();
      this._el('chat-input')?.focus();
    }

    startEdit(msg) {
      if (!msg.self || msg.deleted) return;
      this.replyTarget = null;
      this.editingId = msg.id;
      const input = this._el('chat-input');
      if (input) {
        input.value = msg.text;
        input.focus();
        input.style.height = 'auto';
        input.style.height = `${Math.min(92, Math.max(32, input.scrollHeight))}px`;
      }
      this._renderComposerBanner();
    }

    deleteOwn(msgId) {
      const m = this.messages.find((x) => x.id === msgId && x.self);
      if (!m || m.deleted) return;
      m.deleted = true;
      m.text = '';
      m.reactions.clear();
      this.render(false);
      this.onSend({ t: 'chat:del', msgId }, true);
    }

    cancelComposerMode() {
      const wasEditing = Boolean(this.editingId);
      this.replyTarget = null;
      this.editingId = null;
      if (wasEditing) {
        const input = this._el('chat-input');
        if (input) { input.value = ''; input.style.height = 'auto'; }
      }
      this._renderComposerBanner();
    }

    _renderComposerBanner() {
      const bar = this._el('chat-compose-banner');
      const txt = this._el('chat-compose-text');
      if (!bar || !txt) return;
      if (this.editingId) {
        bar.classList.remove('hidden');
        txt.textContent = 'Editing message';
      } else if (this.replyTarget) {
        bar.classList.remove('hidden');
        txt.textContent = `Replying to ${this.replyTarget.sender}: ${this.replyTarget.text.slice(0, 48)}`;
        txt.dir = isRtlText(this.replyTarget.text) ? 'rtl' : 'ltr';
      } else {
        bar.classList.add('hidden');
        txt.textContent = '';
      }
    }

    render(scrollToBottom = false) {
      const list = this._el('chat-messages');
      if (!list) return;
      const prevTop = list.scrollTop;
      list.innerHTML = '';

      const q = this.searchQuery;
      const visible = q
        ? this.messages.filter((m) => !m.deleted && (m.text.toLowerCase().includes(q) || m.sender.toLowerCase().includes(q)))
        : this.messages;

      if (!visible.length) {
        const empty = document.createElement('div');
        empty.className = 'chat-empty';
        empty.textContent = q ? 'No matching messages.' : 'Room messages are encrypted in-browser and never stored on the server.';
        list.appendChild(empty);
        return;
      }

      const myId = this.getLocalId() || 'self';
      for (const m of visible) {
        const box = document.createElement('div');
        box.className = `chat-msg${m.self ? ' self' : ''}${m.deleted ? ' deleted' : ''}`;
        box.dataset.msgId = m.id;

        const meta = document.createElement('div');
        meta.className = 'chat-msg-meta';
        const s = document.createElement('strong'); s.textContent = m.self ? 'You' : m.sender;
        const t = document.createElement('span');
        t.textContent = `${formatTime(m.ts)}${m.edited && !m.deleted ? ' · edited' : ''}`;
        meta.append(s, t);
        box.appendChild(meta);

        if (m.replyTo && !m.deleted) {
          const qbox = document.createElement('button');
          qbox.type = 'button';
          qbox.className = 'chat-reply-quote';
          qbox.dir = isRtlText(m.replyTo.snippet) ? 'rtl' : 'ltr';
          const qn = document.createElement('span');
          qn.className = 'chat-reply-name';
          qn.textContent = m.replyTo.sender;
          const qt = document.createElement('span');
          qt.textContent = m.replyTo.snippet;
          qbox.append(qn, qt);
          qbox.addEventListener('click', () => {
            const orig = Array.from(list.children).find((el) => el.dataset?.msgId === m.replyTo.id);
            if (orig) {
              orig.scrollIntoView({ behavior: 'smooth', block: 'center' });
              orig.classList.add('flash');
              setTimeout(() => orig.classList.remove('flash'), 1100);
            }
          });
          box.appendChild(qbox);
        }

        const body = document.createElement('div');
        body.className = 'chat-msg-text';
        if (m.deleted) {
          body.textContent = 'Message deleted';
        } else {
          body.dir = isRtlText(m.text) ? 'rtl' : 'auto';
          renderRichTextSafe(body, m.text);
        }
        box.appendChild(body);

        if (!m.deleted) {
          // Reactions strip
          if (m.reactions.size > 0) {
            const rbar = document.createElement('div');
            rbar.className = 'chat-reactions';
            for (const [em, set] of m.reactions.entries()) {
              const pill = document.createElement('button');
              pill.type = 'button';
              pill.className = `chat-react-pill${set.has(myId) ? ' mine' : ''}`;
              pill.textContent = `${em} ${set.size}`;
              pill.addEventListener('click', () => this.toggleReaction(m.id, em));
              rbar.appendChild(pill);
            }
            box.appendChild(rbar);
          }

          // Hover action bar (react, reply, copy, edit/delete for own)
          const acts = document.createElement('div');
          acts.className = 'chat-msg-actions';
          CHAT_QUICK_REACTIONS.slice(0, 4).forEach((em) => {
            const rb = document.createElement('button');
            rb.type = 'button';
            rb.className = 'chat-act-btn';
            rb.title = `React ${em}`;
            rb.textContent = em;
            rb.addEventListener('click', () => this.toggleReaction(m.id, em));
            acts.appendChild(rb);
          });
          const repBtn = document.createElement('button');
          repBtn.type = 'button'; repBtn.className = 'chat-act-btn'; repBtn.title = 'Reply'; repBtn.textContent = '↩';
          repBtn.addEventListener('click', () => this.startReply(m));
          acts.appendChild(repBtn);

          const cpBtn = document.createElement('button');
          cpBtn.type = 'button'; cpBtn.className = 'chat-act-btn'; cpBtn.title = 'Copy text'; cpBtn.textContent = '⧉';
          cpBtn.addEventListener('click', async () => { await this.onCopy(m.text); this.onToast('Copied message.', 'ok'); });
          acts.appendChild(cpBtn);

          if (m.self) {
            const edBtn = document.createElement('button');
            edBtn.type = 'button'; edBtn.className = 'chat-act-btn'; edBtn.title = 'Edit'; edBtn.textContent = '✎';
            edBtn.addEventListener('click', () => this.startEdit(m));
            const delBtn = document.createElement('button');
            delBtn.type = 'button'; delBtn.className = 'chat-act-btn danger'; delBtn.title = 'Delete'; delBtn.textContent = '×';
            delBtn.addEventListener('click', () => this.deleteOwn(m.id));
            acts.append(edBtn, delBtn);
          }
          box.appendChild(acts);
        }

        list.appendChild(box);
      }

      if (scrollToBottom) {
        list.scrollTop = list.scrollHeight;
        this._el('chat-scroll-btn')?.classList.add('hidden');
      } else {
        list.scrollTop = prevTop;
      }
    }

    reset() {
      this.messages = [];
      this.replyTarget = null;
      this.editingId = null;
      this.searchQuery = '';
      for (const r of this.typingPeers.values()) clearTimeout(r.timer);
      this.typingPeers.clear();
      clearTimeout(this.localTypingStopTimer);
      this._renderComposerBanner();
      this._renderTypingIndicator();
      const sbar = this._el('chat-search-bar');
      if (sbar) sbar.classList.add('hidden');
      const sinp = this._el('chat-search-input');
      if (sinp) sinp.value = '';
      this._el('chat-scroll-btn')?.classList.add('hidden');
      this.render(false);
    }
  }

  global.SezarFeatures = {
    SFX: SezarSFX,
    ScreenPrefs: SezarScreenPrefs,
    Chat: SezarChat,
    CHAT_QUICK_REACTIONS,
  };
})(window);
