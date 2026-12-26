// Intro and recap detection for series, done locally with ffmpeg.
//
// Intro: episodes of a season share the same opening sequence. We sample the first minutes of two
// episodes as tiny 9x8 grayscale frames (difference hashes) and look for the longest stretch where the
// two sequences match frame for frame.
// Recap: a "previously on" segment reuses shots from the previous episode. Frames from the start of an
// episode (before its intro) that also appear in the previous episode form the recap.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const ff = require('./ffmpeg.cjs');

const VERSION = 2;
const DENSE_FPS = 2; // frames per second sampled at the start of each episode
const PREV_FPS = 2; // samples across the whole previous episode (for recaps)
const MIN_INTRO = 12; // seconds
const MAX_INTRO = 180;

function frames(file, { seconds, fps, keyframesOnly }) {
  return new Promise((resolve, reject) => {
    const args = ['-hide_banner', '-loglevel', 'error'];
    if (keyframesOnly) args.push('-skip_frame', 'nokey');
    args.push('-skip_loop_filter', 'all', '-flags2', 'fast');
    args.push('-i', file);
    if (seconds) args.push('-t', String(seconds));
    args.push('-an', '-sn', '-dn', '-vf', `fps=${fps},scale=9:8:flags=area,format=gray`, '-f', 'rawvideo', 'pipe:1');
    const p = spawn(ff.paths.FFMPEG, args, { windowsHide: true });
    try { require('os').setPriority(p.pid, 19); } catch (_) {}
    const chunks = [];
    p.stdout.on('data', (d) => chunks.push(d));
    p.stderr.on('data', () => {});
    p.on('error', reject);
    const t = setTimeout(() => p.kill('SIGKILL'), 10 * 60 * 1000);
    p.on('close', (code) => {
      clearTimeout(t);
      const buf = Buffer.concat(chunks);
      if (code !== 0 && !buf.length) return reject(new Error('ffmpeg failed'));
      resolve(hashFrames(buf));
    });
  });
}

// 9x8 gray -> 64-bit difference hash stored as two uint32 halves, plus a "flat" flag for
// near-uniform frames (black screens, fades) that would otherwise match everything.
function hashFrames(buf) {
  const n = Math.floor(buf.length / 72);
  const hi = new Uint32Array(n);
  const lo = new Uint32Array(n);
  const flat = new Uint8Array(n);
  for (let f = 0; f < n; f++) {
    const o = f * 72;
    let h = 0;
    let l = 0;
    let min = 255;
    let max = 0;
    let bit = 0;
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const a = buf[o + y * 9 + x];
        const b = buf[o + y * 9 + x + 1];
        if (a < min) min = a;
        if (a > max) max = a;
        if (a > b) { if (bit < 32) h |= 1 << bit; else l |= 1 << (bit - 32); }
        bit++;
      }
    }
    hi[f] = h >>> 0;
    lo[f] = l >>> 0;
    flat[f] = max - min < 14 ? 1 : 0;
  }
  return { hi, lo, flat, n };
}

function pop(x) {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}
const ham = (A, i, B, j) => pop(A.hi[i] ^ B.hi[j]) + pop(A.lo[i] ^ B.lo[j]);

// Longest common run between two dense sequences, allowing short gaps (encoding noise, cuts).
function longestShared(A, B, maxDist = 9, maxGap = 4) {
  let best = { len: 0, ai: 0, aj: 0, bi: 0, bj: 0 };
  for (let off = -(A.n - 1); off < B.n; off++) {
    // Walk the diagonal j = i + off.
    const i0 = Math.max(0, -off);
    const i1 = Math.min(A.n, B.n - off);
    let start = -1;
    let last = -1;
    let gap = 0;
    let matches = 0;
    for (let i = i0; i < i1; i++) {
      const j = i + off;
      const ok = !A.flat[i] && !B.flat[j] && ham(A, i, B, j) <= maxDist;
      if (ok) {
        if (start < 0) { start = i; matches = 0; }
        last = i;
        gap = 0;
        matches++;
      } else if (start >= 0) {
        gap++;
        if (A.flat[i] && B.flat[j]) gap--; // fades to black on both sides are fine
        if (gap > maxGap) {
          const len = last - start + 1;
          if (len > best.len && matches >= len * 0.6) best = { len, ai: start, aj: last, bi: start + off, bj: last + off };
          start = -1;
          gap = 0;
        }
      }
    }
    if (start >= 0) {
      const len = last - start + 1;
      if (len > best.len && matches >= len * 0.6) best = { len, ai: start, aj: last, bi: start + off, bj: last + off };
    }
  }
  return best;
}

function detectIntro(A, B) {
  const m = longestShared(A, B);
  const secs = m.len / DENSE_FPS;
  if (secs < MIN_INTRO || secs > MAX_INTRO) return null;
  // Two near-identical files (or a sample window that's all "intro") aren't an intro.
  if (m.len >= 0.9 * Math.min(A.n, B.n)) return null;
  return {
    a: [m.ai / DENSE_FPS, (m.aj + 1) / DENSE_FPS],
    b: [m.bi / DENSE_FPS, (m.bj + 1) / DENSE_FPS],
  };
}

