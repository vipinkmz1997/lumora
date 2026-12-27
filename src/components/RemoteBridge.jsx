import { useEffect, useState } from 'react';
import { Smartphone } from 'lucide-react';
import { useApp, profileAllows } from '../lib/store.js';

// Connects phone-remote commands to the desktop app, and asks before a new phone may take control.
export function RemoteBridge() {
  const [asks, setAsks] = useState([]);

  useEffect(() => {
    const offReq = window.lumora.onRemoteRequest((r) => setAsks((a) => (a.some((x) => x.id === r.id) ? a : [...a, r])));
    const offCmd = window.lumora.onRemoteCmd((c) => {
      const st = useApp.getState();
      if (c.cmd === 'playFile') {
        playFromRemote(c);
        return;
      }
      if (!st.player) return;
      window.dispatchEvent(new CustomEvent('lumora-remote', { detail: c }));
    });
    return () => { offReq(); offCmd(); };
  }, []);

  const answer = async (r, allow) => {
    await window.lumora.answerRemote(r.id, allow);
    setAsks((a) => a.filter((x) => x.id !== r.id));
    useApp.getState().notify(allow ? `${r.name} can now control Lumora` : `${r.name} wasn’t allowed`);
  };

  const r = asks[0];
  if (!r) return null;
  return (
    <div className="pin-root remote-ask">
      <div className="pin">
        <div className="ra-icon"><Smartphone size={34} /></div>
        <p className="pin-kicker">Phone remote</p>
        <h2>Allow “{r.name}” to control Lumora on this PC?</h2>
        <p className="dim ra-text">It could start, pause and skip what’s playing here. Its own streaming isn’t affected either way, and you can remove it later in Settings.</p>
        <div className="editor-actions">
          <button className="btn btn-play" onClick={() => answer(r, true)}>Allow</button>
          <button className="btn btn-outline" onClick={() => answer(r, false)}>Don’t allow</button>
        </div>
      </div>
    </div>
  );
}

function playFromRemote(c) {
  const st = useApp.getState();
  const file = st.fullView.files[c.fileId];
  if (!file) return;
  if (!st.profileId) {
    // The phone already opened (and, if locked, unlocked) this profile.
    if (!st.state.profiles.some((p) => p.id === c.profileId)) return;
    st.selectProfile(c.profileId);
  }
  const prof = useApp.getState().profile();
  if (prof && prof.kids && !profileAllows(prof, file)) {
    st.notify('The PC is on a kids profile that can’t show that title');
    return;
  }
  useApp.getState().play(c.fileId, { start: c.start });
}
