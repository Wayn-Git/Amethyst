import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getLibraryDetailScreen } from '../src/mobile/views/libraryPresentation.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

test('Phase 07: Video items route to video detail screen', () => {
  assert.equal(getLibraryDetailScreen({ kind: 'video', url: 'https://youtu.be/abc12345678' }), 'video')
  assert.equal(getLibraryDetailScreen({ kind: 'reel', url: 'https://www.instagram.com/reel/XYZ/' }), 'video')
})

test('Phase 07: PcVideoDetail files exist, wire real APIs, and contain no sample board strings', () => {
  const files = [
    'src/views/library/pc/phase-07-video-detail/pc-detail.css',
    'src/views/library/pc/phase-07-video-detail/PcDetailPrimitives.jsx',
    'src/views/library/pc/phase-07-video-detail/PcVideoDetail.jsx',
  ]
  for (const rel of files) {
    assert.equal(fs.existsSync(path.join(root, rel)), true, `Missing ${rel}`)
  }

  const videoSrc = fs.readFileSync(path.join(root, 'src/views/library/pc/phase-07-video-detail/PcVideoDetail.jsx'), 'utf8')
  const primSrc = fs.readFileSync(path.join(root, 'src/views/library/pc/phase-07-video-detail/PcDetailPrimitives.jsx'), 'utf8')

  // Must not contain sample strings from HTML boards
  assert.equal(videoSrc.includes('Shubhuuu'), false)
  assert.equal(videoSrc.includes('Gamescom in Thailand'), false)
  assert.equal(videoSrc.includes('Mega Man Dual Overdrive'), false)

  // Must use real API methods
  assert.match(primSrc, /api\.libraryItem\(/)
  assert.match(primSrc, /api\.updateLibraryItem\(/)
  assert.match(primSrc, /api\.enrichLibraryItem\(/)
  assert.match(primSrc, /api\.getLibraryLists/)
  assert.match(primSrc, /api\.getLibraryLinks/)
  assert.match(videoSrc, /api\.addLibraryItem/)
})
