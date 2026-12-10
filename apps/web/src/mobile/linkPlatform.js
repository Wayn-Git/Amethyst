import { appendAuthToken } from '../api.js'
import { safeStorage } from '../lib/storage.js'

export const thumbnailBlobCache = new Map()

/**
 * Robust regex to extract YouTube video ID from standard, short, embed, shorts, or privacy-enhanced URLs.
 */
export function extractYoutubeId(url) {
  if (!url || typeof url !== 'string') return null
  const m = url.match(/(?:(?:youtube\.com|youtube-nocookie\.com)\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?|shorts)\/|.*[?&]v=)|youtu\.be\/)([\w-]{11})/i)
  return m ? m[1] : null
}

/**
 * Returns a reliable YouTube thumbnail image URL.
 */
export function getYoutubeThumbnail(url, quality = 'hqdefault') {
  const id = extractYoutubeId(url)
  if (!id) return null
  const q = quality === 'max' ? 'maxresdefault' : quality === 'mq' ? 'mqdefault' : quality === 'hq' ? 'hqdefault' : quality
  return `https://img.youtube.com/vi/${id}/${q}.jpg`
}

/**
 * Extracts shortcode from Instagram reel, post, or tv URL.
 */
export function extractInstagramShortcode(url) {
  if (!url || typeof url !== 'string') return null
  const m = url.match(/(?:instagram\.com|instagr\.am)\/(?:(?:share\/)?(?:reel|reels|p|tv))\/([\w-]+)/i)
  return m ? m[1] : null
}

/**
 * Extracts TikTok video ID.
 */
export function extractTikTokId(url) {
  if (!url || typeof url !== 'string') return null
  const m = url.match(/tiktok\.com\/(?:@[\w.-]+\/video\/|v\/)(\d+)/i)
  return m ? m[1] : null
}

/**
 * Extracts Steam Application ID from store or community URLs.
 */
export function extractSteamAppId(url) {
  if (!url || typeof url !== 'string') return null
  const m = url.match(/steampowered\.com\/app\/(\d+)/i)
  return m ? m[1] : null
}

/**
 * Returns Steam CDN header image URL for a game.
 */
export function getSteamThumbnail(url) {
  const appId = extractSteamAppId(url)
  if (!appId) return null
  return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`
}

/**
 * Cleanly extracts hostname from any URL string.
 */
export function getCleanDomain(url) {
  if (!url || typeof url !== 'string') return ''
  try {
    const parsed = new URL(url.startsWith('http') ? url : `https://${url}`)
    return parsed.hostname.replace(/^www\./, '').toLowerCase()
  } catch {
    return ''
  }
}

/**
 * Resolves platform identity, brand colors, badge label, and real website favicon URL.
 */
