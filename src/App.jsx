import { useEffect, useState } from 'react';
import { FolderPlus, Film, Tv, Sparkles } from 'lucide-react';
import { useApp, useSettings } from './lib/store.js';
import { Navbar } from './components/Navbar.jsx';
import { Browse } from './pages/Browse.jsx';
import { MyList, NewPage, SearchPage } from './pages/Lists.jsx';
import { SettingsPage } from './pages/Settings.jsx';
import { ProfileGate } from './pages/ProfileGate.jsx';
import { DetailsModal } from './components/DetailsModal.jsx';
import { HoverLayer } from './components/HoverCard.jsx';
import { PlayerHost } from './components/Player.jsx';
import { SkeletonRows } from './components/Row.jsx';
import { Logo, LogoMark } from './components/Brand.jsx';
import { RemoteBridge } from './components/RemoteBridge.jsx';

export default function App() {
  const booted = useApp((s) => s.booted);
  const [intro, setIntro] = useState(true);
  const showIntro = useApp((s) => (s.state ? s.state.settings.showIntro && !s.state.settings.reduceMotion : true));

  useEffect(() => { useApp.getState().boot(); }, []);
  useEffect(() => {
    if (!booted) return;
    const t = setTimeout(() => setIntro(false), showIntro ? 1900 : 0);
    return () => clearTimeout(t);
  }, [booted, showIntro]);

  return (
    <>
      {booted && <Shell />}
      {(intro || !booted) && <Splash leaving={booted && !intro} />}
    </>
  );
}

function Splash({ leaving }) {
  return (
    <div className={`splash ${leaving ? 'is-leaving' : ''}`}>
      <div className="splash-glow" />
      <div className="splash-mark"><LogoMark size={120} /></div>
      <div className="splash-word">lumora</div>
    </div>
  );
}

function Shell() {
  const profileId = useApp((s) => s.profileId);
  const page = useApp((s) => s.page);
  const lib = useApp((s) => s.lib);
  const settings = useSettings();
  const playerOpen = useApp((s) => !!s.player);
  const toast = useApp((s) => s.toast);
  const [drag, setDrag] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', !!settings.reduceMotion);
  }, [settings.reduceMotion]);

  useEffect(() => {
    let depth = 0;
    const enter = (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { depth++; setDrag(true); e.preventDefault(); } };
    const over = (e) => e.preventDefault();
    const leave = () => { depth = Math.max(0, depth - 1); if (!depth) setDrag(false); };
    const drop = async (e) => {
      e.preventDefault();
      depth = 0;
      setDrag(false);
      let added = 0;
      for (const f of e.dataTransfer.files) {
        const p = window.lumora.pathForFile(f);
        if (p && (await window.lumora.addPath(p))) added++;
      }
      useApp.getState().notify(added ? `Added ${added} folder${added > 1 ? 's' : ''}. Scanning now.` : 'Drop a folder (not a single file) to add it.');
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  let content;
  if (!profileId) content = <ProfileGate />;
  else if (!lib.folders.length) content = <Welcome />;
  else {
    const firstScan = !Object.keys(lib.titles).length && useApp.getState().scan.phase !== 'idle';
    content = (
      <div className={`app ${playerOpen ? 'player-open' : ''}`}>
        <div className="drag-strip" />
        <Navbar />
        <main className="main" key={page}>
          {firstScan ? <FirstScan /> :
            page === 'home' ? <Browse kind="home" /> :
            page === 'series' ? <Browse kind="series" /> :
            page === 'movies' ? <Browse kind="movies" /> :
            page === 'mylist' ? <MyList /> :
            page === 'new' ? <NewPage /> :
            page === 'search' ? <SearchPage /> :
            page === 'settings' ? <SettingsPage /> : null}
        </main>
        <footer className="footer"><Logo size={18} /> <span>Your library, beautifully. Everything stays on this computer.</span></footer>
        <HoverLayer />
        <DetailsModal />
      </div>
    );
  }

  return (
    <>
      {content}
      <PlayerHost />
      <RemoteBridge />
      {toast && <div className="toast" key={toast.id}>{toast.text}</div>}
      {drag && profileId && <div className="dropzone"><div><FolderPlus size={48} /><b>Drop folders to add them to your library</b></div></div>}
    </>
  );
}

function FirstScan() {
  const scan = useApp((s) => s.scan);
  return (
    <div className="first-scan">
      <div className="fs-head">
        <div className="fs-pulse"><LogoMark size={44} /></div>
        <div>
          <h2>Building your library</h2>
          <p>{scan.total ? `Preparing ${scan.done} of ${scan.total} videos${scan.current ? ` · ${scan.current}` : ''}` : 'Looking for movies and series…'}</p>
        </div>
      </div>
      <SkeletonRows count={3} />
    </div>
  );
}

function Welcome() {
  return (
    <div className="welcome">
      <div className="drag-strip" />
      <div className="welcome-bg">
        {Array.from({ length: 18 }).map((_, i) => <i key={i} style={{ '--k': i }} />)}
      </div>
      <div className="welcome-inner">
        <Logo size={44} />
        <h1>All your films and series.<br />One beautiful place.</h1>
        <p>Choose the folders where you keep your videos. Lumora finds films and series, makes artwork from the videos themselves, remembers where you stopped, and plays almost any format.</p>
        <button className="btn btn-play xl" onClick={() => window.lumora.addFolder()}><FolderPlus size={24} /> Add a folder</button>
        <span className="dim">or drag a folder onto this window</span>
        <div className="welcome-feats">
          <div><Film size={22} /><b>Films & series</b><span>Sorted automatically from your folder and file names</span></div>
          <div><Tv size={22} /><b>Picks up where you left off</b><span>Per profile, with next-episode autoplay</span></div>
          <div><Sparkles size={22} /><b>Works offline</b><span>Optional TMDB key for posters and synopses</span></div>
        </div>
      </div>
    </div>
  );
}
