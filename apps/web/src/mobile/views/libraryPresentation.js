const KIND_SCREENS = {
  article: 'article',
  newsletter: 'article',
  paper: 'article',
  note: 'note',
  post: 'post',
  video: 'video',
  reel: 'video',
  podcast: 'podcast',
  audio: 'podcast',
  music: 'podcast',
  movie: 'movie',
  film: 'movie',
  show: 'movie',
  series: 'movie',
  recipe: 'recipe',
  game: 'game',
  book: 'book',
  novel: 'book',
  reading: 'book',
  place: 'place',
  destination: 'place',
  restaurant: 'place',
  cafe: 'place',
  product: 'product',
}

const RESOURCE_SCREENS = {
  recipe: 'recipe',
  food: 'recipe',
  game: 'game',
  movie: 'movie',
  show: 'movie',
  film: 'movie',
  podcast: 'podcast',
  audio: 'podcast',
  book: 'book',
  place: 'place',
  destination: 'place',
  restaurant: 'place',
  cafe: 'place',
  travel: 'place',
}

export function getLibraryDetailScreen(item, resources = []) {
  if (!Array.isArray(resources)) {
    try { resources = JSON.parse(resources || '[]') } catch { resources = [] }
  }

  const isIgReel = /instagram\.com\/(?:p|reel|reels|tv)\//i.test(item?.url || item?.title || '')
  const isVideoOrReel = Boolean(item?.is_reel || isIgReel || item?.kind === 'reel' || item?.mediaType === 'video' || item?.kind === 'video')

  const kind = String(item?.kind || '').toLowerCase()
  const category = String(item?.category || '').toLowerCase()

  // 1. Synthetic item navigation (e.g. user tapped "Found in this post" movie card)
  if (item?.synthetic) {
    if (kind === 'movie' || category === 'movie' || kind === 'film' || category === 'film') return 'movie'
    if (kind === 'book' || category === 'book') return 'book'
    if (kind === 'game' || category === 'game') return 'game'
  }

  // 2. Entity attributes (places, restaurants, products)
  let entity = item?.entity
  if (typeof entity === 'string') {
    try { entity = JSON.parse(entity) } catch { entity = {} }
  }
  if (!entity || typeof entity !== 'object') entity = {}
  const attributeNames = Object.keys(entity.attributes || {}).map((name) => name.toLowerCase())
  const isPlace = attributeNames.some((name) => ['cuisine', 'hours', 'best for', 'season', 'location'].includes(name))
  if (isPlace) return 'place'
  if (entity.price || entity.merchant || entity.asin || entity.sku || attributeNames.includes('price')) return 'product'

  // 3. Culinary recipe detection (explicit kind, category, overview block, resources, or recipe title keywords)
  let extra = item?.extra_data
  if (typeof extra === 'string') {
    try { extra = JSON.parse(extra) } catch { extra = {} }
  }
  const overviewBlock = extra?.overview_block || item?.overview_block
  const hasRecipeResource = resources.some((r) => {
    const t = String(r?.type || '').toLowerCase()
    return t === 'recipe' || t === 'food'
  })
  const isCulinary =
    kind === 'recipe' ||
    category === 'recipe' ||
    category === 'food' ||
    category === 'cooking' ||
    hasRecipeResource ||
    overviewBlock?.type === 'ingredients_and_steps' ||
    (Array.isArray(overviewBlock?.ingredients) && overviewBlock.ingredients.length > 0) ||
    Boolean(item?.recipe || extra?.recipe) ||
    /\b(recipe|ingredients|cook|bake|pasta|sauce|marinade|batter|roast)\b/i.test(item?.title || '')

  if (isCulinary) return 'recipe'

  // Roundups with an entity_checklist stay in their post/video host so the checklist renders
  if (
    !item?.synthetic &&
    overviewBlock?.type === 'entity_checklist' &&
    Array.isArray(overviewBlock?.items) &&
    overviewBlock.items.length >= 2
  ) {
    return isVideoOrReel ? 'video' : (kind === 'note' ? 'note' : 'article')
  }

  // 4. For saved social reels and short videos, display the Reel viewer if not culinary
  // (The reel viewer shows video, author handle/avatar, caption, and "Found in this post" card)
  const isSocialReel = Boolean(item?.is_reel || isIgReel || (item?.url && /tiktok\.com|youtube\.com\/shorts/i.test(item.url)))
  if (isSocialReel && !item?.synthetic) {
    return 'video'
  }

  // 5. Extracted resource overrides for non-reels
  const resourceScreen = resources
    .map((resource) => RESOURCE_SCREENS[String(resource?.type || '').toLowerCase()])
    .find(Boolean)
  if (resourceScreen) return resourceScreen

  // 6. Explicit media kinds with specific categories
  if (kind === 'movie' || kind === 'film' || kind === 'show' || kind === 'series' || category === 'movie' || category === 'film' || category === 'show') return 'movie'
  if (kind === 'game' || category === 'game') return 'game'
  if (kind === 'book' || kind === 'novel' || kind === 'reading' || category === 'book') return 'book'
  if (kind === 'podcast' || kind === 'audio' || kind === 'music' || category === 'podcast') return 'podcast'

  // 7. For other shared videos without specific categories
  if (isVideoOrReel) {
    return 'video'
  }

  // 8. Other category overrides
  if (category === 'book') return 'book'
  if (category === 'game' || category === 'gaming') return 'game'
  if (category === 'podcast' || category === 'audio') return 'podcast'
  if (category === 'travel') return 'place'
  if (category === 'product' || category === 'shopping') return 'product'

  // 9. Exact kind screen mapping
  if (KIND_SCREENS[kind]) return KIND_SCREENS[kind]

  return 'article'
}