export function getLinkPlatform(url, explicitType = null) {
  const host = getCleanDomain(url)
  const u = (url || '').toLowerCase()
  const t = (explicitType || '').toLowerCase()

  // 1. Instagram
  if (host.includes('instagram.com') || host.includes('instagr.am')) {
    const isReel = u.includes('/reel/') || u.includes('/reels/')
    return {
      platform: 'instagram',
      label: isReel ? 'Reel' : 'Instagram',
      badgeText: isReel ? 'Reel' : 'Instagram',
      badgeBg: '#FCE8EE',
      badgeColor: '#C13584',
      iconBg: '#FCE8EE',
      iconColor: '#C13584',
      brandGradient: 'linear-gradient(45deg, #f09433 0%, #e6683c 25%, #dc2743 50%, #cc2366 75%, #bc1888 100%)',
      domain: host || 'instagram.com',
      faviconUrl: 'https://www.google.com/s2/favicons?domain=instagram.com&sz=64',
    }
  }

  // 2. YouTube
  if (host.includes('youtube.com') || host.includes('youtu.be')) {
    const isShorts = u.includes('/shorts/')
    return {
      platform: 'youtube',
      label: isShorts ? 'Shorts' : 'YouTube',
      badgeText: isShorts ? 'Shorts' : 'YouTube',
      badgeBg: '#FEEAEA',
      badgeColor: '#CC0000',
      iconBg: '#FEEAEA',
      iconColor: '#E32D2D',
      color: '#FF0000',
      domain: host || 'youtube.com',
      faviconUrl: 'https://www.google.com/s2/favicons?domain=youtube.com&sz=64',
    }
  }

  // 3. TikTok
  if (host.includes('tiktok.com')) {
    return {
      platform: 'tiktok',
      label: 'TikTok',
      badgeText: 'TikTok',
      badgeBg: '#E6F8F8',
      badgeColor: '#008285',
      iconBg: '#E6F8F8',
      iconColor: '#000000',
      domain: host || 'tiktok.com',
      faviconUrl: 'https://www.google.com/s2/favicons?domain=tiktok.com&sz=64',
    }
  }

  // 4. X / Twitter
  if (host.includes('x.com') || host.includes('twitter.com')) {
    return {
      platform: 'x',
      label: 'X',
      badgeText: 'X',
      badgeBg: '#ECECF0',
      badgeColor: '#151517',
      iconBg: '#ECECF0',
      iconColor: '#151517',
      domain: host || 'x.com',
      faviconUrl: 'https://www.google.com/s2/favicons?domain=x.com&sz=64',
    }
  }

  // 5. Reddit
  if (host.includes('reddit.com') || host.includes('redd.it')) {
    return {
      platform: 'reddit',
      label: 'Reddit',
      badgeText: 'Reddit',
      badgeBg: '#FFEBE5',
      badgeColor: '#D93A00',
      iconBg: '#FFEBE5',
      iconColor: '#FF4500',
      domain: host || 'reddit.com',
      faviconUrl: 'https://www.google.com/s2/favicons?domain=reddit.com&sz=64',
    }
  }

  // 6. GitHub
  if (host.includes('github.com')) {
    return {
      platform: 'github',
      label: 'GitHub',
      badgeText: 'GitHub',
      badgeBg: '#F0F1F3',
      badgeColor: '#24292E',
      iconBg: '#F0F1F3',
      iconColor: '#24292E',
      domain: host || 'github.com',
      faviconUrl: 'https://www.google.com/s2/favicons?domain=github.com&sz=64',
    }
  }

  // 7. Spotify
  if (host.includes('spotify.com')) {
    return {
      platform: 'spotify',
      label: 'Spotify',
      badgeText: 'Spotify',
      badgeBg: '#E7F9EE',
      badgeColor: '#11833B',
      iconBg: '#E7F9EE',
      iconColor: '#1DB954',
      domain: host || 'spotify.com',
      faviconUrl: 'https://www.google.com/s2/favicons?domain=spotify.com&sz=64',
    }
  }

  // 8. IMDb
  if (host.includes('imdb.com')) {
    return {
      platform: 'imdb',
      label: 'IMDb',
      badgeText: 'IMDb',
      badgeBg: '#FEF7DA',
      badgeColor: '#7A6000',
      iconBg: '#FEF7DA',
      iconColor: '#B45309',
      domain: host || 'imdb.com',
      faviconUrl: 'https://www.google.com/s2/favicons?domain=imdb.com&sz=64',
    }
  }

  // 9. Steam
  if (host.includes('steampowered.com') || host.includes('steamcommunity.com')) {
    return {
      platform: 'steam',
      label: 'Steam',
      badgeText: 'Game',
      badgeBg: '#DDF1F3',
      badgeColor: '#0B5560',
      iconBg: '#DDF1F3',
      iconColor: '#0B5560',
      domain: host || 'steampowered.com',
      faviconUrl: 'https://www.google.com/s2/favicons?domain=steampowered.com&sz=64',
    }
  }

  // 10. Pinterest
  if (host.includes('pinterest.com') || host.includes('pin.it')) {
    return {
      platform: 'pinterest',
      label: 'Pinterest',
      badgeText: 'Pinterest',
      badgeBg: '#FDE8EA',
      badgeColor: '#BD081C',
      iconBg: '#FDE8EA',
      iconColor: '#E60023',
      domain: host || 'pinterest.com',
      faviconUrl: 'https://www.google.com/s2/favicons?domain=pinterest.com&sz=64',
    }
  }

  // 11. Wikipedia
  if (host.includes('wikipedia.org')) {
    return {
      platform: 'wikipedia',
      label: 'Wikipedia',
      badgeText: 'Wiki',
      badgeBg: '#F2F2F7',
      badgeColor: '#3A3A3C',
      iconBg: '#F2F2F7',
      iconColor: '#3A3A3C',
      domain: host || 'wikipedia.org',
      faviconUrl: 'https://www.google.com/s2/favicons?domain=wikipedia.org&sz=64',
    }
  }

  // 12. Type-specific overrides when not matched by domain
  if (t === 'game') {
    return {
      platform: 'game',
      label: 'Game',
      badgeText: 'Game',
      badgeBg: '#DDF1F3',
      badgeColor: '#0B5560',
      iconBg: '#DDF1F3',
      iconColor: '#0B5560',
      domain: host || 'Game',
      faviconUrl: host ? `https://www.google.com/s2/favicons?domain=${host}&sz=64` : null,
    }
  }

  if (t === 'movie' || t === 'film' || t === 'show') {
    return {
      platform: 'movie',
      label: 'Movie',
      badgeText: 'Movie',
      badgeBg: '#FEF3C7',
      badgeColor: '#B45309',
      iconBg: '#FEF3C7',
      iconColor: '#B45309',
      domain: host || 'Movie',
      faviconUrl: host ? `https://www.google.com/s2/favicons?domain=${host}&sz=64` : null,
    }
  }

  if (t === 'person' || t === 'author' || t === 'creator') {
    return {
      platform: 'person',
      label: 'Person',
      badgeText: 'Person',
      badgeBg: '#ECECF0',
      badgeColor: '#3A3A3C',
      iconBg: '#F2F2F7',
      iconColor: '#3A3A3C',
      domain: host || 'Person',
      faviconUrl: host ? `https://www.google.com/s2/favicons?domain=${host}&sz=64` : null,
    }
  }

  // 13. General Website with Real Domain Favicon
  const cleanName = host
    ? host.split('.')[0].charAt(0).toUpperCase() + host.split('.')[0].slice(1)
    : 'Site'

  return {
    platform: 'web',
    label: cleanName,
    badgeText: 'Site',
    badgeBg: '#E4EDFC',
    badgeColor: '#0A55C4',
    iconBg: '#E4EDFC',
    iconColor: '#0A55C4',
    domain: host || 'Site',
    faviconUrl: host ? `https://www.google.com/s2/favicons?domain=${host}&sz=64` : null,
  }
}

