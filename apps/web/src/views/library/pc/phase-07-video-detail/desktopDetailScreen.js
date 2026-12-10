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

  // 1. Synthetic sub-items clicked from a roundup checklist or Found-in-post always open their own safe screen
  if (item?.synthetic) {
    if (kind === 'film' || kind === 'show' || kind === 'series' || kind === 'tv' || kind === 'anime') return 'movie'
    if (kind === 'novel') return 'book'
    if (kind === 'restaurant' || kind === 'cafe' || kind === 'destination') return 'place'
    if (['tool', 'app', 'software', 'website', 'repo', 'library', 'framework', 'person', 'concept', 'entity', 'other'].includes(kind)) {
      return 'note'
    }
    if (SYNTHETIC_KINDS.has(kind)) return kind
    return 'note'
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

  const isPlaceEntityKind = ['place', 'restaurant', 'cafe', 'destination', 'hotel'].includes(kind)
  const isRecipeBySignals = (
    !isPlaceEntityKind && (
      kind === 'recipe' ||
      category === 'recipe' ||
      category === 'cooking' ||
      overviewBlock?.type === 'ingredients_and_steps' ||
      (Array.isArray(overviewBlock?.ingredients) && overviewBlock.ingredients.length > 0) ||
      Array.isArray(combined.ingredients) ||
      Boolean(combined.prep_time || combined['Prep Time'] || combined.cook_time || combined['Cook Time']) ||
      /\n##\s*Ingredients\b/i.test(content) ||
      resList.some((r) => String(r?.type || '').toLowerCase() === 'recipe') ||
      /\b(recipe|ingredients|cook|bake|pasta|salad|sauce|marinade|batter|roast)\b/i.test(item?.title || '')
    )
  )
  if (isRecipeBySignals) {
    return 'recipe'
  }
  // A video host is a container, not the catalog item it covers. Without this
  // guard a game/movie attribute on the subject preempts the video viewer and
  // the YouTube/reel opens as an unrelated movie or game.
  const isVideoHost = Boolean(
    kind === 'video' ||
    kind === 'reel' ||
    item?.is_reel ||
    /youtube\.com|youtu\.be|tiktok\.com|instagram\.com\/(?:p|reel|reels|tv)\//i.test(item?.url || '')
  )
  if (
    isVideoHost &&
    !isPlaceEntityKind &&
    !combined.address &&
    !combined.coordinates
  ) {
    return 'video'
  }
  const isToolOrSoftware = (
    kind === 'tool' ||
    category === 'tool' ||
    /tool|software|saas|modeling/i.test(String(combined.Category || combined.category || ''))
  )
  const isSocialCarouselPost = (
    kind === 'post' ||
    /instagram\.com\/p\//i.test(url) ||
    /threads\.(?:net|com)\//i.test(url)
  )
  const isSteamOrGameStore = /store\.steampowered\.com\/app\//i.test(url)
  if (
    !isToolOrSoftware && (
      kind === 'game' ||
      isSteamOrGameStore ||
      (!isSocialCarouselPost && (
        category === 'game' ||
        category === 'gaming' ||
        combined.platforms ||
        combined.platform ||
        combined.developer ||
        /\n-\s*\*\*Platforms:\*\*/i.test(content) ||
        /\n-\s*\*\*Developer:\*\*/i.test(content)
      ))
    )
  ) {
    return 'game'
  }
  if (
    kind === 'movie' ||
    kind === 'film' ||
    (category !== 'game' && kind !== 'post' && !/instagram\.com\/p\//i.test(url) && (
      combined.director ||
      combined.where_to_watch ||
      combined.watch_providers ||
      (combined.cast && (combined.duration || combined.runtime)) ||
      /imdb\.com\/title\//i.test(url)
    ))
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
  const kind = String(entry?.kind || entry?.type || ed?.category || 'note').toLowerCase()
  const poster = entry?.poster || ed?.poster || ed?.cover || ''
  const rating = entry?.rating || ed?.rating || null
  const synopsis = ed?.synopsis || entry?.detail || entry?.note || ''
  const title = entry?.title || entry?.name || ed?.title || 'Untitled item'
  const rawUrl = entry?.url || ed?.url || (Array.isArray(ed?.actions) && ed.actions[0]?.url) || ''
  const url = /^https?:\/\/(?:www\.)?google\.com\/search\?/i.test(String(rawUrl || '')) ? '' : rawUrl

  const isMovieLike = ['movie', 'film', 'show', 'series', 'tv', 'anime'].includes(kind)
  const isCatalogLike = isMovieLike || ['book', 'novel', 'game', 'product', 'place', 'recipe', 'podcast', 'tool', 'app', 'software', 'website'].includes(kind)
  const noteFallback = synopsis || (url ? `Source: ${url}` : '')

  const defaultResources = Array.isArray(ed?.trailers)
    ? ed.trailers.filter((t) => t?.url).map((t) => ({ type: 'video', name: t.title || 'Trailer', url: t.url }))
    : Array.isArray(ed?.resources)
      ? ed.resources
      : (() => {
          const out = []
          const seenU = new Set()
          const pushRes = (r) => {
            if (!r || !r.url || seenU.has(r.url)) return
            seenU.add(r.url)
            out.push(r)
          }
          if (url) pushRes({ type: kind, name: title, detail: synopsis || undefined, url })
          if (Array.isArray(ed?.actions)) {
            for (const a of ed.actions) {
              if (a?.url) pushRes({ type: kind, name: a.label || title, url: a.url })
            }
          }
          if (['tool', 'app', 'software', 'website', 'repo'].includes(kind) && Array.isArray(parentItem?.resources)) {
            for (const r of parentItem.resources) {
              if (r && !['slide', 'image', 'photo', 'avatar', 'video'].includes(String(r.type || '').toLowerCase()) && r.url) {
                pushRes(r)
              }
            }
          }
          return out
        })()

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
    notes: entry?.note || (!isCatalogLike ? noteFallback : ''),
    checked: Boolean(entry?.checked),
    progress: entry?.checked ? 'completed' : 'unstarted',
    saved_item_id: entry?.saved_item_id || null,
    resources: defaultResources,
    entity: {
      ...ed,
      title,
      kind,
      category: kind,
      subtitle: ed?.subtitle || entry?.subtitle || '',
      poster,
      rating,
      synopsis,
      attributes: ed?.attributes || {},
      actions: ed?.actions || (url ? [{ label: title, url }] : []),
    },
    extra_data: isMovieLike
      ? {
          ...ed,
          poster,
          rating,
          trailers: ed?.trailers,
          where_to_watch: ed?.where_to_watch,
          ratings: ed?.ratings,
          cast_crew: ed?.cast_crew,
          similar: ed?.similar,
        }
      : { ...ed, poster, rating },
    savedFrom: parentItem
      ? { id: parentItem.id, title: parentItem.title || 'Saved post', url: parentItem.url || '' }
      : null,
  }
}

