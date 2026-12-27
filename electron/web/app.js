/* Lumora for phones, tablets and TVs. Served by the desktop app on your home network. */
(function () {
  'use strict';

  // ---------- tiny DOM helpers (all text goes through textContent) ----------
  function h(tag, attrs) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'style') el.setAttribute('style', v);
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (let i = 2; i < arguments.length; i++) {
      const c = arguments[i];
      if (c == null || c === false) continue;
      if (Array.isArray(c)) c.forEach((x) => x != null && x !== false && el.append(x));
      else el.append(c);
    }
    return el;
  }
  const app = document.getElementById('app');
  const show = (el) => { app.replaceChildren(el); window.scrollTo(0, 0); };
  const fmt = (s) => {
    s = Math.max(0, Math.floor(s || 0));
    const hh = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    return (hh ? hh + ':' + String(m).padStart(2, '0') : m) + ':' + String(ss).padStart(2, '0');
  };
  const dur = (s) => { const m = Math.round((s || 0) / 60); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + (m % 60 ? (m % 60) + 'm' : ''); };
  const epLabel = (f) => (f.season === 0 ? 'Special ' + f.episode : 'S' + f.season + ':E' + f.episode);
  const isDone = (p) => !!p && (p.done || p.pos >= p.dur * 0.94 || p.dur - p.pos < 40);

  const PALETTES = [['#8b5cf6', '#22d3ee'], ['#f59e0b', '#ef4444'], ['#10b981', '#3b82f6'], ['#ec4899', '#8b5cf6'], ['#06b6d4', '#14b8a6'], ['#f97316', '#facc15'], ['#6366f1', '#a855f7'], ['#84cc16', '#10b981']];
  function avatar(p, size) {
    const c = PALETTES[(p.avatar || 0) % PALETTES.length];
    return h('span', { class: 'av', style: 'width:' + size + 'px;height:' + size + 'px;background:linear-gradient(135deg,' + c[0] + ',' + c[1] + ');font-size:' + Math.round(size * 0.42) + 'px', text: (p.name || '?').slice(0, 1).toUpperCase() });
  }
  function logo() {
    return h('span', { class: 'logo' }, h('img', { src: '/icon.svg', alt: '' }), h('span', { text: 'lumora' }));
  }

  // ---------- API ----------
  let profile = null;
  let lib = null;
  async function api(path, body) {
    const opts = { headers: {} , credentials: 'same-origin' };
    if (profile) opts.headers['x-lumora-profile'] = profile.id;
    if (body) { opts.method = 'POST'; opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const r = await fetch(path, opts);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'Request failed'); e.status = r.status; throw e; }
    return j;
  }
  const q = () => (profile ? '?profile=' + encodeURIComponent(profile.id) : '');

  // ---------- pairing ----------
  function pairScreen(msg) {
    const input = h('input', { class: 'code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', placeholder: '••••••', 'aria-label': 'Pairing code' });
    const err = h('p', { class: 'err', text: msg || '' });
    const go = async () => {
      err.textContent = '';
      try {
        await api('/api/pair', { code: input.value, device: deviceName() });
        start();
      } catch (e) { err.textContent = e.message; input.value = ''; input.focus(); }
    };
    input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 6); if (input.value.length === 6) go(); });
    show(h('div', { class: 'center' },
      logo(),
      h('h1', { text: 'Connect to your library' }),
      h('p', { class: 'dim', text: 'On your computer, open Lumora, go to Settings, then “Watch on other devices”, and enter the 6-digit code shown there.' }),
      input, err,
      h('button', { class: 'btn primary', onclick: go, text: 'Connect' })));
    setTimeout(() => input.focus(), 50);
  }
  function deviceName() {
    const ua = navigator.userAgent;
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/iPad/.test(ua)) return 'iPad';
    if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet or TV';
    if (/SMART-TV|SmartTV|Tizen|Web0S|webOS|BRAVIA|AFT|CrKey/i.test(ua)) return 'TV';
    if (/Mac/.test(ua)) return 'Mac';
    if (/Windows/.test(ua)) return 'Windows PC';
    return 'Browser';
  }

  // ---------- profiles ----------
  async function profilesScreen() {
    const list = await api('/api/profiles');
    show(h('div', { class: 'center' },
      logo(),
      h('h1', { text: 'Who’s watching?' }),
      h('div', { class: 'profiles' }, list.map((p) => h('button', { class: 'profile', onclick: () => pick(p) },
        avatar(p, 96), h('span', { text: p.name }), p.kids ? h('em', { class: 'kids', text: 'Kids' }) : null, p.locked ? h('em', { class: 'lock', text: '🔒' }) : null)))));
  }
  async function pick(p) {
    if (p.locked) return pinScreen(p);
    profile = p;
    localStorage.setItem('lumora.profile', p.id);
    home();
  }
  function pinScreen(p) {
    let pin = '';
    const dots = h('div', { class: 'dots' }, [0, 1, 2, 3].map(() => h('i')));
    const err = h('p', { class: 'err' });
    const paint = () => [...dots.children].forEach((d, i) => d.classList.toggle('on', i < pin.length));
    const press = async (d) => {
      if (pin.length >= 4) return;
      pin += d; paint();
      if (pin.length === 4) {
        try { await api('/api/unlock', { profile: p.id, pin }); profile = p; localStorage.setItem('lumora.profile', p.id); home(); }
        catch (e) { err.textContent = e.message; pin = ''; setTimeout(paint, 250); }
      }
    };
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k) =>
      k ? h('button', { onclick: () => (k === '⌫' ? (pin = pin.slice(0, -1), paint()) : press(k)), text: k }) : h('span'));
    show(h('div', { class: 'center' },
      avatar(p, 72),
      h('p', { class: 'dim', text: 'Profile lock is on' }),
      h('h1', { text: 'Enter the PIN for ' + p.name }),
      dots, h('div', { class: 'keys' }, keys), err,
      h('button', { class: 'btn ghost', onclick: profilesScreen, text: 'Back' })));
    document.onkeydown = (e) => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') { pin = pin.slice(0, -1); paint(); } };
  }

  // ---------- home ----------
  function resume(t) {
    const lp = lib.lastPlayed[t.id];
    if (t.type === 'movie') {
      const f = t.files[0];
      return { file: f, start: f.progress && !isDone(f.progress) && f.progress.pos > 20 ? f.progress.pos : 0 };
    }
    const cur = lp && t.files.find((f) => f.id === lp.fileId);
    if (cur) {
      if (cur.progress && !isDone(cur.progress)) return { file: cur, start: cur.progress.pos };
      const i = t.files.indexOf(cur);
      if (isDone(cur.progress) && t.files[i + 1]) return { file: t.files[i + 1], start: 0, next: true };
      return { file: cur, start: 0 };
    }
    return { file: t.files.find((f) => f.season !== 0) || t.files[0], start: 0 };
  }

  function card(t, extra) {
    const img = (extra && extra.thumb) || t.thumb;
    return h('button', { class: 'card', onclick: () => (extra && extra.play ? startPlay(t, extra.file, extra.start) : details(t)) },
      h('span', { class: 'card-img' },
        img ? h('img', { src: img, alt: '', loading: 'lazy', decoding: 'async' }) : h('span', { class: 'ph' }),
        t.logo ? h('img', { class: 'card-logo', src: t.logo, alt: '' }) : h('span', { class: 'card-title', text: t.name }),
        extra && extra.label ? h('span', { class: 'card-ep', text: extra.label }) : null),
      extra && extra.pct != null ? h('span', { class: 'bar' }, h('i', { style: 'width:' + Math.max(3, extra.pct * 100) + '%' })) : null);
  }
  function row(title, items) {
    if (!items.length) return null;
    return h('section', { class: 'row' }, h('h2', { text: title }), h('div', { class: 'track' }, items));
  }

  async function home() {
    document.onkeydown = null;
    unmountRemoteBar();
    try { lib = await api('/api/library' + q()); }
    catch (e) { if (e.status === 403) return profilesScreen(); throw e; }
    const titles = lib.titles.slice().sort((a, b) => a.name.localeCompare(b.name));
    const byId = Object.fromEntries(titles.map((t) => [t.id, t]));
    const cw = Object.entries(lib.lastPlayed).sort((a, b) => b[1].t - a[1].t).map(([tid]) => byId[tid]).filter(Boolean).map((t) => {
      const r = resume(t);
      if (t.type === 'movie' && !r.start) return null;
      const pct = r.next ? 0 : r.file.progress ? r.file.progress.pos / r.file.progress.dur : 0;
      return card(t, { play: true, file: r.file, start: r.start, pct, label: t.type === 'series' ? (r.next ? 'Next · ' : '') + epLabel(r.file) : '', thumb: t.type === 'series' ? r.file.thumb : null });
    }).filter(Boolean);
    const recent = titles.slice().sort((a, b) => b.addedAt - a.addedAt).slice(0, 20);
    const mine = lib.myList.map((id) => byId[id]).filter(Boolean);
    const cols = {};
    titles.forEach((t) => { if (t.collection) (cols[t.collection] = cols[t.collection] || []).push(t); });
    const hero = cw.length ? byId[Object.entries(lib.lastPlayed).sort((a, b) => b[1].t - a[1].t)[0][0]] : titles.filter((t) => t.backdrop)[Math.floor(Math.random() * Math.max(1, titles.filter((t) => t.backdrop).length))];
    const search = h('input', { class: 'search', type: 'search', placeholder: 'Search', 'aria-label': 'Search' });
    const results = h('div', { class: 'results' });
    search.addEventListener('input', () => {
      const s = search.value.trim().toLowerCase();
      results.replaceChildren(...(s ? titles.filter((t) => (t.name + ' ' + (t.collection || '') + ' ' + t.genres.join(' ')).toLowerCase().includes(s)).map((t) => card(t)) : []));
      body.style.display = s ? 'none' : '';
    });
    const body = h('div', null,
      hero ? heroEl(hero) : null,
      h('div', { class: 'rows' },
        row('Continue watching for ' + lib.profile.name, cw),
        row('Recently added', titles.length > 6 ? recent.map((t) => card(t)) : []),
        row('My List', mine.map((t) => card(t))),
        row('Series', titles.filter((t) => t.type === 'series').map((t) => card(t))),
        row('Films', titles.filter((t) => t.type === 'movie').map((t) => card(t))),
        Object.keys(cols).sort().filter((c) => cols[c].length > 1).map((c) => row(c, cols[c].map((t) => card(t)))),
        !titles.length ? h('p', { class: 'empty', text: lib.profile.kids ? 'Nothing to watch here yet. A grown-up can pick folders for this profile in Lumora on the computer.' : 'Your library is empty. Add folders in Lumora on your computer.' }) : null));
    show(h('div', { class: 'page' },
      h('header', { class: 'top' }, logo(), search,
        h('button', { class: 'pc-toggle' + (remoteOn ? ' on' : ''), onclick: toggleRemote, 'aria-pressed': remoteOn ? 'true' : 'false', text: remoteOn ? '🖥  Controlling PC' : '🖥  Control PC' }),
        h('button', { class: 'me', onclick: profilesScreen, 'aria-label': 'Switch profile' }, avatar(lib.profile, 34))),
      results, body));
    if (remoteOn) mountRemoteBar();
  }

  function heroEl(t) {
    const r = resume(t);
    return h('section', { class: 'hero' },
      t.backdrop ? h('img', { src: t.backdrop, alt: '' }) : null,
      h('div', { class: 'hero-fade' }),
      h('div', { class: 'hero-body' },
        t.logo ? h('img', { class: 'hero-logo', src: t.logo, alt: t.name }) : h('h1', { text: t.name }),
        h('p', { class: 'meta', text: [t.year, t.type === 'series' ? t.files.length + ' episodes' : dur(t.files[0].duration)].filter(Boolean).join(' · ') }),
        h('div', { class: 'actions' },
          h('button', { class: 'btn primary', onclick: () => startPlay(t, r.file, r.start), text: (remoteOn ? '▶  On PC: ' : '▶  ') + (r.start || r.next ? (t.type === 'series' ? (r.next ? 'Play ' : 'Resume ') + epLabel(r.file) : 'Resume') : 'Play') }),
          h('button', { class: 'btn ghost', onclick: () => details(t), text: 'More info' }))));
  }

  // ---------- details ----------
  function details(t) {
    const r = resume(t);
    const inList = lib.myList.includes(t.id);
    const seasons = [...new Set(t.files.map((f) => f.season))];
    let season = r.file.season;
    const eps = h('div', { class: 'eps' });
    const paintEps = () => eps.replaceChildren(...t.files.filter((f) => f.season === season).map((f) => h('button', { class: 'ep', onclick: () => { if (remoteOn) close(); startPlay(t, f, f.progress && !isDone(f.progress) ? f.progress.pos : 0); } },
      h('span', { class: 'ep-img' }, f.thumb ? h('img', { src: f.thumb, alt: '', loading: 'lazy' }) : null,
        f.progress ? h('span', { class: 'bar' }, h('i', { style: 'width:' + (isDone(f.progress) ? 100 : (f.progress.pos / f.progress.dur) * 100) + '%' })) : null),
      h('span', { class: 'ep-text' }, h('b', { text: f.episode + '. ' + f.title }), h('em', { text: dur(f.duration) }), f.overview ? h('small', { text: f.overview }) : null))));
    paintEps();
    const listBtn = h('button', { class: 'btn ghost', text: inList ? '✓ My List' : '+ My List', onclick: async () => {
      await api('/api/mylist' + q(), { titleId: t.id });
      const i = lib.myList.indexOf(t.id);
      if (i >= 0) lib.myList.splice(i, 1); else lib.myList.unshift(t.id);
      listBtn.textContent = lib.myList.includes(t.id) ? '✓ My List' : '+ My List';
    } });
    const sheet = h('div', { class: 'sheet-root', onclick: (e) => e.target === e.currentTarget && close() },
      h('div', { class: 'sheet' },
        h('button', { class: 'x', onclick: () => close(), 'aria-label': 'Close', text: '✕' }),
        h('div', { class: 'sheet-hero' }, t.backdrop ? h('img', { src: t.backdrop, alt: '' }) : null, h('div', { class: 'hero-fade' }),
          t.logo ? h('img', { class: 'sheet-logo', src: t.logo, alt: t.name }) : h('h1', { text: t.name })),
        h('div', { class: 'sheet-body' },
          h('div', { class: 'actions' },
            h('button', { class: 'btn primary', onclick: () => { close(); startPlay(t, r.file, r.start); }, text: (remoteOn ? '▶  Play on PC' : '▶  ' + (r.start ? 'Resume' : 'Play')) + (t.type === 'series' ? ' ' + epLabel(r.file) : '') }),
            listBtn),
          h('p', { class: 'meta', text: [t.rating ? '★ ' + t.rating : null, t.year, t.type === 'series' ? t.files.length + ' episodes' : dur(t.files[0].duration), t.genres.slice(0, 3).join(', ')].filter(Boolean).join(' · ') }),
          t.overview ? h('p', { text: t.overview }) : null,
          t.type === 'series' ? h('div', null,
            seasons.length > 1 ? h('div', { class: 'seasons' }, seasons.map((s) => h('button', { class: s === season ? 'on' : '', text: s === 0 ? 'Specials' : 'Season ' + s, onclick: (e) => { season = s; [...e.target.parentNode.children].forEach((b) => b.classList.toggle('on', b === e.target)); paintEps(); } }))) : null,
            eps) : null)));
    const close = () => { sheet.remove(); document.body.classList.remove('lock'); };
    document.body.classList.add('lock');
    document.body.append(sheet);
  }

  // ---------- phone remote (opt-in; normal streaming on this device is unchanged) ----------
  let remoteOn = localStorage.getItem('lumora.remote') === '1';
  let remotePoll = null;
  let remoteBar = null;
  let remoteNow = null;
  let toastT = null;

  function toast(text) {
    let t = document.querySelector('.toast');
    if (!t) { t = h('div', { class: 'toast' }); document.body.append(t); }
    t.textContent = text;
    t.classList.add('on');
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('on'), 2200);
  }
  const cmd = (name, extra) => api('/api/remote/cmd' + q(), Object.assign({ cmd: name }, extra || {})).catch((e) => toast(e.message));

  function startPlay(t, f, start) {
    if (!remoteOn) return play(t, f, start);
    cmd('playFile', { fileId: f.id, start: start || 0 }).then(() => toast('Playing on the PC: ' + t.name + (t.type === 'series' ? ' ' + epLabel(f) : '')));
  }

  async function toggleRemote() {
    if (remoteOn) { setRemote(false); return; }
    let r;
    try { r = await api('/api/remote/request' + q(), {}); } catch (e) { toast(e.message); return; }
    if (r.status === 'allowed') return setRemote(true);
    if (r.status === 'denied') return toast('The PC said no. Try again in a minute.');
    waitForApproval();
  }
  function waitForApproval() {
    let stop = false;
    const box = h('div', { class: 'sheet-root' }, h('div', { class: 'center wait' },
      h('div', { class: 'spin static' }),
      h('h1', { text: 'Check your PC' }),
      h('p', { class: 'dim', text: 'Lumora is asking on the computer whether this device may control it. Click Allow there.' }),
      h('button', { class: 'btn ghost', text: 'Cancel', onclick: () => { stop = true; box.remove(); } })));
    document.body.append(box);
    const tick = async () => {
      if (stop) return;
      try {
        const st = await api('/api/remote/state' + q());
        if (st.status === 'allowed') { box.remove(); setRemote(true); toast('You’re now controlling the PC'); return; }
        if (st.status === 'denied' || st.status === 'none') { box.remove(); toast('The PC didn’t allow it'); return; }
      } catch (_) {}
      setTimeout(tick, 1200);
    };
    tick();
  }
  function setRemote(on) {
    remoteOn = on;
    localStorage.setItem('lumora.remote', on ? '1' : '0');
    home();
  }

  function mountRemoteBar() {
    clearInterval(remotePoll);
    if (remoteBar) remoteBar.remove();
    const title = h('b', { text: 'Connecting…' });
    const sub = h('span', { class: 'rb-sub' });
    const fill = h('i', { class: 'rb-fill' });
    const knob = h('i', { class: 'rb-knob' });
    const bubble = h('span', { class: 'rb-bubble' });
    const timeEl = h('span', { class: 'rb-time' });
    const ppBtn = h('button', { class: 'rb-pp', text: '▶', onclick: () => cmd('toggle'), 'aria-label': 'Play or pause' });
    const skipBtn = h('button', { class: 'rb-skip', style: 'display:none', onclick: () => cmd('skip') });
    const seekEl = h('div', { class: 'rb-seek', role: 'slider', 'aria-label': 'Seek on the PC', tabindex: '0' }, h('div', { class: 'rb-rail' }, fill), knob, bubble);

    // Smooth seeking: the bar follows your finger at once, the PC gets at most ~3 seeks a second
    // while you drag, and the exact final position when you let go.
    let shown = 0; // seconds currently drawn
    let polledAt = 0;
    let polledTime = 0;
    let drag = null; // { t }
    let hold = null; // { t, until } keep showing the target until the PC catches up
    let lastSent = 0;
    let sendTimer = null;
    const dur = () => (remoteNow && remoteNow.duration) || 0;
    const draw = (t) => {
      const d = dur();
      shown = t;
      const pct = d ? Math.max(0, Math.min(1, t / d)) * 100 : 0;
      fill.style.width = pct + '%';
      knob.style.left = pct + '%';
      bubble.style.left = Math.max(8, Math.min(92, pct)) + '%';
      bubble.textContent = fmt(t);
    };
    const posAt = (clientX) => { const r = seekEl.getBoundingClientRect(); return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * dur(); };
    const sendSeek = (t, final) => {
      clearTimeout(sendTimer);
      const now = performance.now();
      if (final || now - lastSent > 350) { lastSent = now; cmd('seekTo', { value: t }); }
      else sendTimer = setTimeout(() => { lastSent = performance.now(); cmd('seekTo', { value: drag ? drag.t : t }); }, 350 - (now - lastSent));
    };
    seekEl.addEventListener('pointerdown', (e) => {
      if (!dur()) return;
      e.preventDefault();
      seekEl.setPointerCapture(e.pointerId);
      drag = { t: posAt(e.clientX) };
      seekEl.classList.add('dragging');
      draw(drag.t);
      if (navigator.vibrate) navigator.vibrate(8);
    });
    seekEl.addEventListener('pointermove', (e) => {
      if (!drag) return;
      drag.t = posAt(e.clientX);
      draw(drag.t);
      sendSeek(drag.t, false);
    });
    const endDrag = (e) => {
      if (!drag) return;
      const t = e && e.clientX != null && e.type !== 'pointercancel' ? posAt(e.clientX) : drag.t;
      drag = null;
      seekEl.classList.remove('dragging');
      clearTimeout(sendTimer);
      sendSeek(t, true);
      hold = { t, until: performance.now() + 2500 };
      polledTime = t;
      polledAt = performance.now();
      draw(t);
    };
    seekEl.addEventListener('pointerup', endDrag);
    seekEl.addEventListener('pointercancel', endDrag);
    seekEl.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); cmd('seekBy', { value: e.key === 'ArrowRight' ? 10 : -10 }); }
    });
    // Between polls, move the bar along at playback speed so it glides instead of jumping once a second.
    let raf = 0;
    const glide = () => {
      if (!remoteBar) return;
      if (!drag && remoteNow && remoteNow.active) {
        if (hold && performance.now() < hold.until) draw(hold.t + (remoteNow.paused ? 0 : (performance.now() - polledAt) / 1000));
        else draw(polledTime + (remoteNow.paused ? 0 : (performance.now() - polledAt) / 1000));
      }
      raf = requestAnimationFrame(glide);
    };
    raf = requestAnimationFrame(glide);
    const subsBtn = h('button', { onclick: () => cmd('subs'), text: 'CC' });
    const nextBtn = h('button', { onclick: () => cmd('next'), text: 'Next ⏭' });
    const muteBtn = h('button', { onclick: () => cmd('mute'), text: '🔇' });
    const controls = h('div', { class: 'rb-ctl' },
      h('button', { onclick: () => cmd('seekBy', { value: -10 }), text: '↺ 10' }),
      ppBtn,
      h('button', { onclick: () => cmd('seekBy', { value: 10 }), text: '10 ↻' }),
      h('button', { onclick: () => cmd('volumeBy', { value: -10 }), text: 'Vol −' }),
      h('button', { onclick: () => cmd('volumeBy', { value: 10 }), text: 'Vol +' }),
      muteBtn, subsBtn, nextBtn,
      h('button', { onclick: () => cmd('fullscreen'), text: '⛶' }),
      h('button', { class: 'rb-stop', onclick: () => cmd('stop'), text: '■ Stop' }));
    remoteBar = h('div', { class: 'remote-bar' },
      h('div', { class: 'rb-head' }, h('span', { class: 'rb-dot' }), h('div', { class: 'rb-text' }, title, sub), skipBtn),
      seekEl, timeEl, controls);
    remoteBar._stop = () => cancelAnimationFrame(raf);
    document.body.append(remoteBar);
    document.body.classList.add('has-remote');
    const paint = (now) => {
      remoteNow = now;
      const playing = now && now.active;
      remoteBar.classList.toggle('idle', !playing);
      title.textContent = playing ? now.name : 'Nothing is playing on the PC';
      sub.textContent = playing ? (now.episode || '') + (now.paused ? (now.episode ? ' · ' : '') + 'Paused' : '') : 'Pick a title below and it starts on the PC.';
      ppBtn.textContent = playing && !now.paused ? '❚❚' : '▶';
      if (playing) {
        polledTime = now.time;
        polledAt = performance.now();
        if (hold && (Math.abs(now.time - hold.t) < 3 || performance.now() > hold.until)) hold = null;
      }
      if (!playing && !drag) draw(0);
      timeEl.textContent = playing ? fmt(now.time) + ' / ' + fmt(now.duration) + '  ·  Volume ' + now.volume + '%  ·  Subtitles ' + now.subtitles : '';
      nextBtn.style.display = playing && now.hasNext ? '' : 'none';
      muteBtn.textContent = playing && now.muted ? '🔈 Unmute' : '🔇';
      if (playing && now.skip) { skipBtn.textContent = now.skip; skipBtn.style.display = ''; } else skipBtn.style.display = 'none';
      controls.style.display = playing ? '' : 'none';
    };
    const tick = async () => {
      try {
        const st = await api('/api/remote/state' + q());
        if (st.status !== 'allowed') { clearInterval(remotePoll); remoteBar.remove(); document.body.classList.remove('has-remote'); remoteOn = false; localStorage.setItem('lumora.remote', '0'); toast('Remote control was turned off on the PC'); home(); return; }
        paint(st.now);
      } catch (_) {}
    };
    tick();
    remotePoll = setInterval(tick, 700);
  }
  function unmountRemoteBar() {
    clearInterval(remotePoll);
    if (remoteBar && remoteBar._stop) remoteBar._stop();
    if (remoteBar) remoteBar.remove();
    remoteBar = null;
    document.body.classList.remove('has-remote');
  }

  // ---------- player ----------
  function play(t, f, start) {
    unmountRemoteBar();
    const files = t.files;
    const idx = files.indexOf(f);
    const next = t.type === 'series' ? files[idx + 1] : null;
    let offset = f.mode === 'direct' ? 0 : start || 0;
    let audio = 0;
    let cues = null;
    let lastPost = 0;
    let dismissedNext = false;
    const v = h('video', { playsinline: true, autoplay: true, preload: 'auto' });
    const srcFor = () => (f.mode === 'direct' ? '/media/' + f.id + q() : '/transcode/' + f.id + q() + '&t=' + offset.toFixed(2) + '&a=' + audio + '&copy=' + (f.mode === 'remux' ? 1 : 0));
    const now = () => (f.mode === 'direct' ? 0 : offset) + (v.currentTime || 0);
    const total = () => f.duration || v.duration || 0;
    const fill = h('i');
    const bar = h('div', { class: 'seek' }, h('div', { class: 'seek-track' }, fill));
    const time = h('span', { class: 'time' });
    const subsEl = h('div', { class: 'subs' });
    const skip = h('button', { class: 'skip', style: 'display:none' });
    const nextBtn = next ? h('button', { class: 'next', style: 'display:none', text: 'Next episode ▶', onclick: () => goNext() }) : null;
    const playBtn = h('button', { class: 'pp', text: '❚❚', onclick: () => (v.paused ? v.play() : v.pause()) });
    const spinner = h('div', { class: 'spin' });
    const menu = h('div', { class: 'menu', style: 'display:none' });
    const ui = h('div', { class: 'ui' },
      h('div', { class: 'ptop' }, h('button', { class: 'back', onclick: () => exit(), text: '←' }),
        h('span', { class: 'ptitle', text: t.name + (t.type === 'series' ? '  ' + epLabel(f) + ' · ' + f.title : '') })),
      h('div', { class: 'pbottom' }, bar,
        h('div', { class: 'ctl' },
          playBtn,
          h('button', { onclick: () => seek(now() - 10), text: '↺ 10' }),
          h('button', { onclick: () => seek(now() + 10), text: '10 ↻' }),
          time,
          h('span', { class: 'grow' }),
          (f.subs.length || f.audio.length > 1) ? h('button', { onclick: () => { menu.style.display = menu.style.display === 'none' ? '' : 'none'; }, text: 'Audio & subtitles' }) : null,
          next ? h('button', { onclick: () => goNext(), text: 'Next ⏭' }) : null,
          h('button', { onclick: () => fs(), text: '⛶' }))),
      menu);
    const root = h('div', { class: 'player' }, v, subsEl, spinner, ui, skip, nextBtn);

    // audio/subtitle menu
    const paintMenu = () => menu.replaceChildren(
      f.audio.length > 1 ? h('div', null, h('h4', { text: 'Audio' }), f.audio.map((a) => h('button', { class: a.index === audio ? 'on' : '', text: a.label, onclick: () => { audio = a.index; if (f.mode === 'direct') f.mode = f.vcodec === 'h264' ? 'remux' : 'transcode'; offset = now(); v.src = srcFor(); paintMenu(); } }))) : null,
      h('div', null, h('h4', { text: 'Subtitles' }), h('button', { class: !cues ? 'on' : '', text: 'Off', onclick: () => { cues = null; subsEl.textContent = ''; paintMenu(); } }),
        f.subs.map((s) => h('button', { text: s.label, onclick: async () => { const r = await fetch('/subs/' + f.id + '/' + s.key + q(), { credentials: 'same-origin' }); cues = r.ok ? parseVtt(await r.text()) : null; paintMenu(); } }))));
    paintMenu();

    function seek(target) {
      target = Math.max(0, Math.min(total() - 0.5, target));
      if (f.mode === 'direct') { v.currentTime = target; return; }
      const rel = target - offset;
      for (let i = 0; i < v.buffered.length; i++) if (rel >= v.buffered.start(i) && rel <= v.buffered.end(i) - 0.5) { v.currentTime = rel; return; }
      offset = target;
      v.src = srcFor();
    }
    function post(force) {
      const n = Date.now();
      if (!force && n - lastPost < 10000) return;
      lastPost = n;
      const d = total();
      if (d) api('/api/progress' + q(), { fileId: f.id, pos: now(), dur: d }).catch(() => {});
    }
    function goNext() { post(true); root.remove(); cleanup(); play(t, next, 0); }
    function exit() { post(true); root.remove(); cleanup(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); home(); }
    function fs() {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else if (root.requestFullscreen) root.requestFullscreen().catch(() => {});
      else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
    }
    let hideT;
    const poke = () => { root.classList.remove('idle'); clearTimeout(hideT); hideT = setTimeout(() => { if (!v.paused) root.classList.add('idle'); }, 3000); };
    root.addEventListener('pointermove', poke);
    root.addEventListener('touchstart', poke, { passive: true });
    v.addEventListener('click', () => { if (root.classList.contains('idle')) poke(); else v.paused ? v.play() : v.pause(); });
    bar.addEventListener('click', (e) => { const r = bar.getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * total()); });
    v.addEventListener('loadedmetadata', () => { if (f.mode === 'direct' && start && !v._s) { v.currentTime = start; v._s = 1; } v.play().catch(() => {}); });
    v.addEventListener('play', () => { playBtn.textContent = '❚❚'; poke(); });
    v.addEventListener('pause', () => { playBtn.textContent = '▶'; root.classList.remove('idle'); post(true); });
    v.addEventListener('waiting', () => spinner.style.display = '');
    v.addEventListener('playing', () => spinner.style.display = 'none');
    v.addEventListener('ended', () => { post(true); if (next && lib.autoplayNext) goNext(); else exit(); });
    v.addEventListener('error', () => {
      if (f.mode === 'direct') { f.mode = f.vcodec === 'h264' ? 'remux' : 'transcode'; offset = now() || start || 0; v.src = srcFor(); return; }
      spinner.style.display = 'none';
      ui.append(h('p', { class: 'perr', text: 'This video couldn’t be played in this browser.' }));
    });
    v.addEventListener('timeupdate', () => {
      const n = now(), d = total();
      fill.style.width = (d ? (n / d) * 100 : 0) + '%';
      time.textContent = fmt(n) + ' / ' + fmt(d);
      post(false);
      const mk = f.markers || {};
      const seg = [['Skip recap', mk.recap], ['Skip intro', mk.intro]].find((x) => x[1] && n >= x[1][0] && n < x[1][1] - 1);
      if (seg) { skip.textContent = seg[0]; skip.style.display = ''; skip.onclick = () => seek(seg[1][1]); }
      else skip.style.display = 'none';
      if (nextBtn) nextBtn.style.display = !dismissedNext && d > 60 && d - n < Math.max(20, Math.min(60, d * 0.035)) ? '' : 'none';
    });
    const subTick = setInterval(() => {
      if (!cues) return;
      const n = now();
      const lines = cues.filter((c) => c.s <= n && c.e > n).map((c) => c.t);
      const txt = lines.join('\n');
      if (subsEl.textContent !== txt) subsEl.textContent = txt;
    }, 150);
    const key = (e) => {
      poke();
      if (e.key === ' ' || e.key === 'Enter' && e.target === document.body) { e.preventDefault(); v.paused ? v.play() : v.pause(); }
      else if (e.key === 'ArrowRight') seek(now() + 10);
      else if (e.key === 'ArrowLeft') seek(now() - 10);
      else if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'BrowserBack' || e.keyCode === 10009) exit();
    };
    document.onkeydown = key;
    const cleanup = () => { clearInterval(subTick); document.onkeydown = null; v.removeAttribute('src'); v.load(); };
    v.src = srcFor();
    document.body.append(root);
    poke();
  }

  function parseVtt(txt) {
    const out = [];
    const ts = (s) => { const p = s.trim().replace(',', '.').split(':').map(parseFloat); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; };
    txt.replace(/\r/g, '').split(/\n{2,}/).forEach((b) => {
      const lines = b.split('\n');
      const i = lines.findIndex((l) => l.indexOf('-->') >= 0);
      if (i < 0) return;
      const parts = lines[i].split('-->');
      out.push({ s: ts(parts[0]), e: ts(parts[1].trim().split(/\s+/)[0]), t: lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '') });
    });
    return out;
  }

  // ---------- start ----------
  async function start() {
    try {
      const s = await api('/api/session');
      if (!s.paired) return pairScreen();
      const saved = localStorage.getItem('lumora.profile');
      const list = await api('/api/profiles');
      const p = list.find((x) => x.id === saved);
      if (p && !p.locked) { profile = p; return home(); }
      profilesScreen();
    } catch (e) {
      if (e.status === 401) return pairScreen();
      show(h('div', { class: 'center' }, logo(), h('h1', { text: 'Lumora isn’t reachable' }), h('p', { class: 'dim', text: 'Make sure Lumora is open on your computer and “Watch on other devices” is on.' }), h('button', { class: 'btn primary', onclick: start, text: 'Try again' })));
    }
  }
  start();
})();
