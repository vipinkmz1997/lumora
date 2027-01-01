import { create } from 'zustand';
import { deriveView, emptyLib, isDone } from './derive.js';

const api = window.lumora;

export const AVATARS = 8;

const defaultSettings = {
  tmdbKey: '',
  autoplayPreviews: true,
  autoplayNext: true,
  previewSound: false,
  playerFullscreen: true,
  subtitleSize: 'medium',
  subtitleStyle: 'classic',
  videoFit: 'fit',
  preferredSubLang: '',
  volume: 1,
  reduceMotion: false,
  showIntro: true,
  autoSkipIntro: false,
  autoSkipRecap: false,
  lanEnabled: false,
  lanPort: 8484,
};

let persistTimer = null;
function persist(state) {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => api.setState(state), 350);
}
window.addEventListener('beforeunload', () => {
  const s = useApp.getState().state;
  if (s) api.setState(s);
});

const emptyPP = () => ({ myList: [], progress: {}, lastPlayed: {}, ratings: {} });

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

// ---------- PINs ----------
async function sha256hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function makePin(pin) {
  const salt = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { salt, hash: await sha256hex(`${salt}:${pin}`) };
}
export async function checkPin(profile, pin) {
  if (!profile || !profile.pin) return true;
  return (await sha256hex(`${profile.pin.salt}:${pin}`)) === profile.pin.hash;
}

// ---------- folder restrictions (kids profiles) ----------
const normP = (p) => (p || '').replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
export function profileAllows(profile, file) {
  if (!profile || !profile.kids) return true;
  const allowed = (profile.folders || []).map(normP);
  if (!allowed.length || !file) return false;
  const fp = normP(file.path);
  return allowed.some((a) => fp === a || fp.startsWith(a + '/'));
}
function restrictView(full, profile) {
  if (!profile || !profile.kids) return full;
  const titles = {};
  const byFile = {};
  for (const t of full.list) {
    if (t.files.some((id) => profileAllows(profile, full.files[id]))) {
      titles[t.id] = t;
      for (const id of t.files) byFile[id] = t.id;
    }
  }
  return { ...full, titles, byFile, list: full.list.filter((t) => titles[t.id]) };
}

// ---------- migrations: path-keyed progress -> fingerprint-keyed, renamed titles -> new ids ----------
function migrate(state, lib) {
  if (!state || !lib || !lib.files) return false;
  const files = lib.files;
  const aliases = lib.aliases || {};
  const res = (id) => { let x = id; for (let i = 0; i < 5 && aliases[x]; i++) x = aliases[x]; return x; };
  let changed = false;
  for (const pp of Object.values(state.perProfile || {})) {
    for (const [k, v] of Object.entries(pp.progress || {})) {
      const f = files[k];
      if (f && f.fp && f.fp !== k) {
        if (!pp.progress[f.fp] || (pp.progress[f.fp].t || 0) < (v.t || 0)) pp.progress[f.fp] = v;
        delete pp.progress[k];
        changed = true;
      }
    }
    for (const [tid, lp] of Object.entries(pp.lastPlayed || {})) {
      const f = files[lp.fileId];
      if (f && f.fp && lp.fp !== f.fp) { lp.fp = f.fp; changed = true; }
      const nt = res(tid);
      if (nt !== tid) { if (!pp.lastPlayed[nt]) pp.lastPlayed[nt] = lp; delete pp.lastPlayed[tid]; changed = true; }
    }
    const ml = (pp.myList || []).map(res);
    if (ml.join() !== (pp.myList || []).join()) { pp.myList = [...new Set(ml)]; changed = true; }
    for (const [tid, v] of Object.entries(pp.ratings || {})) {
      const nt = res(tid);
      if (nt !== tid) { pp.ratings[nt] = v; delete pp.ratings[tid]; changed = true; }
    }
  }
  return changed;
}