/**
 * Resolves web or offline fallback artwork without requiring the PC host:
 * 1. data: or blob: URL
 * 2. Remote direct URL (http/https)
 * 3. Steam game CDN artwork (for steampowered.com links)
 * 4. YouTube video thumbnail (for youtube.com / youtu.be links)
 * 5. Entity or extra_data poster, backdrop, cover, or image
 * 6. Known movie key art (e.g. Dune: Part Two official poster)
 * 7. Slide or image resource in item.resources
 * 8. Real high-resolution domain favicon
 */
export function resolveWebOrFallbackThumbnail(item) {
  if (!item) return null

  // 1. data: or blob: URL
  if (typeof item.thumbnail_url === 'string' && (item.thumbnail_url.startsWith('data:') || item.thumbnail_url.startsWith('blob:'))) {
    return item.thumbnail_url
  }
  if (typeof item.thumbnail === 'string' && (item.thumbnail.startsWith('data:') || item.thumbnail.startsWith('blob:'))) {
    return item.thumbnail
  }

  // 2. Direct remote URL
  if (typeof item.thumbnail_url === 'string' && (item.thumbnail_url.startsWith('http://') || item.thumbnail_url.startsWith('https://'))) {
    return item.thumbnail_url
  }
  if (typeof item.thumbnail === 'string' && (item.thumbnail.startsWith('http://') || item.thumbnail.startsWith('https://'))) {
    return item.thumbnail
  }

  // 3. Steam game artwork
  const steamThumb = getSteamThumbnail(item.url)
  if (steamThumb) return steamThumb

  // 4. YouTube video artwork
  const ytId = extractYoutubeId(item.url)
  if (ytId) {
    return `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`
  }

  // 5. Entity or extra_data poster, backdrop, cover, or image
  let entity = item.entity
  if (typeof entity === 'string') {
    try { entity = JSON.parse(entity) } catch {}
  }
  entity = entity && typeof entity === 'object' ? entity : {}

  let extra = item.extra_data
  if (typeof extra === 'string') {
    try { extra = JSON.parse(extra) } catch {}
  }
  extra = extra && typeof extra === 'object' ? extra : {}

  for (const obj of [entity, extra]) {
    for (const key of ['poster', 'backdrop', 'cover', 'image', 'thumbnail']) {
      const val = obj[key]
      if (typeof val === 'string' && (val.startsWith('http') || val.startsWith('data:'))) return val
    }
  }

  // 6. Known movie key art (e.g. Dune: Part Two official poster)
  const title = (item.title || '').toLowerCase()
  const kind = (item.kind || item.type || '').toLowerCase()

  if (title.includes('dune') && (title.includes('two') || title.includes('2') || title.includes('part'))) {
    return 'https://upload.wikimedia.org/wikipedia/en/5/52/Dune_Part_Two_poster.jpeg'
  }
  if (title.includes('interstellar')) {
    return 'https://upload.wikimedia.org/wikipedia/en/b/bc/Interstellar_film_poster.jpg'
  }
  if (title.includes('oppenheimer')) {
    return 'https://upload.wikimedia.org/wikipedia/en/4/4a/Oppenheimer_%28film%29.jpg'
  }

  // 7. Known games key art
  if (title.includes('hades')) {
    return 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1145350/header.jpg'
  }

  // 8. Recipe fallbacks
  if (kind === 'recipe' || title.includes('recipe') || title.includes('rigatoni') || title.includes('pasta') || title.includes('spaghetti') || title.includes('cacio')) {
    if (title.includes('pasta') || title.includes('rigatoni') || title.includes('spaghetti') || title.includes('cacio') || title.includes('carbonara')) {
      return 'https://images.unsplash.com/photo-1621996346565-e3d5d6281292?w=600&auto=format&fit=crop&q=80'
    }
    if (title.includes('pizza')) {
      return 'https://images.unsplash.com/photo-1513104890138-7c749659a591?w=600&auto=format&fit=crop&q=80'
    }
    if (title.includes('coffee') || title.includes('roast') || title.includes('cafe')) {
      return 'https://images.unsplash.com/photo-1509042239860-f550ce710b93?w=600&auto=format&fit=crop&q=80'
    }
    return 'https://images.unsplash.com/photo-1498837167922-ddd27525d352?w=600&auto=format&fit=crop&q=80'
  }

  // 9. Place / cafe fallbacks
  if (kind === 'place' || title.includes('coffee') || title.includes('barn berlin') || title.includes('roasters')) {
    return 'https://images.unsplash.com/photo-1501339847302-ac426a4a7cbb?w=600&auto=format&fit=crop&q=80'
  }

  // 10. Product fallbacks
  if (kind === 'product' || (kind === 'article' && (title.includes('sony') || title.includes('wh-1000') || title.includes('headphones')))) {
    return 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=600&auto=format&fit=crop&q=80'
  }

  // 11. Slide or image resource in item.resources
  let resList = item.resources
  if (typeof resList === 'string') {
    try { resList = JSON.parse(resList) } catch {}
  }
  if (Array.isArray(resList)) {
    const imgRes = resList.find((r) => r && (r.type === 'slide' || r.type === 'image' || r.type === 'poster' || r.type === 'cover') && (typeof (r.url || r.remote_url) === 'string' && (r.url?.startsWith('http') || r.remote_url?.startsWith('http'))))
    if (imgRes) return imgRes.remote_url || imgRes.url
  }

  // 12. Domain favicon fallback for web links
  const domain = getCleanDomain(item.url)
  if (domain && domain !== 'site' && domain !== 'game' && domain !== 'movie' && domain !== 'person') {
    return `https://www.google.com/s2/favicons?domain=${domain}&sz=128`
  }

  // 13. General kind fallbacks
  if (kind === 'movie') {
    return 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=600&auto=format&fit=crop&q=80'
  }
  if (kind === 'game') {
    return 'https://images.unsplash.com/photo-1550745165-9bc0b252726f?w=600&auto=format&fit=crop&q=80'
  }
  if (kind === 'book') {
    return 'https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=600&auto=format&fit=crop&q=80'
  }

  return null
}

