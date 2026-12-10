import { strict as assert } from 'node:assert'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { build } from 'vite'
import react from '@vitejs/plugin-react'

const here = new URL('.', import.meta.url).pathname
const out = join(here, '../node_modules/.library-pc-p6-test')
mkdirSync(out, { recursive: true })

const entry = join(out, 'entry.jsx')
writeFileSync(
  entry,
  `export { ItemActionMenu, MultiSelectBar, MultiSelectCardBadge, ConfirmDeleteDialog } from ${JSON.stringify(
    join(here, '../src/views/library/pc/phase-06-item-actions/index.js')
  )}\n`
)

const result = await build({
  root: out,
  logLevel: 'silent',
  plugins: [react()],
  build: {
    ssr: entry,
    outDir: out,
    emptyOutDir: false,
    rollupOptions: {
      external: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/server'],
    },
  },
})

const [{ output }] = [result].flat()
const bundled = output.find((c) => c.isEntry)
const { ItemActionMenu, MultiSelectBar, MultiSelectCardBadge, ConfirmDeleteDialog } = await import(
  pathToFileURL(join(out, bundled.fileName)).href
)

let passed = 0
const failures = []
function test(name, fn) {
  try {
    fn()
    passed += 1
  } catch (err) {
    failures.push({ name, message: err.message })
  }
}

test('ItemActionMenu renders supported actions and omits Archive and orphan dividers', () => {
  const html = renderToStaticMarkup(
    React.createElement(ItemActionMenu, {
      open: true,
      item: { id: 1, url: 'https://example.org' },
      onReEnrich: () => {},
      onOpenOriginal: () => {},
      onDelete: () => {},
    })
  )
  assert.match(html, /Re-enrich/)
  assert.match(html, /Open original/)
  assert.match(html, /Delete/)
  assert.doesNotMatch(html, /Archive/)
  // Only one divider between mid group and bottom group (no leading divider since top group is empty)
  assert.equal((html.match(/lb-pc-p6-divider/g) || []).length, 1)
})

test('MultiSelectBar renders selection bar and floating pill toolbar', () => {
  const html = renderToStaticMarkup(
    React.createElement(MultiSelectBar, {
      visible: true,
      selectedCount: 3,
      isAllSelected: false,
      onSelectAll: () => {},
      onCancel: () => {},
      onCollect: () => {},
      onTag: () => {},
      onShare: () => {},
      onDelete: () => {},
    })
  )
  assert.match(html, /3 selected/)
  assert.match(html, /Select all/)
  assert.match(html, /Collect/)
  assert.match(html, /Delete/)
})

test('MultiSelectCardBadge renders only when selected', () => {
  assert.equal(renderToStaticMarkup(React.createElement(MultiSelectCardBadge, { selected: false })), '')
  assert.match(renderToStaticMarkup(React.createElement(MultiSelectCardBadge, { selected: true })), /lb-pc-p6-card-badge/)
})

test('ConfirmDeleteDialog renders single and bulk delete wording', () => {
  const single = renderToStaticMarkup(
    React.createElement(ConfirmDeleteDialog, {
      open: true,
      itemName: 'Saved Item',
      linkCount: 4,
      count: 1,
    })
  )
  assert.match(single, /Delete this save\?/)
  assert.match(single, /Saved Item/)
  assert.match(single, /4 links/)

  const bulk = renderToStaticMarkup(
    React.createElement(ConfirmDeleteDialog, {
      open: true,
      count: 5,
    })
  )
  assert.match(bulk, /Delete 5 saves\?/)
})

console.log(`phase-06 tests: ${passed} passed, ${failures.length} failed`)
if (failures.length) {
  console.error(failures)
  process.exit(1)
}

