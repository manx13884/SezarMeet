/* Zero-knowledge WebRTC Mesh engine over isolated Docker coturn (TURN / TURNS TLS+DTLS)
 * Implements a LiveKit-compatible interface so web and desktop UI share controls seamlessly.
 * - Media: Peer-to-peer DTLS-SRTP (coturn is strictly a blind encrypted relay)
 * - Data (chat/whiteboard/hands/reactions/track-meta): PBKDF2-SHA256 + AES-128/256-GCM from #k=
 */
(function (global) {
  'use strict';

  const LK = () => global.LivekitClient;
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function b64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  function unb64(str) {
    const bin = atob(str);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function normalizeKeySize(value = 256) {
    if (value == null || value === '') return 256;
    const n = Number(value);
    if (n === 128 || n === 256) return n;
    throw new Error(`Unsupported E2EE key size: ${value}. Expected 128 or 256.`);
  }

  async function deriveRoomAesKey(roomName, passphrase, keySize = 256) {
    const validKeySize = normalizeKeySize(keySize);
    const baseKey = await crypto.subtle.importKey(
      'raw',
      enc.encode(passphrase),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: enc.encode(`turn-e2ee-v2:${roomName}`),
        iterations: 100_000,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: validKeySize },
      false,
      ['encrypt', 'decrypt']
    );
  }

  function makeTrackWrapper(mediaTrack, source, sid) {
    const kind = mediaTrack.kind; // 'audio' | 'video'
    const attached = new Set();
    return {
      mediaStreamTrack: mediaTrack,
      kind,
      source,
      sid,
      attach(el) {
        const target = el || document.createElement(kind === 'video' ? 'video' : 'audio');
        target.srcObject = new MediaStream([mediaTrack]);
        target.autoplay = true;
        if (kind === 'video') target.playsInline = true;
        if (typeof target.play === 'function') {
          try { target.play().catch(() => {}); } catch {}
        }
        attached.add(target);
        return target;
      },
      detach(el) {
        if (el) {
          el.srcObject = null;
          attached.delete(el);
          return [el];
        }
        const arr = Array.from(attached);
        arr.forEach((a) => { a.srcObject = null; });
        attached.clear();
        return arr;
      },
      stop() {
        try { mediaTrack.stop(); } catch {}
      },
    };
  }

  function makeParticipant({ identity, name, role, uid = '', isLocal }) {
    const pubs = new Map(); // source -> { track, trackSid, source, isMuted, kind }
    return {
      identity,
      name,
      role,
      uid: uid || '',
      metadata: JSON.stringify({ role, uid: uid || '' }),
      isLocal: Boolean(isLocal),
      _pubs: pubs,
      getTrackPublication(source) {
        return pubs.get(source) || null;
      },
    };
  }

  function filterIceServers(iceServers, mode) {
    const list = Array.isArray(iceServers) ? iceServers : [];
    const extractUrls = (s) => (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((u) => typeof u === 'string');

    if (mode === 'tls') {
      const tlsOnly = [];
      for (const s of list) {
        // Chromium ignores turns:...?transport=udp (DTLS) and opens TCP/TLS anyway — send single TCP URL to halve allocations
        const urls = extractUrls(s).filter((u) => u.startsWith('turns:') && !u.includes('transport=udp'));
        if (urls.length) tlsOnly.push({ ...s, urls });
      }
      if (tlsOnly.length) return { iceServers: tlsOnly, iceTransportPolicy: 'relay', usedFallbackTcp: false };
      return filterIceServers(list, 'tcp', true);
    }
    if (mode === 'tcp') {
      const tcpOnly = [];
      for (const s of list) {
        const urls = extractUrls(s).filter(
          (u) => (u.startsWith('turn:') || u.startsWith('turns:')) && u.includes('transport=tcp')
        );
        // Prefer plain TURN TCP first if available (less TLS double-encryption overhead)
        const plainTurn = urls.filter((u) => u.startsWith('turn:'));
        if (plainTurn.length) tcpOnly.push({ ...s, urls: plainTurn });
        else if (urls.length) tcpOnly.push({ ...s, urls });
      }
      return {
        iceServers: tcpOnly.length ? tcpOnly : list,
        iceTransportPolicy: 'relay',
        usedFallbackTcp: Boolean(arguments[2]),
      };
    }
    // auto: prefer STUN + TURN UDP first, keep plain TURN TCP as fallback for UDP-blocked networks
    const autoList = [];
    for (const s of list) {
      const urls = extractUrls(s).filter(
        (u) => u.startsWith('stun:') || u.startsWith('turn:')
      );
      if (urls.length) autoList.push({ ...s, urls });
    }
    return { iceServers: autoList.length ? autoList : list, iceTransportPolicy: 'all', usedFallbackTcp: false };
  }

  class TurnMeshRoom {
    constructor({ roomName, identity, name, role, uid = '', engineMode = 'turn', passphrase, e2eeKeySize = 256, iceServers, transportMode, audioCaptureDefaults, videoCaptureDefaults }) {
      this.roomName = roomName;
      this.engineMode = engineMode === 'p2p' ? 'p2p' : 'turn';
      this.passphrase = passphrase;
      this.e2eeKeySize = normalizeKeySize(e2eeKeySize);
      this.transportMode = transportMode || 'auto';
      this.audioCaptureDefaults = audioCaptureDefaults || {};
      this.videoCaptureDefaults = videoCaptureDefaults || {};
      // P2P 1:1 mode uses strictly internal STUN + host candidates (no relay server!)
      this.rtcConfig = this.engineMode === 'p2p'
        ? { iceServers: Array.isArray(iceServers) ? iceServers : [], iceTransportPolicy: 'all', usedFallbackTcp: false }
        : filterIceServers(iceServers, this.transportMode);
      this.state = 'disconnected';
      this.listeners = new Map();
      this.ws = null;
      this.aesKey = null;

      this.localParticipant = makeParticipant({ identity, name, role, uid, isLocal: true });
      this.remoteParticipants = new Map(); // id -> participant
      this.peers = new Map(); // id -> { pc, dc, trackMeta: Map<trackId, source>, stream, makingOffer }

      this.localStreams = {
        mic: null,
        cam: null,
        screen: null,
        screenAudio: null,
        desktopAudio: null,
      };
      this.trackSourceById = new Map(); // mediaTrack.id -> LK.Track.Source
      this._wireLocalApi();
    }

    on(evt, fn) {
      if (!this.listeners.has(evt)) this.listeners.set(evt, []);
      this.listeners.get(evt).push(fn);
      return this;
    }

    _emit(evt, ...args) {
      const fns = this.listeners.get(evt) || [];
      for (const fn of fns) {
        try { fn(...args); } catch {}
      }
    }

    _wireLocalApi() {
      const SRC = () => LK().Track.Source;
      const self = this;

      this.localParticipant.setMicrophoneEnabled = async (enabled) => {
        if (enabled) {
          if (!self.localStreams.mic) {
            const devId = self.audioCaptureDefaults.deviceId;
            const stream = await navigator.mediaDevices.getUserMedia({
              audio: devId
                ? { deviceId: { exact: devId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
                : { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            });
            const t = stream.getAudioTracks()[0];
            if (!t) throw new Error('Microphone track unavailable.');
            self.localStreams.mic = t;
            await self._publishLocalTrack(t, SRC().Microphone);
          } else {
            self.localStreams.mic.enabled = true;
            const pub = self.localParticipant._pubs.get(SRC().Microphone);
            if (pub) pub.isMuted = false;
            self._broadcastTrackMeta();
            self._emit(LK().RoomEvent.TrackUnmuted);
          }
        } else if (self.localStreams.mic) {
          self.localStreams.mic.enabled = false;
          const pub = self.localParticipant._pubs.get(SRC().Microphone);
          if (pub) pub.isMuted = true;
          self._broadcastTrackMeta();
          self._emit(LK().RoomEvent.TrackMuted);
        }
      };

      this.localParticipant.setCameraEnabled = async (enabled) => {
        if (enabled) {
          if (!self.localStreams.cam) {
            const devId = self.videoCaptureDefaults.deviceId;
            const stream = await navigator.mediaDevices.getUserMedia({
              video: devId
                ? { deviceId: { exact: devId }, width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 24, max: 24 } }
                : { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 24, max: 24 } },
            });
            const t = stream.getVideoTracks()[0];
            if (!t) throw new Error('Camera track unavailable.');
            self.localStreams.cam = t;
            await self._publishLocalTrack(t, SRC().Camera);
          } else {
            self.localStreams.cam.enabled = true;
            const pub = self.localParticipant._pubs.get(SRC().Camera);
            if (pub) pub.isMuted = false;
            self._broadcastTrackMeta();
            self._emit(LK().RoomEvent.TrackUnmuted);
          }
        } else if (self.localStreams.cam) {
          self.localStreams.cam.enabled = false;
          const pub = self.localParticipant._pubs.get(SRC().Camera);
          if (pub) pub.isMuted = true;
          self._broadcastTrackMeta();
          self._emit(LK().RoomEvent.TrackMuted);
        }
      };

      this.localParticipant.setScreenShareEnabled = async (enabled, opts = {}) => {
        if (!enabled) {
          if (self.localStreams.screen) {
            await self._unpublishLocalTrack(self.localStreams.screen, SRC().ScreenShare);
            try { self.localStreams.screen.stop(); } catch {}
            self.localStreams.screen = null;
          }
          if (self.localStreams.screenAudio) {
            await self._unpublishLocalTrack(self.localStreams.screenAudio, SRC().ScreenShareAudio);
            try { self.localStreams.screenAudio.stop(); } catch {}
            self.localStreams.screenAudio = null;
          }
          return;
        }
        const preset = global.SezarFeatures?.ScreenPrefs?.getPreset?.(opts.quality) || { width: 1920, height: 1080, frameRate: 30, maxBitrate: 1_800_000 };
        self._screenQualityPreset = preset;
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            width: { ideal: preset.width, max: preset.width },
            height: { ideal: preset.height, max: preset.height },
            frameRate: { ideal: preset.frameRate, max: preset.frameRate },
          },
          selfBrowserSurface: 'exclude',
          systemAudio: 'include',
          audio: opts.audio ? { echoCancellation: true, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false } : false,
        });
        const vt = stream.getVideoTracks()[0];
        if (!vt) throw new Error('No screen video track selected.');
        vt.addEventListener('ended', () => {
          self.localParticipant.setScreenShareEnabled(false).catch(() => {});
        });
        self.localStreams.screen = vt;
        await self._publishLocalTrack(vt, SRC().ScreenShare);
        const at = stream.getAudioTracks()[0];
        if (at) {
          self.localStreams.screenAudio = at;
          await self._publishLocalTrack(at, SRC().ScreenShareAudio);
        }
      };

      this.localParticipant.publishTrack = async (mediaTrack, opts = {}) => {
        const source = opts.source || (mediaTrack.kind === 'audio' ? SRC().ScreenShareAudio : SRC().ScreenShare);
        if (source === SRC().ScreenShareAudio) self.localStreams.desktopAudio = mediaTrack;
        await self._publishLocalTrack(mediaTrack, source);
      };

      this.localParticipant.unpublishTrack = async (mediaTrack) => {
        const src = self.trackSourceById.get(mediaTrack.id);
        if (src) await self._unpublishLocalTrack(mediaTrack, src);
      };

      this.localParticipant.publishData = async (uint8Payload, opts = {}) => {
        await self._sendEncryptedData(uint8Payload, opts.destinationIdentities);
      };
    }

    _applySenderParams(sender, source) {
      if (!sender || typeof sender.getParameters !== 'function' || !sender.track) return;
      try {
        const params = sender.getParameters();
        if (!params.encodings || !params.encodings.length) params.encodings = [{}];
        const isRelay = this.transportMode === 'tcp' || this.transportMode === 'tls';
        if (sender.track.kind === 'video') {
          if (source === LK().Track.Source.ScreenShare) {
            const p = this._screenQualityPreset || global.SezarFeatures?.ScreenPrefs?.getPreset?.() || { maxBitrate: 1_800_000, frameRate: 30, id: 'medium' };
            params.encodings[0].maxBitrate = isRelay ? Math.min(p.maxBitrate, 2_200_000) : p.maxBitrate;
            params.encodings[0].maxFramerate = p.frameRate;
            params.degradationPreference = p.id === 'low' ? 'maintain-resolution' : 'balanced';
          } else {
            params.encodings[0].maxBitrate = isRelay ? 550_000 : 850_000;
            params.encodings[0].maxFramerate = isRelay ? 20 : 24;
            params.degradationPreference = 'maintain-framerate';
          }
        } else if (sender.track.kind === 'audio') {
          params.encodings[0].maxBitrate = source === LK().Track.Source.ScreenShareAudio ? 96_000 : 48_000;
        }
        sender.setParameters(params).catch(() => {});
      } catch {}
    }

    async _publishLocalTrack(mediaTrack, source) {
      this.trackSourceById.set(mediaTrack.id, source);
      const wrap = makeTrackWrapper(mediaTrack, source, mediaTrack.id);
      const pub = { track: wrap, trackSid: mediaTrack.id, source, kind: mediaTrack.kind, isMuted: !mediaTrack.enabled };
      this.localParticipant._pubs.set(source, pub);

      const SRC = LK().Track.Source;
      const dummyStream = new MediaStream([mediaTrack]);
      for (const peer of this.peers.values()) {
        if (source === SRC.Microphone) {
          if (peer.audioSender) {
            await peer.audioSender.replaceTrack(mediaTrack).catch(() => {});
            this._applySenderParams(peer.audioSender, source);
          }
        } else if (source === SRC.Camera) {
          if (peer.videoSender) {
            await peer.videoSender.replaceTrack(mediaTrack).catch(() => {});
            this._applySenderParams(peer.videoSender, source);
          }
        } else {
          const sender = peer.pc.addTrack(mediaTrack, dummyStream);
          this._applySenderParams(sender, source);
        }
      }
      this._broadcastTrackMeta();
      this._emit(LK().RoomEvent.LocalTrackPublished, pub);
    }

    async _unpublishLocalTrack(mediaTrack, source) {
      this.trackSourceById.delete(mediaTrack.id);
      const pub = this.localParticipant._pubs.get(source);
      this.localParticipant._pubs.delete(source);
      const SRC = LK().Track.Source;
      for (const peer of this.peers.values()) {
        if (source === SRC.Microphone) {
          if (peer.audioSender) await peer.audioSender.replaceTrack(null).catch(() => {});
        } else if (source === SRC.Camera) {
          if (peer.videoSender) await peer.videoSender.replaceTrack(null).catch(() => {});
        } else {
          for (const sender of peer.pc.getSenders()) {
            if (sender.track && sender.track.id === mediaTrack.id) {
              try { peer.pc.removeTrack(sender); } catch {}
            }
          }
        }
      }
      this._broadcastTrackMeta();
      if (pub) this._emit(LK().RoomEvent.LocalTrackUnpublished, pub);
    }

    async _sendEncryptedPacket(envelope, destinationIdentities) {
      if (!this.aesKey) return;
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(
        await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.aesKey, enc.encode(JSON.stringify(envelope)))
      );
      const wire = JSON.stringify({ v: 2, iv: b64(iv), ct: b64(ct) });
      const targets = Array.isArray(destinationIdentities) && destinationIdentities.length
        ? destinationIdentities
        : Array.from(this.peers.keys());
      for (const id of targets) {
        const dc = this.peers.get(id)?.dc;
        if (dc && dc.readyState === 'open') {
          try { dc.send(wire); } catch {}
        }
      }
    }

    async _sendEncryptedData(uint8Payload, destinationIdentities) {
      await this._sendEncryptedPacket({ k: 'app', b: b64(uint8Payload) }, destinationIdentities);
    }

    _broadcastTrackMeta(targetId = '') {
      const tracks = [];
      for (const [source, pub] of this.localParticipant._pubs.entries()) {
        tracks.push({ id: pub.trackSid, source, muted: Boolean(pub.isMuted) });
      }
      this._sendEncryptedPacket({ k: 'meta', tracks }, targetId ? [targetId] : undefined).catch(() => {});
    }

    async connect(wsUrl, ticket) {
      // Never let a leftover LiveKit tcp filter strip UDP candidates from TURN Mesh
      global.WebinarTransport?.clearCandidateFilter?.();
      this.aesKey = await deriveRoomAesKey(this.roomName, this.passphrase, this.e2eeKeySize);
      await new Promise((resolve, reject) => {
        const u = new URL(wsUrl);
        u.searchParams.set('ticket', ticket);
        const ws = new WebSocket(u.toString());
        this.ws = ws;
        let settled = false;

        ws.addEventListener('message', async (ev) => {
          let msg;
          try { msg = JSON.parse(ev.data); } catch { return; }
          if (msg.t === 'welcome') {
            this.state = 'connected';
            if (!settled) { settled = true; resolve(); }
            for (const p of msg.peers || []) {
              this._ensurePeer(p.id, p.name, p.role, true, p.uid || '');
            }
          } else if (msg.t === 'peer-joined' && msg.peer) {
            this._ensurePeer(msg.peer.id, msg.peer.name, msg.peer.role, false, msg.peer.uid || '');
          } else if (msg.t === 'peer-left' && msg.id) {
            this._removePeer(msg.id);
          } else if (msg.t === 'signal' && msg.from && msg.data) {
            await this._handleSignal(msg.from, msg.data);
          } else if (msg.t === 'room:escalate') {
            this._emit('escalate', msg);
          } else if (msg.t === 'room:closed') {
            await this.disconnect();
            this._emit(LK().RoomEvent.Disconnected, msg.reason || 'closed');
          } else if (msg.t === 'host-mute') {
            if (msg.muted) this.localParticipant.setMicrophoneEnabled(false).catch(() => {});
          } else if (msg.t === 'kicked') {
            await this.disconnect();
            this._emit(LK().RoomEvent.Disconnected);
          }
        });

        ws.addEventListener('error', () => {
          if (!settled) { settled = true; reject(new Error('TURN signaling WebSocket connection failed.')); }
        });

        ws.addEventListener('close', () => {
          if (!settled) {
            settled = true;
            reject(new Error('TURN signaling connection closed before joining.'));
          } else if (this.state === 'connected') {
            this.state = 'disconnected';
            this._emit(LK().RoomEvent.Disconnected);
          }
        });
      });
    }

    _wsSend(obj) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        try { this.ws.send(JSON.stringify(obj)); } catch {}
      }
    }

    _ensurePeer(peerId, name, role, isInitiator, uid = '') {
      if (this.peers.has(peerId)) return this.peers.get(peerId);
      const participant = makeParticipant({ identity: peerId, name, role, uid, isLocal: false });
      this.remoteParticipants.set(peerId, participant);

      const pc = new RTCPeerConnection({
        iceServers: this.rtcConfig.iceServers,
        iceTransportPolicy: this.rtcConfig.iceTransportPolicy,
        bundlePolicy: 'max-bundle',
      });
      // Perfect Negotiation: deterministic polite peer breaks any glare cleanly.
      // Only the impolite peer (!polite) creates the initial 3 m= sections (audio, video, data)
      // so both peers always agree on mid 0/1/2 with zero offer collision or extra recvonly transceivers.
      const polite = this.localParticipant.identity < peerId;
      const SRC = LK().Track.Source;
      const peer = {
        pc,
        dc: null,
        audioTx: null,
        videoTx: null,
        audioSender: null,
        videoSender: null,
        participant,
        trackMeta: new Map(),
        pendingIce: [],
        polite,
        makingOffer: false,
        ignoreOffer: false,
        isSettingRemoteAnswerPending: false,
        signalQueue: Promise.resolve(),
        iceRestartTimer: null,
        iceWatchdogTimer: null,
        reportedIceError: false,
        wireDC: null,
        attachLocalToBaseSenders: null,
      };
      this.peers.set(peerId, peer);

      // 15s ICE watchdog detects blocked UDP / TURN/TLS / strict P2P NAT instead of failing silently
      const emitNetErr = (errMsg) => {
        if (peer.reportedIceError || this.state !== 'connected') return;
        peer.reportedIceError = true;
        const msg = global.WebinarTransport?.classifyNetworkError
          ? global.WebinarTransport.classifyNetworkError(errMsg, this.engineMode, this.transportMode)
          : errMsg;
        this._emit('networkError', { peerId, message: msg, engine: this.engineMode, transportMode: this.transportMode });
      };
      peer.iceWatchdogTimer = setTimeout(() => {
        if (this.peers.get(peerId) !== peer) return;
        if (pc.iceConnectionState !== 'connected' && pc.iceConnectionState !== 'completed') {
          emitNetErr('ICE connection timed out');
        }
      }, 15_000);

      peer.wireDC = (dc) => {
        if (peer.dc) return;
        peer.dc = dc;
        dc.addEventListener('open', () => this._broadcastTrackMeta(peerId));
        dc.addEventListener('message', (ev) => this._handleEncryptedData(peerId, ev.data));
      };

      peer.attachLocalToBaseSenders = () => {
        for (const pub of this.localParticipant._pubs.values()) {
          if (!pub.track?.mediaStreamTrack) continue;
          if (pub.source === SRC.Microphone && peer.audioSender) {
            if (peer.audioSender.track !== pub.track.mediaStreamTrack) {
              peer.audioSender.replaceTrack(pub.track.mediaStreamTrack).catch(() => {});
              this._applySenderParams(peer.audioSender, pub.source);
            }
          } else if (pub.source === SRC.Camera && peer.videoSender) {
            if (peer.videoSender.track !== pub.track.mediaStreamTrack) {
              peer.videoSender.replaceTrack(pub.track.mediaStreamTrack).catch(() => {});
              this._applySenderParams(peer.videoSender, pub.source);
            }
          } else if (pub.source !== SRC.Microphone && pub.source !== SRC.Camera) {
            const already = pc.getSenders().some((s) => s.track === pub.track.mediaStreamTrack);
            if (!already) {
              const sender = pc.addTrack(pub.track.mediaStreamTrack, new MediaStream([pub.track.mediaStreamTrack]));
              this._applySenderParams(sender, pub.source);
            }
          }
        }
      };

      if (!polite) {
        // Fixed m= order (0=audio, 1=video, 2=application) prevents SDP mid collisions & rejected DataChannels
        peer.audioTx = pc.addTransceiver('audio', { direction: 'sendrecv' });
        peer.videoTx = pc.addTransceiver('video', { direction: 'sendrecv' });
        peer.audioSender = peer.audioTx.sender;
        peer.videoSender = peer.videoTx.sender;
        peer.wireDC(pc.createDataChannel('e2ee-data', { ordered: true, negotiated: true, id: 0 }));
        peer.attachLocalToBaseSenders();
      }

      pc.addEventListener('icecandidate', (ev) => {
        if (ev.candidate) {
          this._wsSend({ t: 'signal', to: peerId, data: { candidate: ev.candidate } });
        }
      });

      pc.addEventListener('iceconnectionstatechange', () => {
        if (pc.iceConnectionState === 'failed') {
          emitNetErr('ICE connection failed');
          clearTimeout(peer.iceRestartTimer);
          peer.iceRestartTimer = setTimeout(() => {
            if (this.peers.get(peerId) === peer && pc.signalingState !== 'closed') {
              try { pc.restartIce(); } catch {}
            }
          }, 300);
        } else if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          clearTimeout(peer.iceRestartTimer);
          clearTimeout(peer.iceWatchdogTimer);
          peer.reportedIceError = false;
        }
      });

      pc.addEventListener('track', (ev) => {
        const mt = ev.track;
        const meta = peer.trackMeta.get(mt.id);
        let source;
        if (ev.transceiver === peer.audioTx) {
          source = SRC.Microphone;
        } else if (ev.transceiver === peer.videoTx) {
          source = SRC.Camera;
        } else if (!peer.audioTx && mt.kind === 'audio' && !meta) {
          peer.audioTx = ev.transceiver;
          peer.audioSender = ev.transceiver.sender;
          source = SRC.Microphone;
        } else if (!peer.videoTx && mt.kind === 'video' && !meta) {
          peer.videoTx = ev.transceiver;
          peer.videoSender = ev.transceiver.sender;
          source = SRC.Camera;
        } else {
          source = meta?.source || (mt.kind === 'audio' ? SRC.ScreenShareAudio : SRC.ScreenShare);
        }

        const wrap = makeTrackWrapper(mt, source, mt.id);
        // Fixed transceivers start muted until peer meta announces the source is live
        const isBase = source === SRC.Microphone || source === SRC.Camera;
        const pub = {
          track: wrap,
          trackSid: mt.id,
          source,
          kind: mt.kind,
          isMuted: isBase ? (meta ? Boolean(meta.muted) : true) : Boolean(meta?.muted),
        };
        participant._pubs.set(source, pub);
        this._emit(LK().RoomEvent.TrackSubscribed, wrap, pub, participant);

        mt.addEventListener('ended', () => {
          participant._pubs.delete(source);
          this._emit(LK().RoomEvent.TrackUnsubscribed, wrap, pub, participant);
        });
      });

      let negTimer = null;
      pc.addEventListener('negotiationneeded', () => {
        clearTimeout(negTimer);
        negTimer = setTimeout(() => {
          peer.signalQueue = peer.signalQueue
            .then(async () => {
              if (this.peers.get(peerId) !== peer || pc.signalingState !== 'stable') return;
              // Polite peer waits for impolite peer's initial offer before initiating any renegotiation
              if (peer.polite && !pc.remoteDescription) return;
              try {
                peer.makingOffer = true;
                await pc.setLocalDescription();
                if (pc.localDescription) {
                  this._wsSend({ t: 'signal', to: peerId, data: { description: pc.localDescription } });
                }
              } catch (err) {
                console.warn('[TurnMesh] negotiationneeded error:', err?.message || err);
              } finally {
                peer.makingOffer = false;
              }
            })
            .catch((err) => console.warn('[TurnMesh] neg queue error:', err?.message || err));
        }, 30);
      });

      this._emit(LK().RoomEvent.ParticipantConnected, participant);
      return peer;
    }

    _handleSignal(fromId, data) {
      let peer = this.peers.get(fromId);
      if (!peer) {
        peer = this._ensurePeer(fromId, 'Participant', 'guest', false);
      }
      // Serialize signaling ops per peer so concurrent WS frames never race SDP/ICE state
      peer.signalQueue = peer.signalQueue
        .then(() => this._processSignal(fromId, peer, data))
        .catch((err) => console.warn('[TurnMesh] signal error:', err?.message || err));
      return peer.signalQueue;
    }

    async _processSignal(fromId, peer, data) {
      if (!peer || this.peers.get(fromId) !== peer) return;
      const { pc } = peer;
      if (pc.signalingState === 'closed') return;

      if (data.description) {
        const desc = data.description;
        const readyForOffer =
          !peer.makingOffer &&
          (pc.signalingState === 'stable' || peer.isSettingRemoteAnswerPending);
        const offerCollision = desc.type === 'offer' && !readyForOffer;

        peer.ignoreOffer = !peer.polite && offerCollision;
        if (peer.ignoreOffer) return;

        try {
          peer.isSettingRemoteAnswerPending = desc.type === 'answer';
          await pc.setRemoteDescription(desc);
          peer.isSettingRemoteAnswerPending = false;

          if (desc.type === 'offer') {
            // Adopt offered base audio/video transceivers as sendrecv & attach local tracks before answering
            for (const tx of pc.getTransceivers()) {
              const kind = tx.receiver?.track?.kind;
              if (!peer.audioTx && kind === 'audio') {
                peer.audioTx = tx;
                peer.audioSender = tx.sender;
                try { tx.direction = 'sendrecv'; } catch {}
              } else if (!peer.videoTx && kind === 'video') {
                peer.videoTx = tx;
                peer.videoSender = tx.sender;
                try { tx.direction = 'sendrecv'; } catch {}
              } else if (tx === peer.audioTx || tx === peer.videoTx) {
                try { if (tx.direction === 'recvonly') tx.direction = 'sendrecv'; } catch {}
              }
            }
            if (!peer.dc) {
              peer.wireDC(pc.createDataChannel('e2ee-data', { ordered: true, negotiated: true, id: 0 }));
            }
            peer.attachLocalToBaseSenders();
          }

          while (peer.pendingIce.length) {
            const cand = peer.pendingIce.shift();
            await pc.addIceCandidate(cand).catch(() => {});
          }

          if (desc.type === 'offer') {
            await pc.setLocalDescription();
            if (pc.localDescription) {
              this._wsSend({ t: 'signal', to: fromId, data: { description: pc.localDescription } });
            }
          }
        } catch (err) {
          peer.isSettingRemoteAnswerPending = false;
          if (!peer.ignoreOffer) {
            console.warn('[TurnMesh] SDP error:', err?.message || err);
          }
        }
      } else if (data.candidate) {
        if (pc.remoteDescription) {
          try {
            await pc.addIceCandidate(data.candidate);
          } catch (err) {
            if (!peer.ignoreOffer) {
              console.warn('[TurnMesh] ICE candidate error:', err?.message || err);
            }
          }
        } else {
          peer.pendingIce.push(data.candidate);
        }
      }
    }

    async _handleEncryptedData(peerId, raw) {
      const peer = this.peers.get(peerId);
      if (!peer || !this.aesKey) return;
      try {
        const frame = JSON.parse(raw);
        const plainBuf = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: unb64(frame.iv) },
          this.aesKey,
          unb64(frame.ct)
        );
        const env = JSON.parse(dec.decode(plainBuf));
        if (env.k === 'meta' && Array.isArray(env.tracks)) {
          const SRC = LK().Track.Source;
          const activeSources = new Map();
          for (const tm of env.tracks) {
            activeSources.set(tm.source, Boolean(tm.muted));
            peer.trackMeta.set(tm.id, { source: tm.source, muted: Boolean(tm.muted) });
            const existingBySrc = peer.participant._pubs.get(tm.source);
            if (existingBySrc) {
              const prevMuted = existingBySrc.isMuted;
              existingBySrc.isMuted = Boolean(tm.muted);
              if (prevMuted !== existingBySrc.isMuted) {
                this._emit(existingBySrc.isMuted ? LK().RoomEvent.TrackMuted : LK().RoomEvent.TrackUnmuted);
              }
            }
            // Re-classify dynamic screen-share tracks if metadata arrived after ontrack
            for (const [oldSrc, pub] of Array.from(peer.participant._pubs.entries())) {
              if (pub.trackSid === tm.id && oldSrc !== tm.source) {
                peer.participant._pubs.delete(oldSrc);
                pub.source = tm.source;
                pub.track.source = tm.source;
                pub.isMuted = Boolean(tm.muted);
                peer.participant._pubs.set(tm.source, pub);
                this._emit(LK().RoomEvent.TrackSubscribed, pub.track, pub, peer.participant);
              }
            }
          }
          // Update fixed mic/cam as muted when absent; unpublish dynamic screen tracks
          for (const [src, pub] of Array.from(peer.participant._pubs.entries())) {
            if (!activeSources.has(src)) {
              if (src === SRC.Microphone || src === SRC.Camera) {
                pub.isMuted = true;
              } else {
                peer.participant._pubs.delete(src);
                this._emit(LK().RoomEvent.TrackUnsubscribed, pub.track, pub, peer.participant);
              }
            }
          }
          this._emit(LK().RoomEvent.TrackMuted);
        } else if (env.k === 'app' && env.b) {
          this._emit(LK().RoomEvent.DataReceived, unb64(env.b), peer.participant);
        }
      } catch (err) {
        this._emit(LK().RoomEvent.EncryptionError, err, peerId);
      }
    }

    _removePeer(peerId) {
      const peer = this.peers.get(peerId);
      if (!peer) return;
      clearTimeout(peer.iceRestartTimer);
      clearTimeout(peer.iceWatchdogTimer);
      this.peers.delete(peerId);
      this.remoteParticipants.delete(peerId);
      try { peer.dc?.close(); } catch {}
      try { peer.pc?.close(); } catch {}
      this._emit(LK().RoomEvent.ParticipantDisconnected, peer.participant);
    }

    async switchActiveDevice(kind, deviceId) {
      if (kind === 'audioinput' && this.localStreams.mic) {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        const nt = s.getAudioTracks()[0];
        if (!nt) return;
        const old = this.localStreams.mic;
        for (const p of this.peers.values()) {
          const sender = p.pc.getSenders().find((sn) => sn.track === old);
          if (sender) await sender.replaceTrack(nt);
        }
        old.stop();
        this.localStreams.mic = nt;
      } else if (kind === 'videoinput' && this.localStreams.cam) {
        const s = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: deviceId }, width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 24, max: 24 } } });
        const nt = s.getVideoTracks()[0];
        if (!nt) return;
        const old = this.localStreams.cam;
        for (const p of this.peers.values()) {
          const sender = p.pc.getSenders().find((sn) => sn.track === old);
          if (sender) await sender.replaceTrack(nt);
        }
        old.stop();
        this.localStreams.cam = nt;
      } else if (kind === 'audiooutput') {
        const els = document.querySelectorAll('#audio-container audio');
        for (const el of els) {
          if (typeof el.setSinkId === 'function') {
            try { await el.setSinkId(deviceId); } catch {}
          }
        }
      }
    }

    async getStatsSnapshot() {
      const firstPeer = this.peers.values().next().value;
      if (!firstPeer?.pc?.getStats) return null;
      const stats = await firstPeer.pc.getStats();
      let rttMs = null, proto = '', candType = '', tx = 0, rx = 0, pr = 0, pl = 0;
      let remoteUrl = '';
      const cands = new Map();
      stats.forEach((r) => { if (r.type === 'local-candidate' || r.type === 'remote-candidate') cands.set(r.id, r); });
      stats.forEach((r) => {
        if (r.type === 'candidate-pair' && (r.nominated || r.state === 'succeeded') && r.currentRoundTripTime !== undefined) {
          rttMs = Math.round(r.currentRoundTripTime * 1000);
          const lc = cands.get(r.localCandidateId), rc = cands.get(r.remoteCandidateId);
          proto = (lc?.relayProtocol || rc?.protocol || lc?.protocol || '').toUpperCase();
          candType = lc?.candidateType || rc?.candidateType || '';
          remoteUrl = lc?.url || '';
        } else if (r.type === 'outbound-rtp' && typeof r.bytesSent === 'number') tx += r.bytesSent;
        else if (r.type === 'inbound-rtp' && typeof r.bytesReceived === 'number') { rx += r.bytesReceived; pr += r.packetsReceived || 0; pl += r.packetsLost || 0; }
      });
      let transportLabel = '--';
      if (candType === 'relay') {
        if (remoteUrl.startsWith('turns:') || proto === 'TLS') transportLabel = 'TURNS TLS';
        else if (proto === 'DTLS') transportLabel = 'TURNS DTLS';
        else transportLabel = `TURN ${proto || 'RELAY'}`;
      } else if (proto) {
        transportLabel = this.engineMode === 'p2p' ? `P2P ${proto}` : `Direct ${proto}`;
      }
      return { rttMs, transportLabel, tx, rx, pr, pl };
    }

    async disconnect() {
      this.state = 'disconnected';
      this._wsSend({ t: 'bye' });
      try { this.ws?.close(); } catch {}
      this.ws = null;
      for (const id of Array.from(this.peers.keys())) this._removePeer(id);
      Object.keys(this.localStreams).forEach((k) => {
        if (this.localStreams[k]) {
          try { this.localStreams[k].stop(); } catch {}
          this.localStreams[k] = null;
        }
      });
    }
  }

  global.TurnMeshRoom = TurnMeshRoom;
})(window);
