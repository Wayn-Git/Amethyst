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

  const kind = String(item?.kind || '').toLowerCase()
  if (kind === 'recipe') return 'recipe'
  if (kind === 'movie' || kind === 'film' || kind === 'show' || kind === 'series') return 'movie'
  if (kind === 'game') return 'game'
  if (kind === 'book' || kind === 'novel' || kind === 'reading') return 'book'
  if (kind === 'podcast' || kind === 'audio' || kind === 'music') return 'podcast'

  // 1. Entity attributes (e.g. Cuisine / Hours => place, Price / Merchant => product)
  let entity = item?.entity
  if (typeof entity === 'string') {
    try { entity = JSON.parse(entity) } catch { entity = {} }
  }
  if (!entity || typeof entity !== 'object') entity = {}
  const attributeNames = Object.keys(entity.attributes || {}).map((name) => name.toLowerCase())
  if (attributeNames.some((name) => ['cuisine', 'hours', 'best for', 'season', 'location'].includes(name))) return 'place'
  if (entity.price || entity.merchant || entity.asin || entity.sku || attributeNames.includes('price')) return 'product'

  // 2. Extracted resource overrides (e.g. recipe / book / movie referenced in video/article)
  const resourceScreen = resources
    .map((resource) => RESOURCE_SCREENS[String(resource?.type || '').toLowerCase()])
    .find(Boolean)
  if (resourceScreen) return resourceScreen

  // 3. Category overrides
  const category = String(item?.category || '').toLowerCase()
  if (category === 'movie' || category === 'book') return category
  if (category === 'game' || category === 'gaming') return 'game'
  if (category === 'podcast' || category === 'audio') return 'podcast'
  if (category === 'travel') return 'place'
  if (category === 'food') return 'recipe'
  if (category === 'product' || category === 'shopping') return 'product'

  // 4. Exact kind screen
  if (KIND_SCREENS[kind]) return KIND_SCREENS[kind]

  const isIgReel = /instagram\.com\/(?:p|reel|reels|tv)\//i.test(item?.url || item?.title || '')
  return (item?.is_reel || isIgReel) ? 'video' : 'article'
}
