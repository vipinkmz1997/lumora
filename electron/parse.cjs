// Turns messy file and folder names into clean titles, years, seasons and episodes.
const path = require('path');

const VIDEO_EXT = new Set(['.mp4', '.m4v', '.mkv', '.webm', '.mov', '.avi', '.wmv', '.flv', '.ts', '.m2ts', '.mts', '.mpg', '.mpeg', '.3gp', '.ogv', '.divx', '.vob']);
const SUB_EXT = new Set(['.srt', '.vtt']);

const JUNK_RE = new RegExp(
  '(?:^|[\\s\\[\\(\\-])(' +
    [
      '2160p', '1440p', '1080p', '1080i', '720p', '576p', '480p', '360p', '4k', 'uhd', 'hdr10\\+?', 'hdr', 'dv', 'dovi',
      'x26[45]', 'h\\.?26[45]', 'hevc', 'avc', 'xvid', 'divx', '10bit', '8bit', 'bluray', 'blu-ray', 'brrip', 'bdrip', 'bdremux',
      'web-?dl', 'web-?rip', 'web', 'hdtv', 'hdrip', 'dvdrip', 'dvdscr', 'dvd', 'remux', 'proper', 'repack', 'extended', 'unrated',
      'imax', 'remastered', 'aac[0-9.]*', 'ac3', 'eac3', 'dts(?:-hd)?', 'truehd', 'atmos', 'ddp?[0-9.]*', 'flac', 'opus',
      'yify', 'yts(?:\\.[a-z]+)?', 'rarbg', 'amzn', 'nf', 'dsnp', 'hmax', 'atvp', 'multi', 'dual[ -]?audio', 'subbed', 'dubbed',
      'esubs?', 'hindi', 'tamil', 'telugu', 'malayalam', 'eng', 'english', 'complete', 'internal', 'limited', 'hc',
    ].join('|') +
    ')(?=$|[\\s\\]\\)\\-.])',
  'i'
);

