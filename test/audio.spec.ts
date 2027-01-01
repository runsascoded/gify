import { execFileSync, spawnSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { FIXTURES, OUT } from './helpers'

type Probe = { codec: string, channels: number, sampleRate: number, duration: string }

/** Codec, layout and duration (ms precision) of a file's first audio stream, per ffprobe. */
function probe(path: string): Probe {
  const json = execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'a:0',
    '-show_entries', 'stream=codec_name,channels,sample_rate:format=duration', '-of', 'json', path,
  ], { encoding: 'utf8' })
  const { streams: [s], format } = JSON.parse(json) as {
    streams: { codec_name: string, channels: number, sample_rate: string }[]
    format: { duration: string }
  }
  return { codec: s.codec_name, channels: s.channels, sampleRate: Number(s.sample_rate), duration: Number(format.duration).toFixed(3) }
}

/** MD5 of a file's encoded audio packets: equal iff the audio was copied bit-for-bit. */
const packetsMd5 = (path: string) => execFileSync('ffmpeg', [
  '-v', 'error', '-i', path, '-map', '0:a:0', '-c', 'copy', '-f', 'md5', '-',
], { encoding: 'utf8' }).trim()

/** Per-channel RMS level (dBFS, 1 decimal) of a file's decoded audio. */
function rms(path: string): number[] {
  const { stderr } = spawnSync('ffmpeg', [
    '-v', 'info', '-nostats', '-i', path, '-map', '0:a:0',
    '-af', 'astats=measure_overall=none:measure_perchannel=RMS_level', '-f', 'null', '-',
  ], { encoding: 'utf8' })
  return [...stderr.matchAll(/RMS level dB: (-?[\d.]+)/g)].map(m => Number(Number(m[1]).toFixed(1)))
}

type Opts = { format?: 'M4A' | 'WAV', speed?: number, trim?: [number, number] }

/** Load a clip, switch to Audio, and apply `opts` (trim in seconds). */
async function setup(page: Page, clip: string, opts: Opts = {}) {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(`${FIXTURES}/${clip}`)
  await page.getByRole('radio', { name: 'Audio', exact: true }).click()
  if (opts.format) await page.getByRole('radio', { name: opts.format, exact: true }).click()
  if (opts.speed) await page.getByRole('radiogroup', { name: 'Speed' }).getByRole('radio', { name: `${opts.speed}×` }).click()
  if (opts.trim) {
    for (const [t, key] of [[opts.trim[0], '['], [opts.trim[1], ']']] as const) {
      await page.evaluate(t => {
        const v = document.querySelector('video')!
        v.pause()
        v.currentTime = t
      }, t)
      await page.keyboard.press(key)
    }
  }
}

/** `setup`, extract, and save the download. */
async function extract(page: Page, name: string, clip: string, opts: Opts = {}) {
  await setup(page, clip, opts)
  const button = page.getByRole('button', { name: 'Extract audio' })
  await expect(button).toBeEnabled()
  const download = page.waitForEvent('download')
  await button.click()
  await page.getByRole('link', { name: 'Download', exact: true }).click()
  await mkdir(OUT, { recursive: true })
  const d = await download
  const path = `${OUT}/${name}-${d.suggestedFilename()}`
  await d.saveAs(path)
  return { path, filename: d.suggestedFilename(), meta: await page.locator('.result-meta').innerText() }
}

/** Per-channel frequency (Hz, rounded) of a file's decoded audio, from upward zero crossings, skipping 0.1s at either end. */
function frequencies(path: string): number[] {
  const { stdout } = spawnSync('ffmpeg', ['-v', 'error', '-i', path, '-map', '0:a:0', '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'], { maxBuffer: 2 ** 28 })
  const all = new Float32Array(stdout.buffer, stdout.byteOffset, stdout.byteLength / 4)
  return [0, 1].map(c => {
    const x = all.filter((_, i) => i % 2 === c)
    const crossings: number[] = []
    for (let i = 4800; i < x.length - 4800; i++) {
      if (x[i - 1] < 0 && x[i] >= 0) crossings.push(i - 1 + x[i - 1] / (x[i - 1] - x[i]))
    }
    return Math.round((crossings.length - 1) * 48000 / (crossings[crossings.length - 1] - crossings[0]))
  })
}

const SRC = `${FIXTURES}/h264-aac.mp4`

test('M4A copies AAC packets bit-for-bit', async ({ page }) => {
  const { path, filename } = await extract(page, 'copy', 'h264-aac.mp4')
  expect(filename).toBe('h264-aac.m4a')
  // Chrome's Web Share allowlist has `audio/x-m4a` but not `audio/mp4` (rejected as "Permission denied").
  expect(await page.evaluate(async () => (await (await fetch(document.querySelector('audio')!.src)).blob()).type)).toBe('audio/x-m4a')
  // Copies end on whole AAC frames (1024 samples): the source's edit list trims its last frame's encoder padding
  // (192000 samples), the copy keeps it (192512).
  expect(probe(path)).toEqual({ codec: 'aac', channels: 2, sampleRate: 48000, duration: '4.011' })
  expect(packetsMd5(path)).toBe(packetsMd5(SRC))
})

