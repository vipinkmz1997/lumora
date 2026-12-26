import { normalize } from './format.js';

export const emptyLib = { folders: [], files: {}, titles: {}, progress: { phase: 'idle' }, tmdb: false };

function quality(f) {
  if (!f) return null;
  if (f.height >= 1600 || f.width >= 3200) return '4K';
  if (f.height >= 700 || f.width >= 1260) return 'HD';
  if (f.height) return 'SD';
  return null;
}

// Builds the view models the UI renders from the raw library snapshot.
export function deriveView(lib) {
  const files = lib.files || {};
  const titles = {};
  const byFile = {};
  const pkey = {};
  const byFp = {};
  for (const f of Object.values(files)) {
    pkey[f.id] = f.fp || f.id;
    if (f.fp && !byFp[f.fp]) byFp[f.fp] = f.id;
  }
  const raw = Object.values(lib.titles || {});
  let baseline = Infinity;
  for (const f of Object.values(files)) if (f.addedAt && f.addedAt < baseline) baseline = f.addedAt;
  const now = Date.now();

  for (const t of raw) {
    const m = t.meta || null;
    const fileIds = t.type === 'movie' ? [t.fileId] : t.episodes;
    const fl = fileIds.map((id) => files[id]).filter(Boolean);
    if (!fl.length) continue;
    const main = fl[0];
    const art = fl.find((f) => f.backdrop) || main;
    // For series pick a frame from a mid-season episode for variety (and fewer opening-title cards).
    const seriesArt = t.type === 'series' ? fl.filter((f) => f.backdrop)[Math.min(2, fl.filter((f) => f.backdrop).length - 1)] || art : art;
    const preview = t.type === 'movie' ? (main.mode === 'direct' && main.duration > 20 ? main : null) : fl.find((f) => f.mode === 'direct' && f.duration > 20) || null;
    const name = (m && m.title) || t.name;
    const genres = (m && m.genres) || [];
    const vm = {
      id: t.id,
      type: t.type,
      name,
      localName: t.name,
      year: (m && m.year) || t.year || null,
      overview: (m && m.overview) || '',
      tagline: (m && m.tagline) || '',
      genres,
      rating: (m && m.rating) || null,
      certification: (m && m.certification) || null,
      cast: (m && m.cast) || [],
      directors: (m && m.directors) || [],
      collection: t.collection,
      backdrop: (m && m.backdrop) || seriesArt.backdrop || null,
      thumb: (m && m.backdrop) || seriesArt.thumb || seriesArt.backdrop || null,
      poster: (m && m.poster) || null,
      logo: (m && m.logo) || null,
      hasMeta: !!m,
      files: fl.map((f) => f.id),
      seasons: t.seasons || [],
      duration: t.type === 'movie' ? main.duration : fl.reduce((a, f) => a + (f.duration || 0), 0),
      runtime: t.type === 'movie' ? main.duration : (m && m.runtime ? m.runtime * 60 : (fl[0].duration || 0)),
      episodeCount: t.type === 'series' ? fl.length : 0,
      quality: quality(fl.reduce((best, f) => ((f.height || 0) > ((best && best.height) || 0) ? f : best), null)),
      addedAt: t.addedAt,
      latestAt: t.latestAt || t.addedAt,
      isNew: (t.latestAt || t.addedAt) - baseline > 10 * 60 * 1000 && now - (t.latestAt || t.addedAt) < 14 * 86400000,
      previewFile: preview ? preview.id : null,
      ready: fl.every((f) => f.ready),
      missing: fl.every((f) => f.missing),
      epMeta: (m && m.episodes) || {},
    };
    vm.search = normalize([name, t.name, vm.year, t.collection, genres.join(' '), vm.cast.slice(0, 6).join(' '), vm.directors.join(' ')].join(' '));
    vm.epSearch = t.type === 'series' ? normalize(fl.map((f) => episodeTitle(vm, f)).join(' | ')) : '';
    titles[t.id] = vm;
    for (const f of fl) byFile[f.id] = t.id;
  }
  const list = Object.values(titles).sort((a, b) => a.name.localeCompare(b.name));
  return { titles, list, byFile, files, pkey, byFp };
}

// Watch progress is keyed by each file's content fingerprint, so it survives renames and moves.
export function getProg(view, pp, fileId) {
  if (!pp || !pp.progress || !fileId) return undefined;
  return pp.progress[(view.pkey && view.pkey[fileId]) || fileId] || pp.progress[fileId];
}

export function lastFileId(view, lp) {
  if (!lp) return null;
  if (lp.fp && view.byFp && view.byFp[lp.fp]) return view.byFp[lp.fp];
  return lp.fileId;
}

