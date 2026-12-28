import assert from 'node:assert/strict'
import { getLibraryDetailScreen } from '../src/mobile/views/libraryPresentation.js'
import { parseRecipe } from '../src/mobile/views/recipeParser.js'
import {
  buildSyntheticEntityItem,
  buildFoundItemsForPost,
  dedupeEntityEntries,
} from '../src/mobile/components/library/entityDedup.js'

assert.equal(getLibraryDetailScreen({ kind: 'video', category: 'movie' }), 'video')
assert.equal(getLibraryDetailScreen({ kind: 'article' }, [{ type: 'recipe', name: 'Soup' }]), 'recipe')
assert.equal(getLibraryDetailScreen({ kind: 'video' }, [{ type: 'book' }]), 'video')
assert.equal(getLibraryDetailScreen({ kind: 'note' }), 'note')
assert.equal(getLibraryDetailScreen({ kind: 'reel', is_reel: true }), 'video')
assert.equal(getLibraryDetailScreen({ kind: 'reel', is_reel: true, title: '5 Mins Butter Garlic Pasta Recipe' }), 'recipe')
assert.equal(getLibraryDetailScreen({ kind: 'reel', is_reel: true, category: 'food' }), 'recipe')
assert.equal(getLibraryDetailScreen({ kind: 'unsupported' }), 'article')
assert.equal(getLibraryDetailScreen({ kind: 'article', category: 'food' }), 'recipe')
assert.equal(getLibraryDetailScreen({ kind: 'article', category: 'food', entity: { attributes: { Cuisine: 'Thai' } } }), 'place')
assert.equal(
  getLibraryDetailScreen({
    kind: 'video',
    category: 'food',
    title: '🧀🍝 5 Mins Butter Garlic  Pasta',
    entity: { attributes: { Cuisine: 'Fusion / Italian-inspired', 'Prep Time': '5 mins', 'Best For': 'Quick Dinner' } },
    extra_data: { overview_block: { type: 'ingredients_and_steps', ingredients: [{ name: 'Pasta', amount: '1 cup' }], steps: ['Cook pasta'] } },
  }),
  'recipe'
)
assert.equal(
  getLibraryDetailScreen({
    kind: 'recipe',
    category: 'food',
    title: 'Bow-Tie Pasta Salad',
    entity: { attributes: { Location: 'Home Cooking', Cuisine: 'Italian-Inspired', 'Best For': 'Lunch', Season: 'Summer' } },
  }),
  'recipe'
)
assert.equal(
  getLibraryDetailScreen(
    { kind: 'video', category: 'tool', url: 'https://www.youtube.com/watch?v=msRgwL4Ma-A', title: 'GTA 6 Update' },
    [{ type: 'tool', name: 'Rockstar' }, { type: 'person', name: 'Jason' }, { type: 'place', name: 'Vice City' }]
  ),
  'video'
)
assert.deepEqual(parseRecipe('## Ingredients\n- 2 cloves garlic\n\n### Preparation:\n1. Chop garlic\n2. Cook it\n## Notes\nServe warm'), {
  ingredients: ['2 cloves garlic'],
  steps: ['Chop garlic', 'Cook it'],
})

// Found in this post & synthetic routing regressions (never default non-movies to MovieScreen)
{
  const tipsVideo = {
    id: 832326,
    kind: 'video',
    category: 'tool',
    title: '20 Ways to Make AI Animations Beautiful',
    url: 'https://www.instagram.com/reel/Df8UjJyjg4F/',
    entity: { title: '20 Ways to Make AI Animations Beautiful', subtitle: 'UI Motion Guide' },
    resources: [{ type: 'slide', name: 'Slide 1', url: '/api/library/832326/slides/0' }],
  }
  const found = buildFoundItemsForPost(tipsVideo, tipsVideo.resources)
  assert.equal(found.length, 0)

  const synUnknown = buildSyntheticEntityItem(tipsVideo, { id: 'x', title: '0.97 Press Scale', kind: 'entity' })
  assert.equal(synUnknown.screen, 'note')
  assert.equal(getLibraryDetailScreen(synUnknown.item, synUnknown.item.resources), 'note')
}

