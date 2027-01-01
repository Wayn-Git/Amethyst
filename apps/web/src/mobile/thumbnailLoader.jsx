import React, { useState, useEffect } from 'react'
import { initializeCredentials } from '../lib/credentials.js'
import { api, getAuthToken, appendAuthToken } from '../api.js'
import { safeStorage } from '../lib/storage.js'
import { getResolvedBase } from './views/MobileLibrary.jsx'
import { getThumbnailFromDb, saveThumbnailToDb, loadAllThumbnailsFromDb } from './storageDb.js'
import {
  extractYoutubeId,
  thumbnailBlobCache,
  resolveInstantThumbnail,
  resolveWebOrFallbackThumbnail,
  getCleanDomain,
  isSmallFaviconUrl,
  extractMobileMediaSlides as _extractSlides,
} from './linkPlatform.js'

export { thumbnailBlobCache, resolveInstantThumbnail, resolveWebOrFallbackThumbnail, isSmallFaviconUrl }

export function extractMobileMediaSlides(item, apiClient = api) {
  return _extractSlides(item, apiClient, getResolvedBase?.() || '')
}

const MAX_BLOB_CACHE = 300
let hasLoggedFirstThumbnail = false
let thumbnailsPreloaded = false

/**
 * Preload all thumbnails from IndexedDB into memory cache on boot.
 */
export async function preloadThumbnails() {
  if (thumbnailsPreloaded) return
  try {
    const list = await loadAllThumbnailsFromDb()
    for (const t of list) {
      if (t?.id && t?.data) {
        thumbnailBlobCache.set(t.id, t.data)
        thumbnailBlobCache.set(String(t.id), t.data)
        const num = Number(t.id)
        if (!isNaN(num)) thumbnailBlobCache.set(num, t.data)
      }
    }
    thumbnailsPreloaded = true
  } catch {}
}

/**
 * Fetch thumbnail from PC host with Authorization header, converting blob to an object URL.
 * Also persists WebP data URL to safeStorage so companion operates completely without PC.
 */
export async function fetchHostThumbnail(itemId, hostBase) {
  if (!itemId) return null
  if (thumbnailBlobCache.has(itemId)) {
    return thumbnailBlobCache.get(itemId)
  }
  if (thumbnailBlobCache.has(String(itemId))) {
    return thumbnailBlobCache.get(String(itemId))
  }
  try {
    const idbData = await getThumbnailFromDb(itemId)
    if (idbData && (idbData.startsWith('data:') || idbData.startsWith('http'))) {
      thumbnailBlobCache.set(itemId, idbData)
      return idbData
    }
  } catch {}
  if (!hostBase) return null

  try {
    await initializeCredentials()
    const token = getAuthToken()
    if (!hasLoggedFirstThumbnail) {
      hasLoggedFirstThumbnail = true
      console.log(`[thumbnail] host thumbnail request for item ${itemId}, token present: ${Boolean(token)}`)
    }

    const tryFetch = async (baseUrl, timeoutMs) => {
      const cleanHost = baseUrl.replace(/\/+$/, '')
      const url = appendAuthToken(`${cleanHost}/api/library/${itemId}/thumbnail`)
      const headers = {}
      if (token) {
        headers['Authorization'] = `Bearer ${token}`
        headers['X-Amethyst-Device-Token'] = token
      }
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
      const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null
      try {
        const res = await fetch(url, { headers, ...(ctrl ? { signal: ctrl.signal } : {}) })
        if (!res.ok) return null
        return await res.blob()
      } catch {
        return null
      } finally {
        if (timer) clearTimeout(timer)
      }
    }

    let blob = await tryFetch(hostBase, 4500)
    if (!blob && !hostBase.includes('127.0.0.1:8000') && typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
      blob = await tryFetch('http://127.0.0.1:8000', 2500)
    }
    if (!blob) return null

    const blobUrl = URL.createObjectURL(blob)

    // LRU eviction
    if (thumbnailBlobCache.size >= MAX_BLOB_CACHE) {
      const firstEntry = thumbnailBlobCache.entries().next().value
      if (firstEntry) {
        if (firstEntry[1]?.startsWith('blob:')) {
          URL.revokeObjectURL(firstEntry[1])
        }
        thumbnailBlobCache.delete(firstEntry[0])
      }
    }
    thumbnailBlobCache.set(itemId, blobUrl)

    // Persist to IndexedDB for offline operation without exhausting localStorage quota
    try {
      const reader = new FileReader()
      reader.onloadend = () => {
        if (typeof reader.result === 'string' && reader.result.startsWith('data:')) {
          saveThumbnailToDb(itemId, reader.result).catch(() => {})
        }
      }
      reader.readAsDataURL(blob)
    } catch {}

    return blobUrl
  } catch (err) {
    return null
  }
}

/**
 * Hook to resolve thumbnail according to the order:
 * 1. data: or blob: URL (in-memory or persistent cache)
 * 2. Web / offline fallbacks (Steam, YouTube, Entity posters, Dune, resources)
 * 3. PC host (only if paired): fetch with Auth header -> blob object URL + persist
 * 4. High-resolution domain favicon
 * 5. Placeholder (returns null)
 */
