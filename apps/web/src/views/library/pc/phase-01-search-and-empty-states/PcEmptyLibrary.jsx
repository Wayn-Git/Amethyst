import React from 'react'
import { PcIcon } from '../phase-00-shell-and-library-list/PcIcons.jsx'
import './phase-01.css'

export default function PcEmptyLibrary({
  hasFilters = false,
  isSyncing = false,
  onClearFilters,
  onOpenCreate,
  onSync,
}) {
  if (hasFilters) {
    return (
      <div className="pc-lib-empty-hero">
        <div className="pc-lib-empty-icon">
          <PcIcon name="search" size={30} strokeWidth={1.6} />
        </div>
        <h2 className="pc-lib-empty-title">No matching saves</h2>
        <p className="pc-lib-empty-desc">
          Try adjusting or clearing your active type or topic filters.
        </p>
        <div style={{ marginTop: 22, display: 'flex', justifyContent: 'center', gap: 10 }}>
          <button
            type="button"
            className="pc-lib-btn pc-lib-btn--primary"
            style={{ height: 38 }}
            onClick={onClearFilters}
          >
            Reset filters
          </button>
        </div>
      </div>
    )
  }

  return (
    <div>
      <div className="pc-lib-empty-hero">
        <div className="pc-lib-empty-icon">
          <PcIcon name="bookmark" size={30} strokeWidth={1.6} />
        </div>
        <h2 className="pc-lib-empty-title">Nothing saved yet</h2>
        <p className="pc-lib-empty-desc">
          Save links, videos, recipes, movies and notes. Everything lands here, sorted and searchable.
        </p>
        <div style={{ marginTop: 22, display: 'flex', justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="pc-lib-btn pc-lib-btn--primary"
            style={{ height: 38 }}
            onClick={onOpenCreate}
          >
            <PcIcon name="plus" size={15} />
            <span>Save your first link</span>
          </button>
          {onSync ? (
            <button
              type="button"
              className="pc-lib-btn"
              style={{ height: 38 }}
              onClick={onSync}
              disabled={isSyncing}
            >
              <PcIcon name="sync" size={14} />
              <span>{isSyncing ? 'Syncing Drive…' : 'Sync from Google Drive'}</span>
            </button>
          ) : null}
        </div>
      </div>

      <div className="pc-lib-ways-grid">
        <div
          className="pc-lib-mono"
          style={{
            fontSize: 11,
            fontWeight: 500,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: 'var(--mute2)',
            marginBottom: 12,
          }}
        >
          Ways to save
        </div>
        <div className="pc-lib-ways-cards">
          <div className="pc-lib-way-card">
            <span className="pc-lib-way-icon">
              <PcIcon name="globe" size={17} />
            </span>
            <div style={{ marginTop: 12, fontSize: 13.5, fontWeight: 700 }}>
              Browser extension
            </div>
            <div style={{ marginTop: 3, fontSize: 12, color: 'var(--mute)', lineHeight: '17px' }}>
              Save any page with one click
            </div>
          </div>

          <div className="pc-lib-way-card">
            <span className="pc-lib-way-icon">
              <PcIcon name="link" size={17} />
            </span>
            <div style={{ marginTop: 12, fontSize: 13.5, fontWeight: 700 }}>
              Paste a link
            </div>
            <div style={{ marginTop: 3, fontSize: 12, color: 'var(--mute)', lineHeight: '17px' }}>
              Paste any URL into Add resource
            </div>
          </div>

          <div className="pc-lib-way-card">
            <span className="pc-lib-way-icon">
              <PcIcon name="download" size={17} />
            </span>
            <div style={{ marginTop: 12, fontSize: 13.5, fontWeight: 700 }}>
              Drop a link or file
            </div>
            <div style={{ marginTop: 3, fontSize: 12, color: 'var(--mute)', lineHeight: '17px' }}>
              Drag it onto this window
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

