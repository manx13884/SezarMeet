const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  ipcMain,
  protocol,
  session,
  desktopCapturer,
  globalShortcut,
  nativeImage,
  clipboard,
  Notification,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const APP_SCHEME = 'app';
const APP_HOST = 'sezarmeet';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const SHARED_DIR = path.join(__dirname, 'shared');
const RENDERER_DIR = path.join(__dirname, 'renderer');
const BUILD_DIR = path.join(__dirname, '..', 'build');

const ALLOWED_EXACT_API_PATHS = new Set([
  '/api/health',
  '/api/config',
  '/api/token',
  '/api/turn/session',
  '/api/auth/pair',
  '/api/auth/setup-admin',
  '/api/auth/login',
  '/api/auth/me',
  '/api/auth/change-password',
  '/api/auth/logout',
  '/api/host/lock',
  '/api/host/mute',
  '/api/host/mute-all',
  '/api/host/kick',
  '/api/invites',
  '/api/invites/check',
  '/api/messages/pubkey',
  '/api/messages/peers',
  '/api/messages/send',
  '/api/messages/inbox',
  '/api/rooms',
  '/api/calls/ring',
  '/api/calls/ring-group',
  '/api/calls/answer',
  '/api/calls/decline',
  '/api/calls/cancel',
  '/api/profile/avatar',
  '/api/admin/users',
  '/api/admin/pairing/rotate',
]);

const ALLOWED_PATTERN_API_PATHS = [
  /^\/api\/invites\/[a-zA-Z0-9_-]{1,80}$/,
  /^\/api\/rooms\/[a-zA-Z0-9_-]{1,80}$/,
  /^\/api\/rooms\/[a-zA-Z0-9_-]{1,80}\/update$/,
  /^\/api\/rooms\/[a-zA-Z0-9_-]{1,80}\/members$/,
  /^\/api\/rooms\/[a-zA-Z0-9_-]{1,80}\/members\/[a-zA-Z0-9_-]{1,80}$/,
  /^\/api\/rooms\/[a-zA-Z0-9_-]{1,80}\/request-key$/,
  /^\/api\/rooms\/[a-zA-Z0-9_-]{1,80}\/share-key$/,
  /^\/api\/users\/[a-zA-Z0-9_-]{1,80}\/avatar$/,
  /^\/api\/admin\/users\/[a-zA-Z0-9_-]{1,80}$/,
  /^\/api\/admin\/users\/[a-zA-Z0-9_-]{1,80}\/update$/,
  /^\/api\/admin\/users\/[a-zA-Z0-9_-]{1,80}\/reset-password$/,
];

const FORBIDDEN_E2EE_FIELDS = [
  'e2eeKey',
  'e2ee_key',
  'encryptionKey',
  'encryption_key',
  'sharedKey',
  'shared_key',
  'roomKey',
  'room_key',
  'passphrase',
  'secretKey',
  'secret_key',
  'privateKey',
  'private_key',
];

const FORBIDDEN_PLAINTEXT_MSG_FIELDS = ['text', 'message', 'body', 'content', 'plaintext'];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.webp': 'image/webp',
};

// Must be called before app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

let mainWindow = null;
let tray = null;
let isQuitting = false;
let pendingDisplaySource = null; // { id, audio, audioOnly }
let pendingDeepLink = null;
let callState = { inRoom: false, micOn: true, camOn: true };

// ==================== PREFERENCES (NO PASSWORDS OR E2EE KEYS EVER STORED) ====================
function prefsPath() {
  return path.join(app.getPath('userData'), 'prefs.json');
}

function loadPrefs() {
  try {
    const raw = fs.readFileSync(prefsPath(), 'utf8');
    const data = JSON.parse(raw);
    return {
      serverUrl: typeof data.serverUrl === 'string' ? data.serverUrl : '',
      displayName: typeof data.displayName === 'string' ? data.displayName.slice(0, 40) : '',
      lastRoom: typeof data.lastRoom === 'string' ? data.lastRoom.slice(0, 48) : 'team-room',
      minimizeToTray: Boolean(data.minimizeToTray),
      transportOverride:
        data.transportOverride === 'auto' || data.transportOverride === 'tcp' || data.transportOverride === 'tls'
          ? data.transportOverride
          : '',
      deviceToken: typeof data.deviceToken === 'string' ? data.deviceToken.slice(0, 512) : '',
      sessionToken: typeof data.sessionToken === 'string' ? data.sessionToken.slice(0, 512) : '',
    };
  } catch {
    return {
      serverUrl: '',
      displayName: '',
      lastRoom: 'team-room',
      minimizeToTray: false,
      transportOverride: '',
      deviceToken: '',
      sessionToken: '',
    };
  }
}

