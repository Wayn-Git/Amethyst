import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeClientTag,
  normalizeClientTagList,
  aggregateLocalFacets,
  filterItemsByFacetState,
  matchesLocalSearchQuery,
} from '../src/mobile/components/library/librarySearchUtils.js'

test('normalizeClientTag cleans prefixes, JSON wrappers, quotes, and rejects garbage', () => {
  assert.equal(normalizeClientTag('#AI'), 'ai')
  assert.equal(normalizeClientTag('["Shaders"]'), 'shaders')
  assert.equal(normalizeClientTag('  "rust-lang"  '), 'rust-lang')
  assert.equal(normalizeClientTag('[]'), '')
  assert.equal(normalizeClientTag('null'), '')
  assert.equal(normalizeClientTag('undefined'), '')
  assert.equal(normalizeClientTag('###'), '')
})

test('normalizeClientTagList parses JSON arrays, comma lists, and deduplicates', () => {
  assert.deepEqual(
    normalizeClientTagList('["#AI", "Tools", "[]", "ai", "Shader"]'),
    ['ai', 'tools', 'shader']
  )
  assert.deepEqual(
    normalizeClientTagList(['#Design', '"design"', 'Workflow', 'none']),
    ['design', 'workflow']
  )
})

test('multi-tag filter matches normalized tags exactly without substring collisions', () => {
  const items = [
    { id: 1, tags: ['ai', 'tools', 'shader'], author: 'Alice', site: 'github.com', consumed_on: '2026-12-22' },
    { id: 2, tags: ['tailwind'], author: 'Bob', site: 'x.com', consumed_on: '2026-12-21' },
    { id: 3, tags: ['["#AI"]', 'shader'], author: 'Alice', site: 'modrinth.com', consumed_on: '2026-12-22' },
  ]
  assert.equal(normalizeClientTag('#AI'), 'ai')
  assert.deepEqual(filterItemsByFacetState(items, { tags: ['ai'] }).map((x) => x.id), [1, 3])
  assert.deepEqual(filterItemsByFacetState(items, { tags: ['ai', 'shader'] }).map((x) => x.id), [1, 3])
  assert.deepEqual(filterItemsByFacetState(items, { tags: ['ai', 'tools'] }).map((x) => x.id), [1])
  assert.deepEqual(filterItemsByFacetState(items, { creators: ['Alice'], sources: ['modrinth.com'] }).map((x) => x.id), [3])
})

test('aggregateLocalFacets computes sorted normalized tags, creators, sources, and dates', () => {
  const items = [
    { id: 1, tags: ['#AI', '["Shader"]', '[]'], author: 'Alice', site: 'https://github.com/a/b', consumed_on: '2026-12-22' },
    { id: 2, tags: ['ai', 'tools'], author: 'Alice', url: 'https://www.github.com/c/d', consumed_on: '2026-12-22' },
    { id: 3, tags: ['cooking'], author: 'Chef', site: 'youtube.com', consumed_on: '2026-12-20' },
  ]
  const facets = aggregateLocalFacets(items)
  assert.equal(facets.tags[0].name, 'ai')
  assert.equal(facets.tags[0].count, 2)
  assert.equal(facets.tags.some((t) => t.name === '[]'), false)
  assert.deepEqual(facets.creators[0], { name: 'Alice', count: 2 })
  assert.deepEqual(facets.sources[0], { domain: 'github.com', count: 2 })
  assert.deepEqual(facets.dates[0], { date: '2026-12-22', count: 2 })
})

test('matchesLocalSearchQuery matches #tag strictly and searches nested entities', () => {
  const tagged = {
    id: 1,
    title: 'Visual Showcase',
    summary: 'Overview of setups.',
    tags: ['shader', 'iris'],
    entities: [{ name: 'Photon Shaders', detail: 'Volumetric clouds', type: 'shader' }],
  }
  const proseOnly = {
    id: 2,
    title: 'Shader Mention',
    summary: 'Mentions shader in prose without tagging.',
    tags: ['other'],
  }
  assert.equal(matchesLocalSearchQuery(tagged, '#shader'), true)
  assert.equal(matchesLocalSearchQuery(proseOnly, '#shader'), false)
  assert.equal(matchesLocalSearchQuery(tagged, 'Photon'), true)
})

test('filterItemsByFacetState expands YYYY-MM dateFrom/dateTo to full month range', () => {
  const items = [
    { id: 1, consumed_on: '2026-11-30' },
    { id: 2, consumed_on: '2026-12-22' },
    { id: 3, consumed_on: '2027-01-01' },
  ]
  assert.deepEqual(
    filterItemsByFacetState(items, { dateFrom: '2026-12', dateTo: '2026-12' }).map((x) => x.id),
    [2]
  )
})
