import test from 'node:test'
import assert from 'node:assert/strict'
import { getDesktopDetailScreen, buildSyntheticEntityItem } from '../src/views/library/pc/phase-07-video-detail/desktopDetailScreen.js'

test('getDesktopDetailScreen keeps roundup reels in video view and articles in article view', () => {
  const movieRoundupReel = {
    id: 10,
    kind: 'video',
    category: 'movie',
    url: 'https://www.instagram.com/reel/ABC/',
    entity: { title: 'Arrival', director: 'Denis Villeneuve' },
    extra_data: {
      overview_block: {
        type: 'entity_checklist',
        list_kind: 'movie',
        items: [
          { id: 'ent-1', title: 'Arrival', kind: 'movie' },
          { id: 'ent-2', title: 'Dune', kind: 'movie' },
        ],
      },
    },
  }
  assert.equal(getDesktopDetailScreen(movieRoundupReel, []), 'video')

  const bookRoundupArticle = {
    id: 11,
    kind: 'article',
    category: 'book',
    url: 'https://example.com/top-books',
    extra_data: {
      overview_block: {
        type: 'entity_checklist',
        list_kind: 'book',
        items: [
          { id: 'ent-1', title: 'Dune', kind: 'book' },
          { id: 'ent-2', title: 'Foundation', kind: 'book' },
        ],
      },
    },
  }
  assert.equal(getDesktopDetailScreen(bookRoundupArticle, []), 'article')
})

test('getDesktopDetailScreen routes synthetic checklist items to their dedicated entity screen', () => {
  for (const kind of ['movie', 'book', 'game', 'product', 'place']) {
    assert.equal(
      getDesktopDetailScreen({ id: 10, synthetic: true, kind, url: 'https://instagram.com/reel/ABC/' }, []),
      kind
    )
  }
})

test('buildSyntheticEntityItem maps checklist entry metadata without mutating parent', () => {
  const parent = { id: 10, title: 'Top 2 Sci-Fi Movies', url: 'https://instagram.com/reel/ABC/' }
  const entry = {
    id: 'ent-1',
    title: 'Arrival',
    kind: 'movie',
    poster: 'https://img.example.com/arrival.jpg',
    rating: '7.9/10 TMDB',
    note: 'Great sci-fi',
    checked: true,
    saved_item_id: 42,
    entity_data: {
      synopsis: 'A linguist works with aliens.',
      attributes: { Director: 'Denis Villeneuve', Released: '2016' },
      where_to_watch: [{ name: 'Prime Video' }],
    },
  }
  const syn = buildSyntheticEntityItem(parent, entry)
  assert.equal(syn.synthetic, true)
  assert.equal(syn.parentId, 10)
  assert.equal(syn.checklistItemId, 'ent-1')
  assert.equal(syn.title, 'Arrival')
  assert.equal(syn.kind, 'movie')
  assert.equal(syn.checked, true)
  assert.equal(syn.saved_item_id, 42)
  assert.equal(syn.entity.poster, 'https://img.example.com/arrival.jpg')
  assert.equal(syn.savedFrom.title, 'Top 2 Sci-Fi Movies')
})

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(__dirname, '..')

test('PcEntityChecklist exists and PcVideoDetail / PcArticleDetail wire it with onOpenEntityItem', () => {
  const checklistPath = path.join(webRoot, 'src/views/library/pc/phase-07-video-detail/PcEntityChecklist.jsx')
  assert.equal(fs.existsSync(checklistPath), true, 'Missing PcEntityChecklist.jsx')

  const checklistSrc = fs.readFileSync(checklistPath, 'utf8')
  assert.match(checklistSrc, /onOpenEntityItem/)
  assert.match(checklistSrc, /api\.addLibraryItem/)
  assert.match(checklistSrc, /aria-pressed/)

  const videoSrc = fs.readFileSync(path.join(webRoot, 'src/views/library/pc/phase-07-video-detail/PcVideoDetail.jsx'), 'utf8')
  const articleSrc = fs.readFileSync(path.join(webRoot, 'src/views/library/pc/phase-08-reading-detail/PcArticleDetail.jsx'), 'utf8')
  assert.match(videoSrc, /PcEntityChecklist/)
  assert.match(videoSrc, /onOpenEntityItem/)
  assert.match(articleSrc, /PcEntityChecklist/)
  assert.match(articleSrc, /onOpenEntityItem/)
})

test('Entity detail screens forward backLabel, onSyntheticPatch, and synthetic sidebar actions', () => {
  const files = [
    'src/views/library/pc/phase-09-watch-detail/PcMovieDetail.jsx',
    'src/views/library/pc/phase-09-watch-detail/PcGameDetail.jsx',
    'src/views/library/pc/phase-08-reading-detail/PcBookDetail.jsx',
    'src/views/library/pc/phase-10-place-product-detail/PcProductDetail.jsx',
    'src/views/library/pc/phase-10-place-product-detail/PcPlaceDetail.jsx',
  ]
  for (const rel of files) {
    const src = fs.readFileSync(path.join(webRoot, rel), 'utf8')
    assert.match(src, /backLabel/, `${rel} missing backLabel forwarding`)
    assert.match(src, /onSyntheticPatch/, `${rel} missing onSyntheticPatch forwarding`)
    assert.match(src, /onSaveSynthetic/, `${rel} missing onSaveSynthetic forwarding`)
  }
})

test('Synthetic sub-pages never fall back to parent thumbnailUrl and pass entity when saving', () => {
  const primSrc = fs.readFileSync(path.join(webRoot, 'src/views/library/pc/phase-07-video-detail/PcDetailPrimitives.jsx'), 'utf8')
  const movieSrc = fs.readFileSync(path.join(webRoot, 'src/views/library/pc/phase-09-watch-detail/PcMovieDetail.jsx'), 'utf8')
  const prodSrc = fs.readFileSync(path.join(webRoot, 'src/views/library/pc/phase-10-place-product-detail/PcProductDetail.jsx'), 'utf8')
  const libSrc = fs.readFileSync(path.join(webRoot, 'src/views/Library.jsx'), 'utf8')
  const checklistSrc = fs.readFileSync(path.join(webRoot, 'src/views/library/pc/phase-07-video-detail/PcEntityChecklist.jsx'), 'utf8')

  assert.match(primSrc, /!item\?\.synthetic/, 'PcDetailPrimitives must guard !item?.synthetic before calling api.thumbnailUrl')
  assert.match(movieSrc, /!item\?\.synthetic/, 'PcMovieDetail backdrop must guard !item?.synthetic')
  assert.match(prodSrc, /!item\.synthetic/, 'PcProductDetail thumbUrl must guard !item.synthetic')
  assert.match(primSrc, /initialItem\?\.extra_data/, 'usePcDetailItem must sync when initialItem.extra_data changes')
  assert.match(checklistSrc, /entity:\s*entry\.entity_data/, 'PcEntityChecklist save must pass entity metadata')
  assert.match(libSrc, /thumbnail_url:/, 'Library handleSaveSynthetic must pass thumbnail_url')
})
