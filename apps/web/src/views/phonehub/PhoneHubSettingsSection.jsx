import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { appendAuthToken, api, getBase } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { RangeInput, Segmented, Switch } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { formatSize } from './phonehubUtils.js'

const CATEGORIES = [
  { name: 'Appearance', icon: 'sun', desc: 'Theme, text size and display' },
  { name: 'General', icon: 'settings', desc: 'Window and tray behaviour' },
  { name: 'Devices', icon: 'phone', desc: 'Paired phones and permissions' },
  { name: 'Install on a phone', icon: 'download', desc: 'Android build and USB steps' },
  { name: 'Camera & Audio', icon: 'camera', desc: 'Cameras, chimes and media' },
  { name: 'Notifications', icon: 'bell', desc: 'Pop-ups, codes and app rules' },
  { name: 'Files & Sync', icon: 'files', desc: 'Transfers and shared folder' },
  { name: 'Shortcuts & Rules', icon: 'keyboard', desc: 'Hotkeys and automations' },
  { name: 'AI agents', icon: 'server', desc: 'MCP servers and local API' },
  { name: 'Storage & Privacy', icon: 'shield', desc: 'Clipboard history and timeline' },
  { name: 'Connection & About', icon: 'wifi', desc: 'Doctor, diagnostics and version' },
  { name: 'Updates', icon: 'refresh', desc: 'Check for app updates' },
  { name: 'Community', icon: 'globe', desc: 'Source and releases' },
  { name: 'Report a problem', icon: 'bug', desc: 'Open a GitHub issue' },
]

function SettingRow({ icon, title, sub, children, borderTop = true }) {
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

function openExternalLink(url) {
  const bridge = typeof window !== 'undefined' ? window.amethystDesktop : null
  if (bridge?.openExternal) bridge.openExternal(url)
  else window.open(url, '_blank', 'noopener')
}

function SliderSetting({ value, onCommit, label, format = (v) => `${v}%` }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => { setDraft(value) }, [value])
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 160 }}>
      <div style={{ flex: 1 }}><RangeInput value={draft} onChange={setDraft} label={label} /></div>
      <b className="phx-val" style={{ minWidth: 42, textAlign: 'right' }}>{format(draft)}</b>
      <button type="button" className="phx-b phx-btn-sm" onClick={() => onCommit(draft)}>Apply</button>
    </div>
  )
}