function savePrefs(partial) {
  const current = loadPrefs();
  const nextServerUrl =
    typeof partial?.serverUrl === 'string' ? partial.serverUrl.trim().slice(0, 200) : current.serverUrl;
  const serverChanged = Boolean(nextServerUrl !== current.serverUrl && partial && 'serverUrl' in partial);
  const next = {
    serverUrl: nextServerUrl,
    displayName: typeof partial?.displayName === 'string' ? partial.displayName.trim().slice(0, 40) : current.displayName,
    lastRoom: typeof partial?.lastRoom === 'string' ? partial.lastRoom.trim().toLowerCase().slice(0, 48) : current.lastRoom,
    minimizeToTray: typeof partial?.minimizeToTray === 'boolean' ? partial.minimizeToTray : current.minimizeToTray,
    transportOverride:
      partial && 'transportOverride' in partial
        ? (partial.transportOverride === 'auto' || partial.transportOverride === 'tcp' || partial.transportOverride === 'tls'
          ? partial.transportOverride
          : '')
        : current.transportOverride,
    // Reset server-scoped tokens if the server URL changes
    deviceToken: serverChanged
      ? ''
      : (typeof partial?.deviceToken === 'string' ? partial.deviceToken.slice(0, 512) : current.deviceToken),
    sessionToken: serverChanged
      ? ''
      : (typeof partial?.sessionToken === 'string' ? partial.sessionToken.slice(0, 512) : current.sessionToken),
  };
  try {
    fs.mkdirSync(path.dirname(prefsPath()), { recursive: true });
    fs.writeFileSync(prefsPath(), JSON.stringify(next, null, 2), { mode: 0o600 });
  } catch {}
  return next;
}

// ==================== SAFE URL VALIDATION ====================
function normalizeServerOrigin(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('Server URL is required.');
  }
  let candidate = rawUrl.trim();
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  const parsed = new URL(candidate);
  const isLoopback = ['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    throw new Error('Only HTTPS server URLs are allowed (HTTP is restricted to localhost).');
  }
  return parsed.origin;
}

function isAllowedApiPathname(pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith('/api/') || pathname.includes('..')) {
    return false;
  }
  if (ALLOWED_EXACT_API_PATHS.has(pathname)) return true;
  return ALLOWED_PATTERN_API_PATHS.some((re) => re.test(pathname));
}

function extractDeepLink(argv) {
  return argv.find((a) => typeof a === 'string' && a.startsWith('sezarmeet://')) || null;
}

function parseDeepLink(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'sezarmeet:') return null;
    const hashParams = new URLSearchParams((u.hash || '').replace(/^#/, ''));
    return {
      serverUrl: u.searchParams.get('server') || '',
      room: u.searchParams.get('room') || '',
      inviteToken: u.searchParams.get('invite') || '',
      key: hashParams.get('k') || '',
    };
  } catch {
    return null;
  }
}

// ==================== LOCAL PRIVILEGED PROTOCOL ====================
const staticAssetCache = new Map();

function registerAppProtocol() {
  protocol.handle(APP_SCHEME, (request) => {
    const reqUrl = new URL(request.url);
    if (reqUrl.hostname !== APP_HOST) {
      return new Response('Forbidden', { status: 403 });
    }
    let relPath = decodeURIComponent(reqUrl.pathname || '/');
    if (relPath === '/' || relPath === '') relPath = '/index.html';

    let baseDir = RENDERER_DIR;
    let subPath = relPath.replace(/^\/+/, '');
    if (subPath.startsWith('vendor/')) {
      baseDir = SHARED_DIR;
    } else if (subPath.startsWith('shared/')) {
      baseDir = SHARED_DIR;
      subPath = subPath.slice('shared/'.length);
    }

    const fullPath = path.resolve(baseDir, subPath);
    if (!fullPath.startsWith(baseDir + path.sep)) {
      return new Response('Forbidden', { status: 403 });
    }

    let cached = staticAssetCache.get(fullPath);
    if (!cached) {
      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        return new Response('Not found', { status: 404 });
      }
      const ext = path.extname(fullPath).toLowerCase();
      cached = {
        contentType: MIME_TYPES[ext] || 'application/octet-stream',
        data: fs.readFileSync(fullPath),
      };
      staticAssetCache.set(fullPath, cached);
    }

    return new Response(cached.data, {
      status: 200,
      headers: {
        'Content-Type': cached.contentType,
        'Content-Security-Policy':
          "default-src 'self' app:; script-src 'self' app:; worker-src 'self' app: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' app: ws: wss:; img-src 'self' app: data: blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'",
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
    });
  });
}

