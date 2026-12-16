import React from 'react'
import { PcIcon } from './PcIcons.jsx'

export default function PcLibraryHeader({
  title = 'Library',
  countLabel = '0 items',
  layout = 'timeline',
  isSyncing = false,
  isCollectionDetail = false,
  onOpenSearch,
  onToggleLayout,
  onSync,
  onOpenCreate,
  onOpenMore,
  onShare,
}) {
  return (
    <header className="pc-lib-header">
      <div className="pc-lib-title-row">
        <h1 className="pc-lib-title">{title}</h1>
        <span className="pc-lib-mono pc-lib-count-badge">{countLabel}</span>
      </div>

      <div className="pc-lib-header-actions">
        {!isCollectionDetail ? (
          <button
            type="button"
            className="pc-lib-search-trigger pc-lib-focus"
            onClick={onOpenSearch}
            aria-label="Search library or paste URL"
          >
            <PcIcon name="search" size={13} />
            <span style={{ flex: 1 }}>Search or paste URL…</span>
            <span className="pc-lib-mono pc-lib-kbd">Ctrl+K</span>
          </button>
        ) : null}

        <button
          type="button"
          className={`pc-lib-btn pc-lib-btn--icon ${layout === 'grid' ? 'pc-lib-btn--active' : ''}`}
          aria-label={layout === 'grid' ? 'Switch to timeline view' : 'Switch to grid view'}
          title={layout === 'grid' ? 'Timeline view' : 'Grid view'}
          onClick={onToggleLayout}
        >
          <PcIcon name="grid" size={16} />
        </button>

        <button
          type="button"
          className="pc-lib-btn pc-lib-btn--icon"
          aria-label="Sync library"
          title="Sync library"
          onClick={onSync}
          disabled={isSyncing}
        >
          <PcIcon name="sync" size={16} />
        </button>

        <button
          type="button"
          className="pc-lib-btn pc-lib-btn--primary"
          onClick={onOpenCreate}
        >
          <PcIcon name="plus" size={15} />
          <span>Add resource</span>
        </button>

        {onOpenMore ? (
          <button
            type="button"
            className="pc-lib-btn pc-lib-btn--icon"
            aria-label="More options"
            title="More options"
            onClick={onOpenMore}
          >
            <PcIcon name="more" size={16} />
          </button>
        ) : null}

        {isCollectionDetail && onShare ? (
          <button
            type="button"
            className="pc-lib-btn"
            onClick={onShare}
          >
            <PcIcon name="share" size={15} />
            <span>Share</span>
          </button>
        ) : null}
      </div>
    </header>
  )
}

