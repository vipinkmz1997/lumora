// Downloads static ffmpeg + ffprobe builds for the target platform into resources/bin/<platform>/.
// Usage: node scripts/fetch-ffmpeg.mjs [win32|linux|darwin] [x64|arm64]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const platform = process.argv[2] || process.platform;
const arch = process.argv[3] || 'x64';
const RELEASE = 'b6.0';
const base = `https://github.com/eugeneware/ffmpeg-static/releases/download/${RELEASE}`;
const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, '..', 'resources', 'bin', platform);
const exe = platform === 'win32' ? '.exe' : '';
fs.mkdirSync(outDir, { recursive: true });

async function get(name) {
  const dest = path.join(outDir, name + exe);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 1e6) {
    console.log(`ok  ${name}${exe} already present`);
    return;
  }
  const url = `${base}/${name}-${platform}-${arch}.gz`;
  console.log(`get ${url}`);
  const r = await fetch(url, { redirect: 'follow' });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  await pipeline(Readable.fromWeb(r.body), zlib.createGunzip(), fs.createWriteStream(dest));
  fs.chmodSync(dest, 0o755);
  console.log(`ok  ${dest} (${(fs.statSync(dest).size / 1e6).toFixed(1)} MB)`);
}

for (const n of ['ffmpeg', 'ffprobe']) await get(n);
for (const f of ['LICENSE', 'README']) {
  try {
    const r = await fetch(`${base}/${platform}-${arch}.${f}`, { redirect: 'follow' });
    if (r.ok) fs.writeFileSync(path.join(outDir, `ffmpeg-${f}.txt`), Buffer.from(await r.arrayBuffer()));
  } catch (_) {}
}
