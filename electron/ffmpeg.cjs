// Thin wrappers around ffmpeg / ffprobe: probing, thumbnails, seek sprites,
// subtitle extraction and live transcoding for files Chromium can't play natively.
const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');

let FFMPEG = 'ffmpeg';
let FFPROBE = 'ffprobe';

function resolveBinaries(app) {
  const exe = process.platform === 'win32' ? '.exe' : '';
  const candidates = [
    path.join(process.resourcesPath || '', 'bin'),
    path.join(app.getAppPath(), 'resources', 'bin', process.platform),
    path.join(__dirname, '..', 'resources', 'bin', process.platform),
  ];
  for (const dir of candidates) {
    const f = path.join(dir, 'ffmpeg' + exe);
    const p = path.join(dir, 'ffprobe' + exe);
    if (fs.existsSync(f) && fs.existsSync(p)) {
      FFMPEG = f;
      FFPROBE = p;
      return { ffmpeg: f, ffprobe: p, bundled: true };
    }
  }
  return { ffmpeg: FFMPEG, ffprobe: FFPROBE, bundled: false };
}

function checkAvailable() {
  return new Promise((resolve) => {
    execFile(FFPROBE, ['-version'], { windowsHide: true, timeout: 8000 }, (err) => resolve(!err));
  });
}

function probe(file) {
  return new Promise((resolve, reject) => {
    execFile(
      FFPROBE,
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file],
      { windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 60000 },
      (err, stdout) => {
        if (err) return reject(err);
        try {
          const j = JSON.parse(stdout);
          const streams = j.streams || [];
          const v = streams.find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
          const audio = streams
            .filter((s) => s.codec_type === 'audio')
            .map((s, i) => ({
              index: i,
              codec: s.codec_name,
              channels: s.channels || 2,
              lang: (s.tags && s.tags.language) || 'und',
              title: (s.tags && s.tags.title) || '',
              default: !!(s.disposition && s.disposition.default),
            }));
          const subs = streams
            .filter((s) => s.codec_type === 'subtitle')
            .map((s, i) => ({
              index: i,
              codec: s.codec_name,
              lang: (s.tags && s.tags.language) || 'und',
              title: (s.tags && s.tags.title) || '',
              text: ['subrip', 'ass', 'ssa', 'webvtt', 'mov_text', 'text'].includes(s.codec_name),
            }));
          const duration = parseFloat((j.format && j.format.duration) || (v && v.duration) || 0) || 0;
          resolve({
            duration,
            width: v ? v.width : 0,
            height: v ? v.height : 0,
            vcodec: v ? v.codec_name : null,
            pixfmt: v ? v.pix_fmt : null,
            acodec: audio[0] ? audio[0].codec : null,
            audio,
            subs,
            container: (j.format && j.format.format_name) || '',
            bitrate: parseInt((j.format && j.format.bit_rate) || 0, 10) || 0,
          });
        } catch (e) {
          reject(e);
        }
      }
    );
  });
}

function run(args, { timeout = 120000, priority = 'normal' } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', ...args], { windowsHide: true });
    if (priority === 'low') {
      try { require('os').setPriority(p.pid, 10); } catch (_) {}
    }
    let err = '';
    p.stderr.on('data', (d) => { err += d.toString(); if (err.length > 8000) err = err.slice(-8000); });
    const t = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (code) => {
      clearTimeout(t);
      if (code === 0) resolve();
      else reject(new Error('ffmpeg exited ' + code + ': ' + err.trim().slice(-500)));
    });
  });
}

// One pass, two sizes: a 1280px backdrop and a 480px card thumbnail.
// The `thumbnail` filter picks the most representative frame of a short window, avoiding black frames.
async function thumbnails(file, duration, outBackdrop, outThumb, fraction = 0.18) {
  const at = duration > 0 ? Math.max(1, Math.min(duration * fraction, duration - 2)) : 3;
  const vf = 'thumbnail=48,split=2[a][b];[a]scale=1280:-2:flags=lanczos[o1];[b]scale=480:-2:flags=lanczos[o2]';
  try {
    await run([
      '-ss', at.toFixed(2), '-i', file,
      '-filter_complex', vf,
      '-map', '[o1]', '-frames:v', '1', '-q:v', '3', '-y', outBackdrop,
      '-map', '[o2]', '-frames:v', '1', '-q:v', '4', '-y', outThumb,
    ], { timeout: 90000 });
  } catch (e) {
    // Fallback: very short files, or ones the seek lands past the end of.
    await run([
      '-i', file, '-filter_complex', 'split=2[a][b];[a]scale=1280:-2[o1];[b]scale=480:-2[o2]',
      '-map', '[o1]', '-frames:v', '1', '-q:v', '3', '-y', outBackdrop,
      '-map', '[o2]', '-frames:v', '1', '-q:v', '4', '-y', outThumb,
    ], { timeout: 90000 });
  }
}

// Seek-preview sprite: keyframes only, so it's fast even for long films.
async function sprite(file, duration, out) {
  const count = 200;
  const cols = 10;
  const rows = Math.ceil(count / cols);
  const interval = Math.max(2, duration / count);
  const w = 192;
  const h = 108;
  await run([
    '-skip_frame', 'nokey', '-i', file,
    '-an', '-sn',
    '-vf', `fps=1/${interval.toFixed(3)},scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,tile=${cols}x${rows}`,
    '-frames:v', '1', '-q:v', '5', '-y', out,
  ], { timeout: 15 * 60 * 1000, priority: 'low' });
  return { cols, rows, interval, w, h };
}

function extractSubtitle(file, index) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', file, '-map', `0:s:${index}`, '-f', 'webvtt', 'pipe:1'], { windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => (out += d.toString('utf8')));
    p.on('error', reject);
    const t = setTimeout(() => p.kill('SIGKILL'), 120000);
    p.on('close', (code) => {
      clearTimeout(t);
      if (code === 0 || out.length) resolve(out);
      else reject(new Error('subtitle extraction failed'));
    });
  });
}

// Live transcode to fragmented MP4 that the <video> element can stream progressively.
function transcode(file, { start = 0, audio = 0, copyVideo = false }) {
  const args = ['-hide_banner', '-loglevel', 'error'];
  if (start > 0) args.push('-ss', String(start));
  args.push('-i', file, '-map', '0:v:0', '-map', `0:a:${audio}?`, '-sn', '-dn');
  if (copyVideo) args.push('-c:v', 'copy');
  else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-vf', "scale='min(1920,iw)':-2");
  args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-max_muxing_queue_size', '2048',
    '-f', 'mp4', 'pipe:1');
  return spawn(FFMPEG, args, { windowsHide: true });
}

module.exports = { resolveBinaries, checkAvailable, probe, thumbnails, sprite, extractSubtitle, transcode, get paths() { return { FFMPEG, FFPROBE }; } };
