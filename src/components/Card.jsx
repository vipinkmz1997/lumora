import { memo, useRef } from 'react';
import { Img } from './Img.jsx';
import { useApp } from '../lib/store.js';
import { useHover } from './HoverCard.jsx';
import { epLabel } from '../lib/format.js';
import { Play } from 'lucide-react';

export const Card = memo(function Card({ title, item, eager = false, rank }) {
  const ref = useRef(null);
  const timer = useRef(null);
  const file = useApp((s) => (item ? s.view.files[item.fileId] : null));
  const hover = useHover;

  const onEnter = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!ref.current) return;
      hover.getState().open({ title, item, rect: ref.current.getBoundingClientRect(), el: ref.current });
    }, 430);
  };
  const onLeave = () => {
    clearTimeout(timer.current);
    hover.getState().leaveCard(ref.current);
  };
  const onClick = () => {
    clearTimeout(timer.current);
    hover.getState().close(true);
    if (item) useApp.getState().play(item.fileId, { start: item.next ? 0 : undefined });
    else useApp.getState().openModal(title.id);
  };

  return (
    <div
      ref={ref}
      className={`card ${item ? 'card-continue' : ''}`}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && onClick()}
      aria-label={title.name}
    >
      <div className="card-media">
        <Img src={item && file && file.thumb && title.type === 'series' ? file.thumb : title.thumb} alt={title.name} eager={eager} fallbackText={title.name} />
        <div className="card-scrim" />
        {title.logo ? (
          <img className="card-logo" src={title.logo} alt="" loading="lazy" decoding="async" draggable={false} />
        ) : (
          <div className="card-title">{title.name}</div>
        )}
        {title.isNew && !item && <span className="badge-new">{title.type === 'series' ? 'New episodes' : 'Recently added'}</span>}
        {item && (
          <>
            <div className="card-play"><Play size={22} fill="currentColor" /></div>
            {title.type === 'series' && file && <span className="card-ep">{item.next ? 'Next · ' : ''}{epLabel(file)}</span>}
          </>
        )}
        {rank != null && <span className="card-rank">{rank}</span>}
      </div>
      {item && (
        <div className="card-progress">
          <i style={{ transform: `scaleX(${Math.max(0.02, Math.min(1, item.pct || 0))})` }} />
        </div>
      )}
    </div>
  );
});
