import { useMemo, useRef, useState } from 'react'
import { Check, Image as ImageIcon, Play, WifiOff } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Phase2Switch } from '../phase2/Phase2Primitives.jsx'
import { PermissionGateCard, Phase3Segmented, Phase3SkyShell } from './Phase3Chrome.jsx'

export default function PhotosScreen({
  pcName = 'cavelinux',
  pcConnected,
  photos = [],
  photosAccess = 'allowed',
  stripPhotoLocation = true,
  onBack,
  onChangeStripLocation,
  onRequestPhotoPermission,
  onOpenPhotoSettings,
  onRefreshPhotos,
  onSendSelectedPhotos,
  onOpenDisconnected,
  onToast,
}) {
  const [filter, setFilter] = useState('all')
  const [selectedIds, setSelectedIds] = useState([])
  const [selectionMode, setSelectionMode] = useState(false)
  const [sendSheetOpen, setSendSheetOpen] = useState(false)
  const longPressRef = useRef(null)

  const filteredPhotos = useMemo(() => {
    if (filter === 'all') return photos
    return photos.filter((p) => p.category === filter)
  }, [photos, filter])

  const handleFilterChange = (nextFilter) => {
    setFilter(nextFilter)
    // Preserve selection only for items visible in the next filter per SPEC.md
    const nextVisible = new Set(
      photos
        .filter((p) => nextFilter === 'all' || p.category === nextFilter)
        .map((p) => p.id)
    )
    setSelectedIds((prev) => prev.filter((id) => nextVisible.has(id)))
  }

  const togglePhoto = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const startLongPress = () => {
    longPressRef.current = setTimeout(() => {
      setSelectionMode(true)
    }, 380)
  }

  const cancelLongPress = () => {
    if (longPressRef.current) {
      clearTimeout(longPressRef.current)
      longPressRef.current = null
    }
  }

  const selectedItems = filteredPhotos.filter((p) => selectedIds.includes(p.id))
  const count = selectedItems.length

  const handleConfirmSend = () => {
    if (count === 0) return
    onSendSelectedPhotos(selectedItems, { stripLocation: stripPhotoLocation })
    setSendSheetOpen(false)
    setSelectedIds([])
    setSelectionMode(false)
  }

  return (
    <Phase3SkyShell
      title="Photos"
      subtitle="Visible on your PC"
      onBack={onBack}
      screenName="photos"
      rightAction={
        selectionMode || count > 0 ? (
          <AppButton
            variant="plain"
            className="m2-icon-btn"
            style={{ width: 'auto', padding: '0 10px', fontSize: 12, fontWeight: 600 }}
            onClick={() => setSelectedIds(filteredPhotos.map((p) => p.id))}
          >
            Select all
          </AppButton>
        ) : (
          <span className="m3-header-spacer" aria-hidden="true" />
        )
      }
      footer={
        <footer className="m3-bottom-bar">
          {count > 0 && (
            <AppButton
              variant="plain"
              className="m3-btn m3-btn--secondary"
              style={{ flex: 'none', padding: '0 16px' }}
              onClick={() => {
                setSelectedIds([])
                setSelectionMode(false)
              }}
            >
              Clear
            </AppButton>
          )}
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--primary"
            disabled={count === 0 || (photosAccess !== 'allowed' && photosAccess !== 'limited')}
            aria-live="polite"
            onClick={() => setSendSheetOpen(true)}
          >
            {count > 0 ? `Send ${count} selected` : 'Send selected'}
          </AppButton>
        </footer>
      }
    >
      <Phase3Segmented
        label="Photo categories"
        value={filter}
        onChange={handleFilterChange}
        options={[
          { id: 'all', label: 'All' },
          { id: 'camera', label: 'Camera' },
          { id: 'screenshots', label: 'Screenshots' },
          { id: 'videos', label: 'Videos' },
        ]}
      />

      {(photosAccess === 'unasked' || photosAccess === 'denied') && (
        <PermissionGateCard
          title="Allow Photos and videos on this phone"
          body="Open Android App Settings -> Permissions -> Photos and videos and select Always allow all so every photo shows here and on your PC."
          denied={photosAccess === 'denied'}
          onGrant={onRequestPhotoPermission}
          onOpenSettings={onOpenPhotoSettings || onRequestPhotoPermission}
        />
      )}

      {photosAccess === 'limited' && (
        <div className="m3-banner m3-banner--info" role="status">
          <ImageIcon size={18} strokeWidth={1.8} color="#0A5FE0" style={{ flex: 'none' }} />
          <span className="m3-banner-copy">
            <b>Limited photo access</b>
            <span>Only selected photos are visible. Set Photos and videos to Always allow all in phone settings.</span>
          </span>
          <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
            {onRefreshPhotos && (
              <AppButton variant="plain" className="m3-row-trail" onClick={onRefreshPhotos}>
                Refresh
              </AppButton>
            )}
            <AppButton
              variant="plain"
              className="m3-row-trail"
              onClick={onOpenPhotoSettings || onRequestPhotoPermission}
            >
              Allow all
            </AppButton>
          </div>
        </div>
      )}

      {!pcConnected && (
        <div className="m3-banner m3-banner--warn" role="status">
          <WifiOff size={18} strokeWidth={1.8} color="#8A5A00" style={{ flex: 'none' }} />
          <span className="m3-banner-copy">
            <b>{pcName} is offline</b>
            <span>Selected photos will queue with Send when reconnected.</span>
          </span>
          <AppButton variant="plain" className="m3-row-trail" onClick={onOpenDisconnected}>
            Reconnect
          </AppButton>
        </div>
      )}

      {(photosAccess === 'allowed' || photosAccess === 'limited') && (
        filteredPhotos.length === 0 ? (
          <div className="m2-group m3-group" style={{ padding: 22, textAlign: 'center' }}>
            <ImageIcon size={24} strokeWidth={1.8} color="#5B6270" style={{ margin: '0 auto 8px' }} />
            <p style={{ fontSize: 15, fontWeight: 600 }}>No items in {filter}</p>
            <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
              Take a photo or switch back to All to select items.
            </p>
          </div>
        ) : (
          <div className="m3-photo-grid" role="grid" aria-label="Photo grid">
            {filteredPhotos.map((item) => {
              const selected = selectedIds.includes(item.id)
              return (
                <AppButton
                  key={item.id}
                  variant="plain"
                  role="gridcell"
                  aria-selected={selected}
                  aria-label={`${item.fileName}, ${item.dateLabel}, ${item.type}${selected ? ', selected' : ''}`}
                  className={`m3-photo-tile${selected ? ' is-selected' : ''}`}
                  style={{ background: item.bg, position: 'relative', overflow: 'hidden' }}
                  onPointerDown={startLongPress}
                  onPointerUp={cancelLongPress}
                  onPointerCancel={cancelLongPress}
                  onClick={() => togglePhoto(item.id)}
                >
                  {item.thumbUrl && (
                    <img
                      src={item.thumbUrl}
                      alt={item.fileName || 'Photo'}
                      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  )}
                  {selected && (
                    <span className="m3-photo-check" aria-hidden="true">
                      <Check size={14} strokeWidth={2.4} />
                    </span>
                  )}
                  {item.type === 'video' && (
                    <span className="m3-photo-video-badge" aria-hidden="true">
                      <Play size={10} strokeWidth={2.2} fill="#FFFFFF" />
                      <span>{item.durationLabel}</span>
                    </span>
                  )}
                </AppButton>
              )
            })}
          </div>
        )
      )}

      {sendSheetOpen && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Send selected photos">
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">Send {count} {count === 1 ? 'item' : 'items'} to {pcName}</h2>
            <p style={{ fontSize: 12, color: '#5B6270' }}>
              Destination: {pcName} · Phone photos. Originals stay on this phone.
            </p>
            <div className="m2-group m3-group">
              <div className="m2-row">
                <span className="m2-row-copy">
                  <b>Remove location data</b>
                  <span>Strip GPS EXIF metadata before sending</span>
                </span>
                <Phase2Switch
                  label="Remove location data"
                  checked={stripPhotoLocation}
                  onToggle={(next) => {
                    onChangeStripLocation(next)
                    onToast(next ? 'Location metadata will be stripped' : 'Sending with original metadata')
                  }}
                />
              </div>
            </div>
            <div className="m3-action-row">
              <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => setSendSheetOpen(false)}>
                Cancel
              </AppButton>
              <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={handleConfirmSend}>
                {pcConnected ? 'Send now' : 'Send when reconnected'}
              </AppButton>
            </div>
          </div>
        </div>
      )}
    </Phase3SkyShell>
  )
}

