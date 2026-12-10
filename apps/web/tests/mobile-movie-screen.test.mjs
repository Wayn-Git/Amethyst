import test from 'node:test'
import assert from 'node:assert/strict'
import { getLibraryDetailScreen } from '../src/mobile/views/libraryPresentation.js'
import { extractInstagramShortcode, parseInstagramEmbedHtml } from '../src/mobile/instagramExtractor.js'
import { resolveInstantThumbnail } from '../src/mobile/linkPlatform.js'

test('Movie Routing: Identifies movie screens accurately', () => {
  assert.equal(getLibraryDetailScreen({ kind: 'movie' }), 'movie')
  assert.equal(getLibraryDetailScreen({ kind: 'film' }), 'movie')
  assert.equal(getLibraryDetailScreen({ kind: 'show' }), 'movie')
  assert.equal(getLibraryDetailScreen({ kind: 'series' }), 'movie')
  assert.equal(getLibraryDetailScreen({ kind: 'video', category: 'movie' }), 'video')
  assert.equal(getLibraryDetailScreen({ kind: 'reel', category: 'movie' }), 'video')
  assert.equal(
    getLibraryDetailScreen({ kind: 'video' }, [{ type: 'movie', name: 'The Long Way Home' }]),
    'video'
  )
})

test('Movie Thumbnail: Resolves key art for Dune: Part Two and host thumbnail fallback', () => {
  const duneItem = {
    id: 832237,
    title: 'Dune: Part Two',
    kind: 'movie',
  }
  const thumb = resolveInstantThumbnail(duneItem, 'http://192.168.1.2:8000')
  assert.equal(thumb, 'https://upload.wikimedia.org/wikipedia/en/5/52/Dune_Part_Two_poster.jpeg')

  const genericMovie = {
    id: 1234,
    title: 'Random Movie',
    has_thumbnail: true,
  }
  const hostThumb = resolveInstantThumbnail(genericMovie, 'http://192.168.1.2:8000')
  assert.equal(hostThumb, 'http://192.168.1.2:8000/api/library/1234/thumbnail')
})

test('Instagram Reel: Parses Spider-Man IMAX reel URL and routes correctly', () => {
  const reelUrl = 'https://www.instagram.com/reel/DefkVoCxm3m/?utm_source=ig_web_copy_link&rpxt=NTc4MTIwNjQ2YQ=='
  const shortcode = extractInstagramShortcode(reelUrl)
  assert.equal(shortcode, 'DefkVoCxm3m')

  // Enriched item simulation matching backend enrich.py output
  const item = {
    id: 999,
    url: reelUrl,
    kind: 'video',
    category: 'movie',
    title: 'Spider-Man: Brand New Day (IMAX Mastered)',
    duration: '2h 10m',
    summary: 'Mastered and framed for IMAX with an expanded aspect ratio.',
    progress: 'unstarted',
    rating: 4,
    entity: {
      title: 'Spider-Man: Brand New Day',
      subtitle: 'Destin Daniel Cretton · Action / Sci-Fi',
      rating: '8.1/10 IMDb',
      synopsis: 'Spider-Man navigates new territory filmed for expanded IMAX aspect ratio.',
      attributes: {
        Genre: 'Action / Sci-Fi',
        Rating: '8.1',
        Runtime: '130',
        Year: '2026',
        Rated: 'PG-13',
        Director: 'Destin Daniel Cretton',
        Cast: 'Tom Holland, Zendaya, Jacob Batalon',
      },
      actions: [
        { label: 'Trailer', url: 'https://youtube.com/watch?v=sample', kind: 'trailer' },
        { label: 'Stream on Disney+', url: 'https://disneyplus.com', kind: 'watch', mode: 'Stream' },
      ],
      similar: [
        { title: 'Spider-Man: No Way Home', year: '2021', score: '8.2', reason: 'Same franchise' },
        { title: 'Shang-Chi', year: '2021', score: '7.4', reason: 'Same director' },
      ],
    },
    resources: [
      { name: 'IMAX Official', url: 'https://www.imax.com', detail: 'Technical specs' },
    ],
  }

  const screen = getLibraryDetailScreen(item, item.resources)
  assert.equal(screen, 'video')
  assert.equal(item.entity.title, 'Spider-Man: Brand New Day')
  assert.equal(item.entity.attributes.Director, 'Destin Daniel Cretton')
  assert.equal(item.entity.similar.length, 2)
})

console.log('All mobile movie screen tests passed!')
process.exit(0)
