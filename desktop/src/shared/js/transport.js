/* Transport mode manager for restrictive networks (auto UDP / TCP Only / TURNS TCP+TLS) */
(function (global) {
  'use strict';

  const MODES = {
    auto: {
      id: 'auto',
      label: 'Auto (UDP Direct)',
      desc: 'Lowest latency over UDP with automatic fallback.',
    },
    tcp: {
      id: 'tcp',
      label: 'TCP Only (ICE/TCP)',
      desc: 'Filters UDP candidates in SDP & ICE so media stays strictly on TCP.',
    },
    tls: {
      id: 'tls',
      label: 'TLS Relay (TURNS/TCP)',
      desc: 'Forces media through TLS over TCP via TURN relay (note: Chromium uses TCP/TLS, not DTLS).',
    },
  };

  let origAddIceCandidate = null;
  let origSetRemoteDescription = null;
  let origAddEventListener = null;
  let origOnIceDesc = null;
  let origLocalDescGetter = null;
  let activeFilter = null;
  const iceListenerMap = new WeakMap();

  function isUdpOnlyCandidateString(candidateStr) {
    if (typeof candidateStr !== 'string' || !candidateStr) return false;
    const c = candidateStr.toLowerCase();
    return c.includes(' udp ') && !c.includes(' tcp ');
  }

  function stripUdpCandidatesFromSdp(sdp) {
    if (typeof sdp !== 'string' || !sdp) return sdp;
    return sdp
      .split(/\r?\n/)
      .filter((line) => {
        if (!line.toLowerCase().startsWith('a=candidate:')) return true;
        return !isUdpOnlyCandidateString(line);
      })
      .join('\r\n');
  }

  function wrapIceListener(fn) {
    if (typeof fn !== 'function') return fn;
    let wrapped = iceListenerMap.get(fn);
    if (!wrapped) {
      wrapped = function (ev) {
        if (activeFilter === 'tcp' && ev && ev.candidate && isUdpOnlyCandidateString(ev.candidate.candidate)) {
          return; // Drop outgoing local UDP candidate so server cannot form prflx UDP pair
        }
        return fn.apply(this, arguments);
      };
      iceListenerMap.set(fn, wrapped);
    }
    return wrapped;
  }

  function resolveEffectiveMode(userOverride, serverPolicy) {
    const valid = (m) => (m === 'auto' || m === 'tcp' || m === 'tls' ? m : '');
    const override = valid(userOverride);
    const serverDefault = valid(serverPolicy?.defaultMode) || 'auto';
    if (serverPolicy?.forceMode) return serverDefault;
    if (override) return override;
    return serverDefault;
  }

  function installTcpCandidateFilter(mode) {
    if (!global.RTCPeerConnection) return;
    const proto = global.RTCPeerConnection.prototype;

    if (!origAddIceCandidate) {
      origAddIceCandidate = proto.addIceCandidate;
      proto.addIceCandidate = function (candidate) {
        if (activeFilter === 'tcp' && candidate && isUdpOnlyCandidateString(candidate.candidate)) {
          return Promise.resolve();
        }
        return origAddIceCandidate.apply(this, arguments);
      };
    }

    if (!origSetRemoteDescription) {
      origSetRemoteDescription = proto.setRemoteDescription;
      proto.setRemoteDescription = function (desc) {
        if (activeFilter === 'tcp' && desc && typeof desc.sdp === 'string') {
          const filtered = stripUdpCandidatesFromSdp(desc.sdp);
          return origSetRemoteDescription.call(this, { type: desc.type, sdp: filtered });
        }
        return origSetRemoteDescription.apply(this, arguments);
      };
    }

    if (!origAddEventListener) {
      origAddEventListener = proto.addEventListener;
      const origRemoveEventListener = proto.removeEventListener;
      proto.addEventListener = function (type, listener, options) {
        if (type === 'icecandidate' && typeof listener === 'function') {
          return origAddEventListener.call(this, type, wrapIceListener(listener), options);
        }
        return origAddEventListener.apply(this, arguments);
      };
      proto.removeEventListener = function (type, listener, options) {
        if (type === 'icecandidate' && typeof listener === 'function' && iceListenerMap.has(listener)) {
          return origRemoveEventListener.call(this, type, iceListenerMap.get(listener), options);
        }
        return origRemoveEventListener.apply(this, arguments);
      };
    }

    if (!origOnIceDesc) {
      origOnIceDesc = Object.getOwnPropertyDescriptor(proto, 'onicecandidate');
      if (origOnIceDesc && origOnIceDesc.set && origOnIceDesc.get) {
        Object.defineProperty(proto, 'onicecandidate', {
          configurable: true,
          enumerable: origOnIceDesc.enumerable,
          get() {
            return origOnIceDesc.get.call(this);
          },
          set(fn) {
            return origOnIceDesc.set.call(this, typeof fn === 'function' ? wrapIceListener(fn) : fn);
          },
        });
      }
    }

    if (!origLocalDescGetter) {
      const descNames = ['localDescription', 'currentLocalDescription', 'pendingLocalDescription'];
      origLocalDescGetter = {};
      for (const name of descNames) {
        const d = Object.getOwnPropertyDescriptor(proto, name);
        if (d && d.get) {
          origLocalDescGetter[name] = d.get;
          Object.defineProperty(proto, name, {
            configurable: true,
            enumerable: d.enumerable,
            get() {
              const val = origLocalDescGetter[name].call(this);
              if (activeFilter === 'tcp' && val && typeof val.sdp === 'string') {
                return new RTCSessionDescription({ type: val.type, sdp: stripUdpCandidatesFromSdp(val.sdp) });
              }
              return val;
            },
          });
        }
      }
    }

    activeFilter = mode === 'tcp' ? 'tcp' : null;
  }

  function clearCandidateFilter() {
    activeFilter = null;
  }

  function buildConnectOptions(mode, serverTurnServers = []) {
    const opts = { autoSubscribe: true };
    const turnList = Array.isArray(serverTurnServers) ? serverTurnServers : [];

    // Strip duplicate turns:...?transport=udp URLs since Chromium falls back to TCP/TLS and doubles allocations
    const cleanTurnList = turnList
      .map((s) => {
        const rawUrls = Array.isArray(s.urls) ? s.urls : [s.urls];
        const urls = rawUrls.filter(
          (u) => typeof u === 'string' && !(u.startsWith('turns:') && u.includes('transport=udp'))
        );
        return urls.length ? { ...s, urls } : null;
      })
      .filter(Boolean);

    if (mode === 'tls') {
      if (cleanTurnList.length > 0) {
        installTcpCandidateFilter(null);
        opts.rtcConfig = {
          iceTransportPolicy: 'relay',
          iceServers: cleanTurnList,
        };
      } else {
        // Graceful fallback to strict TCP-only ICE/TCP when TURN/TLS is not configured
        installTcpCandidateFilter('tcp');
        opts.rtcConfig = {
          iceTransportPolicy: 'all',
        };
      }
      return { connectOptions: opts, usedFallbackTcp: cleanTurnList.length === 0 };
    }

    if (mode === 'tcp') {
      installTcpCandidateFilter('tcp');
      opts.rtcConfig = {
        iceTransportPolicy: 'all',
      };
      return { connectOptions: opts, usedFallbackTcp: false };
    }

    // auto: keep direct UDP/ICE clean — do NOT force TCP/TLS relay credentials into auto mode
    clearCandidateFilter();
    return { connectOptions: opts, usedFallbackTcp: false };
  }

  function getBitrateTier(mode, peerCount = 2) {
    const count = Math.max(1, Number(peerCount) || 2);
    const isRelay = mode === 'tcp' || mode === 'tls';
    if (count >= 8) {
      return isRelay
        ? { maxBitrate: 260_000, maxFramerate: 12, screenBitrate: 900_000, screenFps: 10 }
        : { maxBitrate: 350_000, maxFramerate: 15, screenBitrate: 1_200_000, screenFps: 12 };
    }
    if (count >= 5) {
      return isRelay
        ? { maxBitrate: 400_000, maxFramerate: 16, screenBitrate: 1_100_000, screenFps: 12 }
        : { maxBitrate: 550_000, maxFramerate: 20, screenBitrate: 1_500_000, screenFps: 15 };
    }
    return isRelay
      ? { maxBitrate: 650_000, maxFramerate: 20, screenBitrate: 1_200_000, screenFps: 15 }
      : { maxBitrate: 900_000, maxFramerate: 24, screenBitrate: 1_800_000, screenFps: 15 };
  }

  function tunePublishDefaults(mode, baseDefaults, peerCount = 2) {
    const tier = getBitrateTier(mode, peerCount);
    const isRelay = mode === 'tcp' || mode === 'tls';
    // Disable 3-layer simulcast so clients upload once and 2 vCPU / 4 GB RAM servers stay light up to 10 peers
    return {
      ...baseDefaults,
      simulcast: false,
      videoEncoding: { maxBitrate: tier.maxBitrate, maxFramerate: tier.maxFramerate },
      screenShareEncoding: { maxBitrate: tier.screenBitrate, maxFramerate: tier.screenFps },
      dtx: true,
      red: !isRelay,
    };
  }

  function classifyNetworkError(err, engine = 'livekit', transportMode = 'auto') {
    const raw = String(err?.message || err || '').toLowerCase();
    const modeLabel = String(transportMode || 'auto').toUpperCase();
    if (raw.includes('blocked') && raw.includes('turn')) {
      return `Network blocked TURN relay (${modeLabel}). Check your firewall or switch protocol.`;
    }
    if (engine === 'p2p') {
      return 'Direct P2P failed (strict NAT or firewall). Ask the host to switch to LiveKit or TURN.';
    }
    if (engine === 'turn' && transportMode === 'tls') {
      return 'Could not reach TURN/TLS relay (port 18901/TLS blocked). Ask the host to switch to Auto/TCP or check firewall.';
    }
    if (engine === 'turn' && transportMode === 'tcp') {
      return 'Could not connect via TURN/TCP. Check firewall or ask the host to switch to LiveKit.';
    }
    if (engine === 'turn') {
      return 'TURN relay connection failed on your network. Try switching to TCP/TLS or ask the host to use LiveKit.';
    }
    if (transportMode === 'tls') {
      return 'Network blocked the room TLS relay mode. Check firewall or ask the host to switch to Auto.';
    }
    if (transportMode === 'tcp') {
      return 'ICE/TCP connection failed on your network. Check firewall or ask the host to switch to Auto.';
    }
    if (raw.includes('websocket') || raw.includes('signaling') || raw.includes('closed before')) {
      return 'Could not reach room signaling server. Check your internet connection or VPN/firewall.';
    }
    return `Could not sync with room protocol (${engine.toUpperCase()} · ${modeLabel}). Check your network or firewall.`;
  }

  global.WebinarTransport = {
    MODES,
    resolveEffectiveMode,
    buildConnectOptions,
    tunePublishDefaults,
    getBitrateTier,
    classifyNetworkError,
    clearCandidateFilter,
  };
})(window);
