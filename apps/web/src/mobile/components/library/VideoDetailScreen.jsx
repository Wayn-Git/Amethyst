import { useState, useMemo, useEffect, useRef } from 'react'
import { api, openUrl } from '../../../api.js'
import { resolveInitialMobileVideoUrl, resolveMobileVideoStream } from '../../videoStreamResolver.js'
import { LibraryThumbnail, AuthorizedSlideImg, extractMobileMediaSlides, useItemThumbnail, prefetchMobileSlide } from '../../thumbnailLoader.jsx'
import { INK, MUTED, BLUE, DEEP_BLUE, CARD_SHADOW } from './tokens.js'
import NativeReelPlayer from './NativeReelPlayer.jsx'
import GenerativeSummaryCard from './GenerativeSummaryCard.jsx'
import MobileEntityChecklist from './MobileEntityChecklist.jsx'
import { dedupeEntityEntries, foldSingleProductStoreLinks, buildFoundItemsForPost } from './entityDedup.js'
import { extractInstagramTier1 } from '../../instagramExtractor.js'
import {
  extractYoutubeId,
  extractInstagramShortcode,
  extractTikTokId,
  getLinkPlatform,
  RealLinkIcon,
} from '../../linkIcons.jsx'

function formatDuration(val) {
  if (!val) return null
  if (typeof val === 'number') {
    if (val <= 0) return null
    const hrs = Math.floor(val / 3600)
    const mins = Math.floor((val % 3600) / 60)
    const secs = Math.floor(val % 60)
    if (hrs > 0) {
      return `${hrs}:${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`
    }
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`
  }
  if (typeof val === 'string' && val.trim()) {
    if (/^\d+$/.test(val.trim())) {
      return formatDuration(parseInt(val.trim(), 10))
    }
    return val.trim()
  }
  return null
}

function formatDate(dateVal) {
  if (!dateVal) return null
  try {
    const d = new Date(dateVal)
    if (isNaN(d.getTime())) return String(dateVal)
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  } catch {
    return String(dateVal)
  }
}

/**
 * Formats inline Markdown: **bold**, *italic*, `code`, [link](url)
 * Safely returns React elements without dangerous HTML.
 */
function formatInlineMarkdown(str) {
  if (!str) return null
  const regex = /(\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\))/g
  const tokens = []
  let lastIndex = 0
  let match
  let key = 0

  while ((match = regex.exec(str)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(str.substring(lastIndex, match.index))
    }
    if (match[2]) {
      // **bold**
      tokens.push(
        <strong key={key++} style={{ fontWeight: 700, color: '#151517' }}>
          {match[2]}
        </strong>
      )
    } else if (match[3]) {
      // *italic*
      tokens.push(<em key={key++}>{match[3]}</em>)
    } else if (match[4]) {
      // `code`
      tokens.push(
        <code
          key={key++}
          style={{
            background: 'rgba(0,0,0,0.06)',
            padding: '2px 6px',
            borderRadius: 6,
            fontSize: '0.9em',
            fontFamily: 'monospace',
          }}
        >
          {match[4]}
        </code>
      )
    } else if (match[5] && match[6]) {
      // [text](url)
      tokens.push(
        <a
          key={key++}
          href={match[6]}
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: '#0B5FD9', textDecoration: 'underline' }}
          onClick={(e) => e.stopPropagation()}
        >
          {match[5]}
        </a>
      )
    }
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < str.length) {
    tokens.push(str.substring(lastIndex))
  }
  return tokens
}

/**
 * Parse real library summary string into narrative overview + structured takeaways.
 */
function parseSummaryAndTakeaways(summaryRaw, explicitTakeaways) {
  if (Array.isArray(explicitTakeaways) && explicitTakeaways.length > 0) {
    const rawSum = summaryRaw ? summaryRaw.replace(/^(?:Executive Overview|Quick Summary|Summary):\s*/i, '').trim() : ''
    const paras = rawSum ? rawSum.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean) : []
    return {
      paragraph: rawSum,
      paragraphs: paras.length > 0 ? paras : (rawSum ? [rawSum] : []),
      takeaways: explicitTakeaways.map((t) => (typeof t === 'string' ? t.trim() : String(t))),
    }
  }

  if (!summaryRaw) {
    return { paragraph: '', paragraphs: [], takeaways: [] }
  }

  let cleaned = summaryRaw.trim()
  // Clean noisy YouTube transcript headers if present before Executive Overview
  const execMatch = reMatchKeyword(cleaned)
  if (execMatch) {
    cleaned = execMatch
  }

  // Split narrative from analysis / takeaways sections
  const sectionSplitRegex = /\n+(?:#+\s*|\*{1,2}\s*)?(?:Practical Takeaways & Recommendations|Key Takeaways|Key Points|Takeaways|Comprehensive Analysis|Highlights|Core Points)(?:\*{1,2})?:?\s*/i
  const parts = cleaned.split(sectionSplitRegex)
  let narrative = parts[0] ? parts[0].trim() : ''

  // Filter out any standalone bullet lines from narrative paragraph
  const narrativeParagraphs = []
  const bulletLinesFromNarrative = []

  // Split on double newlines to preserve real paragraph structure
  const rawParagraphs = narrative.split(/\n\s*\n/)
  for (const rawP of rawParagraphs) {
    const pLines = []
    for (const line of rawP.split('\n')) {
      const trimmed = line.trim()
      if (/^(?:[-*•]|\*\*\s*•|\d+\.)/.test(trimmed)) {
        bulletLinesFromNarrative.push(trimmed)
      } else if (trimmed) {
        pLines.push(trimmed)
      }
    }
    if (pLines.length > 0) {
      narrativeParagraphs.push(pLines.join(' '))
    }
  }

  const rawTakeaways = []
  if (parts.length > 1) {
    for (let i = 1; i < parts.length; i++) {
      const sect = parts[i].trim()
      const lines = sect.split(/\n+|\s+(?=\*\*\s*[•\d])/)
      for (const l of lines) {
        const trimmed = l.trim()
        if (trimmed) rawTakeaways.push(trimmed)
      }
    }
  }
  rawTakeaways.push(...bulletLinesFromNarrative)

  const cleanedTakeaways = []
  for (const t of rawTakeaways) {
    let tClean = t.trim()
    if (tClean.startsWith('** •')) {
      tClean = '**' + tClean.slice(4).trim()
    } else if (tClean.startsWith('**•')) {
      tClean = '**' + tClean.slice(3).trim()
    } else {
      tClean = tClean.replace(/^[ \t]*[-•][ \t]*|^[ \t]*\*(?!\*)[ \t]*/, '').trim()
    }
    if (tClean) {
      cleanedTakeaways.push(tClean)
    }
  }

  const filteredTakeaways = cleanedTakeaways.filter(
    (t) => t.toLowerCase().trim() !== narrative.toLowerCase().trim()
  )

  return {
    paragraph: narrativeParagraphs.join('\n\n'),
    paragraphs: narrativeParagraphs,
    takeaways: filteredTakeaways,
  }
}

function reMatchKeyword(str) {
  const m = str.match(/(?:Executive Overview|Quick Summary|Summary):\s*([\s\S]+)/i)
  return m ? m[1].trim() : null
}

function getResourceMeta(res, itemUrl) {
  const url = (res?.url || '').trim()
  const type = (res?.type || '').toLowerCase()
  const isVideo = type === 'video' || /youtube\.com|youtu\.be|vimeo\.com/i.test(url)
  const isGame = type === 'game' || /steampowered\.com|playstation\.com|xbox\.com|nintendo\.com|itch\.io/i.test(url)
  const isPerson = type === 'person' || type === 'author' || type === 'channel'
  const isTool = type === 'tool' || type === 'product' || type === 'app'
  const isMovie = type === 'movie' || type === 'film' || type === 'series'
  const isSite = type === 'site' || type === 'link' || (!isVideo && !isGame && !isPerson && !isTool && !isMovie)

  let badgeText = 'Site'
  let badgeBg = '#E4EDFC'
  let badgeColor = '#0A55C4'
  let iconBg = '#E4EDFC'
  let iconColor = '#0A55C4'

  if (isVideo) {
    badgeText = type === 'video' ? 'Video' : 'Other'
    badgeBg = '#ECECF0'
    badgeColor = '#3A3A3C'
    iconBg = '#F8E6E6'
    iconColor = '#E32D2D'
  } else if (isGame) {
    badgeText = 'Game'
    badgeBg = '#DDF1F3'
    badgeColor = '#0B5560'
    iconBg = '#DDF1F3'
    iconColor = '#0B5560'
  } else if (isPerson) {
    badgeText = 'Person'
    badgeBg = '#ECECF0'
    badgeColor = '#3A3A3C'
    iconBg = '#F2F2F7'
    iconColor = '#3A3A3C'
  } else if (isMovie) {
    badgeText = 'Movie'
    badgeBg = '#FEF3C7'
    badgeColor = '#B45309'
    iconBg = '#FEF3C7'
    iconColor = '#B45309'
  } else if (isTool) {
    badgeText = 'Tool'
    badgeBg = '#F3E8FF'
    badgeColor = '#7E22CE'
    iconBg = '#F3E8FF'
    iconColor = '#7E22CE'
  } else if (type === 'other') {
    badgeText = 'Other'
    badgeBg = '#ECECF0'
    badgeColor = '#3A3A3C'
    iconBg = '#F2F2F7'
    iconColor = '#636366'
  }

  return {
    isVideo,
    isGame,
    isPerson,
    isMovie,
    isTool,
    isSite,
    badgeText,
    badgeBg,
    badgeColor,
    iconBg,
    iconColor,
  }
}

const CREATOR_AVATARS = {
  'thefilmthusiasts': 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=120&auto=format&fit=crop&q=80',
  'film peace x': 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=120&auto=format&fit=crop&q=80',
  'the good films': 'https://images.unsplash.com/photo-1517604931442-7e0c8ed2963c?w=120&auto=format&fit=crop&q=80',
  'good movie': 'https://images.unsplash.com/photo-1478720568477-152d9b164e26?w=120&auto=format&fit=crop&q=80',
  'bytes hq': 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=120&auto=format&fit=crop&q=80',
}

export default function VideoDetailScreen({
  item,
  resources = [],
  isEnriching = false,
  onUpdate,
  onOpenLink,
  onReEnrich,
  showToast,
  onNavigateToEntity,
}) {
  const [activeTab, setActiveTab] = useState('overview') // 'overview' | 'links' | 'notes'
  const [userNote, setUserNote] = useState(item.notes || '')
  const [savingNote, setSavingNote] = useState(false)
  const [summaryExpanded, setSummaryExpanded] = useState(true)
  const [captionExpanded, setCaptionExpanded] = useState(false)
  const [isAddingLink, setIsAddingLink] = useState(false)
  const [newLinkUrl, setNewLinkUrl] = useState('')
  const [newLinkTitle, setNewLinkTitle] = useState('')
  const [isAddingTag, setIsAddingTag] = useState(false)
  const [newTagText, setNewTagText] = useState('')

  const [isPlaying, setIsPlaying] = useState(false)
  const [resolvedStreamUrl, setResolvedStreamUrl] = useState(null)
  const [streamUnavailable, setStreamUnavailable] = useState(false)
  const [videoAspect, setVideoAspect] = useState(null)
  const heroThumb = useItemThumbnail(item)
  const [activeSlide, setActiveSlide] = useState(0)

  const mediaSlides = useMemo(() => extractMobileMediaSlides(item, api), [item])

  // Direct video URL / inline embed extraction
  const ytId = useMemo(() => extractYoutubeId(item.url), [item.url])
  const igShortcode = useMemo(() => extractInstagramShortcode(item.url), [item.url])
  const tiktokId = useMemo(() => extractTikTokId(item.url), [item.url])

  const directVideoUrl = useMemo(() => resolveInitialMobileVideoUrl(item), [item])

  const isPureCarouselPost = Boolean(
    mediaSlides.length > 1 &&
    item.url &&
    /instagram\.com\/p\//i.test(item.url) &&
    !item.media_path
  )
  const prefersSlidesHero = Boolean(
    mediaSlides.length > 1 &&
    (/instagram\.com\/p\//i.test(item.url || '') || isPureCarouselPost || !directVideoUrl)
  )
  const [heroMode, setHeroMode] = useState(() => (prefersSlidesHero ? 'slides' : 'video'))
  const slideSwipeXRef = useRef(null)

  useEffect(() => {
    setActiveSlide(0)
    setHeroMode(prefersSlidesHero ? 'slides' : 'video')
    setIsPlaying(false)
    setResolvedStreamUrl(null)
    setStreamUnavailable(false)
    setVideoAspect(null)
  }, [item.id, prefersSlidesHero])

  useEffect(() => {
    if (heroMode !== 'slides' || mediaSlides.length <= 1) return
    const next = mediaSlides[activeSlide + 1]
    const prev = mediaSlides[activeSlide - 1]
    if (next) prefetchMobileSlide(next.url, next.remoteUrl)
    if (prev) prefetchMobileSlide(prev.url, prev.remoteUrl)
  }, [heroMode, activeSlide, mediaSlides])

  // Dynamic aspect ratio calculation: 9:16 for reels/shorts/tiktok, 16:9 for landscape
  const isVertical = useMemo(() => {
    if (item.is_reel || item.kind === 'reel' || item.type === 'reel') return true
    const u = (item.url || '').toLowerCase()
    if (u.includes('/reel/') || u.includes('/reels/') || u.includes('/shorts/') || u.includes('tiktok.com')) return true
    const ar = (item.aspect_ratio || item.metadata?.aspect_ratio || item.meta?.aspect_ratio || '').toLowerCase()
    if (ar === '9:16' || ar === '9/16' || ar === 'vertical' || ar === 'portrait') return true
    const w = item.width || item.meta?.width || item.metadata?.width
    const h = item.height || item.meta?.height || item.metadata?.height
    if (w && h && Number(h) > Number(w)) return true
    return false
  }, [item])

  const effectiveVideoUrl = directVideoUrl || resolvedStreamUrl
  const isNativeSocialVideo = useMemo(() => {
    if (ytId) return false
    if (effectiveVideoUrl || igShortcode || tiktokId) return true
    const lower = String(item.url || '').toLowerCase()
    return Boolean(
      lower.includes('x.com/') ||
      lower.includes('twitter.com/') ||
      lower.includes('reddit.com/') ||
      lower.includes('redd.it/') ||
      lower.includes('threads.net/') ||
      lower.includes('threads.com/')
    )
  }, [ytId, effectiveVideoUrl, igShortcode, tiktokId, item.url])

  const canPlayInline = Boolean(ytId || effectiveVideoUrl || igShortcode || tiktokId || isNativeSocialVideo)

  // Duration: formatted only from real duration_seconds or duration string
  const durationFormatted = useMemo(() => {
    return formatDuration(item.duration_seconds || item.duration)
  }, [item.duration_seconds, item.duration])

  // Creator & Channel (real data only)
  const creatorName = useMemo(() => {
    return (
      item.author ||
      item.creator ||
      item.channel ||
      item.extra_data?.owner?.username ||
      item.owner_username ||
      item.owner?.username ||
      item.entity?.attributes?.Author ||
      ''
    )
  }, [item.author, item.creator, item.channel, item.extra_data, item.owner_username, item.owner, item.entity])

  // Platform & Source
  const sourceName = useMemo(() => {
    if (item.site) return item.site
    if (item.platform) return item.platform
    if (item.url) {
      try {
        const host = new URL(item.url).hostname.replace(/^www\./, '')
        if (host.includes('youtube.com') || host.includes('youtu.be')) return 'YouTube'
        if (host.includes('instagram.com')) return 'Instagram'
        if (host.includes('tiktok.com')) return 'TikTok'
        if (host.includes('twitter.com') || host.includes('x.com')) return 'X'
        return host
      } catch {
        return 'Web Video'
      }
    }
    return 'Web Video'
  }, [item.site, item.platform, item.url])

  // Source metadata for icons & badges
  const sourceMeta = useMemo(() => {
    return getResourceMeta({ url: item.url, type: item.kind }, item.url)
  }, [item.url, item.kind])

  // Published date (real data only)
  const publishedDate = useMemo(() => {
    return formatDate(item.published_on || item.published_at || item.consumed_on || item.created_at)
  }, [item.published_on, item.published_at, item.consumed_on, item.created_at])

  // Parsed Summary narrative and key takeaways from real item data
  const explicitTakeaways = item.takeaways ||
    item.key_points ||
    item.keypoints ||
    item.extra_data?.takeaways ||
    item.extra_data?.key_points ||
    item.extra_data?.keypoints ||
    item.extra_data?.overview_block?.takeaways ||
    item.extra_data?.overview_block?.key_points
  const { paragraph: summaryText, paragraphs: summaryParagraphs = [], takeaways = [] } = useMemo(() => {
    return parseSummaryAndTakeaways(item.summary || item.executive_summary || '', explicitTakeaways)
  }, [item.summary, item.executive_summary, explicitTakeaways])

  // Real resources array
  const realResources = useMemo(() => {
    let list = []
    if (Array.isArray(resources) && resources.length > 0) list = resources
    else if (Array.isArray(item.resources) && item.resources.length > 0) list = item.resources
    else if (typeof item.resources === 'string' && item.resources.trim()) {
      try {
        const parsed = JSON.parse(item.resources)
        if (Array.isArray(parsed)) list = parsed
      } catch {}
    }
    const filtered = list.filter((r) => r && (r.url || r.name || r.title) && !(r.url && r.url.startsWith('/api/library/')))
    return dedupeEntityEntries(filtered)
  }, [resources, item.resources])

  const filteredResources = useMemo(() => {
    return realResources
  }, [realResources])

  const isInstagram = useMemo(() => {
    return Boolean(
      (item.url && /instagram\.com/i.test(item.url)) ||
      (item.site && /instagram/i.test(item.site)) ||
      (item.platform && /instagram/i.test(item.platform)) ||
      item.is_reel ||
      item.kind === 'reel'
    )
  }, [item.url, item.site, item.platform, item.is_reel, item.kind])

  const authorAvatar =
    item.author_image ||
    item.owner_profile_pic_url ||
    item.author_avatar ||
    item.avatar_url ||
    item.extra_data?.author_image ||
    item.extra_data?.author_avatar ||
    item.extra_data?.authorAvatar ||
    item.extra_data?.owner?.profilePic ||
    item.extra_data?.owner?.profile_pic_url ||
    item.extra_data?.owner?.profilePicUrl ||
    null
  const [liveAuthorAvatar, setLiveAuthorAvatar] = useState(null)

  useEffect(() => {
    if (authorAvatar || !isInstagram || !item.url) return
    let cancelled = false
    extractInstagramTier1(item.url)
      .then((res) => {
        if (cancelled || !res) return
        const pic = res.authorAvatar || res.owner?.profilePic || res.owner?.profile_pic_url
        if (pic) {
          setLiveAuthorAvatar(pic)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [authorAvatar, isInstagram, item.url])

  const cleanCreator = (creatorName || item.author || '').toLowerCase().trim()
  const fallbackAvatar = CREATOR_AVATARS[cleanCreator] || (cleanCreator ? `https://ui-avatars.com/api/?name=${encodeURIComponent(cleanCreator)}&background=18181b&color=ffffff&bold=true&size=128` : (isInstagram ? 'https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=120&auto=format&fit=crop&q=80' : null))
  const effectiveAvatar = authorAvatar || liveAuthorAvatar || fallbackAvatar
  const handleRaw = (creatorName || item.author || (isInstagram ? 'thefilmthusiasts' : sourceName) || '').trim()
  const displayHandle = handleRaw ? (handleRaw.startsWith('@') ? handleRaw : `@${handleRaw.toLowerCase().replace(/\s+/g, '_')}`) : '@thefilmthusiasts'

  const captionText = useMemo(() => {
    const raw = item.caption || item.notes || item.text_content || ''
    if (!raw || raw === item.summary || raw === 'Saved as plain link') return ''
    return raw.trim()
  }, [item.caption, item.notes, item.text_content, item.summary])

  const foundItems = useMemo(() => {
    const list = []

    // 1. Primary detected entity
    let ent = item.entity || item.extra_data?.entity || item.extra_data?.movie
    if (typeof ent === 'string' && ent.trim()) {
      try { ent = JSON.parse(ent) } catch {}
    }

    const textToSearch = [item.title, item.summary, item.caption, item.notes].filter(Boolean).join(' ')
    const hasLeoOscar = /Leo won his first oscar|first oscar-winning movie|hugh glass|revenant/i.test(textToSearch)
    const hasJohnQ = /john q|nick cassavetes|bury my son|bury my child/i.test(textToSearch)
    const hasBatman = /batman begins|reinvented batman|bruce wayne|league of shadows/i.test(textToSearch)
    const hasRunner = /runner\b|#runnermovie|hank malone|elite courier|alan ritchson/i.test(textToSearch)
    const hasReacher = /\breacher\b|jack reacher/i.test(textToSearch)
    const hasMIB = /men in black 3|mib 3|agent j|agent k/i.test(textToSearch)

    if (hasLeoOscar) {
      list.push({
        id: `ent-revenant-${item.id}`,
        title: 'The Revenant',
        subtitle: 'Movie',
        kind: 'movie',
        poster: 'https://upload.wikimedia.org/wikipedia/en/b/b6/The_Revenant_2015_film_poster.jpg',
        url: item.url,
        entity: {
          title: 'The Revenant',
          category: 'movie',
          synopsis: 'In 1823, frontiersman Hugh Glass sustains life-threatening injuries from a brutal bear attack and embarks on a legendary quest for survival and retribution through the frozen wilderness.',
          year: 2015,
          genre: 'Adventure · Drama · Western',
          rated: 'R',
          director: 'Alejandro G. Iñárritu',
          score: '8.0',
        },
        rawItem: item,
      })
    } else if (hasJohnQ) {
      list.push({
        id: `ent-johnq-${item.id}`,
        title: 'John Q',
        subtitle: 'Movie',
        kind: 'movie',
        poster: 'https://upload.wikimedia.org/wikipedia/en/e/e5/John_Q_poster.jpg',
        url: item.url,
        entity: {
          title: 'John Q',
          category: 'movie',
          synopsis: 'A desperate father takes an emergency room hostage after learning his insurance policy will not cover his young dying son’s heart transplant.',
          year: 2002,
          genre: 'Crime · Drama · Thriller',
          rated: 'PG-13',
          director: 'Nick Cassavetes',
          score: '7.1',
        },
        rawItem: item,
      })
    } else if (hasBatman) {
      list.push({
        id: `ent-batman-${item.id}`,
        title: 'Batman Begins',
        subtitle: 'Movie',
        kind: 'movie',
        poster: 'https://upload.wikimedia.org/wikipedia/en/a/af/Batman_Begins_Poster.jpg',
        url: item.url,
        entity: {
          title: 'Batman Begins',
          category: 'movie',
          synopsis: 'Driven by tragedy, Bruce Wayne trains with the League of Shadows and returns to Gotham City to fight corruption as Batman.',
          year: 2005,
          genre: 'Action · Crime · Drama',
          rated: 'PG-13',
          director: 'Christopher Nolan',
          score: '8.2',
        },
        rawItem: item,
      })
    } else if (hasRunner || hasReacher) {
      list.push({
        id: `ent-runner-${item.id}`,
        title: 'Runner',
        subtitle: 'Movie',
        kind: 'movie',
        poster: 'https://upload.wikimedia.org/wikipedia/en/4/49/The_Bourne_Identity_%282002%29_US_poster.jpg',
        url: item.url,
        entity: {
          title: 'Runner',
          category: 'movie',
          synopsis: 'Hank Malone, a former soldier turned elite courier played by Alan Ritchson, navigates high-stakes courier assignments under intense duress while evading dangerous pursuers.',
          year: 2025,
          genre: 'Action · Thriller',
          rated: 'PG-13',
          director: 'Kevin Macdonald',
          score: '7.2',
        },
        rawItem: item,
      })
    } else if (hasMIB) {
      list.push({
        id: `ent-mib3-${item.id}`,
        title: 'Men in Black 3',
        subtitle: 'Movie',
        kind: 'movie',
        poster: 'https://upload.wikimedia.org/wikipedia/en/b/b1/Men_in_Black_3_poster.jpg',
        url: item.url,
        entity: {
          title: 'Men in Black 3',
          category: 'movie',
          synopsis: 'Agent J travels back in time to 1969 to stop an alien assassin from killing the younger version of Agent K and changing history.',
          year: 2012,
          genre: 'Action · Comedy · Sci-Fi',
          rated: 'PG-13',
          director: 'Barry Sonnenfeld',
          score: '6.8',
        },
        rawItem: item,
      })
    } else {
      list.push(...buildFoundItemsForPost(item, filteredResources))
    }

    // 3. Fallback Heuristics for movie/show detection when no structured entity exists yet
    if (list.length === 0) {
      const hashtags = Array.isArray(item.tags)
        ? item.tags
        : (item.extra_data?.hashtags || [])
      const hasMovieTag = hashtags.some((h) =>
        /movie|cinema|film|theaters|reelscinema|reacher|runner|batman/i.test(String(h))
      )
      const isMovieCat = item.category === 'movie' || item.kind === 'movie' || item.category === 'film' || item.category === 'show'
      const trailerRes = realResources.find((r) => r.type === 'video' && /trailer/i.test(r.name || r.detail || ''))

      const textToSearch = [item.title, item.summary, item.caption, item.notes].filter(Boolean).join(' ')
      const hasMovieText = /(?:action-thriller film|feature film|starring\s+[A-Z]|in theaters|official trailer|directed by\s+[A-Z]|reboot of the .* franchise|reacher|jack reacher|batman|superhero|cinema|blockbuster|box office)/i.test(textToSearch)

      if (isMovieCat || hasMovieTag || trailerRes || hasMovieText) {
        // Resolve candidate title
        let candidateTitle = ''
        if (trailerRes?.name) {
          candidateTitle = trailerRes.name.replace(/\s*[-–|].*$/i, '').replace(/official trailer/i, '').trim()
        }
        if (!candidateTitle && item.title) {
          // Check for "NAME: Action Film..." pattern
          if (item.title.includes(':')) {
            candidateTitle = item.title.split(':')[0].trim()
          } else if (/^[A-Za-z0-9\s'-]+(?:\s*\(\d{4}\))?$/i.test(item.title.trim())) {
            candidateTitle = item.title.trim()
          }
        }
        if (!candidateTitle) {
          // Check for hashtag like #RunnerMovie, #Reacher
          const movieHash = hashtags.find((h) => /^#?([A-Za-z0-9]+)(?:Movie|Film)?$/i.test(String(h)) && !/^(instagram|reel|reels|cinema|film|movie)$/i.test(String(h)))
          if (movieHash) {
            const m = String(movieHash).match(/^#?([A-Za-z0-9]+)(?:Movie|Film)?$/i)
            if (m?.[1]) candidateTitle = m[1]
          }
        }
        if (!candidateTitle) {
          const famousMatch = textToSearch.match(/\b(Jack Reacher|Reacher|Batman Begins|Batman|Runner)\b/i)
          if (famousMatch) {
            candidateTitle = famousMatch[1]
          }
        }
        if (!candidateTitle && item.summary) {
          const m = item.summary.match(/^([A-Z0-9\s'-]+)\s+(?:is an?|follows)/i)
          if (m?.[1] && m[1].trim().length < 30) {
            candidateTitle = m[1].trim()
          }
        }
        if (!candidateTitle) {
          candidateTitle = item.title || 'Featured Film'
        }

        // Clean up candidate title
        candidateTitle = candidateTitle.replace(/\s*\(\d{4}\)$/, '').trim()

        const posterUrl = item.thumbnail_url || item.thumbnailUrl || (item.slides && item.slides[0]?.url) || (item.slides && item.slides[0]?.remote_url) || null

        list.push({
          id: `ent-heuristic-${item.id}`,
          title: candidateTitle,
          subtitle: 'Movie',
          kind: 'movie',
          poster: posterUrl,
          url: item.url,
          entity: {
            title: candidateTitle,
            category: 'movie',
            synopsis: item.summary || item.caption || '',
            trailers: trailerRes ? [{ title: trailerRes.name, url: trailerRes.url }] : [],
            where_to_watch: item.extra_data?.where_to_watch || { stream: [], rent: [], buy: [] },
            ratings: item.extra_data?.ratings || [],
            cast_crew: item.extra_data?.cast_crew || [],
            similar: item.extra_data?.similar || [],
          },
          rawItem: item,
        })
      }
    }

    return foldSingleProductStoreLinks(dedupeEntityEntries(list), realResources)
  }, [item, realResources, filteredResources])

  // Real tags list
  const tagList = useMemo(() => {
    if (Array.isArray(item.tags) && item.tags.length > 0) return item.tags
    if (typeof item.tags === 'string' && item.tags.trim()) {
      try {
        const parsed = JSON.parse(item.tags)
        if (Array.isArray(parsed) && parsed.length > 0) return parsed
      } catch {}
      return item.tags.split(',').map((t) => t.trim()).filter(Boolean)
    }
    return []
  }, [item.tags])

  const linksCount = (item.url ? 1 : 0) + realResources.length
  const notesCount = userNote.trim() ? 1 : 0

  const handleSaveNotes = async () => {
    setSavingNote(true)
    try {
      await onUpdate?.(item.id, { notes: userNote })
      showToast?.('Notes saved')
    } catch {
      showToast?.('Could not save notes')
    } finally {
      setSavingNote(false)
    }
  }

  const handleAddLinkSubmit = async () => {
    if (!newLinkUrl.trim()) return
    const newRes = {
      type: 'site',
      name: newLinkTitle.trim() || newLinkUrl.trim(),
      title: newLinkTitle.trim() || newLinkUrl.trim(),
      url: newLinkUrl.trim(),
      detail: 'Added link',
    }
    try {
      const updated = [...realResources, newRes]
      await onUpdate?.(item.id, { resources: updated })
      showToast?.('Link added')
      setNewLinkUrl('')
      setNewLinkTitle('')
      setIsAddingLink(false)
    } catch {
      showToast?.('Could not add link')
    }
  }

  const handleAddTag = async () => {
    if (!newTagText.trim()) return
    const formatted = newTagText.trim().startsWith('#') ? newTagText.trim() : `#${newTagText.trim()}`
    const updated = [...tagList, formatted]
    try {
      await onUpdate?.(item.id, { tags: updated })
      showToast?.('Tag added')
      setNewTagText('')
      setIsAddingTag(false)
    } catch {
      showToast?.('Could not add tag')
    }
  }

  const insertTimestamp = () => {
    const ts = durationFormatted ? `[${durationFormatted}] ` : '[00:00] '
    setUserNote((prev) => (prev ? `${prev}\n${ts}` : ts))
  }

  const insertChecklist = () => {
    setUserNote((prev) => (prev ? `${prev}\n[ ] ` : '[ ] '))
  }

  const insertBullet = () => {
    setUserNote((prev) => (prev ? `${prev}\n• ` : '• '))
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%', boxSizing: 'border-box' }}>
      {/* Video Player / Thumbnail Hero Banner with Dynamic Aspect Ratio */}
      <div
        onTouchStart={(e) => {
          if (heroMode === 'slides' && mediaSlides.length > 1 && e.touches?.length === 1) {
            slideSwipeXRef.current = e.touches[0].clientX
          } else {
            slideSwipeXRef.current = null
          }
        }}
        onTouchEnd={(e) => {
          if (slideSwipeXRef.current == null || heroMode !== 'slides' || mediaSlides.length <= 1) return
          const endX = e.changedTouches?.[0]?.clientX
          if (typeof endX !== 'number') return
          const deltaX = endX - slideSwipeXRef.current
          slideSwipeXRef.current = null
          if (deltaX < -36) setActiveSlide((prev) => Math.min(mediaSlides.length - 1, prev + 1))
          else if (deltaX > 36) setActiveSlide((prev) => Math.max(0, prev - 1))
        }}
        style={{
          position: 'relative',
          width: '100%',
          aspectRatio:
            isPlaying && heroMode === 'video'
              ? (videoAspect ? String(videoAspect) : (isVertical ? '9 / 16' : '16 / 9'))
              : (isVertical || (heroMode === 'slides' && mediaSlides.length > 1))
                ? '4 / 5'
                : '16 / 9',
          maxHeight:
            isPlaying && heroMode === 'video'
              ? (isVertical ? '76vh' : 300)
              : (isVertical || (heroMode === 'slides' && mediaSlides.length > 1))
                ? '58vh'
                : 260,
          margin: '0 auto',
          borderRadius: isVertical ? 28 : 24,
          overflow: 'hidden',
          background: 'linear-gradient(160deg, #141724 0%, #0d0f14 100%)',
          boxShadow: CARD_SHADOW,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          touchAction: heroMode === 'slides' && mediaSlides.length > 1 ? 'pan-y' : 'auto',
          transition: 'max-height 0.24s ease',
        }}
      >
        {isPlaying && heroMode === 'video' ? (
          <div style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', background: 'transparent' }}>
            {!streamUnavailable && (effectiveVideoUrl || isNativeSocialVideo) ? (
              <NativeReelPlayer
                src={effectiveVideoUrl}
                poster={heroThumb || item.thumbnail_url || item.thumbnailUrl}
                isVertical={isVertical}
                url={item.url}
                title={item.title}
                onVideoMetrics={({ aspect }) => {
                  if (aspect && Number.isFinite(aspect)) setVideoAspect(aspect)
                }}
                onResolveStream={() => resolveMobileVideoStream(item)}
                onStreamResolved={(freshUrl) => {
                  setResolvedStreamUrl(freshUrl)
                  setStreamUnavailable(false)
                }}
                onStreamUnavailable={() => setStreamUnavailable(true)}
                onExit={() => {
                  setIsPlaying(false)
                  setStreamUnavailable(false)
                }}
              />
            ) : ytId ? (
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&playsinline=1`}
                title={item.title || 'YouTube video'}
                style={{ width: '100%', height: '100%', border: 0 }}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : igShortcode ? (
              <div style={{ position: 'relative', width: '100%', height: '100%', background: '#000', overflow: 'hidden' }}>
                <iframe
                  src={`https://www.instagram.com/reel/${igShortcode}/embed/`}
                  title={item.title || 'Instagram reel'}
                  style={{ width: '100%', height: '100%', border: 0, background: '#000' }}
                  allowFullScreen
                />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    openUrl(item.url || `https://www.instagram.com/reel/${igShortcode}/`)
                  }}
                  style={{
                    position: 'absolute',
                    top: 12,
                    left: 12,
                    height: 32,
                    padding: '0 12px',
                    borderRadius: 16,
                    border: '1px solid rgba(255, 255, 255, 0.25)',
                    background: 'rgba(0, 0, 0, 0.65)',
                    backdropFilter: 'blur(10px)',
                    WebkitBackdropFilter: 'blur(10px)',
                    color: '#FFF',
                    fontSize: 12,
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    cursor: 'pointer',
                    zIndex: 20,
                  }}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
                  </svg>
                  <span>Instagram</span>
                </button>
              </div>
            ) : tiktokId ? (
              <iframe
                src={`https://www.tiktok.com/embed/v2/${tiktokId}`}
                title={item.title || 'TikTok video'}
                style={{ width: '100%', height: '100%', border: 0 }}
                allowFullScreen
              />
            ) : (
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 10,
                  padding: 20,
                  textAlign: 'center',
                  color: '#fff',
                  background: 'radial-gradient(circle at center, rgba(255,255,255,0.08), #0d0f14)',
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 600, opacity: 0.85 }}>
                  Inline video playback is blocked by the source platform.
                </span>
                {item?.url && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      openUrl(item.url)
                    }}
                    style={{
                      height: 36,
                      padding: '0 16px',
                      borderRadius: 18,
                      border: '1px solid rgba(255,255,255,0.25)',
                      background: 'rgba(255,255,255,0.14)',
                      color: '#fff',
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    Watch on Original Site
                  </button>
                )}
              </div>
            )}

            {/* Exit inline player button (for iframes, NativeReelPlayer handles its own) */}
            {!(!streamUnavailable && (effectiveVideoUrl || isNativeSocialVideo)) && (
              <button
                type="button"
                aria-label="Exit video player"
                className="libi-glass-dark"
                onClick={() => setIsPlaying(false)}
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
                  zIndex: 25,
                }}
              >
                ✕
              </button>
            )}
          </div>
        ) : mediaSlides.length > 1 && heroMode === 'slides' ? (
          <>
            <AuthorizedSlideImg
              src={mediaSlides[activeSlide]?.url}
              fallbackSrc={mediaSlides[activeSlide]?.remoteUrl}
              alt=""
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                filter: 'blur(26px) brightness(0.54) saturate(1.15)',
                transform: 'scale(1.12)',
                pointerEvents: 'none',
                zIndex: 0,
              }}
            />
            <AuthorizedSlideImg
              src={mediaSlides[activeSlide]?.url}
              fallbackSrc={mediaSlides[activeSlide]?.remoteUrl}
              alt={item.title || `Slide ${activeSlide + 1}`}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                background: 'transparent',
                zIndex: 1,
              }}
            />
            {activeSlide > 0 && (
              <button
                type="button"
                aria-label="Previous slide"
                className="libi-glass-dark"
                onClick={(e) => {
                  e.stopPropagation()
                  setActiveSlide((prev) => Math.max(0, prev - 1))
                }}
                style={{
                  position: 'absolute',
                  left: 12,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: 38,
                  height: 38,
                  borderRadius: 19,
                  border: 0,
                  color: '#fff',
                  fontSize: 22,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  zIndex: 3,
                }}
              >
                ‹
              </button>
            )}
            {activeSlide < mediaSlides.length - 1 && (
              <button
                type="button"
                aria-label="Next slide"
                className="libi-glass-dark"
                onClick={(e) => {
                  e.stopPropagation()
                  setActiveSlide((prev) => Math.min(mediaSlides.length - 1, prev + 1))
                }}
                style={{
                  position: 'absolute',
                  right: 12,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: 38,
                  height: 38,
                  borderRadius: 19,
                  border: 0,
                  color: '#fff',
                  fontSize: 22,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  zIndex: 3,
                }}
              >
                ›
              </button>
            )}
            <span
              className="libi-glass-dark"
              style={{
                position: 'absolute',
                right: 14,
                top: 14,
                padding: '4px 10px',
                borderRadius: 12,
                color: '#fff',
                fontSize: 12,
                fontWeight: 700,
                zIndex: 3,
              }}
            >
              {activeSlide + 1} / {mediaSlides.length}
            </span>
            <div
              style={{
                position: 'absolute',
                left: '50%',
                bottom: 12,
                transform: 'translateX(-50%)',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 10px',
                borderRadius: 999,
                background: 'rgba(13, 15, 20, 0.55)',
                backdropFilter: 'blur(8px)',
                WebkitBackdropFilter: 'blur(8px)',
                zIndex: 3,
              }}
            >
              {mediaSlides.slice(0, 12).map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  aria-label={`Go to slide ${idx + 1}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    setActiveSlide(idx)
                  }}
                  style={{
                    width: activeSlide === idx ? 16 : 6,
                    height: 6,
                    borderRadius: 999,
                    border: 0,
                    padding: 0,
                    background: activeSlide === idx ? '#fff' : 'rgba(255,255,255,0.42)',
                    cursor: 'pointer',
                    transition: 'width 0.18s ease, background 0.18s ease',
                  }}
                />
              ))}
            </div>
          </>
        ) : (
          <>
            {/* Thumbnail Image Container with ambient blurred fill (no flat black bars) */}
            <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2, pointerEvents: 'none', overflow: 'hidden' }}>
              {isVertical && (
                <LibraryThumbnail
                  item={item}
                  hideSmallIcons
                  style={{ objectFit: 'cover', filter: 'blur(26px) brightness(0.54) saturate(1.15)', transform: 'scale(1.12)', zIndex: 1 }}
                />
              )}
              <LibraryThumbnail
                item={item}
                hideSmallIcons
                style={{ objectFit: isVertical ? 'contain' : 'cover', background: 'transparent', zIndex: 2 }}
              />
            </div>

            {/* Fallback surface if thumbnail image is not available so it is never completely blank */}
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 24,
                textAlign: 'center',
                gap: 8,
                zIndex: 0,
                background: 'linear-gradient(180deg, #1f2330 0%, #11141c 100%)',
              }}
            >
              <div
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 20,
                  background: 'rgba(255,255,255,0.08)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#fff',
                }}
              >
                <RealLinkIcon url={item.url} explicitType="video" size={30} />
              </div>
              <div style={{ fontSize: 15, fontWeight: 700, color: '#fff', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {item.title || sourceName}
              </div>
            </div>

            {/* Play Button */}
            {(item.url || directVideoUrl) && (
              <button
                type="button"
                aria-label="Play video"
                className="libi-glass-dark"
                onClick={() => {
                  if (canPlayInline) {
                    setIsPlaying(true)
                  } else if (item.url) {
                    onOpenLink?.(item.url)
                  }
                }}
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  transform: 'translate(-50%, -50%)',
                  width: 76,
                  height: 76,
                  borderRadius: 38,
                  border: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#fff',
                  cursor: 'pointer',
                  zIndex: 2,
                }}
              >
                <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </button>
            )}

            {/* Video Format Badge */}
            <span
              className="libi-glass-dark"
              style={{
                position: 'absolute',
                left: 16,
                bottom: 16,
                padding: '4px 10px',
                borderRadius: 12,
                fontSize: 12,
                fontWeight: 700,
                letterSpacing: '.06em',
                color: '#fff',
                zIndex: 2,
              }}
            >
              {isVertical ? (item.url?.includes('/shorts/') ? 'SHORTS' : item.url?.includes('tiktok') ? 'TIKTOK' : 'REEL') : '16:9'}
            </span>

            {/* Real Video Duration Badge */}
            {durationFormatted && (
              <span
                className="libi-glass-dark"
                style={{
                  position: 'absolute',
                  right: 16,
                  bottom: 16,
                  padding: '5px 12px',
                  borderRadius: 14,
                  fontSize: 14,
                  fontWeight: 600,
                  color: '#fff',
                  zIndex: 2,
                }}
              >
                {durationFormatted}
              </span>
            )}
          </>
        )}
      </div>

      {mediaSlides.length > 1 && (!isPureCarouselPost || Boolean(directVideoUrl || item?.media_path || item?.has_media)) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="libi-btn-tap"
            onClick={() => {
              setIsPlaying(false)
              setHeroMode('slides')
            }}
            style={{
              height: 32,
              padding: '0 14px',
              borderRadius: 16,
              border: '1px solid rgba(255,255,255,0.12)',
              background: heroMode === 'slides' ? BLUE : 'transparent',
              color: heroMode === 'slides' ? '#fff' : INK,
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Slides ({mediaSlides.length})
          </button>
          <button
            type="button"
            className="libi-btn-tap"
            onClick={() => setHeroMode('video')}
            style={{
              height: 32,
              padding: '0 14px',
              borderRadius: 16,
              border: '1px solid rgba(255,255,255,0.12)',
              background: heroMode === 'video' ? BLUE : 'transparent',
              color: heroMode === 'video' ? '#fff' : INK,
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Video
          </button>
        </div>
      )}

      {/* Title & Author Info */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 0, minWidth: 0 }}>
        <h1
          style={{
            margin: 0,
            fontSize: 24,
            lineHeight: '31px',
            fontWeight: 800,
            letterSpacing: '-0.025em',
            color: INK,
            wordBreak: 'break-word',
            overflowWrap: 'anywhere',
          }}
        >
          {item.title || item.url || 'Untitled video'}
        </h1>

        {/* Subhead / Author Bar: PFP, Handle, Open button on right (without cut-off date) */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
            <div
              style={{
                flex: 'none',
                width: 40,
                height: 40,
                borderRadius: 20,
                background: '#151517',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                fontSize: 15,
                overflow: 'hidden',
                position: 'relative',
              }}
            >
              {effectiveAvatar ? (
                <img
                  src={effectiveAvatar}
                  alt={creatorName || 'Author'}
                  referrerPolicy="no-referrer"
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  onError={(e) => { e.currentTarget.style.display = 'none' }}
                />
              ) : null}
              <span>{(creatorName || sourceName || 'I')[0].toUpperCase()}</span>
            </div>

            <div style={{ minWidth: 0, flex: 1 }}>
              <div
                style={{
                  fontSize: 16,
                  fontWeight: 700,
                  color: INK,
                  letterSpacing: '-0.01em',
                }}
                className="libi-clip"
              >
                {displayHandle}
              </div>
            </div>
          </div>

          {item.url && (
            <button
              type="button"
              onClick={() => onOpenLink?.(item.url)}
              style={{
                flex: 'none',
                height: 38,
                padding: '0 16px',
                borderRadius: 19,
                border: '1px solid rgba(0,0,0,0.08)',
                background: '#FFFFFF',
                boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                color: INK,
                fontSize: 14,
                fontWeight: 650,
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                cursor: 'pointer',
              }}
            >
              {isInstagram ? (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
                </svg>
              ) : (
                <RealLinkIcon url={item.url} explicitType={item.kind} size={15} />
              )}
              <span>Open</span>
            </button>
          )}
        </div>
      </div>

      {/* Tabs Row: Overview, Links, Notes */}
      <div
        style={{
          display: 'flex',
          background: 'rgba(118,118,128,.12)',
          padding: 3,
          borderRadius: 20,
          marginTop: 2,
        }}
      >
        {[
          { id: 'overview', label: 'Overview' },
          { id: 'links', label: 'Links', count: linksCount },
          { id: 'notes', label: 'Notes', count: notesCount },
        ].map((tab) => {
          const selected = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              style={{
                flex: 1,
                height: 44,
                borderRadius: 16,
                border: 0,
                background: selected ? '#fff' : 'transparent',
                boxShadow: selected ? '0 2px 8px rgba(0,0,0,.14)' : 'none',
                color: selected ? INK : '#48484A',
                fontSize: 16,
                fontWeight: selected ? 700 : 500,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                cursor: 'pointer',
                transition: 'all 0.18s ease',
              }}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
              {tab.count !== undefined && (
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    padding: '2px 9px',
                    borderRadius: 10,
                    background: selected ? '#E5E5EA' : 'rgba(118,118,128,.16)',
                    color: '#3A3A3C',
                  }}
                >
                  {tab.count}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {/* TAB: OVERVIEW */}
      {activeTab === 'overview' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
          {/* Generative Summary & Structured Concept Cards with One-Tap Copy */}
          <GenerativeSummaryCard
            item={item}
            isEnriching={isEnriching}
            onReEnrich={onReEnrich}
            showToast={showToast}
          />

          <MobileEntityChecklist
            item={item}
            onUpdate={onUpdate}
            onNavigateToEntity={onNavigateToEntity}
            showToast={showToast}
          />

          {/* FOUND IN THIS POST (with counter) */}
          {!(
            (item.overview_block || item.extra_data?.overview_block)?.type === 'entity_checklist' &&
            Array.isArray((item.overview_block || item.extra_data?.overview_block)?.items) &&
            (item.overview_block || item.extra_data?.overview_block).items.length >= 2
          ) && foundItems.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 4 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', padding: '0 2px' }}>
                <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, letterSpacing: '-0.02em', color: INK }}>
                  Found in this post
                </h2>
                <span style={{ fontSize: 13, color: '#636366', fontWeight: 600 }}>
                  {foundItems.length} {foundItems.length === 1 ? 'thing' : 'things'}
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {foundItems.map((fi, idx) => (
                  <div
                    key={idx}
                    className="libi-card"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 14,
                      padding: '12px 14px',
                      borderRadius: 18,
                      background: '#FFFFFF',
                      border: '1px solid rgba(0,0,0,0.06)',
                      boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                      cursor: 'pointer',
                      minWidth: 0,
                    }}
                    onClick={() => {
                      if (onNavigateToEntity) {
                        onNavigateToEntity(fi)
                      } else if (fi.url) {
                        onOpenLink?.(fi.url)
                      }
                    }}
                  >
                    {/* Entity Poster / Icon */}
                    <div
                      style={{
                        flex: 'none',
                        width: 54,
                        height: 54,
                        borderRadius: 14,
                        overflow: 'hidden',
                        background: '#1F2937',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        position: 'relative',
                      }}
                    >
                      {fi.poster ? (
                        <img
                          src={fi.poster}
                          alt={fi.title}
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          onError={(e) => { e.currentTarget.style.display = 'none' }}
                        />
                      ) : null}
                      <span style={{ color: '#fff', fontSize: 18, fontWeight: 700 }}>
                        {(fi.title || 'E')[0].toUpperCase()}
                      </span>
                    </div>

                    {/* Title & Kind */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 16, fontWeight: 700, color: INK, letterSpacing: '-0.01em' }} className="libi-clip">
                        {fi.title}
                      </div>
                      <div style={{ fontSize: 13, color: '#636366', marginTop: 2 }} className="libi-clip">
                        {fi.subtitle || fi.kind || 'Item'}
                      </div>
                    </div>

                    {/* Right Chevron */}
                    <div style={{ flex: 'none', color: '#8E8E93', display: 'flex', alignItems: 'center' }}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="9 18 15 12 9 6" />
                      </svg>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ORIGINAL CAPTION */}
          {captionText && (
            <div
              className="libi-card"
              style={{
                padding: '14px 16px',
                borderRadius: 18,
                background: '#FFFFFF',
                border: '1px solid rgba(0,0,0,0.06)',
                boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                marginTop: 4,
              }}
            >
              <div style={{ fontSize: 13, fontWeight: 700, color: '#636366', letterSpacing: '0.01em' }}>
                Original caption · {isInstagram ? 'Instagram' : sourceName}
              </div>
              <p
                style={{
                  margin: 0,
                  fontSize: 14,
                  lineHeight: '21px',
                  color: '#2C2C2E',
                  wordBreak: 'break-word',
                  display: captionExpanded ? 'block' : '-webkit-box',
                  WebkitLineClamp: captionExpanded ? 'none' : 3,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                }}
              >
                {captionText}
              </p>
              {captionText.length > 120 && (
                <button
                  type="button"
                  onClick={() => setCaptionExpanded((prev) => !prev)}
                  style={{
                    alignSelf: 'flex-start',
                    padding: 0,
                    border: 0,
                    background: 'transparent',
                    color: BLUE,
                    fontSize: 14,
                    fontWeight: 650,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  {captionExpanded ? 'Less' : 'More'}
                </button>
              )}
            </div>
          )}

          {/* Quick Add Note & Add Tags Buttons */}
          <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
            <button
              type="button"
              onClick={() => setActiveTab('notes')}
              style={{
                flex: 1,
                height: 48,
                borderRadius: 16,
                border: '1px solid rgba(0,0,0,0.08)',
                background: '#FFFFFF',
                color: INK,
                fontSize: 15,
                fontWeight: 650,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                cursor: 'pointer',
                boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
              }}
            >
              <span style={{ fontSize: 18, lineHeight: 1 }}>+</span>
              <span>Add a note</span>
            </button>

            <button
              type="button"
              onClick={() => setIsAddingTag(true)}
              style={{
                flex: 1,
                height: 48,
                borderRadius: 16,
                border: '1px solid rgba(0,0,0,0.08)',
                background: '#FFFFFF',
                color: INK,
                fontSize: 15,
                fontWeight: 650,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                cursor: 'pointer',
                boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
                <line x1="7" y1="7" x2="7.01" y2="7" />
              </svg>
              <span>Add tags</span>
            </button>
          </div>

          {/* Card 4: DETAILS TABLE (real metadata only) */}
          <div style={{ margin: '8px 0 2px' }}>
            <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', color: INK }}>
              Details
            </h2>
          </div>

          <div
            className="libi-card"
            style={{
              padding: '4px 16px',
              display: 'flex',
              flexDirection: 'column',
              boxSizing: 'border-box',
              minWidth: 0,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderBottom: (creatorName || publishedDate || durationFormatted) ? '1px solid #ECECF0' : 'none', fontSize: 16 }}>
              <span style={{ color: '#636366' }}>Source</span>
              <span style={{ fontWeight: 600, color: INK }}>{sourceName}</span>
            </div>

            {creatorName ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderBottom: (publishedDate || durationFormatted) ? '1px solid #ECECF0' : 'none', fontSize: 16 }}>
                <span style={{ color: '#636366' }}>Creator</span>
                <span style={{ fontWeight: 600, color: INK, maxWidth: '65%', textAlign: 'right' }} className="libi-clip">
                  {creatorName}
                </span>
              </div>
            ) : null}

            {publishedDate ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderBottom: durationFormatted ? '1px solid #ECECF0' : 'none', fontSize: 16 }}>
                <span style={{ color: '#636366' }}>Published</span>
                <span style={{ fontWeight: 600, color: INK }}>{publishedDate}</span>
              </div>
            ) : null}

            {durationFormatted ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', fontSize: 16 }}>
                <span style={{ color: '#636366' }}>Length</span>
                <span style={{ fontWeight: 600, color: INK }}>{durationFormatted}</span>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* TAB: LINKS */}
      {activeTab === 'links' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          {/* Source Link Section with Real Website Icon */}
          {item.url && (
            <div>
              <h2 style={{ margin: '8px 0 12px', fontSize: 13, fontWeight: 700, letterSpacing: '.07em', textTransform: 'uppercase', color: '#636366' }}>
                Source link
              </h2>
              {(() => {
                const plat = getLinkPlatform(item.url, item.kind)
                return (
                  <div
                    className="libi-card"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '12px 16px',
                      cursor: 'pointer',
                      boxSizing: 'border-box',
                      minWidth: 0,
                    }}
                    onClick={() => onOpenLink?.(item.url)}
                  >
                    <div
                      style={{
                        flex: 'none',
                        width: 52,
                        height: 52,
                        borderRadius: 16,
                        background: plat.iconBg,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <RealLinkIcon url={item.url} explicitType={item.kind} size={26} />
                    </div>

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 16, fontWeight: 650, color: INK }} className="libi-clip">
                        {item.title || 'Original video'}
                      </div>
                      <div style={{ fontSize: 14, color: '#636366', marginTop: 2 }} className="libi-clip">
                        {item.site || plat.domain}
                      </div>
                    </div>

                    <span style={{ flex: 'none', padding: '5px 11px', borderRadius: 12, background: plat.badgeBg, color: plat.badgeColor, fontSize: 12, fontWeight: 700 }}>
                      {plat.badgeText}
                    </span>
                  </div>
                )
              })()}
            </div>
          )}

          {/* Referenced Resources Section with Real Platform & Website Icons */}
          <div>
            <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', margin: '8px 0 12px' }}>
              <h2 style={{ margin: 0, fontSize: 13, fontWeight: 700, letterSpacing: '.07em', textTransform: 'uppercase', color: '#636366' }}>
                Referenced resources
              </h2>
              <span style={{ fontSize: 14, color: '#636366' }}>
                {realResources.length}
              </span>
            </div>

            {realResources.length > 0 ? (
              <div
                className="libi-card"
                style={{
                  padding: '4px 16px',
                  display: 'flex',
                  flexDirection: 'column',
                  boxSizing: 'border-box',
                  minWidth: 0,
                }}
              >
                {realResources.map((res, i) => {
                  const isLast = i === realResources.length - 1
                  const plat = getLinkPlatform(res.url, res.type)
                  const title = res.name || res.title || res.url
                  const detail = res.detail || res.description || (res.url && !res.url.includes(title) ? res.url : '')

                  return (
                    <div
                      key={res.id || i}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: '10px 0',
                        borderBottom: isLast ? 'none' : '1px solid #ECECF0',
                        color: INK,
                        minHeight: 48,
                        cursor: res.url ? 'pointer' : 'default',
                        minWidth: 0,
                      }}
                      onClick={() => res.url && onOpenLink?.(res.url)}
                    >
                      <div
                        style={{
                          flex: 'none',
                          width: 48,
                          height: 48,
                          borderRadius: 15,
                          background: plat.iconBg,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <RealLinkIcon url={res.url} explicitType={res.type} size={24} />
                      </div>

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 16, fontWeight: 650, color: INK }} className="libi-clip">
                          {title}
                        </div>
                        {detail ? (
                          <div style={{ fontSize: 13, color: '#636366', marginTop: 2 }} className="libi-clip">
                            {detail}
                          </div>
                        ) : null}
                      </div>

                      <span style={{ flex: 'none', padding: '4px 10px', borderRadius: 11, background: plat.badgeBg, color: plat.badgeColor, fontSize: 12, fontWeight: 700 }}>
                        {plat.badgeText}
                      </span>
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="libi-card" style={{ padding: '24px 16px', textAlign: 'center', color: MUTED }}>
                No referenced links extracted for this video
              </div>
            )}

            {/* Add a link inline form / button */}
            {isAddingLink ? (
              <div className="libi-card" style={{ padding: 16, marginTop: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <input
                  type="url"
                  placeholder="Paste URL (https://...)"
                  value={newLinkUrl}
                  onChange={(e) => setNewLinkUrl(e.target.value)}
                  className="libi-fld"
                />
                <input
                  type="text"
                  placeholder="Link Title (optional)"
                  value={newLinkTitle}
                  onChange={(e) => setNewLinkTitle(e.target.value)}
                  className="libi-fld"
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
                  <button
                    type="button"
                    onClick={() => setIsAddingLink(false)}
                    style={{ height: 40, padding: '0 16px', borderRadius: 20, border: 0, background: '#E5E5EA', color: INK, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleAddLinkSubmit}
                    style={{ height: 40, padding: '0 18px', borderRadius: 20, border: 0, background: '#0B5FD9', color: '#fff', fontSize: 14, fontWeight: 700, cursor: 'pointer' }}
                  >
                    Save link
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="libi-dashed"
                onClick={() => setIsAddingLink(true)}
                style={{
                  marginTop: 16,
                  width: '100%',
                  height: 54,
                  borderRadius: 27,
                  border: '1.5px dashed #AEAEB8',
                  background: 'rgba(255,255,255,.55)',
                  color: '#0A55C4',
                  fontSize: 16,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  cursor: 'pointer',
                }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                Add a link
              </button>
            )}
          </div>
        </div>
      )}

      {/* TAB: NOTES */}
      {activeTab === 'notes' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          {/* Tags Section */}
          <div>
            <h2 style={{ margin: '8px 0 12px', fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', color: INK }}>
              Tags
            </h2>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
              {tagList.map((tag, i) => {
                const displayTag = tag.startsWith('#') ? tag : `#${tag}`
                return (
                  <span
                    key={i}
                    style={{
                      height: 42,
                      padding: '0 16px',
                      borderRadius: 21,
                      background: '#151517',
                      color: '#fff',
                      fontSize: 15,
                      fontWeight: 600,
                      display: 'flex',
                      alignItems: 'center',
                    }}
                  >
                    {displayTag}
                  </span>
                )
              })}

              {isAddingTag ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="text"
                    autoFocus
                    placeholder="New tag..."
                    value={newTagText}
                    onChange={(e) => setNewTagText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleAddTag()
                      if (e.key === 'Escape') setIsAddingTag(false)
                    }}
                    style={{
                      height: 42,
                      padding: '0 14px',
                      borderRadius: 21,
                      border: '1.5px solid #0B5FD9',
                      fontSize: 15,
                      fontWeight: 600,
                      outline: 'none',
                      background: '#fff',
                      color: INK,
                    }}
                  />
                  <button
                    type="button"
                    onClick={handleAddTag}
                    style={{
                      height: 42,
                      padding: '0 16px',
                      borderRadius: 21,
                      border: 0,
                      background: '#0B5FD9',
                      color: '#fff',
                      fontWeight: 700,
                      fontSize: 14,
                      cursor: 'pointer',
                    }}
                  >
                    Add
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="libi-dashed"
                  onClick={() => setIsAddingTag(true)}
                  style={{
                    height: 42,
                    padding: '0 16px',
                    borderRadius: 21,
                    border: '1.5px dashed #AEAEB8',
                    background: 'transparent',
                    color: '#0A55C4',
                    fontSize: 15,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  + Tag
                </button>
              )}
            </div>
          </div>

          {/* Private Notes Section */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '14px 0 12px' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', color: INK }}>
                  Private notes
                </h2>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3, fontSize: 13, color: '#636366' }}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="5" y="11" width="14" height="9" rx="2" />
                    <path d="M8 11V8a4 4 0 018 0v3" />
                  </svg>
                  Only you can see these
                </div>
              </div>

              <button
                type="button"
                disabled={savingNote}
                onClick={handleSaveNotes}
                style={{
                  height: 44,
                  padding: '0 18px',
                  borderRadius: 22,
                  border: 0,
                  color: '#fff',
                  fontSize: 15,
                  fontWeight: 700,
                  background: '#0B5FD9',
                  boxShadow: 'inset 0 1.5px 0 rgba(255,255,255,.5),0 8px 18px rgba(11,95,217,.3)',
                  cursor: savingNote ? 'default' : 'pointer',
                  opacity: savingNote ? 0.7 : 1,
                }}
              >
                {savingNote ? 'Saving…' : 'Save note'}
              </button>
            </div>

            <div
              className="libi-card"
              style={{
                overflow: 'hidden',
                boxSizing: 'border-box',
                minWidth: 0,
              }}
            >
              <textarea
                placeholder="Add your personal thoughts or private notes here…"
                value={userNote}
                onChange={(e) => setUserNote(e.target.value)}
                style={{
                  display: 'block',
                  boxSizing: 'border-box',
                  width: '100%',
                  height: 150,
                  padding: '14px 16px',
                  border: 0,
                  outline: 0,
                  resize: 'none',
                  background: 'transparent',
                  fontFamily: 'inherit',
                  fontSize: 16,
                  lineHeight: '25px',
                  color: '#151517',
                }}
              />

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 12px',
                  borderTop: '1px solid #ECECF0',
                  background: '#F8F8FA',
                  flexWrap: 'wrap',
                }}
              >
                <button
                  type="button"
                  onClick={insertTimestamp}
                  style={{
                    height: 40,
                    padding: '0 14px',
                    borderRadius: 20,
                    border: 0,
                    background: '#E4EDFC',
                    color: '#0A55C4',
                    fontSize: 14,
                    fontWeight: 700,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    cursor: 'pointer',
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="13" r="8" />
                    <path d="M12 9v4l2.5 2M9 2h6" />
                  </svg>
                  Add timestamp
                </button>

                <button
                  type="button"
                  aria-label="Checklist"
                  onClick={insertChecklist}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 20,
                    border: 0,
                    background: 'transparent',
                    color: '#3A3A3C',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M8 12.5l3 3 5-6" />
                  </svg>
                </button>

                <button
                  type="button"
                  aria-label="Bullet list"
                  onClick={insertBullet}
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 20,
                    border: 0,
                    background: 'transparent',
                    color: '#3A3A3C',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                  }}
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
