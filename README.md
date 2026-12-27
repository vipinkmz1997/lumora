# Lumora

A cinematic, streaming-style home for the films and series already on your computer.
Everything runs locally. No account, no server, no uploads.

## Install on Windows

**Download:** [installer/Lumora-Setup.exe](installer/Lumora-Setup.exe) (always the latest build; see `installer/VERSION.txt` for the commit it was built from).

- **Installer:** run `Lumora-Setup.exe`. It installs for your user only (no admin rights), adds Start menu and desktop shortcuts, and can be removed from *Settings > Apps*.
- **Portable:** `npm run dist` also builds `Lumora-Portable-1.0.0.exe`, which runs from anywhere (for example a USB drive) without installing.

Windows SmartScreen may say the app is from an unknown publisher because it isn't code-signed. Click **More info > Run anyway**.

Your profiles, library and watch progress are stored in `%APPDATA%\Lumora`. Uninstalling keeps them.

## First run

1. Pick a profile (rename it or add more under *Manage profiles*).
2. Click **Add a folder**, or drag folders onto the window. Add as many as you like, on any drive.
3. Lumora scans them, sorts films from series, grabs a representative frame from each video for artwork, and keeps watching the folders for new files.
4. Optional: in *Settings > Artwork & details*, paste a free TMDB API key (themoviedb.org > Settings > API) to get posters, title logos, synopses, cast, genres, ratings and episode names. Without it everything still works offline.

### Naming that works best

```
Films/Inception (2010)/Inception (2010).mkv        or  Inception.2010.1080p.BluRay.mkv
Series/Dark/Season 1/Dark S01E02.mkv               or  Dark/S01E02 - Lies.mp4, Dark/1x02.mp4
Anime/Frieren/Frieren - 01.mkv                     (numbered files in one folder become episodes)
Inception (2010).en.srt  /  Subs/English.srt       (subtitles next to the video)
```

Top-level folders such as `Anime`, `Kids` or `Documentaries` become their own rows.

## Features

- Profile picker with per-profile My List, ratings, Continue Watching and resume points
- Auto-playing hero banner with muted preview, title art and smooth scale-down
- Paged rows that glide (only visible pages are rendered), hover cards that expand with a muted preview, lazy-loaded artwork with skeletons
- Details modal: preview, play/resume, My List, ratings, season picker, episode list with progress, "More like this", file info
- Search across titles, episode names, cast, genres and folders
- Full-screen player: seek bar with thumbnail previews, ±10s, volume, speed (0.5x to 2x), audio tracks, subtitles (.srt/.vtt sidecars and text subtitles inside MKV/MP4), subtitle size and style, episode list, next-episode card with countdown, "Are you still watching?", "You're watching" pause screen
- Plays MP4, MKV, WebM, MOV, AVI, WMV, TS and more. Files Chromium can't play natively (AC3/DTS audio, MPEG-4 Part 2, 10-bit H.264, etc.) are converted on the fly with the bundled ffmpeg
- Keyboard: Space/K play, ←/→ or J/L seek, ↑/↓ volume, M mute, F full screen, C subtitles, N next episode, < > speed, 0-9 jump, Esc back, / search

## New in 1.1

