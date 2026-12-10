import { strict as assert } from 'node:assert'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { build } from 'vite'
import react from '@vitejs/plugin-react'

const here = new URL('.', import.meta.url).pathname
const out = join(here, '../node_modules/.library-pc-p4-test')
mkdirSync(out, { recursive: true })

const entry = join(out, 'entry.jsx')
writeFileSync(
  entry,
  `export { ShareSaveSheet, SavingStatesPopover } from ${JSON.stringify(
    join(here, '../src/views/library/pc/phase-04-save-and-share-states/index.js')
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
const { ShareSaveSheet, SavingStatesPopover } = await import(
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

test('ShareSaveSheet renders closed when open is false', () => {
  const html = renderToStaticMarkup(
    React.createElement(ShareSaveSheet, { open: false, shareData: { url: 'https://example.org' } })
  )
  assert.equal(html, '')
})

test('ShareSaveSheet renders save confirmation with real shareData', () => {
  const html = renderToStaticMarkup(
    React.createElement(ShareSaveSheet, {
      open: true,
      shareData: { url: 'https://example.org/post', title: 'Example Post', kind: 'article' },
      collections: [{ id: 1, title: 'Reading' }],
    })
  )
  assert.match(html, /Save to Amethyst/)
  assert.match(html, /Example Post/)
  assert.match(html, /Saving as/)
  assert.match(html, /Collection/)
  assert.match(html, /Reading/)
})

test('SavingStatesPopover renders active, failed, and recently saved items', () => {
  const html = renderToStaticMarkup(
    React.createElement(SavingStatesPopover, {
      open: true,
      recentSavedIds: [3],
      items: [
        { id: 1, url: 'https://a.example/1', title: 'Alpha', status: 'processing' },
        { id: 2, url: 'https://b.example/2', title: 'Beta', status: 'failed', capture_note: 'HTTP 403' },
        { id: 3, url: 'https://c.example/3', title: 'Gamma', kind: 'article', status: 'ready' },
      ],
    })
  )
  assert.match(html, /Syncing 2 saves/)
  assert.match(html, /Alpha/)
  assert.match(html, /HTTP 403/)
  assert.match(html, /Try again/)
  assert.match(html, /Save as plain link/)
  assert.match(html, /Gamma/)
  assert.match(html, /Undo/)
})

console.log(`phase-04 tests: ${passed} passed, ${failures.length} failed`)
if (failures.length) {
  console.error(failures)
  process.exit(1)
}

