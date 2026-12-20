import { useState } from 'react'
import BrandMark from '../../components/BrandMark.jsx'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import {
  appColor,
  formatNotifyTime,
} from './phonehubUtils.js'

const TABS = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'notifications', label: 'Notifications', icon: 'bell' },
  { id: 'messages', label: 'Messages', icon: 'messages' },
  { id: 'calls', label: 'Calls', icon: 'calls' },
  { id: 'photos', label: 'Photos', icon: 'photos' },
  { id: 'share', label: 'Share', icon: 'share' },
  { id: 'apps', label: 'Apps', icon: 'apps' },
  { id: 'screen', label: 'Screen', icon: 'screen' },
  { id: 'tools', label: 'Tools', icon: 'tools' },
]

export function TopBar() {
  const ctx = usePhoneHub()
  const {
    view, navigate, openSearch, unreadThreads, uiPrefs, activeDevice, online, ringing,
    unreadNotifications,
  } = ctx
  const showIsland = Boolean(uiPrefs.showIsland)
  const islandText = !activeDevice
    ? 'No phone'
    : ringing
      ? `Ringing ${activeDevice.name}`
      : online
        ? `Connected, ${activeDevice.name}`
        : `Offline, ${activeDevice.name}`

  return (
    <header className="phx-top">
      <div className="phx-brand">
        <BrandMark size={20} glow />
        <span>Phone</span>
      </div>

      <nav className="phx-ttabs" aria-label="Phone Hub sections">
        {TABS.map((tab) => {
          const active = view === tab.id
          const badgeCount = tab.id === 'notifications' ? unreadNotifications : tab.id === 'messages' ? unreadThreads : 0
          const badgeLabel = tab.id === 'notifications' ? 'unread notifications' : 'unread conversations'
          return (
            <button
              key={tab.id}
              type="button"
              className={`phx-ttab${active ? ' is-on' : ''}`}
              aria-current={active ? 'page' : undefined}
              title={tab.label}
              onClick={() => navigate(tab.id)}
            >
              <Icon name={tab.icon} size={15} />
              <span>{tab.label}</span>
              {badgeCount > 0 && (
                <span className="phx-bd" aria-label={`${badgeCount} ${badgeLabel}`}>
                  {badgeCount > 99 ? '99+' : badgeCount}
                </span>
              )}
            </button>
          )
        })}
      </nav>

      <span className="phx-top-spacer" />
      {showIsland && (
        <span className="phx-island-top" title="Phone activity">
          <span className={`phx-island-dot${online ? ' is-on' : ''}`} aria-hidden="true" />
          {islandText}
        </span>
      )}
      <button
        type="button"
        className="phx-top-search"
        onClick={openSearch}
        aria-label="Search Phone Hub, shortcut Ctrl Alt Space"
      >
        <Icon name="search" size={15} />
        <span>Search</span>
        <span>Ctrl Alt Space</span>
      </button>
      <div className="phx-top-icons">
        <button
          type="button"
          className={`phx-ib${view === 'guide' ? ' is-on' : ''}`}
          aria-label="Guide"
          title="Guide"
          aria-current={view === 'guide' ? 'page' : undefined}
          onClick={() => navigate('guide')}
        >
          <Icon name="guide" size={17} />
        </button>
        <button
          type="button"
          className={`phx-ib${view === 'settings' ? ' is-on' : ''}`}
          aria-label="Settings"
          title="Settings"
          aria-current={view === 'settings' ? 'page' : undefined}
          onClick={() => navigate('settings')}
        >
          <Icon name="settings" size={17} />
        </button>
      </div>
    </header>
  )
}

