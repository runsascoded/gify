# GIF

Static, browser-only video → GIF converter (and audio extractor / trimmer): trim, crop, resize, speed, loop. No uploads, no accounts, no ads. Files you open never leave your device.

Live at **[gif.rbw.sh]**.

## Features

- **Open videos or audio files** by picking, dropping or pasting them; more join the queue (**+ Add**, or drop / paste again). On Android, install the site as an app and it appears in the Share sheet: Google Photos → Share → GIF. On desktop Chrome, an installed copy can be an "Open with" target for video files.
- **Install**: a header button where the browser offers an install prompt (Chrome, Edge), and on Android a line on the home page saying why (the Share sheet). On iPhone / iPad and Mac Safari, which have no prompt, the button says how (Share → Add to Home Screen; File → Add to Dock). Hidden once installed.
- **From Google Photos**: opens Google's photo picker in a popup (sign in, pick videos, Done), and the picked videos download into the queue. Google serves its own re-encode of each video (`=dv`), not the original file. Hidden on Android, whose "Choose videos" picker already browses Google Photos. The Google sign-in app is in Testing, so only its listed test users can use it for now.
- **Trim** with a filmstrip and draggable in/out handles, or set them at the playhead (`[` / `]`), stepping frame by frame (`,` / `.`).
- **Crop** with a draggable box, free or locked to 1:1, 4:3, 3:4, 16:9 or 9:16.
- **Pan and zoom** with keyframes: **Add keyframe** (`k`) at the playhead, move the playhead, and move the crop box (which adds another there). The GIF's crop moves between keyframes: the center along a straight line, the size geometrically (so zooms look steady), paced by an ease: Linear, Smooth (S-curve), In, Out, or Hold (cut). Each stretch between two keyframes has its own ease: the picker sets the one the playhead is in (tinted on the trim bar, once there are several), and a new keyframe keeps the ease of the stretch it splits. Keyframes show as diamonds on the trim bar (tap one to jump there), and the crop box follows them as the preview plays.
- **Live preview**: the video loops over the trim range at the output speed, so changes need no re-encode. If the browser can't play a video but can still decode it, the filmstrip's thumbnails stand in for the preview, and everything else still works.
- **Size estimate** for the GIF, updated as settings change: a few short runs of consecutive frames are encoded with the real settings, and their first and later frames' sizes extrapolated. On the test clips it's within 6% of the actual size.
- **Output settings**, as one-tap presets that persist between visits: size (long side), fps, speed, colors, dither, lossy, loop (forever / once), and direction (forward / reverse / bounce).
- **Extract audio** (Make → Audio) from the trimmed range, as M4A or WAV, with the estimated output size up front. Phone videos' AAC audio is copied into the M4A bit-for-bit, so it's fast and lossless; anything else is re-encoded. **Audio files** (M4A, MP3, WAV, Ogg / Opus, FLAC) open straight into Audio mode, to trim (and speed up or slow down): no picture, just the spectrogram.
  - **Listen** at 0.5–2× (pitch kept) while trimming, independently of **Speed**: the file's tempo, also pitch-kept (time-stretched, then re-encoded at the source's bitrate).
- **The queue**: every open file is a row (even just one), with its own trim and crop; tap a row to edit it, × to remove it. Each row's ⬇ makes just that file's output and downloads it, with a progress bar along the row; the main button queues every file not yet made with the current settings. Outputs remember the settings they were made with: change one and they're marked stale (struck through) until made again. Once everything's made, the main button becomes **Share** / **Download** (or **… all**).
- **Action bar**: the main button (and overall progress, with Cancel) stays pinned to the bottom of the screen on phones, and of the controls on desktop, so it's never below the settings. **Auto-download** (remembered) downloads each file as it's made: with Google Photos backing up the phone's Download folder, that archives every GIF with no further steps.
- **Share or download** results, via the system share sheet where supported.
- **Spectrograms** are computed once per file (in a worker) and kept: switching to another file and back doesn't start over. For files of 20s or more, a rough sketch covers the whole width within a few dozen reads (64 columns, coarse to fine, each decoded from just the packets around its time), while the exact pass fills in from the left over it.
- **Dark by default**, with Light / Dark / System (follow the OS) in the header, remembered per browser.

Keyboard: `space` play / pause, `[` `]` set start / end at the playhead, `,` `.` step one frame, `k` add / remove a keyframe, `Enter` make every file's GIF / audio not yet made. A focused trim handle moves a frame per arrow key, a second with `Shift`.

## How it works

Everything runs in a Web Worker in the browser:

