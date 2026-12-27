import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'
import { decode as decodeHeic } from 'heifer-js'
import UTIF from 'utif2'
import type { Format } from '../src/types'

const signatures: Record<Format, RegExp> = {
  heic: /^....ftyp(heic|heix|mif1)/s,
  jpg: /^\xff\xd8\xff/,
  png: /^\x89PNG\r\n\x1a\n/,
  webp: /^RIFF....WEBP/s,
  avif: /^....ftypavif/s,
  bmp: /^BM/,
  gif: /^GIF8[79]a/,
  tiff: /^(II\x2a\0|MM\0\x2a)/,
  ico: /^\0\0\x01\0/,
  svg: /^<svg /,
}
const formats = Object.keys(signatures) as Format[]
const fixture = (file: string) => resolve('tests/fixtures', file)

async function download(page: Page, control: Locator) {
  const [file] = await Promise.all([page.waitForEvent('download'), control.click()])
  return readFile(await file.path())
}

async function convert(page: Page, format: Format, count = 1) {
  await page.getByLabel('Output format', { exact: true }).selectOption(format)
  await expect(page.locator('[data-status="ready"]')).toHaveCount(count)
  await page.getByRole('button', { name: /^Convert (image|\d+ images)$/i }).click()
  await expect(page.locator('[data-status="done"]')).toHaveCount(count, { timeout: 60_000 })
}

async function readPixels(page: Page, format: Format, bytes: Uint8Array) {
  const input = new Uint8Array(bytes)
  if (format === 'heic') return decodeHeic(input)
  if (format === 'tiff') {
    const [frame] = UTIF.decode(input.buffer)
    UTIF.decodeImage(input.buffer, frame)
    return { width: frame.width, height: frame.height, data: UTIF.toRGBA8(frame) }
  }
  const type = format === 'svg' ? 'image/svg+xml' : 'image/' + format
  return page.evaluate(
    async ({ type, input }) => {
      const image = new Image()
      image.src = URL.createObjectURL(new Blob([new Uint8Array(input)], { type }))
      await image.decode()
      URL.revokeObjectURL(image.src)
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(image, 0, 0)
      const { width, height, data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      return { width, height, data: Array.from(data) }
    },
    { type, input: Array.from(input) },
  )
}

test.beforeEach(async ({ page }) => {
  await page.goto('./#converter')
})

test('all format pairs yield decodable images, correct colors and ZIP entries', async ({
  page,
  baseURL,
}) => {
  const unexpected: string[] = []
  page.context().on('request', (request) => {
    const url = new URL(request.url())
    if (url.protocol === 'blob:' || url.protocol === 'data:') return
    if (request.method() !== 'GET' || url.origin !== new URL(baseURL!).origin) {
      unexpected.push(request.method() + ' ' + url)
    }
  })
  // Independent 64×64 fixtures: red left half, blue upper right and a
  // transparent lower right (white in the opaque JPEG and 24-bit BMP).
  const paths = formats.map((from) => fixture(`from-${from}.${from}`))
  await page.locator('input[type=file]').setInputFiles(paths)
  for (const to of formats) {
    await test.step(`Convert all inputs to ${to}`, async () => {
      await convert(page, to, paths.length)
      const zip = await download(page, page.getByRole('button', { name: /^Download ZIP/i }))
      const entries = unzipSync(zip)
      expect(Object.keys(entries)).toHaveLength(paths.length)
      for (const from of formats) {
        const name = `from-${from}.${to}`
        const bytes = entries[name]
        expect(bytes, name).toBeDefined()
        expect(Buffer.from(bytes.subarray(0, 16)).toString('latin1'), name).toMatch(signatures[to])
        const { width, height, data } = await readPixels(page, to, bytes)
        expect([width, height], name).toEqual([64, 64])
        expect(data[4 * (48 * width + 16)], name + ' red').toBeGreaterThan(170)
        expect(data[4 * (16 * width + 48) + 2], name + ' blue').toBeGreaterThan(170)
        const opaque = from === 'jpg' || from === 'bmp' || to === 'jpg'
        expect(data[4 * (48 * width + 48) + 3], name + ' alpha').toBe(opaque ? 255 : 0)
      }
    })
  }
  expect(unexpected).toEqual([])
})

test('applies EXIF orientation once, resizes proportionally and allows metadata opt-in', async ({
  page,
}) => {
  await page.locator('input[type=file]').setInputFiles(fixture('rotated.jpg'))
  await expect(page.locator('[data-status="ready"]')).toHaveCount(1)
  await page.getByLabel('Resize images').check()
  await page.getByLabel('Width', { exact: true }).fill('32')
  await expect(page.getByLabel('Height', { exact: true })).toHaveValue('64')
  const removeExif = page.getByLabel('Remove EXIF metadata')
  await expect(removeExif).toBeChecked()
  for (const strip of [true, false]) {
    await removeExif.setChecked(strip)
    await convert(page, 'jpg')
    const jpg = await download(page, page.getByRole('link', { name: 'Download JPG rotated.jpg' }))
    expect(jpg.includes('Test Camera')).toBe(!strip)
    const { width, height, data } = await readPixels(page, 'jpg', jpg)
    expect([width, height]).toEqual([32, 64])
    expect(data[4 * (16 * width + 8)]).toBeGreaterThan(170) // Top left is red after 90° clockwise.
    expect(data[4 * (48 * width + 24) + 2]).toBeGreaterThan(170)
  }
})

test('phone layout handles corrupt data, partial success and clear', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  expect(await overflow()).toBe(false)
  await page.locator('input[type=file]').setInputFiles([
    { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('corrupt data') },
    { name: 'valid.png', mimeType: 'image/png', buffer: await readFile(fixture('from-png.png')) },
  ])
  await expect(page.locator('[data-status="error"]')).toHaveCount(1)
  await convert(page, 'webp')
  expect(await overflow()).toBe(false)
  const result = await download(page, page.getByRole('link', { name: 'Download WebP valid.webp' }))
  expect(result.toString('latin1', 0, 12)).toMatch(signatures.webp)
  await page.getByRole('button', { name: 'Clear all' }).click()
  await expect(page.locator('[data-status]')).toHaveCount(0)
})

