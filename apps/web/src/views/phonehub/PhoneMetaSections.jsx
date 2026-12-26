import {
  Bell,
  Camera,
  CheckCircle,
  Desktop,
  DeviceMobile,
  Flashlight,
  Lock,
  Moon,
  Pause,
  Play,
  SkipForward,
  SpeakerHigh,
  WarningCircle,
} from '@phosphor-icons/react'
import AppButton from '../../components/ui/AppButton.jsx'
import { runHostPowerAction, runNativePhoneCommand } from '../phoneHubClient.js'

export function PhoneDeckSection({
  activeDevice,
  media,
  phoneControls,
  ringing,
  onMediaAction,
  onTogglePcMute,
  onToggleNativeControl,
  onRingToggle,
  onMirrorScreen,
  onNotice,
  onError,
}) {
  const nativeId = activeDevice?.nativeDevice?.id

  const runPower = async (action, label) => {
    try {
      const res = await runHostPowerAction(action)
      onNotice?.(res?.status === 'pending' ? `${label} confirmation requested` : `${label} triggered`)
    } catch (err) {
      onError?.(err.message || `Could not run ${label}`)
    }
  }

  const actions = [
    {
      id: 'playpause',
      label: media?.playing ? 'Pause PC media' : 'Play PC media',
      sub: media?.title || 'Nothing playing',
      Icon: media?.playing ? Pause : Play,
      onClick: () => onMediaAction(media?.playing ? 'pause' : 'play'),
    },
    {
      id: 'next',
      label: 'Next track',
      sub: 'Skip forward on PC',
      Icon: SkipForward,
      onClick: () => onMediaAction('next'),
    },
    {
      id: 'mute',
      label: media?.muted ? 'Unmute PC' : 'Mute PC sound',
      sub: `${media?.volume ?? 100}%`,
      Icon: SpeakerHigh,
      onClick: onTogglePcMute,
    },
    {
      id: 'ring',
      label: ringing ? 'Stop ring' : 'Ring phone',
      sub: activeDevice?.name || 'Phone',
      Icon: Bell,
      onClick: onRingToggle,
    },
    {
      id: 'dnd',
      label: phoneControls?.dnd ? 'DND On' : 'DND Off',
      sub: 'Toggle phone silence',
      Icon: Moon,
      onClick: () => onToggleNativeControl('dnd', !phoneControls?.dnd),
    },
    {
      id: 'torch',
      label: 'Flashlight',
      sub: 'Toggle phone torch',
      Icon: Flashlight,
      onClick: () => onToggleNativeControl('flashlight', !phoneControls?.flashlight),
    },
    {
      id: 'mirror',
      label: 'Mirror phone',
      sub: 'Launch live window',
      Icon: Desktop,
      onClick: onMirrorScreen,
    },
    {
      id: 'lockpc',
      label: 'Lock PC',
      sub: 'Requires approval',
      Icon: Lock,
      onClick: () => runPower('lock', 'Lock PC'),
    },
    {
      id: 'sync',
      label: 'Pull phone clipboard',
      sub: 'Sync latest clip',
      Icon: DeviceMobile,
      onClick: async () => {
        if (!nativeId) return
        try {
          const r = await runNativePhoneCommand(nativeId, 'clipboard.get', {})
          onNotice?.(r?.text ? `Clipboard: ${r.text.slice(0, 40)}` : 'Phone clipboard empty')
        } catch (err) {
          onError?.(err.message)
        }
      },
    },
  ]

  return (
    <section className="nl-card ph-full-section" aria-label="Companion macro deck">
      <div className="nl-head">
        <div>
          <h2>Deck</h2>
          <p className="nl-muted">One-tap shortcuts across your PC and paired phone.</p>
        </div>
      </div>
      <div className="ph-deck-grid">
        {actions.map((act) => {
          const Glyph = act.Icon
          return (
            <AppButton key={act.id} variant="plain" className="ph-deck-tile" onClick={act.onClick}>
              <span className="ph-deck-ico"><Glyph size={20} weight="duotone" /></span>
              <b>{act.label}</b>
              <span className="nl-muted ph-truncate">{act.sub}</span>
            </AppButton>
          )
        })}
      </div>
    </section>
  )
}

