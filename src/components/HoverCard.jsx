import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { Play, Plus, Check, ThumbsUp, ChevronDown, Volume2, VolumeX, X } from 'lucide-react';
import { useApp, usePP, useSettings } from '../lib/store.js';
import { resumeTarget } from '../lib/derive.js';
import { fmtDuration, fmtRemaining, epLabel } from '../lib/format.js';
import { Img } from './Img.jsx';
import { PreviewVideo } from './Preview.jsx';

export const useHover = create((set, get) => ({
  cur: null, // { title, item, rect, el, key }
  phase: 'closed',
  open(payload) {
    if (document.querySelector('.modal-root') || useApp.getState().player) return;
    clearTimeout(get().closeTimer);
    set({ cur: { ...payload, key: Math.random() }, phase: 'opening' });
  },
  leaveCard(el) {
    const { cur } = get();
    if (!cur || cur.el !== el) return;
    // Give the pointer a moment to move onto the expanded card.
    clearTimeout(get().closeTimer);
    set({ closeTimer: setTimeout(() => { if (!get().inside) get().close(); }, 90) });
  },
  enterCard() { clearTimeout(get().closeTimer); set({ inside: true }); },
  leaveExpanded() { set({ inside: false }); get().close(); },
  close(instant = false) {
    const { cur } = get();
    if (!cur) return;
    if (instant) { set({ cur: null, phase: 'closed', inside: false }); return; }
    set({ phase: 'closing' });
    clearTimeout(get().closeTimer);
    set({ closeTimer: setTimeout(() => set({ cur: null, phase: 'closed', inside: false }), 220) });
  },
}));

