import { useEffect, useState } from 'react';
import { FolderPlus, Trash2, RefreshCw, KeyRound, Check, Loader2, HardDrive, Info, Keyboard, Sparkles, Film, Download, Upload, Tv, ShieldCheck, AlertTriangle } from 'lucide-react';
import QRCode from 'qrcode';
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
        <Toggle label="Skip intros automatically" hint="Lumora finds the opening that episodes share. Otherwise a Skip intro button appears." value={settings.autoSkipIntro} onChange={(v) => set({ autoSkipIntro: v })} />
        <Toggle label="Skip recaps automatically" hint="Jumps past “previously on” scenes taken from the episode before." value={settings.autoSkipRecap} onChange={(v) => set({ autoSkipRecap: v })} />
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

      <LanSection settings={settings} set={set} />
      <BackupSection />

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

function LanSection({ settings, set }) {
  const lan = useApp((s) => s.lan);
  const [qr, setQr] = useState(null);
  const [port, setPort] = useState(String(settings.lanPort || 8484));
  const [busy, setBusy] = useState(false);
  const url = lan.urls && lan.urls[0];

  useEffect(() => {
    if (!url) { setQr(null); return; }
    QRCode.toDataURL(url, { margin: 1, width: 180, color: { dark: '#0b0b12', light: '#ffffff' } }).then(setQr).catch(() => setQr(null));
  }, [url]);

  const toggle = async (on) => {
    setBusy(true);
    const p = Math.max(1024, Math.min(65535, parseInt(port, 10) || 8484));
    set({ lanEnabled: on, lanPort: p });
    const st = await window.lumora.lanSet(on, p);
    useApp.setState({ lan: st });
    if (on && st.error) set({ lanEnabled: false });
    setBusy(false);
  };

  return (
    <section className="set-card">
      <h2><Tv size={20} /> Watch on other devices</h2>
      <p className="dim">Stream your library to a phone, tablet or TV browser on the same home Wi-Fi. It’s off until you turn it on, and each device has to enter the pairing code below once.</p>
      <Toggle label="Allow devices on my home network" hint={lan.running ? `On, at port ${lan.port}` : 'Off'} value={!!lan.running} onChange={(v) => !busy && toggle(v)} />
      {!lan.running && (
        <div className="choice-row">
          <span><b>Port</b><em>Change it only if another program already uses 8484.</em></span>
          <input className="port-input" value={port} inputMode="numeric" onChange={(e) => setPort(e.target.value.replace(/\D/g, '').slice(0, 5))} />
        </div>
      )}
      {lan.error && <p className="err"><AlertTriangle size={15} /> {lan.error}</p>}
      {lan.running && (
        <div className="lan-box">
          {qr && <img className="lan-qr" src={qr} alt="QR code with the address to open" />}
          <div className="lan-info">
            <span className="label">On your phone or TV, open</span>
            {lan.urls.length ? lan.urls.map((u) => <code key={u} className="lan-url">{u}</code>) : <p className="warn small">This computer doesn’t seem to be on a home network right now.</p>}
            <span className="label">Pairing code</span>
            <div className="lan-code">{lan.code}</div>
            <div className="set-actions">
              <button className="btn btn-glass sm" onClick={async () => useApp.setState({ lan: await window.lumora.lanNewCode() })}><RefreshCw size={15} /> New code</button>
              {lan.devices && lan.devices.length > 0 && (
                <button className="btn btn-glass sm" onClick={async () => { useApp.setState({ lan: await window.lumora.lanForget() }); useApp.getState().notify('All devices will need the pairing code again'); }}><Trash2 size={15} /> Forget {lan.devices.length} paired device{lan.devices.length > 1 ? 's' : ''}</button>
              )}
            </div>
            {lan.devices && lan.devices.length > 0 && (
              <div className="lan-devices">
                <span className="label">Paired devices</span>
                {lan.devices.map((d) => (
                  <div className="lan-dev" key={d.id}>
                    <span>{d.name}</span>
                    <em>{d.remote ? 'Can control this PC' : 'Streams only'}</em>
                    {d.remote && <button className="btn btn-glass sm" onClick={async () => useApp.setState({ lan: await window.lumora.revokeRemote(d.id) })}>Stop remote</button>}
                  </div>
                ))}
              </div>
            )}
            <p className="dim small"><ShieldCheck size={14} /> Only devices on your home network are answered. Locked profiles still ask for their PIN, kids profiles still see only their folders, and a phone can control this PC only after you allow it here. The first time, Windows may ask whether Lumora can use the network: choose Private networks.</p>
          </div>
        </div>
      )}
    </section>
  );
}

function BackupSection() {
  const [pending, setPending] = useState(null);
  const [msg, setMsg] = useState(null);
  const doExport = async () => {
    const r = await useApp.getState().exportBackup();
    if (r && r.ok) setMsg({ ok: true, text: `Saved to ${r.path}` });
  };
  const pick = async () => {
    setMsg(null);
    const r = await window.lumora.importBackup();
    if (!r.ok) { if (r.error) setMsg({ ok: false, text: r.error }); return; }
    const b = r.backup;
    const progress = Object.values(b.state.perProfile || {}).reduce((a, pp) => a + Object.keys(pp.progress || {}).length, 0);
    setPending({ backup: b, name: r.name, profiles: b.state.profiles.length, progress, date: b.exportedAt ? new Date(b.exportedAt).toLocaleString() : '' });
  };
  const restore = async () => {
    const added = await useApp.getState().restoreBackup(pending.backup);
    setPending(null);
    useApp.getState().notify(`Backup restored${added ? `, and ${added} folder${added > 1 ? 's' : ''} re-added` : ''}`, 3500);
  };
  return (
    <section className="set-card">
      <h2><Download size={20} /> Backup and restore</h2>
      <p className="dim">Save your profiles, My List, ratings, watch progress and settings to one file, then load it on another computer. Progress follows the video files themselves, so it carries over even if they live in different folders.</p>
      <div className="set-actions">
        <button className="btn btn-play sm" onClick={doExport}><Download size={16} /> Back up now</button>
        <button className="btn btn-glass sm" onClick={pick}><Upload size={16} /> Restore from a backup</button>
      </div>
      {msg && <p className={msg.ok ? 'ok small' : 'err small'}>{msg.text}</p>}
      {pending && (
        <div className="confirm-box">
          <p><b>Restore {pending.name}?</b> It has {pending.profiles} profile{pending.profiles > 1 ? 's' : ''} and {pending.progress} watch-progress entr{pending.progress === 1 ? 'y' : 'ies'}{pending.date ? `, saved ${pending.date}` : ''}. It replaces the profiles, lists and progress on this computer.</p>
          <div className="set-actions">
            <button className="btn btn-play sm" onClick={restore}>Replace and restore</button>
            <button className="btn btn-glass sm" onClick={() => setPending(null)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}