// ==================== WINDOW & TRAY ====================
function getIconPath(name) {
  const p = path.join(BUILD_DIR, name);
  return fs.existsSync(p) ? p : undefined;
}

function updateTrayMenu() {
  if (!tray) return;
  const items = [
    { label: 'Open SezarMeet', click: () => showWindow() },
    { type: 'separator' },
    {
      label: callState.micOn ? 'Mute Microphone (Ctrl+Shift+M)' : 'Unmute Microphone (Ctrl+Shift+M)',
      enabled: callState.inRoom,
      click: () => mainWindow?.webContents.send('shortcut:toggle-mic'),
    },
    {
      label: callState.camOn ? 'Turn Off Camera (Ctrl+Shift+V)' : 'Turn On Camera (Ctrl+Shift+V)',
      enabled: callState.inRoom,
      click: () => mainWindow?.webContents.send('shortcut:toggle-cam'),
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ];
  tray.setContextMenu(Menu.buildFromTemplate(items));
  tray.setToolTip(callState.inRoom ? 'SezarMeet — In E2EE session' : 'SezarMeet — Ready');
}

function createTray() {
  const iconFile = getIconPath('tray.png') || getIconPath('icon.png');
  if (!iconFile) return;
  try {
    const img = nativeImage.createFromPath(iconFile).resize({ width: 16, height: 16 });
    tray = new Tray(img);
    tray.on('click', () => showWindow());
    updateTrayMenu();
  } catch {
    tray = null;
  }
}

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createMainWindow() {
  const iconFile = getIconPath(process.platform === 'win32' ? 'icon.ico' : 'icon.png');

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 620,
    minHeight: 480,
    frame: false,
    backgroundColor: '#0c0f14',
    show: false,
    icon: iconFile,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (ev, targetUrl) => {
    if (!targetUrl.startsWith(APP_ORIGIN)) {
      ev.preventDefault();
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (pendingDeepLink) {
      mainWindow.webContents.send('deeplink:open', pendingDeepLink);
      pendingDeepLink = null;
    }
  });

  mainWindow.on('maximize', () => mainWindow?.webContents.send('window:maximize-changed', true));
  mainWindow.on('unmaximize', () => mainWindow?.webContents.send('window:maximize-changed', false));

  mainWindow.on('close', (ev) => {
    const prefs = loadPrefs();
    if (!isQuitting && tray && prefs.minimizeToTray) {
      ev.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.loadURL(`${APP_ORIGIN}/index.html`);
}

// ==================== PERMISSIONS & DISPLAY CAPTURE ====================
function configureSessionSecurity() {
  const ses = session.defaultSession;
  const allowedPermissions = new Set([
    'media',
    'display-capture',
    'clipboard-read',
    'clipboard-sanitized-write',
  ]);

  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(allowedPermissions.has(permission));
  });

  ses.setPermissionCheckHandler((_wc, permission) => {
    return allowedPermissions.has(permission);
  });

  // Hook getDisplayMedia to our native desktopCapturer source picker (supports standalone system audio on Windows)
  ses.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const selected = pendingDisplaySource;
      pendingDisplaySource = null;
      if (!selected || !selected.id) {
        callback({});
        return;
      }
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      let match = null;
      if (selected.id === 'primary-screen') {
        match = sources.find((s) => s.id.startsWith('screen:')) || sources[0];
      } else {
        match = sources.find((s) => s.id === selected.id);
      }
      if (!match) {
        callback({});
        return;
      }
      const result = { video: match };
      if ((selected.audio || selected.audioOnly) && process.platform === 'win32') {
        result.audio = 'loopback';
      }
      callback(result);
    } catch {
      callback({});
    }
  });
}

