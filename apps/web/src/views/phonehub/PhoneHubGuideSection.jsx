import { usePhoneHub } from './PhoneHubContext.jsx'
import { Icon } from './PhoneHubIcons.jsx'

function GuideRow({ icon, title, sub, actionLabel, onClick, disabled }) {
  return (
    <div className="phx-row">
      <span className="phx-ico"><Icon name={icon} size={18} strokeWidth={1.7} /></span>
      <div className="phx-t">
        <b>{title}</b>
        <span className="phx-mut">{sub}</span>
      </div>
      <button type="button" className="phx-b phx-btn-sm" onClick={onClick} disabled={disabled}>
        {actionLabel}
      </button>
    </div>
  )
}

export default function PhoneHubGuideSection() {
  const ctx = usePhoneHub()
  const {
    activeDevice, phonePerms, askPermission, navigate, setNotice, appVersion,
  } = ctx

  const features = [
    { label: 'Mirroring', sub: 'Live phone screen', icon: 'screen', go: () => navigate('screen', { screenTab: 'mirror' }) },
    { label: 'Webcam', sub: 'Phone or PC camera', icon: 'camera', go: () => navigate('screen', { screenTab: 'webcam' }) },
    { label: 'Clipboard', sub: 'Copy across devices', icon: 'clipboard', go: () => navigate('share', { shareTab: 'clipboard' }) },
    { label: 'Calls', sub: 'Recents and dialer', icon: 'calls', go: () => navigate('calls') },
    { label: 'Messages', sub: 'SMS and chat apps', icon: 'messages', go: () => navigate('messages') },
    { label: 'Files', sub: 'Browse and transfer', icon: 'files', go: () => navigate('photos', { photoTab: 'files' }) },
    { label: 'Deck', sub: 'One-tap controls', icon: 'deck', go: () => navigate('tools', { toolTab: 'deck' }) },
    { label: 'Remote input', sub: 'Type and keys', icon: 'keyboard', go: () => navigate('screen', { screenTab: 'remote' }) },
    { label: 'Power', sub: 'PC power and radios', icon: 'power', go: () => navigate('tools', { toolTab: 'power' }) },
    { label: 'Automations', sub: 'Rules and alerts', icon: 'tools', go: () => navigate('tools', { toolTab: 'automations' }) },
  ]

  const perms = [
    { key: 'notificationAccess', ask: 'notification_access', title: 'Notifications and replies', desc: 'Mirror Android notifications and reply inline.' },
    { key: 'media', ask: 'media', title: 'Photos and videos', desc: 'Browse albums, thumbnails and downloads.' },
    { key: 'sms', ask: 'sms', title: 'Messages', desc: 'Read and send SMS conversations from this PC.' },
    { key: 'contacts', ask: 'contacts', title: 'Contacts', desc: 'Match names in recents and the dialer.' },
    { key: 'callLog', ask: 'call_log', title: 'Recent calls', desc: 'See incoming, outgoing and missed calls.' },
    { key: 'microphone', ask: 'microphone', title: 'Phone microphone', desc: 'Stream phone mic audio to this PC.' },
    { key: 'camera', ask: 'camera', title: 'Camera', desc: 'Stream phone camera frames to this PC.' },
  ]

  return (
    <div className="phx-view">
      <div className="phx-lay phx-lay--2">
        <div className="phx-col">
          <section className="phx-sec" aria-label="Getting started">
            <div className="phx-hd"><h2>Getting started</h2></div>
            <div className="phx-well">
              <GuideRow
                icon="shield"
                title="Connection check"
                sub="Review diagnostics and device status"
                actionLabel="Run"
                onClick={() => navigate('settings', { settingsCategory: 'Connection & About' })}
              />
              <GuideRow
                icon="qr"
                title="Pair a phone"
                sub={activeDevice ? `${activeDevice.name} is paired` : 'Scan a QR code or enter a code'}
                actionLabel={activeDevice ? 'Pair another' : 'Start'}
                onClick={() => navigate('pair')}
              />
              <GuideRow
                icon="guide"
                title={`Version ${appVersion || ''}`.trim()}
                sub="Current Amethyst build"
                actionLabel="Show"
                onClick={() => setNotice(`Amethyst ${appVersion || 'version unavailable'}`)}
              />
            </div>
          </section>

          <section className="phx-sec" aria-label="Permissions checklist">
            <div className="phx-hd"><h2>Phone permissions</h2></div>
            <div className="phx-well">
              {perms.map((row) => {
                const ok = Boolean(phonePerms?.[row.key])
                return (
                  <div className="phx-row" key={row.key}>
                    <span className="phx-ico" style={{ color: ok ? 'var(--phx-live-ink)' : 'var(--phx-text-faint)' }}>
                      <Icon name={ok ? 'check' : 'shield'} size={18} strokeWidth={1.7} />
                    </span>
                    <div className="phx-t">
                      <b>{row.title}</b>
                      <span className="phx-mut">{row.desc}</span>
                    </div>
                    {ok ? (
                      <span className="phx-chip-tag">Granted</span>
                    ) : (
                      <button
                        type="button"
                        className="phx-b phx-btn-sm"
                        disabled={!activeDevice?.nativeDevice}
                        onClick={() => askPermission(row.ask, `Allow ${row.title.toLowerCase()} in Amethyst.`)}
                      >
                        Prompt phone
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        </div>

        <div className="phx-col">
          <section className="phx-sec" aria-label="Features">
            <div className="phx-hd"><h2>Features</h2></div>
            <div className="phx-tiles">
              {features.map((f) => (
                <button key={f.label} type="button" className="phx-tile" onClick={f.go}>
                  <span className="phx-chip"><Icon name={f.icon} size={20} /></span>
                  <span>
                    <b>{f.label}</b>
                    <span className="phx-mut">{f.sub}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className="phx-sec" aria-label="Advanced tools">
            <div className="phx-hd"><h2>Advanced bridge tools</h2></div>
            <div className="phx-well" style={{ padding: 14 }}>
              <p className="phx-mut" style={{ marginBottom: 8 }}>
                Inspect the native phone bridge and the legacy phone feature catalog in a dedicated panel.
              </p>
              <button type="button" className="phx-b phx-btn-sm" onClick={ctx.openAdvanced}>
                Open advanced tools
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
