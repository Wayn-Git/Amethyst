import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  calculateContextBounds,
  collectPlaceLocations,
  buildGeocodeQuery,
  filterPlaceActions,
} from '../src/mobile/components/library/map/geoEngine.js'
import {
  buildSyntheticEntityItem,
  applyNestedEntityPatch,
} from '../src/mobile/components/library/entityDedup.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(__dirname, '..')
const readSrc = (relPath) => fs.readFileSync(path.join(webRoot, relPath), 'utf8')

test('calculateContextBounds([]) returns neutral world fallback without Pune city bias', () => {
  const result = calculateContextBounds([])
  assert.equal(result.type, 'empty')
  assert.notDeepEqual(result.center, [73.8567, 18.5204])
  assert.deepEqual(result.center, [0, 20])
  assert.equal(result.initialZoom, 1.5)
  assert.equal(result.bounds, null)
})

test('buildGeocodeQuery uses structured place identifiers and ignores item.notes and long item.text', () => {
  const item = {
    title: 'Kissa Coffee',
    location: 'Shibuya, Tokyo',
    notes: 'Remember to order the matcha basque cheesecake before 4pm',
    text: 'This is a very long Instagram caption talking about my trip to Japan and all the cool vibes we had last summer in the rain.',
    entity: {
      subtitle: 'Specialty Coffee',
    },
  }
  const attributes = {
    location: '1-2-3 Jinnan, Shibuya-ku, Tokyo',
  }

  const query = buildGeocodeQuery(item, attributes)
  assert.ok(query.includes('1-2-3 Jinnan, Shibuya-ku, Tokyo'))
  assert.ok(query.includes('Kissa Coffee'))
  assert.ok(!query.includes('matcha basque cheesecake'))
  assert.ok(!query.includes('very long Instagram caption'))
})

test('buildGeocodeQuery falls back to item.title + entity.subtitle and skips bare URLs/handles', () => {
  const urlOnlyItem = {
    title: 'https://www.instagram.com/reel/C9xyz/',
    notes: 'Cool spot',
    entity: { subtitle: '@foodie_guide' },
  }
  assert.equal(buildGeocodeQuery(urlOnlyItem, {}), '')

  const namedItem = {
    title: 'Balthazar',
    notes: 'Private dinner note',
    entity: { subtitle: 'SoHo, New York' },
  }
  const q = buildGeocodeQuery(namedItem, {})
  assert.ok(q.includes('Balthazar'))
  assert.ok(q.includes('SoHo, New York'))
  assert.ok(!q.includes('Private dinner note'))
})

test('filterPlaceActions drops post/self/social URLs and preserves real venue links', () => {
  const item = {
    url: 'https://www.instagram.com/reel/ABC123/?igsh=xyz',
    savedFrom: {
      url: 'https://x.com/traveler/status/1234567890',
    },
  }
  const actions = [
    { label: 'Original post', url: 'https://instagram.com/reel/ABC123/' },
    { label: 'Source tweet', url: 'https://x.com/traveler/status/1234567890?s=20' },
    { label: 'Reddit thread', url: 'https://www.reddit.com/r/travel/comments/abc/spot/' },
    { label: 'TikTok clip', url: 'https://www.tiktok.com/@user/video/999' },
    { label: 'Threads post', url: 'https://www.threads.net/@user/post/123' },
    { label: 'Twitter link', url: 'https://twitter.com/foo/status/1' },
    { label: 'Official Website', url: 'https://kissacoffee.jp' },
    { label: 'View Menu', url: 'https://kissacoffee.jp/menu' },
    { label: 'Book a Table', url: 'https://resy.com/cities/ny/balthazar' },
    { label: 'Invalid', url: 'javascript:alert(1)' },
  ]

  const filtered = filterPlaceActions(actions, item)
  assert.deepEqual(
    filtered.map((a) => a.label),
    ['Official Website', 'View Menu', 'Book a Table'],
  )
})

