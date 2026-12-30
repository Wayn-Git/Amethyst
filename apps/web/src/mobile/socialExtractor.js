import { httpGet } from './nativeHttp.js'
import { extractInstagramTier1, extractInstagramShortcode, decodeHtmlEntities, extractMetaTagMap } from './instagramExtractor.js'
import { extractYoutubeId, extractTikTokId, getYoutubeThumbnail, getCleanDomain } from './linkPlatform.js'
import { extractPageText } from './shareJob.js'

const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'

const BOT_UA = 'Amethyst/1.0 (+https://amethyst.app)'

const INTERNAL_MEDIA_DOMAINS = [
  'twimg.com',
  'video.twimg.com',
  'pbs.twimg.com',
  'cdninstagram.com',
  'fbcdn.net',
  'tiktokcdn.com',
  'googlevideo.com',
  'ytimg.com',
]

const X_HOSTS = new Set(['x.com', 'twitter.com', 'mobile.twitter.com'])
const REDDIT_HOSTS = ['reddit.com', 'redd.it', 'v.redd.it']

const NON_DOMAIN_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'gif', 'svg',
  'mp4', 'mov', 'webm', 'mp3', 'm4a',
  'json', 'js', 'ts', 'jsx', 'tsx', 'py', 'rb', 'go', 'rs',
  'css', 'scss', 'html', 'xml', 'yaml', 'yml', 'toml',
  'md', 'txt', 'csv', 'pdf', 'zip', 'tar', 'gz',
  'exe', 'apk', 'dmg', 'log', 'env', 'lock',
])

const TRACKING_QUERY_PARAMS = new Set([
  'igsh', 'xtok', 'mdxt', 'cplk', 'vrfl', 'dlrf', 'psln',
  'fbclid', 'gclid', 'dpr', 'ref', 'ref_src', 'source', 'obrf',
  't', 's', 'si', 'feature', 'context', 'mibextid', 'sender_device',
])

const SOCIAL_TRACKING_HOSTS = [
  'instagram.com', 'instagr.am', 'threads.net', 'threads.com',
  'tiktok.com', 'x.com', 'twitter.com',
]