test('dark mode persists and HEIC quick presets open a working comparison', async ({ page }) => {
  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Switch to light mode' })).toBeVisible()
  await page.getByRole('button', { name: 'View all' }).click()
  const [picker] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'HEIC to PNG' }).click(),
  ])
  await picker.setFiles(fixture('from-heic.heic'))
  await expect(page.getByLabel('Output format', { exact: true })).toHaveValue('png')
  await page.getByRole('button', { name: 'Convert image', exact: true }).click()
  await page.getByRole('button', { name: 'Compare' }).click()
  const dialog = page.getByRole('dialog')
  for (const name of ['Before', 'After']) {
    const preview = dialog.getByRole('img', { name })
    await expect(preview).toBeVisible()
    await expect(preview).toHaveJSProperty('naturalWidth', 64)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await expect(page.getByLabel('Output format', { exact: true })).toHaveValue('jpg')
  await expect(page.locator('[data-status="ready"]')).toHaveCount(1)
})

test('dropped files with matching basenames retain separate ZIP entries and adjustable quality', async ({
  page,
}) => {
  const jpg = await readFile(fixture('from-jpg.jpg'))
  const png = await readFile(fixture('from-png.png'))
  await page.getByRole('button', { name: 'Choose images' }).hover()
  await page.evaluate(
    ([jpeg, png]) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([new Uint8Array(jpeg)], 'image.jpeg', { type: 'image/jpeg' }))
      transfer.items.add(new File([new Uint8Array(png)], 'image.png', { type: 'image/png' }))
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, cancelable: true }))
    },
    [Array.from(jpg), Array.from(png)],
  )
  const quality = page.getByRole('slider')
  const sizes = []
  for (const key of ['Home', 'End']) {
    await quality.press(key)
    await convert(page, 'jpg', 2)
    const zip = unzipSync(await download(page, page.getByRole('button', { name: /^Download ZIP/i })))
    expect(Object.keys(zip).sort()).toEqual(['image (2).jpg', 'image.jpg'])
    sizes.push(zip['image.jpg'].length)
  }
  expect(sizes[1]).toBeGreaterThan(sizes[0])
})