export function DevicePane() {
  const ctx = usePhoneHub()
  const {
    activeDevice, online, phoneStatus, phoneControls, soundPrefs, pingMs, pcHostname,
    ringing, busy, navigate, screenTab, visibleNotifications, markAllNotificationsRead,
    markNotificationRead, readNotifSet, toggleNativeControl, updateSoundPrefs,
    toggleRing, replyNotification, copyText, reconnectDevice, loading,
  } = ctx

  const level = Number(phoneStatus?.battery?.level)
  const battery = activeDevice && Number.isFinite(level) ? `${Math.round(level)}%` : '-'
  const connType = phoneStatus?.connectivity?.wifi || String(phoneStatus?.connectivity?.type || '').toUpperCase().includes('WIFI')
    ? 'Wi-Fi'
    : (phoneStatus?.connectivity?.type ? String(phoneStatus.connectivity.type) : 'LAN')
  const devSub = activeDevice
    ? `${pcHostname}, over ${connType}`
    : 'Pair a phone to begin'
  const dndOn = Boolean(phoneControls?.dnd)
  const soundOn = Boolean(soundPrefs?.enabled)
  const mirrorOn = ctx.view === 'screen' && screenTab === 'mirror'
  const camOn = ctx.view === 'screen' && screenTab === 'webcam'
  const connected = Boolean(activeDevice && online)
  const unread = visibleNotifications.filter((n) => !readNotifSet?.has(n.id))

  return (
    <aside className="phx-pane" aria-label="Phone">
      <div className="phx-dcard">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div className="phx-lk" aria-hidden="true">
            <span className="phx-nd"><Icon name="phone" size={18} strokeWidth={1.75} /></span>
            <span className="phx-wire"><i /></span>
            <span className={`phx-nd${connected ? ' is-white' : ''}`}><Icon name="laptop" size={18} strokeWidth={1.75} /></span>
          </div>
          {activeDevice ? <div className="phx-bt">{battery}</div> : null}
        </div>
        <b className="phx-dn">{activeDevice ? activeDevice.name : 'No phone'}</b>
        <span className="phx-dsub">{devSub}</span>
        <div className={`phx-sig${connected ? '' : ' is-off'}`} title="Connection status">
          <Icon name={connected ? 'wifi' : 'wifi_off'} size={14} />
          <b>{connected ? 'Connected' : 'Not connected'}</b>
          {connected && pingMs ? <span className="phx-sig-lat">{pingMs} ms</span> : null}
        </div>
      </div>

      {!activeDevice && (
        <button type="button" className="phx-pair-cta" onClick={() => navigate('pair')}>
          <Icon name="plus" size={15} /> Pair a phone
        </button>
      )}

      {activeDevice && !online && (
        <button
          type="button"
          className="phx-pair-cta"
          onClick={() => reconnectDevice?.(activeDevice)}
          disabled={busy || loading}
        >
          <Icon name="refresh" size={15} /> {busy || loading ? 'Reconnecting…' : `Reconnect ${activeDevice.name}`}
        </button>
      )}

      {activeDevice && (
        <div className="phx-qk">
          <button
            type="button"
            className={`phx-qb${dndOn ? ' is-on' : ''}`}
            aria-label="Do not disturb"
            aria-pressed={dndOn}
            title="Do not disturb"
            disabled={busy || !online}
            onClick={() => toggleNativeControl('dnd', !dndOn)}
          >
            <Icon name="dnd" size={16} />
          </button>
          <button
            type="button"
            className={`phx-qb${soundOn ? ' is-on' : ''}`}
            aria-label="Phone sound on this PC"
            aria-pressed={soundOn}
            title="Phone sound on this PC"
            disabled={busy}
            onClick={() => updateSoundPrefs({ enabled: !soundOn })}
          >
            <Icon name="sound" size={16} />
          </button>
          <button
            type="button"
            className={`phx-qb${mirrorOn ? ' is-on' : ''}`}
            aria-label="Mirror screen"
            aria-pressed={mirrorOn}
            title="Mirror screen"
            onClick={() => navigate('screen', { screenTab: 'mirror' })}
          >
            <Icon name="screen" size={16} />
          </button>
          <button
            type="button"
            className={`phx-qb${camOn ? ' is-on' : ''}`}
            aria-label="Webcam"
            aria-pressed={camOn}
            title="Webcam"
            onClick={() => navigate('screen', { screenTab: 'webcam' })}
          >
            <Icon name="camera" size={16} />
          </button>
          <button
            type="button"
            className={`phx-qb${ringing ? ' is-on' : ''}`}
            aria-label={ringing ? 'Stop ringing phone' : 'Find phone'}
            aria-pressed={ringing}
            title={ringing ? 'Stop ringing phone' : 'Find phone'}
            disabled={busy || !online}
            onClick={toggleRing}
          >
            <Icon name="bell" size={16} />
          </button>
        </div>
      )}

      <div className="phx-nh">
        <button
          type="button"
          className="phx-nh-btn"
          onClick={() => navigate('notifications')}
          aria-label="Open notifications"
        >
          <h2>Notifications</h2>
          <Icon name="chevron" size={15} />
        </button>
        {unread.length > 0 && (
          <button type="button" className="phx-lnk" onClick={markAllNotificationsRead}>
            Mark all read
          </button>
        )}
      </div>

      {visibleNotifications.length === 0 && (
        <p className="phx-pane-mut">
          {connected ? 'No notifications' : 'Connect a phone to see its notifications.'}
        </p>
      )}

      {visibleNotifications.slice(0, 12).map((n) => (
        <NotificationCard
          key={n.id}
          n={n}
          read={Boolean(readNotifSet?.has(n.id))}
          onMarkRead={() => markNotificationRead?.(n.id, !readNotifSet?.has(n.id))}
          onReply={(text) => replyNotification(n, text)}
          onCopyCode={() => copyText(n.otp, `Copied ${n.otp}`)}
        />
      ))}

      {visibleNotifications.length > 12 && (
        <button type="button" className="phx-b" onClick={() => navigate('notifications')}>
          Open all notifications
        </button>
      )}
    </aside>
  )
}

