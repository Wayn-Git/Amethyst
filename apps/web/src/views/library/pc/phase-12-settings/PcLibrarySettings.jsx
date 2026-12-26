import { useEffect, useState } from 'react'
import { api } from '../../../../api.js'
import { useApp } from '../../../../store.jsx'
import { storedIdentity, removeIdentity } from '../../../../lib/credentials.js'
import { safeStorage } from '../../../../lib/storage.js'
import '../pc-shared.css'
import './phase-12.css'

const svgProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
}

function SectionIcon({ id }) {
  switch (id) {
    case 'library':
      return (
        <svg width="15" height="15" {...svgProps}>
          <path d="M5 4v16M10 4v16M15 6l4 14M14 5l4-1" />
        </svg>
      )
    case 'appearance':
      return (
        <svg width="15" height="15" {...svgProps}>
          <path d="M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8z" />
          <path d="M18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9z" />
        </svg>
      )
    case 'notifications':
      return (
        <svg width="15" height="15" {...svgProps}>
          <path d="M6 16V11a6 6 0 0112 0v5l2 2H4z" />
          <path d="M10 21h4" />
        </svg>
      )
    case 'data':
      return (
        <svg width="15" height="15" {...svgProps}>
          <path d="M12 4v11M8 11l4 4 4-4M5 20h14" />
        </svg>
      )
    case 'account':
      return (
        <svg width="15" height="15" {...svgProps}>
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0116 0" />
        </svg>
      )
    default:
      return null
  }
}

const SECTIONS = [
  { id: 'library', label: 'Library' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'storage', label: 'Google Drive & Sync' },
  { id: 'data', label: 'Data' },
  { id: 'account', label: 'Account' },
]

