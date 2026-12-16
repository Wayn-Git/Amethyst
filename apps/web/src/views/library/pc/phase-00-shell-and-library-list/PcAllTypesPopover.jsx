import React from 'react'
import { PcIcon } from './PcIcons.jsx'
import { PC_ALL_TYPES } from './PcLibraryHelpers.js'

export default function PcAllTypesPopover({
  open,
  activeType = 'all',
  totalCount = 0,
  kindCounts = {},
  onSelectType,
  onClose,
}) {
  if (!open) return null

  return (
    <>
      <div className="pc-lib-popover-backdrop" onClick={onClose} />
      <div
        className="pc-lib-glass pc-lib-popover-menu"
        role="menu"
        aria-label="All item types"
      >
        {PC_ALL_TYPES.map((type) => {
          const isAll = type.id === 'all'
          const count = isAll ? totalCount : (kindCounts[type.id] ?? 0)
          const isActive = activeType === type.id
          return (
            <button
              key={type.id}
              type="button"
              role="menuitemradio"
              aria-checked={isActive}
              className={`pc-lib-popover-row ${isActive ? 'is-active' : ''}`}
              onClick={() => {
                onSelectType(type.id)
                onClose()
              }}
            >
              <span
                style={{
                  color: isActive ? 'var(--blue-ink)' : 'var(--mute)',
                  display: 'inline-flex',
                }}
              >
                <PcIcon name={type.icon} size={14} />
              </span>
              <span style={{ flex: 1 }}>{type.label}</span>
              <span
                className="pc-lib-mono"
                style={{ color: 'var(--mute)', fontSize: 11 }}
              >
                {count}
              </span>
              {isActive ? <PcIcon name="check" size={14} /> : null}
            </button>
          )
        })}
      </div>
    </>
  )
}

