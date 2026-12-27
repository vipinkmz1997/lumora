const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (ch) => (cb) => {
  const h = (_e, v) => cb(v);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};

contextBridge.exposeInMainWorld('lumora', {
  info: () => ipcRenderer.invoke('app:info'),
  getLibrary: () => ipcRenderer.invoke('library:get'),
  addFolder: () => ipcRenderer.invoke('library:addFolder'),
  addPath: (p) => ipcRenderer.invoke('library:addPath', p),
  removeFolder: (p) => ipcRenderer.invoke('library:removeFolder', p),
  rescan: () => ipcRenderer.invoke('library:rescan'),
  refreshMetadata: () => ipcRenderer.invoke('library:refreshMeta'),
  clearCache: () => ipcRenderer.invoke('library:clearCache'),
  getState: () => ipcRenderer.invoke('state:get'),
  setState: (s) => ipcRenderer.invoke('state:set', s),
  verifyTmdb: (k) => ipcRenderer.invoke('tmdb:verify', k),
  getSprite: (id) => ipcRenderer.invoke('sprite:get', id),
  getSubtitle: (id, key) => ipcRenderer.invoke('subs:get', id, key),
  reveal: (id) => ipcRenderer.invoke('file:reveal', id),
  setFullscreen: (on) => ipcRenderer.invoke('window:fullscreen', on),
  setOverlay: (o) => ipcRenderer.invoke('window:overlay', o),
  keepAwake: (on) => ipcRenderer.invoke('player:awake', on),
  getMarkers: (id) => ipcRenderer.invoke('markers:get', id),
  onMarkers: on('markers:updated'),
  exportBackup: (payload) => ipcRenderer.invoke('backup:export', payload),
  importBackup: () => ipcRenderer.invoke('backup:import'),
  lanStatus: () => ipcRenderer.invoke('lan:status'),
  lanSet: (on, port) => ipcRenderer.invoke('lan:set', on, port),
  lanNewCode: () => ipcRenderer.invoke('lan:newCode'),
  lanForget: () => ipcRenderer.invoke('lan:forget'),
  onLanStatus: on('lan:status'),
  onLanProgress: on('lan:progress'),
  onLanMyList: on('lan:mylist'),
  answerRemote: (id, allow) => ipcRenderer.invoke('remote:answer', id, allow),
  revokeRemote: (id) => ipcRenderer.invoke('remote:revoke', id),
  remoteState: (st) => ipcRenderer.send('remote:state', st),
  onRemoteRequest: on('remote:request'),
  onRemoteCmd: on('remote:cmd'),
  onLibrary: on('library:updated'),
  onProgress: on('library:progress'),
  onError: on('library:error'),
  onFullscreen: on('window:fullscreen'),
  onFocus: on('window:focus'),
  pathForFile: (f) => { try { return webUtils.getPathForFile(f); } catch (_) { return null; } },
  platform: process.platform,
});