function initialsOf(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

export default function PcLibrarySettings({
  tagCounts,
  onBack,
  onOpenTags,
  onLayoutChange,
  showToast,
  toast: toastProp,
}) {
  const app = useApp?.() || {}
  const toast = showToast || toastProp || app.toast || (() => {})

  const [activeSection, setActiveSection] = useState('library')
  const [identity, setIdentity] = useState(() => storedIdentity?.() || null)

  const [defaultView, setDefaultView] = useState(() =>
    safeStorage.getItem('amethyst_lib_layout', safeStorage.getItem('amethyst.default_view') || 'grid'),
  )
  const [defaultCollection, setDefaultCollection] = useState(() =>
    safeStorage.getItem('amethyst.default_collection', ''),
  )
  const [collections, setCollections] = useState([])
  const [autoEnrich, setAutoEnrich] = useState(true)
  const [autoSaveShare, setAutoSaveShare] = useState(
    () => safeStorage.getItem('amethyst.auto_save_share') === '1',
  )
  const [reminders, setReminders] = useState(
    () => safeStorage.getItem('amethyst.reminders') !== '0',
  )
  const [priceAlerts, setPriceAlerts] = useState(
    () => safeStorage.getItem('amethyst.price_alerts') === '1',
  )
  const [counts, setCounts] = useState(null)
  const [exporting, setExporting] = useState(false)
  const [driveConnected, setDriveConnected] = useState(false)
  const [connectingDrive, setConnectingDrive] = useState(false)
  const [syncingDrive, setSyncingDrive] = useState(false)
  const [gdriveRoot, setGdriveRoot] = useState('Amethyst/library')

  const themeMode = app.prefs?.themeMode || safeStorage.getItem('amethyst.theme_mode', 'dark')
  const textSize = Number(app.prefs?.textSize || 100)

  useEffect(() => {
    let mounted = true
    api
      .libraryCounts?.()
      .then((res) => {
        if (mounted && res) setCounts(res)
      })
      .catch(() => {})

    api
      .librarySettings?.()
      .then((settings) => {
        if (mounted && settings && settings.auto_enrich !== undefined) {
          setAutoEnrich(Boolean(settings.auto_enrich))
        }
      })
      .catch(() => {})

    api
      .libraryLists?.()
      .then((res) => {
        const list = Array.isArray(res) ? res : res?.lists || res?.items || []
        if (mounted) setCollections(list)
      })
      .catch(() => {})

    api
      .connectorsConnected?.()
      .then((res) => {
        if (!mounted) return
        const services = res?.services || []
        const gd = services.find((s) => s.id === 'googledrive' || s.name === 'googledrive')
        setDriveConnected(Boolean(gd && (gd.connected || gd.status === 'ACTIVE')))
      })
      .catch(() => {})

    api
      .storageConfig?.()
      .then((cfg) => {
        if (mounted && cfg?.gdrive_root_name) setGdriveRoot(cfg.gdrive_root_name)
      })
      .catch(() => {})

    return () => {
      mounted = false
    }
  }, [])

  const handleDefaultView = (mode) => {
    setDefaultView(mode)
    safeStorage.setItem('amethyst_lib_layout', mode)
    safeStorage.setItem('amethyst.default_view', mode)
    onLayoutChange?.(mode)
    toast(`Default view set to ${mode}`)
  }

  const handleDefaultCollection = (val) => {
    setDefaultCollection(val)
    safeStorage.setItem('amethyst.default_collection', val)
  }

  const handleToggleAutoEnrich = async () => {
    const next = !autoEnrich
    setAutoEnrich(next)
    try {
      await api.updateLibrarySettings?.({ auto_enrich: next })
      toast(next ? 'Auto-enrich enabled' : 'Auto-enrich paused')
    } catch (err) {
      setAutoEnrich(!next)
      toast(`Failed to update auto-enrich: ${err.message}`)
    }
  }

  const handleToggleAutoSave = () => {
    const next = !autoSaveShare
    setAutoSaveShare(next)
    safeStorage.setItem('amethyst.auto_save_share', next ? '1' : '0')
    toast(next ? 'Browser extension auto-save enabled' : 'Browser extension auto-save disabled')
  }

  const handleTheme = (mode) => {
    safeStorage.setItem('amethyst.theme_mode', mode)
    app.setPref?.('themeMode', mode)
  }

  const handleTextSize = (size) => {
    app.setPref?.('textSize', Number(size))
  }

  const handleToggleReminders = () => {
    const next = !reminders
    setReminders(next)
    safeStorage.setItem('amethyst.reminders', next ? '1' : '0')
  }

  const handleTogglePriceAlerts = () => {
    const next = !priceAlerts
    setPriceAlerts(next)
    safeStorage.setItem('amethyst.price_alerts', next ? '1' : '0')
  }

  const handleExport = async () => {
    setExporting(true)
    try {
      const res = await api.library?.({ limit: 1000 })
      const items = Array.isArray(res) ? res : res?.items || []
      const payload = {
        app: 'Amethyst',
        version: '1.0',
        exported_at: new Date().toISOString(),
        item_count: items.length,
        items,
      }
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `amethyst-library-${new Date().toISOString().slice(0, 10)}.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      toast(`Exported ${items.length} items`)
    } catch (err) {
      toast(`Export failed: ${err.message}`)
    } finally {
      setExporting(false)
    }
  }

  const handleConnectDrive = async () => {
    setConnectingDrive(true)
    try {
      const res = await api.connectorsAuthorize?.('googledrive')
      if (res?.already_connected) {
        setDriveConnected(true)
        toast('Google Drive connected')
      } else if (res?.url) {
        window.open(res.url, '_blank', 'noopener,noreferrer')
        toast('Complete Google Drive sign-in in the opened tab')
      }
    } catch (err) {
      toast(err?.message || 'Could not connect Google Drive')
    } finally {
      setConnectingDrive(false)
    }
  }

  const handleSyncNow = async () => {
    setSyncingDrive(true)
    try {
      await api.updateStorageConfig?.({ gdrive_root_name: gdriveRoot.trim() || 'Amethyst/library' })
      await api.librarySyncStart?.({ root_path: gdriveRoot.trim() || 'Amethyst/library' })
      toast('Two-way sync started with Google Drive')
    } catch (err) {
      toast(err?.message || 'Sync failed')
    } finally {
      setSyncingDrive(false)
    }
  }

  const handleSignOut = async () => {
    try {
      await removeIdentity?.()
      setIdentity(null)
      toast('Signed out')
    } catch (err) {
      toast(err?.message || 'Sign out failed')
    }
  }

  const scrollTo = (id) => {
    setActiveSection(id)
    const el = document.getElementById(`pc12-sec-${id}`)
    el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }

  const resolvedTagCount =
    counts?.tags != null
      ? counts.tags
      : tagCounts && typeof tagCounts === 'object'
        ? Object.keys(tagCounts).length
        : null

  return (
    <div className="pc-lib-root">
      <div className="pc-lib-container">
        {onBack && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
            <button
              type="button"
              aria-label="Back"
              className="pc-lib-btn pc-lib-btn--icon"
              style={{ width: 32, height: 32 }}
              onClick={onBack}
            >
              <svg width="16" height="16" {...svgProps}>
                <path d="M15 5l-7 7 7 7" />
              </svg>
            </button>
            <span style={{ fontSize: 13, color: 'var(--mute)', fontWeight: 500 }}>Library / Settings</span>
          </div>
        )}

        <h1 className="pc12-h1">Settings</h1>

        <div className="pc12-grid">
          <nav className="pc12-nav" aria-label="Settings sections">
            {SECTIONS.map((sec) => {
              const active = activeSection === sec.id
              return (
                <button
                  key={sec.id}
                  type="button"
                  className={`pc12-nav-item${active ? ' is-active' : ''}`}
                  onClick={() => scrollTo(sec.id)}
                >
                  <SectionIcon id={sec.id} />
                  {sec.label}
                </button>
              )
            })}
          </nav>

          <div className="pc12-body">
            {identity && (identity.name || identity.email) && (
              <div id="pc12-sec-account" className="pc12-profile">
                <span className="pc12-avatar">{initialsOf(identity.name || identity.email)}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  {identity.name && (
                    <div className="pc-lib-clamp1" style={{ fontSize: 15, fontWeight: 700 }}>
                      {identity.name}
                    </div>
                  )}
                  {identity.email && (
                    <div className="pc-lib-clamp1" style={{ fontSize: 12.5, color: 'var(--mute)' }}>
                      {identity.email}
                    </div>
                  )}
                </div>
              </div>
            )}

            <section id="pc12-sec-library" className="pc12-sec">
              <div className="pc-lib-mono pc12-sec-label">Library</div>
              <div className="pc12-card">
                <div className="pc12-row">
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>Default view</div>
                  </div>
                  <div className="pc12-seg" style={{ width: 130 }} role="group" aria-label="Default view">
                    {['list', 'grid'].map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        className={`pc12-seg-btn${defaultView === mode ? ' is-active' : ''}`}
                        aria-pressed={defaultView === mode}
                        onClick={() => handleDefaultView(mode)}
                      >
                        {mode === 'list' ? 'List' : 'Grid'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pc12-row">
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>Default collection</div>
                  </div>
                  <select
                    aria-label="Default collection"
                    className="pc12-select"
                    value={defaultCollection}
                    onChange={(e) => handleDefaultCollection(e.target.value)}
                  >
                    <option value="">None</option>
                    {collections.map((col) => (
                      <option key={col.id ?? col.name} value={String(col.id ?? col.name)}>
                        {col.name || col.title}
                      </option>
                    ))}
                  </select>
                </div>

                {onOpenTags && (
                  <button type="button" className="pc12-row-btn" onClick={onOpenTags}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 600 }}>Manage tags</div>
                    </div>
                    <span style={{ fontSize: 13, color: 'var(--mute)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      {resolvedTagCount != null ? resolvedTagCount : ''}
                      <svg width="13" height="13" {...svgProps} strokeWidth={2.4}>
                        <path d="M9 5l7 7-7 7" />
                      </svg>
                    </span>
                  </button>
                )}

                <div className="pc12-row">
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>Auto-enrich saves</div>
                    <div style={{ fontSize: 12, color: 'var(--mute)', marginTop: 2 }}>
                      Summarize and extract metadata automatically
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoEnrich}
                    aria-label="Auto-enrich saves"
                    className={`pc12-switch${autoEnrich ? ' is-on' : ''}`}
                    onClick={handleToggleAutoEnrich}
                  >
                    <span className="pc12-switch-knob" />
                  </button>
                </div>

                <div className="pc12-row">
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>Save from the browser extension</div>
                    <div style={{ fontSize: 12, color: 'var(--mute)', marginTop: 2 }}>
                      Adds a Save button to your browser
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoSaveShare}
                    aria-label="Save from the browser extension"
                    className={`pc12-switch${autoSaveShare ? ' is-on' : ''}`}
                    onClick={handleToggleAutoSave}
                  >
                    <span className="pc12-switch-knob" />
                  </button>
                </div>
              </div>
            </section>

            <section id="pc12-sec-appearance" className="pc12-sec">
              <div className="pc-lib-mono pc12-sec-label">Appearance</div>
              <div className="pc12-card">
                <div className="pc12-row">
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>Theme</div>
                  </div>
                  <div className="pc12-seg" style={{ width: 210 }} role="group" aria-label="Theme">
                    {[
                      { id: 'system', label: 'System' },
                      { id: 'light', label: 'Light' },
                      { id: 'dark', label: 'Dark' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`pc12-seg-btn${themeMode === opt.id ? ' is-active' : ''}`}
                        aria-pressed={themeMode === opt.id}
                        onClick={() => handleTheme(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pc12-row">
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>Text size</div>
                  </div>
                  <select
                    aria-label="Text size"
                    className="pc12-select"
                    value={String(textSize)}
                    onChange={(e) => handleTextSize(e.target.value)}
                  >
                    <option value="90">Small</option>
                    <option value="100">Default</option>
                    <option value="110">Large</option>
                  </select>
                </div>
              </div>
            </section>

            <section id="pc12-sec-notifications" className="pc12-sec">
              <div className="pc-lib-mono pc12-sec-label">Notifications</div>
              <div className="pc12-card">
                <div className="pc12-row">
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>Reminders</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={reminders}
                    aria-label="Reminders"
                    className={`pc12-switch${reminders ? ' is-on' : ''}`}
                    onClick={handleToggleReminders}
                  >
                    <span className="pc12-switch-knob" />
                  </button>
                </div>

                <div className="pc12-row">
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>Price alerts</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={priceAlerts}
                    aria-label="Price alerts"
                    className={`pc12-switch${priceAlerts ? ' is-on' : ''}`}
                    onClick={handleTogglePriceAlerts}
                  >
                    <span className="pc12-switch-knob" />
                  </button>
                </div>
              </div>
            </section>

            <section id="pc12-sec-storage" className="pc12-sec">
              <div className="pc-lib-mono pc12-sec-label">Google Drive & Sync</div>
              <div className="pc12-card">
                <div className="pc12-row">
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>Google Drive</div>
                    <div style={{ fontSize: 12, color: 'var(--mute)', marginTop: 2 }}>
                      {driveConnected ? 'Connected for two-way library sync' : 'Not connected'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="pc-lib-btn"
                    disabled={connectingDrive}
                    onClick={handleConnectDrive}
                  >
                    {connectingDrive ? 'Opening…' : driveConnected ? 'Reconnect' : 'Connect'}
                  </button>
                </div>

                <div className="pc12-row">
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>Drive folder</div>
                    <input
                      type="text"
                      className="pc-lib-input"
                      value={gdriveRoot}
                      onChange={(e) => setGdriveRoot(e.target.value)}
                      placeholder="Amethyst/library"
                      style={{ marginTop: 6, width: '100%', maxWidth: 260 }}
                    />
                  </div>
                  <button
                    type="button"
                    className="pc-lib-btn"
                    disabled={syncingDrive || !driveConnected}
                    onClick={handleSyncNow}
                  >
                    {syncingDrive ? 'Syncing…' : 'Sync now'}
                  </button>
                </div>

                <div className="pc12-row">
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>Connected platforms</div>
                    <div style={{ fontSize: 12, color: 'var(--mute)', marginTop: 2 }}>
                      Connect apps, links, and APIs
                    </div>
                  </div>
                  <button
                    type="button"
                    className="pc-lib-btn"
                    onClick={() => {
                      window.location.hash = '#/capabilities'
                      onBack?.()
                    }}
                  >
                    Open Platforms
                  </button>
                </div>
              </div>
            </section>

            <section id="pc12-sec-data" className="pc12-sec">
              <div className="pc-lib-mono pc12-sec-label">Data</div>
              <div className="pc12-card">
                <div className="pc12-row">
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13.5, fontWeight: 600 }}>Export library</div>
                    <div style={{ fontSize: 12, color: 'var(--mute)', marginTop: 2 }}>
                      Download saved items as JSON
                    </div>
                  </div>
                  <button
                    type="button"
                    className="pc-lib-btn"
                    disabled={exporting}
                    onClick={handleExport}
                  >
                    <svg width="15" height="15" {...svgProps}>
                      <path d="M12 4v11M8 11l4 4 4-4M5 20h14" />
                    </svg>
                    {exporting ? 'Exporting…' : 'Export'}
                  </button>
                </div>

                {counts && (
                  <div className="pc12-row">
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 600 }}>Storage</div>
                    </div>
                    <span className="pc-lib-mono" style={{ fontSize: 12, color: 'var(--mute)' }}>
                      {counts.saved ?? counts.total ?? 0} items
                      {counts.collections != null ? ` · ${counts.collections} collections` : ''}
                    </span>
                  </div>
                )}
              </div>
            </section>

            {identity && (
              <button
                type="button"
                className="pc-lib-btn pc-lib-btn--danger"
                style={{ height: 38 }}
                onClick={handleSignOut}
              >
                Sign out
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
