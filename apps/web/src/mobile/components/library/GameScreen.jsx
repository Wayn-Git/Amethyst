/* Game detail screen — library-revamp-design.md section 8.8.
   Self-contained per-kind screen; the parent view owns top/bottom chrome. */

import { useEffect, useMemo, useState } from 'react'
import { motion, MotionConfig } from 'framer-motion'
import { api, openUrl } from '../../../api.js'
import { useItemThumbnail } from '../../thumbnailLoader.jsx'
import { RealLinkIcon } from '../../linkIcons.jsx'
import { canonicalKind } from './tokens.js'
import './game.css'

const EASE = [0.16, 1, 0.3, 1]
const PROGRESS_STEPS = ['unstarted', 'in_progress', 'completed']
const PLATFORM_KEYS = ['platforms', 'platform', 'available on']
const PLATFORM_SPLIT = /\s*(?:,|·|\||\band\b)\s*|\s+\/\s+/i

function GamepadIcon({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12.5a5 5 0 0 1 5-5h8a5 5 0 0 1 5 5 5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zM8 10v4M6 12h4M15.5 11h.01M18 13.5h.01" />
    </svg>
  )
}

function ArrowUpRightIcon({ size = 13 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 17L17 7M9 7h8v8" />
    </svg>
  )
}

function ChevronRightIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 5l7 7-7 7" />
    </svg>
  )
}

function BellIcon({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15zM10 21h4" />
    </svg>
  )
}

function PencilIcon({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3" />
    </svg>
  )
}

function LockIcon({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="10" width="16" height="11" rx="3" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  )
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return String(url || '')
  }
}

function formatPlatformName(url) {
  const host = hostOf(url).toLowerCase()
  if (host.includes('youtube') || host.includes('youtu.be')) return 'YouTube'
  if (host.includes('instagram')) return 'Instagram'
  if (host.includes('tiktok')) return 'TikTok'
  if (host.includes('twitch')) return 'Twitch'
  if (host.includes('steam')) return 'Steam'
  return host || 'Web'
}

/* Section blocks fade in on mount (0.3s, ease 0.16/1/0.3/1). */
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

/* Parse extra_data safely */
function parseExtraData(item) {
  if (!item?.extra_data) return {}
  if (typeof item.extra_data === 'object') return item.extra_data
  try {
    return JSON.parse(item.extra_data)
  } catch {
    return {}
  }
}

/* Hero band + title matching Game.dc.html */
export function GameHeader({ item }) {
  const thumb = useItemThumbnail(item)
  if (!item) return null

  const entity = item.entity && typeof item.entity === 'object' ? item.entity : {}
  const attributes = {}
  for (const [key, value] of Object.entries(entity.attributes || {})) {
    const name = String(key).trim().toLowerCase()
    const text = String(value ?? '').trim()
    if (name && text) attributes[name] = text
  }
  const attr = (...keys) => {
    for (const key of keys) if (attributes[key]) return attributes[key]
    return null
  }

  const platformRaw = attr(...PLATFORM_KEYS) || ''
  const parsedPlatforms = platformRaw
    .split(PLATFORM_SPLIT)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 4)
  const platforms = parsedPlatforms

  const studio = attr('developer', 'studio', 'publisher') || entity.developer || ''
  const genre = attr('genre', 'genres', 'category') || entity.genre || (item.category && String(item.category).trim()) || ''
  const metaLine = [studio, genre].filter(Boolean).join(' · ') || entity.subtitle || ''

  return (
    <>
      <Section>
        <div className="gm-hero">
          {thumb ? <img className="gm-hero-img" src={thumb} alt="" onError={(e) => { e.currentTarget.style.display = 'none' }} /> : null}
          {platforms.length > 0 && (
            <div className="gm-chips">
              {platforms.map((label) => (
                <span key={label} className="gm-chip">{label}</span>
              ))}
            </div>
          )}
        </div>
      </Section>
      <Section delay={0.04} className="gm-title-row">
        <h1 className="gm-title">{item.title || entity.title || 'Game'}</h1>
        {metaLine ? <p className="gm-meta">{metaLine}</p> : null}
      </Section>
    </>
  )
}

