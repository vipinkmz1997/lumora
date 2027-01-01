// Development-only test for the player's picture size (zoom and fill screen).
// Runs only with LUMORA_AUTOTEST=zoom.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

module.exports = function run(win, library) {
  const out = process.env.LUMORA_SHOTS || '/tmp/lumora-shots-z';
  const dir = process.env.LUMORA_TEST_DIR;
  fs.mkdirSync(out, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const log = (...a) => console.log('[ztest]', ...a);
  const ok = (cond, what) => log(cond ? 'PASS' : 'FAIL', what);
  const shot = async (name) => { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(out, name + '.png'), img.toPNG()); return img; };
  const key = (k) => { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: k }); win.webContents.sendInputEvent({ type: 'char', keyCode: k }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: k }); };
  const vid = () => js(`(() => { const v = document.querySelector('.player-video'); const r = v.getBoundingClientRect(); return { w: r.width, h: r.height, x: r.x, y: r.y, fit: getComputedStyle(v).objectFit, vw: v.videoWidth, vh: v.videoHeight, t: v.currentTime }; })()`);
  // Average brightness of a strip of the window, from x0 to x1 (0 = black).
  const lum = (img, x0, x1) => {
    const s = img.getSize(); const bmp = img.toBitmap();
    let sum = 0; let n = 0;
    for (let y = Math.round(s.height * 0.1); y < s.height * 0.8; y += 3) for (let x = x0; x < x1; x += 2) { const i = (y * s.width + x) * 4; sum += bmp[i] + bmp[i + 1] + bmp[i + 2]; n += 3; }
    return sum / n;
  };

  win.webContents.once('did-finish-load', async () => {
    try {
      await wait(2500);
      await js(`document.querySelector('.gate-profile').click()`);
      await wait(800);
      await library.addFolder(dir);
      for (let i = 0; i < 120; i++) { await wait(1000); if (!library.scanning && Object.keys(library.titles).length) break; }
      await wait(1500);
      const f = Object.values(library.snapshot().files).find((x) => /Old Reel/.test(x.name));
      await js(`window.__lumoraStore.getState().play(${JSON.stringify(f.id)}, { start: 5 })`);
      await wait(5000);
      const base = await vid();
      log('normal', JSON.stringify(base));
      ok(base.vw > 0 && base.t > 1, 'video plays');
      await js(`document.querySelector('.player').dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))`);
      const img0 = await shot('z01-fit');
      const edge0 = lum(img0, 5, Math.floor(base.x + (base.w - base.h * base.vw / base.vh) / 2) - 5);
      const mid0 = lum(img0, Math.round(base.w * 0.3), Math.round(base.w * 0.7));
      log('fit edge/middle brightness', edge0, mid0);
      ok(edge0 < 1 && mid0 > 3, 'Fit shows black bars at the sides of a 4:3 video');

      for (let i = 0; i < 3; i++) { key('+'); await wait(150); }
      await wait(600);
      const z = await vid();
      log('zoomed', JSON.stringify(z));
      ok(Math.abs(z.w / base.w - 1.3) < 0.02 && Math.abs(z.h / base.h - 1.3) < 0.02, `+ three times makes the picture 130% on both sides (${(z.w / base.w).toFixed(2)} x ${(z.h / base.h).toFixed(2)})`);
      ok(Math.abs((z.x + z.w / 2) - (base.x + base.w / 2)) < 2 && Math.abs((z.y + z.h / 2) - (base.y + base.h / 2)) < 2, 'zoom grows evenly from the centre');

      await js(`document.querySelector('[aria-label="Picture size"]').click()`);
      await wait(500);
      await shot('z02-menu-zoomed');
      ok(/130%/.test(await js(`document.querySelector('.size-val b').textContent`)), 'menu shows 130%');
      await js(`document.querySelector('[aria-label="Make the picture bigger"]').click()`);
      await wait(400);
      ok(/140%/.test(await js(`document.querySelector('.size-val b').textContent`)), 'the + button in the menu zooms in');
      await js(`document.querySelector('.size-foot .btn').click()`);
      await wait(500);
      const r = await vid();
      ok(Math.abs(r.w - base.w) < 1, 'Reset goes back to normal size');

      await js(`[...document.querySelectorAll('.size-modes button')][1].click()`);
      await wait(700);
      const fl = await vid();
      ok(fl.fit === 'cover', 'Fill screen switches to filling the screen');
      await js(`document.querySelector('[aria-label="Picture size"]').click()`);
      await wait(500);
      const img1 = await shot('z03-fill');
      const edge1 = lum(img1, 5, 95);
      log('fill edge brightness', edge1);
      ok(edge1 > 3, 'Fill screen removes the black bars');
      const st = await js(`window.lumora.getState().then(s => s.settings.videoFit)`);
      ok(st === 'fill', 'Fill screen is remembered in Settings');

      key('z');
      await wait(600);
      ok((await vid()).fit === 'contain', 'Z key turns Fill screen off again');
      key('-');
      await wait(300);
      ok(Math.abs((await vid()).w - base.w) < 1, 'zoom never goes below normal size');
      await js(`document.querySelector('[aria-label="Picture size"]').click()`);
      await wait(500);
      await shot('z04-menu');
    } catch (e) {
      log('FAILED', e && e.stack);
    }
    app.quit();
  });
};
