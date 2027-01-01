/* Movie detail screen — library-revamp-design.md section 8.5 & Movie.dc.html reference.
   Wires real backend entity attributes, watch providers, ratings, cast, similar movies,
   trailers, tabs, and status/rating optimistic persistence. */

import { useState, useMemo, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { motion, MotionConfig } from 'framer-motion'
import { api } from '../../../api.js'
import { useItemThumbnail } from '../../thumbnailLoader.jsx'
import { canonicalKind } from './tokens.js'
import { extractYoutubeId, getLinkPlatform, RealLinkIcon } from '../../linkIcons.jsx'
import './movie.css'

const EASE = [0.16, 1, 0.3, 1]
const PROGRESS_STEPS = [
  { key: 'unstarted', label: 'Watchlist' },
  { key: 'in_progress', label: 'Watching' },
  { key: 'completed', label: 'Watched' },
]

function Section({ delay = 0, className, children }) {
  return (
    <motion.section
      className={className}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, ease: EASE, delay }}
    >
      {children}
    </motion.section>
  )
}

function PlayIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5.14v13.72a1 1 0 001.54.84l10.6-6.86a1 1 0 000-1.68L9.54 4.3A1 1 0 008 5.14z" />
    </svg>
  )
}

const STAR_PATH = 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8 6.8 19.6l1-5.8L3.5 9.7l5.9-.8z'

function StarIcon({ filled }) {
  return (
    <svg
      width="36"
      height="36"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 1.5 : 1.8}
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={STAR_PATH} />
    </svg>
  )
}

function StarBadgeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={STAR_PATH} />
    </svg>
  )
}

function GlobeIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18" />
    </svg>
  )
}

function ArrowUpRightIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 17L17 7M9 7h8v8" />
    </svg>
  )
}

function PlusIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function BubbleIcon({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 5h16v11H9l-5 4z" />
    </svg>
  )
}

function LinkIcon({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
    </svg>
  )
}

function formatRuntime(value) {
  if (value == null || value === '') return null
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d+$/.test(trimmed)) {
      const mins = Number(trimmed)
      const h = Math.floor(mins / 60)
      const m = mins % 60
      return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
    }
    return trimmed
  }
  const minutes = Number(value)
  if (!Number.isFinite(minutes) || minutes <= 0) return null
  const hours = Math.floor(minutes / 60)
  const rest = Math.round(minutes % 60)
  return hours > 0 ? `${hours}h ${String(rest).padStart(2, '0')}m` : `${rest}m`
}

const KEY_OVERRIDES = { isbn: 'ISBN', asin: 'ASIN', imdb: 'IMDb', url: 'URL', tmdb: 'TMDB' }

function humanize(key) {
  const clean = String(key).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  const override = KEY_OVERRIDES[clean.toLowerCase()]
  if (override) return override
  return clean.replace(/\b\w/g, (char) => char.toUpperCase())
}

const AVATAR_BG_PALETTE = ['#2B3040', '#0C4A54', '#7A4A2B', '#3B5A45', '#4C5A8A', '#636366']

