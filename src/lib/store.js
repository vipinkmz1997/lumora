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
  preferredSubLang: '',
  volume: 1,
  reduceMotion: false,
  showIntro: true,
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

export const useApp = create((set, get) => ({
  booted: false,
  info: null,
  lib: emptyLib,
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

  async boot() {
    const [info, lib, state] = await Promise.all([api.info(), api.getLibrary(), api.getState()]);
    state.settings = { ...defaultSettings, ...(state.settings || {}) };
    state.profiles = state.profiles || [];
    state.perProfile = state.perProfile || {};
    if (!state.profiles.length) {
      const id = uid();
      state.profiles.push({ id, name: 'Me', avatar: 0 });
      state.perProfile[id] = emptyPP();
      api.setState(state);
    }
    set({ info, lib, view: deriveView(lib), scan: lib.progress || { phase: 'idle' }, state, booted: true });
    api.onLibrary((l) => set({ lib: l, view: deriveView(l) }));
    api.onProgress((p) => set({ scan: p }));
    api.onError((msg) => get().notify(msg, 6000));
    api.onFullscreen((v) => set({ fullscreen: v }));
    api.onFocus((v) => set({ focused: v }));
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
  settings() {
    return get().state ? get().state.settings : defaultSettings;
  },
  updateSettings(patch) {
    get().mutate((s) => { s.settings = { ...s.settings, ...patch }; });
  },

  // ---- profiles ----
  selectProfile(id) {
    set({ profileId: id, page: 'home', modal: null, query: '', manageProfiles: false });
    window.scrollTo(0, 0);
  },
  leaveProfile() {
    set({ profileId: null, modal: null, player: null, query: '' });
  },
  saveProfile(p) {
    get().mutate((s) => {
      if (p.id) {
        const i = s.profiles.findIndex((x) => x.id === p.id);
        if (i >= 0) s.profiles[i] = { ...s.profiles[i], ...p };
      } else {
        const id = uid();
        s.profiles.push({ id, name: p.name, avatar: p.avatar });
        s.perProfile[id] = emptyPP();
      }
    });
  },
  deleteProfile(id) {
    get().mutate((s) => {
      s.profiles = s.profiles.filter((p) => p.id !== id);
      delete s.perProfile[id];
    });
  },

  // ---- navigation ----
  go(page) {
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
  saveProgress(fileId, pos, dur) {
    const { profileId, view } = get();
    if (!profileId || !dur) return;
    const titleId = view.byFile[fileId];
    const s = get().state;
    // Mutate in place for frequent writes (no deep clone), then persist.
    const pp = s.perProfile[profileId] || (s.perProfile[profileId] = emptyPP());
    const entry = { pos, dur, t: Date.now() };
    entry.done = isDone(entry);
    pp.progress = { ...pp.progress, [fileId]: entry };
    if (titleId) pp.lastPlayed = { ...pp.lastPlayed, [titleId]: { fileId, t: Date.now() } };
    const next = { ...s, perProfile: { ...s.perProfile, [profileId]: { ...pp } } };
    set({ state: next });
    persist(next);
  },
  markWatched(fileIds, watched) {
    const { profileId } = get();
    get().mutate((s) => {
      const pp = s.perProfile[profileId];
      for (const id of fileIds) {
        const f = get().view.files[id];
        if (watched) pp.progress[id] = { pos: f ? f.duration : 1, dur: f ? f.duration || 1 : 1, done: true, t: Date.now() };
        else delete pp.progress[id];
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

if (typeof window !== 'undefined') window.__lumoraStore = useApp;
