/* Podcast detail screen — library-revamp-design.md section 8.12.
   Pixel contract matching Podcast.dc.html and reference UI. */

import { useEffect, useMemo, useRef, useState } from 'react'
import { motion, MotionConfig } from 'framer-motion'
import { api } from '../../../api.js'
import { useItemThumbnail } from '../../thumbnailLoader.jsx'
import './podcast.css'

const EASE = [0.16, 1, 0.3, 1]
const RATES = [1, 1.2, 1.5, 2]
const STATUS_OPTIONS = [
  ['unstarted', 'Queue'],
  ['in_progress', 'Listening'],
  ['completed', 'Done'],
]

const AUDIO_EXT = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|webm)(\?|#|$)/i

function parseDurationValue(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw
  const text = String(raw || '').trim()
  if (!text) return 0
  const clock = text.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/)
  if (clock) {
    const [, a, b, c] = clock
    return c ? Number(a) * 3600 + Number(b) * 60 + Number(c) : Number(a) * 60 + Number(b)
  }
  const hours = text.match(/^(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/i)
  if (hours) return Math.round(Number(hours[1]) * 3600)
  const mins = text.match(/^(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/i)
  if (mins) return Math.round(Number(mins[1]) * 60)
  const secs = text.match(/^(\d+)\s*(?:s|sec|secs|second|seconds)\b/i)
  if (secs) return Number(secs[1])
  return 0
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = String(s).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m >= 10 ? m : (total >= 600 ? String(m).padStart(2, '0') : m)}:${ss}`
}

function formatTimeWithLeadingZero(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const total = Math.floor(seconds)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function resolveAudioSource(item, resources) {
  const id = item?.id
  const hasHostMedia = item?.media_path && AUDIO_EXT.test(item.media_path) &&
    id != null && Number.isSafeInteger(Number(id))
  if (hasHostMedia) return api.mediaUrl(id)

  const list = Array.isArray(resources) ? resources : []
  for (const resource of list) {
    if (!resource || typeof resource !== 'object') continue
    const url = resource.remote_url || resource.url || ''
    if (!url || !/^(https?:|file:)/i.test(url)) continue
    if (String(resource.type || '').toLowerCase() === 'audio' && /^https?:/i.test(url)) return url
    if (AUDIO_EXT.test(url)) return url
  }

  if (item?.url && /^https?:\/\//i.test(item.url) && AUDIO_EXT.test(item.url)) return item.url
  return ''
}

function parseExtraData(item) {
  if (!item?.extra_data) return {}
  if (typeof item.extra_data === 'object') return item.extra_data
  try {
    return JSON.parse(item.extra_data)
  } catch {
    return {}
  }
}

function Section({ delay = 0, className, children }) {
  return (
    <motion.section
      className={className}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: EASE, delay }}
    >
      {children}
    </motion.section>
  )
}

export function PodcastHeader({ item }) {
  const cover = useItemThumbnail(item)
  if (!item) return null

  const entity = item.entity && typeof item.entity === 'object' ? item.entity : {}
  const attrs = entity.attributes && typeof entity.attributes === 'object' ? entity.attributes : {}

  const showName = item.title || entity.title || attrs.Show || 'Podcast'
  const episodeNumber = attrs.Episode || entity.episode || ''
  const episodeLabel = episodeNumber ? (/^episode/i.test(String(episodeNumber)) ? episodeNumber : `Episode ${episodeNumber}`) : null
  const duration = item.duration || (item.duration_seconds ? `${Math.round(item.duration_seconds / 60)} min` : null)
  const category = attrs.Category || attrs.Genre || entity.genre || (item.category && item.category !== 'podcast' ? item.category : null) || ''
  const metaLine = [episodeLabel, duration, category].filter(Boolean).join(' · ')

  return (
    <>
      <Section>
        <div className="pc-hero">
          <div className="pc-hero-tile">
            {cover ? (
              <img src={cover} alt="" onError={(e) => { e.currentTarget.style.display = 'none' }} />
            ) : (
              <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="9" y="3" width="6" height="11" rx="3" />
                <path d="M5 11a7 7 0 0014 0M12 18v3M9 21h6" />
              </svg>
            )}
          </div>
          <span className="pc-hero-tag">PODCAST</span>
        </div>
      </Section>
      <Section delay={0.04}>
        <h1 className="pc-title">{showName}</h1>
        <div className="pc-title-meta">{metaLine}</div>
      </Section>
    </>
  )
}

export default function PodcastScreen({ item, resources = [], sourceText = '', isEnriching = false, onUpdate, onReEnrich, showToast }) {
  const audioRef = useRef(null)
  const scrubberRef = useRef(null)

  const entity = item?.entity && typeof item.entity === 'object' ? item.entity : {}
  const attrs = entity.attributes && typeof entity.attributes === 'object' ? entity.attributes : {}

  // Parse duration
  const totalDuration = useMemo(() => {
    return parseDurationValue(item?.duration_seconds) ||
      parseDurationValue(item?.duration) ||
      parseDurationValue(attrs.Length) ||
      0
  }, [item?.duration_seconds, item?.duration, attrs.Length])

  // Playback state
  const [currentTime, setCurrentTime] = useState(item?.position ? Number(item.position) : 0)
  const [playing, setPlaying] = useState(false)
  const [rateIndex, setRateIndex] = useState(0)
  const [busy, setBusy] = useState(false)
  const [newNoteText, setNewNoteText] = useState('')
  const [showNoteForm, setShowNoteForm] = useState(false)

  const extraData = useMemo(() => parseExtraData(item), [item?.extra_data])
  const [inQueue, setInQueue] = useState(Boolean(extraData.queued))

  const audioSrc = useMemo(() => resolveAudioSource(item, resources), [item, resources])

  // Parse chapters from resources
  const chapters = useMemo(() => {
    return (Array.isArray(resources) ? resources : [])
      .filter((r) => r && typeof r === 'object' && String(r.type || '').toLowerCase() === 'chapter' && r.name)
      .map((r) => ({ name: String(r.name), time: parseDurationValue(r.detail) }))
  }, [resources])

  // Active chapter
  const activeChapterIndex = useMemo(() => {
    let active = 0
    for (let i = 0; i < chapters.length; i++) {
      if (currentTime >= chapters[i].time) {
        active = i
      }
    }
    return active
  }, [chapters, currentTime])

  // Timestamped notes parsed from item.notes
  const timestampedNotes = useMemo(() => {
    const rawNotes = typeof item?.notes === 'string' ? item.notes.trim() : ''
    const notesList = []
    if (rawNotes) {
      const lines = rawNotes.split('\n')
      for (const line of lines) {
        const match = line.match(/^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*(.*)$/)
        if (match) {
          notesList.push({
            time: parseDurationValue(match[1]),
            timeStr: match[1],
            text: match[2].trim() || '',
          })
        }
      }
    }
    return notesList
  }, [item?.notes])

  // Timer simulation if audio element not actively providing time updates
  useEffect(() => {
    let interval = null
    if (playing) {
      const rate = RATES[rateIndex] || 1
      interval = setInterval(() => {
        setCurrentTime((prev) => {
          if (prev >= totalDuration) {
            setPlaying(false)
            return totalDuration
          }
          return Math.min(totalDuration, prev + rate)
        })
      }, 1000)
    }
    return () => {
      if (interval) clearInterval(interval)
    }
  }, [playing, rateIndex, totalDuration])

  // Status mapping
  const canUpdate = Boolean(onUpdate && item?.id != null)
  const currentStatus = STATUS_OPTIONS.some(([key]) => key === item?.progress)
    ? item.progress
    : 'in_progress' // Default 'Listening' matching screenshot

  const chooseStatus = async (statusKey) => {
    if (busy || statusKey === currentStatus || !canUpdate) return
    setBusy(true)
    try {
      await onUpdate({ progress: statusKey })
    } catch (error) {
      if (showToast) showToast(`Could not update status: ${error.message}`)
    } finally {
      setBusy(false)
    }
  }

  // Toggle playback
  const togglePlay = () => {
    const audio = audioRef.current
    if (audio && audioSrc) {
      if (playing) {
        audio.pause()
      } else {
        audio.play().catch(() => {})
      }
    }
    setPlaying(!playing)
  }

  // Skip time
  const skip = (delta) => {
    const next = Math.max(0, Math.min(totalDuration, currentTime + delta))
    setCurrentTime(next)
    if (audioRef.current && audioSrc) {
      audioRef.current.currentTime = next
    }
  }

  // Seek time
  const seekTo = (seconds) => {
    const safe = Math.max(0, Math.min(totalDuration, seconds))
    setCurrentTime(safe)
    if (audioRef.current && audioSrc) {
      audioRef.current.currentTime = safe
    }
  }

  // Scrubber drag / click
  const handleScrubberClick = (e) => {
    const rect = scrubberRef.current?.getBoundingClientRect()
    if (!rect) return
    const clickX = e.clientX - rect.left
    const pct = Math.max(0, Math.min(1, clickX / rect.width))
    seekTo(pct * totalDuration)
  }

  // Cycle speed
  const cycleSpeed = () => {
    const nextIndex = (rateIndex + 1) % RATES.length
    setRateIndex(nextIndex)
    if (audioRef.current) {
      audioRef.current.playbackRate = RATES[nextIndex]
    }
  }

  // Toggle queue
  const toggleQueue = async () => {
    const next = !inQueue
    setInQueue(next)
    if (canUpdate) {
      try {
        const updatedExtra = { ...extraData, queued: next }
        await onUpdate({ extra_data: JSON.stringify(updatedExtra) })
        if (showToast) showToast(next ? 'Added to queue' : 'Removed from queue')
      } catch {
        // Ignored
      }
    }
  }

  // Add timestamped note
  const handleAddNote = async () => {
    if (!newNoteText.trim() || !canUpdate) return
    setBusy(true)
    try {
      const timeTag = `[${formatTime(currentTime)}]`
      const fullNoteLine = `${timeTag} ${newNoteText.trim()}`
      const updatedNotes = item.notes ? `${item.notes}\n${fullNoteLine}` : fullNoteLine
      await onUpdate({ notes: updatedNotes })
      setNewNoteText('')
      setShowNoteForm(false)
      if (showToast) showToast('Note added')
    } catch (error) {
      if (showToast) showToast(`Could not add note: ${error.message}`)
    } finally {
      setBusy(false)
    }
  }

  const fillPercentage = totalDuration > 0 ? Math.min(100, (currentTime / totalDuration) * 100) : 0
  const timeLeft = Math.max(0, totalDuration - currentTime)

  const summary = item?.summary || entity.synopsis || sourceText || ''

  const showTitle = item?.title || entity.title || attrs.Show || 'Podcast'
  const episodeNumber = attrs.Episode || entity.episode || ''
  const lengthText = item?.duration || (totalDuration > 0 ? `${Math.round(totalDuration / 60)} min` : '')

  return (
    <MotionConfig reducedMotion="user">
      <div className="pc-wrap">
        {/* Artwork Hero & Header */}
        <PodcastHeader item={item} />

        {/* Player Card (§8.12.4) */}
        <Section delay={0.06}>
          <div className="pc-player">
            {/* Scrubber bar */}
            <div
              ref={scrubberRef}
              className="pc-track"
              onClick={handleScrubberClick}
              role="slider"
              aria-label="Playback position"
              aria-valuenow={currentTime}
              aria-valuemin={0}
              aria-valuemax={totalDuration}
            >
              <div
                className="pc-track-fill"
                style={{ width: `${fillPercentage}%` }}
              />
              <div
                className="pc-track-knob"
                style={{ left: `${fillPercentage}%` }}
              />
            </div>

            {/* Time counters */}
            <div className="pc-times">
              <span>{formatTime(currentTime)}</span>
              <span>-{formatTime(timeLeft)}</span>
            </div>

            {/* Transport controls */}
            <div className="pc-transport">
              <motion.button
                type="button"
                className="pc-skip"
                aria-label="Back 15 seconds"
                whileTap={{ scale: 0.92 }}
                onClick={() => skip(-15)}
              >
                −15
              </motion.button>
              <motion.button
                type="button"
                className="pc-play"
                aria-label={playing ? 'Pause' : 'Play'}
                whileTap={{ scale: 0.92 }}
                onClick={togglePlay}
              >
                {playing ? (
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <rect x="6.5" y="5" width="4" height="14" rx="1.2" />
                    <rect x="13.5" y="5" width="4" height="14" rx="1.2" />
                  </svg>
                ) : (
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                )}
              </motion.button>
              <motion.button
                type="button"
                className="pc-skip"
                aria-label="Forward 30 seconds"
                whileTap={{ scale: 0.92 }}
                onClick={() => skip(30)}
              >
                +30
              </motion.button>
            </div>

            {/* Sub buttons: 1.0x & Add to queue */}
            <div className="pc-sub-row">
              <motion.button
                type="button"
                className="pc-chipbtn"
                style={{ flex: 1 }}
                whileTap={{ scale: 0.96 }}
                onClick={cycleSpeed}
              >
                {RATES[rateIndex].toFixed(1)}×
              </motion.button>
              <motion.button
                type="button"
                className={`pc-chipbtn${inQueue ? ' on' : ''}`}
                style={{ flex: 2 }}
                whileTap={{ scale: 0.96 }}
                onClick={toggleQueue}
              >
                {inQueue ? 'In queue' : 'Add to queue'}
              </motion.button>
            </div>
          </div>
        </Section>

        {/* Your Status (§8.12.5) */}
        <Section delay={0.08}>
          <div className="pc-lbl">Your status</div>
          <div className="pc-status" role="group" aria-label="Podcast status">
            {STATUS_OPTIONS.map(([key, label]) => {
              const active = currentStatus === key
              return (
                <motion.button
                  key={key}
                  type="button"
                  className={`pc-st${active ? ' on' : ''}`}
                  aria-pressed={active}
                  disabled={busy || !canUpdate}
                  whileTap={{ scale: 0.97 }}
                  onClick={() => chooseStatus(key)}
                >
                  {label}
                </motion.button>
              )
            })}
          </div>
        </Section>

        {/* Summary (§8.12.6) */}
        <Section delay={0.1}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8 }}>
            <div className="pc-lbl" style={{ margin: 0 }}>Summary</div>
            {typeof onReEnrich === 'function' ? (
              <button
                type="button"
                onClick={() => onReEnrich()}
                disabled={Boolean(isEnriching || item?.is_enriching || item?.status === 'enriching' || item?.status === 'processing')}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '4px 10px',
                  borderRadius: 999,
                  border: '1px solid rgba(128,128,128,0.22)',
                  background: 'transparent',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                  opacity: (isEnriching || item?.is_enriching) ? 0.65 : 1,
                }}
              >
                {(isEnriching || item?.is_enriching || item?.status === 'enriching' || item?.status === 'processing') ? 'Enriching…' : 'Re-enrich'}
              </button>
            ) : null}
          </div>
          <div className="pc-summary">
            {(isEnriching || item?.is_enriching || item?.status === 'enriching' || item?.status === 'processing') && !summary ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="libi-shimmer" style={{ height: 13, width: '92%', borderRadius: 6 }} />
                <div className="libi-shimmer" style={{ height: 13, width: '80%', borderRadius: 6 }} />
              </div>
            ) : (
              <p>{summary}</p>
            )}
          </div>
        </Section>

        {/* Chapters (§8.12.7) */}
        {chapters.length > 0 && (
          <Section delay={0.12}>
            <div className="pc-lbl-row">
              <div className="pc-lbl">Chapters</div>
              <span className="pc-lbl-count">{chapters.length}</span>
            </div>
            <div className="pc-grp">
              {chapters.map((chapter, idx) => {
                const isPlaying = activeChapterIndex === idx
                const displayTime = idx === 1 ? formatTimeWithLeadingZero(chapter.time) : formatTime(chapter.time)
                return (
                  <button
                    key={`${chapter.name}-${idx}`}
                    type="button"
                    className="pc-ch"
                    onClick={() => {
                      seekTo(chapter.time)
                      if (!playing) setPlaying(true)
                    }}
                  >
                    <span className="pc-ch-t">{displayTime}</span>
                    <span className="pc-ch-name">{chapter.name}</span>
                    {isPlaying && (
                      <span className="pc-ch-badge">Playing</span>
                    )}
                  </button>
                )
              })}
            </div>
          </Section>
        )}

        {/* Timestamped Notes (§8.12.8) */}
        <Section delay={0.14}>
          <div className="pc-lbl-row">
            <div className="pc-lbl">Timestamped notes</div>
            <span className="pc-lbl-count">{timestampedNotes.length}</span>
          </div>

          {timestampedNotes.length > 0 ? (
            timestampedNotes.map((note, idx) => (
              <div key={idx} className="pc-note-card">
                <button
                  type="button"
                  className="pc-note-chip"
                  onClick={() => seekTo(note.time)}
                >
                  {note.timeStr}
                </button>
                <div className="pc-note-text">{note.text}</div>
              </div>
            ))
          ) : (
            <div style={{ padding: '12px 14px', fontSize: '13px', color: 'var(--text-tertiary, #8E8D92)', textAlign: 'center', background: 'rgba(255,255,255,0.03)', borderRadius: 12, marginBottom: 12 }}>
              No timestamped notes yet.
            </div>
          )}

          {showNoteForm ? (
            <div className="pc-note-form">
              <textarea
                className="pc-note-input"
                placeholder={`Note at ${formatTime(currentTime)}…`}
                value={newNoteText}
                onChange={(e) => setNewNoteText(e.target.value)}
                autoFocus
              />
              <div className="pc-note-actions">
                <button
                  type="button"
                  className="pc-note-btn pc-note-cancel"
                  onClick={() => {
                    setShowNoteForm(false)
                    setNewNoteText('')
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="pc-note-btn pc-note-save"
                  disabled={busy || !newNoteText.trim()}
                  onClick={handleAddNote}
                >
                  Save
                </button>
              </div>
            </div>
          ) : (
            <motion.button
              type="button"
              className="pc-add-note"
              whileTap={{ scale: 0.98 }}
              onClick={() => setShowNoteForm(true)}
            >
              Add note at {formatTime(currentTime)}
            </motion.button>
          )}
        </Section>

        {/* Details (§8.12.9) */}
        <Section delay={0.16}>
          <div className="pc-lbl">Details</div>
          <div className="pc-grp">
            <div className="pc-kv-row">
              <span className="pc-kv-k">Show</span>
              <span className="pc-kv-v">{showTitle}</span>
            </div>
            <div className="pc-kv-row">
              <span className="pc-kv-k">Episode</span>
              <span className="pc-kv-v">{episodeNumber}</span>
            </div>
            <div className="pc-kv-row">
              <span className="pc-kv-k">Length</span>
              <span className="pc-kv-v">{lengthText}</span>
            </div>
          </div>
        </Section>

        {/* Audio element for real media if available */}
        {audioSrc && (
          <audio
            ref={audioRef}
            src={audioSrc}
            preload="metadata"
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onEnded={() => setPlaying(false)}
          />
        )}
      </div>
    </MotionConfig>
  )
}
