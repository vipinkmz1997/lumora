import { useMemo } from 'react';
import { FolderPlus } from 'lucide-react';
import { useApp, usePP, useProfile } from '../lib/store.js';
import { continueWatching, isDone, getProg } from '../lib/derive.js';
import { shuffle, hashStr } from '../lib/format.js';
import { Hero } from '../components/Hero.jsx';
import { Row, Grid } from '../components/Row.jsx';

const sessionSeed = Math.floor(Math.random() * 1e9);
const day = Math.floor(Date.now() / 86400000);

const it = (t, item) => ({ key: t.id + (item ? ':' + item.fileId : ''), title: t, item });

function pickHero(view, list, pp, kind) {
  const pool = list.filter((t) => t.backdrop && !t.missing);
  if (!pool.length) return list[0] || null;
  // Prefer things with a playable preview and rich artwork that haven't been finished.
  const score = (t) => (t.previewFile ? 3 : 0) + (t.hasMeta ? 2 : 0) + (t.logo ? 1 : 0) - (isDone(getProg(view, pp, t.files[0])) ? 2 : 0) + (t.isNew ? 1 : 0);
  const best = Math.max(...pool.map(score));
  const top = pool.filter((t) => score(t) >= best - 1);
  return shuffle(top, sessionSeed + hashStr(kind))[0];
}

function buildRows(view, pp, profile, kind) {
  const all = view.list.filter((t) => !t.missing);
  const list = kind === 'series' ? all.filter((t) => t.type === 'series') : kind === 'movies' ? all.filter((t) => t.type === 'movie') : all;
  const rows = [];
  const add = (id, title, items, extra = {}) => { if (items.length) rows.push({ id, title, items, ...extra }); };

  const cw = continueWatching(view, pp).filter((c) => list.some((t) => t.id === c.titleId));
  add('cw', `Continue watching for ${profile ? profile.name : 'you'}`, cw.map((c) => it(view.titles[c.titleId], c)));

  const recent = [...list].sort((a, b) => b.latestAt - a.latestAt).slice(0, 30);
  if (list.length > 6) add('recent', kind === 'series' ? 'New episodes & recently added' : 'Recently added', recent.map((t) => it(t)), { page: 'new' });

  const mine = pp.myList.map((id) => view.titles[id]).filter((t) => t && list.includes(t));
  add('mylist', 'My List', mine.map((t) => it(t)), { page: 'mylist' });

  const liked = new Set(Object.entries(pp.ratings).filter(([, v]) => v > 0).map(([k]) => k));
  const watchedIds = new Set(Object.keys(pp.lastPlayed || {}));
  if (liked.size || watchedIds.size) {
    const seedT = view.titles[[...liked][0] || [...watchedIds][0]];
    if (seedT) {
      const sim = list.filter((t) => t.id !== seedT.id && !watchedIds.has(t.id) && ((t.genres.some((g) => seedT.genres.includes(g))) || (t.collection && t.collection === seedT.collection)));
      if (sim.length >= 3) add('because', `Because you ${liked.has(seedT.id) ? 'liked' : 'watched'} ${seedT.name}`, shuffle(sim, day).slice(0, 24).map((t) => it(t)));
    }
  }

  if (kind === 'home') {
    add('series', 'Series to binge', shuffle(list.filter((t) => t.type === 'series'), day + 1).map((t) => it(t)), { page: 'series' });
    add('movies', 'Films', shuffle(list.filter((t) => t.type === 'movie'), day + 2).map((t) => it(t)), { page: 'movies' });
  }

  // Collections are the top-level folders inside a library folder (e.g. "Anime", "Kids").
  const cols = new Map();
  for (const t of list) if (t.collection) { if (!cols.has(t.collection)) cols.set(t.collection, []); cols.get(t.collection).push(t); }
  for (const [name, ts] of [...cols].sort((a, b) => b[1].length - a[1].length)) if (ts.length >= 2) add('col:' + name, name, ts.map((t) => it(t)));

  // Genres from TMDB, when a key is set.
  const gen = new Map();
  for (const t of list) for (const g of t.genres) { if (!gen.has(g)) gen.set(g, []); gen.get(g).push(t); }
  for (const [g, ts] of [...gen].sort((a, b) => b[1].length - a[1].length).slice(0, 10)) if (ts.length >= 3) add('g:' + g, kind === 'series' ? `${g} series` : kind === 'movies' ? `${g} films` : g, shuffle(ts, day + hashStr(g)).map((t) => it(t)));

  const rated = list.filter((t) => t.rating && t.rating >= 7.5).sort((a, b) => b.rating - a.rating);
  if (rated.length >= 4) add('acclaimed', 'Critically acclaimed', rated.slice(0, 30).map((t) => it(t)));

  const movies = list.filter((t) => t.type === 'movie');
  const short = movies.filter((t) => t.duration && t.duration < 95 * 60);
  if (short.length >= 3 && movies.length > 6) add('short', 'Under an hour and a half', shuffle(short, day + 3).map((t) => it(t)));
  const epic = movies.filter((t) => t.duration > 150 * 60);
  if (epic.length >= 3) add('epic', 'Epic watches, 2½ hours and up', epic.map((t) => it(t)));

  const uhd = list.filter((t) => t.quality === '4K');
  if (uhd.length >= 3) add('4k', 'In stunning 4K', uhd.map((t) => it(t)));

  const decades = new Map();
  for (const t of list) if (t.year) { const d = Math.floor(t.year / 10) * 10; if (!decades.has(d)) decades.set(d, []); decades.get(d).push(t); }
  for (const [d, ts] of [...decades].sort((a, b) => b[0] - a[0])) if (ts.length >= 4) add('dec:' + d, `From the ${String(d).slice(2)}s`, ts.map((t) => it(t)));

  const watchedAgain = list.filter((t) => t.files.every((f) => isDone(getProg(view, pp, f))));
  if (watchedAgain.length >= 2) add('again', 'Watch it again', watchedAgain.map((t) => it(t)));

  add('picks', `Top picks for ${profile ? profile.name : 'you'}`, shuffle(list.filter((t) => !watchedIds.has(t.id)), day + 7 + hashStr(profile ? profile.id : '')).slice(0, 30).map((t) => it(t)));

  // Small libraries: make sure there's always something to browse.
  if (rows.length < 3 && list.length) add('all', kind === 'series' ? 'All series' : kind === 'movies' ? 'All films' : 'Everything in your library', list.map((t) => it(t)));
  return { rows, list };
}

