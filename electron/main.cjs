const { app, BrowserWindow, ipcMain, dialog, protocol, shell, net, powerSaveBlocker, Menu, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');
const { JsonStore } = require('./store.cjs');
const { Library } = require('./library.cjs');
const ff = require('./ffmpeg.cjs');
const tmdb = require('./tmdb.cjs');
const { Markers } = require('./markers.cjs');
const { LanServer } = require('./lan.cjs');

app.setName('Lumora');
if (process.env.LUMORA_USER_DATA) app.setPath('userData', process.env.LUMORA_USER_DATA);
if (process.platform === 'win32') app.setAppUserModelId('app.lumora.player');

// Smoothness + codec support.
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport,CanvasOopRasterization');
app.commandLine.appendSwitch('enable-blink-features', 'AudioVideoTracks');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-component-update'); // fully local: no background update pings

protocol.registerSchemesAsPrivileged([
  { scheme: 'lumora', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true, bypassCSP: false } },
]);

if (!process.env.LUMORA_AUTOTEST && !app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;
let library = null;
let stateStore = null;
let libStore = null;
let blockerId = null;
let markers = null;
let lan = null;
const activeTranscodes = new Set();

const MIME = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/webm',
  '.ogv': 'video/ogg', '.avi': 'video/x-msvideo', '.ts': 'video/mp2t', '.m2ts': 'video/mp2t',
};

function defaultState() {
  return {
    version: 1,
    profiles: [],
    perProfile: {},
    settings: {
      tmdbKey: '',
      autoplayPreviews: true,
      autoplayNext: true,
      previewSound: false,
      subtitleSize: 'medium',
      subtitleStyle: 'classic',
      preferredSubLang: '',
      volume: 1,
      reduceMotion: false,
    },
  };
}

function streamFile(file, request) {
  const stat = fs.statSync(file);
  const size = stat.size;
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = request.headers.get('range');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m && m[1] ? parseInt(m[1], 10) : 0;
    let end = m && m[2] ? parseInt(m[2], 10) : size - 1;
    if (!m || !m[1]) {
      // suffix range: bytes=-500
      if (m && m[2]) { start = Math.max(0, size - parseInt(m[2], 10)); end = size - 1; }
    }
    if (start >= size || end >= size) {
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
    }
    const stream = fs.createReadStream(file, { start, end, highWaterMark: 1024 * 1024 }).on('error', () => {});
    return new Response(Readable.toWeb(stream), {
      status: 206,
      headers: {
        'content-type': type,
        'accept-ranges': 'bytes',
        'content-length': String(end - start + 1),
        'content-range': `bytes ${start}-${end}/${size}`,
        'cache-control': 'no-store',
      },
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file, { highWaterMark: 1024 * 1024 }).on('error', () => {})), {
    status: 200,
    headers: { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': String(size) },
  });
}

function transcodeResponse(file, url) {
  const start = Math.max(0, parseFloat(url.searchParams.get('t') || '0') || 0);
  const audio = Math.max(0, parseInt(url.searchParams.get('a') || '0', 10) || 0);
  const copyVideo = url.searchParams.get('copy') === '1';
  const proc = ff.transcode(file, { start, audio, copyVideo });
  activeTranscodes.add(proc);
  const kill = () => { try { proc.kill('SIGKILL'); } catch (_) {} activeTranscodes.delete(proc); };
  proc.on('close', () => activeTranscodes.delete(proc));
  proc.stderr.on('data', () => {});
  const body = new ReadableStream({
    start(controller) {
      proc.stdout.on('data', (chunk) => {
        try {
          controller.enqueue(new Uint8Array(chunk));
          if (controller.desiredSize <= 0) proc.stdout.pause();
        } catch (_) { kill(); }
      });
      proc.stdout.on('end', () => { try { controller.close(); } catch (_) {} });
      proc.on('error', (e) => { try { controller.error(e); } catch (_) {} });
    },
    pull() { proc.stdout.resume(); },
    cancel() { kill(); },
  }, { highWaterMark: 8 * 1024 * 1024, size: (c) => c.byteLength });
  return new Response(body, { status: 200, headers: { 'content-type': 'video/mp4', 'cache-control': 'no-store' } });
}

