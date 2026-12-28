// Development-only test for: fingerprint-based progress, backup/restore, kids profiles + PIN lock,
// skip intro/recap and LAN streaming. Runs only with LUMORA_AUTOTEST=features.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { app, BrowserWindow, session } = require('electron');

module.exports = function run(win, { library, markers, lan, stateStore }) {
  const out = process.env.LUMORA_SHOTS || '/tmp/lumora-shots-f';
  const dir = process.env.LUMORA_TEST_DIR;
  fs.mkdirSync(out, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const shot = async (name, w = win) => { fs.writeFileSync(path.join(out, name + '.png'), (await w.webContents.capturePage()).toPNG()); log('shot', name); };
  const log = (...a) => console.log('[ftest]', ...a);
  const ok = (cond, what) => log(cond ? 'PASS' : 'FAIL', what);
  const key = (k) => { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: k }); win.webContents.sendInputEvent({ type: 'char', keyCode: k }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: k }); };
  const idle = async (max = 180) => { for (let i = 0; i < max; i++) { await wait(1000); if (!library.scanning) return; } };
  const req = (method, p, { body, cookie, headers = {} } = {}) => new Promise((resolve) => {
    const r = http.request({ host: '127.0.0.1', port: 8484, path: p, method, headers: { ...headers, ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) } }, (res) => {
      const chunks = [];
      let n = 0;
      res.on('data', (d) => { n += d.length; if (n < 2e6) chunks.push(d); else res.destroy(); });
      const done = () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks), bytes: n });
      res.on('end', done);
      res.on('close', done);
    });
    r.on('error', (e) => resolve({ status: 0, error: e.message }));
    if (body) r.write(JSON.stringify(body));
    r.end();
  });

  win.webContents.on('console-message', (e) => { if (/error/i.test(e.level || '')) log('console:', (e.message || '').slice(0, 300)); });

  win.webContents.once('did-finish-load', async () => {
    if (process.env.LUMORA_MIGRATE_CHECK) {
      // Upgrade check: start on data written by the previous version and confirm progress moved to fingerprints.
      await wait(3000);
      await js(`document.querySelector('.gate-profile').click()`);
      await idle(120);
      await wait(4000);
      const r = await js(`(() => { const st = window.__lumoraStore.getState(); const pp = st.pp(); const fps = new Set(Object.values(st.lib.files).map(f => f.fp)); const keys = Object.keys(pp.progress); return { keys: keys.length, fpKeys: keys.filter(k => fps.has(k)).length, cw: document.querySelectorAll('.card-continue').length, lastPlayed: Object.values(pp.lastPlayed).filter(l => l.fp).length + '/' + Object.keys(pp.lastPlayed).length }; })()`);
      log('migration', JSON.stringify(r));
      ok(r.keys > 0 && r.keys === r.fpKeys, 'old progress entries were moved to fingerprints');
      ok(r.cw > 0, 'Continue Watching still shows after the upgrade');
      return app.quit();
    }
    try {
      await wait(2500);
      await js(`window.__lumoraStore.getState().updateSettings({ playerFullscreen: false }); document.querySelector('.gate-profile').click()`);
      await library.addFolder(dir);
      await idle();
      await wait(1500);
      const me = await js(`window.__lumoraStore.getState().profileId`);

      // ---------- 1. progress survives a rename/move ----------
      const filmDir = path.join(dir, 'Films', 'Ocean Drift (2021)');
      const orig = fs.readdirSync(filmDir).find((f) => f.endsWith('.mp4'));
      const info = await js(`(() => { const st = window.__lumoraStore.getState(); const t = st.view.list.find(t => t.name === 'Ocean Drift'); st.saveProgress(t.files[0], 33, 95); st.toggleMyList(t.id); st.rate(t.id, 2); return { tid: t.id, fid: t.files[0] }; })()`);
      await wait(800);
      const moved = path.join(dir, 'Films', 'Moved Here');
      fs.mkdirSync(moved, { recursive: true });
      fs.renameSync(path.join(filmDir, orig), path.join(moved, 'Ocean Drift Directors Cut (2021).mp4'));
      library.scan();
      await wait(1500);
      await idle();
      await wait(1500);
      const after = await js(`(() => { const st = window.__lumoraStore.getState(); const v = st.view; const t = v.list.find(t => /Ocean Drift/.test(t.name)); const pp = st.pp(); const fid = t.files[0]; const key = v.pkey[fid]; return { name: t.name, tid: t.id, fid, prog: pp.progress[key], inList: pp.myList.includes(t.id), rating: pp.ratings[t.id], oldInList: pp.myList.includes(${JSON.stringify(info.tid)}) }; })()`);
      log('after move', JSON.stringify(after));
      ok(after.fid !== info.fid && after.prog && after.prog.pos === 33, 'progress kept after rename+move');
      ok(after.tid !== info.tid && after.inList && after.rating === 2 && !after.oldInList, 'My List and rating follow the renamed title');
      fs.renameSync(path.join(moved, 'Ocean Drift Directors Cut (2021).mp4'), path.join(filmDir, orig));
      fs.rmdirSync(moved);
      library.scan();
      await wait(1500);
      await idle();

      // ---------- 2. backup & restore ----------
      const bpath = process.env.LUMORA_BACKUP_PATH;
      const ex = await js(`window.__lumoraStore.getState().exportBackup()`);
      const bk = JSON.parse(fs.readFileSync(bpath, 'utf8'));
      ok(ex.ok && bk.kind === 'lumora-backup' && bk.state.profiles.length === 1 && Object.keys(bk.state.perProfile[me].progress).length >= 1, 'backup file written with profiles and progress');
      await js(`(() => { const st = window.__lumoraStore.getState(); st.mutate(s => { s.perProfile[st.profileId].progress = {}; s.perProfile[st.profileId].myList = []; }); })()`);
      const imp = await js(`window.lumora.importBackup()`);
      await js(`window.__lumoraStore.getState().restoreBackup(${JSON.stringify(imp.backup)})`);
      await wait(800);
      const restored = await js(`(() => { const s = window.__lumoraStore.getState().state; const pp = s.perProfile[${JSON.stringify(me)}]; return { prog: Object.keys(pp.progress).length, list: pp.myList.length, profileId: window.__lumoraStore.getState().profileId }; })()`);
      ok(restored.prog >= 1 && restored.list >= 1 && restored.profileId === null, 'restore brings back progress and My List, then shows the profile picker');

      // ---------- 3. kids profile + PIN lock ----------
      const anime = path.join(dir, 'Anime');
      await js(`(async () => { const st = window.__lumoraStore.getState(); const pin = await window.__lumoraPin.makePin('1234'); st.saveProfile({ id: ${JSON.stringify(me)}, name: 'Vipin', pin }); st.saveProfile({ name: 'Little One', avatar: 5, kids: true, folders: [${JSON.stringify(anime)}] }); return true; })()`);
      await wait(700);
      await shot('f01-profiles-kids-lock');
      await js(`document.querySelectorAll('.gate-profile')[0].click()`);
      await wait(500);
      for (const k of ['9', '9', '9', '9']) { key(k); await wait(80); }
      await wait(300);
      await shot('f02-pin-wrong');
      ok(await js(`!!document.querySelector('.pin-root') && !window.__lumoraStore.getState().profileId`), 'wrong PIN keeps the profile locked');
      for (const k of ['1', '2', '3', '4']) { key(k); await wait(80); }
      await wait(900);
      ok(await js(`window.__lumoraStore.getState().profileId === ${JSON.stringify(me)}`), 'right PIN opens the profile');
      await js(`window.__lumoraStore.getState().leaveProfile()`);
      await wait(500);
      await js(`[...document.querySelectorAll('.gate-profile')].find(b => /Little One/.test(b.textContent)).click()`);
      await wait(2500);
      const kidsView = await js(`window.__lumoraStore.getState().view.list.map(t => t.name)`);
      log('kids sees', JSON.stringify(kidsView));
      ok(kidsView.length === 1 && kidsView[0] === 'Kitsune Road', 'kids profile only shows the chosen folder');
      ok(await js(`(() => { window.__lumoraStore.getState().go('settings'); return window.__lumoraStore.getState().page !== 'settings'; })()`), 'kids profile cannot open Settings');
      await shot('f03-kids-home');
      await js(`window.__lumoraStore.getState().leaveProfile()`);
      await wait(400);
      await js(`document.querySelectorAll('.gate-profile')[0].click()`);
      await wait(400);
      for (const k of ['1', '2', '3', '4']) { key(k); await wait(80); }
      await wait(1500);

      // ---------- 4. skip intro / recap ----------
      const ep2 = await js(`(() => { const st = window.__lumoraStore.getState(); const t = st.view.list.find(t => t.name === 'Moonbase'); return t.files[1]; })()`);
      await js(`window.__lumoraStore.getState().play(${JSON.stringify(ep2)}, { start: 1 })`);
      let mk = null;
      for (let i = 0; i < 90 && !mk; i++) { await wait(1000); mk = await js(`window.lumora.getMarkers(${JSON.stringify(ep2)})`); }
      log('markers ep2', JSON.stringify(mk));
      ok(mk && mk.intro && Math.abs(mk.intro[0] - 26) < 2 && Math.abs(mk.intro[1] - 50) < 2, 'intro found at 0:26–0:50');
      ok(mk && mk.recap && mk.recap[0] < 1.5 && Math.abs(mk.recap[1] - 12) < 2, 'recap found at 0:00–0:12');
      await js(`window.__lumoraStore.getState().closePlayer()`);
      await wait(600);
      await js(`window.__lumoraStore.getState().play(${JSON.stringify(ep2)}, { start: 2 })`);
      await wait(3000);
      const recapBtn = await js(`(document.querySelector('.skip-btn') || {}).textContent || ''`);
      await shot('f04-skip-recap');
      ok(/recap/i.test(recapBtn), 'Skip recap button shows during the recap');
      await js(`document.querySelector('.player-video').currentTime = 28`);
      await wait(1500);
      const introBtn = await js(`(document.querySelector('.skip-btn') || {}).textContent || ''`);
      win.webContents.sendInputEvent({ type: 'mouseMove', x: 300, y: 300 });
      await wait(300);
      await shot('f05-skip-intro');
      ok(/intro/i.test(introBtn), 'Skip intro button shows during the intro');
      await js(`document.querySelector('.skip-btn').click()`);
      await wait(1200);
      const tAfter = await js(`document.querySelector('.player-video').currentTime`);
      ok(tAfter >= 49.5, `Skip intro jumps to the end of the intro (now ${tAfter.toFixed(1)}s)`);
      await js(`window.__lumoraStore.getState().closePlayer()`);
      await wait(600);

      // ---------- 5. LAN streaming ----------
      ok((await req('GET', '/')).status === 0, 'server is off by default');
      await js(`window.__lumoraStore.getState().go('settings')`);
      const st = await js(`window.lumora.lanSet(true, 8484)`);
      await wait(800);
      ok(st.running && st.code && st.code.length === 6, 'server starts with a 6-digit pairing code');
      await js(`window.scrollTo(0, document.querySelector('.lan-box').getBoundingClientRect().top + window.scrollY - 200)`);
      await wait(600);
      await shot('f06-settings-lan');
      const page = await req('GET', '/');
      ok(page.status === 200 && /app\.js/.test(page.body.toString()), 'web app page is served');
      ok((await req('GET', '/api/profiles')).status === 401, 'library refuses unpaired devices');
      ok((await req('GET', '/', { headers: { host: 'evil.example.com' } })).status === 403, 'foreign host names are refused (DNS rebinding guard)');
      ok((await req('POST', '/api/pair', { body: { code: '000000' } })).status === 401, 'wrong pairing code refused');
      const pair = await req('POST', '/api/pair', { body: { code: st.code, device: 'test' } });
      const cookie = (pair.headers['set-cookie'] || [''])[0].split(';')[0];
      ok(pair.status === 200 && /lumora_t=/.test(cookie), 'right pairing code gives the device a session');
      const profs = JSON.parse((await req('GET', '/api/profiles', { cookie })).body);
      log('profiles', JSON.stringify(profs));
      const kid = profs.find((p) => p.kids);
      const adult = profs.find((p) => p.locked);
      ok((await req('GET', `/api/library?profile=${adult.id}`, { cookie })).status === 403, 'locked profile needs its PIN over the network');
      ok((await req('POST', '/api/unlock', { cookie, body: { profile: adult.id, pin: '1111' } })).status === 401, 'wrong profile PIN refused');
      ok((await req('POST', '/api/unlock', { cookie, body: { profile: adult.id, pin: '1234' } })).status === 200, 'right profile PIN unlocks');
      const libA = JSON.parse((await req('GET', `/api/library?profile=${adult.id}`, { cookie })).body);
      const libK = JSON.parse((await req('GET', `/api/library?profile=${kid.id}`, { cookie })).body);
      ok(libA.titles.length >= 7 && libK.titles.length === 1, `kids filter applies over the network (${libA.titles.length} vs ${libK.titles.length})`);
      ok(!JSON.stringify(libA).includes(dir), 'full file paths are not sent to devices');
      const direct = libA.titles.find((t) => t.name === 'Ocean Drift').files[0];
      const r1 = await req('GET', `/media/${direct.id}?profile=${adult.id}`, { cookie, headers: { range: 'bytes=0-1023' } });
      ok(r1.status === 206 && r1.bytes === 1024, 'video streams with byte ranges');
      const forbidden = libA.titles.find((t) => t.name === 'Neon Run').files[0];
      ok((await req('GET', `/media/${forbidden.id}?profile=${kid.id}`, { cookie })).status === 404, 'kids profile cannot fetch videos outside its folders');
      const tr = await req('GET', `/transcode/${forbidden.id}?profile=${adult.id}&t=3&copy=1`, { cookie });
      ok(tr.status === 200 && tr.bytes > 100000, `incompatible files are converted on the fly (${tr.bytes} bytes)`);
      await req('POST', `/api/progress?profile=${adult.id}`, { cookie, body: { fileId: direct.id, pos: 61, dur: 95 } });
      await wait(800);
      const synced = await js(`(() => { const st = window.__lumoraStore.getState(); const k = st.fullView.pkey[${JSON.stringify(direct.id)}]; return st.state.perProfile[${JSON.stringify(adult.id)}].progress[k]; })()`);
      ok(synced && synced.pos === 61, 'progress from a phone syncs back to the desktop profile');

      // Web UI screenshots in a phone-sized and a TV-sized window.
      const ses = session.fromPartition('lanweb');
      for (const [name, w, h] of [['f07-web-phone', 390, 844], ['f09-web-tv', 1280, 720]]) {
        const bw = new BrowserWindow({ width: w, height: h, show: true, webPreferences: { partition: 'lanweb' } });
        await bw.loadURL('http://127.0.0.1:8484/');
        await wait(1200);
        if (name === 'f07-web-phone') {
          await shot('f07a-web-pair', bw);
          await bw.webContents.executeJavaScript(`(() => { const i = document.querySelector('.code'); i.value = ${JSON.stringify(lan.status().code)}; i.dispatchEvent(new Event('input')); })()`);
          await wait(1200);
          await shot('f07b-web-profiles', bw);
        }
        {
          await bw.webContents.executeJavaScript(`[...document.querySelectorAll('.profile')].find(b => !/Little/.test(b.textContent)).click()`);
          await wait(700);
          for (const d of '1234') { await bw.webContents.executeJavaScript(`[...document.querySelectorAll('.keys button')].find(b => b.textContent === '${d}').click()`); await wait(60); }
          await wait(1800);
        }
        await shot(name, bw);
        if (name === 'f09-web-tv') {
          await bw.webContents.executeJavaScript(`[...[...document.querySelectorAll('.row')].find(r => r.querySelector('h2').textContent === 'Series').querySelectorAll('.card')].find(c => /Moonbase/.test(c.textContent)).click()`);
          await wait(1200);
          await shot('f10-web-details', bw);
          await bw.webContents.executeJavaScript(`document.querySelectorAll('.ep')[1].click()`);
          await wait(4000);
          await bw.webContents.executeJavaScript(`(() => { const v = document.querySelector('.player video'); v.currentTime = 30; })()`);
          await wait(2500);
          const wv = await bw.webContents.executeJavaScript(`(() => { const v = document.querySelector('.player video'); return { t: v.currentTime, w: v.videoWidth, skip: getComputedStyle(document.querySelector('.player .skip')).display !== 'none' && document.querySelector('.player .skip').textContent }; })()`);
          log('web player', JSON.stringify(wv));
          ok(wv.w > 0 && wv.t > 29, 'web player plays video');
          ok(/intro/i.test(wv.skip || ''), 'web player shows Skip intro');
          await shot('f11-web-player', bw);
        }
        bw.destroy();
      }
      // ---------- 6. Security hardening ----------
      ok(lan.status().code !== st.code, 'pairing code changes after a device pairs');
      ok((await req('POST', '/api/pair', { body: { code: st.code, device: 'x' } })).status === 401, 'a used pairing code no longer works');
      ok((await req('GET', '/img/..%2Fstate.json', { cookie })).status >= 400, 'artwork requests cannot leave the artwork folder');
      ok((await req('GET', '/img/.hidden', { cookie })).status >= 400, 'artwork names starting with a dot are refused');
      ok((await req('POST', `/api/mylist?profile=${kid.id}`, { cookie, body: { titleId: 'nope' } })).status === 404, 'My List refuses unknown titles');
      ok((await req('POST', `/api/progress?profile=${adult.id}`, { cookie, body: { fileId: direct.id, pos: 1e12, dur: 'x' } })).status === 200, 'bad progress values are ignored');
      // Live conversions per device are capped at 2.
      const opened = [];
      for (let i = 0; i < 3; i++) {
        opened.push(http.get({ host: '127.0.0.1', port: 8484, path: `/transcode/${forbidden.id}?profile=${adult.id}&t=${i}`, headers: { cookie } }, (res) => res.resume()).on('error', () => {}));
        await wait(400);
      }
      await wait(800);
      ok(lan.procs.size <= 2, `one device can run at most 2 conversions (${lan.procs.size})`);
      for (const o of opened) o.destroy();
      await wait(800);
      // Wrong PINs from any number of devices: 10 per hour per profile.
      for (let i = 0; i < 10; i++) { lan.fails.clear(); await req('POST', '/api/unlock', { cookie, body: { profile: adult.id, pin: '0000' } }); }
      lan.fails.clear();
      ok((await req('POST', '/api/unlock', { cookie, body: { profile: adult.id, pin: '1234' } })).status === 429, 'a profile PIN locks for an hour after 10 wrong tries from any device');
      lan.pinFails.clear();
      // Wrong pairing codes from many addresses: 10 in 10 minutes pauses pairing and changes the code.
      const codeBefore = lan.status().code;
      for (let i = 0; i < 10; i++) { lan.fails.clear(); await req('POST', '/api/pair', { body: { code: '000000' } }); }
      lan.fails.clear();
      const codeAfter = lan.status().code;
      ok(codeAfter !== codeBefore, 'pairing code is replaced after 10 wrong codes');
      ok((await req('POST', '/api/pair', { body: { code: codeAfter, device: 'x' } })).status === 429, 'pairing pauses after 10 wrong codes');
      const fresh = lan.newCode().code;
      ok((await req('POST', '/api/pair', { body: { code: fresh, device: 'x' } })).status === 200, 'New code in Settings ends the pause');
      // Desktop window: no permissions, no navigating away.
      ok((await js(`Notification.requestPermission()`)) === 'denied', 'the app window refuses permission requests');
      const href = await js(`location.href`);
      await js(`location.href = 'https://example.com/'; 1`);
      await wait(1500);
      ok((await js(`location.href`)) === href, 'the app window cannot navigate to a web page');

      lan.stop();
      ok((await req('GET', '/')).status === 0, 'server stops when turned off');
    } catch (e) {
      log('FAILED', e && e.stack);
    }
    app.quit();
  });
};