1. **Decode**: [mediabunny] demuxes MP4 / MOV / WebM / MKV and decodes with [WebCodecs] (hardware-accelerated where available). Each frame's crop (fixed, or interpolated between keyframes, at sub-pixel precision so slow zooms don't jitter) is drawn straight from the decoded frame to the output size, with the file's rotation metadata applied. One frame is sampled per output frame: `speed / fps` seconds of source apart. With keyframes, the output size comes from the widest keyframe, which then isn't upscaled.
2. **Palette**: one global palette for the whole GIF, built by [gifenc]'s PnnQuant quantizer from pixels sampled evenly across all frames. Decoded frames are kept for the next steps while they fit in 192 MB; past that (a long or large GIF), the palette comes from 32 frames spread over the range instead, each moved to the keyframe before it where possible (a keyframe decodes alone), so the video is still decoded only once.
3. **Map**: each frame is mapped to the palette with optional dithering: ordered (Bayer) "Pattern", or Floyd–Steinberg "Diffuse". Nearest-color lookups are memoized per 6-bit-per-channel bin.
4. **Hold still pixels** ("Lossy"): a pixel whose source color is within a tolerance of the color that produced its on-screen index keeps that index. Sensor and codec noise in still areas then freezes instead of shimmering.
5. **Encode**: frames after the first write pixels unchanged from the previous frame as a transparent index (disposal "keep"), so held pixels compress to long LZW runs. On a static, noisy 4s test clip this takes the GIF from 5.0 MB (lossy off) to 0.47 MB (the default, "Med").

The **size estimate** (same worker, `estimate` mode) encodes 3 runs of 4 consecutive output frames, spread over the trim range, with a palette built from them. Later frames only store what changed, so their size depends on motion, noise and Lossy, which the runs capture; the estimate is the runs' average first-frame size plus their average later-frame size times the remaining frames.

The **keyframe model** (eases, interpolation, adding and splitting keyframes), the trim bar and the ease picker are [tk-keyframes] (pinned to a `dist` commit in `package.json`). gify's keyframes are its tracks with crop values (`src/lib/keyframes.ts`); the encoder's Worker imports only `tk-keyframes/core`, which has no DOM.

GIF frame delays are whole centiseconds, so delays are rounded cumulatively (30fps → 3, 3, 4, …) to keep total duration exact. Browsers treat 0–1cs delays as 10cs, so 50fps is the maximum.

