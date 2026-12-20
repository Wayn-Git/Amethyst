import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { appendAuthToken, api, getBase } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { runNativePhoneCommand } from '../phoneHubClient.js'
import { formatSize } from './phonehubUtils.js'

const ICON_CACHE_KEY = 'amethyst.phone.appicons.v1'

function loadIconCache() {
  try {
    const raw = localStorage.getItem(ICON_CACHE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

export default function PhoneHubAppsSection() {
  const ctx = usePhoneHub()
  const { activeDevice, online, setNotice, setError, navigate, copyText } = ctx
  const nativeId = activeDevice?.nativeDevice?.id
  const canPhone = Boolean(nativeId && activeDevice?.nativeDevice?.permissions?.phone)
  const canQuery = Boolean(canPhone && online)

  const [apps, setApps] = useState([])
  const [icons, setIcons] = useState(loadIconCache)
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [selectedPkg, setSelectedPkg] = useState('')
  const [updateInfo, setUpdateInfo] = useState(null)
  const [updateError, setUpdateError] = useState('')
  const fetchedPkgsRef = useRef(new Set(Object.keys(loadIconCache())))

  const loadApps = useCallback(async () => {
    if (!canPhone || !online) {
      setLoading(false)
      if (canPhone && !online) setLoadError('Phone is offline. Reconnect from Home to load apps.')
      return
    }
    setLoading(true)
    setLoadError('')
    try {
      const res = await runNativePhoneCommand(nativeId, 'apps.list', { limit: 200 }, 10000)
      const items = Array.isArray(res?.items) ? res.items : []
      setApps(items)
      setSelectedPkg((cur) => (cur && items.some((a) => a.package === cur) ? cur : items[0]?.package || ''))
    } catch (err) {
      setApps([])
      setLoadError(err?.message || 'Could not load phone apps')
    } finally {
      setLoading(false)
    }
  }, [canPhone, nativeId, online])

  useEffect(() => {
    Promise.resolve().then(() => loadApps())
  }, [loadApps])

  useEffect(() => {
    let active = true
    api.get('/mobile/update')
      .then((info) => { if (active) { setUpdateInfo(info); setUpdateError('') } })
      .catch((err) => { if (active) { setUpdateInfo(null); setUpdateError(err?.message || 'No Android build available') } })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!nativeId || !online || apps.length === 0) return undefined
    let cancelled = false
    const missing = apps
      .map((a) => a.package)
      .filter((pkg) => pkg && !icons[pkg] && !fetchedPkgsRef.current.has(pkg))
    if (missing.length === 0) return undefined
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
          // Keep loading the remaining icon batches.
        }
      }
    }
    run()
    return () => { cancelled = true }
  }, [apps, nativeId, online, icons])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return apps
    return apps.filter((a) => `${a.name || ''} ${a.package || ''}`.toLowerCase().includes(q))
  }, [apps, search])

  const selectedApp = useMemo(
    () => apps.find((a) => a.package === selectedPkg) || null,
    [apps, selectedPkg]
  )

  const handleLaunch = async (appItem) => {
    if (!nativeId || !appItem?.package) return
    if (!online) {
      setError('Phone is offline. Reconnect from Home to open apps.')
      return
    }
    setSelectedPkg(appItem.package)
    try {
      await runNativePhoneCommand(nativeId, 'apps.launch', { package: appItem.package }, 8000)
      setNotice(`Opened ${appItem.name} on ${activeDevice?.name || 'phone'}`)
    } catch (err) {
      setError(err?.message || `Could not open ${appItem.name}`)
    }
  }

  if (!activeDevice) {
    return (
      <EmptyState
        icon="apps"
        title="No apps loaded"
        text="Connect a paired phone to list and open its apps from this PC."
        actionLabel="Connect a phone"
        onAction={() => navigate('pair')}
      />
    )
  }

  return (
    <div className="phx-view">
      {!canPhone && activeDevice?.nativeDevice && (
        <div className="phx-select-bar" style={{ marginBottom: 10 }}>
          <span>Phone access is not granted for this device.</span>
          <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('settings', { settingsCategory: 'Devices' })}>
            Open Devices
          </button>
        </div>
      )}

      <div className="phx-lay phx-lay--wide">
        <section className="phx-sec phx-col" aria-label="Phone apps">
          <div className="phx-search-wrap" style={{ marginBottom: 8 }}>
            <Icon name="search" size={16} />
            <input
              className="phx-srch"
              aria-label="Search phone apps"
              placeholder="Search apps"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button type="button" className="phx-ib is-sm phx-search-clear" aria-label="Clear search" onClick={() => setSearch('')}>
                <Icon name="x" size={14} />
              </button>
            )}
          </div>
          {!canPhone ? (
            <EmptyState compact icon="apps" title="Phone access needed" text="Enable phone access to list apps installed on your phone." />
          ) : !online ? (
            <EmptyState compact icon="wifi_off" title="Phone is offline" text="Reconnect from Home to load the app list." actionLabel="Reconnect" onAction={() => navigate('home')} />
          ) : filtered.length === 0 ? (
            <EmptyState
              compact
              icon="apps"
              title={loading ? 'Loading apps…' : loadError ? 'Could not load apps' : search ? 'No matching apps' : 'No launchable apps'}
              text={loading ? undefined : loadError || (search ? 'Try a different app name or package.' : 'Apps installed on your phone appear here.')}
              actionLabel={!loading ? 'Refresh' : undefined}
              onAction={!loading ? loadApps : undefined}
            />
          ) : (
            <div className="phx-tiles" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(126px, 1fr))' }}>
              {filtered.map((item) => {
                const iconUrl = icons[item.package]
                return (
                  <button
                    key={item.package}
                    type="button"
                    className={`phx-tile${selectedPkg === item.package ? ' is-yes' : ''}`}
                    title={item.package}
                    onClick={() => handleLaunch(item)}
                  >
                    <span className="phx-chip">
                      {iconUrl ? (
                        <img src={iconUrl} alt="" />
                      ) : (
                        <b aria-hidden="true">{(item.name || '?')[0].toUpperCase()}</b>
                      )}
                    </span>
                    <span style={{ minWidth: 0, width: '100%' }}>
                      <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</b>
                      <span className="phx-mut">Open</span>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </section>

        <aside className="phx-col" aria-label="App details">
          <section className="phx-well is-plain">
            <div className="phx-hd" style={{ marginBottom: 8 }}>
              <h2>{selectedApp ? selectedApp.name : 'Select an app'}</h2>
              <button
                type="button"
                className="phx-icon-btn"
                aria-label="Refresh apps"
                title="Refresh apps"
                disabled={loading || !canQuery}
                onClick={loadApps}
              >
                <Icon name={loading ? 'loader' : 'refresh'} size={15} />
              </button>
            </div>
            {selectedApp ? (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, minWidth: 0 }}>
                  <span className="phx-chip">
                    {icons[selectedApp.package] ? (
                      <img src={icons[selectedApp.package]} alt="" />
                    ) : (
                      <b aria-hidden="true">{(selectedApp.name || '?')[0].toUpperCase()}</b>
                    )}
                  </span>
                  <div className="phx-t">
                    <b>{selectedApp.name}</b>
                    <span className="phx-mut">{selectedApp.package}</span>
                  </div>
                </div>
                <div className="phx-actions-row" style={{ marginTop: 0 }}>
                  <button type="button" className="phx-p phx-btn-sm" disabled={!online} onClick={() => handleLaunch(selectedApp)}>
                    Open on phone
                  </button>
                  <button
                    type="button"
                    className="phx-b phx-btn-sm"
                    onClick={() => copyText(selectedApp.package, 'Copied package name')}
                  >
                    Copy package
                  </button>
                </div>
              </>
            ) : (
              <p className="phx-mut">Choose an app to see its package and open it on your phone.</p>
            )}
          </section>

          <section className="phx-well is-plain">
            <div className="phx-hd" style={{ marginBottom: 6 }}>
              <h2>Install over USB</h2>
            </div>
            {updateInfo ? (
              <>
                <p className="phx-mut" style={{ marginBottom: 8 }}>
                  Amethyst Android {updateInfo.version}, {formatSize(updateInfo.size)}, SHA-256 verified download.
                </p>
                <div className="phx-actions-row" style={{ marginTop: 0 }}>
                  <a
                    className="phx-p phx-btn-sm"
                    href={appendAuthToken(`${getBase()}/mobile/update/apk`)}
                    download
                  >
                    <Icon name="download" size={14} /> Download APK
                  </a>
                  <button
                    type="button"
                    className="phx-b phx-btn-sm"
                    onClick={() => navigate('settings', { settingsCategory: 'Install on a phone' })}
                  >
                    Install steps
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="phx-mut" style={{ marginBottom: 8 }}>
                  {updateError || 'No Android build has been published by this desktop yet.'}
                </p>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  onClick={() => navigate('settings', { settingsCategory: 'Install on a phone' })}
                >
                  Open install settings
                </button>
              </>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}
