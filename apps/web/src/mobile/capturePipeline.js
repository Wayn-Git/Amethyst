import { safeStorage } from '../lib/storage.js'
import { Filesystem, Directory } from '@capacitor/filesystem'
import { getSecureKey } from './secureStorage.js'
import { computeItemHash, syncItemsBatchToDrive } from './driveSync.js'
import { extractInstagramTier1, extractInstagramShortcode } from './instagramExtractor.js'
import { extractPlatformPost } from './socialExtractor.js'
import { attemptTier2Extraction } from './tier2Extractor.js'
import {
  downloadMediaToDisk,
  uploadToGeminiFilesApi,
  analyzeVideoReel,
  analyzeCarousel,
} from './geminiPipeline.js'
import { loadSavedItemsFromDb, persistSavedItemsToDb } from './storageDb.js'
import { pickFresherLibraryItem } from './libraryMerge.js'

export const SAVED_ITEMS_STORAGE_KEY = 'amethyst_saved_items'
export const MAX_INLINE_VIDEO_BYTES = 15 * 1024 * 1024 // 15MB inline limit

export async function generate240pxWebp(imageUrl) {
  if (!imageUrl) return null
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    const timer = setTimeout(() => {
      img.src = ''
      resolve(null)
    }, 4000)
    img.onload = () => {
      clearTimeout(timer)
      try {
        let width = img.naturalWidth || img.width || 240
        let height = img.naturalHeight || img.height || 240
        const maxDim = 240
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width)
            width = maxDim
          } else {
            width = Math.round((width * maxDim) / height)
            height = maxDim
          }
        }
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, width)
        canvas.height = Math.max(1, height)
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0, width, height)
        const dataUrl = canvas.toDataURL('image/webp', 0.8)
        resolve(dataUrl)
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => {
      clearTimeout(timer)
      resolve(null)
    }
    img.src = imageUrl
  })
}

let pipelineSubscribers = new Set()

/**
 * Subscribe to saved items state updates.
 */
export function subscribePipeline(callback) {
  pipelineSubscribers.add(callback)
  return () => pipelineSubscribers.delete(callback)
}

function notifySubscribers(items) {
  for (const sub of pipelineSubscribers) {
    try {
      sub(items)
    } catch {}
  }
}

let inMemorySavedItems = null
let idbLoadPromise = null
let latestDbPersistPromise = Promise.resolve()
let dbPersistence = {
  load: loadSavedItemsFromDb,
  persist: persistSavedItemsToDb,
}
let hasCustomDbForTest = false

export function _setDbPersistenceForTest(overrides) {
  hasCustomDbForTest = Boolean(overrides && (overrides.load || overrides.persist))
  dbPersistence = {
    load: overrides?.load || loadSavedItemsFromDb,
    persist: overrides?.persist || persistSavedItemsToDb,
  }
  idbLoadPromise = null
  inMemorySavedItems = null
  latestDbPersistPromise = Promise.resolve()
}

/**
 * Wait for any queued IndexedDB saved-items write to finish.
 */
export function flushSavedItemsPersistence() {
  return latestDbPersistPromise
}

/**
 * Initialize saved items from IndexedDB into memory cache.
 */
export async function initCapturePipeline() {
  if (idbLoadPromise) return idbLoadPromise
  idbLoadPromise = (async () => {
    try {
      const fromDb = await dbPersistence.load()
      if (Array.isArray(fromDb) && fromDb.length > 0) {
        inMemorySavedItems = fromDb
        notifySubscribers(inMemorySavedItems)
        return inMemorySavedItems
      }
    } catch {}
    if (inMemorySavedItems === null) {
      inMemorySavedItems = loadSavedItems()
    }
    return inMemorySavedItems || []
  })()
  return idbLoadPromise
}

/**
 * Reload saved items from IndexedDB and merge with in-memory items so
 * MainActivity never overwrites background-worker saves with a stale cache.
 */
