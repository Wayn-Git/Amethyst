import React, { useState, useMemo, useEffect } from 'react'
import { api } from '../../../../api.js'
import {
  PcIcon,
  PcDetailShell,
  PcDetailSidebar,
  PcTabs,
  PcSegmentedControl,
  PcLinksTab,
  PcNotesTab,
  PcItemMedia,
  usePcDetailItem,
  normalizeArray,
  normalizeEntity,
  normalizeExtraData,
  parseSummaryParts,
  buildCuratedLinks,
} from '../phase-07-video-detail/PcDetailPrimitives.jsx'
import './pc-watch-detail.css'

const MOVIE_STATUS_OPTIONS = [
  { key: 'unstarted', label: 'Watchlist' },
  { key: 'in_progress', label: 'Watching' },
  { key: 'completed', label: 'Watched' },
]

const WIKI_PHOTO_CACHE = new Map()

function PcCastAvatar({ person }) {
  const cleanName = String(person?.name || '').trim()
  const lookupKey = cleanName.toLowerCase()
  const [wikiPhoto, setWikiPhoto] = useState(() => WIKI_PHOTO_CACHE.get(lookupKey) || '')
  const [imgFailed, setImgFailed] = useState(false)

  useEffect(() => {
    setImgFailed(false)
    if (person?.photo || !lookupKey) return
    if (WIKI_PHOTO_CACHE.has(lookupKey)) {
      setWikiPhoto(WIKI_PHOTO_CACHE.get(lookupKey) || '')
      return
    }
    let cancelled = false
    const slug = encodeURIComponent(cleanName.replace(/\s+/g, '_'))
    fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const src = data?.thumbnail?.source || ''
        if (!cancelled && src) {
          WIKI_PHOTO_CACHE.set(lookupKey, src)
          setWikiPhoto(src)
        }
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [person?.photo, lookupKey, cleanName])

  const src = person?.photo || wikiPhoto
  const initials = cleanName.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase() || '?'

  return (
    <span
      style={{
        width: 38,
        height: 38,
        borderRadius: 19,
        background: 'var(--pc-surf3)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontWeight: 700,
        fontSize: 12,
        flex: 'none',
        overflow: 'hidden',
      }}
    >
      {src && !imgFailed ? (
        <img
          src={src}
          alt={cleanName}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          onError={() => setImgFailed(true)}
        />
      ) : initials}
    </span>
  )
}

function extractYoutubeId(url) {
  if (!url || typeof url !== 'string') return null
  const m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/)
  return m ? m[1] : null
}

function getWatchProviderMeta(provName, movieTitle = 'Movie') {
  const rawName = String(provName || '').trim()
  const p = rawName.toLowerCase()
  const q = encodeURIComponent(movieTitle || 'Movie')
  if (p.includes('max') || p.includes('hbo')) {
    return { name: 'Max', letter: 'M', bg: '#002BE7', iconUrl: 'https://www.google.com/s2/favicons?domain=max.com&sz=128', url: `https://play.max.com/search?q=${q}` }
  }
  if (p.includes('prime') || p.includes('amazon')) {
    return { name: 'Prime Video', letter: 'P', bg: '#00A8E1', iconUrl: 'https://www.google.com/s2/favicons?domain=primevideo.com&sz=128', url: `https://www.amazon.com/s?k=${q}&i=instant-video` }
  }
  if (p.includes('apple')) {
    return { name: 'Apple TV', letter: 'A', bg: '#111827', iconUrl: 'https://www.google.com/s2/favicons?domain=tv.apple.com&sz=128', url: `https://tv.apple.com/search?term=${q}` }
  }
  if (p.includes('google') || p.includes('play')) {
    return { name: 'Google Play Movies', letter: 'G', bg: '#01875F', iconUrl: 'https://www.google.com/s2/favicons?domain=play.google.com&sz=128', url: `https://play.google.com/store/search?q=${q}&c=movies` }
  }
  if (p.includes('hotstar') || p.includes('disney')) {
    return { name: 'JioHotstar', letter: 'J', bg: '#0C2044', iconUrl: 'https://www.google.com/s2/favicons?domain=hotstar.com&sz=128', url: `https://www.hotstar.com/in/explore?search_query=${q}` }
  }
  if (p.includes('netflix')) {
    return { name: 'Netflix', letter: 'N', bg: '#E50914', iconUrl: 'https://www.google.com/s2/favicons?domain=netflix.com&sz=128', url: `https://www.netflix.com/search?q=${q}` }
  }
  if (p.includes('hulu')) {
    return { name: 'Hulu', letter: 'H', bg: '#1CE783', iconUrl: 'https://www.google.com/s2/favicons?domain=hulu.com&sz=128', url: `https://www.hulu.com/search?q=${q}` }
  }
  if (p.includes('youtube')) {
    return { name: 'YouTube', letter: 'Y', bg: '#FF0000', iconUrl: 'https://www.google.com/s2/favicons?domain=youtube.com&sz=128', url: `https://www.youtube.com/results?search_query=${q}+movie` }
  }
  return {
    name: rawName || 'Watch',
    letter: (rawName || 'W').charAt(0).toUpperCase(),
    bg: 'var(--pc-surf3)',
    iconUrl: null,
    url: `https://www.google.com/search?q=${encodeURIComponent(`watch ${movieTitle} on ${rawName}`)}`,
  }
}

