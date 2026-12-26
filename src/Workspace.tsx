import { useState } from 'react'
import {
  ArrowRight,
  ArrowRightLeft,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Download,
  FileArchive,
  ImagePlus,
  LoaderCircle,
  Lock,
  Maximize2,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Trash2,
  Unlock,
  X,
} from 'lucide-react'
import { bytes, formatList, formats, targetSize } from './formats'
import type { Format, Preview, Size, Options } from './types'
import { useUrl, type Converter, type Item } from './useConverter'
import { Dialog } from './Dialog'
import { BackgroundPicker, CutoutPreview } from './Cutout'

const notes: Partial<Record<Format, string>> = {
  jpg: 'Transparent areas will be white.',
  svg: 'Embeds a PNG in an SVG file. No vector tracing.',
  ico: 'Fits within 256 × 256 pixels.',
  gif: 'Up to 256 colors and on/off transparency.',
  heic: 'HEIC uses a fixed compression level.',
  png: 'All levels are lossless. Higher levels may save space.',
}

function Compare({ item, close }: { item: Item; close: () => void }) {
  const before = useUrl(item.input?.preview)
  const after = useUrl(item.output?.preview)
  function panel(label: string, info: Preview, size: number, url?: string) {
    return (
      <figure className="min-w-0 flex-1">
        <figcaption className="mb-2 flex flex-wrap justify-between gap-1 text-sm">
          <strong>
            {label} · {formats[info.format]}
          </strong>{' '}
          {bytes(size)}
        </figcaption>
        <div className="compare checker">{url && <img src={url} alt={label} />}</div>
        <p className="muted mt-2 text-center text-sm">
          {info.width} × {info.height} px
        </p>
      </figure>
    )
  }
  return (
    <Dialog title={item.file.name} close={close} wide>
      <div className="flex flex-col gap-5 sm:flex-row">
        {panel('Before', item.input!, item.file.size, before)}
        {item.output && panel('After', item.output, item.output.blob.size, after)}
      </div>
    </Dialog>
  )
}

function Row({ item, name, converter }: { item: Item; name: string; converter: Converter }) {
  const { file, input, output, status, progress = 0 } = item
  const [open, setOpen] = useState(false)
  const single = converter.items.length === 1
  const hero = single && converter.options.removeBackground
  const before = useUrl(input?.preview)
  const after = useUrl(output?.preview)
  const url = useUrl(!single ? output?.blob : undefined)
  const change = output ? Math.round((100 * (output.blob.size - file.size)) / file.size) : 0
  return (
    <li data-status={status} className="file-row">
      {hero && input && <CutoutPreview item={item} fill={converter.options.fill} />}
      <div className="flex gap-3 items-center">
        {hero && input ? null : input ? (
          <button
            type="button"
            className="thumb checker"
            aria-label={'Preview ' + file.name}
            onClick={() => setOpen(true)}
          >
            <img loading="lazy" src={after || before} alt="" />
            <span>
              <Maximize2 size={18} />
            </span>
          </button>
        ) : (
          <div className="thumb grid place-items-center">
            {item.error ? (
              <CircleAlert className="error-text" />
            ) : (
              <LoaderCircle className="animate-spin" />
            )}
          </div>
        )}
        <div className="flex-1 min-w-0">
          <h3 title={file.name} className="truncate">
            {file.name}
          </h3>
          <div className="flex flex-wrap items-center gap-x-1.5 muted text-xs mt-1">
            {input && (
              <span>
                {input.width} × {input.height} ·{' '}
              </span>
            )}
            {bytes(file.size)}
            {output && (
              <>
                <ArrowRight size={13} />
                <strong>{bytes(output.blob.size)}</strong>
                {change !== 0 && (
                  <span className={change < 0 ? 'positive' : ''}>
                    ({change > 0 ? '+' : ''}
                    {change}%)
                  </span>
                )}
              </>
            )}
          </div>
          {status === 'loading' && <p className="text-xs muted mt-1">Reading image…</p>}
          {status === 'converting' && item.stage && (
            <p className="muted text-xs mt-2" role="status">
              {item.stage}
            </p>
          )}
          {status === 'converting' && (
            <div className="flex items-center mt-2 gap-2 text-xs accent-text">
              <progress value={progress} max={100} aria-label={'Converting ' + file.name} />
              {progress ? progress + '%' : 'Queued'}
            </div>
          )}
        </div>
        <button
          className="icon-button"
          disabled={converter.busy}
          aria-label={'Remove ' + file.name}
          onClick={() => converter.remove(item.id)}
        >
          <X size={18} />
        </button>
      </div>
      {item.error && (
        <p role="alert" className="error-text mt-2 text-sm">
          {item.error}
        </p>
      )}
      {output?.warning && <p className="mt-2 muted text-sm">{output.warning}</p>}
      {output && (
        <div className="flex items-center justify-between gap-3 mt-3">
          <button className="text-button" onClick={() => setOpen(true)}>
            <ArrowRightLeft size={15} />
            Compare
          </button>
          {single ? (
            <span className="flex items-center gap-1.5 positive text-sm font-medium">
              <CircleCheck size={16} />
              {formats[output.format]} ready
            </span>
          ) : (
            <a href={url} download={name} className="small-button">
              <Download size={16} /> Download {formats[output.format]}
              <span className="sr-only"> {name}</span>
            </a>
          )}
        </div>
      )}
      {open && input && <Compare item={item} close={() => setOpen(false)} />}
    </li>
  )
}