export async function refreshSavedItemsFromDb({ loadFromDb = dbPersistence.load } = {}) {
  try {
    await latestDbPersistPromise
  } catch {}

  const currentLocal = loadSavedItems()
  let fromDb = []
  try {
    const loaded = await loadFromDb()
    if (Array.isArray(loaded)) {
      fromDb = loaded
    }
  } catch {}

  if (fromDb.length === 0) {
    return currentLocal
  }

  const byId = new Map()
  for (const entry of currentLocal) {
    if (entry && entry.id != null) {
      byId.set(String(entry.id), entry)
    }
  }
  for (const entry of fromDb) {
    if (!entry || entry.id == null) continue
    const key = String(entry.id)
    if (byId.has(key)) {
      byId.set(key, pickFresherLibraryItem([byId.get(key), entry]))
    } else {
      byId.set(key, entry)
    }
  }

  const merged = Array.from(byId.values())
  inMemorySavedItems = merged
  notifySubscribers(merged)
  return [...merged]
}

/**
 * Load all saved items from persistent storage.
 */
export function loadSavedItems() {
  const raw = safeStorage.getItem(SAVED_ITEMS_STORAGE_KEY)
  const hasIdb = typeof indexedDB !== 'undefined' || hasCustomDbForTest
  if (raw === null && (!hasIdb || inMemorySavedItems === null)) {
    inMemorySavedItems = null
    return []
  }
  if (Array.isArray(inMemorySavedItems)) {
    return [...inMemorySavedItems]
  }
  try {
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        inMemorySavedItems = parsed
        return [...parsed]
      }
    }
  } catch {}

  // Trigger background load from IndexedDB
  if (!idbLoadPromise) {
    initCapturePipeline().catch(() => {})
  }

  return inMemorySavedItems || []
}

/**
 * Persist all items to storage.
 */
export function persistSavedItems(items) {
  const safeItems = Array.isArray(items) ? [...items] : []
  inMemorySavedItems = safeItems

  // Asynchronously save to IndexedDB sequentially (unlimited quota)
  latestDbPersistPromise = latestDbPersistPromise
    .catch(() => {})
    .then(() => dbPersistence.persist(safeItems))
    .catch((err) => {
      console.warn('[Pipeline] Failed persisting saved items to IndexedDB:', err)
      return false
    })

  // Safe fallback mirror in localStorage with thumbnail trimming to protect quota
  try {
    const lightweightItems = safeItems.slice(0, 100).map((it) => {
      // If thumbnail is a large base64 string, drop it from localStorage mirror
      if (typeof it.thumbnail_url === 'string' && it.thumbnail_url.length > 5000) {
        return { ...it, thumbnail_url: null }
      }
      return it
    })
    safeStorage.setItem(SAVED_ITEMS_STORAGE_KEY, JSON.stringify(lightweightItems))
  } catch {}

  notifySubscribers(safeItems)
}

/**
 * Resume any items stuck in 'processing' on app launch.
 */
export function resumePendingPipelineItems(config = {}) {
  const items = loadSavedItems()
  let modified = false
  const updated = items.map((item) => {
    if (item.status === 'processing') {
      modified = true
      console.log(`[Pipeline] Auto-resuming item ${item.id} from status 'processing' -> 'queued'`)
      return {
        ...item,
        status: 'queued',
        progress: 'Resuming after restart…',
      }
    }
    return item
  })

  if (modified) {
    persistSavedItems(updated)
    // Kick off processing for resumed items
    for (const item of updated) {
      if (item.status === 'queued') {
        console.log(`[Pipeline] Triggering processSavedItem for resumed item ${item.id}`)
        processSavedItem(item.id, config).catch((err) =>
          console.warn('[Pipeline] Auto-resume failed for item:', item.id, err)
        )
      }
    }
  }
  return updated
}

/**
 * 1. Write-First Enqueue:
 * Persists URL to local storage in <500ms before any network call.
 * Idempotent by 16-hex hash of canonical URL.
 */
export async function enqueueSave(rawUrl, config = {}) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new Error('Valid URL is required')
  }

  const cleanUrl = rawUrl.trim()
  const id = computeItemHash(cleanUrl)
  const items = loadSavedItems()

  // 1. Deduplication check
  const existing = items.find((i) => i.id === id)
  if (existing) {
    if (existing.status === 'ready' || existing.status === 'processing' || existing.status === 'queued') {
      return existing
    }
  }

  // 2. Write-first immediate persist (<500ms)
  const newItem = {
    id,
    url: cleanUrl,
    canonicalUrl: cleanUrl,
    savedAt: new Date().toISOString(),
    status: 'queued',
    progress: 'Queued for processing…',
    caption: '',
    owner: null,
    music: null,
    mediaType: 'unknown',
    summary: null,
    transcript: null,
    tags: [],
    resources: [],
    slides: [],
    error: null,
  }

  const newItems = [newItem, ...items.filter((i) => i.id !== id)]
  persistSavedItems(newItems)

  // 3. Trigger processing asynchronously
  processSavedItem(id, config).catch((err) => {
    console.error(`[Pipeline] Failed processing ${id}:`, err)
  })

  return newItem
}

