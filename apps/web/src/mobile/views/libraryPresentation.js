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

  // 1. Synthetic item navigation (e.g. user tapped "Found in this post" card)
  if (item?.synthetic) {
    if (kind === 'movie' || category === 'movie' || kind === 'film' || category === 'film' || kind === 'show' || kind === 'series') return 'movie'
    if (kind === 'book' || category === 'book' || kind === 'novel') return 'book'
    if (kind === 'game' || category === 'game' || category === 'gaming') return 'game'
    if (kind === 'product' || category === 'product') return 'product'
    if (kind === 'place' || category === 'place') return 'place'
    if (kind === 'recipe' || category === 'recipe') return 'recipe'
    if (kind === 'podcast' || category === 'podcast') return 'podcast'
    return 'note'
  }

  // 2. Parse entity + extra_data + overview_block once for deterministic classification
  let entity = item?.entity
  if (typeof entity === 'string') {
    try { entity = JSON.parse(entity) } catch { entity = {} }
  }
  if (!entity || typeof entity !== 'object') entity = {}
  const attributeNames = Object.keys(entity.attributes || {}).map((name) => name.toLowerCase())

  let extra = item?.extra_data
  if (typeof extra === 'string') {
    try { extra = JSON.parse(extra) } catch { extra = {} }
  }
  if (!extra || typeof extra !== 'object') extra = {}
  const overviewBlock = extra?.overview_block || item?.overview_block

  // 3. Explicit recipe detection MUST run BEFORE place/cuisine checks so recipes with
  // Cuisine / Best For / Location attributes (e.g. "5 Mins Butter Garlic Pasta") open in Recipe view
  const isExplicitPlaceKind = ['place', 'restaurant', 'cafe', 'destination', 'hotel'].includes(kind)
  const hasPlaceResource = resources.some((r) => {
    const t = String(r?.type || '').toLowerCase()
    return ['restaurant', 'cafe', 'place', 'destination'].includes(t)
  })
  const hasRecipeResource = resources.some((r) => String(r?.type || '').toLowerCase() === 'recipe')
  const hasFoodResource = resources.some((r) => String(r?.type || '').toLowerCase() === 'food')
  const hasRecipeAttributes = attributeNames.some((n) =>
    ['prep time', 'prep_time', 'cook time', 'cook_time', 'ingredients', 'servings'].includes(n)
  )
  const hasRecipeTitle = /\b(recipe|ingredients|cook|bake|pasta|salad|sauce|marinade|batter|roast)\b/i.test(item?.title || '')

  const hasStrongRecipeSignal = Boolean(
    !isExplicitPlaceKind && (
      kind === 'recipe' ||
      category === 'recipe' ||
      category === 'cooking' ||
      hasRecipeResource ||
      overviewBlock?.type === 'ingredients_and_steps' ||
      (Array.isArray(overviewBlock?.ingredients) && overviewBlock.ingredients.length > 0) ||
      Boolean(item?.recipe || extra?.recipe) ||
      hasRecipeAttributes ||
      hasRecipeTitle
    )
  )
  if (hasStrongRecipeSignal) return 'recipe'

  // Place / travel / restaurant check (only after strong recipe signals are excluded)
  const hasCoordinatesOrAddress = Boolean(
    entity.address ||
    entity.coordinates ||
    entity.latitude ||
    entity.longitude ||
    attributeNames.some((n) => ['address', 'coordinates', 'hours/season'].includes(n))
  )
  const isFoodPlace = Boolean(
    (category === 'food' || hasFoodResource) &&
    attributeNames.includes('cuisine') &&
    !hasStrongRecipeSignal
  )
  const isPlace = Boolean(
    isExplicitPlaceKind ||
    overviewBlock?.type === 'places_and_tips' ||
    hasCoordinatesOrAddress ||
    isFoodPlace ||
    (attributeNames.some((n) => ['hours', 'best for', 'season', 'location'].includes(n)) &&
      !['tool', 'game', 'gaming', 'movie', 'book', 'recipe'].includes(category) &&
      !['game', 'movie', 'book', 'recipe', 'note'].includes(kind) &&
      !(kind === 'video' && category === 'tool'))
  )
  if (isPlace) return 'place'

  const isExplicitMediaOrReading =
    ['movie', 'film', 'show', 'series', 'game', 'gaming', 'book', 'novel', 'reading', 'podcast', 'audio', 'recipe'].includes(kind) ||
    ['movie', 'film', 'show', 'series', 'game', 'gaming', 'book', 'novel', 'podcast', 'recipe'].includes(category)
  if (!isExplicitMediaOrReading && (entity.price || entity.merchant || entity.asin || entity.sku || attributeNames.includes('price'))) return 'product'

  // General food items without restaurant/cuisine venue indicators default to recipe
  if ((category === 'food' || hasFoodResource) && !isPlace) {
    return 'recipe'
  }

  // A video host is a container, not the movie or game it talks about. Keep it
  // in the video viewer so its subject renders as a "Found in this post" card
  // instead of replacing the whole item with unrelated catalog metadata.
  // Checked after recipe/place so culinary videos still open the recipe screen.
  if (isVideoOrReel && !item?.synthetic) {
    return 'video'
  }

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

  // 5. Extracted resource overrides only when resources represent a primary focus (not a casual
  // book/place/show reference inside a multi-link tech article or gaming video)
  const nonFilmCategories = new Set([
    'tool', 'general', 'tutorial', 'reference', 'analysis', 'roundup', 'review', 'guide', 'tech', 'gaming', 'game',
  ])
  const hasNonFilmAestheticSignal = /\b(minecraft|mods?|shaders?|color\s*grading|lut|davinci|premiere|photoshop|blender|ui\s*motion|animation)\b/i.test(
    String(item?.title || '')
  )
  const mappedResourceScreens = resources
    .map((resource) => {
      const screen = RESOURCE_SCREENS[String(resource?.type || '').toLowerCase()]
      if (screen === 'movie' && (nonFilmCategories.has(category) || hasNonFilmAestheticSignal)) {
        return null
      }
      return screen
    })
    .filter(Boolean)
  const firstMappedScreen = mappedResourceScreens[0] || null
  const hasHostArticleOrVideo = ['article', 'video', 'post'].includes(kind)
  if (
    firstMappedScreen &&
    !['tool', 'general'].includes(category) &&
    (
      !hasHostArticleOrVideo ||
      resources.length <= 2 ||
      new Set(mappedResourceScreens).size === 1 && resources.length <= 3 ||
      firstMappedScreen === category
    )
  ) {
    return firstMappedScreen
  }

  // 6. Explicit media kinds with specific categories
  if (kind === 'movie' || kind === 'film' || kind === 'show' || kind === 'series' || category === 'movie' || category === 'film' || category === 'show') return 'movie'
  if (kind === 'game' || category === 'game' || category === 'gaming') return 'game'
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
