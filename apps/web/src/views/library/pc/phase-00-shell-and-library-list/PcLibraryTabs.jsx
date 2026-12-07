import React from 'react'
import { PcIcon } from './PcIcons.jsx'

export default function PcLibraryTabs({
  activeTab = 'all',
  totalCount = 0,
  favoritesCount = 0,
  smartLists = [],
  userLists = [],
  onSelectTab,
  onOpenCollections,
  onNewCollection,
}) {
  return (
    <nav className="pc-lib-tabs" aria-label="Library sections">
      <button
        type="button"
        className={`pc-lib-tab ${activeTab === 'all' ? 'is-active' : ''}`}
        onClick={() => onSelectTab('all')}
      >
        <PcIcon name="grid" size={12} />
        <span>All items</span>
        <span className="pc-lib-mono pc-lib-tab-count">{totalCount}</span>
      </button>

      <button
        type="button"
        className={`pc-lib-tab ${activeTab === 'favorites' ? 'is-active' : ''}`}
        onClick={() => onSelectTab('favorites')}
      >
        <PcIcon name="star" size={12} />
        <span>Favorites</span>
        {favoritesCount > 0 ? (
          <span className="pc-lib-mono pc-lib-tab-count">{favoritesCount}</span>
        ) : null}
      </button>

      <button
        type="button"
        className={`pc-lib-tab ${activeTab === 'reminders' ? 'is-active' : ''}`}
        onClick={() => onSelectTab('reminders')}
      >
        <PcIcon name="bell" size={12} />
        <span>Reminders</span>
      </button>

      <button
        type="button"
        className={`pc-lib-tab ${activeTab === 'collections' ? 'is-active' : ''}`}
        onClick={onOpenCollections}
      >
        <PcIcon name="layers" size={12} />
        <span>Collections</span>
        {userLists.length > 0 ? (
          <span className="pc-lib-mono pc-lib-tab-count">{userLists.length}</span>
        ) : null}
      </button>

      {(smartLists.length > 0 || userLists.length > 0) ? (
        <span className="pc-lib-tabs-sep" aria-hidden="true" />
      ) : null}

      {smartLists.map((list) => {
        const tabKey = `list:${list.id}`
        const count = list.item_count ?? list.count ?? list.member_item_ids?.length
        return (
          <button
            key={list.id}
            type="button"
            className={`pc-lib-tab ${activeTab === tabKey ? 'is-active' : ''}`}
            onClick={() => onSelectTab(tabKey, list)}
          >
            <span style={{ color: 'var(--warn)', display: 'inline-flex' }}>
              <PcIcon name="sparkles" size={12} />
            </span>
            <span>{list.title}</span>
            {count != null ? (
              <span className="pc-lib-mono pc-lib-tab-count">{count}</span>
            ) : null}
          </button>
        )
      })}

      {userLists.map((list) => {
        const tabKey = `list:${list.id}`
        const count = list.item_count ?? list.count ?? list.member_item_ids?.length
        return (
          <button
            key={list.id}
            type="button"
            className={`pc-lib-tab ${activeTab === tabKey ? 'is-active' : ''}`}
            onClick={() => onSelectTab(tabKey, list)}
          >
            <PcIcon name="folder" size={12} />
            <span>{list.title}</span>
            {count != null ? (
              <span className="pc-lib-mono pc-lib-tab-count">{count}</span>
            ) : null}
          </button>
        )
      })}

      <button
        type="button"
        className="pc-lib-tab"
        style={{ color: 'var(--mute2)' }}
        onClick={onNewCollection}
      >
        <PcIcon name="plus" size={12} />
        <span>New collection</span>
      </button>
    </nav>
  )
}

