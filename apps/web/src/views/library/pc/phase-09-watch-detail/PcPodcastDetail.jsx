import React, { useState, useRef, useMemo, useEffect } from 'react'
import { api } from '../../../../api.js'
import {
  PcIcon,
  PcDetailShell,
  PcDetailSidebar,
  PcSegmentedControl,
  PcItemMedia,
  usePcDetailItem,
  normalizeArray,
  normalizeEntity,
  normalizeExtraData,
  parseSummaryParts,
  formatDurationLabel,
} from '../phase-07-video-detail/PcDetailPrimitives.jsx'
import './pc-watch-detail.css'

const PODCAST_STATUS_OPTIONS = [
  { key: 'unstarted', label: 'Queue' },
  { key: 'in_progress', label: 'Listening' },
  { key: 'completed', label: 'Done' },
]

function formatSec(s) {
  const sec = Math.max(0, Math.floor(Number(s) || 0))
  const m = Math.floor(sec / 60)
  const r = sec % 60
  return `${m}:${r < 10 ? '0' : ''}${r}`
}

export default function PcPodcastDetail({
  item: initialItem,
  onClose,
  onUpdate,
  onDelete,
  toast,
}) {
  const {
    item,
    lists,
    enriching,
    isProcessing,
    patchItem,
    handleEnrich,
    handleToggleFavorite,
    handleDelete,
    handleShare,
    handleOpenOriginal,
    handleToggleCollection,
  } = usePcDetailItem(initialItem, { onUpdate, onDelete, onClose, toast })

  const audioRef = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [speed, setSpeed] = useState(1)
  const [addingNote, setAddingNote] = useState(false)
  const [noteInput, setNoteInput] = useState('')

  const entity = useMemo(() => normalizeEntity(item), [item])
  const extra = useMemo(() => normalizeExtraData(item), [item])
  const attrs = entity?.attributes || {}

  const showName = item?.author || attrs?.show || attrs?.podcast || ''
  const episodeNum = attrs?.episode || extra?.episode || ''
  const lengthLabel = formatDurationLabel(item)
  const category = item?.category || attrs?.genre || ''

  const statusVal = PODCAST_STATUS_OPTIONS.some((o) => o.key === item?.progress) ? item.progress : 'in_progress'
  const { overview } = useMemo(() => parseSummaryParts(item), [item])

  const audioSrc = useMemo(() => {
    if (item?.audio_url || item?.media_url) return item.audio_url || item.media_url
    if (item?.media_path && item?.id && api.mediaUrl) return api.mediaUrl(item.id)
    return null
  }, [item?.id, item?.audio_url, item?.media_url, item?.media_path])

  const chapters = useMemo(() => {
    const raw = normalizeArray(item?.chapters).length
      ? normalizeArray(item?.chapters)
      : normalizeArray(extra?.chapters).length
        ? normalizeArray(extra?.chapters)
        : normalizeArray(item?.resources).filter((r) => r && String(r.type || '').toLowerCase() === 'chapter')
    return raw.map((c) => ({
      time: Number(c.time ?? c.start ?? 0) || 0,
      timeLabel: c.timeLabel || formatSec(c.time ?? c.start ?? 0),
      title: c.title || c.name || '',
    })).filter((c) => c.title)
  }, [item?.chapters, extra?.chapters, item?.resources])

  const timestampedNotes = useMemo(() => {
    const raw = normalizeArray(item?.timestamped_notes).length
      ? normalizeArray(item?.timestamped_notes)
      : normalizeArray(extra?.timestamped_notes)
    return raw.filter((n) => n && n.text)
  }, [item?.timestamped_notes, extra?.timestamped_notes])

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = speed
    }
  }, [speed])

  const togglePlay = () => {
    const el = audioRef.current
    if (!el || !audioSrc) {
      if (item?.url) handleOpenOriginal()
      return
    }
    if (el.paused) {
      el.play().catch(() => {})
      setPlaying(true)
    } else {
      el.pause()
      setPlaying(false)
    }
  }

  const seekBy = (delta) => {
    const el = audioRef.current
    if (!el) return
    el.currentTime = Math.max(0, Math.min(el.duration || duration || 0, el.currentTime + delta))
  }

  const seekTo = (sec) => {
    const el = audioRef.current
    if (!el) return
    el.currentTime = Math.max(0, sec)
    if (el.paused && audioSrc) {
      el.play().catch(() => {})
      setPlaying(true)
    }
  }

  const cycleSpeed = () => {
    const speeds = [1, 1.25, 1.5, 2]
    const next = speeds[(speeds.indexOf(speed) + 1) % speeds.length]
    setSpeed(next)
  }

  const handleAddTimestampNote = async (e) => {
    e.preventDefault()
    const text = noteInput.trim()
    if (!text) return
    const nextNote = { time: formatSec(currentTime), seconds: Math.floor(currentTime), text }
    const next = [...timestampedNotes, nextNote]
    await patchItem({ extra_data: { ...extra, timestamped_notes: next } }, 'Timestamped note added')
    setNoteInput('')
    setAddingNote(false)
  }

  const detailRows = useMemo(() => [
    { label: 'Show', value: showName },
    { label: 'Episode', value: episodeNum ? String(episodeNum) : '' },
    { label: 'Length', value: lengthLabel },
  ], [showName, episodeNum, lengthLabel])

  const totalSec = duration || (Number(item?.duration_seconds) || 0)
  const pct = totalSec > 0 ? Math.min(100, (currentTime / totalSec) * 100) : 0
  const remainingSec = totalSec > 0 ? Math.max(0, totalSec - currentTime) : 0
  const metaLine = [episodeNum ? `Episode ${episodeNum}` : null, lengthLabel, category].filter(Boolean).join(' · ')

  return (
    <PcDetailShell
      kindLabel="Podcast"
      item={item}
      onBack={onClose}
      onShare={handleShare}
      onOpenOriginal={handleOpenOriginal}
      sidebar={
        <PcDetailSidebar
          item={item}
          detailRows={detailRows}
          lists={lists}
          enriching={enriching}
          onEnrich={handleEnrich}
          onToggleFavorite={handleToggleFavorite}
          onDelete={handleDelete}
          onToggleCollection={handleToggleCollection}
        />
      }
    >
      {audioSrc && (
        <audio
          ref={audioRef}
          src={audioSrc}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
          onEnded={() => setPlaying(false)}
        />
      )}

      {/* Podcast Player Hero */}
      <div className="pc-podcast-hero">
        <div className="pc-podcast-art">
          <PcItemMedia item={item} fallbackIcon="mic" />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="pc-mono" style={{ fontSize: 11, letterSpacing: '0.08em', color: 'var(--pc-mute2)' }}>
            PODCAST
          </div>
          <h1 style={{ margin: '6px 0 0', fontSize: 28, fontWeight: 800, letterSpacing: '-0.03em' }}>
            {item?.title || 'Untitled podcast'}
          </h1>
          {metaLine && (
            <div style={{ fontSize: 13, color: 'var(--pc-mute)', marginTop: 4 }}>{metaLine}</div>
          )}

          <div
            style={{ marginTop: 16, height: 5, borderRadius: 3, background: 'var(--pc-track)', cursor: totalSec > 0 ? 'pointer' : 'default' }}
            onClick={(e) => {
              if (!totalSec) return
              const rect = e.currentTarget.getBoundingClientRect()
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
              seekTo(ratio * totalSec)
            }}
          >
            <div style={{ width: `${pct}%`, height: 5, borderRadius: 3, background: 'var(--pc-blue)' }} />
          </div>
          <div className="pc-mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--pc-mute)', marginTop: 6 }}>
            <span>{formatSec(currentTime)}</span>
            <span>{totalSec > 0 ? `−${formatSec(remainingSec)}` : (lengthLabel || '0:00')}</span>
          </div>

          <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 10 }}>
            <button
              type="button"
              aria-label="Back 15 seconds"
              className="pc-btn s pc-btn-icon"
              onClick={() => seekBy(-15)}
              disabled={!audioSrc}
            >
              <PcIcon name="skipBack" size={16} />
            </button>
            <button
              type="button"
              aria-label={playing ? 'Pause' : 'Play'}
              className="pc-btn p"
              style={{ width: 44, height: 44, padding: 0, borderRadius: 22 }}
              onClick={togglePlay}
            >
              <PcIcon name={playing ? 'pause' : 'play'} size={18} />
            </button>
            <button
              type="button"
              aria-label="Forward 30 seconds"
              className="pc-btn s pc-btn-icon"
              onClick={() => seekBy(30)}
              disabled={!audioSrc}
            >
              <PcIcon name="skipForward" size={16} />
            </button>
            <button type="button" className="pc-btn s" onClick={cycleSpeed}>
              {speed.toFixed(speed % 1 === 0 ? 1 : 2)}×
            </button>
            <span style={{ flex: 1 }} />
            <button
              type="button"
              className="pc-btn t"
              onClick={() => patchItem({ progress: 'unstarted' }, 'Added to Queue')}
            >
              <PcIcon name="plus" size={15} />
              Add to queue
            </button>
          </div>
        </div>
      </div>

      {/* Status */}
      <div style={{ margin: '20px 0' }}>
        <div className="pc-mono" style={{ fontSize: 11, fontWeight: 500, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--pc-mute2)' }}>
          Your status
        </div>
        <div style={{ marginTop: 8 }}>
          <PcSegmentedControl
            options={PODCAST_STATUS_OPTIONS}
            value={statusVal}
            width={330}
            onChange={(nextStatus) => patchItem({ progress: nextStatus }, 'Listening status updated')}
          />
        </div>
      </div>

      {/* Summary */}
      <div className="pc-card">
        <div className="pc-card-head">
          <div className="pc-card-title">Summary</div>
        </div>
        {(enriching || isProcessing) && !overview ? (
          <div data-testid="pc-podcast-summary-skeleton" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="pc-shimmer" style={{ height: 13, width: '92%' }} />
            <div className="pc-shimmer" style={{ height: 13, width: '80%' }} />
          </div>
        ) : (
          <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: overview ? 'var(--pc-ink)' : 'var(--pc-mute)' }}>
            {overview || (item?.capture_note || 'No episode summary available yet.')}
          </p>
        )}
      </div>

      {/* Chapters */}
      {chapters.length > 0 && (
        <div className="pc-section">
          <div className="pc-section-head">
            <h2 className="pc-section-title">Chapters</h2>
            <span className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-mute)' }}>
              {chapters.length}
            </span>
          </div>
          <div className="pc-card" style={{ padding: '0 20px' }}>
            {chapters.map((ch, idx) => {
              const nextTime = chapters[idx + 1]?.time ?? Infinity
              const isCurrent = playing && currentTime >= ch.time && currentTime < nextTime
              return (
                <div
                  key={idx}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                    minHeight: 46,
                    borderBottom: idx < chapters.length - 1 ? '1px solid var(--pc-line2)' : 'none',
                    cursor: audioSrc ? 'pointer' : 'default',
                  }}
                  onClick={() => audioSrc && seekTo(ch.time)}
                >
                  <span className="pc-mono" style={{ width: 56, fontSize: 12, color: 'var(--pc-mute)' }}>
                    {ch.timeLabel}
                  </span>
                  <span style={{ flex: 1, fontSize: 14, fontWeight: 500 }}>{ch.title}</span>
                  {isCurrent && <span className="pc-badge blue">Playing</span>}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Timestamped notes */}
      <div className="pc-section">
        <div className="pc-section-head">
          <h2 className="pc-section-title">Timestamped notes</h2>
          <span className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-mute)' }}>
            {timestampedNotes.length}
          </span>
        </div>
        <div className="pc-card">
          {timestampedNotes.length > 0 && (
            <div style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
              {timestampedNotes.map((n, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'flex',
                    gap: 14,
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: 'var(--pc-surf2)',
                  }}
                >
                  <span className="pc-mono" style={{ color: 'var(--pc-blue-ink)', fontSize: 12 }}>
                    {n.time || '0:00'}
                  </span>
                  <span style={{ fontSize: 13.5 }}>{n.text}</span>
                </div>
              ))}
            </div>
          )}

          {!addingNote ? (
            <button type="button" className="pc-btn t" onClick={() => setAddingNote(true)}>
              <PcIcon name="plus" size={15} />
              Add note at {formatSec(currentTime)}
            </button>
          ) : (
            <form onSubmit={handleAddTimestampNote} style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                autoFocus
                className="pc-input"
                style={{ flex: 1 }}
                placeholder={`Note at ${formatSec(currentTime)}…`}
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
              />
              <button type="submit" className="pc-btn p" style={{ height: 32 }}>Save</button>
              <button type="button" className="pc-btn s" style={{ height: 32 }} onClick={() => setAddingNote(false)}>
                Cancel
              </button>
            </form>
          )}
        </div>
      </div>
    </PcDetailShell>
  )
}
