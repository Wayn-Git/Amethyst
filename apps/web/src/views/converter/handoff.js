/**
 * Client-side file router and IndexedDB one-time handoff ("Drop anything").
 *
 * - Never reads file contents or uploads anything during detection/staging.
 * - Uses only file.name and file.type against the 7-tier priority list.
 * - Stages a single File object in IndexedDB `jellykit_handoff_v1` under key
 *   `'pending'` for 2 minutes (120000 ms).
 */

export const HANDOFF_DB_NAME = 'jellykit_handoff_v1'
export const HANDOFF_DB_VERSION = 1
export const HANDOFF_STORE_NAME = 'files'
export const HANDOFF_KEY = 'pending'
export const HANDOFF_LIFETIME_MS = 120000
export const CATALOG_CACHE_KEY = 'jk_cat_cache_v4'

export const HANDOFF_TOOL_LABELS = {
  'pdf-merge': 'PDF Merge',
  'pdf-split': 'PDF Split',
  'pdf-inspector': 'PDF Inspector',
  'file-hash': 'File Hash',
  'photo-editor': 'Photo Editor',
  'image-compress': 'Image Compress',
  'image-convert': 'Image Convert',
  'images-to-pdf': 'Images to PDF',
  'json-studio': 'JSON Studio',
  'json-diff': 'JSON Diff',
  'csv-studio': 'CSV Studio',
  'word-counter': 'Word Counter',
  'zip-tool': 'ZIP Extractor',
  'diff-checker': 'Diff Checker',
  'text-cleaner': 'Text Cleaner',
  base64: 'Base64 Encoder',
  'file-inspector': 'File Inspector',
  'zip-create': 'ZIP Creator',
}

/** Map handoff tool slugs to Amethyst Converter studio views & optional sub-tabs. */
export const STUDIO_ROUTE_MAP = {
  'pdf-merge': { view: 'pdf-tools', tab: 'merge' },
  'pdf-split': { view: 'pdf-tools', tab: 'split' },
  'pdf-inspector': { view: 'pdf-tools', tab: 'to-word' },
  'photo-editor': { view: 'image-resizer' },
  'image-compress': { view: 'image-resizer' },
  'image-convert': { view: 'image-resizer' },
  'images-to-pdf': { view: 'pdf-tools', tab: 'from-images' },
  'json-studio': { view: 'code-formatter', lang: 'json' },
  'json-diff': { view: 'code-formatter', lang: 'json' },
  'csv-studio': { view: 'text-tools' },
  'word-counter': { view: 'text-tools' },
  'diff-checker': { view: 'text-tools' },
  'text-cleaner': { view: 'text-tools' },
  base64: { view: 'text-tools' },
  'zip-tool': { view: 'client-zip-extract' },
  'zip-create': { view: 'client-zip-create' },
  'file-hash': { view: 'client-hash' },
  'file-inspector': { view: 'client-inspector' },
}

export function isImageFile(file) {
  const name = (file?.name || '').toLowerCase()
  const mime = (file?.type || '').toLowerCase()
  return mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg|ico)$/.test(name)
}

/**
 * 7-tier priority file-type detection using only file.name and file.type.
 * Strict top-to-bottom order; first match wins.
 */
export function suggestForFile(file) {
  const name = (file?.name || '').toLowerCase()
  const mime = (file?.type || '').toLowerCase()

  if (mime.includes('pdf') || name.endsWith('.pdf')) {
    return {
      label: 'PDF Document',
      tools: ['pdf-merge', 'pdf-split', 'pdf-inspector', 'file-hash'],
    }
  }
  if (isImageFile(file)) {
    return {
      label: 'Image File',
      tools: ['photo-editor', 'image-compress', 'image-convert', 'images-to-pdf'],
    }
  }
  if (name.endsWith('.json') || mime.includes('json')) {
    return {
      label: 'JSON Data',
      tools: ['json-studio', 'json-diff', 'file-hash'],
    }
  }
  if (name.endsWith('.csv') || name.endsWith('.tsv') || mime.includes('csv')) {
    return {
      label: 'CSV / Table',
      tools: ['csv-studio', 'word-counter', 'file-hash'],
    }
  }
  if (name.endsWith('.zip') || mime.includes('zip')) {
    return {
      label: 'ZIP Archive',
      tools: ['zip-tool', 'file-hash'],
    }
  }
  if (
    mime.startsWith('text/') ||
    /\.(txt|md|js|ts|css|html|xml|yaml|yml|log)$/.test(name)
  ) {
    return {
      label: 'Text / Code File',
      tools: ['word-counter', 'diff-checker', 'text-cleaner', 'base64'],
    }
  }
  return {
    label: 'Local File',
    tools: ['file-inspector', 'zip-create', 'file-hash'],
  }
}

