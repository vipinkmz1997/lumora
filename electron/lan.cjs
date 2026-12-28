// "Watch on other devices": a small HTTP server so phones, tablets and TVs on the same home network
// can browse and play the library in a web browser.
//
// Safety: off until the user turns it on; only answers devices with private (home-network) addresses;
// every device must first enter a 6-digit pairing code shown in the desktop app; PIN-locked and kids
// profiles keep their rules; full file paths are never sent to the browser.
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const ff = require('./ffmpeg.cjs');
const { langLabel } = require('./parse.cjs');

const WEB_DIR = path.join(__dirname, 'web');
const COOKIE = 'lumora_t';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function isPrivate(addr) {
  if (!addr) return false;
  let a = addr.replace(/^::ffff:/, '');
  if (a === '::1' || a.startsWith('127.')) return true;
  if (/^10\./.test(a) || /^192\.168\./.test(a) || /^169\.254\./.test(a)) return true;
  const m = /^172\.(\d+)\./.exec(a);
  if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  a = a.toLowerCase();
  if (a.startsWith('fe80:') || a.startsWith('fc') || a.startsWith('fd')) return true;
  return false;
}

function hostAllowed(hostHeader) {
  if (!hostHeader) return false;
  let h = hostHeader.toLowerCase();
  if (h.startsWith('[')) return true; // IPv6 literal
  h = h.replace(/:\d+$/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h === 'localhost') return true;
  if (h === os.hostname().toLowerCase()) return true;
  return /\.(local|lan|home|internal|localdomain|home\.arpa)$/.test(h);
}

function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const i of list || []) {
      if (i.family === 'IPv4' && !i.internal && isPrivate(i.address) && !/^169\.254\./.test(i.address)) out.push({ name, address: i.address });
    }
  }
  // Prefer Wi-Fi / Ethernet adapters over virtual ones (Hyper-V, VPNs, Docker).
  const rank = (n) => (/vethernet|virtual|vmware|vbox|docker|hyper|wsl|tailscale|zerotier|utun|tun|tap/i.test(n) ? 1 : 0);
  return out.sort((a, b) => rank(a.name) - rank(b.name));
}

const REMOTE_DIRECT_EXT = new Set(['.mp4', '.m4v', '.mov', '.webm']);

class LanServer extends EventEmitter {
  constructor({ library, stateStore, markers }) {
    super();
    this.library = library;
    this.stateStore = stateStore;
    this.markers = markers;
    this.server = null;
    this.port = 0;
    this.error = null;
    this.fails = new Map(); // ip -> { n, until }
    this.pairFails = []; // times of wrong pairing codes from any device (an attacker can change addresses)
    this.pinFails = new Map(); // profile id -> times of wrong PINs from any device
    this.devProcs = new Map(); // token hash -> live transcodes for that device
    this.unlocked = new Map(); // token hash -> Set(profileId)
    this.procs = new Set();
  }

  lanState() {
    const s = this.stateStore.get();
    if (!s.lan) s.lan = {};
    if (!s.lan.code) s.lan.code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    if (!s.lan.tokens) s.lan.tokens = {};
    // Forget devices that haven't been used for 180 days.
    const cutoff = Date.now() - 180 * 864e5;
    for (const [h, t] of Object.entries(s.lan.tokens)) if ((t.last || t.at || 0) < cutoff) delete s.lan.tokens[h];
    return s.lan;
  }

  status() {
    const lan = this.lanState();
    const addrs = lanAddresses();
    return {
      running: !!this.server,
      port: this.port,
      code: lan.code,
      urls: this.server ? addrs.map((a) => `http://${a.address}:${this.port}`) : [],
      devices: Object.values(lan.tokens).map((t) => ({ name: t.name, at: t.at, last: t.last })),
      error: this.error,
    };
  }

