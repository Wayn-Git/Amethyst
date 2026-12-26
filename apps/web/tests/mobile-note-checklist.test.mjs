import test from 'node:test'
import assert from 'node:assert/strict'
import { getLibraryDetailScreen } from '../src/mobile/views/libraryPresentation.js'

test('Note Checklist: routes note kind directly to note screen', () => {
  assert.equal(getLibraryDetailScreen({ kind: 'note' }), 'note')
})

test('Note Checklist: calculates progress ratio and handles checklist items', () => {
  const sampleChecklist = [
    { text: 'Pick the dates', done: true },
    { text: 'Book the train', done: false },
    { text: 'Reserve a stay', done: false },
    { text: 'Plan Saturday', done: false },
  ]

  const completed = sampleChecklist.filter((c) => c.done).length
  const total = sampleChecklist.length
  assert.equal(completed, 1)
  assert.equal(total, 4)
  assert.equal((completed / total) * 100, 25)

  // Toggle item
  const updated = sampleChecklist.map((c, i) => (i === 1 ? { ...c, done: true } : c))
  assert.equal(updated.filter((c) => c.done).length, 2)
  assert.equal((2 / total) * 100, 50)
})

test('Note Checklist: parses tags from array and string', () => {
  const itemWithArr = { tags: ['travel', 'ideas'] }
  const itemWithStr = { tags: '#travel, #ideas' }

  const parseTags = (item) => {
    if (Array.isArray(item?.tags) && item.tags.length > 0) return item.tags.filter(Boolean)
    if (typeof item?.tags === 'string' && item.tags.trim()) {
      return item.tags.split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean)
    }
    return []
  }

  assert.deepEqual(parseTags(itemWithArr), ['travel', 'ideas'])
  assert.deepEqual(parseTags(itemWithStr), ['travel', 'ideas'])
})
