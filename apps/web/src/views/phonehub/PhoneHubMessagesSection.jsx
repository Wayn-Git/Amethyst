import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { AppIconBadge, usePhoneAppIcons } from './AppIconBadge.jsx'
import { extractOtpCode, getCachedPhoneCommand, invalidatePhoneCache, runNativePhoneCommand } from '../phoneHubClient.js'
import {
  classifyNotification,
  firstUrl,
  formatClockTime,
  formatDateLabel,
  isChatApp,
} from './phonehubUtils.js'

const HIDDEN_KEY = 'amethyst.phonehub.threads.hidden.v1'
const THREADS_CACHE_KEY = 'amethyst.phonehub.sms.threads.v1'
const MSGS_CACHE_KEY = 'amethyst.phonehub.sms.msgs.v1'
const NOTIF_MSGS_CACHE_KEY = 'amethyst.phonehub.notif.msgs.v1'

function notifThreadKey(n) {
  const app = n?.app || 'Messages'
  const sender = String(n?.conversationTitle || n?.title || app).trim() || app
  return `notif:${app.toLowerCase()}:${sender.toLowerCase().replace(/\s+/g, '-')}`
}

function unfoldNotifHistoryItems(n) {
  const postTime = Number(n?.postTime || Date.now())
  const baseTitle = String(n?.conversationTitle || n?.title || n?.app || 'Messages').trim()
  if (Array.isArray(n?.messages) && n.messages.length > 0) {
    return n.messages
      .filter((m) => m && (m.text || m.sender))
      .map((m, idx) => {
        const ts = Number(m.time || postTime || 0)
        const senderLabel = String(m.sender || baseTitle).trim()
        const bodyText = String(m.text || '').trim()
        const text = senderLabel && senderLabel.toLowerCase() !== baseTitle.toLowerCase()
          ? `${senderLabel}: ${bodyText}`
          : bodyText
        const bucket = Math.floor(ts / 1000)
        return {
          ...n,
          id: `${n.id || 'n'}:m:${bucket}:${idx}:${senderLabel}:${bodyText.slice(0, 24)}`,
          parentNotifId: n.id || '',
          dedupeKey: `${n.app || ''}:${baseTitle}:${senderLabel}:${bodyText}:${bucket}`,
          body: text,
          bigText: '',
          messages: undefined,
          postTime: ts,
        }
      })
  }
  const text = String(n?.bigText || n?.body || n?.title || '').trim()
  if (!text) return []
  const bucket = Math.floor(postTime / 1000)
  return [{
    ...n,
    dedupeKey: `${n.app || ''}:${baseTitle}:${text.slice(0, 48)}:${bucket}`,
    body: text,
    postTime,
  }]
}

function loadCachedNotifHistory(nativeId) {
  if (!nativeId) return {}
  try {
    const raw = JSON.parse(localStorage.getItem(NOTIF_MSGS_CACHE_KEY) || '{}')
    const entry = raw?.[nativeId]
    return entry && typeof entry === 'object' ? entry : {}
  } catch {
    return {}
  }
}

function saveCachedNotifHistory(nativeId, mapObj) {
  if (!nativeId || !mapObj || typeof mapObj !== 'object') return
  try {
    const raw = JSON.parse(localStorage.getItem(NOTIF_MSGS_CACHE_KEY) || '{}')
    const trimmed = {}
    const entries = Object.entries(mapObj)
      .sort((a, b) => {
        const aLast = a[1]?.[a[1].length - 1]?.postTime || 0
        const bLast = b[1]?.[b[1].length - 1]?.postTime || 0
        return bLast - aLast
      })
      .slice(0, 60)
    for (const [k, v] of entries) {
      if (Array.isArray(v)) trimmed[k] = v.slice(-100)
    }
    raw[nativeId] = trimmed
    localStorage.setItem(NOTIF_MSGS_CACHE_KEY, JSON.stringify(raw))
  } catch {}
}

function loadCachedThreads(nativeId) {
  if (!nativeId) return []
  try {
    const raw = JSON.parse(localStorage.getItem(THREADS_CACHE_KEY) || '{}')
    return Array.isArray(raw?.[nativeId]) ? raw[nativeId] : []
  } catch {
    return []
  }
}

function saveCachedThreads(nativeId, items) {
  if (!nativeId || !Array.isArray(items)) return
  try {
    const raw = JSON.parse(localStorage.getItem(THREADS_CACHE_KEY) || '{}')
    raw[nativeId] = items.slice(0, 200)
    localStorage.setItem(THREADS_CACHE_KEY, JSON.stringify(raw))
  } catch {}
}

function loadCachedMsgs(nativeId, threadId) {
  if (!nativeId || !threadId) return []
  try {
    const raw = JSON.parse(localStorage.getItem(MSGS_CACHE_KEY) || '{}')
    return Array.isArray(raw?.[`${nativeId}:${threadId}`]) ? raw[`${nativeId}:${threadId}`] : []
  } catch {
    return []
  }
}