{
  const unslopItem = {
    id: 832324,
    kind: 'video',
    category: 'tool',
    title: 'Unslop for Claude',
    url: 'https://www.instagram.com/reel/DgK7faiz3Qw/',
    entity: { title: 'Unslop for Claude', type: 'tool', category: 'tool' },
    resources: [
      { type: 'tool', name: 'Stillform', detail: 'Lighting UI', url: 'https://stillform.io' },
      { type: 'website', name: 'stillform.com', detail: 'https://Stillform.com', url: 'https://Stillform.com' },
      { type: 'website', name: 'Stillform', detail: 'Search for Stillform', url: 'https://www.google.com/search?q=Stillform' },
      { type: 'app', name: 'Claude', detail: 'Search for Claude', url: 'https://www.google.com/search?q=Claude' },
    ],
  }
  const found = buildFoundItemsForPost(unslopItem, unslopItem.resources)
  assert.equal(found.length, 1)
  assert.equal(found[0].title, 'Stillform')
  const syn = buildSyntheticEntityItem(unslopItem, found[0])
  assert.equal(syn.screen, 'note')
  assert.equal(getLibraryDetailScreen(syn.item, syn.item.resources), 'note')
}

{
  const wikiVideo = {
    id: 832318,
    kind: 'video',
    category: 'tool',
    title: 'userinterface.wiki',
    url: 'https://www.youtube.com/watch?v=abc',
    resources: [
      { type: 'book', name: 'The Illusion of Life', url: 'https://www.goodreads.com/search?q=The+Illusion+of+Life' },
      { type: 'app', name: 'Raphael Salaja', detail: 'Search for Raphael Salaja', url: 'https://www.google.com/search?q=Raphael+Salaja' },
      { type: 'person', name: 'Emil Kowalski', url: '' },
    ],
  }
  assert.equal(getLibraryDetailScreen(wikiVideo, wikiVideo.resources), 'video')
  const found = buildFoundItemsForPost(wikiVideo, wikiVideo.resources)
  assert.equal(found.some((f) => f.title === 'Emil Kowalski'), false)
  assert.equal(found.some((f) => f.title === 'The Illusion of Life'), true)
  const bookSyn = buildSyntheticEntityItem(wikiVideo, found.find((f) => f.title === 'The Illusion of Life'))
  assert.equal(bookSyn.screen, 'book')
}

{
  const deduped = dedupeEntityEntries([
    { type: 'tool', name: 'SpaceUI', url: 'https://spaceui.one' },
    { type: 'website', name: 'spaceui.one', url: 'https://spaceui.one' },
  ])
  assert.equal(deduped.length, 1)
}

{
  const fs = await import('node:fs')
  const path = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const gameSrc = fs.readFileSync(path.join(webRoot, 'src/mobile/components/library/GameScreen.jsx'), 'utf8')
  const bookSrc = fs.readFileSync(path.join(webRoot, 'src/mobile/components/library/BookScreen.jsx'), 'utf8')
  const podSrc = fs.readFileSync(path.join(webRoot, 'src/mobile/components/library/PodcastScreen.jsx'), 'utf8')
  const uiSrc = fs.readFileSync(path.join(webRoot, 'src/mobile/components/libraryUi.jsx'), 'utf8')

  assert.doesNotMatch(gameSrc, /item\.progress === 'in_progress' \? 'Playing' : 'Upcoming'/)
  assert.match(gameSrc, /game-glance-skeleton/)
  assert.match(gameSrc, /Re-enrich/)
  assert.match(bookSrc, /libi-shimmer/)
  assert.match(bookSrc, /Re-enrich/)
  assert.match(podSrc, /libi-shimmer/)
  assert.match(podSrc, /Re-enrich/)
  assert.match(uiSrc, /list-row-enrich-skeleton/)
}

// Non-movie aesthetic guard: "cinematic" / "cinema" tags or unverified resources must not promote non-film posts to movie screen
{
  assert.equal(
    getLibraryDetailScreen(
      {
        kind: 'post',
        category: 'tool',
        title: 'Cinematic Minecraft Mods',
        tags: ['cinema', 'minecraft', 'shaders'],
      },
      [{ type: 'movie', name: 'Cinematic Shaders' }]
    ),
    'post'
  )
  assert.equal(
    getLibraryDetailScreen(
      {
        kind: 'article',
        category: 'tutorial',
        title: 'Cinematic Color Grading in DaVinci Resolve',
        tags: ['cinema', 'color-grading'],
      },
      [{ type: 'film', name: 'Film Emulation LUT' }]
    ),
    'article'
  )
}
