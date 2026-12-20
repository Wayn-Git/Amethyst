import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowsClockwise,
  Camera,
  CheckSquare,
  DownloadSimple,
  FileText,
  Image as ImageIcon,
  Play,
} from '@phosphor-icons/react'
import AppButton from '../../components/ui/AppButton.jsx'
import { runNativePhoneCommand } from '../phoneHubClient.js'

function formatDateGroup(ts) {
  const d = new Date(Number(ts || 0))
  if (Number.isNaN(d.getTime()) || !ts) return 'Recent'
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return 'Today'
  const yest = new Date(now)
  yest.setDate(now.getDate() - 1)
  if (d.toDateString() === yest.toDateString()) return 'Yesterday'
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
}

function formatDurationMs(ms) {
  const totalSec = Math.max(0, Math.round(Number(ms || 0) / 1000))
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${m}:${s < 10 ? '0' : ''}${s}`
}

export default function PhonePhotosSection({
  activeDevice,
  phonePerms,
  onAskPermission,
  onTakePhoto,
  onScanDoc,
  onNotice,
  onError,
  onRefreshTransfers,
}) {
  const [album, setAlbum] = useState('')
  const [albums, setAlbums] = useState([])
  const [total, setTotal] = useState(0)
  const [items, setItems] = useState([])
  const [thumbs, setThumbs] = useState({})
  const [loading, setLoading] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState([])
  const [previewItem, setPreviewItem] = useState(null)
  const loadingThumbsRef = useRef(new Set())

  const nativeId = activeDevice?.nativeDevice?.id

  const loadPhotos = useCallback(async (wantedAlbum = album) => {
    if (!nativeId || !activeDevice?.nativeDevice?.permissions?.phone) return
    setLoading(true)
    try {
      const payload = wantedAlbum ? { limit: 72, album: wantedAlbum } : { limit: 72 }
      const res = await runNativePhoneCommand(nativeId, 'photos.list', payload, 12000)
      if (Array.isArray(res?.items)) setItems(res.items)
      if (Array.isArray(res?.albums)) setAlbums(res.albums)
      if (typeof res?.total === 'number') setTotal(res.total)
    } catch (err) {
      onError?.(err.message || 'Could not load photos')
    } finally {
      setLoading(false)
    }
  }, [nativeId, activeDevice, album, onError])

  useEffect(() => {
    Promise.resolve().then(() => loadPhotos(album))
  }, [album, loadPhotos])

  // Lazily batch-load JPEG thumbnails via photos.thumbnail (max 4 concurrent)
  useEffect(() => {
    if (!nativeId || items.length === 0) return
    let cancelled = false
    const pending = items.filter((it) => it.id && !thumbs[it.id] && !loadingThumbsRef.current.has(it.id)).slice(0, 36)
    if (pending.length === 0) return

    let idx = 0
    const worker = async () => {
      while (!cancelled && idx < pending.length) {
        const cur = pending[idx++]
        if (!cur?.id) continue
        loadingThumbsRef.current.add(cur.id)
        try {
          const res = await runNativePhoneCommand(nativeId, 'photos.thumbnail', { id: cur.id, size: 220 }, 10000)
          if (!cancelled && res?.ok && res?.dataUrl) {
            setThumbs((prev) => ({ ...prev, [cur.id]: res.dataUrl }))
          }
        } catch {
          // Skip unavailable thumbnail
        }
      }
    }
    Promise.all([worker(), worker(), worker(), worker()])
    return () => { cancelled = true }
  }, [items, nativeId, thumbs])

  const grouped = useMemo(() => {
    const map = new Map()
    for (const item of items) {
      const label = formatDateGroup(item.modified)
      if (!map.has(label)) map.set(label, [])
      map.get(label).push(item)
    }
    return Array.from(map.entries())
  }, [items])

  const handleDownloadSelected = async () => {
    if (!nativeId || selectedIds.length === 0) return
    const targets = items.filter((it) => selectedIds.includes(it.id) && it.contentUri)
    let count = 0
    for (const item of targets) {
      try {
        await runNativePhoneCommand(nativeId, 'files.download', { uri: item.contentUri }, 25000)
        count++
      } catch (err) {
        onError?.(err.message || `Failed saving ${item.name}`)
      }
    }
    if (count > 0) {
      onNotice?.(`Saved ${count} item${count === 1 ? '' : 's'} to Transfers`)
      onRefreshTransfers?.()
      setSelecting(false)
      setSelectedIds([])
    }
  }

  return (
    <section className="ph-photos-shell" aria-label="Phone photos gallery">
      <aside className="nl-card ph-albums-rail">
        <div className="nl-head">
          <h2>Albums</h2>
          <AppButton variant="plain" className="ph-icon-btn" title="Refresh gallery" onClick={() => loadPhotos(album)} disabled={loading}>
            <ArrowsClockwise size={15} />
          </AppButton>
        </div>
        <div className="ph-album-list">
          <AppButton
            variant="plain"
            className={`ph-album-row${album === '' ? ' is-active' : ''}`}
            onClick={() => setAlbum('')}
          >
            <div className="ph-album-meta">
              <b>All photos</b>
              <span className="nl-muted">{total || items.length}</span>
            </div>
          </AppButton>
          {albums.map((alb) => (
            <AppButton
              key={alb.name}
              variant="plain"
              className={`ph-album-row${album === alb.name ? ' is-active' : ''}`}
              onClick={() => setAlbum(alb.name)}
            >
              <div className="ph-album-meta">
                <b className="ph-truncate">{alb.name}</b>
                <span className="nl-muted">{alb.count}</span>
              </div>
            </AppButton>
          ))}
        </div>
      </aside>

      <div className="nl-card ph-photos-main">
        <div className="nl-head">
          <div>
            <h2>{album || 'All photos'}</h2>
            <span className="nl-muted">{items.length} loaded</span>
          </div>
          <div className="nl-bar">
            <AppButton variant="plain" className="nl-soft" onClick={onTakePhoto}>
              <Camera size={15} /> Take photo
            </AppButton>
            <AppButton variant="plain" className="nl-soft" onClick={onScanDoc}>
              <FileText size={15} /> Scan document
            </AppButton>
            <AppButton
              variant="plain"
              className={selecting ? 'nl-dark' : 'nl-soft'}
              onClick={() => {
                setSelecting((s) => !s)
                setSelectedIds([])
              }}
            >
              <CheckSquare size={15} /> {selecting ? 'Done' : 'Select'}
            </AppButton>
            {selecting && selectedIds.length > 0 && (
              <AppButton variant="plain" className="nl-dark" onClick={handleDownloadSelected}>
                <DownloadSimple size={15} /> Save {selectedIds.length}
              </AppButton>
            )}
          </div>
        </div>

        {phonePerms && !phonePerms.media && (
          <div className="nl-notice" style={{ marginBottom: 14 }}>
            <span>Photos/Media permission is off on phone.</span>
            <AppButton variant="plain" className="nl-act" onClick={() => onAskPermission('media', 'Allow media permission to view photos.')}>
              Prompt phone
            </AppButton>
          </div>
        )}

        {items.length === 0 ? (
          <div className="ph-empty-box">
            <ImageIcon size={32} weight="duotone" />
            <p className="nl-muted">{loading ? 'Loading phone gallery…' : 'No photos found in this album.'}</p>
          </div>
        ) : (
          <div className="ph-photo-groups">
            {grouped.map(([dateLabel, groupItems]) => (
              <div key={dateLabel}>
                <div className="ph-group-heading">{dateLabel}</div>
                <div className="ph-photo-grid">
                  {groupItems.map((it) => {
                    const thumb = thumbs[it.id]
                    const checked = selectedIds.includes(it.id)
                    return (
                      <AppButton
                        key={`${it.kind}-${it.id}`}
                        variant="plain"
                        className={`ph-photo-cell${checked ? ' is-selected' : ''}`}
                        onClick={() => {
                          if (selecting) {
                            setSelectedIds((prev) => (prev.includes(it.id) ? prev.filter((x) => x !== it.id) : [...prev, it.id]))
                          } else {
                            setPreviewItem({ ...it, thumb })
                          }
                        }}
                      >
                        {thumb ? (
                          <img src={thumb} alt={it.name} loading="lazy" />
                        ) : (
                          <span className="ph-photo-placeholder">{it.name?.slice(0, 14) || '…'}</span>
                        )}
                        {it.kind === 'video' && (
                          <span className="ph-video-badge">
                            <Play size={10} weight="fill" /> {formatDurationMs(it.durationMs)}
                          </span>
                        )}
                      </AppButton>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {previewItem && (
        <div className="nl-modal-backdrop" role="dialog" aria-modal="true" aria-label={previewItem.name || 'Photo preview'}>
          <div className="nl-modal">
            <div className="nl-head">
              <h2>{previewItem.name}</h2>
              <div className="nl-bar">
                {previewItem.contentUri && (
                  <AppButton
                    variant="plain"
                    className="nl-dark"
                    onClick={async () => {
                      try {
                        await runNativePhoneCommand(nativeId, 'files.download', { uri: previewItem.contentUri }, 25000)
                        onNotice?.(`Saved ${previewItem.name} to Transfers`)
                        onRefreshTransfers?.()
                      } catch (err) {
                        onError?.(err.message || 'Download failed')
                      }
                    }}
                  >
                    <DownloadSimple size={15} /> Download full-res
                  </AppButton>
                )}
                <AppButton variant="plain" className="nl-act" onClick={() => setPreviewItem(null)}>Close</AppButton>
              </div>
            </div>
            {(thumbs[previewItem.id] || previewItem.thumb) && (
              <img src={thumbs[previewItem.id] || previewItem.thumb} alt={previewItem.name} style={{ width: '100%', borderRadius: 16 }} />
            )}
          </div>
        </div>
      )}
    </section>
  )
}