  start(port = 8484) {
    if (this.server) return Promise.resolve(this.status());
    this.error = null;
    return new Promise((resolve) => {
      const srv = http.createServer((req, res) => this.handle(req, res).catch((e) => {
        if (!res.headersSent) { res.writeHead(500); res.end('error'); }
        console.error('[lan]', e);
      }));
      srv.on('error', (e) => {
        this.error = e.code === 'EADDRINUSE' ? `Port ${port} is already used by another program. Pick another port.` : e.message;
        this.server = null;
        resolve(this.status());
        this.emit('status', this.status());
      });
      srv.listen(port, '0.0.0.0', () => {
        this.server = srv;
        this.port = port;
        resolve(this.status());
        this.emit('status', this.status());
      });
    });
  }

  stop() {
    for (const p of this.procs) { try { p.kill('SIGKILL'); } catch (_) {} }
    this.procs.clear();
    if (this.server) {
      this.server.close();
      if (this.server.closeAllConnections) this.server.closeAllConnections();
    }
    this.server = null;
    this.emit('status', this.status());
    return this.status();
  }

  newCode() {
    const lan = this.lanState();
    lan.code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    this.pairFails = [];
    this.stateStore.save();
    this.emit('status', this.status());
    return this.status();
  }

  forgetDevices() {
    const lan = this.lanState();
    lan.tokens = {};
    this.unlocked.clear();
    this.stateStore.save();
    this.emit('status', this.status());
    return this.status();
  }

