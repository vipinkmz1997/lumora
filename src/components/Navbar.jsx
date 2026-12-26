import { useEffect, useRef, useState } from 'react';
import { Lock, Search, X, ChevronDown, Settings, Users, FolderPlus, RefreshCw, Loader2 } from 'lucide-react';
import { useApp, useProfile } from '../lib/store.js';
import { Logo, Avatar } from './Brand.jsx';
import { PinPad } from '../pages/ProfileGate.jsx';

const LINKS = [
  ['home', 'Home'],
  ['series', 'Series'],
  ['movies', 'Films'],
  ['new', 'New & Added'],
  ['mylist', 'My List'],
];

export function Navbar() {
  const page = useApp((s) => s.page);
  const query = useApp((s) => s.query);
  const scan = useApp((s) => s.scan);
  const profile = useProfile();
  const profiles = useApp((s) => s.state.profiles);
  const fullscreen = useApp((s) => s.fullscreen);
  const [solid, setSolid] = useState(false);
  const [searchOpen, setSearchOpen] = useState(!!query);
  const [menu, setMenu] = useState(false);
  const [pinFor, setPinFor] = useState(null);
  const kids = !!(profile && profile.kids);
  const inputRef = useRef(null);
  const menuTimer = useRef(null);

  useEffect(() => {
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setSolid(window.scrollY > 12));
    };
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  useEffect(() => {
    const key = (e) => {
      if (useApp.getState().player) return;
      const tag = (e.target && e.target.tagName) || '';
      if ((e.key === '/' && tag !== 'INPUT') || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f')) {
        e.preventDefault();
        setSearchOpen(true);
        setTimeout(() => inputRef.current && inputRef.current.focus(), 10);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  useEffect(() => { if (!query && document.activeElement !== inputRef.current) setSearchOpen(false); }, [query]);

  const busy = scan && scan.phase && scan.phase !== 'idle';
  const showMenu = () => { clearTimeout(menuTimer.current); setMenu(true); };
  const hideMenu = () => { clearTimeout(menuTimer.current); menuTimer.current = setTimeout(() => setMenu(false), 220); };

  return (
    <header className={`nav ${solid ? 'is-solid' : ''} ${fullscreen ? 'is-full' : ''}`}>
      <div className="nav-left">
        {kids && <span className="kids-chip">Kids</span>}
        <button className="nav-logo" onClick={() => useApp.getState().go('home')} aria-label="Lumora home"><Logo size={28} /></button>
        <nav className="nav-links">
          {LINKS.map(([id, label]) => (
            <button key={id} className={page === id ? 'is-active' : ''} onClick={() => useApp.getState().go(id)}>{label}</button>
          ))}
        </nav>
      </div>
      <div className="nav-right">
        {busy && (
          <button className="scan-pill" onClick={() => useApp.getState().go('settings')} title={scan.current || ''}>
            <Loader2 size={14} className="spin" />
            <span>
              {scan.phase === 'scanning' ? 'Scanning folders' : scan.phase === 'metadata' ? 'Fetching artwork' : 'Preparing'}
              {scan.total ? ` ${scan.done}/${scan.total}` : '…'}
            </span>
          </button>
        )}
        <div className={`search ${searchOpen ? 'is-open' : ''}`}>
          <button className="icon-btn" onClick={() => { setSearchOpen(true); setTimeout(() => inputRef.current && inputRef.current.focus(), 10); }} aria-label="Search">
            <Search size={21} />
          </button>
          <input
            ref={inputRef}
            value={query}
            placeholder="Titles, people, genres, collections"
            onChange={(e) => useApp.getState().setQuery(e.target.value)}
            onBlur={() => !query && setSearchOpen(false)}
            onKeyDown={(e) => { if (e.key === 'Escape') { useApp.getState().setQuery(''); e.currentTarget.blur(); } }}
          />
          {query && (
            <button className="icon-btn clear" onClick={() => { useApp.getState().setQuery(''); inputRef.current && inputRef.current.focus(); }} aria-label="Clear search"><X size={16} /></button>
          )}
        </div>
        <div className="profile-menu" onMouseEnter={showMenu} onMouseLeave={hideMenu}>
          <button className="profile-btn" onClick={() => setMenu(!menu)} aria-label="Account">
            <Avatar index={profile ? profile.avatar : 0} size={34} />
            <ChevronDown size={16} className={`caret ${menu ? 'up' : ''}`} />
          </button>
          <div className={`dropdown ${menu ? 'is-open' : ''}`}>
            <div className="dd-arrow" />
            {profiles.filter((p) => !profile || p.id !== profile.id).map((p) => (
              <button key={p.id} className="dd-item" onClick={() => { setMenu(false); if (p.pin) setPinFor(p); else useApp.getState().selectProfile(p.id); }}>
                <Avatar index={p.avatar} size={30} /> <span>{p.name}</span>{p.pin && <Lock size={13} className="dd-lock" />}
              </button>
            ))}
            {!kids && <>
            <button className="dd-item" onClick={() => { setMenu(false); useApp.setState({ manageProfiles: true }); useApp.getState().leaveProfile(); }}>
              <Users size={18} /> <span>Manage profiles</span>
            </button>
            <button className="dd-item" onClick={() => { setMenu(false); window.lumora.addFolder(); }}>
              <FolderPlus size={18} /> <span>Add a folder</span>
            </button>
            <button className="dd-item" onClick={() => { setMenu(false); window.lumora.rescan(); useApp.getState().notify('Checking your folders for new videos'); }}>
              <RefreshCw size={18} /> <span>Rescan library</span>
            </button>
            <button className="dd-item" onClick={() => { setMenu(false); useApp.getState().go('settings'); }}>
              <Settings size={18} /> <span>Settings</span>
            </button>
            </>}
            <div className="dd-sep" />
            <button className="dd-item center" onClick={() => { setMenu(false); useApp.getState().leaveProfile(); }}>Switch profile</button>
          </div>
        </div>
      </div>
      {pinFor && <PinPad profile={pinFor} onCancel={() => setPinFor(null)} onOk={() => { const p = pinFor; setPinFor(null); useApp.getState().selectProfile(p.id); }} />}
    </header>
  );
}
