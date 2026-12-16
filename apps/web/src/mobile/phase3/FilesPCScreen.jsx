import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, ChevronLeft, Folder, Pin, WifiOff, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { downloadPcFileToPhone, fetchPcFiles, getRemotePcThumbUrl, isLiveBackendAvailable } from '../liveBridge.js'
import { FilePreviewSheet, FileThumbOrIcon } from './FilePreview.jsx'
import { renderFolderGlyph } from './fileIcons.jsx'
import { PC_DIRECTORY_TREE, PC_QUICK_LOCATIONS } from './phase3Data.js'
import { PermissionGateCard, Phase3Segmented } from './Phase3Chrome.jsx'

function buildPathStack(targetPath = '/') {
  const clean = String(targetPath || '/').trim() || '/'
  if (clean === '/') return ['/']
  const parts = clean.split('/').filter(Boolean)
  const stack = ['/']
  let acc = ''
  for (const part of parts) {
    acc += `/${part}`
    stack.push(acc)
  }
  return stack
}

export default function FilesPCScreen({
  pcName = 'cavelinux',
  pcConnected,
  filesPermission = 'allowed',
  initialPath = '/',
  pinnedFolders = [],
  sortBy = 'name',
  onChangeSort,
  onTogglePinFolder,
  onOpenSharedFolder,
  onBack,
  onOpenTab,
  onDownloadEntries,
  onRequestPermission,
  onOpenDisconnected,
  onToast,
}) {
  const liveEnabled = isLiveBackendAvailable()
  const [pathStack, setPathStack] = useState(() => buildPathStack(initialPath))
  const [liveState, setLiveState] = useState({ path: '', entries: null, locations: null, loading: false, error: '' })
  const [reloadTick, setReloadTick] = useState(0)
  const [filterQuery, setFilterQuery] = useState('')
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState([])
  const [previewEntry, setPreviewEntry] = useState(null)

  const currentPath = pathStack[pathStack.length - 1] || '/'
  const folderLabel =
    currentPath === '/Downloads/Amethyst Transfers'
      ? 'Synced folder'
      : currentPath === '/'
        ? 'Home'
        : currentPath.split('/').filter(Boolean).pop()

  const pinnedSet = useMemo(
    () => new Set((pinnedFolders || []).map((p) => p.path)),
    [pinnedFolders]
  )
  const isCurrentPinned = pinnedSet.has(currentPath)

  useEffect(() => {
    let active = true
    if (!pcConnected || !liveEnabled) {
      return undefined
    }
    Promise.resolve().then(() => {
      if (active) setLiveState((prev) => ({ ...prev, loading: true, error: '' }))
    })
    fetchPcFiles(currentPath)
      .then((res) => {
        if (!active) return
        setLiveState({
          path: currentPath,
          entries: Array.isArray(res?.entries) ? res.entries : [],
          locations: Array.isArray(res?.locations) && res.locations.length > 0 ? res.locations : null,
          loading: false,
          error: '',
        })
      })
      .catch((err) => {
        if (!active) return
        const msg = err?.message || 'Could not list PC directory'
        setLiveState((prev) => ({ ...prev, path: currentPath, entries: null, loading: false, error: msg }))
        onToast?.(msg)
      })
    return () => {
      active = false
    }
  }, [currentPath, pcConnected, liveEnabled, reloadTick, onToast])

  const openFolder = useCallback((targetPath) => {
    const clean = targetPath || '/'
    setSelectedIds([])
    setFilterQuery('')
    setPathStack((prev) => {
      if (clean === '/') return ['/']
      const idx = prev.indexOf(clean)
      if (idx >= 0) return prev.slice(0, idx + 1)
      return [...prev, clean]
    })
  }, [])

  const openQuickLocation = useCallback((locPath) => {
    setSelectedIds([])
    setFilterQuery('')
    setPathStack(buildPathStack(locPath || '/'))
  }, [])

  const stepUp = () => {
    setSelectedIds([])
    setFilterQuery('')
    if (pathStack.length > 1) {
      setPathStack((prev) => prev.slice(0, -1))
      return
    }
    if (currentPath !== '/') {
      setPathStack(['/'])
      return
    }
    onBack()
  }

  const loading = pcConnected && liveEnabled && liveState.loading
  const liveEntries = pcConnected && liveEnabled && liveState.path === currentPath ? liveState.entries : null

  const quickLocations = useMemo(() => {
    const base = liveState.locations || PC_QUICK_LOCATIONS
    const pinnedExtras = (pinnedFolders || [])
      .filter((p) => p.path && p.path !== '/' && !base.some((b) => b.path === p.path))
      .map((p) => ({ id: p.id || `pin-${p.path}`, name: p.name, path: p.path, pinned: true }))
    return [
      ...pinnedExtras,
      ...base.map((b) => ({ ...b, pinned: pinnedSet.has(b.path) })),
    ]
  }, [liveState.locations, pinnedFolders, pinnedSet])

  const rawEntries = useMemo(
    () => (Array.isArray(liveEntries) ? liveEntries : liveEnabled ? [] : (PC_DIRECTORY_TREE[currentPath] || [])),
    [liveEntries, liveEnabled, currentPath]
  )

  const breadcrumbs = useMemo(() => {
    const parts = currentPath.split('/').filter(Boolean)
    const crumbs = [{ label: 'Home', path: '/' }]
    let acc = ''
    for (const part of parts) {
      acc += `/${part}`
      crumbs.push({ label: part, path: acc })
    }
    return crumbs
  }, [currentPath])

  const sortedEntries = useMemo(() => {
    const q = filterQuery.trim().toLowerCase()
    const filtered = q ? rawEntries.filter((e) => String(e.name || '').toLowerCase().includes(q)) : rawEntries
    const copy = [...filtered]
    copy.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1
      if (sortBy === 'size') return (b.bytes || 0) - (a.bytes || 0)
      if (sortBy === 'date') return (b.modifiedAt || 0) - (a.modifiedAt || 0)
      return a.name.localeCompare(b.name)
    })
    return copy
  }, [rawEntries, sortBy, filterQuery])

  const selectableFiles = sortedEntries.filter((e) => e.type === 'file')

  const toggleSelect = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleDownloadSelected = () => {
    const items = selectableFiles.filter((f) => selectedIds.includes(f.id))
    if (items.length === 0) return
    onDownloadEntries(items)
    setSelectMode(false)
    setSelectedIds([])
  }

  const handleSavePreviewEntry = async (entry) => {
    try {
      if (liveEnabled) {
        const res = await downloadPcFileToPhone(entry)
        onToast?.(res?.savedPath ? `Saved to ${res.savedPath}` : `Saved ${entry.name}`)
      } else {
        onDownloadEntries([entry])
      }
      setPreviewEntry(null)
    } catch (err) {
      onToast?.(err?.message || `Failed to save ${entry.name}`)
    }
  }

  return (
    <div className="m2-overlay" data-screen="files-pc">
      <div className="m2-sky m2-sky--sheet">
        <header className="m2-header">
          <AppButton variant="plain" className="m2-icon-btn" aria-label="Back" onClick={stepUp}>
            <ChevronLeft size={20} strokeWidth={1.8} />
          </AppButton>
          <AppButton
            variant="plain"
            className="m3-header-center"
            onClick={stepUp}
            aria-label={`Current folder ${pcName}, ${folderLabel}. Tap to go up`}
          >
            <h1>PC files</h1>
            <p>{pcName} · {folderLabel}</p>
          </AppButton>
          {onTogglePinFolder ? (
            <AppButton
              variant="plain"
              className="m2-icon-btn"
              aria-label={isCurrentPinned ? `Unpin ${folderLabel}` : `Pin ${folderLabel}`}
              aria-pressed={isCurrentPinned}
              style={isCurrentPinned ? { background: '#FFFFFF', color: '#0A5FE0' } : undefined}
              onClick={() =>
                onTogglePinFolder({
                  id: currentPath === '/Downloads/Amethyst Transfers' ? 'shared' : `pin-${currentPath}`,
                  name: folderLabel,
                  path: currentPath,
                  overlayType: currentPath === '/Downloads/Amethyst Transfers' ? 'shared' : 'files-pc',
                })
              }
            >
              <Pin size={18} strokeWidth={2} fill={isCurrentPinned ? '#0A5FE0' : 'none'} />
            </AppButton>
          ) : (
            <span className="m3-header-spacer" aria-hidden="true" />
          )}
        </header>

        <main className="m2-scroll m2-scroll--sheet m2-scroll--overlay">
          <Phase3Segmented
            label="Files sections"
            value="pc"
            onChange={(next) => {
              if (next === 'transfers') onOpenTab('files')
              else if (next === 'shared') onOpenSharedFolder?.()
              else if (next === 'nearby') onOpenTab('nearby')
            }}
            options={[
              { id: 'transfers', label: 'Transfers' },
              { id: 'shared', label: 'Synced' },
              { id: 'pc', label: 'PC files' },
              { id: 'nearby', label: 'Nearby' },
            ]}
          />

          <div className="m3-loc-strip" role="navigation" aria-label="PC quick folders">
            {quickLocations.map((loc) => {
              const active = currentPath === loc.path
              return (
                <AppButton
                  key={loc.id || loc.path}
                  variant="plain"
                  className={`m3-loc-pill${active ? ' is-active' : ''}`}
                  onClick={() => openQuickLocation(loc.path)}
                >
                  {renderFolderGlyph(loc.name, loc.id, 14, 2)}
                  <span>{loc.name}</span>
                  {loc.pinned && <Pin size={11} strokeWidth={2.2} />}
                </AppButton>
              )
            })}
          </div>

          {currentPath !== '/' && (
            <div className="m3-breadcrumbs" aria-label="Folder path">
              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1
                return (
                  <AppButton
                    key={crumb.path}
                    variant="plain"
                    className={`m3-crumb-btn${isLast ? ' is-current' : ''}`}
                    onClick={() => openQuickLocation(crumb.path)}
                  >
                    {crumb.label}
                  </AppButton>
                )
              })}
            </div>
          )}

          {filesPermission !== 'allowed' && (
            <PermissionGateCard
              title="Files access needed"
              body="Allow saving downloads from your PC to this phone."
              denied={filesPermission === 'denied'}
              onGrant={onRequestPermission}
              onOpenSettings={onRequestPermission}
            />
          )}

          {!pcConnected ? (
            <div className="m3-banner m3-banner--warn" role="status">
              <WifiOff size={20} strokeWidth={1.8} color="#111318" style={{ flex: 'none' }} />
              <span className="m3-banner-copy">
                <b>{pcName} is offline</b>
                <span>Connect to browse PC folders and download files.</span>
              </span>
              <AppButton variant="plain" className="m3-row-trail" onClick={onOpenDisconnected}>
                Retry
              </AppButton>
            </div>
          ) : liveState.error ? (
            <div className="m3-banner m3-banner--danger" role="status">
              <WifiOff size={20} strokeWidth={1.8} color="#B42318" style={{ flex: 'none' }} />
              <span className="m3-banner-copy">
                <b>Could not load {folderLabel}</b>
                <span>{liveState.error}</span>
              </span>
              <AppButton variant="plain" className="m3-row-trail" onClick={() => setReloadTick((t) => t + 1)}>
                Retry
              </AppButton>
            </div>
          ) : loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="m3-skeleton" />
              <div className="m3-skeleton" />
              <div className="m3-skeleton" />
            </div>
          ) : (
            <>
              {rawEntries.length > 6 && (
                <div className="m3-search-wrap">
                  <Input
                    className="m2-input m3-shell-input"
                    value={filterQuery}
                    onChange={(e) => setFilterQuery(e.target.value)}
                    placeholder={`Filter in ${folderLabel}`}
                    aria-label={`Filter in ${folderLabel}`}
                    style={{ paddingRight: filterQuery ? 48 : 16 }}
                  />
                  {filterQuery && (
                    <AppButton
                      variant="plain"
                      className="m3-search-clear"
                      aria-label="Clear filter"
                      onClick={() => setFilterQuery('')}
                    >
                      <X size={16} strokeWidth={2} />
                    </AppButton>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <h2 className="m2-section-h2">
                  {folderLabel} ({sortedEntries.length})
                </h2>
                <div style={{ display: 'flex', gap: 6 }}>
                  {selectMode && selectableFiles.length > 0 && (
                    <AppButton
                      variant="plain"
                      className="m3-row-trail"
                      onClick={() => setSelectedIds(selectableFiles.map((f) => f.id))}
                    >
                      Select all
                    </AppButton>
                  )}
                  <AppButton
                    variant="plain"
                    className="m3-row-trail m3-row-trail--muted"
                    onClick={() => {
                      const order = ['name', 'date', 'size']
                      const next = order[(order.indexOf(sortBy) + 1) % order.length]
                      onChangeSort(next)
                      onToast(`Sorted by ${next}`)
                    }}
                  >
                    Sort: {sortBy}
                  </AppButton>
                </div>
              </div>

              {sortedEntries.length === 0 ? (
                <div className="m2-group m3-group" style={{ padding: 20, textAlign: 'center' }}>
                  <Folder size={24} strokeWidth={1.8} color="#5B6270" style={{ margin: '0 auto 8px' }} />
                  <p style={{ fontSize: 15, fontWeight: 600 }}>
                    {filterQuery ? 'No matching items' : 'Folder is empty'}
                  </p>
                  <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
                    {filterQuery ? `Nothing matched "${filterQuery}" in ${folderLabel}.` : `No files or subfolders in ${folderLabel}.`}
                  </p>
                  {filterQuery ? (
                    <AppButton variant="plain" className="m3-btn m3-btn--secondary" style={{ marginTop: 12 }} onClick={() => setFilterQuery('')}>
                      Clear filter
                    </AppButton>
                  ) : (
                    <AppButton variant="plain" className="m3-btn m3-btn--secondary" style={{ marginTop: 12 }} onClick={stepUp}>
                      Go back up
                    </AppButton>
                  )}
                </div>
              ) : (
                <div className="m2-group m3-group">
                  {sortedEntries.map((entry) => {
                    const isFolder = entry.type === 'folder'
                    const isSelected = selectedIds.includes(entry.id)
                    const folderPinned = isFolder && pinnedSet.has(entry.targetPath || entry.path)
                    const thumbUrl =
                      !isFolder && liveEnabled && (entry.hasThumb || entry.kind === 'image' || entry.kind === 'video')
                        ? getRemotePcThumbUrl(entry.path)
                        : ''
                    const handleRowPress = () => {
                      if (isFolder) {
                        openFolder(entry.targetPath || entry.path)
                      } else if (selectMode) {
                        toggleSelect(entry.id)
                      } else {
                        setPreviewEntry({ ...entry, thumbUrl })
                      }
                    }

                    return (
                      <div key={entry.id} className="m2-row">
                        <AppButton
                          variant="plain"
                          onClick={handleRowPress}
                          style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left' }}
                        >
                          <FileThumbOrIcon
                            isFolder={isFolder}
                            folderId={entry.name}
                            fileName={entry.name}
                            mime={entry.mime}
                            kind={entry.kind}
                            ext={entry.ext}
                            path={entry.path}
                            thumbUrl={thumbUrl}
                            size={40}
                            radius={12}
                          />
                          <span className="m2-row-copy">
                            <b>{entry.name}</b>
                            <span className="m3-tabular">{entry.meta}</span>
                          </span>
                        </AppButton>

                        {isFolder ? (
                          <>
                            {onTogglePinFolder && (
                              <AppButton
                                variant="plain"
                                className="m3-row-trail m3-row-trail--muted"
                                aria-label={folderPinned ? `Unpin ${entry.name}` : `Pin ${entry.name}`}
                                aria-pressed={folderPinned}
                                onClick={() =>
                                  onTogglePinFolder({
                                    id: `pin-${entry.targetPath || entry.path}`,
                                    name: entry.name,
                                    path: entry.targetPath || entry.path,
                                    overlayType:
                                      (entry.targetPath || entry.path) === '/Downloads/Amethyst Transfers'
                                        ? 'shared'
                                        : 'files-pc',
                                  })
                                }
                              >
                                <Pin
                                  size={14}
                                  strokeWidth={2}
                                  color={folderPinned ? '#0A5FE0' : '#5B6270'}
                                  fill={folderPinned ? '#0A5FE0' : 'none'}
                                />
                              </AppButton>
                            )}
                            <AppButton
                              variant="plain"
                              className="m3-row-trail"
                              onClick={() => openFolder(entry.targetPath || entry.path)}
                            >
                              Open
                            </AppButton>
                          </>
                        ) : selectMode ? (
                          <AppButton
                            variant="plain"
                            className="m2-task-check"
                            aria-label={`${isSelected ? 'Deselect' : 'Select'} ${entry.name}`}
                            aria-pressed={isSelected}
                            onClick={() => toggleSelect(entry.id)}
                          >
                            <span className={`m2-task-circle${isSelected ? ' is-done' : ''}`}>
                              {isSelected && <Check size={14} strokeWidth={2.4} />}
                            </span>
                          </AppButton>
                        ) : (
                          <AppButton
                            variant="plain"
                            className="m3-row-trail"
                            onClick={() => onDownloadEntries([{ ...entry, thumbUrl }])}
                          >
                            Download
                          </AppButton>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </main>

        <footer className="m3-bottom-bar">
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--secondary"
            disabled={!pcConnected || selectableFiles.length === 0}
            onClick={() => {
              setSelectMode((v) => !v)
              setSelectedIds([])
            }}
          >
            {selectMode ? 'Cancel' : 'Select several'}
          </AppButton>
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--primary"
            disabled={!pcConnected || selectedIds.length === 0}
            onClick={handleDownloadSelected}
          >
            {selectedIds.length > 0 ? `Download ${selectedIds.length} files` : 'Download'}
          </AppButton>
        </footer>
      </div>

      {previewEntry && (
        <FilePreviewSheet
          item={previewEntry}
          onClose={() => setPreviewEntry(null)}
          onSaveCopy={handleSavePreviewEntry}
          onToast={onToast}
        />
      )}
    </div>
  )
}