  // ---------------- request handling ----------------
  tokenOf(req) {
    const c = req.headers.cookie || '';
    const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{64})`).exec(c);
    if (!m) return null;
    const h = sha(m[1]);
    const rec = this.lanState().tokens[h];
    if (!rec) return null;
    if (!rec.last || Date.now() - rec.last > 60000) { rec.last = Date.now(); this.stateStore.save(5000); }
    return h;
  }

  limited(ip) {
    const f = this.fails.get(ip);
    return f && f.until > Date.now();
  }
  // Pairing also has a limit across all addresses: 10 wrong codes in 10 minutes pauses pairing and
  // replaces the code, so guessing from many addresses doesn't help. "New code" in Settings ends the pause.
  pairPaused() {
    const now = Date.now();
    this.pairFails = this.pairFails.filter((t) => now - t < 10 * 60000);
    return this.pairFails.length >= 10;
  }
  pairFail() {
    this.pairFails.push(Date.now());
    if (this.pairFails.length === 10) {
      const lan = this.lanState();
      lan.code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      this.stateStore.save();
      this.emit('status', this.status());
    }
  }
  // A profile PIN allows 10 wrong tries per hour across all devices.
  pinLocked(pid) {
    const now = Date.now();
    const list = (this.pinFails.get(pid) || []).filter((t) => now - t < 3600000);
    this.pinFails.set(pid, list);
    return list.length >= 10;
  }
  fail(ip) {
    const f = this.fails.get(ip) || { n: 0, until: 0 };
    f.n++;
    if (f.n >= 5) { f.until = Date.now() + 5 * 60000; f.n = 0; }
    this.fails.set(ip, f);
  }

  async handle(req, res) {
    const ip = req.socket.remoteAddress;
    if (!isPrivate(ip) || !hostAllowed(req.headers.host)) { res.writeHead(403); res.end('Lumora only answers devices on your home network.'); return; }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const url = new URL(req.url, 'http://lumora.local');
    const p = url.pathname;

    if (req.method === 'GET' && (p === '/' || p === '/index.html' || p === '/app.js' || p === '/app.css' || p === '/icon.svg')) {
      const file = p === '/' ? 'index.html' : p.slice(1);
      const type = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml' }[file.split('.').pop()];
      res.writeHead(200, {
        'content-type': type,
        'cache-control': 'no-cache',
        'content-security-policy': "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'",
        'x-frame-options': 'DENY',
      });
      fs.createReadStream(path.join(WEB_DIR, file)).on('error', () => res.destroy()).pipe(res);
      return;
    }

    if (p === '/api/pair' && req.method === 'POST') {
      if (this.limited(ip)) return json(res, 429, { error: 'Too many wrong codes. Try again in a few minutes.' });
      if (this.pairPaused()) return json(res, 429, { error: 'Pairing is paused after too many wrong codes. Press “New code” in Lumora’s Settings on your computer.' });
      const body = await readJson(req);
      const lan = this.lanState();
      const given = String((body && body.code) || '').replace(/\D/g, '');
      if (given.length !== 6 || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(lan.code))) {
        this.fail(ip);
        this.pairFail();
        return json(res, 401, { error: 'That code isn’t right. Check the code in Lumora’s Settings on your computer.' });
      }
      const token = crypto.randomBytes(32).toString('hex');
      const name = String((body && body.device) || 'Browser').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 60) || 'Browser';
      lan.tokens[sha(token)] = { name, at: Date.now(), last: Date.now() };
      // Each code works once: the next device needs the new code shown in Settings.
      lan.code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      this.stateStore.save();
      this.emit('status', this.status());
      res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`);
      return json(res, 200, { ok: true });
    }

    const tok = this.tokenOf(req);
    if (p === '/api/session') return json(res, 200, { paired: !!tok });
    if (!tok) return json(res, 401, { error: 'not paired' });

    if (p === '/api/profiles') {
      const st = this.stateStore.get();
      return json(res, 200, (st.profiles || []).map((x) => ({ id: x.id, name: x.name, avatar: x.avatar || 0, kids: !!x.kids, locked: !!x.pin })));
    }
    if (p === '/api/unlock' && req.method === 'POST') {
      if (this.limited(ip)) return json(res, 429, { error: 'Too many wrong PINs. Try again in a few minutes.' });
      const body = await readJson(req);
      const prof = this.profile(body && body.profile);
      if (!prof) return json(res, 404, { error: 'No such profile' });
      if (prof.pin && this.pinLocked(prof.id)) return json(res, 429, { error: 'Too many wrong PINs for this profile. Try again in an hour, or open it on the computer.' });
      if (prof.pin && !/^\d{4}$/.test(String(body.pin || ''))) { this.fail(ip); this.pinFails.get(prof.id).push(Date.now()); return json(res, 401, { error: 'That PIN isn’t right.' }); }
      if (prof.pin && sha(`${prof.pin.salt}:${String(body.pin || '')}`) !== prof.pin.hash) { this.fail(ip); this.pinFails.get(prof.id).push(Date.now()); return json(res, 401, { error: 'That PIN isn’t right.' }); }
      if (!this.unlocked.has(tok)) this.unlocked.set(tok, new Set());
      this.unlocked.get(tok).add(prof.id);
      return json(res, 200, { ok: true });
    }

    // Artwork only needs a paired device (images are requested by <img> tags without a profile).
    const im = /^\/img\/([A-Za-z0-9_-][A-Za-z0-9._-]{0,200})$/.exec(p);
    if (im) {
      const file = path.join(this.library.imgDir, im[1]);
      if (path.dirname(file) !== path.resolve(this.library.imgDir)) return json(res, 404, { error: 'not found' });
      return sendFile(req, res, file, 'image/jpeg');
    }

    // Everything below needs a profile this device may use.
    const pid = url.searchParams.get('profile') || req.headers['x-lumora-profile'];
    const prof = this.profile(pid);
    if (!prof) return json(res, 400, { error: 'Pick a profile first' });
    if (prof.pin && !(this.unlocked.get(tok) || new Set()).has(prof.id)) return json(res, 403, { error: 'locked' });

    if (p === '/api/library') return json(res, 200, this.libraryFor(prof));
    if (p === '/api/progress' && req.method === 'POST') {
      const body = await readJson(req);
      const f = this.allowedFile(prof, body && body.fileId);
      const dur = Number(body && body.dur);
      const pos = Number(body && body.pos) || 0;
      if (f && Number.isFinite(dur) && dur > 0 && dur < 1e6) this.emit('progress', { profileId: prof.id, fileId: f.id, pos: Math.min(Math.max(0, pos), dur), dur });
      return json(res, 200, { ok: true });
    }
    if (p === '/api/mylist' && req.method === 'POST') {
      const body = await readJson(req);
      const titleId = String((body && body.titleId) || '');
      // Only titles this profile can see.
      if (!this.libraryFor(prof).titles.some((t) => t.id === titleId)) return json(res, 404, { error: 'not found' });
      this.emit('mylist', { profileId: prof.id, titleId });
      return json(res, 200, { ok: true });
    }

    let m;
    if ((m = /^\/media\/([a-f0-9]{16})$/.exec(p))) {
      const f = this.allowedFile(prof, m[1]);
      if (!f) return json(res, 404, { error: 'not found' });
      return sendFile(req, res, f.path, mimeOf(f.path));
    }
    if ((m = /^\/transcode\/([a-f0-9]{16})$/.exec(p))) {
      const f = this.allowedFile(prof, m[1]);
      if (!f) return json(res, 404, { error: 'not found' });
      // Limit live conversions: a device keeps at most 2 (a seek starts a new one before the old one
      // closes, so the oldest is stopped), and all devices together at most 4.
      const mine = this.devProcs.get(tok) || new Set();
      this.devProcs.set(tok, mine);
      while (mine.size >= 2) { const old = mine.values().next().value; mine.delete(old); try { old.kill('SIGKILL'); } catch (_) {} }
      if (this.procs.size >= 4) return json(res, 503, { error: 'The computer is already converting videos for other devices. Try again in a moment.' });
      const proc = ff.transcode(f.path, {
        start: Math.min(Math.max(0, parseFloat(url.searchParams.get('t') || '0') || 0), 1e6),
        audio: Math.min(Math.max(0, parseInt(url.searchParams.get('a') || '0', 10) || 0), 99),
        copyVideo: url.searchParams.get('copy') === '1',
      });
      this.procs.add(proc);
      mine.add(proc);
      proc.stderr.on('data', () => {});
      proc.on('error', () => {});
      proc.stdout.on('error', () => {});
      proc.on('close', () => { this.procs.delete(proc); mine.delete(proc); });
      res.writeHead(200, { 'content-type': 'video/mp4', 'cache-control': 'no-store' });
      proc.stdout.pipe(res);
      res.on('close', () => { try { proc.kill('SIGKILL'); } catch (_) {} });
      return;
    }
    if ((m = /^\/subs\/([a-f0-9]{16})\/((?:side|emb):\d+)$/.exec(p))) {
      const f = this.allowedFile(prof, m[1]);
      if (!f) return json(res, 404, { error: 'not found' });
      const txt = await this.library.loadSubtitle(f.id, m[2]).catch(() => null);
      if (!txt) return json(res, 404, { error: 'no subtitles' });
      res.writeHead(200, { 'content-type': 'text/vtt; charset=utf-8' });
      res.end(toVtt(txt));
      return;
    }
    json(res, 404, { error: 'not found' });
  }

  profile(id) {
    return (this.stateStore.get().profiles || []).find((x) => x.id === id) || null;
  }

  allowedFile(prof, id) {
    const f = id && this.library.fileById(id);
    if (!f || !fs.existsSync(f.path)) return null;
    return allows(prof, f.path) ? f : null;
  }

  libraryFor(prof) {
    const snap = this.library.snapshot();
    const st = this.stateStore.get();
    const pp = (st.perProfile && st.perProfile[prof.id]) || { progress: {}, myList: [], lastPlayed: {} };
    const img = (u) => (u ? u.replace(/^lumora:\/\/img\//, '/img/') : null);
    const titles = [];
    for (const t of Object.values(snap.titles)) {
      const ids = t.type === 'movie' ? [t.fileId] : t.episodes;
      const fl = ids.map((id) => snap.files[id]).filter(Boolean);
      if (!fl.length || !fl.some((f) => allows(prof, f.path))) continue;
      const m = t.meta || {};
      const art = fl.filter((f) => f.backdrop)[t.type === 'series' ? Math.min(2, fl.filter((f) => f.backdrop).length - 1) : 0] || fl[0];
      titles.push({
        id: t.id, type: t.type, name: m.title || t.name, year: m.year || t.year, overview: m.overview || '', genres: m.genres || [],
        rating: m.rating || null, collection: t.collection, addedAt: t.latestAt || t.addedAt,
        backdrop: img(m.backdrop || (art && art.backdrop)), thumb: img(m.backdrop || (art && (art.thumb || art.backdrop))), logo: img(m.logo),
        files: fl.map((f) => {
          const em = (m.episodes || {})[`${f.season}:${f.episode}`] || {};
          const ext = path.extname(f.name).toLowerCase();
          const mode = f.mode === 'direct' && REMOTE_DIRECT_EXT.has(ext) ? 'direct' : f.vcodec === 'h264' ? 'remux' : 'transcode';
          const pr = pp.progress[f.fp || f.id] || pp.progress[f.id];
          const mk = this.markers && this.markers.get(f.fp);
          return {
            id: f.id, season: f.season, episode: f.episode, title: em.name || f.epTitle || (f.episode ? `Episode ${f.episode}` : ''), overview: em.overview || '',
            duration: f.duration, thumb: img(f.thumb), height: f.height, mode, vcodec: f.vcodec,
            audio: (f.audio || []).map((a) => ({ index: a.index, label: a.label })), subs: (f.subs || []).map((s) => ({ key: s.key, label: s.label })),
            progress: pr ? { pos: pr.pos, dur: pr.dur, done: !!pr.done, t: pr.t } : null,
            markers: mk ? { intro: mk.intro, recap: mk.recap } : null,
          };
        }),
      });
    }
    const lastPlayed = {};
    for (const [tid, lp] of Object.entries(pp.lastPlayed || {})) lastPlayed[tid] = { fileId: lp.fileId, fp: lp.fp, t: lp.t };
    const fpToId = {};
    for (const f of Object.values(snap.files)) if (f.fp) fpToId[f.fp] = f.id;
    for (const lp of Object.values(lastPlayed)) if (lp.fp && fpToId[lp.fp]) lp.fileId = fpToId[lp.fp];
    return { profile: { id: prof.id, name: prof.name, avatar: prof.avatar || 0, kids: !!prof.kids }, titles, myList: pp.myList || [], lastPlayed, autoplayNext: !!(st.settings && st.settings.autoplayNext) };
  }
}

const normP = (p) => (p || '').replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
function allows(prof, filePath) {
  if (!prof.kids) return true;
  const fp = normP(filePath);
  return (prof.folders || []).map(normP).some((a) => fp === a || fp.startsWith(a + '/'));
}

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readJson(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (d) => { b += d; if (b.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (_) { resolve({}); } });
    req.on('error', () => resolve({}));
    req.on('close', () => resolve({}));
  });
}

