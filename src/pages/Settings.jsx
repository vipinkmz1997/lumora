import { useEffect, useState } from 'react';
import { FolderPlus, Trash2, RefreshCw, KeyRound, Check, Loader2, HardDrive, Info, Keyboard, Sparkles, Film } from 'lucide-react';
import { useApp, useSettings } from '../lib/store.js';

function Toggle({ value, onChange, label, hint }) {
  return (
    <label className="toggle-row" onClick={() => onChange(!value)}>
      <span>
        <b>{label}</b>
        {hint && <em>{hint}</em>}
      </span>
      <span className={`toggle ${value ? 'on' : ''}`}><i /></span>
    </label>
  );
}

export function SettingsPage() {
  const lib = useApp((s) => s.lib);
  const scan = useApp((s) => s.scan);
  const info = useApp((s) => s.info);
  const settings = useSettings();
  const set = (patch) => useApp.getState().updateSettings(patch);
  const [key, setKey] = useState(settings.tmdbKey || '');
  const [keyState, setKeyState] = useState(null);
  const view = useApp((s) => s.view);

  useEffect(() => setKey(settings.tmdbKey || ''), [settings.tmdbKey]);

  const saveKey = async () => {
    const k = key.trim();
    if (!k) { set({ tmdbKey: '' }); setKeyState({ ok: true, msg: 'Key removed. Lumora is using local artwork only.' }); return; }
    setKeyState({ busy: true });
    const r = await window.lumora.verifyTmdb(k);
    if (r.ok) { set({ tmdbKey: k }); setKeyState({ ok: true, msg: 'Key works. Artwork and details are being fetched in the background.' }); }
    else setKeyState({ ok: false, msg: r.error });
  };

  const counts = { movies: view.list.filter((t) => t.type === 'movie').length, series: view.list.filter((t) => t.type === 'series').length, files: Object.keys(lib.files).length };
  const busy = scan.phase && scan.phase !== 'idle';

  return (
    <div className="page settings">
      <h1 className="page-title">Settings</h1>

      <section className="set-card">
        <h2><HardDrive size={20} /> Library folders</h2>
        <p className="dim">Lumora watches these folders and adds new videos automatically. Your files are never moved or changed.</p>
        <div className="folder-list">
          {lib.folders.map((f) => (
            <div className="folder" key={f}>
              <span title={f}><bdi>{f}</bdi></span>
              <button className="icon-btn" onClick={() => window.lumora.removeFolder(f)} aria-label="Remove folder" data-tip="Remove from library"><Trash2 size={18} /></button>
            </div>
          ))}
          {!lib.folders.length && <div className="folder empty">No folders yet.</div>}
        </div>
        <div className="set-actions">
          <button className="btn btn-play sm" onClick={() => window.lumora.addFolder()}><FolderPlus size={18} /> Add folder</button>
          <button className="btn btn-glass sm" onClick={() => window.lumora.rescan()} disabled={busy}><RefreshCw size={16} className={busy ? 'spin' : ''} /> Rescan now</button>
          <span className="set-stat">{counts.movies} films · {counts.series} series · {counts.files} files</span>
        </div>
        {busy && (
          <div className="scan-status">
            <Loader2 size={16} className="spin" />
            <span>{scan.phase === 'scanning' ? 'Looking for videos…' : scan.phase === 'metadata' ? `Fetching details ${scan.done}/${scan.total}` : `Preparing artwork ${scan.done}/${scan.total}`}{scan.current ? ` · ${scan.current}` : ''}</span>
            {scan.total > 0 && <div className="bar"><i style={{ width: `${(scan.done / scan.total) * 100}%` }} /></div>}
          </div>
        )}
        <details className="naming">
          <summary>How should I name my files?</summary>
          <ul>
            <li><b>Films:</b> <code>Films/Inception (2010)/Inception (2010).mkv</code> or just <code>Inception.2010.1080p.mkv</code></li>
            <li><b>Series:</b> <code>Series/Dark/Season 1/Dark S01E02.mkv</code> or <code>Dark/S01E02 - Lies.mp4</code></li>
            <li><b>Subtitles:</b> same name as the video, like <code>Inception (2010).en.srt</code>, or a <code>Subs</code> folder next to it.</li>
            <li><b>Collections:</b> top-level folders such as <code>Anime</code> or <code>Kids</code> become their own rows.</li>
          </ul>
        </details>
      </section>

      <section className="set-card">
        <h2><Sparkles size={20} /> Artwork & details (optional)</h2>
        <p className="dim">
          Lumora works fully offline using frames from your own videos. If you add a free TMDB API key, it also fetches posters, title logos,
          synopses, cast, genres and episode names. Get one at themoviedb.org under Settings, then API.
        </p>
        <div className="key-row">
          <KeyRound size={18} />
          <input type="password" value={key} placeholder="TMDB API key (v3) or read access token" onChange={(e) => { setKey(e.target.value); setKeyState(null); }} onKeyDown={(e) => e.key === 'Enter' && saveKey()} />
          <button className="btn btn-play sm" onClick={saveKey} disabled={keyState && keyState.busy}>{keyState && keyState.busy ? <Loader2 size={16} className="spin" /> : <Check size={16} />} Save</button>
        </div>
        {keyState && keyState.msg && <p className={keyState.ok ? 'ok' : 'err'}>{keyState.msg}</p>}
        {settings.tmdbKey && (
          <div className="set-actions">
            <button className="btn btn-glass sm" onClick={() => window.lumora.refreshMetadata()}><RefreshCw size={16} /> Refresh all details</button>
          </div>
        )}
      </section>

      <section className="set-card">
        <h2><Film size={20} /> Playback</h2>
        <Toggle label="Autoplay previews" hint="Play muted clips on the hero banner and when hovering a title." value={settings.autoplayPreviews} onChange={(v) => set({ autoplayPreviews: v })} />
        <Toggle label="Previews start with sound" value={settings.previewSound} onChange={(v) => set({ previewSound: v })} />
        <Toggle label="Autoplay next episode" hint="Starts the next episode a few seconds after the credits begin." value={settings.autoplayNext} onChange={(v) => set({ autoplayNext: v })} />
        <Toggle label="Open the player in full screen" value={settings.playerFullscreen} onChange={(v) => set({ playerFullscreen: v })} />
        <div className="choice-row">
          <span><b>Subtitle size</b></span>
          <div className="seg">
            {['small', 'medium', 'large', 'xl'].map((s) => <button key={s} className={settings.subtitleSize === s ? 'on' : ''} onClick={() => set({ subtitleSize: s })}>{s === 'xl' ? 'Extra large' : s[0].toUpperCase() + s.slice(1)}</button>)}
          </div>
        </div>
        <div className="choice-row">
          <span><b>Subtitle style</b></span>
          <div className="seg">
            {[['classic', 'Classic shadow'], ['box', 'Dark box'], ['yellow', 'Yellow']].map(([k, l]) => <button key={k} className={settings.subtitleStyle === k ? 'on' : ''} onClick={() => set({ subtitleStyle: k })}>{l}</button>)}
          </div>
        </div>
      </section>

      <section className="set-card">
        <h2><Sparkles size={20} /> Appearance</h2>
        <Toggle label="Play the intro animation at launch" value={settings.showIntro} onChange={(v) => set({ showIntro: v })} />
        <Toggle label="Reduce motion" hint="Fewer zoom and slide animations." value={settings.reduceMotion} onChange={(v) => set({ reduceMotion: v })} />
      </section>

      <section className="set-card">
        <h2><Keyboard size={20} /> Keyboard shortcuts</h2>
        <div className="keys">
          {[
            ['Space / K', 'Play or pause'], ['← / →', 'Back or forward 10 seconds'], ['↑ / ↓', 'Volume'], ['M', 'Mute'], ['F', 'Full screen'],
            ['C', 'Cycle subtitles'], ['N', 'Next episode'], ['< / >', 'Slower or faster'], ['0 – 9', 'Jump to 0% – 90%'], ['Esc', 'Back'], ['/ or Ctrl+F', 'Search'],
          ].map(([k, d]) => <div key={k}><kbd>{k}</kbd><span>{d}</span></div>)}
        </div>
      </section>

      <section className="set-card">
        <h2><Info size={20} /> About</h2>
        <p className="dim">Lumora {info && info.version} · Video tools: {info && info.ffmpeg ? 'ready' : 'not found, so thumbnails and format conversion are off'}</p>
        <p className="dim small">App data: {info && info.dataDir}</p>
        <div className="set-actions">
          <button className="btn btn-glass sm" onClick={() => { window.lumora.clearCache(); useApp.getState().notify('Rebuilding artwork in the background'); }}><RefreshCw size={16} /> Rebuild thumbnails</button>
        </div>
      </section>
    </div>
  );
}
