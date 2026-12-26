const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopAPI', {
  isDesktop: true,
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowToggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
  windowIsMaximized: () => ipcRenderer.invoke('window:is-maximized'),
  windowClose: () => ipcRenderer.invoke('window:close'),
  setContentProtection: (enabled) => ipcRenderer.invoke('window:set-content-protection', Boolean(enabled)),
  onMaximizeChanged: (cb) => ipcRenderer.on('window:maximize-changed', (_ev, max) => cb(Boolean(max))),

  getAppInfo: () => ipcRenderer.invoke('app:info'),
  getPrefs: () => ipcRenderer.invoke('prefs:get'),
  setPrefs: (partial) => ipcRenderer.invoke('prefs:set', partial),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', String(text)),
  setCallState: (state) => ipcRenderer.invoke('call:state', state),

  apiRequest: (payload) => ipcRenderer.invoke('api:request', payload),
  uploadAvatar: (payload) => ipcRenderer.invoke('api:upload-avatar', payload),
  fetchAvatar: (payload) => ipcRenderer.invoke('api:fetch-avatar', payload),

  listScreenSources: () => ipcRenderer.invoke('screen:list-sources'),
  selectScreenSource: (selection) => ipcRenderer.invoke('screen:select-source', selection),
  clearScreenSource: () => ipcRenderer.invoke('screen:clear-source'),
  showNotification: (title, body) => ipcRenderer.invoke('notify:show', { title, body }),

  onToggleMic: (cb) => ipcRenderer.on('shortcut:toggle-mic', () => cb()),
  onToggleCam: (cb) => ipcRenderer.on('shortcut:toggle-cam', () => cb()),
  onDeepLink: (cb) => ipcRenderer.on('deeplink:open', (_ev, data) => cb(data)),
});