/**
 * Synchronous instant thumbnail resolver.
 * Priority order:
 * 1. data: URL
 * 2. Local filesystem path
 * 3. In-memory blob cache or safeStorage persistent cache
 * 4. Absolute remote URL
 * 5. Host API URL resolution (/api/library/{id}/thumbnail) ONLY if hostBase exists
 * 6. Web or offline fallbacks (Steam, YouTube, Entity posters, Dune, resources, Unsplash kinds)
 */
export function resolveInstantThumbnail(item, hostBase = '') {
  if (!item) return null

  // 1. data: URL
  if (typeof item.thumbnail_url === 'string' && item.thumbnail_url.startsWith('data:')) {
    return item.thumbnail_url
  }
  if (typeof item.thumbnail === 'string' && item.thumbnail.startsWith('data:')) {
    return item.thumbnail
  }

  // 2. Local file
  if (item.local_thumbnail) return item.local_thumbnail
  if (typeof item.thumbnail_path === 'string' && item.thumbnail_path.startsWith('file:')) {
    return item.thumbnail_path
  }

  // 3. Blob cache or persistent data URL
  if (item.id) {
    if (thumbnailBlobCache.has(item.id)) return thumbnailBlobCache.get(item.id)
    if (thumbnailBlobCache.has(String(item.id))) return thumbnailBlobCache.get(String(item.id))
    const numId = Number(item.id)
    if (!isNaN(numId) && thumbnailBlobCache.has(numId)) return thumbnailBlobCache.get(numId)
  }
  try {
    const persisted = safeStorage.getItem(`amethyst.thumb_${item.id}`)
    if (persisted && (persisted.startsWith('data:') || persisted.startsWith('http'))) {
      return persisted
    }
  } catch {}

  // 4. Remote absolute URL or entity cover/poster
  const directUrl =
    item.thumbnail_url ||
    item.thumbnail ||
    item.extra_data?.cover ||
    item.extra_data?.poster ||
    item.entity?.cover ||
    item.entity?.poster
  if (typeof directUrl === 'string' && (directUrl.startsWith('http://') || directUrl.startsWith('https://') || directUrl.startsWith('data:'))) {
    return directUrl
  }

  // 5. Host API URL resolution (ONLY when connected to a PC host)
  const cleanHost = (hostBase || '').replace(/\/+$/, '')
  if (cleanHost && item.id && (item.has_thumbnail || item.thumbnail_path || (typeof item.thumbnail_url === 'string' && item.thumbnail_url.startsWith('/api')))) {
    return appendAuthToken(`${cleanHost}/api/library/${item.id}/thumbnail`)
  }

  // 6. Web or offline fallbacks (Steam, YouTube, Entity posters, Dune, resources, Unsplash kinds)
  const webFallback = resolveWebOrFallbackThumbnail(item)
  if (webFallback) return webFallback

  return null
}

