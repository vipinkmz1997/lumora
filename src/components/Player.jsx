import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Play, Pause, RotateCcw, RotateCw, Volume2, Volume1, VolumeX, Maximize, Minimize, SkipForward,
  Layers, MessageSquareText, Gauge, Check, Scan, Plus, Minus,
} from 'lucide-react';
import { useApp, useSettings } from '../lib/store.js';
import { nextFile, episodeTitle, episodeOverview, isDone, getProg } from '../lib/derive.js';
import { fmtTime, epLabel, fmtDuration } from '../lib/format.js';
import { parseSubtitles, activeCues } from '../lib/subs.js';
import { Img } from './Img.jsx';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
// Picture size: zoom grows the picture evenly on all sides and keeps its shape. It lasts while the
// app is open (so the next episode keeps it); "Fill screen" is remembered in Settings.
const ZOOM_MIN = 1;
const ZOOM_MAX = 3;
const ZOOM_STEP = 0.1;
let sessionZoom = 1;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function PlayerHost() {
  const player = useApp((s) => s.player);
  if (!player) return null;
  return <Player key={player.key} {...player} />;
}

function Player({ fileId, titleId, start, auto, chain = 0 }) {
  const view = useApp((s) => s.view);
  const settings = useSettings();
  const pp = useApp.getState().pp();
  const file = view.files[fileId];
  const title = view.titles[titleId];
  const nextId = nextFile(view, fileId);
  const nextF = nextId ? view.files[nextId] : null;

  const vref = useRef(null);
  const rootRef = useRef(null);
  const fillRef = useRef(null);
  const knobRef = useRef(null);
  const hideTimer = useRef(null);
  const enteredFs = useRef(false);
  const lastSave = useRef(0);
  const chainRef = useRef(chain);
  const fallbackTried = useRef(false);

  const initialStart = useMemo(() => {
    if (typeof start === 'number') return start;
    const p = getProg(view, pp, fileId);
    return p && !isDone(p) && p.pos > 10 ? Math.max(0, p.pos - 3) : 0;
  }, []); // eslint-disable-line

  const [mode, setMode] = useState(file ? file.mode : 'direct');
  const [offset, setOffset] = useState(file && file.mode !== 'direct' ? initialStart : 0);
  const [audioIdx, setAudioIdx] = useState(() => {
    const a = (file && file.audio) || [];
    const d = a.findIndex((x) => x.default);
    return d >= 0 ? d : 0;
  });
  const [time, setTime] = useState(initialStart);
  const [dur, setDur] = useState(file ? file.duration : 0);
  const [bufEnd, setBufEnd] = useState(0);
  const [paused, setPaused] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const [volume, setVolume] = useState(settings.volume ?? 1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [zoom, setZoomState] = useState(sessionZoom);
  const fill = settings.videoFit === 'fill';
  const [ui, setUi] = useState(true);
  const [menu, setMenu] = useState(null);
  const [subKey, setSubKey] = useState(null);
  const [cues, setCues] = useState(null);
  const [lines, setLines] = useState([]);
  const [sprite, setSprite] = useState(null);
  const [flash, setFlash] = useState(null);
  const [error, setError] = useState(null);
  const [nextDismissed, setNextDismissed] = useState(false);
  const [countdown, setCountdown] = useState(null);
  const [stillWatching, setStillWatching] = useState(false);
  const [pausedLong, setPausedLong] = useState(false);
  const fullscreen = useApp((s) => s.fullscreen);
  const [overControls, setOverControls] = useState(false);
  const [marks, setMarks] = useState(null);
  const autoSkipped = useRef(new Set());

  // Intro / recap markers (found in the background by comparing episodes).
  useEffect(() => {
    if (!title || title.type !== 'series') return;
    let live = true;
    window.lumora.getMarkers(fileId).then((m) => live && m && setMarks(m));
    const off = window.lumora.onMarkers((m) => { if (m.fileId === fileId) setMarks(m); });
    return () => { live = false; off(); };
  }, [fileId]); // eslint-disable-line

  const src = useMemo(() => {
    if (!file) return null;
    if (mode === 'direct') return `lumora://media/${fileId}`;
    return `lumora://transcode/${fileId}?t=${offset.toFixed(2)}&a=${audioIdx}&copy=${mode === 'remux' ? 1 : 0}&r=${Math.random().toString(36).slice(2, 6)}`;
  }, [mode, offset, audioIdx, fileId]); // eslint-disable-line

  const realTime = useCallback(() => {
    const v = vref.current;
    if (!v) return 0;
    return (mode === 'direct' ? 0 : offset) + (v.currentTime || 0);
  }, [mode, offset]);

  // ---------- lifecycle ----------
  useEffect(() => {
    window.lumora.keepAwake(true);
    if (settings.playerFullscreen && !useApp.getState().fullscreen) {
      enteredFs.current = true;
      window.lumora.setFullscreen(true);
    }
    window.lumora.getSprite(fileId).then((s) => s && setSprite(s));
    // Default subtitles: the profile's preferred language, if this file has it.
    if (file && settings.preferredSubLang) {
      const m = file.subs.find((s) => (s.lang || '').startsWith(settings.preferredSubLang) || s.label.toLowerCase().startsWith(settings.preferredSubLang));
      if (m) setSubKey(m.key);
    }
    return () => {
      window.lumora.keepAwake(false);
      window.lumora.setOverlay({ hidden: false });
      if (enteredFs.current) window.lumora.setFullscreen(false);
    };
  }, []); // eslint-disable-line

  // Save progress on the way out.
  useEffect(() => () => {
    const v = vref.current;
    if (v && file) useApp.getState().saveProgress(fileId, (mode === 'direct' ? 0 : offset) + (v.currentTime || 0), file.duration || v.duration || 0);
  }, [mode, offset]); // eslint-disable-line

  // Subtitles: load + parse whenever the choice changes.
  useEffect(() => {
    setCues(null);
    setLines([]);
    if (!subKey) return;
    let live = true;
    window.lumora.getSubtitle(fileId, subKey).then((txt) => {
      if (!live) return;
      if (!txt) { useApp.getState().notify('Could not load those subtitles'); setSubKey(null); return; }
      setCues(parseSubtitles(txt));
    });
    return () => { live = false; };
  }, [subKey, fileId]);

  // Smooth progress bar + subtitle sync on every frame (no React work unless something changed).
  useEffect(() => {
    let raf;
    let lastCue = '';
    const tick = () => {
      const v = vref.current;
      if (v) {
        const t = realTime();
        const d = dur || v.duration || 0;
        if (fillRef.current && d && !scrubRef.current) {
          const pct = clamp(t / d, 0, 1);
          fillRef.current.style.transform = `scaleX(${pct})`;
          knobRef.current.style.left = `${pct * 100}%`;
        }
        if (cues) {
          const act = activeCues(cues, t);
          const sig = act.map((c) => c.start).join('|');
          if (sig !== lastCue) { lastCue = sig; setLines(act.flatMap((c) => c.lines)); }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [realTime, dur, cues]);

  // Window controls follow the player chrome.
  useEffect(() => { window.lumora.setOverlay({ hidden: !ui }); }, [ui]);

  // ---------- controls visibility ----------
  const poke = useCallback(() => {
    setUi(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      const v = vref.current;
      if (v && !v.paused) setUi(false);
    }, 2800);
  }, []);
  useEffect(() => { poke(); return () => clearTimeout(hideTimer.current); }, [poke]);
  useEffect(() => {
    if (menu || overControls || paused) { clearTimeout(hideTimer.current); setUi(true); }
    else poke();
  }, [menu, overControls, paused, poke]);

  // "You're watching" card after a long pause.
  useEffect(() => {
    if (!paused) { setPausedLong(false); return; }
    const t = setTimeout(() => setPausedLong(true), 7000);
    return () => clearTimeout(t);
  }, [paused]);

  // ---------- actions ----------
  const doFlash = (kind) => { setFlash({ kind, k: Math.random() }); };
  const togglePlay = useCallback(() => {
    const v = vref.current;
    if (!v) return;
    chainRef.current = 0;
    if (v.paused) { v.play().catch(() => {}); doFlash('play'); }
    else { v.pause(); doFlash('pause'); }
  }, []);

  const seek = useCallback((t, show = true) => {
    const v = vref.current;
    if (!v || !file) return;
    const d = dur || v.duration || file.duration || 0;
    t = clamp(t, 0, Math.max(0, d - 0.25));
    setTime(t);
    if (show) poke();
    if (mode === 'direct') { v.currentTime = t; return; }
    const rel = t - offset;
    for (let i = 0; i < v.buffered.length; i++) {
      if (rel >= v.buffered.start(i) && rel <= v.buffered.end(i) - 0.5) { v.currentTime = rel; return; }
    }
    setWaiting(true);
    setOffset(t);
  }, [mode, offset, dur, file, poke]);

  const skip = useCallback((d) => { seek(realTime() + d); doFlash(d > 0 ? 'fwd' : 'back'); }, [seek, realTime]);

  const setVol = (v) => {
    const vol = clamp(v, 0, 1);
    setVolume(vol);
    setMuted(vol === 0);
    if (vref.current) { vref.current.volume = vol; vref.current.muted = vol === 0; }
    clearTimeout(setVol.t);
    setVol.t = setTimeout(() => useApp.getState().updateSettings({ volume: vol || 1 }), 600);
  };
  const toggleMute = () => {
    const v = vref.current;
    const m = !muted;
    setMuted(m);
    if (v) { v.muted = m; if (!m && v.volume === 0) { v.volume = 1; setVolume(1); } }
  };

  const toggleFs = () => window.lumora.setFullscreen(!useApp.getState().fullscreen).then(() => { enteredFs.current = false; });

  const close = useCallback(() => {
    useApp.getState().closePlayer();
  }, []);

  const playNext = useCallback((isAuto) => {
    if (!nextId) return;
    const v = vref.current;
    if (v && file) useApp.getState().saveProgress(fileId, file.duration || v.duration, file.duration || v.duration);
    useApp.getState().play(nextId, { start: 0, auto: isAuto, chain: isAuto ? chainRef.current + 1 : 0 });
  }, [nextId, file, fileId]);

  const chooseAudio = (i) => {
    setMenu(null);
    if (i === audioIdx) return;
    const v = vref.current;
    if (mode === 'direct' && v && v.audioTracks && v.audioTracks.length > i) {
      for (let k = 0; k < v.audioTracks.length; k++) v.audioTracks[k].enabled = k === i;
      setAudioIdx(i);
      return;
    }
    const t = realTime();
    setAudioIdx(i);
    setMode((m) => (m === 'direct' ? (file.vcodec === 'h264' ? 'remux' : 'transcode') : m));
    setOffset(t);
    setWaiting(true);
  };

  const chooseSub = (key) => {
    setSubKey(key);
    const s = key && file.subs.find((x) => x.key === key);
    useApp.getState().updateSettings({ preferredSubLang: s ? ((s.lang && s.lang !== 'und') ? s.lang.slice(0, 2) : s.label.toLowerCase().slice(0, 4)) : '' });
  };

  const setZoom = (z) => {
    const nz = Math.round(clamp(z, ZOOM_MIN, ZOOM_MAX) * 10) / 10;
    sessionZoom = nz;
    setZoomState(nz);
    return nz;
  };
  const zoomBy = (d) => {
    const nz = setZoom(zoom + d);
    useApp.getState().notify(nz === 1 ? 'Picture size: normal' : `Picture size: ${Math.round(nz * 100)}%`, 1200);
  };
  const toggleFill = () => {
    const on = !fill;
    useApp.getState().updateSettings({ videoFit: on ? 'fill' : 'fit' });
    useApp.getState().notify(on ? 'Fill screen: on (edges may be cut off)' : 'Fill screen: off', 1500);
  };
  const chooseRate = (r) => { setRate(r); if (vref.current) vref.current.playbackRate = r; };

  // ---------- video events ----------
  const fallback = (why) => {
    if (fallbackTried.current || !file) return false;
    fallbackTried.current = true;
    const t = realTime() || time || initialStart;
    const m = file.vcodec === 'h264' && !/hevc/.test(why || '') ? 'remux' : 'transcode';
    setMode(m);
    setOffset(t);
    setWaiting(true);
    useApp.getState().notify('Switching to compatibility playback for this file', 3000);
    return true;
  };

  const onLoaded = (e) => {
    const v = e.currentTarget;
    v.volume = volume;
    v.muted = muted;
    v.playbackRate = rate;
    if (mode === 'direct') {
      if (isFinite(v.duration) && v.duration > 0) setDur(v.duration);
      if (v.videoWidth === 0 && file && file.vcodec) { if (fallback('novideo')) return; }
      if (initialStart && !v._started) v.currentTime = initialStart;
      if (v.audioTracks && v.audioTracks.length > 1 && audioIdx) {
        for (let k = 0; k < v.audioTracks.length; k++) v.audioTracks[k].enabled = k === audioIdx;
      }
    }
    v._started = true;
    v.play().catch(() => setPaused(true));
  };

  const onTime = (e) => {
    const v = e.currentTarget;
    const t = realTime();
    setTime(t);
    if (v.buffered.length) {
      let end = 0;
      for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 1) end = Math.max(end, v.buffered.end(i));
      setBufEnd((mode === 'direct' ? 0 : offset) + end);
    }
    const now = performance.now();
    if (now - lastSave.current > 5000) {
      lastSave.current = now;
      useApp.getState().saveProgress(fileId, t, dur || v.duration);
    }
  };

  const onEnded = () => {
    if (file) useApp.getState().saveProgress(fileId, dur, dur);
    if (nextId && settings.autoplayNext && !stillWatching) {
      if (chainRef.current >= 2) { setStillWatching(true); return; }
      playNext(true);
      return;
    }
    if (!nextId) {
      close();
      if (title) setTimeout(() => useApp.getState().openModal(title.id), 120);
    }
  };

  const segment = (() => {
    if (!marks) return null;
    if (marks.recap && time >= marks.recap[0] && time < marks.recap[1] - 1) return { kind: 'recap', label: 'Skip recap', end: marks.recap[1] };
    if (marks.intro && time >= marks.intro[0] && time < marks.intro[1] - 1) return { kind: 'intro', label: 'Skip intro', end: marks.intro[1] };
    return null;
  })();
  useEffect(() => {
    if (!segment || autoSkipped.current.has(segment.kind)) return;
    const auto = segment.kind === 'intro' ? settings.autoSkipIntro : settings.autoSkipRecap;
    if (auto && !paused) {
      autoSkipped.current.add(segment.kind);
      seek(segment.end, false);
      useApp.getState().notify(segment.kind === 'intro' ? 'Skipped the intro' : 'Skipped the recap', 1600);
    }
  }, [segment && segment.kind]); // eslint-disable-line

  // Next-episode card near the end credits.
  const creditsWindow = clamp(dur * 0.035, 20, 75);
  const showNext = !!nextF && dur > 60 && dur - time <= creditsWindow && !nextDismissed && !error;
  useEffect(() => {
    if (!showNext || !settings.autoplayNext || paused) { setCountdown(null); return; }
    if (chainRef.current >= 2) return;
    setCountdown(10);
    const iv = setInterval(() => setCountdown((c) => (c == null ? null : c - 1)), 1000);
    return () => clearInterval(iv);
  }, [showNext, paused, settings.autoplayNext]);
  useEffect(() => { if (countdown === 0) playNext(true); }, [countdown, playNext]);

  // ---------- keyboard ----------
  useEffect(() => {
    const key = (e) => {
      if (e.target && e.target.tagName === 'INPUT') return;
      const v = vref.current;
      chainRef.current = 0;
      const k = e.key;
      let handled = true;
      if (k === ' ' || k === 'k' || k === 'K' || k === 'MediaPlayPause') togglePlay();
      else if (k === 'ArrowRight' || k === 'l' || k === 'L') skip(10);
      else if (k === 'ArrowLeft' || k === 'j' || k === 'J') skip(-10);
      else if (k === 'ArrowUp') { setVol((v ? v.volume : volume) + 0.1); doFlash('vol'); }
      else if (k === 'ArrowDown') { setVol((v ? v.volume : volume) - 0.1); doFlash('vol'); }
      else if (k === 'm' || k === 'M') toggleMute();
      else if (k === 'f' || k === 'F') toggleFs();
      else if (k === '+' || k === '=') zoomBy(ZOOM_STEP);
      else if (k === '-' || k === '_') zoomBy(-ZOOM_STEP);
      else if (k === 'z' || k === 'Z') toggleFill();
      else if ((k === 'n' || k === 'N') && nextId) playNext(false);
      else if (k === 'c' || k === 'C') {
        const opts = [null, ...file.subs.map((s) => s.key)];
        const i = opts.indexOf(subKey);
        const nk = opts[(i + 1) % opts.length];
        chooseSub(nk);
        useApp.getState().notify(nk ? 'Subtitles: ' + file.subs.find((s) => s.key === nk).label : 'Subtitles off', 1500);
      } else if (k === '>' || k === '.') chooseRate(SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(rate) + 1)]);
      else if (k === '<' || k === ',') chooseRate(SPEEDS[Math.max(0, SPEEDS.indexOf(rate) - 1)]);
      else if (/^[0-9]$/.test(k)) seek((parseInt(k, 10) / 10) * dur);
      else if (k === 'Escape' || k === 'Backspace') {
        if (menu) setMenu(null);
        else if (useApp.getState().fullscreen && !enteredFs.current && k === 'Escape') window.lumora.setFullscreen(false);
        else close();
      } else handled = false;
      if (handled) { e.preventDefault(); poke(); }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  // ---------- scrubbing ----------
  const barRef = useRef(null);
  const scrubRef = useRef(false);
  const [hoverX, setHoverX] = useState(null);
  const [scrubT, setScrubT] = useState(null);
  const posToTime = (clientX) => {
    const r = barRef.current.getBoundingClientRect();
    return clamp((clientX - r.left) / r.width, 0, 1) * dur;
  };
  const onBarMove = (e) => {
    const r = barRef.current.getBoundingClientRect();
    setHoverX(clamp(e.clientX - r.left, 0, r.width));
    if (scrubRef.current) {
      const t = posToTime(e.clientX);
      setScrubT(t);
      const pct = clamp(t / dur, 0, 1);
      fillRef.current.style.transform = `scaleX(${pct})`;
      knobRef.current.style.left = `${pct * 100}%`;
    }
  };
  const onBarDown = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubRef.current = true;
    onBarMove(e);
  };
  const onBarUp = (e) => {
    if (!scrubRef.current) return;
    scrubRef.current = false;
    seek(posToTime(e.clientX));
    setScrubT(null);
  };

  if (!file || !title) return null;

  const previewT = scrubT != null ? scrubT : hoverX != null && barRef.current ? (hoverX / barRef.current.getBoundingClientRect().width) * dur : null;
  const tile = sprite && previewT != null ? Math.min(Math.floor(previewT / sprite.interval), sprite.cols * sprite.rows - 1) : null;
  const barW = barRef.current ? barRef.current.getBoundingClientRect().width : 1;
  const prevW = sprite ? sprite.w * 1.15 : 90;
  const prevLeft = hoverX != null ? clamp((scrubT != null ? (scrubT / dur) * barW : hoverX) - prevW / 2, 0, barW - prevW) : 0;
  const showSpinner = (waiting && !paused) || !src;
  const subSize = { small: 0.75, medium: 1, large: 1.3, xl: 1.65 }[settings.subtitleSize] || 1;
  const heading = title.type === 'series' ? (
    <><b>{title.name}</b> <span>{epLabel(file)}</span> <em>{episodeTitle(title, file)}</em></>
  ) : <b>{title.name}</b>;

  return (
    <div
      ref={rootRef}
      className={`player ${ui ? 'ui-on' : 'ui-off'} ${fullscreen ? 'is-fs' : ''}`}
      onMouseMove={() => { chainRef.current = 0; poke(); }}
      onMouseDown={() => { chainRef.current = 0; }}
    >
      <video
        ref={vref}
        className={`player-video ${fill ? 'is-fill' : ''}`}
        style={zoom !== 1 ? { transform: `scale(${zoom})` } : undefined}
        src={src}
        autoPlay
        playsInline
        onClick={() => { if (menu) setMenu(null); else togglePlay(); }}
        onDoubleClick={toggleFs}
        onLoadedMetadata={onLoaded}
        onTimeUpdate={onTime}
        onPlay={() => { setPaused(false); }}
        onPause={() => { setPaused(true); const v = vref.current; if (v) useApp.getState().saveProgress(fileId, realTime(), dur || v.duration); }}
        onPlaying={() => setWaiting(false)}
        onWaiting={() => setWaiting(true)}
        onSeeking={() => setWaiting(true)}
        onSeeked={() => setWaiting(false)}
        onCanPlay={() => setWaiting(false)}
        onEnded={onEnded}
        onError={(e) => {
          const err = e.currentTarget.error;
          if (mode === 'direct' && fallback(err && err.message)) return;
          setError(mode === 'direct' ? 'This file uses a format that could not be decoded.' : 'This file could not be converted for playback. Make sure ffmpeg is available (it ships inside Lumora’s installer).');
        }}
      />

      {lines.length > 0 && (
        <div className={`subs style-${settings.subtitleStyle} ${ui ? 'lift' : ''}`} style={{ '--sub-scale': subSize }}>
          {lines.map((l, i) => <span key={i} dangerouslySetInnerHTML={{ __html: l }} />)}
        </div>
      )}

      {showSpinner && !error && <div className="player-spinner"><i /></div>}

      {flash && (
        <div className="player-flash" key={flash.k}>
          {flash.kind === 'play' && <Play size={46} fill="currentColor" />}
          {flash.kind === 'pause' && <Pause size={46} fill="currentColor" />}
          {flash.kind === 'fwd' && <RotateCw size={46} />}
          {flash.kind === 'back' && <RotateCcw size={46} />}
          {flash.kind === 'vol' && <span className="flash-vol">{Math.round((muted ? 0 : volume) * 100)}%</span>}
        </div>
      )}

      {pausedLong && !menu && !error && (
        <div className="paused-card">
          <span className="pc-kicker">You’re watching</span>
          <h2>{title.name}</h2>
          {title.type === 'series' && <h3>{epLabel(file)} · {episodeTitle(title, file)}</h3>}
          <p>{(title.type === 'series' && episodeOverview(title, file)) || title.overview || (title.type === 'series' ? '' : fmtDuration(dur))}</p>
        </div>
      )}

      <div className="player-top">
        <button className="icon-btn big" onClick={close} aria-label="Back"><ArrowLeft size={30} /></button>
        <span className="grow" />
      </div>

      <div className="player-bottom" onMouseEnter={() => setOverControls(true)} onMouseLeave={() => setOverControls(false)}>
        <div className="seek">
          <div className="seek-inner" ref={barRef} onPointerMove={onBarMove} onPointerLeave={() => !scrubRef.current && setHoverX(null)} onPointerDown={onBarDown} onPointerUp={onBarUp}>
            {previewT != null && (
              <div className="seek-preview" style={{ left: prevLeft, width: prevW }}>
                {sprite && tile != null && (
                  <div
                    className="seek-thumb"
                    style={{
                      width: sprite.w, height: sprite.h,
                      backgroundImage: `url(${sprite.url})`,
                      backgroundPosition: `-${(tile % sprite.cols) * sprite.w}px -${Math.floor(tile / sprite.cols) * sprite.h}px`,
                      transform: 'scale(1.15)', transformOrigin: 'left top',
                    }}
                  />
                )}
                <span style={sprite ? { marginTop: sprite.h * 0.15 + 6 } : null}>{fmtTime(previewT)}</span>
              </div>
            )}
            <div className="seek-track">
              <div className="seek-buf" style={{ transform: `scaleX(${dur ? clamp(bufEnd / dur, 0, 1) : 0})` }} />
              {hoverX != null && <div className="seek-hover" style={{ width: hoverX }} />}
              <div className="seek-fill" ref={fillRef} />
            </div>
            <div className="seek-knob" ref={knobRef} />
          </div>
          <span className="seek-remaining">{fmtTime(Math.max(0, dur - time))}</span>
        </div>

        <div className="controls">
          <div className="ctl-left">
            <button className="icon-btn big" onClick={togglePlay} aria-label={paused ? 'Play' : 'Pause'}>{paused ? <Play size={32} fill="currentColor" /> : <Pause size={32} fill="currentColor" />}</button>
            <button className="icon-btn big skip" onClick={() => skip(-10)} aria-label="Back 10 seconds"><RotateCcw size={30} /><i>10</i></button>
            <button className="icon-btn big skip" onClick={() => skip(10)} aria-label="Forward 10 seconds"><RotateCw size={30} /><i>10</i></button>
            <div className="vol">
              <button className="icon-btn big" onClick={toggleMute} aria-label="Mute">{muted || volume === 0 ? <VolumeX size={30} /> : volume < 0.5 ? <Volume1 size={30} /> : <Volume2 size={30} />}</button>
              <div className="vol-slider">
                <input type="range" min="0" max="1" step="0.01" value={muted ? 0 : volume} onChange={(e) => setVol(parseFloat(e.target.value))} style={{ '--v': `${(muted ? 0 : volume) * 100}%` }} aria-label="Volume" />
              </div>
            </div>
            <span className="ctl-time">{fmtTime(time)} <i>/</i> {fmtTime(dur)}</span>
          </div>
          <div className="ctl-title">{heading}</div>
          <div className="ctl-right">
            {nextId && (
              <button className="icon-btn big" onClick={() => playNext(false)} aria-label="Next episode" data-tip="Next episode"><SkipForward size={30} fill="currentColor" /></button>
            )}
            {title.type === 'series' && (
              <button className={`icon-btn big ${menu === 'episodes' ? 'is-on' : ''}`} onClick={() => setMenu(menu === 'episodes' ? null : 'episodes')} aria-label="Episodes" data-tip="Episodes"><Layers size={29} /></button>
            )}
            <button className={`icon-btn big ${menu === 'subs' ? 'is-on' : ''}`} onClick={() => setMenu(menu === 'subs' ? null : 'subs')} aria-label="Audio and subtitles" data-tip="Audio & subtitles"><MessageSquareText size={29} /></button>
            <button className={`icon-btn big ${menu === 'speed' ? 'is-on' : ''}`} onClick={() => setMenu(menu === 'speed' ? null : 'speed')} aria-label="Playback speed" data-tip="Playback speed"><Gauge size={29} /></button>
            <button className={`icon-btn big ${menu === 'size' ? 'is-on' : ''} ${zoom !== 1 || fill ? 'has-dot' : ''}`} onClick={() => setMenu(menu === 'size' ? null : 'size')} aria-label="Picture size" data-tip="Picture size"><Scan size={29} /></button>
            <button className="icon-btn big" onClick={toggleFs} aria-label="Full screen">{fullscreen ? <Minimize size={29} /> : <Maximize size={29} />}</button>
          </div>
        </div>

        {menu === 'subs' && (
          <div className="pmenu pmenu-subs" onMouseDown={(e) => e.stopPropagation()}>
            <div className="pm-col">
              <h4>Audio</h4>
              {(file.audio.length ? file.audio : [{ index: 0, label: 'Original' }]).map((a) => (
                <button key={a.index} className={a.index === audioIdx ? 'on' : ''} onClick={() => chooseAudio(a.index)}>
                  {a.index === audioIdx ? <Check size={18} /> : <span className="ck" />} {a.label}
                </button>
              ))}
            </div>
            <div className="pm-col">
              <h4>Subtitles</h4>
              <button className={!subKey ? 'on' : ''} onClick={() => chooseSub(null)}>{!subKey ? <Check size={18} /> : <span className="ck" />} Off</button>
              {file.subs.map((s) => (
                <button key={s.key} className={s.key === subKey ? 'on' : ''} onClick={() => chooseSub(s.key)}>
                  {s.key === subKey ? <Check size={18} /> : <span className="ck" />} {s.label}{s.source === 'embedded' ? <em> · built-in</em> : null}
                </button>
              ))}
              {!file.subs.length && <p className="pm-hint">Put an .srt or .vtt next to the video with the same name to see it here.</p>}
              <div className="pm-size">
                {['small', 'medium', 'large', 'xl'].map((sz) => (
                  <button key={sz} className={settings.subtitleSize === sz ? 'on' : ''} onClick={() => useApp.getState().updateSettings({ subtitleSize: sz })} style={{ fontSize: { small: 12, medium: 15, large: 18, xl: 21 }[sz] }}>Aa</button>
                ))}
              </div>
            </div>
          </div>
        )}

        {menu === 'size' && (
          <div className="pmenu pmenu-size" onMouseDown={(e) => e.stopPropagation()}>
            <h4>Picture size</h4>
            <div className="size-zoom">
              <button className="size-step" onClick={() => zoomBy(-ZOOM_STEP)} disabled={zoom <= ZOOM_MIN} aria-label="Make the picture smaller"><Minus size={26} /></button>
              <div className="size-val"><b>{Math.round(zoom * 100)}%</b><span>{zoom === 1 ? 'Normal size' : 'Zoomed in'}</span></div>
              <button className="size-step" onClick={() => zoomBy(ZOOM_STEP)} disabled={zoom >= ZOOM_MAX} aria-label="Make the picture bigger"><Plus size={26} /></button>
            </div>
            <div className="size-modes">
              <button className={!fill ? 'on' : ''} onClick={() => fill && toggleFill()}>
                <i className="fit-ico" /><span><b>Fit</b><em>Whole picture, black bars if needed</em></span>
              </button>
              <button className={fill ? 'on' : ''} onClick={() => !fill && toggleFill()}>
                <i className="fill-ico" /><span><b>Fill screen</b><em>No black bars, edges may be cut off</em></span>
              </button>
            </div>
            <div className="size-foot">
              <button className="btn btn-glass sm" onClick={() => { setZoom(1); if (fill) toggleFill(); }} disabled={zoom === 1 && !fill}>Reset</button>
              <span className="pm-hint size-keys">Keys: + and − to zoom, Z for fill screen</span>
            </div>
          </div>
        )}

        {menu === 'speed' && (
          <div className="pmenu pmenu-speed" onMouseDown={(e) => e.stopPropagation()}>
            <h4>Playback speed</h4>
            <div className="speed-line">
              <div className="speed-rail" />
              {SPEEDS.map((s) => (
                <button key={s} className={s === rate ? 'on' : ''} onClick={() => chooseRate(s)}>
                  <i />
                  <span>{s === 1 ? '1x (Normal)' : `${s}x`}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {menu === 'episodes' && <EpisodesMenu title={title} currentId={fileId} onPick={(id) => { setMenu(null); useApp.getState().play(id, { start: 0 }); }} />}
      </div>

      {segment && !error && !menu && (
        <button className={`skip-btn ${ui ? 'lift' : ''}`} onClick={() => { autoSkipped.current.add(segment.kind); seek(segment.end); }}>
          {segment.label}
        </button>
      )}

      {showNext && !stillWatching && (
        <div className="next-card">
          <div className="nc-thumb"><Img src={nextF.thumb} alt="" fallbackText={episodeTitle(title, nextF)} /></div>
          <div className="nc-body">
            <span className="nc-kicker">Next episode</span>
            <b>{epLabel(nextF)} · {episodeTitle(title, nextF)}</b>
            <div className="nc-actions">
              <button className="btn btn-play sm" onClick={() => playNext(false)}>
                <Play size={16} fill="currentColor" /> {countdown != null ? `Next in ${countdown}` : 'Play next'}
                {countdown != null && <i className="nc-progress" style={{ animationDuration: '10s' }} />}
              </button>
              <button className="btn btn-glass sm" onClick={() => { setNextDismissed(true); setCountdown(null); }}>Watch credits</button>
            </div>
          </div>
        </div>
      )}

      {stillWatching && (
        <div className="still">
          <h2>Are you still watching {title.name}?</h2>
          <div className="still-actions">
            <button className="btn btn-play" onClick={() => { chainRef.current = 0; setStillWatching(false); nextId ? playNext(false) : vref.current && vref.current.play(); }}>Continue watching</button>
            <button className="btn btn-glass" onClick={close}>Back to browse</button>
          </div>
        </div>
      )}

      {error && (
        <div className="player-error">
          <h2>We couldn’t play this one</h2>
          <p>{error}</p>
          <p className="dim">{file.name}</p>
          <div className="still-actions">
            <button className="btn btn-play" onClick={() => window.lumora.reveal(fileId)}>Show in folder</button>
            <button className="btn btn-glass" onClick={close}>Back to browse</button>
          </div>
        </div>
      )}
    </div>
  );
}

function EpisodesMenu({ title, currentId, onPick }) {
  const view = useApp((s) => s.view);
  const pp = useApp.getState().pp();
  const files = title.files.map((id) => view.files[id]).filter(Boolean);
  const cur = view.files[currentId];
  const [season, setSeason] = useState(cur ? cur.season : files[0].season);
  const listRef = useRef(null);
  useEffect(() => {
    const el = listRef.current && listRef.current.querySelector('.is-current');
    if (el) el.scrollIntoView({ block: 'center' });
  }, [season]);
  return (
    <div className="pmenu pmenu-eps" onMouseDown={(e) => e.stopPropagation()}>
      <div className="pme-head">
        <h4>{title.name}</h4>
        {title.seasons.length > 1 && (
          <div className="pme-seasons">
            {title.seasons.map((s) => (
              <button key={s} className={s === season ? 'on' : ''} onClick={() => setSeason(s)}>{s === 0 ? 'Specials' : `Season ${s}`}</button>
            ))}
          </div>
        )}
      </div>
      <div className="pme-list" ref={listRef}>
        {files.filter((f) => f.season === season).map((f) => {
          const p = getProg(view, pp, f.id);
          const pct = p ? (isDone(p) ? 1 : p.pos / p.dur) : 0;
          return (
            <button key={f.id} className={`pme-ep ${f.id === currentId ? 'is-current' : ''}`} onClick={() => onPick(f.id)}>
              <span className="pme-n">{f.episode}</span>
              <span className="pme-thumb"><Img src={f.thumb} alt="" fallbackText="" />{pct > 0 && <span className="ep-bar"><i style={{ width: `${pct * 100}%` }} /></span>}</span>
              <span className="pme-t"><b>{episodeTitle(title, f)}</b><em>{fmtDuration(f.duration)}</em></span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