export function useItemThumbnail(item) {
  const hostBase = getResolvedBase?.() || ''
  const [thumbSrc, setThumbSrc] = useState(() => {
    if (!item) return null
    if (item.id && thumbnailBlobCache.has(item.id)) {
      return thumbnailBlobCache.get(item.id)
    }
    if (item.id && thumbnailBlobCache.has(String(item.id))) {
      return thumbnailBlobCache.get(String(item.id))
    }
    const web = resolveWebOrFallbackThumbnail(item)
    if (web) return web
    return resolveInstantThumbnail(item, hostBase)
  })

  useEffect(() => {
    if (!item) {
      setThumbSrc(null)
      return
    }

    let isMounted = true
    const host = getResolvedBase?.() || ''

    if (item.id && (thumbnailBlobCache.has(item.id) || thumbnailBlobCache.has(String(item.id)))) {
      setThumbSrc(thumbnailBlobCache.get(item.id) || thumbnailBlobCache.get(String(item.id)))
      return
    }

    // Load from IndexedDB if available
    if (item.id) {
      getThumbnailFromDb(item.id).then((idbThumb) => {
        if (!isMounted) return
        if (idbThumb) {
          thumbnailBlobCache.set(item.id, idbThumb)
          thumbnailBlobCache.set(String(item.id), idbThumb)
          setThumbSrc(idbThumb)
        }
      }).catch(() => {})
    }

    const instant = resolveInstantThumbnail(item, host)

    // If instant is already a data: URL or blob: URL, use it directly
    if (instant && (instant.startsWith('data:') || instant.startsWith('blob:'))) {
      setThumbSrc(instant)
      return
    }

    const fallbackUrl = resolveWebOrFallbackThumbnail(item)

    // If paired with a PC host, fetch blob URL asynchronously
    if (item.id && host) {
      if (fallbackUrl) {
        setThumbSrc(fallbackUrl)
      } else if (instant && !instant.startsWith('/api') && !instant.startsWith('http://')) {
        setThumbSrc(instant)
      }

      fetchHostThumbnail(item.id, host).then((blobUrl) => {
        if (!isMounted) return
        if (blobUrl) {
          setThumbSrc(blobUrl)
        } else if (fallbackUrl) {
          setThumbSrc(fallbackUrl)
        } else if (instant && !instant.includes('/api/library/')) {
          setThumbSrc(instant)
        } else {
          const domainFallback = resolveWebOrFallbackThumbnail({ ...item, thumbnail_url: null, thumbnailUrl: null })
          if (domainFallback) setThumbSrc(domainFallback)
        }
      })
      return () => { isMounted = false }
    }

    if (fallbackUrl) {
      setThumbSrc(fallbackUrl)
    } else if (instant) {
      if (instant.startsWith('/api') && host) {
        setThumbSrc(appendAuthToken(`${host.replace(/\/+$/, '')}${instant}`))
      } else {
        setThumbSrc(instant)
      }
    }
  }, [item?.id, item?.thumbnail_url, item?.thumbnail, item?.local_thumbnail, item?.thumbnail_path, item?.url, hostBase])

  return thumbSrc
}

/**
 * Thumbnail renderer component enforcing safe rendering with multi-tier web & offline fallbacks.
 */
export function LibraryThumbnail({ item, alt, style, className, hideSmallIcons = false }) {
  const resolvedSrc = useItemThumbnail(item)
  const [overrideSrc, setOverrideSrc] = useState(null)
  const [tinyIcon, setTinyIcon] = useState(false)
  const [wideBanner, setWideBanner] = useState(false)
  const [error, setError] = useState(false)
  const imgRef = React.useRef(null)

  const activeSrc = overrideSrc || resolvedSrc

  useEffect(() => {
    setOverrideSrc(null)
    setError(false)
    const el = imgRef.current
    if (el && el.complete && el.naturalWidth > 0 && el.naturalHeight > 0 && el.naturalWidth <= 160 && el.naturalHeight <= 160) {
      setTinyIcon(true)
    } else {
      setTinyIcon(false)
    }
  }, [resolvedSrc])

  useEffect(() => {
    const el = imgRef.current
    if (el && el.complete && el.naturalWidth > 0 && el.naturalHeight > 0 && el.naturalWidth <= 160 && el.naturalHeight <= 160) {
      setTinyIcon(true)
    }
  }, [activeSrc])

  const handleImageError = () => {
    // Cascade through fallbacks: web/offline fallback -> domain favicon -> done
    const fallback = resolveWebOrFallbackThumbnail(item)
    if (fallback && activeSrc !== fallback) {
      setOverrideSrc(fallback)
      return
    }
    const domain = getCleanDomain(item?.url)
    if (domain) {
      const favicon = `https://www.google.com/s2/favicons?domain=${domain}&sz=128`
      if (activeSrc !== favicon) {
        setOverrideSrc(favicon)
        return
      }
    }
    setError(true)
  }

  if (!activeSrc || error) return null

  const isFavicon = isSmallFaviconUrl(activeSrc) || tinyIcon
  if (hideSmallIcons && isFavicon) return null

  const imgStyle = isFavicon
    ? {
        position: 'absolute',
        inset: 0,
        margin: 'auto',
        width: 52,
        height: 52,
        maxWidth: '62%',
        maxHeight: '62%',
        objectFit: 'contain',
        borderRadius: 12,
        padding: 6,
        background: 'rgba(255,255,255,0.08)',
        zIndex: 1,
        ...style,
      }
    : {
        position: 'absolute',
        inset: 0,
        width: '100%',
        height: '100%',
        objectFit: wideBanner ? 'contain' : 'cover',
        background: wideBanner ? '#0d0f14' : undefined,
        borderRadius: 'inherit',
        zIndex: 1,
        ...style,
      }

  return React.createElement('img', {
    ref: imgRef,
    src: activeSrc,
    alt: alt || item?.title || '',
    loading: 'lazy',
    className,
    style: imgStyle,
    onLoad: (e) => {
      const w = e.currentTarget?.naturalWidth || 0
      const h = e.currentTarget?.naturalHeight || 0
      if (w > 0 && h > 0 && w <= 160 && h <= 160) {
        setTinyIcon(true)
      } else if (w > 0 && h > 0 && w / h >= 1.75) {
        setWideBanner(true)
      }
    },
    onError: handleImageError,
  })
}

