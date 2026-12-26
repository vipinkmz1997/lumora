import { useEffect, useMemo, useState } from 'react';
import { Pencil, Plus, Trash2, Lock, X, Delete, Smile, Check } from 'lucide-react';
import { useApp, AVATARS, makePin, checkPin } from '../lib/store.js';
import { Avatar, Logo } from '../components/Brand.jsx';

export function ProfileGate() {
  const profiles = useApp((s) => s.state.profiles);
  const manage = useApp((s) => s.manageProfiles);
  const [editing, setEditing] = useState(null); // profile or {} for new
  const [pinFor, setPinFor] = useState(null); // { profile, then, reason }
  const setManage = (v) => useApp.setState({ manageProfiles: v });

  const open = (p) => {
    const go = () => (manage ? setEditing(p) : useApp.getState().selectProfile(p.id));
    if (p.pin) setPinFor({ profile: p, then: go, reason: manage ? 'edit' : 'open' });
    else go();
  };

  if (editing) return <ProfileEditor profile={editing} onDone={() => setEditing(null)} canDelete={profiles.length > 1 && !!editing.id} />;

  return (
    <div className="gate">
      <div className="gate-logo"><Logo size={34} /></div>
      <div className="gate-inner">
        <h1>{manage ? 'Manage profiles' : 'Who’s watching?'}</h1>
        <div className="gate-list">
          {profiles.map((p, i) => (
            <button key={p.id} className={`gate-profile ${manage ? 'is-manage' : ''}`} style={{ animationDelay: `${i * 60}ms` }} onClick={() => open(p)}>
              <span className="gp-avatar">
                <Avatar index={p.avatar} size={150} />
                {p.kids && <span className="gp-kids">Kids</span>}
                {manage && <span className="gp-edit"><Pencil size={34} /></span>}
              </span>
              <span className="gp-name">{p.name}</span>
              {p.pin && <span className="gp-lock"><Lock size={16} /></span>}
            </button>
          ))}
          {profiles.length < 6 && (
            <button className="gate-profile add" style={{ animationDelay: `${profiles.length * 60}ms` }} onClick={() => setEditing({ name: '', avatar: profiles.length % AVATARS })}>
              <span className="gp-avatar"><span className="gp-add"><Plus size={64} /></span></span>
              <span className="gp-name">Add profile</span>
            </button>
          )}
        </div>
        <button className={`btn ${manage ? 'btn-play' : 'btn-outline'}`} onClick={() => setManage(!manage)}>{manage ? 'Done' : 'Manage profiles'}</button>
      </div>
      {pinFor && <PinPad profile={pinFor.profile} reason={pinFor.reason} onCancel={() => setPinFor(null)} onOk={() => { const f = pinFor.then; setPinFor(null); f(); }} />}
    </div>
  );
}

export function PinPad({ profile, onOk, onCancel, reason = 'open' }) {
  const [pin, setPin] = useState('');
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (value) => {
    setBusy(true);
    const ok = await checkPin(profile, value);
    setBusy(false);
    if (ok) onOk();
    else { setBad(true); setPin(''); setTimeout(() => setBad(false), 700); }
  };
  const press = (d) => {
    if (busy) return;
    const v = (pin + d).slice(0, 4);
    setPin(v);
    if (v.length === 4) submit(v);
  };
  useEffect(() => {
    const key = (e) => {
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  return (
    <div className="pin-root" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className={`pin ${bad ? 'is-bad' : ''}`}>
        <button className="pin-close" onClick={onCancel} aria-label="Cancel"><X size={22} /></button>
        {profile && <Avatar index={profile.avatar} size={72} />}
        <p className="pin-kicker">{reason === 'edit' ? 'Enter the PIN to edit this profile' : 'Profile lock is on'}</p>
        <h2>Enter your PIN to {reason === 'edit' ? 'edit' : 'open'} {profile ? profile.name : 'this profile'}</h2>
        <div className="pin-dots">{[0, 1, 2, 3].map((i) => <i key={i} className={i < pin.length ? 'on' : ''} />)}</div>
        <div className="pin-keys">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => press(d)}>{d}</button>)}
          <span />
          <button onClick={() => press('0')}>0</button>
          <button onClick={() => setPin((p) => p.slice(0, -1))} aria-label="Delete"><Delete size={22} /></button>
        </div>
        <p className="pin-err">{bad ? 'That PIN isn’t right. Try again.' : ''}</p>
      </div>
    </div>
  );
}

const KIDS_HINT = /kid|child|cartoon|anim|family|disney|pixar|junior/i;