function NotificationCard({ n, read, onReply, onMarkRead, onCopyCode }) {
  const [reply, setReply] = useState('')
  const [sending, setSending] = useState(false)

  const submitReply = async (e) => {
    e.preventDefault()
    const clean = reply.trim()
    if (!clean || sending) return
    setSending(true)
    try {
      const ok = await onReply(clean)
      if (ok !== false) setReply('')
    } finally {
      setSending(false)
    }
  }

  return (
    <article className={`phx-nt${read ? '' : ' is-unread'}`}>
      <div className="phx-nm">
        <span className="phx-appd" style={{ background: appColor(n.app, n.package) }} aria-hidden="true" />
        <span>{n.app}</span>
        <span className="phx-tm">{formatNotifyTime(n.postTime)}</span>
      </div>
      <b>{n.title}</b>
      {n.body ? <span className="phx-mut">{n.body}</span> : null}
      {n.canReply && n.key && (
        <form className="phx-rp" onSubmit={submitReply}>
          <input
            aria-label={`Reply to ${n.title || n.app}`}
            placeholder="Write a reply"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            maxLength={2000}
          />
          <button type="submit" aria-label="Send reply" title="Send reply" disabled={sending || !reply.trim()}>
            <Icon name="send" size={15} />
          </button>
        </form>
      )}
      <div className="phx-ac">
        {n.otp && <button type="button" className="phx-lnk" onClick={onCopyCode}>Copy code</button>}
        <button type="button" className="phx-lnk" onClick={onMarkRead}>
          {read ? 'Mark unread' : 'Mark as read'}
        </button>
      </div>
    </article>
  )
}

