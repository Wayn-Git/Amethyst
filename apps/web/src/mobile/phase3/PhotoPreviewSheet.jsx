import { useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Folder, Image as ImageIcon, Play, Send, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { formatPhotoBytes } from './photosBridge.js'

export default function PhotoPreviewSheet({
  item,
  index = 0,
  totalCount = 1,
  selected = false,
  canSend = true,
  pcConnected = true,
  pcName = 'PC',
  requestHiResThumb,
  onToggleSelect,
  onSendOne,
  onPrev,
  onNext,
  onClose,
}) {
  const [hiResState, setHiResState] = useState({ id: '', url: '' })
  const swipeStartRef = useRef(null)

  useEffect(() => {
    if (!item) return undefined
    let active = true
    const nativeId = item.nativeId
    if (nativeId && typeof requestHiResThumb === 'function') {
      requestHiResThumb(nativeId, 960).then((url) => {
        if (!active || !url) return
        setHiResState({ id: item.id, url })
      })
    }
    return () => {
      active = false
    }
  }, [item, requestHiResThumb])

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose?.()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        onPrev?.()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        onNext?.()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, onPrev, onNext])

  if (!item) return null

  const previewUrl = (hiResState.id === item.id && hiResState.url) || item.thumbUrl || ''
  const sizeLabel = formatPhotoBytes(item.bytes)
  const dimsLabel = item.width > 0 && item.height > 0 ? `${item.width} × ${item.height}` : ''
  const timeLabel = item.tsMs
    ? new Date(item.tsMs).toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : item.dateLabel || ''

  const metaParts = [
    item.folder || 'Photos',
    timeLabel,
    dimsLabel,
    sizeLabel,
    item.type === 'video' && item.durationLabel ? `Video ${item.durationLabel}` : '',
  ].filter(Boolean)

  const hasPrev = index > 0
  const hasNext = index < totalCount - 1

  const handleStagePointerDown = (e) => {
    swipeStartRef.current = { x: e.clientX, y: e.clientY }
  }

  const handleStagePointerUp = (e) => {
    const start = swipeStartRef.current
    swipeStartRef.current = null
    if (!start) return
    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0 && hasNext) onNext?.()
      else if (dx > 0 && hasPrev) onPrev?.()
    }
  }

  return (
    <div
      className="m3-sheet-backdrop m3-photo-preview-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${item.fileName}`}
      onClick={onClose}
    >
      <div
        className="m3-modal-sheet m3-photo-preview-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="m3-photo-preview-head">
          <div className="m3-photo-preview-title-wrap">
            <h2 className="m3-photo-preview-title">{item.fileName}</h2>
            <p className="m3-photo-preview-sub">
              <span>{index + 1} of {totalCount}</span>
              {selected && <span className="m3-photo-preview-sel-pill">Selected</span>}
            </p>
          </div>
          <AppButton
            variant="plain"
            className="m3-photo-preview-close"
            aria-label="Close preview"
            onClick={onClose}
          >
            <X size={20} strokeWidth={2} />
          </AppButton>
        </div>

        <div
          className="m3-photo-preview-stage"
          style={!previewUrl ? { background: item.bg } : undefined}
          onPointerDown={handleStagePointerDown}
          onPointerUp={handleStagePointerUp}
          onPointerCancel={() => {
            swipeStartRef.current = null
          }}
        >
          {previewUrl ? (
            <img
              src={previewUrl}
              alt={item.fileName}
              className="m3-photo-preview-img"
              decoding="async"
            />
          ) : (
            <div className="m3-photo-preview-placeholder">
              <ImageIcon size={36} strokeWidth={1.6} color="#FFFFFF" />
              <span>{item.fileName}</span>
            </div>
          )}

          {item.type === 'video' && (
            <span className="m3-photo-video-badge m3-photo-video-badge--lg" aria-hidden="true">
              <Play size={12} strokeWidth={2.2} fill="#FFFFFF" />
              <span>{item.durationLabel || 'Video'}</span>
            </span>
          )}

          {totalCount > 1 && (
            <div className="m3-photo-preview-nav">
              <AppButton
                variant="plain"
                className="m3-photo-preview-nav-btn"
                aria-label="Previous photo"
                disabled={!hasPrev}
                onClick={onPrev}
              >
                <ChevronLeft size={20} strokeWidth={2} />
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-photo-preview-nav-btn"
                aria-label="Next photo"
                disabled={!hasNext}
                onClick={onNext}
              >
                <ChevronRight size={20} strokeWidth={2} />
              </AppButton>
            </div>
          )}
        </div>

        <div className="m3-photo-preview-meta" aria-label="Photo details">
          <span className="m3-photo-preview-folder-pill">
            <Folder size={13} strokeWidth={2} />
            <span>{item.folder || 'Photos'}</span>
          </span>
          <span className="m3-photo-preview-meta-text">{metaParts.slice(1).join(' · ') || 'Ready to send'}</span>
        </div>

        <div className="m3-action-row m3-photo-preview-actions">
          <AppButton
            variant="plain"
            className={`m3-btn ${selected ? 'm3-btn--blue-soft' : 'm3-btn--secondary'}`}
            aria-pressed={selected}
            onClick={() => onToggleSelect?.(item.id)}
          >
            <Check size={16} strokeWidth={2.2} />
            <span>{selected ? 'Selected' : 'Select'}</span>
          </AppButton>
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--primary"
            disabled={!canSend}
            onClick={() => onSendOne?.(item)}
          >
            <Send size={15} strokeWidth={2} />
            <span>{pcConnected ? `Send to ${pcName}` : 'Queue for PC'}</span>
          </AppButton>
        </div>
      </div>
    </div>
  )
}
