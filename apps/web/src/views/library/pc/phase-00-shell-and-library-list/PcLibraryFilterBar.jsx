import React, { useState } from 'react'
import { PcIcon } from './PcIcons.jsx'
import { PC_PRIMARY_TYPES } from './PcLibraryHelpers.js'
import PcAllTypesPopover from './PcAllTypesPopover.jsx'

export default function PcLibraryFilterBar({
  activeType = 'all',
  totalCount = 0,
  kindCounts = {},
  order = 'desc',
  hasActiveTag = false,
  hasActiveFilter = false,
  onSelectType,
  onToggleOrder,
  onOpenFilter,
  onOpenTopics,
  onAutoCluster,
  onOpenMerge,
  onOpenManageLists,
}) {
  const [moreOpen, setMoreOpen] = useState(false)
  const [organizeOpen, setOrganizeOpen] = useState(false)

  const isSecondaryType =
    activeType !== 'all' && !PC_PRIMARY_TYPES.some((t) => t.id === activeType)

  return (
    <div className="pc-lib-filter-row">
      <div style={{ position: 'relative' }}>
        <div className="pc-lib-type-pills" role="tablist" aria-label="Filter by type">
          {PC_PRIMARY_TYPES.map((type) => {
            const count = type.id === 'all' ? totalCount : (kindCounts[type.id] ?? 0)
            const isActive = activeType === type.id
            return (
              <button
                key={type.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`pc-lib-type-pill ${isActive ? 'is-active' : ''}`}
                onClick={() => onSelectType(type.id)}
              >
                <span>{type.label}</span>
                <span className="pc-lib-mono pc-lib-tab-count">{count}</span>
              </button>
            )
          })}

          <button
            type="button"
            className={`pc-lib-type-pill ${isSecondaryType || moreOpen ? 'is-active' : ''}`}
            aria-expanded={moreOpen}
            aria-haspopup="menu"
            onClick={() => setMoreOpen((v) => !v)}
          >
            <span>More ⌄</span>
          </button>
        </div>

        <PcAllTypesPopover
          open={moreOpen}
          activeType={activeType}
          totalCount={totalCount}
          kindCounts={kindCounts}
          onSelectType={onSelectType}
          onClose={() => setMoreOpen(false)}
        />
      </div>

      <div className="pc-lib-controls-right">
        <button
          type="button"
          className={`pc-lib-ctrl-btn ${hasActiveFilter ? 'is-active' : ''}`}
          onClick={onOpenFilter}
        >
          <span style={{ color: 'var(--mute)', display: 'inline-flex' }}>
            <PcIcon name="sliders" size={13} />
          </span>
          <span>Filter</span>
        </button>

        <button
          type="button"
          className={`pc-lib-ctrl-btn ${hasActiveTag ? 'is-active' : ''}`}
          onClick={onOpenTopics}
        >
          <span style={{ color: 'var(--mute)', display: 'inline-flex' }}>
            <PcIcon name="grid" size={13} />
          </span>
          <span>Topics</span>
        </button>

        <button
          type="button"
          className="pc-lib-ctrl-btn"
          onClick={onToggleOrder}
        >
          <span style={{ color: 'var(--mute)', display: 'inline-flex' }}>
            <PcIcon name="arrow-down" size={13} />
          </span>
          <span>{order === 'desc' ? 'Newest' : 'Oldest'}</span>
        </button>

        <div style={{ position: 'relative' }}>
          <button
            type="button"
            className="pc-lib-ctrl-btn"
            aria-expanded={organizeOpen}
            aria-haspopup="menu"
            onClick={() => setOrganizeOpen((v) => !v)}
          >
            <span style={{ color: 'var(--mute)', display: 'inline-flex' }}>
              <PcIcon name="sparkles" size={13} />
            </span>
            <span>Organize ⌄</span>
          </button>

          {organizeOpen ? (
            <>
              <div
                className="pc-lib-popover-backdrop"
                onClick={() => setOrganizeOpen(false)}
              />
              <div
                className="pc-lib-glass pc-lib-popover-menu"
                style={{ left: 'auto', right: 0, width: 210 }}
                role="menu"
              >
                {onAutoCluster ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="pc-lib-popover-row"
                    onClick={() => {
                      setOrganizeOpen(false)
                      onAutoCluster()
                    }}
                  >
                    <PcIcon name="sparkles" size={14} />
                    <span>Auto-group smart lists</span>
                  </button>
                ) : null}
                {onOpenMerge ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="pc-lib-popover-row"
                    onClick={() => {
                      setOrganizeOpen(false)
                      onOpenMerge()
                    }}
                  >
                    <PcIcon name="layers" size={14} />
                    <span>Merge lists & tags</span>
                  </button>
                ) : null}
                {onOpenManageLists ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="pc-lib-popover-row"
                    onClick={() => {
                      setOrganizeOpen(false)
                      onOpenManageLists()
                    }}
                  >
                    <PcIcon name="folder" size={14} />
                    <span>Manage collections</span>
                  </button>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}

