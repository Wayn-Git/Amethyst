import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, getBase } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState, Switch } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'

export const DEFAULT_RULES = [
  { id: 'rule-away', trigger: 'disconnect', action: 'lock', label: 'Phone moves away', desc: 'Lock this PC', enabled: false },
  { id: 'rule-battery', trigger: 'battery_low', action: 'alert', label: 'Battery low', desc: 'Show an alert', threshold: 20, enabled: true },
  { id: 'rule-connect', trigger: 'connect', action: 'unmute', label: 'Phone connects', desc: 'Unmute this PC', enabled: false },
]

const TRIGGERS = [
  { id: 'disconnect', label: 'Phone moves away', desc: 'Phone disconnects' },
  { id: 'battery_low', label: 'Battery low', desc: 'Battery at or below threshold' },
  { id: 'connect', label: 'Phone connects', desc: 'Phone reconnects' },
]

const RULE_ACTIONS = [
  { id: 'lock', label: 'Lock this PC', desc: 'Asks for confirmation' },
  { id: 'alert', label: 'Show an alert', desc: 'In-app alert' },
  { id: 'unmute', label: 'Unmute this PC', desc: 'Unmutes PC output' },
  { id: 'mute', label: 'Mute this PC', desc: 'Mutes PC output' },
]

const TRIGGER_ICON = {
  disconnect: 'phone_off',
  battery_low: 'shield',
  connect: 'refresh',
}

function Row({ icon, title, sub, children, borderTop = true }) {
  return (
    <div className="phx-row" style={borderTop ? undefined : { borderTop: 0 }}>
      {icon && <span className="phx-ico"><Icon name={icon} size={18} strokeWidth={1.7} /></span>}
      <div className="phx-t">
        <b>{title}</b>
        {sub ? <span className="phx-mut">{sub}</span> : null}
      </div>
      {children}
    </div>
  )
}

function AutomationsTab() {
  const ctx = usePhoneHub()
  const { uiPrefs, updateUiPrefs, setNotice } = ctx
  const rules = Array.isArray(uiPrefs.rules) && uiPrefs.rules.length > 0 ? uiPrefs.rules : DEFAULT_RULES
  const [newTrigger, setNewTrigger] = useState('battery_low')
  const [newAction, setNewAction] = useState('alert')
  const [threshold, setThreshold] = useState(20)

  const setRules = (next) => updateUiPrefs({ rules: next })

  const toggleRule = (id, enabled) => {
    setRules(rules.map((r) => (r.id === id ? { ...r, enabled } : r)))
  }

  const removeRule = (id) => {
    const next = rules.filter((r) => r.id !== id)
    setRules(next.length > 0 ? next : DEFAULT_RULES)
  }

  const addRule = () => {
    const trigger = TRIGGERS.find((t) => t.id === newTrigger) || TRIGGERS[1]
    const action = RULE_ACTIONS.find((a) => a.id === newAction) || RULE_ACTIONS[0]
    const rule = {
      id: `rule-${Date.now().toString(36)}`,
      trigger: trigger.id,
      action: action.id,
      label: trigger.label,
      desc: action.label,
      threshold: trigger.id === 'battery_low' ? Math.max(1, Math.min(100, Number(threshold) || 20)) : undefined,
      enabled: true,
    }
    setRules([...rules, rule])
    setNotice('Rule added')
  }

  return (
    <div className="phx-lay phx-lay--wide">
      <section className="phx-sec" aria-label="Automation rules">
        <div className="phx-well">
          {rules.map((rule) => {
            const trigger = TRIGGERS.find((t) => t.id === rule.trigger) || TRIGGERS[0]
            const action = RULE_ACTIONS.find((a) => a.id === rule.action) || RULE_ACTIONS[0]
            const sub = rule.trigger === 'battery_low' && rule.action === 'alert'
              ? `${action.label} below ${Number(rule.threshold) || 20}%`
              : action.label
            return (
              <div className="phx-row" key={rule.id}>
                <span className="phx-ico"><Icon name={TRIGGER_ICON[rule.trigger] || 'tools'} size={18} strokeWidth={1.7} /></span>
                <div className="phx-t">
                  <b>{rule.label || trigger.label}</b>
                  <span className="phx-mut">{sub}</span>
                </div>
                <Switch
                  label={`${rule.label || trigger.label} rule`}
                  checked={Boolean(rule.enabled)}
                  onChange={(next) => toggleRule(rule.id, next)}
                />
                <button
                  type="button"
                  className="phx-icon-btn"
                  aria-label={`Remove ${rule.label || trigger.label} rule`}
                  title="Remove rule"
                  onClick={() => removeRule(rule.id)}
                >
                  <Icon name="trash" size={15} />
                </button>
              </div>
            )
          })}
        </div>
      </section>

      <aside className="phx-col" aria-label="Rule builder">
        <section className="phx-well" style={{ padding: 14 }}>
          <h2 style={{ marginBottom: 8 }}>New rule</h2>
          <p className="phx-gh" style={{ marginTop: 0 }}>When</p>
          <select
            className="phx-inp"
            aria-label="Rule trigger"
            value={newTrigger}
            onChange={(e) => setNewTrigger(e.target.value)}
            style={{ marginBottom: 8 }}
          >
            {TRIGGERS.map((t) => (
              <option key={t.id} value={t.id}>{t.label}</option>
            ))}
          </select>
          {newTrigger === 'battery_low' && (
            <div className="phx-field">
              <label htmlFor="phx-rule-threshold">Battery threshold (%)</label>
              <input
                id="phx-rule-threshold"
                className="phx-inp"
                type="number"
                min={1}
                max={100}
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
              />
            </div>
          )}
          <p className="phx-gh">Then</p>
          <select
            className="phx-inp"
            aria-label="Rule action"
            value={newAction}
            onChange={(e) => setNewAction(e.target.value)}
            style={{ marginBottom: 10 }}
          >
            {RULE_ACTIONS.map((a) => (
              <option key={a.id} value={a.id}>{a.label}</option>
            ))}
          </select>
          <button type="button" className="phx-p phx-btn-sm" onClick={addRule}>Add rule</button>
        </section>

        <section className="phx-well" style={{ padding: 14 }}>
          <h2 style={{ marginBottom: 6 }}>How rules run</h2>
          <p className="phx-mut">
            Rules are evaluated live while Phone Hub is open using this device’s telemetry. Locking this PC still asks for confirmation.
          </p>
        </section>
      </aside>
    </div>
  )
}

