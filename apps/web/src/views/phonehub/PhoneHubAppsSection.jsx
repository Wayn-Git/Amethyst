import { useCallback, useEffect, useMemo, useState } from 'react'
import { appendAuthToken, api, getBase } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState } from './PhoneHubChrome.jsx'
import { AppIconBadge, usePhoneAppIcons } from './AppIconBadge.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { runNativePhoneCommand } from '../phoneHubClient.js'
import { formatSize } from './phonehubUtils.js'

export default function PhoneHubAppsSection() {
  const ctx = usePhoneHub()
  const { activeDevice, online, setNotice, setError, navigate, copyText } = ctx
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
  const [updateInfo, setUpdateInfo] = useState(null)

  const loadApps = useCallback(async () => {
    if (!canPhone || !online) {
      setLoading(false)
      if (canPhone && !online) setLoadError('Phone is offline. Reconnect from Home to load apps.')
      return
    }
    setLoading(true)
    setLoadError('')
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
    [apps, selectedPkg]
  )

  const handleOpenWindow = async (appItem) => {
    if (!appItem?.package || windowBusyPkg) return
    setSelectedPkg(appItem.package)
    setWindowBusyPkg(appItem.package)
    try {
      const res = await api.post('/phone/mirror', {
        package: appItem.package,
        app_name: appItem.name || appItem.package,
        new_display: true,
      })
      setNotice(
        res?.already_running
          ? `${appItem.name} window is already open.`
          : `Opened ${appItem.name} in an isolated phone window.`
      )
    } catch (err) {
      setError(err?.message || `Connect USB ADB with scrcpy to open ${appItem.name} in its own window.`)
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
    <div className="phx-apps-shell">
      {!canPhone && activeDevice?.nativeDevice && (
        <div className="phx-select-bar">
          <span>Phone access is not granted for this device.</span>
          <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('settings', { settingsCategory: 'Devices' })}>
            Open Devices
          </button>
        </div>
      )}

      <section className="phx-bcard" aria-label="App filter and search">
        <div className="phx-apps-toolbar">
          <div className="phx-search-wrap" style={{ flex: '1 1 280px', minWidth: 200 }}>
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

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <div className="phx-sg" role="group" aria-label="Filter apps">
              {[
                { id: 'all', label: `All (${counts.all})` },
                { id: 'user', label: `Installed (${counts.user})` },
                { id: 'system', label: `System (${counts.system})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={scopeFilter === tab.id ? 'is-sel' : ''}
                  aria-pressed={scopeFilter === tab.id}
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
              <Icon name={loading ? 'loader' : 'refresh'} size={14} /> Refresh
            </button>
            {updateInfo && (
              <a
                className="phx-b phx-btn-sm"
                href={appendAuthToken(`${getBase()}/mobile/update/apk`)}
                download
                title={`Amethyst Android ${updateInfo.version} (${formatSize(updateInfo.size)})`}
              >
                <Icon name="download" size={14} /> APK
              </a>
            )}
          </div>
        </div>
      </section>

      {selectedApp && (
        <section className="phx-bcard" aria-label="Selected app actions">
          <div className="phx-app-inspector">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: '1 1 240px' }}>
              <AppIconBadge
                app={selectedApp.name}
                pkg={selectedApp.package}
                icons={icons}
                size={44}
                radius={11}
              />
              <div className="phx-t" style={{ minWidth: 0 }}>
                <b>{selectedApp.name}</b>
                <span className="phx-mut phx-app-inspector-pkg">{selectedApp.package}</span>
              </div>
            </div>
            <div className="phx-row-actions" style={{ flexWrap: 'wrap' }}>
              <button
                type="button"
                className="phx-p phx-btn-sm"
                disabled={windowBusyPkg === selectedApp.package}
                onClick={() => handleOpenWindow(selectedApp)}
              >
                <Icon name="screen" size={14} />
                {windowBusyPkg === selectedApp.package ? 'Opening window…' : 'Open phone window'}
              </button>
              <button
                type="button"
                className="phx-b phx-btn-sm"
                disabled={!online}
                onClick={() => handleLaunchOnPhone(selectedApp)}
              >
                <Icon name="phone" size={14} /> Open on phone
              </button>
              <button
                type="button"
                className="phx-b phx-btn-sm"
                onClick={() => copyText(selectedApp.package, 'Copied package name')}
              >
                <Icon name="copy" size={14} /> Copy package
              </button>
            </div>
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
                <AppIconBadge
                  app={item.name}
                  pkg={item.package}
                  icons={icons}
                  size={56}
                  radius={14}
                />
                <span className="phx-app-card-name">{item.name}</span>
                <span className="phx-app-card-pkg">
                  {isOpening ? 'Opening…' : 'Open window'}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
