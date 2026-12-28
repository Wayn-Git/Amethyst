import { useEffect, useMemo, useState } from 'react'
import {
  BatteryCharging,
  Bell,
  Check,
  Copy,
  Image as ImageIcon,
  Lock,
  MessageSquare,
  Phone,
  RefreshCw,
  Reply,
  Search,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { fetchLiveAppIcons } from '../liveBridge.js'
import { Phase2Switch } from '../phase2/Phase2Primitives.jsx'
import { PermissionGateCard, Phase3Segmented, Phase3SkyShell, WhatsAppMark } from './Phase3Chrome.jsx'

function AlertIcon({ item, appIcons, size = 38 }) {
  const pkg = item?.packageName || item?.package || ''
  const src = pkg ? appIcons?.[pkg] : ''
  if (src) {
    return (
      <img
        src={src}
        alt={item?.app || pkg}
        className="m3-notif-appimg"
        style={{ width: size, height: size, borderRadius: Math.round(size * 0.28) }}
      />
    )
  }
  if (item?.brand === 'whatsapp') return <WhatsAppMark size={Math.round(size * 0.5)} />
  if (item?.icon === 'msg') return <MessageSquare size={18} strokeWidth={1.8} />
  if (item?.icon === 'shield') return <ShieldCheck size={18} strokeWidth={1.8} />
  if (item?.icon === 'bat') return <BatteryCharging size={18} strokeWidth={1.8} />
  if (item?.icon === 'check') return <Check size={18} strokeWidth={1.8} />
  if (item?.icon === 'img') return <ImageIcon size={18} strokeWidth={1.8} />
  if (item?.icon === 'call') return <Phone size={18} strokeWidth={1.8} />
  return <Bell size={18} strokeWidth={1.8} />
}

function cleanAlertTitle(item) {
  const app = String(item?.app || '').trim()
  const title = String(item?.title || '').trim()
  const conv = String(item?.conversationTitle || '').trim()
  if (conv && conv.toLowerCase() !== app.toLowerCase()) {
    if (!title || title.toLowerCase() === app.toLowerCase() || conv.toLowerCase().includes(title.toLowerCase())) {
      return conv
    }
    if (title.toLowerCase().includes(conv.toLowerCase())) return title
  }
  return title || conv || app || 'Notification'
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
  mutedApps = [],
  onBack,
  onToggleMirroringPaused,
  onToggleOptInApp,
  onToggleMuteApp,
  onRequestNotificationAccess,
  onRefreshNotifications,
  onClearNotification,
  onReplyNotification,
  onActionNotification,
  onMarkRead,
  onOpenChat,
  onOpenPhotos,
  onOpenCalls,
  onToast,
}) {
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [detailAlert, setDetailAlert] = useState(null)
  const [appsSheetOpen, setAppsSheetOpen] = useState(false)
  const [appIcons, setAppIcons] = useState({})
  const [replyTargetId, setReplyTargetId] = useState('')
  const [replyDraft, setReplyDraft] = useState('')
  const [replyBusy, setReplyBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const pkgKey = useMemo(
    () =>
      Array.from(
        new Set(
          (notifications || [])
            .map((n) => n?.packageName || n?.package || '')
            .filter(Boolean)
        )
      )
        .sort()
        .join(','),
    [notifications]
  )

  useEffect(() => {
    if (!pkgKey) return undefined
    let cancelled = false
    fetchLiveAppIcons(pkgKey.split(','))
      .then((icons) => {
        if (!cancelled && icons && Object.keys(icons).length > 0) {
          setAppIcons((prev) => ({ ...prev, ...icons }))
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [pkgKey])

  const useOptOutMode = typeof onToggleMuteApp === 'function' || mutedApps.length > 0 || notifications.some((n) => n.key)

  const visibleAlerts = useMemo(() => {
    const q = search.trim().toLowerCase()
    const mutedSet = new Set((mutedApps || []).map((x) => String(x || '').toLowerCase()))
    return notifications.filter((n) => {
      if (bankingPause && n.packageName === 'com.bank.mobile') return false
      if (useOptOutMode) {
        if (mutedSet.has(String(n.app || '').toLowerCase()) || mutedSet.has(String(n.packageName || '').toLowerCase())) {
          return false
        }
      } else if (optedInApps.length > 0 && !optedInApps.includes(n.app)) {
        return false
      }
      if (filter !== 'all' && n.category !== filter) return false
      if (q) {
        const hay = `${n.app || ''} ${n.title || ''} ${n.conversationTitle || ''} ${n.body || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [notifications, bankingPause, useOptOutMode, mutedApps, optedInApps, filter, search])

  const discoveredApps = useMemo(() => {
    const byName = new Map()
    for (const n of notifications) {
      const app = String(n?.app || '').trim()
      if (!app) continue
      if (!byName.has(app)) {
        byName.set(app, { app, packageName: n.packageName || '', count: 1 })
      } else {
        byName.get(app).count += 1
      }
    }
    for (const m of mutedApps || []) {
      const app = String(m || '').trim()
      if (app && !byName.has(app)) {
        byName.set(app, { app, packageName: '', count: 0 })
      }
    }
    return Array.from(byName.values()).sort((a, b) => b.count - a.count || a.app.localeCompare(b.app))
  }, [notifications, mutedApps])

  const unreadCount = visibleAlerts.filter((n) => !n.read).length
  const nowRows = visibleAlerts.filter((n) => n.group !== 'earlier')
  const earlierRows = visibleAlerts.filter((n) => n.group === 'earlier')

  const subtitle = mirroringPaused
    ? 'Mirroring paused'
    : pcConnected
      ? `${visibleAlerts.length} active · mirrored to ${pcName}`
      : `${visibleAlerts.length} active · ${pcName} offline`

  const handleRefresh = async () => {
    if (!onRefreshNotifications || refreshing) return
    setRefreshing(true)
    try {
      await onRefreshNotifications()
    } finally {
      setRefreshing(false)
    }
  }

  const submitReply = async (e, item) => {
    e.preventDefault()
    const clean = replyDraft.trim()
    if (!clean || replyBusy || !onReplyNotification) return
    setReplyBusy(true)
    try {
      const ok = await onReplyNotification(item, clean)
      if (ok !== false) {
        onMarkRead?.(item.id)
        setReplyDraft('')
        setReplyTargetId('')
      }
    } finally {
      setReplyBusy(false)
    }
  }

  const handlePrimaryAction = (item) => {
    onMarkRead?.(item.id)
    if (item.actionType === 'reply' && item.canReply && onReplyNotification) {
      setReplyTargetId((cur) => (cur === item.id ? '' : item.id))
      setReplyDraft('')
      return
    }
    if (item.actionType === 'chat') {
      onOpenChat?.(item.conversationId || 'conv-asha')
      return
    }
    if (item.actionType === 'copy-code' || item.otpCode) {
      const code = item.otpCode || '4821'
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(code).catch(() => {})
        }
      } catch {
        // Ignore
      }
      onToast?.(`Copied code ${code}`)
      return
    }
    if (item.actionType === 'clear') {
      onClearNotification?.(item.id)
      return
    }
    if (item.actionType === 'photos') {
      onOpenPhotos?.()
      return
    }
    if (item.actionType === 'calls') {
      onOpenCalls?.()
      return
    }
    setDetailAlert(item)
  }

  const renderCard = (item) => {
    const hiddenSensitive = item.sensitive && !lockScreenUnlocked
    const isReplying = replyTargetId === item.id
    const displayTitle = hiddenSensitive ? `${item.app}, hidden on lock screen` : cleanAlertTitle(item)
    const extraActions = Array.isArray(item.actions)
      ? item.actions.filter((a) => a && a.title && !a.reply).slice(0, 2)
      : []

    return (
      <article key={item.id} className={`m3-notif-card${item.read ? ' is-read' : ' is-unread'}`}>
        <div
          className="m3-notif-top"
          role="button"
          tabIndex={0}
          onClick={() => {
            onMarkRead?.(item.id)
            setDetailAlert(item)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onMarkRead?.(item.id)
              setDetailAlert(item)
            }
          }}
        >
          <span className="m2-row-ic m3-notif-ic">
            <AlertIcon item={item} appIcons={appIcons} size={38} />
          </span>
          <div className="m3-notif-main">
            <div className="m3-notif-meta">
              <span className="m3-notif-app">{item.app}</span>
              {item.subtext ? <span className="m3-notif-sub">{item.subtext}</span> : null}
              <span className="m3-notif-time">{item.timeLabel || 'Now'}</span>
            </div>
            <b className="m3-notif-title">{displayTitle}</b>
            {Array.isArray(item.messages) && item.messages.length > 0 && !hiddenSensitive ? (
              <div className="m3-notif-thread">
                {item.messages.slice(-2).map((m, idx) => (
                  <p key={`${item.id}-m-${idx}`} className="m3-notif-line">
                    {m.sender ? <b>{m.sender}: </b> : null}
                    <span>{m.text}</span>
                  </p>
                ))}
              </div>
            ) : (
              <p className="m3-notif-body">
                {hiddenSensitive ? 'Unlock phone to view message' : item.body}
              </p>
            )}
          </div>
        </div>

        {!hiddenSensitive && (
          <div className="m3-notif-actions">
            {item.otpCode && (
              <AppButton
                variant="plain"
                className="m3-notif-pill is-accent"
                onClick={() => handlePrimaryAction({ ...item, actionType: 'copy-code' })}
              >
                <Copy size={13} /> Copy {item.otpCode}
              </AppButton>
            )}
            {item.canReply && onReplyNotification && (
              <AppButton
                variant="plain"
                className={`m3-notif-pill${isReplying ? ' is-active' : ''}`}
                onClick={() => {
                  setReplyTargetId((cur) => (cur === item.id ? '' : item.id))
                  setReplyDraft('')
                }}
              >
                <Reply size={13} /> Reply
              </AppButton>
            )}
            {extraActions.map((act, idx) => (
              <AppButton
                key={`${item.id}-act-${idx}`}
                variant="plain"
                className="m3-notif-pill"
                onClick={() => {
                  onMarkRead?.(item.id)
                  onActionNotification?.(item, act)
                }}
              >
                {act.title}
              </AppButton>
            ))}
            <AppButton
              variant="plain"
              className="m3-notif-pill is-muted"
              onClick={() => onClearNotification?.(item.id)}
              aria-label={`Dismiss notification from ${item.app}`}
            >
              <X size={13} /> Clear
            </AppButton>
          </div>
        )}

        {isReplying && (
          <form className="m3-notif-reply" onSubmit={(e) => submitReply(e, item)}>
            <Input
              type="text"
              className="m3-notif-reply-input"
              placeholder={`Reply on ${item.app}…`}
              value={replyDraft}
              onChange={(e) => setReplyDraft(e.target.value)}
              maxLength={2000}
              autoFocus
            />
            <AppButton
              type="submit"
              variant="plain"
              className="m3-notif-reply-send"
              disabled={replyBusy || !replyDraft.trim()}
              aria-label="Send reply"
            >
              <Send size={15} />
            </AppButton>
          </form>
        )}
      </article>
    )
  }

  return (
    <Phase3SkyShell
      title="Notifications"
      subtitle={subtitle}
      onBack={onBack}
      screenName="alerts"
      rightAction={
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {onRefreshNotifications && (
            <AppButton
              variant="plain"
              className="m2-icon-btn"
              aria-label="Refresh notifications"
              onClick={handleRefresh}
            >
              <RefreshCw size={16} className={refreshing ? 'm3-spin' : ''} />
            </AppButton>
          )}
          <AppButton
            variant="plain"
            className="m2-icon-btn"
            style={{ width: 'auto', padding: '0 10px', fontSize: 12, fontWeight: 600 }}
            onClick={() => setAppsSheetOpen(true)}
          >
            Apps
          </AppButton>
        </div>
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

      {notifications.length > 0 && (
        <div className="m3-search-wrap">
          <Search
            size={16}
            strokeWidth={1.8}
            color="#5B6270"
            style={{ position: 'absolute', left: 14, top: 16, pointerEvents: 'none' }}
          />
          <Input
            type="search"
            className="m2-input m3-shell-input"
            style={{ paddingLeft: 38, paddingRight: search ? 42 : 16 }}
            aria-label="Search notifications"
            placeholder="Search notifications or apps"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <AppButton
              variant="plain"
              className="m3-search-clear"
              aria-label="Clear search"
              onClick={() => setSearch('')}
            >
              <X size={16} />
            </AppButton>
          )}
        </div>
      )}

      {notificationAccess !== 'allowed' ? (
        <PermissionGateCard
          title="Notification access needed"
          body="Mirror selected notifications to your PC and reply or clear them from anywhere."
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
                {search
                  ? 'Try another search term.'
                  : filter === 'all'
                    ? 'All caught up on this phone.'
                    : `No ${filter} notifications right now.`}
              </p>
            </div>
          ) : (
            <>
              {nowRows.length > 0 && (
                <>
                  <h2 className="m2-section-h2">Now ({unreadCount > 0 ? `${unreadCount} new` : nowRows.length})</h2>
                  <div className="m3-notif-list">
                    {nowRows.map(renderCard)}
                  </div>
                </>
              )}

              {earlierRows.length > 0 && (
                <>
                  <h2 className="m2-section-h2">Earlier</h2>
                  <div className="m3-notif-list">
                    {earlierRows.map(renderCard)}
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}

      {detailAlert && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label={cleanAlertTitle(detailAlert)}>
          <div className="m3-modal-sheet">
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span className="m2-row-ic m3-notif-ic">
                <AlertIcon item={detailAlert} appIcons={appIcons} size={40} />
              </span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <h2 className="m2-section-h2" style={{ margin: 0 }}>{cleanAlertTitle(detailAlert)}</h2>
                <p style={{ fontSize: 12, color: '#5B6270', marginTop: 2 }}>
                  {detailAlert.app} · {detailAlert.timeLabel || 'Now'}
                </p>
              </div>
            </div>
            {Array.isArray(detailAlert.messages) && detailAlert.messages.length > 0 ? (
              <div className="m3-notif-thread" style={{ marginTop: 6 }}>
                {detailAlert.messages.map((m, idx) => (
                  <p key={`det-m-${idx}`} className="m3-notif-line">
                    {m.sender ? <b>{m.sender}: </b> : null}
                    <span>{m.text}</span>
                  </p>
                ))}
              </div>
            ) : (
              <p style={{ fontSize: 14, lineHeight: 1.5, color: '#111318', whiteSpace: 'pre-line' }}>
                {detailAlert.detail || detailAlert.body}
              </p>
            )}
            {detailAlert.canReply && onReplyNotification && (
              <form
                className="m3-notif-reply"
                onSubmit={async (e) => {
                  await submitReply(e, detailAlert)
                  setDetailAlert(null)
                }}
              >
                <Input
                  type="text"
                  className="m3-notif-reply-input"
                  placeholder={`Reply on ${detailAlert.app}…`}
                  value={replyDraft}
                  onChange={(e) => setReplyDraft(e.target.value)}
                  maxLength={2000}
                />
                <AppButton
                  type="submit"
                  variant="plain"
                  className="m3-notif-reply-send"
                  disabled={replyBusy || !replyDraft.trim()}
                  aria-label="Send reply"
                >
                  <Send size={15} />
                </AppButton>
              </form>
            )}
            <div className="m3-action-row">
              {detailAlert.otpCode && (
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--secondary"
                  onClick={() => handlePrimaryAction({ ...detailAlert, actionType: 'copy-code' })}
                >
                  Copy {detailAlert.otpCode}
                </AppButton>
              )}
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                onClick={() => {
                  onClearNotification?.(detailAlert.id)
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
            <div className="m2-group m3-group" style={{ maxHeight: 340, overflowY: 'auto' }}>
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
              {useOptOutMode ? (
                discoveredApps.length === 0 ? (
                  <div className="m2-row">
                    <span className="m2-row-copy">
                      <b>No active apps yet</b>
                      <span>Apps appear here automatically as notifications arrive.</span>
                    </span>
                  </div>
                ) : (
                  discoveredApps.map((entry) => {
                    const isMuted = mutedApps.some((m) => String(m || '').toLowerCase() === entry.app.toLowerCase())
                    return (
                      <div key={entry.app} className="m2-row">
                        <span className="m2-row-ic m3-notif-ic">
                          <AlertIcon item={{ app: entry.app, packageName: entry.packageName, icon: 'bell' }} appIcons={appIcons} size={32} />
                        </span>
                        <span className="m2-row-copy">
                          <b>{entry.app}</b>
                          <span>{isMuted ? 'Muted on PC & Alerts' : 'Mirrored when connected'}</span>
                        </span>
                        <Phase2Switch
                          label={`Mirror ${entry.app}`}
                          checked={!isMuted}
                          onToggle={() => onToggleMuteApp?.(entry.app)}
                        />
                      </div>
                    )
                  })
                )
              ) : (
                ['Chat app', 'Bank', 'Delivery', 'Desktop PC', 'Gallery', 'WhatsApp'].map((appName) => (
                  <div key={appName} className="m2-row">
                    <span className="m2-row-copy">
                      <b>{appName}</b>
                      <span>{optedInApps.includes(appName) ? 'Mirrored when connected' : 'Muted on PC'}</span>
                    </span>
                    <Phase2Switch
                      label={`Mirror ${appName}`}
                      checked={optedInApps.includes(appName)}
                      onToggle={() => onToggleOptInApp?.(appName)}
                    />
                  </div>
                ))
              )}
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

