import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const memory = new Map()
const mockStorage = {
  getItem: (k) => (memory.has(k) ? memory.get(k) : null),
  setItem: (k, v) => { memory.set(k, String(v)) },
  removeItem: (k) => memory.delete(k),
  clear: () => { memory.clear() },
}
globalThis.localStorage = mockStorage
globalThis.window = { localStorage: mockStorage }

const {
  PHOTOS_PAGE_SIZE,
  PHOTO_THUMB_MAX_CONCURRENT,
  buildFolderChips,
  clampGridDensity,
  computeNextGridDensity,
  createThumbnailLoader,
  cycleGridDensity,
  folderMatches,
  loadPhotosPage,
  mergePhotoPages,
  normalizeFolderName,
  normalizePhotoItem,
  resolveDateBucket,
  sortAndGroupPhotosByDate,
} = await import('../src/mobile/phase3/photosBridge.js')

test('normalizeFolderName merges Download/Downloads and discovers custom folders', () => {
  assert.equal(normalizeFolderName('Download', 'Download/shot.jpg', 'image'), 'Downloads')
  assert.equal(normalizeFolderName('Downloads', 'Downloads/shot.jpg', 'image'), 'Downloads')
  assert.equal(normalizeFolderName('', 'Download/Subfolder/img.png', 'image'), 'Downloads')
  assert.equal(normalizeFolderName('Camera', 'DCIM/Camera/img.jpg', 'image'), 'Camera')
  assert.equal(normalizeFolderName('Screenshots', 'Pictures/Screenshots/s.png', 'image'), 'Screenshots')
  assert.equal(normalizeFolderName('WhatsApp Images', 'Android/media/WhatsApp/img.jpg', 'image'), 'WhatsApp Images')
})

test('sortAndGroupPhotosByDate sorts descending by dateTaken || modified and groups into chronological headers', () => {
  const now = new Date(2026, 11, 25, 16, 0, 0).getTime() // Dec 25, 2026
  const todayTs = new Date(2026, 11, 25, 10, 30, 0).getTime()
  const yesterdayTs = new Date(2026, 11, 24, 18, 15, 0).getTime()
  const weekTs = new Date(2026, 11, 21, 9, 0, 0).getTime()
  const olderTs = new Date(2026, 10, 12, 14, 0, 0).getTime() // Nov 2026

  assert.equal(resolveDateBucket(todayTs, now).label, 'Today')
  assert.equal(resolveDateBucket(yesterdayTs, now).label, 'Yesterday')
  assert.equal(resolveDateBucket(weekTs, now).label, 'This week')
  assert.equal(resolveDateBucket(olderTs, now).label, 'November 2026')

  const raw = [
    normalizePhotoItem({ id: '1', name: 'old.jpg', dateTaken: olderTs, bucket: 'Camera' }, 0, now),
    normalizePhotoItem({ id: '2', name: 'today.jpg', dateTaken: todayTs, bucket: 'Camera' }, 1, now),
    normalizePhotoItem({ id: '3', name: 'week.jpg', modified: weekTs, bucket: 'Download' }, 2, now),
    normalizePhotoItem({ id: '4', name: 'yest.jpg', dateTaken: yesterdayTs, bucket: 'Screenshots' }, 3, now),
  ]

  const { sortedItems, groups } = sortAndGroupPhotosByDate(raw, now)
  assert.deepEqual(
    sortedItems.map((p) => p.nativeId),
    ['2', '4', '3', '1']
  )
  assert.deepEqual(
    groups.map((g) => g.label),
    ['Today', 'Yesterday', 'This week', 'November 2026']
  )
})

test('buildFolderChips prioritizes All Photos, Downloads, Camera, Screenshots, Videos and appends discovered albums', () => {
  const items = [
    normalizePhotoItem({ id: '1', name: 'a.jpg', bucket: 'Download', kind: 'image' }, 0),
    normalizePhotoItem({ id: '2', name: 'b.mp4', bucket: 'Movies', kind: 'video' }, 1),
  ]
  const albums = [
    { name: 'Camera', count: 312 },
    { name: 'Download', count: 14 },
    { name: 'Downloads', count: 6 },
    { name: 'WhatsApp Images', count: 88 },
    { name: 'Screenshots', count: 45 },
  ]
  const chips = buildFolderChips(albums, items, 465)
  assert.deepEqual(
    chips.slice(0, 5).map((c) => c.label),
    ['All Photos', 'Downloads', 'Camera', 'Screenshots', 'Videos']
  )
  assert.equal(chips[0].count, 465)
  assert.equal(chips[1].count, 20)
  assert.equal(chips[5].label, 'WhatsApp Images')
  assert.equal(chips[5].count, 88)

  assert.equal(folderMatches(items[0], 'downloads'), true)
  assert.equal(folderMatches(items[1], 'videos'), true)
  assert.equal(folderMatches(items[0], 'camera'), false)
})