function clean(s) {
  if (!s) return '';
  let t = s
    .replace(/\[[^\]]*\]/g, ' ') // [Group]
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const m = t.match(JUNK_RE);
  if (m) t = t.slice(0, m.index);
  t = t
    .replace(/\(\s*\)/g, '')
    .replace(/[\s(\[]+$/g, '')
    .replace(/\s*[-–:,]+\s*$/g, '')
    .replace(/^\s*[-–:,]+\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Title-case shouty or all-lowercase names; leave mixed case alone.
  if (t && (t === t.toLowerCase() || t === t.toUpperCase())) {
    const small = new Set(['a', 'an', 'the', 'of', 'and', 'or', 'in', 'on', 'at', 'to', 'for', 'vs']);
    t = t
      .toLowerCase()
      .split(' ')
      .map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(' ');
  }
  return t;
}

function extractYear(s) {
  const m = s.match(/(?:^|[\s.(\[_-])((?:19[2-9]|20[0-4])\d)(?=$|[\s.)\]_-])/);
  return m ? { year: parseInt(m[1], 10), index: m.index + (m[0].length - m[1].length) } : null;
}

const SEASON_DIR_RE = /^(?:season|series|staffel|saison|temporada|s)[\s._-]*(\d{1,3})\b/i;
const SPECIALS_DIR_RE = /^(?:specials?|extras?)$/i;

const EP_PATTERNS = [
  /\b[Ss](\d{1,3})[\s._-]*[Ee][Pp]?(\d{1,4})(?:[\s._-]*[Ee-](\d{1,4}))?/, // S01E02, S01E02-E03, s1ep2
  /\b(\d{1,2})x(\d{2,3})\b/, // 1x02
  /\bseason[\s._-]*(\d{1,3})[\s._-]*(?:episode|ep|e)[\s._-]*(\d{1,4})/i, // Season 1 Episode 2
];
const EP_ONLY_RE = /(?:^|[\s._-])(?:e|ep|episode|part|pt)[\s._-]*(\d{1,4})\b/i;
const LEADING_NUM_RE = /^(\d{1,3})(?:[\s._-]+|$)/;

function parseEpisode(base) {
  for (const re of EP_PATTERNS) {
    const m = base.match(re);
    if (m) {
      return { season: parseInt(m[1], 10), episode: parseInt(m[2], 10), episodeEnd: m[3] ? parseInt(m[3], 10) : null, before: base.slice(0, m.index), after: base.slice(m.index + m[0].length) };
    }
  }
  return null;
}

/**
 * Classify a video file relative to the library root it was found in.
 * Returns { kind: 'movie'|'episode', show, showYear, season, episode, epTitle, title, year, collection, groupKey }
 */
const TRAIL_NUM_RE = /(?:^|[\s._-])(?:e|ep|episode|part|pt|#)?[\s._-]*(\d{1,3})(?:\s*v\d)?\s*(?:\([^)]*\)|\[[^\]]*\])*\s*$/i;

function looksEpisodic(baseNames) {
  if (baseNames.length < 2) return false;
  const hits = baseNames.filter((b) => TRAIL_NUM_RE.test(b) || LEADING_NUM_RE.test(b) || EP_ONLY_RE.test(b));
  return hits.length >= 2 && hits.length / baseNames.length >= 0.6;
}

function classify(filePath, root, opts = {}) {
  const rel = path.relative(root, filePath);
  const parts = rel.split(/[\\/]/);
  const fileName = parts.pop();
  const base = fileName.replace(/\.[^.]+$/, '');
  const dirs = parts; // folders between root and file

  // Find a season folder in the path, nearest first.
  let seasonDirIdx = -1;
  let seasonFromDir = null;
  for (let i = dirs.length - 1; i >= 0; i--) {
    const sm = dirs[i].match(SEASON_DIR_RE);
    if (sm && !/^s\d{1,3}e\d/i.test(dirs[i])) {
      seasonDirIdx = i;
      seasonFromDir = parseInt(sm[1], 10);
      break;
    }
    if (SPECIALS_DIR_RE.test(dirs[i]) && i > 0) {
      seasonDirIdx = i;
      seasonFromDir = 0;
      break;
    }
  }

  const ep = parseEpisode(base);
  const yearOnly = /^(.*?)[\s._(\[-]+((?:19|20)\d\d)[\s.)\]_-]*$/.test(base);
  let isEpisode = !!ep || seasonDirIdx >= 0 || (!!opts.episodic && dirs.length > 0 && !yearOnly);

  if (isEpisode) {
    let season = ep ? ep.season : seasonFromDir;
    let episode = ep ? ep.episode : null;
    let epTitle = '';
    if (ep) epTitle = clean(ep.after.replace(/^[\s._-]+/, ''));
    if (episode == null) {
      const m = base.match(EP_ONLY_RE) || base.match(LEADING_NUM_RE) || base.match(TRAIL_NUM_RE);
      if (m) {
        episode = parseInt(m[1], 10);
        epTitle = m === base.match(TRAIL_NUM_RE) ? '' : clean(base.slice(m.index + m[0].length));
      }
    }
    if (seasonFromDir != null && season == null) season = seasonFromDir;
    if (season == null) season = 1;

    // Show name: folder above the season folder, else filename prefix, else nearest folder.
    let showRaw = '';
    let showDirIdx = -1;
    if (seasonDirIdx > 0) {
      showDirIdx = seasonDirIdx - 1;
      showRaw = dirs[showDirIdx];
    } else if (ep && clean(ep.before)) {
      showRaw = ep.before;
      // If the file lives in a folder whose name matches, use that folder (it usually carries the year).
      if (dirs.length) {
        const d = dirs[dirs.length - 1];
        if (normKey(clean(d)).startsWith(normKey(clean(ep.before)).slice(0, 6))) {
          showRaw = d;
          showDirIdx = dirs.length - 1;
        }
      }
    } else if (dirs.length) {
      showDirIdx = seasonDirIdx === 0 ? -1 : dirs.length - 1;
      showRaw = showDirIdx >= 0 ? dirs[showDirIdx] : path.basename(root);
    } else {
      // A lone file named like "Episode 3" right in the root: treat as a movie instead.
      isEpisode = false;
    }

    if (isEpisode) {
      const y = extractYear(showRaw);
      let show = clean(y ? showRaw.slice(0, y.index) : showRaw) || clean(showRaw) || 'Untitled Series';
      show = show.replace(/\s*\(\s*$/, '').trim();
      if (episode == null) episode = 0;
      if (epTitle && normKey(epTitle) === normKey(show)) epTitle = '';
      const collection = pickCollection(dirs, showDirIdx);
      return {
        kind: 'episode',
        show,
        showYear: y ? y.year : null,
        season,
        episode,
        episodeEnd: ep ? ep.episodeEnd : null,
        epTitle: stripYearOnly(epTitle),
        collection,
        groupKey: 'tv:' + normKey(show),
      };
    }
  }

  // Movie.
  const y = extractYear(base);
  let title = clean(y ? base.slice(0, y.index) : base);
  let year = y ? y.year : null;
  let titleDirIdx = -1;
  if (dirs.length) {
    const d = dirs[dirs.length - 1];
    const dy = extractYear(d);
    const dTitle = clean(dy ? d.slice(0, dy.index) : d);
    const genericName = !title || /^(movie|film|video|title|main|feature|\d+)$/i.test(title);
    if (genericName && dTitle) {
      title = dTitle;
      titleDirIdx = dirs.length - 1;
    } else if (dTitle && normKey(dTitle) === normKey(title)) {
      titleDirIdx = dirs.length - 1;
    }
    if (!year && dy && titleDirIdx >= 0) year = dy.year;
  }
  if (!title) title = base.replace(/[._]+/g, ' ').trim() || base;
  return {
    kind: 'movie',
    title,
    year,
    collection: pickCollection(dirs, titleDirIdx),
    groupKey: 'movie:' + normKey(title) + ':' + (year || ''),
  };
}

const GENERIC_COLLECTIONS = /^(movies?|films?|tv|tv ?shows?|series|shows?|videos?|media|downloads?|library|complete|new folder)$/i;

function pickCollection(dirs, titleDirIdx) {
  const limit = titleDirIdx >= 0 ? titleDirIdx : dirs.length;
  for (let i = 0; i < limit; i++) {
    const c = clean(dirs[i]);
    if (c && !GENERIC_COLLECTIONS.test(c) && !SEASON_DIR_RE.test(dirs[i])) return c;
  }
  return null;
}

function stripYearOnly(s) {
  return /^\(?\d{4}\)?$/.test(s) ? '' : s;
}

function normKey(s) {
  return (s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/&/g, 'and')
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, '');
}

// Sidecar subtitles: movie.srt, movie.en.srt, movie.English.forced.srt, Subs/movie.srt
const LANG_NAMES = { en: 'English', eng: 'English', hi: 'Hindi', hin: 'Hindi', ml: 'Malayalam', mal: 'Malayalam', ta: 'Tamil', tam: 'Tamil', te: 'Telugu', tel: 'Telugu', kn: 'Kannada', es: 'Spanish', spa: 'Spanish', fr: 'French', fre: 'French', fra: 'French', de: 'German', ger: 'German', deu: 'German', it: 'Italian', ita: 'Italian', pt: 'Portuguese', por: 'Portuguese', ja: 'Japanese', jpn: 'Japanese', ko: 'Korean', kor: 'Korean', zh: 'Chinese', chi: 'Chinese', zho: 'Chinese', ar: 'Arabic', ara: 'Arabic', ru: 'Russian', rus: 'Russian', nl: 'Dutch', tr: 'Turkish', und: 'Unknown' };

function langLabel(code, fallback) {
  if (!code) return fallback || 'Unknown';
  const c = code.toLowerCase();
  if (LANG_NAMES[c]) return LANG_NAMES[c];
  const byName = Object.values(LANG_NAMES).find((n) => n.toLowerCase() === c);
  return byName || fallback || code;
}

function sidecarLabel(videoBase, subFile) {
  const subBase = path.basename(subFile).replace(/\.[^.]+$/, '');
  let rest = subBase.length > videoBase.length && subBase.toLowerCase().startsWith(videoBase.toLowerCase()) ? subBase.slice(videoBase.length) : '';
  const tags = rest.split(/[._\s-]+/).filter(Boolean);
  let lang = null;
  let forced = false;
  let sdh = false;
  for (const t of tags) {
    const lt = t.toLowerCase();
    if (lt === 'forced') forced = true;
    else if (lt === 'sdh' || lt === 'cc' || lt === 'hi') sdh = lt !== 'hi' || !!lang;
    else if (!lang) lang = t;
  }
  let label = langLabel(lang, lang ? lang : 'Subtitles');
  if (forced) label += ' (Forced)';
  if (sdh) label += ' [CC]';
  return { lang: lang ? lang.toLowerCase() : 'und', label };
}

module.exports = { looksEpisodic, VIDEO_EXT, SUB_EXT, classify, clean, normKey, extractYear, sidecarLabel, langLabel };
