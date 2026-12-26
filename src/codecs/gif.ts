import { GIFEncoder, applyPalette, quantize } from 'gifenc'

export function encodeGif({ data, width, height }: ImageData, quality: number): Blob {
  if (width > 65535 || height > 65535) throw new Error('GIF dimensions cannot exceed 65,535 pixels.')
  // Reserve an explicit transparent index. Quantizing alpha along with RGB
  // can merge a rare transparent pixel into the closest opaque color.
  let transparent = false
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 128) {
      transparent = true
      break
    }
  }
  const colors = Math.round(4 + quality * 252)
  const palette = quantize(data, transparent ? colors - 1 : colors, { format: 'rgb444' })
  const indices = applyPalette(data, palette)
  const transparentIndex = transparent ? palette.length : 0
  if (transparent) {
    palette.push([0, 0, 0])
    for (let i = 0; i < indices.length; i++) {
      if (data[i * 4 + 3] < 128) indices[i] = transparentIndex
    }
  }
  const gif = GIFEncoder()
  gif.writeFrame(indices, width, height, { palette, transparent, transparentIndex, repeat: -1 })
  gif.finish()
  return new Blob([gif.bytesView()], { type: 'image/gif' })
}
