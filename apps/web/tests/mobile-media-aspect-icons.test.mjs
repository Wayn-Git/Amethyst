import test from 'node:test'
import assert from 'node:assert/strict'
import {
  extractYoutubeId,
  getYoutubeThumbnail,
  extractInstagramShortcode,
  extractTikTokId,
  getCleanDomain,
  getLinkPlatform,
  resolveInstantThumbnail,
  extractSteamAppId,
  getSteamThumbnail,
  resolveWebOrFallbackThumbnail,
} from '../src/mobile/linkPlatform.js'

test('Link Icons: extractYoutubeId parses standard, short, shorts, and embed formats', () => {
  assert.equal(extractYoutubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ')
  assert.equal(extractYoutubeId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ')
  assert.equal(extractYoutubeId('https://www.youtube.com/shorts/3jZp-U5nN58'), '3jZp-U5nN58')
  assert.equal(extractYoutubeId('https://youtube.com/embed/dQw4w9WgXcQ?autoplay=1'), 'dQw4w9WgXcQ')
  assert.equal(extractYoutubeId('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ')
  assert.equal(extractYoutubeId('https://instagram.com/reel/C89abcdef/'), null)
  assert.equal(extractYoutubeId(null), null)
  assert.equal(extractYoutubeId(''), null)
})

test('Link Icons: getYoutubeThumbnail generates valid quality endpoints', () => {
  assert.equal(
    getYoutubeThumbnail('https://youtu.be/dQw4w9WgXcQ', 'hq'),
    'https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
  )
  assert.equal(
    getYoutubeThumbnail('https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'mq'),
    'https://img.youtube.com/vi/dQw4w9WgXcQ/mqdefault.jpg'
  )
  assert.equal(
    getYoutubeThumbnail('https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'max'),
    'https://img.youtube.com/vi/dQw4w9WgXcQ/maxresdefault.jpg'
  )
})

test('Link Icons: extractInstagramShortcode parses posts, reels, and tv', () => {
  assert.equal(extractInstagramShortcode('https://www.instagram.com/p/DFz12345/'), 'DFz12345')
  assert.equal(extractInstagramShortcode('https://www.instagram.com/reel/C89abcdef/?igsh=123'), 'C89abcdef')
  assert.equal(extractInstagramShortcode('https://instagr.am/tv/XYZ123/'), 'XYZ123')
  assert.equal(extractInstagramShortcode('https://www.youtube.com/watch?v=12345'), null)
})

test('Link Icons: extractTikTokId extracts video ids', () => {
  assert.equal(
    extractTikTokId('https://www.tiktok.com/@creator/video/7123456789012345678'),
    '7123456789012345678'
  )
  assert.equal(
    extractTikTokId('https://www.tiktok.com/@user/video/7123456789012345678?is_from_webapp=1'),
    '7123456789012345678'
  )
  assert.equal(extractTikTokId('https://example.com/not-tiktok'), null)
})

test('Link Icons: getCleanDomain strips protocols, www and paths', () => {
  assert.equal(getCleanDomain('https://www.instagram.com/reel/123/'), 'instagram.com')
  assert.equal(getCleanDomain('http://sub.domain.co.uk/path?q=1'), 'sub.domain.co.uk')
  assert.equal(getCleanDomain('not a url'), '')
})

test('Link Icons: getLinkPlatform distinguishes Instagram and never shows fake YouTube icon', () => {
  const igMeta = getLinkPlatform('https://www.instagram.com/reel/C89abcdef/')
  assert.equal(igMeta.platform, 'instagram')
  assert.equal(igMeta.label, 'Reel')
  assert.notEqual(igMeta.platform, 'youtube')
  assert.notEqual(igMeta.badgeBg, '#FEEAEA')
  assert.notEqual(igMeta.iconColor, '#E32D2D')

  const ytMeta = getLinkPlatform('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  assert.equal(ytMeta.platform, 'youtube')
  assert.equal(ytMeta.label, 'YouTube')
  assert.equal(ytMeta.color, '#FF0000')

  const xMeta = getLinkPlatform('https://x.com/user/status/12345')
  assert.equal(xMeta.platform, 'x')

  const tiktokMeta = getLinkPlatform('https://www.tiktok.com/@user/video/123')
  assert.equal(tiktokMeta.platform, 'tiktok')

  const redditMeta = getLinkPlatform('https://www.reddit.com/r/programming')
  assert.equal(redditMeta.platform, 'reddit')

  const githubMeta = getLinkPlatform('https://github.com/google/amethyst')
  assert.equal(githubMeta.platform, 'github')

  const spotifyMeta = getLinkPlatform('https://open.spotify.com/track/123')
  assert.equal(spotifyMeta.platform, 'spotify')

  assert.equal(getLinkPlatform('', 'tool', 'DLSS 5').platform, 'nvidia')
  assert.equal(getLinkPlatform('', 'game', 'Grand Theft Auto VI').platform, 'rockstar')
  assert.equal(getLinkPlatform('', 'tool', 'RenoDX.4').platform, 'hdr')

  const genericMeta = getLinkPlatform('https://news.ycombinator.com/item?id=123')
  assert.equal(genericMeta.platform, 'web')
  assert.equal(genericMeta.label, 'News')
  assert.ok(genericMeta.faviconUrl.includes('google.com/s2/favicons'))
})

test('Thumbnail Loader: resolveInstantThumbnail prioritizes direct fields and live fallbacks', () => {
  // Direct thumbnail property
  assert.equal(
    resolveInstantThumbnail({ id: '1', thumbnail: 'https://cdn.example.com/thumb.jpg' }),
    'https://cdn.example.com/thumb.jpg'
  )

  // Direct thumbnail_url property
  assert.equal(
    resolveInstantThumbnail({ id: '2', thumbnail_url: 'https://cdn.example.com/url.jpg' }),
    'https://cdn.example.com/url.jpg'
  )

  // YouTube auto-thumbnail extraction without prior thumbnail field
  assert.equal(
    resolveInstantThumbnail({ id: '3', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
    'https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
  )

  // Movie entity poster or backdrop
  assert.equal(
    resolveInstantThumbnail({ id: '4', entity: { poster: 'https://image.tmdb.org/t/p/w500/poster.jpg' } }),
    'https://image.tmdb.org/t/p/w500/poster.jpg'
  )

  // Item with image slide resource
  assert.equal(
    resolveInstantThumbnail({
      id: '5',
      resources: [{ type: 'slide', url: 'https://cdn.example.com/slide1.jpg' }],
    }),
    'https://cdn.example.com/slide1.jpg'
  )

  // Steam game artwork auto-resolution
  assert.equal(
    resolveInstantThumbnail({ id: '7', url: 'https://store.steampowered.com/app/1145350' }),
    'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1145350/header.jpg'
  )

  // Dune key art auto-resolution
  assert.equal(
    resolveInstantThumbnail({ id: '8', title: 'Dune: Part Two' }),
    'https://upload.wikimedia.org/wikipedia/en/5/52/Dune_Part_Two_poster.jpeg'
  )

  // Empty item returns null safely without throwing
  assert.equal(resolveInstantThumbnail({ id: '6' }), null)
  assert.equal(resolveInstantThumbnail(null), null)
})

test('Link Icons: extractSteamAppId and getSteamThumbnail parse Steam store URLs', () => {
  assert.equal(extractSteamAppId('https://store.steampowered.com/app/1145350/Hades_II/'), '1145350')
  assert.equal(extractSteamAppId('https://store.steampowered.com/app/730'), '730')
  assert.equal(extractSteamAppId('https://example.com/not-steam'), null)
  assert.equal(
    getSteamThumbnail('https://store.steampowered.com/app/1145350'),
    'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1145350/header.jpg'
  )
})

test('Thumbnail Loader: resolveWebOrFallbackThumbnail works completely offline without PC', () => {
  // Steam
  assert.equal(
    resolveWebOrFallbackThumbnail({ url: 'https://store.steampowered.com/app/1145350' }),
    'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1145350/header.jpg'
  )
  // YouTube
  assert.equal(
    resolveWebOrFallbackThumbnail({ url: 'https://youtu.be/dQw4w9WgXcQ' }),
    'https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
  )
  // Dune
  assert.equal(
    resolveWebOrFallbackThumbnail({ title: 'Dune: Part Two' }),
    'https://upload.wikimedia.org/wikipedia/en/5/52/Dune_Part_Two_poster.jpeg'
  )
  // Web domain favicon
  assert.equal(
    resolveWebOrFallbackThumbnail({ url: 'https://cooking.nytimes.com/recipes/cacio-e-pepe' }),
    'https://www.google.com/s2/favicons?domain=cooking.nytimes.com&sz=128'
  )
})
