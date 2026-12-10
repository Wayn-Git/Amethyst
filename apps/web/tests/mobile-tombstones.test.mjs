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
  }
  globalThis.localStorage = globalThis.window.localStorage
}

import {
  isTombstoned,
  recordTombstone,
  clearTombstone,
  TOMBSTONES_STORAGE_KEY,
} from '../src/mobile/tombstones.js'
import { safeStorage } from '../src/lib/storage.js'

test('Tombstone lifecycle: record, check, clear', () => {
  safeStorage.removeItem(TOMBSTONES_STORAGE_KEY)

  assert.equal(isTombstoned('item-123', 'https://instagram.com/reel/abc1234/'), false)

  recordTombstone('item-123', 'https://instagram.com/reel/abc1234/')

  assert.equal(isTombstoned('item-123'), true)
  assert.equal(isTombstoned(null, 'https://instagram.com/reel/abc1234/'), true)

  clearTombstone('item-123', 'https://instagram.com/reel/abc1234/')

  assert.equal(isTombstoned('item-123'), false)
  assert.equal(isTombstoned(null, 'https://instagram.com/reel/abc1234/'), false)
})

