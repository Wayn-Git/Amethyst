import { useEffect, useMemo, useState } from 'react'
import { Check, ChevronLeft, FileText, Folder, Image as ImageIcon, WifiOff } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { fetchPcFiles, isLiveBackendAvailable } from '../liveBridge.js'
import { PC_DIRECTORY_TREE } from './phase3Data.js'
import { PermissionGateCard, Phase3Segmented } from './Phase3Chrome.jsx'

export default function FilesPCScreen({
  pcName = 'cavelinux',
  pcConnected,
  filesPermission = 'allowed',
  sortBy = 'name',
  onChangeSort,
  onBack,
  onOpenTab,
  onDownloadEntries,
  onRequestPermission,
  onOpenDisconnected,
  onToast,
}) {
  const liveEnabled = isLiveBackendAvailable()
  const [pathStack, setPathStack] = useState([liveEnabled ? '/' : '/Documents'])
  const [liveState, setLiveState] = useState({ path: '', entries: null, loading: false })
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState([])

  const currentPath = pathStack[pathStack.length - 1] || '/'
  const folderLabel = currentPath === '/' ? 'Home' : currentPath.split('/').filter(Boolean).pop()

  useEffect(() => {
    let active = true
    if (!pcConnected || !liveEnabled) {
      return undefined
    }
    Promise.resolve().then(() => {
      if (active) setLiveState((prev) => ({ ...prev, loading: true }))
    })
    fetchPcFiles(currentPath)
      .then((res) => {
        if (!active) return
        setLiveState({
          path: currentPath,
          entries: Array.isArray(res?.entries) ? res.entries : null,
          loading: false,
        })
      })
      .catch((err) => {
        if (!active) return
        setLiveState({ path: currentPath, entries: null, loading: false })
        onToast?.(err?.message || 'Could not list PC directory')
      })
    return () => {
      active = false
    }
  }, [currentPath, pcConnected, liveEnabled, onToast])

  const openFolder = (targetPath) => {
    setSelectedIds([])
    setPathStack((prev) => [...prev, targetPath])
  }

  const stepUp = () => {
    setSelectedIds([])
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
  const rawEntries = useMemo(
    () => (Array.isArray(liveEntries) ? liveEntries : liveEnabled ? [] : (PC_DIRECTORY_TREE[currentPath] || [])),
    [liveEntries, liveEnabled, currentPath]
  )

  const sortedEntries = useMemo(() => {
    const copy = [...rawEntries]
    copy.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1
      if (sortBy === 'size') return (b.bytes || 0) - (a.bytes || 0)
      if (sortBy === 'date') return (b.modifiedAt || 0) - (a.modifiedAt || 0)
      return a.name.localeCompare(b.name)
    })
    return copy
  }, [rawEntries, sortBy])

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

  return (
    <div className="m2-overlay" data-screen="files-pc">
      <div className="m2-sky m2-sky--sheet">
        <header className="m2-header">
          <AppButton variant="plain" className="m2-icon-btn" aria-label="Back" onClick={onBack}>
            <ChevronLeft size={20} strokeWidth={1.8} />
          </AppButton>
          <AppButton
            variant="plain"
            className="m3-header-center"
            onClick={stepUp}
            aria-label={`Current folder ${pcName}, ${folderLabel}. Tap to go up`}
          >
            <h1>PC files</h1>
            <p>{pcName}, {folderLabel}</p>
          </AppButton>
          <span className="m3-header-spacer" aria-hidden="true" />
        </header>

        <main className="m2-scroll m2-scroll--sheet m2-scroll--overlay">
          <Phase3Segmented
            label="Files sections"
            value="pc"
            onChange={(next) => {
              if (next === 'transfers') onOpenTab('files')
              else if (next === 'nearby') onOpenTab('nearby')
            }}
            options={[
              { id: 'transfers', label: 'Transfers' },
              { id: 'pc', label: 'PC files' },
              { id: 'nearby', label: 'Nearby' },
            ]}
          />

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
          ) : loading ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="m3-skeleton" />
              <div className="m3-skeleton" />
              <div className="m3-skeleton" />
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <h2 className="m2-section-h2">Browse</h2>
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
                  <p style={{ fontSize: 15, fontWeight: 600 }}>Folder is empty</p>
                  <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
                    No files or subfolders in {folderLabel}.
                  </p>
                  <AppButton variant="plain" className="m3-btn m3-btn--secondary" style={{ marginTop: 12 }} onClick={stepUp}>
                    Go back up
                  </AppButton>
                </div>
              ) : (
                <div className="m2-group m3-group">
                  {sortedEntries.map((entry) => {
                    const isFolder = entry.type === 'folder'
                    const isSelected = selectedIds.includes(entry.id)
                    return (
                      <div key={entry.id} className="m2-row">
                        <span className="m2-row-ic">
                          {isFolder ? (
                            <Folder size={18} strokeWidth={1.8} />
                          ) : entry.kind === 'image' ? (
                            <ImageIcon size={18} strokeWidth={1.8} />
                          ) : (
                            <FileText size={18} strokeWidth={1.8} />
                          )}
                        </span>
                        <span className="m2-row-copy">
                          <b>{entry.name}</b>
                          <span className="m3-tabular">{entry.meta}</span>
                        </span>

                        {isFolder ? (
                          <AppButton
                            variant="plain"
                            className="m3-row-trail"
                            onClick={() => openFolder(entry.targetPath || entry.path)}
                          >
                            Open
                          </AppButton>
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
                            onClick={() => onDownloadEntries([entry])}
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
    </div>
  )
}
