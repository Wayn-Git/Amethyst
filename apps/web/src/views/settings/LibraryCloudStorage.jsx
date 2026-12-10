import { useState, useEffect, useCallback, useRef } from 'react'
import Icon from '../../components/Icon.jsx'
import AnimatedSelect from '../../components/ui/AnimatedSelect.jsx'
import Switch from '../../components/ui/Switch.jsx'
import { Button as HouseButton } from '../../components/ui/bento/index.jsx'
import { api } from '../../api.js'
import { useApp } from '../../store.jsx'
import { notifyConnectorsChanged } from '../../components/connectorState.js'

const rowStyle = {
  padding: '22px 26px',
  gap: 20,
}

const colRowStyle = {
  ...rowStyle,
  flexDirection: 'column',
  alignItems: 'stretch',
  gap: 14,
}

const titleStyle = {
  fontSize: '15.5px',
  fontWeight: 560,
  color: 'var(--text)',
  lineHeight: 1.35,
}

const descStyle = {
  fontSize: '13.5px',
  color: 'var(--text-dim)',
  lineHeight: 1.45,
  marginTop: 3,
}

const inputStyle = {
  width: '100%',
  height: '44px',
  padding: '0 14px',
  fontSize: '14px',
  borderRadius: '10px',
  background: 'var(--surface-2, rgba(255,255,255,0.04))',
  color: 'var(--text)',
  transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
}

const btnStyle = {
  height: '44px',
  padding: '0 20px',
  fontSize: '14px',
  fontWeight: 520,
  borderRadius: '10px',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 7,
  flexShrink: 0,
  transition: 'background-color 0.2s ease, border-color 0.2s ease, color 0.2s ease, transform 0.15s ease',
}

const eyeBtnStyle = {
  position: 'absolute',
  right: 10,
  top: '50%',
  transform: 'translateY(-50%)',
  background: 'none',
  border: 'none',
  cursor: 'pointer',
  color: 'var(--text-dim)',
  padding: 6,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
}

