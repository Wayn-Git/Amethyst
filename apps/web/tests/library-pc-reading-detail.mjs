import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getLibraryDetailScreen } from '../src/mobile/views/libraryPresentation.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

test('Phase 08: Article, Book, and Note items route to their respective screens', () => {
  assert.equal(getLibraryDetailScreen({ kind: 'article' }), 'article')
  assert.equal(getLibraryDetailScreen({ kind: 'book' }), 'book')
  assert.equal(getLibraryDetailScreen({ kind: 'note' }), 'note')
})

test('Phase 08: Reading detail components exist and contain no sample board strings', () => {
  const files = [
    'src/views/library/pc/phase-08-reading-detail/pc-reading-detail.css',
    'src/views/library/pc/phase-08-reading-detail/PcArticleDetail.jsx',
    'src/views/library/pc/phase-08-reading-detail/PcBookDetail.jsx',
    'src/views/library/pc/phase-08-reading-detail/PcNoteDetail.jsx',
  ]
  for (const rel of files) {
    assert.equal(fs.existsSync(path.join(root, rel)), true, `Missing ${rel}`)
  }

  const articleSrc = fs.readFileSync(path.join(root, 'src/views/library/pc/phase-08-reading-detail/PcArticleDetail.jsx'), 'utf8')
  const bookSrc = fs.readFileSync(path.join(root, 'src/views/library/pc/phase-08-reading-detail/PcBookDetail.jsx'), 'utf8')
  const noteSrc = fs.readFileSync(path.join(root, 'src/views/library/pc/phase-08-reading-detail/PcNoteDetail.jsx'), 'utf8')

  assert.equal(articleSrc.includes('tikvib.com'), false)
  assert.equal(bookSrc.includes('The Quiet Shore'), false)
  assert.equal(bookSrc.includes('A. Marlow'), false)
  assert.equal(noteSrc.includes('Weekend trip ideas'), false)
})
