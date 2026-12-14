import { useMemo, useState } from 'react'
import { ArrowsClockwise, Bell, Check, MagnifyingGlass } from '@phosphor-icons/react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'

export default function PhoneNotificationsSection({
  notifications,
  phonePerms,
  activeDevice,
  busy,
  onRefresh,
  onAskPermission,
  onDismissNotification,
  onReplyNotification,
  onCopyText,
}) {
  const [query, setQuery] = useState('')
  const [appFilter, setAppFilter] = useState('All')
  const [replyKey, setReplyKey] = useState('')
  const [replyDraft, setReplyDraft] = useState('')

  const appNames = useMemo(() => {
    const counts = new Map()
    for (const n of notifications) {
      const label = n.app || 'Phone'
      counts.set(label, (counts.get(label) || 0) + 1)
    }
    return ['All', ...Array.from(counts.keys()).slice(0, 6)]
  }, [notifications])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return notifications.filter((n) => {
      if (appFilter !== 'All' && (n.app || 'Phone') !== appFilter) return false
      if (!q) return true
      return `${n.title} ${n.body} ${n.app}`.toLowerCase().includes(q)
    })
  }, [notifications, appFilter, query])

  return (
    <section className="nl-card ph-full-section" aria-label="Phone notifications inbox">
      <div className="nl-head">
        <div>
          <h2>Notifications · {filtered.length}</h2>
          <p className="nl-muted">Live notifications mirrored from {activeDevice?.name || 'your phone'}.</p>
        </div>
        <div className="nl-bar">
          <AppButton variant="plain" className="nl-soft" disabled={busy} onClick={onRefresh}>
            <ArrowsClockwise size={15} /> Refresh
          </AppButton>
          {filtered.length > 0 && (
            <AppButton
              variant="plain"
              className="nl-soft"
              onClick={() => filtered.forEach((n) => onDismissNotification(n))}
            >
              <Check size={15} /> Clear visible
            </AppButton>
          )}
        </div>
      </div>

      <div className="ph-filter-bar">
        <div className="ph-search-wrap">
          <MagnifyingGlass size={16} />
          <Input
            className="ph-search-input"
            aria-label="Search notifications"
            placeholder="Search notifications…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="ph-chip-scroll">
          {appNames.map((name) => (
            <AppButton
              key={name}
              variant="plain"
              className={`ph-mini-pill${appFilter === name ? ' is-active' : ''}`}
              onClick={() => setAppFilter(name)}
            >
              {name}
            </AppButton>
          ))}
        </div>
      </div>

      {phonePerms && !phonePerms.notificationAccess && (
        <div className="nl-notice">
          <span>Notification Access permission is off on your phone.</span>
          <AppButton variant="plain" className="nl-act" onClick={() => onAskPermission('notification_access', 'Allow Notification Access in Amethyst.')}>
            Prompt phone
          </AppButton>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="ph-empty-box">
          <Bell size={28} weight="duotone" />
          <p className="nl-muted">No matching phone notifications.</p>
        </div>
      ) : (
        <div className="ph-notif-list">
          {filtered.map((n) => (
            <div className="ph-notif-item" key={n.id}>
              <div className="ph-notif-main">
                <div className="nl-t">
                  <div className="ph-notif-top">
                    <b>{n.title}</b>
                    <span className="ph-source-tag">{n.app}</span>
                    <span className="nl-muted" style={{ fontSize: 12 }}>{n.timeLabel}</span>
                  </div>
                  {n.body && <span>{n.body}</span>}
                </div>
                <div className="ph-notif-acts">
                  {n.otp && (
                    <AppButton variant="plain" className="nl-act" onClick={() => onCopyText(n.otp, `Copied ${n.otp}`)}>
                      Copy {n.otp}
                    </AppButton>
                  )}
                  {n.key && (
                    <AppButton
                      variant="plain"
                      className="nl-act"
                      onClick={() => {
                        setReplyKey(replyKey === n.key ? '' : n.key)
                        setReplyDraft('')
                      }}
                    >
                      Reply
                    </AppButton>
                  )}
                  <AppButton variant="plain" className="nl-act" onClick={() => onDismissNotification(n)}>
                    Dismiss
                  </AppButton>
                </div>
              </div>
              {replyKey === n.key && n.key && (
                <form
                  className="ph-inline-reply"
                  onSubmit={async (e) => {
                    e.preventDefault()
                    if (!replyDraft.trim()) return
                    await onReplyNotification(n, replyDraft.trim())
                    setReplyDraft('')
                    setReplyKey('')
                  }}
                >
                  <Input
                    className="nl-input"
                    placeholder={`Reply via ${n.app}…`}
                    value={replyDraft}
                    onChange={(e) => setReplyDraft(e.target.value)}
                  />
                  <AppButton variant="plain" className="nl-dark" type="submit">Send</AppButton>
                </form>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

