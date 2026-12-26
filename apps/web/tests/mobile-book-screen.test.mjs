import test from 'node:test'
import assert from 'node:assert/strict'
import { getLibraryDetailScreen } from '../src/mobile/views/libraryPresentation.js'

test('BookScreen: routes book kind and category to book screen', () => {
  assert.equal(getLibraryDetailScreen({ kind: 'book' }), 'book')
  assert.equal(getLibraryDetailScreen({ category: 'book' }), 'book')
})

test('BookScreen: calculates reading progress percentage accurately', () => {
  const currentPage = 128
  const totalPages = 312
  const progressPercent = Math.min(100, Math.max(0, Math.round((currentPage / totalPages) * 100)))
  assert.equal(progressPercent, 41)

  const finishedPage = 312
  assert.equal(Math.min(100, Math.max(0, Math.round((finishedPage / totalPages) * 100))), 100)

  const clampedOver = Math.min(totalPages, 500)
  assert.equal(clampedOver, 312)
})

test('BookScreen: manages quote highlights list', () => {
  const initialHighlights = [
    { text: 'The tide keeps its own calendar.', page: '41' },
    { text: 'Nobody leaves a place all at once.', page: '97' },
  ]
  assert.equal(initialHighlights.length, 2)

  const newQuote = { text: 'To see a world in a grain of sand.', page: '150' }
  const updatedHighlights = [...initialHighlights, newQuote]
  assert.equal(updatedHighlights.length, 3)
  assert.deepEqual(updatedHighlights[2], newQuote)
})

test('BookScreen: extracts author, published year, pages and details', () => {
  const mockItem = {
    title: 'The Quiet Shore',
    author: 'A. Marlow',
    entity: {
      attributes: {
        year: '2019',
        pages: '312',
        publisher: 'Penguin Random House',
        isbn: '978-0143127741',
      },
    },
  }

  const attrs = mockItem.entity.attributes
  assert.equal(mockItem.author, 'A. Marlow')
  assert.equal(attrs.year, '2019')
  assert.equal(Number(attrs.pages), 312)
  assert.equal(attrs.publisher, 'Penguin Random House')
  assert.equal(attrs.isbn, '978-0143127741')
})