function ProfileEditor({ profile, onDone, canDelete }) {
  const lib = useApp((s) => s.lib);
  const [name, setName] = useState(profile.name || '');
  const [avatar, setAvatar] = useState(profile.avatar || 0);
  const [kids, setKids] = useState(!!profile.kids);
  const [folders, setFolders] = useState(profile.folders || []);
  const [pinMode, setPinMode] = useState(profile.pin ? 'keep' : 'off'); // off | keep | new
  const [newPin, setNewPin] = useState('');
  const [err, setErr] = useState('');

  const choices = useMemo(() => {
    const out = [];
    for (const root of lib.folders) {
      out.push({ path: root, label: root, root: true });
      for (const sub of (lib.subfolders && lib.subfolders[root]) || []) out.push({ path: sub, label: sub.slice(root.length).replace(/^[\\/]+/, ''), root: false });
    }
    return out;
  }, [lib]);

  const toggleKids = (v) => {
    setKids(v);
    if (v && !folders.length) setFolders(choices.filter((c) => !c.root && KIDS_HINT.test(c.label)).map((c) => c.path));
  };
  const toggleFolder = (p) => setFolders((f) => (f.includes(p) ? f.filter((x) => x !== p) : [...f, p]));

  const save = async () => {
    if (!name.trim()) return;
    if (pinMode === 'new' && !/^\d{4}$/.test(newPin)) { setErr('A PIN is 4 digits.'); return; }
    const patch = { name: name.trim().slice(0, 24), avatar, kids, folders: kids ? folders : [] };
    if (profile.id) patch.id = profile.id;
    if (pinMode === 'off') patch.pin = null;
    else if (pinMode === 'new') patch.pin = await makePin(newPin);
    useApp.getState().saveProfile(patch);
    onDone();
  };

  return (
    <div className="gate gate-edit">
      <div className="gate-logo"><Logo size={34} /></div>
      <div className="editor">
        <h1>{profile.id ? 'Edit profile' : 'Add profile'}</h1>
        <p className="dim">{profile.id ? 'Change the name, picture, kids setting or PIN.' : 'Each profile keeps its own My List, ratings and viewing progress.'}</p>
        <div className="editor-main">
          <div className="editor-av">
            <Avatar index={avatar} size={128} />
            {kids && <span className="gp-kids">Kids</span>}
          </div>
          <div className="editor-fields">
            <input autoFocus value={name} placeholder="Name" maxLength={24} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
            <span className="label">Choose a picture</span>
            <div className="avatar-pick">
              {Array.from({ length: AVATARS }).map((_, i) => (
                <button key={i} className={i === avatar ? 'on' : ''} onClick={() => setAvatar(i)} aria-label={`Picture ${i + 1}`}>
                  <Avatar index={i} size={56} />
                </button>
              ))}
            </div>

            <label className="toggle-row" onClick={() => toggleKids(!kids)}>
              <span><b><Smile size={16} /> Kids profile</b><em>Shows only the folders you pick below, and can’t open Settings or change the library.</em></span>
              <span className={`toggle ${kids ? 'on' : ''}`}><i /></span>
            </label>
            {kids && (
              <div className="folder-pick">
                {!choices.length && <p className="dim small">Add a library folder first, then pick which ones this profile can see.</p>}
                {choices.map((c) => (
                  <button key={c.path} className={`fp-item ${c.root ? 'root' : ''} ${folders.includes(c.path) ? 'on' : ''}`} onClick={() => toggleFolder(c.path)} title={c.path}>
                    <span className="fp-box">{folders.includes(c.path) && <Check size={14} />}</span>
                    <span className="fp-label">{c.root ? `${c.label}  (everything in it)` : c.label}</span>
                  </button>
                ))}
                {choices.length > 0 && !folders.length && <p className="warn small">Pick at least one folder, or this profile will show nothing.</p>}
              </div>
            )}

            <div className="choice-row">
              <span><b><Lock size={15} /> Profile lock</b><em>Ask for a 4-digit PIN to open or edit this profile.</em></span>
              <div className="seg">
                <button className={pinMode === 'off' ? 'on' : ''} onClick={() => setPinMode('off')}>Off</button>
                {profile.pin && <button className={pinMode === 'keep' ? 'on' : ''} onClick={() => setPinMode('keep')}>Keep PIN</button>}
                <button className={pinMode === 'new' ? 'on' : ''} onClick={() => setPinMode('new')}>{profile.pin ? 'New PIN' : 'Set PIN'}</button>
              </div>
            </div>
            {pinMode === 'new' && (
              <input className="pin-input" inputMode="numeric" maxLength={4} value={newPin} placeholder="4 digits" onChange={(e) => { setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4)); setErr(''); }} />
            )}
            {err && <p className="err small">{err}</p>}
          </div>
        </div>
        <div className="editor-actions">
          <button className="btn btn-play" onClick={save} disabled={!name.trim()}>Save</button>
          <button className="btn btn-outline" onClick={onDone}>Cancel</button>
          {canDelete && (
            <button className="btn btn-outline danger" onClick={() => { useApp.getState().deleteProfile(profile.id); onDone(); }}><Trash2 size={16} /> Delete profile</button>
          )}
        </div>
      </div>
    </div>
  );
}
