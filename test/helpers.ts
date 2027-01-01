import { mkdir, readFile } from 'node:fs/promises'
import { expect, type Page } from '@playwright/test'
import { parseGif, type Gif } from './gif'

export const FIXTURES = 'tmp/fixtures'
export const OUT = 'tmp/out'

/** Load a clip, click the given `[field label, option]` settings, make the GIF, and parse the download. */
export async function makeGif(page: Page, name: string, clip: string, clicks: [string, string][] = []): Promise<Gif> {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(`${FIXTURES}/${clip}`)
  const make = page.getByRole('button', { name: 'Make GIF' })
  await expect(make).toBeVisible()
  for (const [field, option] of clicks) {
    const row = page.locator('.field', { has: page.locator('.field-label', { hasText: new RegExp(`^${field}$`) }) })
    await row.getByRole('radio', { name: option, exact: true }).click()
  }
  const download = page.waitForEvent('download')
  await make.click()
  await page.getByRole('link', { name: 'Download', exact: true }).click()
  await mkdir(OUT, { recursive: true })
  const path = `${OUT}/${name}.gif`
  await (await download).saveAs(path)
  return parseGif(new Uint8Array(await readFile(path)))
}
