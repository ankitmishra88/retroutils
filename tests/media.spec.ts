import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import createCore from '@ffmpeg/core'

// Generate a short test pattern locally. No personal files or third-party recordings.
async function sample(audio = true) {
  const core = await createCore()
  const args = ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=720x480:rate=6:duration=1']
  if (audio) args.push('-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac')
  expect(await core.exec(...args, '-c:v', 'libx264', '-preset', 'ultrafast', 'clip.mp4')).toBe(0)
  return { name: 'My.test.mp4', mimeType: 'video/mp4', buffer: Buffer.from(core.FS.readFile('clip.mp4')) }
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const input = (page: Page) => page.getByLabel('Choose media file')

test('opens the right Studio link without contacting YouTube or preloading the encoder', async ({
  page,
}) => {
  await page.routeWebSocket(/^wss:\/\//, () => {})
  const requests: string[] = []
  page.on('request', (r) => requests.push(r.url()))
  await page.goto('./')
  await button(page, 'Video and audio').click()
  await expect(page).toHaveURL(/#youtube$/)
  const link = page.getByLabel('Your YouTube video link')
  const open = page.locator('.studio-open')
  await link.fill('https://youtube.com.example.org/watch?v=abcdefghijk')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(open).not.toHaveAttribute('href', /.+/)
  await link.fill('https://youtu.be/abcdefghijk?si=secret')
  await expect(open).toHaveAttribute('href', 'https://studio.youtube.com/video/abcdefghijk/edit')
  expect(requests.some((url) => /ffmpeg|youtube\.com|youtu\.be/.test(url))).toBe(false)
  await button(page, 'Clear link').click()
  await expect(open).toHaveAttribute('href', 'https://studio.youtube.com/')
  await button(page, 'How it works').click()
  await expect(page.getByRole('dialog')).toContainText('YouTube Studio')
  await page.keyboard.press('Escape')
  for (const width of [320, 375, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
  await button(page, 'Converter').click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Image')
})

test('converts a local MP4 to all eight downloads with real decodable streams', async ({ page }) => {
  const network: string[] = []
  page.on('request', (r) => {
    if (
      !r.url().startsWith('blob:') &&
      (r.method() !== 'GET' || new URL(r.url()).origin !== new URL(page.url()).origin)
    )
      network.push(r.url())
  })
  await page.goto('./#youtube')
  network.length = 0
  await input(page).setInputFiles(await sample())
  const core = await createCore()
  const outputs = {
    mp3: ['mp3'],
    m4a: ['aac'],
    wav: ['pcm_s16le'],
    flac: ['flac'],
    mp4: ['h264', 'aac'],
    webm: ['vp9', 'opus'],
    mov: ['h264', 'aac'],
    mkv: ['h264', 'aac'],
  }
  for (const [ext, codecs] of Object.entries(outputs)) {
    const format = ext.toUpperCase()
    if (ext === 'mp4') {
      await button(page, 'Video').click()
      await page.getByLabel('Resolution').selectOption('360')
      await page.getByLabel('Quality').selectOption('small')
    }
    await button(page, format).click()
    if (ext === 'mp3') await page.getByLabel('Audio bitrate').selectOption('128')
    await button(page, 'Convert to ' + format).click()
    const save = page.getByRole('link', { name: 'Download ' + format })
    await expect(save.or(page.getByRole('alert'))).toBeVisible()
    expect(await page.getByRole('alert').allTextContents()).toEqual([])
    const [download] = await Promise.all([page.waitForEvent('download'), save.click()])
    expect(download.suggestedFilename()).toBe('My.test.' + ext)
    const file = 'check.' + ext
    core.FS.writeFile(file, readFileSync(await download.path()))
    core.reset()
    expect(
      await core.ffprobe(
        '-v',
        'error',
        '-show_entries',
        'stream=codec_name,width,height,bit_rate:format=duration',
        '-of',
        'json',
        '-o',
        file + '.json',
        file,
      ),
    ).toBe(0)
    const { streams, format: meta } = JSON.parse(core.FS.readFile(file + '.json', { encoding: 'utf8' }))
    expect(streams.map((s: { codec_name: string }) => s.codec_name)).toEqual(codecs)
    expect(Number(meta.duration)).toBeGreaterThan(0.9)
    if (ext === 'mp3') expect(Number(streams[0].bit_rate)).toBe(128000)
    if (codecs.length === 2) expect([streams[0].width, streams[0].height]).toEqual([540, 360])
    core.reset()
    expect(await core.exec('-v', 'error', '-xerror', '-i', file, '-f', 'null', '-')).toBe(0)
  }
  expect(network).toEqual([])
  await button(page, 'Remove file').click()
  await expect(button(page, 'Convert to MKV')).toBeDisabled()
})

test('cancel, unreadable media, silent video and retry on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 750 })
  await page.goto('./#youtube')
  await input(page).setInputFiles({
    name: 'bad.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.from('invalid'),
  })
  await button(page, 'Convert to MP3').click()
  await expect(page.getByRole('alert')).toContainText('Could not read')
  await input(page).setInputFiles(await sample(false))
  let release!: () => void
  const hold = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/*.wasm*', async (r) => {
    await hold
    await r.continue()
  })
  await button(page, 'Convert to MP3').click()
  await button(page, 'Cancel').click()
  release()
  await expect(page.getByRole('alert')).toContainText('canceled')
  await button(page, 'Convert to MP3').click()
  await expect(page.getByRole('alert')).toContainText('no audio track')
  await button(page, 'Video').click()
  await button(page, 'Convert to MP4').click()
  await expect(page.getByRole('link', { name: 'Download MP4' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
