import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useApp, AVATARS } from '../lib/store.js';
import { Avatar, Logo } from '../components/Brand.jsx';

export function ProfileGate() {
  const profiles = useApp((s) => s.state.profiles);
  const manage = useApp((s) => s.manageProfiles);
  const [editing, setEditing] = useState(null); // profile or {} for new
  const setManage = (v) => useApp.setState({ manageProfiles: v });

  if (editing) return <ProfileEditor profile={editing} onDone={() => setEditing(null)} canDelete={profiles.length > 1 && !!editing.id} />;

  return (
    <div className="gate">
      <div className="gate-logo"><Logo size={34} /></div>
      <div className="gate-inner">
        <h1>{manage ? 'Manage profiles' : 'Who’s watching?'}</h1>
        <div className="gate-list">
          {profiles.map((p, i) => (
            <button
              key={p.id}
              className={`gate-profile ${manage ? 'is-manage' : ''}`}
              style={{ animationDelay: `${i * 60}ms` }}
              onClick={() => (manage ? setEditing(p) : useApp.getState().selectProfile(p.id))}
            >
              <span className="gp-avatar">
                <Avatar index={p.avatar} size={150} />
                {manage && <span className="gp-edit"><Pencil size={34} /></span>}
              </span>
              <span className="gp-name">{p.name}</span>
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
    </div>
  );
}

function ProfileEditor({ profile, onDone, canDelete }) {
  const [name, setName] = useState(profile.name || '');
  const [avatar, setAvatar] = useState(profile.avatar || 0);
  const save = () => {
    if (!name.trim()) return;
    useApp.getState().saveProfile({ id: profile.id, name: name.trim().slice(0, 24), avatar });
    onDone();
  };
  return (
    <div className="gate">
      <div className="gate-logo"><Logo size={34} /></div>
      <div className="editor">
        <h1>{profile.id ? 'Edit profile' : 'Add profile'}</h1>
        <p className="dim">{profile.id ? 'Change the name or picture.' : 'Each profile keeps its own My List, ratings and viewing progress.'}</p>
        <div className="editor-main">
          <Avatar index={avatar} size={128} />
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
