import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowsClockwise,
  Backspace,
  Bluetooth,
  ChatCircleText,
  MagnifyingGlass,
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneX,
} from '@phosphor-icons/react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { runNativePhoneCommand } from '../phoneHubClient.js'

const DIAL_KEYS = [
  ['1', ''],
  ['2', 'ABC'],
  ['3', 'DEF'],
  ['4', 'GHI'],
  ['5', 'JKL'],
  ['6', 'MNO'],
  ['7', 'PQRS'],
  ['8', 'TUV'],
  ['9', 'WXYZ'],
  ['*', ''],
  ['0', '+'],
  ['#', ''],
]

function dateBucket(ts) {
  const d = new Date(Number(ts || 0))
  if (Number.isNaN(d.getTime()) || !ts) return 'Recent'
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return 'Today'
  const yest = new Date(now)
  yest.setDate(now.getDate() - 1)
  if (d.toDateString() === yest.toDateString()) return 'Yesterday'
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

function formatDuration(secs) {
  const n = Number(secs || 0)
  if (!n) return ''
  if (n < 60) return `${n}s`
  const m = Math.floor(n / 60)
  const s = n % 60
  return `${m}:${s < 10 ? '0' : ''}${s}`
}

export default function PhoneCallsSection({
  activeDevice,
  phonePerms,
  pcRadios,
  onAskPermission,
  onTextNumber,
  onEnablePcBluetooth,
  onNotice,
  onError,
}) {
  const [subTab, setSubTab] = useState('recent') // 'recent' | 'contacts'
  const [calls, setCalls] = useState([])
  const [contacts, setContacts] = useState([])
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [dialValue, setDialValue] = useState('')
  const [dialing, setDialing] = useState(false)

  const nativeId = activeDevice?.nativeDevice?.id

  const loadData = useCallback(async () => {
    if (!nativeId || !activeDevice?.nativeDevice?.permissions?.phone) return
    setLoading(true)
    try {
      const [cRes, ctRes] = await Promise.allSettled([
        runNativePhoneCommand(nativeId, 'calls.recents', { limit: 40 }, 9000),
        runNativePhoneCommand(nativeId, 'contacts.list', { limit: 180 }, 9000),
      ])
      if (cRes.status === 'fulfilled' && Array.isArray(cRes.value?.items)) {
        setCalls(cRes.value.items)
      }
      if (ctRes.status === 'fulfilled' && Array.isArray(ctRes.value?.items)) {
        setContacts(ctRes.value.items)
      }
    } catch (err) {
      onError?.(err.message || 'Could not load calls or contacts')
    } finally {
      setLoading(false)
    }
  }, [nativeId, activeDevice, onError])

  useEffect(() => {
    Promise.resolve().then(() => loadData())
  }, [loadData])

  const filteredCalls = useMemo(() => {
    const q = search.trim().toLowerCase()
    const rows = q
      ? calls.filter((c) => `${c.name || ''} ${c.number || ''}`.toLowerCase().includes(q))
      : calls
    const groups = new Map()
    for (const c of rows) {
      const bucket = dateBucket(c.date)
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
      if (!q || `${ct.name || ''} ${ct.number || ''}`.toLowerCase().includes(q)) {
        out.push(ct)
      }
    }
    return out
  }, [contacts, search])

  const handleDial = async (numArg) => {
    const target = String(numArg ?? dialValue).trim()
    if (!target || !nativeId) return
    setDialing(true)
    try {
      await runNativePhoneCommand(nativeId, 'calls.dial', { number: target })
      onNotice?.(`Dialing ${target} on ${activeDevice?.name || 'phone'}`)
    } catch (err) {
      onError?.(err.message || 'Could not initiate call')
    } finally {
      setDialing(false)
    }
  }

  return (
    <section className="ph-split-pane ph-calls-pane" aria-label="Calls and contacts">
      <div className="nl-card ph-pane-list">
        <div className="nl-head">
          <div className="nl-bar">
            <AppButton
              variant="plain"
              className={`ph-mini-pill${subTab === 'recent' ? ' is-active' : ''}`}
              onClick={() => setSubTab('recent')}
            >
              Recent
            </AppButton>
            <AppButton
              variant="plain"
              className={`ph-mini-pill${subTab === 'contacts' ? ' is-active' : ''}`}
              onClick={() => setSubTab('contacts')}
            >
              Contacts ({filteredContacts.length})
            </AppButton>
          </div>
          <AppButton variant="plain" className="ph-icon-btn" title="Refresh calls" onClick={loadData} disabled={loading}>
            <ArrowsClockwise size={15} />
          </AppButton>
        </div>

        <div className="ph-search-wrap" style={{ marginBottom: 12 }}>
          <MagnifyingGlass size={15} />
          <Input
            className="ph-search-input"
            aria-label="Search calls or contacts"
            placeholder={subTab === 'recent' ? 'Search calls…' : 'Search contacts…'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {phonePerms && ((subTab === 'recent' && !phonePerms.callLog) || (subTab === 'contacts' && !phonePerms.contacts)) && (
          <div className="nl-notice" style={{ marginBottom: 10 }}>
            <span>{subTab === 'recent' ? 'Call log' : 'Contacts'} permission is off.</span>
            <AppButton
              variant="plain"
              className="nl-act"
              onClick={() => onAskPermission(subTab === 'recent' ? 'call_log' : 'contacts', 'Allow call/contact sync in Amethyst.')}
            >
              Prompt phone
            </AppButton>
          </div>
        )}

        <div className="ph-thread-scroll">
          {subTab === 'recent' ? (
            filteredCalls.length === 0 ? (
              <p className="nl-muted">{loading ? 'Loading call log…' : 'No recent calls found.'}</p>
            ) : (
              filteredCalls.map(([label, items]) => (
                <div key={label} className="ph-date-group">
                  <div className="ph-group-heading">{label}</div>
                  {items.map((c) => {
                    const who = c.name || c.number || 'Unknown'
                    const dirIcon = c.missed
                      ? <PhoneX size={14} className="ph-missed-ico" />
                      : c.direction === 'outgoing'
                        ? <PhoneOutgoing size={14} />
                        : <PhoneIncoming size={14} />
                    const dur = formatDuration(c.duration)
                    const timeStr = c.date ? new Date(Number(c.date)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''
                    return (
                      <div className="ph-call-row" key={c.id}>
                        <div className="ph-avatar">{who[0]?.toUpperCase() || '?'}</div>
                        <div className="ph-thread-meta">
                          <b className="ph-truncate">{who}</b>
                          <span className="nl-muted ph-call-sub">
                            {dirIcon}
                            <span>{c.missed ? 'Missed' : c.direction === 'outgoing' ? 'Outgoing' : 'Incoming'}</span>
                            {dur && <span>· {dur}</span>}
                            {timeStr && <span>· {timeStr}</span>}
                          </span>
                        </div>
                        <div className="ph-notif-acts">
                          {c.number && (
                            <AppButton variant="plain" className="ph-icon-btn" title={`Text ${who}`} onClick={() => onTextNumber?.(c.number)}>
                              <ChatCircleText size={15} />
                            </AppButton>
                          )}
                          {c.number && (
                            <AppButton variant="plain" className="ph-icon-btn" title={`Call ${who}`} onClick={() => handleDial(c.number)}>
                              <Phone size={15} />
                            </AppButton>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              ))
            )
          ) : filteredContacts.length === 0 ? (
            <p className="nl-muted">{loading ? 'Loading contacts…' : 'No contacts found.'}</p>
          ) : (
            filteredContacts.map((ct, idx) => (
              <div className="ph-call-row" key={`${ct.id}-${idx}`}>
                <div className="ph-avatar">{(ct.name || ct.number || '?')[0].toUpperCase()}</div>
                <div className="ph-thread-meta">
                  <b className="ph-truncate">{ct.name || ct.number}</b>
                  <span className="nl-muted ph-truncate">{ct.number}</span>
                </div>
                <div className="ph-notif-acts">
                  {ct.number && (
                    <AppButton variant="plain" className="ph-icon-btn" title="Text" onClick={() => onTextNumber?.(ct.number)}>
                      <ChatCircleText size={15} />
                    </AppButton>
                  )}
                  {ct.number && (
                    <AppButton variant="plain" className="ph-icon-btn" title="Call" onClick={() => handleDial(ct.number)}>
                      <Phone size={15} />
                    </AppButton>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="nl-card ph-dialpad-pane">
        <div className="ph-dialpad-card">
          <div className="ph-dial-input-row">
            <Input
              className="nl-input ph-dial-input"
              aria-label="Enter phone number"
              placeholder="Enter a number"
              value={dialValue}
              onChange={(e) => setDialValue(e.target.value)}
            />
            {dialValue && (
              <AppButton variant="plain" className="ph-icon-btn" aria-label="Backspace" onClick={() => setDialValue((v) => v.slice(0, -1))}>
                <Backspace size={17} />
              </AppButton>
            )}
          </div>

          <div className="ph-keypad">
            {DIAL_KEYS.map(([digit, sub]) => (
              <AppButton
                key={digit}
                variant="plain"
                className="ph-key-btn"
                onClick={() => setDialValue((v) => `${v}${digit}`)}
              >
                <b>{digit}</b>
                {sub && <span>{sub}</span>}
              </AppButton>
            ))}
          </div>

          <div className="nl-tiles nl-tiles--2" style={{ marginTop: 14 }}>
            <AppButton
              variant="plain"
              className="nl-soft"
              disabled={!dialValue.trim()}
              onClick={() => onTextNumber?.(dialValue.trim())}
            >
              <ChatCircleText size={16} /> Text
            </AppButton>
            <AppButton
              variant="plain"
              className="nl-dark"
              disabled={dialing || !dialValue.trim() || !nativeId}
              onClick={() => handleDial(dialValue)}
            >
              <Phone size={16} /> Call
            </AppButton>
          </div>
        </div>

        <div className="ph-bt-card">
          <div className="nl-head">
            <b><Bluetooth size={15} /> PC call audio (Bluetooth)</b>
          </div>
          <p className="nl-muted" style={{ fontSize: 13 }}>
            {pcRadios?.bluetooth
              ? 'Host Bluetooth is on. Pair your phone via system Bluetooth to route call audio through PC.'
              : 'Host Bluetooth is off. Turn Bluetooth on to use PC speakers/mic during phone calls.'}
          </p>
          {!pcRadios?.bluetooth && (
            <AppButton variant="plain" className="nl-soft" style={{ marginTop: 10 }} onClick={onEnablePcBluetooth}>
              Turn on PC Bluetooth
            </AppButton>
          )}
        </div>
      </div>
    </section>
  )
}
