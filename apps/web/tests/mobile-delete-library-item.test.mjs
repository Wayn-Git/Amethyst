import test from 'node:test'
import assert from 'node:assert/strict'

if (typeof globalThis.window === 'undefined') {
  const store = new Map()
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    },
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  globalThis.localStorage = globalThis.window.localStorage
}

import { isTombstoned, TOMBSTONES_STORAGE_KEY } from '../src/mobile/tombstones.js'
import { deleteLibraryItemEverywhere } from '../src/mobile/deleteLibraryItem.js'
import { safeStorage } from '../src/lib/storage.js'
import { SAVED_ITEMS_STORAGE_KEY } from '../src/mobile/capturePipeline.js'
import { SHARE_QUEUE_STORAGE_KEY } from '../src/mobile/shareQueue.js'

test('deleteLibraryItemEverywhere removes from all stores and records tombstone', async () => {
  safeStorage.removeItem(TOMBSTONES_STORAGE_KEY)

  const testItem = {
    id: 'test-reel-999',
    url: 'https://instagram.com/reel/XYZ789/',
    title: 'Test Reel',
  }

  // Pre-populate saved items
  safeStorage.setItem(SAVED_ITEMS_STORAGE_KEY, JSON.stringify([testItem]))
  // Pre-populate cached library
  safeStorage.setItem('amethyst.cached_library', JSON.stringify([testItem]))
  // Pre-populate share queue
  safeStorage.setItem(SHARE_QUEUE_STORAGE_KEY, JSON.stringify([{ id: testItem.id, state: 'completed' }]))

  const res = await deleteLibraryItemEverywhere(testItem)
  assert.equal(res.success, true)

  // Verify tombstoned
  assert.equal(isTombstoned(testItem.id, testItem.url), true)

  // Verify removed from saved items
  const saved = JSON.parse(safeStorage.getItem(SAVED_ITEMS_STORAGE_KEY) || '[]')
  assert.equal(saved.some((i) => i.id === testItem.id), false)

  // Verify removed from cached library
  const cached = JSON.parse(safeStorage.getItem('amethyst.cached_library') || '[]')
  assert.equal(cached.some((i) => i.id === testItem.id), false)
})