const URL_PATTERN = /(?:\bhttps?:\/\/[^\s<>"')\]`]+|(?<![@\w.])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,12}\b(?![+\w.-]*@)(?:\/[^\s<>"')\]`]*)?)/gi

function normalizeExtractedUrl(raw) {
  if (!raw || typeof raw !== 'string') return ''
  let url = raw.trim()
  url = url.replace(/^[<(["'`]+/, '').replace(/[>)"'\]]+$/, '').replace(/[.,;:!?`]+$/, '')
  if (!url) return ''
  const hadScheme = /^https?:\/\//i.test(url)
  if (!hadScheme) {
    url = `https://${url}`
  }
  try {
    const parsed = new URL(url)
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname.includes('.')) {
      return ''
    }
    const host = parsed.hostname.toLowerCase()
    const parts = host.split('.')
    const tld = parts[parts.length - 1]
    if (parts.length < 2 || tld.length < 2 || /^\d+$/.test(tld)) {
      return ''
    }
    if (!hadScheme && (NON_DOMAIN_EXTENSIONS.has(tld) || parts.some((p) => /^\d+$/.test(p)))) {
      return ''
    }
    if (SOCIAL_TRACKING_HOSTS.some((sh) => host === sh || host.endsWith('.' + sh))) {
      for (const param of Array.from(parsed.searchParams.keys())) {
        if (param.toLowerCase().startsWith('utm_') || TRACKING_QUERY_PARAMS.has(param.toLowerCase())) {
          parsed.searchParams.delete(param)
        }
      }
      if (host.includes('instagram.com') || host.includes('instagr.am')) {
        parsed.pathname = parsed.pathname
          .replace(/^\/share\/p\//i, '/p/')
          .replace(/^\/share\/reel\//i, '/reel/')
      }
      let out = parsed.toString()
      if (out.endsWith('/') && parsed.pathname === '/' && !parsed.search && !parsed.hash && !raw.trim().endsWith('/')) {
        out = out.slice(0, -1)
      }
      return out
    }
    return url
  } catch {
    return ''
  }
}

export function extractUrlsFromText(text) {
  if (!text || typeof text !== 'string') return []
  const urls = []
  const seen = new Set()
  for (const m of text.matchAll(URL_PATTERN)) {
    const norm = normalizeExtractedUrl(m[0])
    if (!norm) continue
    const key = norm.replace(/\/+$/, '').toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      urls.push(norm)
    }
  }
  return urls
}

function isXInternalUrl(url) {
  if (!url || !/^https?:\/\//i.test(url)) return true
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const path = parsed.pathname.toLowerCase()
    if (host === 't.co' || host === 'pic.twitter.com' || host === 'pic.x.com') return true
    if (INTERNAL_MEDIA_DOMAINS.some((d) => host === d || host.endsWith('.' + d))) return true
    if (X_HOSTS.has(host)) {
      if (['/status/', '/statuses/', '/photo/', '/video/', '/i/web/'].some((seg) => path.includes(seg))) {
        return true
      }
    }
    return false
  } catch {
    return true
  }
}

function isRedditUrl(url) {
  if (!url || !/^https?:\/\//i.test(url)) return false
  try {
    const host = new URL(url).hostname.toLowerCase()
    return REDDIT_HOSTS.some((h) => host === h || host.endsWith('.' + h))
  } catch {
    return false
  }
}

function addExternalLink(links, seen, url, { title = '', displayUrl = '', excludeReddit = false } = {}) {
  const cleaned = String(url || '').trim().replace(/[.,;:!?)]+$/, '')
  if (!cleaned || isXInternalUrl(cleaned)) return
  if (excludeReddit && isRedditUrl(cleaned)) return
  const key = cleaned.replace(/\/+$/, '').toLowerCase()
  if (seen.has(key)) {
    if (title) {
      const existing = links.find((item) => item.url.replace(/\/+$/, '').toLowerCase() === key)
      if (existing && !existing.title) existing.title = title.trim()
    }
    return
  }
  seen.add(key)
  const disp = String(displayUrl || '').trim() || cleaned.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/+$/, '')
  links.push({
    url: cleaned,
    title: String(title || '').trim(),
    display_url: disp,
  })
}

function externalLinksToResources(links) {
  const resources = []
  const seen = new Set()
  for (const link of links || []) {
    if (!link || typeof link !== 'object') continue
    const linkUrl = String(link.url || '').trim()
    if (!linkUrl) continue
    const key = linkUrl.replace(/\/+$/, '').toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const display = String(link.display_url || '').trim()
    const name = String(link.title || '').trim() || display || linkUrl
    resources.push({
      type: 'link',
      name: name.slice(0, 120),
      detail: display ? display.slice(0, 200) : 'Link from post',
      url: linkUrl,
    })
  }
  return resources
}

function fxEntities(tweetObj) {
  if (!tweetObj || typeof tweetObj !== 'object') return null
  const entities = tweetObj.entities
  if (entities && typeof entities === 'object' && (entities.urls?.length || entities.media?.length)) {
    return entities
  }
  const facets = tweetObj.raw_text?.facets
  if (!Array.isArray(facets)) {
    return entities && typeof entities === 'object' ? entities : null
  }
  const urls = facets
    .filter((f) => f && typeof f === 'object' && f.type === 'url' && (f.replacement || f.original))
    .map((f) => ({
      url: f.original || '',
      expanded_url: f.replacement || f.original || '',
      display_url: f.display || '',
    }))
  return urls.length > 0 ? { urls } : (entities && typeof entities === 'object' ? entities : null)
}

function expandXEntities(text, entities, card, quoted) {
  let expandedText = String(text || '').trim()
  const externalLinks = []
  const seen = new Set()
  const shortToExpanded = new Map()

  if (entities && typeof entities === 'object') {
    for (const u of entities.urls || []) {
      if (!u || typeof u !== 'object') continue
      const short = String(u.url || '').trim()
      const expanded = String(u.expanded_url || u.unwound_url || u.replacement || '').trim()
      const display = String(u.display_url || u.display || '').trim()
      const linkTitle = String(u.title || '').trim()
      if (short && expanded) {
        shortToExpanded.set(short, expanded)
        if (expandedText.includes(short)) {
          expandedText = expandedText.split(short).join(expanded)
        }
      }
      const targetUrl = expanded || short
      if (targetUrl) {
        addExternalLink(externalLinks, seen, targetUrl, { title: linkTitle, displayUrl: display })
      }
    }

    for (const m of entities.media || []) {
      if (!m || typeof m !== 'object') continue
      const short = String(m.url || '').trim()
      const expanded = String(m.expanded_url || '').trim()
      if (short && expanded && expandedText.includes(short)) {
        expandedText = expandedText.split(short).join(expanded)
      }
    }
  }

  if (card && typeof card === 'object') {
    const binding = card.binding_values && typeof card.binding_values === 'object' ? card.binding_values : {}
    const cardTitle = String(card.title || binding.title?.string_value || '').trim()
    const cardUrlCandidates = [card.expanded_url, card.url, binding.card_url?.string_value]
    let cardUrl = cardUrlCandidates.find((u) => u && /^https?:\/\//i.test(String(u).trim())) || ''
    cardUrl = String(cardUrl).trim()
    if (cardUrl && shortToExpanded.has(cardUrl)) {
      cardUrl = shortToExpanded.get(cardUrl)
    }
    if (cardUrl) {
      addExternalLink(externalLinks, seen, cardUrl, { title: cardTitle })
    }
  }

  for (const extractedUrl of extractUrlsFromText(expandedText)) {
    addExternalLink(externalLinks, seen, extractedUrl)
  }

  if (quoted && typeof quoted === 'object') {
    const qRawText = String(quoted.text || '').trim()
    const qEntities = fxEntities(quoted)
    const { text: qText, externalLinks: qLinks } = expandXEntities(qRawText, qEntities, quoted.card, null)
    for (const item of qLinks) {
      addExternalLink(externalLinks, seen, item.url, { title: item.title, displayUrl: item.display_url })
    }
    const qUser = (quoted.user && typeof quoted.user === 'object' ? quoted.user : quoted.author) || {}
    const qHandle = String(qUser.screen_name || quoted.user_screen_name || '').trim()
    if (qText) {
      const qBlock = qHandle ? `Quoted @${qHandle}: ${qText}` : `Quoted: ${qText}`
      expandedText = expandedText ? `${expandedText}\n\n${qBlock}` : qBlock
    }
  }

  return { text: expandedText, externalLinks }
}

function extractRedirectTarget(res, originalUrl) {
  if (!res || typeof res !== 'object') return ''
  const isExpanded = (cand) =>
    Boolean(cand && /^https?:\/\//i.test(cand) && cand !== originalUrl && !/^https?:\/\/(?:www\.)?t\.co\//i.test(cand))

  if (typeof res.url === 'string' && isExpanded(res.url.trim())) {
    return res.url.trim()
  }

  if (res.headers && typeof res.headers === 'object') {
    const locEntry = Object.entries(res.headers).find(([k]) => String(k).toLowerCase() === 'location')
    const loc = locEntry ? String(locEntry[1] || '').trim() : ''
    if (isExpanded(loc)) return loc
  }

  if (typeof res.data === 'string' && res.data) {
    const html = res.data
    const refreshContent = extractMetaTagMap(html).get('refresh')
    if (refreshContent) {
      const urlMatch = refreshContent.match(/\burl=\s*['"]?([^"'\s>;]+)/i)
      if (urlMatch) {
        const target = urlMatch[1].trim().replace(/^['"]|['"]$/g, '')
        if (isExpanded(target)) return target
      }
    }
    const titleMatch = html.slice(0, 131072).match(/<title[^>]*>([\s\S]*?)<\/title>/i)
    if (titleMatch) {
      const target = decodeHtmlEntities(titleMatch[1].trim())
      if (isExpanded(target)) return target
    }
  }
  return ''
}

async function resolveTcoUrl(tcoUrl, http) {
  try {
    const res = await http({
      url: tcoUrl,
      headers: { 'User-Agent': MOBILE_UA },
      timeout: 3500,
      retryOnNetworkError: false,
    })
    const expanded = extractRedirectTarget(res, tcoUrl)
    if (expanded && expanded !== tcoUrl) {
      return {
        url: tcoUrl,
        expanded_url: expanded,
        display_url: expanded.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/+$/, ''),
      }
    }
  } catch {}
  return null
}

function buildXTitle(screenName, text) {
  const firstLine = String(text || '').split('\n')[0]?.trim() || ''
  if (screenName && firstLine) {
    return `@${screenName}: ${firstLine.slice(0, 75)}${firstLine.length > 75 ? '…' : ''}`
  }
  return firstLine.slice(0, 80) || (screenName ? `Post by @${screenName}` : 'X Post')
}

export function detectPlatform(url) {
  const host = getCleanDomain(url)
  if (host === 'instagram.com' || host === 'instagr.am' || host.endsWith('.instagram.com')) return 'instagram'
  if (host === 'x.com' || host === 'twitter.com' || host.endsWith('.x.com') || host.endsWith('.twitter.com')) return 'x'
  if (host === 'reddit.com' || host === 'redd.it' || host === 'v.redd.it' || host.endsWith('.reddit.com')) return 'reddit'
  if (host === 'youtube.com' || host === 'youtu.be' || host.endsWith('.youtube.com')) return 'youtube'
  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) return 'tiktok'
  if (host === 'threads.net' || host === 'threads.com' || host.endsWith('.threads.net') || host.endsWith('.threads.com')) return 'threads'
  if (host === 'pinterest.com' || host === 'pin.it' || host.endsWith('.pinterest.com')) return 'pinterest'
  return 'web'
}

function parseMetaTags(html) {
  if (!html || typeof html !== 'string') return {}
  const metaMap = extractMetaTagMap(html)
  const getMeta = (prop) => metaMap.get(prop.toLowerCase()) || ''
  const headEnd = html.search(/<\/head>/i)
  const headSlice = headEnd > 0 ? html.slice(0, headEnd) : html.slice(0, 262144)
  const titleTag = headSlice.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  const canonicalMatch = headSlice.match(/<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*\bhref\s*=\s*["']([^"']+)["']/i) ||
    headSlice.match(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*\brel\s*=\s*["']canonical["']/i)
  return {
    title: getMeta('og:title') || getMeta('twitter:title') || (titleTag ? decodeHtmlEntities(titleTag[1].trim()) : ''),
    description: getMeta('og:description') || getMeta('twitter:description') || getMeta('description') || '',
    image: (getMeta('og:image') || getMeta('twitter:image') || getMeta('twitter:image:src') || '').replace(/&amp;/g, '&'),
    video: (getMeta('og:video:secure_url') || getMeta('og:video:url') || getMeta('og:video') || getMeta('twitter:player:stream') || '').replace(/&amp;/g, '&'),
    siteName: getMeta('og:site_name') || '',
    canonical: canonicalMatch ? canonicalMatch[1] : getMeta('og:url') || '',
  }
}

function tweetSyndicationToken(tweetId) {
  try {
    const val = (Number(tweetId) / 1e15) * Math.PI
    const chars = '0123456789abcdefghijklmnopqrstuvwxyz'
    let intPart = Math.floor(val)
    let fracPart = val - intPart
    const out = []
    if (intPart > 0) {
      const stack = []
      while (intPart > 0) {
        stack.push(chars[intPart % 36])
        intPart = Math.floor(intPart / 36)
      }
      out.push(...stack.reverse())
    }
    for (let i = 0; i < 16; i++) {
      fracPart *= 36
      const d = Math.floor(fracPart)
      out.push(chars[d] || '0')
      fracPart -= d
    }
    return out.join('').replace(/[0.]+/g, '').slice(0, 11)
  } catch {
    return ''
  }
}

function parseJsonSafe(data) {
  if (!data) return null
  if (typeof data === 'object') return data
  if (typeof data === 'string') {
    try {
      return JSON.parse(data)
    } catch {
      return null
    }
  }
  return null
}

/**
 * Extract X / Twitter post text, author, avatar, photos, and MP4 video stream.
 */
export async function extractXPost(url, { http = httpGet } = {}) {
  const idMatch = String(url || '').match(/\/(?:status|statuses)\/(\d+)/i)
  const tweetId = idMatch ? idMatch[1] : null

  // 1. Twitter Syndication API
  if (tweetId) {
    try {
      const token = tweetSyndicationToken(tweetId)
      const res = await http({
        url: `https://cdn.syndication.twimg.com/tweet-result?id=${tweetId}&lang=en&token=${token}`,
        headers: { 'User-Agent': MOBILE_UA, Accept: 'application/json' },
        timeout: 10000,
        retryOnNetworkError: false,
      })
      const data = res?.status === 200 ? parseJsonSafe(res.data) : null
      if (data && (data.text || data.user)) {
        const user = data.user || {}
        const screenName = user.screen_name || ''
        const name = user.name || ''
        const author = name && screenName ? `${name} (@${screenName})` : (screenName ? `@${screenName}` : name)
        const rawText = String(data.text || '').trim()
        const { text, externalLinks } = expandXEntities(
          rawText,
          data.entities,
          data.card,
          data.quoted_tweet
        )
        const resources = externalLinksToResources(externalLinks)
        const photos = (data.photos || []).map((p) => p?.url).filter(Boolean)
        const mediaPhotos = (data.mediaDetails || []).map((m) => m?.media_url_https).filter(Boolean)
        const slideUrls = Array.from(new Set([...photos, ...mediaPhotos]))
        let videoUrl = null
        if (Array.isArray(data.video?.variants)) {
          const mp4s = data.video.variants.filter((v) => v?.type === 'video/mp4' && v?.src)
          if (mp4s.length) videoUrl = mp4s[mp4s.length - 1].src || mp4s[0].src
        }
        if (!videoUrl && Array.isArray(data.mediaDetails)) {
          for (const md of data.mediaDetails) {
            const vars = md?.video_info?.variants || []
            const mp4s = vars
              .filter((v) => v?.content_type === 'video/mp4' && v?.url)
              .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))
            if (mp4s.length) {
              videoUrl = mp4s[0].url
              break
            }
          }
        }
        const title = buildXTitle(screenName, text)
        return {
          status: 'ready',
          platform: 'x',
          site: 'x.com',
          kind: videoUrl ? 'video' : 'post',
          title,
          author,
          avatarUrl: user.profile_image_url_https || (screenName ? `https://unavatar.io/x/${screenName}` : null),
          text,
          caption: text,
          thumbnailUrl: slideUrls[0] || null,
          videoUrl,
          slideUrls,
          externalLinks,
          resources,
        }
      }
    } catch {}
  }

  // 2. fxtwitter public API
  if (tweetId) {
    try {
      const res = await http({
        url: `https://api.fxtwitter.com/status/${tweetId}`,
        headers: { 'User-Agent': BOT_UA, Accept: 'application/json' },
        timeout: 10000,
        retryOnNetworkError: false,
      })
      const json = res?.status === 200 ? parseJsonSafe(res.data) : null
      const tweet = json?.tweet
      const article = tweet?.article || null
      const articleCover = article?.cover_media?.media_info?.original_img_url || null
      if (tweet && (tweet.text || article?.title || tweet.author)) {
        const a = tweet.author || {}
        const screenName = a.screen_name || ''
        const name = a.name || ''
        const author = name && screenName ? `${name} (@${screenName})` : (screenName ? `@${screenName}` : name)
        const rawText = String(tweet.text || (article ? `${article.title || ''}\n\n${article.preview_text || ''}` : '')).trim()
        const { text, externalLinks } = expandXEntities(
          rawText,
          fxEntities(tweet),
          tweet.card,
          tweet.quote || tweet.quoted_tweet
        )
        const resources = externalLinksToResources(externalLinks)
        const photos = [
          ...(articleCover ? [articleCover] : []),
          ...(tweet.media?.photos || []).map((p) => p?.url).filter(Boolean),
        ]
        if (photos.length === 0 && tweet.card?.binding_values) {
          const bv = tweet.card.binding_values
          const cardUrl =
            bv.photo_image_full_size_large?.image_value?.url ||
            bv.summary_photo_image_large?.image_value?.url ||
            bv.thumbnail_image_large?.image_value?.url
          if (cardUrl) photos.push(cardUrl)
        }
        const videos = (tweet.media?.videos || []).map((v) => v?.url).filter(Boolean)
        const title = article?.title ? article.title.slice(0, 100) : buildXTitle(screenName, text)
        return {
          status: 'ready',
          platform: 'x',
          site: 'x.com',
          kind: videos.length ? 'video' : 'post',
          title,
          author,
          avatarUrl: a.avatar_url || (screenName ? `https://unavatar.io/x/${screenName}` : null),
          text,
          caption: text,
          thumbnailUrl: photos[0] || tweet.media?.videos?.[0]?.thumbnail_url || null,
          videoUrl: videos[0] || null,
          slideUrls: photos,
          externalLinks,
          resources,
        }
      }
    } catch {}
  }

  // 3. vxtwitter public API
  if (tweetId) {
    try {
      const res = await http({
        url: `https://api.vxtwitter.com/Twitter/status/${tweetId}`,
        headers: { 'User-Agent': BOT_UA, Accept: 'application/json' },
        timeout: 10000,
        retryOnNetworkError: false,
      })
      const data = res?.status === 200 ? parseJsonSafe(res.data) : null
      if (data && data.text) {
        const screenName = data.user_screen_name || ''
        const name = data.user_name || ''
        const author = name && screenName ? `${name} (@${screenName})` : (screenName ? `@${screenName}` : name)
        const rawText = String(data.text || '').trim()
        const { text, externalLinks } = expandXEntities(
          rawText,
          data.entities,
          data.card,
          data.qrt || data.quoted_tweet
        )
        const resources = externalLinksToResources(externalLinks)
        const mediaUrls = Array.isArray(data.mediaURLs) ? data.mediaURLs : []
        const videoExt = (data.media_extended || []).find((m) => (m?.type === 'video' || m?.type === 'gif') && m?.url)
        const videoUrl = videoExt?.url || mediaUrls.find((u) => /\.(mp4|mov|m3u8)(\?|$)/i.test(u)) || null
        const photos = mediaUrls.filter((u) => !/\.(mp4|mov|m3u8)(\?|$)/i.test(u))
        const title = buildXTitle(screenName, text)
        return {
          status: 'ready',
          platform: 'x',
          site: 'x.com',
          kind: videoUrl ? 'video' : 'post',
          title,
          author,
          avatarUrl: data.user_profile_image_url || (screenName ? `https://unavatar.io/x/${screenName}` : null),
          text,
          caption: text,
          thumbnailUrl: photos[0] || videoExt?.thumbnail_url || null,
          videoUrl,
          slideUrls: photos,
          externalLinks,
          resources,
        }
      }
    } catch {}
  }

  // 4. oEmbed fallback
  for (const base of ['https://publish.twitter.com/oembed?url=', 'https://publish.x.com/oembed?url=']) {
    try {
      const targetUrl = String(url).replace(/^https?:\/\/(?:www\.)?x\.com/i, 'https://twitter.com')
      const res = await http({
        url: `${base}${encodeURIComponent(targetUrl)}`,
        headers: { 'User-Agent': MOBILE_UA, Accept: 'application/json' },
        timeout: 8000,
        retryOnNetworkError: false,
      })
      const data = res?.status === 200 ? parseJsonSafe(res.data) : null
      if (data?.html) {
        const pMatch = data.html.match(/<p[^>]*>([\s\S]*?)<\/p>/i)
        const rawText = pMatch ? pMatch[1] : data.html
        const text = decodeHtmlEntities(rawText.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
        const tcoMatches = Array.from(
          new Set([
            ...(rawText.match(/https?:\/\/t\.co\/[A-Za-z0-9]+/gi) || []),
            ...(text.match(/https?:\/\/t\.co\/[A-Za-z0-9]+/gi) || []),
          ]),
        ).slice(0, 10)
        let syntheticEntities = null
        if (tcoMatches.length > 0) {
          const resolved = (await Promise.all(tcoMatches.map((tco) => resolveTcoUrl(tco, http)))).filter(Boolean)
          if (resolved.length > 0) {
            syntheticEntities = { urls: resolved }
          }
        }
        const { text: expandedText, externalLinks } = expandXEntities(text, syntheticEntities, null, null)
        const resources = externalLinksToResources(externalLinks)
        const handleMatch = String(data.author_url || url).match(/\/(?:x|twitter)\.com\/([^/?#]+)/i)
        const handle = handleMatch ? handleMatch[1] : ''
        const author = data.author_name && handle ? `${data.author_name} (@${handle})` : (data.author_name || handle)
        const title = buildXTitle(handle, expandedText)
        return {
          status: 'ready',
          platform: 'x',
          site: 'x.com',
          kind: 'post',
          title,
          author,
          avatarUrl: handle ? `https://unavatar.io/x/${handle}` : null,
          text: expandedText,
          caption: expandedText,
          thumbnailUrl: null,
          videoUrl: null,
          slideUrls: [],
          externalLinks,
          resources,
        }
      }
    } catch {}
  }

  // 5. Handle fallback
  const hMatch = String(url || '').match(/\/(?:x|twitter)\.com\/([^/?#]+)\/status\/\d+/i)
  const handle = hMatch && !['i', 'intent', 'share'].includes(hMatch[1].toLowerCase()) ? hMatch[1] : ''
  return {
    status: 'ready_partial',
    platform: 'x',
    site: 'x.com',
    kind: 'post',
    title: handle ? `Post by @${handle}` : 'X Post',
    author: handle ? `@${handle}` : '',
    avatarUrl: handle ? `https://unavatar.io/x/${handle}` : null,
    text: '',
    caption: '',
    thumbnailUrl: null,
    videoUrl: null,
    slideUrls: [],
    externalLinks: [],
    resources: [],
  }
}

/**
 * Extract Reddit post text, subreddit, author, images/gallery, and v.redd.it video stream.
 */
export async function extractRedditPost(url, { http = httpGet } = {}) {
  let cleanUrl = String(url || '').split('?')[0].split('#')[0].replace(/\/+$/, '')

  // Expand redd.it shortlinks & mobile /r/.../s/... share links
  const shortMatch = cleanUrl.match(/redd\.it\/([A-Za-z0-9]+)/i)
  if (shortMatch && !cleanUrl.includes('v.redd.it')) {
    cleanUrl = `https://www.reddit.com/comments/${shortMatch[1]}`
  }

  if (/reddit\.com\/r\/[^/]+\/s\/[A-Za-z0-9]+/i.test(cleanUrl) || cleanUrl.includes('v.redd.it')) {
    try {
      const pageRes = await http({
        url: cleanUrl,
        headers: { 'User-Agent': MOBILE_UA, Accept: 'text/html' },
        timeout: 10000,
        retryOnNetworkError: false,
      })
      const loc = pageRes?.headers?.location || pageRes?.headers?.Location || pageRes?.url
      if (loc && loc.includes('reddit.com/r/') && loc.includes('/comments/')) {
        cleanUrl = loc.split('?')[0].split('#')[0].replace(/\/+$/, '')
      } else if (typeof pageRes?.data === 'string') {
        const meta = parseMetaTags(pageRes.data)
        if (meta.canonical && meta.canonical.includes('/comments/')) {
          cleanUrl = meta.canonical.split('?')[0].split('#')[0].replace(/\/+$/, '')
        }
      }
    } catch {}
  }

  // Normalize old.reddit.com -> www.reddit.com for API endpoints
  const apiBase = cleanUrl.replace(/^https?:\/\/(?:old|np|m|new)\.reddit\.com/i, 'https://www.reddit.com')

  // 1. Reddit public JSON endpoint
  try {
    const res = await http({
      url: `${apiBase}.json?raw_json=1`,
      headers: {
        'User-Agent': 'android:app.amethyst.companion:v1.0 (by /u/amethyst_app)',
        Accept: 'application/json',
      },
      timeout: 12000,
      retryOnNetworkError: false,
    })
    const parsed = res?.status === 200 ? parseJsonSafe(res.data) : null
    const post = Array.isArray(parsed) ? parsed[0]?.data?.children?.[0]?.data : parsed?.data?.children?.[0]?.data
    if (post && post.title) {
      const sub = post.subreddit_name_prefixed || (post.subreddit ? `r/${post.subreddit}` : '')
      const author = post.author && post.author !== '[deleted]' ? `/u/${post.author}` : ''
      const selftext = String(post.selftext || '').trim()

      let videoUrl =
        post.secure_media?.reddit_video?.fallback_url ||
        post.media?.reddit_video?.fallback_url ||
        post.preview?.reddit_video_preview?.fallback_url ||
        null
      if (!videoUrl && Array.isArray(post.crosspost_parent_list) && post.crosspost_parent_list[0]) {
        const cp = post.crosspost_parent_list[0]
        videoUrl = cp.secure_media?.reddit_video?.fallback_url || cp.media?.reddit_video?.fallback_url || null
      }

      const slideUrls = []
      if (post.media_metadata && typeof post.media_metadata === 'object') {
        for (const item of Object.values(post.media_metadata)) {
          const u = item?.s?.u || item?.s?.gif
          if (u) slideUrls.push(String(u).replace(/&amp;/g, '&'))
        }
      }

      let thumbnailUrl = null
      const previewUrl = post.preview?.images?.[0]?.source?.url
      if (previewUrl) {
        thumbnailUrl = String(previewUrl).replace(/&amp;/g, '&')
      } else if (slideUrls.length > 0) {
        thumbnailUrl = slideUrls[0]
      } else if (post.thumbnail && /^https?:\/\//i.test(post.thumbnail)) {
        thumbnailUrl = post.thumbnail
      }

      const destUrl = String(post.url_overridden_by_dest || '').trim()
      const hasExternalDest = /^https?:\/\//i.test(destUrl) && !isRedditUrl(destUrl)
      const externalLinks = []
      const seenExt = new Set()

      if (selftext) {
        for (const m of selftext.matchAll(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g)) {
          addExternalLink(externalLinks, seenExt, m[2], { title: m[1], excludeReddit: true })
        }
        for (const extractedUrl of extractUrlsFromText(selftext)) {
          addExternalLink(externalLinks, seenExt, extractedUrl, { excludeReddit: true })
        }
      }
      if (hasExternalDest) {
        addExternalLink(externalLinks, seenExt, destUrl, { excludeReddit: true })
      }
      const resources = externalLinksToResources(externalLinks)

      const bodyParts = []
      if (sub) bodyParts.push(`Subreddit: ${sub}`)
      if (selftext) bodyParts.push(selftext)
      if (hasExternalDest && (!selftext || !selftext.includes(destUrl))) {
        bodyParts.push(`Referenced link: ${destUrl}`)
      }
      const fullText = bodyParts.join('\n\n') || post.title

      return {
        status: 'ready',
        platform: 'reddit',
        site: 'reddit.com',
        kind: videoUrl ? 'video' : 'post',
        title: post.title,
        author: author || sub,
        subreddit: post.subreddit || post.subreddit_name_prefixed || '',
        text: fullText,
        caption: selftext || post.title,
        thumbnailUrl,
        videoUrl,
        slideUrls,
        externalLink: hasExternalDest ? destUrl : (externalLinks[0]?.url || null),
        externalLinks,
        resources,
      }
    }
  } catch {}

  // 2. PullPush Reddit archive API (resilient when Reddit .json returns 403/429)
  const postIdMatch = cleanUrl.match(/\/comments\/([a-z0-9]+)/i)
  if (postIdMatch) {
    try {
      const ppRes = await http({
        url: `https://api.pullpush.io/reddit/search/submission/?ids=${postIdMatch[1]}`,
        headers: { 'User-Agent': BOT_UA, Accept: 'application/json' },
        timeout: 10000,
        retryOnNetworkError: false,
      })
      const ppJson = ppRes?.status === 200 ? parseJsonSafe(ppRes.data) : null
      const post = Array.isArray(ppJson?.data) ? ppJson.data[0] : null
      if (post && (post.title || post.selftext)) {
        const sub = post.subreddit ? `r/${post.subreddit}` : ''
        const author = post.author && post.author !== '[deleted]' ? `/u/${post.author}` : ''
        const selftext = String(post.selftext || '').trim()
        const slideUrls = []
        if (post.media_metadata && post.gallery_data?.items) {
          for (const gi of post.gallery_data.items) {
            const u = post.media_metadata[gi.media_id]?.s?.u
            if (u) slideUrls.push(String(u).replace(/&amp;/g, '&'))
          }
        }
        const destUrl = String(post.url || '').trim()
        const isImageDest = /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(destUrl)
        const thumbnailUrl =
          slideUrls[0] ||
          (isImageDest ? destUrl : null) ||
          (post.preview?.images?.[0]?.source?.url ? String(post.preview.images[0].source.url).replace(/&amp;/g, '&') : null) ||
          (post.thumbnail && /^https?:\/\//i.test(post.thumbnail) ? post.thumbnail : null)
        const videoUrl = post.is_video ? (post.media?.reddit_video?.fallback_url || null) : null
        const hasExternalDest = /^https?:\/\//i.test(destUrl) && !isRedditUrl(destUrl)
        const externalLinks = []
        const seenExt = new Set()
        if (selftext) {
          for (const extractedUrl of extractUrlsFromText(selftext)) {
            addExternalLink(externalLinks, seenExt, extractedUrl, { excludeReddit: true })
          }
        }
        if (hasExternalDest) addExternalLink(externalLinks, seenExt, destUrl, { excludeReddit: true })
        return {
          status: 'ready',
          platform: 'reddit',
          site: 'reddit.com',
          kind: videoUrl ? 'video' : 'post',
          title: post.title || 'Reddit Post',
          author: author || sub,
          subreddit: post.subreddit || sub,
          text: [sub ? `Subreddit: ${sub}` : '', selftext, hasExternalDest ? `Referenced link: ${destUrl}` : ''].filter(Boolean).join('\n\n') || post.title,
          caption: selftext || post.title,
          thumbnailUrl,
          videoUrl,
          slideUrls,
          externalLink: hasExternalDest ? destUrl : (externalLinks[0]?.url || null),
          externalLinks,
          resources: externalLinksToResources(externalLinks),
        }
      }
    } catch {}
  }

  // 3. Reddit Atom RSS feed
  try {
    const res = await http({
      url: `${apiBase}.rss`,
      headers: { 'User-Agent': 'android:app.amethyst.companion:v1.0', Accept: 'application/atom+xml, application/xml, text/xml' },
      timeout: 10000,
      retryOnNetworkError: false,
    })
    const xml = typeof res?.data === 'string' ? res.data : ''
    if (res?.status === 200 && xml.includes('<entry')) {
      const entryMatch = xml.match(/<entry>([\s\S]*?)<\/entry>/i)
      const entry = entryMatch ? entryMatch[1] : xml
      const titleMatch = entry.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
      const authorMatch = entry.match(/<author>\s*<name>([\s\S]*?)<\/name>/i)
      const contentMatch = entry.match(/<content[^>]*>([\s\S]*?)<\/content>/i)
      const thumbMatch = entry.match(/<media:thumbnail[^>]*url=["']([^"']+)["']/i)
      const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim()).replace(/\s*:\s*[A-Za-z0-9_]+$/, '') : 'Reddit Post'
      const rawHtml = contentMatch ? decodeHtmlEntities(contentMatch[1].replace(/<!\[CDATA\[|\]\]>/g, '')) : ''
      const imgMatch = rawHtml.match(/<img[^>]+src=["']([^"']+)["']/i)
      const text = decodeHtmlEntities(rawHtml.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(?:p|div|li)>/gi, '\n\n').replace(/<[^>]+>/g, ' '))
        .replace(/[ \t]+/g, ' ')
        .trim()
      const externalLinks = []
      const seenExt = new Set()
      for (const extractedUrl of extractUrlsFromText(text)) {
        addExternalLink(externalLinks, seenExt, extractedUrl, { excludeReddit: true })
      }
      const resources = externalLinksToResources(externalLinks)
      return {
        status: 'ready',
        platform: 'reddit',
        site: 'reddit.com',
        kind: 'post',
        title,
        author: authorMatch ? authorMatch[1].trim() : '',
        text: text || title,
        caption: text || title,
        thumbnailUrl: thumbMatch?.[1] || (imgMatch?.[1] ? imgMatch[1].replace(/&amp;/g, '&') : null),
        videoUrl: null,
        slideUrls: [],
        externalLinks,
        resources,
      }
    }
  } catch {}

  // 4. rxddit OpenGraph mirror (when Reddit .json/.rss are blocked)
  try {
    const rxUrl = apiBase.replace(/^https?:\/\/(?:www\.|old\.|new\.)?reddit\.com/i, 'https://rxddit.com')
    if (rxUrl !== apiBase || rxUrl.includes('rxddit.com')) {
      const rxRes = await http({
        url: rxUrl,
        headers: { 'User-Agent': BOT_UA, Accept: 'text/html' },
        timeout: 8000,
        retryOnNetworkError: false,
      })
      if (rxRes?.status === 200 && typeof rxRes.data === 'string' && rxRes.data.includes('<meta')) {
        const meta = parseMetaTags(rxRes.data)
        if (meta.title || meta.description) {
          const subMatch = cleanUrl.match(/\/r\/([^/]+)/i)
          return {
            status: 'ready',
            platform: 'reddit',
            site: 'reddit.com',
            kind: 'post',
            title: meta.title || 'Reddit Post',
            author: meta.author || (subMatch ? `r/${subMatch[1]}` : ''),
            subreddit: subMatch?.[1] || '',
            text: [subMatch ? `Subreddit: r/${subMatch[1]}` : '', meta.description || meta.title].filter(Boolean).join('\n\n'),
            caption: meta.description || meta.title,
            thumbnailUrl: meta.image || null,
            videoUrl: null,
            slideUrls: [],
            externalLinks: [],
            resources: [],
          }
        }
      }
    }
  } catch {}

  // 5. Reddit oEmbed
  try {
    const res = await http({
      url: `https://www.reddit.com/oembed?url=${encodeURIComponent(apiBase)}`,
      headers: { 'User-Agent': MOBILE_UA, Accept: 'application/json' },
      timeout: 8000,
      retryOnNetworkError: false,
    })
    const data = res?.status === 200 ? parseJsonSafe(res.data) : null
    if (data?.title) {
      return {
        status: 'ready',
        platform: 'reddit',
        site: 'reddit.com',
        kind: 'post',
        title: data.title,
        author: data.author_name ? `/u/${data.author_name}` : '',
        text: data.title,
        caption: data.title,
        thumbnailUrl: null,
        videoUrl: null,
        slideUrls: [],
        externalLinks: [],
        resources: [],
      }
    }
  } catch {}

  const subMatch = cleanUrl.match(/\/r\/([^/]+)/i)
  return {
    status: 'ready_partial',
    platform: 'reddit',
    site: 'reddit.com',
    kind: 'post',
    title: subMatch ? `Reddit post in r/${subMatch[1]}` : 'Reddit Post',
    author: subMatch ? `r/${subMatch[1]}` : '',
    text: '',
    caption: '',
    thumbnailUrl: null,
    videoUrl: null,
    slideUrls: [],
    externalLinks: [],
    resources: [],
  }
}

/**
 * Extract YouTube oEmbed metadata & thumbnail.
 */
export async function extractYouTubePost(url, { http = httpGet } = {}) {
  const ytId = extractYoutubeId(url)
  const fallbackThumb = getYoutubeThumbnail(url, 'hq')
  try {
    const res = await http({
      url: `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
      headers: { 'User-Agent': MOBILE_UA, Accept: 'application/json' },
      timeout: 8000,
      retryOnNetworkError: false,
    })
    const data = res?.status === 200 ? parseJsonSafe(res.data) : null
    if (data?.title) {
      return {
        status: 'ready',
        platform: 'youtube',
        site: 'youtube.com',
        kind: 'video',
        title: data.title,
        author: data.author_name || '',
        text: `${data.title}${data.author_name ? ` — ${data.author_name}` : ''}`,
        caption: data.title,
        thumbnailUrl: data.thumbnail_url || fallbackThumb,
        videoUrl: null,
        slideUrls: [],
      }
    }
  } catch {}

  return {
    status: 'ready_partial',
    platform: 'youtube',
    site: 'youtube.com',
    kind: 'video',
    title: ytId ? `YouTube Video (${ytId})` : 'YouTube Video',
    author: '',
    text: '',
    caption: '',
    thumbnailUrl: fallbackThumb,
    videoUrl: null,
    slideUrls: [],
  }
}

/**
 * Extract TikTok metadata & direct MP4 stream for native playback.
 */
export async function extractTikTokPost(url, { http = httpGet } = {}) {
  // 1. Try tikwm public API for direct native MP4 + full title/cover
  try {
    const res = await http({
      url: `https://www.tikwm.com/api/?url=${encodeURIComponent(url)}`,
      headers: { 'User-Agent': MOBILE_UA, Accept: 'application/json' },
      timeout: 10000,
      retryOnNetworkError: false,
    })
    const json = res?.status === 200 ? parseJsonSafe(res.data) : null
    const d = json?.data
    if (d && (d.play || d.title || d.cover)) {
      const handle = d.author?.unique_id ? `@${d.author.unique_id}` : (d.author?.nickname || '')
      return {
        status: 'ready',
        platform: 'tiktok',
        site: 'tiktok.com',
        kind: 'video',
        title: (d.title || '').trim() || (handle ? `TikTok by ${handle}` : 'TikTok Video'),
        author: handle,
        avatarUrl: d.author?.avatar || null,
        text: (d.title || '').trim(),
        caption: (d.title || '').trim(),
        thumbnailUrl: d.cover || d.origin_cover || null,
        videoUrl: d.play || d.wmplay || null,
        slideUrls: Array.isArray(d.images) ? d.images : [],
      }
    }
  } catch {}

  // 2. Fallback to TikTok official oEmbed
  try {
    const res = await http({
      url: `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`,
      headers: { 'User-Agent': MOBILE_UA, Accept: 'application/json' },
      timeout: 8000,
      retryOnNetworkError: false,
    })
    const data = res?.status === 200 ? parseJsonSafe(res.data) : null
    if (data?.title || data?.author_name) {
      return {
        status: 'ready',
        platform: 'tiktok',
        site: 'tiktok.com',
        kind: 'video',
        title: data.title || `TikTok by ${data.author_name}`,
        author: data.author_unique_id ? `@${data.author_unique_id}` : (data.author_name || ''),
        text: data.title || '',
        caption: data.title || '',
        thumbnailUrl: data.thumbnail_url || null,
        videoUrl: null,
        slideUrls: [],
      }
    }
  } catch {}

  const id = extractTikTokId(url)
  return {
    status: 'ready_partial',
    platform: 'tiktok',
    site: 'tiktok.com',
    kind: 'video',
    title: id ? `TikTok Video (${id})` : 'TikTok Video',
    author: '',
    text: '',
    caption: '',
    thumbnailUrl: null,
    videoUrl: null,
    slideUrls: [],
  }
}

/**
 * Extract OpenGraph + readable article text for Threads, Pinterest, and general web links.
 */
export async function extractWebPost(url, { http = httpGet } = {}) {
  const platform = detectPlatform(url)
  const domain = getCleanDomain(url) || 'Web'
  try {
    const res = await http({
      url,
      headers: {
        'User-Agent': MOBILE_UA,
        Accept: 'text/html,application/xhtml+xml,*/*',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      timeout: 12000,
      retryOnNetworkError: false,
    })
    if (res && res.status >= 200 && res.status < 400 && typeof res.data === 'string') {
      const meta = parseMetaTags(res.data)
      const parsed = extractPageText(res.data, { maxChars: 12000 })
      const title = meta.title || parsed.title || domain
      const text = [meta.description, parsed.text].filter(Boolean).join('\n\n').slice(0, 12000)
      const externalLinks = []
      const seen = new Set()
      const hrefMatches = res.data.match(/href\s*=\s*(?:"(https?:\/\/[^"]+)"|'(https?:\/\/[^']+)')/gi) || []
      for (const m of hrefMatches.slice(0, 80)) {
        const u = m.replace(/^href\s*=\s*["']|["']$/gi, '')
        if (/github\.com\/[^/]+\/[^/]+|npmjs\.com\/package|pypi\.org\/project|huggingface\.co\/|arxiv\.org\//i.test(u)) {
          pushExternalLink(externalLinks, seen, u, '', '')
        }
      }
      for (const extractedUrl of extractUrlsFromText(text)) {
        pushExternalLink(externalLinks, seen, extractedUrl, '', '')
      }
      const resources = externalLinksToResources(externalLinks)
      return {
        status: 'ready',
        platform,
        site: meta.siteName || domain,
        kind: meta.video ? 'video' : (platform === 'threads' || platform === 'pinterest' ? 'post' : 'article'),
        title: title.slice(0, 200),
        author: '',
        text,
        caption: meta.description || parsed.text?.slice(0, 500) || '',
        thumbnailUrl: meta.image || null,
        videoUrl: meta.video || null,
        slideUrls: [],
        externalLinks,
        resources,
      }
    }
  } catch {}

  return {
    status: 'ready_partial',
    platform,
    site: domain,
    kind: platform === 'threads' || platform === 'pinterest' ? 'post' : 'article',
    title: domain,
    author: '',
    text: '',
    caption: '',
    thumbnailUrl: null,
    videoUrl: null,
    slideUrls: [],
  }
}

/**
 * Global unified extractor for all platforms (Instagram, X/Twitter, Reddit, YouTube, TikTok, Threads, Pinterest, Web).
 */
export async function extractPlatformPost(url, opts = {}) {
  if (!url || typeof url !== 'string') return null
  const platform = detectPlatform(url)
  if (platform === 'instagram') {
    const ig = await extractInstagramTier1(url, opts)
    const shortcode = extractInstagramShortcode(url)
    const firstLine = ig.caption ? ig.caption.trim().split('\n')[0] : ''
    return {
      ...ig,
      platform: 'instagram',
      site: 'instagram.com',
      kind: ig.mediaType === 'sidecar' || ig.mediaType === 'image' ? 'post' : 'video',
      title: firstLine ? (firstLine.length > 80 ? `${firstLine.slice(0, 80)}…` : firstLine) : (shortcode ? `Instagram Reel (${shortcode})` : 'Instagram Reel'),
      author: (typeof ig.owner === 'object' ? ig.owner?.username : ig.owner) || '',
      avatarUrl: ig.authorAvatar || ig.owner?.profilePic || null,
      text: ig.caption || '',
      slideUrls: (ig.sidecarChildren || []).map((c) => c.displayUrl).filter(Boolean),
    }
  }
  if (platform === 'x') return extractXPost(url, opts)
  if (platform === 'reddit') return extractRedditPost(url, opts)
  if (platform === 'youtube') return extractYouTubePost(url, opts)
  if (platform === 'tiktok') return extractTikTokPost(url, opts)
  return extractWebPost(url, opts)
}

/**
 * On-demand fresh stream URL resolver for NativeReelPlayer.
 * Ensures Instagram, X, Reddit, and TikTok play natively via <video> instead of opening external websites.
 */
export async function resolvePlayableMediaUrl(item, opts = {}) {
  const url = item?.url || item?.canonicalUrl || ''
  if (!url) return null
  const platform = detectPlatform(url)

  if (platform === 'instagram') {
    const ig = await extractInstagramTier1(url, opts)
    return ig?.videoUrl || null
  }
  if (platform === 'x') {
    const x = await extractXPost(url, opts)
    return x?.videoUrl || null
  }
  if (platform === 'reddit') {
    const r = await extractRedditPost(url, opts)
    return r?.videoUrl || null
  }
  if (platform === 'tiktok') {
    const t = await extractTikTokPost(url, opts)
    return t?.videoUrl || null
  }
  if (/\.(mp4|webm|mov|m4v)(\?|$)/i.test(url)) {
    return url
  }
  return null
}