test('loadPhotosPage paginates with offset and merges without duplicates', async () => {
  const calls = []
  const fakeExecute = async (op, payload) => {
    calls.push({ op, payload })
    const start = payload.offset
    return {
      items: [
        { id: String(start + 1), name: `IMG_${start + 1}.jpg`, modified: 1766600000000 - start, bucket: 'Camera', kind: 'image' },
        { id: String(start + 2), name: `IMG_${start + 2}.jpg`, modified: 1766590000000 - start, bucket: 'Download', kind: 'image' },
      ],
      albums: [{ name: 'Camera', count: 3 }, { name: 'Download', count: 1 }],
      total: 4,
      filteredTotal: 4,
      offset: start,
      hasMore: start + 2 < 4,
      limited: false,
      mediaFull: true,
    }
  }

  const p1 = await loadPhotosPage({ offset: 0, limit: PHOTOS_PAGE_SIZE, album: '', executeFn: fakeExecute, isNative: true })
  const p2 = await loadPhotosPage({ offset: 2, limit: PHOTOS_PAGE_SIZE, album: '', executeFn: fakeExecute, isNative: true })

  assert.equal(calls.length, 2)
  assert.equal(calls[0].op, 'photos.list')
  assert.equal(calls[0].payload.offset, 0)
  assert.equal(calls[1].payload.offset, 2)
  assert.equal(p1.hasMore, true)
  assert.equal(p2.hasMore, false)

  const merged = mergePhotoPages(p1.items, [...p1.items, ...p2.items])
  assert.equal(merged.length, 4)
})

test('createThumbnailLoader caps concurrency at 4 and evicts LRU entries cleanly', async () => {
  let currentActive = 0
  let observedPeak = 0
  const loader = createThumbnailLoader({
    maxConcurrent: PHOTO_THUMB_MAX_CONCURRENT,
    maxCacheEntries: 3,
    executeFn: async (_op, { id }) => {
      currentActive += 1
      if (currentActive > observedPeak) observedPeak = currentActive
      await new Promise((r) => setTimeout(r, 8))
      currentActive -= 1
      return { ok: true, dataUrl: `data:image/jpeg;base64,${id}` }
    },
  })

  const urls = await Promise.all(
    ['1', '2', '3', '4', '5', '6', '7', '8'].map((id) => loader.requestThumbnail(id, 220))
  )
  assert.equal(urls.length, 8)
  assert.ok(observedPeak <= 4, `Expected peak concurrency <= 4, got ${observedPeak}`)
  assert.equal(loader.stats().peakActive <= 4, true)
  assert.equal(loader.stats().cacheSize, 3)

  // Cached hit returns immediately
  const cached = loader.getCached('8', 220)
  assert.equal(cached, 'data:image/jpeg;base64,8')
  loader.clear()
})

test('grid density clamping, cycling, and pinch-to-zoom transitions cover 2..5 columns', () => {
  assert.equal(clampGridDensity(1), 2)
  assert.equal(clampGridDensity(3), 3)
  assert.equal(clampGridDensity(9), 5)

  assert.equal(cycleGridDensity(2), 3)
  assert.equal(cycleGridDensity(3), 4)
  assert.equal(cycleGridDensity(4), 5)
  assert.equal(cycleGridDensity(5), 2)

  // Pinch outward (zoom in) decreases columns; pinch inward (zoom out) increases columns
  assert.equal(computeNextGridDensity(4, 1.25), 3)
  assert.equal(computeNextGridDensity(2, 1.35), 2)
  assert.equal(computeNextGridDensity(3, 0.78), 4)
  assert.equal(computeNextGridDensity(5, 0.7), 5)
  assert.equal(computeNextGridDensity(4, 1.05), 4)
})

test('PhotosScreen, PhotoPreviewSheet, and phase3.css implement required contracts and accessibility', () => {
  const photosSrc = readFileSync(new URL('../src/mobile/phase3/PhotosScreen.jsx', import.meta.url), 'utf8')
  const previewSrc = readFileSync(new URL('../src/mobile/phase3/PhotoPreviewSheet.jsx', import.meta.url), 'utf8')
  const phase3Css = readFileSync(new URL('../src/mobile/phase3/phase3.css', import.meta.url), 'utf8')

  // Preserved contract from mobile-phase4-control.test.mjs
  assert.ok(photosSrc.includes('Always allow all'))

  // Long-press 380ms + movement cancel + enters selectionMode + selects pressed item + opens preview
  assert.ok(photosSrc.includes('380'))
  assert.ok(photosSrc.includes('dist > 10'))
  assert.ok(photosSrc.includes('setSelectionMode(true)'))
  assert.ok(photosSrc.includes('setPreviewItemId(item.id)'))
  assert.ok(photosSrc.includes('m3-photo-check'))
  assert.ok(photosSrc.includes('is-unselected'))

  // Performance & rendering attributes
  assert.ok(photosSrc.includes('decoding="async"'))
  assert.ok(photosSrc.includes('IntersectionObserver'))
  assert.ok(photosSrc.includes('--m3-photo-cols'))
  assert.ok(photosSrc.includes('onTouchStart={handleGridTouchStart}'))
  assert.ok(photosSrc.includes('onWheel={handleGridWheel}'))

  // PhotoPreviewSheet controls
  assert.ok(previewSrc.includes('Previous photo'))
  assert.ok(previewSrc.includes('Next photo'))
  assert.ok(previewSrc.includes('Close preview'))
  assert.ok(previewSrc.includes('aria-pressed={selected}'))

  // CSS density grid, square aspect-ratio, content-visibility, and reduced-motion guards
  assert.ok(phase3Css.includes('repeat(var(--m3-photo-cols, 4), minmax(0, 1fr))'))
  assert.ok(phase3Css.includes('aspect-ratio: 1 / 1'))
  assert.ok(phase3Css.includes('content-visibility: auto'))
  assert.ok(phase3Css.includes("[data-mobile-reduced-motion='on']"))
  assert.ok(phase3Css.includes('prefers-reduced-motion: reduce'))
  assert.ok(!phase3Css.includes('height: 86px'))
})
