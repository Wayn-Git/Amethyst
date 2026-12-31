import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  normalizeEntityKey,
  canonicalUrlKey,
  dedupeEntityEntries,
  dedupeStoreLinks,
  foldSingleProductStoreLinks,
} from '../src/mobile/components/library/entityDedup.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(__dirname, '..')
const readSrc = (relPath) => fs.readFileSync(path.join(webRoot, relPath), 'utf8')

test('normalizeEntityKey strips store suffixes, buy/shop prefixes, and punctuation', () => {
  const base = normalizeEntityKey('Sony WH-1000XM4')
  assert.ok(base.length > 0)
  assert.equal(normalizeEntityKey('Sony WH-1000XM4 (Amazon)'), base)
  assert.equal(normalizeEntityKey('Buy Sony WH-1000XM4 - BestBuy.com'), base)
  assert.equal(normalizeEntityKey('Shop Sony WH-1000XM4 on Amazon.com'), base)
})

test('canonicalUrlKey strips tracking params and trailing slash while keeping identity params', () => {
  assert.equal(
    canonicalUrlKey('https://www.amazon.com/dp/B0863TXGM3?tag=foo&utm_source=ig'),
    canonicalUrlKey('https://amazon.com/dp/B0863TXGM3/'),
  )
  assert.notEqual(
    canonicalUrlKey('https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=abc'),
    canonicalUrlKey('https://www.youtube.com/watch?v=otherVideo1&si=abc'),
  )
  assert.equal(
    canonicalUrlKey('https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=abc&utm_medium=social'),
    canonicalUrlKey('https://youtube.com/watch?v=dQw4w9WgXcQ'),
  )
})

test('dedupeEntityEntries collapses duplicate Sony WH-1000XM4 variants and merges store actions', () => {
  const entries = [
    {
      id: 'ent-1',
      title: 'Sony WH-1000XM4',
      kind: 'product',
      url: 'https://www.amazon.com/dp/B0863TXGM3?tag=foo',
      entity: {
        title: 'Sony WH-1000XM4',
        category: 'product',
        actions: [
          { label: 'Amazon', url: 'https://www.amazon.com/dp/B0863TXGM3?tag=foo', kind: 'store' },
        ],
      },
    },
    {
      id: 'res-0',
      title: 'Sony WH-1000XM4 (Amazon)',
      kind: 'product',
      url: 'https://amazon.com/dp/B0863TXGM3/',
      entity: {
        title: 'Sony WH-1000XM4 (Amazon)',
        category: 'product',
        actions: [],
      },
    },
    {
      id: 'res-1',
      title: 'Sony WH-1000XM4 (Best Buy)',
      kind: 'product',
      url: 'https://www.bestbuy.com/site/sony-wh-1000xm4/6408356.p?ref=abc',
      entity: {
        title: 'Sony WH-1000XM4 (Best Buy)',
        category: 'product',
        actions: [
          { label: 'Best Buy', url: 'https://www.bestbuy.com/site/sony-wh-1000xm4/6408356.p?ref=abc', kind: 'store' },
        ],
      },
    },
  ]

  const deduped = dedupeEntityEntries(entries)
  assert.equal(deduped.length, 1)
  assert.equal(deduped[0].title, 'Sony WH-1000XM4')
  const actionUrls = deduped[0].entity.actions.map((a) => a.url)
  assert.equal(actionUrls.length, 2)
  assert.ok(actionUrls.some((u) => u.includes('amazon.com/dp/B0863TXGM3')))
  assert.ok(actionUrls.some((u) => u.includes('bestbuy.com/site/sony-wh-1000xm4/6408356.p')))
})

test('dedupeEntityEntries upgrades generic link title/kind and merges subsequent differently-hosted product duplicates', () => {
  const amazonUrl = 'https://www.amazon.com/dp/B0863TXGM3?tag=foo'
  const bestBuyUrl = 'https://www.bestbuy.com/site/sony-wh-1000xm4/6408356.p'
  const entries = [
    { type: 'link', name: 'amazon.com', url: amazonUrl },
    { type: 'product', name: 'Sony WH-1000XM4', url: amazonUrl },
    { type: 'product', name: 'Sony WH-1000XM4', url: bestBuyUrl },
  ]

  const deduped = dedupeEntityEntries(entries)
  assert.equal(deduped.length, 1)
  assert.equal(deduped[0].type, 'product')
  assert.equal(deduped[0].name, 'Sony WH-1000XM4')
  assert.equal(deduped[0].entity?.title, 'Sony WH-1000XM4')
  const actionUrls = (deduped[0].entity?.actions || []).map((a) => a.url)
  assert.equal(actionUrls.length, 2)
  assert.ok(actionUrls.includes(amazonUrl))
  assert.ok(actionUrls.includes(bestBuyUrl))
})