export function Browse({ kind }) {
  const view = useApp((s) => s.view);
  const pp = usePP();
  const profile = useProfile();
  // Rebuild rows when the library or the profile's list/ratings change, but not on every progress tick.
  const listKey = pp.myList.join(',') + '|' + Object.keys(pp.ratings).join(',') + '|' + Object.keys(pp.lastPlayed || {}).length;
  const ppRef = pp;
  const { rows, list } = useMemo(() => buildRows(view, ppRef, profile, kind), [view, kind, listKey, profile && profile.id, Math.floor(Date.now() / 60000)]); // eslint-disable-line
  const hero = useMemo(() => pickHero(view, list, pp, kind), [list.length, kind, view]); // eslint-disable-line

  if (!list.length && profile && profile.kids) {
    return (
      <div className="page-empty">
        <h2>Nothing to watch here yet</h2>
        <p>A grown-up can choose which folders this profile shows: Manage profiles, then edit {profile.name}.</p>
      </div>
    );
  }
  if (!list.length) {
    return (
      <div className="page-empty">
        <h2>{kind === 'series' ? 'No series yet' : kind === 'movies' ? 'No films yet' : 'Nothing here yet'}</h2>
        <p>{kind === 'series' ? 'Series are found from folders like “Show Name/Season 1/S01E01.mkv” or files named “Show S01E01”.' : 'Add a folder with your videos and Lumora will build the library for you.'}</p>
        <button className="btn btn-play" onClick={() => window.lumora.addFolder()}><FolderPlus size={20} /> Add a folder</button>
      </div>
    );
  }

  const go = (p) => () => useApp.getState().go(p);
  return (
    <div className={`browse kind-${kind}`}>
      {kind !== 'home' && <div className="page-badge">{kind === 'series' ? 'Series' : 'Films'}</div>}
      <Hero title={hero} />
      <div className="rows rows-over-hero">
        {rows.map((r, i) => (
          <Row key={r.id} title={r.title} items={r.items} eager={i < 2} onTitle={r.page ? go(r.page) : undefined} />
        ))}
      </div>
      {kind !== 'home' && list.length > 12 && (
        <section className="all-section">
          <h2>{kind === 'series' ? 'All series' : 'All films'} <span>{list.length}</span></h2>
          <Grid items={list.map((t) => it(t))} />
        </section>
      )}
    </div>
  );
}
