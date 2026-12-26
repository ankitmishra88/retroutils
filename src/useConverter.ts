import { useEffect, useRef, useState } from 'react'
import { cutoutOptions, defaultOptions, outputNames } from './formats'
import type { Format, Options, Output, Preview, Reply, Task } from './types'

export interface Item {
  id: number
  file: File
  status: 'loading' | 'error' | 'ready' | 'converting' | 'done'
  input?: Preview
  output?: Output
  error?: string
  progress?: number
  stage?: string
  mask?: Blob
}

let nextId = 0
export function useConverter() {
  const [items, setItems] = useState<Item[]>([])
  const [options, setOptions] = useState(() =>
    location.hash === '#background-remover' ? cutoutOptions : defaultOptions,
  )
  const defaults = options.removeBackground ? cutoutOptions : defaultOptions
  const [zipping, setZipping] = useState(false)
  const [zipError, setZipError] = useState('')
  const worker = useRef<Worker | null>(null)
  const names = outputNames(
    items.map((item) => item.file),
    options.format,
    options.removeBackground,
  )
  const converting = items.some((i) => i.status === 'converting')
  const busy = converting || zipping
  const current = items.find((i) => i.status === 'converting' || i.status === 'loading')
  const done = items.filter((i) => i.output)
  const ready = items.filter((i) => i.status === 'ready')

  // Reuse the worker and its codecs between operations. Process one file
  // at a time so batch peak memory is independent of the number of decodes.
  useEffect(() => {
    if (!current && !zipping) return
    let finished = false
    const update = (patch: Partial<Item>) =>
      setItems((list) => list.map((i) => (i.id === current?.id ? { ...i, ...patch } : i)))
    const receive = (reply: Reply) => {
      if (finished) return
      if (reply.kind === 'progress') {
        update({ progress: reply.percent, stage: reply.stage })
        return
      }
      finished = true
      switch (reply.kind) {
        case 'inspected':
          update({ input: reply.input, status: 'ready' })
          break
        case 'converted':
          update({ mask: reply.mask, output: reply.output, status: 'done', progress: 100 })
          break
        case 'zip': {
          const a = document.createElement('a')
          a.href = URL.createObjectURL(reply.blob)
          a.download = 'retroutils-images.zip'
          document.body.append(a)
          a.click()
          a.remove()
          setTimeout(() => URL.revokeObjectURL(a.href), 30000)
          setZipping(false)
          break
        }
        case 'error':
          if (zipping) {
            setZipping(false)
            setZipError('Could not create the ZIP. Try downloading the images individually.')
          } else update({ status: 'error', error: reply.message })
          break
      }
    }
    try {
      worker.current ??= new Worker(new URL('./conversion.worker.ts', import.meta.url), {
        type: 'module',
      })
      const thread = worker.current
      thread.onmessage = ({ data }: MessageEvent<Reply>) => receive(data)
      thread.onerror = () => {
        thread.terminate()
        worker.current = null
        receive({ kind: 'error', message: 'The image worker stopped. Reload or try a smaller image.' })
      }
      let task: Task
      if (zipping)
        task = {
          kind: 'zip',
          files: items.flatMap((item, index) =>
            item.output ? [{ blob: item.output.blob, name: names[index] }] : [],
          ),
        }
      else if (current?.input)
        task = {
          kind: 'convert',
          file: current.file,
          from: current.input.format,
          options,
          mask: current.mask,
        }
      else if (current) task = { kind: 'inspect', file: current.file }
      else return
      thread.postMessage(task)
    } catch {
      receive({ kind: 'error', message: 'Unable to start image processing. Please update your browser.' })
    }
    return () => {
      if (!finished) {
        worker.current?.terminate()
        worker.current = null
        finished = true
      }
    }
    // Settings are immutable while converting. Progress events should not restart the job.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, current?.status, zipping])

  useEffect(() => {
    if (!items.length) {
      worker.current?.terminate()
      worker.current = null
    }
  }, [items.length])
  useEffect(() => () => worker.current?.terminate(), [])

  function configure(next: Partial<Options>) {
    if (busy) return
    setZipError('')
    setOptions((prev) => ({ ...prev, ...next }))
    setItems((list) =>
      list.map((item) =>
        item.input
          ? {
              ...item,
              mask:
                next.fastMask !== undefined && next.fastMask !== options.fastMask ? undefined : item.mask,
              output: undefined,
              error: undefined,
              status: 'ready',
            }
          : item,
      ),
    )
  }
  function selectTool(removeBackground: boolean) {
    if (busy || options.removeBackground === removeBackground) return
    configure(removeBackground ? cutoutOptions : defaultOptions)
    history.replaceState(
      null,
      '',
      removeBackground ? '#background-remover' : location.pathname + location.search,
    )
  }
  function add(files: File[], format?: Format) {
    if (busy || !files.length) return
    if (format) configure({ format })
    const added = files.map((file) => ({ id: ++nextId, file, status: 'loading' as const }))
    setItems((list) => [...list, ...added])
  }
  function convert() {
    if (busy || current) return
    setItems((list) =>
      list.map((i) =>
        i.status === 'ready' || (i.input && i.status === 'error')
          ? { ...i, status: 'converting', stage: undefined, progress: 0, error: undefined }
          : i,
      ),
    )
  }
  function clear() {
    setItems([])
    setOptions(defaults)
    setZipping(false)
    setZipError('')
  }
  function remove(id: number) {
    if (items.length === 1) clear()
    else setItems((list) => list.filter((i) => i.id !== id))
  }
  return {
    items,
    options,
    busy,
    converting,
    loading: current?.status === 'loading',
    done,
    ready,
    names,
    selectTool,
    reset: () => configure(defaults),
    configure,
    add,
    convert,
    remove,
    clear,
    zipping,
    zipError,
    zip: () => {
      setZipError('')
      setZipping(true)
    },
  }
}

export type Converter = ReturnType<typeof useConverter>

export function useUrl(blob?: Blob) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob) {
      setUrl(undefined)
      return
    }
    const link = URL.createObjectURL(blob)
    setUrl(link)
    return () => URL.revokeObjectURL(link)
  }, [blob])
  return url
}
