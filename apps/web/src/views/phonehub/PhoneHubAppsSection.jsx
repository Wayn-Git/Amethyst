import { useCallback, useEffect, useMemo, useState } from 'react'
import { appendAuthToken, api, getBase } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState } from './PhoneHubChrome.jsx'
import { AppIconBadge, resetDeviceIconRetries, usePhoneAppIcons } from './AppIconBadge.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { runNativePhoneCommand } from '../phoneHubClient.js'
import { formatSize } from './phonehubUtils.js'
import WirelessAdbWizard from './WirelessAdbWizard.jsx'

export default function PhoneHubAppsSection({ onOpenMirror } = {}) {
  const ctx = usePhoneHub()
  const { activeDevice, online, setNotice, setError, navigate, startMirror, copyText } = ctx
  const nativeId = activeDevice?.nativeDevice?.id
  const canPhone = Boolean(nativeId && activeDevice?.nativeDevice?.permissions?.phone)
  const canQuery = Boolean(canPhone && online)

  const [apps, setApps] = useState([])
  const [search, setSearch] = useState('')
  const [scopeFilter, setScopeFilter] = useState('all')
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [selectedPkg, setSelectedPkg] = useState('')
  const [windowBusyPkg, setWindowBusyPkg] = useState('')
  const [wirelessLaunch, setWirelessLaunch] = useState(null)
  const [showAdbPair, setShowAdbPair] = useState(false)
  const [adbStatus, setAdbStatus] = useState(null)
  const [updateInfo, setUpdateInfo] = useState(null)

  const loadApps = useCallback(async () => {
    if (!canPhone || !online) {
      setLoading(false)
      if (canPhone && !online) setLoadError('Phone is offline. Reconnect from Home to load apps.')
      return
    }
    setLoading(true)
    setLoadError('')
    resetDeviceIconRetries(nativeId)
    try {
      const res = await runNativePhoneCommand(nativeId, 'apps.list', { limit: 1000 }, 15000)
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
      .then((info) => { if (active) setUpdateInfo(info) })
      .catch(() => { if (active) setUpdateInfo(null) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    const qs = nativeId ? `?device_id=${encodeURIComponent(nativeId)}&auto_connect=true` : '?auto_connect=true'
    api.get(`/phone/adb/status${qs}`)
      .then((st) => { if (active && st && typeof st === 'object') setAdbStatus(st) })
      .catch(() => {})
    return () => { active = false }
  }, [nativeId, online])

  const allPackages = useMemo(
    () => apps.map((a) => a.package).filter(Boolean),
    [apps],
  )
  const icons = usePhoneAppIcons(nativeId, online, allPackages)

  const counts = useMemo(() => {
    let userCount = 0
    let sysCount = 0
    for (const a of apps) {
      if (a.system) sysCount += 1
      else userCount += 1
    }
    return { all: apps.length, user: userCount, system: sysCount }
  }, [apps])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return apps.filter((a) => {
      if (scopeFilter === 'user' && a.system) return false
      if (scopeFilter === 'system' && !a.system) return false
      if (!q) return true
      return `${a.name || ''} ${a.package || ''}`.toLowerCase().includes(q)
    })
  }, [apps, scopeFilter, search])

  const selectedApp = useMemo(
    () => apps.find((a) => a.package === selectedPkg) || null,
    [apps, selectedPkg],
  )

  const openIsolatedPopup = useCallback((appItem) => {
    if (!appItem?.package || !nativeId || typeof window === 'undefined' || typeof window.open !== 'function') return false
    const url = `${window.location.origin}/?phoneMirror=1&device=${encodeURIComponent(nativeId)}&app=${encodeURIComponent(appItem.package)}&name=${encodeURIComponent(appItem.name || appItem.package)}`
    const winName = `amethyst_app_${String(appItem.package).replace(/[^a-zA-Z0-9_]/g, '_')}`
    try {
      const popup = window.open(url, winName, 'popup=yes,width=430,height=840,resizable=yes,scrollbars=no')
      return Boolean(popup && !popup.closed)
    } catch {
      return false
    }
  }, [nativeId])

  const openWirelessMirror = useCallback((targetApp) => {
    const candidate = targetApp || (wirelessLaunch ? { package: wirelessLaunch.package, name: wirelessLaunch.name } : null)
    if (candidate && openIsolatedPopup(candidate)) return
    if (typeof onOpenMirror === 'function') {
      onOpenMirror()
      return
    }
    if (typeof startMirror === 'function') {
      startMirror()
      return
    }
    navigate('screen', { screenTab: 'mirror' })
  }, [navigate, onOpenMirror, openIsolatedPopup, startMirror, wirelessLaunch])

  const handleOpenWindow = async (appItem) => {
    if (!appItem?.package || windowBusyPkg) return
    setSelectedPkg(appItem.package)
    setWindowBusyPkg(appItem.package)
    setError('')
    try {
      const res = await api.post('/phone/mirror', {
        package: appItem.package,
        app_name: appItem.name || appItem.package,
        new_display: true,
        ...(nativeId ? { device_id: nativeId } : {}),
      })
      if (res?.via === 'bridge') {
        const openedPopup = openIsolatedPopup(appItem)
        setWirelessLaunch({ name: appItem.name || appItem.package, package: appItem.package, popupOpened: openedPopup })
        setNotice(
          openedPopup
            ? `Opened ${appItem.name || appItem.package} in an isolated wireless window.`
            : `Opened ${appItem.name || appItem.package} on ${activeDevice?.name || 'phone'} wirelessly.`,
        )
        if (!openedPopup && typeof onOpenMirror === 'function') {
          onOpenMirror(appItem, res)
        }
      } else {
        setWirelessLaunch(null)
        setNotice(
          res?.already_running
            ? `${appItem.name} window is already open.`
            : `Opened ${appItem.name} in an isolated phone window.`,
        )
      }
    } catch (err) {
      setShowAdbPair(true)
      setError(err?.message || `Could not open ${appItem.name}. Use the Wireless ADB setup guide below or connect USB once.`)
    } finally {
      setWindowBusyPkg('')
    }
  }

  const handleLaunchOnPhone = async (appItem) => {
    if (!nativeId || !appItem?.package) return
    if (!online) {
      setError('Phone is offline. Reconnect from Home to open apps.')
      return
    }
    setSelectedPkg(appItem.package)
    try {
      const res = await runNativePhoneCommand(nativeId, 'apps.launch', { package: appItem.package }, 8000)
      if (res?.backgroundRestricted) {
        setNotice(`Sent launch notification for ${appItem.name}. Enable Accessibility or Display over other apps in Amethyst on your phone for instant launch.`)
      } else {
        setNotice(`Opened ${appItem.name} on ${activeDevice?.name || 'phone'}`)
      }
    } catch (err) {
      setError(err?.message || `Could not open ${appItem.name}`)
    }
  }

  if (!activeDevice) {
    return (
      <div className="phx-view phx-subview">
        <header className="phx-page-head">
          <div className="phx-page-head-title">
            <h1>Apps</h1>
            <p className="phx-mut">Each opens in its own window</p>
          </div>
        </header>
        <EmptyState
          icon="apps"
          title="No apps loaded"
          text="Connect a paired phone to list and open its apps from this PC."
          actionLabel="Connect a phone"
          onAction={() => navigate('pair')}
        />
      </div>
    )
  }

  return (
    <div className="phx-view phx-subview phx-apps-shell">
      {/* Full-Width Page Header */}
      <header className="phx-page-head">
        <div className="phx-page-head-title">
          <h1>Apps</h1>
          <p className="phx-mut">Each opens in its own window</p>
        </div>
        <div className="phx-page-head-actions">
          <button
            type="button"
            className="phx-b phx-btn-sm"
            aria-expanded={showAdbPair}
            onClick={() => setShowAdbPair((v) => !v)}
            title="Set up Wireless ADB for isolated phone app windows"
          >
            <span className={`phx-status-dot${adbStatus?.ready ? ' is-on' : ''}`} aria-hidden="true" />
            <span>
              {adbStatus?.wirelessSerial
                ? 'Wireless ADB · Ready'
                : adbStatus?.usbSerial
                  ? 'USB ADB · Switch to Wireless'
                  : 'Wireless ADB'}
            </span>
          </button>
          {updateInfo && (
            <a
              className="phx-b phx-btn-sm"
              href={appendAuthToken(`${getBase()}/mobile/update/apk`)}
              download
              title={`Amethyst Android ${updateInfo.version} (${formatSize(updateInfo.size)})`}
            >
              <Icon name="download" size={14} />
              <span>APK</span>
            </a>
          )}
          <button
            type="button"
            className="phx-b phx-btn-sm"
            onClick={() => navigate('settings', { settingsCategory: 'Install on a phone' })}
          >
            <Icon name="phone" size={14} />
            <span>Install on phone</span>
          </button>
        </div>
      </header>

      {!canPhone && activeDevice?.nativeDevice && (
        <div className="phx-select-bar">
          <span>Phone access is not granted for this device.</span>
          <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('settings', { settingsCategory: 'Devices' })}>
            Open Devices
          </button>
        </div>
      )}

      {wirelessLaunch && (
        <div className="phx-select-bar" role="status">
          <span>
            {wirelessLaunch.popupOpened
              ? <>Opened <b>{wirelessLaunch.name}</b> in an isolated wireless PC window.</>
              : <>Opened <b>{wirelessLaunch.name}</b> on {activeDevice?.name || 'phone'} wirelessly.</>}
          </span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="phx-p phx-btn-sm" onClick={() => openWirelessMirror()}>
              <Icon name="screen" size={14} /> {wirelessLaunch.popupOpened ? 'Reopen Window' : 'Open Isolated Window'}
            </button>
            {!adbStatus?.ready && (
              <button type="button" className="phx-b phx-btn-sm" onClick={() => setShowAdbPair(true)}>
                <Icon name="bolt" size={14} /> Native Windows Setup
              </button>
            )}
            <button type="button" className="phx-b phx-btn-sm" onClick={() => setWirelessLaunch(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {showAdbPair && (
        <WirelessAdbWizard
          nativeId={nativeId || ''}
          online={online}
          status={adbStatus}
          onStatusChange={setAdbStatus}
          onClose={() => setShowAdbPair(false)}
          setNotice={setNotice}
          setError={setError}
        />
      )}

      {/* Search & Category Filter Bar */}
      <div className="phx-apps-toolbar">
        <div className="phx-search-wrap phx-apps-search">
          <Icon name="search" size={16} />
          <input
            className="phx-srch"
            aria-label="Search phone apps"
            placeholder={`Search ${apps.length ? `${apps.length} ` : ''}apps by name or package…`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button type="button" className="phx-ib is-sm phx-search-clear" aria-label="Clear search" onClick={() => setSearch('')}>
              <Icon name="x" size={14} />
            </button>
          )}
        </div>

        <div className="phx-apps-filters-right">
          <div className="phx-tabs" role="tablist" aria-label="App category">
            {[
              { id: 'all', label: `All (${counts.all})` },
              { id: 'user', label: `Installed (${counts.user})` },
              { id: 'system', label: `System (${counts.system})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={scopeFilter === tab.id}
                className={scopeFilter === tab.id ? 'is-sel' : ''}
                onClick={() => setScopeFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="phx-b phx-btn-sm"
            disabled={loading || !canQuery}
            onClick={loadApps}
            title="Refresh installed apps"
          >
            <Icon name={loading ? 'loader' : 'refresh'} size={14} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Selected App Inspector Bar */}
      {selectedApp && (
        <section className="phx-bcard phx-app-inspector" aria-label="Selected app actions">
          <div className="phx-app-inspector-left">
            <span className="phx-app-inspector-icon">
              <AppIconBadge
                app={selectedApp.name}
                pkg={selectedApp.package}
                icons={icons}
                size={28}
                radius={7}
              />
            </span>
            <div className="phx-app-inspector-meta">
              <b>{selectedApp.name}</b>
              <span className="phx-app-inspector-pkg">{selectedApp.package}</span>
            </div>
          </div>
          <div className="phx-acts">
            <button
              type="button"
              className="phx-p phx-btn-sm"
              disabled={windowBusyPkg === selectedApp.package}
              onClick={() => handleOpenWindow(selectedApp)}
            >
              <Icon name="external" size={14} />
              <span>{windowBusyPkg === selectedApp.package ? 'Opening window…' : 'Open phone window'}</span>
            </button>
            <button
              type="button"
              className="phx-b phx-btn-sm"
              disabled={!online}
              onClick={() => handleLaunchOnPhone(selectedApp)}
            >
              <Icon name="phone" size={14} />
              <span>Open on phone</span>
            </button>
            <button
              type="button"
              className="phx-b phx-btn-sm"
              onClick={() => copyText(selectedApp.package, 'Copied package name')}
            >
              <Icon name="copy" size={14} />
              <span>Copy package</span>
            </button>
          </div>
        </section>
      )}

      {!canPhone ? (
        <EmptyState compact icon="apps" title="Phone access needed" text="Enable phone access to list apps installed on your phone." />
      ) : !online ? (
        <EmptyState compact icon="wifi_off" title="Phone is offline" text="Reconnect from Home to load the app list." actionLabel="Reconnect" onAction={() => navigate('home')} />
      ) : filtered.length === 0 ? (
        <EmptyState
          compact
          icon="apps"
          title={loading ? 'Loading all installed apps…' : loadError ? 'Could not load apps' : search ? 'No matching apps' : 'No launchable apps'}
          text={loading ? undefined : loadError || (search ? 'Try a different app name or package.' : 'Apps installed on your phone appear here.')}
          actionLabel={!loading ? 'Refresh' : undefined}
          onAction={!loading ? loadApps : undefined}
        />
      ) : (
        <div className="phx-apps-grid" role="list" aria-label="Installed phone apps">
          {filtered.map((item) => {
            const isSel = selectedPkg === item.package
            const isOpening = windowBusyPkg === item.package
            return (
              <button
                key={item.package}
                type="button"
                role="listitem"
                className={`phx-app-card${isSel ? ' is-sel' : ''}`}
                title={`${item.name} (${item.package}) — Click to open in an isolated phone window`}
                onClick={() => handleOpenWindow(item)}
              >
                <span className="phx-app-card-icon-well">
                  <AppIconBadge
                    app={item.name}
                    pkg={item.package}
                    icons={icons}
                    size={28}
                    radius={7}
                  />
                </span>
                <div className="phx-app-card-copy">
                  <span className="phx-app-card-name">{item.name}</span>
                  <span className="phx-app-card-pkg">
                    {isOpening ? 'Opening…' : 'Open window'}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