test('foldSingleProductStoreLinks merges shared store-host links into the sole product entity', () => {
  const entities = [
    { id: 'ent-1', kind: 'product', title: 'Sony WH-1000XM4', entity: { title: 'Sony WH-1000XM4', actions: [] } },
  ]
  const resources = [
    { type: 'link', name: 'Sony Official', url: 'https://electronics.sony.com/audio/wh-1000xm4' },
    { type: 'link', name: 'Micro Center', url: 'https://www.microcenter.com/product/123/sony-wh-1000xm4' },
  ]
  const folded = foldSingleProductStoreLinks(entities, resources)
  assert.equal(folded.length, 1)
  const urls = folded[0].entity.actions.map((a) => a.url)
  assert.equal(urls.length, 2)
  assert.ok(urls.some((u) => u.includes('sony.com')))
  assert.ok(urls.some((u) => u.includes('microcenter.com')))
})

test('dedupeStoreLinks collapses equivalent store URLs ignoring www, trailing slash, and tracking params', () => {
  const shops = [
    { label: 'amazon.com', url: 'https://www.amazon.com/dp/B0863TXGM3?tag=foo' },
    { label: 'Amazon', url: 'https://amazon.com/dp/B0863TXGM3/' },
    { label: 'Best Buy', url: 'https://www.bestbuy.com/site/sony-wh-1000xm4/6408356.p' },
  ]
  const deduped = dedupeStoreLinks(shops)
  assert.equal(deduped.length, 2)
  assert.ok(deduped[0].url.includes('amazon.com/dp/B0863TXGM3'))
  assert.ok(deduped[1].url.includes('bestbuy.com'))
})

test('MobileLibraryItem resets scrollTop on entity transitions and passes Saved from context', () => {
  const itemSrc = readSrc('src/mobile/views/MobileLibraryItem.jsx')
  assert.ok(itemSrc.includes('mainScrollRef'), 'MobileLibraryItem must declare mainScrollRef')
  assert.ok(itemSrc.includes('useLayoutEffect'), 'MobileLibraryItem must use useLayoutEffect for scroll reset')
  assert.ok(itemSrc.includes('scrollTop = 0'), 'MobileLibraryItem must reset scrollTop = 0')
  assert.ok(itemSrc.includes('entityStack'), 'MobileLibraryItem must maintain LIFO entityStack')
  assert.ok(itemSrc.includes('activeEntityScreen'), 'MobileLibraryItem must track activeEntityScreen')
  assert.ok(
    itemSrc.includes('savedFrom: currentParent') || itemSrc.includes('savedFrom: item'),
    'MobileLibraryItem must pass savedFrom context'
  )
  assert.ok(itemSrc.includes('onBackToParent'), 'MobileLibraryItem must pass onBackToParent')
  assert.ok(itemSrc.includes('buildSyntheticEntityItem'), 'MobileLibraryItem must isolate syntheticItem via buildSyntheticEntityItem')
  assert.ok(itemSrc.includes('applyNestedEntityPatch'), 'MobileLibraryItem must isolate child updates via applyNestedEntityPatch')
})

test('VideoDetailScreen and PostArticleScreen deduplicate entity entries and fold store links', () => {
  const videoSrc = readSrc('src/mobile/components/library/VideoDetailScreen.jsx')
  const postSrc = readSrc('src/mobile/components/library/PostArticleScreen.jsx')
  assert.ok(videoSrc.includes('dedupeEntityEntries'), 'VideoDetailScreen must use dedupeEntityEntries')
  assert.ok(videoSrc.includes('foldSingleProductStoreLinks'), 'VideoDetailScreen must use foldSingleProductStoreLinks')
  assert.ok(postSrc.includes('dedupeEntityEntries'), 'PostArticleScreen must use dedupeEntityEntries')
  assert.ok(postSrc.includes('foldSingleProductStoreLinks'), 'PostArticleScreen must use foldSingleProductStoreLinks')
})

test('ProductScreen, BookScreen, GameScreen, and PlaceScreen wire Saved from and safe links without target="_blank"', () => {
  const productSrc = readSrc('src/mobile/components/library/ProductScreen.jsx')
  const bookSrc = readSrc('src/mobile/components/library/BookScreen.jsx')
  const gameSrc = readSrc('src/mobile/components/library/GameScreen.jsx')
  const placeSrc = readSrc('src/mobile/components/library/PlaceScreen.jsx')

  for (const [name, src] of [
    ['ProductScreen', productSrc],
    ['BookScreen', bookSrc],
    ['GameScreen', gameSrc],
    ['PlaceScreen', placeSrc],
  ]) {
    assert.ok(src.includes('onBackToParent'), `${name} must accept onBackToParent`)
    assert.ok(src.includes('onOpenLink'), `${name} must accept onOpenLink`)
    assert.ok(src.includes('Saved from'), `${name} must render Saved from`)
    assert.ok(!src.includes('target="_blank"'), `${name} must not render unguarded target="_blank"`)
  }

  assert.ok(productSrc.includes('dedupeStoreLinks'), 'ProductScreen must dedupe store links with dedupeStoreLinks')
})
