import { useEffect, useRef, useState } from 'react';
import { Play, Info, Volume2, VolumeX, RotateCcw } from 'lucide-react';
import { useApp, usePP, useSettings } from '../lib/store.js';
import { resumeTarget } from '../lib/derive.js';
import { fmtDuration, epLabel } from '../lib/format.js';
import { Img } from './Img.jsx';
import { PreviewVideo } from './Preview.jsx';

export function Hero({ title }) {
  const view = useApp((s) => s.view);
  const modalOpen = useApp((s) => !!s.modal);
  const pp = usePP();
  const settings = useSettings();
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(!settings.previewSound);
  const [inView, setInView] = useState(true);
  const [replayKey, setReplayKey] = useState(0);
  const [ended, setEnded] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setInView(e.intersectionRatio > 0.35), { threshold: [0, 0.35, 0.6] });
    if (ref.current) io.observe(ref.current);
    return () => io.disconnect();
  }, []);

  useEffect(() => { setPlaying(false); setEnded(false); }, [title && title.id]);

  if (!title) return <div className="hero hero-empty" />;
  const r = resumeTarget(view, pp, title.id);
  const rf = r && view.files[r.fileId];
  const active = settings.autoplayPreviews && inView && !modalOpen;
  const desc = title.overview || defaultBlurb(title, view);

  return (
    <section className={`hero ${playing ? 'is-playing' : ''}`} ref={ref}>
      <div className="hero-media">
        <Img src={title.backdrop} alt={title.name} eager fallbackText={title.name} className="hero-img" />
        {title.previewFile && !ended && (
          <PreviewVideo
            key={replayKey}
            fileId={title.previewFile}
            delay={2600}
            startFrac={title.type === 'movie' ? 0.28 : 0.2}
            maxSeconds={60}
            muted={muted}
            active={active}
            onState={(s) => {
              if (s === 'playing') setPlaying(true);
              else if (playing) { setPlaying(false); setEnded(true); }
            }}
            className="hero-video"
          />
        )}
        <div className="hero-vignette" />
        <div className="hero-bottom-fade" />
      </div>
      <div className="hero-content">
        <div className="hero-kicker">
          <span className="kick-mark" /> {title.type === 'series' ? 'Series' : 'Film'}
          {title.collection && <><i className="kick-dot" />{title.collection}</>}
        </div>
        {title.logo ? (
          <img className="hero-logo" src={title.logo} alt={title.name} />
        ) : (
          <h1 className="hero-title">{title.name}</h1>
        )}
        <div className="hero-details">
          <div className="hero-meta">
            {title.rating && <span className="score">★ {title.rating.toFixed(1)}</span>}
            {title.year && <span>{title.year}</span>}
            {title.certification && <span className="cert">{title.certification}</span>}
            <span>{title.type === 'series' ? seasonsText(title) : fmtDuration(title.duration)}</span>
            {title.quality && <span className="q">{title.quality}</span>}
          </div>
          <p className="hero-desc">{desc}</p>
        </div>
        <div className="hero-actions">
          <button className="btn btn-play" onClick={() => r && useApp.getState().play(r.fileId, { start: r.start })}>
            <Play size={24} fill="currentColor" />
            <span>{r && r.resume ? (title.type === 'series' && rf ? `${r.next ? 'Play' : 'Resume'} ${epLabel(rf)}` : 'Resume') : 'Play'}</span>
          </button>
          <button className="btn btn-glass" onClick={() => useApp.getState().openModal(title.id)}>
            <Info size={22} />
            <span>More info</span>
          </button>
        </div>
      </div>
      <div className="hero-side">
        {playing ? (
          <button className="round-btn ghost" onClick={() => setMuted(!muted)} aria-label="Toggle sound">
            {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>
        ) : ended && title.previewFile ? (
          <button className="round-btn ghost" onClick={() => { setEnded(false); setReplayKey((k) => k + 1); }} aria-label="Replay preview">
            <RotateCcw size={18} />
          </button>
        ) : null}
        {title.certification ? <span className="hero-cert">{title.certification}</span> : title.quality ? <span className="hero-cert">{title.quality}</span> : null}
      </div>
    </section>
  );
}

function seasonsText(t) {
  const s = t.seasons.filter((x) => x > 0).length;
  return s > 1 ? `${s} Seasons` : `${t.episodeCount} Episode${t.episodeCount === 1 ? '' : 's'}`;
}

function defaultBlurb(t, view) {
  if (t.type === 'series') {
    const s = t.seasons.filter((x) => x > 0).length || 1;
    return `${t.episodeCount} episode${t.episodeCount === 1 ? '' : 's'} across ${s} season${s === 1 ? '' : 's'}${t.collection ? `, from your ${t.collection} collection` : ''}. Pick up right where you left off, anytime.`;
  }
  const f = view.files[t.files[0]];
  const bits = [t.year && `From ${t.year}`, f && f.height ? `${f.height}p` : null, f && f.duration ? fmtDuration(f.duration) : null].filter(Boolean);
  return `${bits.join(' · ')}${bits.length ? '. ' : ''}Part of your library${t.collection ? ` in ${t.collection}` : ''}. Add a free TMDB key in Settings for synopses, cast and artwork.`;
}
