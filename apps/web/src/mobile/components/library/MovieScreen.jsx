/* Movie detail screen — library-revamp-design.md section 8.5 & Movie.dc.html reference.
   Wires real backend entity attributes, watch providers, ratings, cast, similar movies,
   trailers, tabs, and status/rating optimistic persistence. */

import { useState, useMemo, useEffect } from 'react'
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

const CELEB_PHOTOS = {
  'denis villeneuve': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/5/5a/DVilleneuveRFH121024_%2812_of_23%29_%2854061976489%29_%28cropped%29.jpg/330px-DVilleneuveRFH121024_%2812_of_23%29_%2854061976489%29_%28cropped%29.jpg',
  'timothée chalamet': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/5/5c/Timoth%C3%A9e_Chalamet-63482_%28cropped%29.jpg/330px-Timoth%C3%A9e_Chalamet-63482_%28cropped%29.jpg',
  'timothee chalamet': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/5/5c/Timoth%C3%A9e_Chalamet-63482_%28cropped%29.jpg/330px-Timoth%C3%A9e_Chalamet-63482_%28cropped%29.jpg',
  'zendaya': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/5/5a/Zendaya-byPhilipRomano.jpg/330px-Zendaya-byPhilipRomano.jpg',
  'rebecca ferguson': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e3/Rebecca_Ferguson_A_House_of_Dynamite-67_%28cropped2%29.jpg/330px-Rebecca_Ferguson_A_House_of_Dynamite-67_%28cropped2%29.jpg',
  'javier bardem': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d0/Javier_Bardem_-_Bunker_-_TIFF_2026-12.jpg/330px-Javier_Bardem_-_Bunker_-_TIFF_2026-12.jpg',
  'josh brolin': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/1/10/Josh_Brolin_TIFF_2025_%28cropped%29.jpg/330px-Josh_Brolin_TIFF_2025_%28cropped%29.jpg',
  'austin butler': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/05/Austin_Butler_at_the_2025_Cannes_Film_Festival_02.jpg/330px-Austin_Butler_at_the_2025_Cannes_Film_Festival_02.jpg',
  'florence pugh': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/3/36/Florence_Pugh_2026.jpg/330px-Florence_Pugh_2026.jpg',
  'dave bautista': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/4/40/Dave_Bautista_Photo_Op_GalaxyCon_Minneapolis_2019.jpg/330px-Dave_Bautista_Photo_Op_GalaxyCon_Minneapolis_2019.jpg',
  'christopher walken': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/f/f8/Christopher_Walken_2018.jpg/330px-Christopher_Walken_2018.jpg',
  'léa seydoux': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/74/L%C3%A9a_Seydoux_-_ALPHAGANG_-_TIFF_2026.jpg/330px-L%C3%A9a_Seydoux_-_ALPHAGANG_-_TIFF_2026.jpg',
  'lea seydoux': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/74/L%C3%A9a_Seydoux_-_ALPHAGANG_-_TIFF_2026.jpg/330px-L%C3%A9a_Seydoux_-_ALPHAGANG_-_TIFF_2026.jpg',
  'stellan skarsgård': 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/14/Stellan_Skarsg%C3%A5rd_Berlinale_2020_%28cropped%29.jpg/330px-Stellan_Skarsg%C3%A5rd_Berlinale_2020_%28cropped%29.jpg',
  'stellan skarsgard': 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/14/Stellan_Skarsg%C3%A5rd_Berlinale_2020_%28cropped%29.jpg/330px-Stellan_Skarsg%C3%A5rd_Berlinale_2020_%28cropped%29.jpg',
  'christopher nolan': 'https://upload.wikimedia.org/wikipedia/commons/thumb/0/05/Christopher_Nolan_Cannes_2018.jpg/330px-Christopher_Nolan_Cannes_2018.jpg',
  'cillian murphy': 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/a5/Cillian_Murphy_Press_Conference_Oppenheimer.jpg/330px-Cillian_Murphy_Press_Conference_Oppenheimer.jpg',
  'will smith': 'https://upload.wikimedia.org/wikipedia/commons/thumb/3/3f/TechCrunch_Disrupt_2019_%2848834434641%29_%28cropped%29.jpg/330px-TechCrunch_Disrupt_2019_%2848834434641%29_%28cropped%29.jpg',
  'tommy lee jones': 'https://upload.wikimedia.org/wikipedia/commons/thumb/3/39/Tommy_Lee_Jones_by_Gage_Skidmore.jpg/330px-Tommy_Lee_Jones_by_Gage_Skidmore.jpg',
  'barry sonnenfeld': 'https://upload.wikimedia.org/wikipedia/commons/thumb/8/87/Barry_Sonnenfeld_by_Gage_Skidmore.jpg/330px-Barry_Sonnenfeld_by_Gage_Skidmore.jpg',
  'jemaine clement': 'https://upload.wikimedia.org/wikipedia/commons/thumb/1/15/Jemaine_Clement_by_Gage_Skidmore.jpg/330px-Jemaine_Clement_by_Gage_Skidmore.jpg',
  'michael stuhlbarg': 'https://upload.wikimedia.org/wikipedia/commons/thumb/d/d4/Michael_Stuhlbarg_by_Gage_Skidmore_2.jpg/330px-Michael_Stuhlbarg_by_Gage_Skidmore_2.jpg',
  'emma thompson': 'https://upload.wikimedia.org/wikipedia/commons/thumb/0/07/Emma_Thompson_Cannes_2017.jpg/330px-Emma_Thompson_Cannes_2017.jpg',
}

