// Library: folder scanning, probing, artwork, grouping into movies and series, optional TMDB enrichment.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const ff = require('./ffmpeg.cjs');
const { looksEpisodic, VIDEO_EXT, SUB_EXT, classify, sidecarLabel, langLabel, normKey } = require('./parse.cjs');
const tmdb = require('./tmdb.cjs');

const SKIP_DIRS = /^(\$recycle\.bin|system volume information|\.trash.*|\.git|node_modules|@eadir|\.thumbnails|lost\+found)$/i;
const SAMPLE_RE = /(^|[\s._-])(sample|trailer)([\s._-]|$)/i;

const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 16);
const normPath = (p) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));

// Content fingerprint: size + three 64 KB samples. Survives renames and moves, cheap to compute.
async function fingerprint(file, size) {
  const fh = await fsp.open(file, 'r');
  try {
    const CH = 65536;
    const h = crypto.createHash('sha1');
    h.update(String(size));
    for (const pos of [0, Math.max(0, Math.floor(size / 2) - CH / 2), Math.max(0, size - CH)]) {
      const b = Buffer.alloc(Math.min(CH, size));
      const { bytesRead } = await fh.read(b, 0, b.length, pos);
      h.update(b.subarray(0, bytesRead));
    }
    return h.digest('hex').slice(0, 20);
  } finally {
    await fh.close();
  }
}

function limiter(n) {
  let active = 0;
  const q = [];
  const next = () => {
    if (active >= n || !q.length) return;
    active++;
    const { fn, res, rej } = q.shift();
    Promise.resolve().then(fn).then(res, rej).finally(() => { active--; next(); });
  };
  return (fn) => new Promise((res, rej) => { q.push({ fn, res, rej }); next(); });
}

const DIRECT_VIDEO = new Set(['h264', 'vp8', 'vp9', 'av1', 'theora']);
const DIRECT_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_f32le']);
const DIRECT_CONTAINER_EXT = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.ogv']);

function playMode(file) {
  const p = file.probe;
  if (!p || !p.vcodec) return 'direct'; // unknown: try direct, the player falls back on error
  const ext = path.extname(file.path).toLowerCase();
  const pix10 = p.pixfmt && /10le|12le/.test(p.pixfmt) && p.vcodec === 'h264'; // 10-bit H.264 isn't decodable by Chromium
  let videoOk = (DIRECT_VIDEO.has(p.vcodec) && !pix10) || (p.vcodec === 'hevc' && process.platform === 'win32');
  const audioOk = !p.acodec || DIRECT_AUDIO.has(p.acodec);
  const containerOk = DIRECT_CONTAINER_EXT.has(ext);
  if (videoOk && audioOk && containerOk) return 'direct';
  if (p.vcodec === 'h264' && !pix10) return 'remux'; // copy video, convert audio/container only
  return 'transcode';
}

class Library extends EventEmitter {
  constructor({ dataDir, store }) {
    super();
    this.dataDir = dataDir;
    this.imgDir = path.join(dataDir, 'cache', 'img');
    this.spriteDir = path.join(dataDir, 'cache', 'sprites');
    fs.mkdirSync(this.imgDir, { recursive: true });
    fs.mkdirSync(this.spriteDir, { recursive: true });
    this.store = store; // JsonStore with { folders, files, titleInfo }
    const d = store.get();
    d.folders = d.folders || [];
    d.files = d.files || {};
    d.titleInfo = d.titleInfo || {};
    d.aliases = d.aliases || {};
    this.titles = {};
    this.scanning = false;
    this.pendingRescan = false;
    this.progress = { phase: 'idle', done: 0, total: 0 };
    this.watchers = new Map();
    this.spriteJobs = new Map();
    this.probeLimit = limiter(3);
    this.metaLimit = limiter(4);
    this.tmdbKey = '';
    this.rebuild();
  }

  get data() { return this.store.get(); }

  setTmdbKey(key) {
    this.tmdbKey = (key || '').trim();
  }

