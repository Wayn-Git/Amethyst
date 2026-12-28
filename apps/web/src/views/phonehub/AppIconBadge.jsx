import { useEffect, useState } from 'react'
import {
  Bell,
  CalendarDays,
  Camera,
  Clock,
  FileText,
  Globe,
  Image,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquare,
  Music,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Play,
  Settings,
  Smartphone,
  Video,
} from 'lucide-react'
import { runNativePhoneCommand } from '../phoneHubClient.js'
import { appColor } from './phonehubUtils.js'

const ICON_CACHE_KEY = 'amethyst.phone.appicons.v2'
export const ICON_BATCH_SIZE = 48
export const ICON_CONCURRENCY = 3
const ICON_RETRY_COOLDOWN_MS = 15000
const MAX_ICON_ATTEMPTS = 5
const MAX_PERSISTED_ICONS = 400

const inFlightPkgs = new Set()
// Map<deviceKey, { attempts: number, nextRetryAt: number }>
const retryMeta = new Map()
const listeners = new Set()
let memoryCache = null

function retryKey(nativeId, pkg) {
  return `${nativeId || ''}::${pkg}`
}

function readCache() {
  if (memoryCache) return memoryCache
  try {
    const raw = typeof localStorage !== 'undefined'
      ? JSON.parse(localStorage.getItem(ICON_CACHE_KEY) || '{}')
      : {}
    memoryCache = raw && typeof raw === 'object' ? raw : {}
  } catch {
    memoryCache = {}
  }
  return memoryCache
}

function persistCache(cache) {
  if (typeof localStorage === 'undefined') return
  try {
    const entries = Object.entries(cache)
    const bounded = entries.length > MAX_PERSISTED_ICONS
      ? Object.fromEntries(entries.slice(-MAX_PERSISTED_ICONS))
      : cache
    localStorage.setItem(ICON_CACHE_KEY, JSON.stringify(bounded))
  } catch {}
}

function mergeIcons(patch) {
  if (!patch || typeof patch !== 'object') return
  const cache = readCache()
  let changed = false
  for (const [pkg, dataUrl] of Object.entries(patch)) {
    if (pkg && typeof dataUrl === 'string' && dataUrl && cache[pkg] !== dataUrl) {
      cache[pkg] = dataUrl
      changed = true
    }
  }
  if (!changed) return
  persistCache(cache)
  for (const fn of listeners) fn({ ...cache })
}

export function resetPhoneAppIconState() {
  inFlightPkgs.clear()
  retryMeta.clear()
  memoryCache = {}
  if (typeof localStorage !== 'undefined') {
    try { localStorage.removeItem(ICON_CACHE_KEY) } catch {}
  }
  for (const fn of listeners) fn({})
}

export function resetDeviceIconRetries(nativeId = '') {
  if (!nativeId) {
    retryMeta.clear()
    return
  }
  const prefix = `${nativeId}::`
  for (const key of Array.from(retryMeta.keys())) {
    if (key.startsWith(prefix)) retryMeta.delete(key)
  }
}

export function getRetryableMissingPackages(nativeId, packages, now = Date.now()) {
  const cache = readCache()
  const unique = Array.from(
    new Set((packages || []).filter((p) => typeof p === 'string' && p.trim().length > 0)),
  ).sort()
  return unique.filter((pkg) => {
    if (cache[pkg]) return false
    const rk = retryKey(nativeId, pkg)
    if (inFlightPkgs.has(rk)) return false
    const meta = retryMeta.get(rk)
    if (!meta) return true
    if (meta.attempts >= MAX_ICON_ATTEMPTS) return false
    return now >= meta.nextRetryAt
  })
}

export async function fetchMissingAppIcons(
  nativeId,
  packages,
  {
    fetcher = (id, batch) => runNativePhoneCommand(id, 'apps.icons', { packages: batch.join(',') }, 20000),
    batchSize = ICON_BATCH_SIZE,
    concurrency = ICON_CONCURRENCY,
    now = () => Date.now(),
    isCancelled = () => false,
  } = {},
) {
  if (!nativeId || !Array.isArray(packages) || packages.length === 0) return { batches: 0, resolved: 0, omitted: 0 }
  const missing = getRetryableMissingPackages(nativeId, packages, now())
  if (missing.length === 0) return { batches: 0, resolved: 0, omitted: 0 }

  const batches = []
  for (let i = 0; i < missing.length; i += batchSize) {
    batches.push(missing.slice(i, i + batchSize))
  }

  let cursor = 0
  let resolvedCount = 0
  let omittedCount = 0

  const runBatch = async (batch) => {
    for (const pkg of batch) inFlightPkgs.add(retryKey(nativeId, pkg))
    try {
      const res = await fetcher(nativeId, batch)
      const iconMap = res?.icons && typeof res.icons === 'object' ? res.icons : {}
      const validPatch = {}
      const curNow = now()
      for (const pkg of batch) {
        const rk = retryKey(nativeId, pkg)
        const val = iconMap[pkg]
        if (typeof val === 'string' && val.length > 0) {
          validPatch[pkg] = val
          retryMeta.delete(rk)
          resolvedCount += 1
        } else {
          omittedCount += 1
          const prev = retryMeta.get(rk) || { attempts: 0, nextRetryAt: 0 }
          const attempts = prev.attempts + 1
          retryMeta.set(rk, {
            attempts,
            nextRetryAt: curNow + ICON_RETRY_COOLDOWN_MS * attempts,
          })
        }
      }
      if (!isCancelled() && Object.keys(validPatch).length > 0) {
        mergeIcons(validPatch)
      }
    } catch {
      const curNow = now()
      for (const pkg of batch) {
        omittedCount += 1
        const rk = retryKey(nativeId, pkg)
        const prev = retryMeta.get(rk) || { attempts: 0, nextRetryAt: 0 }
        const attempts = prev.attempts + 1
        retryMeta.set(rk, {
          attempts,
          nextRetryAt: curNow + ICON_RETRY_COOLDOWN_MS * attempts,
        })
      }
    } finally {
      for (const pkg of batch) inFlightPkgs.delete(retryKey(nativeId, pkg))
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, batches.length))
  const workers = Array.from({ length: workerCount }, async () => {
    while (!isCancelled()) {
      const idx = cursor
      cursor += 1
      if (idx >= batches.length) break
      await runBatch(batches[idx])
    }
  })
  await Promise.all(workers)
  return { batches: batches.length, resolved: resolvedCount, omitted: omittedCount }
}

