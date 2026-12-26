import { useMemo, useState } from 'react'
import { BatteryCharging, Bell, Check, Image as ImageIcon, Lock, MessageSquare, Phone, ShieldCheck } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Phase2Switch } from '../phase2/Phase2Primitives.jsx'
import { PermissionGateCard, Phase3Segmented, Phase3SkyShell, WhatsAppMark } from './Phase3Chrome.jsx'

function AlertIcon({ item }) {
  if (item.brand === 'whatsapp') return <WhatsAppMark size={16} />
  if (item.icon === 'msg') return <MessageSquare size={18} strokeWidth={1.8} />
  if (item.icon === 'shield') return <ShieldCheck size={18} strokeWidth={1.8} />
  if (item.icon === 'bat') return <BatteryCharging size={18} strokeWidth={1.8} />
  if (item.icon === 'check') return <Check size={18} strokeWidth={1.8} />
  if (item.icon === 'img') return <ImageIcon size={18} strokeWidth={1.8} />
  if (item.icon === 'call') return <Phone size={18} strokeWidth={1.8} />
  return <Bell size={18} strokeWidth={1.8} />
}

export default function AlertsScreen({
  pcName = 'cavelinux',
  pcConnected,
  notifications = [],
  notificationAccess = 'allowed',
  mirroringPaused = false,
  bankingPause = false,
  lockScreenUnlocked = true,
  optedInApps = [],
  onBack,
  onToggleMirroringPaused,
  onToggleOptInApp,
  onRequestNotificationAccess,
  onClearNotification,
  onMarkRead,
  onOpenChat,
  onOpenPhotos,
  onOpenCalls,
  onToast,
}) {
  const [filter, setFilter] = useState('all')
  const [detailAlert, setDetailAlert] = useState(null)
  const [appsSheetOpen, setAppsSheetOpen] = useState(false)

  const visibleAlerts = useMemo(() => {
    return notifications.filter((n) => {
      if (bankingPause && n.packageName === 'com.bank.mobile') return false
      if (!optedInApps.includes(n.app)) return false
      if (filter === 'all') return true
      return n.category === filter
    })
  }, [notifications, bankingPause, optedInApps, filter])

  const unreadCount = visibleAlerts.filter((n) => !n.read).length
  const nowRows = visibleAlerts.filter((n) => n.group === 'now')
  const earlierRows = visibleAlerts.filter((n) => n.group === 'earlier')

  const subtitle = mirroringPaused
    ? 'Mirroring paused'
    : pcConnected
      ? `${unreadCount} new, mirrored to PC`
      : `${unreadCount} new, ${pcName} offline`

  const handleAction = (item) => {
    onMarkRead(item.id)
    if (item.actionType === 'chat') {
      onOpenChat(item.conversationId || 'conv-asha')
      return
    }
    if (item.actionType === 'copy-code') {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(item.otpCode || '4821').catch(() => {})
        }
      } catch {
        // Ignore
      }
      onToast(`Copied code ${item.otpCode || '4821'} (not saved to clipboard history)`)
      return
    }
    if (item.actionType === 'clear') {
      onClearNotification(item.id)
      return
    }
    if (item.actionType === 'photos') {
      onOpenPhotos()
      return
    }
    if (item.actionType === 'calls') {
      onOpenCalls()
      return
    }
    setDetailAlert(item)
  }

  return (
    <Phase3SkyShell
      title="Notifications"
      subtitle={subtitle}
      onBack={onBack}
      screenName="alerts"
      rightAction={
        <AppButton
          variant="plain"
          className="m2-icon-btn"
          style={{ width: 'auto', padding: '0 10px', fontSize: 12, fontWeight: 600 }}
          onClick={() => setAppsSheetOpen(true)}
        >
          Apps
        </AppButton>
      }
    >
      <Phase3Segmented
        label="Notification filters"
        value={filter}
        onChange={setFilter}
        options={[
          { id: 'all', label: 'All' },
          { id: 'chats', label: 'Chats' },
          { id: 'codes', label: 'Codes' },
          { id: 'system', label: 'System' },
        ]}
      />

      {notificationAccess !== 'allowed' ? (
        <PermissionGateCard
          title="Notification access needed"
          body="Mirror selected notifications to your PC and clear them in one place."
          denied={notificationAccess === 'denied'}
          onGrant={onRequestNotificationAccess}
          onOpenSettings={onRequestNotificationAccess}
        />
      ) : (
        <>
          {bankingPause && (
            <div className="m3-banner m3-banner--info" role="status">
              <Lock size={18} strokeWidth={1.8} color="#0A5FE0" style={{ flex: 'none' }} />
              <span className="m3-banner-copy">
                <b>Banking pause active</b>
                <span>Banking notifications are hidden from PC mirroring.</span>
              </span>
            </div>
          )}

          {visibleAlerts.length === 0 ? (
            <div className="m2-group m3-group" style={{ padding: 22, textAlign: 'center' }}>
              <Bell size={24} strokeWidth={1.8} color="#5B6270" style={{ margin: '0 auto 8px' }} />
              <p style={{ fontSize: 15, fontWeight: 600 }}>No notifications</p>
              <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
                {filter === 'all' ? 'All caught up on this phone.' : `No ${filter} notifications right now.`}
              </p>
            </div>
          ) : (
            <>
              {nowRows.length > 0 && (
                <>
                  <h2 className="m2-section-h2">Now</h2>
                  <div className="m2-group m3-group">
                    {nowRows.map((item) => {
                      const hiddenSensitive = item.sensitive && !lockScreenUnlocked
                      return (
                        <div key={item.id} className="m2-row">
                          <span className="m2-row-ic">
                            <AlertIcon item={item} />
                          </span>
                          <span className="m2-row-copy">
                            <b>{hiddenSensitive ? `${item.app}, hidden on lock screen` : item.title}</b>
                            <span>{hiddenSensitive ? 'Unlock phone to view code' : item.body}</span>
                          </span>
                          <AppButton
                            variant="plain"
                            className="m3-row-trail"
                            onClick={() => handleAction(item)}
                          >
                            {item.actionLabel}
                          </AppButton>
                        </div>
                      )
                    })}
                  </div>
                </>
              )}

              {earlierRows.length > 0 && (
                <>
                  <h2 className="m2-section-h2">Earlier</h2>
                  <div className="m2-group m3-group">
                    {earlierRows.map((item) => (
                      <div key={item.id} className="m2-row">
                        <span className="m2-row-ic">
                          <AlertIcon item={item} />
                        </span>
                        <span className="m2-row-copy">
                          <b>{item.title}</b>
                          <span>{item.body}</span>
                        </span>
                        <AppButton
                          variant="plain"
                          className="m3-row-trail"
                          onClick={() => handleAction(item)}
                        >
                          {item.actionLabel}
                        </AppButton>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}

      {detailAlert && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label={detailAlert.title}>
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">{detailAlert.title}</h2>
            <p style={{ fontSize: 12, color: '#5B6270' }}>
              {detailAlert.app} · {detailAlert.timeLabel}
            </p>
            <p style={{ fontSize: 14, lineHeight: 1.5, color: '#111318' }}>
              {detailAlert.detail || detailAlert.body}
            </p>
            <div className="m3-action-row">
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                onClick={() => {
                  onClearNotification(detailAlert.id)
                  setDetailAlert(null)
                }}
              >
                Clear
              </AppButton>
              <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={() => setDetailAlert(null)}>
                Done
              </AppButton>
            </div>
          </div>
        </div>
      )}

      {appsSheetOpen && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Mirroring apps">
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">Mirrored apps</h2>
            <div className="m2-group m3-group">
              <div className="m2-row">
                <span className="m2-row-copy">
                  <b>Pause mirroring to {pcName}</b>
                  <span>Keep notifications on this phone only</span>
                </span>
                <Phase2Switch
                  label="Pause notification mirroring"
                  checked={mirroringPaused}
                  onToggle={onToggleMirroringPaused}
                />
              </div>
              {['Chat app', 'Bank', 'Delivery', 'Desktop PC', 'Gallery', 'WhatsApp'].map((appName) => (
                <div key={appName} className="m2-row">
                  <span className="m2-row-copy">
                    <b>{appName}</b>
                    <span>{optedInApps.includes(appName) ? 'Mirrored when connected' : 'Muted on PC'}</span>
                  </span>
                  <Phase2Switch
                    label={`Mirror ${appName}`}
                    checked={optedInApps.includes(appName)}
                    onToggle={() => onToggleOptInApp(appName)}
                  />
                </div>
              ))}
            </div>
            <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={() => setAppsSheetOpen(false)}>
              Done
            </AppButton>
          </div>
        </div>
      )}
    </Phase3SkyShell>
  )
}

