import test from 'node:test'
import assert from 'node:assert/strict'
import { requestTabSwitch, consumePendingTab } from '../src/mobile/tabNav.js'

test('tabNav buffers and consumes pending tab switch', () => {
  assert.equal(consumePendingTab(), null)

  requestTabSwitch('library', { resetFilters: true })
  const consumed = consumePendingTab()
  assert.deepEqual(consumed, { tab: 'library', resetFilters: true })

  // Once consumed, pending tab is null
  assert.equal(consumePendingTab(), null)
})