function registerProtocol() {
  protocol.handle('lumora', async (request) => {
    try {
      const url = new URL(request.url);
      const kind = url.hostname;
      const seg = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
      if (kind === 'img') {
        const name = path.basename(seg);
        const p = path.join(library.imgDir, name);
        if (!fs.existsSync(p)) return new Response(null, { status: 404 });
        return net.fetch(require('url').pathToFileURL(p).toString());
      }
      if (kind === 'sprite') {
        const p = path.join(library.spriteDir, path.basename(seg));
        if (!fs.existsSync(p)) return new Response(null, { status: 404 });
        return net.fetch(require('url').pathToFileURL(p).toString());
      }
      if (kind === 'media' || kind === 'transcode') {
        const f = library.fileById(seg.replace(/\..*$/, ''));
        if (!f || !fs.existsSync(f.path)) return new Response(null, { status: 404 });
        return kind === 'media' ? streamFile(f.path, request) : transcodeResponse(f.path, url);
      }
      return new Response(null, { status: 404 });
    } catch (e) {
      console.error('[protocol]', e);
      return new Response(String(e), { status: 500 });
    }
  });
}

function windowBounds() {
  const s = stateStore.get();
  const b = s.window;
  if (b && b.width && b.height) {
    const area = screen.getDisplayMatching(b).workArea;
    if (b.x >= area.x - 50 && b.y >= area.y - 50 && b.x < area.x + area.width && b.y < area.y + area.height) return b;
  }
  const area = screen.getPrimaryDisplay().workAreaSize;
  return { width: Math.min(1600, Math.round(area.width * 0.88)), height: Math.min(1000, Math.round(area.height * 0.88)) };
}