export default function LibraryCloudStorage() {
  const { toast } = useApp()
  const [config, setConfig] = useState(null)
  const [migration, setMigration] = useState(null)
  const [driveConnected, setDriveConnected] = useState(false)
  const [driveAccount, setDriveAccount] = useState('')
  const [rootInput, setRootInput] = useState('')
  const [savingRoot, setSavingRoot] = useState(false)
  const [migrating, setMigrating] = useState(false)
  const [retrying, setRetrying] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [pendingAuthUrl, setPendingAuthUrl] = useState('')
  const [syncStatus, setSyncStatus] = useState(null)
  const [syncing, setSyncing] = useState(false)
  const [folderInfo, setFolderInfo] = useState(null)
  const [keysStatus, setKeysStatus] = useState(null)
  const [composioInput, setComposioInput] = useState('')
  const [geminiInput, setGeminiInput] = useState('')
  const [showComposioKey, setShowComposioKey] = useState(false)
  const [showGeminiKey, setShowGeminiKey] = useState(false)
  const [savingComposio, setSavingComposio] = useState(false)
  const [savingGemini, setSavingGemini] = useState(false)
  const [justSavedComposio, setJustSavedComposio] = useState(false)
  const [justSavedGemini, setJustSavedGemini] = useState(false)
  const [deletingKey, setDeletingKey] = useState(null)
  const [clustering, setClustering] = useState(false)
  const [purging, setPurging] = useState(false)
  const pollTimerRef = useRef(null)
  const connectPollRef = useRef(null)

  const handleAutoCluster = async () => {
    setClustering(true)
    try {
      const res = await api.autoClusterLibraryLists()
      toast(res?.created_or_updated ? `Grouped library into ${res.created_or_updated} smart collections` : 'Smart collections are up to date', 'ok')
    } catch (err) {
      toast(err.message || 'Auto-clustering failed', 'bad')
    } finally {
      setClustering(false)
    }
  }

  const handlePurgeLibrary = async () => {
    if (!window.confirm('Permanently purge soft-deleted library items older than 30 days and clean temporary media cache?')) {
      return
    }
    setPurging(true)
    try {
      await Promise.allSettled([
        api.purgeLibrary(30),
        api.purgeLibraryMedia(),
      ])
      toast('Library retention purge completed', 'ok')
    } catch (err) {
      toast(err.message || 'Purge failed', 'bad')
    } finally {
      setPurging(false)
    }
  }

  const applyDriveStatus = useCallback((services) => {
    const gd = services?.googledrive || services?.google_drive
    if (gd && (gd.connected || gd.status === 'ACTIVE')) {
      setDriveConnected(true)
      const account = gd.accounts?.[0]?.email || gd.accounts?.[0]?.alias || gd.accounts?.[0]?.id || 'Google Drive'
      setDriveAccount(account)
      setPendingAuthUrl('')
      return true
    }
    setDriveConnected(false)
    setDriveAccount('')
    return false
  }, [])

  const loadData = useCallback(async () => {
    try {
      const [cfg, mig, conns, syncSt, lKeys] = await Promise.all([
        api.storageConfig().catch(() => null),
        api.migrationStatus().catch(() => null),
        api.connectorsConnected().catch(() => null),
        api.librarySyncStatus().catch(() => null),
        api.libraryKeys().catch(() => null),
      ])

      if (lKeys) setKeysStatus(lKeys)
      if (cfg) {
        setConfig(cfg)
        setRootInput(cfg.gdrive_root_name || 'Amethyst/library')
      }
      if (mig) {
        setMigration(mig)
        if (!mig.is_running && (!mig.in_progress || mig.in_progress === 0)) {
          setMigrating(false)
        }
      }
      if (syncSt) {
        setSyncStatus(syncSt)
        setSyncing(Boolean(syncSt.is_running))
      }
      if (conns?.services) {
        applyDriveStatus(conns.services)
      }
    } catch {
      /* Keep silent */
    }
  }, [applyDriveStatus])

  useEffect(() => {
    loadData()
    const handleFocus = () => loadData()
    const handleStorage = (event) => {
      if (event.key === 'amethyst.connectors.changed') loadData()
    }
    window.addEventListener('focus', handleFocus)
    window.addEventListener('storage', handleStorage)
    return () => {
      window.removeEventListener('focus', handleFocus)
      window.removeEventListener('storage', handleStorage)
      if (pollTimerRef.current) clearInterval(pollTimerRef.current)
      if (connectPollRef.current) clearInterval(connectPollRef.current)
    }
  }, [loadData])

  useEffect(() => {
    const isRunning = Boolean(
      migrating ||
      syncing ||
      syncStatus?.is_running ||
      migration?.is_running ||
      (migration && migration.in_progress > 0)
    )
    if (isRunning) {
      pollTimerRef.current = setInterval(async () => {
        try {
          const [mig, syncSt] = await Promise.all([
            api.migrationStatus().catch(() => null),
            api.librarySyncStatus().catch(() => null),
          ])
          if (mig) {
            setMigration(mig)
            if (!mig.is_running && (!mig.in_progress || mig.in_progress === 0)) {
              setMigrating(false)
            }
          }
          if (syncSt) {
            setSyncStatus(syncSt)
            if (!syncSt.is_running) {
              setSyncing(false)
              if (syncSt.stage === 'complete') loadData()
            }
          }
        } catch {
          setMigrating(false)
          setSyncing(false)
        }
      }, 1500)
    } else if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current)
    }
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current)
    }
  }, [migrating, syncing, syncStatus?.is_running, migration?.is_running, migration?.in_progress, loadData])

  const handleSelectProvider = async (next) => {
    try {
      const updated = await api.updateStorageConfig({ active_provider: next })
      setConfig(updated)
      toast(`Switched storage to ${next === 'google_drive' ? 'Google Drive' : 'Local storage'}`, 'ok')
    } catch (err) {
      toast(`Could not update provider: ${err.message}`, 'bad')
    }
  }

  const handleSaveRoot = async () => {
    if (!rootInput.trim()) return
    setSavingRoot(true)
    try {
      const updated = await api.updateStorageConfig({ gdrive_root_name: rootInput.trim() })
      setConfig(updated)
      if (driveConnected) {
        try {
          const detect = await api.librarySyncDetect({ mode: 'custom', custom_path: rootInput.trim() })
          setFolderInfo(detect)
          if (detect.verified) {
            toast(`Saved. Verified Google Drive folder (${detect.file_count || 0} files found)`, 'ok')
          } else {
            toast(detect.warning || 'Saved folder path', 'ok')
          }
        } catch {
          toast('Saved Google Drive folder', 'ok')
        }
      } else {
        toast('Saved Google Drive folder', 'ok')
      }
    } catch (err) {
      toast(`Failed to save folder: ${err.message}`, 'bad')
    } finally {
      setSavingRoot(false)
    }
  }

  const handleStartSync = async () => {
    if (!driveConnected) {
      toast('Connect Google Drive first', 'bad')
      return
    }
    setSyncing(true)
    try {
      const res = await api.librarySyncStart({ root_path: rootInput.trim() })
      toast('Library synchronization started', 'ok')
      setSyncStatus(res)
    } catch (err) {
      setSyncing(false)
      toast(`Sync failed: ${err.message}`, 'bad')
    }
  }

  const handleToggleAutoUpload = async (next) => {
    try {
      const updated = await api.updateStorageConfig({ auto_upload_new: next ? 1 : 0 })
      setConfig(updated)
      toast(`Auto-sync ${next ? 'enabled' : 'disabled'}`, 'ok')
    } catch (err) {
      toast(`Failed to update auto-sync: ${err.message}`, 'bad')
    }
  }

  const handleConnectDrive = async () => {
    if (!keysStatus?.composio?.configured) {
      toast('Save your Composio API key first', 'bad')
      return
    }
    setConnecting(true)
    try {
      const res = await api.connectorsAuthorize('googledrive')
      if (res?.already_connected) {
        const conns = await api.connectorsConnected().catch(() => null)
        if (conns?.services) applyDriveStatus(conns.services)
        else setDriveConnected(true)
        notifyConnectorsChanged()
        toast('Google Drive connected', 'ok')
        loadData()
        return
      }
      if (res?.url) {
        setPendingAuthUrl(res.url)
        window.open(res.url, '_blank')
        toast('Complete Google Drive sign-in in your browser', 'ok')

        if (connectPollRef.current) clearInterval(connectPollRef.current)
        let attempts = 0
        connectPollRef.current = setInterval(async () => {
          attempts += 1
          try {
            const st = await api.connectorsStatus('googledrive').catch(() => null)
            const services = st?.services || (await api.connectorsConnected().catch(() => null))?.services
            if (services && applyDriveStatus(services)) {
              clearInterval(connectPollRef.current)
              connectPollRef.current = null
              notifyConnectorsChanged()
              toast('Google Drive connected', 'ok')
              loadData()
              return
            }
          } catch {
            /* ignore */
          }
          if (attempts >= 45) {
            clearInterval(connectPollRef.current)
            connectPollRef.current = null
          }
        }, 2000)
      } else {
        toast('No authorization URL returned', 'bad')
      }
    } catch (err) {
      toast(`Connection failed: ${err.message}`, 'bad')
    } finally {
      setConnecting(false)
    }
  }

  const handleStartMigration = async () => {
    if (!driveConnected) {
      toast('Connect Google Drive first', 'bad')
      return
    }
    setMigrating(true)
    try {
      const res = await api.startMigration()
      toast(`Upload started: ${res.queued || 0} items queued`, 'ok')
      loadData()
    } catch (err) {
      setMigrating(false)
      toast(`Failed to start upload: ${err.message}`, 'bad')
    }
  }

  const handleRetryFailed = async () => {
    if (!driveConnected) {
      toast('Connect Google Drive first', 'bad')
      return
    }
    setRetrying(true)
    try {
      const res = await api.retryMigration()
      toast(`Retrying ${res.retried || 0} failed items`, 'ok')
      setMigrating(true)
      loadData()
    } catch (err) {
      setMigrating(false)
      toast(`Retry failed: ${err.message}`, 'bad')
    } finally {
      setRetrying(false)
    }
  }

  const handleSaveComposioKey = async () => {
    if (!composioInput.trim()) {
      toast('Enter a Composio API key', 'bad')
      return
    }
    setSavingComposio(true)
    try {
      const res = await api.updateLibraryKeys({ composio_api_key: composioInput.trim() })
      setKeysStatus(res)
      setComposioInput('')
      setShowComposioKey(false)
      setJustSavedComposio(true)
      setTimeout(() => setJustSavedComposio(false), 2600)
      notifyConnectorsChanged()
      toast('Composio API key verified and saved', 'ok')
      loadData()
    } catch (err) {
      toast(`Failed to save Composio key: ${err.message}`, 'bad')
    } finally {
      setSavingComposio(false)
    }
  }

  const handleDeleteComposioKey = async () => {
    setDeletingKey('composio')
    try {
      const res = await api.deleteLibraryKey('composio')
      setKeysStatus(res)
      setDriveConnected(false)
      setDriveAccount('')
      setPendingAuthUrl('')
      setJustSavedComposio(false)
      notifyConnectorsChanged()
      toast('Composio API key removed', 'ok')
      loadData()
    } catch (err) {
      toast(`Failed to remove key: ${err.message}`, 'bad')
    } finally {
      setDeletingKey(null)
    }
  }

  const handleSaveGeminiKey = async () => {
    if (!geminiInput.trim()) {
      toast('Enter a Gemini API key', 'bad')
      return
    }
    setSavingGemini(true)
    try {
      const res = await api.updateLibraryKeys({ gemini_api_key: geminiInput.trim() })
      setKeysStatus(res)
      setGeminiInput('')
      setShowGeminiKey(false)
      setJustSavedGemini(true)
      setTimeout(() => setJustSavedGemini(false), 2600)
      toast('Gemini API key saved', 'ok')
      loadData()
    } catch (err) {
      toast(`Failed to save Gemini key: ${err.message}`, 'bad')
    } finally {
      setSavingGemini(false)
    }
  }

  const handleDeleteGeminiKey = async () => {
    setDeletingKey('gemini')
    try {
      const res = await api.deleteLibraryKey('gemini')
      setKeysStatus(res)
      setJustSavedGemini(false)
      toast('Gemini API key removed', 'ok')
      loadData()
    } catch (err) {
      toast(`Failed to remove key: ${err.message}`, 'bad')
    } finally {
      setDeletingKey(null)
    }
  }

  const total = migration?.total || 0
  const completed = migration?.completed || 0
  const pending = migration?.pending || 0
  const failed = migration?.failed || 0
  const percent = total > 0 ? Math.round((completed / total) * 100) : driveConnected ? 100 : 0
  const lastError = migration?.last_error
  const isActivelyMigrating = Boolean(migrating || migration?.is_running || (migration && migration.in_progress > 0))
  const showSyncProgress = driveConnected || syncing || isActivelyMigrating || total > 0 || failed > 0
  const inboundCount = syncStatus?.inbound_imported || 0

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24, paddingBottom: 56 }}>
      {/* Card 1: API Keys */}
      <div className="codex-card">
        <div className="codex-row" style={colRowStyle}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
            <div className="codex-row-info">
              <div style={titleStyle}>Composio</div>
              <div style={descStyle}>
                {keysStatus?.composio?.configured ? 'Key saved · ' : 'Powers Google Drive sync and app connectors. '}
                <a
                  href="https://dashboard.composio.dev"
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: 'var(--accent, #6366f1)', textDecoration: 'none' }}
                >
                  Get key →
                </a>
              </div>
            </div>
            {keysStatus?.composio?.configured && (
              <HouseButton
                type="button"
                className="set-btn-sm"
                onClick={handleDeleteComposioKey}
                disabled={deletingKey === 'composio'}
                style={{ ...btnStyle, height: '38px', padding: '0 14px', fontSize: '13px', color: 'var(--bad, #ef4444)' }}
              >
                {deletingKey === 'composio' ? 'Removing…' : 'Remove'}
              </HouseButton>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ position: 'relative', flex: '1 1 auto' }}>
              <input
                type="text"
                name="amethyst-composio-token"
                autoComplete="off"
                spellCheck={false}
                data-lpignore="true"
                data-1p-ignore="true"
                className="set-input"
                value={composioInput}
                onChange={(e) => setComposioInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && composioInput.trim()) handleSaveComposioKey()
                }}
                placeholder={keysStatus?.composio?.configured ? 'Paste a new key to replace saved key' : 'Paste Composio API key'}
                style={{
                  ...inputStyle,
                  paddingRight: '44px',
                  WebkitTextSecurity: showComposioKey ? 'none' : 'disc',
                  borderColor: justSavedComposio ? 'var(--ok, #22c55e)' : undefined,
                  boxShadow: justSavedComposio
                    ? '0 0 0 2px color-mix(in srgb, var(--ok, #22c55e) 22%, transparent)'
                    : undefined,
                }}
              />
              <button
                type="button"
                onClick={() => setShowComposioKey(!showComposioKey)}
                style={eyeBtnStyle}
                aria-label={showComposioKey ? 'Hide Composio key' : 'Show Composio key'}
              >
                <Icon name={showComposioKey ? 'eye-off' : 'eye'} size={16} />
              </button>
            </div>
            <HouseButton
              type="button"
              className="set-btn-sm"
              onClick={handleSaveComposioKey}
              disabled={savingComposio || (!composioInput.trim() && !justSavedComposio)}
              style={{
                ...btnStyle,
                minWidth: 112,
                ...(justSavedComposio
                  ? {
                      borderColor: 'color-mix(in srgb, var(--ok, #22c55e) 45%, transparent)',
                      color: 'var(--ok, #22c55e)',
                    }
                  : {}),
              }}
            >
              {savingComposio ? (
                'Verifying…'
              ) : justSavedComposio ? (
                <>
                  <Icon name="check" size={15} />
                  <span>Saved</span>
                </>
              ) : (
                'Save Key'
              )}
            </HouseButton>
          </div>
        </div>

        <div className="codex-row" style={colRowStyle}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
            <div className="codex-row-info">
              <div style={titleStyle}>Google Gemini</div>
              <div style={descStyle}>
                {keysStatus?.gemini?.configured ? 'Key saved · ' : 'AI metadata and enrichment for saved items. '}
                <a
                  href="https://aistudio.google.com/app/apikey"
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: 'var(--accent, #6366f1)', textDecoration: 'none' }}
                >
                  Get key →
                </a>
              </div>
            </div>
            {keysStatus?.gemini?.configured && (
              <HouseButton
                type="button"
                className="set-btn-sm"
                onClick={handleDeleteGeminiKey}
                disabled={deletingKey === 'gemini'}
                style={{ ...btnStyle, height: '38px', padding: '0 14px', fontSize: '13px', color: 'var(--bad, #ef4444)' }}
              >
                {deletingKey === 'gemini' ? 'Removing…' : 'Remove'}
              </HouseButton>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ position: 'relative', flex: '1 1 auto' }}>
              <input
                type="text"
                name="amethyst-gemini-token"
                autoComplete="off"
                spellCheck={false}
                data-lpignore="true"
                data-1p-ignore="true"
                className="set-input"
                value={geminiInput}
                onChange={(e) => setGeminiInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && geminiInput.trim()) handleSaveGeminiKey()
                }}
                placeholder={keysStatus?.gemini?.configured ? 'Paste a new key to replace saved key' : 'Paste Gemini API key (AIza...)'}
                style={{
                  ...inputStyle,
                  paddingRight: '44px',
                  WebkitTextSecurity: showGeminiKey ? 'none' : 'disc',
                  borderColor: justSavedGemini ? 'var(--ok, #22c55e)' : undefined,
                  boxShadow: justSavedGemini
                    ? '0 0 0 2px color-mix(in srgb, var(--ok, #22c55e) 22%, transparent)'
                    : undefined,
                }}
              />
              <button
                type="button"
                onClick={() => setShowGeminiKey(!showGeminiKey)}
                style={eyeBtnStyle}
                aria-label={showGeminiKey ? 'Hide Gemini key' : 'Show Gemini key'}
              >
                <Icon name={showGeminiKey ? 'eye-off' : 'eye'} size={16} />
              </button>
            </div>
            <HouseButton
              type="button"
              className="set-btn-sm"
              onClick={handleSaveGeminiKey}
              disabled={savingGemini || (!geminiInput.trim() && !justSavedGemini)}
              style={{
                ...btnStyle,
                minWidth: 112,
                ...(justSavedGemini
                  ? {
                      borderColor: 'color-mix(in srgb, var(--ok, #22c55e) 45%, transparent)',
                      color: 'var(--ok, #22c55e)',
                    }
                  : {}),
              }}
            >
              {savingGemini ? (
                'Saving…'
              ) : justSavedGemini ? (
                <>
                  <Icon name="check" size={15} />
                  <span>Saved</span>
                </>
              ) : (
                'Save Key'
              )}
            </HouseButton>
          </div>
        </div>
      </div>

      {/* Card 2: Google Drive & Sync */}
      <div className="codex-card">
        <div className="codex-row" style={rowStyle}>
          <div className="codex-row-info">
            <div style={titleStyle}>Storage provider</div>
            <div style={descStyle}>Where library files are stored and synced</div>
          </div>
          <AnimatedSelect
            value={config?.active_provider || 'local'}
            onChange={handleSelectProvider}
            options={[
              { value: 'local', label: 'Local storage', icon: 'hard-drive' },
              { value: 'google_drive', label: 'Google Drive', icon: 'cloud' },
            ]}
            minWidth={195}
            triggerStyle={{
              height: '44px',
              padding: '0 16px',
              fontSize: '14px',
              borderRadius: '10px',
              minWidth: 195,
            }}
          />
        </div>

        <div className="codex-row" style={colRowStyle}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 18 }}>
            <div className="codex-row-info">
              <div style={titleStyle}>Google Drive account</div>
              <div style={descStyle}>
                {driveConnected
                  ? `Connected as ${driveAccount}`
                  : 'Connect your Google Drive to enable cloud sync'}
              </div>
            </div>
            <HouseButton
              type="button"
              className={driveConnected ? 'set-btn-sm' : 'set-btn-sm is-primary'}
              onClick={handleConnectDrive}
              disabled={connecting}
              style={btnStyle}
            >
              {connecting ? 'Opening…' : driveConnected ? 'Reconnect' : 'Connect'}
            </HouseButton>
          </div>
          {pendingAuthUrl && !driveConnected && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '10px 14px',
                borderRadius: 10,
                background: 'color-mix(in srgb, var(--accent, #6366f1) 10%, transparent)',
                fontSize: '13px',
                color: 'var(--text-dim)',
              }}
            >
              <span>Waiting for Google sign-in…</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <a
                  href={pendingAuthUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{ color: 'var(--accent, #6366f1)', fontWeight: 550, textDecoration: 'none' }}
                >
                  Open sign-in link →
                </a>
                <button
                  type="button"
                  onClick={loadData}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    cursor: 'pointer',
                    color: 'var(--text)',
                    fontSize: '13px',
                    fontWeight: 550,
                  }}
                >
                  Check status
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="codex-row" style={colRowStyle}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 18, flexWrap: 'wrap' }}>
            <div className="codex-row-info" style={{ flex: '1 1 240px' }}>
              <div style={titleStyle}>Drive folder</div>
              <div style={descStyle}>All synced files stay inside this folder</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 280px', maxWidth: 390 }}>
              <input
                type="text"
                className="set-input"
                value={rootInput}
                onChange={(e) => setRootInput(e.target.value)}
                placeholder="Amethyst/Library"
                style={inputStyle}
              />
              <HouseButton
                type="button"
                className="set-btn-sm"
                onClick={handleSaveRoot}
                disabled={savingRoot || rootInput === config?.gdrive_root_name}
                style={btnStyle}
              >
                {savingRoot ? 'Saving…' : 'Save'}
              </HouseButton>
            </div>
          </div>
          {folderInfo?.verified && (
            <div style={{ fontSize: '13px', color: 'var(--ok, #22c55e)' }}>
              Verified folder ({folderInfo.file_count || 0} files)
            </div>
          )}
          {folderInfo?.warning && (
            <div style={{ fontSize: '13px', color: 'var(--amber, #f59e0b)' }}>
              {folderInfo.warning}
            </div>
          )}
        </div>

        <div className="codex-row" style={rowStyle}>
          <div className="codex-row-info">
            <div style={titleStyle}>Auto-sync new items</div>
            <div style={descStyle}>Upload newly saved items to Google Drive automatically</div>
          </div>
          <Switch
            size="lg"
            on={Boolean(config?.auto_upload_new === 1)}
            onChange={handleToggleAutoUpload}
            label="Auto-sync new items"
            disabled={!driveConnected}
          />
        </div>

        <div className="codex-row" style={colRowStyle}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 18, flexWrap: 'wrap' }}>
            <div className="codex-row-info" style={{ flex: '1 1 240px' }}>
              <div style={titleStyle}>Two-way library synchronization</div>
              <div style={descStyle}>Sync items between your computer and Google Drive</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0, flexWrap: 'wrap' }}>
              {failed > 0 && (
                <HouseButton
                  type="button"
                  className="set-btn-sm"
                  onClick={handleRetryFailed}
                  disabled={retrying || isActivelyMigrating || !driveConnected}
                  style={{ ...btnStyle, color: 'var(--bad, #ef4444)' }}
                >
                  {retrying ? 'Retrying…' : `Retry (${failed})`}
                </HouseButton>
              )}
              <HouseButton
                type="button"
                className="set-btn-sm is-primary"
                onClick={handleStartSync}
                disabled={syncing || isActivelyMigrating || !driveConnected}
                style={btnStyle}
              >
                <Icon name="refresh" size={14} className={syncing ? 'animate-spin' : ''} />
                {syncing ? 'Syncing…' : 'Sync Library'}
              </HouseButton>
              {(pending > 0 || isActivelyMigrating) && (
                <HouseButton
                  type="button"
                  className="set-btn-sm"
                  onClick={handleStartMigration}
                  disabled={isActivelyMigrating || syncing || !driveConnected}
                  style={btnStyle}
                >
                  {isActivelyMigrating ? 'Uploading…' : 'Resume Upload'}
                </HouseButton>
              )}
            </div>
          </div>

          {showSyncProgress && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                padding: '14px 16px',
                borderRadius: 12,
                background: 'color-mix(in srgb, var(--text) 3%, transparent)',
                border: '1px solid var(--hairline)',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  fontSize: '13.5px',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--text)' }}>
                  <Icon
                    name={failed > 0 && completed === 0 ? 'alert-triangle' : 'cloud'}
                    size={15}
                    style={{
                      color: failed > 0 && completed === 0 ? 'var(--bad, #ef4444)' : 'var(--accent, #6366f1)',
                    }}
                  />
                  <span style={{ fontWeight: 550 }}>
                    {completed.toLocaleString()} {completed === 1 ? 'item' : 'items'} in cloud
                  </span>
                  {inboundCount > 0 && (
                    <span style={{ color: 'var(--text-dim)' }}>
                      · {inboundCount.toLocaleString()} imported
                    </span>
                  )}
                  {pending > 0 && (
                    <span style={{ color: 'var(--text-dim)' }}>
                      · {pending.toLocaleString()} pending
                    </span>
                  )}
                  {failed > 0 && (
                    <span style={{ color: 'var(--bad, #ef4444)' }}>
                      · {failed.toLocaleString()} failed
                    </span>
                  )}
                </div>
                <span
                  style={{
                    fontSize: '13px',
                    fontWeight: 550,
                    color:
                      syncStatus?.stage === 'failed'
                        ? 'var(--bad, #ef4444)'
                        : syncing || isActivelyMigrating
                        ? 'var(--accent, #6366f1)'
                        : 'var(--text-dim)',
                  }}
                >
                  {syncing
                    ? syncStatus?.stage || 'Syncing…'
                    : isActivelyMigrating
                    ? 'Uploading…'
                    : `${percent}%`}
                </span>
              </div>

              <div
                style={{
                  width: '100%',
                  height: 8,
                  background: 'var(--surface-3, rgba(255,255,255,0.08))',
                  borderRadius: 999,
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${syncing ? 100 : Math.max(percent, completed > 0 ? 4 : 0)}%`,
                    height: '100%',
                    background:
                      failed > 0 && completed === 0
                        ? 'var(--bad, #ef4444)'
                        : 'var(--accent, #6366f1)',
                    borderRadius: 999,
                    transition: 'width 0.35s cubic-bezier(0.16, 1, 0.3, 1)',
                  }}
                />
              </div>
            </div>
          )}

          {failed > 0 && lastError && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '12px 14px',
                borderRadius: 10,
                background: 'color-mix(in srgb, var(--bad, #ef4444) 10%, transparent)',
                fontSize: '13px',
                color: 'var(--text)',
              }}
            >
              <span>{lastError}</span>
              {!driveConnected && (
                <HouseButton type="button" className="set-btn-sm" onClick={handleConnectDrive} style={{ ...btnStyle, height: '34px' }}>
                  Connect
                </HouseButton>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Card 3: Maintenance */}
      <div className="codex-card">
        <div className="codex-row" style={rowStyle}>
          <div className="codex-row-info">
            <div style={titleStyle}>Auto-Cluster Smart Collections</div>
            <div style={descStyle}>Group library items by topics and tags</div>
          </div>
          <HouseButton
            type="button"
            className="set-btn-sm"
            onClick={handleAutoCluster}
            disabled={clustering}
            style={btnStyle}
          >
            {clustering ? 'Clustering…' : 'Run Auto-Cluster'}
          </HouseButton>
        </div>

        <div className="codex-row" style={rowStyle}>
          <div className="codex-row-info">
            <div style={titleStyle}>Purge old files</div>
            <div style={descStyle}>Remove deleted items older than 30 days</div>
          </div>
          <HouseButton
            type="button"
            className="set-btn-sm is-danger"
            onClick={handlePurgeLibrary}
            disabled={purging}
            style={btnStyle}
          >
            {purging ? 'Purging…' : 'Purge Old Files'}
          </HouseButton>
        </div>
      </div>
    </div>
  )
}