test('collectPlaceLocations gathers primary item and coordinate-bearing place resources and overview_block places/items', () => {
  const item = {
    id: 'place-main',
    title: 'Ichiran Shibuya',
    latitude: 35.6612,
    longitude: 139.7011,
    location: 'Shibuya, Tokyo',
    extra_data: {
      overview_block: {
        type: 'places_and_tips',
        places: [
          {
            name: 'Fuglen Tokyo',
            location: 'Tomigaya, Shibuya',
            latitude: 35.6675,
            longitude: 139.6904,
          },
          {
            name: 'Unlocated Spot',
            location: 'Somewhere in Tokyo',
          },
        ],
        items: [
          {
            id: 'ent-1',
            title: 'Koffee Mameya',
            kind: 'place',
            entity_data: {
              location: 'Omotesando, Tokyo',
              latitude: 35.6661,
              longitude: 139.7107,
            },
          },
          {
            id: 'ent-2',
            title: 'Lost in Translation',
            kind: 'movie',
            latitude: 35.69,
            longitude: 139.7,
          },
        ],
      },
    },
  }

  const resources = [
    {
      type: 'restaurant',
      name: 'Afuri Harajuku',
      detail: 'Yuzu ramen',
      url: 'https://www.google.com/maps/place/Afuri/@35.6708,139.7042,17z',
    },
    {
      type: 'place',
      name: 'Ichiran Shibuya',
      latitude: 35.6612,
      longitude: 139.7011,
    },
    {
      type: 'article',
      name: 'Tokyo Guide',
      url: 'https://example.com/tokyo',
    },
  ]

  const locs = collectPlaceLocations(item, resources)
  assert.equal(locs.length, 4)
  assert.deepEqual(
    locs.map((l) => l.title),
    ['Ichiran Shibuya', 'Afuri Harajuku', 'Fuglen Tokyo', 'Koffee Mameya'],
  )
  assert.deepEqual(locs[0].coords, [35.6612, 139.7011])
  assert.deepEqual(locs[1].coords, [35.6708, 139.7042])
  assert.deepEqual(locs[2].coords, [35.6675, 139.6904])
  assert.deepEqual(locs[3].coords, [35.6661, 139.7107])
})

test('AmethystMap and PlaceScreen source contracts enforce expand modal, clean notes, and safe navigation', () => {
  const mapSrc = readSrc('src/mobile/components/library/map/AmethystMap.jsx')
  const placeSrc = readSrc('src/mobile/components/library/PlaceScreen.jsx')

  // AmethystMap expand button & no unguarded target="_blank"
  assert.ok(mapSrc.includes('onExpand'), 'AmethystMap must accept onExpand')
  assert.ok(mapSrc.includes('amethyst-map-expand-btn'), 'AmethystMap must render expand button class')
  assert.ok(!mapSrc.includes('target="_blank"'), 'AmethystMap must not render unguarded target="_blank" anchors')

  // PlaceScreen props, unlocated hero, fullscreen modal, Saved from, and clean notes
  assert.ok(placeSrc.includes('onOpenLink'), 'PlaceScreen must accept onOpenLink')
  assert.ok(placeSrc.includes('onBackToParent'), 'PlaceScreen must accept onBackToParent')
  assert.ok(placeSrc.includes('openUrl'), 'PlaceScreen must import openUrl fallback')
  assert.ok(placeSrc.includes('Location pin unavailable'), 'PlaceScreen must show unlocated hero copy')
  assert.ok(placeSrc.includes('Search in Maps'), 'PlaceScreen must show Search in Maps action when unlocated')
  assert.ok(placeSrc.includes('AnimatePresence'), 'PlaceScreen must render AnimatePresence modal')
  assert.ok(placeSrc.includes('Saved from'), 'PlaceScreen must render Saved from section')
  assert.ok(placeSrc.includes('filterPlaceActions'), 'PlaceScreen must filter actions')
  assert.ok(placeSrc.includes('buildGeocodeQuery'), 'PlaceScreen must use buildGeocodeQuery')
  assert.ok(placeSrc.includes('collectPlaceLocations'), 'PlaceScreen must use collectPlaceLocations')
  assert.ok(!placeSrc.includes('target="_blank"'), 'PlaceScreen must not render unguarded target="_blank" anchors')

  // Notes must never leak into effectiveLocation or geocoding query
  assert.ok(
    !placeSrc.includes('item?.notes, item?.text') && !placeSrc.includes('item.notes.length'),
    'PlaceScreen must not use item.notes in geocoding or effectiveLocation',
  )
  assert.ok(placeSrc.includes('[item?.id, item?.notes]'), 'PlaceScreen draft reset must track item.notes')

  const placeCss = readSrc('src/mobile/components/library/place.css')
  assert.ok(
    placeCss.includes('.pl-fullscreen-modal .amethyst-map-compass'),
    'place.css must offset fullscreen map compass past the close button',
  )

  const savingSrc = readSrc('src/mobile/components/library/SavingBanners.jsx')
  assert.ok(!savingSrc.includes("'Saved as plain link'"), 'SavingBanners must not write placeholder text into notes')
  assert.ok(!savingSrc.includes("notes: tier1.caption || ''"), 'SavingBanners must not copy caption into notes')
})

