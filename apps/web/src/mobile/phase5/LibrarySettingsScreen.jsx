import { useEffect, useState } from 'react'
import { Cloud, FolderOpen, HardDrive, LayoutGrid, RefreshCw, Trash2 } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { api, openUrl } from '../../api.js'
import { getConnectionStatus } from '../connectionStatus.js'
import { Phase2Switch } from '../phase2/Phase2Primitives.jsx'
import { Phase3Segmented, Phase3SkyShell } from '../phase3/Phase3Chrome.jsx'
import { computeLocalStorageBytes, formatByteSize } from './phase5Data.js'

export default function LibrarySettingsScreen({
  libraryPrefs,
  savedCountTotal = 384,
  collectionsCount = 4,
  networkOnline = true,
  onUpdateLibraryPrefs,
  onSyncNow,
  onOpenCollections,
  onRequestClearCache,
  onBack,
  onToast,
}) {
  const [syncing, setSyncing] = useState(false)
  const [syncProgress, setSyncProgress] = useState(0)
  const [driveConnected, setDriveConnected] = useState(() => getConnectionStatus().googleDrive === 'connected')
  const [connectingDrive, setConnectingDrive] = useState(false)

  useEffect(() => {
    api.connectorsConnected?.()
      .then((res) => {
        const gd = (res?.services || []).find((s) => s.id === 'googledrive' || s.name === 'googledrive')
        if (gd && (gd.connected || gd.status === 'ACTIVE')) setDriveConnected(true)
      })
      .catch(() => {})
  }, [])

  const handleConnectDrive = async () => {
    if (connectingDrive) return
    setConnectingDrive(true)
    try {
      const res = await api.connectorsAuthorize?.('googledrive')
      if (res?.already_connected) {
        setDriveConnected(true)
        onToast?.({ message: 'Google Drive connected', tone: 'success' })
      } else if (res?.url) {
        openUrl(res.url)
        onToast?.({ message: 'Complete Google Drive sign-in, then return', tone: 'neutral' })
      }
    } catch (err) {
      onToast?.({ message: err?.message || 'Could not connect Google Drive', tone: 'error' })
    } finally {
      setConnectingDrive(false)
    }
  }

  const usedBytes = computeLocalStorageBytes(libraryPrefs)
  const isLargeCache = usedBytes > 2 * 1024 * 1024

  const handleSync = async () => {
    if (syncing || !networkOnline) return
    setSyncing(true)
    setSyncProgress(35)
    try {
      const total = await onSyncNow?.()
      setSyncProgress(100)
      onUpdateLibraryPrefs({ lastSyncAt: Date.now() })
      const shownCount = typeof total === 'number' ? total : savedCountTotal
      onToast({ message: `Synced ${shownCount} Library items`, tone: 'success' })
    } catch {
      onToast({ message: 'Library sync failed', tone: 'error' })
    } finally {
      setSyncing(false)
    }
  }

  return (
    <Phase3SkyShell
      title="Library"
      subtitle="Sync, collections, view"
      onBack={onBack}
      screenName="settings-library"
    >
      <div className="m2-group m3-group">
        <div className="m2-row">
          <span className="m2-row-copy">
            <b>Auto sync</b>
            <span>Keep saved links updated across devices</span>
          </span>
          <Phase2Switch
            label="Auto sync"
            checked={Boolean(libraryPrefs?.autoSync)}
            onToggle={(v) => onUpdateLibraryPrefs({ autoSync: v })}
          />
        </div>

        <div className="m2-row">
          <span className="m2-row-copy">
            <b>Sync on cellular</b>
            <span>Download thumbnails on mobile data</span>
          </span>
          <Phase2Switch
            label="Sync on cellular"
            checked={Boolean(libraryPrefs?.syncOnCellular)}
            onToggle={(v) => onUpdateLibraryPrefs({ syncOnCellular: v })}
          />
        </div>

        <AppButton
          variant="plain"
          className="m5-row-link"
          disabled={syncing || !networkOnline}
          onClick={handleSync}
        >
          <span className="m2-row-ic" aria-hidden="true">
            <RefreshCw size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>{syncing ? `Syncing ${syncProgress}%` : 'Sync now'}</b>
            <span>
              {!networkOnline
                ? 'Offline'
                : syncing
                  ? 'Checking saved Library items'
                  : `${savedCountTotal} saved items`}
            </span>
          </span>
          <span className="m5-row-trail" aria-hidden="true">
            {!networkOnline ? 'Offline' : syncing ? 'Syncing' : 'Run'}
          </span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m5-row-link"
          disabled={connectingDrive || !networkOnline}
          onClick={handleConnectDrive}
        >
          <span className="m2-row-ic" aria-hidden="true">
            <Cloud size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Google Drive</b>
            <span>{driveConnected ? 'Connected for two-way sync' : 'Not connected'}</span>
          </span>
          <span className="m5-row-trail" aria-hidden="true">
            {connectingDrive ? 'Opening…' : driveConnected ? 'Reconnect' : 'Connect'}
          </span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m5-row-link"
          aria-label={`Collections, ${collectionsCount} active`}
          onClick={onOpenCollections}
        >
          <span className="m2-row-ic" aria-hidden="true">
            <FolderOpen size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Collections</b>
            <span className="m3-tabular">{collectionsCount} collections</span>
          </span>
          <span className="m5-row-trail" aria-hidden="true">Manage</span>
        </AppButton>
      </div>

      <h2 className="m2-section-h2">Default view</h2>
      <div className="m2-group m3-group" style={{ padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <LayoutGrid size={17} color="#0A5FE0" aria-hidden="true" />
          <span style={{ fontSize: 13, fontWeight: 600 }}>Saved items layout</span>
        </div>
        <Phase3Segmented
          label="Default Library view"
          value={libraryPrefs?.defaultView || 'list'}
          onChange={(v) => {
            onUpdateLibraryPrefs({ defaultView: v })
            onToast({ message: `Default Library view set to ${v}`, tone: 'neutral' })
          }}
          options={[
            { id: 'list', label: 'List' },
            { id: 'grid', label: 'Grid' },
          ]}
        />
      </div>

      <h2 className="m2-section-h2">Storage</h2>
      <div className="m2-group m3-group">
        <div className="m2-row">
          <span className="m2-row-ic" aria-hidden="true">
            <HardDrive size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Storage used</b>
            <span className="m3-tabular">{formatByteSize(usedBytes)}</span>
          </span>
        </div>

        <AppButton
          variant="plain"
          className="m5-row-link"
          onClick={() => {
            if (isLargeCache && onRequestClearCache) {
              onRequestClearCache(formatByteSize(usedBytes))
            } else {
              onUpdateLibraryPrefs({ extraCacheBytes: 0, cacheClearedAt: Date.now() })
              onToast({ message: 'Cleared thumbnail cache (saved items kept)', tone: 'success' })
            }
          }}
        >
          <span className="m2-row-ic" aria-hidden="true">
            <Trash2 size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Clear cache</b>
            <span>Removes cached thumbnails, keeps saved links</span>
          </span>
          <span className="m5-row-trail" aria-hidden="true">Clear</span>
        </AppButton>
      </div>
    </Phase3SkyShell>
  )
}