export function getCachedCatalogTools() {
  try {
    const raw = window.sessionStorage?.getItem(CATALOG_CACHE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function findTool(slug, catalogTools = [], staged = false) {
  const match = Array.isArray(catalogTools)
    ? catalogTools.find((t) => t?.slug === slug || t?.id === slug)
    : null
  const basePath = match?.path || `/tools/${slug}`
  const path = staged ? `${basePath}?handoff=1` : basePath
  const name = match?.name || HANDOFF_TOOL_LABELS[slug] || slug
  return { slug, name, path }
}

let purgeTimerId = null

function openHandoffDb() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    const req = window.indexedDB.open(HANDOFF_DB_NAME, HANDOFF_DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(HANDOFF_STORE_NAME)) {
        db.createObjectStore(HANDOFF_STORE_NAME)
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'))
  })
}

export async function purgeExpiredHandoff() {
  try {
    const db = await openHandoffDb()
    await new Promise((resolve) => {
      const tx = db.transaction(HANDOFF_STORE_NAME, 'readwrite')
      const store = tx.objectStore(HANDOFF_STORE_NAME)
      const getReq = store.get(HANDOFF_KEY)
      getReq.onsuccess = () => {
        const rec = getReq.result
        if (rec && Date.now() - rec.at >= HANDOFF_LIFETIME_MS) {
          store.delete(HANDOFF_KEY)
        }
      }
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        resolve()
      }
    })
  } catch {
    // Ignore storage errors during background purge
  }
}

export async function saveHandoffFile(file, tools) {
  const db = await openHandoffDb()
  await new Promise((resolve, reject) => {
    const tx = db.transaction(HANDOFF_STORE_NAME, 'readwrite')
    const store = tx.objectStore(HANDOFF_STORE_NAME)
    store.put(
      {
        file,
        name: file.name,
        type: file.type,
        tools,
        at: Date.now(),
      },
      HANDOFF_KEY
    )
    tx.oncomplete = () => {
      db.close()
      resolve()
    }
    tx.onerror = () => {
      db.close()
      reject(tx.error || new Error('Failed to stage handoff file'))
    }
  })

  if (purgeTimerId) {
    window.clearTimeout(purgeTimerId)
  }
  purgeTimerId = window.setTimeout(() => {
    purgeExpiredHandoff()
  }, HANDOFF_LIFETIME_MS)
}

function resolveSlugFromUrl(targetSlug) {
  if (targetSlug) return targetSlug
  const m = window.location.pathname.match(/\/tools\/([^/]+)/)
  return m ? decodeURIComponent(m[1]) : ''
}

/**
 * Tool-side one-time handoff consumption.
 * Verifies ?handoff=1, record existence, <2min age, and tool slug membership.
 */
export async function consumeHandoff(targetSlug) {
  if (typeof window === 'undefined') return null
  const params = new URLSearchParams(window.location.search)
  if (params.get('handoff') !== '1') return null

  const slug = resolveSlugFromUrl(targetSlug)
  if (!slug) return null

  try {
    const db = await openHandoffDb()
    return await new Promise((resolve) => {
      const tx = db.transaction(HANDOFF_STORE_NAME, 'readwrite')
      const store = tx.objectStore(HANDOFF_STORE_NAME)
      const getReq = store.get(HANDOFF_KEY)
      getReq.onsuccess = () => {
        const rec = getReq.result
        if (!rec) {
          resolve(null)
          return
        }
        const expired = Date.now() - rec.at >= HANDOFF_LIFETIME_MS
        const allowed = Array.isArray(rec.tools) && rec.tools.includes(slug)
        if (expired || !allowed) {
          if (expired) store.delete(HANDOFF_KEY)
          resolve(null)
          return
        }
        store.delete(HANDOFF_KEY)
        resolve(rec.file || null)
      }
      getReq.onerror = () => resolve(null)
      tx.oncomplete = () => db.close()
      tx.onerror = () => db.close()
    })
  } catch {
    return null
  }
}

/**
 * Deletes the entire jellykit_handoff_v1 IndexedDB database and clears
 * handoff URL state for privacy erase controls ([data-jk-erase-all]).
 */
export async function eraseAllHandoffStorage() {
  if (purgeTimerId) {
    window.clearTimeout(purgeTimerId)
    purgeTimerId = null
  }
  if (typeof window === 'undefined') return
  try {
    window.localStorage?.removeItem('jk_prefs')
  } catch { }
  try {
    await new Promise((resolve) => {
      if (!window.indexedDB) {
        resolve()
        return
      }
      const req = window.indexedDB.deleteDatabase(HANDOFF_DB_NAME)
      req.onsuccess = () => resolve()
      req.onerror = () => resolve()
      req.onblocked = () => resolve()
    })
  } catch { }
}

export async function computeFileHashes(file) {
  const buf = await file.arrayBuffer()
  const digest = async (alg) => {
    const hashBuf = await window.crypto.subtle.digest(alg, buf)
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  }
  const [sha256, sha1] = await Promise.all([digest('SHA-256'), digest('SHA-1')])
  return { sha256, sha1 }
}

if (typeof window !== 'undefined') {
  purgeExpiredHandoff()
  window.JK = {
    ...(window.JK || {}),
    consumeHandoff,
    eraseAllHandoffStorage,
  }
}