/**
 * Execute processing pipeline for an item.
 */
export async function processSavedItem(id, config = {}) {
  const items = loadSavedItems()
  const itemIndex = items.findIndex((i) => i.id === id)
  if (itemIndex === -1) return

  const item = { ...items[itemIndex], status: 'processing', progress: 'Fetching metadata…' }
  items[itemIndex] = item
  persistSavedItems(items)

  const geminiKey = config.geminiKey || await getSecureKey('GEMINI_API_KEY')
  const composioKey = config.composioKey || await getSecureKey('COMPOSIO_API_KEY')
  const spikeFolder = config.spikeFolder || await getSecureKey('SPIKE_DRIVE_FOLDER') || 'amethyst-spike'

  try {
    const isInstagram = /(?:instagram\.com|instagr\.am)\/(?:p|reel|tv|reels)\//i.test(item.url)

    if (isInstagram) {
      // Step 1: Tier 1 Native HTTP fetch to embed (re-resolve fresh at processing time)
      const tier1 = await extractInstagramTier1(item.url)

      if (tier1.status === 'unavailable' || tier1.status === 'error') {
        const shortcode = extractInstagramShortcode(item.url)
        item.status = 'ready'
        item.mediaType = 'video'
        item.embedUrl = shortcode ? `https://www.instagram.com/reel/${shortcode}/embed/` : item.url
        item.caption = item.caption || (shortcode ? `Instagram Reel (${shortcode})` : 'Instagram Reel')
        item.progress = 'Saved with embed player'
        items[itemIndex] = item
        persistSavedItems(items)
        return item
      }

      item.caption = tier1.caption || ''
      item.owner = tier1.owner
      item.music = tier1.music
      item.mediaType = tier1.mediaType
      item.embedUrl = tier1.embedUrl

      // Ensure no CDN URLs are ever persisted on item or owner
      delete item.videoUrl
      delete item.mediaUrl
      delete item.thumbnailUrl
      if (item.owner) {
        delete item.owner.profilePic
      }

      // Set immediate display title from caption first line if missing
      if (!item.title && item.caption) {
        const firstLine = item.caption.trim().split('\n')[0]
        if (firstLine) {
          item.title = firstLine.length > 72 ? firstLine.slice(0, 72) + '…' : firstLine
        }
      }

      // Generate 240px WebP data URL for thumbnail at save time
      const rawThumb = tier1.thumbnailUrl || tier1.displayUrl || (tier1.carouselMedia?.[0]?.displayUrl) || null
      if (rawThumb) {
        try {
          const webpData = await generate240pxWebp(rawThumb)
          if (webpData) {
            item.thumbnail_url = webpData
          }
        } catch (err) {
          console.warn('[Pipeline] WebP generation failed:', err.message)
        }
      }

      // Step 2: Handle Video Reels
      if (tier1.mediaType === 'video') {
        const finalVideoUrl = tier1.videoUrl

        // If video_url is null (licensed music gating), Tier 2 is disabled
        if (!finalVideoUrl) {
          console.log(`[Pipeline] No public videoUrl for ${item.id} (licensed audio). Ending as ready_partial.`)
          item.status = 'ready_partial'
          item.progress = 'Saved with embed playback & music metadata (licensed audio)'
          items[itemIndex] = item
          persistSavedItems(items)

          // Sync partial item to Drive
          if (composioKey) {
            await syncItemsBatchToDrive({ items: [item], folderName: spikeFolder, apiKey: composioKey }).catch(() => {})
          }
          return item
        }

        // Direct video available: download and run Gemini inline
        if (finalVideoUrl && geminiKey) {
          console.log(`[Pipeline] Downloading video for ${item.id} from embed…`)
          item.progress = 'Downloading video…'
          items[itemIndex] = item
          persistSavedItems(items)

          const dl = await downloadMediaToDisk(finalVideoUrl, `${item.id}.mp4`)
          console.log(`[Pipeline] Video downloaded to disk: ${dl.path}`)

          // Enforce 15MB inline limit
          const stat = await Filesystem.stat({
            path: `${item.id}.mp4`,
            directory: Directory.Cache,
          })
          item.mediaSizeBytes = stat.size

          if (stat.size > MAX_INLINE_VIDEO_BYTES) {
            const sizeMB = (stat.size / (1024 * 1024)).toFixed(1)
            console.warn(`[Pipeline] Video size ${sizeMB}MB exceeds 15MB inline limit. Ending as ready_partial.`)
            item.status = 'ready_partial'
            item.progress = `Saved with embed playback (video size ${sizeMB}MB exceeds 15MB limit)`
            item.error = `Video size ${sizeMB}MB exceeds 15MB limit`
            await Filesystem.deleteFile({ path: `${item.id}.mp4`, directory: Directory.Cache }).catch(() => {})
            items[itemIndex] = item
            persistSavedItems(items)

            if (composioKey) {
              await syncItemsBatchToDrive({ items: [item], folderName: spikeFolder, apiKey: composioKey }).catch(() => {})
            }
            return item
          }

          item.progress = 'Reading video from cache…'
          items[itemIndex] = item
          persistSavedItems(items)

          const fileRes = await Filesystem.readFile({
            path: `${item.id}.mp4`,
            directory: Directory.Cache,
          })

          item.progress = 'Analyzing video with Gemini 3.5 Flash Lite…'
          items[itemIndex] = item
          persistSavedItems(items)

          console.log(`[Pipeline] Calling analyzeVideoReel with Gemini 3.5 Flash Lite (inline base64 ${fileRes.data.length} chars)…`)
          const analysis = await analyzeVideoReel({
            inlineData: fileRes.data,
            mimeType: 'video/mp4',
            caption: item.caption,
            music: item.music,
            apiKey: geminiKey,
          })

          if (analysis.title && analysis.title.trim()) {
            item.title = analysis.title.trim()
          }
          item.summary = analysis.summary || ''
          item.transcript = analysis.transcript || ''
          item.tags = analysis.tags || []
          item.resources = analysis.resources || []
          if (finalVideoUrl) item.video_url = finalVideoUrl
          item.status = 'ready'
          item.progress = 'Extraction complete'
          console.log(`[Pipeline] Extraction COMPLETE for ${item.id}. REACHED READY! Summary: "${item.summary}"`)
        } else {
          if (finalVideoUrl) item.video_url = finalVideoUrl
          item.status = 'ready_partial'
          item.progress = 'Saved with metadata & embed playback'
        }
      } else if (tier1.mediaType === 'sidecar') {
        // Step 3: Handle Carousels (base64 inline images)
        const slideChildren = tier1.sidecarChildren || []
        if (slideChildren.length > 0 && geminiKey) {
          item.progress = `Downloading ${slideChildren.length} carousel slides…`
          items[itemIndex] = item
          persistSavedItems(items)

          const downloadedSlides = []
          let totalSlideBytes = 0
          for (let i = 0; i < slideChildren.length; i++) {
            const child = slideChildren[i]
            if (child.displayUrl) {
              const slideName = `${item.id}_slide_${i + 1}.jpg`
              await downloadMediaToDisk(child.displayUrl.replace(/&amp;/g, '&'), slideName)
              const stat = await Filesystem.stat({ path: slideName, directory: Directory.Cache }).catch(() => ({}))
              if (stat.size) totalSlideBytes += stat.size
              const fileRes = await Filesystem.readFile({
                path: slideName,
                directory: Directory.Cache,
              })
              downloadedSlides.push({
                inlineData: fileRes.data,
                mimeType: 'image/jpeg',
                slideIndex: i + 1,
              })
            }
          }
          item.mediaSizeBytes = totalSlideBytes

          item.progress = 'Analyzing carousel slides in one Gemini call…'
          items[itemIndex] = item
          persistSavedItems(items)

          const carouselAnalysis = await analyzeCarousel({
            slideImages: downloadedSlides,
            caption: item.caption,
            apiKey: geminiKey,
          })

          if (carouselAnalysis.title && carouselAnalysis.title.trim()) {
            item.title = carouselAnalysis.title.trim()
          }
          item.slides = carouselAnalysis.slides || []
          item.summary = carouselAnalysis.summary || ''
          item.tags = carouselAnalysis.tags || []
          item.resources = carouselAnalysis.resources || []
          item.status = 'ready'
          item.progress = 'Carousel analysis complete'
        } else {
          item.status = 'ready_partial'
          item.progress = 'Carousel saved with embed playback'
        }
      } else {
        // Single image: treat as a 1-slide carousel
        const singleImageUrl = (tier1.displayUrl || tier1.thumbnailUrl || '').replace(/&amp;/g, '&')
        if (singleImageUrl && geminiKey) {
          const slideName = `${item.id}_slide_1.jpg`
          await downloadMediaToDisk(singleImageUrl, slideName)
          const stat = await Filesystem.stat({ path: slideName, directory: Directory.Cache }).catch(() => ({}))
          if (stat.size) item.mediaSizeBytes = stat.size
          const fileRes = await Filesystem.readFile({
            path: slideName,
            directory: Directory.Cache,
          })
          item.progress = 'Analyzing image with Gemini 3.5 Flash Lite…'
          items[itemIndex] = item
          persistSavedItems(items)

          const analysis = await analyzeCarousel({
            slideImages: [
              {
                inlineData: fileRes.data,
                mimeType: 'image/jpeg',
                slideIndex: 1,
              },
            ],
            caption: item.caption,
            apiKey: geminiKey,
          })

          if (analysis.title && analysis.title.trim()) {
            item.title = analysis.title.trim()
          }
          item.slides = analysis.slides || []
          item.summary = analysis.summary || ''
          item.tags = analysis.tags || []
          item.resources = analysis.resources || []
          item.status = 'ready'
          item.progress = 'Image analysis complete'
        } else {
          item.status = 'ready_partial'
          item.progress = 'Saved with embed playback'
        }
      }
    } else {
      // Non-Instagram (X/Twitter, Reddit, YouTube, TikTok, Threads, Pinterest, Web):
      item.progress = 'Extracting post metadata…'
      items[itemIndex] = item
      persistSavedItems(items)

      try {
        const extracted = await extractPlatformPost(item.url)
        if (extracted) {
          if (extracted.title) item.title = extracted.title
          if (extracted.author) item.author = extracted.author
          if (extracted.avatarUrl || extracted.authorAvatar) {
            item.author_avatar = extracted.avatarUrl || extracted.authorAvatar
          }
          if (extracted.caption || extracted.text) {
            item.caption = extracted.caption || extracted.text
          }
          if (extracted.text && extracted.text.length > 40) {
            item.summary = extracted.text
          }
          if (extracted.platform || extracted.source) item.source = extracted.platform || extracted.source
          if (extracted.site || extracted.domain) item.domain = extracted.site || extracted.domain
          if (extracted.kind) item.kind = extracted.kind
          if (extracted.mediaType) item.mediaType = extracted.mediaType
          if (extracted.videoUrl) item.video_url = extracted.videoUrl
          if (extracted.embedUrl) item.embedUrl = extracted.embedUrl
          if (Array.isArray(extracted.slideUrls) && extracted.slideUrls.length > 0) {
            item.threads_slides = extracted.slideUrls
          }
          if (Array.isArray(extracted.resources) && extracted.resources.length > 0) {
            item.resources = extracted.resources
          }
          if (Array.isArray(extracted.tags) && extracted.tags.length > 0) {
            item.tags = extracted.tags
          }
          if (extracted.thumbnailUrl) {
            const webpData = await generate240pxWebp(extracted.thumbnailUrl).catch(() => null)
            item.thumbnail_url = webpData || extracted.thumbnailUrl
          }
        }
      } catch (extErr) {
        console.warn('[Pipeline] Universal extractor notice:', extErr?.message || extErr)
      }

      item.status = item.summary || item.caption ? 'ready' : 'ready_partial'
      item.progress = 'Saved'
    }

    // Step 4: Sync to Google Drive via Composio
    if (composioKey) {
      item.progress = 'Syncing to Google Drive…'
      items[itemIndex] = item
      persistSavedItems(items)

      await syncItemsBatchToDrive({
        items: [item],
        folderName: spikeFolder,
        apiKey: composioKey,
      }).catch((err) => {
        console.warn('[DriveSync] Drive sync deferred:', err.message)
      })
    }

    item.progress = 'Ready'
    items[itemIndex] = item
    persistSavedItems(items)
    return item
  } catch (err) {
    console.error('[Pipeline] Error in item processing:', err)
    item.status = 'failed'
    item.error = err.message || 'Processing error'
    item.progress = 'Failed'
    items[itemIndex] = item
    persistSavedItems(items)
    return item
  }
}