export const useApp = create((set, get) => ({
  booted: false,
  info: null,
  lib: emptyLib,
  fullView: deriveView(emptyLib),
  view: deriveView(emptyLib),
  scan: { phase: 'idle' },
  state: null,
  profileId: null,
  page: 'home',
  prevPage: 'home',
  query: '',
  modal: null,
  player: null,
  toast: null,
  fullscreen: false,
  focused: true,
  manageProfiles: false,
  lan: { running: false },

  async boot() {
    const [info, lib, state] = await Promise.all([api.info(), api.getLibrary(), api.getState()]);
    state.settings = { ...defaultSettings, ...(state.settings || {}) };
    state.profiles = state.profiles || [];
    state.perProfile = state.perProfile || {};
    if (!state.profiles.length) {
      const id = uid();
      state.profiles.push({ id, name: 'Me', avatar: 0 });
      state.perProfile[id] = emptyPP();
    }
    migrate(state, lib);
    api.setState(state);
    const fullView = deriveView(lib);
    set({ info, lib, fullView, view: fullView, scan: lib.progress || { phase: 'idle' }, state, booted: true });
    api.onLibrary((l) => {
      const s = get().state;
      if (migrate(s, l)) { set({ state: { ...s } }); persist(s); }
      const fv = deriveView(l);
      set({ lib: l, fullView: fv, view: restrictView(fv, get().profile()) });
    });
    api.onProgress((p) => set({ scan: p }));
    api.onError((msg) => get().notify(msg, 6000));
    api.onFullscreen((v) => set({ fullscreen: v }));
    api.onFocus((v) => set({ focused: v }));
    api.onLanStatus((st) => set({ lan: st }));
    api.onLanProgress(({ profileId, fileId, pos, dur }) => get().saveProgress(fileId, pos, dur, profileId));
    api.onLanMyList(({ profileId, titleId }) => get().mutate((s) => {
      const pp = s.perProfile[profileId];
      if (!pp || !titleId) return;
      const i = pp.myList.indexOf(titleId);
      if (i >= 0) pp.myList.splice(i, 1); else pp.myList.unshift(titleId);
    }));
    api.lanStatus().then((st) => set({ lan: st }));
  },

  // ---- persisted state helpers ----
  mutate(fn) {
    const s = structuredClone(get().state);
    fn(s);
    set({ state: s });
    persist(s);
  },
  pp() {
    const { state, profileId } = get();
    return (state && profileId && state.perProfile[profileId]) || emptyPP();
  },
  profile() {
    const { state, profileId } = get();
    return (state && state.profiles.find((p) => p.id === profileId)) || null;
  },
  settings() {
    return get().state ? get().state.settings : defaultSettings;
  },
  updateSettings(patch) {
    get().mutate((s) => { s.settings = { ...s.settings, ...patch }; });
  },

  // ---- profiles ----
  selectProfile(id) {
    const p = get().state.profiles.find((x) => x.id === id);
    set({ profileId: id, page: 'home', modal: null, query: '', manageProfiles: false, view: restrictView(get().fullView, p) });
    window.scrollTo(0, 0);
  },
  leaveProfile() {
    set({ profileId: null, modal: null, player: null, query: '' });
  },
  saveProfile(p) {
    let newId = p.id;
    get().mutate((s) => {
      if (p.id) {
        const i = s.profiles.findIndex((x) => x.id === p.id);
        if (i >= 0) s.profiles[i] = { ...s.profiles[i], ...p };
      } else {
        newId = uid();
        s.profiles.push({ ...p, id: newId });
        s.perProfile[newId] = emptyPP();
      }
    });
    if (get().profileId === newId) set({ view: restrictView(get().fullView, get().profile()) });
    return newId;
  },
  deleteProfile(id) {
    get().mutate((s) => {
      s.profiles = s.profiles.filter((p) => p.id !== id);
      delete s.perProfile[id];
    });
  },

  // ---- backup & restore ----
  async exportBackup() {
    const { state, lib } = get();
    const settings = { ...state.settings, lanEnabled: false };
    const payload = {
      kind: 'lumora-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      app: get().info ? get().info.version : '',
      folders: lib.folders,
      state: { version: state.version || 1, profiles: state.profiles, perProfile: state.perProfile, settings },
    };
    return api.exportBackup(payload);
  },
  async restoreBackup(backup) {
    const b = backup.state;
    const next = {
      ...get().state,
      profiles: b.profiles,
      perProfile: b.perProfile,
      settings: { ...defaultSettings, ...b.settings, lanEnabled: false },
    };
    for (const p of next.profiles) if (!next.perProfile[p.id]) next.perProfile[p.id] = emptyPP();
    migrate(next, get().lib);
    set({ state: next, profileId: null, modal: null, player: null, page: 'home' });
    await api.setState(next);
    let added = 0;
    for (const f of backup.folders || []) if (!get().lib.folders.includes(f) && (await api.addPath(f))) added++;
    return added;
  },

  // ---- navigation ----
  go(page) {
    const prof = get().profile();
    if (page === 'settings' && prof && prof.kids) return;
    if (page === get().page && !get().query) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    set({ page, query: page === 'search' ? get().query : '', modal: null });
    window.scrollTo(0, 0);
  },
  setQuery(q) {
    const { page, prevPage } = get();
    if (q && page !== 'search') set({ prevPage: page, page: 'search', query: q });
    else if (!q && page === 'search') set({ page: prevPage || 'home', query: '' });
    else set({ query: q });
    if (q && page !== 'search') window.scrollTo(0, 0);
  },
  openModal(titleId) { set({ modal: titleId }); },
  closeModal() { set({ modal: null }); },
  play(fileId, opts = {}) {
    const titleId = get().view.byFile[fileId];
    if (!titleId) return;
    set({ player: { fileId, titleId, start: opts.start, auto: !!opts.auto, chain: opts.chain || 0, key: uid() }, modal: null });
  },
  closePlayer() { set({ player: null }); },

  notify(text, ms = 2200) {
    const id = uid();
    set({ toast: { id, text } });
    setTimeout(() => { if (get().toast && get().toast.id === id) set({ toast: null }); }, ms);
  },

  // ---- per-profile data ----
  toggleMyList(titleId) {
    const { profileId } = get();
    let added = false;
    get().mutate((s) => {
      const pp = s.perProfile[profileId] || (s.perProfile[profileId] = emptyPP());
      const i = pp.myList.indexOf(titleId);
      if (i >= 0) pp.myList.splice(i, 1);
      else { pp.myList.unshift(titleId); added = true; }
    });
    get().notify(added ? 'Added to My List' : 'Removed from My List');
  },
  rate(titleId, v) {
    const { profileId } = get();
    get().mutate((s) => {
      const pp = s.perProfile[profileId];
      if (pp.ratings[titleId] === v) delete pp.ratings[titleId];
      else pp.ratings[titleId] = v;
    });
  },
  saveProgress(fileId, pos, dur, forProfile) {
    const profileId = forProfile || get().profileId;
    const { fullView } = get();
    if (!profileId || !dur) return;
    const s = get().state;
    if (!s.profiles.some((p) => p.id === profileId)) return;
    const titleId = fullView.byFile[fileId];
    const key = (fullView.pkey && fullView.pkey[fileId]) || fileId;
    const fp = fullView.files[fileId] && fullView.files[fileId].fp;
    // Mutate in place for frequent writes (no deep clone), then persist.
    const pp = s.perProfile[profileId] || (s.perProfile[profileId] = emptyPP());
    const entry = { pos, dur, t: Date.now() };
    entry.done = isDone(entry);
    pp.progress = { ...pp.progress, [key]: entry };
    if (titleId) pp.lastPlayed = { ...pp.lastPlayed, [titleId]: { fileId, fp, t: Date.now() } };
    const next = { ...s, perProfile: { ...s.perProfile, [profileId]: { ...pp } } };
    set({ state: next });
    persist(next);
  },
  markWatched(fileIds, watched) {
    const { profileId, fullView } = get();
    get().mutate((s) => {
      const pp = s.perProfile[profileId];
      for (const id of fileIds) {
        const f = fullView.files[id];
        const key = (fullView.pkey && fullView.pkey[id]) || id;
        if (watched) pp.progress[key] = { pos: f ? f.duration : 1, dur: f ? f.duration || 1 : 1, done: true, t: Date.now() };
        else { delete pp.progress[key]; delete pp.progress[id]; }
      }
    });
  },
  hideFromContinue(titleId) {
    const { profileId } = get();
    get().mutate((s) => {
      const pp = s.perProfile[profileId];
      if (pp.lastPlayed[titleId]) delete pp.lastPlayed[titleId];
    });
    get().notify('Removed from Continue Watching');
  },
}));

const EMPTY_PP = emptyPP();
export const usePP = () => useApp((s) => (s.state && s.profileId && s.state.perProfile[s.profileId]) || EMPTY_PP);
export const useSettings = () => useApp((s) => (s.state ? s.state.settings : defaultSettings));
export const useProfile = () => useApp((s) => (s.state && s.state.profiles.find((p) => p.id === s.profileId)) || null);

if (typeof window !== 'undefined') { window.__lumoraStore = useApp; window.__lumoraPin = { makePin, checkPin }; }
