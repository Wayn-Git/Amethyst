import { strict as assert } from 'node:assert'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { build } from 'vite'
import react from '@vitejs/plugin-react'

const here = new URL('.', import.meta.url).pathname
const out = join(here, '../node_modules/.library-pc-p5-test')
mkdirSync(out, { recursive: true })

const entry = join(out, 'entry.jsx')
writeFileSync(
  entry,
  `export { FilterSortDrawer, TagManagerView } from ${JSON.stringify(
    join(here, '../src/views/library/pc/phase-05-filter-sort-and-tags/index.js')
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
const { FilterSortDrawer, TagManagerView } = await import(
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

test('FilterSortDrawer renders all 11 types, saved ranges, statuses, and sorts when open', () => {
  const html = renderToStaticMarkup(
    React.createElement(FilterSortDrawer, {
      open: true,
      filters: { types: ['video'], savedRange: 'any', status: 'favorites', sort: 'newest' },
    })
  )
  assert.match(html, /Filter and sort/)
  assert.match(html, /Reset/)
  for (const label of ['Video', 'Article', 'Post', 'Podcast', 'Movie', 'Recipe', 'Game', 'Book', 'Place', 'Product', 'Note']) {
    assert.match(html, new RegExp(label))
  }
  for (const label of ['Any time', 'Today', '7 days', '30 days']) {
    assert.match(html, new RegExp(label))
  }
  for (const label of ['Wishlist', 'Playing', 'Played', 'Watchlist', 'Favorites']) {
    assert.match(html, new RegExp(label))
  }
  for (const label of ['Newest', 'Oldest', 'A to Z', 'Last opened']) {
    assert.match(html, new RegExp(label))
  }
  assert.match(html, /Show results/)
})

test('TagManagerView renders header, search, and New tag button', () => {
  const html = renderToStaticMarkup(
    React.createElement(TagManagerView, { open: true })
  )
  assert.match(html, /Tags/)
  assert.match(html, /Find a tag/)
  assert.match(html, /All tags/)
  assert.match(html, /New tag/)
})

console.log(`phase-05 tests: ${passed} passed, ${failures.length} failed`)
if (failures.length) {
  console.error(failures)
  process.exit(1)
}