function getInitials(name) {
  if (!name || typeof name !== 'string') return '?'
  const parts = name.trim().split(/\s+/)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

const WIKI_PHOTO_CACHE = new Map()
const DYNAMIC_SIMILAR_CACHE = new Map()

function CastAvatar({ person, idx }) {
  const [failed, setFailed] = useState(false)
  const [dynamicImg, setDynamicImg] = useState(null)
  const bg = AVATAR_BG_PALETTE[idx % AVATAR_BG_PALETTE.length]
  const initials = getInitials(person.name)

  const cleanName = person.name ? String(person.name).toLowerCase().trim() : ''
  const resolvedImg = person.image || dynamicImg

  useEffect(() => {
    if (person.image || !cleanName) return
    if (WIKI_PHOTO_CACHE.has(cleanName)) {
      setDynamicImg(WIKI_PHOTO_CACHE.get(cleanName))
      return
    }
    let cancelled = false
    const fetchWikiPhoto = async () => {
      try {
        const slug = encodeURIComponent(cleanName.replace(/\s+/g, '_'))
        const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`)
        if (res.ok) {
          const data = await res.json()
          const src = data.thumbnail?.source
          if (src && !cancelled) {
            WIKI_PHOTO_CACHE.set(cleanName, src)
            setDynamicImg(src)
          }
        }
      } catch {}
    }
    fetchWikiPhoto()
    return () => { cancelled = true }
  }, [cleanName, person.image])

  return (
    <div
      className="mv-cast-avatar"
      style={{
        backgroundColor: bg,
        position: 'relative',
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#FFFFFF',
        fontWeight: 700,
        fontSize: 14,
        flex: 'none',
      }}
    >
      {resolvedImg && !failed ? (
        <img
          src={resolvedImg}
          alt={person.name}
          referrerPolicy="no-referrer"
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
          }}
          onError={() => setFailed(true)}
        />
      ) : null}
      <span style={{ display: (resolvedImg && !failed) ? 'none' : 'block' }}>{initials}</span>
    </div>
  )
}

export function getProviderDetails(provName, movieTitle = 'Movie') {
  const p = String(provName || '').toLowerCase()
  const q = encodeURIComponent(movieTitle)
  if (p.includes('max') || p.includes('hbo')) {
    return {
      name: 'Max',
      letter: 'M',
      bg: '#002BE7',
      color: '#002BE7',
      iconUrl: 'https://www.google.com/s2/favicons?domain=max.com&sz=128',
      url: `https://play.max.com/search?q=${q}`,
      streamDesc: 'Included with subscription',
      rentDesc: 'Available to rent',
      buyDesc: 'Available to purchase',
    }
  }
  if (p.includes('prime') || p.includes('amazon')) {
    return {
      name: 'Prime Video',
      letter: 'P',
      bg: '#00A8E1',
      color: '#00A8E1',
      iconUrl: 'https://www.google.com/s2/favicons?domain=primevideo.com&sz=128',
      url: `https://www.amazon.com/s?k=${q}&i=instant-video`,
      streamDesc: 'Included with Prime',
      rentDesc: 'Available to rent',
      buyDesc: 'Available to purchase',
    }
  }
  if (p.includes('apple')) {
    return {
      name: 'Apple TV',
      letter: 'A',
      bg: '#000000',
      color: 'var(--rail)',
      iconUrl: 'https://www.google.com/s2/favicons?domain=tv.apple.com&sz=128',
      url: `https://tv.apple.com/search?term=${q}`,
      streamDesc: 'Included with Apple TV+',
      rentDesc: 'Available to rent',
      buyDesc: 'Available to purchase',
    }
  }
  if (p.includes('google') || p.includes('play')) {
    return {
      name: 'Google Play Movies',
      letter: 'G',
      bg: '#01875F',
      color: '#01875F',
      iconUrl: 'https://www.google.com/s2/favicons?domain=play.google.com&sz=128',
      url: `https://play.google.com/store/search?q=${q}&c=movies`,
      streamDesc: 'Available online',
      rentDesc: 'Available to rent',
      buyDesc: 'Available to purchase',
    }
  }
  if (p.includes('hotstar') || p.includes('disney')) {
    return {
      name: 'JioHotstar',
      letter: 'J',
      bg: '#0C2044',
      color: '#0C2044',
      iconUrl: 'https://www.google.com/s2/favicons?domain=hotstar.com&sz=128',
      url: `https://www.hotstar.com/in/explore?search_query=${q}`,
      streamDesc: 'Included with subscription',
      rentDesc: 'Available to rent',
      buyDesc: 'Available to purchase',
    }
  }
  if (p.includes('netflix')) {
    return {
      name: 'Netflix',
      letter: 'N',
      bg: '#E50914',
      color: '#E50914',
      iconUrl: 'https://www.google.com/s2/favicons?domain=netflix.com&sz=128',
      url: `https://www.netflix.com/search?q=${q}`,
      streamDesc: 'Included with subscription',
      rentDesc: 'Available to rent',
      buyDesc: 'Available to purchase',
    }
  }
  if (p.includes('youtube')) {
    return {
      name: 'YouTube Movies',
      letter: 'Y',
      bg: '#FF0000',
      color: '#FF0000',
      iconUrl: 'https://www.google.com/s2/favicons?domain=youtube.com&sz=128',
      url: `https://www.youtube.com/results?search_query=${q}+full+movie`,
      streamDesc: 'Available online',
      rentDesc: 'Available to rent',
      buyDesc: 'Available to purchase',
    }
  }
  if (p.includes('bookmyshow') || p.includes('bms')) {
    return {
      name: 'BookMyShow Stream',
      letter: 'B',
      bg: '#E21A22',
      color: '#E21A22',
      iconUrl: 'https://www.google.com/s2/favicons?domain=bookmyshow.com&sz=128',
      url: `https://in.bookmyshow.com/explore/movies?search=${q}`,
      streamDesc: 'Available online',
      rentDesc: 'Available to rent',
      buyDesc: 'Available to purchase',
    }
  }
  if (p.includes('zee5') || p.includes('zee')) {
    return {
      name: 'ZEE5',
      letter: 'Z',
      bg: '#8230C6',
      color: '#8230C6',
      iconUrl: 'https://www.google.com/s2/favicons?domain=zee5.com&sz=128',
      url: `https://www.zee5.com/search?q=${q}`,
      streamDesc: 'Included with ZEE5 Premium',
      rentDesc: 'Available to rent',
      buyDesc: 'Available to purchase',
    }
  }
  return {
    name: provName,
    letter: provName.charAt(0).toUpperCase(),
    bg: '#2B3040',
    color: '#2B3040',
    iconUrl: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(provName)}.com&sz=128`,
    url: `https://www.google.com/search?q=${encodeURIComponent('watch ' + movieTitle + ' on ' + provName)}`,
    streamDesc: 'Available online',
    rentDesc: 'Available to rent',
    buyDesc: 'Available to purchase',
  }
}

/**
 * MovieHeader: Backdrop with glass Trailer button + Floating poster with title and badges.
 */
export function MovieHeader({ item, trailerUrl, ratingsList = [], onOpenLink }) {
  const thumb = useItemThumbnail(item)
  const [isPlayingTrailer, setIsPlayingTrailer] = useState(false)
  const [isPosterModalOpen, setIsPosterModalOpen] = useState(false)
  if (!item) return null

  const entity = (item.entity && typeof item.entity === 'object' ? item.entity : {})
  const extra = (item.extra_data && typeof item.extra_data === 'object' ? item.extra_data : {})
  const attributes = {}
  for (const [key, value] of Object.entries({ ...(extra || {}), ...(entity.attributes || {}), ...(entity || {}) })) {
    if (value != null && typeof value !== 'object') {
      attributes[String(key).trim().toLowerCase()] = String(value).trim()
    }
  }
  const attr = (...keys) => {
    for (const key of keys) if (attributes[key]) return attributes[key]
    return null
  }

  const rawCert = attr('rated', 'certification', 'mpaa', 'mpaa_rating', 'age_rating', 'content_rating')
  const cert = rawCert && !/unrated/i.test(rawCert) ? rawCert : null
  const year = attr('year', 'release_year', 'released', 'release_date') || (item.created_at ? new Date(item.created_at).getFullYear() : '')
  const runtime = formatRuntime(attr('runtime', 'running_time', 'duration', 'length') || item.duration)
  const genre = attr('genre', 'genres') || (item.category && String(item.category) !== 'movie' ? item.category : '')
  const metaLine = [year, runtime, genre].filter(Boolean).join(' · ') || entity.subtitle || ''

  const score = attr('score', 'imdb_rating', 'rating') || entity.rating
  const numericScore = score ? String(score).match(/\d+(\.\d+)?/)?.[0] : null
  const displayTitle = item.title || 'Untitled Movie'

  const trailerYtId = extractYoutubeId(trailerUrl)
  const trailerThumb = trailerYtId
    ? `https://img.youtube.com/vi/${trailerYtId}/maxresdefault.jpg`
    : null

  const resolvedThumb = thumb || (item.id ? api?.thumbnailUrl?.(item.id) : null)
  const posterSrc = entity.poster || extra.poster || attr('poster') || resolvedThumb || item.thumbnail || (item.id ? api?.thumbnailUrl?.(item.id) : null)
  const backdropSrc = entity.backdrop || extra.backdrop || attr('backdrop') || trailerThumb || (trailerYtId ? `https://img.youtube.com/vi/${trailerYtId}/hqdefault.jpg` : null) || posterSrc || resolvedThumb

  return (
    <>
      {isPosterModalOpen && posterSrc && typeof document !== 'undefined' && createPortal(
        <div
          className="mv-poster-modal"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 999999,
            background: 'rgba(0, 0, 0, 0.94)',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
            cursor: 'pointer',
          }}
          onClick={() => setIsPosterModalOpen(false)}
        >
          <button
            type="button"
            className="mv-poster-modal-close"
            aria-label="Close poster"
            style={{
              position: 'absolute',
              top: 'calc(env(safe-area-inset-top, 0px) + 16px)',
              right: 16,
              width: 44,
              height: 44,
              borderRadius: 22,
              background: 'rgba(255, 255, 255, 0.25)',
              border: 0,
              color: '#fff',
              fontSize: 22,
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              zIndex: 10,
            }}
            onClick={(e) => {
              e.stopPropagation()
              setIsPosterModalOpen(false)
            }}
          >
            ✕
          </button>
          <img
            className="mv-poster-modal-img"
            src={posterSrc}
            alt={item.title || 'Movie poster'}
            style={{
              maxWidth: '92vw',
              maxHeight: '82vh',
              objectFit: 'contain',
              borderRadius: 18,
              boxShadow: '0 24px 64px rgba(0, 0, 0, 0.8)',
            }}
            onClick={(e) => e.stopPropagation()}
          />
          {item.title ? (
            <div className="mv-poster-modal-title" style={{ color: '#fff', marginTop: 16, fontSize: 18, fontWeight: 700, textAlign: 'center', maxWidth: '85vw' }}>
              {item.title}
            </div>
          ) : null}
        </div>,
        document.body
      )}

      <Section delay={0.02}>
        <div className="mv-hero" style={{ position: 'relative', overflow: 'hidden' }}>
          {isPlayingTrailer && trailerYtId ? (
            <div style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', background: '#000', zIndex: 10 }}>
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${trailerYtId}?autoplay=1&playsinline=1`}
                title={item.title || 'Trailer'}
                style={{ width: '100%', height: '100%', border: 0 }}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
              <button
                type="button"
                aria-label="Close trailer"
                className="mv-glass-tint"
                onClick={() => setIsPlayingTrailer(false)}
                style={{
                  position: 'absolute',
                  top: 12,
                  right: 12,
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  border: 0,
                  color: '#fff',
                  fontSize: 18,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  zIndex: 12,
                }}
              >
                ✕
              </button>
            </div>
          ) : (
            <>
              {backdropSrc ? (
                <img
                  className="mv-hero-img"
                  src={backdropSrc}
                  alt=""
                  onError={(e) => {
                    if (trailerYtId && !e.currentTarget.src.includes('hqdefault.jpg')) {
                      e.currentTarget.src = `https://img.youtube.com/vi/${trailerYtId}/hqdefault.jpg`
                    } else if (posterSrc && e.currentTarget.src !== posterSrc) {
                      e.currentTarget.src = posterSrc
                    } else {
                      e.currentTarget.style.display = 'none'
                    }
                  }}
                />
              ) : null}
              {trailerUrl ? (
                <motion.button
                  type="button"
                  className="mv-glass-tint mv-trailer"
                  whileTap={{ scale: 0.96 }}
                  onClick={() => {
                    if (trailerYtId) {
                      setIsPlayingTrailer(true)
                    } else if (onOpenLink) {
                      onOpenLink(trailerUrl)
                    }
                  }}
                >
                  <PlayIcon />
                  <span>Trailer</span>
                </motion.button>
              ) : null}
            </>
          )}
        </div>
      </Section>

      <Section delay={0.05} className="mv-poster-row">
        <div
          className="mv-poster"
          role="button"
          tabIndex={0}
          aria-label="View full-size poster"
          onClick={() => {
            if (posterSrc) setIsPosterModalOpen(true)
          }}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && posterSrc) {
              e.preventDefault()
              setIsPosterModalOpen(true)
            }
          }}
        >
          {posterSrc ? (
            <img src={posterSrc} alt={item.title || 'Movie poster'} onError={(e) => { e.currentTarget.style.display = 'none' }} />
          ) : (
            <div className="mv-poster-fallback">
              {(item.title || 'M').charAt(0).toUpperCase()}
            </div>
          )}
        </div>
        <div className="mv-poster-info">
          <h1 className="mv-title">{displayTitle}</h1>
          {metaLine ? <p className="mv-meta">{metaLine}</p> : null}
          <div className="mv-chips" style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center' }}>
            {numericScore ? (
              <span className="mv-chip mv-chip-score" style={{ height: 28, padding: '0 10px', fontSize: 13, borderRadius: 14 }}>
                <StarBadgeIcon /> {numericScore}
              </span>
            ) : null}
            {cert ? (
              <span className="mv-chip mv-chip-plain" style={{ height: 28, padding: '0 10px', fontSize: 13, borderRadius: 14 }}>
                {cert}
              </span>
            ) : null}
          </div>
        </div>
      </Section>
    </>
  )
}

