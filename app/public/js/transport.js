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

  function tunePublishDefaults(mode, baseDefaults) {
    if (mode === 'tcp' || mode === 'tls') {
      // Single lean stream minimizes TCP/TLS head-of-line queue buildup
      return {
        ...baseDefaults,
        simulcast: false,
        videoEncoding: { maxBitrate: 750_000, maxFramerate: 20 },
        screenShareEncoding: { maxBitrate: 1_200_000, maxFramerate: 15 },
        dtx: true,
        red: false,
      };
    }
    // Max 4-user team webinar: disable 3-layer simulcast to prevent 12x wasted upload & startup freeze
    return {
      ...baseDefaults,
      simulcast: false,
      videoEncoding: { maxBitrate: 1_100_000, maxFramerate: 24 },
      screenShareEncoding: { maxBitrate: 1_800_000, maxFramerate: 15 },
      dtx: true,
      red: true,
    };
  }

  global.WebinarTransport = {
    MODES,
    resolveEffectiveMode,
    buildConnectOptions,
    tunePublishDefaults,
    clearCandidateFilter,
  };
})(window);
