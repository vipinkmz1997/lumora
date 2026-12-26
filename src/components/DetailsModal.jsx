import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Play, Plus, Check, ThumbsUp, ThumbsDown, Heart, Volume2, VolumeX, FolderOpen, ChevronDown, CheckCircle2, Circle } from 'lucide-react';
import { useApp, usePP, useSettings } from '../lib/store.js';
import { resumeTarget, similarTitles, episodeTitle, episodeOverview, isDone, getProg } from '../lib/derive.js';
import { fmtDuration, fmtSize, epLabel, fmtRemaining } from '../lib/format.js';
import { Img } from './Img.jsx';
import { PreviewVideo } from './Preview.jsx';

export function DetailsModal() {
  const id = useApp((s) => s.modal);
  const [shownId, setShownId] = useState(id);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (id) { setShownId(id); setClosing(false); }
    else if (shownId) {
      setClosing(true);
      const t = setTimeout(() => { setShownId(null); setClosing(false); }, 260);
      return () => clearTimeout(t);
    }
  }, [id]); // eslint-disable-line

  useEffect(() => {
    if (!shownId) return;
    const key = (e) => { if (e.key === 'Escape' && !useApp.getState().player) useApp.getState().closeModal(); };
    window.addEventListener('keydown', key);
    document.documentElement.classList.add('no-scroll');
    return () => { window.removeEventListener('keydown', key); document.documentElement.classList.remove('no-scroll'); };
  }, [shownId]);

  if (!shownId) return null;
  return createPortal(<Modal key={shownId} titleId={shownId} closing={closing} />, document.body);
}