function AgentsApiTab() {
  const ctx = usePhoneHub()
  const {
    activeDevice, updateDevicePermission, copyText, navigate, busy,
  } = ctx
  const navigateApp = useNavigate()
  const [mcpCount, setMcpCount] = useState(null)
  const baseUrl = getBase().startsWith('http') ? getBase() : `${window.location.origin}${getBase()}`

  useEffect(() => {
    let active = true
    api.mcpServersList()
      .then((res) => {
        if (!active) return
        const list = Array.isArray(res) ? res : Array.isArray(res?.servers) ? res.servers : []
        setMcpCount(list.length)
      })
      .catch(() => { if (active) setMcpCount(null) })
    return () => { active = false }
  }, [])

  const perms = activeDevice?.nativeDevice?.permissions || null
  const order = [
    ['phone', 'Phone access', 'Commands, messages, notifications and controls'],
    ['clipboard', 'Clipboard', 'Read and write PC clipboard'],
    ['files', 'Files', 'Browse and transfer files'],
    ['screen', 'Screen', 'View the phone screen'],
    ['webcam', 'Webcam', 'Send camera frames to the PC'],
    ['mic', 'Microphone', 'Stream the phone microphone'],
    ['audio', 'Audio', 'Play PC audio on the phone'],
    ['input', 'Remote input', 'Touch, mouse and keyboard input'],
    ['power', 'Power', 'Lock, sleep and power actions'],
    ['system', 'System', 'Radios, applications and processes'],
    ['terminal', 'Terminal', 'Open terminal sessions'],
    ['agent', 'Agent', 'Agent turns and tools'],
    ['library', 'Library', 'Browse and capture library items'],
    ['dashboard', 'Dashboard', 'Dashboard widgets and data'],
    ['root', 'Elevated', 'Elevated PC actions'],
  ]

  if (!activeDevice) {
    return (
      <EmptyState
        icon="shield"
        title="No device connected"
        text="Pair a phone to manage its device permissions and API access."
        actionLabel="Pair a phone"
        onAction={() => navigate('pair')}
      />
    )
  }

  return (
    <div className="phx-lay phx-lay--wide">
      <section className="phx-sec" aria-label="Device permissions">
        <div className="phx-hd">
          <h2>Device permissions, {activeDevice.name}</h2>
        </div>
        <div className="phx-well">
          {perms ? order.map(([key, label, desc]) => (
            <Row key={key} icon={key === 'root' ? 'shield' : key === 'phone' ? 'phone' : key === 'clipboard' ? 'clipboard' : key === 'screen' ? 'screen' : 'server'} title={label} sub={desc}>
              <Switch
                label={`${label} permission`}
                checked={Boolean(perms[key])}
                disabled={busy || key === 'root'}
                onChange={(next) => updateDevicePermission(key, next)}
              />
            </Row>
          )) : (
            <p className="phx-mut" style={{ padding: '14px 0' }}>
              Device permissions are available for paired Amethyst Android phones.
            </p>
          )}
        </div>
      </section>

      <aside className="phx-col" aria-label="API and integrations">
        <section className="phx-well" style={{ padding: 14 }}>
          <h2 style={{ marginBottom: 8 }}>Local API</h2>
          <div className="phx-kv"><span>Base URL</span><b>{baseUrl}</b></div>
          <div className="phx-kv"><span>Access</span><b>Loopback / paired devices</b></div>
          <div className="phx-kv"><span>MCP servers</span><b>{mcpCount === null ? 'Unavailable' : `${mcpCount} configured`}</b></div>
          <div className="phx-actions-row">
            <button type="button" className="phx-b phx-btn-sm" onClick={() => copyText(baseUrl, 'Copied API base URL')}>
              Copy base URL
            </button>
            <button type="button" className="phx-p phx-btn-sm" onClick={() => navigateApp('/capabilities')}>
              Skills & connectors
            </button>
          </div>
        </section>
        <section className="phx-well" style={{ padding: 14 }}>
          <h2 style={{ marginBottom: 6 }}>Agent gateway</h2>
          <p className="phx-mut">
            Device permission toggles take effect immediately. Tools, MCP servers and connectors are managed in Skills &amp; connectors.
          </p>
        </section>
      </aside>
    </div>
  )
}

