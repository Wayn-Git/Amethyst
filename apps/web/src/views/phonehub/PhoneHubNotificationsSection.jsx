import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState, Switch } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { AppIconBadge, usePhoneAppIcons } from './AppIconBadge.jsx'
import { invalidatePhoneCache } from '../phoneHubClient.js'
import { formatNotificationHeading, formatNotifyTime } from './phonehubUtils.js'
import { DEFAULT_RULES } from './PhoneHubToolsSection.jsx'

const QUICK_REPLIES = ['On my way', 'Sounds good', 'Got it, thanks!', 'Call you in a bit']
const SNOOZE_KEY = 'amethyst.phonehub.notif.snoozed.v1'

function loadSnoozed() {
  try {
    const raw = JSON.parse(localStorage.getItem(SNOOZE_KEY) || '{}')
    const now = Date.now()
    const clean = {}
    for (const [id, until] of Object.entries(raw || {})) {
      if (Number(until) > now) clean[id] = Number(until)
    }
    return clean
  } catch {
    return {}
  }
}

function saveSnoozed(map) {
  try { localStorage.setItem(SNOOZE_KEY, JSON.stringify(map)) } catch {}
}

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
    notifications, ruleNotifications, activeDevice, online, phonePerms, askPermission, navigate, uiPrefs, updateUiPrefs,
    notifPrefs, updateNotifPrefs, soundPrefs, updateSoundPrefs,
    readNotifSet, archivedNotifSet, setNotificationRead, markNotificationsRead,
    markAllNotificationsRead, setNotificationsArchived, dismissNotification, replyNotification, actionNotification,
    copyText, refreshAll, refreshDevice, latestOtp, loading,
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
  const [snoozedMap, setSnoozedMap] = useState(loadSnoozed)
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState('')
  const [lastSyncedAt, setLastSyncedAt] = useState(() => Date.now())
  const [replyId, setReplyId] = useState('')
  const [replyDraft, setReplyDraft] = useState('')
  const [replying, setReplying] = useState(false)
  const [busyActionKey, setBusyActionKey] = useState('')
  const [copiedCodeBtn, setCopiedCodeBtn] = useState(false)
  const [tick, setTick] = useState(0)
  const hasNotifPerm = Boolean(phonePerms?.notificationAccess || phonePerms?.notificationListenerConnected)
  const prevNotifPermRef = useRef(hasNotifPerm)

  useEffect(() => {
    const timer = window.setInterval(() => {
      setTick((n) => n + 1)
      setSnoozedMap((prev) => {
        const now = Date.now()
        let changed = false
        const next = {}
        for (const [id, until] of Object.entries(prev)) {
          if (until > now) next[id] = until
          else changed = true
        }
        if (changed) saveSnoozed(next)
        return changed ? next : prev
      })
    }, 30000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    setSelectedIds([])
    setSelectMode(false)
    setReplyId('')
  }, [tab, channel])

  const decorated = useMemo(() => {
    const now = Date.now()
    return ruleNotifications
      .filter((n) => !(snoozedMap[n.id] && snoozedMap[n.id] > now))
      .map((n) => ({
        ...n,
        _archived: archivedNotifSet.has(n.id),
        _read: readNotifSet.has(n.id),
      }))
  }, [ruleNotifications, archivedNotifSet, readNotifSet, snoozedMap, tick])

  const inbox = useMemo(() => decorated.filter((n) => !n._archived), [decorated])
  const unreadList = useMemo(() => inbox.filter((n) => !n._read), [inbox])
  const archived = useMemo(() => decorated.filter((n) => n._archived), [decorated])
  const base = tab === 'inbox' ? inbox : tab === 'unread' ? unreadList : archived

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

  const unreadInbox = unreadList.length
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

  const snoozeNotif = (n) => {
    const until = Date.now() + 60 * 60 * 1000
    setSnoozedMap((prev) => {
      const next = { ...prev, [n.id]: until }
      saveSnoozed(next)
      return next
    })
    ctx.setNotice?.(`Snoozed ${appLabel(n)} alert for 1 hour`)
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

  const handleSync = useCallback(async ({ silent = false } = {}) => {
    if (syncing) return
    setSyncing(true)
    setSyncError('')
    try {
      if (nativeId) invalidatePhoneCache(nativeId, 'notifications.')
      await (refreshDevice ? refreshDevice() : refreshAll?.())
      setLastSyncedAt(Date.now())
      if (!silent) ctx.setNotice?.('Notifications refreshed')
    } catch (err) {
      const msg = err?.message || 'Could not refresh notifications'
      setSyncError(msg)
      if (!silent) ctx.setError?.(msg)
    } finally {
      setSyncing(false)
    }
  }, [ctx, nativeId, refreshAll, refreshDevice, syncing])

  // Auto-re-query immediately when notificationAccess transitions missing -> granted
  useEffect(() => {
    const prev = prevNotifPermRef.current
    prevNotifPermRef.current = hasNotifPerm
    if (hasNotifPerm && !prev && nativeId && online) {
      invalidatePhoneCache(nativeId, 'notifications.')
      Promise.resolve().then(() => handleSync({ silent: true }))
    }
  }, [hasNotifPerm, nativeId, online, handleSync])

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

  const handleInvokeAction = async (n, act, aIdx) => {
    if (act?.reply) {
      setReplyId(n.id)
      setReplyDraft('')
      return
    }
    const opKey = `${n.id}-${aIdx}`
    if (busyActionKey) return
    setBusyActionKey(opKey)
    try {
      const idx = typeof act?.index === 'number' ? act.index : aIdx
      const ok = await actionNotification?.(n, { ...act, index: idx })
      if (ok !== false) setNotificationRead(n.id, true)
    } finally {
      setBusyActionKey('')
    }
  }

  const handleCopyLatestCode = () => {
    if (!latestOtp) return
    copyText(latestOtp, `Copied ${latestOtp}`)
    setCopiedCodeBtn(true)
    window.setTimeout(() => setCopiedCodeBtn(false), 1200)
  }

  const canReply = (n) => Boolean(n.canReply && n.key)
  const noDevice = !activeDevice

  return (
    <div className="phx-view phx-subview">
      {/* Full-width Page Header */}
      <header className="phx-page-head">
        <div className="phx-page-head-title">
          <h1>Notifications</h1>
          <p className="phx-mut">Everything your phone has shown you</p>
        </div>
        <div className="phx-page-head-actions">
          <span className="phx-sync-ts" key={`${lastSyncedAt}-${tick}`}>{syncLabel(lastSyncedAt)}</span>
          <button type="button" className="phx-b phx-btn-sm" disabled={syncing || loading} onClick={() => handleSync()}>
            <Icon name={syncing ? 'loader' : 'refresh'} size={14} />
            <span>{syncing ? 'Syncing…' : 'Sync'}</span>
          </button>
          <button
            type="button"
            className={`phx-b phx-btn-sm${selectMode ? ' is-on' : ''}`}
            aria-pressed={selectMode}
            disabled={visible.length === 0 && !selectMode}
            onClick={() => (selectMode ? leaveSelect() : setSelectMode(true))}
          >
            <Icon name={selectMode ? 'x' : 'check'} size={14} />
            <span>{selectMode ? 'Cancel' : 'Select'}</span>
          </button>
          <button
            type="button"
            className="phx-p phx-btn-sm"
            disabled={unreadInbox === 0 || tab !== 'inbox'}
            onClick={() => {
              markAllNotificationsRead()
              ctx.setNotice?.('Marked all notifications as read')
            }}
          >
            <Icon name="check_all" size={14} />
            <span>Read all</span>
          </button>
        </div>
      </header>

      <div className="phx-notif-layout">
        {/* Left Main Column */}
        <section className="phx-notif-main-col" aria-label="Notification history">
          <div className="phx-notif-bar">
            <div className="phx-tabs" role="tablist" aria-label="Notification folders">
              <button type="button" role="tab" aria-selected={tab === 'inbox'} className={tab === 'inbox' ? 'is-sel' : ''} onClick={() => setTab('inbox')}>
                <span>Inbox</span>
                <span className="phx-count">{inbox.length}</span>
              </button>
              <button type="button" role="tab" aria-selected={tab === 'unread'} className={tab === 'unread' ? 'is-sel' : ''} onClick={() => setTab('unread')}>
                <span>Unread</span>
                <span className="phx-count">{unreadInbox}</span>
              </button>
              <button type="button" role="tab" aria-selected={tab === 'archived'} className={tab === 'archived' ? 'is-sel' : ''} onClick={() => setTab('archived')}>
                <span>Archived</span>
                <span className="phx-count">{archived.length}</span>
              </button>
            </div>

            <div className="phx-search-wrap phx-search-wrap--notif">
              <Icon name="search" size={15} />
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
          </div>

          {base.length > 0 && (
            <div className="phx-chip-row phx-notif-app-chips" role="group" aria-label="Filter by app">
              <button type="button" className={`phx-filter-chip${channel === 'all' ? ' is-on' : ''}`} aria-pressed={channel === 'all'} onClick={() => setChannel('all')}>
                <span>All</span>
                <span className="phx-cnt">{base.length}</span>
              </button>
              {channelCounts.map(([name, count]) => (
                <button
                  key={name}
                  type="button"
                  className={`phx-filter-chip${channel === name ? ' is-on' : ''}`}
                  aria-pressed={channel === name}
                  onClick={() => setChannel(name)}
                >
                  <AppIconBadge app={name} pkg={appPkgMap.get(name) || ''} icons={appIcons} size={16} radius={4} />
                  <span>{name}</span>
                  <span className="phx-cnt">{count}</span>
                </button>
              ))}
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

          {online && phonePerms && !hasNotifPerm && (
            <div className="phx-select-bar">
              <span>Notification access is off on your phone.</span>
              <button
                type="button"
                className="phx-b phx-btn-sm"
                onClick={() => askPermission?.('notifications', 'Allow notification access to mirror phone alerts.')}
              >
                Grant notification access
              </button>
            </div>
          )}

          {syncError && (
            <div className="phx-inline-error" role="alert">
              <span className="phx-inline-error-msg">{syncError}</span>
              <button type="button" className="phx-b phx-btn-sm" onClick={() => handleSync()}>Retry</button>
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
          ) : (loading || syncing) && visible.length === 0 ? (
            <div className="phx-notif-feed" aria-busy="true" aria-label="Loading notifications">
              {Array.from({ length: 4 }, (_, idx) => (
                <div className="phx-skel-card" key={idx}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div className="phx-skel-block phx-skel-avatar" />
                    <div className="phx-skel-lines">
                      <div className="phx-skel-block phx-skel-line is-short" />
                      <div className="phx-skel-block phx-skel-line is-title" />
                    </div>
                  </div>
                  <div className="phx-skel-block phx-skel-line is-sub" />
                </div>
              ))}
            </div>
          ) : visible.length === 0 ? (
            <div className="phx-empty-dashed">
              <span className="phx-empty-dashed-ico">
                <Icon name={tab === 'archived' ? 'archive' : 'bell_off'} size={20} />
              </span>
              <b>
                {search || channel !== 'all'
                  ? 'No notifications in this view'
                  : tab === 'archived'
                    ? 'Nothing archived'
                    : tab === 'unread'
                      ? 'No unread notifications'
                      : 'All caught up'}
              </b>
              <span>
                {search || channel !== 'all'
                  ? 'Try clearing your search or switching back to Inbox.'
                  : tab === 'archived'
                    ? 'Notifications you archive appear here.'
                    : 'New notifications from your phone appear here.'}
              </span>
            </div>
          ) : (
            <div className="phx-notif-feed">
              {visible.map((n) => {
                const read = n._read
                const selected = selectedSet.has(n.id)
                const isExpanded = Boolean(expandedIds[n.id])
                const bodyText = String(n.body || '')
                const isLongBody = bodyText.length > 120
                const heading = formatNotificationHeading(n)
                const extraActions = Array.isArray(n.actions)
                  ? n.actions.filter((a) => a && a.title && !a.reply).slice(0, 3)
                  : []

                return (
                  <article className={`phx-bcard phx-notif-card${read ? ' is-read' : ' is-unread'}`} key={n.id}>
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
                        <span className="phx-notif-app-well">
                          <AppIconBadge
                            app={heading.app}
                            pkg={n.package}
                            icons={appIcons}
                            size={18}
                            radius={5}
                          />
                        </span>
                        <span className="phx-notif-app">{heading.app}</span>
                        {heading.pill && <span className="phx-notif-sub-pill">{heading.pill}</span>}
                        {heading.sub && <span className="phx-notif-sub-pill">{heading.sub}</span>}
                        <span className="phx-notif-time">{formatNotifyTime(n.postTime)}</span>
                      </div>

                      <div className="phx-notif-actions">
                        {canReply(n) && (
                          <button
                            type="button"
                            className="phx-b phx-btn-sm"
                            aria-label={`Reply to ${heading.title}`}
                            aria-pressed={replyId === n.id}
                            onClick={() => {
                              setReplyId((cur) => (cur === n.id ? '' : n.id))
                              setReplyDraft('')
                            }}
                          >
                            <Icon name="reply" size={13} />
                            <span>Reply</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className="phx-box-ib"
                          aria-label="Snooze notification for 1 hour"
                          title="Snooze for 1 hour"
                          onClick={() => snoozeNotif(n)}
                        >
                          <Icon name="bell_off" size={15} />
                        </button>
                        <button
                          type="button"
                          className="phx-box-ib"
                          aria-label={read ? 'Mark as unread' : 'Mark as read'}
                          title={read ? 'Mark as unread' : 'Mark as read'}
                          onClick={() => setNotificationRead(n.id, !read)}
                        >
                          <Icon name={read ? 'mail_open' : 'mail'} size={15} />
                        </button>
                        <button
                          type="button"
                          className="phx-box-ib"
                          aria-label={tab === 'archived' ? 'Restore notification' : 'Archive notification'}
                          title={tab === 'archived' ? 'Restore' : 'Archive'}
                          onClick={() => archiveItems([n], tab !== 'archived')}
                        >
                          <Icon name={tab === 'archived' ? 'restore' : 'archive'} size={15} />
                        </button>
                        <button
                          type="button"
                          className="phx-box-ib is-danger"
                          aria-label="Delete notification"
                          title="Dismiss from phone"
                          onClick={() => deleteItems([n])}
                        >
                          <Icon name="trash" size={15} />
                        </button>
                      </div>
                    </div>

                    <div className="phx-notif-content">
                      <div className="phx-notif-title-line">
                        {!read && <i className="phx-ud" aria-label="Unread" />}
                        <h2>{heading.title}</h2>
                      </div>
                      {Array.isArray(n.messages) && n.messages.length > 1 ? (
                        <div className={`phx-notif-thread-msgs${!read ? ' is-indented' : ''}`}>
                          {(isExpanded ? n.messages : n.messages.slice(-4)).map((m, idx) => (
                            <div key={`${n.id}-m-${idx}`} className="phx-notif-thread-line">
                              {m.sender ? <b>{m.sender}: </b> : null}
                              <span>{m.text}</span>
                            </div>
                          ))}
                        </div>
                      ) : bodyText ? (
                        <p className={`phx-notif-body${isExpanded ? ' is-expanded' : ''}${!read ? ' is-indented' : ''}`}>
                          {bodyText}
                        </p>
                      ) : null}

                      {(n.otp || isLongBody || (Array.isArray(n.messages) && n.messages.length > 4) || extraActions.length > 0) && (
                        <div className={`phx-notif-foot${!read ? ' is-indented' : ''}`}>
                          {n.otp && (
                            <button
                              type="button"
                              className="phx-b phx-btn-sm phx-notif-otp-btn"
                              onClick={() => copyText(n.otp, `Copied ${n.otp}`)}
                            >
                              <Icon name="copy" size={12} /> Copy {n.otp}
                            </button>
                          )}
                          {extraActions.map((act, aIdx) => {
                            const opKey = `${n.id}-${aIdx}`
                            const isBusy = busyActionKey === opKey
                            return (
                              <button
                                key={opKey}
                                type="button"
                                className="phx-b phx-btn-sm phx-notif-act-btn"
                                disabled={!online || Boolean(busyActionKey)}
                                onClick={() => handleInvokeAction(n, act, aIdx)}
                              >
                                {isBusy ? 'Sending…' : act.title}
                              </button>
                            )
                          })}
                          {(isLongBody || (Array.isArray(n.messages) && n.messages.length > 4)) && (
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
                        <div className="phx-reply-box">
                          <div className="phx-reply-chips" role="group" aria-label="Quick replies">
                            {QUICK_REPLIES.map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                className="phx-b phx-btn-sm phx-reply-chip"
                                onClick={() => setReplyDraft(preset)}
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                          <form className="phx-inline-reply" onSubmit={(e) => submitInlineReply(e, n)}>
                            <input
                              aria-label={`Reply to ${heading.title}`}
                              placeholder={`Reply on ${heading.app}`}
                              value={replyDraft}
                              onChange={(e) => setReplyDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  setReplyId('')
                                  setReplyDraft('')
                                }
                              }}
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
                        </div>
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

        {/* Right Sidebar */}
        <aside className="phx-notif-aside" aria-label="Notification options">
          <section className="phx-notif-aside-sec" aria-label="Options">
            <h2>Options</h2>
            <div className="phx-bcard phx-options-card">
              <div className="phx-opt-row">
                <span className="phx-opt-ico"><Icon name="bell" size={17} /></span>
                <div className="phx-opt-txt">
                  <b>Pop-ups</b>
                  <span>Show in-app toasts for new alerts</span>
                </div>
                <Switch
                  label="Pop-ups"
                  checked={uiPrefs.popups !== false}
                  onChange={(next) => updateUiPrefs({ popups: next })}
                />
              </div>

              <div className="phx-opt-row">
                <span className="phx-opt-ico"><Icon name="laptop" size={17} /></span>
                <div className="phx-opt-txt">
                  <b>PC notification panel</b>
                  <span>
                    {notifPrefs?.desktop_notifier_available
                      ? 'Mirror phone alerts to PC'
                      : 'Show browser alerts for phone'}
                  </span>
                </div>
                <Switch
                  label="PC notification panel"
                  checked={uiPrefs.nativeDesktopNotifs !== false}
                  onChange={async (next) => {
                    if (next && !notifPrefs?.desktop_notifier_available && typeof window !== 'undefined' && typeof window.Notification === 'function' && window.Notification.permission === 'default') {
                      try { await window.Notification.requestPermission() } catch {}
                    }
                    updateNotifPrefs({ desktop_notifications: next })
                  }}
                />
              </div>

              <div className="phx-opt-row">
                <span className="phx-opt-ico"><Icon name="volume" size={17} /></span>
                <div className="phx-opt-txt">
                  <b>PC chime for alerts</b>
                  <span>Play a brief sound on arrival</span>
                </div>
                <Switch
                  label="PC chime for alerts"
                  checked={soundPrefs?.enabled !== false}
                  onChange={(next) => updateSoundPrefs?.({ enabled: next })}
                />
              </div>

              <div className="phx-opt-row">
                <span className="phx-opt-ico"><Icon name="music" size={17} /></span>
                <div className="phx-opt-txt">
                  <b>Phone shade media</b>
                  <span>Show PC media controls in shade</span>
                </div>
                <Switch
                  label="Phone shade media"
                  checked={uiPrefs.phoneMediaPanel !== false}
                  onChange={(next) => updateNotifPrefs({ phone_media_panel: next })}
                />
              </div>

              <div className="phx-opt-row">
                <span className="phx-opt-ico"><Icon name="copy" size={17} /></span>
                <div className="phx-opt-txt">
                  <b>Auto copy OTP codes</b>
                  <span>Copies verification codes to PC</span>
                </div>
                <Switch
                  label="Auto copy OTP codes"
                  checked={uiPrefs.autoCopyOtp !== false}
                  onChange={(next) => updateUiPrefs({ autoCopyOtp: next })}
                />
              </div>

              <div className="phx-opt-row is-divided">
                <span className="phx-opt-ico"><Icon name="keyboard" size={17} /></span>
                <div className="phx-opt-txt">
                  <b>Paste latest code</b>
                  <span className="phx-mono-caption">Ctrl + Alt + V</span>
                </div>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  disabled={!latestOtp}
                  onClick={handleCopyLatestCode}
                >
                  {copiedCodeBtn ? 'Copied' : 'Copy code'}
                </button>
              </div>

              <div className="phx-opt-row is-divided">
                <span className="phx-opt-ico"><Icon name="battery_low" size={17} /></span>
                <div className="phx-opt-txt">
                  <b>Battery alerts</b>
                  <span>Show an alert below {batteryThreshold}%</span>
                </div>
                <Switch
                  label="Battery alerts"
                  checked={batteryEnabled}
                  onChange={toggleBatteryAlerts}
                />
              </div>
            </div>
          </section>

          <section className="phx-notif-aside-sec" aria-label="App rules">
            <h2>App rules</h2>
            <div className="phx-bcard phx-rules-card">
              {ruleApps.length === 0 ? (
                <p className="phx-mut">Apps appear here after they send notifications.</p>
              ) : (
                ruleApps.map((app) => {
                  const rule = ruleKeys.get(app) || 'show'
                  const label = rule === 'block' ? 'Blocked' : rule === 'silent' ? 'Muted' : 'Show'
                  const subText = rule === 'block' ? 'Hidden' : rule === 'silent' ? 'Muted' : 'Normal'
                  return (
                    <div className="phx-app-rule-item" key={app}>
                      <div className="phx-app-rule-left">
                        <span className="phx-notif-app-well is-lg">
                          <AppIconBadge app={app} pkg={appPkgMap.get(app) || ''} icons={appIcons} size={18} radius={5} />
                        </span>
                        <div className="phx-opt-txt">
                          <b>{app}</b>
                          <span>{subText}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`phx-b phx-btn-sm${rule !== 'show' ? ' is-on' : ''}`}
                        aria-label={`${app} rule: ${subText}`}
                        onClick={() => setRule(app, rule === 'show' ? 'silent' : 'show')}
                      >
                        {label}
                      </button>
                    </div>
                  )
                })
              )}
            </div>
          </section>
        </aside>
      </div>
    </div>
  )
}
