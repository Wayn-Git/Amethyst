import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')

const requiredFiles = [
  'src/views/library/pc/pc-shared.css',
  'src/views/library/pc/phase-00-shell-and-library-list/PcIcons.jsx',
  'src/views/library/pc/phase-00-shell-and-library-list/PcLibraryHelpers.js',
  'src/views/library/pc/phase-00-shell-and-library-list/PcLibraryCard.jsx',
  'src/views/library/pc/phase-00-shell-and-library-list/PcLibraryHeader.jsx',
  'src/views/library/pc/phase-00-shell-and-library-list/PcLibraryTabs.jsx',
  'src/views/library/pc/phase-00-shell-and-library-list/PcLibraryFilterBar.jsx',
  'src/views/library/pc/phase-00-shell-and-library-list/PcAllTypesPopover.jsx',
  'src/views/library/pc/phase-00-shell-and-library-list/PcLibraryShell.jsx',
  'src/views/library/pc/phase-01-search-and-empty-states/phase-01.css',
  'src/views/library/pc/phase-01-search-and-empty-states/PcSearchOverlay.jsx',
  'src/views/library/pc/phase-01-search-and-empty-states/PcEmptyLibrary.jsx',
  'src/views/library/pc/phase-02-collections/phase-02.css',
  'src/views/library/pc/phase-02-collections/PcCollectionsView.jsx',
  'src/views/library/pc/phase-02-collections/PcCollectionDetailView.jsx',
  'src/views/library/pc/phase-02-collections/PcAddToCollectionModal.jsx',
  'src/views/library/pc/phase-03-create-new-save/phase-03.css',
  'src/views/library/pc/phase-03-create-new-save/PcCreateModal.jsx',
]

for (const rel of requiredFiles) {
  const full = path.join(ROOT, rel)
  assert.ok(fs.existsSync(full), `Missing expected file: ${rel}`)
}

// Verify Library.jsx mounts PcLibraryShell
const librarySrc = fs.readFileSync(path.join(ROOT, 'src/views/Library.jsx'), 'utf8')
assert.ok(librarySrc.includes('PcLibraryShell'), 'Library.jsx must mount PcLibraryShell')

// Verify no sample/mock strings from HTML boards leaked into production code
const forbiddenSampleStrings = [
  'A guy used Grok to fix his parents',
  'carterpcs Welcome back',
  'Monster Hunter Wild Ascendance',
  'Capcom invited me to Gamescom in Thailand',
  'Creamy Garlic Pasta',
  'The Long Way Home',
]

for (const rel of requiredFiles) {
  const content = fs.readFileSync(path.join(ROOT, rel), 'utf8')
  for (const sample of forbiddenSampleStrings) {
    assert.ok(!content.includes(sample), `Found sample board string "${sample}" in ${rel}`)
  }
}

// Verify pure helper functions
const helpers = await import('../src/views/library/pc/phase-00-shell-and-library-list/PcLibraryHelpers.js')

assert.equal(helpers.getKindTint('video'), 'var(--t-video)')
assert.equal(helpers.getKindTint('recipe'), 'var(--t-recipe)')
assert.equal(helpers.getKindTint('game'), 'var(--t-game)')
assert.equal(helpers.getKindTint('note'), 'var(--t-note)')
assert.equal(helpers.getKindTint('article'), 'var(--t-other)')

assert.equal(helpers.getItemDomain('https://www.youtube.com/watch?v=123'), 'youtube.com')
assert.equal(helpers.formatDuration(90), '1:30')
assert.equal(helpers.formatDuration(3661), '1:01:01')
assert.deepEqual(helpers.normalizeTags('ai, dev, ui'), ['ai', 'dev', 'ui'])
assert.deepEqual(helpers.normalizeTags(['ai', 'tech']), ['ai', 'tech'])

const grouped = helpers.groupItemsByTimeline([
  { id: '1', title: 'Old', consumed_on: '2026-10-05', created_at: '2026-12-08T10:00:00Z' },
  { id: '2', title: 'NewA', consumed_on: new Date().toLocaleDateString('en-CA'), created_at: new Date().toISOString() },
  { id: '3', title: 'NewB', created_at: new Date().toISOString() },
])
assert.equal(grouped.length, 2)
assert.ok(grouped[0].label.startsWith('TODAY · '))
assert.equal(grouped[0].items.length, 2)
assert.equal(grouped[1].label, 'MON OCT 5 2026')
assert.equal(grouped[1].items[0].id, '1')

assert.equal(helpers.isItemFavorite({ rating: 5 }), true)
assert.equal(helpers.isItemFavorite({ is_favorite: true }), true)
assert.equal(helpers.isItemFavorite({ rating: 3 }), false)
assert.deepEqual(
  helpers.getItemResourceLinks({ url: 'https://x.com/test/status/1', resources: '[{"url":"https://youtu.be/abc","name":"Setup Tour","type":"video"}]' }),
  [{ url: 'https://youtu.be/abc', label: 'Setup Tour', type: 'video' }]
)

console.log('All PC Library Phases 00-03 checks passed!')

