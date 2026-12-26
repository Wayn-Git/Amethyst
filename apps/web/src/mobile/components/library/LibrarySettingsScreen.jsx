import { useState, useEffect, useRef } from 'react'
import { motion } from 'framer-motion'
import { HeaderCircleButton, SectionLabel } from '../libraryUi.jsx'
import { INK, MUTED, BLUE, DANGER_RED, CARD_SHADOW, LINE } from './tokens.js'
import { api, openUrl } from '../../../api.js'
import { storedIdentity, removeIdentity } from '../../../lib/credentials.js'
import { safeStorage } from '../../../lib/storage.js'
import { loadSavedItems } from '../../capturePipeline.js'
import { getSecureKey, setSecureKey, removeSecureKey } from '../../secureStorage.js'
import { clearBundle } from '../../bundle.js'
import { syncProviderToBackend } from '../../liveBridge.js'
import { syncCollections } from '../../collectionsSync.js'
import { getConnectionStatus, updateServiceConnection } from '../../connectionStatus.js'

export default function LibrarySettingsScreen({
  open = true,
  onClose,
  onBack,
  onOpenTags,
  onSyncNow,
  syncing = false,
  onSignOut,
  showToast,
}) {
  const handleClose = onBack || onClose
  const [user, setUser] = useState(() => storedIdentity() || { name: 'User', email: 'user@amethyst.local' })
  const [defaultView, setDefaultView] = useState(() => safeStorage.getItem('amethyst.default_view') || 'list')
  const [autoSaveShare, setAutoSaveShare] = useState(() => safeStorage.getItem('amethyst.auto_save_share') === '1')
  const [reminders, setReminders] = useState(() => safeStorage.getItem('amethyst.reminders') !== '0')
  const [priceAlerts, setPriceAlerts] = useState(() => safeStorage.getItem('amethyst.price_alerts') === '1')
  const [storageStats, setStorageStats] = useState({ items: 0, collections: 0 })

  // Real backend library settings & keys
  const [autoEnrich, setAutoEnrich] = useState(true)
  const [enrichModel, setEnrichModel] = useState('gemini-3.5-flash')
  const [geminiKeyConfigured, setGeminiKeyConfigured] = useState(false)
  const [geminiKeyInput, setGeminiKeyInput] = useState('')
  const [showKeyInput, setShowKeyInput] = useState(false)
  const [savingKey, setSavingKey] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [purging, setPurging] = useState(false)
  const [driveConnected, setDriveConnected] = useState(() => getConnectionStatus().googleDrive === 'connected')
  const [connectingDrive, setConnectingDrive] = useState(false)
  const [syncingNow, setSyncingNow] = useState(false)
  const [showComposioInput, setShowComposioInput] = useState(false)
  const [composioKeyInput, setComposioKeyInput] = useState('')
  const [gdriveRoot, setGdriveRoot] = useState('Amethyst/library')
  const [connectedApps, setConnectedApps] = useState([])
  const drivePollRef = useRef(null)

  useEffect(() => () => {
    if (drivePollRef.current) clearInterval(drivePollRef.current)
  }, [])

  // Load real settings and keys on open
  useEffect(() => {
    if (!open) return

    // 1. Storage counts (server + local fallback)
    api
      .libraryCounts()
      .then((res) => {
        setStorageStats({
          items: res?.saved || 0,
          collections: res?.collections || 0,
        })
      })
      .catch(() => {
        try {
          const cached = safeStorage.getItem('amethyst.cached_library')
          const list = cached ? JSON.parse(cached) : []
          const saved = loadSavedItems()
          setStorageStats({
            items: Math.max(list.length, saved.length),
            collections: 0,
          })
        } catch {}
      })

    // 2. Library settings (auto_enrich, enrich_model)
    api
      .librarySettings?.()
      .then((settings) => {
        if (settings) {
          if (settings.auto_enrich !== undefined) setAutoEnrich(Boolean(settings.auto_enrich))
          if (settings.enrich_model) setEnrichModel(settings.enrich_model)
        }
      })
      .catch(() => {})

    // 3. Library keys status (server + local check)
    const localKey = safeStorage.getItem('amethyst.gemini_api_key')
    if (localKey) {
      setGeminiKeyConfigured(true)
    }
    getSecureKey?.('GEMINI_API_KEY').then((sk) => {
      if (sk) setGeminiKeyConfigured(true)
    }).catch(() => {})

    api
      .libraryKeys?.()
      .then((keys) => {
        if (keys?.gemini?.configured) {
          setGeminiKeyConfigured(true)
        } else if (!localKey) {
          setGeminiKeyConfigured(false)
        }
      })
      .catch(() => {})

    // 4. Google Drive & connected platforms status
    api
      .connectorsConnected?.()
      .then((res) => {
        const services = res?.services || []
        setConnectedApps(services)
        const gd = services.find((s) => s.id === 'googledrive' || s.name === 'googledrive')
        if (gd && (gd.connected || gd.status === 'ACTIVE')) {
          setDriveConnected(true)
        }
      })
      .catch(() => {})

    api
      .storageConfig?.()
      .then((cfg) => {
        if (cfg?.gdrive_root_name) setGdriveRoot(cfg.gdrive_root_name)
      })
      .catch(() => {})

    getSecureKey?.('COMPOSIO_API_KEY')
      .then((k) => {
        if (k) setDriveConnected(true)
      })
      .catch(() => {})
  }, [open])

  // Toggle Auto-enrich (saved to backend)
  const handleToggleAutoEnrich = async () => {
    const next = !autoEnrich
    setAutoEnrich(next)
    try {
      await api.updateLibrarySettings?.({ auto_enrich: next })
      showToast?.(next ? 'AI auto-enrichment enabled' : 'AI auto-enrichment paused')
    } catch (err) {
      setAutoEnrich(!next)
      showToast?.(`Failed to update auto-enrich: ${err.message}`)
    }
  }

  // Change AI model (saved to backend)
  const handleSelectModel = async (modelName) => {
    setEnrichModel(modelName)
    try {
      await api.updateLibrarySettings?.({
        enrich_provider: 'google',
        enrich_model: modelName,
      })
      showToast?.(`Library AI model set to ${modelName}`)
    } catch (err) {
      showToast?.(`Failed to update model: ${err.message}`)
    }
  }

  // Save Gemini API Key (persisted locally and synced to backend if available)
  const handleSaveGeminiKey = async () => {
    const cleanKey = geminiKeyInput.trim()
    if (!cleanKey) return
    setSavingKey(true)
    safeStorage.setItem('amethyst.gemini_api_key', cleanKey)
    try {
      await setSecureKey?.('GEMINI_API_KEY', cleanKey).catch(() => {})
    } catch {}

    try {
      const res = await api.updateLibraryKeys?.({ gemini_api_key: cleanKey })
      if (res?.gemini?.configured) {
        setGeminiKeyConfigured(true)
      }
    } catch (err) {
      console.warn('Backend key sync deferred (offline):', err.message)
    }

    setGeminiKeyConfigured(true)
    setGeminiKeyInput('')
    setShowKeyInput(false)
    showToast?.('Gemini API key saved! Gemini 3.5 Flash Lite ready.')
    setSavingKey(false)
  }

  // Delete Gemini API Key
  const handleDeleteGeminiKey = async () => {
    safeStorage.removeItem('amethyst.gemini_api_key')
    try {
      await removeSecureKey?.('GEMINI_API_KEY').catch(() => {})
    } catch {}
    try {
      await api.deleteLibraryKey?.('gemini')
    } catch (err) {
      console.warn('Backend key delete deferred:', err.message)
    }
    setGeminiKeyConfigured(false)
    setShowKeyInput(false)
    showToast?.('Gemini API key removed')
  }

  // Real Export Library to JSON (with offline local fallback)
  const handleExportLibrary = async () => {
    setExporting(true)
    showToast?.('Fetching library items for export…')
    try {
      let items = []
      try {
        const res = await api.library?.({ limit: 1000 })
        items = Array.isArray(res) ? res : res?.items || []
      } catch {
        const cached = safeStorage.getItem('amethyst.cached_library')
        if (cached) {
          try { items = JSON.parse(cached) } catch {}
        }
        const saved = loadSavedItems()
        if (Array.isArray(saved) && saved.length > 0) {
          items = [...saved, ...items.filter((i) => !saved.some((s) => s.id === i.id))]
        }
      }
      const exportData = {
        app: 'Amethyst',
        version: '1.0',
        exported_at: new Date().toISOString(),
        item_count: items.length,
        items,
      }

      const jsonStr = JSON.stringify(exportData, null, 2)
      const blob = new Blob([jsonStr], { type: 'application/json' })
      const dateStr = new Date().toISOString().slice(0, 10)
      const fileName = `amethyst-library-${dateStr}.json`

      // Web file download
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)

      showToast?.(`Exported ${items.length} items to ${fileName}`)
    } catch (err) {
      showToast?.(`Export failed: ${err.message}`)
    } finally {
      setExporting(false)
    }
  }

  // Real Purge Cache
  const handlePurgeMedia = async () => {
    setPurging(true)
    try {
      await api.purgeLibraryMedia?.()
      showToast?.('Media cache cleaned successfully')
    } catch (err) {
      showToast?.(`Purge failed: ${err.message}`)
    } finally {
      setPurging(false)
    }
  }

  const handleConnectDrive = async () => {
    if (connectingDrive) return
    setConnectingDrive(true)
    try {
      const res = await api.connectorsAuthorize?.('googledrive')
      if (res?.already_connected) {
        setDriveConnected(true)
        await updateServiceConnection?.('googleDrive', { expired: false }).catch(() => {})
        showToast?.('Google Drive connected')
        setConnectingDrive(false)
        return
      }
      if (res?.url) {
        openUrl(res.url)
        showToast?.('Complete Google Drive sign-in, then return here')
        if (drivePollRef.current) clearInterval(drivePollRef.current)
        let polls = 0
        drivePollRef.current = setInterval(async () => {
          polls += 1
          try {
            const st = await api.connectorsStatus?.('googledrive').catch(() => null)
            const services = st?.services || (await api.connectorsConnected?.().catch(() => null))?.services || []
            const gd = services.find((s) => s.id === 'googledrive' || s.name === 'googledrive')
            if (gd && (gd.connected || gd.status === 'ACTIVE')) {
              clearInterval(drivePollRef.current)
              drivePollRef.current = null
              setDriveConnected(true)
              setConnectingDrive(false)
              await updateServiceConnection?.('googleDrive', { expired: false }).catch(() => {})
              showToast?.('Google Drive connected')
              onSyncNow?.()
              return
            }
          } catch {}
          if (polls >= 30) {
            clearInterval(drivePollRef.current)
            drivePollRef.current = null
            setConnectingDrive(false)
          }
        }, 2000)
        return
      }
      setShowComposioInput(true)
    } catch {
      setShowComposioInput(true)
      showToast?.('Enter Composio key or connect when PC is online')
    } finally {
      if (!drivePollRef.current) setConnectingDrive(false)
    }
  }

  const handleSaveComposioKey = async () => {
    const clean = composioKeyInput.trim()
    if (clean.length < 8) {
      showToast?.('Enter a valid Composio API key')
      return
    }
    try {
      await setSecureKey('COMPOSIO_API_KEY', clean)
      await updateServiceConnection?.('composio', { apiKey: clean, userId: 'default', expired: false })
      await syncProviderToBackend({ provider: 'composio', apiKey: clean, userId: 'default' }).catch(() => {})
      setDriveConnected(true)
      setComposioKeyInput('')
      setShowComposioInput(false)
      showToast?.('Google Drive key saved')
    } catch (err) {
      showToast?.(err?.message || 'Could not save key')
    }
  }

  const handleSyncDriveNow = async () => {
    if (syncingNow || syncing) return
    setSyncingNow(true)
    try {
      if (onSyncNow) {
        await onSyncNow()
      } else {
        await api.updateStorageConfig?.({ gdrive_root_name: gdriveRoot.trim() || 'Amethyst/library' }).catch(() => {})
        await api.librarySyncStart?.({ root_path: gdriveRoot.trim() || 'Amethyst/library' }).catch(() => {})
        await syncCollections({ isManual: true, fullPull: true, apiClient: api }).catch(() => null)
        showToast?.('Library sync triggered')
      }
    } catch (err) {
      showToast?.(err?.message || 'Sync failed')
    } finally {
      setSyncingNow(false)
    }
  }

  // Sign out
  const handleSignOut = async () => {
    try {
      await clearBundle?.().catch(() => {})
      await removeIdentity?.()
    } catch {}
    showToast?.('Signed out')
    if (onSignOut) {
      await onSignOut()
    } else {
      handleClose?.()
    }
  }

  const toggleAutoSave = () => {
    const next = !autoSaveShare
    setAutoSaveShare(next)
    safeStorage.setItem('amethyst.auto_save_share', next ? '1' : '0')
    showToast?.(next ? 'Auto-save from share sheet enabled' : 'Auto-save disabled')
  }

  const toggleReminders = () => {
    const next = !reminders
    setReminders(next)
    safeStorage.setItem('amethyst.reminders', next ? '1' : '0')
    showToast?.(next ? 'Reminders enabled' : 'Reminders disabled')
  }

  const togglePriceAlerts = () => {
    const next = !priceAlerts
    setPriceAlerts(next)
    safeStorage.setItem('amethyst.price_alerts', next ? '1' : '0')
    showToast?.(next ? 'Price alerts enabled' : 'Price alerts disabled')
  }

  const handleSetDefaultView = (v) => {
    setDefaultView(v)
    safeStorage.setItem('amethyst.default_view', v)
    showToast?.(`Default view set to ${v}`)
  }

  if (!open) return null

  return (
    <motion.div
      initial={{ x: '100%', opacity: 0.95 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: '100%', opacity: 0.95 }}
      transition={{ type: 'spring', damping: 32, stiffness: 360, mass: 0.8 }}
      style={{
        position: 'fixed',
        inset: 0,
        background: '#F2F2F7',
        zIndex: 120,
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        boxShadow: '-8px 0 32px rgba(0, 0, 0, 0.12)',
        willChange: 'transform',
      }}
    >
      {/* Top Header Bar */}
      <div
        style={{
          padding: 'max(52px, env(safe-area-inset-top, 0px)) 16px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <HeaderCircleButton label="Back" size={44} onClick={handleClose}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </HeaderCircleButton>
        <span style={{ fontSize: 17, fontWeight: 700, color: INK }}>Settings</span>
        <div style={{ width: 44 }} />
      </div>

      {/* Settings Scrollable Content */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          WebkitOverflowScrolling: 'touch',
          padding: '0 16px 40px',
        }}
      >
        {/* Profile Card */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            padding: 16,
            borderRadius: 22,
            background: '#FFFFFF',
            boxShadow: CARD_SHADOW,
            marginBottom: 24,
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 26,
              background: '#0B5FD9',
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 22,
              fontWeight: 800,
              flex: 'none',
            }}
          >
            {(user?.name || user?.username || 'A').charAt(0).toUpperCase()}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 18, fontWeight: 700, color: INK }}>
              {user?.name || user?.username || 'Account'}
            </div>
            <div style={{ fontSize: 14, color: MUTED }}>
              {user?.email || 'Connected device'}
            </div>
          </div>
        </div>

        {/* Group: Google Drive & Sync */}
        <SectionLabel text="Google Drive & Sync" style={{ margin: '14px 4px 10px' }} />
        <div style={{ borderRadius: 22, background: '#FFFFFF', boxShadow: CARD_SHADOW, overflow: 'hidden', marginBottom: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '14px 16px', borderBottom: `1px solid ${LINE}` }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 16, fontWeight: 550, color: INK }}>Google Drive</div>
              <div style={{ fontSize: 13, color: driveConnected ? '#34C759' : MUTED }}>
                {driveConnected ? `Connected · ${gdriveRoot}` : 'Not connected'}
              </div>
            </div>
            <button
              type="button"
              disabled={connectingDrive}
              onClick={handleConnectDrive}
              style={{
                padding: '7px 14px',
                borderRadius: 10,
                border: driveConnected ? '1px solid #D1D1D6' : 0,
                background: driveConnected ? '#FFFFFF' : BLUE,
                fontSize: 13,
                fontWeight: 700,
                color: driveConnected ? INK : '#FFFFFF',
                cursor: 'pointer',
                flex: 'none',
              }}
            >
              {connectingDrive ? 'Opening…' : driveConnected ? 'Reconnect' : 'Connect'}
            </button>
          </div>

          {showComposioInput && (
            <div style={{ padding: '12px 16px', borderBottom: `1px solid ${LINE}`, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <input
                type="password"
                placeholder="Paste Composio API key (ck_...)"
                value={composioKeyInput}
                onChange={(e) => setComposioKeyInput(e.target.value)}
                style={{
                  width: '100%',
                  height: 40,
                  padding: '0 12px',
                  borderRadius: 10,
                  border: '1.5px solid #D1D1D6',
                  fontSize: 13.5,
                  fontFamily: 'monospace',
                  boxSizing: 'border-box',
                }}
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setShowComposioInput(false)}
                  style={{ flex: 1, height: 36, borderRadius: 10, border: '1px solid #D1D1D6', background: '#FFFFFF', color: INK, fontSize: 13, fontWeight: 600 }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveComposioKey}
                  style={{ flex: 1, height: 36, borderRadius: 10, border: 0, background: BLUE, color: '#FFFFFF', fontSize: 13, fontWeight: 700 }}
                >
                  Save Key
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={syncingNow || syncing}
            onClick={handleSyncDriveNow}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              minHeight: 52,
              padding: '0 16px',
              border: 0,
              borderBottom: connectedApps.length ? `1px solid ${LINE}` : 0,
              background: 'transparent',
              fontSize: 16,
              fontWeight: 550,
              color: INK,
              cursor: 'pointer',
            }}
          >
            <span>{syncingNow || syncing ? 'Syncing library…' : 'Sync library now'}</span>
            <span style={{ fontSize: 13, fontWeight: 650, color: BLUE }}>
              {syncingNow || syncing ? 'Running' : 'Sync'}
            </span>
          </button>

          {connectedApps.length > 0 && (
            <div style={{ padding: '12px 16px' }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: MUTED, marginBottom: 6 }}>
                Connected platforms ({connectedApps.filter((a) => a.connected || a.status === 'ACTIVE').length})
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {connectedApps.filter((a) => a.connected || a.status === 'ACTIVE').map((app) => (
                  <span
                    key={app.id || app.name}
                    style={{
                      fontSize: 12,
                      fontWeight: 650,
                      padding: '4px 10px',
                      borderRadius: 999,
                      background: '#E4EDFC',
                      color: '#0A55C4',
                    }}
                  >
                    {app.name || app.id}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Group: AI Enrichment (Strictly Gemini 3.5 Flash Lite default for Library) */}
        <SectionLabel text="AI Enrichment" style={{ margin: '14px 4px 10px' }} />
        <div style={{ borderRadius: 22, background: '#FFFFFF', boxShadow: CARD_SHADOW, overflow: 'hidden', marginBottom: 24 }}>
          {/* Missing Model Prompt / Banner */}
          {!geminiKeyConfigured && (
            <div
              style={{
                padding: '14px 16px',
                background: '#FFF8E6',
                borderBottom: `1px solid ${LINE}`,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#B45309' }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <span style={{ fontSize: 14, fontWeight: 700 }}>Gemini Key Required</span>
              </div>
              <p style={{ margin: 0, fontSize: 13, lineHeight: '18px', color: '#78350F' }}>
                No model configured for Library. Configure your Gemini API Key for Gemini 3.5 Flash Lite (default for Library only) to enable automatic synthesis.
              </p>
            </div>
          )}

          {/* Auto-enrich toggle */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderBottom: `1px solid ${LINE}` }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 550, color: INK }}>Auto-enrich captures</div>
              <div style={{ fontSize: 13, color: MUTED }}>Extract summaries, takeaways &amp; tags</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoEnrich}
              onClick={handleToggleAutoEnrich}
              style={{
                width: 51,
                height: 31,
                borderRadius: 16,
                background: autoEnrich ? BLUE : '#E5E5EA',
                border: 0,
                padding: 2,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                transition: 'background 0.2s',
              }}
            >
              <div
                style={{
                  width: 27,
                  height: 27,
                  borderRadius: 14,
                  background: '#FFFFFF',
                  boxShadow: '0 2px 4px rgba(0,0,0,.2)',
                  transform: autoEnrich ? 'translateX(20px)' : 'translateX(0)',
                  transition: 'transform 0.2s',
                }}
              />
            </button>
          </div>

          {/* AI Model Selection */}
          <div style={{ padding: '12px 16px', borderBottom: `1px solid ${LINE}` }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ fontSize: 16, fontWeight: 550, color: INK }}>Library Model</span>
              <span style={{ fontSize: 12, fontWeight: 700, color: BLUE, background: 'rgba(11, 95, 217, 0.08)', padding: '3px 8px', borderRadius: 8 }}>
                Library Default
              </span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {[
                { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash (Default)' },
                { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview' },
                { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
              ].map((m) => {
                const active = enrichModel === m.id
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleSelectModel(m.id)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 12px',
                      borderRadius: 12,
                      border: active ? `1.5px solid ${BLUE}` : '1px solid #E5E5EA',
                      background: active ? 'rgba(11, 95, 217, 0.05)' : '#FAFAFA',
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <span style={{ fontSize: 14, fontWeight: active ? 700 : 500, color: INK }}>{m.label}</span>
                    {active && (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={BLUE} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Gemini API Key Configuration */}
          <div style={{ padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: showKeyInput ? 10 : 0 }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 550, color: INK }}>Google Gemini Key</div>
                <div style={{ fontSize: 13, color: geminiKeyConfigured ? '#34C759' : MUTED }}>
                  {geminiKeyConfigured ? 'Configured & active' : 'Not configured'}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {geminiKeyConfigured ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowKeyInput((v) => !v)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: 10,
                        border: '1px solid #D1D1D6',
                        background: '#FFFFFF',
                        fontSize: 13,
                        fontWeight: 600,
                        color: INK,
                        cursor: 'pointer',
                      }}
                    >
                      {showKeyInput ? 'Cancel' : 'Change'}
                    </button>
                    <button
                      type="button"
                      onClick={handleDeleteGeminiKey}
                      style={{
                        padding: '6px 10px',
                        borderRadius: 10,
                        border: '1px solid #FFCDD2',
                        background: '#FFEBEE',
                        fontSize: 13,
                        fontWeight: 600,
                        color: DANGER_RED,
                        cursor: 'pointer',
                      }}
                    >
                      Remove
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowKeyInput(true)}
                    style={{
                      padding: '7px 14px',
                      borderRadius: 10,
                      border: 0,
                      background: BLUE,
                      fontSize: 13,
                      fontWeight: 700,
                      color: '#FFFFFF',
                      cursor: 'pointer',
                    }}
                  >
                    Add Key
                  </button>
                )}
              </div>
            </div>

            {/* Expandable Key Input */}
            {(showKeyInput || !geminiKeyConfigured) && (
              <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <input
                  type="password"
                  placeholder="Paste Gemini API key (AIzaSy...)"
                  value={geminiKeyInput}
                  onChange={(e) => setGeminiKeyInput(e.target.value)}
                  style={{
                    width: '100%',
                    height: 42,
                    padding: '0 12px',
                    borderRadius: 12,
                    border: '1.5px solid #D1D1D6',
                    fontSize: 14,
                    fontFamily: 'monospace',
                    boxSizing: 'border-box',
                  }}
                />
                <button
                  type="button"
                  disabled={savingKey || !geminiKeyInput.trim()}
                  onClick={handleSaveGeminiKey}
                  style={{
                    height: 40,
                    borderRadius: 12,
                    border: 0,
                    background: BLUE,
                    color: '#FFFFFF',
                    fontSize: 14,
                    fontWeight: 700,
                    cursor: geminiKeyInput.trim() ? 'pointer' : 'default',
                    opacity: geminiKeyInput.trim() ? 1 : 0.6,
                  }}
                >
                  {savingKey ? 'Verifying & Saving…' : 'Save Gemini Key'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Group: Library Preferences */}
        <SectionLabel text="Library Preferences" style={{ margin: '14px 4px 10px' }} />
        <div style={{ borderRadius: 22, background: '#FFFFFF', boxShadow: CARD_SHADOW, overflow: 'hidden', marginBottom: 24 }}>
          {/* Default view */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: `1px solid ${LINE}` }}>
            <span style={{ fontSize: 16, fontWeight: 550, color: INK }}>Default view</span>
            <div style={{ display: 'flex', background: 'rgba(118,118,128,.12)', borderRadius: 14, padding: 2 }}>
              <button
                type="button"
                onClick={() => handleSetDefaultView('list')}
                style={{
                  height: 32,
                  padding: '0 12px',
                  borderRadius: 12,
                  border: 0,
                  background: defaultView === 'list' ? '#FFFFFF' : 'transparent',
                  color: INK,
                  fontSize: 13,
                  fontWeight: defaultView === 'list' ? 700 : 500,
                  cursor: 'pointer',
                  boxShadow: defaultView === 'list' ? '0 1px 3px rgba(0,0,0,.1)' : 'none',
                }}
              >
                List
              </button>
              <button
                type="button"
                onClick={() => handleSetDefaultView('grid')}
                style={{
                  height: 32,
                  padding: '0 12px',
                  borderRadius: 12,
                  border: 0,
                  background: defaultView === 'grid' ? '#FFFFFF' : 'transparent',
                  color: INK,
                  fontSize: 13,
                  fontWeight: defaultView === 'grid' ? 700 : 500,
                  cursor: 'pointer',
                  boxShadow: defaultView === 'grid' ? '0 1px 3px rgba(0,0,0,.1)' : 'none',
                }}
              >
                Grid
              </button>
            </div>
          </div>

          {/* Manage tags */}
          <button
            type="button"
            onClick={onOpenTags}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              minHeight: 52,
              padding: '0 16px',
              border: 0,
              borderBottom: `1px solid ${LINE}`,
              background: 'transparent',
              fontSize: 16,
              fontWeight: 550,
              color: INK,
              cursor: 'pointer',
            }}
          >
            <span>Manage tags</span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#C7C7CC" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </button>

          {/* Auto-save from share sheet toggle */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px' }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 550, color: INK }}>Auto-save from share</div>
              <div style={{ fontSize: 13, color: MUTED }}>Skip confirmation sheet</div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoSaveShare}
              onClick={toggleAutoSave}
              style={{
                width: 51,
                height: 31,
                borderRadius: 16,
                background: autoSaveShare ? BLUE : '#E5E5EA',
                border: 0,
                padding: 2,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                transition: 'background 0.2s',
              }}
            >
              <div
                style={{
                  width: 27,
                  height: 27,
                  borderRadius: 14,
                  background: '#FFFFFF',
                  boxShadow: '0 2px 4px rgba(0,0,0,.2)',
                  transform: autoSaveShare ? 'translateX(20px)' : 'translateX(0)',
                  transition: 'transform 0.2s',
                }}
              />
            </button>
          </div>
        </div>

        {/* Group: Notifications */}
        <SectionLabel text="Notifications" style={{ margin: '14px 4px 10px' }} />
        <div style={{ borderRadius: 22, background: '#FFFFFF', boxShadow: CARD_SHADOW, overflow: 'hidden', marginBottom: 24 }}>
          {/* Reminders toggle */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderBottom: `1px solid ${LINE}` }}>
            <span style={{ fontSize: 16, fontWeight: 550, color: INK }}>Reminders</span>
            <button
              type="button"
              role="switch"
              aria-checked={reminders}
              onClick={toggleReminders}
              style={{
                width: 51,
                height: 31,
                borderRadius: 16,
                background: reminders ? BLUE : '#E5E5EA',
                border: 0,
                padding: 2,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                transition: 'background 0.2s',
              }}
            >
              <div
                style={{
                  width: 27,
                  height: 27,
                  borderRadius: 14,
                  background: '#FFFFFF',
                  boxShadow: '0 2px 4px rgba(0,0,0,.2)',
                  transform: reminders ? 'translateX(20px)' : 'translateX(0)',
                  transition: 'transform 0.2s',
                }}
              />
            </button>
          </div>

          {/* Price alerts toggle */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px' }}>
            <span style={{ fontSize: 16, fontWeight: 550, color: INK }}>Price alerts</span>
            <button
              type="button"
              role="switch"
              aria-checked={priceAlerts}
              onClick={togglePriceAlerts}
              style={{
                width: 51,
                height: 31,
                borderRadius: 16,
                background: priceAlerts ? BLUE : '#E5E5EA',
                border: 0,
                padding: 2,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                transition: 'background 0.2s',
              }}
            >
              <div
                style={{
                  width: 27,
                  height: 27,
                  borderRadius: 14,
                  background: '#FFFFFF',
                  boxShadow: '0 2px 4px rgba(0,0,0,.2)',
                  transform: priceAlerts ? 'translateX(20px)' : 'translateX(0)',
                  transition: 'transform 0.2s',
                }}
              />
            </button>
          </div>
        </div>

        {/* Group: Data & Storage */}
        <SectionLabel text="Data & Storage" style={{ margin: '14px 4px 10px' }} />
        <div style={{ borderRadius: 22, background: '#FFFFFF', boxShadow: CARD_SHADOW, overflow: 'hidden', marginBottom: 28 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderBottom: `1px solid ${LINE}` }}>
            <span style={{ fontSize: 16, fontWeight: 550, color: INK }}>Saved items</span>
            <span style={{ fontSize: 15, fontWeight: 600, color: INK }}>{storageStats.items} items</span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderBottom: `1px solid ${LINE}` }}>
            <span style={{ fontSize: 16, fontWeight: 550, color: INK }}>Collections</span>
            <span style={{ fontSize: 15, fontWeight: 600, color: INK }}>{storageStats.collections} lists</span>
          </div>

          {/* Real Export library */}
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportLibrary}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              minHeight: 52,
              padding: '0 16px',
              border: 0,
              borderBottom: `1px solid ${LINE}`,
              background: 'transparent',
              fontSize: 16,
              fontWeight: 550,
              color: INK,
              cursor: 'pointer',
            }}
          >
            <span>{exporting ? 'Exporting JSON…' : 'Export library (JSON)'}</span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#C7C7CC" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          </button>

          {/* Clear media cache */}
          <button
            type="button"
            disabled={purging}
            onClick={handlePurgeMedia}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              minHeight: 52,
              padding: '0 16px',
              border: 0,
              background: 'transparent',
              fontSize: 16,
              fontWeight: 550,
              color: INK,
              cursor: 'pointer',
            }}
          >
            <span>{purging ? 'Clearing cache…' : 'Clear media cache'}</span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#C7C7CC" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
            </svg>
          </button>
        </div>

        {/* Sign out button */}
        <button
          type="button"
          onClick={handleSignOut}
          style={{
            width: '100%',
            height: 52,
            borderRadius: 16,
            border: 0,
            background: '#FDECEA',
            color: DANGER_RED,
            fontSize: 17,
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          Sign out
        </button>
      </div>
    </motion.div>
  )
}