// Public iPhone 15 Pro / iOS 18 regression fixture from libheif issue #1190.
// Keep third-party photos outside the repository. HEIC_SIZE is the upright size.
test('real iPhone HEIC converts to full-resolution JPG, PNG and WebP', async ({ page }) => {
  test.skip(!process.env.HEIC_FIXTURE, 'Set HEIC_FIXTURE to the local path of IMG_1159.HEIC')
  test.setTimeout(240_000)
  await page.locator('input[type=file]').setInputFiles(resolve(process.env.HEIC_FIXTURE!))
  for (const format of ['jpg', 'png', 'webp'] as const) {
    await convert(page, format)
    const link = page.locator('a[download]').first()
    const dimensions = await link.evaluate(async (element) => {
      const image = new Image()
      image.src = (element as HTMLAnchorElement).href
      await image.decode()
      return image.naturalWidth + 'x' + image.naturalHeight
    })
    expect(dimensions).toBe(process.env.HEIC_SIZE ?? '3024x4032')
    const bytes = await download(page, link)
    expect(bytes.toString('latin1', 0, 16)).toMatch(signatures[format])
    expect(bytes.includes('iPhone')).toBe(false)
  }
})

test('pasted image respects unlocked dimensions at each lossless PNG setting', async ({ page }) => {
  await expect(page.getByRole('button', { name: 'Choose images' })).toBeVisible()
  const png = await readFile(fixture('from-png.png'))
  await page.evaluate((bytes) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(bytes)], 'paste.png', { type: 'image/png' }))
    const paste = new Event('paste', { cancelable: true })
    Object.defineProperty(paste, 'clipboardData', { value: data })
    window.dispatchEvent(paste)
  }, Array.from(png))
  await expect(page.locator('[data-status=ready]')).toHaveCount(1)
  await page.getByLabel('Output format', { exact: true }).selectOption('png')
  await page.getByLabel('Resize images').check()
  await page.getByLabel('Lock aspect ratio').click()
  await page.getByLabel('Width', { exact: true }).fill('120')
  await page.getByLabel('Height', { exact: true }).fill('40')
  let reference
  for (const level of ['fast', 'balanced', 'high']) {
    await page.getByLabel('Compression', { exact: true }).selectOption(level)
    await convert(page, 'png')
    const output = await download(page, page.getByRole('link', { name: 'Download PNG paste.png' }))
    const image = await readPixels(page, 'png', output)
    expect([image.width, image.height]).toEqual([120, 40])
    if (reference) expect(image.data).toEqual(reference)
    reference = image.data
  }
})

test('SVG text renders locally and remote references stay inert', async ({ page }) => {
  const remoteRequests: string[] = []
  await page.context().route('https://resources.invalid/**', (route) => {
    remoteRequests.push(route.request().url())
    return route.abort()
  })
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="190" height="64"><image href="https://resources.invalid/remote.png" width="190" height="64"/><text x="20" y="40" font-size="32">Hello</text></svg>'
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'words.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) })
  await convert(page, 'png')
  const png = await download(page, page.getByRole('link', { name: 'Download PNG words.png' }))
  const image = await readPixels(page, 'png', png)
  expect(Array.from(image.data).filter((v, i) => i % 4 === 3 && v > 0).length).toBeGreaterThan(200)
  expect(remoteRequests).toEqual([])
})