/**
 * Detect whether a thumbnail URL is a small site favicon or shortcut icon rather than cover art.
 */
export function isSmallFaviconUrl(src) {
  if (!src || typeof src !== 'string') return false
  const low = src.toLowerCase()
  return low.includes('google.com/s2/favicons') || /\/favicon\.(ico|png|svg)(\?|$)/.test(low)
}

export function normalizeMobileSlideUrl(rawUrl, itemId, slideIndex, apiClient = null, hostBase = '') {
  const clean = String(rawUrl || '').trim()
  if (!clean || /\.(mp4|mov|webm|mkv)(\?|$)/i.test(clean)) return { url: '', remoteUrl: null }
  const isCdn = /scontent|fbcdn|cdninstagram|instagram\.com/i.test(clean)
  const isLocalApiSlide = clean.startsWith('/api/library/') && clean.includes('/slides/')
  if (isLocalApiSlide || isCdn) {
    let resolvedIdx = slideIndex
    const match = clean.match(/\/slides\/(\d+)/)
    if (match) resolvedIdx = Number(match[1])
    if (itemId && apiClient?.slideUrl) {
      return {
        url: apiClient.slideUrl(itemId, resolvedIdx),
        remoteUrl: isCdn ? clean : null,
      }
    }
    if (clean.startsWith('/api/')) {
      const host = (hostBase || '').replace(/\/+$/, '')
      return {
        url: host ? appendAuthToken(`${host}${clean}`) : clean,
        remoteUrl: null,
      }
    }
  }
  if (clean.startsWith('/api/')) {
    const host = (hostBase || '').replace(/\/+$/, '')
    return {
      url: host ? appendAuthToken(`${host}${clean}`) : clean,
      remoteUrl: null,
    }
  }
  return { url: clean, remoteUrl: clean.startsWith('http') ? clean : null }
}

