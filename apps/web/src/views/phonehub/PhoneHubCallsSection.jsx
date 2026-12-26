import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { getCachedPhoneCommand, invalidatePhoneCache, runNativePhoneCommand } from '../phoneHubClient.js'
import { formatClockTime, formatDateLabel, formatSecs } from './phonehubUtils.js'

const DIAL_KEYS = [
  ['1', ''], ['2', 'ABC'], ['3', 'DEF'],
  ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'],
  ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ'],
  ['*', ''], ['0', '+'], ['#', ''],
]

function syncLabel(ts) {
  if (!ts) return 'Not synced yet'
  const sec = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (sec < 45) return 'Synced just now'
  const mins = Math.max(1, Math.round(sec / 60))
  if (mins < 60) return `Synced ${mins} min ago`
  return `Synced ${Math.round(mins / 60)} h ago`
}

export default function PhoneHubCallsSection() {
  const ctx = usePhoneHub()
  const {
    activeDevice, online, phonePerms, askPermission, pcRadios, togglePcRadio, setNotice, setError,
    setSmsPrefill, navigate, busy, visibleNotifications, actionNotification, phoneControls,
  } = ctx
  const nativeId = activeDevice?.nativeDevice?.id
  const canPhone = Boolean(nativeId && activeDevice?.nativeDevice?.permissions?.phone)
  const canQuery = Boolean(canPhone && online)

  const [subTab, setSubTab] = useState('recent')
  const [calls, setCalls] = useState(() => {
    const cached = canPhone ? getCachedPhoneCommand(nativeId, 'calls.recents', { limit: 50 }) : null
    return Array.isArray(cached?.data?.items) ? cached.data.items : []
  })
  const [contacts, setContacts] = useState(() => {
    const cached = canPhone ? getCachedPhoneCommand(nativeId, 'contacts.list', { limit: 200 }) : null
    return Array.isArray(cached?.data?.items) ? cached.data.items : []
  })
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [lastSyncedAt, setLastSyncedAt] = useState(() => Date.now())
  const [tick, setTick] = useState(0)
  const [search, setSearch] = useState('')
  const [dialValue, setDialValue] = useState('')
  const [dialing, setDialing] = useState(false)
  const prevPermsRef = useRef({
    callLog: Boolean(phonePerms?.callLog),
    contacts: Boolean(phonePerms?.contacts),
  })

  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), 30000)
    return () => window.clearInterval(timer)
  }, [])

  const loadData = useCallback(async ({ force = false } = {}) => {
    if (!canPhone) {
      setCalls([])
      setContacts([])
      setLoadError('')
      setLoading(false)
      return
    }
    const cachedCalls = getCachedPhoneCommand(nativeId, 'calls.recents', { limit: 50 })
    const cachedContacts = getCachedPhoneCommand(nativeId, 'contacts.list', { limit: 200 })
    if (Array.isArray(cachedCalls?.data?.items)) setCalls(cachedCalls.data.items)
    if (Array.isArray(cachedContacts?.data?.items)) setContacts(cachedContacts.data.items)

    if (!online) {
      const hasAnyCached = Boolean(cachedCalls?.data?.items?.length || cachedContacts?.data?.items?.length)
      setLoadError(hasAnyCached ? '' : 'Phone is offline. Reconnect from Home to refresh calls and contacts.')
      setLoading(false)
      return
    }

    const callsFresh = !force && cachedCalls && !cachedCalls.stale
    const contactsFresh = !force && cachedContacts && !cachedContacts.stale
    if (callsFresh && contactsFresh) {
      setLoadError('')
      setLoading(false)
      return
    }

    setLoading(true)
    setLoadError('')
    try {
      const [cRes, ctRes] = await Promise.allSettled([
        runNativePhoneCommand(nativeId, 'calls.recents', { limit: 50 }, 9000, {
          force,
          swr: !force,
          onRevalidate: (fresh) => {
            if (Array.isArray(fresh?.items)) {
              setCalls(fresh.items)
              setLastSyncedAt(Date.now())
            }
          },
        }),
        runNativePhoneCommand(nativeId, 'contacts.list', { limit: 200 }, 9000, {
          force,
          swr: !force,
          onRevalidate: (fresh) => {
            if (Array.isArray(fresh?.items)) setContacts(fresh.items)
          },
        }),
      ])
      const cOk = cRes.status === 'fulfilled'
      const ctOk = ctRes.status === 'fulfilled'
      if (cOk && Array.isArray(cRes.value?.items)) setCalls(cRes.value.items)
      if (ctOk && Array.isArray(ctRes.value?.items)) setContacts(ctRes.value.items)
      if (cOk || ctOk) setLastSyncedAt(Date.now())
      if (!cOk && !ctOk) {
        const reason = cRes.reason?.message || cRes.reason?.message || 'Phone did not respond'
        setLoadError(reason)
      }
    } catch (err) {
      setLoadError(err?.message || 'Could not load calls or contacts')
    } finally {
      setLoading(false)
    }
  }, [canPhone, nativeId, online])

  useEffect(() => {
    Promise.resolve().then(() => loadData())
  }, [loadData])

  // Auto-re-query immediately when callLog or contacts permission transitions missing -> granted
  useEffect(() => {
    const curCallLog = Boolean(phonePerms?.callLog)
    const curContacts = Boolean(phonePerms?.contacts)
    const prev = prevPermsRef.current
    const grantedNow = (curCallLog && !prev.callLog) || (curContacts && !prev.contacts)
    prevPermsRef.current = { callLog: curCallLog, contacts: curContacts }
    if (grantedNow && canPhone && online) {
      invalidatePhoneCache(nativeId, 'calls.')
      invalidatePhoneCache(nativeId, 'contacts.')
      Promise.resolve().then(() => loadData({ force: true }))
    }
  }, [phonePerms?.callLog, phonePerms?.contacts, canPhone, online, nativeId, loadData])

  const activeCallNotif = useMemo(
    () => (Array.isArray(visibleNotifications)
      ? visibleNotifications.find((n) => String(n.category || '').toLowerCase() === 'call') || null
      : null),
    [visibleNotifications],
  )
  const callActions = useMemo(
    () => (Array.isArray(activeCallNotif?.actions) ? activeCallNotif.actions.filter((a) => a && a.title && !a.reply) : []),
    [activeCallNotif],
  )

  const filteredCalls = useMemo(() => {
    const q = search.trim().toLowerCase()
    const rows = q ? calls.filter((c) => `${c.name || ''} ${c.number || ''}`.toLowerCase().includes(q)) : calls
    const groups = new Map()
    for (const c of rows) {
      const bucket = formatDateLabel(c.date)
      if (!groups.has(bucket)) groups.set(bucket, [])
      groups.get(bucket).push(c)
    }
    return Array.from(groups.entries())
  }, [calls, search])

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase()
    const seen = new Set()
    const out = []
    for (const ct of contacts) {
      const key = `${ct.name}|${ct.number}`
      if (seen.has(key)) continue
      seen.add(key)
      if (!q || `${ct.name || ''} ${ct.number || ''}`.toLowerCase().includes(q)) out.push(ct)
    }
    return out
  }, [contacts, search])

  const handleDial = async (numArg) => {
    const target = String(numArg ?? dialValue).trim()
    if (!target) return
    if (numArg) setDialValue(target)
    if (!nativeId || !online) {
      setError('Connect your Amethyst Android phone before placing a call.')
      return
    }
    setDialing(true)
    try {
      await runNativePhoneCommand(nativeId, 'calls.dial', { number: target })
      setNotice(`Dialing ${target} on ${activeDevice?.name || 'phone'}`)
    } catch (err) {
      setError(err?.message || 'Could not initiate call')
    } finally {
      setDialing(false)
    }
  }

  const handleText = (number) => {
    if (!number) return
    setSmsPrefill(String(number))
    navigate('messages')
  }

  if (!activeDevice) {
    return (
      <EmptyState
        icon="calls"
        title="No calls yet"
        text="Connect a paired phone with call access to see recent calls and dial from this PC."
        actionLabel="Connect a phone"
        onAction={() => navigate('pair')}
      />
    )
  }

  const permMissing = subTab === 'recent' ? phonePerms && !phonePerms.callLog : phonePerms && !phonePerms.contacts
  const speakerOn = Boolean(phoneControls?.speakerphone)

  return (
    <div className="phx-view phx-subview is-fill">
      {/* Full-width Page Header */}
      <header className="phx-page-head">
        <div className="phx-page-head-title">
          <h1>Calls</h1>
          <p className="phx-mut">Calls on this PC</p>
        </div>
        <div className="phx-page-head-actions">
          <span className="phx-sync-ts" key={`${lastSyncedAt}-${tick}`}>{syncLabel(lastSyncedAt)}</span>
          <button
            type="button"
            className="phx-b phx-btn-sm"
            disabled={loading || !canQuery}
            onClick={() => loadData({ force: true })}
          >
            <Icon name={loading ? 'loader' : 'refresh'} size={14} />
            <span>{loading ? 'Syncing…' : 'Sync'}</span>
          </button>
        </div>
      </header>

      {/* Borderless Two-Column Split */}
      <div className="phx-calls-split">
        {/* Left Column: Recent / Contacts + Search + Grouped Call Log */}
        <section className="phx-calls-list-col" aria-label="Call history and contacts">
          <div className="phx-list-head">
            <div className="phx-tabs" role="tablist" aria-label="Calls view" style={{ marginBottom: 10 }}>
              <button type="button" role="tab" aria-selected={subTab === 'recent'} className={subTab === 'recent' ? 'is-sel' : ''} onClick={() => setSubTab('recent')}>
                <span>Recent</span>
              </button>
              <button type="button" role="tab" aria-selected={subTab === 'contacts'} className={subTab === 'contacts' ? 'is-sel' : ''} onClick={() => setSubTab('contacts')}>
                <span>Contacts</span>
                <span className="phx-count">{contacts.length}</span>
              </button>
            </div>

            <div className="phx-search-wrap phx-calls-search">
              <Icon name="search" size={16} />
              <input
                className="phx-srch"
                aria-label={subTab === 'recent' ? 'Search calls' : 'Search contacts'}
                placeholder={subTab === 'recent' ? 'Search calls' : 'Search contacts'}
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

          {!online && (
            <div className="phx-select-bar" style={{ marginBottom: 10 }}>
              <span>Phone is offline.</span>
              <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('home')}>Reconnect</button>
            </div>
          )}
          {permMissing && online && (
            <div className="phx-select-bar" style={{ marginBottom: 10 }}>
              <span>{subTab === 'recent' ? 'Call log' : 'Contacts'} permission is off.</span>
              <button
                type="button"
                className="phx-b phx-btn-sm"
                onClick={() => askPermission(subTab === 'recent' ? 'call_log' : 'contacts', 'Allow call and contact sync in Amethyst.')}
              >
                Prompt phone
              </button>
            </div>
          )}

          {loadError && (calls.length > 0 || contacts.length > 0) && (
            <div className="phx-inline-error" role="alert">
              <span className="phx-inline-error-msg">{loadError}</span>
              {canQuery && (
                <button type="button" className="phx-b phx-btn-sm" onClick={() => loadData({ force: true })}>Retry</button>
              )}
            </div>
          )}

          <div className="phx-list-scroll phx-calls-scroll">
            {subTab === 'recent' ? (
              filteredCalls.length === 0 ? (
                loading ? (
                  <div className="phx-skel-list" aria-busy="true" aria-label="Loading recent calls">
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
                    <span className="phx-empty-dashed-ico"><Icon name="calls" size={20} /></span>
                    <b>{search ? 'No matching calls' : 'No recent calls'}</b>
                    <span>
                      {loadError || (canQuery ? 'Calls made or received on your phone appear here.' : !canPhone ? 'Phone access is required.' : 'Reconnect your phone to load the call log.')}
                    </span>
                    {canQuery && loadError && (
                      <button type="button" className="phx-b phx-btn-sm" onClick={() => loadData({ force: true })}>Try again</button>
                    )}
                  </div>
                )
              ) : (
                filteredCalls.map(([label, items]) => (
                  <div className="phx-calls-group" key={label}>
                    <span className="phx-calls-group-label">{label}</span>
                    <div className="phx-bcard phx-calls-group-card">
                      {items.map((c) => {
                        const who = c.name || c.number || 'Unknown'
                        const dur = Number(c.duration) > 0 ? formatSecs(Number(c.duration)) : ''
                        const dirLabel = c.missed ? 'Missed' : c.direction === 'outgoing' ? 'Outgoing' : 'Incoming'
                        const dirIcon = c.missed ? 'phone_missed' : c.direction === 'outgoing' ? 'phone_outgoing' : 'phone_incoming'
                        return (
                          <div className="phx-call-list-row" key={c.id || `${c.number}-${c.date}`}>
                            <div className="phx-call-list-left">
                              <span className={`phx-call-dir-badge${c.missed ? ' is-missed' : ' is-ok'}`}>
                                <Icon name={dirIcon} size={16} />
                              </span>
                              <div className="phx-call-list-meta">
                                <b>{who}</b>
                                <span className={`phx-call-list-sub${c.missed ? ' is-missed' : ''}`}>
                                  {[dirLabel, dur, c.date ? formatClockTime(c.date) : ''].filter(Boolean).join(' · ')}
                                </span>
                              </div>
                            </div>
                            <div className="phx-call-list-acts">
                              {c.number && (
                                <button
                                  type="button"
                                  className="phx-box-ib"
                                  aria-label={`Message ${who}`}
                                  title={`Message ${who}`}
                                  onClick={() => handleText(c.number)}
                                >
                                  <Icon name="messages" size={15} />
                                </button>
                              )}
                              {c.number && (
                                <button
                                  type="button"
                                  className="phx-box-ib is-call"
                                  aria-label={`Call ${who}`}
                                  title={`Call ${who}`}
                                  disabled={!nativeId || !online || dialing}
                                  onClick={() => handleDial(c.number)}
                                >
                                  <Icon name="calls" size={15} />
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))
              )
            ) : filteredContacts.length === 0 ? (
              loading ? (
                <div className="phx-skel-list" aria-busy="true" aria-label="Loading contacts">
                  {Array.from({ length: 6 }, (_, idx) => (
                    <div className="phx-skel-row" key={idx}>
                      <div className="phx-skel-block phx-skel-avatar" />
                      <div className="phx-skel-lines">
                        <div className="phx-skel-block phx-skel-line is-title" />
                        <div className="phx-skel-block phx-skel-line is-short" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="phx-empty-dashed">
                  <span className="phx-empty-dashed-ico"><Icon name="users" size={20} /></span>
                  <b>{search ? 'No matching contacts' : 'No contacts found'}</b>
                  <span>{loadError || (canQuery ? 'Contacts on your phone appear here.' : 'Reconnect your phone or allow contacts access.')}</span>
                  {canQuery && loadError && (
                    <button type="button" className="phx-b phx-btn-sm" onClick={() => loadData({ force: true })}>Try again</button>
                  )}
                </div>
              )
            ) : (
              <div className="phx-calls-group">
                <span className="phx-calls-group-label">Phone contacts</span>
                <div className="phx-bcard phx-calls-group-card">
                  {filteredContacts.map((ct, idx) => {
                    const who = ct.name || ct.number || 'Unknown'
                    const initial = String(who).trim().slice(0, 1).toUpperCase() || '?'
                    return (
                      <div className="phx-call-list-row" key={`${ct.id}-${idx}`}>
                        <div className="phx-call-list-left">
                          <span className="phx-contact-initial">{initial}</span>
                          <div className="phx-call-list-meta">
                            <b>{who}</b>
                            <span className="phx-call-list-sub">{ct.number}</span>
                          </div>
                        </div>
                        <div className="phx-call-list-acts">
                          {ct.number && (
                            <button
                              type="button"
                              className="phx-box-ib"
                              aria-label={`Message ${who}`}
                              title={`Message ${who}`}
                              onClick={() => handleText(ct.number)}
                            >
                              <Icon name="messages" size={15} />
                            </button>
                          )}
                          {ct.number && (
                            <button
                              type="button"
                              className="phx-box-ib is-call"
                              aria-label={`Call ${who}`}
                              title={`Call ${who}`}
                              disabled={!nativeId || !online || dialing}
                              onClick={() => handleDial(ct.number)}
                            >
                              <Icon name="calls" size={15} />
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Live Active Call + Dialpad + PC Call Audio */}
        <aside className="phx-calls-right-col" aria-label="Dial pad and call audio">
          {activeCallNotif && (
            <div className="phx-bcard phx-active-call-banner">
              <div className="phx-active-call-left">
                <span className="phx-active-call-avatar">
                  {String(activeCallNotif.title || 'C').slice(0, 1).toUpperCase()}
                </span>
                <div className="phx-active-call-info">
                  <div className="phx-active-call-title">
                    <b>{activeCallNotif.title || activeCallNotif.app || 'Active call'}</b>
                    <span className="phx-live-pill">Active</span>
                  </div>
                  <span>{activeCallNotif.body || (speakerOn ? `Audio on ${activeDevice.name}` : 'Audio on This PC')}</span>
                </div>
              </div>
              <div className="phx-active-call-acts">
                {callActions.map((act, idx) => {
                  const isEnd = /hang|end|decline|reject|dismiss/i.test(act.title)
                  return (
                    <button
                      key={`${act.title}-${idx}`}
                      type="button"
                      className={isEnd ? 'phx-p is-danger' : 'phx-b'}
                      disabled={!online}
                      onClick={() => actionNotification?.(activeCallNotif, act.index ?? idx)}
                    >
                      {act.title}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          <div className="phx-calls-tools-grid">
            {/* Dialer Keypad Card */}
            <div className="phx-bcard phx-dialer-card">
              <div className="phx-dialer-input-row">
                <input
                  className="phx-dialer-input"
                  aria-label="Phone number"
                  placeholder="Enter a number"
                  value={dialValue}
                  onChange={(e) => setDialValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && dialValue.trim()) {
                      e.preventDefault()
                      handleDial()
                    }
                  }}
                  inputMode="tel"
                />
                <button
                  type="button"
                  className="phx-box-ib is-lg"
                  aria-label="Backspace"
                  title="Delete digit"
                  disabled={!dialValue}
                  onClick={() => setDialValue((v) => v.slice(0, -1))}
                >
                  <Icon name="backspace" size={18} />
                </button>
              </div>

              <div className="phx-dialer-grid">
                {DIAL_KEYS.map(([digit, letters]) => (
                  <button
                    key={digit}
                    type="button"
                    className="phx-dial-key"
                    aria-label={letters ? `${digit} ${letters}` : digit}
                    onClick={() => setDialValue((v) => `${v}${digit}`)}
                  >
                    <span className="phx-dial-digit">{digit}</span>
                    {letters ? <span className="phx-dial-letters">{letters}</span> : <span className="phx-dial-letters is-empty">.</span>}
                  </button>
                ))}
              </div>

              <div className="phx-dialer-actions">
                <button
                  type="button"
                  className="phx-b phx-dialer-action-btn"
                  disabled={!dialValue.trim()}
                  onClick={() => handleText(dialValue.trim())}
                >
                  <Icon name="messages" size={16} />
                  <span>Text</span>
                </button>
                <button
                  type="button"
                  className="phx-p phx-dialer-action-btn"
                  disabled={!dialValue.trim() || !nativeId || !online || dialing}
                  onClick={() => handleDial()}
                >
                  <Icon name="calls" size={16} />
                  <span>{dialing ? 'Calling…' : 'Call'}</span>
                </button>
              </div>

              <div className="phx-dialer-footer">
                <span>Dials via {activeDevice.name}</span>
                <span>{pcRadios?.bluetooth ? 'Bluetooth ready' : 'Phone audio'}</span>
              </div>
            </div>

            {/* PC Call Audio (Bluetooth) Card */}
            <div className="phx-bcard phx-bt-audio-card">
              <div className="phx-bt-audio-head">
                <div className="phx-bt-audio-title">
                  <Icon name="bluetooth" size={18} />
                  <h2>PC call audio</h2>
                </div>
                <span className={`phx-bt-pill${pcRadios?.bluetooth ? ' is-on' : ''}`}>
                  {pcRadios?.bluetooth ? 'On' : 'Off'}
                </span>
              </div>
              <p className="phx-bt-audio-desc">
                {pcRadios?.bluetooth
                  ? 'Host Bluetooth is on. Pair your phone with this PC in system Bluetooth settings to route call audio here.'
                  : 'Host Bluetooth is off. Turn Bluetooth on to use PC speakers and microphone during phone calls.'}
              </p>
              <button
                type="button"
                className="phx-b phx-bt-toggle-btn"
                disabled={busy || !pcRadios?.bluetooth_available}
                title={pcRadios?.bluetooth_available === false ? 'No Bluetooth adapter detected' : undefined}
                onClick={() => togglePcRadio({ bluetooth: !pcRadios?.bluetooth })}
              >
                {pcRadios?.bluetooth ? 'Turn off PC Bluetooth' : 'Turn on PC Bluetooth'}
              </button>
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}
