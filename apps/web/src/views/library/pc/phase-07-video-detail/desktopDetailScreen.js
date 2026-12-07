import { getLibraryDetailScreen } from '../../../../mobile/views/libraryPresentation.js'

const SYNTHETIC_KINDS = new Set([
  'movie',
  'book',
  'game',
  'product',
  'place',
  'recipe',
  'podcast',
  'video',
  'article',
  'note',
])

function safeParseObject(val) {
  if (!val) return {}
  if (typeof val === 'object') return val
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val)
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
      return {}
    }
  }
  return {}
}

export function getDesktopDetailScreen(item, resources) {
  let resList = resources
  if (!Array.isArray(resList)) {
    try { resList = JSON.parse(resList || '[]') } catch { resList = [] }
  }

  const kind = String(item?.kind || '').toLowerCase()
  const category = String(item?.category || '').toLowerCase()

  // 1. Synthetic sub-items clicked from a roundup checklist always open their own entity screen
  if (item?.synthetic) {
    if (kind === 'film' || kind === 'show' || kind === 'series') return 'movie'
    if (kind === 'novel') return 'book'
    if (kind === 'restaurant' || kind === 'cafe' || kind === 'destination') return 'place'
    if (SYNTHETIC_KINDS.has(kind)) return kind
    return getLibraryDetailScreen(item, resList)
  }

  const entity = safeParseObject(item?.entity)
  const extra = safeParseObject(item?.extra_data)
  const overviewBlock = item?.overview_block || extra?.overview_block || {}

  // 2. Curated entity roundup posts stay in their post/video container so the checklist renders
  if (
    overviewBlock?.type === 'entity_checklist' &&
    Array.isArray(overviewBlock?.items) &&
    overviewBlock.items.length >= 2
  ) {
    const isIgReel = /instagram\.com\/(?:p|reel|reels|tv)\//i.test(item?.url || item?.title || '')
    const isVideoOrReel = Boolean(
      item?.is_reel ||
      isIgReel ||
      kind === 'video' ||
      kind === 'reel' ||
      item?.mediaType === 'video' ||
      /tiktok\.com|youtube\.com|youtu\.be/i.test(item?.url || '')
    )
    if (isVideoOrReel) return 'video'
    if (kind === 'note') return 'note'
    return 'article'
  }

  const attrs = entity.attributes && typeof entity.attributes === 'object' ? entity.attributes : {}
  const combined = { ...extra, ...entity, ...attrs }
  const url = String(item?.url || item?.summary || '').toLowerCase()
  const content = String(item?.content || '')

  if (
    kind === 'recipe' ||
    category === 'recipe' ||
    category === 'cooking' ||
    Array.isArray(combined.ingredients) ||
    combined.prep_time ||
    combined.cook_time ||
    /\n##\s*Ingredients\b/i.test(content) ||
    resList.some((r) => String(r?.type || '').toLowerCase() === 'recipe')
  ) {
    return 'recipe'
  }
  if (
    kind === 'game' ||
    combined.platforms ||
    combined.platform ||
    combined.developer ||
    /store\.steampowered\.com\/app\//i.test(url) ||
    /\n-\s*\*\*Platforms:\*\*/i.test(content) ||
    /\n-\s*\*\*Developer:\*\*/i.test(content)
  ) {
    return 'game'
  }
  if (
    kind === 'movie' ||
    kind === 'film' ||
    combined.director ||
    combined.where_to_watch ||
    combined.watch_providers ||
    (combined.cast && (combined.duration || combined.runtime)) ||
    /imdb\.com\/title\//i.test(url)
  ) {
    return 'movie'
  }
  if (
    kind === 'book' ||
    combined.isbn ||
    combined.isbn_13 ||
    combined.page_count
  ) {
    return 'book'
  }
  if (
    kind === 'podcast' ||
    combined.episode ||
    item?.audio_url
  ) {
    return 'podcast'
  }
  if (kind === 'place' || combined.address || combined.coordinates || /\n##\s*Location Details\b/i.test(content)) {
    return 'place'
  }
  if (kind === 'product' || combined.price || combined.merchant || combined.availability || /\n##\s*Product Details\b/i.test(content)) {
    return 'product'
  }

  return getLibraryDetailScreen(item, resList)
}

export function buildSyntheticEntityItem(parentItem, entry) {
  const ed = entry?.entity_data && typeof entry.entity_data === 'object' ? entry.entity_data : {}
  const kind = String(entry?.kind || 'movie').toLowerCase()
  const poster = entry?.poster || ed?.poster || ed?.cover || ''
  const rating = entry?.rating || ed?.rating || null
  const synopsis = ed?.synopsis || entry?.note || ''
  const title = entry?.title || ed?.title || 'Untitled item'
  const url = entry?.url || ed?.url || (Array.isArray(ed?.actions) && ed.actions[0]?.url) || ''

  return {
    id: parentItem?.id ?? entry?.id,
    parentId: parentItem?.id ?? null,
    checklistItemId: entry?.id || title,
    synthetic: true,
    title,
    kind,
    category: kind,
    url,
    thumbnail_url: poster,
    summary: synopsis,
    notes: entry?.note || '',
    checked: Boolean(entry?.checked),
    progress: entry?.checked ? 'completed' : 'unstarted',
    saved_item_id: entry?.saved_item_id || null,
    resources: Array.isArray(ed?.trailers)
      ? ed.trailers.filter((t) => t?.url).map((t) => ({ type: 'video', name: t.title || 'Trailer', url: t.url }))
      : [],
    entity: {
      ...ed,
      title,
      kind,
      category: kind,
      poster,
      rating,
      synopsis,
      attributes: ed?.attributes || {},
      actions: ed?.actions || [],
    },
    extra_data: {
      ...ed,
      poster,
      rating,
      trailers: ed?.trailers,
      where_to_watch: ed?.where_to_watch,
      ratings: ed?.ratings,
      cast_crew: ed?.cast_crew,
      similar: ed?.similar,
    },
    savedFrom: parentItem
      ? { id: parentItem.id, title: parentItem.title || 'Saved post', url: parentItem.url || '' }
      : null,
  }
}

