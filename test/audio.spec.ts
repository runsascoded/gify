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

/** Load a clip, switch to Audio, optionally trim (seconds) and pick a format, extract, and save the download. */
async function extract(page: Page, name: string, clip: string, opts: { format?: 'M4A' | 'WAV', trim?: [number, number] } = {}) {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(`${FIXTURES}/${clip}`)
  await page.getByRole('radio', { name: 'Audio', exact: true }).click()
  if (opts.format) await page.getByRole('radio', { name: opts.format, exact: true }).click()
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
  const button = page.getByRole('button', { name: 'Extract audio' })
  await expect(button).toBeEnabled()
  const download = page.waitForEvent('download')
  await button.click()
  await page.getByRole('link', { name: 'Download' }).click()
  await mkdir(OUT, { recursive: true })
  const d = await download
  const path = `${OUT}/${name}-${d.suggestedFilename()}`
  await d.saveAs(path)
  return { path, filename: d.suggestedFilename(), meta: await page.locator('.result-meta').innerText() }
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
  await expect(page.locator('.plan')).toHaveText('This video has no audio track')
  await expect(page.getByRole('button', { name: 'Extract audio' })).toBeDisabled()
})
