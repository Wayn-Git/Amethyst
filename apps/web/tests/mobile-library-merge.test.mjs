import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeOptimisticItems, reconcileSavedItemsWithServer } from '../src/mobile/libraryMerge.js'
import { extractMobileMediaSlides, isSmallFaviconUrl } from '../src/mobile/linkPlatform.js'
import { reconcileTombstonesWithServer, isTombstoned, recordTombstone } from '../src/mobile/tombstones.js'

const now = () => new Date().toISOString()
const ago = (ms) => new Date(Date.now() - ms).toISOString()

test('keeps a just-created server item while sync has not caught up', () => {
  const created = { id: 42, url: 'https://example.com/reel', status: 'processing', created_at: now() }
  const merged = mergeOptimisticItems([created], [{ id: 1 }, { id: 2 }])
  assert.equal(merged[0].id, 42)
  assert.equal(merged.length, 3)
})

test('drops the pending copy once sync returns the same item', () => {
  const created = { id: 42, url: 'https://example.com/reel', status: 'processing', created_at: now() }
  const merged = mergeOptimisticItems([created], [{ id: 42, url: 'https://example.com/reel', status: 'ready' }])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].status, 'ready')
})

test('matches by URL when ids differ', () => {
  const temp = { id: 'opt-1', url: 'https://example.com/a', status: 'processing', is_optimistic: true, created_at: now() }
  const merged = mergeOptimisticItems([temp], [{ id: 9, url: 'https://example.com/a' }])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].id, 9)
})

test('expires an optimistic card after two minutes', () => {
  const temp = { id: 'opt-1', url: 'https://example.com/a', is_optimistic: true, created_at: ago(121000) }
  const merged = mergeOptimisticItems([temp], [{ id: 1 }])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].id, 1)
})

test('expires a stale processing copy after ten minutes', () => {
  const stale = { id: 42, status: 'processing', created_at: ago(601000) }
  const merged = mergeOptimisticItems([stale], [{ id: 1 }])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].id, 1)
})

test('does not keep a ready item missing from the sync page', () => {
  const ready = { id: 42, status: 'ready', created_at: now() }
  const merged = mergeOptimisticItems([ready], [{ id: 1 }])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].id, 1)
})

test('drops items without a parseable creation time', () => {
  const broken = { id: 42, status: 'processing', created_at: 'not-a-date' }
  const merged = mergeOptimisticItems([broken], [{ id: 1 }])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].id, 1)
})

test('keeps current items when the incoming page is empty', () => {
  const current = [{ id: 42, status: 'processing', created_at: now() }]
  assert.deepEqual(mergeOptimisticItems(current, []), current)
})

test('keeps items that are actively enriching or deleting even if missing from sync page', () => {
  const enrichingItem = { id: 'local-enrich-1', status: 'ready', is_enriching: true, created_at: now() }
  const deletingItem = { id: 'local-delete-1', status: 'ready', is_deleting: true, created_at: now() }
  const incoming = [{ id: 100, status: 'ready', created_at: now() }]

  const merged = mergeOptimisticItems([enrichingItem, deletingItem], incoming)
  assert.equal(merged.length, 3)
  assert.ok(merged.some((i) => i.id === 'local-enrich-1'))
  assert.ok(merged.some((i) => i.id === 'local-delete-1'))
  assert.ok(merged.some((i) => i.id === 100))
})

test('reconcileSavedItemsWithServer binds matches by normalized URL, prunes deleted server rows, and returns unsynced saves to push', () => {
  const saved = [
    { id: '15851234a9e1a1e9', url: 'https://www.instagram.com/reel/DgBeGjWkUXU/?lqvp=123', title: 'Matched by URL' },
    { id: 276, title: 'Example Domain Test', backend_id: 276 },
    { id: '17bf1c6ac9941aa6', url: 'https://www.instagram.com/reel/NewPhoneOnly/?knvt=999', title: 'New phone capture', local_only: true },
    { id: 'local-note-1', title: 'Offline Note', local_only: true },
  ]
  const server = [
    { id: 901, url: 'https://www.instagram.com/reel/DgBeGjWkUXU/', title: 'Matched by URL' },
  ]

  const res = reconcileSavedItemsWithServer(saved, server)
  assert.equal(res.changed, true)
  assert.equal(res.toPush.length, 2)
  assert.deepEqual(res.toPush.map((i) => i.id), ['17bf1c6ac9941aa6', 'local-note-1'])
  assert.equal(res.nextSaved.some((i) => i.id === 276), false)
  const bound = res.nextSaved.find((i) => i.id === '15851234a9e1a1e9')
  assert.equal(bound.backend_id, 901)
  assert.equal(bound.local_only, false)
})