function Settings({ converter: c }: { converter: Converter }) {
  const { options: o, configure } = c
  const source = c.items.find((i) => i.input)?.input
  const adjustable = ['jpg', 'webp', 'avif', 'gif'].includes(o.format)
  const resultUrl = useUrl(c.items.length === 1 ? c.done[0]?.output?.blob : undefined)
  function dimension(axis: keyof Size, value: number) {
    if (!source) return
    const other = axis === 'width' ? 'height' : 'width'
    const second =
      o.locked && value ? Math.max(1, Math.round((source[other] * value) / source[axis])) : o[other]
    configure({ [axis]: value, [other]: second, axis })
  }
  const invalid =
    o.resize && ![o.width, o.height].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 0xffffffff)
  const retry = c.items.filter((i) => i.status === 'error' && i.input).length
  const count = c.ready.length + retry
  const needsMask = o.removeBackground && c.items.some((i) => i.input && !i.mask)
  const action = needsMask
    ? count > 1
      ? 'Remove ' + count + ' backgrounds'
      : 'Remove background'
    : o.removeBackground
      ? 'Apply changes'
      : count > 1
        ? 'Convert ' + count + ' images'
        : 'Convert image'
  const more = c.items.some((i) => i.input?.format === 'gif' || i.input?.format === 'tiff')
  const actual = source && targetSize(source, o)
  const total = c.items.filter((i) => i.input).length
  const percent = Math.round(
    c.items.reduce((progress, i) => progress + (i.progress || 0), 0) / (total || 1),
  )
  return (
    <section className="panel options">
      <div className="panel-header">
        <h2>
          <SlidersHorizontal size={18} className="accent-text" />
          Settings
        </h2>
        <button className="text-button muted" onClick={c.reset} disabled={c.busy}>
          <RotateCcw size={14} />
          Reset
        </button>
      </div>
      <fieldset disabled={c.busy}>
        {o.removeBackground && <BackgroundPicker converter={c} />}
        <label className="field">
          Output format
          <span className="select-wrap">
            <select
              aria-label="Output format"
              value={o.format}
              onChange={(e) => configure({ format: e.target.value as Format })}
            >
              {formatList
                .filter((f) => !(o.removeBackground && !o.fill && f === 'jpg'))
                .map((f) => (
                  <option value={f} key={f}>
                    {formats[f]}
                  </option>
                ))}
            </select>
            <ChevronDown size={17} />
          </span>
        </label>
        {o.format === 'png' && (
          <label className="field">
            Compression
            <span className="select-wrap">
              <select
                aria-label="Compression"
                value={o.pngCompression}
                onChange={(e) =>
                  configure({ pngCompression: e.target.value as Options['pngCompression'] })
                }
              >
                <option value="fast">Fast</option>
                <option value="balanced">Balanced</option>
                <option value="high">High</option>
              </select>
              <ChevronDown size={17} />
            </span>
          </label>
        )}
        {adjustable && (
          <label className="field">
            <span className="flex items-center justify-between">
              {o.format === 'gif' ? 'Palette quality' : 'Quality'}
              <strong className="accent-text">{o.quality}%</strong>
            </span>
            <input
              type="range"
              min={1}
              max={100}
              value={o.quality}
              onChange={(e) => configure({ quality: Number(e.target.value) })}
            />
          </label>
        )}
        {notes[o.format] && !o.removeBackground && (
          <p className="text-xs muted -mt-1">{notes[o.format]}</p>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={o.resize}
            disabled={!source}
            onChange={(e) =>
              configure({
                resize: e.target.checked,
                width: source?.width,
                height: source?.height,
                axis: 'width',
              })
            }
          />
          Resize images
        </label>
        {o.resize && source && (
          <div>
            <div className="flex items-end gap-2">
              {(['width', 'height'] as const).map((axis) => (
                <label
                  key={axis}
                  className={'dimension flex-1 min-w-0 ' + (axis === 'height' ? 'order-last' : '')}
                >
                  {axis === 'width' ? 'Width' : 'Height'}
                  <input
                    type="number"
                    inputMode="numeric"
                    min="1"
                    value={o[axis] || ''}
                    onChange={(e) => dimension(axis, Number(e.target.value))}
                  />
                </label>
              ))}
              <button
                className="icon-button mb-1"
                aria-label="Lock aspect ratio"
                aria-pressed={o.locked}
                title={o.locked ? 'Unlock aspect ratio' : 'Lock aspect ratio'}
                onClick={() =>
                  configure({
                    locked: !o.locked,
                    ...(!o.locked ? targetSize(source, { ...o, locked: true, format: 'png' }) : {}),
                  })
                }
              >
                {o.locked ? <Lock className="accent-text" size={17} /> : <Unlock size={17} />}
              </button>
            </div>
            <p className={'mt-2 text-xs ' + (invalid ? 'error-text' : 'muted')}>
              {invalid
                ? 'Enter valid dimensions in whole pixels.'
                : o.locked && total > 1
                  ? 'Each image keeps its proportions at this ' + o.axis + '.'
                  : 'Output size ' + actual?.width + ' × ' + actual?.height + ' px'}
            </p>
          </div>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={o.strip}
            onChange={(e) => configure({ strip: e.target.checked })}
          />
          Remove EXIF metadata
        </label>
        {!o.strip && <p className="text-xs muted -mt-2">Keeps camera and GPS details where supported.</p>}
        {more && <p className="text-xs muted">Only the first frame or page is converted.</p>}
      </fieldset>
      <div className="flex flex-col gap-3 mt-5">
        {c.converting || count || c.loading || !c.done.length ? (
          <button
            className="primary"
            onClick={c.convert}
            disabled={c.busy || invalid || !count || c.loading}
          >
            {c.loading || c.converting ? (
              <LoaderCircle size={18} className="animate-spin" />
            ) : o.removeBackground ? (
              <Scissors size={18} />
            ) : (
              <ArrowRightLeft size={18} />
            )}
            {c.loading
              ? 'Reading images…'
              : c.converting
                ? (o.removeBackground ? 'Processing ' : 'Converting ') + percent + '%'
                : retry
                  ? 'Retry conversion'
                  : action}
          </button>
        ) : null}
        {c.items.length === 1 && c.done.length === 1 && (
          <a className="primary" href={resultUrl} download={c.names[0]}>
            <Download size={18} /> Download {formats[o.format]}
            <span className="sr-only"> {c.names[0]}</span>
          </a>
        )}
        {c.done.length > 1 && !c.loading && !c.converting && (
          <button className="primary" onClick={c.zip} disabled={c.busy}>
            <FileArchive size={18} />
            {c.zipping ? 'Preparing ZIP…' : 'Download ZIP (' + c.done.length + ')'}
          </button>
        )}
        {needsMask && !c.busy && (
          <p className="text-xs text-center muted">
            First use downloads about 59 MB. Processing stays on this device.
          </p>
        )}
        {c.zipError && (
          <p className="text-sm error-text" role="alert">
            {c.zipError}
          </p>
        )}
      </div>
    </section>
  )
}

export default function Workspace({
  converter: c,
  choose,
}: {
  converter: Converter
  choose: () => void
}) {
  return (
    <div className="workspace grid gap-5">
      <section className="panel min-w-0">
        <div className="panel-header">
          <h2>
            Images <span className="counter">{c.items.length}</span>
          </h2>
          <div className="flex items-center gap-4">
            <button className="text-button" disabled={c.busy} onClick={choose}>
              <ImagePlus size={16} />
              Add more
            </button>
            <button className="text-button muted" onClick={c.clear}>
              <Trash2 size={15} />
              Clear all
            </button>
          </div>
        </div>
        <ul
          className={
            'rows ' + (c.options.removeBackground && c.items.length === 1 ? 'single-cutout' : '')
          }
        >
          {c.items.map((i, index) => (
            <Row key={i.id} item={i} name={c.names[index]} converter={c} />
          ))}
        </ul>
        <p aria-live="polite" className="sr-only">
          {c.loading ? 'Reading images' : c.done.length + ' of ' + c.items.length + ' images converted'}
        </p>
      </section>
      <Settings converter={c} />
    </div>
  )
}
