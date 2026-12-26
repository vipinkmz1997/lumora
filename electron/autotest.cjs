// Development-only smoke test. Runs only when LUMORA_AUTOTEST=1; drives the UI and saves screenshots.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

module.exports = function autotest(win, library) {
  const out = process.env.LUMORA_SHOTS || '/tmp/lumora-shots';
  const dir = process.env.LUMORA_TEST_DIR;
  fs.mkdirSync(out, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const shot = async (name) => {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(out, name + '.png'), img.toPNG());
    console.log('[autotest] shot', name);
  };
  const move = (x, y) => win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) });
  const log = (...a) => console.log('[autotest]', ...a);
  const videoState = () => js(`(() => { const v = document.querySelector('.player-video'); return v ? { t: v.currentTime, rs: v.readyState, w: v.videoWidth, paused: v.paused, src: v.currentSrc.slice(0, 60), err: v.error && v.error.message } : null })()`);

  win.webContents.on('console-message', (e) => {
    const m = e.message || '';
    if (/error|warn/i.test(e.level || '') || /Error/.test(m)) log('console:', e.level, m.slice(0, 300));
  });

  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(2600);
      await shot('01-profiles');
      await js(`document.querySelector('.gate-profile').click()`);
      await wait(800);
      await shot('02-welcome');
      await library.addFolder(dir);
      for (let i = 0; i < 120; i++) {
        await wait(1000);
        if (!library.scanning && Object.keys(library.titles).length) break;
      }
      log('titles', Object.values(library.titles).map((t) => `${t.type}:${t.name}${t.type === 'series' ? ` (${t.episodes.length} ep, seasons ${t.seasons})` : ''}${t.collection ? ' [' + t.collection + ']' : ''}`));
      const snap = library.snapshot();
      log('modes', Object.values(snap.files).map((f) => `${f.name} -> ${f.mode} ${f.vcodec}/${f.audio.map((a) => a.codec).join(',')} subs=${f.subs.map((s) => s.label).join('|')} thumb=${!!f.thumb}`));
      await js(`window.__set = (p) => window.lumora.getState().then(s => { s.settings = { ...s.settings, ...p }; return window.lumora.setState(s); }); true`);
      await wait(2500);
      await shot('03-home');
      await wait(5000);
      await shot('04-hero-preview');
      const heroVideo = await js(`(() => { const v = document.querySelector('.hero-video'); return v ? { t: v.currentTime, w: v.videoWidth, on: v.classList.contains('is-on') } : null })()`);
      log('hero preview', JSON.stringify(heroVideo));

      // Hover the first card in the first row
      const rect = await js(`(() => { const c = document.querySelectorAll('.row .card')[1]; c.scrollIntoView({block:'center'}); const r = c.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await wait(600);
      const rect2 = await js(`(() => { const r = document.querySelectorAll('.row .card')[1].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      move(rect2.x - 5, rect2.y);
      await wait(100);
      move(rect2.x, rect2.y);
      await wait(2600);
      await shot('05-hover');
      const hov = await js(`!!document.querySelector('.hovercard.is-open')`);
      log('hover open', hov);
      move(5, 5);
      await wait(500);

      // Open a series in the details modal
      await js(`(() => { const s = [...document.querySelectorAll('.row .card')].find(c => /Starfall/.test(c.getAttribute('aria-label'))); s.click(); })()`);
      await wait(1800);
      await shot('06-modal');
      await js(`document.querySelector('.modal-root').scrollTo(0, 520)`);
      await wait(600);
      await shot('07-modal-episodes');

      // Play an episode
      await js(`document.querySelectorAll('.ep')[1].click()`);
      await wait(4000);
      log('episode video', JSON.stringify(await videoState()));
      move(800, 500); move(820, 520);
      await wait(400);
      await shot('08-player');
      // seek preview hover
      const bar = await js(`(() => { const r = document.querySelector('.seek-inner').getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width }; })()`);
      await wait(3000);
      move(bar.x + bar.w * 0.4 - 4, bar.y); await wait(150); move(bar.x + bar.w * 0.4, bar.y);
      await wait(700);
      await shot('09-seek-preview');
      // subtitle menu
      await js(`document.querySelector('[aria-label="Audio and subtitles"]').click()`);
      await wait(500);
      await shot('10-subs-menu');
      await js(`[...document.querySelectorAll('.pm-col button')].find(b => /Off/.test(b.textContent)) && document.querySelector('[aria-label="Audio and subtitles"]').click()`);
      // Jump near the end to trigger the next-episode card
      await js(`document.querySelector('.player-video').currentTime = document.querySelector('.player-video').duration - 15`);
      await wait(2500);
      await shot('11-next-episode');
      log('next card', await js(`!!document.querySelector('.next-card')`));
      await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
      await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
      await wait(800);

      // Remux (AC3 audio in MKV), transcode (MPEG-4 in AVI) and direct VP9/WebM
      for (const name of ['Neon Run', 'Old Reel', 'Paper Moons', 'Ocean Drift', 'Kitsune Road']) {
        const fid = await js(`(() => { const st = window.__lumoraStore.getState(); const t = st.view.list.find(t => t.name.includes(${JSON.stringify(name)})); st.play(t.files[0], { start: 5 }); return t.files[0]; })()`);
        await wait(6000);
        const vs = await videoState();
        log('play', name, JSON.stringify(vs));
        if (name === 'Ocean Drift') {
          await js(`(() => { document.querySelector('[aria-label="Audio and subtitles"]').click(); })()`);
          await wait(300);
          await js(`[...document.querySelectorAll('.pm-col button')].find(b => /English/.test(b.textContent)).click()`);
          await js(`(() => { const v = document.querySelector('.player-video'); v.currentTime = 1.5; })()`);
          await wait(1500);
          log('subs lines', await js(`[...document.querySelectorAll('.subs span')].map(s => s.innerHTML).join(' / ')`));
          await shot('12-subtitles');
        }
        if (name === 'Old Reel') {
          // seek outside buffered range in transcode mode
          await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '7' }))`);
          await wait(4000);
          log('after transcode seek', JSON.stringify(await videoState()), await js(`document.querySelector('.ctl-time').textContent`));
        }
        await js(`window.__lumoraStore.getState().closePlayer()`);
        await wait(700);
      }

      await shot('13-home-continue');
      await js(`window.__lumoraStore.getState().setQuery('star')`);
      await wait(900);
      await shot('14-search');
      await js(`window.__lumoraStore.getState().setQuery('')`);
      await js(`window.__lumoraStore.getState().go('series')`);
      await wait(2500);
      await shot('15-series');
      await js(`window.__lumoraStore.getState().go('settings')`);
      await wait(900);
      await shot('16-settings');
      await js(`window.__lumoraStore.getState().leaveProfile()`);
      await wait(700);
      await shot('17-profiles-again');
      const st = await js(`window.lumora.getState()`);
      log('saved progress entries', Object.keys(Object.values(st.perProfile)[0].progress).length);
    } catch (e) {
      log('FAILED', e && e.stack);
    }
    app.quit();
  });
};
