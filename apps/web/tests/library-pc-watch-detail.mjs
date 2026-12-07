import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getLibraryDetailScreen } from '../src/mobile/views/libraryPresentation.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')

test('Phase 09: Movie, Game, and Podcast items route to their respective screens', () => {
  assert.equal(getLibraryDetailScreen({ kind: 'movie' }), 'movie')
  assert.equal(getLibraryDetailScreen({ kind: 'game' }), 'game')
  assert.equal(getLibraryDetailScreen({ kind: 'podcast' }), 'podcast')
})

test('Phase 09: Watch detail components exist, contain no sample board strings, and are wired in Library.jsx', () => {
  const files = [
    'src/views/library/pc/phase-09-watch-detail/pc-watch-detail.css',
    'src/views/library/pc/phase-09-watch-detail/PcMovieDetail.jsx',
    'src/views/library/pc/phase-09-watch-detail/PcGameDetail.jsx',
    'src/views/library/pc/phase-09-watch-detail/PcPodcastDetail.jsx',
  ]
  for (const rel of files) {
    assert.equal(fs.existsSync(path.join(root, rel)), true, `Missing ${rel}`)
  }

  const movieSrc = fs.readFileSync(path.join(root, 'src/views/library/pc/phase-09-watch-detail/PcMovieDetail.jsx'), 'utf8')
  const gameSrc = fs.readFileSync(path.join(root, 'src/views/library/pc/phase-09-watch-detail/PcGameDetail.jsx'), 'utf8')
  const podcastSrc = fs.readFileSync(path.join(root, 'src/views/library/pc/phase-09-watch-detail/PcPodcastDetail.jsx'), 'utf8')
  const libSrc = fs.readFileSync(path.join(root, 'src/views/Library.jsx'), 'utf8')

  assert.equal(movieSrc.includes('The Long Way Home'), false)
  assert.equal(movieSrc.includes('Maya Collins'), false)
  assert.equal(gameSrc.includes('Monster Hunter Wild Ascendance'), false)
  assert.equal(podcastSrc.includes('Late Night Builds'), false)

  for (const name of [
    'PcVideoDetail',
    'PcArticleDetail',
    'PcBookDetail',
    'PcNoteDetail',
    'PcMovieDetail',
    'PcGameDetail',
    'PcPodcastDetail',
    'LibraryDetailModal',
  ]) {
    assert.equal(libSrc.includes(name), true, `Library.jsx missing ${name}`)
  }
})
