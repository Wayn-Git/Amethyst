import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState, Segmented } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { AppIconBadge } from './AppIconBadge.jsx'
import { runNativePhoneCommand } from '../phoneHubClient.js'
import { formatClockTime, formatDateLabel, formatSecs } from './phonehubUtils.js'

const DIAL_KEYS = [
  ['1', ''], ['2', 'ABC'], ['3', 'DEF'],
  ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'],
  ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ'],
  ['*', ''], ['0', '+'], ['#', ''],
]

export default function PhoneHubCallsSection() {
  const ctx = usePhoneHub()
  const {
    activeDevice, online, phonePerms, askPermission, pcRadios, togglePcRadio, setNotice, setError,
    setSmsPrefill, navigate, busy,
  } = ctx
  const nativeId = activeDevice?.nativeDevice?.id
  const canPhone = Boolean(nativeId && activeDevice?.nativeDevice?.permissions?.phone)
  const canQuery = Boolean(canPhone && online)

  const [subTab, setSubTab] = useState('recent')
  const [calls, setCalls] = useState([])
  const [contacts, setContacts] = useState([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [search, setSearch] = useState('')
  const [dialValue, setDialValue] = useState('')
  const [dialing, setDialing] = useState(false)

  const loadData = useCallback(async () => {
    if (!canPhone) {
      setCalls([])
      setContacts([])
      setLoadError('')
      setLoading(false)
      return
    }
    if (!online) {
      setLoadError('Phone is offline. Reconnect from Home to refresh calls and contacts.')
      setLoading(false)
      return
    }
    setLoading(true)
    setLoadError('')
    try {
      const [cRes, ctRes] = await Promise.allSettled([
        runNativePhoneCommand(nativeId, 'calls.recents', { limit: 50 }, 9000),
        runNativePhoneCommand(nativeId, 'contacts.list', { limit: 200 }, 9000),
      ])
      const cOk = cRes.status === 'fulfilled'
      const ctOk = ctRes.status === 'fulfilled'
      if (cOk && Array.isArray(cRes.value?.items)) setCalls(cRes.value.items)
      if (ctOk && Array.isArray(ctRes.value?.items)) setContacts(ctRes.value.items)
      if (!cOk && !ctOk) {
        const reason = cRes.reason?.message || ctRes.reason?.message || 'Phone did not respond'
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

  return (
    <div className="phx-view" style={{ flex: 1, minHeight: 0 }}>
      <div className="phx-split phx-lay--calls" style={{ flex: 1, minHeight: 0 }}>
        <aside className="phx-col phx-list-col" aria-label="Recent calls">
          <div className="phx-list-head">
            <div className="phx-row-actions" style={{ marginBottom: 8, justifyContent: 'space-between', flexWrap: 'nowrap' }}>
              <Segmented
                label="Call list"
                options={[
                  { value: 'recent', label: 'Recent' },
                  { value: 'contacts', label: `Contacts (${contacts.length})` },
                ]}
                value={subTab}
                onChange={setSubTab}
              />
              <button
                type="button"
                className="phx-icon-btn"
                aria-label="Refresh calls"
                title="Refresh calls"
                disabled={loading || !canQuery}
                onClick={loadData}
              >
                <Icon name="refresh" size={15} />
              </button>
            </div>
            <div className="phx-search-wrap">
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

          <div className="phx-list-scroll">
            {subTab === 'recent' ? (
              filteredCalls.length === 0 ? (
                <div className="phx-well is-plain" style={{ marginTop: 2 }}>
                  <EmptyState
                    compact
                    icon="calls"
                    title={loading ? 'Loading calls…' : search ? 'No matching calls' : 'No recent calls'}
                    text={
                      loading
                        ? undefined
                        : loadError || (canQuery ? 'Calls made or received on your phone appear here.' : !canPhone ? 'Phone access is required.' : 'Reconnect your phone to load the call log.')
                    }
                  >
                    {!loading && canQuery && loadError && (
                      <button type="button" className="phx-b phx-btn-sm" onClick={loadData}>Try again</button>
                    )}
                  </EmptyState>
                </div>
              ) : (
                filteredCalls.map(([label, items]) => (
                  <div key={label} style={{ marginBottom: 10 }}>
                    <p className="phx-gh" style={{ marginTop: 4 }}>{label}</p>
                    <div className="phx-well">
                      {items.map((c) => {
                        const who = c.name || c.number || 'Unknown'
                        const dur = Number(c.duration) > 0 ? formatSecs(Number(c.duration)) : ''
                        const dirLabel = c.missed ? 'Missed' : c.direction === 'outgoing' ? 'Outgoing' : 'Incoming'
                        const dirKind = c.missed ? 'call_missed' : c.direction === 'outgoing' ? 'call_outgoing' : 'call_incoming'
                        return (
                          <div className="phx-row" key={c.id || `${c.number}-${c.date}`}>
                            <AppIconBadge app="Phone" kind={dirKind} size={32} radius={9} />
                            <div className="phx-t">
                              <b>{who}</b>
                              <span className={`phx-mut${c.missed ? ' phx-bad' : ''}`}>
                                {[dirLabel, dur, c.date ? formatClockTime(c.date) : ''].filter(Boolean).join(' · ')}
                              </span>
                            </div>
                            <div className="phx-row-actions">
                              {c.number && (
                                <button
                                  type="button"
                                  className="phx-icon-btn"
                                  aria-label={`Text ${who}`}
                                  title={`Text ${who}`}
                                  onClick={() => handleText(c.number)}
                                >
                                  <Icon name="messages" size={15} />
                                </button>
                              )}
                              {c.number && (
                                <button
                                  type="button"
                                  className="phx-icon-btn"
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
              <div className="phx-well is-plain" style={{ marginTop: 2 }}>
                <EmptyState
                  compact
                  icon="users"
                  title={loading ? 'Loading contacts…' : search ? 'No matching contacts' : 'No contacts found'}
                  text={loading ? undefined : loadError || (canQuery ? 'Contacts on your phone appear here.' : 'Reconnect your phone or allow contacts access.')}
                />
              </div>
            ) : (
              <div className="phx-well">
                {filteredContacts.map((ct, idx) => {
                  const who = ct.name || ct.number || 'Unknown'
                  return (
                    <div className="phx-row" key={`${ct.id}-${idx}`}>
                      <AppIconBadge app={who} kind="call" size={32} radius={9} />
                      <div className="phx-t">
                        <b>{who}</b>
                        <span className="phx-mut">{ct.number}</span>
                      </div>
                      <div className="phx-row-actions">
                        {ct.number && (
                          <button
                            type="button"
                            className="phx-icon-btn"
                            aria-label={`Text ${who}`}
                            title="Text"
                            onClick={() => handleText(ct.number)}
                          >
                            <Icon name="messages" size={15} />
                          </button>
                        )}
                        {ct.number && (
                          <button
                            type="button"
                            className="phx-icon-btn"
                            aria-label={`Call ${who}`}
                            title="Call"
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
            )}
          </div>
        </aside>

        <aside className="phx-col phx-detail-col" aria-label="Dial pad" style={{ alignItems: 'center', justifyContent: 'center', gap: 14 }}>
          <div className="phx-bcard" style={{ width: '100%', maxWidth: 380, background: 'var(--phx-card-low)' }}>
            <div className="phx-numrow">
              <input
                className="phx-numin"
                aria-label="Phone number"
                placeholder="Enter a number"
                value={dialValue}
                onChange={(e) => setDialValue(e.target.value)}
                inputMode="tel"
              />
              <button
                type="button"
                className="phx-icon-btn"
                aria-label="Delete digit"
                title="Delete digit"
                disabled={!dialValue}
                onClick={() => setDialValue((v) => v.slice(0, -1))}
              >
                <Icon name="backspace" size={16} />
              </button>
            </div>
            <div className="phx-kp">
              {DIAL_KEYS.map(([digit, letters]) => (
                <button
                  key={digit}
                  type="button"
                  aria-label={letters ? `${digit} ${letters}` : digit}
                  onClick={() => setDialValue((v) => `${v}${digit}`)}
                >
                  {digit}
                  {letters ? <small>{letters}</small> : null}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, paddingTop: 4 }}>
              <button
                type="button"
                className="phx-b"
                disabled={!dialValue.trim()}
                onClick={() => handleText(dialValue.trim())}
              >
                <Icon name="messages" size={15} /> Text
              </button>
              <button
                type="button"
                className="phx-p"
                disabled={!dialValue.trim() || !nativeId || !online || dialing}
                onClick={() => handleDial()}
              >
                <Icon name="calls" size={15} /> {dialing ? 'Calling…' : 'Call'}
              </button>
            </div>
          </div>

          <div className="phx-bcard" style={{ width: '100%', maxWidth: 380, background: 'var(--phx-card-low)' }}>
            <div className="phx-bcard-head">
              <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 'var(--phx-fs-base)' }}>
                <Icon name="bluetooth" size={15} /> PC call audio (Bluetooth)
              </h3>
            </div>
            <p className="phx-mut">
              {pcRadios?.bluetooth
                ? 'Host Bluetooth is on. Pair your phone with this PC in system Bluetooth settings to route call audio here.'
                : 'Host Bluetooth is off. Turn Bluetooth on to use PC speakers and microphone during phone calls.'}
            </p>
            <button
              type="button"
              className="phx-b phx-btn-sm"
              style={{ alignSelf: 'flex-start' }}
              disabled={busy || !pcRadios?.bluetooth_available}
              title={pcRadios?.bluetooth_available === false ? 'No Bluetooth adapter detected' : undefined}
              onClick={() => togglePcRadio({ bluetooth: !pcRadios?.bluetooth })}
            >
              {pcRadios?.bluetooth ? 'Turn off PC Bluetooth' : 'Turn on PC Bluetooth'}
            </button>
          </div>
        </aside>
      </div>
    </div>
  )
}