**Audio** uses mediabunny's `Conversion` (on the main thread, as it's mostly packet copying): video discarded, trimmed to the selected range. AAC → M4A copies encoded packets; the decoder pre-roll before the trim start goes in at negative timestamps, hidden by an MP4 edit list, so playback starts exactly at the trim start, and ends on the first AAC frame boundary (≤ 21ms) after the trim end. WAV decodes to 16-bit PCM. Other speeds decode the exact range, time-stretch it with a streaming [WSOLA] (`src/lib/wsola.ts`: 40ms windows, each placed where its waveform best continues the last, so tempo changes and pitch doesn't), and encode.

Reading only what's needed matters for audio: a phone's 2-minute 4K video is ~700 MB, of which ~3 MB is audio. mediabunny's `BlobSource` pads and streams ahead, reading nearly the whole file; a `CustomSource` reading exact ranges (`src/lib/source.ts`) reads ~9 MiB.

**Google Photos** uses the [Photos Picker API] (since March 2025, the only way for a third-party app to read a user's library: each item has to be picked). Sign-in is an OAuth implicit grant (scope `photospicker.mediaitems.readonly`; the token lives in memory only) in a popup whose redirect page, `public/oauth.html`, hands the token back over a `BroadcastChannel` and then navigates itself to the picker, so one window serves both (and the click that opened it satisfies popup blockers). The app creates a picker session, polls it until the user is done, lists the picked items, downloads each video, and deletes the session. Google's media host (`lh3.googleusercontent.com`) rejects cross-origin requests that carry an `Authorization` header, so downloads go through a same-origin proxy: `functions/api/gphotos-media.ts`, a Cloudflare Pages Function (the same handler, `server/gphotos-media.ts`, serves `vite dev` and `vite preview`). It fetches only `https://*.googleusercontent.com/` URLs, with the caller's token, and streams the response back without storing it.

## Development

```bash
pnpm install
pnpm dev          # Vite dev server on :3481
pnpm build        # type-check + build to dist/
pnpm lint
```

**`/bench`** ([`bench.html`], `src/bench.ts`) times how this browser reads a picked file (first / last / random 16 KiB reads, 1 MiB runs, a 32 MiB slice, `stream()`, optionally the whole file), demuxes every audio packet (counting the reads), decodes the audio in memory, and decodes 2s of video, with a **Copy results** button: for telling slow file reads from slow decoding on a device.

### Tests

```bash
pnpm test                                        # e2e: build, `vite preview` on :3482, run in installed Chrome
BENCH=1 pnpm exec playwright test test/bench.spec.ts    # output sizes across dither × lossy
BENCH=1 pnpm exec playwright test test/read-bench.spec.ts  # bytes read extracting audio from a large clip
BENCH=1 pnpm exec playwright test test/perf-bench.spec.ts  # spectrogram, audio copy and GIF times on a large clip
EST_CLIPS=a.mp4,b.mov pnpm exec playwright test test/estimate.spec.ts  # size estimate vs. actual, on more clips
SHOTS=1 pnpm exec playwright test test/screens.spec.ts  # phone-width screenshots → tmp/shots/
```

The suite runs in installed Google Chrome (`channel: 'chrome'`), since Playwright's bundled Chromium lacks H.264 / HEVC decoders. Fixture clips are generated by ffmpeg into `tmp/fixtures/` (`test/make-fixtures.sh`, run automatically): H.264 landscape, HEVC with 90° rotation metadata, a static noisy scene, H.264 + stereo AAC, H.264 + mono AAC, MPEG-4 Part 2 (which Chrome can't play or decode), and four solid-color quadrants (plain, and with 90° rotation metadata). Tests parse each output GIF (`test/gif.ts`) and assert on its exact structure: dimensions, loop count, per-frame delays, disposal and transparency. Audio tests check outputs with `ffprobe` / `ffmpeg`: codec, layout, exact duration, packet MD5s (copied M4A = source), per-channel loudness and frequency (pitch kept at other speeds). Batch tests cover per-video trims, skipping videos without audio, Download all, multi-file share targets, adding and removing files (the queue shows for one), a row's ⬇ making and downloading just that file, outputs going stale when a setting changes (and fresh again when it changes back), stopping a queued file, and Auto-download. Audio-file tests trim and extract an M4A (copied) and an MP3 (re-encoded), and check spectrograms are computed once per file, and that a long file's sketch is fully replaced by the exact pass (its tone change lands where the sketch would misplace it). A full-size GIF test (too many frames to keep) checks the sampled palette matches the source as closely as a palette from every frame (PSNR). Playback tests cover videos that won't load: an undecodable one (the queue still works), and a decodable one whose `<video>` fails (no live preview, but trim and GIF work). The estimate test checks estimates against actual sizes (within 15%) across clips and settings. Install tests fake Chromium's install prompt (accepted and dismissed, desktop and Android), and check the iPad hint. About tests check the home page's description and the privacy page. Google Photos tests run the whole flow against a fake Google (sign-in, picker session, polling, listing, proxied download, cancel, refused sign-in), and check that the proxy refuses other hosts. Keyframe tests cover the crop interpolation (the rest of the keyframe model is tested in [tk-keyframes]), per-stretch eases, and shortcuts with an ease's radio focused, and drag a zoom from the full frame into one quadrant through the UI, then check each GIF frame's color proportions against the interpolated crop (on the rotated clip, against what the preview shows; with a third keyframe and a Hold on the second stretch, that it holds). Timeline tests move the trim handles by keys.

## Privacy

[`public/privacy.html`] (served at [/privacy]): no accounts, ads or cookies; visits counted in total by Cloudflare Web Analytics (enabled on the Pages project, which injects its beacon); videos from the device stay on it; what Google Photos access covers, the download relay, and Google's Limited Use statement. The home page links it, with a short description of the app, as Google's OAuth verification requires.

## Deploy

Hosted on Cloudflare Pages via two git-connected projects, both building `dist/` from this repo (Node 22, per `.node-version`):

| Env  | Project    | Branch | URL                |
| ---- | ---------- | ------ | ------------------ |
| prod | `gify`     | `main` | [gif.rbw.sh]       |
| dev  | `gify-dev` | `dev`  | [dev.gif.rbw.sh]   |

Pushing to a branch triggers that project's build + deploy; preview deployments are off, so each project builds only its own branch. `pnpm run deploy` (push `main`) and `pnpm run deploy:dev` (push the current branch to `dev`) are convenience wrappers.

Google Photos sign-in uses an OAuth web client in Google Cloud project `gify-519202` (Photos Picker API enabled; consent screen External / Testing), whose authorized origins and redirect URIs (`/oauth.html`) cover both hosts and `localhost:3481` / `:3482`. Its client ID is public and built in (`src/lib/gphotos.ts`); `VITE_GOOGLE_CLIENT_ID` overrides it, e.g. for a fork with its own client.

[gif.rbw.sh]: https://gif.rbw.sh/
[dev.gif.rbw.sh]: https://dev.gif.rbw.sh/
[mediabunny]: https://mediabunny.dev/
[WebCodecs]: https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API
[gifenc]: https://github.com/mattdesl/gifenc
[tk-keyframes]: https://github.com/hudcostreets/tk/tree/main/js/packages/tk-keyframes
[WSOLA]: https://en.wikipedia.org/wiki/Audio_time_stretching_and_pitch_scaling
[Photos Picker API]: https://developers.google.com/photos/picker/guides/get-started-picker
[`public/privacy.html`]: public/privacy.html
[/privacy]: https://gif.rbw.sh/privacy
[`bench.html`]: bench.html