function saveCachedMsgs(nativeId, threadId, items) {
  if (!nativeId || !threadId || !Array.isArray(items)) return
  try {
    const raw = JSON.parse(localStorage.getItem(MSGS_CACHE_KEY) || '{}')
    const keys = Object.keys(raw)
    if (keys.length > 40) delete raw[keys[0]]
    raw[`${nativeId}:${threadId}`] = items.slice(-300)
    localStorage.setItem(MSGS_CACHE_KEY, JSON.stringify(raw))
  } catch {}
}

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
  return Array.from(new Set(thread.notifications.flatMap((n) => [n.id, n.parentNotifId]).filter(Boolean)))
}

function appLaunchable(n, nativeId, online) {
  return Boolean(n?.package && nativeId && online)
}

function renderMessageTextWithLinks(text) {
  const str = String(text || '')
  const regex = /(https?:\/\/[^\s]+)/gi
  const parts = str.split(regex)
  if (parts.length <= 1) return str
  return parts.map((part, idx) => {
    if (/^https?:\/\/[^\s]+$/i.test(part)) {
      return (
        <a key={idx} href={part} target="_blank" rel="noopener noreferrer" className="phx-msg-inline-link">
          {part}
        </a>
      )
    }
    return part
  })
}

function NotificationBubble({ n, nativeId, online, onLaunchApp, onCopyLink }) {
  const kind = classifyNotification(n)
  const url = firstUrl(n?.body)
  const stamp = formatClockTime(n?.postTime)
  const label = kind === 'reel' ? 'Reel' : kind === 'photo' ? 'Photo' : kind === 'story' ? 'Story reply' : 'Link'
  const icon = kind === 'reel' ? 'film' : kind === 'photo' ? 'image' : kind === 'story' ? 'message-circle' : 'link'
  const launch = appLaunchable(n, nativeId, online)

  if (kind === 'text') {
    const lines = Array.isArray(n.messages) && n.messages.length > 0 ? n.messages : null
    const bodyText = n.bigText || n.body || n.title
    const otp = extractOtpCode(bodyText)
    return (
      <div className="phx-bubble-wrap">
        <div className="phx-bubble">
          {lines ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {lines.map((line, i) => (
                <div key={`${n.id || 'msg'}-${i}`}>
                  {line.sender ? <strong>{line.sender}: </strong> : null}
                  <span>{renderMessageTextWithLinks(line.text)}</span>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ whiteSpace: 'pre-line' }}>{renderMessageTextWithLinks(bodyText)}</div>
          )}
          <div className="phx-bubble-meta-row">
            <span className="phx-bubble-time">{stamp}</span>
            {otp && (
              <button
                type="button"
                className="phx-b phx-btn-sm phx-notif-otp-btn"
                onClick={() => onCopyLink?.(otp, `Copied OTP ${otp}`)}
              >
                Copy OTP {otp}
              </button>
            )}
          </div>
        </div>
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
        <div className="phx-media-body">{renderMessageTextWithLinks(n.body || n.title)}</div>
        <div className="phx-media-actions">
          {kind === 'link' && url && (
            <>
              <button type="button" className="phx-b" onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}>
                Open link
              </button>
              <button type="button" className="phx-lnk" onClick={() => onCopyLink?.(url, 'Copied link')}>Copy link</button>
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
  const msgPackages = useMemo(
    () => ruleNotifications.map((n) => n.package).filter(Boolean),
    [ruleNotifications],
  )
  const appIcons = usePhoneAppIcons(nativeId, online, msgPackages)

  const [threads, setThreads] = useState(() => loadCachedThreads(nativeId))
  const [hasMoreThreads, setHasMoreThreads] = useState(false)
  const [loadingMoreThreads, setLoadingMoreThreads] = useState(false)
  const [contacts, setContacts] = useState([])
  const contactsLoadedRef = useRef(false)
  const [loadingThreads, setLoadingThreads] = useState(false)
  const [threadError, setThreadError] = useState('')
  const [lastSyncedAt, setLastSyncedAt] = useState(() => Date.now())
  const [tab, setTab] = useState('inbox')
  const [channel, setChannel] = useState('all')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [messages, setMessages] = useState([])
  const [hasMoreMessages, setHasMoreMessages] = useState(false)
  const [loadingMoreMessages, setLoadingMoreMessages] = useState(false)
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
  const [msgRetry, setMsgRetry] = useState({ threadId: '', nonce: 0 })
  const [tick, setTick] = useState(0)
  const endRef = useRef(null)
  const bubblesRef = useRef(null)
  const skipNextAutoScrollRef = useRef(false)
  const manualSelectRef = useRef(false)
  const prevPermsRef = useRef({
    sms: Boolean(phonePerms?.sms),
    contacts: Boolean(phonePerms?.contacts),
  })

  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), 30000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!composing) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') setComposing(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [composing])

  const hideThread = useCallback((id) => {
    setHidden((prev) => {
      if (prev.includes(id)) return prev
      const next = [...prev, id]
      persistHidden(next)
      return next
    })
  }, [])

  const mapSmsThreadRows = (items) => items.map((row) => ({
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

  const loadThreads = useCallback(async ({ silent = false, force = false } = {}) => {
    if (!canPhone || !nativeId) {
      setThreads([])
      setHasMoreThreads(false)
      setLoadingThreads(false)
      setThreadError('')
      return
    }
    const swrCached = getCachedPhoneCommand(nativeId, 'sms.threads', { limit: 100, offset: 0 })
    if (Array.isArray(swrCached?.data?.items)) {
      const mappedCached = mapSmsThreadRows(swrCached.data.items)
      setThreads(mappedCached)
      setHasMoreThreads(Boolean(swrCached.data?.hasMore))
    }
    if (!online) {
      setThreads((prev) => (prev.length > 0 ? prev : loadCachedThreads(nativeId)))
      setLoadingThreads(false)
      setThreadError('')
      return
    }
    if (
      !force
      && swrCached
      && !swrCached.stale
      && !swrCached.data?.requiresPermission
      && Array.isArray(swrCached.data?.items)
      && swrCached.data.items.length > 0
    ) {
      setLoadingThreads(false)
      setThreadError('')
      return
    }
    if (!silent) setLoadingThreads(true)
    setThreadError('')
    try {
      const res = await runNativePhoneCommand(nativeId, 'sms.threads', { limit: 100, offset: 0 }, 12000, {
        force,
        swr: !force,
        onRevalidate: (fresh) => {
          if (Array.isArray(fresh?.items)) {
            const mappedFresh = mapSmsThreadRows(fresh.items)
            setThreads(mappedFresh)
            saveCachedThreads(nativeId, mappedFresh)
            setHasMoreThreads(Boolean(fresh?.hasMore))
            setLastSyncedAt(Date.now())
          }
        },
      })
      const items = Array.isArray(res?.items) ? res.items : []
      const mapped = mapSmsThreadRows(items)
      setThreads(mapped)
      saveCachedThreads(nativeId, mapped)
      setHasMoreThreads(Boolean(res?.hasMore))
      setLastSyncedAt(Date.now())
    } catch (err) {
      setThreads((prev) => (prev.length > 0 ? prev : loadCachedThreads(nativeId)))
      setThreadError(err?.message || 'Could not load SMS threads')
    } finally {
      setLoadingThreads(false)
    }
  }, [canPhone, nativeId, online])

  const loadMoreThreads = useCallback(async () => {
    if (!canPhone || !online || !nativeId || loadingMoreThreads) return
    setLoadingMoreThreads(true)
    try {
      const res = await runNativePhoneCommand(nativeId, 'sms.threads', { limit: 100, offset: threads.length }, 12000)
      const items = Array.isArray(res?.items) ? res.items : []
      const mapped = mapSmsThreadRows(items)
      setThreads((prev) => {
        const seen = new Set(prev.map((t) => t.id))
        const merged = [...prev, ...mapped.filter((m) => !seen.has(m.id))]
        saveCachedThreads(nativeId, merged)
        return merged
      })
      setHasMoreThreads(Boolean(res?.hasMore))
    } catch (err) {
      setError(err?.message || 'Could not load older conversations')
    } finally {
      setLoadingMoreThreads(false)
    }
  }, [canPhone, online, nativeId, loadingMoreThreads, threads.length, setError])

  useEffect(() => {
    Promise.resolve().then(() => loadThreads())
  }, [loadThreads])

  // Auto-re-query immediately when sms or contacts permission transitions missing -> granted
  useEffect(() => {
    const curSms = Boolean(phonePerms?.sms)
    const curContacts = Boolean(phonePerms?.contacts)
    const prev = prevPermsRef.current
    const smsGrantedNow = curSms && !prev.sms
    const contactsGrantedNow = curContacts && !prev.contacts
    prevPermsRef.current = { sms: curSms, contacts: curContacts }
    if (smsGrantedNow && canPhone && online && nativeId) {
      invalidatePhoneCache(nativeId, 'sms.')
      Promise.resolve().then(() => loadThreads({ force: true }))
    }
    if (contactsGrantedNow && nativeId) {
      invalidatePhoneCache(nativeId, 'contacts.')
      contactsLoadedRef.current = false
    }
  }, [phonePerms?.sms, phonePerms?.contacts, canPhone, online, nativeId, loadThreads])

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
    const cachedByKey = loadCachedNotifHistory(nativeId)
    const smsThreadsAvailable = Boolean(canPhone && phonePerms?.sms)
    const appendEntry = (key, app, sender, item) => {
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
          _seen: new Set(),
        })
      }
      const bucket = map.get(key)
      const dedupe = item.dedupeKey || item.id || `${item.postTime}:${item.body}`
      if (!bucket._seen.has(dedupe)) {
        bucket._seen.add(dedupe)
        bucket.notifications.push(item)
      }
    }

    for (const [key, cachedList] of Object.entries(cachedByKey)) {
      if (!Array.isArray(cachedList) || cachedList.length === 0) continue
      const first = cachedList[0]
      const app = first?.app || 'Messages'
      const smsNotification = /^(sms|messages|messaging)$/i.test(app) || /(messaging|mms|sms)/i.test(first?.package || '')
      if (smsNotification && smsThreadsAvailable) continue
      const sender = String(first?.conversationTitle || first?.title || app).trim() || app
      for (const item of cachedList) appendEntry(key, app, sender, item)
    }

    for (const n of ruleNotifications) {
      const app = n.app || 'Messages'
      if (!isChatApp(app, n.package)) continue
      const smsNotification = /^(sms|messages|messaging)$/i.test(app) || /(messaging|mms|sms)/i.test(n.package || '')
      if (smsNotification && smsThreadsAvailable) continue
      const sender = String(n.conversationTitle || n.title || app).trim() || app
      const key = notifThreadKey(n)
      for (const item of unfoldNotifHistoryItems(n)) {
        appendEntry(key, app, sender, item)
      }
    }

    return Array.from(map.values()).map((thread) => {
      const list = [...thread.notifications]
        .sort((a, b) => Number(a.postTime || 0) - Number(b.postTime || 0))
        .slice(-100)
      const latest = list[list.length - 1]
      const unreadFromNotifs = list.some((n) => !readNotifSet.has(n.parentNotifId || n.id))
      return {
        id: thread.id,
        threadId: thread.threadId,
        channel: thread.channel,
        sender: thread.sender,
        address: thread.address,
        notifications: list,
        snippet: latest?.body || latest?.bigText || latest?.title || '',
        date: Number(latest?.postTime || 0),
        unreadFromNotifs,
      }
    })
  }, [nativeId, ruleNotifications, readNotifSet, canPhone, phonePerms?.sms])

  useEffect(() => {
    if (!nativeId || notifThreads.length === 0) return
    const persistMap = {}
    for (const thread of notifThreads) {
      persistMap[thread.id] = thread.notifications
    }
    saveCachedNotifHistory(nativeId, persistMap)
  }, [nativeId, notifThreads])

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
    if (visibleList.length === 0) {
      if (selectedId) setSelectedId('')
      return
    }
    const current = visibleList.find((t) => t.id === selectedId)
    if (!current || !manualSelectRef.current) {
      if (visibleList[0].id !== selectedId) {
        manualSelectRef.current = false
        setSelectedId(visibleList[0].id)
      }
    }
  }, [visibleList, selectedId])

  const selectedThread = useMemo(
    () => visibleList.find((t) => t.id === selectedId) || null,
    [visibleList, selectedId],
  )

  useEffect(() => {
    if (!selectedThread || !selectedThread.threadId || !nativeId) {
      Promise.resolve().then(() => {
        setMessages([])
        setHasMoreMessages(false)
        setMessageError('')
        setLoadingMessages(false)
      })
      return undefined
    }
    const memCached = getCachedPhoneCommand(nativeId, 'sms.messages', { thread_id: selectedThread.threadId, limit: 150, offset: 0 })
    const cached = Array.isArray(memCached?.data?.items)
      ? [...memCached.data.items].reverse()
      : loadCachedMsgs(nativeId, selectedThread.threadId)
    if (!online) {
      Promise.resolve().then(() => {
        setMessages(cached)
        setHasMoreMessages(false)
        setMessageError('')
        setLoadingMessages(false)
      })
      return undefined
    }
    const isForcedRetry = msgRetry.threadId === selectedThread.threadId && msgRetry.nonce > 0
    if (
      memCached
      && !memCached.stale
      && !isForcedRetry
      && !memCached.data?.requiresPermission
      && Array.isArray(memCached.data?.items)
      && memCached.data.items.length > 0
    ) {
      Promise.resolve().then(() => {
        setMessages(cached)
        setHasMoreMessages(Boolean(memCached.data?.hasMore))
        setMessageError('')
        setLoadingMessages(false)
      })
      return undefined
    }
    let active = true
    Promise.resolve().then(() => {
      if (!active) return
      if (cached.length > 0) setMessages(cached)
      setLoadingMessages(cached.length === 0)
      setHasMoreMessages(false)
      setMessageError('')
    })
    runNativePhoneCommand(
      nativeId,
      'sms.messages',
      { thread_id: selectedThread.threadId, limit: 150, offset: 0 },
      12000,
      { force: isForcedRetry },
    )
      .then((res) => {
        if (!active) return
        const rows = Array.isArray(res?.items) ? [...res.items].reverse() : []
        setMessages(rows)
        saveCachedMsgs(nativeId, selectedThread.threadId, rows)
        setHasMoreMessages(Boolean(res?.hasMore))
      })
      .catch((err) => {
        if (!active) return
        if (cached.length === 0) {
          setMessages([])
          setMessageError(err?.message || 'Could not load messages')
        }
      })
      .finally(() => { if (active) setLoadingMessages(false) })
    return () => { active = false }
  }, [selectedThread, nativeId, online, msgRetry])

  const loadOlderMessages = useCallback(async () => {
    if (!selectedThread?.threadId || !nativeId || !online || loadingMoreMessages) return
    const container = bubblesRef.current
    const prevHeight = container ? container.scrollHeight : 0
    const prevTop = container ? container.scrollTop : 0
    setLoadingMoreMessages(true)
    try {
      const serverCount = messages.filter((m) => !String(m.id || '').startsWith('local-')).length
      const res = await runNativePhoneCommand(
        nativeId,
        'sms.messages',
        { thread_id: selectedThread.threadId, limit: 150, offset: serverCount },
        12000,
      )
      const older = Array.isArray(res?.items) ? [...res.items].reverse() : []
      skipNextAutoScrollRef.current = true
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id || `${m.date}-${m.body}`))
        const next = [...older.filter((m) => !seen.has(m.id || `${m.date}-${m.body}`)), ...prev]
        saveCachedMsgs(nativeId, selectedThread.threadId, next)
        return next
      })
      setHasMoreMessages(Boolean(res?.hasMore))
      window.requestAnimationFrame(() => {
        if (container) {
          container.scrollTop = prevTop + (container.scrollHeight - prevHeight)
        }
      })
    } catch (err) {
      setError(err?.message || 'Could not load older messages')
    } finally {
      setLoadingMoreMessages(false)
    }
  }, [selectedThread?.threadId, nativeId, online, loadingMoreMessages, messages.length, setError])

  useEffect(() => {
    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false
      return
    }
    if (endRef.current) endRef.current.scrollIntoView({ block: 'end' })
  }, [messages, selectedThread?.id])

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
      await loadThreads({ silent: true, force: true })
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
    <div className="phx-view phx-subview is-fill">
      {/* Full-width Page Header */}
      <header className="phx-page-head">
        <div className="phx-page-head-title">
          <h1>Messages</h1>
          <p className="phx-mut">SMS, WhatsApp, Instagram and more, in one place</p>
        </div>
        <div className="phx-page-head-actions">
          <span className="phx-sync-ts" key={`${lastSyncedAt}-${tick}`}>{syncLabel(lastSyncedAt)}</span>
          <button type="button" className="phx-b phx-btn-sm" disabled={syncing || pageLoading} onClick={handleSync}>
            <Icon name={syncing ? 'loader' : 'refresh'} size={14} />
            <span>{syncing ? 'Syncing…' : 'Sync'}</span>
          </button>
          <button
            type="button"
            className={`phx-b phx-btn-sm${selectMode ? ' is-on' : ''}`}
            aria-pressed={selectMode}
            disabled={visibleList.length === 0 && !selectMode}
            onClick={() => {
              if (selectMode) {
                setSelectMode(false)
                setSelectedIds([])
              } else {
                setSelectMode(true)
              }
            }}
          >
            <Icon name={selectMode ? 'x' : 'check'} size={14} />
            <span>{selectMode ? 'Cancel' : 'Select'}</span>
          </button>
          <button
            type="button"
            className="phx-b phx-btn-sm"
            disabled={tab !== 'inbox' || (unreadInbox === 0 && !loadingThreads)}
            onClick={() => {
              markReadItems(inbox, true)
              ctx.setNotice?.('Marked all conversations as read')
            }}
          >
            <Icon name="check_all" size={14} />
            <span>Mark all read</span>
          </button>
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
            <Icon name="message-square-text" size={15} />
            <span>New SMS</span>
          </button>
        </div>
      </header>

      {!online && (
        <div className="phx-select-bar" style={{ marginBottom: 12 }}>
          <span>Phone is offline. History stays available while you wait to reconnect.</span>
          <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('home')}>Reconnect</button>
        </div>
      )}
      {permMissing && (
        <div className="phx-select-bar" style={{ marginBottom: 12 }}>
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

      {/* Split Messages Workspace */}
      <div className="phx-msg-split">
        {/* Left Conversation Sidebar */}
        <aside className="phx-msg-list-col" aria-label="Conversations">
          <div className="phx-list-head">
            <div className="phx-tabs" role="tablist" aria-label="Conversation folders">
              <button type="button" role="tab" aria-selected={tab === 'inbox'} className={tab === 'inbox' ? 'is-sel' : ''} onClick={() => setTab('inbox')}>
                <span>Inbox</span>
                <span className="phx-count">{inbox.length}</span>
              </button>
              <button type="button" role="tab" aria-selected={tab === 'archived'} className={tab === 'archived' ? 'is-sel' : ''} onClick={() => setTab('archived')}>
                <span>Archived</span>
                <span className="phx-count">{archivedList.length}</span>
              </button>
            </div>

            {base.length > 0 && (
              <div className="phx-chip-row phx-msg-chips" role="group" aria-label="Filter by app">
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
                    <AppIconBadge
                      app={name}
                      pkg={name === 'SMS' ? 'com.google.android.apps.messaging' : ''}
                      icons={appIcons}
                      size={14}
                      radius={4}
                    />
                    <span>{name}</span>
                    <span className="phx-cnt">{count}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="phx-search-wrap phx-msg-search">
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

            {selectMode && (
              <div className="phx-select-bar phx-msg-bulk-bar" role="status">
                <b>{selectedItems.length === 0 ? 'Select threads' : `${selectedItems.length} selected`}</b>
                <div className="phx-row-actions">
                  <button
                    type="button"
                    className="phx-b phx-btn-sm"
                    onClick={() => setSelectedIds(allVisibleSelected ? [] : visibleList.map((t) => t.id))}
                  >
                    {allVisibleSelected ? 'Clear' : 'All'}
                  </button>
                  <button type="button" className="phx-b phx-btn-sm" disabled={!selectedItems.length} onClick={() => markReadItems(selectedItems, true)}>
                    Read
                  </button>
                  <button type="button" className="phx-b phx-btn-sm" disabled={!selectedItems.length} onClick={() => restoreOrArchive(selectedItems, tab === 'inbox')}>
                    {tab === 'inbox' ? 'Archive' : 'Restore'}
                  </button>
                  <button type="button" className="phx-p phx-btn-sm is-danger" disabled={!selectedItems.length} onClick={() => deleteItems(selectedItems)}>
                    Delete
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="phx-list-scroll phx-msg-threads">
            {threadError && !noThreads && (
              <div className="phx-inline-error" role="alert">
                <span className="phx-inline-error-msg">{threadError}</span>
                {canPhone && online && (
                  <button type="button" className="phx-b phx-btn-sm" onClick={() => loadThreads({ force: true })}>Retry</button>
                )}
              </div>
            )}
            {noThreads ? (
              loadingThreads ? (
                <div className="phx-skel-list" aria-busy="true" aria-label="Loading conversations">
                  {Array.from({ length: 6 }, (_, idx) => (
                    <div className="phx-skel-row" key={idx}>
                      <div className="phx-skel-block phx-skel-avatar" />
                      <div className="phx-skel-lines">
                        <div className="phx-skel-block phx-skel-line is-title" />
                        <div className="phx-skel-block phx-skel-line is-sub" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="phx-empty-dashed">
                  <span className="phx-empty-dashed-ico">
                    <Icon name={tab === 'archived' ? 'archive' : 'messages'} size={20} />
                  </span>
                  <b>{search || channel !== 'all' ? 'No conversations' : tab === 'archived' ? 'Nothing archived' : 'No conversations'}</b>
                  <span>
                    {search || channel !== 'all'
                      ? 'Try clearing your search or switching back to Inbox.'
                      : threadError
                        ? threadError
                        : tab === 'archived'
                          ? 'Conversations you archive stay here.'
                          : canPhone && online
                            ? 'SMS threads and chat notifications appear here.'
                            : permMissing
                              ? 'Allow SMS access on your phone to load SMS threads.'
                              : 'Connect your phone to load conversations.'}
                  </span>
                  {threadError && canPhone && online && (
                    <button type="button" className="phx-b phx-btn-sm" onClick={() => loadThreads({ force: true })}>Try again</button>
                  )}
                </div>
              )
            ) : (
              visibleList.map((t) => {
                const active = selectedId === t.id
                const selected = selectedSet.has(t.id)
                const pkg = t.notifications?.[0]?.package || (t.channel === 'SMS' ? 'com.google.android.apps.messaging' : '')
                return (
                  <div
                    key={t.id}
                    className={`phx-thread-card${active ? ' is-active' : ''}`}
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
                        setSelectedId(t.id)
                        setDraft('')
                        if (t.unread) markReadItems([t], true)
                      }}
                    >
                      <span className="phx-thread-icon-box">
                        <AppIconBadge
                          app={t.channel || 'SMS'}
                          pkg={pkg}
                          icons={appIcons}
                          size={22}
                          radius={6}
                        />
                      </span>
                      <span className="phx-thread-body">
                        <span className="phx-thread-top">
                          <span className="phx-thread-name-group">
                            {t.unread && <i className="phx-ud" aria-label="Unread" />}
                            <b>{displayName(t)}</b>
                            {t.channel !== 'SMS' && <span className="phx-chip-tag">{t.channel}</span>}
                          </span>
                          <span className="phx-tm">{formatThreadTime(t.date)}</span>
                        </span>
                        <span className="phx-thread-snip">{t.snippet || 'No messages yet'}</span>
                      </span>
                    </button>
                  </div>
                )
              })
            )}
            {hasMoreThreads && (
              <div style={{ padding: '10px 4px', textAlign: 'center' }}>
                <button
                  type="button"
                  className="phx-b phx-btn-sm"
                  disabled={loadingMoreThreads || !online}
                  onClick={loadMoreThreads}
                >
                  {loadingMoreThreads ? 'Loading older threads…' : 'Load older conversations'}
                </button>
              </div>
            )}
          </div>
        </aside>

        {/* Right Active Conversation Pane */}
        <section className="phx-msg-detail-col" aria-label="Conversation">
          {!selectedThread ? (
            <div className="phx-empty-dashed" style={{ margin: 'auto', maxWidth: 420 }}>
              <span className="phx-empty-dashed-ico"><Icon name="messages" size={20} /></span>
              <b>Select a conversation</b>
              <span>Pick a thread on the left or click New SMS to start a message.</span>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <header className="phx-msg-head">
                <div className="phx-msg-head-left">
                  <span className="phx-thread-icon-box is-hdr">
                    <AppIconBadge
                      app={selectedThread.channel || 'SMS'}
                      pkg={selectedThread.notifications?.[0]?.package || (selectedThread.channel === 'SMS' ? 'com.google.android.apps.messaging' : '')}
                      icons={appIcons}
                      size={22}
                      radius={6}
                    />
                  </span>
                  <div className="phx-msg-head-meta">
                    <div className="phx-msg-head-title-row">
                      <h2>{displayName(selectedThread)}</h2>
                      <span className="phx-msg-channel-pill">{selectedThread.channel}</span>
                    </div>
                    <span className="phx-msg-head-sub">
                      {selectedThread.channel} · {selectedThread.address || displayName(selectedThread)}
                    </span>
                  </div>
                </div>
                <div className="phx-msg-head-acts">
                  <button
                    type="button"
                    className="phx-box-ib"
                    aria-label="Call sender"
                    title={selectedThread.address ? `Call ${displayName(selectedThread)}` : 'No phone number in this thread'}
                    disabled={!selectedThread.address || !nativeId || !online}
                    onClick={handleCall}
                  >
                    <Icon name="calls" size={16} />
                  </button>
                  <button
                    type="button"
                    className="phx-box-ib"
                    aria-label={selectedThread.archived ? 'Restore conversation' : 'Archive conversation'}
                    title={selectedThread.archived ? 'Restore to inbox' : 'Archive'}
                    onClick={() => restoreOrArchive([selectedThread], !selectedThread.archived)}
                  >
                    <Icon name={selectedThread.archived ? 'restore' : 'archive'} size={16} />
                  </button>
                  <button
                    type="button"
                    className="phx-box-ib is-danger"
                    aria-label="Delete conversation"
                    title="Remove from Phone Hub"
                    onClick={() => deleteItems([selectedThread])}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              </header>

              {/* Chat Messages Timeline */}
              <div
                className="phx-bubbles phx-msg-timeline"
                ref={bubblesRef}
                aria-label="Messages"
                onScroll={(e) => {
                  if (
                    selectedThread?.threadId
                    && hasMoreMessages
                    && !loadingMessages
                    && !loadingMoreMessages
                    && online
                    && e.currentTarget.scrollTop <= 36
                  ) {
                    loadOlderMessages()
                  }
                }}
              >
                {selectedThread.threadId ? (
                  loadingMessages ? (
                    <div className="phx-skel-list" aria-busy="true" aria-label="Loading messages" style={{ padding: '6px 2px' }}>
                      {Array.from({ length: 5 }, (_, idx) => (
                        <div className="phx-skel-row" key={idx} style={{ width: idx % 2 === 0 ? '68%' : '56%', alignSelf: idx % 2 === 0 ? 'flex-start' : 'flex-end' }}>
                          <div className="phx-skel-lines">
                            <div className="phx-skel-block phx-skel-line is-sub" />
                            <div className="phx-skel-block phx-skel-line is-short" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : messageError ? (
                    <div className="phx-inline-error" role="alert">
                      <span className="phx-inline-error-msg">{messageError}</span>
                      <button
                        type="button"
                        className="phx-b phx-btn-sm"
                        onClick={() => setMsgRetry((prev) => ({ threadId: selectedThread.threadId, nonce: prev.nonce + 1 }))}
                      >
                        Try again
                      </button>
                    </div>
                  ) : messages.length === 0 ? (
                    <p className="phx-mut" style={{ padding: '6px 2px' }}>No messages in this thread yet.</p>
                  ) : (
                    <>
                      {hasMoreMessages && (
                        <div style={{ display: 'flex', justifyContent: 'center', padding: '4px 0 8px' }}>
                          <button
                            type="button"
                            className="phx-b phx-btn-sm"
                            disabled={loadingMoreMessages || !online}
                            onClick={loadOlderMessages}
                          >
                            {loadingMoreMessages ? 'Loading older messages…' : 'Load older messages'}
                          </button>
                        </div>
                      )}
                      {messages.map((m, idx) => {
                        const curDay = m.date ? formatDateLabel(m.date) : ''
                        const prevDay = idx > 0 && messages[idx - 1]?.date ? formatDateLabel(messages[idx - 1].date) : ''
                        const showDay = Boolean(curDay && curDay !== prevDay)
                        const isOut = m.direction === 'out'
                        const otp = !isOut ? extractOtpCode(m.body) : ''
                        return (
                          <div key={m.id || `${m.date}-${m.body}`} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                            {showDay && (
                              <div className="phx-msg-date-divider">
                                <span aria-hidden="true" />
                                <span>{curDay}</span>
                                <span aria-hidden="true" />
                              </div>
                            )}
                            <div className={`phx-bubble-wrap${isOut ? ' is-out' : ''}`}>
                              <div className={`phx-bubble${isOut ? ' is-out' : ''}`}>
                                <div style={{ whiteSpace: 'pre-line' }}>{renderMessageTextWithLinks(m.body)}</div>
                                <div className="phx-bubble-meta-row">
                                  <span className="phx-bubble-time">{formatClockTime(m.date)}</span>
                                  {otp && (
                                    <button
                                      type="button"
                                      className="phx-b phx-btn-sm phx-notif-otp-btn"
                                      onClick={() => copyText(otp, `Copied OTP ${otp}`)}
                                    >
                                      Copy OTP {otp}
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </>
                  )
                ) : (
                  selectedThread.notifications.map((n, idx) => {
                    const prev = idx > 0 ? selectedThread.notifications[idx - 1] : null
                    const curDay = n.postTime ? formatDateLabel(n.postTime) : ''
                    const prevDay = prev?.postTime ? formatDateLabel(prev.postTime) : ''
                    const showDay = Boolean(curDay && curDay !== prevDay)
                    return (
                      <div key={n.id} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {showDay && (
                          <div className="phx-msg-date-divider">
                            <span aria-hidden="true" />
                            <span>{curDay}</span>
                            <span aria-hidden="true" />
                          </div>
                        )}
                        <NotificationBubble
                          n={n}
                          nativeId={nativeId}
                          online={online}
                          onLaunchApp={launchApp}
                          onCopyLink={(val, msg) => copyText(val, msg || 'Copied')}
                        />
                      </div>
                    )
                  })
                )}
                <span ref={endRef} />
              </div>

              {/* Bottom Composer */}
              <div className="phx-msg-composer-wrap">
                <form className="phx-msg-composer" onSubmit={handleSendReply}>
                  <input
                    aria-label={`Message ${displayName(selectedThread)}`}
                    placeholder={
                      composerEnabled
                        ? `Message ${displayName(selectedThread)}`
                        : composerHint || 'Replies unavailable'
                    }
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    maxLength={2000}
                    disabled={!composerEnabled || sending}
                  />
                  <button
                    type="submit"
                    className="phx-p phx-msg-send-btn"
                    aria-label="Send message"
                    disabled={!composerEnabled || sending || !draft.trim()}
                  >
                    <Icon name="send" size={15} />
                    <span>{sending ? 'Sending…' : 'Send'}</span>
                  </button>
                </form>
                {composerHint && <p className="phx-hint" style={{ margin: '6px 2px 0' }}>{composerHint}</p>}
              </div>
            </>
          )}
        </section>
      </div>

      {/* New SMS Modal */}
      {composing && (
        <div className="phx-modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) setComposing(false) }}>
          <div className="phx-modal phx-new-sms-modal" role="dialog" aria-modal="true" aria-labelledby="phx-new-sms-title">
            <div className="phx-modal-head">
              <h2 id="phx-new-sms-title">New SMS</h2>
              <button type="button" className="phx-box-ib" aria-label="Close" onClick={() => setComposing(false)}>
                <Icon name="x" size={16} />
              </button>
            </div>
            <form className="phx-new-sms-form" onSubmit={handleComposeSend}>
              <div className="phx-field">
                <label htmlFor="phx-sms-to">To (name or phone number)</label>
                <input
                  id="phx-sms-to"
                  className="phx-inp"
                  placeholder="Phone number"
                  value={composeAddress}
                  onChange={(e) => setComposeAddress(e.target.value)}
                  inputMode="tel"
                  autoFocus
                />
              </div>
              <div className="phx-field">
                <label htmlFor="phx-sms-body">Message</label>
                <textarea
                  id="phx-sms-body"
                  className="phx-inp"
                  rows={3}
                  placeholder="Write your SMS..."
                  value={composeBody}
                  onChange={(e) => setComposeBody(e.target.value)}
                  maxLength={2000}
                />
              </div>
              <div className="phx-new-sms-foot">
                <span className="phx-mut">
                  {online ? (canPhone ? `Sends via ${activeDevice.name} SIM` : 'SMS permission off') : 'Phone offline'}
                </span>
                <div className="phx-acts">
                  <button type="button" className="phx-b" onClick={() => setComposing(false)}>Cancel</button>
                  <button
                    type="submit"
                    className="phx-p"
                    disabled={sending || !composeAddress.trim() || !composeBody.trim() || !canPhone || !online}
                  >
                    {sending ? 'Sending…' : 'Send SMS'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
