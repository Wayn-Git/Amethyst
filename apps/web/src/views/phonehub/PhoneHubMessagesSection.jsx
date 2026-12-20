import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { runNativePhoneCommand } from '../phoneHubClient.js'
import {
  classifyNotification,
  firstUrl,
  formatClockTime,
  isChatApp,
} from './phonehubUtils.js'

const HIDDEN_KEY = 'amethyst.phonehub.threads.hidden.v1'

function loadHidden() {
  try {
    const raw = JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]')
    return Array.isArray(raw) ? raw.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

function persistHidden(list) {
  try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(list.slice(-160))) } catch {}
}

function formatThreadTime(ts) {
  if (!ts) return ''
  return formatClockTime(ts, '')
}

function syncLabel(ts) {
  if (!ts) return 'Not synced yet'
  const sec = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (sec < 45) return 'Synced just now'
  const mins = Math.max(1, Math.round(sec / 60))
  if (mins < 60) return `Synced ${mins} min ago`
  return `Synced ${Math.round(mins / 60)} h ago`
}

function threadNotifIds(thread) {
  if (!thread || !Array.isArray(thread.notifications)) return []
  return thread.notifications.map((n) => n.id).filter(Boolean)
}

function appLaunchable(n, nativeId, online) {
  return Boolean(n?.package && nativeId && online)
}

function NotificationBubble({ n, nativeId, online, onLaunchApp, onCopyLink }) {
  const kind = classifyNotification(n)
  const url = firstUrl(n?.body)
  const stamp = formatClockTime(n?.postTime)
  const label = kind === 'reel' ? 'Reel' : kind === 'photo' ? 'Photo' : kind === 'story' ? 'Story reply' : 'Link'
  const icon = kind === 'reel' ? 'film' : kind === 'photo' ? 'image' : kind === 'story' ? 'message-circle' : 'link'
  const launch = appLaunchable(n, nativeId, online)

  if (kind === 'text') {
    return (
      <div className="phx-bubble-wrap">
        <div className="phx-bubble">
          <div>{n.body || n.title}</div>
        </div>
        <span className="phx-bubble-time">{stamp}</span>
      </div>
    )
  }

  return (
    <div className="phx-bubble-wrap">
      <div className="phx-media-card">
        <div className="phx-media-head">
          <Icon name={icon} size={15} />
          <span>{label}</span>
        </div>
        {kind === 'reel' && (
          <div className="phx-media-thumb" aria-hidden="true">
            <Icon name="play" size={24} />
          </div>
        )}
        <div className="phx-media-body">{n.body || n.title}</div>
        <div className="phx-media-actions">
          {kind === 'link' && url && (
            <>
              <button type="button" className="phx-b" onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}>
                Open link
              </button>
              <button type="button" className="phx-lnk" onClick={() => onCopyLink?.(url)}>Copy link</button>
            </>
          )}
          {kind !== 'link' && launch && (
            <button type="button" className="phx-b" onClick={() => onLaunchApp?.(n)}>
              Open on phone
            </button>
          )}
          {kind !== 'link' && !launch && (
            <span className="phx-subtle">Open this in {n.app || 'the app'} on your phone</span>
          )}
        </div>
      </div>
      <span className="phx-bubble-time">{stamp}</span>
    </div>
  )
}