export default function PhoneHubSettingsSection() {
  const ctx = usePhoneHub()
  const {
    settingsCategory, setSettingsCategory, uiPrefs, updateUiPrefs, apiSettings,
    updateBackendSetting, devices, disconnectDevice, unpairDevice, navigate, setNotice, setError,
    copyText, soundPrefs, updateSoundPrefs, notifications,
    refreshShared, refreshTransfers, shared, transfers, clips, clearClipHistory,
    clearTimeline, appVersion, apiHealth, openAdvanced, phonePerms,
  } = ctx
  const navigateApp = useNavigate()
  const bridge = typeof window !== 'undefined' ? window.amethystDesktop : null
  const category = settingsCategory
  const baseUrl = getBase().startsWith('http') ? getBase() : `${window.location.origin}${getBase()}`

  const [catSearch, setCatSearch] = useState('')
  const [trayEnabled, setTrayEnabled] = useState(true)
  const [cameras, setCameras] = useState([])
  const [updateInfo, setUpdateInfo] = useState(null)
  const [updateError, setUpdateError] = useState('')
  const [mcpCount, setMcpCount] = useState(null)
  const [doctorBusy, setDoctorBusy] = useState(false)
  const [doctorResults, setDoctorResults] = useState(null)
  const [doctorAt, setDoctorAt] = useState('')
  const [updateState, setUpdateState] = useState(null)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [problemText, setProblemText] = useState('')
  const [attachDiagnostics, setAttachDiagnostics] = useState(true)
  const [busyDevice, setBusyDevice] = useState('')

  const loadCategoryData = useCallback(async () => {
    if (category === 'Install on a phone') {
      try {
        const info = await api.get('/mobile/update')
        setUpdateInfo(info)
        setUpdateError('')
      } catch (err) {
        setUpdateInfo(null)
        setUpdateError(err.message || 'No Android build published')
      }
    } else if (category === 'Camera & Audio') {
      try {
        const res = await api.remoteCameraList()
        setCameras(Array.isArray(res?.cameras) ? res.cameras : [])
      } catch {
        setCameras([])
      }
    } else if (category === 'AI agents') {
      try {
        const res = await api.mcpServersList()
        const list = Array.isArray(res) ? res : Array.isArray(res?.servers) ? res.servers : []
        setMcpCount(list.length)
      } catch {
        setMcpCount(null)
      }
    }
  }, [category])

  useEffect(() => {
    Promise.resolve().then(() => loadCategoryData())
  }, [loadCategoryData])

  useEffect(() => {
    if (!bridge?.getUpdateState) return undefined
    let active = true
    bridge.getUpdateState().then((state) => { if (active) setUpdateState(state) }).catch(() => {})
    const unsub = bridge.onUpdateStatus?.((state) => { if (active) setUpdateState(state) })
    return () => { active = false; unsub?.() }
  }, [bridge])

  const filteredCategories = useMemo(() => {
    const q = catSearch.trim().toLowerCase()
    if (!q) return CATEGORIES
    return CATEGORIES.filter((c) => `${c.name} ${c.desc}`.toLowerCase().includes(q))
  }, [catSearch])

  const runDoctor = async () => {
    setDoctorBusy(true)
    try {
      const started = performance.now()
      const ping = await api.ping().then(() => true).catch(() => false)
      const pingMs = ping ? Math.max(1, Math.round(performance.now() - started)) : null
      const [phoneState, remoteStatus, deviceList, health] = await Promise.allSettled([
        api.get('/phone/state'),
        api.remoteStatus(),
        api.devices(),
        api.health(),
      ])
      const liveDevices = phoneState.status === 'fulfilled' ? Object.keys(phoneState.value?.devices || {}) : []
      const paired = deviceList.status === 'fulfilled' && Array.isArray(deviceList.value?.devices)
        ? deviceList.value.devices.filter((d) => !d.revoked_at)
        : []
      const host = remoteStatus.status === 'fulfilled' ? remoteStatus.value?.host : null
      const rows = [
        { label: 'Backend API', ok: ping, detail: ping ? `${pingMs} ms` : 'No answer' },
        { label: 'Paired devices', ok: paired.length > 0, detail: paired.length ? `${paired.length} paired` : 'None paired' },
        { label: 'Live phone telemetry', ok: liveDevices.length > 0, detail: liveDevices.length ? `${liveDevices.length} reporting` : 'No telemetry yet' },
        { label: 'Host remote bridge', ok: remoteStatus.status === 'fulfilled', detail: host ? `${host.hostname || 'this PC'}, ${host.os || 'host'}` : 'Status unavailable' },
        { label: 'Backend health', ok: health.status === 'fulfilled', detail: health.status === 'fulfilled' ? `v${health.value?.version || 'unknown'}` : 'Unavailable' },
      ]
      setDoctorResults(rows)
      setDoctorAt(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
      setNotice('Connection check complete')
    } catch (err) {
      setError(err.message || 'Connection check failed')
    } finally {
      setDoctorBusy(false)
    }
  }

  const downloadDiagnostics = () => {
    const payload = {
      generatedAt: new Date().toISOString(),
      appVersion: appVersion || apiHealth?.version || 'unknown',
      apiBase: baseUrl,
      apiSettings: apiSettings || null,
      doctor: doctorResults || null,
      devices: devices.map((d) => ({ id: d.id, name: d.name, kind: d.kind, online: d.online })),
      transfers: transfers.length,
      sharedFiles: Array.isArray(shared?.files) ? shared.files.length : 0,
      sharedNotes: Array.isArray(shared?.notes) ? shared.notes.length : 0,
      phonePermissions: phonePerms || null,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `amethyst-diagnostics-${Date.now()}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setNotice('Diagnostics downloaded')
  }

  const checkUpdates = async () => {
    setCheckingUpdate(true)
    try {
      if (bridge?.checkForUpdates) {
        const state = await bridge.checkForUpdates()
        setUpdateState(state || await bridge.getUpdateState?.())
        setNotice(state?.status === 'available' ? `Update available: ${state.version}` : 'Checked for updates')
      } else {
        const health = await api.health().catch(() => null)
        setDoctorAt(new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
        setNotice(health?.version ? `Backend ${health.version} is current (desktop updates require the app)` : 'Could not check for updates')
      }
    } catch (err) {
      setError(err.message || 'Update check failed')
    } finally {
      setCheckingUpdate(false)
    }
  }

  const openIssue = () => {
    const body = problemText.trim()
    if (!body) {
      setError('Describe the problem first.')
      return
    }
    let text = body
    if (attachDiagnostics) {
      text += `\n\n---\nDiagnostics\nApp: ${appVersion || 'unknown'}\nPlatform: ${navigator.platform || 'unknown'}\nAPI: ${baseUrl}\nPaired devices: ${devices.length}\nRecent doctor: ${doctorResults ? JSON.stringify(doctorResults) : 'not run'}`
    }
    const url = `https://github.com/Wayn-Git/Amethyst/issues/new?body=${encodeURIComponent(text)}`
    openExternalLink(url)
    setNotice('Opened GitHub issue composer')
  }

  const unpair = async (device) => {
    setBusyDevice(device.key || device.id)
    try {
      await (unpairDevice || disconnectDevice)?.(device)
      setNotice(`Unpaired ${device.name}`)
    } catch (err) {
      setError(err.message || 'Could not unpair device')
    } finally {
      setBusyDevice('')
    }
  }

  if (!category) {
    return (
      <div className="phx-view">
        <div className="phx-search-wrap" style={{ marginBottom: 12 }}>
          <Icon name="search" size={16} />
          <input
            className="phx-srch"
            aria-label="Search settings"
            placeholder="Search settings"
            value={catSearch}
            onChange={(e) => setCatSearch(e.target.value)}
          />
        </div>
        <div className="phx-cats">
          {filteredCategories.map((cat) => (
            <button
              key={cat.name}
              type="button"
              className="phx-tile"
              onClick={() => setSettingsCategory(cat.name)}
            >
              <span className="phx-chip"><Icon name={cat.icon} size={20} /></span>
              <span style={{ minWidth: 0 }}>
                <b>{cat.name}</b>
                <span className="phx-mut">{cat.desc}</span>
              </span>
            </button>
          ))}
        </div>
        {filteredCategories.length === 0 && (
          <p className="phx-mut" style={{ padding: '12px 4px' }}>No settings match that search.</p>
        )}
      </div>
    )
  }

  const activeAppRules = uiPrefs.appRules || {}
  const notifApps = Array.from(new Set(notifications.map((n) => n.app || 'Phone'))).sort()
  const currentSize = Number(uiPrefs.textSize) || 100

  return (
    <div className="phx-view">
      <div className="phx-actions-row" style={{ marginBottom: 12 }}>
        <button type="button" className="phx-b phx-btn-sm" onClick={() => setSettingsCategory(null)}>
          <Icon name="back" size={14} /> All settings
        </button>
      </div>

      {category === 'Appearance' && (
        <div className="phx-lay phx-lay--2">
          <section className="phx-sec">
            <div className="phx-hd"><h2>Amethyst appearance</h2></div>
            <div className="phx-well">
              <SettingRow icon="sun" title="Theme and colours" sub="Phone Hub follows the app theme, fonts and accent colour" borderTop={false}>
                <button type="button" className="phx-b phx-btn-sm" onClick={() => navigateApp('/settings?tab=appearance')}>
                  Open Appearance
                </button>
              </SettingRow>
              <SettingRow icon="laptop" title="Text size" sub="Scales text across Phone Hub, sharp at every size">
                <Segmented
                  label="Phone Hub text size"
                  options={[
                    { value: 100, label: '100%' },
                    { value: 110, label: '110%' },
                    { value: 125, label: '125%' },
                    { value: 150, label: '150%' },
                  ]}
                  value={currentSize}
                  onChange={(value) => updateUiPrefs({ textSize: Number(value) })}
                />
              </SettingRow>
            </div>
          </section>
          <aside className="phx-col">
            <section className="phx-well is-plain">
              <h2 style={{ marginBottom: 6 }}>One system</h2>
              <p className="phx-mut">
                Light and dark mode, accent colour and interface fonts come from Amethyst itself, so Phone Hub always matches the rest of the app. Text size only changes type, keeping every glyph sharp.
              </p>
              <div className="phx-actions-row">
                <button type="button" className="phx-b phx-btn-sm" onClick={() => navigateApp('/settings?tab=appearance')}>
                  Theme settings
                </button>
                <button type="button" className="phx-b phx-btn-sm" onClick={() => updateUiPrefs({ textSize: 100 })} disabled={currentSize === 100}>
                  Reset text size
                </button>
              </div>
            </section>
          </aside>
        </div>
      )}

      {category === 'General' && (
        <div className="phx-lay phx-lay--2">
          <section className="phx-sec">
            <div className="phx-well">
              <SettingRow icon="laptop" title="Close to tray" sub="Keep Amethyst running in the tray when the window closes" borderTop={false}>
                <Switch
                  label="Close to tray"
                  checked={Boolean(apiSettings?.close_to_tray)}
                  disabled={!apiSettings}
                  onChange={(next) => updateBackendSetting({ close_to_tray: next })}
                />
              </SettingRow>
              <SettingRow icon="sleep" title="Prevent sleep" sub="Inhibit system sleep while Amethyst is running">
                <Switch
                  label="Prevent sleep"
                  checked={Boolean(apiSettings?.prevent_sleep)}
                  disabled={!apiSettings}
                  onChange={(next) => updateBackendSetting({ prevent_sleep: next })}
                />
              </SettingRow>
              <SettingRow icon="bell" title="Tray icon" sub={bridge?.setTrayEnabled ? 'Show Amethyst in the system tray' : 'Available in the desktop app'}>
                <Switch
                  label="Tray icon"
                  checked={trayEnabled}
                  disabled={!bridge?.setTrayEnabled}
                  onChange={async (next) => {
                    setTrayEnabled(next)
                    try {
                      const res = await bridge.setTrayEnabled(next)
                      if (res?.ok === false) throw new Error(res.error || 'Could not update tray')
                      setNotice?.(next ? 'Tray icon enabled' : 'Tray icon disabled')
                    } catch (err) {
                      setTrayEnabled(!next)
                      setError?.(err.message || 'Could not update tray icon')
                    }
                  }}
                />
              </SettingRow>
            </div>
          </section>
          <aside className="phx-col">
            <section className="phx-well" style={{ padding: 14 }}>
              <h2 style={{ marginBottom: 6 }}>Window behaviour</h2>
              <p className="phx-mut">Close-to-tray and sleep settings are shared with the desktop app and stored by the backend.</p>
            </section>
          </aside>
        </div>
      )}

      {category === 'Devices' && (
        <div className="phx-lay phx-lay--2">
          <section className="phx-sec">
            <div className="phx-well">
              {devices.length === 0 ? (
                <p className="phx-mut" style={{ padding: '14px 0' }}>No devices are paired yet.</p>
              ) : devices.map((device, i) => (
                <SettingRow
                  key={device.key || device.id}
                  icon="phone"
                  title={device.name}
                  sub={`${device.kind === 'native' ? 'Amethyst Android app' : 'Phone link device'}, ${device.online ? 'online' : 'paired'}`}
                  borderTop={i > 0}
                >
                  <button
                    type="button"
                    className="phx-b phx-btn-sm"
                    disabled={busyDevice === (device.key || device.id)}
                    onClick={() => unpair(device)}
                  >
                    {busyDevice === (device.key || device.id) ? 'Unpairing…' : 'Unpair'}
                  </button>
                </SettingRow>
              ))}
            </div>
            <div className="phx-actions-row">
              <button type="button" className="phx-p phx-btn-sm" onClick={() => navigate('pair')}>
                Pair a device
              </button>
              {activeDeviceNative(devices) && (
                <button type="button" className="phx-b phx-btn-sm" onClick={openAdvanced}>
                  Advanced bridge tools
                </button>
              )}
            </div>
          </section>
          <aside className="phx-col">
            <section className="phx-well" style={{ padding: 14 }}>
              <h2 style={{ marginBottom: 6 }}>Device permissions</h2>
              <p className="phx-mut" style={{ marginBottom: 8 }}>
                Grant or revoke each host capability per paired phone. Changes take effect immediately.
              </p>
              <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('tools', { toolTab: 'api' })}>
                Open permission switches
              </button>
            </section>
          </aside>
        </div>
      )}

      {category === 'Install on a phone' && (
        <div className="phx-lay phx-lay--2">
          <section className="phx-sec">
            <div className="phx-well" style={{ padding: 16 }}>
              <h2 style={{ marginBottom: 8 }}>Install over USB</h2>
              {updateInfo ? (
                <>
                  <div className="phx-kv"><span>Android build</span><b>{updateInfo.version} (code {updateInfo.version_code})</b></div>
                  <div className="phx-kv"><span>Size</span><b>{formatSize(updateInfo.size)}</b></div>
                  <div className="phx-kv"><span>SHA-256</span><b style={{ maxWidth: 210, overflowWrap: 'anywhere' }}>{updateInfo.sha256}</b></div>
                  <div className="phx-actions-row">
                    <a
                      className="phx-p phx-btn-sm"
                      style={{ textDecoration: 'none' }}
                      href={appendAuthToken(`${getBase()}/mobile/update/apk`)}
                      download
                    >
                      <Icon name="download" size={15} /> Download APK
                    </a>
                    <button type="button" className="phx-b phx-btn-sm" onClick={loadCategoryData}>Check again</button>
                  </div>
                </>
              ) : (
                <>
                  <p className="phx-mut" style={{ marginBottom: 8 }}>
                    {updateError || 'No Android update has been published on this desktop.'}
                  </p>
                  <button type="button" className="phx-b phx-btn-sm" onClick={loadCategoryData}>Check again</button>
                </>
              )}
            </div>
          </section>
          <aside className="phx-col">
            <section className="phx-well" style={{ padding: 14 }}>
              <h2 style={{ marginBottom: 6 }}>Steps</h2>
              <ol style={{ margin: 0, paddingLeft: 20 }}>
                <li>Download the signed APK from this PC.</li>
                <li>Connect the phone over USB and allow USB debugging.</li>
                <li>Install the APK on the phone, then pair it from the Pair screen.</li>
              </ol>
            </section>
          </aside>
        </div>
      )}

      {category === 'Camera & Audio' && (
        <div className="phx-lay phx-lay--2">
          <section className="phx-sec">
            <div className="phx-well">
              <SettingRow icon="camera" title="Default PC camera" sub="Used by the Webcam tab" borderTop={false}>
                <select
                  className="phx-inp"
                  style={{ width: 190, minHeight: 34, height: 34 }}
                  aria-label="Default PC camera"
                  value={uiPrefs.defaultCamera || cameras[0]?.device || ''}
                  onChange={(e) => updateUiPrefs({ defaultCamera: e.target.value })}
                >
                  {cameras.length === 0 && <option value="">No cameras detected</option>}
                  {cameras.map((c) => (
                    <option key={c.device} value={c.device}>{c.name || c.device}</option>
                  ))}
                </select>
              </SettingRow>
              <SettingRow icon="sound" title="Phone sound on this PC" sub="Play phone notification chimes here">
                <Switch
                  label="Phone sound on this PC"
                  checked={Boolean(soundPrefs?.enabled)}
                  onChange={(next) => updateSoundPrefs({ enabled: next })}
                />
              </SettingRow>
              <SettingRow icon="speaker" title="Notification chime volume" sub="Volume for phone sounds on this PC">
                <SliderSetting
                  value={Number(soundPrefs?.volume ?? 100)}
                  onCommit={(v) => updateSoundPrefs({ volume: v })}
                  label="Notification chime volume"
                />
              </SettingRow>
            </div>
          </section>
          <aside className="phx-col">
            <section className="phx-well" style={{ padding: 14 }}>
              <h2 style={{ marginBottom: 6 }}>Audio and media</h2>
              <p className="phx-mut" style={{ marginBottom: 8 }}>
                Sound routing, PC media controls and microphone mute live in the Screen → Audio tab.
              </p>
              <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('screen', { screenTab: 'audio' })}>
                Open Audio controls
              </button>
            </section>
          </aside>
        </div>
      )}

      {category === 'Notifications' && (
        <div className="phx-lay phx-lay--2">
          <section className="phx-sec">
            <div className="phx-well">
              <SettingRow icon="bell" title="Pop-ups" sub="Show in-app toast pop-ups for new alerts" borderTop={false}>
                <Switch
                  label="Notification pop-ups"
                  checked={uiPrefs.popups !== false}
                  onChange={(next) => updateUiPrefs({ popups: next })}
                />
              </SettingRow>
              <SettingRow icon="clipboard" title="Auto copy one-time codes" sub="Copies new verification codes to this PC clipboard">
                <Switch
                  label="Auto copy one-time codes"
                  checked={uiPrefs.autoCopyOtp !== false}
                  onChange={(next) => updateUiPrefs({ autoCopyOtp: next })}
                />
              </SettingRow>
              <div className="phx-actions-row" style={{ padding: '4px 0 8px' }}>
                <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('notifications')}>
                  Open notification history
                </button>
              </div>
            </div>
          </section>
          <aside className="phx-col">
            <section className="phx-well" style={{ padding: 14 }}>
              <h2 style={{ marginBottom: 8 }}>Per-app rules</h2>
              {notifApps.length === 0 ? (
                <p className="phx-mut">Apps appear here after they send notifications.</p>
              ) : notifApps.map((app) => (
                <div className="phx-row" key={app}>
                  <div className="phx-t"><b>{app}</b></div>
                  <Segmented
                    label={`${app} rule`}
                    options={[
                      { value: 'show', label: 'Show' },
                      { value: 'silent', label: 'Silent' },
                      { value: 'block', label: 'Block' },
                    ]}
                    value={activeAppRules[app] || 'show'}
                    onChange={(value) => updateUiPrefs({ appRules: { ...activeAppRules, [app]: value } })}
                  />
                </div>
              ))}
            </section>
          </aside>
        </div>
      )}

      {category === 'Files & Sync' && (
        <div className="phx-lay phx-lay--2">
          <section className="phx-sec">
            <div className="phx-well">
              <SettingRow icon="download" title="Save location" sub="Phone files and sent files are stored here" borderTop={false}>
                <span className="phx-code">~/Downloads/Amethyst Transfers</span>
              </SettingRow>
              <SettingRow icon="files" title="Transfers" sub={`${transfers.length} file${transfers.length === 1 ? '' : 's'} in the transfer folder`}>
                <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('share', { shareTab: 'transfers' })}>Open transfers</button>
              </SettingRow>
              <SettingRow icon="files" title="Folder sync" sub={`${shared?.folder?.displayPath || '~/Amethyst Synced'}, ${Array.isArray(shared?.files) ? shared.files.length : 0} synced files`}>
                <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('share', { shareTab: 'folders' })}>Open folder sync</button>
              </SettingRow>
              <SettingRow icon="clipboard" title="Notes to phone" sub={`${Array.isArray(shared?.notes) ? shared.notes.length : 0} shared notes`}>
                <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('share', { shareTab: 'chat' })}>Open notes</button>
              </SettingRow>
            </div>
          </section>
          <aside className="phx-col">
            <section className="phx-well" style={{ padding: 14 }}>
              <h2 style={{ marginBottom: 6 }}>Sync now</h2>
              <p className="phx-mut" style={{ marginBottom: 8 }}>Refresh transfers and the shared folder snapshot from the backend.</p>
              <button
                type="button"
                className="phx-b phx-btn-sm"
                onClick={() => { refreshTransfers?.(); refreshShared?.(); setNotice?.('Refreshed files and sync snapshot') }}
              >
                <Icon name="refresh" size={14} /> Refresh files
              </button>
            </section>
          </aside>
        </div>
      )}

      {category === 'Shortcuts & Rules' && (
        <div className="phx-lay phx-lay--2">
          <section className="phx-sec">
            <div className="phx-well">
              <SettingRow icon="search" title="Phone Hub search" sub="Opens Command palette while Phone Hub is open" borderTop={false}>
                <span className="phx-code">Ctrl Alt Space</span>
              </SettingRow>
              <SettingRow icon="keyboard" title="Desktop hotkey" sub="Global launcher shortcut stored by the backend">
                <span className="phx-code">{apiSettings?.hotkey || 'Ctrl+Space'}</span>
              </SettingRow>
              <SettingRow icon="tools" title="Automations" sub={`${(uiPrefs.rules || []).filter((r) => r.enabled).length || 0} active phone rule(s)`}>
                <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('tools', { toolTab: 'automations' })}>Manage rules</button>
              </SettingRow>
              <SettingRow icon="keyboard" title="Paste latest one-time code" sub="Copies the newest verification code from notifications">
                <span className="phx-code">Ctrl Alt V</span>
              </SettingRow>
            </div>
          </section>
          <aside className="phx-col">
            <section className="phx-well" style={{ padding: 14 }}>
              <h2 style={{ marginBottom: 6 }}>More shortcuts</h2>
              <p className="phx-mut" style={{ marginBottom: 8 }}>Global conversation shortcuts and launcher keys are configured in Amethyst Shortcuts.</p>
              <button type="button" className="phx-b phx-btn-sm" onClick={() => navigateApp('/settings?tab=shortcuts')}>
                Open app Shortcuts
              </button>
            </section>
          </aside>
        </div>
      )}

      {category === 'AI agents' && (
        <div className="phx-lay phx-lay--2">
          <section className="phx-sec">
            <div className="phx-well">
              <SettingRow icon="server" title="MCP servers" sub={mcpCount === null ? 'Count unavailable' : `${mcpCount} configured`} borderTop={false}>
                <button type="button" className="phx-p phx-btn-sm" onClick={() => navigateApp('/capabilities')}>
                  Manage connectors
                </button>
              </SettingRow>
              <SettingRow icon="globe" title="Local API" sub={baseUrl}>
                <button type="button" className="phx-b phx-btn-sm" onClick={() => copyText(baseUrl, 'Copied API base URL')}>
                  Copy URL
                </button>
              </SettingRow>
              <SettingRow icon="shield" title="Device permissions" sub="Per-phone capabilities for API and tools">
                <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('tools', { toolTab: 'api' })}>
                  Edit permissions
                </button>
              </SettingRow>
            </div>
          </section>
          <aside className="phx-col">
            <section className="phx-well" style={{ padding: 14 }}>
              <h2 style={{ marginBottom: 6 }}>Amethyst agents</h2>
              <p className="phx-mut">Skills, MCP servers and connectors are configured in the main app. This page controls the phone bridge surfaces they can reach.</p>
            </section>
          </aside>
        </div>
      )}

      {category === 'Storage & Privacy' && (
        <div className="phx-lay phx-lay--2">
          <section className="phx-sec">
            <div className="phx-well">
              <SettingRow icon="clipboard" title="Keep clipboard history" sub="Stores recent clipboard items locally on this PC" borderTop={false}>
                <Switch
                  label="Keep clipboard history"
                  checked={Boolean(uiPrefs.clipboardHistory)}
                  onChange={(next) => updateUiPrefs({ clipboardHistory: next })}
                />
              </SettingRow>
              <SettingRow icon="trash" title="Clear clipboard history" sub={`${clips.length} local clip${clips.length === 1 ? '' : 's'} stored`}>
                <button type="button" className="phx-b phx-btn-sm" onClick={() => { clearClipHistory?.(); setNotice?.('Clipboard history cleared') }}>
                  Clear
                </button>
              </SettingRow>
              <SettingRow icon="clock" title="Activity retention" sub="Older local timeline entries are hidden">
                <Segmented
                  label="Activity retention"
                  options={[
                    { value: 7, label: '7 days' },
                    { value: 30, label: '30 days' },
                    { value: 90, label: '90 days' },
                  ]}
                  value={Number(uiPrefs.activityDays) || 30}
                  onChange={(value) => updateUiPrefs({ activityDays: value })}
                />
              </SettingRow>
              <SettingRow icon="trash" title="Clear timeline" sub="Hides local timeline entries recorded before now">
                <button type="button" className="phx-b phx-btn-sm" onClick={() => { clearTimeline?.(); setNotice?.('Timeline cleared on this PC') }}>
                  Clear
                </button>
              </SettingRow>
            </div>
          </section>
          <aside className="phx-col">
            <section className="phx-well" style={{ padding: 14 }}>
              <h2 style={{ marginBottom: 6 }}>On this device</h2>
              <div className="phx-kv"><span>Phone Hub prefs</span><b>localStorage</b></div>
              <div className="phx-kv"><span>Transfers</span><b>{transfers.length} files</b></div>
              <div className="phx-kv"><span>Synced folder</span><b>{Array.isArray(shared?.files) ? shared.files.length : 0} files</b></div>
            </section>
          </aside>
        </div>
      )}

      {category === 'Connection & About' && (
        <div className="phx-lay phx-lay--2">
          <section className="phx-sec">
            <div className="phx-well is-plain">
              <div className="phx-hd" style={{ marginBottom: 8 }}>
                <h2>Connection Doctor</h2>
                <button type="button" className="phx-p phx-btn-sm" disabled={doctorBusy} onClick={runDoctor}>
                  {doctorBusy ? 'Running…' : 'Run'}
                </button>
              </div>
              {!doctorResults ? (
                <p className="phx-mut">Run a live check of the backend, paired devices, telemetry and remote bridge.</p>
              ) : (
                <>
                  <div className="phx-doctor">
                    {doctorResults.map((row) => (
                      <div className="phx-row" key={row.label} style={{ minHeight: 48 }}>
                        <span className={`phx-ico ${row.ok ? 'is-live' : 'is-stop'}`}>
                          <Icon name={row.ok ? 'check' : 'x'} size={16} strokeWidth={2} />
                        </span>
                        <div className="phx-t"><b>{row.label}</b></div>
                        <span className="phx-mut">{row.detail}</span>
                      </div>
                    ))}
                  </div>
                  {doctorAt && <p className="phx-hint" style={{ marginTop: 8 }}>Last checked at {doctorAt}</p>}
                </>
              )}
            </div>
          </section>
          <aside className="phx-col">
            <section className="phx-well" style={{ padding: 14 }}>
              <div className="phx-hd" style={{ marginBottom: 6 }}>
                <h2>Diagnostics</h2>
                <button type="button" className="phx-b phx-btn-sm" onClick={downloadDiagnostics}>Download JSON</button>
              </div>
              <p className="phx-mut" style={{ marginBottom: 8 }}>A local snapshot of app version, API base, device list and counts. Secrets are not included.</p>
              <div className="phx-actions-row">
                {bridge?.openLogs ? (
                  <button type="button" className="phx-b phx-btn-sm" onClick={() => bridge.openLogs()}>Open logs</button>
                ) : (
                  <span className="phx-mut">Logs are available in the desktop app.</span>
                )}
              </div>
            </section>
            <section className="phx-well" style={{ padding: 14 }}>
              <h2 style={{ marginBottom: 6 }}>About</h2>
              <div className="phx-kv"><span>Version</span><b>{appVersion || apiHealth?.version || 'unknown'}</b></div>
              <div className="phx-kv"><span>API</span><b>{baseUrl}</b></div>
              <div className="phx-kv"><span>Devices</span><b>{devices.length} paired</b></div>
            </section>
          </aside>
        </div>
      )}

      {category === 'Updates' && (
        <div className="phx-lay phx-lay--2">
          <section className="phx-sec">
            <div className="phx-well">
              <SettingRow icon="refresh" title="Check for updates" sub="Uses the desktop updater when available" borderTop={false}>
                <button type="button" className="phx-p phx-btn-sm" disabled={checkingUpdate} onClick={checkUpdates}>
                  {checkingUpdate ? 'Checking…' : 'Check now'}
                </button>
              </SettingRow>
              <SettingRow icon="server" title="Version" sub="Current application version">
                <b>{appVersion || apiHealth?.version || 'unknown'}</b>
              </SettingRow>
              {updateState && (
                <SettingRow icon="download" title="Updater status" sub={updateState.error || `Version ${updateState.version || updateState.currentVersion || ''}`}>
                  <span className="phx-chip-tag">{updateState.status || 'idle'}</span>
                </SettingRow>
              )}
            </div>
          </section>
          <aside className="phx-col">
            <section className="phx-well" style={{ padding: 14 }}>
              <h2 style={{ marginBottom: 6 }}>Android updates</h2>
              <p className="phx-mut">The Android companion build is published from this desktop and served on the local network.</p>
              <div className="phx-actions-row">
                <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('settings', { settingsCategory: 'Install on a phone' })}>
                  Android build
                </button>
              </div>
            </section>
          </aside>
        </div>
      )}

      {category === 'Community' && (
        <div className="phx-lay phx-lay--2">
          <section className="phx-sec">
            <div className="phx-well">
              <SettingRow icon="globe" title="Source and links" sub="GitHub repository" borderTop={false}>
                <button type="button" className="phx-b phx-btn-sm" onClick={() => openExternalLink('https://github.com/Wayn-Git/Amethyst')}>
                  Open
                </button>
              </SettingRow>
              <SettingRow icon="download" title="Releases" sub="Desktop and mobile builds">
                <button type="button" className="phx-b phx-btn-sm" onClick={() => openExternalLink('https://github.com/Wayn-Git/Amethyst/releases')}>
                  Open releases
                </button>
              </SettingRow>
              <SettingRow icon="bug" title="Issues" sub="Report bugs and request features">
                <button type="button" className="phx-b phx-btn-sm" onClick={() => openExternalLink('https://github.com/Wayn-Git/Amethyst/issues')}>
                  Open issues
                </button>
              </SettingRow>
            </div>
          </section>
          <aside className="phx-col">
            <section className="phx-well" style={{ padding: 14 }}>
              <h2 style={{ marginBottom: 6 }}>Amethyst</h2>
              <p className="phx-mut">Amethyst is local-first. Phone Hub connects to your paired devices and the local backend on this machine.</p>
            </section>
          </aside>
        </div>
      )}

      {category === 'Report a problem' && (
        <div className="phx-lay phx-lay--2">
          <section className="phx-sec">
            <div className="phx-well" style={{ padding: 14 }}>
              <h2 style={{ marginBottom: 8 }}>Describe it</h2>
              <textarea
                className="phx-inp"
                style={{ minHeight: 140, marginBottom: 10 }}
                aria-label="Describe the problem"
                placeholder="What happened? What did you expect?"
                value={problemText}
                onChange={(e) => setProblemText(e.target.value)}
              />
              <div className="phx-row" style={{ borderTop: 0, paddingTop: 0 }}>
                <div className="phx-t">
                  <b>Attach diagnostics</b>
                  <span className="phx-mut">Review first before posting</span>
                </div>
                <Switch
                  label="Attach diagnostics"
                  checked={attachDiagnostics}
                  onChange={setAttachDiagnostics}
                />
              </div>
              <div className="phx-actions-row">
                <button type="button" className="phx-p phx-btn-sm" onClick={openIssue}>Open GitHub issue</button>
                <button type="button" className="phx-b phx-btn-sm" onClick={downloadDiagnostics}>Download diagnostics</button>
              </div>
            </div>
          </section>
          <aside className="phx-col">
            <section className="phx-well" style={{ padding: 14 }}>
              <h2 style={{ marginBottom: 6 }}>Privacy</h2>
              <p className="phx-mut">A GitHub issue is only created when you submit the composer on GitHub. Diagnostics stay on this PC until you attach them.</p>
            </section>
          </aside>
        </div>
      )}
    </div>
  )
}

function activeDeviceNative(devices) {
  return devices.some((d) => d.kind === 'native')
}
