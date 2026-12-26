// Parses SRT and WebVTT into cues: { start, end, lines: [string] }.
function ts(s) {
  const m = s.trim().replace(',', '.').match(/(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?/);
  if (!m) return NaN;
  return (parseInt(m[1] || '0', 10) * 3600) + parseInt(m[2], 10) * 60 + parseInt(m[3], 10) + (m[4] ? parseInt(m[4].padEnd(3, '0'), 10) / 1000 : 0);
}

function cleanText(t) {
  const plain = t
    .replace(/\{\\[^}]*\}/g, '') // ASS override tags
    .replace(/\\N/g, ' ')
    .replace(/<(?!\/?(i|b|u)>)[^>]*>/gi, '') // drop every tag except i/b/u
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .trim();
  // Escape everything, then re-allow the three formatting tags.
  return plain
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/&lt;(\/?)(i|b|u)&gt;/gi, '<$1$2>');
}

export function parseSubtitles(text) {
  if (!text) return [];
  const src = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
  const blocks = src.split(/\n{2,}/);
  const cues = [];
  for (const b of blocks) {
    const lines = b.split('\n').filter((l) => l.trim() !== '');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, rest] = lines[i].split('-->');
    const start = ts(a);
    const end = ts(rest.trim().split(/\s+/)[0]);
    if (!isFinite(start) || !isFinite(end)) continue;
    const body = lines.slice(i + 1).map(cleanText).filter(Boolean);
    if (!body.length) continue;
    cues.push({ start, end, lines: body });
  }
  cues.sort((x, y) => x.start - y.start);
  return cues;
}

// Binary search for cues active at time t.
export function activeCues(cues, t) {
  if (!cues || !cues.length) return [];
  let lo = 0;
  let hi = cues.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cues[mid].start <= t) lo = mid;
    else hi = mid - 1;
  }
  const out = [];
  for (let i = Math.max(0, lo - 6); i <= Math.min(cues.length - 1, lo + 1); i++) {
    if (cues[i].start <= t && cues[i].end > t) out.push(cues[i]);
  }
  return out;
}