export default function PhoneHubMessagesSection() {
  const ctx = usePhoneHub()
  const {
    activeDevice, online, ruleNotifications, phonePerms, askPermission,
    replyNotification, dismissNotification, setNotice, setError, smsPrefill, clearSmsPrefill,
    navigate, refreshAll, readNotifSet, archivedThreadSet, readThreadSet,
    setThreadsArchived, setThreadsRead, markNotificationsRead,
    copyText, loading: pageLoading,
  } = ctx
  const nativeId = activeDevice?.nativeDevice?.id
  const canPhone = Boolean(nativeId && activeDevice?.nativeDevice?.permissions?.phone)

  const [threads, setThreads] = useState([])
  const [contacts, setContacts] = useState([])
  const contactsLoadedRef = useRef(false)
  const [loadingThreads, setLoadingThreads] = useState(false)
  const [threadError, setThreadError] = useState('')
  const [lastSyncedAt, setLastSyncedAt] = useState(0)
  const [tab, setTab] = useState('inbox')
  const [channel, setChannel] = useState('all')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [messages, setMessages] = useState([])
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [messageError, setMessageError] = useState('')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [composing, setComposing] = useState(false)
  const [composeAddress, setComposeAddress] = useState('')
  const [composeBody, setComposeBody] = useState('')
  const [hidden, setHidden] = useState(loadHidden)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState([])
  const [syncing, setSyncing] = useState(false)
  const [tick, setTick] = useState(0)
  const endRef = useRef(null)
  const manualSelectRef = useRef(false)

  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), 30000)
    return () => window.clearInterval(timer)
  }, [])

  const hideThread = useCallback((id) => {
    setHidden((prev) => {
      if (prev.includes(id)) return prev
      const next = [...prev, id]
      persistHidden(next)
      return next
    })
  }, [])

  const loadThreads = useCallback(async ({ silent = false } = {}) => {
    if (!canPhone || !online || !nativeId) {
      setThreads([])
      setLoadingThreads(false)
      if (canPhone && !online) setThreadError('Phone is offline')
      else if (canPhone) setThreadError('')
      return
    }
    if (!silent) setLoadingThreads(true)
    setThreadError('')
    try {
      const res = await runNativePhoneCommand(nativeId, 'sms.threads', { limit: 50 }, 9000)
      const items = Array.isArray(res?.items) ? res.items : []
      setThreads(
        items.map((row) => ({
          id: `sms:${row.threadId}`,
          threadId: row.threadId,
          channel: 'SMS',
          sender: row.address || 'Unknown',
          address: row.address || '',
          snippet: row.body || '',
          date: Number(row.date || 0),
          unreadFromPhone: Boolean(row.unread),
          notifications: [],
        }))
      )
      setLastSyncedAt(Date.now())
    } catch (err) {
      setThreadError(err?.message || 'Could not load SMS threads')
    } finally {
      setLoadingThreads(false)
    }
  }, [canPhone, nativeId, online])

  useEffect(() => {
    Promise.resolve().then(() => loadThreads())
  }, [loadThreads])

  useEffect(() => {
    if (!canPhone || !online || !nativeId || !phonePerms?.contacts || contactsLoadedRef.current) return undefined
    let active = true
    runNativePhoneCommand(nativeId, 'contacts.list', { limit: 200 }, 7000)
      .then((res) => {
        if (!active) return
        if (Array.isArray(res?.items)) {
          contactsLoadedRef.current = true
          setContacts(res.items)
        }
      })
      .catch(() => {})
    return () => { active = false }
  }, [canPhone, online, nativeId, phonePerms?.contacts])

  const contactNameFor = useCallback((address) => {
    const digits = String(address || '').replace(/\D/g, '')
    if (digits.length < 7) return ''
    const tail = digits.slice(-10)
    const match = contacts.find((c) => String(c.number || '').replace(/\D/g, '').slice(-10) === tail)
    return match?.name || ''
  }, [contacts])

  const displayName = useCallback((thread) => {
    if (!thread) return ''
    if (thread.threadId) return contactNameFor(thread.address) || thread.sender
    return thread.sender
  }, [contactNameFor])

  useEffect(() => {
    if (!smsPrefill) return
    Promise.resolve().then(() => {
      manualSelectRef.current = true
      setTab('inbox')
      setComposing(true)
      setComposeAddress(smsPrefill)
      setComposeBody('')
      clearSmsPrefill?.()
    })
  }, [smsPrefill, clearSmsPrefill])

  const notifThreads = useMemo(() => {
    const map = new Map()
    const smsThreadsAvailable = Boolean(canPhone && phonePerms?.sms)
    for (const n of ruleNotifications) {
      const app = n.app || 'Messages'
      if (!isChatApp(app, n.package)) continue
      const smsNotification = /^(sms|messages|messaging)$/i.test(app) || /(messaging|mms|sms)/i.test(n.package || '')
      if (smsNotification && smsThreadsAvailable) continue
      const sender = String(n.title || app).trim() || app
      const key = `notif:${app.toLowerCase()}:${sender.toLowerCase().replace(/\s+/g, '-')}`
      if (!map.has(key)) {
        map.set(key, {
          id: key,
          threadId: '',
          channel: app,
          sender,
          address: '',
          snippet: '',
          date: 0,
          unreadFromPhone: false,
          notifications: [],
        })
      }
      map.get(key).notifications.push(n)
    }
    return Array.from(map.values()).map((thread) => {
      const list = [...thread.notifications].sort((a, b) => Number(a.postTime || 0) - Number(b.postTime || 0))
      const latest = list[list.length - 1]
      const unreadFromNotifs = list.some((n) => !readNotifSet.has(n.id))
      return {
        ...thread,
        notifications: list,
        snippet: latest?.body || latest?.title || '',
        date: Number(latest?.postTime || 0),
        unreadFromNotifs,
      }
    })
  }, [ruleNotifications, readNotifSet, canPhone, phonePerms?.sms])

  const allThreads = useMemo(() => {
    const hiddenSet = new Set(hidden)
    const archivedSet = archivedThreadSet
    return [...threads, ...notifThreads]
      .filter((t) => !hiddenSet.has(t.id))
      .map((t) => {
        const archived = archivedSet.has(t.id)
        const read = readThreadSet.has(t.id)
        const hasUnreadNotif = Boolean(t.unreadFromNotifs) && !read
        const unread = archived ? false : (t.threadId ? (t.unreadFromPhone && !read) : hasUnreadNotif)
        return { ...t, archived, read, unread }
      })
      .sort((a, b) => (b.date || 0) - (a.date || 0))
  }, [threads, notifThreads, hidden, archivedThreadSet, readThreadSet])

  const inbox = useMemo(() => allThreads.filter((t) => !t.archived), [allThreads])
  const archivedList = useMemo(() => allThreads.filter((t) => t.archived), [allThreads])
  const base = tab === 'inbox' ? inbox : archivedList

  const channelCounts = useMemo(() => {
    const map = new Map()
    for (const t of base) map.set(t.channel, (map.get(t.channel) || 0) + 1)
    return Array.from(map.entries()).sort((a, b) => {
      if (a[0] === 'SMS') return -1
      if (b[0] === 'SMS') return 1
      return b[1] - a[1] || a[0].localeCompare(b[0])
    })
  }, [base])

  useEffect(() => {
    if (channel !== 'all' && !channelCounts.some(([name]) => name === channel)) setChannel('all')
  }, [channel, channelCounts])

  const visibleList = useMemo(() => {
    const q = search.trim().toLowerCase()
    return base.filter((t) => {
      if (channel !== 'all' && t.channel !== channel) return false
      if (!q) return true
      const haystack = `${t.sender} ${contactNameFor(t.address)} ${t.address} ${t.channel} ${t.snippet} ${t.notifications.map((n) => `${n.title} ${n.body}`).join(' ')}`
      return haystack.toLowerCase().includes(q)
    })
  }, [base, channel, search, contactNameFor])

  useEffect(() => {
    setSelectedIds([])
    setSelectMode(false)
  }, [tab, channel])

  useEffect(() => {
    if (composing) return
    if (visibleList.length === 0) {
      if (selectedId) setSelectedId('')
      return
    }
    const current = visibleList.find((t) => t.id === selectedId)
    if (!current) {
      manualSelectRef.current = false
      setSelectedId(visibleList[0].id)
    }
  }, [composing, visibleList, selectedId])

  const selectedThread = useMemo(
    () => visibleList.find((t) => t.id === selectedId) || null,
    [visibleList, selectedId],
  )

  useEffect(() => {
    if (!selectedThread || !selectedThread.threadId || !nativeId || !online) {
      Promise.resolve().then(() => {
        setMessages([])
        setMessageError('')
        setLoadingMessages(false)
      })
      return undefined
    }
    let active = true
    Promise.resolve().then(() => {
      if (!active) return
      setLoadingMessages(true)
      setMessageError('')
    })
    runNativePhoneCommand(nativeId, 'sms.messages', { thread_id: selectedThread.threadId, limit: 60 }, 9000)
      .then((res) => {
        if (!active) return
        const rows = Array.isArray(res?.items) ? [...res.items].reverse() : []
        setMessages(rows)
      })
      .catch((err) => {
        if (!active) return
        setMessages([])
        setMessageError(err?.message || 'Could not load messages')
      })
      .finally(() => { if (active) setLoadingMessages(false) })
    return () => { active = false }
  }, [selectedThread, nativeId, online])

  useEffect(() => {
    if (endRef.current) endRef.current.scrollIntoView({ block: 'end' })
  }, [messages, selectedThread?.id, composing])

  const replyTarget = useMemo(() => {
    if (!selectedThread || selectedThread.threadId) return null
    return [...selectedThread.notifications].reverse().find((n) => n.canReply && n.key) || null
  }, [selectedThread])

  const composerEnabled = selectedThread
    ? selectedThread.threadId
      ? Boolean(canPhone && online && selectedThread.address && nativeId)
      : Boolean(replyTarget && nativeId && online)
    : false
  const composerHint = !selectedThread
    ? ''
    : !online
      ? 'Phone is offline. Reconnect from Home to reply.'
      : selectedThread.threadId
        ? !canPhone
          ? 'Phone access is required to send SMS.'
          : ''
        : !replyTarget
          ? `This ${selectedThread.channel} notification does not support replies here. Open the app on your phone to respond.`
          : ''

  const handleSendReply = async (e) => {
    e.preventDefault()
    const clean = draft.trim()
    if (!clean || !selectedThread || sending) return
    if (!composerEnabled) return
    setSending(true)
    try {
      if (selectedThread.threadId) {
        await runNativePhoneCommand(nativeId, 'sms.send', { address: selectedThread.address, text: clean })
        setMessages((prev) => [...prev, { id: `local-${Date.now()}`, body: clean, direction: 'out', date: Date.now() }])
        setDraft('')
        setNotice(`Sent SMS to ${displayName(selectedThread)}`)
        setThreadsRead([selectedThread.id], true)
        loadThreads({ silent: true })
      } else if (replyTarget) {
        const ok = await replyNotification(replyTarget, clean)
        if (ok !== false) {
          setDraft('')
          setThreadsRead([selectedThread.id], true, [replyTarget.id])
          setNotice(`Replied to ${displayName(selectedThread)} on ${selectedThread.channel}`)
        }
      }
    } catch (err) {
      setError(err?.message || 'Could not send reply')
    } finally {
      setSending(false)
    }
  }

  const handleComposeSend = async (e) => {
    e.preventDefault()
    const address = composeAddress.trim()
    const body = composeBody.trim()
    if (!address || !body || sending) return
    if (!nativeId || !canPhone || !online) {
      setError('Connect the Amethyst Android phone with SMS access to send a message.')
      return
    }
    setSending(true)
    try {
      await runNativePhoneCommand(nativeId, 'sms.send', { address, text: body })
      setNotice(`Sent SMS to ${address}`)
      setComposeBody('')
      setComposeAddress('')
      setComposing(false)
      manualSelectRef.current = false
      await loadThreads({ silent: true })
    } catch (err) {
      setError(err?.message || 'Failed to send SMS')
    } finally {
      setSending(false)
    }
  }

  const handleCall = async () => {
    const number = selectedThread?.address
    if (!number || !nativeId || !online) return
    try {
      await runNativePhoneCommand(nativeId, 'calls.dial', { number })
      setNotice(`Calling ${displayName(selectedThread)}…`)
    } catch (err) {
      setError(err?.message || 'Could not place call')
    }
  }

  const restoreOrArchive = (items, archivedNext) => {
    if (!items.length) return
    const ids = items.map((t) => t.id)
    setThreadsArchived(ids, archivedNext)
    setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)))
    if (selectedThread && ids.includes(selectedThread.id)) setSelectedId('')
    setNotice(`${archivedNext ? 'Archived' : 'Restored'} ${ids.length} conversation${ids.length === 1 ? '' : 's'}`)
  }

  const deleteItems = (items) => {
    if (!items.length) return
    for (const t of items) {
      hideThread(t.id)
      for (const n of t.notifications || []) dismissNotification(n)
    }
    const ids = items.map((t) => t.id)
    setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)))
    if (selectedThread && ids.includes(selectedThread.id)) setSelectedId('')
    setNotice(`Removed ${items.length} conversation${items.length === 1 ? '' : 's'} from Phone Hub`)
  }

  const markReadItems = (items, read = true) => {
    if (!items.length) return
    const ids = items.map((t) => t.id)
    const notifIds = items.flatMap(threadNotifIds)
    setThreadsRead(ids, read, read ? notifIds : [])
    if (!read) markNotificationsRead(notifIds, false)
    setNotice(`${read ? 'Marked' : 'Unread'} ${ids.length} conversation${ids.length === 1 ? '' : 's'}`)
  }

  const handleSync = async () => {
    if (syncing) return
    setSyncing(true)
    try {
      await loadThreads({ silent: true })
      await refreshAll?.()
      setLastSyncedAt(Date.now())
      setNotice('Conversations refreshed')
    } finally {
      setSyncing(false)
    }
  }

  const launchApp = async (n) => {
    if (!nativeId || !n?.package) return
    try {
      await runNativePhoneCommand(nativeId, 'apps.launch', { package: n.package }, 8000)
      setNotice(`Opened ${n.app || 'app'} on phone`)
    } catch (err) {
      setError(err?.message || 'Could not open app on phone')
    }
  }

  const toggleSelected = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const selectedItems = visibleList.filter((t) => selectedSet.has(t.id))
  const allVisibleSelected = visibleList.length > 0 && visibleList.every((t) => selectedSet.has(t.id))
  const unreadInbox = inbox.filter((t) => t.unread).length

  if (!activeDevice) {
    return (
      <EmptyState
        icon="messages"
        title="No phone connected"
        text="Connect a paired Amethyst Android phone with Messages access to read and send SMS, and to see chat notifications in one place."
        actionLabel="Connect a phone"
        onAction={() => navigate('pair')}
      />
    )
  }

  const permMissing = Boolean(phonePerms && !phonePerms.sms)
  const noThreads = visibleList.length === 0

  return (
    <div className="phx-view" style={{ flex: 1, minHeight: 0 }}>
      {!online && (
        <div className="phx-select-bar" style={{ marginBottom: 10 }}>
          <span>Phone is offline. History stays available while you wait to reconnect.</span>
          <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('home')}>
            Reconnect
          </button>
        </div>
      )}
      {permMissing && (
        <div className="phx-select-bar" style={{ marginBottom: 10 }}>
          <span>SMS permission is off on your phone.</span>
          <button
            type="button"
            className="phx-b phx-btn-sm"
            disabled={!online}
            onClick={() => askPermission('sms', 'Allow SMS permission to read and send threads.')}
          >
            Grant SMS access
          </button>
        </div>
      )}

      <div className="phx-split phx-lay--split" style={{ flex: 1, minHeight: 0 }}>
        <aside className="phx-col phx-list-col" aria-label="Conversations">
          <div className="phx-list-head">
            <div className="phx-tabs" role="tablist" aria-label="Conversation folders" style={{ marginBottom: 8 }}>
              <button type="button" role="tab" aria-selected={tab === 'inbox'} className={tab === 'inbox' ? 'is-sel' : ''} onClick={() => setTab('inbox')}>
                Inbox
                <span className="phx-count">{inbox.length}</span>
              </button>
              <button type="button" role="tab" aria-selected={tab === 'archived'} className={tab === 'archived' ? 'is-sel' : ''} onClick={() => setTab('archived')}>
                Archived
                <span className="phx-count">{archivedList.length}</span>
              </button>
            </div>

            {base.length > 0 && (
              <div className="phx-chip-row" role="group" aria-label="Filter by channel" style={{ marginBottom: 8 }}>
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
                    {name} <span className="phx-cnt">{count}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="phx-toolbar" style={{ marginBottom: 6 }}>
              {selectMode ? (
                <button type="button" className="phx-b phx-btn-sm" onClick={() => { setSelectMode(false); setSelectedIds([]) }}>
                  <Icon name="x" size={14} /> Cancel
                </button>
              ) : (
                <button
                  type="button"
                  className="phx-p phx-btn-sm"
                  onClick={() => {
                    manualSelectRef.current = true
                    setComposing(true)
                    setComposeAddress('')
                    setComposeBody('')
                    setDraft('')
                  }}
                >
                  <Icon name="message-square-text" size={14} /> New SMS
                </button>
              )}
              <button type="button" className="phx-b phx-btn-sm" disabled={syncing || pageLoading} onClick={handleSync}>
                <Icon name={syncing ? 'loader' : 'refresh'} size={14} /> {syncing ? 'Syncing…' : 'Sync'}
              </button>
              {!selectMode && (
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  disabled={visibleList.length === 0}
                  onClick={() => setSelectMode(true)}
                >
                  <Icon name="check" size={14} /> Select
                </button>
              )}
            </div>

            {selectMode ? (
              <div className="phx-select-bar" role="status" style={{ marginBottom: 8 }}>
                <b>{selectedItems.length === 0 ? 'Select conversations' : `${selectedItems.length} selected`}</b>
                <div className="phx-row-actions">
                  <button
                    type="button"
                    className="phx-b phx-btn-sm"
                    onClick={() => setSelectedIds(allVisibleSelected ? [] : visibleList.map((t) => t.id))}
                  >
                    {allVisibleSelected ? 'Clear' : 'Select all'}
                  </button>
                  <button type="button" className="phx-b phx-btn-sm" disabled={!selectedItems.length} onClick={() => markReadItems(selectedItems, true)}>
                    Mark read
                  </button>
                  <button type="button" className="phx-b phx-btn-sm" disabled={!selectedItems.length} onClick={() => restoreOrArchive(selectedItems, tab === 'inbox')}>
                    {tab === 'inbox' ? 'Archive' : 'Restore'}
                  </button>
                  <button type="button" className="phx-b phx-btn-sm" disabled={!selectedItems.length} onClick={() => deleteItems(selectedItems)}>
                    Delete
                  </button>
                </div>
              </div>
            ) : (
              <div className="phx-toolbar is-between" style={{ marginBottom: 6 }}>
                <span className="phx-sync-label" style={{ margin: 0 }} key={`${lastSyncedAt}-${tick}`}>{syncLabel(lastSyncedAt)}</span>
                <button
                  type="button"
                  className="phx-lnk"
                  disabled={tab !== 'inbox' || (unreadInbox === 0 && !loadingThreads)}
                  onClick={() => {
                    markReadItems(inbox, true)
                    ctx.setNotice?.('Marked all conversations as read')
                  }}
                >
                  Mark all read
                </button>
              </div>
            )}

            <div className="phx-search-wrap">
              <Icon name="search" size={16} />
              <input
                className="phx-srch"
                aria-label="Search messages"
                placeholder="Search messages"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button type="button" className="phx-ib is-sm phx-search-clear" aria-label="Clear search" onClick={() => setSearch('')}>
                  <Icon name="x" size={14} />
                </button>
              )}
            </div>
          </div>

          <div className="phx-list-scroll">
            {noThreads ? (
              <div className="phx-well is-plain" style={{ marginTop: 2 }}>
                <EmptyState
                  compact
                  icon={tab === 'archived' ? 'archive' : 'messages'}
                  title={search || channel !== 'all' ? 'No matches' : loadingThreads ? 'Loading conversations…' : tab === 'archived' ? 'Nothing archived' : 'No conversations'}
                  text={
                    search || channel !== 'all'
                      ? 'Try a different search or channel.'
                      : loadingThreads
                        ? undefined
                        : threadError
                          ? threadError
                          : tab === 'archived'
                            ? 'Conversations you archive stay here.'
                            : canPhone && online
                              ? 'SMS threads and chat notifications appear here.'
                              : permMissing
                                ? 'Allow SMS access on your phone to load SMS threads.'
                                : 'Connect your phone to load conversations.'
                  }
                >
                  {threadError && canPhone && online && !loadingThreads && (
                    <button type="button" className="phx-b phx-btn-sm" onClick={() => loadThreads()}>Try again</button>
                  )}
                </EmptyState>
              </div>
            ) : (
              visibleList.map((t) => {
                const active = selectedId === t.id && !composing
                const selected = selectedSet.has(t.id)
                return (
                  <div
                    key={t.id}
                    className={`phx-row-btn${active ? ' is-selected is-active-thread' : ''}`}
                    style={{ cursor: 'default' }}
                  >
                    {selectMode && (
                      <button
                        type="button"
                        className={`phx-check${selected ? ' is-checked' : ''}`}
                        role="checkbox"
                        aria-checked={selected}
                        aria-label={`Select conversation with ${displayName(t)}`}
                        onClick={() => toggleSelected(t.id)}
                      >
                        <Icon name="check" size={14} strokeWidth={2.2} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="phx-thread-hit"
                      onClick={() => {
                        if (selectMode) {
                          toggleSelected(t.id)
                          return
                        }
                        manualSelectRef.current = true
                        setComposing(false)
                        setSelectedId(t.id)
                        setDraft('')
                      }}
                    >
                      <span className="phx-avatar-wrap">
                        <span className="phx-ava" aria-hidden="true">{(displayName(t) || '?')[0].toUpperCase()}</span>
                      </span>
                      <span className="phx-t" style={{ minWidth: 0 }}>
                        <span className="phx-thread-top">
                          <b>{displayName(t)}</b>
                          {t.channel !== 'SMS' && <span className="phx-chip-tag">{t.channel}</span>}
                          {t.unread && <i className="phx-ud" aria-label="Unread" />}
                          <span className="phx-tm">{formatThreadTime(t.date)}</span>
                        </span>
                        <span className="phx-mut">{t.snippet || 'No messages yet'}</span>
                      </span>
                    </button>
                  </div>
                )
              })
            )}
          </div>
        </aside>

        <section className="phx-col phx-detail-col" aria-label="Conversation">
          {composing ? (
            <form className="phx-col" onSubmit={handleComposeSend} style={{ gap: 10 }}>
              <div className="phx-th" style={{ marginBottom: 0 }}>
                <span className="phx-ava is-lg" aria-hidden="true">S</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b>New SMS message</b>
                  <span className="phx-mut">Send from {activeDevice.name}</span>
                </div>
                <button type="button" className="phx-b phx-btn-sm" onClick={() => setComposing(false)}>
                  Cancel
                </button>
              </div>
              <div className="phx-well is-outline is-plain">
                <div className="phx-field">
                  <label htmlFor="phx-sms-to">To</label>
                  <input
                    id="phx-sms-to"
                    className="phx-inp"
                    aria-label="Phone number or address"
                    placeholder="Phone number"
                    value={composeAddress}
                    onChange={(e) => setComposeAddress(e.target.value)}
                    inputMode="tel"
                  />
                </div>
                <div className="phx-field" style={{ marginBottom: 4 }}>
                  <label htmlFor="phx-sms-body">Message</label>
                  <textarea
                    id="phx-sms-body"
                    className="phx-inp"
                    aria-label="Message text"
                    placeholder="Write a message"
                    value={composeBody}
                    onChange={(e) => setComposeBody(e.target.value)}
                    maxLength={2000}
                  />
                </div>
                <div className="phx-actions-row" style={{ marginTop: 4, justifyContent: 'space-between' }}>
                  <span className="phx-hint" style={{ margin: 0 }}>
                    {online ? (canPhone ? 'Sends through your phone SIM.' : 'Phone access is off.') : 'Phone is offline.'}
                  </span>
                  <button
                    type="submit"
                    className="phx-p"
                    disabled={sending || !composeAddress.trim() || !composeBody.trim() || !canPhone || !online}
                  >
                    <Icon name="send" size={14} /> {sending ? 'Sending…' : 'Send SMS'}
                  </button>
                </div>
              </div>
            </form>
          ) : !selectedThread ? (
            <EmptyState
              compact
              icon="messages"
              title="Select a conversation"
              text="Pick a thread on the left or start a new SMS."
            />
          ) : (
            <>
              <div className="phx-th">
                <span className="phx-ava is-lg" aria-hidden="true">{(displayName(selectedThread) || '?')[0].toUpperCase()}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b>{displayName(selectedThread)}</b>
                  <span className="phx-mut">
                    {selectedThread.channel}{selectedThread.address ? `, ${selectedThread.address}` : ''}
                  </span>
                </div>
                <div className="phx-th-acts">
                  <button
                    type="button"
                    className="phx-icon-btn"
                    aria-label="Call"
                    title={selectedThread.address ? `Call ${displayName(selectedThread)}` : 'No phone number in this notification'}
                    disabled={!selectedThread.address || !nativeId || !online}
                    onClick={handleCall}
                  >
                    <Icon name="calls" size={16} />
                  </button>
                  <button
                    type="button"
                    className="phx-icon-btn"
                    aria-label={selectedThread.archived ? 'Restore conversation' : 'Archive conversation'}
                    title={selectedThread.archived ? 'Restore to inbox' : 'Archive'}
                    onClick={() => restoreOrArchive([selectedThread], !selectedThread.archived)}
                  >
                    <Icon name={selectedThread.archived ? 'restore' : 'archive'} size={16} />
                  </button>
                  <button
                    type="button"
                    className="phx-icon-btn is-danger"
                    aria-label="Delete conversation"
                    title="Remove from Phone Hub"
                    onClick={() => deleteItems([selectedThread])}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              </div>

              <div className="phx-bubbles" aria-label="Messages">
                {selectedThread.threadId ? (
                  loadingMessages ? (
                    <p className="phx-mut" style={{ padding: '6px 2px' }}>Loading messages…</p>
                  ) : messageError ? (
                    <div className="phx-well is-plain">
                      <p className="phx-mut" style={{ marginBottom: 6 }}>{messageError}</p>
                      <button type="button" className="phx-b phx-btn-sm" onClick={() => loadThreads({ silent: true })}>Try again</button>
                    </div>
                  ) : messages.length === 0 ? (
                    <p className="phx-mut" style={{ padding: '6px 2px' }}>No messages in this thread yet.</p>
                  ) : (
                    messages.map((m) => (
                      <div
                        key={m.id || `${m.date}-${m.body}`}
                        className={`phx-bubble-wrap${m.direction === 'out' ? ' is-out' : ''}`}
                      >
                        <div className="phx-bubble">
                          <div>{m.body}</div>
                        </div>
                        <span className="phx-bubble-time">{formatClockTime(m.date)}</span>
                      </div>
                    ))
                  )
                ) : (
                  selectedThread.notifications.map((n) => (
                    <NotificationBubble
                      key={n.id}
                      n={n}
                      nativeId={nativeId}
                      online={online}
                      onLaunchApp={launchApp}
                      onCopyLink={(url) => copyText(url, 'Copied link')}
                    />
                  ))
                )}
                <span ref={endRef} />
              </div>

              <form className="phx-cmp" onSubmit={handleSendReply}>
                <input
                  aria-label={`Send a message to ${displayName(selectedThread)}`}
                  placeholder={
                    composerEnabled
                      ? selectedThread.threadId
                        ? `Message ${displayName(selectedThread)}`
                        : `Reply on ${selectedThread.channel}`
                      : composerHint || 'Replies unavailable'
                  }
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  maxLength={2000}
                  disabled={!composerEnabled || sending}
                />
                <button
                  type="submit"
                  className="phx-snd"
                  aria-label="Send"
                  title="Send"
                  disabled={!composerEnabled || sending || !draft.trim()}
                >
                  <Icon name="send" size={16} />
                </button>
              </form>
              {composerHint && <p className="phx-hint" style={{ margin: '6px 2px 0' }}>{composerHint}</p>}
            </>
          )}
        </section>
      </div>
    </div>
  )
}
