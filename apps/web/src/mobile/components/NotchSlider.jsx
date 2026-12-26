import React from 'react'

/**
 * Recessed notch-bar slider shared across the Android companion app.
 * Matches the desktop Phone Hub Stitch slider design: crisp rounded track,
 * gradient fill driven strictly by compositor transform (scaleX), trailing
 * white capsule notch translated without stretching, optional tick marks,
 * and an accessible native range overlay for touch/pointer/keyboard input.
 */
export function NotchSlider({
  value,
  onChange,
  onRelease,
  min = 0,
  max = 100,
  step = 1,
  label,
  title,
  icon = null,
  ticks = true,
  variant = 'bar', // 'bar' | 'compact' | 'scrubber'
  inline = false,
  showValue = true,
  formatValue = (v) => `${Math.round(v)}%`,
  disabled = false,
  className = '',
}) {
  const safeValue = Math.max(
    min,
    Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min),
  )
  const ratio = max > min ? (safeValue - min) / (max - min) : 0
  const pct = Math.max(0, Math.min(100, ratio * 100))

  const handleRelease = () => {
    onRelease?.(safeValue)
  }

  const track = (
    <div className={`m-nslider-track${disabled ? ' is-disabled' : ''}`}>
      <div className="m-nslider-rail" aria-hidden="true">
        <div
          className="m-nslider-fill"
          style={{ transform: `scaleX(${ratio})` }}
        />
        {ticks && variant !== 'scrubber' && (
          <div className="m-nslider-ticks">
            <i />
            <i />
            <i />
          </div>
        )}
        {variant !== 'scrubber' && pct > 4 && (
          <div
            className="m-nslider-thumb"
            style={{ transform: `translateX(${pct}%)` }}
          />
        )}
      </div>
      {/* oxlint-disable-next-line amethyst-ui/no-raw-controls */}
      <input
        type="range"
        className="m-nslider-input"
        min={min}
        max={max}
        step={step}
        value={safeValue}
        disabled={disabled}
        aria-label={label || title || 'Slider'}
        onChange={(e) => onChange?.(Number(e.target.value))}
        onPointerUp={onRelease ? handleRelease : undefined}
        onPointerCancel={onRelease ? handleRelease : undefined}
        onTouchEnd={onRelease ? handleRelease : undefined}
        onBlur={onRelease ? handleRelease : undefined}
        onKeyUp={onRelease ? handleRelease : undefined}
      />
    </div>
  )

  if (inline) {
    return (
      <div
        className={`m-nslider is-inline is-${variant}${disabled ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`}
      >
        {icon}
        {track}
        {showValue && (
          <span className="m-nslider-val">{formatValue(safeValue)}</span>
        )}
      </div>
    )
  }

  return (
    <div
      className={`m-nslider is-${variant}${disabled ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`}
    >
      {(title || icon || (showValue && variant !== 'scrubber')) && (
        <div className="m-nslider-head">
          <span className="m-nslider-label">
            {icon}
            {title ? <span>{title}</span> : null}
          </span>
          {showValue && (
            <span className="m-nslider-val">{formatValue(safeValue)}</span>
          )}
        </div>
      )}
      {track}
    </div>
  )
}

export default NotchSlider