function PowerSecurityTab() {
  const ctx = usePhoneHub()
  const {
    pcRadios, togglePcRadio, runPowerAction, apiSettings, updateBackendSetting,
    setError, busy,
  } = ctx
  const [wakeInfo, setWakeInfo] = useState([])
  const [wakeBusy, setWakeBusy] = useState(false)

  const loadWake = useCallback(async () => {
    setWakeBusy(true)
    try {
      const res = await api.remoteWake()
      setWakeInfo(Array.isArray(res?.wake_interfaces) ? res.wake_interfaces : [])
    } catch (err) {
      setError(err.message || 'Could not read Wake-on-LAN interfaces')
    } finally {
      setWakeBusy(false)
    }
  }, [setError])

  useEffect(() => {
    Promise.resolve().then(() => loadWake())
  }, [loadWake])

  return (
    <div className="phx-lay phx-lay--2">
      <section className="phx-sec" aria-label="This PC power">
        <div className="phx-hd"><h2>This PC</h2></div>
        <div className="phx-well">
          <Row icon="lock" title="Lock" sub="Lock this PC now" borderTop={false}>
            <button type="button" className="phx-b phx-btn-sm" onClick={() => runPowerAction('lock', 'Lock PC')}>Lock</button>
          </Row>
          <Row icon="sleep" title="Sleep" sub="Suspend this PC">
            <button type="button" className="phx-b phx-btn-sm" onClick={() => runPowerAction('sleep', 'Sleep PC')}>Sleep</button>
          </Row>
          <Row icon="restart" title="Restart" sub="Reboot this PC after confirmation">
            <button type="button" className="phx-b phx-btn-sm" onClick={() => runPowerAction('reboot', 'Restart PC')}>Restart</button>
          </Row>
          <Row icon="shutdown" title="Shut down" sub="Power off this PC after confirmation">
            <button type="button" className="phx-b phx-btn-sm" onClick={() => runPowerAction('shutdown', 'Shut down PC')}>Shut down</button>
          </Row>
        </div>

        <div className="phx-hd" style={{ marginTop: 14 }}><h2>Quitting</h2></div>
        <div className="phx-well">
          <Row icon="laptop" title="Close to tray" sub="Keep Amethyst running in the tray when the window closes" borderTop={false}>
            <Switch
              label="Close to tray"
              checked={Boolean(apiSettings?.close_to_tray)}
              disabled={busy || apiSettings === null}
              onChange={(next) => updateBackendSetting({ close_to_tray: next })}
            />
          </Row>
          <Row icon="shield" title="Prevent sleep" sub="Inhibit system sleep while Amethyst is running">
            <Switch
              label="Prevent sleep"
              checked={Boolean(apiSettings?.prevent_sleep)}
              disabled={busy || apiSettings === null}
              onChange={(next) => updateBackendSetting({ prevent_sleep: next })}
            />
          </Row>
        </div>
      </section>

      <aside className="phx-col" aria-label="Network and radios">
        <section className="phx-well" style={{ padding: 14 }}>
          <h2 style={{ marginBottom: 8 }}>Radios and network</h2>
          <Row icon="wifi" title="PC Wi-Fi" sub={pcRadios?.wifi_available === false ? 'No Wi-Fi adapter detected' : 'Phone may toggle this radio'} borderTop={false}>
            <Switch
              label="PC Wi-Fi"
              checked={Boolean(pcRadios?.wifi)}
              disabled={busy || pcRadios?.wifi_available === false}
              onChange={(next) => togglePcRadio({ wifi: next })}
            />
          </Row>
          <Row icon="bluetooth" title="PC Bluetooth" sub={pcRadios?.bluetooth_available === false ? 'No Bluetooth adapter detected' : 'Phone may toggle this radio'}>
            <Switch
              label="PC Bluetooth"
              checked={Boolean(pcRadios?.bluetooth)}
              disabled={busy || pcRadios?.bluetooth_available === false}
              onChange={(next) => togglePcRadio({ bluetooth: next })}
            />
          </Row>
        </section>

        <section className="phx-well" style={{ padding: 14 }}>
          <div className="phx-hd" style={{ marginBottom: 6 }}>
            <h2>Wake on LAN</h2>
            <button type="button" className="phx-b phx-btn-sm" disabled={wakeBusy} onClick={loadWake}>
              {wakeBusy ? 'Checking…' : 'Inspect'}
            </button>
          </div>
          {wakeInfo.length === 0 ? (
            <p className="phx-mut">No Wake-on-LAN interfaces were reported.</p>
          ) : (
            wakeInfo.map((row) => (
              <div className="phx-kv" key={row.interface}>
                <span>{row.interface}</span>
                <b>{row.mac}</b>
              </div>
            ))
          )}
        </section>
      </aside>
    </div>
  )
}

