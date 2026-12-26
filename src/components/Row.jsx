import { memo, useEffect, useRef, useState, useCallback } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Card } from './Card.jsx';
import { useHover } from './HoverCard.jsx';

export function usePerPage() {
  const calc = () => {
    const w = window.innerWidth;
    return w >= 1800 ? 7 : w >= 1400 ? 6 : w >= 1100 ? 5 : w >= 800 ? 4 : 3;
  };
  const [n, setN] = useState(calc);
  useEffect(() => {
    const on = () => setN(calc());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return n;
}

function useInView(margin = '600px') {
  const ref = useRef(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen || !ref.current) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: margin });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen, margin]);
  return [ref, seen];
}

// A horizontally paged row. Only the visible page and its neighbours are rendered.
export const Row = memo(function Row({ title, items, onTitle, eager = false }) {
  const n = usePerPage();
  const [page, setPage] = useState(0);
  const [moved, setMoved] = useState(false);
  const [wrapRef, seen] = useInView();
  const wheelLock = useRef(0);
  const pages = Math.max(1, Math.ceil(items.length / n));

  useEffect(() => { if (page > pages - 1) setPage(Math.max(0, pages - 1)); }, [pages, page]);

  const go = useCallback((d) => {
    useHover.getState().close(true);
    setPage((p) => Math.max(0, Math.min(pages - 1, p + d)));
    setMoved(true);
  }, [pages]);

  const onWheel = (e) => {
    if (Math.abs(e.deltaX) < Math.abs(e.deltaY) * 1.2 || Math.abs(e.deltaX) < 12) return;
    const now = performance.now();
    if (now - wheelLock.current < 650) return;
    wheelLock.current = now;
    go(e.deltaX > 0 ? 1 : -1);
  };

  if (!items.length) return null;
  const start = Math.max(0, (page - 1) * n);
  const end = Math.min(items.length, (page + 2) * n + 1);
  const visible = [];
  for (let i = start; i < end; i++) visible.push(i);

  return (
    <section className="row" ref={wrapRef} style={{ '--n': n }} onWheel={onWheel}>
      <div className="row-head">
        <h2 onClick={onTitle} className={onTitle ? 'is-link' : ''}>
          {title}
          {onTitle && <span className="row-explore">Explore all <ChevronRight size={14} /></span>}
        </h2>
        {pages > 1 && (
          <div className="row-dots">
            {Array.from({ length: Math.min(pages, 12) }).map((_, i) => <i key={i} className={i === page ? 'on' : ''} />)}
          </div>
        )}
      </div>
      <div className="row-viewport">
        {seen || eager ? (
          <div className="row-track" style={{ transform: `translate3d(calc(${-page} * (100% + var(--gap))), 0, 0)` }}>
            <div className="row-sizer" />
            {visible.map((i) => {
              const it = items[i];
              return (
                <div className="row-item" key={it.key} style={{ '--i': i }}>
                  <Card title={it.title} item={it.item} eager={eager && i < n + 1} />
                </div>
              );
            })}
          </div>
        ) : (
          <div className="row-skeleton">{Array.from({ length: n }).map((_, i) => <div key={i} className="skeleton" />)}</div>
        )}
        {(moved || page > 0) && page > 0 && (
          <button className="row-arrow left" onClick={() => go(-1)} aria-label="Previous"><ChevronLeft size={36} /></button>
        )}
        {page < pages - 1 && (
          <button className="row-arrow right" onClick={() => go(1)} aria-label="Next"><ChevronRight size={36} /></button>
        )}
      </div>
    </section>
  );
});

export function Grid({ items }) {
  const n = usePerPage();
  return (
    <div className="grid" style={{ '--n': n }}>
      {items.map((it) => (
        <div className="grid-item" key={it.key}>
          <Card title={it.title} item={it.item} />
        </div>
      ))}
    </div>
  );
}

export function SkeletonRows({ count = 3 }) {
  const n = usePerPage();
  return (
    <div className="rows">
      {Array.from({ length: count }).map((_, r) => (
        <section className="row" key={r} style={{ '--n': n }}>
          <div className="row-head"><div className="skeleton skel-title" /></div>
          <div className="row-skeleton">{Array.from({ length: n }).map((_, i) => <div key={i} className="skeleton" />)}</div>
        </section>
      ))}
    </div>
  );
}