function mimeOf(file) {
  return { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/webm' }[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

function sendFile(req, res, file, type) {
  let st;
  try { st = fs.statSync(file); } catch (_) { return json(res, 404, { error: 'not found' }); }
  if (!st.isFile()) return json(res, 404, { error: 'not found' });
  // A file that is moved, deleted or locked while it streams must not take the app down.
  const pipe = (s) => { s.on('error', () => res.destroy()); s.pipe(res); };
  const size = st.size;
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m && m[1] ? parseInt(m[1], 10) : 0;
    let end = m && m[2] ? parseInt(m[2], 10) : size - 1;
    if (m && !m[1] && m[2]) { start = Math.max(0, size - parseInt(m[2], 10)); end = size - 1; }
    end = Math.min(end, size - 1);
    if (start >= size || start > end) { res.writeHead(416, { 'content-range': `bytes */${size}` }); res.end(); return; }
    res.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${size}`, 'cache-control': 'no-store' });
    pipe(fs.createReadStream(file, { start, end, highWaterMark: 1 << 20 }));
    return;
  }
  res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': size, 'cache-control': type.startsWith('image') ? 'max-age=86400' : 'no-store' });
  pipe(fs.createReadStream(file, { highWaterMark: 1 << 20 }));
}

function toVtt(txt) {
  const t = txt.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (/^WEBVTT/.test(t)) return t;
  return 'WEBVTT\n\n' + t.replace(/(\d{1,2}:\d{2}:\d{2}),(\d{1,3})/g, '$1.$2').replace(/^\d+\n(?=\d{1,2}:\d{2})/gm, '');
}

module.exports = { LanServer, isPrivate, hostAllowed, langLabel };
