/* Transport mode manager for restrictive networks (auto UDP / TCP Direct / TCP+TLS Relay) */
(function (global) {
  'use strict';

  const MODES = {
    auto: {
      id: 'auto',
      label: 'Auto (UDP Direct)',
      desc: 'Lowest latency over UDP with automatic ICE/TCP fallback.',
    },
    tcp: {
      id: 'tcp',
      label: 'TCP Only (ICE/TCP)',
      desc: 'Forces media over TCP without TURN relay overhead (for UDP-blocked networks).',
    },
    tls: {
      id: 'tls',
      label: 'TCP/TLS (Port 443)',
      desc: 'Encapsulates media inside TLS over port 443 via TURN/TLS (looks like standard HTTPS traffic).',
    },
  };

  let origAddIceCandidate = null;
  let activeFilter = null;

  function resolveEffectiveMode(userOverride, serverPolicy) {
    const valid = (m) => (m === 'auto' || m === 'tcp' || m === 'tls' ? m : '');
    const override = valid(userOverride);
    const serverDefault = valid(serverPolicy?.defaultMode) || 'auto';
    // User manual override ALWAYS wins if explicitly selected; otherwise apply server default/forced mode
    if (override) return override;
    return serverDefault;
  }

  function installTcpCandidateFilter(mode) {
    if (!global.RTCPeerConnection) return;
    if (!origAddIceCandidate) {
      origAddIceCandidate = global.RTCPeerConnection.prototype.addIceCandidate;
      global.RTCPeerConnection.prototype.addIceCandidate = function (candidate) {
        if (activeFilter === 'tcp' && candidate && typeof candidate.candidate === 'string') {
          const c = candidate.candidate.toLowerCase();
          // Allow TCP candidates (and empty end-of-candidates signal); drop UDP host/srflx candidates
          if (c.includes(' udp ') && !c.includes(' tcp ')) {
            return Promise.resolve();
          }
        }
        return origAddIceCandidate.apply(this, arguments);
      };
    }
    activeFilter = mode === 'tcp' ? 'tcp' : null;
  }

  function clearCandidateFilter() {
    activeFilter = null;
  }

  function buildConnectOptions(mode, serverTurnServers = []) {
    const opts = { autoSubscribe: true };
    const turnList = Array.isArray(serverTurnServers) ? serverTurnServers : [];

    if (mode === 'tls') {
      if (turnList.length > 0) {
        installTcpCandidateFilter(null);
        opts.rtcConfig = {
          iceTransportPolicy: 'relay',
          iceServers: turnList,
        };
      } else {
        // Graceful fallback to TCP-only if TURN/TLS is not yet configured on the server
        installTcpCandidateFilter('tcp');
        opts.rtcConfig = {
          iceTransportPolicy: 'all',
        };
      }
      return { connectOptions: opts, usedFallbackTcp: turnList.length === 0 };
    }

    if (mode === 'tcp') {
      installTcpCandidateFilter('tcp');
      opts.rtcConfig = {
        iceTransportPolicy: 'all',
      };
      return { connectOptions: opts, usedFallbackTcp: false };
    }

    // auto (UDP Direct primary + automatic fallback)
    clearCandidateFilter();
    if (turnList.length > 0) {
      opts.rtcConfig = {
        iceTransportPolicy: 'all',
        iceServers: turnList,
      };
    }
    return { connectOptions: opts, usedFallbackTcp: false };
  }

  function tunePublishDefaults(mode, baseDefaults) {
    if (mode === 'tcp' || mode === 'tls') {
      // Minimize head-of-line queue buildup over TCP/TLS while preserving crisp voice & readable screen share
      return {
        ...baseDefaults,
        videoEncoding: { maxBitrate: 900_000, maxFramerate: 24 },
        screenShareEncoding: { maxBitrate: 1_500_000, maxFramerate: 15 },
        simulcast: false,
        dtx: true,
        red: true,
      };
    }
    return baseDefaults;
  }

  global.WebinarTransport = {
    MODES,
    resolveEffectiveMode,
    buildConnectOptions,
    tunePublishDefaults,
    clearCandidateFilter,
  };
})(window);