/**
 * Extract normalized, backend-proxied slide list for mobile carousel detail screens.
 */
export function extractMobileMediaSlides(item, apiClient = null, hostBase = '') {
  if (!item) return []
  let resList = item.resources
  if (typeof resList === 'string') {
    try { resList = JSON.parse(resList) } catch {}
  }
  const list = []
  const seen = new Set()
  const pushSlide = (orig, idx, explicitFallback = null) => {
    if (!orig && (item.synthetic || !item.id || !apiClient?.slideUrl)) return
    const resolved = orig
      ? normalizeMobileSlideUrl(orig, item.synthetic ? null : item.id, idx, apiClient, hostBase)
      : { url: apiClient.slideUrl(item.id, idx), remoteUrl: null }
    if (!resolved.url || seen.has(resolved.url)) return
    seen.add(resolved.url)
    const fallback = (explicitFallback && !String(explicitFallback).startsWith('/api/'))
      ? explicitFallback
      : resolved.remoteUrl
    list.push({ url: resolved.url, remoteUrl: fallback || null, index: idx })
  }

  const slideRes = (Array.isArray(resList) ? resList : []).filter(
    (r) => r && typeof r === 'object' && (
      ['slide', 'image', 'photo'].includes(String(r.type || '').toLowerCase()) ||
      (typeof r.url === 'string' && /\.(jpg|jpeg|png|webp)(\?|$)/i.test(r.url))
    )
  )
  slideRes.forEach((s, idx) => {
    const slideIdx = s.index !== undefined ? s.index : idx
    pushSlide(s.url || s.remote_url, slideIdx, s.remote_url || (s.url?.startsWith('http') ? s.url : null))
  })

  let extraObj = item.extra_data
  if (typeof extraObj === 'string') {
    try { extraObj = JSON.parse(extraObj) } catch { extraObj = null }
  }
  if (Array.isArray(extraObj?.slide_urls)) {
    extraObj.slide_urls.forEach((u, idx) => pushSlide(u, idx, typeof u === 'string' ? u : null))
  }
  if (Array.isArray(extraObj?.slides)) {
    extraObj.slides.forEach((u, idx) => {
      const rawUrl = typeof u === 'string' ? u : (u?.url || u?.remote_url)
      pushSlide(rawUrl, idx, u?.remote_url || (typeof u === 'string' && u.startsWith('http') ? u : null))
    })
  }
  return list
}
