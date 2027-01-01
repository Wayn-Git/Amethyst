import { httpGet } from './nativeHttp.js'

/**
 * Extract Instagram shortcode from any Instagram post, reel, or TV URL.
 * Handles query strings, tracking params, and various path permutations.
 */
export function extractInstagramShortcode(url) {
  if (!url || typeof url !== 'string') return null
  const match = url.match(/(?:instagram\.com|instagr\.am)\/(?:(?:share\/)?(?:p|reel|tv|reels))\/([A-Za-z0-9_-]+)/i)
  return match ? match[1] : null
}

/**
 * Parse Instagram embed HTML payload to extract structured media metadata.
 * Prioritizes window.__contextJSON, then regex JSON fallbacks, then HTML DOM markers.
 */
export function parseInstagramEmbedHtml(html, shortcode) {
  if (!html || typeof html !== 'string') {
    return {
      status: 'error',
      error: 'Empty or invalid HTML response',
      shortcode,
    }
  }

  let media = null

  // 1. Primary Strategy: Extract s.handle() contextJSON
  const scripts = html.match(/<script[^>]*>([\s\S]*?)<\/script>/gi) || []
  for (const scriptTag of scripts) {
    if (scriptTag.includes('contextJSON')) {
      const handleIdx = scriptTag.indexOf('s.handle(')
      if (handleIdx !== -1) {
        const raw = scriptTag.slice(handleIdx + 's.handle('.length)
        // Find JSON boundary or use regex extraction
        const contextMatch = raw.match(/"contextJSON"\s*:\s*("(?:\\.|[^"\\])*")/i)
        if (contextMatch && contextMatch[1]) {
          try {
            const unescaped = JSON.parse(contextMatch[1])
            const inner = JSON.parse(unescaped)
            media = inner?.gql_data?.shortcode_media
            if (media) break
          } catch {
            // Continue to fallback
          }
        }
      }
    }
  }

  // 2. Secondary Strategy: Regex match for shortcode_media object
  if (!media) {
    const directMatch = html.match(/"shortcode_media"\s*:\s*(\{[\s\S]*?\})\s*,\s*"hostname"/i)
    if (directMatch && directMatch[1]) {
      try {
        media = JSON.parse(directMatch[1])
      } catch {
        // Fallback
      }
    }
  }

  // If structured JSON was found, build the normalized extraction result
  if (media) {
    const typeName = media.__typename || (media.is_video ? 'GraphVideo' : 'GraphImage')
    const isVideo = Boolean(media.is_video)
    const captionEdges = media.edge_media_to_caption?.edges || []
    const caption = captionEdges[0]?.node?.text || ''
    
    // Music attribution
    const musicInfo = media.clips_music_attribution_info || null
    let music = null
    if (musicInfo) {
      music = {
        songName: musicInfo.song_name || null,
        artistName: musicInfo.artist_name || null,
        usesOriginalAudio: Boolean(musicInfo.uses_original_audio),
        shouldMuteAudio: Boolean(musicInfo.should_mute_audio),
      }
    }

    // Owner metadata
    const profilePic = media.owner?.profile_pic_url || media.owner?.profilePic || null
    const owner = {
      id: media.owner?.id || null,
      username: media.owner?.username || null,
      fullName: media.owner?.full_name || null,
      profilePic,
      profile_pic_url: profilePic,
    }

    // Carousel children
    const sidecarEdges = media.edge_sidecar_to_children?.edges || []
    const sidecarChildren = sidecarEdges.map((e) => {
      const node = e.node || {}
      return {
        id: node.id || null,
        mediaType: node.__typename === 'GraphVideo' || node.is_video ? 'video' : 'image',
        displayUrl: node.display_url || null,
        videoUrl: node.video_url || null,
      }
    })

    const directVideoUrl = media.video_url || null
    const thumbnailUrl = media.display_url || null

    let mediaType = 'image'
    if (typeName === 'GraphSidecar' || sidecarChildren.length > 0) {
      mediaType = 'sidecar'
    } else if (isVideo || typeName === 'GraphVideo') {
      mediaType = 'video'
    }

    let status = 'ready'
    if (mediaType === 'video' && !directVideoUrl) {
      // Commercial music licensing suppressed direct CDN URL on unauthenticated embed
      status = 'needs_tier2'
    }

    return {
      status,
      shortcode: media.shortcode || shortcode,
      mediaType,
      isVideo,
      caption,
      owner,
      authorAvatar: profilePic,
      author_image: profilePic,
      author_avatar: profilePic,
      owner_profile_pic_url: profilePic,
      music,
      videoUrl: directVideoUrl,
      thumbnailUrl,
      sidecarChildren,
      duration: media.video_duration || null,
      dimensions: media.dimensions || null,
    }
  }

  // 3. Fallback: Parse basic HTML tags when contextJSON is null (e.g. age-gated/logged-out UI)
  const captionMatch = html.match(/<div class="Caption"[^>]*>([\s\S]*?)<\/div>/i)
  const usernameMatch = html.match(/<a class="CaptionUsername"[^>]*>([^<]+)<\/a>/i)
  const imgMatch = html.match(/<img class="EmbeddedMediaImage"[^>]*src="([^"]+)"/i)
  let avatarSrc = null
  const imgTags = html.slice(0, 262144).match(/<img\b[^>]*>/gi) || []
  for (const tag of imgTags) {
    if (tag.length > 4096) continue
    if (/(?:^|\s)class\s*=\s*(?:"[^"]*Avatar[^"]*"|'[^']*Avatar[^']*')/i.test(tag)) {
      const srcMatch = tag.match(/(?:^|\s)src\s*=\s*(?:"([^"]+)"|'([^']+)')/i)
      if (srcMatch) {
        avatarSrc = srcMatch[1] ?? srcMatch[2]
        break
      }
    }
  }
  const avatarMatch = avatarSrc
    ? [null, avatarSrc]
    : html.slice(0, 262144).match(/(https:\/\/[^"'\s]+(?:profile_pic|s150x150)[^"'\s]*)/i)
  const fallbackAvatar = avatarMatch ? avatarMatch[1].replace(/&amp;/g, '&') : null

  if (captionMatch || usernameMatch || imgMatch || fallbackAvatar) {
    const rawCaption = captionMatch ? captionMatch[1].replace(/<[^>]+>/g, '').trim() : ''
    return {
      status: 'ready_partial',
      shortcode,
      mediaType: 'unknown',
      isVideo: false,
      caption: rawCaption,
      owner: {
        username: usernameMatch ? usernameMatch[1].trim() : null,
        profilePic: fallbackAvatar,
        profile_pic_url: fallbackAvatar,
      },
      authorAvatar: fallbackAvatar,
      author_image: fallbackAvatar,
      author_avatar: fallbackAvatar,
      owner_profile_pic_url: fallbackAvatar,
      music: null,
      videoUrl: null,
      thumbnailUrl: imgMatch ? imgMatch[1].replace(/&amp;/g, '&') : null,
      sidecarChildren: [],
    }
  }

  // If page contains explicit unavailable/removed markers
  return {
    status: 'unavailable',
    shortcode,
    error: 'Post unavailable, restricted, or removed',
    caption: '',
    owner: null,
    music: null,
    videoUrl: null,
    thumbnailUrl: null,
    sidecarChildren: [],
  }
}

/**
 * Decode common HTML and numeric/hex entities without external dependencies.
 */
export function decodeHtmlEntities(str) {
  if (!str || typeof str !== 'string') return ''
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16))
      } catch {
        return _
      }
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      try {
        return String.fromCodePoint(parseInt(dec, 10))
      } catch {
        return _
      }
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#064;/g, '@')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/**
 * Parse <meta> tags in linear O(N) time without catastrophic regex backtracking.
 */