test('collectPlaceLocations extracts overview_block.items coordinates stored in entity_data.attributes.coordinates', () => {
  const item = {
    id: 'place-attr-1',
    title: 'Tokyo Coffee Roundup',
    extra_data: {
      overview_block: {
        type: 'entity_checklist',
        list_kind: 'place',
        items: [
          {
            id: 'cafe-1',
            title: 'Bear Pond Espresso',
            kind: 'place',
            entity_data: {
              attributes: {
                location: 'Shimokitazawa, Tokyo',
                coordinates: '35.6619, 139.6673',
              },
            },
          },
        ],
      },
    },
  }

  const locs = collectPlaceLocations(item, [])
  assert.equal(locs.length, 1)
  assert.equal(locs[0].title, 'Bear Pond Espresso')
  assert.deepEqual(locs[0].coords, [35.6619, 139.6673])
  assert.equal(locs[0].address, 'Shimokitazawa, Tokyo')
})

test('nested entity navigation and PlaceScreen geocoding isolate parent coordinates, location, progress, and notes', () => {
  const parentItem = {
    id: 42,
    backend_id: 42,
    title: 'Best Cafes Around the World',
    url: 'https://instagram.com/reel/XYZ999',
    latitude: 48.8566,
    longitude: 2.3522,
    lat: 48.8566,
    lng: 2.3522,
    location: 'Paris, France',
    progress: 'done',
    notes: 'Parent post note about Paris',
    extra_data: {
      overview_block: {
        type: 'entity_checklist',
        list_kind: 'place',
        items: [
          {
            id: 'ent-tokyo',
            title: 'Kissa Coffee',
            kind: 'place',
            entity_data: {
              attributes: { location: 'Shibuya, Tokyo' },
            },
          },
        ],
      },
    },
  }

  const built = buildSyntheticEntityItem(parentItem, {
    id: 'ent-tokyo',
    title: 'Kissa Coffee',
    kind: 'place',
    entity: {
      title: 'Kissa Coffee',
      category: 'place',
      attributes: { location: 'Shibuya, Tokyo' },
    },
  })

  assert.equal(built.item.synthetic, true)
  assert.equal(built.item.latitude, null)
  assert.equal(built.item.longitude, null)
  assert.equal(built.item.lat, null)
  assert.equal(built.item.lng, null)
  assert.equal(built.item.location, 'Shibuya, Tokyo')
  assert.equal(built.item.progress, 'unstarted')
  assert.equal(built.item.notes, '')
  assert.equal(built.item.overview_block, undefined)

  // Simulate nested PlaceScreen geocoding + child notes/status update
  const geoUpdated = applyNestedEntityPatch(parentItem, built, {
    latitude: 35.6612,
    longitude: 139.7011,
    location: '1-2-3 Jinnan, Shibuya, Tokyo',
  })
  assert.equal(geoUpdated.nextActiveEntityScreen.item.latitude, 35.6612)
  assert.equal(geoUpdated.parentPatch.latitude, undefined)
  assert.equal(geoUpdated.parentPatch.longitude, undefined)
  assert.equal(geoUpdated.parentPatch.location, undefined)
  assert.equal(geoUpdated.remotePatch.latitude, undefined)
  assert.equal(geoUpdated.remotePatch.longitude, undefined)
  assert.equal(geoUpdated.remotePatch.location, undefined)
  assert.equal(geoUpdated.parentPatch.overview_block.items[0].latitude, 35.6612)
  assert.equal(geoUpdated.parentPatch.overview_block.items[0].longitude, 139.7011)

  const noteUpdated = applyNestedEntityPatch(
    { ...parentItem, ...geoUpdated.parentPatch },
    geoUpdated.nextActiveEntityScreen,
    { notes: 'Try the pour over', progress: 'in_progress' },
  )
  assert.equal(noteUpdated.parentPatch.notes, undefined)
  assert.equal(noteUpdated.parentPatch.progress, undefined)
  assert.equal(noteUpdated.remotePatch.notes, undefined)
  assert.equal(noteUpdated.remotePatch.progress, undefined)
  assert.equal(noteUpdated.parentPatch.overview_block.items[0].user_notes, 'Try the pour over')
  assert.equal(noteUpdated.parentPatch.overview_block.items[0].progress, 'in_progress')

  // Unmatched resource entity should not write any parent patch
  const resourceBuilt = buildSyntheticEntityItem(parentItem, {
    title: 'Random Unlisted Cafe',
    kind: 'place',
  })
  const unmatchedUpdate = applyNestedEntityPatch(parentItem, resourceBuilt, {
    latitude: 35.0,
    longitude: 135.0,
    notes: 'Should stay local to activeEntityScreen',
  })
  assert.equal(unmatchedUpdate.parentPatch, null)
  assert.equal(unmatchedUpdate.remotePatch, null)
  assert.equal(unmatchedUpdate.nextActiveEntityScreen.item.latitude, 35.0)
})