  snapshot() {
    const d = this.data;
    const files = {};
    for (const [id, f] of Object.entries(d.files)) {
      files[id] = {
        id,
        fp: f.fp || null,
        name: path.basename(f.path),
        path: f.path,
        size: f.size,
        kind: f.cls.kind,
        season: f.cls.season,
        episode: f.cls.episode,
        episodeEnd: f.cls.episodeEnd,
        epTitle: f.cls.epTitle,
        duration: f.probe ? f.probe.duration : 0,
        width: f.probe ? f.probe.width : 0,
        height: f.probe ? f.probe.height : 0,
        vcodec: f.probe ? f.probe.vcodec : null,
        audio: f.probe ? f.probe.audio.map((a) => ({ ...a, label: audioLabel(a) })) : [],
        subs: [
          ...(f.sidecars || []).map((s, i) => ({ key: 'side:' + i, label: s.label, lang: s.lang, source: 'sidecar' })),
          ...((f.probe && f.probe.subs) || []).filter((s) => s.text).map((s) => ({ key: 'emb:' + s.index, label: (s.title || langLabel(s.lang, 'Track ' + (s.index + 1))), lang: s.lang, source: 'embedded' })),
        ],
        thumb: f.thumb ? `lumora://img/${f.thumb}?v=${f.mtime}` : null,
        backdrop: f.backdrop ? `lumora://img/${f.backdrop}?v=${f.mtime}` : null,
        mode: playMode(f),
        addedAt: f.addedAt,
        missing: !!f.missing,
        ready: !!f.probed,
      };
    }
    return { folders: d.folders, subfolders: this.subfolders || {}, files, titles: this.titles, aliases: d.aliases, progress: this.progress, tmdb: !!this.tmdbKey };
  }

  fileById(id) { return this.data.files[id]; }

  async addFolder(dir) {
    const d = this.data;
    const n = normPath(dir);
    if (d.folders.some((f) => normPath(f) === n)) return;
    d.folders.push(dir);
    this.store.save();
    this.watch(dir);
    this.scan();
  }

  removeFolder(dir) {
    const d = this.data;
    const n = normPath(dir);
    d.folders = d.folders.filter((f) => normPath(f) !== n);
    for (const [id, f] of Object.entries(d.files)) {
      if (normPath(f.root) === n) {
        this.removeArtwork(f);
        delete d.files[id];
      }
    }
    const w = this.watchers.get(dir);
    if (w) { try { w.close(); } catch (_) {} this.watchers.delete(dir); }
    this.rebuild();
    this.store.save();
    this.emitUpdate();
  }

  removeArtwork(f) {
    for (const k of ['thumb', 'backdrop']) if (f[k]) fs.rm(path.join(this.imgDir, f[k]), { force: true }, () => {});
  }

  startWatching() {
    for (const dir of this.data.folders) this.watch(dir);
  }

  watch(dir) {
    if (this.watchers.has(dir)) return;
    try {
      const w = fs.watch(dir, { recursive: true }, (_ev, name) => {
        if (!name) return;
        const ext = path.extname(String(name)).toLowerCase();
        if (!VIDEO_EXT.has(ext) && !SUB_EXT.has(ext) && ext !== '') return;
        clearTimeout(this.watchTimer);
        this.watchTimer = setTimeout(() => this.scan(), 4000);
      });
      w.on('error', () => {});
      this.watchers.set(dir, w);
    } catch (_) {
      // Recursive watching isn't available everywhere; manual rescans still work.
    }
  }

  setProgress(p) {
    this.progress = { ...this.progress, ...p };
    const now = Date.now();
    if (p.phase === 'idle' || !this.lastProgressEmit || now - this.lastProgressEmit > 120) {
      this.lastProgressEmit = now;
      this.emit('progress', this.progress);
    }
  }

  emitUpdate() {
    clearTimeout(this.updateTimer);
    this.updateTimer = setTimeout(() => this.emit('updated', this.snapshot()), 150);
  }

