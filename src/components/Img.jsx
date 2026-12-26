import { memo, useState } from 'react';
import { hashStr } from '../lib/format.js';

// Lazy, async-decoded image that fades in; falls back to a generated gradient tile.
export const Img = memo(function Img({ src, alt = '', className = '', eager = false, fallbackText }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <Fallback text={fallbackText || alt} className={className} />;
  return (
    <img
      src={src}
      alt={alt}
      draggable={false}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      className={`img ${loaded ? 'is-loaded' : ''} ${className}`}
      onLoad={() => setLoaded(true)}
      onError={() => setFailed(true)}
    />
  );
});

export function Fallback({ text = '', className = '' }) {
  const h = hashStr(text || 'x');
  const hue1 = h % 360;
  const hue2 = (hue1 + 60 + (h % 80)) % 360;
  return (
    <div
      className={`img img-fallback is-loaded ${className}`}
      style={{ background: `radial-gradient(120% 120% at 20% 10%, hsl(${hue1} 55% 32%), hsl(${hue2} 60% 12%) 70%)` }}
    >
      <span>{text}</span>
    </div>
  );
}