function Modal({ titleId, closing }) {
  const view = useApp((s) => s.view);
  const t = view.titles[titleId];
  const pp = usePP();
  const settings = useSettings();
  const [entered, setEntered] = useState(false);
  const [muted, setMuted] = useState(!settings.previewSound);
  const [playing, setPlaying] = useState(false);
  const scrollRef = useRef(null);

  useEffect(() => { const r = requestAnimationFrame(() => setEntered(true)); return () => cancelAnimationFrame(r); }, []);
  const similar = useMemo(() => (t ? similarTitles(view, t, 12) : []), [t && t.id, view]); // eslint-disable-line

  if (!t) return null;
  const r = resumeTarget(view, pp, t.id);
  const rf = r && view.files[r.fileId];
  const inList = pp.myList.includes(t.id);
  const rating = pp.ratings[t.id];
  const prog = rf && getProg(view, pp, rf.id);
  const mainFile = view.files[t.files[0]];

  const close = () => useApp.getState().closeModal();
  const play = (fileId, start) => useApp.getState().play(fileId, { start });

  return (
    <div className={`modal-root ${entered && !closing ? 'is-open' : ''}`} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }} ref={scrollRef}>
      <div className="modal" role="dialog" aria-label={t.name}>
        <button className="modal-close" onClick={close} aria-label="Close"><X size={22} /></button>
        <div className="modal-hero">
          <Img src={t.backdrop} alt={t.name} eager fallbackText={t.name} />
          {settings.autoplayPreviews && t.previewFile && (
            <PreviewVideo fileId={t.previewFile} delay={900} startFrac={t.type === 'movie' ? 0.4 : 0.3} maxSeconds={90} muted={muted} onState={(s) => setPlaying(s === 'playing')} />
          )}
          <div className="modal-hero-fade" />
          <div className="modal-hero-content">
            {t.logo ? <img className="modal-logo" src={t.logo} alt={t.name} /> : <h1 className="modal-title">{t.name}</h1>}
            <div className="modal-actions">
              <button className="btn btn-play" onClick={() => r && play(r.fileId, r.start)}>
                <Play size={22} fill="currentColor" />
                <span>{r && r.resume ? (t.type === 'series' && rf ? `${r.next ? 'Play' : 'Resume'} ${epLabel(rf)}` : 'Resume') : 'Play'}</span>
              </button>
              <button className="round-btn lg" onClick={() => useApp.getState().toggleMyList(t.id)} data-tip={inList ? 'Remove from My List' : 'Add to My List'}>
                {inList ? <Check size={22} /> : <Plus size={22} />}
              </button>
              <div className="rate-group">
                <button className={`round-btn lg ${rating ? 'is-on' : ''}`} aria-label="Rate">
                  {rating === -1 ? <ThumbsDown size={20} fill="currentColor" /> : rating === 2 ? <Heart size={20} fill="currentColor" /> : <ThumbsUp size={20} fill={rating === 1 ? 'currentColor' : 'none'} />}
                </button>
                <div className="rate-pop">
                  <button className={rating === -1 ? 'on' : ''} onClick={() => useApp.getState().rate(t.id, -1)} data-tip="Not for me"><ThumbsDown size={20} /></button>
                  <button className={rating === 1 ? 'on' : ''} onClick={() => useApp.getState().rate(t.id, 1)} data-tip="I like this"><ThumbsUp size={20} /></button>
                  <button className={rating === 2 ? 'on' : ''} onClick={() => useApp.getState().rate(t.id, 2)} data-tip="Love this!"><Heart size={20} /></button>
                </div>
              </div>
              <span className="grow" />
              {playing && (
                <button className="round-btn lg ghost" onClick={() => setMuted(!muted)} aria-label="Toggle sound">
                  {muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
                </button>
              )}
            </div>
            {prog && r.resume && !r.next && (
              <div className="modal-resume">
                <div className="bar"><i style={{ width: `${(prog.pos / prog.dur) * 100}%` }} /></div>
                <span>{fmtRemaining(prog.pos, prog.dur)}</span>
              </div>
            )}
          </div>
        </div>

        <div className="modal-body">
          <div className="modal-info">
            <div className="modal-left">
              <div className="modal-meta">
                {t.rating && <span className="score">★ {t.rating.toFixed(1)}</span>}
                {t.isNew && <span className="score">New</span>}
                {t.year && <span>{t.year}</span>}
                <span>{t.type === 'series' ? (t.seasons.filter((s) => s > 0).length > 1 ? `${t.seasons.filter((s) => s > 0).length} Seasons` : `${t.episodeCount} Episodes`) : fmtDuration(t.duration)}</span>
                {t.quality && <span className="q">{t.quality}</span>}
                {mainFile && mainFile.audio && mainFile.audio.some((a) => a.channels >= 6) && <span className="q">5.1</span>}
                {mainFile && mainFile.subs && mainFile.subs.length > 0 && <span className="q">CC</span>}
              </div>
              {t.certification && <div className="modal-cert"><span className="cert">{t.certification}</span></div>}
              {t.type === 'series' && rf && r.resume && <h3 className="modal-ep-line">{epLabel(rf)} “{episodeTitle(t, rf)}”</h3>}
              <p className="modal-overview">{t.overview || (t.type === 'series' && rf && episodeOverview(t, rf)) || localDescription(t, mainFile)}</p>
            </div>
            <div className="modal-right">
              {t.cast.length > 0 && <p><span>Cast:</span> {t.cast.slice(0, 4).join(', ')}{t.cast.length > 4 ? ', more' : ''}</p>}
              {t.genres.length > 0 && <p><span>Genres:</span> {t.genres.join(', ')}</p>}
              {t.collection && <p><span>Collection:</span> {t.collection}</p>}
              {!t.cast.length && !t.genres.length && <p><span>Type:</span> {t.type === 'series' ? 'Series' : 'Film'}</p>}
            </div>
          </div>

          {t.type === 'series' && <Episodes t={t} pp={pp} currentId={rf && rf.id} />}

          {similar.length > 0 && (
            <section className="modal-section">
              <h2>More like this</h2>
              <div className="similar-grid">
                {similar.map((o) => (
                  <SimilarTile key={o.id} t={o} inList={pp.myList.includes(o.id)} />
                ))}
              </div>
            </section>
          )}

          <section className="modal-section about">
            <h2>About <b>{t.name}</b></h2>
            {t.directors.length > 0 && <p><span>{t.type === 'series' ? 'Creators' : 'Director'}:</span> {t.directors.join(', ')}</p>}
            {t.cast.length > 0 && <p><span>Cast:</span> {t.cast.join(', ')}</p>}
            {t.genres.length > 0 && <p><span>Genres:</span> {t.genres.join(', ')}</p>}
            {t.tagline && <p><span>Tagline:</span> {t.tagline}</p>}
            {mainFile && (
              <p>
                <span>File:</span> {mainFile.width ? `${mainFile.width}×${mainFile.height}` : ''} {mainFile.vcodec ? mainFile.vcodec.toUpperCase() : ''} {t.type === 'movie' ? '· ' + fmtSize(mainFile.size) : `· ${t.episodeCount} files`}
                {mainFile.mode !== 'direct' && <em className="compat"> · plays in compatibility mode</em>}
              </p>
            )}
            <div className="about-actions">
              <button className="btn btn-ghost sm" onClick={() => window.lumora.reveal(t.files[0])}><FolderOpen size={16} /> Show in folder</button>
              {t.type === 'movie' && (
                <button className="btn btn-ghost sm" onClick={() => useApp.getState().markWatched(t.files, !isDone(getProg(view, pp, t.files[0])))}>
                  {isDone(getProg(view, pp, t.files[0])) ? <><Circle size={16} /> Mark as unwatched</> : <><CheckCircle2 size={16} /> Mark as watched</>}
                </button>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function localDescription(t, f) {
  if (t.type === 'series') return `${t.episodeCount} episodes in your library. Add a TMDB key in Settings to bring in synopses, cast, artwork and episode names.`;
  const parts = [f && f.height ? `${f.height}p` : null, f && f.duration ? fmtDuration(f.duration) : null].filter(Boolean).join(' · ');
  return `${parts ? parts + '. ' : ''}A film from your own library. Add a TMDB key in Settings to bring in a synopsis, cast and poster art.`;
}

function Episodes({ t, pp, currentId }) {
  const view = useApp((s) => s.view);
  const files = t.files.map((id) => view.files[id]).filter(Boolean);
  const currentSeason = currentId && view.files[currentId] ? view.files[currentId].season : t.seasons.find((s) => s > 0) ?? t.seasons[0];
  const [season, setSeason] = useState(currentSeason);
  const [open, setOpen] = useState(false);
  const eps = files.filter((f) => f.season === season);
  const label = (s) => (s === 0 ? 'Specials' : `Season ${s}`);

  return (
    <section className="modal-section episodes">
      <div className="ep-head">
        <h2>Episodes</h2>
        {t.seasons.length > 1 ? (
          <div className={`select ${open ? 'is-open' : ''}`} onMouseLeave={() => setOpen(false)}>
            <button onClick={() => setOpen(!open)}>{label(season)} <ChevronDown size={18} /></button>
            <div className="select-menu">
              {t.seasons.map((s) => (
                <button key={s} className={s === season ? 'on' : ''} onClick={() => { setSeason(s); setOpen(false); }}>
                  {label(s)} <em>({files.filter((f) => f.season === s).length} Episodes)</em>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <span className="ep-season">{label(season)}</span>
        )}
      </div>
      <div className="ep-list">
        {eps.map((f, i) => {
          const p = getProg(view, pp, f.id);
          const pct = p ? (isDone(p) ? 1 : p.pos / p.dur) : 0;
          return (
            <button key={f.id} className={`ep ${f.id === currentId ? 'is-current' : ''}`} onClick={() => useApp.getState().play(f.id, { start: p && !isDone(p) ? p.pos : 0 })}>
              <span className="ep-num">{f.episode || i + 1}</span>
              <span className="ep-thumb">
                <Img src={f.thumb} alt="" fallbackText={episodeTitle(t, f)} />
                <span className="ep-play"><Play size={20} fill="currentColor" /></span>
                {pct > 0 && <span className="ep-bar"><i style={{ width: `${pct * 100}%` }} /></span>}
              </span>
              <span className="ep-text">
                <span className="ep-top">
                  <b>{episodeTitle(t, f)}</b>
                  <em>{fmtDuration(f.duration)}</em>
                </span>
                <span className="ep-desc">{episodeOverview(t, f) || (f.episodeEnd ? `Episodes ${f.episode}–${f.episodeEnd}` : f.name)}</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function SimilarTile({ t, inList }) {
  const view = useApp((s) => s.view);
  const pp = usePP();
  const r = resumeTarget(view, pp, t.id);
  return (
    <div className="sim" onClick={() => useApp.getState().openModal(t.id)}>
      <div className="sim-media">
        <Img src={t.thumb} alt={t.name} fallbackText={t.name} />
        <span className="sim-dur">{t.type === 'series' ? `${t.episodeCount} ep` : fmtDuration(t.duration)}</span>
        {!t.logo && <span className="sim-name">{t.name}</span>}
        {t.logo && <img className="sim-logo" src={t.logo} alt="" />}
        <button className="sim-play" onClick={(e) => { e.stopPropagation(); r && useApp.getState().play(r.fileId, { start: r.start }); }} aria-label="Play"><Play size={20} fill="currentColor" /></button>
      </div>
      <div className="sim-body">
        <div className="sim-row">
          <div className="sim-meta">
            {t.rating ? <span className="score">★ {t.rating.toFixed(1)}</span> : null}
            {t.certification && <span className="cert">{t.certification}</span>}
            {t.year && <span>{t.year}</span>}
          </div>
          <button className="round-btn sm" onClick={(e) => { e.stopPropagation(); useApp.getState().toggleMyList(t.id); }} data-tip={inList ? 'Remove from My List' : 'Add to My List'}>
            {inList ? <Check size={16} /> : <Plus size={16} />}
          </button>
        </div>
        <p>{t.overview || (t.genres.length ? t.genres.join(' · ') : [t.collection, t.type === 'series' ? 'Series' : 'Film'].filter(Boolean).join(' · '))}</p>
      </div>
    </div>
  );
}
