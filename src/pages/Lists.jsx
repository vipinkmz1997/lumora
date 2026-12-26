import { useMemo } from 'react';
import { Plus } from 'lucide-react';
import { useApp, usePP } from '../lib/store.js';
import { searchTitles } from '../lib/derive.js';
import { Grid } from '../components/Row.jsx';

const it = (t) => ({ key: t.id, title: t });

export function MyList() {
  const view = useApp((s) => s.view);
  const pp = usePP();
  const items = pp.myList.map((id) => view.titles[id]).filter(Boolean);
  return (
    <div className="page">
      <h1 className="page-title">My List</h1>
      {items.length ? (
        <Grid items={items.map(it)} />
      ) : (
        <div className="page-empty inline">
          <div className="empty-icon"><Plus size={30} /></div>
          <h2>Your list is empty</h2>
          <p>Hover any title and press the plus button to save it here for later.</p>
        </div>
      )}
    </div>
  );
}

export function NewPage() {
  const view = useApp((s) => s.view);
  const groups = useMemo(() => {
    const now = Date.now();
    const sorted = [...view.list].sort((a, b) => b.latestAt - a.latestAt);
    const g = [['Added this week', []], ['Added this month', []], ['Earlier', []]];
    for (const t of sorted) {
      const age = now - t.latestAt;
      (age < 7 * 86400000 ? g[0][1] : age < 31 * 86400000 ? g[1][1] : g[2][1]).push(t);
    }
    return g.filter(([, l]) => l.length);
  }, [view]);
  return (
    <div className="page">
      <h1 className="page-title">New & Added</h1>
      {groups.map(([label, list]) => (
        <section key={label} className="list-group">
          <h2>{label} <span>{list.length}</span></h2>
          <Grid items={list.map(it)} />
        </section>
      ))}
    </div>
  );
}

export function SearchPage() {
  const view = useApp((s) => s.view);
  const q = useApp((s) => s.query);
  const results = useMemo(() => searchTitles(view, q), [view, q]);
  const related = useMemo(() => {
    const s = new Map();
    for (const t of results.slice(0, 20)) for (const g of [...t.genres, t.collection].filter(Boolean)) s.set(g, (s.get(g) || 0) + 1);
    return [...s].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([g]) => g);
  }, [results]);
  return (
    <div className="page search-page">
      {related.length > 0 && (
        <div className="related">
          <span>Explore titles related to:</span>
          {related.map((g) => <button key={g} onClick={() => useApp.getState().setQuery(g)}>{g}</button>)}
        </div>
      )}
      {results.length ? (
        <Grid items={results.map(it)} />
      ) : (
        <div className="page-empty inline">
          <h2>No matches for “{q}”</h2>
          <p>Try a different title, a genre, an actor, or a folder name.</p>
        </div>
      )}
    </div>
  );
}
