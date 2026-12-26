import { useId } from 'react';

export function LogoMark({ size = 32 }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#c4b5fd" />
          <stop offset="0.45" stopColor="#7c3aed" />
          <stop offset="1" stopColor="#06b6d4" />
        </linearGradient>
        <radialGradient id={`r${id}`} cx="0.3" cy="0.2" r="0.9">
          <stop offset="0" stopColor="#fff" stopOpacity="0.45" />
          <stop offset="0.6" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect x="3" y="3" width="58" height="58" rx="19" fill={`url(#g${id})`} />
      <rect x="3" y="3" width="58" height="58" rx="19" fill={`url(#r${id})`} />
      <path d="M12 44c9-14 25-22 42-21" stroke="#fff" strokeOpacity="0.28" strokeWidth="3" fill="none" strokeLinecap="round" />
      <path d="M26 20.6v22.8c0 1.9 2 3 3.6 2l18.2-11.4c1.5-.9 1.5-3.1 0-4L29.6 18.6c-1.6-1-3.6.1-3.6 2z" fill="#fff" />
    </svg>
  );
}

export function Logo({ size = 30, wordmark = true, className = '' }) {
  return (
    <span className={`logo ${className}`} style={{ '--logo-size': size + 'px' }}>
      <LogoMark size={size} />
      {wordmark && <span className="logo-word">lumora</span>}
    </span>
  );
}

const PALETTES = [
  ['#8b5cf6', '#22d3ee'],
  ['#f59e0b', '#ef4444'],
  ['#10b981', '#3b82f6'],
  ['#ec4899', '#8b5cf6'],
  ['#06b6d4', '#14b8a6'],
  ['#f97316', '#facc15'],
  ['#6366f1', '#a855f7'],
  ['#84cc16', '#10b981'],
];

export function Avatar({ index = 0, size = 40, className = '' }) {
  const id = useId().replace(/:/g, '');
  const [a, b] = PALETTES[index % PALETTES.length];
  const v = index % 4;
  return (
    <svg className={`avatar ${className}`} width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <linearGradient id={`a${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={a} />
          <stop offset="1" stopColor={b} />
        </linearGradient>
      </defs>
      <rect width="100" height="100" rx="14" fill={`url(#a${id})`} />
      <circle cx="80" cy="18" r="30" fill="#fff" opacity="0.08" />
      {v === 0 && (
        <g fill="#fff">
          <circle cx="35" cy="42" r="6" />
          <circle cx="65" cy="42" r="6" />
          <path d="M30 62c10 12 30 12 40 0" stroke="#fff" strokeWidth="6" fill="none" strokeLinecap="round" />
        </g>
      )}
      {v === 1 && (
        <g stroke="#fff" strokeWidth="6" fill="none" strokeLinecap="round">
          <path d="M28 44c4-6 10-6 14 0M58 44c4-6 10-6 14 0" />
          <path d="M36 64h28" />
        </g>
      )}
      {v === 2 && (
        <g fill="#fff">
          <rect x="28" y="36" width="12" height="14" rx="6" />
          <rect x="60" y="36" width="12" height="14" rx="6" />
          <path d="M34 64c6 8 26 8 32 0z" />
        </g>
      )}
      {v === 3 && (
        <g fill="#fff">
          <circle cx="36" cy="44" r="5" />
          <path d="M58 44h14" stroke="#fff" strokeWidth="6" strokeLinecap="round" />
          <path d="M34 62c8 10 24 10 32 2" stroke="#fff" strokeWidth="6" fill="none" strokeLinecap="round" />
        </g>
      )}
    </svg>
  );
}