export function PhoneGuideSection({ activeDevice, phonePerms, onAskPermission, onOpenPair }) {
  const permRows = [
    { key: 'notificationAccess', ask: 'notification_access', title: 'Notifications & Messaging replies', desc: 'Mirror Android notifications and reply to WhatsApp/Discord inline.' },
    { key: 'media', ask: 'media', title: 'Photos & Videos gallery', desc: 'Browse device albums, thumbnails, and download full-resolution files.' },
    { key: 'sms', ask: 'sms', title: 'SMS threads & composer', desc: 'Read and send SMS conversations cleanly from desktop.' },
    { key: 'contacts', ask: 'contacts', title: 'Contacts directory', desc: 'Match names in Recent Calls and dial or text contacts.' },
    { key: 'callLog', ask: 'call_log', title: 'Recent call log', desc: 'See Today/Yesterday incoming, outgoing, and missed calls.' },
    { key: 'microphone', ask: 'microphone', title: 'Use phone as microphone', desc: 'Stream 24 kHz low-latency voice audio over LAN WebSocket.' },
    { key: 'camera', ask: 'camera', title: 'Continuity Camera & Scanner', desc: 'Stream phone camera frames to PC.' },
  ]

  return (
    <section className="nl-card ph-full-section" aria-label="Setup and permissions guide">
      <div className="nl-head">
        <div>
          <h2>Guide & Permissions</h2>
          <p className="nl-muted">Ensure required Android permissions are granted for full desktop parity.</p>
        </div>
        <AppButton variant="plain" className="nl-dark" onClick={onOpenPair}>Pair / QR</AppButton>
      </div>

      <div className="ph-guide-list">
        {permRows.map((row) => {
          const ok = Boolean(phonePerms?.[row.key])
          return (
            <div key={row.key} className="nl-row">
              <div className="ph-guide-row-left">
                {ok ? <CheckCircle size={18} color="#22c55e" weight="fill" /> : <WarningCircle size={18} color="#f59e0b" weight="fill" />}
                <div className="nl-t">
                  <b>{row.title}</b>
                  <span>{row.desc}</span>
                </div>
              </div>
              {ok ? (
                <span className="ph-status-pill is-live">Granted</span>
              ) : (
                <AppButton
                  variant="plain"
                  className="nl-act"
                  disabled={!activeDevice?.nativeDevice}
                  onClick={() => onAskPermission(row.ask, row.desc)}
                >
                  Prompt phone
                </AppButton>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function PhoneSettingsSection({
  activeDevice,
  devices,
  cardPrefs,
  toggleCardPref,
  onSwitchDevice,
  onOpenPair,
  onDisconnect,
  onOpenAdvanced,
}) {
  return (
    <section className="nl-card ph-full-section" aria-label="Phone hub settings">
      <div className="nl-head">
        <div>
          <h2>Phone Hub Settings</h2>
          <p className="nl-muted">Manage paired phone and bridge diagnostics.</p>
        </div>
        <AppButton variant="plain" className="nl-soft" onClick={onOpenAdvanced}>
          <Camera size={15} /> Advanced bridge tools
        </AppButton>
      </div>

      <div className="ph-settings-grid">
        <div className="ph-settings-block">
          <h3>Paired Device</h3>
          <p className="nl-muted">
            {activeDevice ? `${activeDevice.name} (${activeDevice.online ? 'Online' : 'Paired'})` : 'No device paired'}
          </p>
          <div className="nl-bar" style={{ marginTop: 12 }}>
            <AppButton variant="plain" className="nl-dark" onClick={onOpenPair}>Pair a device</AppButton>
            {devices.length > 1 && (
              <AppButton variant="plain" className="nl-soft" onClick={onSwitchDevice}>Switch phone</AppButton>
            )}
            {activeDevice && (
              <AppButton variant="plain" className="nl-danger" onClick={onDisconnect}>Disconnect</AppButton>
            )}
          </div>
        </div>

        <div className="ph-settings-block">
          <h3>Visible Home Modules</h3>
          <div className="nl-tiles nl-tiles--2" style={{ marginTop: 10 }}>
            {Object.keys(cardPrefs).map((key) => (
              <AppButton
                key={key}
                variant="plain"
                className={`nl-tog${cardPrefs[key] ? ' on' : ''}`}
                onClick={() => toggleCardPref(key)}
              >
                <b style={{ textTransform: 'capitalize' }}>{key}</b>
                <span>{cardPrefs[key] ? 'Visible' : 'Hidden'}</span>
              </AppButton>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}

