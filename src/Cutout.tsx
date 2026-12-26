import { useState } from 'react'
import { Check, Pipette } from 'lucide-react'
import { useUrl, type Item, type Converter } from './useConverter'

const choices = [
  ['Transparent', null],
  ['White', '#ffffff'],
  ['Black', '#111111'],
  ['Lavender', '#c8b7ff'],
  ['Sky blue', '#96d9ff'],
] as const

export function BackgroundPicker({ converter: c }: { converter: Converter }) {
  const { fill, format, fastMask } = c.options
  const custom = fill !== null && !choices.some(([, color]) => color === fill)
  function choose(color: string | null) {
    if (fill === color) return
    c.configure({ fill: color, format: !color && format === 'jpg' ? 'png' : format })
  }
  return (
    <div>
      <div className="field flex-row! justify-between items-center mb-3">
        Background
        <span className="muted text-xs">
          {choices.find(([, color]) => color === fill)?.[0] ?? fill?.toUpperCase()}
        </span>
      </div>
      <div role="group" aria-label="Background color" className="swatches">
        {choices.map(([name, color]) => (
          <button
            type="button"
            key={name}
            title={name}
            aria-label={name}
            aria-pressed={fill === color}
            onClick={() => choose(color)}
            className={'swatch ' + (!color ? 'checker' : '')}
            style={{ backgroundColor: color ?? undefined }}
          >
            {fill === color && (
              <Check
                size={17}
                color={color === '#111111' || color === null ? 'currentColor' : '#282345'}
                strokeWidth={3}
              />
            )}
          </button>
        ))}
        <label className={'swatch custom-color ' + (custom ? 'selected' : '')} title="Custom color">
          <Pipette size={16} />
          <input
            type="color"
            aria-label="Custom background color"
            value={fill ?? '#7249ff'}
            onChange={(e) => choose(e.target.value)}
          />
        </label>
      </div>
      <label className="check mt-5">
        <input
          type="checkbox"
          checked={fastMask}
          onChange={(e) => c.configure({ fastMask: e.target.checked })}
        />
        Fast mode
      </label>
      <p className="muted text-xs mt-1.5">
        {fastMask
          ? 'Uses less memory but may miss fine edges.'
          : 'Off by default to preserve fine details.'}
      </p>
    </div>
  )
}

export function CutoutPreview({ item, fill }: { item: Item; fill: string | null }) {
  const [original, setOriginal] = useState(false)
  const before = useUrl(item.input?.preview)
  const after = useUrl(item.output?.preview)
  const mask = useUrl(item.mask)
  if (!before) return null
  const showResult = !!mask && !original
  return (
    <div className="cutout-view">
      <div
        className="cutout-image checker"
        style={showResult && !after && fill ? { background: fill } : undefined}
      >
        {showResult && !after ? (
          <img
            src={before}
            alt="Cutout preview"
            style={{ maskImage: 'url(' + mask + ')', maskSize: '100% 100%' }}
          />
        ) : (
          <img src={showResult ? after : before} alt={showResult ? 'Result' : 'Original'} />
        )}
      </div>
      {mask && (
        <div className="compare-toggle" role="group" aria-label="Preview image">
          <button aria-pressed={original} onClick={() => setOriginal(true)}>
            Original
          </button>
          <button aria-pressed={!original} onClick={() => setOriginal(false)}>
            Result
          </button>
        </div>
      )}
    </div>
  )
}