test('M4A of a trimmed range', async ({ page }) => {
  const { path } = await extract(page, 'trim', 'h264-aac.mp4', { trim: [1, 3] })
  // Starts exactly at 1s (pre-roll packets sit at negative timestamps, hidden by the edit list); ends on the first
  // frame boundary at or after 3s: 96384 samples.
  expect(probe(path)).toEqual({ codec: 'aac', channels: 2, sampleRate: 48000, duration: '2.008' })
})

test('WAV decodes to 16-bit PCM', async ({ page }) => {
  const { path, filename } = await extract(page, 'wav', 'h264-aac.mp4', { format: 'WAV' })
  expect(filename).toBe('h264-aac.wav')
  expect(probe(path)).toEqual({ codec: 'pcm_s16le', channels: 2, sampleRate: 48000, duration: '4.000' })
  // lavfi sines have amplitude 1/8: RMS 20·log10(1/8/√2) ≈ −21.1 dBFS, in both channels.
  expect(rms(path)).toEqual([-21.1, -21.1])
})

test('video without audio', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(`${FIXTURES}/h264-landscape.mp4`)
  await page.getByRole('radio', { name: 'Audio', exact: true }).click()
  await expect(page.locator('.plan')).toHaveText('No audio track')
  await expect(page.getByRole('button', { name: 'Extract audio' })).toBeDisabled()
})

test('plan: source, output and estimated size', async ({ page }) => {
  await setup(page, 'h264-aac.mp4')
  await expect(page.locator('.queue li .detail')).toHaveText(/^[\d.]+ KB · 0:04\.00 · 640×360$/)
  const plan = page.locator('.plan')
  await expect(plan).toHaveText('AAC · 129 kb/s · stereo · 48 kHz → copied as-is · 0:04.00 · ~63 KB')
  await page.getByRole('radiogroup', { name: 'Speed' }).getByRole('radio', { name: '2×' }).click()
  await expect(plan).toHaveText('AAC · 129 kb/s · stereo · 48 kHz → AAC 128 kb/s · 2× · 0:02.00 · ~31 KB')
  await page.getByRole('radio', { name: 'WAV', exact: true }).click()
  await expect(plan).toHaveText('AAC · 129 kb/s · stereo · 48 kHz → 16-bit PCM · 2× · 0:02.00 · ~375 KB')
})

test('WAV at 2×: half the duration, same pitch and level', async ({ page }) => {
  const { path, filename, meta } = await extract(page, 'wav2x', 'h264-aac.mp4', { format: 'WAV', speed: 2 })
  expect(filename).toBe('h264-aac-2x.wav')
  expect(meta.replace(/^[\d.]+ KB/, '<size>').replace(/in [\d.]+s$/, 'in <t>')).toBe('<size> · WAV · 2× · 0:02.00 · re-encoded · in <t>')
  expect(probe(path)).toEqual({ codec: 'pcm_s16le', channels: 2, sampleRate: 48000, duration: '2.000' })
  expect(rms(path)).toEqual([-21.1, -21.1])
  expect(frequencies(path)).toEqual([440, 660])
})

test('M4A at 1.5× re-encodes', async ({ page }) => {
  const { path, filename } = await extract(page, 'm4a1.5x', 'h264-aac.mp4', { speed: 1.5 })
  expect(filename).toBe('h264-aac-1.5x.m4a')
  // 128000 samples of audio, encoded as 128 AAC frames (131072 samples), less the encoder's 2112-sample priming
  // (trimmed by an edit list): 128960 samples, ending in 960 of padding.
  expect(probe(path)).toEqual({ codec: 'aac', channels: 2, sampleRate: 48000, duration: '2.687' })
  expect(frequencies(path)).toEqual([440, 660])
})

test('spectrogram in the trim bar shows the tones', async ({ page }) => {
  await setup(page, 'h264-aac.mp4')
  const canvas = page.locator('.tk-kf canvas.spectrogram')
  await expect(canvas).toHaveAttribute('width', '1024')
  // The two brightest bands mid-clip, as frequencies (bands are log-spaced, 50 Hz–16 kHz, 96 rows, top = high).
  const bands = await canvas.evaluate((c: HTMLCanvasElement) => new Promise<number[]>(resolve => {
    const read = () => {
      const { data, height } = c.getContext('2d')!.getImageData(c.width / 2, 0, 1, c.height)
      if (data[3] === 0) return requestAnimationFrame(read)
      const luma = Array.from({ length: height }, (_, y) => data[y * 4] + data[y * 4 + 1] + data[y * 4 + 2])
      const top = luma.map((l, y) => [l, y]).sort((a, b) => b[0] - a[0]).slice(0, 2).map(([, y]) => height - 1 - y)
      resolve(top.map(r => 50 * 320 ** ((r + 0.5) / height)).sort((a, b) => a - b))
    }
    read()
  }))
  // Band centers are within 3% of the tones (bands are ~6% wide).
  expect(bands.map((f, i) => Math.abs(f / [440, 660][i] - 1) < 0.03)).toEqual([true, true])
})