const slideBlobCache = new Map()

function resolveSlideEndpoint(src, fallbackSrc = null) {
  if (!src) return fallbackSrc || null
  if (src.startsWith('/api/')) {
    const host = getResolvedBase?.()
    if (host) return appendAuthToken(`${host.replace(/\/+$/, '')}${src}`)
  }
  return src
}

export async function prefetchMobileSlide(src, fallbackSrc = null) {
  const effectiveSrc = resolveSlideEndpoint(src, fallbackSrc)
  if (!effectiveSrc || !effectiveSrc.includes('/api/library/') || slideBlobCache.has(effectiveSrc)) return
  try {
    await initializeCredentials()
    const token = getAuthToken()
    const headers = {}
    if (token) {
      headers['Authorization'] = `Bearer ${token}`
      headers['X-Amethyst-Device-Token'] = token
    }
    const res = await fetch(effectiveSrc, { headers })
    if (!res.ok) return
    const ctype = res.headers.get('content-type') || ''
    if (ctype.includes('text/html')) return
    const blob = await res.blob()
    const objUrl = URL.createObjectURL(blob)
    slideBlobCache.set(effectiveSrc, objUrl)
  } catch {}
}

/**
 * Render an authenticated carousel slide (fetching /api/library/.../slides/... with auth headers
 * so Android HTTPS WebView mixed-content and device tokens always load cleanly).
 */
export function AuthorizedSlideImg({ src, fallbackSrc = null, alt = '', style = {} }) {
  const effectiveSrc = React.useMemo(() => resolveSlideEndpoint(src, fallbackSrc), [src, fallbackSrc])

  const [resolvedSrc, setResolvedSrc] = useState(() => {
    if (!effectiveSrc) return fallbackSrc || null
    if (slideBlobCache.has(effectiveSrc)) return slideBlobCache.get(effectiveSrc)
    return effectiveSrc.includes('/api/library/') ? null : effectiveSrc
  })

  useEffect(() => {
    let active = true
    if (!effectiveSrc) {
      setResolvedSrc(fallbackSrc || null)
      return undefined
    }
    if (slideBlobCache.has(effectiveSrc)) {
      setResolvedSrc(slideBlobCache.get(effectiveSrc))
      return undefined
    }
    if (!effectiveSrc.includes('/api/library/')) {
      setResolvedSrc(effectiveSrc)
      return undefined
    }

    ;(async () => {
      try {
        await initializeCredentials()
        const token = getAuthToken()
        const headers = {}
        if (token) {
          headers['Authorization'] = `Bearer ${token}`
          headers['X-Amethyst-Device-Token'] = token
        }
        const res = await fetch(effectiveSrc, { headers })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const ctype = res.headers.get('content-type') || ''
        if (ctype.includes('text/html')) throw new Error('HTML fallback instead of image')
        const blob = await res.blob()
        const objUrl = URL.createObjectURL(blob)
        if (slideBlobCache.size >= 80) {
          const oldest = slideBlobCache.entries().next().value
          if (oldest) {
            if (oldest[1]?.startsWith('blob:')) URL.revokeObjectURL(oldest[1])
            slideBlobCache.delete(oldest[0])
          }
        }
        slideBlobCache.set(effectiveSrc, objUrl)
        if (active) setResolvedSrc(objUrl)
      } catch {
        if (active) setResolvedSrc(fallbackSrc || effectiveSrc)
      }
    })()

    return () => { active = false }
  }, [effectiveSrc, fallbackSrc])

  if (!resolvedSrc) return null
  return React.createElement('img', {
    src: resolvedSrc,
    alt,
    style,
    onError: () => {
      if (fallbackSrc && resolvedSrc !== fallbackSrc) {
        setResolvedSrc(fallbackSrc)
      }
    },
  })
}
