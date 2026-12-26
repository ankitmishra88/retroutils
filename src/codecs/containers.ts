export function encodeBitmap({ data, width, height }: ImageData): Blob {
  // BITMAPV5HEADER with BGRA bit masks preserves unassociated alpha.
  const offset = 14 + 124
  const header = new DataView(new ArrayBuffer(offset))
  header.setUint16(0, 0x4d42, true)
  header.setUint32(2, offset + data.length, true)
  header.setUint32(10, offset, true)
  header.setUint32(14, 124, true)
  header.setInt32(18, width, true)
  header.setInt32(22, -height, true) // top-down rows
  header.setUint16(26, 1, true)
  header.setUint16(28, 32, true)
  header.setUint32(30, 3, true) // BI_BITFIELDS
  header.setUint32(34, data.length, true)
  header.setUint32(54, 0x00ff0000, true)
  header.setUint32(58, 0x0000ff00, true)
  header.setUint32(62, 0x000000ff, true)
  header.setUint32(66, 0xff000000, true)
  header.setUint32(70, 0x73524742, true) // LCS_sRGB
  header.setUint32(122, 4, true) // perceptual rendering intent
  for (let i = 0; i < data.length; i += 4) {
    const red = data[i]
    data[i] = data[i + 2]
    data[i + 2] = red
  }
  return new Blob([header, data], { type: 'image/bmp' })
}

export async function encodeIcon(canvas: OffscreenCanvas): Promise<Blob> {
  const { width, height } = canvas
  if (Math.max(width, height) > 256) throw new Error('ICO dimensions cannot exceed 256 pixels.')
  const png = await canvas.convertToBlob({ type: 'image/png' })
  const header = new DataView(new ArrayBuffer(22))
  header.setUint16(2, 1, true) // icon
  header.setUint16(4, 1, true) // one image
  header.setUint8(6, width % 256)
  header.setUint8(7, height % 256)
  header.setUint16(10, 1, true)
  header.setUint16(12, 32, true)
  header.setUint32(14, png.size, true)
  header.setUint32(18, header.byteLength, true)
  return new Blob([header, png], { type: 'image/x-icon' })
}

export async function decodeIcon(file: Blob): Promise<ImageBitmap> {
  // Prefer the highest-resolution entry. Some browsers select a 16px
  // favicon when given a directory containing several sizes.
  const header = new DataView(await file.slice(0, 6).arrayBuffer())
  const count = header.getUint16(4, true)
  if (!count || header.getUint32(0, true) !== 0x10000) throw new Error('Invalid icon header.')
  const entries = new DataView(await file.slice(6, 6 + count * 16).arrayBuffer())
  let largest = 0
  let area = 0
  for (let i = 0; i < count * 16; i += 16) {
    const size = (entries.getUint8(i) || 256) * (entries.getUint8(i + 1) || 256)
    if (size > area) {
      largest = i
      area = size
    }
  }

  const offset = entries.getUint32(largest + 12, true)
  const size = entries.getUint32(largest + 8, true)
  const frame = file.slice(offset, offset + size)
  const signature = new DataView(await frame.slice(0, 4).arrayBuffer())
  if (signature.getUint32(0) === 0x89504e47) {
    return createImageBitmap(frame.slice(0, frame.size, 'image/png'))
  }
  // Legacy icons store a DIB and an AND mask. Let the browser combine them.
  header.setUint16(4, 1, true)
  entries.setUint32(largest + 12, 22, true)
  const entry = entries.buffer.slice(largest, largest + 16)
  return createImageBitmap(new Blob([header, entry, frame], { type: 'image/x-icon' }))
}

export async function encodeSvg(canvas: OffscreenCanvas): Promise<Blob> {
  const { width, height } = canvas
  const png = await canvas.convertToBlob({ type: 'image/png' })
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(png)
  })
  // A self-contained SVG image. No external resources or original XML are embedded.
  return new Blob(
    [
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
      `<image width="${width}" height="${height}" xlink:href="${dataUrl}"/></svg>`,
    ],
    { type: 'image/svg+xml' },
  )
}
