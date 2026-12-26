import { useRef, useState } from 'react'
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
    view, navigate, openSearch, homeSearch, setHomeSearch, unreadThreads, activeDevice, online,
    unreadNotifications, phoneStatus, pingMs,
  } = ctx
  const level = Number(phoneStatus?.battery?.level)
  const hasBat = activeDevice && Number.isFinite(level)
  const batPct = hasBat ? Math.max(0, Math.min(100, Math.round(level))) : 0
  const connected = Boolean(activeDevice && online)
  const bars = !connected ? 0 : (pingMs && pingMs > 80 ? 2 : 3)
  const showInlineSearch = view === 'home' && typeof setHomeSearch === 'function'

  return (
    <header className="phx-top">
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

      <div className="phx-top-right">
        <button
          type="button"
          className="phx-dev-pill"
          onClick={() => navigate('pair')}
          title={connected ? `Manage ${activeDevice.name}` : activeDevice ? `${activeDevice.name} offline` : 'Pair a phone'}
        >
          <span className={`phx-top-bars is-${bars}`} aria-hidden="true">
            <i /><i /><i />
          </span>
          <span className="phx-dev-pill-name">{activeDevice ? activeDevice.name : 'Not paired'}</span>
          {hasBat && (
            <>
              <span className="phx-dev-pill-sep" aria-hidden="true" />
              <span className="phx-dev-bat-wrap">
                <span className="phx-dev-bat-icon" aria-hidden="true">
                  <span style={{ transform: `scaleX(${batPct / 100})` }} />
                </span>
                <span className="phx-dev-pill-bat">{batPct}%</span>
              </span>
            </>
          )}
        </button>

        {showInlineSearch ? (
          <div className="phx-top-search-wrap">
            <Icon name="search" size={14} className="phx-top-search-ico" />
            <input
              type="search"
              className="phx-top-search-input"
              placeholder="Search"
              aria-label="Search Phone Hub home"
              value={homeSearch || ''}
              onChange={(e) => setHomeSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && homeSearch) {
                  e.stopPropagation()
                  setHomeSearch('')
                } else if (e.key === 'Enter' && homeSearch?.trim()) {
                  openSearch()
                }
              }}
            />
            {homeSearch ? (
              <button
                type="button"
                className="phx-top-search-clear"
                aria-label="Clear search"
                onClick={() => setHomeSearch('')}
              >
                <Icon name="x" size={12} />
              </button>
            ) : null}
          </div>
        ) : (
          <button
            type="button"
            className="phx-top-search"
            onClick={openSearch}
            aria-label="Search Phone Hub, shortcut Ctrl Alt Space"
          >
            <Icon name="search" size={14} />
            <span>Search</span>
          </button>
        )}

        <button
          type="button"
          className={`phx-top-icon${view === 'notifications' ? ' is-on' : ''}`}
          aria-label={unreadNotifications > 0 ? `Open notifications (${unreadNotifications} unread)` : 'Open notifications'}
          title="Notifications"
          onClick={() => navigate('notifications')}
        >
          <Icon name="bell" size={16} />
          {unreadNotifications > 0 && view !== 'notifications' && (
            <span className="phx-top-icon-dot" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          className={`phx-top-icon${view === 'settings' ? ' is-on' : ''}`}
          aria-label="Preferences"
          title="Settings"
          aria-current={view === 'settings' ? 'page' : undefined}
          onClick={() => navigate('settings')}
        >
          <Icon name="sliders" size={16} />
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

export function NotchSlider({
  value,
  onChange,
  onCommit,
  label,
  title,
  sub,
  icon,
  min = 0,
  max = 100,
  step = 1,
  variant = 'bar',
  ticks = false,
  inline = false,
  formatValue = (v) => `${Math.round(v)}%`,
  formatPreview,
  previewTooltip,
  showValue = true,
  disabled = false,
  className = '',
}) {
  const safeValue = Math.max(min, Math.min(max, Number.isFinite(Number(value)) ? Number(value) : min))
  const ratio = max > min ? (safeValue - min) / (max - min) : 0
  const pct = Math.max(0, Math.min(100, ratio * 100))
  const showTip = previewTooltip ?? (variant === 'scrubber' || typeof formatPreview === 'function')
  const stageRef = useRef(null)
  const latestRef = useRef(safeValue)
  latestRef.current = safeValue
  const [hoverInfo, setHoverInfo] = useState(null)
  const [dragging, setDragging] = useState(false)

  const handleChange = (e) => {
    const next = Number(e.target.value)
    latestRef.current = next
    onChange?.(next)
  }

  const handleCommit = (e) => {
    setDragging(false)
    const raw = e?.currentTarget?.value
    const committed = raw !== undefined ? Number(raw) : latestRef.current
    onCommit?.(Number.isFinite(committed) ? committed : latestRef.current)
  }

  const updateHover = (clientX) => {
    if (!showTip || disabled || !stageRef.current || max <= min) return
    const rect = stageRef.current.getBoundingClientRect()
    if (!rect.width) return
    const r = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    const rawVal = min + r * (max - min)
    const snapped = step > 0 ? Math.round((rawVal - min) / step) * step + min : rawVal
    setHoverInfo({
      pct: r * 100,
      value: Math.max(min, Math.min(max, snapped)),
    })
  }

  const activeTip = showTip && !disabled && (dragging || hoverInfo)
    ? dragging
      ? { pct, value: safeValue }
      : hoverInfo
    : null

  const renderPreviewText = (v) => (formatPreview ? formatPreview(v) : formatValue(v))

  const track = (
    <div
      ref={stageRef}
      className="phx-nslider-stage"
      onPointerMove={(e) => updateHover(e.clientX)}
      onPointerLeave={() => { if (!dragging) setHoverInfo(null) }}
    >
      {activeTip && (
        <div className="phx-nslider-tip" style={{ left: `${Math.max(8, Math.min(92, activeTip.pct))}%` }} aria-hidden="true">
          {renderPreviewText(activeTip.value)}
        </div>
      )}
      <div className={`phx-nslider-track${disabled ? ' is-disabled' : ''}`}>
        <div
          className="phx-nslider-fill"
          style={{ transform: `scaleX(${ratio})` }}
          aria-hidden="true"
        />
        {ticks && (
          <div className="phx-nslider-ticks" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
        )}
        {variant !== 'scrubber' && pct > 4 && (
          <div
            className="phx-nslider-thumb"
            style={{ transform: `translateX(${pct}%)` }}
            aria-hidden="true"
          />
        )}
        <input
          type="range"
          className="phx-nslider-input"
          min={min}
          max={max}
          step={step}
          value={safeValue}
          aria-label={label || title || 'Slider'}
          disabled={disabled}
          onPointerDown={() => setDragging(true)}
          onTouchStart={() => setDragging(true)}
          onChange={handleChange}
          onPointerUp={onCommit ? handleCommit : () => setDragging(false)}
          onTouchEnd={onCommit ? handleCommit : () => setDragging(false)}
          onBlur={() => setDragging(false)}
          onKeyUp={onCommit ? handleCommit : undefined}
        />
      </div>
      {variant === 'scrubber' && !disabled && (hoverInfo || dragging) && (
        <span
          className="phx-nslider-scrub-knob"
          style={{ left: `${pct}%` }}
          aria-hidden="true"
        />
      )}
    </div>
  )

  if (inline) {
    return (
      <div className={`phx-nslider is-inline is-${variant}${disabled ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`}>
        {icon ? <Icon name={icon} size={16} strokeWidth={1.75} /> : null}
        {track}
        {showValue && <span className="phx-nslider-val">{formatValue(safeValue)}</span>}
      </div>
    )
  }

  return (
    <div className={`phx-nslider is-${variant}${disabled ? ' is-disabled' : ''}${className ? ` ${className}` : ''}`}>
      {(title || icon || (showValue && variant !== 'scrubber')) && (
        <div className="phx-nslider-head">
          <span className="phx-nslider-label">
            {icon ? <Icon name={icon} size={16} strokeWidth={1.75} /> : null}
            {title ? <span>{title}</span> : null}
            {sub ? <span className="phx-nslider-sub">{sub}</span> : null}
          </span>
          {showValue && <span className="phx-nslider-val">{formatValue(safeValue)}</span>}
        </div>
      )}
      {track}
    </div>
  )
}

export function RangeInput({ value, onChange, label, min = 0, max = 100, step = 1, disabled = false, ticks = false }) {
  return (
    <NotchSlider
      value={value}
      onChange={onChange}
      label={label}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      variant="compact"
      ticks={ticks}
      showValue={false}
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
