import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import model from './assets/isnet-q8.onnx?url'

// The conversion worker already isolates expensive work. No nested workers,
// cross-origin isolation headers, CDN requests or GPU APIs are required.
env.wasm.numThreads = 1
env.wasm.proxy = false
env.wasm.wasmPaths = { wasm: new URL(wasm, self.location.href).href }

type Report = (percent: number, stage: string) => void
// The bundled, versioned weights have a fixed size. HTTP Content-Length may reflect compression.
const modelBytes = 44_436_071
let session: InferenceSession | undefined

async function loadSession(report: Report) {
  if (session) return session
  const loading = 'Loading background remover…'
  report(14, loading)
  try {
    const response = await fetch(model)
    if (!response.ok || !response.body) throw new Error()
    const reader = response.body.getReader()
    const bytes = new Uint8Array(modelBytes)
    let offset = 0
    let last = 14
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes.set(value, offset)
      offset += value.byteLength
      const progress = 14 + Math.floor((24 * offset) / bytes.length)
      if (progress > last) {
        report(progress, loading)
        last = progress
      }
    }
    if (offset !== bytes.length) throw new Error()
    report(39, 'Preparing model…')
    session = await InferenceSession.create(bytes, { executionProviders: ['wasm'] })
    return session
  } catch {
    throw new Error(
      'Could not load the background remover. Check your connection and retry in a current browser.',
    )
  }
}

function inputTensor(canvas: OffscreenCanvas, side: number) {
  const plane = side * side
  // IS-Net expects planar RGB centered on 128. Composite existing alpha
  // on neutral gray only for inference, then intersect with the source alpha.
  const input = new OffscreenCanvas(side, side)
  const ctx = input.getContext('2d')!
  ctx.fillStyle = '#808080'
  ctx.fillRect(0, 0, side, side)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(canvas, 0, 0, side, side)
  const pixels = ctx.getImageData(0, 0, side, side).data
  const rgb = new Float32Array(3 * plane)
  for (let i = 0; i < plane; i++) {
    rgb[i] = (pixels[i * 4] - 128) / 256
    rgb[plane + i] = (pixels[i * 4 + 1] - 128) / 256
    rgb[2 * plane + i] = (pixels[i * 4 + 2] - 128) / 256
  }
  input.width = 0
  return new Tensor('float32', rgb, [1, 3, side, side])
}

async function alphaMask(output: Tensor, side: number) {
  const plane = side * side
  const scores = output.data
  if (!(scores instanceof Float32Array) || scores.length !== plane)
    throw new Error('Invalid subject mask.')
  const image = new ImageData(side, side)
  let subject = 0,
    background = 0
  for (let i = 0; i < plane; i++) {
    const score = scores[i]
    if (score > 0.5) subject++
    if (score < 0.1) background++
    // Clip low-level prediction noise while preserving soft edges and hair.
    image.data[i * 4 + 3] = (255 * (score - 0.025)) / 0.95
  }
  if (!subject || !background)
    throw new Error('No distinct subject found. Try a photo with a clearer foreground.')
  const mask = new OffscreenCanvas(side, side)
  mask.getContext('2d')!.putImageData(image, 0, 0)
  return mask.convertToBlob({ type: 'image/png' })
}

export async function segment(canvas: OffscreenCanvas, fast: boolean, report: Report) {
  const side = fast ? 640 : 1024
  const net = await loadSession(report)
  report(46, 'Finding the subject…')
  const input = inputTensor(canvas, side)
  try {
    const result = await net.run({ [net.inputNames[0]]: input }, [net.outputNames[0]])
    try {
      report(68, 'Refining edges…')
      return await alphaMask(result[net.outputNames[0]], side)
    } finally {
      for (const tensor of Object.values(result)) tensor.dispose()
    }
  } finally {
    input.dispose()
  }
}

export async function composite(canvas: OffscreenCanvas, mask: Blob, fill: string | null) {
  const bitmap = await createImageBitmap(mask)
  const ctx = canvas.getContext('2d')!
  ctx.save()
  try {
    ctx.globalCompositeOperation = 'destination-in'
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    if (fill) {
      ctx.globalCompositeOperation = 'destination-over'
      ctx.fillStyle = fill
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
  } finally {
    ctx.restore()
    bitmap.close()
  }
}
