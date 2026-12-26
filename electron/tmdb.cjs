// Optional online metadata from TMDB, using the user's own API key. Images are cached locally,
// so everything keeps working offline after the first fetch.
const fs = require('fs');
const path = require('path');

let doFetch = (...a) => fetch(...a);
function setFetch(fn) { doFetch = fn; }

const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';

async function api(key, p, params = {}) {
  const url = new URL(API + p);
  const headers = { accept: 'application/json' };
  if (key.length > 60) headers.authorization = 'Bearer ' + key; // v4 read access token
  else url.searchParams.set('api_key', key);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') url.searchParams.set(k, String(v));
  const r = await doFetch(url.toString(), { headers });
  if (r.status === 401) { const e = new Error('TMDB key rejected'); e.auth = true; throw e; }
  if (r.status === 429) { await new Promise((s) => setTimeout(s, 1500)); return api(key, p, params); }
  if (!r.ok) throw new Error('TMDB ' + r.status);
  return r.json();
}

async function verify(key) {
  try {
    await api(key, '/configuration');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.auth ? 'That key was not accepted by TMDB.' : 'Could not reach TMDB: ' + e.message };
  }
}

async function cacheImage(imgDir, size, p, prefix) {
  if (!p) return null;
  const name = `${prefix}_${size}_${p.replace(/[^a-zA-Z0-9.]/g, '')}`;
  const out = path.join(imgDir, name);
  if (fs.existsSync(out)) return name;
  try {
    const r = await doFetch(IMG + size + p);
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(out, buf);
    return name;
  } catch (_) {
    return null;
  }
}

function pickLogo(images) {
  const logos = (images && images.logos) || [];
  const en = logos.filter((l) => l.iso_639_1 === 'en' || l.iso_639_1 == null);
  const list = (en.length ? en : logos).filter((l) => !l.file_path.endsWith('.svg'));
  list.sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0) || b.width - a.width);
  return list[0] ? list[0].file_path : null;
}

function certificationMovie(d) {
  const rel = (d.release_dates && d.release_dates.results) || [];
  for (const cc of ['IN', 'US', 'GB']) {
    const r = rel.find((x) => x.iso_3166_1 === cc);
    const c = r && r.release_dates.map((x) => x.certification).find(Boolean);
    if (c) return c;
  }
  return null;
}
function certificationTv(d) {
  const rel = (d.content_ratings && d.content_ratings.results) || [];
  for (const cc of ['IN', 'US', 'GB']) {
    const r = rel.find((x) => x.iso_3166_1 === cc);
    if (r && r.rating) return r.rating;
  }
  return null;
}

async function lookup(key, title, imgDir) {
  const isTv = title.type === 'series';
  const search = await api(key, isTv ? '/search/tv' : '/search/movie', {
    query: title.name,
    [isTv ? 'first_air_date_year' : 'year']: title.year || undefined,
    include_adult: 'false',
  });
  let hit = (search.results || [])[0];
  if (!hit && title.year) {
    const again = await api(key, isTv ? '/search/tv' : '/search/movie', { query: title.name, include_adult: 'false' });
    hit = (again.results || [])[0];
  }
  if (!hit) return null;
  const d = await api(key, `/${isTv ? 'tv' : 'movie'}/${hit.id}`, {
    append_to_response: `credits,images,${isTv ? 'content_ratings' : 'release_dates'}`,
    include_image_language: 'en,null',
  });
  const prefix = (isTv ? 'tv' : 'mv') + d.id;
  const [poster, backdrop, logo] = await Promise.all([
    cacheImage(imgDir, 'w500', d.poster_path, prefix),
    cacheImage(imgDir, 'w1280', d.backdrop_path, prefix),
    cacheImage(imgDir, 'w500', pickLogo(d.images), prefix + 'logo'),
  ]);
  const cast = ((d.credits && d.credits.cast) || []).slice(0, 10).map((c) => c.name);
  const crew = (d.credits && d.credits.crew) || [];
  const directors = isTv ? (d.created_by || []).map((c) => c.name) : crew.filter((c) => c.job === 'Director').map((c) => c.name);
  const meta = {
    tmdbId: d.id,
    title: isTv ? d.name : d.title,
    overview: d.overview || '',
    tagline: d.tagline || '',
    genres: (d.genres || []).map((g) => g.name),
    rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
    year: parseInt((isTv ? d.first_air_date : d.release_date) || '', 10) || null,
    runtime: isTv ? (d.episode_run_time || [])[0] || null : d.runtime || null,
    certification: isTv ? certificationTv(d) : certificationMovie(d),
    cast,
    directors,
    poster: poster ? `lumora://img/${poster}` : null,
    backdrop: backdrop ? `lumora://img/${backdrop}` : null,
    logo: logo ? `lumora://img/${logo}` : null,
    episodes: {},
  };
  if (isTv) {
    const seasons = [...new Set(title.seasons || [])];
    await Promise.all(
      seasons.map(async (n) => {
        try {
          const s = await api(key, `/tv/${d.id}/season/${n}`);
          for (const ep of s.episodes || []) {
            meta.episodes[`${n}:${ep.episode_number}`] = { name: ep.name, overview: ep.overview, runtime: ep.runtime || null };
          }
        } catch (_) {}
      })
    );
  }
  return meta;
}

module.exports = { lookup, verify, setFetch };