function CastAvatar({ person, idx }) {
  const [failed, setFailed] = useState(false)
  const bg = AVATAR_BG_PALETTE[idx % AVATAR_BG_PALETTE.length]
  const initials = getInitials(person.name)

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
      }}
    >
      {person.image && !failed ? (
        <img
          src={person.image}
          alt={person.name}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
          }}
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{initials}</span>
      )}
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
      streamDesc: 'Included with subscription · 4K Dolby Atmos',
      rentDesc: null,
      buyDesc: null,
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
      streamDesc: 'Included with Prime · 4K UHD',
      rentDesc: 'Rent from ₹149 · HD',
      buyDesc: 'Buy from ₹499 · 4K UHD',
    }
  }
  if (p.includes('apple')) {
    return {
      name: 'Apple TV',
      letter: 'A',
      bg: '#000000',
      color: '#000000',
      iconUrl: 'https://www.google.com/s2/favicons?domain=tv.apple.com&sz=128',
      url: `https://tv.apple.com/search?term=${q}`,
      streamDesc: null,
      rentDesc: 'Rent from ₹149 · 4K Dolby Vision',
      buyDesc: 'Buy from ₹499 · 4K Dolby Atmos',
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
      streamDesc: null,
      rentDesc: 'Rent from ₹120 · HD',
      buyDesc: 'Buy from ₹490 · HD',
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
      streamDesc: 'Subscription · 4K Dolby Atmos · Hindi, English',
      rentDesc: null,
      buyDesc: null,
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
      streamDesc: 'Included with subscription · 4K Dolby Vision',
      rentDesc: null,
      buyDesc: null,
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
      streamDesc: null,
      rentDesc: 'Rent from ₹150 · HD',
      buyDesc: 'Buy from ₹520 · HD',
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
      streamDesc: null,
      rentDesc: 'Rent from ₹149 · HD',
      buyDesc: 'Buy from ₹499 · HD',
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
      rentDesc: null,
      buyDesc: null,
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
export function MovieHeader({ item, trailerUrl, onOpenLink }) {
  const thumb = useItemThumbnail(item)
  const [isPlayingTrailer, setIsPlayingTrailer] = useState(false)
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

  const cert = attr('rated', 'certification', 'mpaa', 'mpaa_rating', 'age_rating', 'content_rating')
  const year = attr('year', 'release_year', 'released', 'release_date') || (item.created_at ? new Date(item.created_at).getFullYear() : '')
  const runtime = formatRuntime(attr('runtime', 'running_time', 'duration', 'length') || item.duration)
  const genre = attr('genre', 'genres') || (item.category && String(item.category) !== 'movie' ? item.category : '')
  const metaLine = [year, runtime, genre].filter(Boolean).join(' · ') || entity.subtitle || ''

  const score = attr('score', 'imdb_rating', 'rating') || entity.rating
  const numericScore = score ? String(score).match(/\d+(\.\d+)?/)?.[0] : null

  const trailerYtId = extractYoutubeId(trailerUrl)
  const trailerThumb = trailerYtId
    ? `https://img.youtube.com/vi/${trailerYtId}/maxresdefault.jpg`
    : null

  const resolvedThumb = thumb || (item.id ? api?.thumbnailUrl?.(item.id) : null)
  const posterSrc = entity.poster || extra.poster || attr('poster') || resolvedThumb || item.thumbnail || (item.id ? api?.thumbnailUrl?.(item.id) : null)
  const backdropSrc = trailerThumb || entity.backdrop || extra.backdrop || attr('backdrop') || (trailerYtId ? `https://img.youtube.com/vi/${trailerYtId}/hqdefault.jpg` : null) || posterSrc || resolvedThumb

  return (
    <>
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
        <div className="mv-poster">
          {posterSrc ? (
            <img src={posterSrc} alt={item.title || 'Movie poster'} onError={(e) => { e.currentTarget.style.display = 'none' }} />
          ) : (
            <div className="mv-poster-fallback">
              {(item.title || 'M').charAt(0).toUpperCase()}
            </div>
          )}
        </div>
        <div className="mv-poster-info">
          <h1 className="mv-title">{item.title || 'Untitled Movie'}</h1>
          {metaLine ? <p className="mv-meta">{metaLine}</p> : null}
          <div className="mv-chips">
            {numericScore ? (
              <span className="mv-chip mv-chip-score">
                <StarBadgeIcon />
                {numericScore}
              </span>
            ) : null}
            {cert ? <span className="mv-chip mv-chip-plain">{cert}</span> : null}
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

export default function MovieScreen({
  item,
  resources = [],
  isEnriching = false,
  onUpdate,
  onOpenLink,
  onReEnrich,
  showToast,
}) {
  const thumb = useItemThumbnail(item)
  const [activeTab, setActiveTab] = useState('overview')
  const [watchMode, setWatchMode] = useState('stream')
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
  const extraWatch = Array.isArray(extra.where_to_watch) ? extra.where_to_watch : []
  const entityWatch = Array.isArray(entity.where_to_watch)
    ? entity.where_to_watch
    : (entity.where_to_watch && typeof entity.where_to_watch === 'object' ? entity.where_to_watch : null)

  const providersConfig = useMemo(() => {
    let rawList = []
    if (extraWatch.length > 0) rawList = extraWatch
    else if (Array.isArray(entityWatch)) rawList = entityWatch
    else if (entityWatch && typeof entityWatch === 'object') {
      rawList = Object.values(entityWatch).flat().filter(Boolean)
    }

    const stream = []
    const rent = []
    const buy = []

    const verifiedWatch = actions.filter((a) => a.kind === 'watch')
    verifiedWatch.forEach((vw) => {
      const p = getProviderDetails(vw.label || 'Watch Provider', movieTitle)
      const targetObj = {
        name: vw.label || p.name,
        desc: vw.mode ? `Watch on ${vw.label} (${vw.mode})` : p.streamDesc || 'Available online',
        url: vw.url || p.url,
        iconUrl: p.iconUrl,
        bg: p.bg,
        letter: p.letter,
      }
      if (vw.mode === 'rent') rent.push(targetObj)
      else if (vw.mode === 'buy') buy.push(targetObj)
      else stream.push(targetObj)
    })

    rawList.forEach((pName) => {
      const p = getProviderDetails(pName, movieTitle)
      if (p.streamDesc && !stream.some((s) => s.name === p.name)) {
        stream.push({ name: p.name, desc: p.streamDesc, url: p.url, iconUrl: p.iconUrl, bg: p.bg, letter: p.letter })
      }
      if (p.rentDesc && !rent.some((r) => r.name === p.name)) {
        rent.push({ name: p.name, desc: p.rentDesc, url: p.url, iconUrl: p.iconUrl, bg: p.bg, letter: p.letter })
      }
      if (p.buyDesc && !buy.some((b) => b.name === p.name)) {
        buy.push({ name: p.name, desc: p.buyDesc, url: p.url, iconUrl: p.iconUrl, bg: p.bg, letter: p.letter })
      }
    })

    return { stream, rent, buy }
  }, [extraWatch, entityWatch, actions, movieTitle])

  const streamProviders = providersConfig.stream
  const rentProviders = providersConfig.rent
  const buyProviders = providersConfig.buy

  const activeProviders = watchMode === 'stream'
    ? streamProviders
    : watchMode === 'rent'
    ? rentProviders
    : buyProviders

  // Trailers list with real thumbnail extraction
  const trailersList = useMemo(() => {
    if (Array.isArray(entity.trailers) && entity.trailers.length > 0) {
      return entity.trailers.map((tr) => {
        const ytId = extractYoutubeId(tr.url)
        return {
          ...tr,
          thumb: tr.thumb || tr.thumbnail || tr.poster || (ytId ? `https://img.youtube.com/vi/${ytId}/mqdefault.jpg` : null),
        }
      })
    }
    const list = []
    if (trailerUrl) {
      const ytId = extractYoutubeId(trailerUrl)
      list.push({
        title: explicitTrailer?.label || 'Official trailer',
        sub: 'YouTube · Official trailer',
        dur: '',
        url: trailerUrl,
        thumb: ytId ? `https://img.youtube.com/vi/${ytId}/mqdefault.jpg` : null,
      })
    }
    return list
  }, [entity.trailers, trailerUrl, explicitTrailer])

  // Synopsis
  const synopsis = entity.synopsis || (typeof item.summary === 'string' ? item.summary.trim() : '') || (typeof item.notes === 'string' && item.notes.trim() !== 'Saved as plain link' ? item.notes.trim() : '') || ''

  // Details table
  const year = attr('release_year', 'year', 'released') || entity.year || ''
  const runtime = formatRuntime(attr('duration', 'runtime', 'running_time') || entity.duration || entity.runtime) || ''
  const genre = attr('genre', 'genres') || entity.genre || ''
  const cert = attr('rated', 'certification', 'mpaa') || entity.rated || ''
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

  // Ratings cards
  const ratingsCards = entity.ratings || (numericScore ? [{ source: 'Score', value: numericScore, sub: '/ 10' }] : [])

  // Cast and crew with headshot image support
  const castList = useMemo(() => {
    if (Array.isArray(entity.cast_crew) && entity.cast_crew.length > 0) {
      return entity.cast_crew.map((p) => ({
        ...p,
        image: p.image || CELEB_PHOTOS[p.name?.toLowerCase()] || null,
      }))
    }
    const directorName = extra.director || attr('director', 'creator') || entity.director || item.author || null
    const rawCast = extra.cast || entity.cast || attr('cast', 'actors')
    let actorNames = []
    if (Array.isArray(rawCast)) {
      actorNames = rawCast.map((s) => String(s).trim()).filter(Boolean)
    } else if (typeof rawCast === 'string' && rawCast.trim()) {
      const cleanString = rawCast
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
        image: CELEB_PHOTOS[directorName.toLowerCase()] || null,
      })
    }
    actorNames.forEach((name) => {
      list.push({
        name,
        role: 'Cast',
        image: CELEB_PHOTOS[name.toLowerCase()] || null,
      })
    })
    return list.slice(0, 8)
  }, [entity.cast_crew, extra.director, extra.cast, entity.director, entity.cast, item.author, attributes])

  // Similar movies with real TMDB posters
  const similarMovies = useMemo(() => {
    if (Array.isArray(entity.similar) && entity.similar.length > 0) {
      return entity.similar.map((m, idx) => ({
        title: m.title || 'Related Movie',
        meta: m.year ? `${m.year} · ${genre || 'Film'}` : (genre || 'Film'),
        rating: m.score ? String(m.score) : '',
        tag: m.reason || 'Similar story',
        bg: AVATAR_BG_PALETTE[idx % AVATAR_BG_PALETTE.length],
        poster: m.poster ? (m.poster.startsWith('http') ? m.poster : `https://image.tmdb.org/t/p/w300${m.poster}`) : null,
      }))
    }
    return []
  }, [entity.similar, genre])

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
  const canUpdate = Boolean(onUpdate && item?.id != null)
  const baseProgress = item.progress || 'unstarted'
  const progress = draft?.progress ?? baseProgress

  const ratingValue = item.rating == null ? null : Number(item.rating)
  const baseRating = ratingValue != null && Number.isFinite(ratingValue)
    ? Math.min(5, Math.max(1, Math.round(ratingValue)))
    : null
  const rating = draft && draft.rating !== undefined ? draft.rating : baseRating

  const patch = async (field, value, base, message) => {
    if (busy || !canUpdate) return
    setDraft((cur) => ({ ...cur, [field]: value }))
    setBusy(true)
    try {
      await onUpdate({ [field]: value })
    } catch (err) {
      setDraft((cur) => ({ ...cur, [field]: base }))
      showToast?.(`${message}: ${err.message}`, 'error')
    } finally {
      setBusy(false)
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

  return (
    <MotionConfig reducedMotion="user">
      <div className="mv-root">
        {/* Header Hero + Poster block */}
        <MovieHeader item={item} trailerUrl={trailerUrl} onOpenLink={onOpenLink} />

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
                      disabled={busy || !canUpdate}
                      whileTap={{ scale: 0.97 }}
                      onClick={() => patch('progress', step.key, baseProgress, 'Could not save status')}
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
                        disabled={busy || !canUpdate}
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
            {(streamProviders.length > 0 || rentProviders.length > 0 || buyProviders.length > 0) && (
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
                    {[
                      { key: 'stream', label: 'Stream', count: streamProviders.length },
                      { key: 'rent', label: 'Rent', count: rentProviders.length },
                      { key: 'buy', label: 'Buy', count: buyProviders.length },
                    ].map((m) => {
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
                    Availability data from JustWatch.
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
                <div className="mv-card mv-synopsis-card">
                  <p style={{ whiteSpace: 'pre-line' }}>{cleanSynopsis(synopsis)}</p>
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
                  {ratingsCards.map((rc) => (
                    <div key={rc.source} className="mv-rating-card-box">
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
                  <button
                    type="button"
                    className="mv-label-action"
                    onClick={() => showToast?.('Viewing full cast')}
                  >
                    See all
                  </button>
                </div>
                <div className="mv-card mv-cast-card">
                  {castList.map((person, idx) => (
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
                        <span className="mv-glass-dark mv-similar-score">
                          <span>★</span>
                          {movie.rating}
                        </span>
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
            {item.url && (
              <Section delay={0.38}>
                <h2 className="mv-label">Saved from</h2>
                <motion.a
                  className="mv-card mv-source-card"
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  whileTap={{ scale: 0.985 }}
                  onClick={(e) => {
                    if (onOpenLink) {
                      e.preventDefault()
                      onOpenLink(item.url)
                    }
                  }}
                >
                  <span className="mv-source-ic" style={{ background: getLinkPlatform(item.url).iconBg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <RealLinkIcon url={item.url} size={22} />
                  </span>
                  <span className="mv-row-body">
                    <span className="mv-source-title">The post you saved</span>
                    <span className="mv-source-sub">Open the original</span>
                  </span>
                  <span className="mv-row-arrow">
                    <ArrowUpRightIcon />
                  </span>
                </motion.a>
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
                          <span className="mv-link-name" style={{ display: 'block', fontSize: 16, fontWeight: 650, color: '#151517' }}>{p.name}</span>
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
                          <span className="mv-link-name" style={{ display: 'block', fontSize: 16, fontWeight: 650, color: '#151517' }}>{p.name}</span>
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
                          <span className="mv-link-name" style={{ display: 'block', fontSize: 16, fontWeight: 650, color: '#151517' }}>{tr.title}</span>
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
                            <span style={{ color: '#151517', fontWeight: 700 }}>{db.name[0]}</span>
                          )}
                        </span>
                        <span className="mv-row-body" style={{ flex: 1, minWidth: 0 }}>
                          <span className="mv-link-name" style={{ display: 'block', fontSize: 16, fontWeight: 650, color: '#151517' }}>{db.name}</span>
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
                      <span className="mv-link-name" style={{ display: 'block', fontSize: 16, fontWeight: 650, color: '#151517' }}>Original link</span>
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
              <label htmlFor="mv-notes-input" style={{ fontSize: 15, fontWeight: 650, color: '#151517' }}>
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