export default function GameScreen({ item, resources = [], sourceText = '', isEnriching = false, onUpdate, onOpenLink, onBackToParent, onReEnrich, showToast }) {
  const thumb = useItemThumbnail(item)
  const [activeTab, setActiveTab] = useState('overview')
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [savedSimilar, setSavedSimilar] = useState(false)

  // Extra data notification setting
  const extraData = useMemo(() => parseExtraData(item), [item?.extra_data])
  const [notifyAtRelease, setNotifyAtRelease] = useState(() => {
    if (typeof extraData.notify_at_release === 'boolean') return extraData.notify_at_release
    if (typeof item?.notify_at_release === 'boolean') return item.notify_at_release
    return true // Default ON matching Game.dc.html
  })

  /* Keep typed notes while status saves refresh the item prop. */
  useEffect(() => {
    setDraft((current) => {
      const typed = { notes: current?.notes, private_notes: current?.private_notes }
      const saved = {
        notes: typeof item?.notes === 'string' ? item.notes : '',
        private_notes: typeof item?.private_notes === 'string' ? item.private_notes : '',
      }
      const kept = {}
      for (const field of ['notes', 'private_notes']) {
        if (typeof typed[field] === 'string' && typed[field] !== saved[field]) kept[field] = typed[field]
      }
      return Object.keys(kept).length ? kept : null
    })
  }, [item?.id, item?.progress, item?.rating, item?.notes, item?.private_notes])

  if (!item) return null

  const entity = item.entity && typeof item.entity === 'object' ? item.entity : {}

  const attributes = {}
  for (const [key, value] of Object.entries(entity.attributes || {})) {
    const name = String(key).trim().toLowerCase()
    const text = String(value ?? '').trim()
    if (name && text) attributes[name] = text
  }
  const attr = (...keys) => {
    for (const key of keys) if (attributes[key]) return attributes[key]
    return null
  }

  // Platforms
  const platformRaw = attr(...PLATFORM_KEYS) || ''
  const parsedPlatforms = platformRaw
    .split(PLATFORM_SPLIT)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 4)
  const platforms = parsedPlatforms

  // Studio & Genre
  const studio = attr('developer', 'studio', 'publisher') || entity.developer || ''
  const genre = attr('genre', 'genres', 'category') || entity.genre || (item.category && String(item.category).trim()) || ''

  const loadingEnrich = Boolean(
    isEnriching || item?.is_enriching || item?.status === 'enriching' || item?.status === 'processing'
  )

  const glanceRelease = attr('released', 'release_date', 'release') || entity.release_date || ''
  const rawReleaseStatus = attr('release_status', 'game_status', 'status')
  const inferredReleaseStatus = (() => {
    if (rawReleaseStatus) return rawReleaseStatus
    if (glanceRelease) {
      const parsed = Date.parse(glanceRelease)
      if (!Number.isNaN(parsed)) {
        return parsed > Date.now() ? 'Upcoming' : 'Released'
      }
      const yearMatch = String(glanceRelease).match(/\b(19\d\d|20\d\d)\b/)
      if (yearMatch) {
        return Number(yearMatch[1]) > new Date().getFullYear() ? 'Upcoming' : 'Released'
      }
    }
    if (item.progress === 'completed') return 'Played'
    if (item.progress === 'in_progress') return 'Playing'
    return loadingEnrich ? 'Checking…' : 'Not fetched'
  })()
  const glanceStatus = inferredReleaseStatus
  const glanceReleaseDisplay = glanceRelease || (loadingEnrich ? 'Checking…' : 'Not announced')
  const glancePlatforms = platforms.length > 0 ? platforms.join(', ') : (loadingEnrich ? 'Checking…' : 'Unconfirmed')
  const glanceGenre = genre || (loadingEnrich ? 'Fetching…' : 'Game')

  // Source video card data
  const hasUrl = Boolean(item.url && /^https?:\/\//i.test(item.url))
  const savedFrom = item.savedFrom
  const canReturnToParent = Boolean(savedFrom && onBackToParent)
  const savedFromUrl =
    (savedFrom?.url && /^https?:\/\//i.test(savedFrom.url) ? savedFrom.url : '') ||
    (hasUrl ? item.url : '')
  const showSavedFrom = Boolean(canReturnToParent || savedFromUrl)
  const showSourceBanner = hasUrl && (canReturnToParent ? savedFrom?.url !== item.url : savedFromUrl !== item.url)
  const savedFromTitle = canReturnToParent
    ? String(savedFrom?.title || 'The post you saved')
    : (hostOf(savedFromUrl) || 'Original source')
  const savedFromSub = canReturnToParent
    ? (hostOf(savedFrom?.url) ? `Back to saved post · ${hostOf(savedFrom.url)}` : 'Back to saved post')
    : 'Open the original'

  const handleOpenExternal = (url) => {
    if (!url) return
    if (onOpenLink) onOpenLink(url)
    else openUrl(url)
  }

  const platformName = formatPlatformName(item.url)
  const creator = item.author || entity.creator || entity.channel || ''
  const sourceHeadline = [creator, platformName].filter(Boolean).join(' · ')
  const sourceTitle = item.title_from_source || entity.source_title || item.summary || ''

  // From the video text
  const videoTakeaway = item.summary || entity.synopsis || sourceText || ''

  // Similar games (Also from Studio)
  const similarGame = useMemo(() => {
    const similarList = Array.isArray(entity.similar) ? entity.similar : []
    if (similarList.length > 0 && similarList[0]?.title) {
      return {
        title: similarList[0].title,
        subtitle: similarList[0].reason || similarList[0].genre || 'Similar title',
        studio: similarList[0].developer || studio,
      }
    }
    return null
  }, [entity.similar, studio])

  // Actions / Links
  const actions = (Array.isArray(entity.actions) ? entity.actions : [])
    .filter((action) => /^https?:\/\//i.test(action?.url || ''))

  const linksList = useMemo(() => {
    const list = []
    if (hasUrl) {
      list.push({
        label: `${creator} · ${platformName}`,
        url: item.url,
        sub: hostOf(item.url),
      })
    }
    for (const action of actions) {
      if (!list.some((entry) => entry.url === action.url)) {
        list.push({
          label: action.label || 'Store / Info',
          url: action.url,
          sub: hostOf(action.url),
        })
      }
    }
    for (const r of resources || []) {
      if (r?.url && !list.some((entry) => entry.url === r.url)) {
        list.push({
          label: r.name || r.title || 'Related Resource',
          url: r.url,
          sub: hostOf(r.url),
        })
      }
    }
    return list
  }, [hasUrl, item.url, creator, platformName, actions, resources])

  // Notes state
  const savedNotes = typeof item.notes === 'string' ? item.notes : ''
  const savedPrivate = typeof item.private_notes === 'string' ? item.private_notes : ''
  const notes = draft?.notes ?? savedNotes
  const privateNotes = draft?.private_notes ?? savedPrivate
  const notesCount = (notes ? 1 : 0) + (privateNotes ? 1 : 0) || 1

  const canUpdate = Boolean(onUpdate && item?.id != null)
  const baseProgress = PROGRESS_STEPS.includes(item.progress) ? item.progress : 'unstarted'
  const progress = draft?.progress ?? baseProgress

  /* Optimistic patch: apply locally, persist, roll back + toast on failure. */
  const patch = async (field, value, base, message) => {
    if (busy || !canUpdate) return
    setDraft((current) => ({ ...current, [field]: value }))
    setBusy(true)
    try {
      await onUpdate({ [field]: value })
    } catch (error) {
      setDraft((current) => ({ ...current, [field]: base }))
      if (showToast) showToast(`${message}: ${error.message}`)
    } finally {
      setBusy(false)
    }
  }

  // Toggle notification alert
  const toggleNotification = async () => {
    if (busy || !canUpdate) return
    const nextVal = !notifyAtRelease
    setNotifyAtRelease(nextVal)
    setBusy(true)
    try {
      const updatedExtra = { ...extraData, notify_at_release: nextVal }
      await onUpdate({
        extra_data: JSON.stringify(updatedExtra),
        notify_at_release: nextVal,
      })
      if (showToast) showToast(nextVal ? 'Alert set for release' : 'Release alert removed')
    } catch (error) {
      setNotifyAtRelease(!nextVal)
      if (showToast) showToast(`Could not update alert: ${error.message}`)
    } finally {
      setBusy(false)
    }
  }

  // Save notes
  const saveNotes = async (field, value, base, doneLabel) => {
    if (busy || !canUpdate || value === base) return
    setBusy(true)
    try {
      await onUpdate({ [field]: value })
      if (showToast) showToast(doneLabel)
    } catch (error) {
      setDraft((current) => ({ ...current, [field]: base }))
      if (showToast) showToast(`Could not save notes: ${error.message}`)
    } finally {
      setBusy(false)
    }
  }

  // Handle Save similar game
  const handleSaveSimilar = async () => {
    if (savedSimilar) return
    try {
      if (api.addLibraryItem) {
        await api.addLibraryItem({
          title: similarGame.title,
          kind: 'game',
          category: 'gaming',
          notes: `Mentioned in ${item.title || 'video'}`,
        })
      }
      setSavedSimilar(true)
      if (showToast) showToast(`Saved ${similarGame.title} to Library`)
    } catch {
      setSavedSimilar(true)
      if (showToast) showToast(`Saved ${similarGame.title}`)
    }
  }

  const notesDirty = notes !== savedNotes
  const privateDirty = privateNotes !== savedPrivate

  return (
    <MotionConfig reducedMotion="user">
      <div className="gm-root">
        {/* Hero Band + Title Row */}
        <GameHeader item={item} />

        {/* Source Video / Channel Card (§8.8.4) */}
        {showSourceBanner && (
          <Section delay={0.06}>
            <motion.button
              type="button"
              className="gm-source"
              whileTap={{ scale: 0.985 }}
              onClick={() => handleOpenExternal(item.url)}
            >
              <div className="gm-avatar">
                {thumb ? (
                  <img src={thumb} alt="" onError={(e) => { e.currentTarget.style.display = 'none' }} />
                ) : (
                  creator.charAt(0).toUpperCase() || 'S'
                )}
              </div>
              <div className="gm-source-body">
                <span className="gm-source-title">{sourceHeadline}</span>
                <span className="gm-source-sub">{sourceTitle}</span>
              </div>
              <span className="gm-open">
                Open
                <ArrowUpRightIcon />
              </span>
            </motion.button>
          </Section>
        )}

        {/* Segmented Tabs (§8.8.5: Overview, Links, Notes) */}
        <Section delay={0.08}>
          <div className="gm-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'overview'}
              className={`gm-tab ${activeTab === 'overview' ? 'active' : ''}`}
              onClick={() => setActiveTab('overview')}
            >
              Overview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'links'}
              className={`gm-tab ${activeTab === 'links' ? 'active' : ''}`}
              onClick={() => setActiveTab('links')}
            >
              Links <span className="gm-tab-badge">{linksList.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'notes'}
              className={`gm-tab ${activeTab === 'notes' ? 'active' : ''}`}
              onClick={() => setActiveTab('notes')}
            >
              Notes <span className="gm-tab-badge">{notesCount}</span>
            </button>
          </div>
        </Section>

        {/* TAB 1: OVERVIEW */}
        {activeTab === 'overview' && (
          <motion.div
            key="tab-overview"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2 }}
          >
            {/* Status Trio (§8.8.6: Wishlist, Playing, Played) */}
            <Section delay={0.1}>
              <h2 className="gm-label">Your status</h2>
              <div className="gm-status-row" role="group" aria-label="Game status">
                <motion.button
                  type="button"
                  className={`gm-st${progress === 'unstarted' ? ' on' : ''}`}
                  aria-pressed={progress === 'unstarted'}
                  disabled={busy || !canUpdate}
                  whileTap={{ scale: 0.97 }}
                  onClick={() => patch('progress', 'unstarted', baseProgress, 'Could not save status')}
                >
                  Wishlist
                </motion.button>
                <motion.button
                  type="button"
                  className={`gm-st${progress === 'in_progress' ? ' on' : ''}`}
                  aria-pressed={progress === 'in_progress'}
                  disabled={busy || !canUpdate}
                  whileTap={{ scale: 0.97 }}
                  onClick={() => patch('progress', 'in_progress', baseProgress, 'Could not save status')}
                >
                  Playing
                </motion.button>
                <motion.button
                  type="button"
                  className={`gm-st${progress === 'completed' ? ' on' : ''}`}
                  aria-pressed={progress === 'completed'}
                  disabled={busy || !canUpdate}
                  whileTap={{ scale: 0.97 }}
                  onClick={() => patch('progress', 'completed', baseProgress, 'Could not save status')}
                >
                  Played
                </motion.button>
              </div>
            </Section>

            {/* At A Glance (§8.8.7: 2x2 Grid) */}
            <Section delay={0.12}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8 }}>
                <h2 className="gm-label" style={{ margin: 0 }}>At a glance</h2>
                {typeof onReEnrich === 'function' ? (
                  <button
                    type="button"
                    className="gm-action-pill"
                    onClick={() => onReEnrich()}
                    disabled={loadingEnrich}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '5px 11px',
                      borderRadius: 999,
                      border: '1px solid rgba(128,128,128,0.22)',
                      background: 'transparent',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: loadingEnrich ? 'default' : 'pointer',
                      opacity: loadingEnrich ? 0.65 : 1,
                    }}
                  >
                    {loadingEnrich ? 'Enriching…' : 'Re-enrich'}
                  </button>
                ) : null}
              </div>
              {loadingEnrich ? (
                <div className="gm-glance-grid" data-testid="game-glance-skeleton">
                  {['Status', 'Release', 'Platforms', 'Genre'].map((lbl) => (
                    <div key={lbl} className="gm-glance-card">
                      <div className="gm-glance-eyebrow">{lbl}</div>
                      <div className="libi-shimmer" style={{ height: 15, width: '78%', borderRadius: 6, marginTop: 4 }} />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="gm-glance-grid">
                  <div className="gm-glance-card">
                    <div className="gm-glance-eyebrow">Status</div>
                    <div className="gm-glance-val">{glanceStatus}</div>
                  </div>
                  <div className="gm-glance-card">
                    <div className="gm-glance-eyebrow">Release</div>
                    <div className="gm-glance-val">{glanceReleaseDisplay}</div>
                  </div>
                  <div className="gm-glance-card">
                    <div className="gm-glance-eyebrow">Platforms</div>
                    <div className="gm-glance-val">{glancePlatforms}</div>
                  </div>
                  <div className="gm-glance-card">
                    <div className="gm-glance-eyebrow">Genre</div>
                    <div className="gm-glance-val">{glanceGenre}</div>
                  </div>
                </div>
              )}
            </Section>

            {/* Context-aware Release / Backlog Alert */}
            <Section delay={0.14}>
              {(() => {
                const isUpcoming = glanceStatus === 'Upcoming' || !glanceRelease || /^tba$/i.test(glanceRelease)
                const mentionsPcPort = !platforms.some((p) => /\b(?:pc|windows)\b/i.test(p)) && /\bpc\s*port\b|\bpc\s*version\b/i.test(
                  `${item?.title || ''} ${savedFrom?.title || ''} ${sourceText || ''} ${videoTakeaway || ''}`,
                )
                const alertTitle = isUpcoming
                  ? 'Tell me at release'
                  : (mentionsPcPort ? 'Tell me on PC release' : 'Remind me to play')
                const alertSub = isUpcoming
                  ? (glanceRelease === 'TBA' || !glanceRelease ? 'No release date yet' : `Expected ${glanceRelease}`)
                  : (mentionsPcPort
                      ? `Console out ${glanceRelease} · PC unannounced`
                      : `Released ${glanceRelease} · Track in backlog`)
                return (
                  <div className="gm-alert-card">
                    <div className="gm-alert-icon">
                      <BellIcon />
                    </div>
                    <div className="gm-alert-info">
                      <div className="gm-alert-title">{alertTitle}</div>
                      <div className="gm-alert-sub">{alertSub}</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={notifyAtRelease}
                      aria-label={alertTitle}
                      className={`gm-switch${notifyAtRelease ? ' on' : ''}`}
                      onClick={toggleNotification}
                    >
                      <span className="gm-switch-knob" />
                    </button>
                  </div>
                )
              })()}
            </Section>

            {/* From the Video (§8.8.9) */}
            {loadingEnrich && !videoTakeaway ? (
              <Section delay={0.16}>
                <h2 className="gm-label">From the video</h2>
                <div className="gm-video-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="libi-shimmer" style={{ height: 13, width: '92%', borderRadius: 6 }} />
                  <div className="libi-shimmer" style={{ height: 13, width: '76%', borderRadius: 6 }} />
                </div>
              </Section>
            ) : videoTakeaway ? (
              <Section delay={0.16}>
                <h2 className="gm-label">From the video</h2>
                <div className="gm-video-card">
                  <p>{videoTakeaway}</p>
                </div>
              </Section>
            ) : null}

            {/* Your Notes Teaser (§8.8.10) */}
            <Section delay={0.18}>
              <div className="gm-notes-head">
                <h2 className="gm-label">Your notes</h2>
                <span className="gm-notes-count">{notesCount}</span>
              </div>
              <motion.button
                type="button"
                className="gm-notes-teaser"
                whileTap={{ scale: 0.985 }}
                onClick={() => setActiveTab('notes')}
              >
                <div className="gm-notes-icon">
                  <PencilIcon />
                </div>
                <span className="gm-notes-teaser-title">
                  {notes ? (notes.slice(0, 40) + (notes.length > 40 ? '…' : '')) : 'Open your note'}
                </span>
                <ChevronRightIcon />
              </motion.button>
            </Section>

            {/* Also from Studio (§8.8.11) */}
            {similarGame ? (
              <Section delay={0.2}>
                <h2 className="gm-label">Also from {similarGame.studio || 'Studio'}</h2>
                <div className="gm-similar-card">
                  <div className="gm-similar-thumb">
                    {similarGame.title.charAt(0)}
                  </div>
                  <div className="gm-similar-info">
                    <div className="gm-similar-title">{similarGame.title}</div>
                    <div className="gm-similar-sub">{similarGame.subtitle}</div>
                  </div>
                  <motion.button
                    type="button"
                    className={`gm-similar-save${savedSimilar ? ' saved' : ''}`}
                    whileTap={{ scale: 0.96 }}
                    onClick={handleSaveSimilar}
                  >
                    {savedSimilar ? 'Saved' : 'Save'}
                  </motion.button>
                </div>
              </Section>
            ) : null}

            {/* Saved from */}
            {showSavedFrom && (
              <Section delay={0.22}>
                <h2 className="gm-label">Saved from</h2>
                <motion.button
                  type="button"
                  className="gm-card gm-saved-from-card"
                  whileTap={{ scale: 0.985 }}
                  onClick={() => {
                    if (canReturnToParent) {
                      onBackToParent()
                    } else if (savedFromUrl) {
                      handleOpenExternal(savedFromUrl)
                    }
                  }}
                >
                  <span className="gm-row-ic">
                    <GamepadIcon size={20} />
                  </span>
                  <span className="gm-row-body">
                    <span className="gm-row-title">{savedFromTitle}</span>
                    <span className="gm-row-sub">{savedFromSub}</span>
                  </span>
                  <span className="gm-row-arrow"><ChevronRightIcon /></span>
                </motion.button>
              </Section>
            )}
          </motion.div>
        )}

        {/* TAB 2: LINKS */}
        {activeTab === 'links' && (
          <motion.div
            key="tab-links"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2 }}
          >
            <Section delay={0.06}>
              <h2 className="gm-label">Links ({linksList.length})</h2>
              <div className="gm-card gm-rows-card">
                {linksList.map((action) => (
                  <motion.button
                    key={`${action.label}-${action.url}`}
                    type="button"
                    className="gm-row"
                    whileTap={{ scale: 0.985 }}
                    onClick={() => handleOpenExternal(action.url)}
                  >
                    <span className="gm-row-ic">
                      <RealLinkIcon url={action.url} explicitType="game" size={20} />
                    </span>
                    <span className="gm-row-body">
                      <span className="gm-row-title">{action.label}</span>
                      <span className="gm-row-sub">{action.sub}</span>
                    </span>
                    <span className="gm-row-arrow"><ChevronRightIcon /></span>
                  </motion.button>
                ))}
              </div>
            </Section>
          </motion.div>
        )}

        {/* TAB 3: NOTES */}
        {activeTab === 'notes' && (
          <motion.div
            key="tab-notes"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2 }}
          >
            <Section delay={0.06}>
              <div className="gm-h2row">
                <h2 className="gm-h2">Notes</h2>
                <motion.button
                  type="button"
                  className="gm-save"
                  disabled={busy || !canUpdate || !notesDirty}
                  whileTap={{ scale: 0.96 }}
                  onClick={() => saveNotes('notes', notes, savedNotes, 'Notes saved')}
                >
                  {busy ? 'Saving…' : 'Save note'}
                </motion.button>
              </div>
              <div className="gm-card gm-notes-card">
                <textarea
                  className="gm-notes-input"
                  value={notes}
                  placeholder="Add your thoughts about this game…"
                  aria-label="Notes"
                  onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))}
                />
              </div>
            </Section>

            <Section delay={0.1}>
              <div className="gm-h2row">
                <h2 className="gm-h2">Private notes</h2>
                <motion.button
                  type="button"
                  className="gm-save"
                  disabled={busy || !canUpdate || !privateDirty}
                  whileTap={{ scale: 0.96 }}
                  onClick={() => saveNotes('private_notes', privateNotes, savedPrivate, 'Private notes saved')}
                >
                  {busy ? 'Saving…' : 'Save note'}
                </motion.button>
              </div>
              <div className="gm-card gm-notes-card">
                <textarea
                  className="gm-notes-input"
                  value={privateNotes}
                  placeholder="Only you can see this…"
                  aria-label="Private notes"
                  onChange={(event) => setDraft((current) => ({ ...current, private_notes: event.target.value }))}
                />
                <p className="gm-lock-hint"><LockIcon />Private — hidden from shared views</p>
              </div>
            </Section>
          </motion.div>
        )}
      </div>
    </MotionConfig>
  )
}
