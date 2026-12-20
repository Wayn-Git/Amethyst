import React, { useEffect, useState } from 'react'
import {
  FileText,
  Globe,
  Image,
  MessageSquare,
  Music,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { fetchRemoteImageUrl, getCachedRemoteImageUrl } from '../liveBridge'
import { Phase3SkyShell } from '../phase3/Phase3Chrome'
import { PHASE4_MAX_APP_WINDOWS } from './phase4Data'

const APP_ICONS = {
  chat: MessageSquare,
  gallery: Image,
  music: Music,
  notes: FileText,
  browser: Globe,
}

function AppWindowIcon({ iconUrl, FallbackIcon }) {
  const [src, setSrc] = useState(() => (iconUrl ? getCachedRemoteImageUrl(iconUrl) || iconUrl : ''))
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    setFailed(false)
    if (!iconUrl) {
      setSrc('')
      return
    }
    const cached = getCachedRemoteImageUrl(iconUrl)
    if (cached) {
      setSrc(cached)
      return
    }
    setSrc(iconUrl)
    fetchRemoteImageUrl(iconUrl).then((resolved) => {
      if (active && resolved) setSrc(resolved)
    })
    return () => { active = false }
  }, [iconUrl])
  if (src && !failed) {
    return (
      <img
        src={src}
        alt=""
        className="m4-app-pick-icon"
        onError={() => setFailed(true)}
      />
    )
  }
  return (
    <div className="m2-avatar-circle m2-avatar-circle--blue">
      <FallbackIcon size={17} strokeWidth={2} />
    </div>
  )
}

/**
 * Multi-window phone apps streamed to PC (/pc/apps).
 */
export function AppsScreen({
  pcName,
  pcConnected,
  bankingActive,
  appWindows,
  onToggleWindow,
  onBack,
}) {
  const openCount = appWindows.filter((w) => w.open).length
  const groups = ['Phone apps', 'Tools']

  return (
    <Phase3SkyShell
      screenName="apps"
      title="App windows"
      subtitle={`Phone apps on ${pcName} · ${openCount}/${PHASE4_MAX_APP_WINDOWS} open`}
      onBack={onBack}
    >
      {bankingActive && (
        <div className="m4-status-card m4-status-card--warn">
          <div>
            <p className="m4-status-title">Paused by Banking pause</p>
            <p className="m4-status-sub">
              Protected apps hide their windows on {pcName}.
            </p>
          </div>
        </div>
      )}

      {groups.map((group) => {
        const items = appWindows.filter((w) => (w.group || 'Tools') === group)
        if (!items.length) return null
        return (
          <div key={group}>
            <div className="m2-section-header">
              <span>{group}</span>
            </div>
            <div className="m2-list-card">
              {items.map((item) => {
                const Icon = APP_ICONS[item.icon] || Globe
                const stateLabel = !pcConnected
                  ? 'PC offline'
                  : item.pending
                    ? item.pending
                    : item.open
                      ? 'Open on PC'
                      : 'Not open'

                return (
                  <div key={item.id} className="m2-list-row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <AppWindowIcon iconUrl={item.iconUrl} FallbackIcon={Icon} />
                      <div>
                        <p className="m2-list-title">{item.name}</p>
                        <p className="m2-list-sub">{stateLabel}</p>
                      </div>
                    </div>

                    <AppButton
                      variant="plain"
                      className={`m4-row-pill ${item.open ? '' : 'm4-row-pill--primary'}`}
                      disabled={!pcConnected || Boolean(item.pending)}
                      onClick={() => onToggleWindow(item.id)}
                    >
                      {item.pending
                        ? item.pending
                        : item.open
                          ? 'Close'
                          : 'Open'}
                    </AppButton>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}

      <p className="m2-section-sub" style={{ padding: '4px 4px 12px' }}>
        Up to {PHASE4_MAX_APP_WINDOWS} app windows can stream simultaneously to keep
        battery and CPU quiet.
      </p>
    </Phase3SkyShell>
  )
}
