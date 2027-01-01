import { api } from '../../../../api.js'

export const PC_PRIMARY_TYPES = [
  { id: 'all', label: 'All' },
  { id: 'video', label: 'Video' },
  { id: 'article', label: 'Article' },
  { id: 'post', label: 'Post' },
  { id: 'note', label: 'Note' },
  { id: 'movie', label: 'Movie' },
  { id: 'recipe', label: 'Recipe' },
]

export const PC_ALL_TYPES = [
  { id: 'all', label: 'All types', icon: 'grid' },
  { id: 'video', label: 'Video', icon: 'video' },
  { id: 'article', label: 'Article', icon: 'article' },
  { id: 'post', label: 'Post', icon: 'post' },
  { id: 'podcast', label: 'Podcast', icon: 'podcast' },
  { id: 'note', label: 'Note', icon: 'note' },
  { id: 'checklist', label: 'Checklist', icon: 'checklist' },
  { id: 'recipe', label: 'Recipe', icon: 'recipe' },
  { id: 'movie', label: 'Movie', icon: 'movie' },
  { id: 'game', label: 'Game', icon: 'game' },
  { id: 'book', label: 'Book', icon: 'book' },
  { id: 'place', label: 'Place', icon: 'place' },
  { id: 'product', label: 'Product', icon: 'product' },
]

export function getKindTint(kind) {
  const k = String(kind || '').toLowerCase()
  if (k === 'video' || k === 'reel') return 'var(--t-video)'
  if (k === 'recipe') return 'var(--t-recipe)'
  if (k === 'game') return 'var(--t-game)'
  if (k === 'place') return 'var(--t-place)'
  if (k === 'note' || k === 'checklist') return 'var(--t-note)'
  return 'var(--t-other)'
}

export function getKindIcon(kind) {
  const k = String(kind || '').toLowerCase()
  if (k === 'video' || k === 'reel') return 'video'
  if (k === 'article' || k === 'pdf' || k === 'file') return 'article'
  if (k === 'post') return 'post'
  if (k === 'note') return 'note'
  if (k === 'checklist') return 'checklist'
  if (k === 'recipe') return 'recipe'
  if (k === 'movie' || k === 'series') return 'movie'
  if (k === 'game') return 'game'
  if (k === 'book') return 'book'
  if (k === 'podcast') return 'podcast'
  if (k === 'place') return 'place'
  if (k === 'product') return 'product'
  return 'article'
}

export function getKindLabel(kind) {
  const k = String(kind || '').toLowerCase()
  if (!k) return 'Item'
  return k.charAt(0).toUpperCase() + k.slice(1)
}