export function HoverLayer() {
  const cur = useHover((s) => s.cur);
  const phase = useHover((s) => s.phase);
  useEffect(() => {
    const close = () => useHover.getState().close(true);
    window.addEventListener('scroll', close, { passive: true });
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('scroll', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, []);
  if (!cur) return null;
  return createPortal(<Expanded key={cur.key} cur={cur} phase={phase} />, document.body);
}

function Expanded({ cur, phase }) {
  const { title, item, rect } = cur;
  const ref = useRef(null);
  const [entered, setEntered] = useState(false);
  const [muted, setMuted] = useState(true);
  const [playing, setPlaying] = useState(false);
  const settings = useSettings();
  const pp = usePP();
  const view = useApp((s) => s.view);
  const inList = pp.myList.includes(title.id);
  const liked = pp.ratings[title.id] === 1;

  const vw = window.innerWidth;
  const W = Math.max(300, Math.min(rect.width * 1.5, 460));
  const mediaH = (W * 9) / 16;
  let left = rect.left + rect.width / 2 - W / 2;
  left = Math.max(16, Math.min(left, vw - W - 16));
  let top = rect.top + rect.height / 2 - mediaH / 2 - 8;
  top = Math.max(56, top);
  const scale = rect.width / W;
  const originX = rect.left + rect.width / 2 - left;
  const originY = rect.top + rect.height / 2 - top;

  useLayoutEffect(() => {
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setEntered(true)));
    return () => cancelAnimationFrame(id);
  }, []);

  const shown = entered && phase !== 'closing';
  const target = item ? { fileId: item.fileId, start: item.next ? 0 : undefined } : (() => { const r = resumeTarget(view, pp, title.id); return r && { fileId: r.fileId, start: r.start }; })();
  const file = item ? view.files[item.fileId] : null;

  const play = (e) => {
    e.stopPropagation();
    useHover.getState().close(true);
    if (target) useApp.getState().play(target.fileId, { start: target.start });
  };
  const more = (e) => {
    e.stopPropagation();
    useHover.getState().close(true);
    useApp.getState().openModal(title.id);
  };

  const metaBits = [];
  if (title.type === 'series') metaBits.push(title.seasons.filter((s) => s > 0).length > 1 ? `${title.seasons.filter((s) => s > 0).length} Seasons` : `${title.episodeCount} Episode${title.episodeCount === 1 ? '' : 's'}`);
  else if (title.duration) metaBits.push(fmtDuration(title.duration));
  const tags = title.genres.length ? title.genres.slice(0, 3) : [title.collection, title.type === 'series' ? 'Series' : 'Movie', title.year].filter(Boolean);

  return (
    <div
      ref={ref}
      className={`hovercard ${shown ? 'is-open' : ''}`}
      style={{ left, top, width: W, transformOrigin: `${originX}px ${originY}px`, '--from-scale': scale }}
      onMouseEnter={() => useHover.getState().enterCard()}
      onMouseLeave={() => useHover.getState().leaveExpanded()}
      onClick={more}
    >
      <div className="hc-media" style={{ height: mediaH }}>
        <Img src={(file && file.thumb && title.type === 'series' && item) ? file.backdrop || file.thumb : title.backdrop || title.thumb} alt={title.name} eager fallbackText={title.name} />
        {settings.autoplayPreviews && (
          <PreviewVideo
            fileId={item ? (file && file.mode === 'direct' ? item.fileId : null) : title.previewFile}
            delay={650}
            startFrac={title.type === 'movie' ? 0.32 : 0.25}
            muted={muted}
            onState={(s) => setPlaying(s === 'playing')}
          />
        )}
        <div className="hc-scrim" />
        <div className={`hc-title ${playing ? 'is-small' : ''}`}>
          {title.logo ? <img src={title.logo} alt={title.name} /> : <span>{title.name}</span>}
        </div>
        {playing && (
          <button className="icon-btn hc-mute" onClick={(e) => { e.stopPropagation(); setMuted(!muted); }} aria-label="Toggle sound">
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
        )}
      </div>
      <div className="hc-body">
        <div className="hc-actions">
          <button className="round-btn primary" onClick={play} aria-label="Play"><Play size={18} fill="currentColor" /></button>
          <button className="round-btn" onClick={(e) => { e.stopPropagation(); useApp.getState().toggleMyList(title.id); }} aria-label="My List" data-tip={inList ? 'Remove from My List' : 'Add to My List'}>
            {inList ? <Check size={18} /> : <Plus size={18} />}
          </button>
          <button className={`round-btn ${liked ? 'is-on' : ''}`} onClick={(e) => { e.stopPropagation(); useApp.getState().rate(title.id, 1); }} aria-label="I like this" data-tip={liked ? 'Rated' : 'I like this'}>
            <ThumbsUp size={17} fill={liked ? 'currentColor' : 'none'} />
          </button>
          {item && (
            <button className="round-btn" onClick={(e) => { e.stopPropagation(); useHover.getState().close(true); useApp.getState().hideFromContinue(title.id); }} aria-label="Remove from row" data-tip="Remove from row">
              <X size={17} />
            </button>
          )}
          <span className="grow" />
          <button className="round-btn" onClick={more} aria-label="More info" data-tip="Episodes & info"><ChevronDown size={20} /></button>
        </div>
        {item ? (
          <div className="hc-progress">
            {file && title.type === 'series' && <b>{epLabel(file)}</b>}
            <div className="bar"><i style={{ width: `${Math.max(2, (item.pct || 0) * 100)}%` }} /></div>
            <span>{item.next ? 'Up next' : fmtRemaining(item.pos, item.dur)}</span>
          </div>
        ) : (
          <div className="hc-meta">
            {title.rating ? <span className="score">★ {title.rating.toFixed(1)}</span> : title.isNew ? <span className="score">New</span> : null}
            {title.certification && <span className="cert">{title.certification}</span>}
            {metaBits.map((m) => <span key={m}>{m}</span>)}
            {title.quality && <span className="q">{title.quality}</span>}
          </div>
        )}
        <div className="hc-tags">
          {tags.map((t, i) => (
            <span key={t}>{i > 0 && <i>•</i>}{t}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
