import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowsClockwise, MagnifyingGlass, SquaresFour } from '@phosphor-icons/react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { runNativePhoneCommand } from '../phoneHubClient.js'

const ICON_CACHE_KEY = 'amethyst.phone.appicons.v1'

function loadIconCache() {
  try {
    const raw = localStorage.getItem(ICON_CACHE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

export default function PhoneAppsSection({ activeDevice, onNotice, onError }) {
  const [apps, setApps] = useState([])
  const [icons, setIcons] = useState(loadIconCache)
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const fetchedPkgsRef = useRef(new Set(Object.keys(loadIconCache())))

  const nativeId = activeDevice?.nativeDevice?.id

  const loadApps = useCallback(async () => {
    if (!nativeId || !activeDevice?.nativeDevice?.permissions?.phone) return
    setLoading(true)
    try {
      const res = await runNativePhoneCommand(nativeId, 'apps.list', { limit: 180 }, 10000)
      if (Array.isArray(res?.items)) {
        setApps(res.items)
      }
    } catch (err) {
      onError?.(err.message || 'Could not load phone apps')
    } finally {
      setLoading(false)
    }
  }, [nativeId, activeDevice, onError])

  useEffect(() => {
    Promise.resolve().then(() => loadApps())
  }, [loadApps])

  // Fetch missing icons in batches of 20 (stays under 65KB bridge payload limit)
  useEffect(() => {
    if (!nativeId || apps.length === 0) return
    let cancelled = false
    const missing = apps
      .map((a) => a.package)
      .filter((pkg) => pkg && !icons[pkg] && !fetchedPkgsRef.current.has(pkg))
    if (missing.length === 0) return

    const run = async () => {
      for (let i = 0; i < missing.length && !cancelled; i += 20) {
        const batch = missing.slice(i, i + 20)
        batch.forEach((p) => fetchedPkgsRef.current.add(p))
        try {
          const res = await runNativePhoneCommand(nativeId, 'apps.icons', { packages: batch.join(',') }, 12000)
          if (!cancelled && res?.icons && typeof res.icons === 'object') {
            setIcons((prev) => {
              const next = { ...prev, ...res.icons }
              try { localStorage.setItem(ICON_CACHE_KEY, JSON.stringify(next)) } catch {}
              return next
            })
          }
        } catch {
          // Continue loading remaining icon batches
        }
      }
    }
    run()
    return () => { cancelled = true }
  }, [apps, nativeId, icons])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return apps
    return apps.filter((a) => `${a.name || ''} ${a.package || ''}`.toLowerCase().includes(q))
  }, [apps, search])

  const handleLaunch = async (appItem) => {
    if (!nativeId || !appItem?.package) return
    try {
      await runNativePhoneCommand(nativeId, 'apps.launch', { package: appItem.package }, 8000)
      onNotice?.(`Opened ${appItem.name} on ${activeDevice?.name || 'phone'}`)
    } catch (err) {
      onError?.(err.message || `Could not open ${appItem.name}`)
    }
  }

  return (
    <section className="nl-card ph-full-section" aria-label="Phone apps launcher">
      <div className="nl-head">
        <div>
          <h2>Apps · {filtered.length}</h2>
          <p className="nl-muted">Click any app to open it on {activeDevice?.name || 'your phone'}.</p>
        </div>
        <AppButton variant="plain" className="ph-icon-btn" title="Refresh apps" onClick={loadApps} disabled={loading}>
          <ArrowsClockwise size={15} />
        </AppButton>
      </div>

      <div className="ph-search-wrap" style={{ marginBottom: 18 }}>
        <MagnifyingGlass size={16} />
        <Input
          className="ph-search-input"
          aria-label="Search phone apps"
          placeholder={`Search ${activeDevice?.name || 'phone'}'s apps`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="ph-empty-box">
          <SquaresFour size={32} weight="duotone" />
          <p className="nl-muted">{loading ? 'Loading installed apps…' : 'No launchable apps found.'}</p>
        </div>
      ) : (
        <div className="ph-apps-grid">
          {filtered.map((item) => {
            const iconUrl = icons[item.package]
            return (
              <AppButton
                key={item.package}
                variant="plain"
                className="ph-app-tile"
                title={item.package}
                onClick={() => handleLaunch(item)}
              >
                {iconUrl ? (
                  <img src={iconUrl} alt={item.name} className="ph-app-icon" />
                ) : (
                  <span className="ph-app-icon ph-app-icon--fallback">{(item.name || '?')[0].toUpperCase()}</span>
                )}
                <span className="ph-app-name">{item.name}</span>
              </AppButton>
            )
          })}
        </div>
      )}
    </section>
  )
}
