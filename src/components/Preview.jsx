import { useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/store.js';

// Muted, auto-starting clip of a local file, used by the hero, hover cards and the details modal.
export function PreviewVideo({ fileId, delay = 800, startFrac = 0.3, maxSeconds = 40, muted = true, active = true, onState, className = '' }) {
  const ref = useRef(null);
  const [show, setShow] = useState(false);
  const [src, setSrc] = useState(null);
  const file = useApp((s) => (fileId ? s.view.files[fileId] : null));
  const blocked = useApp((s) => !!s.player || !s.focused);

  useEffect(() => {
    setShow(false);
    setSrc(null);
    if (!fileId || !active) return;
    const t = setTimeout(() => setSrc(`lumora://media/${fileId}`), delay);
    return () => clearTimeout(t);
  }, [fileId, active, delay]);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (blocked) v.pause();
    else if (src && show) v.play().catch(() => {});
  }, [blocked, src, show]);

  useEffect(() => {
    if (ref.current) ref.current.muted = muted;
  }, [muted]);

  useEffect(() => {
    onState && onState(show ? 'playing' : 'idle');
  }, [show]); // eslint-disable-line

  if (!src) return null;
  return (
    <video
      ref={ref}
      className={`preview-video ${show ? 'is-on' : ''} ${className}`}
      src={src}
      muted={muted}
      playsInline
      preload="auto"
      onLoadedMetadata={(e) => {
        const v = e.currentTarget;
        const d = v.duration || (file && file.duration) || 0;
        if (d > 60) v.currentTime = d * startFrac;
        v.play().catch(() => {});
      }}
      onPlaying={(e) => {
        if (e.currentTarget.videoWidth === 0) return; // audio only / undecodable video: keep the still image
        setShow(true);
      }}
      onTimeUpdate={(e) => {
        const v = e.currentTarget;
        const d = v.duration || 0;
        if (!v._t0) v._t0 = v.currentTime;
        if (v.currentTime - v._t0 > maxSeconds || (d && d - v.currentTime < 1.5)) {
          setShow(false);
          v.pause();
        }
      }}
      onError={() => setSrc(null)}
      onEnded={() => setShow(false)}
    />
  );
}