function WindowsTrayTab() {
  const ctx = usePhoneHub()
  const {
    uiPrefs, updateUiPrefs, apiSettings, updateBackendSetting, visibleNotifications,
    activeDevice, online, setNotice, copyText,
  } = ctx
  const bridge = typeof window !== 'undefined' ? window.amethystDesktop : null
  const baseUrl = getBase().startsWith('http') ? getBase() : `${window.location.origin}${getBase()}`
  const [trayEnabled, setTrayEnabled] = useState(true)
  const latest = visibleNotifications[0]
  const notifTitle = latest?.title || 'Phone Hub'
  const notifBody = latest?.body || 'Notifications from your phone appear like this.'
  const notifApp = latest?.app || 'Phone'

  const toggleTray = async (next) => {
    setTrayEnabled(next)
    try {
      const res = await bridge?.setTrayEnabled?.(next)
      if (res?.ok === false) throw new Error(res.error || 'Could not update tray')
      setNotice?.(next ? 'Tray icon enabled' : 'Tray icon disabled')
    } catch (err) {
      setTrayEnabled(!next)
      setNotice?.(err.message || 'Could not update tray icon')
    }
  }

  return (
    <div className="phx-lay phx-lay--2">
      <section className="phx-sec" aria-label="Look previews">
        <div className="phx-hd"><h2>How they look</h2></div>
        <div className="phx-srf">
          <div className="phx-toast">
            <span className="phx-appd" style={{ background: 'var(--phx-accent)' }} aria-hidden="true" />
            <div style={{ minWidth: 0 }}>
              <div className="phx-nm" style={{ marginBottom: 2 }}>
                <span>{notifApp}</span>
                <span className="phx-tm" style={{ marginLeft: 'auto' }}>Now</span>
              </div>
              <b>{notifTitle}</b>
              <div className="phx-mut">{notifBody}</div>
            </div>
          </div>
          <div className="phx-cw">
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 12px', fontSize: 'var(--phx-fs-xs)', color: 'var(--phx-text-dim)' }}>
              <span>Call on PC</span><span>×</span>
            </div>
            <div style={{ textAlign: 'center', padding: '4px 12px 16px' }}>
              <span className="phx-ava is-lg" style={{ margin: '0 auto' }} aria-hidden="true">
                {(activeDevice?.name || 'P')[0].toUpperCase()}
              </span>
              <b style={{ display: 'block', fontSize: 'var(--phx-fs-lg)', marginTop: 8 }}>{activeDevice?.name || 'Phone'}</b>
              <span className="phx-mut">{online ? 'Connected' : 'Not connected'}</span>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 12, margin: '10px 0', color: 'var(--phx-text-dim)' }}>
                <Icon name="mute" size={16} />
                <Icon name="send" size={16} />
                <Icon name="keypad" size={16} />
                <Icon name="pause" size={16} />
              </div>
              <button type="button" className="phx-rnd is-red" aria-label="End call preview" style={{ margin: '0 auto' }} disabled>
                <Icon name="calls" size={18} />
              </button>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <span className="phx-isl">
              <span className={`phx-island-dot${online ? ' is-on' : ''}`} aria-hidden="true" />
              {activeDevice ? activeDevice.name : 'No phone'}, {online ? 'connected' : 'offline'}
            </span>
            <div className="phx-toast" style={{ width: 260 }}>
              <span className="phx-chip"><Icon name="sound" size={18} /></span>
              <div style={{ minWidth: 0 }}>
                <b>Now playing</b>
                <div className="phx-mut">{ctx.media?.title || 'Nothing playing'}</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <aside className="phx-col" aria-label="Tray and window settings">
        <section className="phx-well" style={{ padding: 14 }}>
          <h2 style={{ marginBottom: 8 }}>Tray icon and window</h2>
          <Row icon="bell" title="Activity pill in Phone Hub" sub="Show live phone status in the top bar" borderTop={false}>
            <Switch
              label="Activity pill in Phone Hub"
              checked={Boolean(uiPrefs.showIsland)}
              onChange={(next) => updateUiPrefs({ showIsland: next })}
            />
          </Row>
          <Row icon="laptop" title="Tray icon" sub={bridge ? 'Show Amethyst in the system tray' : 'Available in the desktop app'}>
            <Switch
              label="Tray icon"
              checked={trayEnabled}
              disabled={!bridge?.setTrayEnabled}
              onChange={toggleTray}
            />
          </Row>
          <Row icon="shutdown" title="Close to tray" sub="Keep running in the tray when closed">
            <Switch
              label="Close to tray"
              checked={Boolean(apiSettings?.close_to_tray)}
              disabled={!apiSettings}
              onChange={(next) => updateBackendSetting({ close_to_tray: next })}
            />
          </Row>
          <Row icon="sleep" title="Prevent sleep" sub="Inhibit system sleep while running">
            <Switch
              label="Prevent sleep"
              checked={Boolean(apiSettings?.prevent_sleep)}
              disabled={!apiSettings}
              onChange={(next) => updateBackendSetting({ prevent_sleep: next })}
            />
          </Row>
        </section>

        <section className="phx-well" style={{ padding: 14 }}>
          <h2 style={{ marginBottom: 6 }}>System integration</h2>
          <div className="phx-actions-row">
            {bridge?.openLogs && (
              <button type="button" className="phx-b phx-btn-sm" onClick={() => bridge.openLogs()}>
                Open logs
              </button>
            )}
            <button type="button" className="phx-b phx-btn-sm" onClick={() => copyText(baseUrl, 'Copied host API URL')}>
              Copy host API URL
            </button>
            <button
              type="button"
              className="phx-b phx-btn-sm"
              onClick={() => {
                const url = 'https://github.com/Wayn-Git/Amethyst'
                if (bridge?.openExternal) bridge.openExternal(url)
                else window.open(url, '_blank', 'noopener')
              }}
            >
              GitHub
            </button>
          </div>
        </section>
      </aside>
    </div>
  )
}

export default function PhoneHubToolsSection() {
  const { toolTab } = usePhoneHub()
  return (
    <div className="phx-view">
      {toolTab === 'automations' && <AutomationsTab />}
      {toolTab === 'api' && <AgentsApiTab />}
      {toolTab === 'power' && <PowerSecurityTab />}
      {toolTab === 'windows' && <WindowsTrayTab />}
    </div>
  )
}
