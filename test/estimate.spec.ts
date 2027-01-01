import { mkdir, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { FIXTURES, OUT } from './helpers'

type Case = { clip: string, clicks: [field: string, option: string][] }

const CASES: Case[] = [
  // Synthetic motion everywhere.
  { clip: `${FIXTURES}/h264-landscape.mp4`, clicks: [] },
  // Noise dominates: Lossy decides how much of each frame changes.
  { clip: `${FIXTURES}/noisy-static.mp4`, clicks: [] },
  { clip: `${FIXTURES}/noisy-static.mp4`, clicks: [['Lossy', 'Off']] },
  { clip: `${FIXTURES}/hevc-portrait.mov`, clicks: [['Play', '↔'], ['Colors', '64']] },
  { clip: `${FIXTURES}/h264-aac.mp4`, clicks: [['Size', 'Full'], ['FPS', '30'], ['Dither', 'Diffuse']] },
  // More clips to check (e.g. real footage), comma-separated, with default settings.
  ...(process.env.EST_CLIPS?.split(',') ?? []).flatMap(clip => [
    { clip, clicks: [] },
    { clip, clicks: [['Lossy', 'Off']] },
    { clip, clicks: [['Size', '320'], ['FPS', '10']] },
  ] as Case[]),
]

const UNITS: Record<string, number> = { B: 1, KB: 1024, MB: 1024 * 1024 }

/** The plan line's size estimate, in bytes, once it's settled. */
async function estimate(page: Page): Promise<number> {
  const size = page.locator('.plan .size')
  await expect(size).not.toHaveClass(/pending/, { timeout: 30_000 })
  const [, n, unit] = (await size.textContent())!.match(/^ · ~([\d.]+) (B|KB|MB)$/)!
  return Number(n) * UNITS[unit]
}

test('GIF size estimates are within 15% of the actual size', async ({ page }) => {
  test.setTimeout(CASES.length * 60_000)
  const rows: { clip: string, settings: string, estimate: number, actual: number, ratio: number }[] = []
  for (const [i, { clip, clicks }] of CASES.entries()) {
    // Fresh settings: they persist (in localStorage) across loads.
    await page.goto('/')
    await page.evaluate(() => localStorage.clear())
    await page.reload()
    await page.locator('input[type=file]').setInputFiles(clip)
    await expect(page.getByRole('button', { name: 'Make GIF' })).toBeVisible()
    for (const [field, option] of clicks) {
      const row = page.locator('.field', { has: page.locator('.field-label', { hasText: new RegExp(`^${field}$`) }) })
      await row.getByRole('radio', { name: option, exact: true }).click()
    }
    const est = await estimate(page)
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Make GIF' }).click()
    await page.getByRole('link', { name: 'Download', exact: true }).click()
    await mkdir(OUT, { recursive: true })
    const path = `${OUT}/estimate-${i}.gif`
    await (await download).saveAs(path)
    const actual = (await stat(path)).size
    rows.push({ clip: basename(clip), settings: clicks.map(c => c.join(' ')).join(', ') || 'defaults', estimate: est, actual, ratio: Math.round(est / actual * 100) / 100 })
  }
  console.table(rows)
  for (const { ratio } of rows) {
    expect(ratio).toBeGreaterThanOrEqual(0.85)
    expect(ratio).toBeLessThanOrEqual(1.15)
  }
})