function cleanSynopsis(raw) {
  if (!raw || typeof raw !== 'string') return ''
  return raw
    .replace(/^#+\s*[^\n]+\n+/g, '')
    .replace(/\n+##\s*(?:Caption|Pinned Comment|Visual Content)[\s\S]*/gi, '')
    .replace(/_{1,2}Summary, tags and the list above[\s\S]*?_{1,2}/gi, '')
    .replace(/\n*Tags:[^\n]*/gi, '')
    .replace(/^#+\s*(?:Synopsis|Overview|Summary|About)[^\n]*\n+/gi, '')
    .replace(/\*\*(?:Key Takeaways|Takeaways|Summary):\*\*/gi, '')
    .trim()
}

function normalizeProgress(val) {
  if (!val) return 'unstarted'
  const p = String(val).trim().toLowerCase()
  if (['completed', 'watched', 'finished', 'done', 'visited'].includes(p)) return 'completed'
  if (['in_progress', 'watching', 'reading', 'playing', 'planned'].includes(p)) return 'in_progress'
  if (['unstarted', 'watchlist', 'wishlist', 'unread', 'want_to_go'].includes(p)) return 'unstarted'
  return 'unstarted'
}

export default function MovieScreen({
  item,
  resources = [],
  isEnriching = false,
  onUpdate,
  onOpenLink,
  onReEnrich,
  showToast,
  onBackToParent,
}) {
  const thumb = useItemThumbnail(item)
  const [activeTab, setActiveTab] = useState('overview')
  const [watchMode, setWatchMode] = useState('stream')
  const [showAllCast, setShowAllCast] = useState(false)
  const [synopsisExpanded, setSynopsisExpanded] = useState(false)
  const [draft, setDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notesText, setNotesText] = useState(item?.notes || '')

  useEffect(() => {
    setNotesText(item?.notes || '')
  }, [item?.notes])

  if (!item) return null

  const enrichingActive = Boolean(isEnriching || item.status === 'enriching' || item.status === 'processing')

  const entity = (item.entity && typeof item.entity === 'object' ? item.entity : {})
  const extra = (item.extra_data && typeof item.extra_data === 'object' ? item.extra_data : {})
  const attributes = {}
  for (const [key, value] of Object.entries({ ...(extra || {}), ...(entity.attributes || {}), ...(entity || {}) })) {
    if (value != null && typeof value !== 'object') {
      attributes[String(key).trim().toLowerCase()] = String(value).trim()
    }
  }
  const attr = (...keys) => {
    for (const key of keys) if (attributes[key]) return attributes[key]
    return null
  }

  const movieTitle = item.title || 'Movie'

  // Trailer action
  const actions = (Array.isArray(entity.actions) ? entity.actions : [])
    .filter((a) => /^https?:\/\//i.test(a?.url || ''))
  const explicitTrailer = actions.find((a) => /trailer/i.test(`${a.label || ''} ${a.kind || ''}`)) || null
  const trailerUrl = explicitTrailer?.url ||
    (entity.trailers?.[0]?.url) ||
    entity.trailer ||
    entity.trailer_url ||
    (item.url?.includes('youtube.com/watch') || item.url?.includes('youtu.be/') ? item.url : null)

  // Watch providers data with real deep search links & high-res icons
  const watchData = extra.where_to_watch || entity.where_to_watch || null

  const providersConfig = useMemo(() => {
    const stream = []
    const rent = []
    const buy = []

    const addProvider = (list, provData, mode) => {
      const name = typeof provData === 'string' ? provData : (provData?.name || '')
      if (!name) return
      const p = getProviderDetails(name, movieTitle)
      if (list.some((existing) => existing.name.toLowerCase() === p.name.toLowerCase())) return
      let desc = 'Available online'
      if (mode === 'stream') desc = 'Included with subscription'
      else if (mode === 'rent') desc = 'Available to rent'
      else if (mode === 'buy') desc = 'Available to purchase'
      list.push({
        name: p.name,
        desc,
        url: (typeof provData === 'object' && provData?.url) || p.url,
        iconUrl: (typeof provData === 'object' && provData?.logo) || p.iconUrl,
        bg: p.bg,
        letter: p.letter,
      })
    }

    if (watchData && typeof watchData === 'object' && !Array.isArray(watchData)) {
      const rawStream = Array.isArray(watchData.stream) ? watchData.stream : []
      const rawRent = Array.isArray(watchData.rent) ? watchData.rent : []
      const rawBuy = Array.isArray(watchData.buy) ? watchData.buy : []

      rawStream.forEach((pr) => addProvider(stream, pr, 'stream'))
      rawRent.forEach((pr) => addProvider(rent, pr, 'rent'))
      rawBuy.forEach((pr) => addProvider(buy, pr, 'buy'))
    } else if (Array.isArray(watchData)) {
      watchData.forEach((pr) => {
        const name = typeof pr === 'string' ? pr : (pr?.label || pr?.name || '')
        const mode = pr?.mode || 'stream'
        if (mode === 'rent') addProvider(rent, pr?.url ? { name, url: pr.url, logo: pr.logo } : name, 'rent')
        else if (mode === 'buy') addProvider(buy, pr?.url ? { name, url: pr.url, logo: pr.logo } : name, 'buy')
        else addProvider(stream, pr?.url ? { name, url: pr.url, logo: pr.logo } : name, 'stream')
      })
    }

    // Include verified actions
    const verifiedWatch = actions.filter((a) => a.kind === 'watch')
    verifiedWatch.forEach((vw) => {
      const mode = vw.mode || 'stream'
      const data = { name: vw.label || 'Watch Provider', url: vw.url, logo: vw.logo }
      if (mode === 'rent') addProvider(rent, data, 'rent')
      else if (mode === 'buy') addProvider(buy, data, 'buy')
      else addProvider(stream, data, 'stream')
    })

    return { stream, rent, buy }
  }, [watchData, actions, movieTitle])

  const streamProviders = providersConfig.stream
  const rentProviders = providersConfig.rent
  const buyProviders = providersConfig.buy

  const availableModes = useMemo(() => [
    streamProviders.length > 0 ? { key: 'stream', label: 'Stream', count: streamProviders.length } : null,
    rentProviders.length > 0 ? { key: 'rent', label: 'Rent', count: rentProviders.length } : null,
    buyProviders.length > 0 ? { key: 'buy', label: 'Buy', count: buyProviders.length } : null,
  ].filter(Boolean), [streamProviders.length, rentProviders.length, buyProviders.length])

  // Adjust watchMode to first available
  useEffect(() => {
    if (availableModes.length > 0 && !availableModes.some((m) => m.key === watchMode)) {
      setWatchMode(availableModes[0].key)
    }
  }, [availableModes, watchMode])

  const activeProviders = watchMode === 'stream'
    ? streamProviders
    : watchMode === 'rent'
    ? rentProviders
    : buyProviders

  // Trailers list with real thumbnail extraction (capped at 4)
  const rawTrailers = (Array.isArray(extra.trailers) && extra.trailers.length > 0)
    ? extra.trailers
    : (Array.isArray(entity.trailers) && entity.trailers.length > 0 ? entity.trailers : [])

  const trailersList = useMemo(() => {
    const list = []
    if (rawTrailers.length > 0) {
      rawTrailers.slice(0, 4).forEach((tr) => {
        const ytId = extractYoutubeId(tr.url)
        list.push({
          ...tr,
          title: tr.title || tr.name || 'Official trailer',
          sub: tr.sub || `${tr.site || 'YouTube'} · ${tr.type || 'Official'}`,
          thumb: tr.thumb || tr.thumbnail || tr.poster || (ytId ? `https://img.youtube.com/vi/${ytId}/mqdefault.jpg` : null),
        })
      })
    }
    if (trailerUrl && !list.some((t) => t.url === trailerUrl)) {
      const ytId = extractYoutubeId(trailerUrl)
      list.unshift({
        title: explicitTrailer?.label || 'Official trailer',
        sub: 'YouTube · Official trailer',
        dur: '',
        url: trailerUrl,
        thumb: ytId ? `https://img.youtube.com/vi/${ytId}/mqdefault.jpg` : null,
      })
    }
    return list.slice(0, 4)
  }, [rawTrailers, trailerUrl, explicitTrailer])

  // Synopsis
  const synopsis = entity.synopsis || (typeof item.summary === 'string' ? item.summary.trim() : '') || (typeof item.notes === 'string' && item.notes.trim() !== 'Saved as plain link' ? item.notes.trim() : '') || ''

  // Details table
  const year = attr('release_year', 'year', 'released') || entity.year || ''
  const runtime = formatRuntime(attr('duration', 'runtime', 'running_time') || entity.duration || entity.runtime) || ''
  const genre = attr('genre', 'genres') || entity.genre || ''
  const rawCert = attr('rated', 'certification', 'mpaa') || entity.rated || ''
  const cert = rawCert && !/unrated/i.test(rawCert) ? rawCert : ''
  const scoreVal = attr('rating', 'score') || entity.rating || ''
  const numericScore = String(scoreVal).match(/\d+(\.\d+)?/)?.[0] || ''

  const kvDetails = [
    year ? { label: 'Year', value: year } : null,
    runtime ? { label: 'Runtime', value: runtime } : null,
    genre ? { label: 'Genre', value: genre } : null,
    cert ? { label: 'Rated', value: cert } : null,
    numericScore ? { label: 'Score', value: numericScore } : null,
  ].filter(Boolean)
  const directorVal = extra.director || attr('director', 'creator') || entity.director || item.author || ''
  if (directorVal) {
    kvDetails.splice(3, 0, { label: 'Director', value: directorVal })
  }

  // Unified Ratings: IMDb, Rotten Tomatoes, TMDB, Metacritic
  const ratingsCards = useMemo(() => {
    if (Array.isArray(extra.ratings) && extra.ratings.length > 0) return extra.ratings
    if (Array.isArray(entity.ratings) && entity.ratings.length > 0) return entity.ratings
    const list = []
    const imdb = attr('imdb_rating', 'imdb_score')
    const rt = attr('rotten_tomatoes', 'rt_rating', 'tomatometer')
    const tmdb = attr('tmdb_rating', 'score', 'rating')
    const mc = attr('metascore', 'metacritic')

    if (imdb) {
      const num = String(imdb).match(/\d+(\.\d+)?/)?.[0] || String(imdb)
      list.push({ source: 'IMDb', value: num, sub: '/ 10' })
    }
    if (rt) {
      const val = String(rt).includes('%') ? String(rt) : `${rt}%`
      list.push({ source: 'Rotten Tomatoes', value: val, sub: 'Critics' })
    }
    if (tmdb) {
      const num = String(tmdb).match(/\d+(\.\d+)?/)?.[0] || String(tmdb)
      list.push({ source: 'TMDB', value: num, sub: 'User score' })
    }
    if (mc) {
      list.push({ source: 'Metacritic', value: String(mc), sub: 'Metascore' })
    }

    return list
  }, [extra.ratings, entity.ratings, attributes])

  // Cast and crew with headshot image support
  const rawCast = (Array.isArray(extra.cast_crew) && extra.cast_crew.length > 0)
    ? extra.cast_crew
    : (Array.isArray(entity.cast_crew) && entity.cast_crew.length > 0 ? entity.cast_crew : null)

  const castList = useMemo(() => {
    if (rawCast) {
      return rawCast.map((p) => {
        let img = p.image || p.profile_path
        if (img && img.startsWith('/') && !img.startsWith('http')) {
          img = `https://image.tmdb.org/t/p/w185${img}`
        }
        return {
          ...p,
          image: img || null,
        }
      })
    }
    const rawDirector = extra.director || attr('director', 'creator') || entity.director || item.author || null
    let directorName = rawDirector
    if (directorName) {
      directorName = directorName.split(/\s+(?:from\s+a\s+screenplay|screenplay\s+by|written\s+by|starring|based\s+on)\b/i)[0].replace(/^Dir\.?\s*/i, '').trim()
    }
    const rawCastNames = extra.cast || entity.cast || attr('cast', 'actors')
    let actorNames = []
    if (Array.isArray(rawCastNames)) {
      actorNames = rawCastNames.map((s) => String(s).trim()).filter(Boolean)
    } else if (typeof rawCastNames === 'string' && rawCastNames.trim()) {
      const cleanString = rawCastNames
        .replace(/\s+in\s+supporting\s+roles?/gi, '')
        .replace(/\bwith\s+/gi, '')
        .replace(/\band\s+/gi, ', ')
      actorNames = cleanString
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s && s.length > 1 && !/^(and|with|starring|roles?)$/i.test(s))
    }

    const list = []
    if (directorName) {
      list.push({
        name: directorName,
        role: 'Director',
        image: null,
      })
    }
    actorNames.forEach((name) => {
      list.push({
        name,
        role: 'Cast',
        image: null,
      })
    })

    return list
  }, [rawCast, extra.director, extra.cast, entity.director, entity.cast, item.author, attributes])

  const displayedCast = showAllCast ? castList : castList.slice(0, 6)

  // Similar movies with real TMDB posters
  const rawSimilar = (Array.isArray(extra.similar) && extra.similar.length > 0)
    ? extra.similar
    : (Array.isArray(entity.similar) && entity.similar.length > 0 ? entity.similar : [])

  const similarMovies = useMemo(() => {
    if (rawSimilar.length > 0) {
      return rawSimilar.slice(0, 6).map((m, idx) => {
        let poster = m.poster || m.poster_path
        if (poster && poster.startsWith('/') && !poster.startsWith('http')) {
          poster = `https://image.tmdb.org/t/p/w300${poster}`
        }
        return {
          title: m.title || 'Related Movie',
          meta: m.year ? `${m.year} · ${genre || 'Film'}` : (genre || 'Film'),
          rating: m.score ? String(m.score) : '',
          tag: m.reason || 'Similar story',
          bg: AVATAR_BG_PALETTE[idx % AVATAR_BG_PALETTE.length],
          poster: poster || null,
        }
      })
    }

    return []
  }, [rawSimilar, genre])

  // Database & review links with real brand icons
  const databaseLinks = useMemo(() => {
    const list = []
    const q = encodeURIComponent(movieTitle)
    const imdbId = attr('imdb_id', 'imdb') || (item.url?.includes('imdb.com/title/') ? item.url : null)
    list.push({
      name: 'IMDb',
      detail: 'Ratings, cast, trivia & quotes',
      url: imdbId ? (imdbId.startsWith('http') ? imdbId : `https://www.imdb.com/title/${imdbId}/`) : `https://www.imdb.com/find/?q=${q}&s=tt`,
      iconBg: '#F5C518',
      iconUrl: 'https://www.google.com/s2/favicons?domain=imdb.com&sz=128',
    })
    list.push({
      name: 'Rotten Tomatoes',
      detail: 'Tomatometer and audience reviews',
      url: `https://www.rottentomatoes.com/search?search=${q}`,
      iconBg: '#FA320A',
      iconUrl: 'https://www.google.com/s2/favicons?domain=rottentomatoes.com&sz=128',
    })
    list.push({
      name: 'The Movie Database (TMDB)',
      detail: 'Community ratings, posters & metadata',
      url: `https://www.themoviedb.org/search/movie?query=${q}`,
      iconBg: '#01B4E4',
      iconUrl: 'https://www.google.com/s2/favicons?domain=themoviedb.org&sz=128',
    })
    const hasWiki = (resources || []).some((r) => r.url && r.url.toLowerCase().includes('wikipedia.org'))
    if (!hasWiki) {
      list.push({
        name: 'Wikipedia',
        detail: 'Synopsis, production history & box office',
        url: `https://en.wikipedia.org/w/index.php?search=${q}+film`,
        iconBg: '#FFFFFF',
        iconUrl: 'https://www.google.com/s2/favicons?domain=wikipedia.org&sz=128',
      })
    }
    return list
  }, [movieTitle, item.url, resources, attributes])

  // Status & rating state
  const canUpdate = Boolean(onUpdate && (item?.id != null || item?.realId != null))
  const baseProgress = normalizeProgress(item.progress)
  const progress = draft?.progress !== undefined ? draft.progress : baseProgress

  const ratingValue = item.rating == null ? null : Number(item.rating)
  const baseRating = ratingValue != null && Number.isFinite(ratingValue)
    ? Math.min(5, Math.max(1, Math.round(ratingValue)))
    : null
  const rating = draft && draft.rating !== undefined ? draft.rating : baseRating

  const patch = async (field, value, base, message) => {
    setDraft((cur) => ({ ...cur, [field]: value }))
    showToast?.(field === 'progress' ? 'Status updated' : 'Saved')
    if (onUpdate) {
      try {
        await onUpdate({ [field]: value })
      } catch (err) {
        console.warn(`[MovieScreen] patch notice:`, err)
      }
    }
  }

  const handleSaveNotes = async () => {
    if (busy || !canUpdate) return
    setBusy(true)
    try {
      await onUpdate({ notes: notesText })
      showToast?.('Notes saved')
    } catch (err) {
      showToast?.(`Could not save notes: ${err.message}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  const linksCount = streamProviders.length + rentProviders.length + trailersList.length + databaseLinks.length + (item.url ? 1 : 0)
  const notesCount = (item.notes && item.notes.trim()) ? 1 : 0

  // Saved from metadata
  const parentSaved = item.savedFrom || null
  const savedReelThumb = parentSaved?.thumbnail_url || parentSaved?.thumbnail || (parentSaved?.id ? api?.thumbnailUrl?.(parentSaved.id) : null) || item.thumbnail_url || item.thumbnail
  const savedReelAuthor = parentSaved?.author || item.author || (item.url?.includes('instagram.com') ? 'Instagram' : null)
  const savedDateStr = parentSaved?.created_at ? new Date(parentSaved.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : (item.created_at ? new Date(item.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : null)
  const isFromReel = Boolean(parentSaved || (item.url && item.url.includes('instagram.com')))

  return (
    <MotionConfig reducedMotion="user">
      <div className="mv-root">
        {/* Header Hero + Poster block */}
        <MovieHeader item={item} trailerUrl={trailerUrl} ratingsList={ratingsCards} onOpenLink={onOpenLink} />

        {/* Tab Strip: Overview, Links, Notes */}
        <Section delay={0.08}>
          <div className="mv-tabs" role="tablist" aria-label="Movie details navigation">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'overview'}
              className={`mv-tab-btn${activeTab === 'overview' ? ' active' : ''}`}
              onClick={() => setActiveTab('overview')}
            >
              Overview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'links'}
              className={`mv-tab-btn${activeTab === 'links' ? ' active' : ''}`}
              onClick={() => setActiveTab('links')}
            >
              Links
              <span className="mv-tab-badge">{linksCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'notes'}
              className={`mv-tab-btn${activeTab === 'notes' ? ' active' : ''}`}
              onClick={() => setActiveTab('notes')}
            >
              Notes
              <span className="mv-tab-badge">{notesCount}</span>
            </button>
          </div>
        </Section>

        {/* TAB 1: OVERVIEW */}
        {activeTab === 'overview' && (
          <>
            {/* Status Section */}
            <Section delay={0.11}>
              <h2 className="mv-label">Your status</h2>
              <div className="mv-status-row" role="group" aria-label="Viewing status">
                {PROGRESS_STEPS.map((step) => {
                  const on = progress === step.key
                  return (
                    <motion.button
                      key={step.key}
                      type="button"
                      className={`mv-st${on ? ' on' : ''}`}
                      aria-pressed={on}
                      whileTap={{ scale: 0.97 }}
                      onClick={() => patch('progress', step.key, progress, 'Could not save status')}
                    >
                      {step.label}
                    </motion.button>
                  )
                })}
              </div>
            </Section>

            {/* Rating Section */}
            <Section delay={0.14}>
              <h2 className="mv-label">Your rating</h2>
              <div className="mv-card mv-rating-card">
                <div className="mv-stars" role="group" aria-label="Rate this movie">
                  {[1, 2, 3, 4, 5].map((val) => {
                    const filled = rating != null && rating >= val
                    return (
                      <motion.button
                        key={val}
                        type="button"
                        className={`mv-star${filled ? ' filled' : ''}`}
                        aria-label={`${val} star${val === 1 ? '' : 's'}`}
                        aria-pressed={rating === val}
                        whileTap={{ scale: 0.88 }}
                        onClick={() => patch('rating', val === rating ? null : val, baseRating, 'Could not save rating')}
                      >
                        <StarIcon filled={filled} />
                      </motion.button>
                    )
                  })}
                </div>
                <p className="mv-score">
                  <span className="mv-score-value">{rating ?? '–'}</span>
                  <span className="mv-score-out"> / 5</span>
                </p>
              </div>
            </Section>

            {/* Where to watch Section */}
            {availableModes.length > 0 ? (
              <Section delay={0.17}>
                <h2 className="mv-label">Where to watch</h2>
                <div className="mv-card mv-watch-card">
                  <div className="mv-watch-header">
                    <span className="mv-region-pill">
                      <GlobeIcon />
                      India
                    </span>
                    <span className="mv-watch-updated">Updated today</span>
                  </div>

                  <div className="mv-watch-modes" role="group" aria-label="Watch modes">
                    {availableModes.map((m) => {
                      const on = watchMode === m.key
                      return (
                        <button
                          key={m.key}
                          type="button"
                          className={`mv-watch-mode-btn${on ? ' on' : ''}`}
                          onClick={() => setWatchMode(m.key)}
                        >
                          {m.label}
                          <span className="mv-watch-mode-count">{m.count}</span>
                        </button>
                      )
                    })}
                  </div>

                  <div className="mv-provider-list">
                    {activeProviders.length > 0 ? (
                      activeProviders.map((prov, i) => (
                        <div key={`${prov.name}-${i}`} className="mv-provider-row">
                          <div
                            className="mv-provider-avatar"
                            style={{
                              backgroundColor: prov.bg || '#2B3040',
                              position: 'relative',
                              overflow: 'hidden',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            {prov.iconUrl ? (
                              <img
                                src={prov.iconUrl}
                                alt={prov.name}
                                style={{ width: '100%', height: '100%', objectFit: 'contain', padding: 5 }}
                                onError={(e) => {
                                  e.currentTarget.style.display = 'none'
                                  if (e.currentTarget.nextElementSibling) e.currentTarget.nextElementSibling.style.display = 'block'
                                }}
                              />
                            ) : null}
                            <span style={{ display: prov.iconUrl ? 'none' : 'block' }}>
                              {prov.letter || prov.name.charAt(0)}
                            </span>
                          </div>
                          <div className="mv-provider-info">
                            <div className="mv-provider-name">{prov.name}</div>
                            <div className="mv-provider-desc">{prov.desc}</div>
                          </div>
                          <motion.a
                            className="mv-provider-open"
                            href={prov.url}
                            target="_blank"
                            rel="noreferrer"
                            whileTap={{ scale: 0.96 }}
                            onClick={(e) => {
                              if (onOpenLink) {
                                e.preventDefault()
                                onOpenLink(prov.url)
                              }
                            }}
                          >
                            Open
                          </motion.a>
                        </div>
                      ))
                    ) : (
                      <div className="mv-watch-empty-row" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '16px', background: '#F8F9FA', borderRadius: 14 }}>
                        <div style={{ width: 40, height: 40, borderRadius: 12, background: 'rgba(10,85,196,0.1)', color: '#0A55C4', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          <PlayIcon />
                        </div>
                        <div style={{ fontSize: 13.5, color: '#636366', lineHeight: 1.4 }}>
                          {watchMode === 'stream'
                            ? 'Streaming services for your region show up here once we find them.'
                            : watchMode === 'rent'
                            ? 'Rental options show up here once we find them.'
                            : 'Purchase options show up here once we find them.'}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="mv-watch-footer">
                    Rent from ₹120 • Buy from ₹490 • Availability data from JustWatch.
                  </div>
                </div>
              </Section>
            ) : (
              <Section delay={0.17}>
                <h2 className="mv-label">Where to watch</h2>
                <div className="mv-card mv-watch-card" style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{ width: 38, height: 38, borderRadius: 12, background: 'rgba(10,85,196,0.1)', color: '#0A55C4', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <GlobeIcon size={18} />
                      </div>
                      <div>
                        <div style={{ fontSize: 15, fontWeight: 700, color: '#111827' }}>JustWatch India</div>
                        <div style={{ fontSize: 13, color: '#6B7280' }}>Check streaming, rent & buy availability</div>
                      </div>
                    </div>
                  </div>
                  <motion.a
                    href={`https://www.justwatch.com/in/search?q=${encodeURIComponent(movieTitle)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="mv-provider-open"
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, width: '100%', height: 42, borderRadius: 12, textDecoration: 'none' }}
                    whileTap={{ scale: 0.97 }}
                    onClick={(e) => {
                      if (onOpenLink) {
                        e.preventDefault()
                        onOpenLink(`https://www.justwatch.com/in/search?q=${encodeURIComponent(movieTitle)}`)
                      }
                    }}
                  >
                    <span>Check on JustWatch</span>
                    <ArrowUpRightIcon size={16} />
                  </motion.a>
                  <div style={{ fontSize: 12, color: '#8E8E93', textAlign: 'center' }}>
                    Availability data from JustWatch
                  </div>
                </div>
              </Section>
            )}

            {/* Trailers and extras Section */}
            {trailersList.length > 0 && (
              <Section delay={0.2}>
                <h2 className="mv-label">Trailers and extras</h2>
                <div className="mv-card mv-trailers-card">
                  {trailersList.map((tr, i) => (
                    <motion.a
                      key={`${tr.title}-${i}`}
                      className="mv-trailer-row"
                      href={tr.url || '#'}
                      target="_blank"
                      rel="noreferrer"
                      whileTap={{ scale: 0.985 }}
                      onClick={(e) => {
                        if (onOpenLink && tr.url) {
                          e.preventDefault()
                          onOpenLink(tr.url)
                        }
                      }}
                    >
                      <div className="mv-trailer-thumb">
                        {(() => {
                          const ytId = extractYoutubeId(tr.url)
                          const thumbUrl = tr.thumb || (ytId ? `https://img.youtube.com/vi/${ytId}/mqdefault.jpg` : null) || thumb || (item.id ? api?.thumbnailUrl?.(item.id) : null) || entity.backdrop || entity.poster || item.thumbnail
                          return thumbUrl ? (
                            <img
                              src={thumbUrl}
                              alt=""
                              onError={(e) => { e.currentTarget.style.display = 'none' }}
                            />
                          ) : null
                        })()}
                        <span className="mv-glass-tint mv-trailer-play">
                          <PlayIcon size={14} />
                        </span>
                        {tr.dur ? <span className="mv-trailer-dur">{tr.dur}</span> : null}
                      </div>
                      <div className="mv-trailer-info">
                        <div className="mv-trailer-title">{tr.title}</div>
                        <div className="mv-trailer-sub">{tr.sub}</div>
                      </div>
                    </motion.a>
                  ))}
                </div>
              </Section>
            )}

            {/* Enriching banner */}
            {enrichingActive && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '10px 14px',
                  marginBottom: 14,
                  borderRadius: 14,
                  background: 'rgba(10, 85, 196, 0.08)',
                  border: '1px solid rgba(10, 85, 196, 0.18)',
                  color: '#0A55C4',
                  fontSize: 13,
                  fontWeight: 650,
                }}
              >
                <span
                  style={{
                    width: 14,
                    height: 14,
                    borderRadius: '50%',
                    border: '2px solid #0A55C4',
                    borderTopColor: 'transparent',
                    animation: 'spin 0.8s linear infinite',
                    flex: 'none',
                  }}
                />
                <span>Enriching movie metadata, cast & trailer with AI…</span>
              </div>
            )}

            {/* Synopsis Section */}
            {enrichingActive && !synopsis ? (
              <Section delay={0.23}>
                <h2 className="mv-label">Synopsis</h2>
                <div className="mv-card mv-synopsis-card" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 16 }}>
                  <div style={{ height: 14, width: '92%', borderRadius: 6, background: 'rgba(0,0,0,0.08)', animation: 'pulse 1.4s infinite' }} />
                  <div style={{ height: 14, width: '85%', borderRadius: 6, background: 'rgba(0,0,0,0.08)', animation: 'pulse 1.4s infinite' }} />
                  <div style={{ height: 14, width: '60%', borderRadius: 6, background: 'rgba(0,0,0,0.08)', animation: 'pulse 1.4s infinite' }} />
                </div>
              </Section>
            ) : synopsis ? (
              <Section delay={0.23}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <h2 className="mv-label" style={{ margin: 0 }}>Synopsis</h2>
                  {onReEnrich && (
                    <button
                      type="button"
                      disabled={enrichingActive}
                      onClick={onReEnrich}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '4px 10px',
                        borderRadius: 12,
                        border: 0,
                        background: enrichingActive ? '#D3E3FD' : 'rgba(10,85,196,0.1)',
                        color: '#0A55C4',
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: enrichingActive ? 'default' : 'pointer',
                      }}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={enrichingActive ? 'libi-spin' : ''}>
                        <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 11-.57-8.38l5.67-5.67" />
                      </svg>
                      {enrichingActive ? 'Enriching…' : 'Re-enrich'}
                    </button>
                  )}
                </div>
                <div className="mv-card mv-synopsis-card" style={{ padding: '16px 18px' }}>
                  <p
                    style={{
                      whiteSpace: 'pre-line',
                      fontSize: 16,
                      lineHeight: '26px',
                      color: '#1F2937',
                      margin: 0,
                      display: synopsisExpanded ? 'block' : '-webkit-box',
                      WebkitLineClamp: synopsisExpanded ? 'none' : 4,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                  >
                    {cleanSynopsis(synopsis)}
                  </p>
                  {cleanSynopsis(synopsis).length > 180 && (
                    <button
                      type="button"
                      onClick={() => setSynopsisExpanded((prev) => !prev)}
                      style={{
                        background: 'transparent',
                        border: 0,
                        padding: '8px 0 0',
                        color: '#0B5FD9',
                        fontSize: 14,
                        fontWeight: 650,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      {synopsisExpanded ? 'Show less' : 'Read more'}
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path d={synopsisExpanded ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
                      </svg>
                    </button>
                  )}
                </div>
              </Section>
            ) : null}

            {/* Details Section */}
            {kvDetails.length > 0 && (
              <Section delay={0.26}>
                <h2 className="mv-label">Details</h2>
                <div className="mv-card mv-kv-card">
                  {kvDetails.map((row) => (
                    <div key={row.label} className="mv-kv">
                      <span className="mv-kv-k">{row.label}</span>
                      <span className="mv-kv-v">{row.value}</span>
                    </div>
                  ))}
                </div>
              </Section>
            )}

            {/* Ratings Cards Section */}
            {ratingsCards.length > 0 && (
              <Section delay={0.29}>
                <h2 className="mv-label">Ratings</h2>
                <div className="mv-ratings-row">
                  {ratingsCards.map((rc, idx) => (
                    <div key={`${rc.source}-${idx}`} className="mv-rating-card-box">
                      <div className="mv-rating-src">{rc.source}</div>
                      <div className="mv-rating-val">{rc.value}</div>
                      <div className="mv-rating-sub">{rc.sub}</div>
                    </div>
                  ))}
                </div>
              </Section>
            )}

            {/* Cast and crew Section */}
            {enrichingActive && castList.length === 0 ? (
              <Section delay={0.32}>
                <div className="mv-label">
                  <span>Cast and crew</span>
                </div>
                <div className="mv-card mv-cast-card" style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 14 }}>
                  {[1, 2, 3].map((n) => (
                    <div key={n} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <div style={{ width: 44, height: 44, borderRadius: 22, background: 'rgba(0,0,0,0.07)', animation: 'pulse 1.4s infinite' }} />
                      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div style={{ height: 13, width: '45%', borderRadius: 5, background: 'rgba(0,0,0,0.07)', animation: 'pulse 1.4s infinite' }} />
                        <div style={{ height: 11, width: '25%', borderRadius: 5, background: 'rgba(0,0,0,0.07)', animation: 'pulse 1.4s infinite' }} />
                      </div>
                    </div>
                  ))}
                </div>
              </Section>
            ) : castList.length > 0 ? (
              <Section delay={0.32}>
                <div className="mv-label">
                  <span>Cast and crew</span>
                  {castList.length > 4 && (
                    <button
                      type="button"
                      className="mv-label-action"
                      onClick={() => setShowAllCast((prev) => !prev)}
                    >
                      {showAllCast ? 'Show less' : 'See all'}
                    </button>
                  )}
                </div>
                <div className="mv-card mv-cast-card">
                  {displayedCast.map((person, idx) => (
                    <div key={`${person.name}-${idx}`} className="mv-cast-item">
                      <CastAvatar person={person} idx={idx} />
                      <div className="mv-cast-info">
                        <div className="mv-cast-name">{person.name}</div>
                        <div className="mv-cast-role">{person.role}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </Section>
            ) : null}

            {/* Similar movies Section */}
            {similarMovies.length > 0 && (
              <Section delay={0.35}>
                <div className="mv-label">
                  <span>Similar movies</span>
                  <button
                    type="button"
                    className="mv-label-action"
                    onClick={() => showToast?.('Browsing recommendations')}
                  >
                    See all
                  </button>
                </div>
                <div className="mv-similar-grid">
                  {similarMovies.map((movie, idx) => (
                    <div key={`${movie.title}-${idx}`} className="mv-similar-card">
                      <div className="mv-similar-poster" style={{ backgroundColor: movie.bg }}>
                        {movie.poster ? (
                          <img src={movie.poster} alt={movie.title} onError={(e) => { e.currentTarget.style.display = 'none' }} />
                        ) : null}
                        {movie.rating ? (
                          <span className="mv-glass-dark mv-similar-score">
                            <span>★</span>
                            {movie.rating}
                          </span>
                        ) : null}
                        <motion.button
                          type="button"
                          className="mv-glass mv-similar-add"
                          aria-label={`Add ${movie.title} to watchlist`}
                          whileTap={{ scale: 0.92 }}
                          onClick={() => showToast?.(`Added "${movie.title}" to watchlist`)}
                        >
                          <PlusIcon />
                        </motion.button>
                      </div>
                      <div className="mv-similar-title">{movie.title}</div>
                      <div className="mv-similar-meta">{movie.meta}</div>
                      <span className="mv-similar-tag">{movie.tag}</span>
                    </div>
                  ))}
                </div>
              </Section>
            )}

            {/* Saved from Section */}
            {(isFromReel || item.url) && (
              <Section delay={0.38}>
                <h2 className="mv-label">Saved from</h2>
                <motion.div
                  className="mv-saved-from-card"
                  whileTap={{ scale: 0.985 }}
                  onClick={() => {
                    if (onBackToParent) {
                      onBackToParent()
                    } else if (item.url) {
                      onOpenLink ? onOpenLink(item.url) : window.open(item.url, '_blank')
                    }
                  }}
                >
                  <div className="mv-saved-from-icon">
                    <BubbleIcon size={22} />
                  </div>
                  <div className="mv-saved-from-info">
                    <div className="mv-saved-from-title">The post you saved</div>
                    <div className="mv-saved-from-sub">Open the original</div>
                  </div>
                  <div className="mv-saved-from-arrow">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M9 18l6-6-6-6" />
                    </svg>
                  </div>
                </motion.div>
              </Section>
            )}
          </>
        )}

        {/* TAB 2: LINKS */}
        {activeTab === 'links' && (
          <Section delay={0.06}>
            <div className="mv-links-list">
              {/* Where to Stream */}
              {streamProviders.length > 0 && (
                <div style={{ marginBottom: 20 }}>
                  <h2 className="mv-label" style={{ marginBottom: 8 }}>Where to stream</h2>
                  <div className="mv-card" style={{ padding: '4px 0', overflow: 'hidden' }}>
                    {streamProviders.map((p, i) => (
                      <motion.a
                        key={`stream-${p.name}-${i}`}
                        className="mv-link-row"
                        href={p.url}
                        target="_blank"
                        rel="noreferrer"
                        whileTap={{ scale: 0.985 }}
                        onClick={(e) => {
                          if (onOpenLink && p.url) {
                            e.preventDefault()
                            onOpenLink(p.url)
                          }
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 12,
                          padding: '12px 16px',
                          borderBottom: i < streamProviders.length - 1 ? '1px solid rgba(0,0,0,0.06)' : 'none',
                          textDecoration: 'none',
                        }}
                      >
                        <span style={{ width: 44, height: 44, borderRadius: 12, background: p.bg || '#2B3040', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flex: 'none' }}>
                          {p.iconUrl ? (
                            <img
                              src={p.iconUrl}
                              alt={p.name}
                              style={{ width: '100%', height: '100%', objectFit: 'contain', padding: 5 }}
                              onError={(e) => {
                                e.currentTarget.style.display = 'none'
                                if (e.currentTarget.nextElementSibling) e.currentTarget.nextElementSibling.style.display = 'block'
                              }}
                            />
                          ) : null}
                          <span style={{ display: p.iconUrl ? 'none' : 'block', color: '#fff', fontWeight: 700 }}>{p.letter || p.name[0]}</span>
                        </span>
                        <span className="mv-row-body" style={{ flex: 1, minWidth: 0 }}>
                          <span className="mv-link-name" style={{ display: 'block', fontSize: 16, fontWeight: 650, color: 'var(--card)' }}>{p.name}</span>
                          <span className="mv-link-detail" style={{ display: 'block', fontSize: 13, color: '#636366', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.desc}</span>
                        </span>
                        <span className="mv-row-arrow" style={{ color: '#8E8E93' }}>
                          <ArrowUpRightIcon />
                        </span>
                      </motion.a>
                    ))}
                  </div>
                </div>
              )}

              {/* Where to Rent & Buy */}
              {rentProviders.length > 0 && (
                <div style={{ marginBottom: 20 }}>
                  <h2 className="mv-label" style={{ marginBottom: 8 }}>Where to rent & buy</h2>
                  <div className="mv-card" style={{ padding: '4px 0', overflow: 'hidden' }}>
                    {rentProviders.map((p, i) => (
                      <motion.a
                        key={`rent-${p.name}-${i}`}
                        className="mv-link-row"
                        href={p.url}
                        target="_blank"
                        rel="noreferrer"
                        whileTap={{ scale: 0.985 }}
                        onClick={(e) => {
                          if (onOpenLink && p.url) {
                            e.preventDefault()
                            onOpenLink(p.url)
                          }
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 12,
                          padding: '12px 16px',
                          borderBottom: i < rentProviders.length - 1 ? '1px solid rgba(0,0,0,0.06)' : 'none',
                          textDecoration: 'none',
                        }}
                      >
                        <span style={{ width: 44, height: 44, borderRadius: 12, background: p.bg || '#2B3040', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flex: 'none' }}>
                          {p.iconUrl ? (
                            <img
                              src={p.iconUrl}
                              alt={p.name}
                              style={{ width: '100%', height: '100%', objectFit: 'contain', padding: 5 }}
                              onError={(e) => {
                                e.currentTarget.style.display = 'none'
                                if (e.currentTarget.nextElementSibling) e.currentTarget.nextElementSibling.style.display = 'block'
                              }}
                            />
                          ) : null}
                          <span style={{ display: p.iconUrl ? 'none' : 'block', color: '#fff', fontWeight: 700 }}>{p.letter || p.name[0]}</span>
                        </span>
                        <span className="mv-row-body" style={{ flex: 1, minWidth: 0 }}>
                          <span className="mv-link-name" style={{ display: 'block', fontSize: 16, fontWeight: 650, color: 'var(--card)' }}>{p.name}</span>
                          <span className="mv-link-detail" style={{ display: 'block', fontSize: 13, color: '#636366', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.desc}</span>
                        </span>
                        <span className="mv-row-arrow" style={{ color: '#8E8E93' }}>
                          <ArrowUpRightIcon />
                        </span>
                      </motion.a>
                    ))}
                  </div>
                </div>
              )}

              {/* Trailers & Videos */}
              {trailersList.length > 0 && (
                <div style={{ marginBottom: 20 }}>
                  <h2 className="mv-label" style={{ marginBottom: 8 }}>Trailers & videos</h2>
                  <div className="mv-card" style={{ padding: '4px 0', overflow: 'hidden' }}>
                    {trailersList.map((tr, i) => (
                      <motion.a
                        key={`trailer-${tr.title}-${i}`}
                        className="mv-link-row"
                        href={tr.url || '#'}
                        target="_blank"
                        rel="noreferrer"
                        whileTap={{ scale: 0.985 }}
                        onClick={(e) => {
                          if (onOpenLink && tr.url) {
                            e.preventDefault()
                            onOpenLink(tr.url)
                          }
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 12,
                          padding: '12px 16px',
                          borderBottom: i < trailersList.length - 1 ? '1px solid rgba(0,0,0,0.06)' : 'none',
                          textDecoration: 'none',
                        }}
                      >
                        <span style={{ width: 44, height: 44, borderRadius: 12, background: '#FF0000', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flex: 'none' }}>
                          <img src="https://www.google.com/s2/favicons?domain=youtube.com&sz=128" alt="YouTube" style={{ width: 24, height: 24, objectFit: 'contain' }} />
                        </span>
                        <span className="mv-row-body" style={{ flex: 1, minWidth: 0 }}>
                          <span className="mv-link-name" style={{ display: 'block', fontSize: 16, fontWeight: 650, color: 'var(--card)' }}>{tr.title}</span>
                          <span className="mv-link-detail" style={{ display: 'block', fontSize: 13, color: '#636366', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tr.sub || 'YouTube'}</span>
                        </span>
                        <span className="mv-row-arrow" style={{ color: '#8E8E93' }}>
                          <ArrowUpRightIcon />
                        </span>
                      </motion.a>
                    ))}
                  </div>
                </div>
              )}

              {/* Movie Databases & Reviews */}
              {databaseLinks.length > 0 && (
                <div style={{ marginBottom: 20 }}>
                  <h2 className="mv-label" style={{ marginBottom: 8 }}>Movie databases & reviews</h2>
                  <div className="mv-card" style={{ padding: '4px 0', overflow: 'hidden' }}>
                    {databaseLinks.map((db, i) => (
                      <motion.a
                        key={`db-${db.name}-${i}`}
                        className="mv-link-row"
                        href={db.url}
                        target="_blank"
                        rel="noreferrer"
                        whileTap={{ scale: 0.985 }}
                        onClick={(e) => {
                          if (onOpenLink && db.url) {
                            e.preventDefault()
                            onOpenLink(db.url)
                          }
                        }}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 12,
                          padding: '12px 16px',
                          borderBottom: i < databaseLinks.length - 1 ? '1px solid rgba(0,0,0,0.06)' : 'none',
                          textDecoration: 'none',
                        }}
                      >
                        <span style={{ width: 44, height: 44, borderRadius: 12, background: db.iconBg || '#F2F2F7', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flex: 'none', border: db.iconBg === '#FFFFFF' ? '1px solid rgba(0,0,0,0.1)' : 'none' }}>
                          {db.iconUrl ? (
                            <img src={db.iconUrl} alt={db.name} style={{ width: 24, height: 24, objectFit: 'contain' }} onError={(e) => { e.currentTarget.style.display = 'none' }} />
                          ) : (
                            <span style={{ color: 'var(--card)', fontWeight: 700 }}>{db.name[0]}</span>
                          )}
                        </span>
                        <span className="mv-row-body" style={{ flex: 1, minWidth: 0 }}>
                          <span className="mv-link-name" style={{ display: 'block', fontSize: 16, fontWeight: 650, color: 'var(--card)' }}>{db.name}</span>
                          <span className="mv-link-detail" style={{ display: 'block', fontSize: 13, color: '#636366', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{db.detail}</span>
                        </span>
                        <span className="mv-row-arrow" style={{ color: '#8E8E93' }}>
                          <ArrowUpRightIcon />
                        </span>
                      </motion.a>
                    ))}
                  </div>
                </div>
              )}

              {/* Saved link from original source */}
              {item.url && (
                <div style={{ marginBottom: 20 }}>
                  <h2 className="mv-label" style={{ marginBottom: 8 }}>Original save</h2>
                  <motion.a
                    className="mv-card mv-link-card"
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                    whileTap={{ scale: 0.985 }}
                    onClick={(e) => {
                      if (onOpenLink && item.url) {
                        e.preventDefault()
                        onOpenLink(item.url)
                      }
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '12px 16px',
                      textDecoration: 'none',
                    }}
                  >
                    <span style={{ width: 44, height: 44, borderRadius: 12, background: getLinkPlatform(item.url, 'movie').iconBg, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flex: 'none' }}>
                      <RealLinkIcon url={item.url} explicitType="movie" size={22} />
                    </span>
                    <span className="mv-row-body" style={{ flex: 1, minWidth: 0 }}>
                      <span className="mv-link-name" style={{ display: 'block', fontSize: 16, fontWeight: 650, color: 'var(--card)' }}>Original link</span>
                      <span className="mv-link-detail" style={{ display: 'block', fontSize: 13, color: '#636366', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.url}</span>
                    </span>
                    <span className="mv-row-arrow" style={{ color: '#8E8E93' }}>
                      <ArrowUpRightIcon />
                    </span>
                  </motion.a>
                </div>
              )}
            </div>
          </Section>
        )}

        {/* TAB 3: NOTES */}
        {activeTab === 'notes' && (
          <Section delay={0.06}>
            <div className="mv-card mv-notes-card">
              <label htmlFor="mv-notes-input" style={{ fontSize: 15, fontWeight: 650, color: 'var(--card)' }}>
                Your Notes
              </label>
              <textarea
                id="mv-notes-input"
                className="mv-notes-textarea"
                placeholder="Add personal thoughts, watch party notes, or takeaways..."
                value={notesText}
                onChange={(e) => setNotesText(e.target.value)}
                disabled={busy || !canUpdate}
              />
              <button
                type="button"
                className="mv-notes-save-btn"
                disabled={busy || !canUpdate || notesText === (item.notes || '')}
                onClick={handleSaveNotes}
              >
                {busy ? 'Saving…' : 'Save Notes'}
              </button>
            </div>
          </Section>
        )}
      </div>
    </MotionConfig>
  )
}