// ==================== IPC HANDLERS ====================
function registerIpcHandlers() {
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:toggle-maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });
  ipcMain.handle('window:is-maximized', () => Boolean(mainWindow?.isMaximized()));
  ipcMain.handle('window:close', () => mainWindow?.close());

  ipcMain.handle('window:set-content-protection', (_ev, enabled) => {
    try {
      if (mainWindow && typeof mainWindow.setContentProtection === 'function') {
        mainWindow.setContentProtection(Boolean(enabled));
        return true;
      }
    } catch {}
    return false;
  });

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    supportsLoopbackAudio: process.platform === 'win32',
    mediaSourceId: (() => { try { return mainWindow?.getMediaSourceId?.() || ''; } catch { return ''; } })(),
  }));

  ipcMain.handle('prefs:get', () => loadPrefs());
  ipcMain.handle('prefs:set', (_ev, partial) => savePrefs(partial));

  ipcMain.handle('clipboard:write', (_ev, text) => {
    if (typeof text !== 'string') return false;
    clipboard.writeText(text);
    return true;
  });

  ipcMain.handle('call:state', (_ev, next) => {
    callState = {
      inRoom: Boolean(next?.inRoom),
      micOn: next?.micOn !== false,
      camOn: next?.camOn !== false,
    };
    updateTrayMenu();
  });

  ipcMain.handle('screen:list-sources', async () => {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 240, height: 135 },
      fetchWindowIcons: true,
    });
    return sources.map((s) => ({
      id: s.id,
      name: s.name,
      kind: s.id.startsWith('screen:') ? 'screen' : 'window',
      thumbnail: s.thumbnail.isEmpty() ? '' : `data:image/jpeg;base64,${s.thumbnail.toJPEG(68).toString('base64')}`,
      appIcon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.resize({ width: 16, height: 16 }).toDataURL() : '',
    }));
  });

  ipcMain.handle('notify:show', (_ev, payload) => {
    try {
      if (Notification && Notification.isSupported()) {
        const n = new Notification({
          title: String(payload?.title || 'SezarMeet').slice(0, 60),
          body: String(payload?.body || '').slice(0, 140),
        });
        n.on('click', () => showWindow());
        n.show();
      }
      if (mainWindow && !mainWindow.isFocused()) showWindow();
    } catch {}
    return true;
  });

  ipcMain.handle('screen:select-source', (_ev, selection) => {
    if (!selection || typeof selection.id !== 'string' || !selection.id) {
      pendingDisplaySource = null;
      return false;
    }
    pendingDisplaySource = {
      id: selection.id,
      audio: Boolean(selection.audio),
      audioOnly: Boolean(selection.audioOnly),
    };
    return true;
  });

  ipcMain.handle('screen:clear-source', () => {
    pendingDisplaySource = null;
    return true;
  });

  // Zero-knowledge main-process API bridge (no CORS needed on the user's server)
  ipcMain.handle('api:request', async (_ev, payload) => {
    try {
      const origin = normalizeServerOrigin(payload?.serverUrl);
      const rawPath = typeof payload?.path === 'string' ? payload.path : '';
      let targetUrl;
      try {
        targetUrl = new URL(rawPath, origin);
      } catch {
        return { ok: false, status: 400, data: { error: 'Invalid API path.' } };
      }
      if (targetUrl.origin !== origin || !isAllowedApiPathname(targetUrl.pathname)) {
        return { ok: false, status: 400, data: { error: 'Endpoint not allowed.' } };
      }

      const allowedMethods = ['GET', 'POST', 'DELETE'];
      const method = allowedMethods.includes(payload?.method) ? payload.method : 'GET';
      const headers = { Accept: 'application/json' };
      if (typeof payload?.authorization === 'string' && payload.authorization.startsWith('Bearer ')) {
        const cleanAuth = payload.authorization.replace(/[\r\n]/g, '').slice(0, 600);
        headers.Authorization = cleanAuth;
      }
      if (typeof payload?.deviceToken === 'string' && payload.deviceToken.trim()) {
        headers['X-Device-Token'] = payload.deviceToken.replace(/[\r\n]/g, '').trim().slice(0, 512);
      }

      let bodyStr;
      if (method === 'POST' && payload?.body && typeof payload.body === 'object') {
        for (const field of FORBIDDEN_E2EE_FIELDS) {
          if (Object.prototype.hasOwnProperty.call(payload.body, field)) {
            return {
              ok: false,
              status: 400,
              data: { error: 'E2EE encryption keys must never be sent to the server.' },
            };
          }
        }
        if (targetUrl.pathname === '/api/messages/send') {
          for (const field of FORBIDDEN_PLAINTEXT_MSG_FIELDS) {
            if (Object.prototype.hasOwnProperty.call(payload.body, field)) {
              return {
                ok: false,
                status: 400,
                data: { error: 'Plaintext messages are forbidden. Encrypt client-side first.' },
              };
            }
          }
        }
        headers['Content-Type'] = 'application/json';
        bodyStr = JSON.stringify(payload.body);
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 12_000);
      let res;
      try {
        res = await fetch(targetUrl.toString(), {
          method,
          headers,
          body: bodyStr,
          redirect: 'error',
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      const msg = err?.name === 'AbortError'
        ? 'Server request timed out.'
        : (err?.message || 'Unable to reach server.');
      return { ok: false, status: 0, data: { error: msg } };
    }
  });

  ipcMain.handle('api:upload-avatar', async (_ev, payload) => {
    try {
      const origin = normalizeServerOrigin(payload?.serverUrl);
      const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
      const mime = allowedTypes.includes(payload?.mime) ? payload.mime : 'application/octet-stream';
      const bytes = payload?.bytes instanceof Uint8Array
        ? payload.bytes
        : (payload?.bytes instanceof ArrayBuffer ? new Uint8Array(payload.bytes) : null);
      if (!bytes || bytes.byteLength === 0) {
        return { ok: false, status: 400, data: { error: 'Avatar image payload is empty.' } };
      }
      if (bytes.byteLength > 4 * 1024 * 1024) {
        return { ok: false, status: 413, data: { error: 'Avatar must be 4 MB or smaller.' } };
      }
      const headers = { 'Content-Type': mime, Accept: 'application/json' };
      if (typeof payload?.authorization === 'string' && payload.authorization.startsWith('Bearer ')) {
        headers.Authorization = payload.authorization.replace(/[\r\n]/g, '').slice(0, 600);
      }
      const targetUrl = new URL('/api/profile/avatar', origin);
      const res = await fetch(targetUrl.toString(), {
        method: 'POST',
        headers,
        body: Buffer.from(bytes),
        redirect: 'error',
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      return { ok: false, status: 0, data: { error: err?.message || 'Avatar upload failed.' } };
    }
  });

  ipcMain.handle('api:fetch-avatar', async (_ev, payload) => {
    try {
      const origin = normalizeServerOrigin(payload?.serverUrl);
      const uid = String(payload?.userId || '');
      if (!/^usr_[a-f0-9]{12}$/.test(uid)) return { ok: false, status: 404 };
      const v = Number(payload?.updatedAt || 0) || 0;
      const headers = {};
      if (typeof payload?.authorization === 'string' && payload.authorization.startsWith('Bearer ')) {
        headers.Authorization = payload.authorization.replace(/[\r\n]/g, '').slice(0, 600);
      }
      const targetUrl = new URL(`/api/users/${encodeURIComponent(uid)}/avatar?v=${v}`, origin);
      const res = await fetch(targetUrl.toString(), { method: 'GET', headers, redirect: 'error' });
      if (!res.ok) return { ok: false, status: res.status };
      const mime = res.headers.get('content-type') || 'image/png';
      const arr = new Uint8Array(await res.arrayBuffer());
      return { ok: true, status: 200, mime, bytes: arr };
    } catch {
      return { ok: false, status: 0 };
    }
  });
}

function registerShortcuts() {
  try {
    globalShortcut.register('CommandOrControl+Shift+M', () => {
      if (callState.inRoom) mainWindow?.webContents.send('shortcut:toggle-mic');
    });
    globalShortcut.register('CommandOrControl+Shift+V', () => {
      if (callState.inRoom) mainWindow?.webContents.send('shortcut:toggle-cam');
    });
  } catch {}
}

// ==================== LIFECYCLE ====================
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  pendingDeepLink = parseDeepLink(extractDeepLink(process.argv));

  app.on('second-instance', (_ev, argv) => {
    const link = parseDeepLink(extractDeepLink(argv));
    showWindow();
    if (link && mainWindow) {
      mainWindow.webContents.send('deeplink:open', link);
    }
  });

  app.on('open-url', (ev, url) => {
    ev.preventDefault();
    const link = parseDeepLink(url);
    if (link && mainWindow) {
      showWindow();
      mainWindow.webContents.send('deeplink:open', link);
    } else if (link) {
      pendingDeepLink = link;
    }
  });

  app.whenReady().then(() => {
    if (app.isPackaged) {
      try { app.setAsDefaultProtocolClient('sezarmeet'); } catch {}
    }
    Menu.setApplicationMenu(null);
    registerAppProtocol();
    configureSessionSecurity();
    registerIpcHandlers();
    createTray();
    createMainWindow();
    registerShortcuts();
  });

  app.on('before-quit', () => {
    isQuitting = true;
    globalShortcut.unregisterAll();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