function detectRecap(cur, prevSparse, endSec) {
  const endIdx = Math.min(cur.n, Math.floor(endSec * DENSE_FPS));
  const hits = [];
  for (let i = 0; i < endIdx; i++) {
    if (cur.flat[i]) continue;
    for (let j = 0; j < prevSparse.n; j++) {
      if (!prevSparse.flat[j] && ham(cur, i, prevSparse, j) <= 8) { hits.push(i / DENSE_FPS); break; }
    }
  }
  if (hits.length < 4) return null;
  // Merge hits into segments with gaps up to 6s, keep the longest one near the start.
  const segs = [];
  let s = hits[0];
  let e = hits[0];
  for (const t of hits.slice(1)) {
    if (t - e <= 6) e = t;
    else { segs.push([s, e]); s = t; e = t; }
  }
  segs.push([s, e]);
  segs.sort((x, y) => y[1] - y[0] - (x[1] - x[0]));
  const [rs, re] = segs[0];
  if (re - rs < 8 || rs > 60) return null;
  return [Math.max(0, rs - 0.5), re + 1 / DENSE_FPS];
}

class Markers extends EventEmitter {
  constructor(dataDir, library) {
    super();
    this.file = path.join(dataDir, 'markers.json');
    this.library = library;
    try { this.db = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (_) { this.db = {}; }
    this.queue = [];
    this.running = false;
    this.done = new Set();
  }

  save() {
    clearTimeout(this.t);
    this.t = setTimeout(() => { try { fs.writeFileSync(this.file, JSON.stringify(this.db)); } catch (_) {} }, 500);
  }

  get(fp) {
    const m = fp && this.db[fp];
    return m && m.v === VERSION ? m : null;
  }

  // Queue every series; `priorityTitle` jumps to the front.
  schedule(priorityTitle) {
    const titles = Object.values(this.library.titles).filter((t) => t.type === 'series' && t.episodes.length >= 2);
    for (const t of titles) {
      if (this.done.has(t.id) && t.id !== priorityTitle) continue;
      if (this.queue.includes(t.id)) {
        if (t.id === priorityTitle) { this.queue.splice(this.queue.indexOf(t.id), 1); this.queue.unshift(t.id); }
        continue;
      }
      if (t.id === priorityTitle) this.queue.unshift(t.id);
      else this.queue.push(t.id);
    }
    this.pump();
  }

  async pump() {
    if (this.running) return;
    this.running = true;
    while (this.queue.length) {
      const id = this.queue.shift();
      try { await this.processTitle(id); } catch (e) { console.error('[markers]', e.message); }
      this.done.add(id);
    }
    this.running = false;
  }

  async processTitle(titleId) {
    const t = this.library.titles[titleId];
    if (!t) return;
    const files = t.episodes.map((id) => this.library.fileById(id)).filter((f) => f && f.fp && f.probe && f.probe.duration > 60);
    const pending = files.filter((f) => !this.get(f.fp));
    if (!pending.length) return;
    const dense = new Map();
    const sparse = new Map();
    const getDense = async (f) => {
      if (!dense.has(f.id)) dense.set(f.id, await frames(f.path, { seconds: Math.min(600, f.probe.duration * 0.6), fps: DENSE_FPS }));
      return dense.get(f.id);
    };
    const getSparse = async (f) => {
      if (!sparse.has(f.id)) sparse.set(f.id, await frames(f.path, { fps: PREV_FPS }));
      return sparse.get(f.id);
    };
    for (const f of pending) {
      const i = files.indexOf(f);
      // Compare with neighbours in the same season first, then any other episode.
      const sameSeason = files.filter((o) => o !== f && o.cls.season === f.cls.season);
      const order = [files[i + 1], files[i - 1], ...sameSeason, ...files].filter((o, k, arr) => o && o !== f && arr.indexOf(o) === k).slice(0, 3);
      // Two independent matches are intersected, which trims look-alike cold opens off the intro.
      const A = await getDense(f);
      const found = [];
      for (const o of order) {
        const r = detectIntro(A, await getDense(o));
        if (r) found.push(r.a);
        if (found.length >= 2) break;
      }
      let intro = found[0] || null;
      if (found.length >= 2) {
        const s0 = Math.max(found[0][0], found[1][0]);
        const e0 = Math.min(found[0][1], found[1][1]);
        if (e0 - s0 >= MIN_INTRO) intro = [s0, e0];
      }
      let recap = null;
      const prev = files[i - 1];
      if (prev) {
        const limit = intro ? intro[0] : 150;
        if (limit > 10) recap = detectRecap(A, await getSparse(prev), limit);
      }
      this.db[f.fp] = { v: VERSION, intro, recap, at: Date.now() };
      this.save();
      this.emit('updated', { fileId: f.id, fp: f.fp, markers: this.db[f.fp] });
      // Free memory for episodes we're done with.
      if (i > 1) { dense.delete(files[i - 2].id); sparse.delete(files[i - 2].id); }
    }
  }
}

module.exports = { Markers, _test: { hashFrames, longestShared, detectIntro, detectRecap, frames } };