export function SheetHeader({ title, sub, actions = [] }) {
  return (
    <div className="phx-shh">
      <div>
        <h1>{title}</h1>
        {sub ? <p className="phx-mut">{sub}</p> : null}
      </div>
      {actions.length > 0 && (
        <div className="phx-acts">
          {actions.map((a) => (
            <button
              key={a.id || a.label}
              type="button"
              className={`phx-${a.primary ? 'p' : 'b'}${a.active ? ' is-on' : ''}${a.danger ? ' is-danger' : ''}${a.small ? ' phx-btn-sm' : ''}`}
              onClick={a.onClick}
              disabled={a.disabled}
              aria-pressed={a.active !== undefined ? a.active : undefined}
              title={a.title || undefined}
            >
              {a.icon ? <Icon name={a.icon} size={15} /> : null}
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function Pivot({ items, active, onChange, label = 'Sections' }) {
  return (
    <nav className="phx-piv" aria-label={label}>
      {items.map((item) => {
        const id = item.id ?? item
        const text = item.label ?? item
        const selected = active === id
        return (
          <button
            key={id}
            type="button"
            className={selected ? 'is-sel' : ''}
            aria-pressed={selected}
            onClick={() => onChange(id)}
          >
            {text}
          </button>
        )
      })}
    </nav>
  )
}

export function Switch({ checked, onChange, label, disabled = false }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      className={`phx-sw${checked ? ' is-yes' : ''}`}
      onClick={() => onChange(!checked)}
      disabled={disabled}
    />
  )
}

export function Segmented({ options, value, onChange, label }) {
  return (
    <div className="phx-sg" role="group" aria-label={label}>
      {options.map((opt) => {
        const val = typeof opt === 'string' ? opt : opt.value
        const text = typeof opt === 'string' ? opt : opt.label
        const selected = value === val
        return (
          <button
            key={val}
            type="button"
            className={selected ? 'is-sel' : ''}
            aria-pressed={selected}
            onClick={() => onChange(val)}
          >
            {text}
          </button>
        )
      })}
    </div>
  )
}

export function RangeInput({ value, onChange, label, min = 0, max = 100, step = 1, disabled = false }) {
  const safeValue = Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min))
  const filled = max > min ? ((safeValue - min) / (max - min)) * 100 : 0
  return (
    <input
      type="range"
      className="phx-rng"
      min={min}
      max={max}
      step={step}
      value={safeValue}
      aria-label={label}
      disabled={disabled}
      onChange={(e) => onChange(Number(e.target.value))}
      style={{ '--v': `${filled}%` }}
    />
  )
}

export function ProgressBar({ value = 0, label }) {
  const pct = Math.max(0, Math.min(100, Number(value) || 0))
  return (
    <div
      className="phx-pb"
      role={label ? 'progressbar' : undefined}
      aria-label={label}
      aria-valuemin={label ? 0 : undefined}
      aria-valuemax={label ? 100 : undefined}
      aria-valuenow={label ? Math.round(pct) : undefined}
      aria-hidden={label ? undefined : 'true'}
    >
      <i style={{ transform: `scaleX(${pct / 100})` }} />
    </div>
  )
}

export function EmptyState({ icon = 'phone', title, text, actionLabel, onAction, compact = false, children }) {
  return (
    <div className={`phx-empty${compact ? ' is-compact' : ''}`}>
      <span className="phx-empty-icon" aria-hidden="true">
        <Icon name={icon} size={compact ? 20 : 24} strokeWidth={1.75} />
      </span>
      <h2>{title}</h2>
      {text ? <p className="phx-mut">{text}</p> : null}
      {children}
      {actionLabel && onAction && (
        <button type="button" className="phx-p" onClick={onAction}>{actionLabel}</button>
      )}
    </div>
  )
}

export function Avatar({ label, size = 'md' }) {
  const text = String(label || '?').trim()
  const initial = text ? text[0].toUpperCase() : '?'
  return (
    <span className={`phx-ava${size === 'sm' ? ' is-sm' : size === 'lg' ? ' is-lg' : ''}`} aria-hidden="true">
      {initial}
    </span>
  )
}