export function extractMetaTagMap(html) {
  const map = new Map()
  if (!html || typeof html !== 'string') return map
  const headEnd = html.search(/<\/head>/i)
  const slice = headEnd > 0 ? html.slice(0, headEnd) : html.slice(0, 262144)
  const tags = slice.match(/<meta\b[^>]*>/gi) || []
  for (const tag of tags) {
    if (tag.length > 4096) continue
    const keyMatch = tag.match(/(?:^|\s)(?:property|name|http-equiv)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
    const valMatch = tag.match(/(?:^|\s)content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
    if (!keyMatch || !valMatch) continue
    const key = (keyMatch[1] ?? keyMatch[2] ?? keyMatch[3] ?? '').trim().toLowerCase()
    const val = (valMatch[1] ?? valMatch[2] ?? valMatch[3] ?? '').trim()
    if (key && !map.has(key)) {
      map.set(key, decodeHtmlEntities(val))
    }
  }
  return map
}

/**
 * Extract direct MP4 video URL from Instagram JSON script payloads (video_versions / video_url).
 */
export function extractVideoUrlFromHtml(html) {
  if (!html || typeof html !== 'string') return null
  const patterns = [
    /"video_versions"\s*:\s*\[\s*\{[^}]*?"url"\s*:\s*"([^"]+)"/i,
    /"video_url"\s*:\s*"([^"]+)"/i,
    /"playback_url"\s*:\s*"([^"]+)"/i,
  ]
  for (const re of patterns) {
    const m = html.match(re)
    if (m && m[1]) {
      const unescaped = m[1]
        .replace(/\\u0026/gi, '&')
        .replace(/\\\//g, '/')
        .replace(/\\"/g, '"')
      if (/^https?:\/\//i.test(unescaped)) {
        return unescaped
      }
    }
  }
  return null
}

/**
 * Parse OpenGraph metadata from Instagram post/reel HTML.
 * Meta provides OpenGraph previews to bot crawlers (facebookexternalhit, WhatsApp, Twitterbot).
 */
export function parseInstagramOgHtml(html, shortcode) {
  if (!html || typeof html !== 'string') return null

  const metaMap = extractMetaTagMap(html)
  const getMeta = (prop) => {
    const p = prop.toLowerCase()
    return metaMap.get(`og:${p}`) || metaMap.get(`twitter:${p}`) || metaMap.get(p) || null
  }

  const image = getMeta('image')
  const video = getMeta('video') || getMeta('video:secure_url') || getMeta('video:url') || getMeta('twitter:player:stream')
  const title = getMeta('title')
  const description = getMeta('description')
  const canonical = getMeta('url')

  if (!image && !title && !description) return null

  // Extract author username from og:url or og:description
  let username = null
  if (canonical) {
    const uMatch = canonical.match(/instagram\.com\/([a-zA-Z0-9._]+)\/(?:reel|p)\//i)
    if (uMatch && uMatch[1] && uMatch[1] !== 'reel' && uMatch[1] !== 'p') {
      username = uMatch[1]
    }
  }
  if (!username && description) {
    const dMatch = description.match(/-\s*([a-zA-Z0-9._]+)\s+on\s+/i)
    if (dMatch && dMatch[1]) {
      username = dMatch[1]
    }
  }

  // Extract caption: prefer quoted content in description, then title
  let caption = ''
  if (description) {
    const dMatch = description.match(/:\s*["“]([\s\S]*?)["”]?\s*\.?\s*$/i)
    if (dMatch && dMatch[1]) {
      caption = dMatch[1].trim()
    }
  }
  if (!caption && title) {
    const cMatch = title.match(/on\s+Instagram:\s*["“]([\s\S]*?)["”]?\s*$/i)
    if (cMatch && cMatch[1]) {
      caption = cMatch[1].trim()
    } else {
      caption = title
    }
  }

  return {
    status: 'ready',
    shortcode,
    mediaType: 'video',
    isVideo: true,
    caption,
    owner: {
      username: username || null,
      id: null,
      fullName: null,
      profilePic: null,
    },
    music: null,
    videoUrl: video || null,
    thumbnailUrl: image ? image.replace(/&amp;/g, '&') : null,
    sidecarChildren: [],
  }
}

/**
 * Tier 1 Instagram Extractor:
 * Native HTTP GET request to /p/{code}/embed/captioned/ using CapacitorHttp.
 * Automatically falls back to OpenGraph bot crawler if embed returns unavailable or missing thumbnail.
 */
export async function extractInstagramTier1(url, { http = httpGet } = {}) {
  const shortcode = extractInstagramShortcode(url)
  if (!shortcode) {
    return {
      status: 'error',
      error: 'Invalid Instagram URL or shortcode missing',
      shortcode: null,
    }
  }

  const embedUrl = `https://www.instagram.com/p/${shortcode}/embed/captioned/`
  const headers = {
    'User-Agent':
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
    'Accept-Language': 'en-US,en;q=0.9',
  }

  let result = null

  try {
    const res = await http({
      url: embedUrl,
      headers,
    })

    if (res.status === 404) {
      result = {
        status: 'unavailable',
        shortcode,
        error: 'Instagram post not found (404)',
      }
    } else {
      const html = typeof res.data === 'string' ? res.data : JSON.stringify(res.data)
      result = parseInstagramEmbedHtml(html, shortcode)
      if (result && !result.videoUrl) {
        const inlineVideo = extractVideoUrlFromHtml(html)
        if (inlineVideo) result.videoUrl = inlineVideo
      }
    }
  } catch (err) {
    // Initial fetch failed, proceed to OpenGraph fallback
  }

  // Fallback: If unauthenticated embed returned contextJSON: null, lacks thumbnail, OR lacks direct videoUrl, fetch OpenGraph
  if (!result || result.status === 'unavailable' || !result.thumbnailUrl || !result.videoUrl) {
    try {
      const ogRes = await http({
        url: `https://www.instagram.com/reel/${shortcode}/`,
        headers: {
          'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      })
      if (ogRes && ogRes.data) {
        const ogHtml = typeof ogRes.data === 'string' ? ogRes.data : JSON.stringify(ogRes.data)
        const ogParsed = parseInstagramOgHtml(ogHtml, shortcode)
        const inlineVideo = extractVideoUrlFromHtml(ogHtml)
        if (ogParsed && (ogParsed.videoUrl || inlineVideo || ogParsed.thumbnailUrl || ogParsed.caption)) {
          result = {
            ...(result || {}),
            ...ogParsed,
            thumbnailUrl: result?.thumbnailUrl || ogParsed.thumbnailUrl || null,
            videoUrl: ogParsed.videoUrl || inlineVideo || result?.videoUrl || null,
            caption: result?.caption || ogParsed.caption || '',
            status: 'ready',
          }
        }
      }
    } catch (ogErr) {
      console.warn('[instagramExtractor] OpenGraph fallback notice:', ogErr.message || ogErr)
    }
  }

  if (result) {
    result.embedUrl = embedUrl
    result.originalUrl = url
    return result
  }

  return {
    status: 'error',
    shortcode,
    error: 'Failed to extract Instagram metadata',
    embedUrl,
    originalUrl: url,
  }
}