- **Progress follows your files.** Each video is recognised by a fingerprint of its contents, so renaming or moving files keeps watch progress, My List and ratings. Existing progress is converted automatically on first launch.
- **Backup and restore** (*Settings > Backup and restore*): one file with all profiles, My List, ratings, progress and settings. Restoring on another PC also re-adds library folders that exist there.
- **Kids profiles and PIN lock.** In *Manage profiles*, turn on *Kids profile* and pick which folders it may show (a kids profile can't open Settings or change the library). *Profile lock* asks for a 4-digit PIN to open or edit a profile.
- **Skip intro and Skip recap.** Lumora compares episodes of a season in the background to find the shared opening, and the "previously on" scenes reused from the episode before. A button appears at the right moment; both can be skipped automatically in *Settings > Playback*.
- **Watch on other devices** (*Settings > Watch on other devices*): stream to any phone, tablet or TV browser on your home Wi-Fi. It's **off by default**. When on, Lumora shows an address, a QR code and a 6-digit pairing code that each device must enter once. Only devices with home-network addresses are answered, locked profiles still need their PIN, kids profiles still see only their folders, and full file paths are never sent. Windows will ask once whether Lumora may use the network: choose *Private networks*.

## Phone remote (feature branch)

On the phone page, tap **Control PC**. The first time, Lumora asks on the PC whether that phone may take control (*Allow* / *Don't allow*). Once allowed, the phone shows a remote bar: play/pause, ±10 s, a seek bar, volume, mute, subtitles, next episode, Skip intro/recap, full screen and stop. Tapping any title or episode starts it **on the PC**. Turn **Control PC** off to go back to watching on the phone.

Normal streaming is a separate mode and doesn't change: other phones keep watching their own titles at the same time. *Settings > Watch on other devices* lists paired devices and has **Stop remote** for each phone that may control the PC.

## Branches and installers

New features are built on their own branch first. Every push to a branch other than `main` builds a Windows installer and attaches it to that workflow run (*Actions > Build Windows installer > the run > Artifacts*, kept 30 days); nothing is committed. Pushes to `main` rebuild `installer/Lumora-Setup.exe` as before.

## Build from source

Requires Node.js 20 or newer.

```bash
npm install
npm run dev        # hot-reloading development window
npm start          # production build, run locally
npm run dist       # Windows installer + portable exe into release/
```

`npm run dist` downloads static ffmpeg/ffprobe builds for Windows (into `resources/bin/win32`) and bundles them.
On Windows it uses electron-builder's NSIS target; on Linux/macOS it builds the portable exe with electron-builder and the installer with `makensis` (`build/lumora-installer.nsi`), so Wine isn't needed.

`npm run dist:linux` and `npm run dist:mac` build for those platforms.

## Automatic installer builds

`.github/workflows/build-installer.yml` runs on every push to `main` that changes the code (changes to `installer/` and Markdown files are ignored).
It builds the app on a Windows runner, packages the NSIS installer, and commits it back as `installer/Lumora-Setup.exe` with a `[skip ci]` commit.
It can also be started by hand from the Actions tab (*Build Windows installer > Run workflow*), and each run keeps a copy as a downloadable artifact for 14 days.

The installer is about 155 MB, over GitHub's 100 MB limit for normal files, so `installer/*.exe` is stored with **Git LFS** (see `.gitattributes`).
Every rebuild adds a new copy to the account's Git LFS storage, and old copies keep counting until they're removed, so keep an eye on *Settings > Billing* if you push very often.
Cloning without the installer: `GIT_LFS_SKIP_SMUDGE=1 git clone https://github.com/vipinkmz1997/lumora`.

## Project layout

```
electron/   main process: window, lumora:// media protocol (range streaming + live transcode),
            library scanner, filename parser, ffmpeg helpers, TMDB client, JSON store
src/        React UI (Vite): pages, components, player, styles
build/      app icon and the NSIS installer script used on Linux/macOS
scripts/    ffmpeg download, Windows dist, installer build, exe resource stamping
```

## Notes and limits

- HEVC/H.265 plays directly when Windows has the HEVC decoder and a capable GPU; otherwise Lumora converts it live, which needs a reasonably fast CPU for 4K.
- Phone and TV browsers: MP4/M4V/MOV/WebM files play directly; other files are converted on the fly. iPhone/iPad Safari may refuse converted streams, so MP4 files work best there.
- Intro/recap detection needs at least two episodes of a season and looks at the first 10 minutes of each; it runs in the background at low priority and the result is cached.
- Image-based subtitles inside files (PGS/VobSub on Blu-ray rips) aren't shown; text subtitles are.
- During on-the-fly conversion, seeking far ahead restarts the conversion from that point (a second or two).
- ffmpeg is used under the LGPL/GPL; its license is included next to the binaries.
