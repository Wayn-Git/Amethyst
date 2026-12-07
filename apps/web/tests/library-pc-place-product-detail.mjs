import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  normalizePlaceData,
  normalizeProductData,
  parseCoordsFromUrl,
  parseStoredCoords,
} from '../src/views/library/pc/phase-10-place-product-detail/placeHelpers.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const phaseDir = path.resolve(__dirname, '../src/views/library/pc/phase-10-place-product-detail')

test('parseCoordsFromUrl extracts coordinates from Google Maps URLs', () => {
  assert.deepEqual(
    parseCoordsFromUrl('https://www.google.com/maps/@35.6762,139.6503,15z'),
    [35.6762, 139.6503],
  )
  assert.deepEqual(
    parseCoordsFromUrl('https://maps.google.com/?q=-33.8688,151.2093'),
    [-33.8688, 151.2093],
  )
  assert.equal(parseCoordsFromUrl('https://example.com/place'), null)
})

test('parseStoredCoords prefers item latitude/longitude then attributes.coordinates', () => {
  assert.deepEqual(
    parseStoredCoords({ latitude: '37.7749', longitude: '-122.4194' }, {}),
    [37.7749, -122.4194],
  )
  assert.deepEqual(
    parseStoredCoords({}, { coordinates: '51.5074, -0.1278' }),
    [51.5074, -0.1278],
  )
})

test('normalizePlaceData omits missing fields cleanly without fake data', () => {
  const minimal = normalizePlaceData({ id: 1, title: 'Neighborhood Bakery', type: 'place' })
  assert.equal(minimal.infoRows.length, 0)
  assert.equal(minimal.coords, null)
  assert.equal(minimal.planContext, null)
  assert.deepEqual(minimal.detailsRows, [{ label: 'Type', value: 'Place' }])

  const full = normalizePlaceData({
    id: 2,
    title: 'Harbor Roasters',
    latitude: 47.6062,
    longitude: -122.3321,
    entity: {
      subtitle: 'Roastery',
      attributes: {
        address: '101 Pier Way',
        hours: '08:00 - 17:00',
        website: 'https://harbor.example',
      },
    },
  })
  assert.equal(full.infoRows.length, 3)
  assert.ok(full.directionsLink.includes('47.6062,-122.3321'))
  assert.ok(full.mapLink.includes('47.6062,-122.3321'))
})

test('normalizeProductData extracts price, stores, and attributes without fake rows', () => {
  const prod = normalizeProductData({
    id: 10,
    title: 'Studio Desk Lamp',
    url: 'https://shop.example/lamp',
    entity: {
      subtitle: 'Lighting',
      attributes: {
        price: '129.00',
        brand: 'Lumen',
        sku: 'LM-42',
      },
      actions: [{ label: 'Direct Store', url: 'https://direct.example/lamp' }],
    },
  })
  assert.equal(prod.price, '$129.00')
  assert.equal(prod.shopRows.length, 2)
  assert.deepEqual(prod.kvRows, [
    { label: 'Brand', value: 'Lumen' },
    { label: 'SKU', value: 'LM-42' },
  ])
})

test('Phase 10 components contain zero board sample strings', () => {
  const files = ['PcPlaceDetail.jsx', 'PcPlacesMap.jsx', 'PcProductDetail.jsx']
  const banned = [
    'Old Town Market',
    '[Street address]',
    '[Opening hours]',
    '[Price]',
    '[Store one]',
    'Setup Tour 2026',
    'Weekend trip ideas',
  ]
  for (const file of files) {
    const src = fs.readFileSync(path.join(phaseDir, file), 'utf8')
    for (const token of banned) {
      assert.equal(src.includes(token), false, `${file} must not contain sample "${token}"`)
    }
  }
})
