import { useEffect, useMemo, useState } from 'react'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState, Switch } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { AppIconBadge, usePhoneAppIcons } from './AppIconBadge.jsx'
import { formatNotifyTime } from './phonehubUtils.js'
import { DEFAULT_RULES } from './PhoneHubToolsSection.jsx'

function syncLabel(ts) {
  if (!ts) return 'Not synced yet'
  const sec = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (sec < 45) return 'Synced just now'
  const mins = Math.max(1, Math.round(sec / 60))
  if (mins < 60) return `Synced ${mins} min ago`
  return `Synced ${Math.round(mins / 60)} h ago`
}

function appLabel(n) {
  return n?.app || 'Phone'
}

export default function PhoneHubNotificationsSection() {
  const ctx = usePhoneHub()
  const {
    notifications, ruleNotifications, activeDevice, online, navigate, uiPrefs, updateUiPrefs,
    readNotifSet, archivedNotifSet, setNotificationRead, markNotificationsRead,
    markAllNotificationsRead, setNotificationsArchived, dismissNotification, replyNotification,
    copyText, refreshAll, latestOtp, loading,
  } = ctx

  const nativeId = activeDevice?.nativeDevice?.id
  const notifPackages = useMemo(
    () => ruleNotifications.map((n) => n.package).filter(Boolean),
    [ruleNotifications],
  )
  const appIcons = usePhoneAppIcons(nativeId, online, notifPackages)

  const [tab, setTab] = useState('inbox')
  const [channel, setChannel] = useState('all')
  const [search, setSearch] = useState('')
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState([])
  const [expandedIds, setExpandedIds] = useState({})
  const [syncing, setSyncing] = useState(false)
  const [lastSyncedAt, setLastSyncedAt] = useState(() => Date.now())
  const [replyId, setReplyId] = useState('')
  const [replyDraft, setReplyDraft] = useState('')
  const [replying, setReplying] = useState(false)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), 30000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    setSelectedIds([])
    setSelectMode(false)
    setReplyId('')
  }, [tab, channel])

  const decorated = useMemo(() => ruleNotifications.map((n) => ({
    ...n,
    _archived: archivedNotifSet.has(n.id),
    _read: readNotifSet.has(n.id),
  })), [ruleNotifications, archivedNotifSet, readNotifSet])

  const inbox = useMemo(() => decorated.filter((n) => !n._archived), [decorated])
  const archived = useMemo(() => decorated.filter((n) => n._archived), [decorated])
  const base = tab === 'inbox' ? inbox : archived

  const channelCounts = useMemo(() => {
    const map = new Map()
    for (const n of base) {
      const key = appLabel(n)
      map.set(key, (map.get(key) || 0) + 1)
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  }, [base])

  useEffect(() => {
    if (channel !== 'all' && !channelCounts.some(([name]) => name === channel)) setChannel('all')
  }, [channel, channelCounts])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    return base.filter((n) => {
      if (channel !== 'all' && appLabel(n) !== channel) return false
      if (!q) return true
      return `${n.title || ''} ${n.body || ''} ${n.app || ''} ${n.package || ''}`.toLowerCase().includes(q)
    })
  }, [base, channel, search])

  const unreadInbox = useMemo(() => inbox.filter((n) => !n._read).length, [inbox])
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const allVisibleSelected = visible.length > 0 && visible.every((n) => selectedSet.has(n.id))

  const ruleKeys = useMemo(() => {
    const map = new Map()
    for (const [app, value] of Object.entries(uiPrefs.appRules || {})) map.set(app, value)
    return map
  }, [uiPrefs.appRules])
  const appPkgMap = useMemo(() => {
    const map = new Map()
    for (const n of ruleNotifications) {
      const label = appLabel(n)
      if (!map.has(label) && n.package) map.set(label, n.package)
    }
    return map
  }, [ruleNotifications])

  const ruleApps = useMemo(() => {
    const names = new Set(ruleKeys.keys())
    for (const n of ruleNotifications) names.add(appLabel(n))
    return Array.from(names).sort((a, b) => a.localeCompare(b))
  }, [ruleKeys, ruleNotifications])

  const toggleExpandNotif = (id) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }))
  }

  const rules = Array.isArray(uiPrefs.rules) && uiPrefs.rules.length > 0 ? uiPrefs.rules : DEFAULT_RULES
  const batteryRule = rules.find((r) => r.trigger === 'battery_low')
  const batteryEnabled = Boolean(batteryRule?.enabled)
  const batteryThreshold = Number(batteryRule?.threshold) || 20

  const toggleBatteryAlerts = (next) => {
    const baseRules = Array.isArray(uiPrefs.rules) && uiPrefs.rules.length > 0 ? uiPrefs.rules : DEFAULT_RULES
    const exists = baseRules.some((r) => r.trigger === 'battery_low')
    const nextRules = exists
      ? baseRules.map((r) => (r.trigger === 'battery_low' ? { ...r, enabled: next } : r))
      : [...baseRules, { id: 'rule-battery', trigger: 'battery_low', action: 'alert', label: 'Battery low', desc: 'Show an alert', threshold: 20, enabled: next }]
    updateUiPrefs({ rules: nextRules })
  }

  const setRule = (app, value) => updateUiPrefs({ appRules: { ...(uiPrefs.appRules || {}), [app]: value } })

  const toggleSelect = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const toggleSelectAll = () => {
    if (allVisibleSelected) setSelectedIds([])
    else setSelectedIds(visible.map((n) => n.id))
  }

  const leaveSelect = () => {
    setSelectMode(false)
    setSelectedIds([])
  }

  const handleSync = async () => {
    if (syncing) return
    setSyncing(true)
    try {
      await refreshAll?.()
      setLastSyncedAt(Date.now())
      ctx.setNotice?.('Notifications refreshed')
    } catch (err) {
      ctx.setError?.(err?.message || 'Could not refresh notifications')
    } finally {
      setSyncing(false)
    }
  }

  const removePrefsFor = (ids) => {
    updateUiPrefs((prev) => {
      const read = new Set(prev.readNotifications || [])
      const archivedSet = new Set(prev.archivedNotifications || [])
      for (const id of ids) {
        read.delete(id)
        archivedSet.delete(id)
      }
      return { ...prev, readNotifications: Array.from(read), archivedNotifications: Array.from(archivedSet) }
    })
  }

  const deleteItems = (items) => {
    if (items.length === 0) return
    const ids = items.map((n) => n.id)
    for (const n of items) dismissNotification(n)
    removePrefsFor(ids)
    setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)))
    ctx.setNotice?.(`Removed ${items.length} notification${items.length === 1 ? '' : 's'}`)
  }

  const archiveItems = (items, archivedNext) => {
    if (items.length === 0) return
    const ids = items.map((n) => n.id)
    setNotificationsArchived(ids, archivedNext)
    setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)))
    ctx.setNotice?.(archivedNext
      ? `Archived ${items.length} notification${items.length === 1 ? '' : 's'}`
      : `Restored ${items.length} notification${items.length === 1 ? '' : 's'}`)
  }

  const selectedItems = visible.filter((n) => selectedSet.has(n.id))

  const submitInlineReply = async (e, n) => {
    e.preventDefault()
    const clean = replyDraft.trim()
    if (!clean || replying) return
    setReplying(true)
    try {
      const ok = await replyNotification(n, clean)
      if (ok !== false) {
        setReplyDraft('')
        setReplyId('')
        setNotificationRead(n.id, true)
      }
    } finally {
      setReplying(false)
    }
  }

  const canReply = (n) => Boolean(n.canReply && n.key)
  const noDevice = !activeDevice

  return (
    <div className="phx-view">
      <div className="phx-lay phx-lay--wide">
        <section className="phx-sec" aria-label="Notification history">
          <div className="phx-notif-bar">
            <div className="phx-tabs" role="tablist" aria-label="Notification folders">
              <button type="button" role="tab" aria-selected={tab === 'inbox'} className={tab === 'inbox' ? 'is-sel' : ''} onClick={() => setTab('inbox')}>
                Inbox
                <span className="phx-count">{inbox.length}</span>
              </button>
              <button type="button" role="tab" aria-selected={tab === 'archived'} className={tab === 'archived' ? 'is-sel' : ''} onClick={() => setTab('archived')}>
                Archived
                <span className="phx-count">{archived.length}</span>
              </button>
            </div>

            <div className="phx-notif-bar-right">
              <div className="phx-search-wrap phx-search-wrap--compact">
                <Icon name="search" size={14} />
                <input
                  className="phx-srch"
                  aria-label="Search notifications"
                  placeholder="Search notifications"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {search && (
                  <button type="button" className="phx-ib is-sm phx-search-clear" aria-label="Clear search" onClick={() => setSearch('')}>
                    <Icon name="x" size={13} />
                  </button>
                )}
              </div>
              <button type="button" className="phx-b phx-btn-sm" disabled={syncing || loading} onClick={handleSync}>
                <Icon name={syncing ? 'loader' : 'refresh'} size={13} /> {syncing ? 'Syncing…' : 'Sync'}
              </button>
              <button
                type="button"
                className={`phx-b phx-btn-sm${selectMode ? ' is-on' : ''}`}
                aria-pressed={selectMode}
                disabled={visible.length === 0 && !selectMode}
                onClick={() => (selectMode ? leaveSelect() : setSelectMode(true))}
              >
                <Icon name={selectMode ? 'x' : 'check'} size={13} /> {selectMode ? 'Cancel' : 'Select'}
              </button>
              <button
                type="button"
                className="phx-b phx-btn-sm"
                disabled={unreadInbox === 0 || tab !== 'inbox'}
                onClick={() => {
                  markAllNotificationsRead()
                  ctx.setNotice?.('Marked all notifications as read')
                }}
              >
                <Icon name="check_all" size={13} /> Read all
              </button>
            </div>
          </div>

          {base.length > 0 && (
            <div className="phx-notif-filters">
              <div className="phx-chip-row" role="group" aria-label="Filter by app">
                <button type="button" className={`phx-filter-chip${channel === 'all' ? ' is-on' : ''}`} aria-pressed={channel === 'all'} onClick={() => setChannel('all')}>
                  All <span className="phx-cnt">{base.length}</span>
                </button>
                {channelCounts.map(([name, count]) => (
                  <button
                    key={name}
                    type="button"
                    className={`phx-filter-chip${channel === name ? ' is-on' : ''}`}
                    aria-pressed={channel === name}
                    onClick={() => setChannel(name)}
                  >
                    <AppIconBadge app={name} pkg={appPkgMap.get(name) || ''} icons={appIcons} size={15} radius={4} />
                    <span>{name}</span>
                    <span className="phx-cnt">{count}</span>
                  </button>
                ))}
              </div>
              <span className="phx-sync-label" key={`${lastSyncedAt}-${tick}`}>{syncLabel(lastSyncedAt)}</span>
            </div>
          )}

          {selectMode && (
            <div className="phx-select-bar" role="status">
              <b>{selectedItems.length === 0 ? 'Select notifications' : `${selectedItems.length} selected`}</b>
              <div className="phx-row-actions">
                <button type="button" className="phx-b phx-btn-sm" onClick={toggleSelectAll}>
                  {allVisibleSelected ? 'Clear' : 'Select all'}
                </button>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  disabled={selectedItems.length === 0}
                  onClick={() => {
                    markNotificationsRead(selectedItems.map((n) => n.id), true)
                    ctx.setNotice?.(`Marked ${selectedItems.length} as read`)
                  }}
                >
                  Mark read
                </button>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  disabled={selectedItems.length === 0}
                  onClick={() => archiveItems(selectedItems, tab === 'inbox')}
                >
                  {tab === 'inbox' ? 'Archive' : 'Restore'}
                </button>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  disabled={selectedItems.length === 0}
                  onClick={() => deleteItems(selectedItems)}
                >
                  Delete
                </button>
              </div>
            </div>
          )}

          {noDevice && !notifications.length ? (
            <EmptyState
              icon="bell"
              title="No phone connected"
              text="Connect a paired phone to see notification history, reply to messages and set app rules."
              actionLabel="Connect a phone"
              onAction={() => navigate('pair')}
            />
          ) : visible.length === 0 ? (
            <EmptyState
              compact
              icon={tab === 'archived' ? 'archive' : 'inbox'}
              title={search || channel !== 'all' ? 'No matching notifications' : tab === 'archived' ? 'Nothing archived' : 'All caught up'}
              text={search || channel !== 'all' ? 'Try another search or app filter.' : tab === 'archived' ? 'Notifications you archive appear here.' : 'New notifications from your phone appear here.'}
            />
          ) : (
            <div className="phx-notif-grid">
              {visible.map((n) => {
                const read = n._read
                const selected = selectedSet.has(n.id)
                const isExpanded = Boolean(expandedIds[n.id])
                const bodyText = String(n.body || '')
                const isLongBody = bodyText.length > 110
                return (
                  <article className={`phx-bcard is-interactive phx-notif-row phx-notif-card${read ? ' is-read' : ''}`} key={n.id}>
                    <div className="phx-notif-head">
                      <div className="phx-notif-source">
                        {selectMode && (
                          <button
                            type="button"
                            className={`phx-check${selected ? ' is-checked' : ''}`}
                            role="checkbox"
                            aria-checked={selected}
                            aria-label={`Select notification from ${appLabel(n)}`}
                            onClick={() => toggleSelect(n.id)}
                          >
                            <Icon name="check" size={14} strokeWidth={2.2} />
                          </button>
                        )}
                        <AppIconBadge
                          app={appLabel(n)}
                          pkg={n.package}
                          icons={appIcons}
                          size={30}
                          radius={8}
                        />
                        <div className="phx-notif-source-meta">
                          <span className="phx-notif-app">{appLabel(n)}</span>
                          <span className="phx-notif-time">{formatNotifyTime(n.postTime)}</span>
                        </div>
                      </div>
                      <div className="phx-notif-actions">
                        {canReply(n) && (
                          <button
                            type="button"
                            className="phx-b phx-btn-sm"
                            aria-label={`Reply to ${n.title || appLabel(n)}`}
                            aria-pressed={replyId === n.id}
                            onClick={() => {
                              setReplyId((cur) => (cur === n.id ? '' : n.id))
                              setReplyDraft('')
                            }}
                          >
                            <Icon name="reply" size={13} /> Reply
                          </button>
                        )}
                        <button
                          type="button"
                          className="phx-ib"
                          aria-label={read ? 'Mark unread' : 'Mark read'}
                          title={read ? 'Mark unread' : 'Mark read'}
                          onClick={() => setNotificationRead(n.id, !read)}
                        >
                          <Icon name={read ? 'mail' : 'mail_open'} size={14} />
                        </button>
                        <button
                          type="button"
                          className="phx-ib"
                          aria-label={tab === 'inbox' ? 'Archive notification' : 'Restore notification'}
                          title={tab === 'inbox' ? 'Archive' : 'Restore'}
                          onClick={() => archiveItems([n], tab === 'inbox')}
                        >
                          <Icon name={tab === 'inbox' ? 'archive' : 'restore'} size={14} />
                        </button>
                        <button
                          type="button"
                          className="phx-ib is-danger"
                          aria-label="Delete notification"
                          title="Dismiss from phone"
                          onClick={() => deleteItems([n])}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </div>
                    </div>

                    <div className="phx-notif-content">
                      <div className="phx-notif-title-line">
                        {!read && <i className="phx-ud" aria-label="Unread" />}
                        <b>{n.title || appLabel(n)}</b>
                      </div>
                      {bodyText ? (
                        <div className={`phx-notif-body${isExpanded ? ' is-expanded' : ''}`}>
                          {bodyText}
                        </div>
                      ) : null}
                      {(n.otp || isLongBody) && (
                        <div className="phx-notif-foot">
                          {n.otp && (
                            <button
                              type="button"
                              className="phx-b phx-btn-sm phx-notif-otp-btn"
                              onClick={() => copyText(n.otp, `Copied ${n.otp}`)}
                            >
                              <Icon name="copy" size={12} /> Copy {n.otp}
                            </button>
                          )}
                          {isLongBody && (
                            <button
                              type="button"
                              className="phx-lnk phx-notif-expand"
                              onClick={() => toggleExpandNotif(n.id)}
                            >
                              {isExpanded ? 'Show less' : 'Read full message'}
                            </button>
                          )}
                        </div>
                      )}
                      {replyId === n.id && (
                        <form className="phx-inline-reply" onSubmit={(e) => submitInlineReply(e, n)}>
                          <input
                            aria-label={`Reply to ${n.title || appLabel(n)}`}
                            placeholder={`Reply on ${appLabel(n)}`}
                            value={replyDraft}
                            onChange={(e) => setReplyDraft(e.target.value)}
                            maxLength={2000}
                            autoFocus
                          />
                          <button type="submit" className="phx-p phx-btn-sm" disabled={replying || !replyDraft.trim()}>
                            <Icon name="send" size={13} /> {replying ? 'Sending…' : 'Send'}
                          </button>
                          <button type="button" className="phx-b phx-btn-sm" onClick={() => { setReplyId(''); setReplyDraft('') }}>
                            Cancel
                          </button>
                        </form>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          )}
          {activeDevice && !online && (
            <p className="phx-hint">Phone is offline. History stays available, and new notifications arrive after it reconnects.</p>
          )}
        </section>

        <aside className="phx-col" aria-label="Notification options">
          <section className="phx-sec" aria-label="Options">
            <div className="phx-hd"><h2>Options</h2></div>
            <div className="phx-well">
              <div className="phx-row">
                <span className="phx-ico"><Icon name="bell" size={17} /></span>
                <div className="phx-t">
                  <b>Pop-ups</b>
                  <span className="phx-mut">Show in-app toasts for new alerts</span>
                </div>
                <Switch
                  label="Notification pop-ups"
                  checked={uiPrefs.popups !== false}
                  onChange={(next) => updateUiPrefs({ popups: next })}
                />
              </div>
              <div className="phx-row">
                <span className="phx-ico"><Icon name="copy" size={17} /></span>
                <div className="phx-t">
                  <b>Auto copy one-time codes</b>
                  <span className="phx-mut">Copies new verification codes to this PC</span>
                </div>
                <Switch
                  label="Auto copy one-time codes"
                  checked={uiPrefs.autoCopyOtp !== false}
                  onChange={(next) => updateUiPrefs({ autoCopyOtp: next })}
                />
              </div>
              <div className="phx-row">
                <span className="phx-ico"><Icon name="keyboard" size={17} /></span>
                <div className="phx-t">
                  <b>Paste latest code</b>
                  <span className="phx-mut"><span className="phx-kbd">Ctrl Alt V</span> copies the newest code</span>
                </div>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  disabled={!latestOtp}
                  onClick={() => copyText(latestOtp, `Copied ${latestOtp}`)}
                >
                  Copy code
                </button>
              </div>
              <div className="phx-row">
                <span className="phx-ico"><Icon name="battery_low" size={17} /></span>
                <div className="phx-t">
                  <b>Battery alerts</b>
                  <span className="phx-mut">Show an alert below {batteryThreshold}%</span>
                </div>
                <Switch
                  label="Battery alerts"
                  checked={batteryEnabled}
                  onChange={toggleBatteryAlerts}
                />
              </div>
            </div>
          </section>

          <section className="phx-sec" aria-label="App rules">
            <div className="phx-hd"><h2>App rules</h2></div>
            <div className="phx-well is-plain">
              {ruleApps.length === 0 ? (
                <p className="phx-mut">Apps appear here after they send notifications.</p>
              ) : (
                ruleApps.map((app) => (
                  <div className="phx-rule-row" key={app}>
                    <AppIconBadge app={app} pkg={appPkgMap.get(app) || ''} icons={appIcons} size={24} radius={6} />
                    <div className="phx-t" style={{ flex: '1 1 80px', minWidth: 0 }}>
                      <b>{app}</b>
                      <span className="phx-mut">
                        {ruleKeys.get(app) === 'block' ? 'Hidden' : ruleKeys.get(app) === 'silent' ? 'No pop-ups' : 'Normal'}
                      </span>
                    </div>
                    <select
                      className="phx-rule-sel"
                      aria-label={`${app} notification rule`}
                      value={ruleKeys.get(app) || 'show'}
                      onChange={(e) => setRule(app, e.target.value)}
                    >
                      <option value="show">Show</option>
                      <option value="silent">Silent</option>
                      <option value="block">Block</option>
                    </select>
                  </div>
                ))
              )}
            </div>
          </section>
        </aside>
      </div>
    </div>
  )
}