test('reconcileSavedItemsWithServer binds URL-less notes by normalized (kind, title) and deduplicates toPush', () => {
  const saved = [
    { id: 'local-n1', title: 'Hades 2 Overview', kind: 'note', url: '', local_only: true },
    { id: 'local-n2', title: 'Hades 2 Overview', kind: 'note', url: '', local_only: true },
    { id: 'local-n3', title: 'Fresh Note', kind: 'note', url: '', local_only: true },
    { id: 'local-n4', title: 'Fresh Note', kind: 'note', url: '', local_only: true },
  ]
  const server = [
    { id: 832330, title: 'Hades 2 Overview', kind: 'note', url: null },
  ]
  const res = reconcileSavedItemsWithServer(saved, server)
  assert.equal(res.changed, true)
  assert.equal(res.nextSaved.filter((i) => i.title === 'Hades 2 Overview').length, 1)
  assert.equal(res.nextSaved.find((i) => i.title === 'Hades 2 Overview').backend_id, 832330)
  assert.equal(res.toPush.length, 1)
  assert.equal(res.toPush[0].id, 'local-n3')
})

test('extractMobileMediaSlides resolves relative /api/library slide paths via apiClient.slideUrl', () => {
  const mockApi = {
    slideUrl: (id, idx) => `http://127.0.0.1:8000/api/library/${id}/slides/${idx}?token=abc`,
  }
  const slides = extractMobileMediaSlides(
    {
      id: 832301,
      resources: [
        { type: 'slide', name: 'Slide 1', url: '/api/library/832301/slides/0', index: 0 },
        { type: 'slide', name: 'Slide 2', url: 'https://scontent.cdninstagram.com/slide2.jpg', index: 1 },
      ],
    },
    mockApi
  )
  assert.equal(slides.length, 2)
  assert.equal(slides[0].url, 'http://127.0.0.1:8000/api/library/832301/slides/0?token=abc')
  assert.equal(slides[0].remoteUrl, null)
  assert.equal(slides[1].url, 'http://127.0.0.1:8000/api/library/832301/slides/1?token=abc')
  assert.equal(slides[1].remoteUrl, 'https://scontent.cdninstagram.com/slide2.jpg')
})

test('isSmallFaviconUrl detects Google favicon URLs without flagging real artwork', () => {
  assert.equal(isSmallFaviconUrl('https://www.google.com/s2/favicons?domain=linkedin.com&sz=128'), true)
  assert.equal(isSmallFaviconUrl('https://in.linkedin.com/favicon.ico'), true)
  assert.equal(isSmallFaviconUrl('https://upload.wikimedia.org/wikipedia/en/f/fc/Fight_Club_poster.jpg'), false)
})

test('reconcileTombstonesWithServer clears stale URL tombstones once no local delete is pending', () => {
  const mem = new Map()
  const prevWindow = globalThis.window
  globalThis.window = {
    localStorage: {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: (k) => mem.delete(k),
    },
  }
  try {
    recordTombstone('9999', 'https://example.com/shared-video')
    assert.equal(isTombstoned('1234', 'https://example.com/shared-video'), true)
    reconcileTombstonesWithServer([{ id: 1234, url: 'https://example.com/shared-video' }], [])
    assert.equal(isTombstoned('1234', 'https://example.com/shared-video'), false)
  } finally {
    globalThis.window = prevWindow
  }
})