  async walk(root) {
    const videos = [];
    const subsByDir = new Map();
    const stack = [root];
    while (stack.length) {
      const dir = stack.pop();
      let entries;
      try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (_) { continue; }
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (!SKIP_DIRS.test(e.name)) stack.push(full);
          continue;
        }
        if (!e.isFile()) continue;
        const ext = path.extname(e.name).toLowerCase();
        if (VIDEO_EXT.has(ext)) {
          if (SAMPLE_RE.test(e.name.replace(/\.[^.]+$/, ''))) continue;
          videos.push(full);
        } else if (SUB_EXT.has(ext)) {
          if (!subsByDir.has(dir)) subsByDir.set(dir, []);
          subsByDir.get(dir).push(full);
        }
      }
    }
    return { videos, subsByDir };
  }

  findSidecars(video, subsByDir, videosInDir) {
    const dir = path.dirname(video);
    const base = path.basename(video).replace(/\.[^.]+$/, '');
    const out = [];
    const consider = (list, loose) => {
      for (const s of list || []) {
        const sb = path.basename(s).replace(/\.[^.]+$/, '');
        if (sb.toLowerCase().startsWith(base.toLowerCase()) || loose) {
          const meta = sb.toLowerCase().startsWith(base.toLowerCase()) ? sidecarLabel(base, s) : sidecarLabel('', s);
          out.push({ path: s, ...meta });
        }
      }
    };
    consider(subsByDir.get(dir), videosInDir === 1);
    for (const sub of ['Subs', 'subs', 'Subtitles', 'subtitles', 'Sub', 'subtitle']) {
      const d2 = path.join(dir, sub);
      if (subsByDir.has(d2)) consider(subsByDir.get(d2), videosInDir === 1);
      const d3 = path.join(d2, base);
      if (subsByDir.has(d3)) consider(subsByDir.get(d3), true);
    }
    // Deduplicate, put English first.
    const seen = new Set();
    return out
      .filter((s) => (seen.has(s.path) ? false : seen.add(s.path)))
      .sort((a, b) => (a.lang.startsWith('en') ? -1 : 0) - (b.lang.startsWith('en') ? -1 : 0));
  }

  scan() {
    if (this.scanning) { this.pendingRescan = true; return this.scanPromise; }
    this.scanning = true;
    this.scanPromise = this._scan()
      .catch((e) => console.error('[scan]', e))
      .finally(() => {
        this.scanning = false;
        if (this.pendingRescan) { this.pendingRescan = false; this.scan(); }
      });
    return this.scanPromise;
  }

  async _scan() {
    const d = this.data;
    this.setProgress({ phase: 'scanning', done: 0, total: 0, current: '' });
    const seen = new Set();
    const toProbe = [];
    const subfolders = {};
    for (const root of d.folders) {
      let rootOk = true;
      try { await fsp.access(root); } catch (_) { rootOk = false; }
      if (!rootOk) {
        for (const f of Object.values(d.files)) if (normPath(f.root) === normPath(root)) { f.missing = true; seen.add(f.id); }
        continue;
      }
      const { videos, subsByDir } = await this.walk(root);
      try {
        subfolders[root] = (await fsp.readdir(root, { withFileTypes: true }))
          .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.test(e.name))
          .map((e) => path.join(root, e.name));
      } catch (_) { subfolders[root] = []; }
      const perDir = new Map();
      const namesByDir = new Map();
      for (const v of videos) {
        const d = path.dirname(v);
        perDir.set(d, (perDir.get(d) || 0) + 1);
        if (!namesByDir.has(d)) namesByDir.set(d, []);
        namesByDir.get(d).push(path.basename(v).replace(/\.[^.]+$/, ''));
      }
      const episodicDirs = new Set([...namesByDir].filter(([, n]) => looksEpisodic(n)).map(([d]) => d));
      for (const v of videos) {
        let st;
        try { st = await fsp.stat(v); } catch (_) { continue; }
        if (st.size < 256 * 1024) continue; // ignore tiny/broken files
        const id = hash(normPath(v));
        seen.add(id);
        const prev = d.files[id];
        const cls = classify(v, root, { episodic: episodicDirs.has(path.dirname(v)) && path.dirname(v) !== root });
        const sidecars = this.findSidecars(v, subsByDir, perDir.get(path.dirname(v)));
        if (prev && prev.size === st.size && prev.mtime === Math.round(st.mtimeMs) && prev.probed) {
          if (!prev.fp) { try { prev.fp = await fingerprint(v, st.size); } catch (_) {} }
          prev.cls = cls;
          prev.sidecars = sidecars;
          prev.root = root;
          prev.path = v;
          prev.missing = false;
          continue;
        }
        let fp = null;
        try { fp = await fingerprint(v, st.size); } catch (_) {}
        d.files[id] = {
          id, fp, path: v, root, size: st.size, mtime: Math.round(st.mtimeMs), cls, sidecars,
          addedAt: prev ? prev.addedAt : Date.now(), probed: false,
          thumb: prev && prev.thumb, backdrop: prev && prev.backdrop,
        };
        toProbe.push(id);
      }
    }
    // Files that moved or were renamed keep their probe results and artwork (matched by fingerprint).
    const goneByFp = new Map();
    for (const [id, f] of Object.entries(d.files)) if (!seen.has(id) && f.fp && f.probed) goneByFp.set(f.fp, f);
    for (let i = toProbe.length - 1; i >= 0; i--) {
      const f = d.files[toProbe[i]];
      const old = f && f.fp && goneByFp.get(f.fp);
      if (!old) continue;
      Object.assign(f, { probe: old.probe, thumb: old.thumb, backdrop: old.backdrop, addedAt: old.addedAt, probed: true });
      old.thumb = null;
      old.backdrop = null;
      toProbe.splice(i, 1);
    }
    for (const [id, f] of Object.entries(d.files)) {
      if (!seen.has(id)) { this.removeArtwork(f); delete d.files[id]; }
    }
    this.subfolders = subfolders;
    this.rebuild();
    this.store.save();
    this.emitUpdate();

    // Probe + artwork, a few at a time, newest titles visible as soon as they're ready.
    let done = 0;
    const total = toProbe.length;
    this.setProgress({ phase: total ? 'probing' : 'idle', done, total });
    await Promise.all(
      toProbe.map((id) =>
        this.probeLimit(async () => {
          const f = d.files[id];
          if (!f) return;
          this.setProgress({ current: path.basename(f.path) });
          try {
            f.probe = await ff.probe(f.path);
          } catch (e) {
            f.probe = null;
            f.probeError = String(e.message || e).slice(0, 200);
          }
          try {
            const b = `${id}_b.jpg`;
            const t = `${id}_t.jpg`;
            const frac = f.cls.kind === 'episode' ? 0.22 : 0.16;
            await ff.thumbnails(f.path, f.probe ? f.probe.duration : 0, path.join(this.imgDir, b), path.join(this.imgDir, t), frac);
            f.backdrop = b;
            f.thumb = t;
          } catch (e) {
            f.thumb = null;
            f.backdrop = null;
          }
          f.probed = true;
          done++;
          this.setProgress({ done });
          if (done % 4 === 0 || done === total) {
            this.rebuild();
            this.store.save();
            this.emitUpdate();
          }
        })
      )
    );
    this.rebuild();
    this.store.save();
    this.emitUpdate();
    await this.fetchMetadata();
    this.setProgress({ phase: 'idle', done: 0, total: 0, current: '' });
  }

  rebuild() {
    const d = this.data;
    const groups = new Map();
    for (const f of Object.values(d.files)) {
      const key = f.cls.groupKey;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(f);
    }
    const titles = {};
    for (const [key, files] of groups) {
      const id = hash(key);
      const first = files[0];
      const info = d.titleInfo[id] || (d.titleInfo[id] = {});
      const addedAt = Math.min(...files.map((f) => f.addedAt || Date.now()));
      if (first.cls.kind === 'episode') {
        files.sort((a, b) => a.cls.season - b.cls.season || a.cls.episode - b.cls.episode || a.path.localeCompare(b.path));
        // Collapse duplicates of the same episode (keep the biggest file).
        const seenEp = new Map();
        const eps = [];
        for (const f of files) {
          const k = f.cls.season + ':' + f.cls.episode;
          if (f.cls.episode > 0 && seenEp.has(k)) {
            const other = seenEp.get(k);
            if (f.size > other.size) eps[eps.indexOf(other)] = f, seenEp.set(k, f);
            continue;
          }
          seenEp.set(k, f);
          eps.push(f);
        }
        const years = files.map((f) => f.cls.showYear).filter(Boolean);
        titles[id] = {
          id, type: 'series', name: first.cls.show, year: years[0] || null,
          collection: files.map((f) => f.cls.collection).find(Boolean) || null,
          episodes: eps.map((f) => f.id),
          seasons: [...new Set(eps.map((f) => f.cls.season))].sort((a, b) => (a === 0) - (b === 0) || a - b),
          addedAt,
          latestAt: Math.max(...files.map((f) => f.addedAt || 0)),
          meta: info.meta || null,
        };
        info.fps = eps.map((f) => f.fp).filter(Boolean);
      } else {
        // Multiple versions of one movie: prefer the highest resolution, then size.
        files.sort((a, b) => ((b.probe && b.probe.height) || 0) - ((a.probe && a.probe.height) || 0) || b.size - a.size);
        titles[id] = {
          id, type: 'movie', name: first.cls.title, year: first.cls.year,
          collection: first.cls.collection, fileId: files[0].id, versions: files.map((f) => f.id),
          addedAt, latestAt: addedAt, meta: info.meta || null,
        };
        info.fps = files.map((f) => f.fp).filter(Boolean);
      }
      if (!info.seenAt) info.isNew = true;
      info.seenAt = Date.now();
      delete info.goneAt;
    }
    // A title that disappeared and one that appeared with the same files is a rename or move:
    // remember the link so My List, ratings and progress follow it.
    const now = Date.now();
    const gone = Object.entries(d.titleInfo).filter(([id]) => !titles[id]);
    for (const [gid, ginfo] of gone) {
      if (!ginfo.goneAt) ginfo.goneAt = now;
      const gset = new Set(ginfo.fps || []);
      if (!gset.size) continue;
      const match = Object.values(titles).find((t) => d.titleInfo[t.id].isNew && (d.titleInfo[t.id].fps || []).some((fp) => gset.has(fp)));
      if (match) {
        d.aliases[gid] = match.id;
        for (const [k, v] of Object.entries(d.aliases)) if (v === gid) d.aliases[k] = match.id;
        if (!d.titleInfo[match.id].meta && ginfo.meta) { d.titleInfo[match.id].meta = ginfo.meta; match.meta = ginfo.meta; }
        delete d.titleInfo[gid];
      }
    }
    for (const t of Object.values(titles)) delete d.titleInfo[t.id].isNew;
    // Forget long-gone titles (keeps the store small); a removed drive can come back within 90 days.
    for (const [id, info] of Object.entries(d.titleInfo)) if (info.goneAt && now - info.goneAt > 90 * 86400000) delete d.titleInfo[id];
    for (const [k, v] of Object.entries(d.aliases)) if (!titles[v] && !d.titleInfo[v]) delete d.aliases[k];
    this.titles = titles;
  }

  async fetchMetadata(force = false) {
    if (!this.tmdbKey) return;
    const d = this.data;
    const todo = Object.values(this.titles).filter((t) => {
      const info = d.titleInfo[t.id];
      if (force) return true;
      if (info.meta) return false;
      if (info.metaMiss && Date.now() - info.metaMiss < 3 * 86400000) return false;
      return true;
    });
    if (!todo.length) return;
    let done = 0;
    this.setProgress({ phase: 'metadata', done, total: todo.length, current: '' });
    await Promise.all(
      todo.map((t) =>
        this.metaLimit(async () => {
          this.setProgress({ current: t.name });
          try {
            const meta = await tmdb.lookup(this.tmdbKey, t, this.imgDir);
            const info = d.titleInfo[t.id];
            if (meta) { info.meta = meta; delete info.metaMiss; } else info.metaMiss = Date.now();
          } catch (e) {
            if (e && e.auth) throw e;
          }
          done++;
          this.setProgress({ done });
          if (done % 5 === 0) { this.rebuild(); this.emitUpdate(); }
        })
      )
    ).catch((e) => this.emit('error', e && e.auth ? 'Your TMDB key was not accepted. Check it in Settings.' : String(e)));
    this.rebuild();
    this.store.save();
    this.emitUpdate();
  }

  clearMetadata() {
    for (const info of Object.values(this.data.titleInfo)) { delete info.meta; delete info.metaMiss; }
    this.rebuild();
    this.store.save();
    this.emitUpdate();
  }

  // Seek-preview sprites are generated lazily, the first time a file is played.
  ensureSprite(id) {
    const f = this.data.files[id];
    if (!f || !f.probe || !f.probe.duration) return Promise.resolve(null);
    const img = path.join(this.spriteDir, `${id}.jpg`);
    const metaFile = path.join(this.spriteDir, `${id}.json`);
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
      if (meta.mtime === f.mtime && fs.existsSync(img)) return Promise.resolve({ ...meta, url: `lumora://sprite/${id}.jpg?v=${f.mtime}` });
    } catch (_) {}
    if (this.spriteJobs.has(id)) return this.spriteJobs.get(id);
    const job = ff
      .sprite(f.path, f.probe.duration, img)
      .then((m) => {
        const meta = { ...m, mtime: f.mtime };
        fs.writeFileSync(metaFile, JSON.stringify(meta));
        return { ...meta, url: `lumora://sprite/${id}.jpg?v=${f.mtime}` };
      })
      .catch(() => null)
      .finally(() => this.spriteJobs.delete(id));
    this.spriteJobs.set(id, job);
    return job;
  }

  async loadSubtitle(id, key) {
    const f = this.data.files[id];
    if (!f) return null;
    const [src, idxS] = key.split(':');
    const idx = parseInt(idxS, 10);
    if (src === 'side') {
      const s = (f.sidecars || [])[idx];
      if (!s) return null;
      const buf = await fsp.readFile(s.path);
      return decodeText(buf);
    }
    if (src === 'emb') return ff.extractSubtitle(f.path, idx);
    return null;
  }

  clearCache() {
    for (const dir of [this.imgDir, this.spriteDir]) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
      fs.mkdirSync(dir, { recursive: true });
    }
    for (const f of Object.values(this.data.files)) { f.probed = false; f.thumb = null; f.backdrop = null; }
    for (const info of Object.values(this.data.titleInfo)) { delete info.meta; delete info.metaMiss; }
    this.store.save();
    return this.scan();
  }
}

function audioLabel(a) {
  const ch = a.channels >= 8 ? '7.1' : a.channels >= 6 ? '5.1' : a.channels === 1 ? 'Mono' : 'Stereo';
  const lang = a.lang && a.lang !== 'und' ? langLabel(a.lang, 'Track ' + (a.index + 1)) : (a.index === 0 ? 'Original' : 'Track ' + (a.index + 1));
  return `${a.title && !/^(stereo|surround|5\.1|7\.1)$/i.test(a.title) && a.title.length < 40 ? a.title : lang} · ${ch}`;
}

function decodeText(buf) {
  // UTF-8 with BOM, UTF-16 LE/BE, else UTF-8, falling back to Latin-1 when there are invalid sequences.
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.slice(2).toString('utf16le');
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    const sw = Buffer.from(buf.slice(2));
    sw.swap16();
    return sw.toString('utf16le');
  }
  const s = buf.toString('utf8');
  if (s.includes('\uFFFD')) return buf.toString('latin1');
  return s.replace(/^\uFEFF/, '');
}

module.exports = { Library, playMode, normKey };
