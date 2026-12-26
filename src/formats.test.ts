import { describe, expect, it } from 'vitest'
import { defaultOptions, detect, outputNames, targetSize } from './formats'

describe('resizing a batch', () => {
  const wide = { width: 4000, height: 3000 }
  const tall = { width: 3000, height: 4000 }
  const atWidth = { ...defaultOptions, resize: true, width: 600, height: 450 }
  it('keeps the correct ratio for each file', () => {
    expect(targetSize(wide, atWidth)).toEqual({ width: 600, height: 450 })
    expect(targetSize(tall, atWidth)).toEqual({ width: 600, height: 800 })
    expect(targetSize(tall, { ...atWidth, axis: 'height' })).toEqual({ width: 338, height: 450 })
  })
  it('supports independent axes and clamps an icon without distortion', () => {
    expect(targetSize(tall, { ...atWidth, locked: false })).toEqual({ width: 600, height: 450 })
    expect(targetSize(wide, { ...defaultOptions, format: 'ico' })).toEqual({ width: 256, height: 192 })
  })
})

it('detects HEIF and AVIF from content regardless of extension', async () => {
  expect(await detect(new Blob(['0000ftypmif1xxxxheic']))).toBe('heic')
  expect(await detect(new Blob(['0000ftypmif1xxxxavif']))).toBe('avif')
  await expect(detect(new Blob(['text'], { type: 'image/jpeg' }))).rejects.toThrow(/Unsupported/)
})
it('keeps names local to the archive and avoids overwrites', () => {
  const files = ['A.JPG', 'a.png', 'a (2).svg', '../nested.bmp'].map((name) => new File([], name))
  expect(outputNames(files, 'webp')).toEqual(['A.webp', 'a (2).webp', 'a (2) (2).webp', '.._nested.webp'])
})