export function episodeTitle(vm, f) {
  if (!f) return '';
  const em = vm && vm.epMeta && vm.epMeta[`${f.season}:${f.episode}`];
  if (em && em.name) return em.name;
  if (f.epTitle) return f.epTitle;
  return f.episode ? `Episode ${f.episode}` : f.name.replace(/\.[^.]+$/, '');
}

export function episodeOverview(vm, f) {
  const em = vm && vm.epMeta && f && vm.epMeta[`${f.season}:${f.episode}`];
  return (em && em.overview) || '';
}

export function isDone(p) {
  if (!p || !p.dur) return false;
  return p.done || p.pos >= p.dur * 0.94 || p.dur - p.pos < 40;
}

export function nextFile(view, fileId) {
  const tid = view.byFile[fileId];
  const t = tid && view.titles[tid];
  if (!t || t.type !== 'series') return null;
  const i = t.files.indexOf(fileId);
  return i >= 0 && i < t.files.length - 1 ? t.files[i + 1] : null;
}

// Where "Play" should start for a title: resume the last episode, move on to the next, or start fresh.
export function resumeTarget(view, pp, titleId) {
  const t = view.titles[titleId];
  if (!t) return null;
  const last = pp && pp.lastPlayed && pp.lastPlayed[titleId];
  if (t.type === 'movie') {
    const fid = t.files[0];
    const p = getProg(view, pp, fid);
    if (p && !isDone(p) && p.pos > 20) return { fileId: fid, start: p.pos, resume: true, pct: p.pos / p.dur };
    return { fileId: fid, start: 0, resume: false, pct: 0 };
  }
  const lastId = lastFileId(view, last);
  if (lastId && t.files.includes(lastId)) {
    const p = getProg(view, pp, lastId);
    if (p && !isDone(p) && p.pos > 15) return { fileId: lastId, start: p.pos, resume: true, pct: p.pos / p.dur };
    if (p && isDone(p)) {
      const n = nextFile(view, lastId);
      if (n) return { fileId: n, start: 0, resume: true, next: true, pct: 0 };
      return { fileId: t.files[0], start: 0, resume: false, pct: 0, rewatch: true };
    }
    return { fileId: lastId, start: 0, resume: true, pct: 0 };
  }
  // First episode that isn't Specials.
  const first = t.files.find((id) => view.files[id] && view.files[id].season !== 0) || t.files[0];
  return { fileId: first, start: 0, resume: false, pct: 0 };
}

export function continueWatching(view, pp) {
  if (!pp || !pp.lastPlayed) return [];
  const out = [];
  for (const [tid, lp] of Object.entries(pp.lastPlayed)) {
    const t = view.titles[tid];
    if (!t || lp.hidden) continue;
    const r = resumeTarget(view, pp, tid);
    if (!r || r.rewatch) continue;
    if (t.type === 'movie' && !r.resume) continue;
    const p = getProg(view, pp, r.fileId);
    out.push({ titleId: tid, fileId: r.fileId, pct: r.pct || 0, pos: p && !r.next ? p.pos : 0, dur: (p && p.dur) || (view.files[r.fileId] && view.files[r.fileId].duration) || 0, next: !!r.next, t: lp.t });
  }
  return out.sort((a, b) => b.t - a.t);
}

export function searchTitles(view, q) {
  const n = normalize(q);
  if (!n) return [];
  const words = n.split(' ');
  const scored = [];
  for (const t of view.list) {
    const name = normalize(t.name);
    let s = 0;
    if (name === n) s = 100;
    else if (name.startsWith(n)) s = 80;
    else if (name.split(' ').some((w) => w.startsWith(n))) s = 60;
    else if (words.every((w) => t.search.includes(w))) s = 40;
    else if (t.epSearch && words.every((w) => t.epSearch.includes(w))) s = 25;
    else {
      // Light typo tolerance: subsequence match on the title.
      let i = 0;
      for (const ch of name) if (ch === n[i]) i++;
      if (n.length > 3 && i === n.length) s = 10;
    }
    if (s) scored.push({ t, s });
  }
  return scored.sort((a, b) => b.s - a.s || a.t.name.localeCompare(b.t.name)).map((x) => x.t);
}

export function similarTitles(view, t, limit = 12) {
  const scored = [];
  for (const o of view.list) {
    if (o.id === t.id) continue;
    let s = 0;
    for (const g of o.genres) if (t.genres.includes(g)) s += 3;
    if (o.collection && o.collection === t.collection) s += 4;
    if (o.type === t.type) s += 1;
    if (o.year && t.year && Math.abs(o.year - t.year) < 6) s += 1;
    for (const c of o.cast.slice(0, 5)) if (t.cast.includes(c)) s += 2;
    scored.push({ o, s: s + Math.random() * 0.5 });
  }
  return scored.sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.o);
}