test('audio files: no GIF mode; trim and extract (AAC copied as-is, MP3 re-encoded to AAC)', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(['tones.m4a', 'tone.mp3'].map(f => `${FIXTURES}/${f}`))
  await expect(page.getByRole('radio', { name: 'Audio', exact: true })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByRole('radio', { name: 'GIF', exact: true })).toBeDisabled()
  await expect(page.locator('.stage')).toBeHidden()
  await expect(page.locator('.queue li .detail')).toHaveText([/^[\d.]+ KB · 0:05\.0\d$/, /^[\d.]+ KB · 0:03\.0\d$/])
  await expect(page.locator('.plan')).toHaveText('AAC · 129 kb/s · stereo · 48 kHz → copied as-is · 0:05.00 · ~78 KB')

  // Trim the M4A to [1, 3], and extract it.
  for (const [t, key] of [[1, '['], [3, ']']] as const) {
    await page.evaluate(t => {
      const v = document.querySelector('video')!
      v.pause()
      v.currentTime = t
    }, t)
    await page.keyboard.press(key)
  }
  await mkdir(OUT, { recursive: true })
  const m4a = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Make and download tones.m4a' }).click()
  const m4aPath = `${OUT}/file-tones.m4a`
  await (await m4a).saveAs(m4aPath)
  // As for a video's AAC: starts exactly at 1s, ends on the first AAC frame boundary at or after 3s.
  expect(probe(m4aPath)).toEqual({ codec: 'aac', channels: 2, sampleRate: 48000, duration: '2.008' })
  expect(frequencies(m4aPath)).toEqual([330, 550])

  // The MP3, whole.
  const mp3 = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Make and download tone.m4a' }).click()
  const mp3Path = `${OUT}/file-tone.m4a`
  await (await mp3).saveAs(mp3Path)
  // 3.040s, not 3.000s: the tone starts on the first sample (the MP3's encoder delay is trimmed), but the file runs 1779
  // samples (40 ms) past its end: the MP3's end padding and the AAC encoder's aren't trimmed.
  expect(probe(mp3Path)).toEqual({ codec: 'aac', channels: 1, sampleRate: 44100, duration: '3.040' })
  expect(frequencies(mp3Path)).toEqual([880, 880])
})

test('a long file\'s spectrogram: sketched first, then every column from the full pass', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(`${FIXTURES}/steps.m4a`)
  const canvas = page.locator('.tk-kf canvas.spectrogram[data-done]')
  await expect(canvas).toBeVisible()
  // Each column's brightest band (as a frequency, rounded to 440 or 2000 if within 3%), run-length encoded. The tone
  // switches at 10s of 24; columns whose 2048-sample (at 48 kHz) windows straddle that hold both tones.
  const runs = await canvas.evaluate((c: HTMLCanvasElement) => {
    const { data, width, height } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height)
    const runs: { f: number | string, from: number, to: number }[] = []
    for (let x = 0; x < width; x++) {
      let best = 0
      let row = 0
      for (let y = 0; y < height; y++) {
        const i = (y * width + x) * 4
        const l = data[i] + data[i + 1] + data[i + 2]
        if (l > best) [best, row] = [l, height - 1 - y]
      }
      const hz = 50 * 320 ** ((row + 0.5) / height)
      const f = [440, 2000].find(t => Math.abs(hz / t - 1) < 0.03) ?? Math.round(hz)
      const g = Math.abs((x + 0.5) / width * 24 - 10) < 1024 / 48000 ? 'either' : f
      const last = runs.at(-1)
      if (last && last.f === g) last.to = x
      else runs.push({ f: g, from: x, to: x })
    }
    return runs
  })
  expect(runs).toEqual([
    { f: 440, from: 0, to: 425 },
    { f: 'either', from: 426, to: 427 },
    { f: 2000, from: 428, to: 1023 },
  ])
})

test("spectrograms are kept per file: switching back shows the finished one, without computing it again", async ({ page }) => {
  let workers = 0
  page.on('worker', w => { if (w.url().includes('spectrogram')) workers++ })
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(['tones.m4a', 'tone.mp3'].map(f => `${FIXTURES}/${f}`))
  const done = page.locator('.tk-kf canvas.spectrogram[data-done]')
  await expect(done).toBeVisible()
  await page.getByRole('button', { name: /^tone\.mp3/ }).click()
  await expect(done).toBeVisible()
  await page.getByRole('button', { name: /^tones\.m4a/ }).click()
  await expect(done).toBeVisible()
  expect(workers).toBe(2)
})
