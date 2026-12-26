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

function syncLabel(ts) {
  if (!ts) return 'Synced just now'
  const sec = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (sec < 45) return 'Synced just now'
  const mins = Math.max(1, Math.round(sec / 60))
  if (mins < 60) return `Synced ${mins} min ago`
  return `Synced ${Math.round(mins / 60)} h ago`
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

function normalizeAlbumLabel(name) {
  const raw = String(name || '').trim()
  if (!raw) return ''
  const low = raw.toLowerCase()
  if (low === 'download' || low === 'downloads') return 'Downloads'
  return raw
}

function StorageSummaryCard({ storage }) {
  const totalBytes = Number(storage?.totalBytes || 0)
  const usedBytes = Number(storage?.usedBytes || 0)
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return null
  const pct = Math.max(0, Math.min(100, Math.round((usedBytes / totalBytes) * 100)))
  return (
    <div className="phx-bcard phx-storage-card">
      <div className="phx-storage-head">
        <span>Internal Storage</span>
        <b>{pct}%</b>
      </div>
      <div className="phx-storage-bar" aria-hidden="true">
        <div className="phx-storage-fill" style={{ transform: `scaleX(${pct / 100})` }} />
      </div>
      <span className="phx-storage-sub">{formatSize(usedBytes) || '0 B'} of {formatSize(totalBytes)}</span>
    </div>
  )
}

function PhotosCollagePreview({
  previewImages = [],
  icon = 'photos',
  title,
  text,
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondary,
}) {
  const slots = [
    { key: 'hero', icon: 'image', mod: 'is-hero' },
    { key: 'top', icon: 'camera', mod: 'is-accent' },
    { key: 'mid', icon: 'film', mod: '' },
    { key: 'wide', icon: 'photos', mod: 'is-wide' },
    { key: 'corner', icon: 'scan', mod: '' },
  ]
  return (
    <div className="phx-photos-collage-hero">
      <div className="phx-collage-mosaic" aria-hidden="true">
        {slots.map((slot, idx) => {
          const realImg = previewImages[idx]
          return (
            <div key={slot.key} className={`phx-collage-tile ${slot.mod}${realImg ? ' has-img' : ''}`}>
              {realImg ? (
                <img src={realImg} alt="" loading="lazy" />
              ) : (
                <Icon name={slot.icon} size={idx === 0 ? 24 : 17} strokeWidth={1.75} />
              )}
            </div>
          )
        })}
      </div>
      <div className="phx-collage-copy">
        <span className="phx-empty-icon" aria-hidden="true">
          <Icon name={icon} size={20} strokeWidth={1.75} />
        </span>
        <h2>{title}</h2>
        {text ? <p className="phx-mut">{text}</p> : null}
        {(actionLabel || secondaryLabel) && (
          <div className="phx-actions-row">
            {actionLabel && onAction && (
              <button type="button" className="phx-p" onClick={onAction}>{actionLabel}</button>
            )}
            {secondaryLabel && onSecondary && (
              <button type="button" className="phx-b" onClick={onSecondary}>{secondaryLabel}</button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function PhotosPanel() {
  const ctx = usePhoneHub()
  const {
    activeDevice, online, phonePerms, phoneStatus, askPermission, photoSelectMode, setPhotoSelectMode,
    openCamera, setNotice, setError, refreshTransfers, navigate, copyText, photos: homePhotos,
  } = ctx
  const nativeId = activeDevice?.nativeDevice?.id
  const canPhone = Boolean(nativeId && activeDevice?.nativeDevice?.permissions?.phone)
  const canQuery = Boolean(canPhone && online)

  const [album, setAlbum] = useState('')
  const [albums, setAlbums] = useState([])
  const [total, setTotal] = useState(0)
  const [filteredTotal, setFilteredTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [items, setItems] = useState([])
  const [thumbs, setThumbs] = useState({})
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [lastSyncedAt, setLastSyncedAt] = useState(() => Date.now())
  const [mediaAccessState, setMediaAccessState] = useState('unknown')
  const [selectedIds, setSelectedIds] = useState([])
  const [saving, setSaving] = useState(false)
  const [featuredId, setFeaturedId] = useState('')
  const [previewId, setPreviewId] = useState('')
  const [previewThumbs, setPreviewThumbs] = useState({})
  const [previewLoading, setPreviewLoading] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(true)
  const [tick, setTick] = useState(0)
  const loadingThumbsRef = useRef(new Set())
  const thumbsRef = useRef({})
  thumbsRef.current = thumbs
  const prevMediaPermsRef = useRef({
    media: Boolean(phonePerms?.media),
    limited: Boolean(phonePerms?.mediaLimited),
    full: Boolean(phonePerms?.mediaFull),
    canPhone,
  })

  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), 30000)
    return () => window.clearInterval(timer)
  }, [])

  const loadPhotos = useCallback(async (wantedAlbum = '', { offset = 0, append = false, force = false } = {}) => {
    if (!canPhone) {
      setItems([])
      setAlbums([])
      setTotal(0)
      setFilteredTotal(0)
      setHasMore(false)
      setLoading(false)
      setLoadingMore(false)
      setLoadError('')
      return
    }
    if (!online) {
      if (!append) setItems([])
      setLoading(false)
      setLoadingMore(false)
      setLoadError('Phone is offline. Reconnect from Home to load photos.')
      return
    }
    if (append) setLoadingMore(true)
    else setLoading(true)
    setLoadError('')
    if (!append) loadingThumbsRef.current.clear()
    try {
      const payload = wantedAlbum
        ? { limit: 120, offset, album: wantedAlbum }
        : { limit: 120, offset }
      const res = await runNativePhoneCommand(nativeId, 'photos.list', payload, 15000, { force })
      if (res?.requiresPermission) {
        setItems([])
        setHasMore(false)
        setMediaAccessState('denied')
        setLoadError('Photos and videos access is off on your phone. Open Amethyst on your phone -> Permissions -> Photos and videos -> Always allow all.')
        return
      }
      setMediaAccessState(res?.limited ? 'limited' : 'full')
      if (Array.isArray(res?.items)) {
        setItems((prev) => {
          if (!append) return res.items
          const seen = new Set(prev.map((x) => x.id))
          const extra = res.items.filter((x) => x?.id && !seen.has(x.id))
          return [...prev, ...extra]
        })
      }
      if (Array.isArray(res?.albums)) setAlbums(res.albums)
      if (typeof res?.total === 'number') setTotal(res.total)
      if (typeof res?.filteredTotal === 'number') setFilteredTotal(res.filteredTotal)
      setHasMore(Boolean(res?.hasMore))
      setLastSyncedAt(Date.now())
    } catch (err) {
      if (!append) setItems([])
      setLoadError(err?.message || 'Could not load photos')
    } finally {
      setLoading(false)
      setLoadingMore(false)
    }
  }, [canPhone, nativeId, online])

  useEffect(() => {
    Promise.resolve().then(() => loadPhotos(album))
  }, [album, loadPhotos])

  useEffect(() => {
    const prev = prevMediaPermsRef.current
    const curMedia = Boolean(phonePerms?.media)
    const curLimited = Boolean(phonePerms?.mediaLimited)
    const curFull = Boolean(phonePerms?.mediaFull)
    const curCanPhone = Boolean(canPhone)
    prevMediaPermsRef.current = {
      media: curMedia,
      limited: curLimited,
      full: curFull,
      canPhone: curCanPhone,
    }
    const upgradedToFull = (prev.limited && !curLimited && curMedia) || (!prev.full && curFull)
    const becameGranted = (!prev.media && curMedia) || (!prev.canPhone && curCanPhone)
    if ((becameGranted || upgradedToFull) && online) {
      loadPhotos(album)
    }
  }, [phonePerms?.media, phonePerms?.mediaLimited, phonePerms?.mediaFull, canPhone, online, album, loadPhotos])

  useEffect(() => {
    if (!photoSelectMode) setSelectedIds([])
  }, [photoSelectMode])

  useEffect(() => {
    if (items.length === 0) {
      if (featuredId) setFeaturedId('')
      return
    }
    if (!featuredId || !items.some((it) => it.id === featuredId)) {
      setFeaturedId(items[0].id)
    }
  }, [items, featuredId])

  const normalizedAlbums = useMemo(() => {
    const merged = new Map()
    for (const alb of albums) {
      if (!alb) continue
      const label = normalizeAlbumLabel(alb.name || alb.bucket)
      if (!label) continue
      const query = String(alb.bucket || alb.name || label).trim()
      const count = Number(alb.count) || 0
      const coverId = String(alb.coverId || '').trim()
      const existing = merged.get(label)
      if (existing) {
        existing.count += count
        if (!existing.coverId && coverId) existing.coverId = coverId
      } else {
        merged.set(label, { label, query, count, coverId })
      }
    }
    return Array.from(merged.values())
  }, [albums])

  const activeAlbumLabel = useMemo(() => {
    if (!album) return 'All photos'
    const match = normalizedAlbums.find((a) => a.query === album || a.label === album)
    return match ? match.label : normalizeAlbumLabel(album)
  }, [album, normalizedAlbums])

  const collagePreviewImages = useMemo(() => {
    const urls = []
    for (const it of items) {
      const u = it?.id ? thumbs[it.id] : ''
      if (u && !urls.includes(u) && urls.length < 5) urls.push(u)
    }
    if (urls.length < 5) {
      for (const alb of normalizedAlbums) {
        const u = alb.coverId ? thumbs[alb.coverId] : ''
        if (u && !urls.includes(u) && urls.length < 5) urls.push(u)
      }
    }
    if (urls.length < 5) {
      for (const val of Object.values(thumbs)) {
        if (val && !urls.includes(val) && urls.length < 5) urls.push(val)
      }
    }
    if (urls.length < 5 && Array.isArray(homePhotos)) {
      for (const ph of homePhotos) {
        if (ph?.thumbUrl && !urls.includes(ph.thumbUrl) && urls.length < 5) {
          urls.push(ph.thumbUrl)
        }
      }
    }
    return urls
  }, [items, normalizedAlbums, thumbs, homePhotos])

  useEffect(() => {
    if (!nativeId || !online) return undefined
    const coverIds = normalizedAlbums.map((a) => a.coverId).filter(Boolean)
    const gridIds = items.map((it) => it.id).filter(Boolean).slice(0, 80)
    const pendingIds = Array.from(new Set([...coverIds, ...gridIds]))
      .filter((id) => id && !thumbsRef.current[id] && !loadingThumbsRef.current.has(id))
    if (pendingIds.length === 0) return undefined
    let cancelled = false
    let idx = 0
    const worker = async () => {
      while (!cancelled && idx < pendingIds.length) {
        const targetId = pendingIds[idx++]
        if (!targetId) continue
        loadingThumbsRef.current.add(targetId)
        try {
          const res = await runNativePhoneCommand(nativeId, 'photos.thumbnail', { id: targetId, size: 320 }, 10000)
          if (!cancelled && res?.ok && res?.dataUrl) {
            thumbsRef.current = { ...thumbsRef.current, [targetId]: res.dataUrl }
            setThumbs((prev) => ({ ...prev, [targetId]: res.dataUrl }))
          } else {
            loadingThumbsRef.current.delete(targetId)
          }
        } catch {
          loadingThumbsRef.current.delete(targetId)
        }
      }
    }
    Promise.all([worker(), worker(), worker(), worker()])
    return () => { cancelled = true }
  }, [items, normalizedAlbums, nativeId, online])

  const grouped = useMemo(() => {
    const map = new Map()
    for (const item of items) {
      const label = formatDateLabel(item.dateTaken || item.modified)
      if (!map.has(label)) map.set(label, [])
      map.get(label).push(item)
    }
    return Array.from(map.entries())
  }, [items])

  const featuredItem = useMemo(
    () => items.find((it) => it.id === featuredId) || items[0] || null,
    [items, featuredId],
  )
  const featuredData = featuredItem
    ? previewThumbs[featuredItem.id] || thumbs[featuredItem.id] || ''
    : ''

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

  const activeHiResTarget = previewItem || featuredItem

  useEffect(() => {
    if (!activeHiResTarget || !nativeId || !online) return undefined
    if (previewThumbs[activeHiResTarget.id] || activeHiResTarget.kind === 'video') return undefined
    let active = true
    if (previewItem) Promise.resolve().then(() => { if (active) setPreviewLoading(true) })
    runNativePhoneCommand(nativeId, 'photos.thumbnail', { id: activeHiResTarget.id, size: 640 }, 12000)
      .then((res) => {
        if (!active) return
        if (res?.ok && res?.dataUrl) {
          setPreviewThumbs((prev) => ({ ...prev, [activeHiResTarget.id]: res.dataUrl }))
        }
      })
      .catch(() => {})
      .finally(() => { if (active) setPreviewLoading(false) })
    return () => { active = false }
  }, [activeHiResTarget, previewItem, previewThumbs, nativeId, online])

  const stepFeatured = useCallback((delta) => {
    if (items.length < 2) return
    setFeaturedId((cur) => {
      const idx = items.findIndex((it) => it.id === cur)
      const base = idx >= 0 ? idx : 0
      const next = (base + delta + items.length) % items.length
      return items[next].id
    })
  }, [items])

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
      <PhotosCollagePreview
        previewImages={collagePreviewImages}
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
      <PhotosCollagePreview
        previewImages={collagePreviewImages}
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
      <PhotosCollagePreview
        previewImages={collagePreviewImages}
        icon="wifi_off"
        title="Phone is offline"
        text="Reconnect your phone from Home to browse photos and files."
        actionLabel="Reconnect"
        onAction={() => navigate('home')}
      />
    )
  }

  const selectedSet = new Set(selectedIds)
  const featuredMetaParts = featuredItem
    ? [
      formatDateTime(featuredItem.dateTaken || featuredItem.modified),
      featuredItem.width && featuredItem.height ? `${featuredItem.width} × ${featuredItem.height}` : '',
      formatSize(featuredItem.size),
    ].filter(Boolean).join(' · ')
    : ''

  return (
    <div className="phx-photos-split">
      {/* Left Sidebar: Albums & Internal Storage */}
      <aside className="phx-col phx-photos-sidebar" aria-label="Albums">
        <div className="phx-photos-sb-head">
          <h2>Albums</h2>
          <button
            type="button"
            className="phx-box-ib"
            aria-label="Refresh albums"
            title="Refresh albums"
            disabled={loading || !canQuery}
            onClick={() => loadPhotos(album, { force: true })}
          >
            <Icon name={loading ? 'loader' : 'refresh'} size={15} />
          </button>
        </div>

        <nav className="phx-albums" aria-label="Photo albums">
          <button
            type="button"
            className={`phx-album-row${album === '' ? ' is-active' : ''}`}
            onClick={() => setAlbum('')}
          >
            <span className="phx-album-lead">
              <span className="phx-album-thumb phx-album-collage" aria-hidden="true">
                {[0, 1, 2, 3].map((idx) => {
                  const miniSrc = collagePreviewImages[idx]
                  return (
                    <span key={idx} className="phx-album-collage-cell">
                      {miniSrc ? <img src={miniSrc} alt="" loading="lazy" /> : null}
                    </span>
                  )
                })}
              </span>
              <span className="phx-ellipsis">All photos</span>
            </span>
            <span className="phx-album-cnt">{total || items.length}</span>
          </button>
          {normalizedAlbums.map((alb) => {
            const coverSrc = (alb.coverId && thumbs[alb.coverId])
              || (() => {
                const hit = items.find((it) => normalizeAlbumLabel(it.folder || it.bucket) === alb.label && thumbs[it.id])
                return hit ? thumbs[hit.id] : ''
              })()
            const active = album === alb.query || activeAlbumLabel === alb.label
            return (
              <button
                key={alb.label}
                type="button"
                className={`phx-album-row${active ? ' is-active' : ''}`}
                onClick={() => setAlbum(alb.query)}
              >
                <span className="phx-album-lead">
                  <span className="phx-album-thumb" aria-hidden="true">
                    {coverSrc ? (
                      <img src={coverSrc} alt="" loading="lazy" />
                    ) : (
                      <Icon name="folder" size={13} strokeWidth={1.8} />
                    )}
                  </span>
                  <span className="phx-ellipsis">{alb.label}</span>
                </span>
                <span className="phx-album-cnt">{alb.count}</span>
              </button>
            )
          })}
        </nav>

        <StorageSummaryCard storage={phoneStatus?.storage} />
      </aside>

      {/* Right Main Stage */}
      <div className="phx-photos-stage">
        {photoSelectMode && (
          <div className="phx-bcard phx-photos-select-bar" role="status">
            <div className="phx-photos-select-left">
              <b>{selectedIds.length} selected</b>
              {items.length > 0 && (
                <button
                  type="button"
                  className="phx-lnk"
                  onClick={() => setSelectedIds(selectedIds.length === items.length ? [] : items.map((it) => it.id))}
                >
                  {selectedIds.length === items.length ? 'Clear' : 'Select all shown'}
                </button>
              )}
            </div>
            <div className="phx-row-actions">
              <button
                type="button"
                className="phx-p phx-btn-sm"
                disabled={selectedIds.length === 0 || saving}
                onClick={handleSaveSelected}
              >
                <Icon name="download" size={14} /> {saving ? 'Saving…' : 'Save to PC'}
              </button>
              <button
                type="button"
                className="phx-b phx-btn-sm"
                onClick={() => { setPhotoSelectMode(false); setSelectedIds([]) }}
              >
                Done
              </button>
            </div>
          </div>
        )}

        {(mediaAccessState === 'denied' || (phonePerms && !phonePerms.media)) && (
          <div className="phx-select-bar">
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
              <button type="button" className="phx-b phx-btn-sm" onClick={() => loadPhotos(album)}>Refresh</button>
            </div>
          </div>
        )}

        {(mediaAccessState === 'limited' || phonePerms?.mediaLimited) && (
          <div className="phx-select-bar">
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
              <button type="button" className="phx-b phx-btn-sm" onClick={() => loadPhotos(album)}>Refresh</button>
            </div>
          </div>
        )}

        {loading && items.length === 0 ? (
          <PhotosCollagePreview
            previewImages={collagePreviewImages}
            icon="photos"
            title="Loading photos…"
            text="Reading albums and thumbnails from your phone."
          />
        ) : loadError && items.length === 0 ? (
          <PhotosCollagePreview
            previewImages={collagePreviewImages}
            icon="photos"
            title="Could not load photos"
            text={loadError}
            actionLabel="Try again"
            onAction={() => loadPhotos(album)}
          />
        ) : items.length === 0 ? (
          <PhotosCollagePreview
            previewImages={collagePreviewImages}
            icon="photos"
            title="No photos found"
            text={album ? 'This album has no photos yet.' : 'Photos and videos on your phone appear here.'}
            actionLabel="Take a photo"
            onAction={() => openCamera({ mode: 'photo', source: 'phone' })}
            secondaryLabel="Scan document"
            onSecondary={() => openCamera({ mode: 'scan', source: 'phone' })}
          />
        ) : (
          <>
            {/* Featured Preview Card */}
            {featuredItem && (
              <div className="phx-bcard phx-featured-photo-card">
                <div className="phx-featured-photo-head">
                  <div className="phx-featured-photo-title">
                    <h2>{featuredItem.name || 'Photo'}</h2>
                    <span className="phx-featured-folder-tag">
                      {normalizeAlbumLabel(featuredItem.folder || featuredItem.bucket || activeAlbumLabel)}
                    </span>
                  </div>
                  <div className="phx-featured-photo-nav">
                    {featuredMetaParts && <span className="phx-featured-meta">{featuredMetaParts}</span>}
                    <button
                      type="button"
                      className="phx-box-ib"
                      aria-label="Previous item"
                      disabled={items.length < 2}
                      onClick={() => stepFeatured(-1)}
                    >
                      <Icon name="chevron_left" size={17} />
                    </button>
                    <button
                      type="button"
                      className="phx-box-ib"
                      aria-label="Next item"
                      disabled={items.length < 2}
                      onClick={() => stepFeatured(1)}
                    >
                      <Icon name="chevron_right" size={17} />
                    </button>
                  </div>
                </div>

                <div className="phx-featured-frame">
                  {featuredData ? (
                    <img src={featuredData} alt={featuredItem.name || 'Featured photo'} />
                  ) : (
                    <div className="phx-featured-placeholder">
                      <Icon name={featuredItem.kind === 'video' ? 'film' : 'image'} size={28} />
                    </div>
                  )}
                  {featuredItem.kind === 'video' && (
                    <div className="phx-featured-video-badge">
                      <Icon name="play" size={13} />
                      <span>{formatDurationMs(featuredItem.durationMs)}</span>
                    </div>
                  )}
                </div>

                <div className="phx-featured-acts">
                  <div className="phx-featured-acts-left">
                    <button type="button" className="phx-p phx-btn-sm" onClick={() => handleCopyOne(featuredItem)}>
                      <Icon name="copy" size={14} />
                      <span>Copy</span>
                    </button>
                    <button
                      type="button"
                      className="phx-b phx-btn-sm"
                      disabled={!featuredItem.contentUri}
                      onClick={() => handleSaveOne(featuredItem)}
                    >
                      <Icon name="download" size={14} />
                      <span>Save to PC</span>
                    </button>
                    <button
                      type="button"
                      className="phx-b phx-btn-sm"
                      onClick={() => setPreviewId(featuredItem.id)}
                    >
                      <Icon name="external" size={14} />
                      <span>Open in Photos</span>
                    </button>
                    <button
                      type="button"
                      className="phx-b phx-btn-sm"
                      onClick={() => { setDetailsOpen(true); setPreviewId(featuredItem.id) }}
                    >
                      <Icon name="info" size={14} />
                      <span>Details</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Active Album Bar */}
            <div className="phx-photos-grid-bar">
              <div className="phx-photos-grid-bar-left">
                <h3>{activeAlbumLabel}</h3>
                <span>
                  {loading
                    ? 'Loading…'
                    : `${items.length}${(album ? filteredTotal : total) > items.length ? ` of ${album ? filteredTotal : total}` : ''} items`}
                </span>
              </div>
              <span className="phx-sync-ts" key={`${lastSyncedAt}-${tick}`}>{syncLabel(lastSyncedAt)}</span>
            </div>

            {/* Date-Grouped Media Grid */}
            <div className="phx-photos-groups">
              {grouped.map(([label, groupItems]) => (
                <div className="phx-photo-group" key={label}>
                  <h4 className="phx-photo-group-date">{label}</h4>
                  <div className="phx-photo-grid">
                    {groupItems.map((it) => {
                      const thumb = thumbs[it.id]
                      const selected = selectedSet.has(it.id)
                      const isFeatured = featuredItem?.id === it.id && !photoSelectMode
                      return (
                        <button
                          key={`${it.kind || 'item'}-${it.id}`}
                          type="button"
                          className={`phx-photo-cell${selected ? ' is-selected' : ''}${isFeatured ? ' is-featured' : ''}`}
                          aria-label={`${it.name || (it.kind === 'video' ? 'Video' : 'Photo')}${it.kind === 'video' ? ', video' : ''}`}
                          onClick={() => {
                            if (photoSelectMode) toggleSelect(it.id)
                            else setFeaturedId(it.id)
                          }}
                          onDoubleClick={() => {
                            if (!photoSelectMode) setPreviewId(it.id)
                          }}
                        >
                          <div className="phx-photo-cell-thumb">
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
                          </div>
                          <div className="phx-photo-cell-meta">
                            <span className="phx-photo-cell-name">{it.name || 'Item'}</span>
                            <span className="phx-photo-cell-size">{formatSize(it.size) || ''}</span>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>

            {hasMore && items.length > 0 && (
              <div style={{ display: 'flex', justifyContent: 'center', marginTop: 6 }}>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  disabled={loadingMore}
                  onClick={() => loadPhotos(album, { offset: items.length, append: true })}
                >
                  <Icon name={loadingMore ? 'loader' : 'plus'} size={14} />
                  {loadingMore ? 'Loading more…' : 'Load more photos'}
                </button>
              </div>
            )}
          </>
        )}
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
                  {previewIndex + 1} of {items.length} in {activeAlbumLabel}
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
                  <Icon name="chevron_right" size={18} />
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
                  <div className="phx-detail-row"><span>Folder</span><b>{normalizeAlbumLabel(previewItem.folder || previewItem.bucket || activeAlbumLabel) || 'Not reported'}</b></div>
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
  const { activeDevice, online, phonePerms, phoneStatus, askPermission, navigate, setNotice, setError, refreshTransfers } = ctx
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

  const prevFilesPermRef = useRef({
    allFiles: Boolean(phonePerms?.allFiles),
    canPhone,
  })

  useEffect(() => {
    Promise.resolve().then(() => load(''))
  }, [load])

  useEffect(() => {
    const prev = prevFilesPermRef.current
    const curAllFiles = Boolean(phonePerms?.allFiles)
    const curCanPhone = Boolean(canPhone)
    prevFilesPermRef.current = { allFiles: curAllFiles, canPhone: curCanPhone }
    if (((!prev.allFiles && curAllFiles) || (!prev.canPhone && curCanPhone)) && online) {
      load(path)
    }
  }, [phonePerms?.allFiles, canPhone, online, path, load])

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

  const statusText = loading
    ? 'Loading folder…'
    : !phonePerms?.allFiles && entries.length === 0
      ? 'Waiting for folder access'
      : `${filtered.length} ${filtered.length === 1 ? 'item' : 'items'}`

  return (
    <div className="phx-files-split">
      {/* Left Main Column */}
      <section className="phx-files-main-col" aria-label="Phone files">
        <div className="phx-search-wrap phx-files-search">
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

        <div className="phx-files-crumb-bar">
          <nav className="phx-files-crumbs" aria-label="Folder path">
            <button
              type="button"
              className="phx-p phx-btn-sm"
              onClick={() => load('')}
            >
              <Icon name="folder" size={15} />
              <span>Phone storage</span>
            </button>
            {segments.map((seg, idx) => (
              <span key={`${seg}-${idx}`} className="phx-files-crumb-seg">
                <span>/</span>
                <button
                  type="button"
                  className={`phx-b phx-btn-sm${idx === segments.length - 1 ? ' is-on' : ''}`}
                  onClick={() => goToSegment(idx)}
                >
                  {seg}
                </button>
              </span>
            ))}
          </nav>

          <div className="phx-files-crumb-right">
            <span className="phx-sync-ts">{statusText}</span>
            {segments.length > 0 && (
              <button type="button" className="phx-b phx-btn-sm" onClick={goUp}>
                <Icon name="back" size={14} /> Up
              </button>
            )}
            <button
              type="button"
              className="phx-box-ib"
              aria-label="Refresh phone files"
              title="Refresh folder"
              disabled={loading || !canQuery}
              onClick={() => load(path)}
            >
              <Icon name={loading ? 'loader' : 'refresh'} size={15} />
            </button>
          </div>
        </div>

        {loading && entries.length === 0 ? (
          <div className="phx-bcard phx-files-empty-card">
            <span className="phx-empty-dashed-ico"><Icon name="loader" size={20} /></span>
            <b>Loading files…</b>
            <span>Reading this folder from your phone.</span>
          </div>
        ) : loadError ? (
          <div className="phx-bcard phx-files-empty-card">
            <span className="phx-empty-dashed-ico"><Icon name="folder_open" size={20} /></span>
            <b>Could not read this folder</b>
            <span>{loadError}</span>
            <button type="button" className="phx-p phx-btn-sm" onClick={() => load(path)}>Try again</button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="phx-bcard phx-files-empty-card">
            <span className="phx-empty-dashed-ico"><Icon name="folder_open" size={20} /></span>
            <b>{search ? 'No matching files' : 'This folder is empty'}</b>
            <span>
              {search
                ? 'Try a different file name.'
                : 'Files shared by the Amethyst Android app in this folder appear here.'}
            </span>
            {!search && !phonePerms?.allFiles && (
              <button
                type="button"
                className="phx-p phx-btn-sm"
                style={{ marginTop: 4 }}
                onClick={() => askPermission('all_files', 'Allow file access in Amethyst to browse shared storage.')}
              >
                <Icon name="folder_open" size={15} />
                <span>Prompt file access</span>
              </button>
            )}
          </div>
        ) : (
          <div className="phx-bcard phx-list-group-card">
            {filtered.map((entry, idx) => {
              const folder = isFolderEntry(entry)
              const name = basename(entry.name || entry.path || entry.uri)
              const uri = entry.uri || entry.path || entry.contentUri || ''
              return (
                <div className="phx-file-row" key={entry.uri || entry.path || `${name}-${idx}`}>
                  <div className="phx-file-row-left">
                    <span className="phx-file-row-ico">
                      <Icon name={folder ? 'folder' : 'file'} size={18} />
                    </span>
                    <div className="phx-file-row-meta">
                      <b>{name}</b>
                      <span>
                        {folder
                          ? 'Folder'
                          : [formatSize(entry.size), entry.modified ? formatNotifyTime(entry.modified) : ''].filter(Boolean).join(' · ') || 'File'}
                      </span>
                    </div>
                  </div>
                  <div className="phx-file-row-acts">
                    {folder ? (
                      <button type="button" className="phx-b phx-btn-sm" onClick={() => handleOpen(entry)}>
                        <span>Open</span>
                        <Icon name="chevron_right" size={14} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="phx-b phx-btn-sm"
                        disabled={!uri || busyUri === uri || !online}
                        onClick={() => handleDownload(entry)}
                      >
                        <Icon name="download" size={14} />
                        <span>{busyUri === uri ? 'Saving…' : 'Download'}</span>
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* Right Sidebar: Downloads & Where files come from */}
      <aside className="phx-files-aside" aria-label="Phone files details">
        <div className="phx-bcard phx-aside-info-card">
          <h2>Downloads</h2>
          <p>
            Files downloaded from the phone are saved to the Amethyst Transfers folder on this PC and appear in Share, Transfers.
          </p>
          <div className="phx-acts">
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
        </div>

        <div className="phx-bcard phx-aside-info-card">
          <h2>Where files come from</h2>
          <p>
            The phone bridge browses folders shared inside Amethyst on your phone. Photos and videos live in the Photos tab.
          </p>
        </div>

        <StorageSummaryCard storage={phoneStatus?.storage} />
      </aside>
    </div>
  )
}

export default function PhoneHubPhotosSection() {
  const {
    photoTab, setPhotoTab, photoSelectMode, setPhotoSelectMode, openCamera, activeDevice, online,
  } = usePhoneHub()

  return (
    <div className="phx-view phx-subview phx-photos-view">
      {/* Full-Width Page Header */}
      <header className="phx-page-head">
        <div className="phx-page-head-title">
          <h1>Photos and files</h1>
          <p className="phx-mut">Folders, photos and the files on your phone</p>
        </div>
        <div className="phx-page-head-actions">
          <div className="phx-tabs" role="tablist" aria-label="Media view mode">
            <button
              type="button"
              role="tab"
              aria-selected={photoTab === 'photos'}
              className={photoTab === 'photos' ? 'is-sel' : ''}
              onClick={() => setPhotoTab('photos')}
            >
              Photos
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={photoTab === 'files'}
              className={photoTab === 'files' ? 'is-sel' : ''}
              onClick={() => { setPhotoTab('files'); setPhotoSelectMode(false) }}
            >
              Files
            </button>
          </div>
          <button
            type="button"
            className="phx-b phx-btn-sm"
            disabled={!activeDevice || !online}
            onClick={() => openCamera({ mode: 'photo', source: 'phone' })}
          >
            <Icon name="camera" size={15} />
            <span>Take a photo</span>
          </button>
          <button
            type="button"
            className="phx-b phx-btn-sm"
            disabled={!activeDevice || !online}
            onClick={() => openCamera({ mode: 'scan', source: 'phone' })}
          >
            <Icon name="scan" size={15} />
            <span>Scan document</span>
          </button>
          {photoTab === 'photos' && (
            <button
              type="button"
              className={`phx-b phx-btn-sm${photoSelectMode ? ' is-on' : ''}`}
              aria-pressed={photoSelectMode}
              disabled={!activeDevice || !online}
              onClick={() => setPhotoSelectMode((v) => !v)}
            >
              <Icon name={photoSelectMode ? 'x' : 'check'} size={15} />
              <span>{photoSelectMode ? 'Done' : 'Select'}</span>
            </button>
          )}
        </div>
      </header>

      {photoTab === 'files' ? <FilesPanel /> : <PhotosPanel />}
    </div>
  )
}
