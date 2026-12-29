import crypto from 'node:crypto';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME_BYTES = 64 * 1024;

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
 * Zero-dependency RFC 6455 WebSocket hub for authenticated user presence,
 * 1:1 call ringing (carrying ONLY zero-knowledge encrypted key envelopes),
 * group room invites, and instant DM/user-list notifications.
 */
export function attachEventsHub(server, { path = '/events', verifyUserSession }) {
  /** @type {Map<string, Set<any>>} userId -> Set<socket> */
  const userSockets = new Map();

  function getOnlineUserIds() {
    return Array.from(userSockets.keys());
  }

  function isOnline(userId) {
    const s = userSockets.get(userId);
    return Boolean(s && s.size > 0);
  }

  function sendToUser(userId, obj) {
    const set = userSockets.get(userId);
    if (!set || set.size === 0) return false;
    for (const sock of set) sendJson(sock, obj);
    return true;
  }

  function broadcastAll(obj, exceptUserId = '') {
    for (const [uid, set] of userSockets.entries()) {
      if (uid === exceptUserId) continue;
      for (const sock of set) sendJson(sock, obj);
    }
  }

  function registerSocket(userId, socket) {
    const wasOnline = isOnline(userId);
    let set = userSockets.get(userId);
    if (!set) {
      set = new Set();
      userSockets.set(userId, set);
    }
    set.add(socket);
    sendJson(socket, { t: 'presence:snapshot', onlineIds: getOnlineUserIds() });
    if (!wasOnline) {
      broadcastAll({ t: 'presence:update', userId, online: true }, userId);
    }
  }

  function unregisterSocket(userId, socket) {
    const set = userSockets.get(userId);
    if (!set) return;
    set.delete(socket);
    if (set.size === 0) {
      userSockets.delete(userId);
      broadcastAll({ t: 'presence:update', userId, online: false });
    }
  }

  server.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      return;
    }
    if (url.pathname !== path) return;

    const authHeader = req.headers.authorization;
    const headerToken = typeof authHeader === 'string' && /^Bearer\s+/i.test(authHeader)
      ? authHeader.replace(/^Bearer\s+/i, '').trim()
      : '';
    const token = headerToken || url.searchParams.get('token') || '';
    const user = verifyUserSession(token);
    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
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

    registerSocket(user.id, socket);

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
    }, 25_000);
    pingTimer.unref?.();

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
          if (big > BigInt(MAX_FRAME_BYTES)) { sendClose(socket, 1009); return; }
          payloadLen = Number(big);
          offset = 10;
        }
        if (payloadLen > MAX_FRAME_BYTES) { sendClose(socket, 1009); return; }
        if (!masked) { sendClose(socket, 1002); return; }

        const totalLen = offset + 4 + payloadLen;
        if (buffer.length < totalLen) return;

        const mask = buffer.subarray(offset, offset + 4);
        const payload = Buffer.from(buffer.subarray(offset + 4, totalLen));
        buffer = buffer.subarray(totalLen);
        for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];

        alive = true;
        if (opcode === 0x8) { sendClose(socket, 1000); return; }
        if (opcode === 0x9) { try { socket.write(encodeFrame(payload, 0xA)); } catch {} continue; }
        if (opcode === 0xA) continue;
        if (opcode === 0x1) {
          // Lightweight client ping keepalive
          try {
            const msg = JSON.parse(payload.toString('utf8'));
            if (msg?.t === 'ping') sendJson(socket, { t: 'pong', ts: Date.now() });
          } catch {}
        }
      }
    }

    socket.on('data', (chunk) => {
      if (buffer.length + chunk.length > MAX_FRAME_BYTES * 2) { sendClose(socket, 1009); return; }
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : Buffer.from(chunk);
      drainBuffer();
    });

    const cleanup = () => {
      clearInterval(pingTimer);
      unregisterSocket(user.id, socket);
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  return {
    getOnlineUserIds,
    isOnline,
    sendToUser,
    broadcastAll,
  };
}