function createWindow() {
  const bounds = windowBounds();
  win = new BrowserWindow({
    ...bounds,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#06060a',
    show: false,
    title: 'Lumora',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: process.platform === 'darwin' ? undefined : { color: 'rgba(0,0,0,0)', symbolColor: '#e8e8f0', height: 40 },
    trafficLightPosition: { x: 16, y: 14 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });
  Menu.setApplicationMenu(null);
  if (stateStore.get().window && stateStore.get().window.maximized) win.maximize();

  win.once('ready-to-show', () => win.show());
  const saveBounds = () => {
    if (!win || win.isDestroyed() || win.isFullScreen()) return;
    const s = stateStore.get();
    s.window = { ...(win.isMaximized() ? (s.window || {}) : win.getBounds()), maximized: win.isMaximized() };
    stateStore.save(1000);
  };
  win.on('resize', saveBounds);
  win.on('move', saveBounds);
  win.on('enter-full-screen', () => win.webContents.send('window:fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('window:fullscreen', false));
  win.on('focus', () => win.webContents.send('window:focus', true));
  win.on('blur', () => win.webContents.send('window:focus', false));

  // Never navigate away or open popups.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const home = process.env.VITE_DEV_SERVER_URL || require('url').pathToFileURL(path.join(__dirname, '..', 'dist', 'index.html')).toString();
  win.webContents.on('will-navigate', (e, url) => {
    if (url.split('#')[0] !== home && !(process.env.VITE_DEV_SERVER_URL && url.startsWith(home))) e.preventDefault();
  });
  win.webContents.on('will-redirect', (e, url) => { if (!url.startsWith(home)) e.preventDefault(); });

  if (process.env.VITE_DEV_SERVER_URL) win.loadURL(process.env.VITE_DEV_SERVER_URL);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  if (process.env.LUMORA_AUTOTEST === 'features') require('./autotest-features.cjs')(win, { library, markers, lan, stateStore });
  else if (process.env.LUMORA_AUTOTEST) require('./autotest.cjs')(win, library);
}

// The app never needs the camera, microphone, location, notifications and so on: refuse them all.
function lockDownSession() {
  const { session } = require('electron');
  const ok = new Set(['fullscreen']);
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(ok.has(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => ok.has(perm));
  session.defaultSession.on('will-download', (e) => e.preventDefault());
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (ev) => ev.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}

function send(ch, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(ch, payload);
}

// Only the app's own page may call into the main process.
function fromApp(e) {
  const u = (e.senderFrame && e.senderFrame.url) || '';
  return !!win && e.sender === win.webContents && (u.startsWith('file://') || (process.env.VITE_DEV_SERVER_URL && u.startsWith(process.env.VITE_DEV_SERVER_URL)));
}

function registerIpc() {
  const handle = (ch, fn) => ipcMain.handle(ch, (e, ...a) => { if (!fromApp(e)) throw new Error('blocked'); return fn(e, ...a); });
  handle('app:info', async () => ({
    platform: process.platform,
    version: app.getVersion(),
    ffmpeg: await ff.checkAvailable(),
    ffmpegPath: ff.paths.FFMPEG,
    dataDir: app.getPath('userData'),
  }));
  handle('library:get', () => library.snapshot());
  handle('library:addFolder', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Add a folder to your Lumora library', properties: ['openDirectory', 'multiSelections'] });
    if (r.canceled) return false;
    for (const p of r.filePaths) await library.addFolder(p);
    return true;
  });
  handle('library:addPath', async (_e, p) => {
    if (typeof p === 'string' && fs.existsSync(p) && fs.statSync(p).isDirectory()) { await library.addFolder(p); return true; }
    return false;
  });
  handle('library:removeFolder', (_e, p) => library.removeFolder(p));
  handle('library:rescan', () => { library.scan(); return true; });
  handle('library:refreshMeta', async () => { library.clearMetadata(); library.fetchMetadata(true); return true; });
  handle('library:clearCache', () => { library.clearCache(); return true; });
  handle('state:get', () => { const { lan: _lan, ...rest } = stateStore.get(); return rest; });
  handle('state:set', (_e, s) => {
    const prev = stateStore.get();
    const oldKey = (prev.settings && prev.settings.tmdbKey) || '';
    const next = { ...s, window: prev.window, lan: prev.lan };
    stateStore.set(next);
    const newKey = (next.settings && next.settings.tmdbKey) || '';
    if (newKey !== oldKey) {
      library.setTmdbKey(newKey);
      if (newKey) library.fetchMetadata();
      else library.clearMetadata();
    }
    return true;
  });
  handle('tmdb:verify', (_e, key) => tmdb.verify(String(key || '').trim()));
  handle('sprite:get', (_e, id) => library.ensureSprite(id));
  handle('subs:get', (_e, id, key) => library.loadSubtitle(id, key).catch(() => null));
  handle('file:reveal', (_e, id) => {
    const f = library.fileById(id);
    if (f) shell.showItemInFolder(f.path);
  });
  handle('window:fullscreen', (_e, on) => {
    if (typeof on === 'boolean') win.setFullScreen(on);
    return win.isFullScreen();
  });
  handle('window:overlay', (_e, opts) => {
    try {
      if (process.platform !== 'darwin' && win.setTitleBarOverlay) win.setTitleBarOverlay({ color: 'rgba(0,0,0,0)', symbolColor: opts && opts.hidden ? 'rgba(0,0,0,0)' : '#e8e8f0', height: 40 });
    } catch (_) {}
  });
  handle('markers:get', (_e, id) => {
    const f = library.fileById(id);
    if (!f) return null;
    const m = markers.get(f.fp);
    if (!m) {
      const tid = Object.values(library.titles).find((t) => t.type === 'series' && t.episodes.includes(id));
      if (tid) markers.schedule(tid.id);
    }
    return m ? { intro: m.intro, recap: m.recap } : null;
  });
  handle('backup:export', async (_e, payload) => {
    const stamp = new Date().toISOString().slice(0, 10);
    const r = process.env.LUMORA_AUTOTEST && process.env.LUMORA_BACKUP_PATH ? { filePath: process.env.LUMORA_BACKUP_PATH } : await dialog.showSaveDialog(win, {
      title: 'Save a Lumora backup',
      defaultPath: path.join(app.getPath('documents'), `Lumora-backup-${stamp}.json`),
      filters: [{ name: 'Lumora backup', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePath) return { ok: false };
    fs.writeFileSync(r.filePath, JSON.stringify(payload, null, 1));
    return { ok: true, path: r.filePath };
  });
  handle('backup:import', async () => {
    const r = process.env.LUMORA_AUTOTEST && process.env.LUMORA_BACKUP_PATH ? { filePaths: [process.env.LUMORA_BACKUP_PATH] } : await dialog.showOpenDialog(win, { title: 'Restore a Lumora backup', properties: ['openFile'], filters: [{ name: 'Lumora backup', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths.length) return { ok: false };
    try {
      const j = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
      if (!j || j.kind !== 'lumora-backup' || !j.state || !Array.isArray(j.state.profiles) || typeof j.state.perProfile !== 'object') {
        return { ok: false, error: 'That file isn’t a Lumora backup.' };
      }
      return { ok: true, backup: j, name: path.basename(r.filePaths[0]) };
    } catch (e) {
      return { ok: false, error: 'That file couldn’t be read: ' + e.message };
    }
  });
  handle('lan:status', () => lan.status());
  handle('lan:set', async (_e, on, port) => {
    port = Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : 8484;
    if (on) { if (lan.server && lan.port !== port) lan.stop(); return lan.start(port || 8484); }
    return lan.stop();
  });
  handle('lan:newCode', () => lan.newCode());
  handle('lan:forget', () => lan.forgetDevices());
  handle('player:awake', (_e, on) => {
    if (on && blockerId == null) blockerId = powerSaveBlocker.start('prevent-display-sleep');
    if (!on && blockerId != null) { powerSaveBlocker.stop(blockerId); blockerId = null; }
  });
}

app.whenReady().then(async () => {
  const dataDir = app.getPath('userData');
  stateStore = new JsonStore(path.join(dataDir, 'state.json'), defaultState());
  const st = stateStore.get();
  st.settings = { ...defaultState().settings, ...(st.settings || {}) };
  libStore = new JsonStore(path.join(dataDir, 'library.json'), { folders: [], files: {}, titleInfo: {} });
  ff.resolveBinaries(app);
  tmdb.setFetch((...a) => net.fetch(...a));
  library = new Library({ dataDir, store: libStore });
  library.setTmdbKey(st.settings.tmdbKey);
  library.on('updated', (snap) => send('library:updated', snap));
  library.on('progress', (p) => send('library:progress', p));
  library.on('error', (msg) => send('library:error', msg));
  markers = new Markers(dataDir, library);
  markers.on('updated', (m) => send('markers:updated', { fileId: m.fileId, intro: m.markers.intro, recap: m.markers.recap }));
  library.on('updated', () => { if (library.progress.phase === 'idle' || library.progress.phase === 'metadata') { clearTimeout(markers.kick); markers.kick = setTimeout(() => markers.schedule(), 8000); } });
  lan = new LanServer({ library, stateStore, markers });
  lan.on('status', (st) => send('lan:status', st));
  lan.on('progress', (p) => send('lan:progress', p));
  lan.on('mylist', (p) => send('lan:mylist', p));
  lockDownSession();
  registerProtocol();
  registerIpc();
  if (st.settings.lanEnabled) lan.start(st.settings.lanPort || 8484);
  createWindow();
  library.startWatching();
  // Pick up changes made while the app was closed.
  setTimeout(() => { if (libStore.get().folders.length) library.scan(); }, 1500);
});

app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  if (lan) lan.stop();
  for (const p of activeTranscodes) { try { p.kill('SIGKILL'); } catch (_) {} }
  if (stateStore) stateStore.flush();
  if (libStore) libStore.flush();
});
