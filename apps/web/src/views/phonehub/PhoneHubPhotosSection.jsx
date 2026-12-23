import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { runNativePhoneCommand } from '../phoneHubClient.js'
import {
  formatDateLabel,
  formatDurationMs,
  formatNotifyTime,
  formatSize,
} from './phonehubUtils.js'

function formatDateTime(ts) {
  const n = Number(ts)
  if (!Number.isFinite(n) || n <= 0) return 'Not reported'
  return new Date(n).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function mimeLabel(item) {
  const name = String(item?.name || '').toLowerCase()
  const ext = name.includes('.') ? name.split('.').pop() : ''
  if (item?.kind === 'video') return ext ? `${ext.toUpperCase()} video` : 'Video'
  if (ext === 'png') return 'PNG image'
  if (ext === 'webp') return 'WebP image'
  if (ext === 'gif') return 'GIF image'
  if (ext === 'heic' || ext === 'heif') return 'HEIC image'
  if (ext === 'jpg' || ext === 'jpeg') return 'JPEG image'
  return ext ? `${ext.toUpperCase()} image` : 'Image'
}

function dataUrlToBlob(dataUrl) {
  const [head, body] = String(dataUrl).split(',')
  const mimeMatch = /data:([^;]+)/.exec(head || '')
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg'
  const binary = atob(body || '')
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

function basename(path) {
  const raw = String(path || '').split(/[\\/]/).filter(Boolean).pop() || 'Item'
  try { return decodeURIComponent(raw.split('?')[0]) } catch { return raw }
}

function isFolderEntry(entry) {
  if (!entry) return false
  return Boolean(entry.dir || entry.isDir || entry.is_directory || entry.type === 'dir' || entry.kind === 'folder')
}

function PhotosPanel() {
  const ctx = usePhoneHub()
  const {
    activeDevice, online, phonePerms, askPermission, photoSelectMode, setPhotoSelectMode,
    openCamera, setNotice, setError, refreshTransfers, navigate, copyText,
  } = ctx
  const nativeId = activeDevice?.nativeDevice?.id
  const canPhone = Boolean(nativeId && activeDevice?.nativeDevice?.permissions?.phone)
  const canQuery = Boolean(canPhone && online)

  const [album, setAlbum] = useState('')
  const [albums, setAlbums] = useState([])
  const [total, setTotal] = useState(0)
  const [items, setItems] = useState([])
  const [thumbs, setThumbs] = useState({})
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [mediaAccessState, setMediaAccessState] = useState('unknown')
  const [selectedIds, setSelectedIds] = useState([])
  const [saving, setSaving] = useState(false)
  const [previewId, setPreviewId] = useState('')
  const [previewThumbs, setPreviewThumbs] = useState({})
  const [previewLoading, setPreviewLoading] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(true)
  const loadingThumbsRef = useRef(new Set())
  const thumbsRef = useRef({})
  thumbsRef.current = thumbs

  const loadPhotos = useCallback(async (wantedAlbum = '') => {
    if (!canPhone) {
      setItems([])
      setAlbums([])
      setTotal(0)
      setLoading(false)
      setLoadError('')
      return
    }
    if (!online) {
      setItems([])
      setLoading(false)
      setLoadError('Phone is offline. Reconnect from Home to load photos.')
      return
    }
    setLoading(true)
    setLoadError('')
    try {
      const payload = wantedAlbum ? { limit: 240, album: wantedAlbum } : { limit: 240 }
      const res = await runNativePhoneCommand(nativeId, 'photos.list', payload, 12000)
      if (res?.requiresPermission) {
        setItems([])
        setMediaAccessState('denied')
        setLoadError('Photos and videos access is off on your phone. Open Amethyst on your phone -> Permissions -> Photos and videos -> Always allow all.')
        return
      }
      setMediaAccessState(res?.limited ? 'limited' : 'full')
      if (Array.isArray(res?.items)) setItems(res.items)
      if (Array.isArray(res?.albums)) setAlbums(res.albums)
      if (typeof res?.total === 'number') setTotal(res.total)
    } catch (err) {
      setItems([])
      setLoadError(err?.message || 'Could not load photos')
    } finally {
      setLoading(false)
    }
  }, [canPhone, nativeId, online])

  useEffect(() => {
    Promise.resolve().then(() => loadPhotos(album))
  }, [album, loadPhotos])

  useEffect(() => {
    if (!photoSelectMode) setSelectedIds([])
  }, [photoSelectMode])

  useEffect(() => {
    if (!nativeId || !online || items.length === 0) return undefined
    let cancelled = false
    const pending = items
      .filter((it) => it.id && !thumbsRef.current[it.id] && !loadingThumbsRef.current.has(it.id))
      .slice(0, 80)
    if (pending.length === 0) return undefined
    let idx = 0
    const worker = async () => {
      while (!cancelled && idx < pending.length) {
        const cur = pending[idx++]
        if (!cur?.id) continue
        loadingThumbsRef.current.add(cur.id)
        try {
          const res = await runNativePhoneCommand(nativeId, 'photos.thumbnail', { id: cur.id, size: 320 }, 10000)
          if (!cancelled && res?.ok && res?.dataUrl) {
            thumbsRef.current = { ...thumbsRef.current, [cur.id]: res.dataUrl }
            setThumbs((prev) => ({ ...prev, [cur.id]: res.dataUrl }))
          }
        } catch {
          // One unavailable thumbnail does not block the rest of the grid.
        }
      }
    }
    Promise.all([worker(), worker(), worker(), worker()])
    return () => { cancelled = true }
  }, [items, nativeId, online])

  const grouped = useMemo(() => {
    const map = new Map()
    for (const item of items) {
      const label = formatDateLabel(item.modified)
      if (!map.has(label)) map.set(label, [])
      map.get(label).push(item)
    }
    return Array.from(map.entries())
  }, [items])

  const previewItem = useMemo(
    () => items.find((it) => it.id === previewId) || null,
    [items, previewId],
  )
  const previewIndex = useMemo(
    () => items.findIndex((it) => it.id === previewId),
    [items, previewId],
  )
  const previewData = previewItem
    ? previewThumbs[previewItem.id] || thumbs[previewItem.id] || ''
    : ''

  useEffect(() => {
    if (!previewItem || !nativeId || !online) return undefined
    if (previewThumbs[previewItem.id] || previewItem.kind === 'video') return undefined
    let active = true
    Promise.resolve().then(() => { if (active) setPreviewLoading(true) })
    runNativePhoneCommand(nativeId, 'photos.thumbnail', { id: previewItem.id, size: 512 }, 12000)
      .then((res) => {
        if (!active) return
        if (res?.ok && res?.dataUrl) {
          setPreviewThumbs((prev) => ({ ...prev, [previewItem.id]: res.dataUrl }))
        }
      })
      .catch(() => {})
      .finally(() => { if (active) setPreviewLoading(false) })
    return () => { active = false }
  }, [previewItem, previewThumbs, nativeId, online])

  const stepPreview = useCallback((delta) => {
    if (items.length < 2) return
    setPreviewId((cur) => {
      const idx = items.findIndex((it) => it.id === cur)
      if (idx < 0) return cur
      const next = (idx + delta + items.length) % items.length
      return items[next].id
    })
  }, [items])

  useEffect(() => {
    if (!previewItem) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') setPreviewId('')
      else if (e.key === 'ArrowLeft') stepPreview(-1)
      else if (e.key === 'ArrowRight') stepPreview(1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [previewItem, stepPreview])

  const toggleSelect = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const saveItem = useCallback(async (item, { silent = false } = {}) => {
    if (!nativeId || !online || !item?.contentUri) {
      throw new Error('This item has no downloadable URI.')
    }
    await runNativePhoneCommand(nativeId, 'files.download', { uri: item.contentUri }, 25000)
    if (!silent) setNotice(`Saved ${item.name || 'item'} to Transfers`)
    refreshTransfers?.()
  }, [nativeId, online, refreshTransfers, setNotice])

  const handleSaveSelected = async () => {
    if (!nativeId || selectedIds.length === 0 || saving) return
    const targets = items.filter((it) => selectedIds.includes(it.id) && it.contentUri)
    if (targets.length === 0) {
      setError('Selected items have no downloadable URI.')
      return
    }
    setSaving(true)
    let count = 0
    for (const item of targets) {
      try {
        await saveItem(item, { silent: true })
        count += 1
      } catch (err) {
        setError(err?.message || `Failed saving ${item.name || 'item'}`)
      }
    }
    setSaving(false)
    if (count > 0) {
      setNotice(`Saved ${count} item${count === 1 ? '' : 's'} to Transfers`)
      setPhotoSelectMode(false)
      setSelectedIds([])
    }
  }

  const handleSaveOne = async (item) => {
    try {
      await saveItem(item)
    } catch (err) {
      setError(err?.message || 'Download failed')
    }
  }

  const handleCopyOne = async (item) => {
    const data = previewThumbs[item.id] || thumbs[item.id] || ''
    if (!data) {
      copyText(item.name || item.contentUri || 'Phone photo', 'Copied file name')
      return
    }
    try {
      if (item.kind !== 'video' && navigator.clipboard?.write && typeof window.ClipboardItem === 'function') {
        const blob = dataUrlToBlob(data)
        await navigator.clipboard.write([new window.ClipboardItem({ [blob.type]: blob })])
        setNotice('Image copied to clipboard')
        return
      }
      throw new Error('Image clipboard is unavailable')
    } catch {
      copyText(item.name || item.contentUri || 'Phone photo', 'Copied file name')
    }
  }

  const handleOpenOne = (item) => {
    const data = previewThumbs[item.id] || thumbs[item.id] || ''
    if (!data) {
      setNotice('Preview is not ready yet. Save to PC to open the original.')
      return
    }
    try {
      const blob = dataUrlToBlob(data)
      const url = URL.createObjectURL(blob)
      window.open(url, '_blank', 'noopener,noreferrer')
      window.setTimeout(() => URL.revokeObjectURL(url), 60000)
    } catch {
      setError('Could not open this preview.')
    }
  }

  if (!activeDevice) {
    return (
      <EmptyState
        icon="photos"
        title="No photos yet"
        text="Connect a paired phone with photo access to browse albums, inspect photos and save them to this PC."
        actionLabel="Connect a phone"
        onAction={() => navigate('pair')}
      />
    )
  }

  if (!canPhone) {
    return (
      <EmptyState
        compact
        icon="shield"
        title="Phone access is off"
        text="Enable phone access for this paired device in Settings, Devices."
        actionLabel="Open Devices"
        onAction={() => navigate('settings', { settingsCategory: 'Devices' })}
      />
    )
  }

  if (!online) {
    return (
      <EmptyState
        icon="wifi_off"
        title="Phone is offline"
        text="Reconnect your phone from Home to browse photos and files."
        actionLabel="Reconnect"
        onAction={() => navigate('home')}
      />
    )
  }

  const selectedSet = new Set(selectedIds)

  return (
    <div className="phx-view">
      {photoSelectMode && (
        <div className="phx-select-bar">
          <span>{selectedIds.length === 0 ? 'Select photos to save to this PC.' : `${selectedIds.length} selected`}</span>
          <div className="phx-row-actions">
            {items.length > 0 && (
              <button
                type="button"
                className="phx-b phx-btn-sm"
                onClick={() => setSelectedIds(selectedIds.length === items.length ? [] : items.map((it) => it.id))}
              >
                {selectedIds.length === items.length ? 'Clear' : 'Select all'}
              </button>
            )}
            <button
              type="button"
              className="phx-b phx-btn-sm"
              onClick={() => { setPhotoSelectMode(false); setSelectedIds([]) }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="phx-p phx-btn-sm"
              disabled={selectedIds.length === 0 || saving}
              onClick={handleSaveSelected}
            >
              <Icon name="download" size={14} /> {saving ? 'Saving…' : `Save ${selectedIds.length || ''}`.trim()}
            </button>
          </div>
        </div>
      )}

      {(mediaAccessState === 'denied' || (phonePerms && !phonePerms.media)) && (
        <div className="phx-select-bar" style={{ marginBottom: 10 }}>
          <span>
            Photos access is off on {activeDevice?.label || 'your phone'}. Prompt the phone and set Photos and videos to Always allow all.
          </span>
          <div className="phx-row-actions">
            <button
              type="button"
              className="phx-p phx-btn-sm"
              onClick={() => askPermission('media', 'Open Amethyst App Settings -> Permissions -> Photos and videos -> Always allow all.')}
            >
              Prompt phone
            </button>
            <button
              type="button"
              className="phx-b phx-btn-sm"
              onClick={() => loadPhotos(album)}
            >
              Refresh
            </button>
          </div>
        </div>
      )}

      {(mediaAccessState === 'limited' || phonePerms?.mediaLimited) && (
        <div className="phx-select-bar" style={{ marginBottom: 10 }}>
          <span>
            Limited photo access on {activeDevice?.label || 'your phone'}: only selected photos appear. Switch to Always allow all in phone settings.
          </span>
          <div className="phx-row-actions">
            <button
              type="button"
              className="phx-b phx-btn-sm"
              onClick={() => askPermission('media', 'Switch Photos and videos to Always allow all so all photos appear on PC.')}
            >
              Allow all on phone
            </button>
            <button
              type="button"
              className="phx-b phx-btn-sm"
              onClick={() => loadPhotos(album)}
            >
              Refresh
            </button>
          </div>
        </div>
      )}

      <div className="phx-split-photos" style={{ alignItems: 'start' }}>
        <aside className="phx-col" aria-label="Albums" style={{ gap: 8 }}>
          <div className="phx-hd" style={{ marginBottom: 0 }}>
            <h2>Albums</h2>
            <button
              type="button"
              className="phx-icon-btn"
              aria-label="Refresh gallery"
              title="Refresh gallery"
              disabled={loading || !canQuery}
              onClick={() => loadPhotos(album)}
            >
              <Icon name={loading ? 'loader' : 'refresh'} size={15} />
            </button>
          </div>
          <div className="phx-albums">
            <button
              type="button"
              className={`phx-album-row${album === '' ? ' is-active' : ''}`}
              onClick={() => setAlbum('')}
            >
              <span>All photos</span>
              <span className="phx-mut">{total || items.length}</span>
            </button>
            {albums.map((alb) => (
              <button
                key={alb.name}
                type="button"
                className={`phx-album-row${album === alb.name ? ' is-active' : ''}`}
                onClick={() => setAlbum(alb.name)}
              >
                <span className="phx-ellipsis">{alb.name}</span>
                <span className="phx-mut">{alb.count}</span>
              </button>
            ))}
          </div>
        </aside>

        <section className="phx-sec" aria-label="Photos">
          <div className="phx-toolbar is-between" style={{ marginBottom: 8 }}>
            <div className="phx-t" style={{ overflow: 'visible' }}>
              <b style={{ fontSize: 'var(--phx-fs-h2)' }}>{album || 'All photos'}</b>
              <span className="phx-mut">
                {loading ? 'Loading…' : `${items.length} shown${total && total > items.length ? ` of ${total}` : ''}`}
              </span>
            </div>
            <button
              type="button"
              className={`phx-b phx-btn-sm${photoSelectMode ? ' is-on' : ''}`}
              aria-pressed={photoSelectMode}
              disabled={items.length === 0 && !photoSelectMode}
              onClick={() => setPhotoSelectMode((v) => !v)}
            >
              <Icon name={photoSelectMode ? 'x' : 'check'} size={14} /> {photoSelectMode ? 'Done' : 'Select'}
            </button>
          </div>

          {loading && items.length === 0 ? (
            <EmptyState compact icon="photos" title="Loading photos…" text="Reading albums and thumbnails from your phone." />
          ) : loadError && items.length === 0 ? (
            <EmptyState
              compact
              icon="photos"
              title="Could not load photos"
              text={loadError}
              actionLabel="Try again"
              onAction={() => loadPhotos(album)}
            />
          ) : items.length === 0 ? (
            <EmptyState
              compact
              icon="photos"
              title="No photos found"
              text={album ? 'This album has no photos yet.' : 'Photos and videos on your phone appear here.'}
              actionLabel="Take a photo"
              onAction={() => openCamera({ mode: 'photo', source: 'phone' })}
            />
          ) : (
            grouped.map(([label, groupItems]) => (
              <div className="phx-photo-group" key={label}>
                <p className="phx-gh">{label}</p>
                <div className="phx-photo-grid">
                  {groupItems.map((it) => {
                    const thumb = thumbs[it.id]
                    const selected = selectedSet.has(it.id)
                    return (
                      <button
                        key={`${it.kind || 'item'}-${it.id}`}
                        type="button"
                        className={`phx-photo-cell${selected ? ' is-selected' : ''}`}
                        aria-label={`${it.name || (it.kind === 'video' ? 'Video' : 'Photo')}${it.kind === 'video' ? ', video' : ''}`}
                        onClick={() => {
                          if (photoSelectMode) toggleSelect(it.id)
                          else setPreviewId(it.id)
                        }}
                      >
                        {thumb ? (
                          <img src={thumb} alt="" loading="lazy" />
                        ) : (
                          <Icon name={it.kind === 'video' ? 'film' : 'image'} size={22} />
                        )}
                        {photoSelectMode && (
                          <span className="phx-check-mark" aria-hidden="true">
                            {selected ? <Icon name="check" size={13} strokeWidth={2.4} /> : null}
                          </span>
                        )}
                        {it.kind === 'video' && (
                          <span className="phx-video-badge">
                            <Icon name="play" size={10} strokeWidth={2} /> {formatDurationMs(it.durationMs)}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))
          )}
        </section>
      </div>

      {previewItem && (
        <div
          className="phx-viewer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={previewItem.name || 'Photo preview'}
          onMouseDown={(e) => { if (e.target === e.currentTarget) setPreviewId('') }}
        >
          <div className="phx-viewer">
            <div className="phx-viewer-head">
              <button
                type="button"
                className="phx-icon-btn"
                aria-label="Close photo viewer"
                title="Close"
                onClick={() => setPreviewId('')}
              >
                <Icon name="x" size={16} />
              </button>
              <div className="phx-viewer-title">
                <b>{previewItem.name || 'Photo'}</b>
                <span>
                  {previewIndex + 1} of {items.length} in {album || 'All photos'}
                </span>
              </div>
              <div className="phx-viewer-actions">
                <button type="button" className="phx-b phx-btn-sm" onClick={() => handleCopyOne(previewItem)}>
                  <Icon name="copy" size={14} /> Copy
                </button>
                <button type="button" className="phx-b phx-btn-sm" onClick={() => handleOpenOne(previewItem)}>
                  <Icon name="external" size={14} /> Open
                </button>
                <button
                  type="button"
                  className="phx-p phx-btn-sm"
                  disabled={!previewItem.contentUri}
                  onClick={() => handleSaveOne(previewItem)}
                >
                  <Icon name="download" size={14} /> Save to PC
                </button>
                <button
                  type="button"
                  className={`phx-b phx-btn-sm${detailsOpen ? ' is-on' : ''}`}
                  aria-pressed={detailsOpen}
                  onClick={() => setDetailsOpen((v) => !v)}
                >
                  <Icon name="info" size={14} /> Details
                </button>
              </div>
            </div>

            <div className="phx-viewer-body" style={{ gridTemplateColumns: detailsOpen ? undefined : 'minmax(0, 1fr)' }}>
              <div className="phx-viewer-stage">
                {previewData ? (
                  <img src={previewData} alt={previewItem.name || 'Phone photo'} />
                ) : (
                  <div className="phx-viewer-empty">
                    <Icon name={previewItem.kind === 'video' ? 'film' : 'image'} size={30} />
                    <b>{previewLoading ? 'Loading preview…' : previewItem.kind === 'video' ? 'Video preview' : 'Preview unavailable'}</b>
                    <p className="phx-mut">
                      {previewItem.kind === 'video'
                        ? 'Save the video to Transfers to play it on this PC.'
                        : 'Save the item to this PC to view the original.'}
                    </p>
                  </div>
                )}
                <button
                  type="button"
                  className="phx-viewer-nav is-prev"
                  aria-label="Previous photo"
                  title="Previous"
                  disabled={items.length < 2}
                  onClick={() => stepPreview(-1)}
                >
                  <Icon name="chevron_left" size={18} />
                </button>
                <button
                  type="button"
                  className="phx-viewer-nav is-next"
                  aria-label="Next photo"
                  title="Next"
                  disabled={items.length < 2}
                  onClick={() => stepPreview(1)}
                >
                  <Icon name="chevron" size={18} />
                </button>
              </div>

              {detailsOpen && (
                <aside className="phx-viewer-info" aria-label="Photo details">
                  <h3>Details</h3>
                  <div className="phx-detail-row"><span>Name</span><b>{previewItem.name || 'Unnamed'}</b></div>
                  <div className="phx-detail-row"><span>{previewItem.dateTaken ? 'Taken' : 'Modified'}</span><b>{formatDateTime(previewItem.dateTaken || previewItem.modified)}</b></div>
                  {previewItem.width && previewItem.height ? (
                    <div className="phx-detail-row"><span>Resolution</span><b>{previewItem.width} × {previewItem.height}</b></div>
                  ) : null}
                  <div className="phx-detail-row"><span>Size</span><b>{formatSize(previewItem.size) || 'Not reported'}</b></div>
                  <div className="phx-detail-row"><span>Type</span><b>{mimeLabel(previewItem)}</b></div>
                  <div className="phx-detail-row"><span>Folder</span><b>{previewItem.bucket || album || 'Not reported'}</b></div>
                  {previewItem.kind === 'video' && previewItem.durationMs ? (
                    <div className="phx-detail-row"><span>Duration</span><b>{formatDurationMs(previewItem.durationMs)}</b></div>
                  ) : null}
                  <div className="phx-detail-row"><span>Location on phone</span><b>{previewItem.contentUri || 'Not reported'}</b></div>
                </aside>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function FilesPanel() {
  const ctx = usePhoneHub()
  const { activeDevice, online, phonePerms, askPermission, navigate, setNotice, setError, refreshTransfers } = ctx
  const nativeId = activeDevice?.nativeDevice?.id
  const canPhone = Boolean(nativeId && activeDevice?.nativeDevice?.permissions?.phone)
  const canQuery = Boolean(canPhone && online)

  const [entries, setEntries] = useState([])
  const [path, setPath] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [search, setSearch] = useState('')
  const [busyUri, setBusyUri] = useState('')

  const load = useCallback(async (nextPath = '') => {
    if (!canPhone) {
      setEntries([])
      setLoading(false)
      setLoadError('')
      return
    }
    if (!online) {
      setEntries([])
      setLoading(false)
      setLoadError('Phone is offline. Reconnect from Home to browse files.')
      return
    }
    setLoading(true)
    setLoadError('')
    try {
      const res = await runNativePhoneCommand(nativeId, 'files.list', { path: nextPath, limit: 200 }, 12000)
      const list = Array.isArray(res?.entries) ? res.entries : Array.isArray(res?.items) ? res.items : Array.isArray(res?.files) ? res.files : []
      setEntries(list)
      setPath(typeof res?.path === 'string' ? res.path : nextPath)
    } catch (err) {
      setLoadError(err?.message || 'Could not list phone files')
      setEntries([])
    } finally {
      setLoading(false)
    }
  }, [canPhone, nativeId, online])

  useEffect(() => {
    Promise.resolve().then(() => load(''))
  }, [load])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const rows = q ? entries.filter((e) => basename(e.name || e.path || e.uri).toLowerCase().includes(q)) : entries
    return [...rows].sort((a, b) => Number(isFolderEntry(b)) - Number(isFolderEntry(a)) || basename(a.name || a.path).localeCompare(basename(b.name || b.path)))
  }, [entries, search])

  const segments = useMemo(() => String(path || '').split(/[\\/]/).filter(Boolean), [path])

  const goToSegment = (index) => {
    const next = segments.slice(0, index + 1).join('/')
    load(next)
  }

  const goUp = () => {
    const parts = [...segments]
    parts.pop()
    load(parts.join('/'))
  }

  const handleOpen = (entry) => {
    if (!isFolderEntry(entry)) return
    const next = entry.path || entry.uri || (path ? `${path.replace(/\/$/, '')}/${entry.name}` : entry.name)
    load(next)
  }

  const handleDownload = async (entry) => {
    const uri = entry.uri || entry.path || entry.contentUri
    if (!uri || !nativeId || !online) return
    setBusyUri(uri)
    try {
      await runNativePhoneCommand(nativeId, 'files.download', { uri }, 25000)
      setNotice(`Saved ${basename(entry.name || entry.path)} to Transfers`)
      refreshTransfers?.()
    } catch (err) {
      setError(err?.message || 'Download failed')
    } finally {
      setBusyUri('')
    }
  }

  if (!activeDevice) {
    return (
      <EmptyState
        icon="files"
        title="No phone files"
        text="Connect a paired phone to browse the files it shares and download them to this PC."
        actionLabel="Connect a phone"
        onAction={() => navigate('pair')}
      />
    )
  }

  if (!canPhone) {
    return (
      <EmptyState
        compact
        icon="shield"
        title="Phone access is off"
        text="Enable phone access for this paired device in Settings, Devices."
        actionLabel="Open Devices"
        onAction={() => navigate('settings', { settingsCategory: 'Devices' })}
      />
    )
  }

  if (!online) {
    return (
      <EmptyState
        icon="wifi_off"
        title="Phone is offline"
        text="Reconnect your phone from Home to browse files on it."
        actionLabel="Reconnect"
        onAction={() => navigate('home')}
      />
    )
  }

  return (
    <div className="phx-lay phx-lay--wide">
      <section className="phx-sec" aria-label="Phone files">
        <div className="phx-search-wrap">
          <Icon name="search" size={16} />
          <input
            className="phx-srch"
            aria-label="Search this folder"
            placeholder="Search this folder"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button type="button" className="phx-ib is-sm phx-search-clear" aria-label="Clear search" onClick={() => setSearch('')}>
              <Icon name="x" size={14} />
            </button>
          )}
        </div>

        <div className="phx-hd" style={{ marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <nav className="phx-chip-row" aria-label="Folder path">
            <button
              type="button"
              className={`phx-filter-chip${segments.length === 0 ? ' is-on' : ''}`}
              onClick={() => load('')}
            >
              <Icon name="folder" size={14} /> Phone storage
            </button>
            {segments.map((seg, idx) => (
              <span key={`${seg}-${idx}`} className="phx-chip-row" style={{ gap: 3 }}>
                <Icon name="chevron" size={13} />
                <button
                  type="button"
                  className={`phx-filter-chip${idx === segments.length - 1 ? ' is-on' : ''}`}
                  onClick={() => goToSegment(idx)}
                >
                  {seg}
                </button>
              </span>
            ))}
          </nav>
          <div className="phx-row-actions">
            {segments.length > 0 && (
              <button type="button" className="phx-b phx-btn-sm" onClick={goUp}>
                <Icon name="back" size={14} /> Up
              </button>
            )}
            <button
              type="button"
              className="phx-icon-btn"
              aria-label="Refresh phone files"
              title="Refresh folder"
              disabled={loading || !canQuery}
              onClick={() => load(path)}
            >
              <Icon name={loading ? 'loader' : 'refresh'} size={15} />
            </button>
          </div>
        </div>

        <div className="phx-well">
          {loading && entries.length === 0 ? (
            <EmptyState compact icon="folder_open" title="Loading files…" text="Reading this folder from your phone." />
          ) : loadError ? (
            <EmptyState compact icon="folder_open" title="Could not read this folder" text={loadError} actionLabel="Try again" onAction={() => load(path)} />
          ) : filtered.length === 0 ? (
            <EmptyState
              compact
              icon="folder_open"
              title={search ? 'No matching files' : 'This folder is empty'}
              text={search ? 'Try a different file name.' : 'Files shared by the Amethyst Android app in this folder appear here.'}
            />
          ) : (
            filtered.map((entry, idx) => {
              const folder = isFolderEntry(entry)
              const name = basename(entry.name || entry.path || entry.uri)
              const uri = entry.uri || entry.path || entry.contentUri || ''
              return (
                <div className="phx-row" key={entry.uri || entry.path || `${name}-${idx}`}>
                  <span className="phx-ico"><Icon name={folder ? 'folder' : 'file'} size={17} /></span>
                  <div className="phx-t">
                    <b>{name}</b>
                    <span className="phx-mut">
                      {folder
                        ? 'Folder'
                        : [formatSize(entry.size), entry.modified ? formatNotifyTime(entry.modified) : ''].filter(Boolean).join(', ') || 'File'}
                    </span>
                  </div>
                  <div className="phx-row-actions">
                    {folder ? (
                      <button type="button" className="phx-b phx-btn-sm" onClick={() => handleOpen(entry)}>
                        Open
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="phx-b phx-btn-sm"
                        disabled={!uri || busyUri === uri || !online}
                        onClick={() => handleDownload(entry)}
                      >
                        <Icon name="download" size={14} /> {busyUri === uri ? 'Saving…' : 'Download'}
                      </button>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </section>

      <aside className="phx-col" aria-label="Phone files help">
        <section className="phx-well is-plain">
          <h2 style={{ marginBottom: 6 }}>Downloads</h2>
          <p className="phx-mut">
            Files downloaded from the phone are saved to the Amethyst Transfers folder on this PC and appear in Share, Transfers.
          </p>
          <div className="phx-actions-row">
            <button type="button" className="phx-b phx-btn-sm" onClick={() => load(path)}>Refresh folder</button>
            {!phonePerms?.allFiles && (
              <button
                type="button"
                className="phx-b phx-btn-sm"
                onClick={() => askPermission('all_files', 'Allow file access in Amethyst to browse shared storage.')}
              >
                Prompt file access
              </button>
            )}
          </div>
        </section>
        <section className="phx-well is-plain">
          <h2 style={{ marginBottom: 6 }}>Where files come from</h2>
          <p className="phx-mut">
            The phone bridge browses folders shared inside Amethyst on your phone. Photos and videos live in the Photos tab.
          </p>
        </section>
      </aside>
    </div>
  )
}

export default function PhoneHubPhotosSection() {
  const { photoTab } = usePhoneHub()
  return (
    <div className="phx-view">
      {photoTab === 'files' ? <FilesPanel /> : <PhotosPanel />}
    </div>
  )
}
