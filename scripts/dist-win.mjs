// Windows release build.
// On Windows: electron-builder builds the NSIS installer and the portable .exe natively.
// On Linux/macOS: electron-builder builds the portable .exe, then makensis builds the installer
// from build/lumora-installer.nsi (electron-builder's own NSIS target would need Wine there).
import { execSync } from 'node:child_process';

const run = (cmd) => execSync(cmd, { stdio: 'inherit' });
if (process.platform === 'win32') {
  run('npx electron-builder --win nsis portable --x64');
} else {
  run('npx electron-builder --win portable --x64');
  run('node scripts/build-installer.mjs');
}
