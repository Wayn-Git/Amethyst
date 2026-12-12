import { useEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  Clock,
  FolderOpen,
  ListTodo,
  MessageSquare,
  Search as SearchIcon,
  Settings,
  Terminal,
  X,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { searchPhase2Content } from './phase2Data.js'

function highlightText(text, query) {
  const str = String(text || '')
  const q = String(query || '').trim()
  if (!q) return str
  const lower = str.toLowerCase()
  const idx = lower.indexOf(q.toLowerCase())
  if (idx === -1) return str
  return (
    <>
      {str.slice(0, idx)}
      <mark style={{ background: '#EAF2FF', color: '#0A5FE0', borderRadius: 4, padding: '0 2px' }}>
        {str.slice(idx, idx + q.length)}
      </mark>
      {str.slice(idx + q.length)}
    </>
  )
}

export default function SearchScreen({
  state,
  permsSummary,
  onClose,
  onAddRecent,
  onOpenLibraryItem,
  onNavigateTab,
  onRunCommand,
}) {
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [expandedGroups, setExpandedGroups] = useState({})
  const inputRef = useRef(null)

  useEffect(() => {
    inputRef.current?.focus?.()
  }, [])

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 200)
    return () => clearTimeout(t)
  }, [query])

  const results = searchPhase2Content(debounced, state, permsSummary)
  const totalCount =
    results.library.length +
    results.tasks.length +
    results.messages.length +
    results.settings.length +
    results.commands.length

  const groups = [
    { key: 'library', label: 'Library', items: results.library, icon: FolderOpen },
    { key: 'tasks', label: 'Tasks', items: results.tasks, icon: ListTodo },
    { key: 'messages', label: 'Messages & Chats', items: results.messages, icon: MessageSquare },
    { key: 'settings', label: 'Settings & Permissions', items: results.settings, icon: Settings },
    { key: 'commands', label: 'Commands', items: results.commands, icon: Terminal },
  ].filter((g) => g.items.length > 0)

  const handleSelectItem = (groupKey, item) => {
    if (debounced) onAddRecent(debounced)
    if (groupKey === 'library') onOpenLibraryItem(item.id)
    else if (groupKey === 'tasks') onNavigateTab('tasks')
    else if (groupKey === 'messages') onNavigateTab('ask')
    else if (groupKey === 'commands') onRunCommand(item)
    else onClose()
  }

  return (
    <div
      className="m2-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Search"
      data-screen="search"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
    >
      <div className="m2-sky m2-sky--sheet">
        <header className="m2-header">
          <AppButton variant="plain" className="m2-icon-btn" aria-label="Back" onClick={onClose}>
            <ChevronLeft size={20} strokeWidth={2} />
          </AppButton>
          <div style={{ flex: 1, minWidth: 0, position: 'relative' }}>
            <Input
              ref={inputRef}
              className="m2-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search Library, tasks, settings…"
              aria-label="Search Library, tasks, settings"
              style={{ paddingRight: query ? 40 : 14 }}
            />
            {query && (
              <AppButton
                variant="plain"
                aria-label="Clear search"
                onClick={() => {
                  setQuery('')
                  setDebounced('')
                  inputRef.current?.focus?.()
                }}
                style={{
                  position: 'absolute',
                  right: 4,
                  top: 4,
                  width: 40,
                  height: 40,
                  borderRadius: 12,
                  color: '#5B6270',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <X size={16} strokeWidth={2.2} />
              </AppButton>
            )}
          </div>
        </header>

        <main className="m2-scroll m2-scroll--sheet m2-scroll--overlay">
          {!debounced ? (
            <>
              <h2 className="m2-section-h2">Quick create</h2>
              <div style={{ display: 'flex', gap: 10 }}>
                <AppButton
                  variant="plain"
                  className="m2-pill-btn m2-pill-btn--light"
                  style={{ flex: 1 }}
                  onClick={() => onRunCommand({ action: 'add_task' })}
                >
                  New task
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m2-pill-btn m2-pill-btn--light"
                  style={{ flex: 1 }}
                  onClick={() => onRunCommand({ action: 'new_collection' })}
                >
                  New collection
                </AppButton>
              </div>

              <h2 className="m2-section-h2">Recent searches</h2>
              {state.recentSearches.length === 0 ? (
                <div className="m2-group" style={{ padding: 18 }}>
                  <p style={{ fontSize: 13, color: '#5B6270' }}>
                    Start typing to search your Library, Tasks, Ask history, and device commands.
                  </p>
                </div>
              ) : (
                <div className="m2-group">
                  {state.recentSearches.map((term) => (
                    <AppButton
                      key={term}
                      variant="plain"
                      className="m2-row"
                      style={{ width: '100%' }}
                      onClick={() => {
                        setQuery(term)
                        setDebounced(term)
                      }}
                    >
                      <span className="m2-row-ic">
                        <Clock size={17} strokeWidth={2} />
                      </span>
                      <span className="m2-row-copy">
                        <b>{term}</b>
                      </span>
                    </AppButton>
                  ))}
                </div>
              )}
            </>
          ) : totalCount === 0 ? (
            <div className="m2-group" style={{ padding: 24, textAlign: 'center', marginTop: 12 }}>
              <SearchIcon size={24} color="#5B6270" style={{ margin: '0 auto 8px' }} />
              <p style={{ fontSize: 15, fontWeight: 600 }}>No matches for “{debounced}”</p>
              <p style={{ fontSize: 13, color: '#5B6270', marginTop: 4 }}>
                Try another keyword, tag, or command name.
              </p>
              <AppButton
                variant="plain"
                className="m2-pill-btn m2-pill-btn--light"
                style={{ marginTop: 14 }}
                onClick={() => {
                  setQuery('')
                  setDebounced('')
                  inputRef.current?.focus?.()
                }}
              >
                Clear search
              </AppButton>
            </div>
          ) : (
            groups.map((group) => {
              const IconComp = group.icon
              const showAll = Boolean(expandedGroups[group.key])
              const slice = showAll ? group.items : group.items.slice(0, 3)
              return (
                <section key={group.key} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="m2-section-caps">
                    <span>{group.label.toUpperCase()}</span>
                    {group.items.length > 3 && (
                      <AppButton
                        variant="plain"
                        style={{ color: '#0A5FE0', fontSize: 12, fontWeight: 600, letterSpacing: 0 }}
                        onClick={() =>
                          setExpandedGroups((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                        }
                      >
                        {showAll ? 'Show less' : `See all ${group.items.length}`}
                      </AppButton>
                    )}
                  </div>
                  <div className="m2-group">
                    {slice.map((item) => {
                      const title = item.title || item.label
                      const sub = item.subtitle || item.note || item.reason || item.meta || ''
                      return (
                        <AppButton
                          key={item.id || item.key}
                          variant="plain"
                          className="m2-row"
                          style={{ width: '100%' }}
                          onClick={() => handleSelectItem(group.key, item)}
                        >
                          <span className="m2-row-ic">
                            <IconComp size={17} strokeWidth={2} />
                          </span>
                          <span className="m2-row-copy">
                            <b>{highlightText(title, debounced)}</b>
                            {sub && <span>{highlightText(sub, debounced)}</span>}
                          </span>
                        </AppButton>
                      )
                    })}
                  </div>
                </section>
              )
            })
          )}
        </main>
      </div>
    </div>
  )
}