export function usePhoneAppIcons(nativeId, online, packages = []) {
  const [icons, setIcons] = useState(() => ({ ...readCache() }))

  useEffect(() => {
    const onUpdate = (next) => setIcons(next)
    listeners.add(onUpdate)
    return () => { listeners.delete(onUpdate) }
  }, [])

  const pkgKey = Array.isArray(packages)
    ? Array.from(new Set(packages.filter((p) => typeof p === 'string' && p.trim().length > 0))).sort().join(',')
    : ''

  useEffect(() => {
    if (!nativeId || !online || !pkgKey) return undefined
    resetDeviceIconRetries(nativeId)
    let cancelled = false
    let retryTimer = null
    const list = pkgKey.split(',')

    const attempt = async () => {
      const res = await fetchMissingAppIcons(nativeId, list, { isCancelled: () => cancelled })
      if (cancelled || !res || res.omitted <= 0) return
      const stillRetryable = getRetryableMissingPackages(nativeId, list, Date.now() + ICON_RETRY_COOLDOWN_MS)
      if (stillRetryable.length > 0 && !cancelled) {
        retryTimer = window.setTimeout(() => {
          if (!cancelled) attempt()
        }, ICON_RETRY_COOLDOWN_MS + 50)
      }
    }

    attempt()
    return () => {
      cancelled = true
      if (retryTimer) window.clearTimeout(retryTimer)
    }
  }, [nativeId, online, pkgKey])

  return icons
}

function guessIconComponent(appName = '', pkg = '', kind = '') {
  if (kind === 'call_missed') return PhoneMissed
  if (kind === 'call_outgoing') return PhoneOutgoing
  if (kind === 'call_incoming') return PhoneIncoming
  if (kind === 'call') return Phone

  const hay = `${appName} ${pkg}`.toLowerCase()
  if (/whatsapp|telegram|signal|discord|slack|messenger|wechat/.test(hay)) return MessageCircle
  if (/sms|mms|messages|messaging|chat|instagram/.test(hay)) return MessageSquare
  if (/gmail|mail|outlook|proton/.test(hay)) return Mail
  if (/dialer|phone|call|telecom|truecaller/.test(hay)) return Phone
  if (/calendar|event|schedule/.test(hay)) return CalendarDays
  if (/youtube|netflix|vlc|video|twitch|reel/.test(hay)) return Play
  if (/spotify|music|audio|podcast|soundcloud/.test(hay)) return Music
  if (/chrome|firefox|browser|edge|brave|opera|zen/.test(hay)) return Globe
  if (/camera|cam\b/.test(hay)) return Camera
  if (/photo|gallery|media/.test(hay)) return Image
  if (/maps|navigation|uber|location/.test(hay)) return MapPin
  if (/clock|alarm|timer/.test(hay)) return Clock
  if (/note|docs|notion|keep/.test(hay)) return FileText
  if (/meet|zoom|teams|facetime/.test(hay)) return Video
  if (/settings/.test(hay)) return Settings
  if (/system|android/.test(hay)) return Smartphone
  return Bell
}

export function AppIconBadge({
  app = '',
  pkg = '',
  icons = null,
  kind = '',
  size = 32,
  radius = 8,
  className = '',
}) {
  const realSrc = pkg && icons?.[pkg] ? icons[pkg] : ''
  const [failedSrc, setFailedSrc] = useState('')
  const imgFailed = Boolean(realSrc && failedSrc === realSrc)
  const Glyph = guessIconComponent(app, pkg, kind)
  const tint = kind === 'call_missed'
    ? 'var(--phx-stop)'
    : appColor(app, pkg)

  if (realSrc && !imgFailed) {
    return (
      <img
        src={realSrc}
        alt={app || pkg || 'App icon'}
        width={size}
        height={size}
        onError={() => setFailedSrc(realSrc)}
        className={`phx-real-icon${className ? ` ${className}` : ''}`}
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          objectFit: 'contain',
          flexShrink: 0,
          display: 'block',
        }}
      />
    )
  }

  const bg = kind === 'call_missed'
    ? 'var(--phx-stop-soft)'
    : `color-mix(in srgb, ${tint} 16%, var(--phx-card-low))`

  return (
    <span
      className={`phx-real-icon-fb${className ? ` ${className}` : ''}`}
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: bg,
        color: tint,
        display: 'inline-grid',
        placeItems: 'center',
        flexShrink: 0,
        border: `1px solid color-mix(in srgb, ${tint} 26%, transparent)`,
      }}
    >
      <Glyph size={Math.round(size * 0.54)} strokeWidth={1.9} />
    </span>
  )
}

export default AppIconBadge
