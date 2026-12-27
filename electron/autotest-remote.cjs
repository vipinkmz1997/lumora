// Development-only test for the phone remote. Runs only with LUMORA_AUTOTEST=remote.
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

module.exports = function run(win, { library, lan }) {
  const out = process.env.LUMORA_SHOTS || '/tmp/lumora-shots-r';
  fs.mkdirSync(out, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code, w = win) => w.webContents.executeJavaScript(code, true);
  const shot = async (name, w = win) => { fs.writeFileSync(path.join(out, name + '.png'), (await w.webContents.capturePage()).toPNG()); };
  const log = (...a) => console.log('[rtest]', ...a);
  const ok = (c, what) => log(c ? 'PASS' : 'FAIL', what);
  const pcVideo = () => js(`(() => { const v = document.querySelector('.player-video'); const st = window.__lumoraStore.getState(); return v ? { t: v.currentTime, paused: v.paused, vol: v.volume, file: st.player && st.player.fileId } : null })()`);

  async function phone(partition, profileName) {
    const w = new BrowserWindow({ width: 400, height: 860, show: true, webPreferences: { partition } });
    await w.loadURL('http://127.0.0.1:8484/');
    await wait(1000);
    const code = lan.status().code;
    await js(`(() => { const i = document.querySelector('.code'); i.value = ${JSON.stringify(code)}; i.dispatchEvent(new Event('input')); })()`, w);
    await wait(1200);
    await js(`[...document.querySelectorAll('.profile')].find(b => b.textContent.includes(${JSON.stringify(profileName)})).click()`, w);
    await wait(1500);
    return w;
  }

  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(2500);
      await js(`window.__lumoraStore.getState().updateSettings({ playerFullscreen: false }); document.querySelector('.gate-profile').click()`);
      await library.addFolder(process.env.LUMORA_TEST_DIR);
      for (let i = 0; i < 180 && (library.scanning || !Object.keys(library.titles).length); i++) await wait(1000);
      await wait(1500);
      const st = await js(`window.lumora.lanSet(true, 8484)`);
      ok(st.running, 'home-network server on');

      // Phone B streams on its own screen, as before.
      const B = await phone('phoneB', 'Me');
      await js(`[...[...document.querySelectorAll('.row')].find(r => r.querySelector('h2').textContent === 'Films').querySelectorAll('.card')].find(c => /Ocean Drift/.test(c.textContent)).click()`, B);
      await wait(800);
      await js(`document.querySelector('.sheet .btn.primary').click()`, B);
      await wait(3500);
      const b1 = await js(`(() => { const v = document.querySelector('.player video'); return v ? v.currentTime : -1 })()`, B);

      // Phone A asks to control the PC.
      const A = await phone('phoneA', 'Me');
      await js(`document.querySelector('.pc-toggle').click()`, A);
      await wait(1500);
      await shot('r01-phone-waiting', A);
      ok(await js(`!!document.querySelector('.remote-ask')`), 'PC asks before a phone can take control');
      ok(!(await pcVideo()), 'nothing starts on the PC before approval');
      await shot('r02-pc-ask');
      await js(`[...document.querySelectorAll('.remote-ask button')].find(b => b.textContent === 'Allow').click()`);
      await wait(2500);
      ok(await js(`!!document.querySelector('.remote-bar') && document.querySelector('.pc-toggle').classList.contains('on')`, A), 'phone switches to remote mode after Allow');
      await shot('r03-phone-remote-idle', A);

      // Play a series episode on the PC from the phone.
      await js(`[...[...document.querySelectorAll('.row')].find(r => r.querySelector('h2').textContent === 'Series').querySelectorAll('.card')].find(c => /Moonbase/.test(c.textContent)).click()`, A);
      await wait(800);
      await shot('r04-phone-sheet', A);
      await js(`document.querySelectorAll('.sheet .ep')[1].click()`, A);
      await wait(4000);
      const p1 = await pcVideo();
      const ep2 = await js(`window.__lumoraStore.getState().view.list.find(t => t.name === 'Moonbase').files[1]`);
      ok(p1 && p1.file === ep2 && p1.t > 0.5, 'phone starts an episode on the PC');
      const b2 = await js(`(() => { const v = document.querySelector('.player video'); return v ? { t: v.currentTime, paused: v.paused } : null })()`, B);
      ok(b2 && b2.t > b1 && !b2.paused, `the other phone keeps streaming its own film (${b1.toFixed(1)}s -> ${b2.t.toFixed(1)}s)`);
      await wait(1500);
      await shot('r05-phone-remote-playing', A);
      await shot('r06-pc-playing');

      const send = (cmd, extra = '') => js(`fetch('/api/remote/cmd?profile=' + encodeURIComponent(localStorage.getItem('lumora.profile')), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-lumora-profile': localStorage.getItem('lumora.profile') }, body: JSON.stringify({ cmd: ${JSON.stringify(cmd)} ${extra} }) }).then(r => r.status)`, A);
      // Use the real buttons for the main controls.
      await js(`document.querySelector('.rb-pp').click()`, A);
      await wait(1200);
      ok((await pcVideo()).paused, 'pause from the phone');
      await js(`document.querySelector('.rb-pp').click()`, A);
      await wait(1200);
      ok(!(await pcVideo()).paused, 'play from the phone');
      const before = (await pcVideo()).t;
      await js(`[...document.querySelectorAll('.rb-ctl button')].find(b => b.textContent === '10 ↻').click()`, A);
      await wait(1500);
      ok((await pcVideo()).t >= before + 8, 'forward 10 seconds from the phone');
      const vol0 = (await pcVideo()).vol;
      await js(`[...document.querySelectorAll('.rb-ctl button')].find(b => b.textContent === 'Vol −').click()`, A);
      await wait(800);
      ok((await pcVideo()).vol < vol0, 'volume down from the phone');
      for (let i = 0; i < 90 && !(await js(`window.lumora.getMarkers(${JSON.stringify(ep2)})`)); i++) await wait(1000);
      await wait(1500);
      await send('seekTo', ', value: 30');
      await wait(2500);
      const skipText = await js(`(() => { const b = document.querySelector('.rb-skip'); return b && b.style.display !== 'none' ? b.textContent : '' })()`, A);
      ok(/intro/i.test(skipText), `phone shows Skip intro while the PC is in the intro (${skipText})`);
      await js(`document.querySelector('.rb-skip').click()`, A);
      await wait(1500);
      ok((await pcVideo()).t >= 49, 'Skip intro from the phone');
      // Drag the thick seek bar like a finger: many moves, few commands, exact final position.
      let seeks = 0;
      const countSeeks = (c) => { if (c.cmd === 'seekTo') seeks++; };
      lan.on('remote-cmd', countSeeks);
      const bar = await js(`(() => { const r = document.querySelector('.rb-seek').getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width, h: r.height }; })()`, A);
      log('seek bar height', bar.h);
      ok(bar.h >= 44, `seek bar touch area is at least 44px tall (${bar.h}px)`);
      const mouse = (type, x) => A.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(bar.y), button: 'left', clickCount: 1 });
      mouse('mouseDown', bar.x + bar.w * 0.2);
      for (let i = 0; i <= 30; i++) { mouse('mouseMove', bar.x + bar.w * (0.2 + (0.5 * i) / 30)); await wait(40); }
      await shot('r07-phone-dragging', A);
      const bubble = await js(`(() => { const s = document.querySelector('.rb-seek'); return s.classList.contains('dragging') && document.querySelector('.rb-bubble').textContent; })()`, A);
      ok(!!bubble, `time bubble follows the finger while dragging (${bubble})`);
      mouse('mouseUp', bar.x + bar.w * 0.7);
      await wait(2000);
      lan.off('remote-cmd', countSeeks);
      const after = await pcVideo();
      const dur = await js(`document.querySelector('.player-video').duration`);
      log('seek commands during a 1.2s drag', seeks, 'PC now at', after.t.toFixed(1), 'of', dur.toFixed(1));
      ok(seeks >= 2 && seeks <= 8, `drag sends a few seeks, not one per move (${seeks})`);
      ok(Math.abs(after.t - dur * 0.7) < 3, 'PC lands on the released position');

      await js(`[...document.querySelectorAll('.rb-ctl button')].find(b => /Next/.test(b.textContent)).click()`, A);
      await wait(3500);
      const ep3 = await js(`window.__lumoraStore.getState().view.list.find(t => t.name === 'Moonbase').files[2]`);
      ok((await pcVideo()).file === ep3, 'next episode from the phone');
      await js(`document.querySelector('.rb-stop').click()`, A);
      await wait(1500);
      ok(!(await pcVideo()), 'stop from the phone closes the PC player');

      // Phone B asks too, and the PC says no.
      await js(`(() => { const v = document.querySelector('.player video'); return v && v.currentTime })()`, B);
      await js(`document.querySelector('.player .back').click()`, B);
      await wait(1500);
      await js(`document.querySelector('.pc-toggle').click()`, B);
      await wait(1500);
      await js(`[...document.querySelectorAll('.remote-ask button')].find(b => b.textContent === 'Don’t allow').click()`);
      await wait(2500);
      const bStatus = await js(`fetch('/api/remote/cmd?profile=' + localStorage.getItem('lumora.profile'), { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-lumora-profile': localStorage.getItem('lumora.profile') }, body: JSON.stringify({ cmd: 'toggle' }) }).then(r => r.status)`, B);
      ok(bStatus === 403 && !(await js(`!!document.querySelector('.remote-bar')`, B)), 'a phone that was refused cannot control the PC');

      // Revoke phone A from Settings.
      const dev = lan.status().devices.find((d) => d.remote);
      await js(`window.lumora.revokeRemote(${JSON.stringify(dev.id)})`);
      await wait(2500);
      ok(!(await js(`!!document.querySelector('.remote-bar')`, A)), 'Stop remote in Settings turns the remote off on the phone');
      ok((await send('toggle')) === 403, 'revoked phone gets refused');
      A.destroy();
      B.destroy();
    } catch (e) {
      log('FAILED', e && e.stack);
    }
    app.quit();
  });
};
