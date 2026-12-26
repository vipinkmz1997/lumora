// Builds release/Lumora-Setup-<version>.exe from release/win-unpacked with makensis.
// On Windows, electron-builder's own NSIS target works too (see README); this script exists so the
// installer can also be produced on Linux/macOS without Wine.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const src = path.join(root, 'release', 'win-unpacked');
if (!fs.existsSync(path.join(src, 'Lumora.exe'))) throw new Error('Run "npx electron-builder --win --x64 --dir" first.');

function findMakensis() {
  const sys = process.platform === 'win32' ? 'makensis.exe' : 'makensis';
  try { execFileSync(sys, ['-VERSION'], { stdio: 'ignore' }); return { bin: sys }; } catch (_) {}
  const cache = process.env.ELECTRON_BUILDER_CACHE || (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA, 'electron-builder', 'Cache') : path.join(os.homedir(), '.cache', 'electron-builder'));
  const dir = [];
  for (const c of [cache, path.join(cache, 'nsis')]) {
    if (fs.existsSync(c)) dir.push(...fs.readdirSync(c).filter((d) => d.startsWith('nsis-3')).map((d) => path.join(c, d)));
  }
  for (const d of dir) {
    for (const sub of ['.', ...fs.readdirSync(d)]) {
      const base = path.join(d, sub);
      if (!fs.statSync(base).isDirectory()) continue;
      const bin = process.platform === 'win32' ? path.join(base, 'makensis.exe') : path.join(base, process.platform === 'darwin' ? 'mac' : 'linux', 'makensis');
      if (fs.existsSync(bin)) return { bin, nsisdir: base };
    }
  }
  throw new Error('makensis not found. Run an electron-builder NSIS build once, or install NSIS.');
}

const { bin, nsisdir } = findMakensis();
const out = path.join(root, 'release', `Lumora-Setup-${version}.exe`);
const env = { ...process.env };
if (nsisdir) env.NSISDIR = nsisdir;
console.log('makensis:', bin);
execFileSync(bin, ['-V2', `-DVERSION=${version}`, `-DSRC=${src}`, `-DOUT=${out}`, path.join(root, 'build', 'lumora-installer.nsi')], { stdio: 'inherit', env, cwd: path.join(root, 'build') });
console.log('built', out, (fs.statSync(out).size / 1e6).toFixed(1), 'MB');