export function getItemDomain(url) {
  if (!url) return ''
  try {
    return new URL(url.startsWith('http') ? url : `https://${url}`).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

export function getItemSourceLabel(item) {
  if (!item) return ''
  if (item.author) return item.author
  if (item.site) return item.site
  if (item.source) return item.source
  const domain = getItemDomain(item.url)
  if (domain) return domain
  if (String(item.kind || '').toLowerCase() === 'note') return 'Personal Note'
  if (String(item.kind || '').toLowerCase() === 'checklist') return 'Checklist'
  return getKindLabel(item.kind)
}

export function getItemThumbnail(item) {
  if (!item) return ''
  if (item.thumbnail_url && /^(https?:\/\/|data:|blob:)/i.test(item.thumbnail_url)) {
    return item.thumbnail_url
  }
  const entCover = item.entity?.poster || item.entity?.cover || item.extra_data?.poster || item.extra_data?.cover
  if (item.thumbnail_path || item.has_thumbnail) {
    return api.thumbnailUrl(item.id)
  }
  if (typeof entCover === 'string' && /^https?:\/\//i.test(entCover)) {
    return entCover
  }
  if (item.id && !String(item.id).startsWith('local-')) {
    return api.thumbnailUrl(item.id)
  }
  return ''
}

export function formatDuration(secondsOrStr) {
  if (!secondsOrStr) return ''
  if (typeof secondsOrStr === 'string' && secondsOrStr.includes(':')) return secondsOrStr
  const total = Number(secondsOrStr)
  if (!Number.isFinite(total) || total <= 0) return ''
  const hrs = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = Math.floor(total % 60)
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${mins}:${String(secs).padStart(2, '0')}`
}

export function getProgressLabel(item) {
  const p = String(item?.progress || '').toLowerCase()
  const k = String(item?.kind || '').toLowerCase()
  if (p === 'completed' || p === 'done' || p === 'read') return 'Done'
  if (p === 'in_progress' || p === 'watching' || p === 'reading') {
    if (k === 'video') return 'Watching'
    if (k === 'recipe') return 'Cooking'
    return 'In progress'
  }
  if (k === 'video') return 'Want to watch'
  if (k === 'movie') return 'Watchlist'
  if (k === 'game') return 'Wishlist'
  if (k === 'recipe') return 'To cook'
  if (k === 'note' || k === 'checklist') return 'To do'
  if (p === 'unstarted' || !p) return 'To read'
  return p
}

function parseCalendarDateLocal(dateValue) {
  if (!dateValue) return null
  const str = String(dateValue).trim()
  const ymd = str.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (ymd) {
    return new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]))
  }
  const d = new Date(str)
  return Number.isNaN(d.getTime()) ? null : d
}

function getTimelineDateKey(item) {
  const raw = item?.consumed_on || item?.saved_at || item?.created_at || item?.updated_at
  const str = String(raw || '').trim()
  const ymd = str.match(/^(\d{4}-\d{2}-\d{2})/)
  if (ymd) return ymd[1]
  const d = parseCalendarDateLocal(raw)
  if (!d) return '0000-00-00'
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function getTimelineSortTime(item) {
  const raw = item?.consumed_on || item?.saved_at || item?.created_at || item?.updated_at
  const d = parseCalendarDateLocal(raw)
  if (!d) return 0
  const fallback = parseCalendarDateLocal(item?.saved_at || item?.created_at)
  const str = String(raw || '').trim()
  // Combine calendar day from consumed_on with intra-day timestamp when both share the same day
  if (/^\d{4}-\d{2}-\d{2}$/.test(str) && fallback) {
    const fKey = `${fallback.getFullYear()}-${String(fallback.getMonth() + 1).padStart(2, '0')}-${String(fallback.getDate()).padStart(2, '0')}`
    if (fKey === str) return fallback.getTime()
  }
  return d.getTime()
}

export function formatShortDate(dateValue) {
  const d = parseCalendarDateLocal(dateValue)
  if (!d) return ''
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

export function formatTimelineHeading(dateValue) {
  const d = parseCalendarDateLocal(dateValue)
  if (!d) return 'EARLIER'
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const startOfItem = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const diffDays = Math.round((startOfToday - startOfItem) / 86400000)
  const formatted = d
    .toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
    .replace(/,/g, '')
    .toUpperCase()
  if (diffDays === 0) return `TODAY · ${formatted}`
  if (diffDays === 1) return `YESTERDAY · ${formatted}`
  return formatted
}

export function groupItemsByTimeline(items) {
  const map = new Map()
  for (const item of items || []) {
    const key = getTimelineDateKey(item)
    if (!map.has(key)) {
      const label = key === '0000-00-00' ? 'EARLIER' : formatTimelineHeading(key)
      map.set(key, { key, label, items: [] })
    }
    map.get(key).items.push(item)
  }
  const groups = Array.from(map.values()).sort((a, b) => b.key.localeCompare(a.key))
  for (const g of groups) {
    g.items.sort((a, b) => {
      const ta = getTimelineSortTime(a)
      const tb = getTimelineSortTime(b)
      if (ta !== tb) return tb - ta
      return (Number(b.id) || 0) - (Number(a.id) || 0)
    })
  }
  return groups
}

export function normalizeTags(tags) {
  if (Array.isArray(tags)) return tags.filter(Boolean).map(String)
  if (typeof tags === 'string') {
    return tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
  }
  return []
}

export function isItemFavorite(item) {
  return Boolean(item?.is_favorite || item?.favorite || item?.rating === 5)
}

export function getItemResourceLinks(item) {
  if (!item) return []
  let res = item.resources
  if (typeof res === 'string') {
    try {
      res = JSON.parse(res)
    } catch {
      res = []
    }
  }
  const extra = typeof item.extra_data === 'string'
    ? (() => { try { return JSON.parse(item.extra_data) } catch { return {} } })()
    : (item.extra_data || {})
  const candidates = []
  if (Array.isArray(res)) candidates.push(...res)
  if (Array.isArray(extra?.entities)) {
    for (const ent of extra.entities) {
      if (ent && ent.url && ent.url_verified !== false) {
        candidates.push({ url: ent.url, name: ent.name || ent.title, type: ent.type || ent.kind || 'link' })
      }
      if (Array.isArray(ent?.links)) {
        for (const lnk of ent.links) {
          if (lnk?.url && lnk.url_verified !== false) {
            candidates.push({ url: lnk.url, name: lnk.label || ent.name, type: ent.type || 'link' })
          }
        }
      }
    }
  }
  const links = []
  const seenUrls = new Set()
  for (const r of candidates) {
    if (!r || !r.url) continue
    const t = String(r.type || '').toLowerCase()
    if (['avatar', 'slide', 'image', 'photo', 'video', 'mp4'].includes(t)) continue
    const uStr = String(r.url).trim()
    if (!/^https?:\/\//i.test(uStr)) continue
    if (/^https?:\/\/(?:www\.)?(?:google\.[a-z.]+\/search|bing\.com\/search)\b/i.test(uStr)) continue
    if (/(?:fbcdn\.net|scontent[^.]*\.|cdninstagram\.com)/i.test(uStr)) continue
    const key = uStr.toLowerCase()
    if (seenUrls.has(key)) continue
    seenUrls.add(key)
    const label = r.name || r.title || getItemDomain(uStr)
    if (label) {
      links.push({ url: uStr, label, type: t || 'link' })
    }
    if (links.length >= 2) break
  }
  if (links.length === 0 && item.url) {
    const domain = getItemDomain(item.url)
    if (domain) {
      links.push({ url: item.url, label: domain, type: item.kind || 'globe' })
    }
  }
  return links
}

