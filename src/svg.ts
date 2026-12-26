import { Resvg, initWasm } from '@resvg/resvg-wasm'
import wasm from '@resvg/resvg-wasm/index_bg.wasm?url'
import inter from '@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf?url'
import type { Options } from './types'
import { targetSize } from './formats'

let ready: Promise<void> | undefined
let font: Promise<Uint8Array> | undefined

// Render untrusted XML in WASM. No DOM, scripts, or external asset resolution.
export async function readSvg(file: Blob, options?: Options) {
  await (ready ??= initWasm(wasm))
  const text = await file.text()
  const fontBuffers = /<text[\s>]/.test(text)
    ? [
        await (font ??= fetch(inter)
          .then((r) => r.arrayBuffer())
          .then((b) => new Uint8Array(b))),
      ]
    : []
  const config = { font: { fontBuffers, defaultFontFamily: 'Inter', sansSerifFamily: 'Inter' } }
  let svg
  try {
    svg = new Resvg(text, config)
    const source = { width: svg.width, height: svg.height }
    const size = options ? targetSize(source, options) : source
    // Render at the requested resolution to keep scaled vector edges sharp.
    const scale = options
      ? Math.max(size.width / source.width, size.height / source.height)
      : Math.min(1, 960 / Math.max(source.width, source.height))
    if (scale !== 1) {
      const scaled = new Resvg(text, { ...config, fitTo: { mode: 'zoom', value: scale } })
      svg.free()
      svg = scaled
    }
    const raster = svg.render()
    try {
      // resvg's raw pixels are premultiplied. Decode its PNG to retain alpha correctly.
      return {
        source,
        image: await createImageBitmap(new Blob([new Uint8Array(raster.asPng())], { type: 'image/png' })),
      }
    } finally {
      raster.free()
    }
  } catch {
    throw new Error('Could not render this SVG. Try a self-contained SVG with valid dimensions.')
  } finally {
    svg?.free()
  }
}
