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
const requestedPkgs = new Set()
const listeners = new Set()
let memoryCache = null

function readCache() {
  if (memoryCache) return memoryCache
  try {
    const raw = JSON.parse(localStorage.getItem(ICON_CACHE_KEY) || '{}')
    memoryCache = raw && typeof raw === 'object' ? raw : {}
  } catch {
    memoryCache = {}
  }
  return memoryCache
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
  try { localStorage.setItem(ICON_CACHE_KEY, JSON.stringify(cache)) } catch {}
  for (const fn of listeners) fn({ ...cache })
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
    const cache = readCache()
    const missing = pkgKey.split(',').filter((pkg) => pkg && !cache[pkg] && !requestedPkgs.has(pkg))
    if (missing.length === 0) return undefined

    let cancelled = false
    const run = async () => {
      for (let i = 0; i < missing.length && !cancelled; i += 20) {
        const batch = missing.slice(i, i + 20)
        batch.forEach((p) => requestedPkgs.add(p))
        try {
          const res = await runNativePhoneCommand(nativeId, 'apps.icons', { packages: batch.join(',') }, 12000)
          if (!cancelled && res?.icons) mergeIcons(res.icons)
        } catch {
          batch.forEach((p) => requestedPkgs.delete(p))
        }
      }
    }
    run()
    return () => { cancelled = true }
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
