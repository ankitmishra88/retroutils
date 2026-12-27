import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'

const fixture = {
  name: 'bottle.svg',
  mimeType: 'image/svg+xml',
  buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400">
    <defs>
      <linearGradient id="glass"><stop stop-color="#391578"/><stop offset=".24" stop-color="#b985fa"/>
      <stop offset=".72" stop-color="#7c34ce"/><stop offset="1" stop-color="#321371"/></linearGradient>
    </defs>
    <rect width="300" height="400" fill="#fffbec"/>
    <path fill="url(#glass)" d="M119 72h62v34q0 7 24 24t16 42v167q0 20-18 20H97q-18 0-18-20V172q-8-25 16-42t24-24Z"/>
    <rect x="115" y="45" width="70" height="35" rx="6" fill="#20142b"/>
    <rect x="81" y="192" width="138" height="99" fill="#e09ff8"/>
    <circle cx="150" cy="242" r="30" fill="#442875"/>
  </svg>`),
}
async function inspect(page: Page) {
  return page
    .locator('a[download]')
    .first()
    .evaluate(async (el) => {
      const image = new Image()
      image.src = (el as HTMLAnchorElement).href
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(image, 0, 0)
      return {
        size: [canvas.width, canvas.height],
        corner: [...ctx.getImageData(5, 5, 1, 1).data],
        center: [...ctx.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data],
      }
    })
}

test('cutouts use a local model only on demand and support recoloring without another inference', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(180000)
  const unexpected: string[] = []
  let loads = 0
  page.context().on('request', (r) => {
    const url = new URL(r.url())
    if (url.protocol === 'blob:' || url.protocol === 'data:') return
    if (url.origin !== new URL(baseURL!).origin || r.method() !== 'GET') unexpected.push(url.origin)
    if (url.pathname.endsWith('.onnx') && !url.search.includes('url')) loads++
  })
  await page.goto('./#converter')
  await page.locator('input[type=file]').setInputFiles(fixture)
  await expect(page.locator('[data-status=ready]')).toHaveCount(1)
  await page.getByRole('button', { name: 'Background remover', exact: true }).click()
  await expect(page.getByLabel('Output format', { exact: true })).toHaveValue('png')
  expect(loads).toBe(0)
  await page.getByRole('button', { name: 'Remove background', exact: true }).click()
  await expect(page.locator('[data-status=done]')).toHaveCount(1, { timeout: 120000 })
  const cutout = await inspect(page)
  expect(cutout.size).toEqual([300, 400])
  expect(cutout.corner[3]).toBe(0)
  expect(cutout.center[3]).toBeGreaterThan(240)
  await page.getByRole('button', { name: 'Original', exact: true }).click()
  await expect(page.getByRole('img', { name: 'Original' })).toBeVisible()
  await page.getByRole('button', { name: 'Result', exact: true }).click()
  await page.getByRole('button', { name: 'Sky blue' }).click()
  await page.getByLabel('Resize images').check()
  await page.getByLabel('Width', { exact: true }).fill('150')
  await page.getByRole('button', { name: 'Apply changes' }).click()
  await expect(page.getByRole('link', { name: 'Download PNG bottle-cutout.png' })).toBeVisible()
  const painted = await inspect(page)
  expect(painted.size).toEqual([150, 200])
  expect(painted.corner).toEqual([150, 217, 255, 255])
  await page.getByRole('button', { name: 'Converter', exact: true }).click()
  await expect(page.getByLabel('Output format', { exact: true })).toHaveValue('jpg')
  await expect(page.locator('[data-status=ready]')).toHaveCount(1)
  expect(loads).toBe(1)
  expect(unexpected).toEqual([])
})

test('fast mode supports a mobile batch and separate ZIP entries', async ({ page }) => {
  test.setTimeout(180000)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('./#background-remover')
  await page.locator('input[type=file]').setInputFiles([fixture, fixture])
  await page.getByLabel('Fast mode').check()
  await page.getByRole('button', { name: 'Remove 2 backgrounds' }).click()
  await expect(page.locator('[data-status=done]')).toHaveCount(2, { timeout: 120000 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: /Download ZIP/ }).click()
  const entries = unzipSync(await readFile(await (await pending).path()))
  expect(Object.keys(entries).sort()).toEqual(['bottle (2)-cutout.png', 'bottle-cutout.png'])
  expect((await inspect(page)).corner[3]).toBe(0)
  await page.getByRole('button', { name: 'Clear all' }).click()
  await expect(page.getByRole('heading', { name: 'Background Remover' })).toBeVisible()
})

test('model load errors allow recovery and do not block conversion', async ({ page }) => {
  await page.goto('./#background-remover')
  await page.context().route('**/*.onnx', (route) => route.abort())
  await page.locator('input[type=file]').setInputFiles(fixture)
  await page.getByRole('button', { name: 'Remove background', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Could not load')
  await page.getByRole('button', { name: 'Converter', exact: true }).click()
  await page.getByRole('button', { name: 'Convert image', exact: true }).click()
  await expect(page.locator('[data-status=done]')).toHaveCount(1)
})
