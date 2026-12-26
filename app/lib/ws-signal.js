import crypto from 'node:crypto';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 128 * 1024;

function encodeFrame(payloadBuf, opcode = 0x1) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

function sendJson(socket, obj) {
  if (!socket || socket.destroyed || !socket.writable) return;
  try {
    socket.write(encodeFrame(Buffer.from(JSON.stringify(obj), 'utf8'), 0x1));
  } catch {}
}

function sendClose(socket, code = 1000) {
  if (!socket || socket.destroyed || !socket.writable) return;
  try {
    const b = Buffer.allocUnsafe(2);
    b.writeUInt16BE(code, 0);
    socket.write(encodeFrame(b, 0x8));
    socket.end();
  } catch {}
}

/**
 * Zero-dependency RFC 6455 WebSocket signaling server for the WebRTC TURN/TURNS Mesh engine.
 * Relays strictly opaque peer-to-peer signaling messages (offer/answer/ICE) — never stores data or E2EE keys.
 */
export function attachTurnSignaling(server, { path = '/turn-rtc', verifyTicket, maxParticipants = 4, lockedRooms }) {
  /** @type {Map<string, Map<string, { id: string, name: string, role: string, socket: any }>>} */
  const rooms = new Map();

  function getRoomMap(room) {
    let m = rooms.get(room);
    if (!m) {
      m = new Map();
      rooms.set(room, m);
    }
    return m;
  }

  function removePeer(room, id) {
    const m = rooms.get(room);
    if (!m) return;
    const existed = m.delete(id);
    if (existed) {
      for (const peer of m.values()) {
        sendJson(peer.socket, { t: 'peer-left', id });
      }
    }
    if (m.size === 0) rooms.delete(room);
  }

  function broadcastToRoom(room, obj, exceptId = '') {
    const m = rooms.get(room);
    if (!m) return;
    for (const [pid, peer] of m.entries()) {
      if (pid === exceptId) continue;
      sendJson(peer.socket, obj);
    }
  }

  function countParticipants(room) {
    return rooms.get(room)?.size || 0;
  }

  function kickParticipant(room, targetId) {
    const m = rooms.get(room);
    const peer = m?.get(targetId);
    if (!peer) return false;
    sendJson(peer.socket, { t: 'kicked' });
    sendClose(peer.socket, 4001);
    removePeer(room, targetId);
    return true;
  }

  function muteParticipant(room, targetId, muted = true) {
    const peer = rooms.get(room)?.get(targetId);
    if (!peer) return false;
    sendJson(peer.socket, { t: 'host-mute', muted: Boolean(muted) });
    return true;
  }

  function muteAll(room, exceptId = '') {
    const m = rooms.get(room);
    if (!m) return 0;
    let count = 0;
    for (const [pid, peer] of m.entries()) {
      if (pid === exceptId) continue;
      sendJson(peer.socket, { t: 'host-mute', muted: true });
      count += 1;
    }
    return count;
  }

  server.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      socket.destroy();
      return;
    }
    if (url.pathname !== path) return;

    const ticket = url.searchParams.get('ticket') || '';
    const claims = verifyTicket(ticket);
    if (!claims) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const { r: room, i: id, n: name, role, uid = '', mp } = claims;
    const isHost = role === 'host';
    if (lockedRooms.has(room) && !isHost) {
      socket.write('HTTP/1.1 423 Locked\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const effectiveCap = Number.isInteger(mp) && mp >= 2 ? Math.min(mp, maxParticipants) : maxParticipants;
    const currentMap = getRoomMap(room);
    if (currentMap.size >= effectiveCap && !currentMap.has(id) && !isHost) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string' || !key) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    if (typeof socket.setNoDelay === 'function') socket.setNoDelay(true);

    // Replace stale socket if same identity reconnects
    const prev = currentMap.get(id);
    if (prev && prev.socket !== socket) {
      try { prev.socket.destroy(); } catch {}
    }

    const existingPeers = Array.from(currentMap.values()).map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role,
      uid: p.uid || '',
    }));

    currentMap.set(id, { id, name, role, uid: uid || '', socket });

    sendJson(socket, {
      t: 'welcome',
      id,
      room,
      role,
      uid: uid || '',
      peers: existingPeers,
    });
    broadcastToRoom(room, { t: 'peer-joined', peer: { id, name, role, uid: uid || '' } }, id);

    let buffer = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
    let alive = true;
    const pingTimer = setInterval(() => {
      if (!alive || socket.destroyed) {
        clearInterval(pingTimer);
        try { socket.destroy(); } catch {}
        return;
      }
      alive = false;
      try { socket.write(encodeFrame(Buffer.alloc(0), 0x9)); } catch {}
    }, 30_000);
    pingTimer.unref?.();

    function handleMessage(rawText) {
      let msg;
      try { msg = JSON.parse(rawText); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'signal' && typeof msg.to === 'string' && msg.data && typeof msg.data === 'object') {
        const target = rooms.get(room)?.get(msg.to);
        if (target) {
          sendJson(target.socket, { t: 'signal', from: id, data: msg.data });
        }
      } else if (msg.t === 'bye') {
        sendClose(socket, 1000);
      }
    }

    function drainBuffer() {
      while (buffer.length >= 2) {
        const b0 = buffer[0];
        const b1 = buffer[1];
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;

        if (payloadLen === 126) {
          if (buffer.length < 4) return;
          payloadLen = buffer.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (buffer.length < 10) return;
          const big = buffer.readBigUInt64BE(2);
          if (big > BigInt(MAX_FRAME_BYTES)) {
            sendClose(socket, 1009);
            return;
          }
          payloadLen = Number(big);
          offset = 10;
        }

        if (payloadLen > MAX_FRAME_BYTES) {
          sendClose(socket, 1009);
          return;
        }
        if (!masked) {
          sendClose(socket, 1002);
          return;
        }

        const totalLen = offset + 4 + payloadLen;
        if (buffer.length < totalLen) return;

        const mask = buffer.subarray(offset, offset + 4);
        const payload = Buffer.from(buffer.subarray(offset + 4, totalLen));
        buffer = buffer.subarray(totalLen);

        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= mask[i & 3];
        }

        alive = true;
        if (opcode === 0x8) {
          sendClose(socket, 1000);
          return;
        }
        if (opcode === 0x9) {
          try { socket.write(encodeFrame(payload, 0xA)); } catch {}
          continue;
        }
        if (opcode === 0xA) continue;
        if (opcode === 0x1) {
          handleMessage(payload.toString('utf8'));
        }
      }
    }

    socket.on('data', (chunk) => {
      if (buffer.length + chunk.length > MAX_FRAME_BYTES * 2) {
        sendClose(socket, 1009);
        return;
      }
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : Buffer.from(chunk);
      drainBuffer();
    });

    const cleanup = () => {
      clearInterval(pingTimer);
      removePeer(room, id);
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  function getParticipantIds(room) {
    const m = rooms.get(room);
    return m ? Array.from(m.keys()) : [];
  }

  function closeRoom(room, reason = 'escalated') {
    const m = rooms.get(room);
    if (!m) return 0;
    let count = 0;
    for (const peer of Array.from(m.values())) {
      sendJson(peer.socket, { t: 'room:closed', reason });
      sendClose(peer.socket, 4002);
      count += 1;
    }
    rooms.delete(room);
    return count;
  }

  return {
    countParticipants,
    getParticipantIds,
    closeRoom,
    kickParticipant,
    muteParticipant,
    muteAll,
    broadcastToRoom,
  };
}