function normalizeCastNames(raw) {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string' && raw.trim()) {
    const cleaned = raw
      .replace(/\s+in\s+supporting\s+roles?/gi, '')
      .replace(/\bwith\s+/gi, '')
      .replace(/\band\s+/gi, ', ')
    return cleaned
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s && s.length > 1 && !/^(and|with|starring|roles?)$/i.test(s))
  }
  return []
}

export default function PcMovieDetail({
  item: initialItem,
  backLabel = null,
  onClose,
  onUpdate,
  onDelete,
  onSyntheticPatch,
  onSaveSynthetic,
  onToggleSyntheticChecked,
  toast,
}) {
  const {
    item,
    harvestedLinks,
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
  } = usePcDetailItem(initialItem, { onUpdate, onDelete, onClose, onSyntheticPatch, toast })

  const [activeTab, setActiveTab] = useState('overview')
  const [watchTab, setWatchTab] = useState('stream')
  const [showAllCast, setShowAllCast] = useState(false)
  const [savedSimilarMap, setSavedSimilarMap] = useState({})

  const entity = useMemo(() => normalizeEntity(item), [item])
  const extra = useMemo(() => normalizeExtraData(item), [item])
  const attrs = useMemo(() => (entity?.attributes && typeof entity.attributes === 'object' ? entity.attributes : {}), [entity])

  const attr = (...keys) => {
    const sources = [item, attrs, extra, entity]
    for (const k of keys) {
      const lower = k.toLowerCase()
      for (const src of sources) {
        if (!src || typeof src !== 'object') continue
        if (src[k] != null && typeof src[k] !== 'object' && String(src[k]).trim() !== '') return src[k]
        for (const [ak, av] of Object.entries(src)) {
          if (ak.toLowerCase() === lower && av != null && typeof av !== 'object' && String(av).trim() !== '') return av
        }
      }
    }
    return ''
  }

  const year = attr('year', 'release_year', 'release_date', 'released')
  const runtime = attr('runtime', 'duration', 'running_time')
  const genre = attr('genre', 'genres')
  const director = attr('director', 'creator') || item?.author || ''
  const rawRated = attr('rated', 'certification', 'mpaa_rating', 'mpaa')
  const rated = rawRated && !/^unrated$/i.test(String(rawRated).trim()) ? rawRated : ''
  const score = attr('score', 'imdb_rating', 'imdb_score', 'tmdb_score', 'tmdb_rating', 'vote_average', 'rating')

  const statusVal = MOVIE_STATUS_OPTIONS.some((o) => o.key === item?.progress) ? item.progress : 'unstarted'
  const userRating = Number(item?.rating || 0)

  const { overview } = useMemo(() => parseSummaryParts(item), [item])
  const rawSynopsis = entity?.synopsis || overview || entity?.summary || entity?.description || item?.summary || ''
  const synopsis = rawSynopsis && !/^saved as plain link$/i.test(String(rawSynopsis).trim()) ? rawSynopsis : ''

  // Auto-hydrate unenriched synthetic movie items (e.g. from large roundups) on mount
  useEffect(() => {
    if (!item?.synthetic || !item?.title) return
    if (typeof api.searchLibraryLookup !== 'function' || typeof api.lookupLibraryItem !== 'function') return
    const hasPoster = Boolean(item?.thumbnail_url || entity?.poster || entity?.cover || extra?.poster || extra?.cover)
    if (hasPoster && synopsis && synopsis.length > 35) return
    let cancelled = false
    Promise.resolve(api.searchLibraryLookup('movie', item.title, 3))
      .then((res) => {
        const hits = res?.items || []
        const chosen = hits.find((h) => !/(film series|franchise)/i.test(String(h?.id || ''))) || hits[0]
        if (!chosen?.id || cancelled) return null
        return api.lookupLibraryItem('movie', String(chosen.id))
      })
      .then((lookupRes) => {
        if (cancelled || !lookupRes?.fields) return
        const fMap = {}
        for (const [k, v] of Object.entries(lookupRes.fields)) {
          fMap[k] = (v && typeof v === 'object' && 'value' in v) ? v.value : v
        }
        const nextPoster = fMap.poster || fMap.cover || ''
        const nextEntity = { ...entity, ...fMap }
        const nextExtra = { ...extra, ...fMap }
        patchItem({
          thumbnail_url: nextPoster || item?.thumbnail_url || '',
          summary: fMap.synopsis || item?.summary || '',
          entity: nextEntity,
          extra_data: nextExtra,
        })
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [item?.synthetic, item?.checklistItemId, item?.title])

  const resources = useMemo(() => normalizeArray(item?.resources), [item?.resources])
  const entityActions = useMemo(() => normalizeArray(entity?.actions), [entity?.actions])

  const watchProviders = useMemo(() => {
    const wp =
      item?.watch_providers ||
      item?.where_to_watch ||
      extra?.watch_providers ||
      extra?.where_to_watch ||
      entity?.watch_providers ||
      entity?.where_to_watch ||
      attrs?.where_to_watch ||
      attrs?.watch_providers ||
      null

    const stream = []
    const rent = []
    const buy = []
    const movieTitle = item?.title || entity?.title || 'Movie'

    const pushProvider = (target, rawEntry, mode) => {
      if (!rawEntry) return
      const name = typeof rawEntry === 'string'
        ? rawEntry.trim()
        : String(rawEntry.name || rawEntry.provider || rawEntry.label || '').trim()
      if (!name) return
      if (target.some((e) => e.name.toLowerCase() === name.toLowerCase())) return
      const meta = getWatchProviderMeta(name, movieTitle)
      const defaultDesc = mode === 'stream'
        ? 'Included with subscription'
        : mode === 'rent'
          ? 'Available to rent'
          : 'Available to purchase'
      target.push({
        name: meta.name || name,
        letter: meta.letter,
        bg: meta.bg,
        iconUrl: (typeof rawEntry === 'object' ? rawEntry.iconUrl || rawEntry.logo_url || rawEntry.logo : null) || meta.iconUrl,
        quality: typeof rawEntry === 'object' ? (rawEntry.quality || rawEntry.desc || defaultDesc) : defaultDesc,
        url: (typeof rawEntry === 'object' ? rawEntry.url : null) || meta.url,
      })
    }

    if (wp && typeof wp === 'object' && !Array.isArray(wp)) {
      normalizeArray(wp.stream || wp.flatrate).forEach((p) => pushProvider(stream, p, 'stream'))
      normalizeArray(wp.rent).forEach((p) => pushProvider(rent, p, 'rent'))
      normalizeArray(wp.buy).forEach((p) => pushProvider(buy, p, 'buy'))
    } else if (Array.isArray(wp)) {
      wp.forEach((p) => {
        const mode = typeof p === 'object' ? (p?.mode || 'stream') : 'stream'
        if (mode === 'rent') pushProvider(rent, p, 'rent')
        else if (mode === 'buy') pushProvider(buy, p, 'buy')
        else pushProvider(stream, p, 'stream')
      })
    }

    entityActions
      .filter((a) => a?.kind === 'watch' && /^https?:\/\//i.test(a?.url || ''))
      .forEach((a) => {
        const mode = a.mode || 'stream'
        const entry = { name: a.label || 'Watch', url: a.url }
        if (mode === 'rent') pushProvider(rent, entry, 'rent')
        else if (mode === 'buy') pushProvider(buy, entry, 'buy')
        else pushProvider(stream, entry, 'stream')
      })

    return { stream, rent, buy }
  }, [item, extra, entity, attrs, entityActions])

  const effectiveWatchTab = watchProviders[watchTab]?.length > 0
    ? watchTab
    : (watchProviders.stream.length > 0 ? 'stream' : (watchProviders.rent.length > 0 ? 'rent' : (watchProviders.buy.length > 0 ? 'buy' : watchTab)))
  const hasWatchProviders = watchProviders.stream.length + watchProviders.rent.length + watchProviders.buy.length > 0
  const activeProviders = watchProviders[effectiveWatchTab] || []

  const trailers = useMemo(() => {
    const candidates = [
      ...normalizeArray(item?.trailers),
      ...normalizeArray(extra?.trailers),
      ...normalizeArray(entity?.trailers),
      ...normalizeArray(attrs?.trailers),
    ]
    const seen = new Set()
    const list = []
    const pushTrailer = (tr) => {
      if (!tr) return
      const url = typeof tr === 'string' ? tr : (tr.url || tr.href || '')
      const title = typeof tr === 'object' ? (tr.title || tr.name || tr.label || 'Official trailer') : 'Official trailer'
      const key = url || title.toLowerCase()
      if (seen.has(key)) return
      seen.add(key)
      const ytId = extractYoutubeId(url)
      list.push({
        title,
        source: typeof tr === 'object' ? (tr.source || tr.sub || tr.site || (ytId ? 'YouTube' : '')) : (ytId ? 'YouTube' : ''),
        duration: typeof tr === 'object' ? (tr.duration || tr.dur || '') : '',
        url,
        thumb: (typeof tr === 'object' ? (tr.thumb || tr.thumbnail || tr.poster) : null) || (ytId ? `https://img.youtube.com/vi/${ytId}/mqdefault.jpg` : null),
      })
    }

    candidates.forEach(pushTrailer)
    entityActions
      .filter((a) => /^https?:\/\//i.test(a?.url || '') && /trailer|teaser/i.test(`${a.label || ''} ${a.kind || ''}`))
      .forEach((a) => pushTrailer({ title: a.label || 'Official trailer', url: a.url, source: 'YouTube' }))

    const directTrailer = attr('trailer', 'trailer_url')
    if (directTrailer && /^https?:\/\//i.test(String(directTrailer))) {
      pushTrailer({ title: 'Official trailer', url: String(directTrailer) })
    }
    if (item?.url && extractYoutubeId(item.url)) {
      pushTrailer({ title: 'Saved video', url: item.url, source: 'YouTube' })
    }
    resources
      .filter((r) => r && /trailer|teaser|video|youtube/i.test(`${r.type || ''} ${r.title || ''}`))
      .forEach(pushTrailer)

    return list
  }, [item, extra, entity, attrs, entityActions, resources])

  const ratingsList = useMemo(() => {
    const rawRatings = item?.ratings || extra?.ratings || entity?.ratings || attrs?.ratings
    if (Array.isArray(rawRatings) && rawRatings.length > 0) {
      return rawRatings.map((r) => ({
        source: String(r.source || r.name || 'RATING').toUpperCase(),
        value: String(r.value || r.score || ''),
        sub: r.sub || r.votes || '',
      })).filter((r) => r.value)
    }
    const list = []
    if (rawRatings && typeof rawRatings === 'object' && !Array.isArray(rawRatings)) {
      if (rawRatings.imdb) list.push({ source: 'IMDB', value: String(rawRatings.imdb), sub: '/ 10' })
      if (rawRatings.rotten_tomatoes) list.push({ source: 'ROTTEN TOMATOES', value: String(rawRatings.rotten_tomatoes).includes('%') ? String(rawRatings.rotten_tomatoes) : `${rawRatings.rotten_tomatoes}%`, sub: 'Critics' })
      if (rawRatings.tmdb) list.push({ source: 'TMDB', value: String(rawRatings.tmdb), sub: 'User score' })
      if (rawRatings.metacritic || rawRatings.metascore) list.push({ source: 'METACRITIC', value: String(rawRatings.metacritic || rawRatings.metascore), sub: 'Metascore' })
      if (list.length > 0) return list
    }
    const imdb = attr('imdb_rating', 'imdb_score', 'imdb')
    const rt = attr('rotten_tomatoes', 'rt_score', 'rt_rating', 'tomatometer')
    const tmdb = attr('tmdb_rating', 'tmdb_score', 'vote_average')
    const mc = attr('metascore', 'metacritic')
    if (imdb) list.push({ source: 'IMDB', value: String(imdb).includes('/') ? String(imdb) : `${imdb}`, sub: attr('imdb_votes') || '/ 10' })
    if (rt) list.push({ source: 'ROTTEN TOMATOES', value: String(rt).includes('%') ? String(rt) : `${rt}%`, sub: 'Critics' })
    if (tmdb) list.push({ source: 'TMDB', value: String(tmdb).includes('%') ? String(tmdb) : `${tmdb}`, sub: 'User score' })
    if (mc) list.push({ source: 'METACRITIC', value: String(mc), sub: 'Metascore' })
    if (list.length === 0 && score) {
      list.push({ source: 'SCORE', value: String(score), sub: '/ 10' })
    }
    return list
  }, [item, extra, entity, attrs, score])

  const castList = useMemo(() => {
    const crewSources = [
      ...normalizeArray(item?.cast_crew),
      ...normalizeArray(extra?.cast_crew),
      ...normalizeArray(entity?.cast_crew),
      ...normalizeArray(attrs?.cast_crew),
    ]
    const raw = crewSources.length
      ? crewSources
      : normalizeCastNames(
          item?.cast ||
          extra?.cast ||
          entity?.cast ||
          attrs?.cast ||
          attrs?.actors ||
          []
        )
    const list = raw.map((c) => {
      if (typeof c === 'string') return { name: c, role: 'Cast', photo: '' }
      let photo = c?.photo || c?.image || c?.profile_url || c?.profile_path || ''
      if (photo && photo.startsWith('/') && !photo.startsWith('http')) {
        photo = `https://image.tmdb.org/t/p/w185${photo}`
      }
      return {
        name: c?.name || '',
        role: c?.role || c?.character || 'Cast',
        photo,
      }
    }).filter((c) => c.name)

    if (director) {
      const cleanDirector = String(director).replace(/^Dir\.?\s*/i, '').trim()
      if (cleanDirector && !list.some((p) => p.name.toLowerCase() === cleanDirector.toLowerCase())) {
        list.unshift({ name: cleanDirector, role: 'Director', photo: '' })
      }
    }
    return list
  }, [item, extra, entity, attrs, director])

  const similarMovies = useMemo(() => {
    const raw = normalizeArray(item?.similar).length
      ? normalizeArray(item?.similar)
      : normalizeArray(extra?.similar).length
        ? normalizeArray(extra?.similar)
        : normalizeArray(entity?.similar).length
          ? normalizeArray(entity?.similar)
          : normalizeArray(attrs?.similar).length
            ? normalizeArray(attrs?.similar)
            : normalizeArray(item?.recommendations || extra?.recommendations || entity?.recommendations || attrs?.recommendations)
    return raw
      .filter((m) => m && m.title)
      .map((m) => {
        let poster = m.poster || m.poster_path || ''
        if (poster && poster.startsWith('/') && !poster.startsWith('http')) {
          poster = `https://image.tmdb.org/t/p/w300${poster}`
        }
        return {
          ...m,
          poster,
          meta: m.meta || (m.year ? `${m.year}${genre ? ` · ${genre}` : ''}` : ''),
          rating: m.rating || m.score || '',
          tag: m.tag || m.reason || '',
        }
      })
  }, [item, extra, entity, attrs, genre])

  const linksCount = (item?.url ? 1 : 0) + buildCuratedLinks(item, harvestedLinks).length
  const notesCount = item?.notes && String(item.notes).trim() ? 1 : 0

  const detailRows = useMemo(() => [
    { label: 'Year', value: year },
    { label: 'Runtime', value: runtime },
    { label: 'Genre', value: genre },
    { label: 'Director', value: director },
    { label: 'Rated', value: rated },
    { label: 'Score', value: score ? String(score) : '' },
  ], [year, runtime, genre, director, rated, score])

  const handleSaveSimilar = async (movie, idx) => {
    setSavedSimilarMap((prev) => ({ ...prev, [idx]: 'saving' }))
    try {
      await api.addLibraryItem({
        title: movie.title,
        url: movie.url || undefined,
        kind: 'movie',
      })
      setSavedSimilarMap((prev) => ({ ...prev, [idx]: 'saved' }))
      toast?.(`Saved "${movie.title}" to Library`, 'ok')
    } catch (err) {
      setSavedSimilarMap((prev) => ({ ...prev, [idx]: 'error' }))
      toast?.(err?.message || 'Could not save movie', 'bad')
    }
  }

  const savedFromCard = (item?.source_url || extra?.saved_from || extra?.saved_from_title) ? (
    <div className="pc-card-compact">
      <div className="pc-card-head">
        <div className="pc-card-title">Saved from</div>
      </div>
      <div style={{ fontSize: 13, color: 'var(--pc-mute)' }}>
        {extra?.saved_from_title || 'The post you saved'}
      </div>
      {(item?.source_url || item?.url) && (
        <div style={{ marginTop: 10 }}>
          <button
            type="button"
            className="pc-btn s"
            onClick={() => window.open(item.source_url || item.url, '_blank', 'noopener,noreferrer')}
          >
            <PcIcon name="external" size={15} />
            Open the original
          </button>
        </div>
      )}
    </div>
  ) : null

  const metaLine = [year, runtime, genre].filter(Boolean).join(' · ')

  return (
    <PcDetailShell
      kindLabel="Movie"
      item={item}
      backLabel={backLabel}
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
          onSaveSynthetic={onSaveSynthetic}
          onToggleSyntheticChecked={onToggleSyntheticChecked}
          extraCardsAfterCollections={savedFromCard}
        />
      }
    >
      {/* Movie Hero */}
      <div
        className="pc-movie-hero"
        style={{
          position: 'relative',
          padding: 20,
          borderRadius: 12,
          border: '1px solid var(--pc-line)',
          background: 'var(--pc-surf)',
          overflow: 'hidden',
        }}
      >
        {(entity?.backdrop || extra?.backdrop || (!item?.synthetic && item?.id && api.thumbnailUrl)) && (
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              backgroundImage: `url(${entity?.backdrop || extra?.backdrop || (!item?.synthetic && item?.id && api.thumbnailUrl ? api.thumbnailUrl(item.id, { full: true }) : item?.thumbnail_url)})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
              filter: 'blur(36px) saturate(1.25)',
              opacity: 0.16,
              transform: 'scale(1.12)',
              pointerEvents: 'none',
            }}
          />
        )}
        <div className="pc-movie-poster" style={{ position: 'relative', zIndex: 1 }}>
          <PcItemMedia item={item} fallbackIcon="film" />
          {trailers[0]?.url && (
            <button
              type="button"
              className="pc-glass-dark pc-trailer-pill"
              onClick={() => window.open(trailers[0].url, '_blank', 'noopener,noreferrer')}
            >
              <PcIcon name="play" size={11} />
              Trailer
            </button>
          )}
        </div>

        <div style={{ position: 'relative', zIndex: 1, flex: 1, minWidth: 0 }}>
          <h1 style={{ margin: 0, fontSize: 32, lineHeight: '38px', fontWeight: 800, letterSpacing: '-0.035em', color: 'var(--pc-ink)' }}>
            {item?.title || 'Untitled movie'}
          </h1>
          {metaLine && (
            <div style={{ marginTop: 8, fontSize: 14, color: 'var(--pc-mute)' }}>{metaLine}</div>
          )}
          {(score || rated) && (
            <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
              {score && <span className="pc-badge warn">★ {score}</span>}
              {rated && <span className="pc-badge">{rated}</span>}
            </div>
          )}

          <div style={{ marginTop: 22 }}>
            <div className="pc-mono" style={{ fontSize: 11, fontWeight: 500, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--pc-mute2)' }}>
              Your status
            </div>
            <div style={{ marginTop: 8 }}>
              <PcSegmentedControl
                options={MOVIE_STATUS_OPTIONS}
                value={statusVal}
                width={330}
                onChange={(nextStatus) => patchItem({ progress: nextStatus }, 'Watch status updated')}
              />
            </div>
          </div>

          <div style={{ marginTop: 20 }}>
            <div className="pc-mono" style={{ fontSize: 11, fontWeight: 500, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--pc-mute2)' }}>
              Your rating
            </div>
            <div style={{ marginTop: 8, display: 'flex', gap: 4, alignItems: 'center' }}>
              {[1, 2, 3, 4, 5].map((star) => {
                const active = star <= userRating
                return (
                  <button
                    key={star}
                    type="button"
                    aria-label={`Rate ${star} stars`}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      padding: 0,
                      cursor: 'pointer',
                      color: active ? 'var(--pc-warn)' : 'var(--pc-surf3)',
                    }}
                    onClick={() => patchItem({ rating: star === userRating ? 0 : star }, 'Rating saved')}
                  >
                    <PcIcon name="star" size={22} filled />
                  </button>
                )
              })}
              {userRating > 0 && (
                <span className="pc-mono" style={{ marginLeft: 10, fontSize: 12, color: 'var(--pc-mute)' }}>
                  {userRating} / 5
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <PcTabs
        activeTab={activeTab}
        onChange={setActiveTab}
        tabs={[
          { id: 'overview', label: 'Overview' },
          { id: 'links', label: 'Links', count: linksCount },
          { id: 'notes', label: 'Notes', count: notesCount },
        ]}
      />

      {activeTab === 'overview' && (
        <div>
          {hasWatchProviders && (
            <div className="pc-card">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 700 }}>Where to watch</div>
                  <div style={{ fontSize: 11.5, color: 'var(--pc-mute)', marginTop: 2 }}>
                    Streaming availability · JustWatch / TMDB
                  </div>
                </div>
                <PcSegmentedControl
                  value={effectiveWatchTab}
                  onChange={setWatchTab}
                  width={270}
                  options={[
                    { key: 'stream', label: `Stream ${watchProviders.stream.length}` },
                    { key: 'rent', label: `Rent ${watchProviders.rent.length}` },
                    { key: 'buy', label: `Buy ${watchProviders.buy.length}` },
                  ]}
                />
              </div>
              {activeProviders.length > 0 ? (
                activeProviders.map((prov, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 14,
                      minHeight: 62,
                      borderBottom: idx < activeProviders.length - 1 ? '1px solid var(--pc-line2)' : 'none',
                    }}
                  >
                    <span
                      style={{
                        display: 'flex',
                        width: 38,
                        height: 38,
                        borderRadius: 9,
                        background: prov.bg || 'var(--pc-surf3)',
                        color: prov.bg && prov.bg !== 'var(--pc-surf3)' ? '#fff' : 'inherit',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontWeight: 800,
                        overflow: 'hidden',
                      }}
                    >
                      {prov.iconUrl ? (
                        <img
                          src={prov.iconUrl}
                          alt={prov.name || 'Provider'}
                          style={{ width: 24, height: 24, borderRadius: 4, objectFit: 'contain' }}
                          onError={(e) => { e.currentTarget.style.display = 'none' }}
                        />
                      ) : (prov.letter || (prov.name || prov.provider || 'W').charAt(0).toUpperCase())}
                    </span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 14, fontWeight: 600 }}>{prov.name || prov.provider}</div>
                      {prov.quality && (
                        <div style={{ fontSize: 12, color: 'var(--pc-mute)' }}>{prov.quality}</div>
                      )}
                    </div>
                    {prov.url && (
                      <button
                        type="button"
                        className="pc-btn t"
                        style={{ height: 30 }}
                        onClick={() => window.open(prov.url, '_blank', 'noopener,noreferrer')}
                      >
                        <PcIcon name="external" size={14} />
                        Open
                      </button>
                    )}
                  </div>
                ))
              ) : (
                <div style={{ fontSize: 13, color: 'var(--pc-mute)', padding: '8px 0' }}>
                  No providers listed for this option.
                </div>
              )}
            </div>
          )}

          {trailers.length > 0 && (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">Trailers and extras</h2>
              </div>
              <div className="pc-grid-3">
                {trailers.map((tr, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: 'flex',
                      gap: 12,
                      alignItems: 'center',
                      padding: 10,
                      borderRadius: 10,
                      background: 'var(--pc-surf2)',
                      border: '1px solid var(--pc-line)',
                      cursor: tr.url ? 'pointer' : 'default',
                    }}
                    onClick={() => tr.url && window.open(tr.url, '_blank', 'noopener,noreferrer')}
                  >
                    <div
                      style={{
                        position: 'relative',
                        flex: 'none',
                        width: 104,
                        height: 60,
                        borderRadius: 5,
                        background: 'var(--pc-t-video)',
                        color: 'var(--pc-mute2)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        overflow: 'hidden',
                      }}
                    >
                      {tr.thumb && (
                        <img
                          src={tr.thumb}
                          alt={tr.title || 'Trailer'}
                          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                      )}
                      <span
                        style={{
                          position: 'relative',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          width: 28,
                          height: 28,
                          borderRadius: 14,
                          background: tr.thumb ? 'rgba(0,0,0,0.65)' : 'transparent',
                          color: tr.thumb ? '#fff' : 'inherit',
                        }}
                      >
                        <PcIcon name="play" size={16} />
                      </span>
                      {tr.duration && (
                        <span
                          className="pc-glass-dark pc-mono"
                          style={{
                            position: 'absolute',
                            right: 6,
                            bottom: 6,
                            height: 18,
                            padding: '0 6px',
                            borderRadius: 4,
                            color: '#fff',
                            fontSize: 10.5,
                            display: 'flex',
                            alignItems: 'center',
                          }}
                        >
                          {tr.duration}
                        </span>
                      )}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div className="pc-clamp1" style={{ fontSize: 13.5, fontWeight: 600 }}>
                        {tr.title || 'Trailer'}
                      </div>
                      {tr.source && (
                        <div className="pc-clamp1" style={{ fontSize: 12, color: 'var(--pc-mute)' }}>
                          {tr.source}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {ratingsList.length > 0 && (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">Ratings</h2>
              </div>
              <div className="pc-grid-3">
                {ratingsList.map((r, idx) => (
                  <div key={idx} className="pc-card-compact" style={{ padding: 16 }}>
                    <div className="pc-mono" style={{ fontSize: 11, color: 'var(--pc-mute2)', letterSpacing: '0.06em' }}>
                      {r.source}
                    </div>
                    <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: '-0.03em', marginTop: 6 }}>
                      {r.value}
                    </div>
                    {r.sub && (
                      <div style={{ fontSize: 12, color: 'var(--pc-mute)' }}>{r.sub}</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="pc-section">
            <div className="pc-section-head">
              <h2 className="pc-section-title">Synopsis</h2>
              <button
                type="button"
                className="pc-btn g"
                disabled={enriching}
                style={{ height: 'auto', padding: 0, fontSize: 12.5, color: 'var(--pc-blue-ink)' }}
                onClick={handleEnrich}
              >
                {enriching ? 'Refreshing…' : 'Re-enrich'}
              </button>
            </div>
            <div className="pc-card">
              {(enriching || isProcessing) && !synopsis ? (
                <div data-testid="pc-movie-synopsis-skeleton" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="pc-shimmer" style={{ height: 13, width: '92%' }} />
                  <div className="pc-shimmer" style={{ height: 13, width: '84%' }} />
                  <div className="pc-shimmer" style={{ height: 13, width: '68%' }} />
                </div>
              ) : (
                <p style={{ margin: 0, fontSize: 14, lineHeight: '22px', color: synopsis ? 'var(--pc-ink)' : 'var(--pc-mute)' }}>
                  {synopsis || 'No synopsis available yet.'}
                </p>
              )}
            </div>
          </div>

          {detailRows.some((r) => r.value) && (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">Details</h2>
              </div>
              <div className="pc-card-compact">
                {detailRows.filter((r) => r.value).map((r) => (
                  <div key={r.label} className="pc-kv-row">
                    <span className="pc-kv-label">{r.label}</span>
                    <span className="pc-kv-val">{r.value}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {item?.notes && String(item.notes).trim() && (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">Your notes</h2>
                <button
                  type="button"
                  className="pc-btn g"
                  style={{ height: 'auto', padding: 0, fontSize: 12.5, color: 'var(--pc-blue-ink)' }}
                  onClick={() => setActiveTab('notes')}
                >
                  Edit
                </button>
              </div>
              <div className="pc-card-compact">
                <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: 'var(--pc-ink)' }}>
                  {String(item.notes).trim()}
                </p>
              </div>
            </div>
          )}

          {(similarMovies.length === 0 || trailers.length === 0 || ratingsList.length <= 1) && (
            <div className="pc-section">
              <div className="pc-card-compact" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ fontSize: 13, color: 'var(--pc-mute)' }}>
                  Fetch full TMDB / IMDb ratings, trailers, and similar movies from providers.
                </div>
                <button
                  type="button"
                  className="pc-btn s"
                  disabled={enriching}
                  onClick={handleEnrich}
                >
                  {enriching ? 'Fetching…' : 'Fetch movie details'}
                </button>
              </div>
            </div>
          )}

          {castList.length > 0 && (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">Cast and crew</h2>
                {castList.length > 6 && (
                  <button
                    type="button"
                    className="pc-btn g"
                    style={{ height: 'auto', padding: 0, color: 'var(--pc-blue-ink)', fontSize: 13 }}
                    onClick={() => setShowAllCast((v) => !v)}
                  >
                    {showAllCast ? 'Show less' : 'See all'}
                  </button>
                )}
              </div>
              <div className="pc-grid-3">
                {(showAllCast ? castList : castList.slice(0, 6)).map((person, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '10px 12px',
                      borderRadius: 10,
                      background: 'var(--pc-surf2)',
                      border: '1px solid var(--pc-line)',
                    }}
                  >
                    <PcCastAvatar person={person} />
                    <div style={{ minWidth: 0 }}>
                      <div className="pc-clamp1" style={{ fontSize: 13.5, fontWeight: 600 }}>{person.name}</div>
                      {person.role && (
                        <div className="pc-clamp1" style={{ fontSize: 12, color: 'var(--pc-mute)' }}>{person.role}</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {similarMovies.length > 0 && (
            <div className="pc-section">
              <div className="pc-section-head">
                <h2 className="pc-section-title">Similar movies</h2>
              </div>
              <div className="pc-grid-4">
                {similarMovies.slice(0, 4).map((m, idx) => {
                  const st = savedSimilarMap[idx]
                  return (
                    <div key={idx} className="pc-card-compact" style={{ padding: 10 }}>
                      <div
                        style={{
                          position: 'relative',
                          height: 130,
                          borderRadius: 6,
                          background: 'var(--pc-thumb)',
                          color: 'var(--pc-mute2)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          overflow: 'hidden',
                        }}
                      >
                        {m.poster ? (
                          <img src={m.poster} alt={m.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                          <PcIcon name="film" size={30} />
                        )}
                        {m.rating && (
                          <span
                            className="pc-glass-dark pc-mono"
                            style={{
                              position: 'absolute',
                              left: 8,
                              top: 8,
                              height: 20,
                              padding: '0 7px',
                              borderRadius: 5,
                              color: '#fff',
                              fontSize: 11,
                              display: 'flex',
                              alignItems: 'center',
                            }}
                          >
                            ★ {m.rating}
                          </span>
                        )}
                      </div>
                      <div className="pc-clamp1" style={{ marginTop: 10, fontSize: 13.5, fontWeight: 700 }}>{m.title}</div>
                      {m.meta && <div className="pc-clamp1" style={{ fontSize: 12, color: 'var(--pc-mute)' }}>{m.meta}</div>}
                      <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        {m.tag && <span className="pc-badge">{m.tag}</span>}
                        <button
                          type="button"
                          aria-label="Save"
                          className="pc-btn s pc-btn-icon"
                          style={{ height: 28, width: 28, marginLeft: 'auto' }}
                          disabled={st === 'saving' || st === 'saved'}
                          onClick={() => handleSaveSimilar(m, idx)}
                        >
                          <PcIcon name={st === 'saved' ? 'check' : 'plus'} size={14} />
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'links' && (
        <PcLinksTab
          item={item}
          harvestedLinks={harvestedLinks}
          onPatchItem={patchItem}
          toast={toast}
        />
      )}

      {activeTab === 'notes' && (
        <PcNotesTab item={item} onPatchItem={patchItem} />
      )}
    </PcDetailShell>
  )
}
