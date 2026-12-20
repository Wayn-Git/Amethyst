import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowsClockwise, ChatCircleText, MagnifyingGlass, PaperPlaneTilt, Plus } from '@phosphor-icons/react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { runNativePhoneCommand } from '../phoneHubClient.js'

function formatThreadTime(ts) {
  if (!ts) return ''
  const d = new Date(Number(ts))
  if (Number.isNaN(d.getTime())) return ''
  const today = new Date()
  if (d.toDateString() === today.toDateString()) {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export default function PhoneMessagesSection({
  activeDevice,
  notifications,
  phonePerms,
  prefillAddress = '',
  onAskPermission,
  onReplyNotification,
  onNotice,
  onError,
}) {
  const [threads, setThreads] = useState([])
  const [loadingThreads, setLoadingThreads] = useState(false)
  const [channel, setChannel] = useState('All')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [messages, setMessages] = useState([])
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [draft, setDraft] = useState('')
  const [composing, setComposing] = useState(false)
  const [composeAddress, setComposeAddress] = useState('')
  const [composeBody, setComposeBody] = useState('')
  const [sending, setSending] = useState(false)

  const nativeId = activeDevice?.nativeDevice?.id

  const loadThreads = useCallback(async () => {
    if (!nativeId || !activeDevice?.nativeDevice?.permissions?.phone) return
    setLoadingThreads(true)
    try {
      const res = await runNativePhoneCommand(nativeId, 'sms.threads', { limit: 40 }, 9000)
      if (Array.isArray(res?.items)) {
        setThreads(
          res.items.map((row) => ({
            id: `sms:${row.threadId}`,
            threadId: row.threadId,
            channel: 'SMS',
            sender: row.address || 'Unknown',
            address: row.address || '',
            snippet: row.body || '',
            date: Number(row.date || 0),
            unread: Boolean(row.unread),
            notifKey: '',
          }))
        )
      }
    } catch (err) {
      onError?.(err.message || 'Could not load SMS threads')
    } finally {
      setLoadingThreads(false)
    }
  }, [nativeId, activeDevice, onError])

  useEffect(() => {
    Promise.resolve().then(() => loadThreads())
  }, [loadThreads])

  useEffect(() => {
    if (!prefillAddress) return
    Promise.resolve().then(() => {
      setComposing(true)
      setComposeAddress(prefillAddress)
    })
  }, [prefillAddress])

  // Merge messaging app notifications (WhatsApp, Discord, Google Messages, Telegram, etc.)
  const notifThreads = useMemo(() => {
    const out = []
    for (const n of notifications) {
      const app = n.app || 'Phone'
      if (!/(whatsapp|discord|messages|telegram|signal|messenger|slack)/i.test(app)) continue
      out.push({
        id: `notif:${n.key || n.id}`,
        threadId: '',
        channel: app,
        sender: n.title || app,
        address: '',
        snippet: n.body || '',
        date: Number(n.postTime || 0),
        unread: true,
        notifKey: n.key || '',
        notifRef: n,
      })
    }
    return out
  }, [notifications])

  const channels = useMemo(() => {
    const set = new Set(['All', 'SMS'])
    for (const t of notifThreads) set.add(t.channel)
    return Array.from(set).slice(0, 6)
  }, [notifThreads])

  const combined = useMemo(() => {
    const all = [...threads, ...notifThreads].sort((a, b) => (b.date || 0) - (a.date || 0))
    const q = search.trim().toLowerCase()
    return all.filter((item) => {
      if (channel !== 'All' && item.channel !== channel) return false
      if (!q) return true
      return `${item.sender} ${item.snippet} ${item.channel}`.toLowerCase().includes(q)
    })
  }, [threads, notifThreads, channel, search])

  const selectedThread = useMemo(
    () => combined.find((t) => t.id === selectedId) || null,
    [combined, selectedId]
  )

  useEffect(() => {
    if (!selectedThread || !selectedThread.threadId || !nativeId) {
      Promise.resolve().then(() => setMessages([]))
      return
    }
    let active = true
    Promise.resolve().then(() => { if (active) setLoadingMessages(true) })
    runNativePhoneCommand(nativeId, 'sms.messages', { thread_id: selectedThread.threadId, limit: 50 }, 9000)
      .then((res) => {
        if (!active) return
        const rows = Array.isArray(res?.items) ? [...res.items].reverse() : []
        setMessages(rows)
      })
      .catch((err) => active && onError?.(err.message || 'Could not load messages'))
      .finally(() => active && setLoadingMessages(false))
    return () => { active = false }
  }, [selectedThread, nativeId, onError])

  const handleSendReply = async (e) => {
    e.preventDefault()
    const clean = draft.trim()
    if (!clean || !selectedThread || !nativeId) return
    setSending(true)
    try {
      if (selectedThread.threadId && selectedThread.address) {
        await runNativePhoneCommand(nativeId, 'sms.send', { address: selectedThread.address, text: clean })
        setMessages((prev) => [...prev, { id: `local-${Date.now()}`, body: clean, direction: 'out', date: Date.now() }])
        setDraft('')
        onNotice?.(`Sent SMS to ${selectedThread.sender}`)
      } else if (selectedThread.notifRef) {
        await onReplyNotification(selectedThread.notifRef, clean)
        setDraft('')
      }
    } catch (err) {
      onError?.(err.message || 'Failed to send reply')
    } finally {
      setSending(false)
    }
  }

  const handleComposeSend = async (e) => {
    e.preventDefault()
    if (!nativeId || !composeAddress.trim() || !composeBody.trim()) return
    setSending(true)
    try {
      await runNativePhoneCommand(nativeId, 'sms.send', { address: composeAddress.trim(), text: composeBody.trim() })
      onNotice?.(`Sent SMS to ${composeAddress.trim()}`)
      setComposeBody('')
      setComposing(false)
      await loadThreads()
    } catch (err) {
      onError?.(err.message || 'Failed to send SMS')
    } finally {
      setSending(false)
    }
  }

  return (
    <section className="ph-split-pane" aria-label="Messages workspace">
      <div className="nl-card ph-pane-list">
        <div className="nl-head">
          <h2>Conversations</h2>
          <div className="nl-bar">
            <AppButton variant="plain" className="ph-icon-btn" title="Refresh conversations" onClick={loadThreads} disabled={loadingThreads}>
              <ArrowsClockwise size={15} />
            </AppButton>
            <AppButton variant="plain" className="ph-icon-btn" title="New SMS message" onClick={() => setComposing((p) => !p)}>
              <Plus size={15} />
            </AppButton>
          </div>
        </div>

        <div className="ph-search-wrap" style={{ marginBottom: 10 }}>
          <MagnifyingGlass size={15} />
          <Input
            className="ph-search-input"
            aria-label="Search conversations"
            placeholder="Search…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="ph-chip-scroll" style={{ marginBottom: 12 }}>
          {channels.map((ch) => (
            <AppButton
              key={ch}
              variant="plain"
              className={`ph-mini-pill${channel === ch ? ' is-active' : ''}`}
              onClick={() => setChannel(ch)}
            >
              {ch}
            </AppButton>
          ))}
        </div>

        {phonePerms && !phonePerms.sms && (
          <div className="nl-notice" style={{ marginBottom: 10 }}>
            <span>SMS permission is off on phone.</span>
            <AppButton variant="plain" className="nl-act" onClick={() => onAskPermission('sms', 'Allow SMS permission to read threads.')}>
              Grant
            </AppButton>
          </div>
        )}

        <div className="ph-thread-scroll">
          {combined.length === 0 ? (
            <p className="nl-muted">{loadingThreads ? 'Loading conversations…' : 'No SMS or messaging threads found.'}</p>
          ) : (
            combined.map((t) => (
              <AppButton
                key={t.id}
                variant="plain"
                className={`ph-thread-row${selectedId === t.id ? ' is-selected' : ''}`}
                onClick={() => {
                  setComposing(false)
                  setSelectedId(t.id)
                }}
              >
                <div className="ph-avatar">{(t.sender || '?')[0].toUpperCase()}</div>
                <div className="ph-thread-meta">
                  <div className="ph-thread-top">
                    <b className="ph-truncate">{t.sender}</b>
                    <span className="ph-source-tag">{t.channel}</span>
                    <span className="nl-muted" style={{ fontSize: 11, marginLeft: 'auto' }}>{formatThreadTime(t.date)}</span>
                  </div>
                  <span className="nl-muted ph-truncate" style={{ fontSize: 13 }}>{t.snippet}</span>
                </div>
              </AppButton>
            ))
          )}
        </div>
      </div>

      <div className="nl-card ph-pane-detail">
        {composing ? (
          <form className="ph-compose-form" onSubmit={handleComposeSend}>
            <div className="nl-head">
              <h2>New SMS message</h2>
              <AppButton variant="plain" className="nl-act" onClick={() => setComposing(false)}>Cancel</AppButton>
            </div>
            <Input
              className="nl-input"
              placeholder="Phone number or address…"
              value={composeAddress}
              onChange={(e) => setComposeAddress(e.target.value)}
            />
            <Input
              className="nl-input"
              placeholder="Type message…"
              value={composeBody}
              onChange={(e) => setComposeBody(e.target.value)}
            />
            <AppButton variant="plain" className="nl-dark" type="submit" disabled={sending || !composeAddress.trim() || !composeBody.trim()}>
              <PaperPlaneTilt size={15} /> Send SMS
            </AppButton>
          </form>
        ) : !selectedThread ? (
          <div className="ph-empty-box">
            <ChatCircleText size={32} weight="duotone" />
            <p className="nl-muted">Select a conversation</p>
          </div>
        ) : (
          <div className="ph-chat-view">
            <div className="nl-head" style={{ borderBottom: '1px solid var(--nl-row-border)', paddingBottom: 12 }}>
              <div>
                <h2>{selectedThread.sender}</h2>
                <span className="nl-muted">{selectedThread.channel}{selectedThread.address ? ` · ${selectedThread.address}` : ''}</span>
              </div>
            </div>

            <div className="ph-bubbles">
              {selectedThread.threadId ? (
                loadingMessages ? (
                  <p className="nl-muted">Loading messages…</p>
                ) : (
                  messages.map((m) => (
                    <div key={m.id} className={`ph-bubble${m.direction === 'out' ? ' is-out' : ''}`}>
                      <div>{m.body}</div>
                      <span className="ph-bubble-time">{formatThreadTime(m.date)}</span>
                    </div>
                  ))
                )
              ) : (
                <div className="ph-bubble">
                  <div>{selectedThread.snippet}</div>
                  <span className="ph-bubble-time">Via {selectedThread.channel} notification</span>
                </div>
              )}
            </div>

            <form className="ph-inline-reply" onSubmit={handleSendReply}>
              <Input
                className="nl-input"
                placeholder={`Reply via ${selectedThread.channel}…`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <AppButton variant="plain" className="nl-dark" type="submit" disabled={sending || !draft.trim()}>
                <PaperPlaneTilt size={15} /> Send
              </AppButton>
            </form>
          </div>
        )}
      </div>
    </section>
  )
}
