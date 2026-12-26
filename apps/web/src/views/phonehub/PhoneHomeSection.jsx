import { useState } from 'react'
import {
  Bell,
  Bluetooth,
  Broadcast,
  Camera,
  Copy,
  Desktop,
  DeviceMobile,
  Flashlight,
  FolderOpen,
  MapPin,
  Moon,
  PaperPlaneTilt,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SpeakerHigh,
  UploadSimple,
  VideoCamera,
  WifiHigh,
} from '@phosphor-icons/react'
import { appendAuthToken, getBase } from '../../api'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'

function formatSecs(sec) {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return '0:00'
  const s = Math.floor(sec)
  const mins = Math.floor(s / 60)
  const rem = s % 60
  return `${mins}:${rem < 10 ? '0' : ''}${rem}`
}

export default function PhoneHomeSection({
  activeDevice,
  devices,
  loading,
  busy,
  pcHostname,
  pingMs,
  phoneStatus,
  phoneControls,
  phonePerms,
  ringing,
  notifications,
  clipHistory,
  sentNotes,
  noteInput,
  setNoteInput,
  photos,
  activityRows,
  transfers,
  media,
  audioState,
  soundPrefs,
  callState,
  setCallState,
  screenPreviewUrl,
  remoteTypeText,
  setRemoteTypeText,
  onSelectSection,
  onSwitchDevice,
  onOpenPair,
  onDisconnect,
  onRefreshDevice,
  onMirrorScreen,
  onOpenCamera,
  onOpenControlModal,
  onOpenFiles,
  onTriggerUpload,
  onRingToggle,
  onMediaAction,
  onMediaSelectPlayer,
  onMediaSeek,
  onPcVolumeChange,
  onTogglePcMute,
  onToggleNativeControl,
  onToggleSpeakerBridge,
  onToggleMicBridge,
  onSoundPrefChange,
  onAskPermission,
  onDismissNotification,
  onReplyNotification,
  onCopyText,
  onSendNote,
  onRemoteType,
  onClearTransfer,
}) {
  const [replyOpenKey, setReplyOpenKey] = useState('')
  const [replyText, setReplyText] = useState('')

  const batteryLevel = typeof phoneStatus?.battery?.level === 'number' ? `${phoneStatus.battery.level}%` : '—'
  const chargingLabel = phoneStatus?.battery?.charging ? 'Charging' : phoneStatus?.connectivity?.type || 'LAN'
  const androidVer = phoneStatus?.android ? `Android ${phoneStatus.android}` : activeDevice?.kind === 'native' ? 'Amethyst Companion' : 'Not paired'
  const latencyLabel = typeof pingMs === 'number' ? `${pingMs} ms` : '—'

  const players = Array.isArray(media?.players) ? media.players : []
  const activePlayer = players.find((p) => p.player === media?.activePlayer) || players[0] || null
  const artworkSrc = activePlayer?.artwork_url
    ? (activePlayer.artwork_url.startsWith('/api/')
      ? appendAuthToken(`${getBase().replace(/\/api$/, '')}${activePlayer.artwork_url}`)
      : activePlayer.artwork_url)
    : ''
  const mediaTitle = activePlayer?.title || media?.title || 'Nothing playing'
  const mediaArtist = activePlayer?.artist || media?.artist || 'No active media'
  const mediaPlaying = activePlayer ? String(activePlayer.status || '').toLowerCase() === 'playing' : Boolean(media?.playing)
  const durationSec = typeof activePlayer?.duration === 'number' ? activePlayer.duration : Number(media?.duration || 0)
  const positionSec = typeof activePlayer?.position === 'number' ? activePlayer.position : Number(media?.position || 0)
  const sinkLabel = media?.default_sink?.description || media?.sink || 'PC Speakers'
  const pcVolume = typeof media?.volume === 'number' ? media.volume : 100

  const speakerOn = Boolean(phoneControls?.speakerOn || audioState?.speakerOn)
  const micOn = Boolean(phoneControls?.micOn || audioState?.micOn)

  return (
    <div className="ph-section-stack">
      {activeDevice?.nativeDevice && phonePerms && (!phonePerms.notificationAccess || !phonePerms.media || !phonePerms.sms) && (
        <div className="nl-notice" role="region" aria-label="Phone permissions needed">
          <span>
            Enable Android permissions for full sync:{' '}
            {[
              !phonePerms.notificationAccess && 'Notifications',
              !phonePerms.media && 'Photos',
              !phonePerms.sms && 'Messages',
              !phonePerms.contacts && 'Contacts',
              !phonePerms.callLog && 'Calls',
            ].filter(Boolean).join(', ')}
          </span>
          <AppButton
            variant="plain"
            className="nl-act"
            disabled={busy}
            onClick={() => onAskPermission('all', 'Enable companion permissions in Amethyst.')}
          >
            Prompt phone
          </AppButton>
        </div>
      )}

      {/* Hero Split: Phone Card + Embedded PC Media Widget */}
      <section className="nl-card ph-hero-card" aria-label="Connected phone overview">
        <div className="ph-hero-split">
          <div className="ph-hero-device">
            <div className="ph-hero-device-badge">
              <DeviceMobile size={24} weight="duotone" />
            </div>
            <div className="ph-hero-device-meta">
              <div className="ph-hero-title-row">
                <h2>{activeDevice ? activeDevice.name : 'Your phone'}</h2>
                <span className={`ph-status-pill${activeDevice?.online ? ' is-live' : ''}`}>
                  {activeDevice ? (activeDevice.online ? 'Connected' : 'Paired') : loading ? 'Checking…' : 'Offline'}
                </span>
              </div>
              <p className="nl-muted">
                {androidVer} · {pcHostname} · {chargingLabel} · <b>{batteryLevel}</b> · {latencyLabel}
              </p>
              <div className="ph-hero-btn-row">
                <AppButton
                  variant="plain"
                  className="nl-soft"
                  onClick={() => {
                    if (devices.length > 1) onSwitchDevice()
                    else if (activeDevice) onRefreshDevice()
                    else onOpenPair()
                  }}
                >
                  {devices.length > 1 ? 'Switch phone' : activeDevice ? 'Sync now' : 'Pair device'}
                </AppButton>
                {activeDevice && (
                  <AppButton variant="plain" className="nl-soft" disabled={busy} onClick={onDisconnect}>
                    Disconnect
                  </AppButton>
                )}
              </div>
            </div>
          </div>

          <div className="ph-hero-media">
            {players.length > 0 && (
              <div className="ph-player-pills">
                {players.slice(0, 4).map((p) => {
                  const sel = (activePlayer?.player || '') === p.player
                  return (
                    <AppButton
                      key={p.player}
                      variant="plain"
                      className={`ph-mini-pill${sel ? ' is-active' : ''}`}
                      onClick={() => onMediaSelectPlayer(p.player)}
                    >
                      {p.app_name || p.player}
                    </AppButton>
                  )
                })}
              </div>
            )}

            <div className="ph-media-row">
              {artworkSrc ? (
                <img src={artworkSrc} alt={mediaTitle} className="ph-media-art" />
              ) : (
                <div className="ph-media-art ph-media-art--empty">
                  <SpeakerHigh size={22} weight="duotone" />
                </div>
              )}
              <div className="ph-media-info">
                <b className="ph-truncate">{mediaTitle}</b>
                <span className="nl-muted ph-truncate">{mediaArtist}</span>
              </div>
              <div className="ph-media-transport">
                <AppButton
                  variant="plain"
                  className="ph-icon-btn"
                  aria-label="Previous track"
                  disabled={busy}
                  onClick={() => onMediaAction('previous', activePlayer?.player)}
                >
                  <SkipBack size={16} weight="fill" />
                </AppButton>
                <AppButton
                  variant="plain"
                  className="ph-icon-btn ph-icon-btn--primary"
                  aria-label={mediaPlaying ? 'Pause' : 'Play'}
                  disabled={busy}
                  onClick={() => onMediaAction(mediaPlaying ? 'pause' : 'play', activePlayer?.player)}
                >
                  {mediaPlaying ? <Pause size={16} weight="fill" /> : <Play size={16} weight="fill" />}
                </AppButton>
                <AppButton
                  variant="plain"
                  className="ph-icon-btn"
                  aria-label="Next track"
                  disabled={busy}
                  onClick={() => onMediaAction('next', activePlayer?.player)}
                >
                  <SkipForward size={16} weight="fill" />
                </AppButton>
              </div>
            </div>

            {durationSec > 0 && (
              <div className="ph-seek-row">
                <span className="ph-time-num">{formatSecs(positionSec)}</span>
                <Input
                  type="range"
                  min={0}
                  max={Math.max(1, Math.round(durationSec))}
                  value={Math.min(Math.round(durationSec), Math.max(0, Math.round(positionSec)))}
                  aria-label="Media playback position"
                  className="ph-slider"
                  onChange={(e) => onMediaSeek(Number(e.target.value), activePlayer?.player)}
                />
                <span className="ph-time-num">{formatSecs(durationSec)}</span>
              </div>
            )}

            <div className="ph-vol-row">
              <AppButton
                variant="plain"
                className="ph-icon-btn"
                aria-label={media?.muted ? 'Unmute PC' : 'Mute PC'}
                onClick={onTogglePcMute}
              >
                <SpeakerHigh size={16} weight={media?.muted ? 'regular' : 'fill'} />
              </AppButton>
              <Input
                type="range"
                min={0}
                max={100}
                value={media?.muted ? 0 : pcVolume}
                aria-label="PC volume"
                className="ph-slider"
                onChange={(e) => onPcVolumeChange(Number(e.target.value))}
              />
              <span className="ph-vol-pct">{media?.muted ? 'Muted' : `${pcVolume}%`}</span>
            </div>
            <div className="ph-sink-caption">{sinkLabel}</div>
          </div>
        </div>

        <div className="ph-quick-strip">
          <AppButton variant="plain" className="ph-quick-tile" disabled={busy} onClick={onMirrorScreen}>
            <Desktop size={18} />
            <span>Mirror screen</span>
          </AppButton>
          <AppButton variant="plain" className="ph-quick-tile" onClick={onTriggerUpload}>
            <UploadSimple size={18} />
            <span>Send files</span>
          </AppButton>
          <AppButton
            variant="plain"
            className="ph-quick-tile"
            onClick={() => {
              const latest = clipHistory[0]?.text || ''
              if (latest) onCopyText(latest)
              else onOpenControlModal()
            }}
          >
            <Copy size={18} />
            <span>Send clipboard</span>
          </AppButton>
          <AppButton variant="plain" className={`ph-quick-tile${ringing ? ' is-active' : ''}`} disabled={busy} onClick={onRingToggle}>
            <Bell size={18} weight={ringing ? 'fill' : 'regular'} />
            <span>{ringing ? 'Stop ring' : 'Find phone'}</span>
          </AppButton>
          <AppButton variant="plain" className="ph-quick-tile" onClick={onOpenFiles}>
            <FolderOpen size={18} />
            <span>Browse PC files</span>
          </AppButton>
        </div>
      </section>

      {callState?.active && (
        <section className="nl-bar nl-call-bar" aria-label="Active call">
          <div style={{ flex: 1, minWidth: 220 }}>
            <b>On a call{callState.duration ? `, ${callState.duration}` : ''}</b>
            <div style={{ fontSize: 14 }}>{callState.caller || 'Active call'}</div>
          </div>
          <AppButton variant="plain" className="nl-soft" onClick={() => setCallState((p) => ({ ...p, muted: !p?.muted }))}>
            {callState.muted ? 'Unmute' : 'Mute'}
          </AppButton>
          <AppButton variant="plain" className="nl-danger" onClick={() => setCallState(null)}>
            End call
          </AppButton>
        </section>
      )}

      {/* Main Two-Column Content Grid */}
      <div className="ph-home-grid">
        {/* Left/Center Main Stack */}
        <div className="nl-col">
          <section className="nl-card">
            <div className="nl-head">
              <h2>Notifications · {notifications.length}</h2>
              <AppButton variant="plain" className="nl-act" onClick={() => onSelectSection('notifications')}>
                See all
              </AppButton>
            </div>
            {notifications.length === 0 ? (
              <p className="nl-muted">
                {phonePerms && !phonePerms.notificationAccess
                  ? 'Notification Access is off on your phone.'
                  : 'No active notifications. Alerts appear here live.'}
              </p>
            ) : (
              notifications.slice(0, 5).map((n) => (
                <div className="ph-notif-item" key={n.id}>
                  <div className="ph-notif-main">
                    <div className="nl-t">
                      <b>{n.title}</b>
                      <span>{n.app}{n.body ? ` · ${n.body}` : ''}</span>
                    </div>
                    <div className="ph-notif-acts">
                      {n.otp && (
                        <AppButton variant="plain" className="nl-act" onClick={() => onCopyText(n.otp, `Copied ${n.otp}`)}>
                          Copy {n.otp}
                        </AppButton>
                      )}
                      {n.key && (
                        <AppButton
                          variant="plain"
                          className="nl-act"
                          onClick={() => {
                            setReplyOpenKey(replyOpenKey === n.key ? '' : n.key)
                            setReplyText('')
                          }}
                        >
                          Reply
                        </AppButton>
                      )}
                      <AppButton variant="plain" className="nl-act" onClick={() => onDismissNotification(n)}>
                        Dismiss
                      </AppButton>
                    </div>
                  </div>
                  {replyOpenKey === n.key && n.key && (
                    <form
                      className="ph-inline-reply"
                      onSubmit={async (e) => {
                        e.preventDefault()
                        if (!replyText.trim()) return
                        await onReplyNotification(n, replyText.trim())
                        setReplyText('')
                        setReplyOpenKey('')
                      }}
                    >
                      <Input
                        className="nl-input"
                        placeholder={`Reply to ${n.title}…`}
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                      />
                      <AppButton variant="plain" className="nl-dark" type="submit">
                        Send
                      </AppButton>
                    </form>
                  )}
                </div>
              ))
            )}
          </section>

          <div className="nl-grid nl-grid--2">
            <section className="nl-card">
              <div className="nl-head">
                <h2>Phone screen</h2>
                <AppButton variant="plain" className="nl-act" onClick={onMirrorScreen}>Mirror</AppButton>
              </div>
              {screenPreviewUrl ? (
                <img src={screenPreviewUrl} alt="Phone screen capture" className="ph-screen-thumb" />
              ) : (
                <p className="nl-muted">Connect USB (`adb`) or launch Mirror screen for live display window.</p>
              )}
            </section>

            <section className="nl-card">
              <div className="nl-head">
                <h2>Recent photos</h2>
                <AppButton variant="plain" className="nl-act" onClick={() => onSelectSection('photos')}>Open gallery</AppButton>
              </div>
              {photos.length === 0 ? (
                <p className="nl-muted">Open Photos tab to browse albums and thumbnails.</p>
              ) : (
                <div className="ph-mini-photos">
                  {photos.slice(0, 4).map((ph) => (
                    <div key={ph.id} className="ph-mini-photo-cell" onClick={() => onSelectSection('photos')}>
                      {ph.thumbUrl ? <img src={ph.thumbUrl} alt={ph.name} /> : <span>{ph.name}</span>}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <section className="nl-card">
            <div className="nl-head">
              <h2>Chat & transfers</h2>
            </div>
            <form className="nl-bar" onSubmit={onSendNote}>
              <Input
                className="nl-input"
                aria-label="Send clipboard note to phone"
                placeholder="Send a note or link to your phone clipboard…"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
              />
              <AppButton variant="plain" className="nl-dark" type="submit" disabled={busy || !noteInput.trim()}>
                <PaperPlaneTilt size={15} /> Send
              </AppButton>
            </form>
            {sentNotes.slice(0, 2).map((n) => (
              <div className="nl-row" key={n.id}>
                <div className="nl-t"><b>{n.text}</b><span>Sent to phone · {n.time}</span></div>
              </div>
            ))}
            {transfers.slice(0, 2).map((tx) => (
              <div className="nl-row" key={tx.id}>
                <div className="nl-t">
                  <b>{tx.name}</b>
                  <span>{tx.status === 'done' ? 'Sent' : tx.status === 'failed' ? tx.error || 'Failed' : `${tx.progress}%`}</span>
                </div>
                <AppButton variant="plain" className="nl-act" onClick={() => onClearTransfer(tx.id)}>Clear</AppButton>
              </div>
            ))}
          </section>
        </div>

        {/* Right Controls & Timeline Rail */}
        <aside className="nl-col" aria-label="Phone controls and timeline">
          <section className="nl-card">
            <div className="nl-head">
              <h2>Phone controls</h2>
              <AppButton variant="plain" className="nl-act" onClick={onOpenControlModal}>Keys</AppButton>
            </div>
            <div className="ph-toggle-pills">
              <AppButton
                variant="plain"
                className={`ph-ctrl-chip${phoneControls?.dnd ? ' is-on' : ''}`}
                onClick={() => onToggleNativeControl('dnd', !phoneControls?.dnd)}
              >
                <Moon size={16} weight={phoneControls?.dnd ? 'fill' : 'regular'} />
                <span>DND</span>
              </AppButton>
              <AppButton
                variant="plain"
                className={`ph-ctrl-chip${phoneControls?.flashlight ? ' is-on' : ''}`}
                onClick={() => onToggleNativeControl('flashlight', !phoneControls?.flashlight)}
              >
                <Flashlight size={16} weight={phoneControls?.flashlight ? 'fill' : 'regular'} />
                <span>Torch</span>
              </AppButton>
              <AppButton
                variant="plain"
                className={`ph-ctrl-chip${phoneControls?.wifi ? ' is-on' : ''}`}
                onClick={() => onToggleNativeControl('wifi', !phoneControls?.wifi)}
              >
                <WifiHigh size={16} />
                <span>Wi-Fi</span>
              </AppButton>
              <AppButton
                variant="plain"
                className={`ph-ctrl-chip${phoneControls?.bluetooth ? ' is-on' : ''}`}
                onClick={() => onToggleNativeControl('bluetooth', !phoneControls?.bluetooth)}
              >
                <Bluetooth size={16} />
                <span>BT</span>
              </AppButton>
              <AppButton
                variant="plain"
                className={`ph-ctrl-chip${phoneControls?.location ? ' is-on' : ''}`}
                onClick={() => onRefreshDevice()}
              >
                <MapPin size={16} />
                <span>Location</span>
              </AppButton>
              <AppButton
                variant="plain"
                className={`ph-ctrl-chip${phoneStatus?.connectivity?.type === 'WIFI' ? ' is-on' : ''}`}
                onClick={() => onRefreshDevice()}
              >
                <Broadcast size={16} />
                <span>{phoneStatus?.connectivity?.type || 'Network'}</span>
              </AppButton>
            </div>

            <div className="ph-audio-rows">
              <div className="ph-switch-row">
                <div>
                  <b>Phone as speaker</b>
                  <span className="nl-muted">Play PC audio on this phone</span>
                </div>
                <AppButton
                  variant="plain"
                  className={`ph-pill-switch${speakerOn ? ' is-on' : ''}`}
                  aria-pressed={speakerOn}
                  onClick={() => onToggleSpeakerBridge(!speakerOn)}
                >
                  {speakerOn ? 'On' : 'Off'}
                </AppButton>
              </div>
              <div className="ph-switch-row">
                <div>
                  <b>Use phone microphone</b>
                  <span className="nl-muted">Send phone mic audio to PC</span>
                </div>
                <AppButton
                  variant="plain"
                  className={`ph-pill-switch${micOn ? ' is-on' : ''}`}
                  aria-pressed={micOn}
                  onClick={() => onToggleMicBridge(!micOn)}
                >
                  {micOn ? 'On' : 'Off'}
                </AppButton>
              </div>
              <div className="ph-switch-row">
                <div>
                  <b>Phone sound on this PC</b>
                  <span className="nl-muted">Play notification chimes here</span>
                </div>
                <AppButton
                  variant="plain"
                  className={`ph-pill-switch${soundPrefs?.enabled ? ' is-on' : ''}`}
                  aria-pressed={Boolean(soundPrefs?.enabled)}
                  onClick={() => onSoundPrefChange({ enabled: !soundPrefs?.enabled })}
                >
                  {soundPrefs?.enabled ? 'On' : 'Off'}
                </AppButton>
              </div>
              <div className="ph-vol-row">
                <span className="nl-muted" style={{ fontSize: 12 }}>Chime vol</span>
                <Input
                  type="range"
                  min={0}
                  max={100}
                  value={typeof soundPrefs?.volume === 'number' ? soundPrefs.volume : 100}
                  aria-label="Phone notification volume"
                  className="ph-slider"
                  onChange={(e) => onSoundPrefChange({ volume: Number(e.target.value) })}
                />
                <span className="ph-vol-pct">{typeof soundPrefs?.volume === 'number' ? soundPrefs.volume : 100}%</span>
              </div>
            </div>

            <div className="nl-tiles nl-tiles--2" style={{ marginTop: 14 }}>
              <AppButton variant="plain" className="nl-soft" onClick={() => onOpenCamera('phone')}>
                <Camera size={16} /> Continuity Cam
              </AppButton>
              <AppButton variant="plain" className="nl-soft" onClick={() => onOpenCamera('pc')}>
                <VideoCamera size={16} /> Webcam preview
              </AppButton>
            </div>

            <form className="nl-bar" style={{ marginTop: 14 }} onSubmit={onRemoteType}>
              <Input
                className="nl-input"
                aria-label="Type on phone"
                placeholder="Type on phone…"
                value={remoteTypeText}
                onChange={(e) => setRemoteTypeText(e.target.value)}
              />
              <AppButton variant="plain" className="nl-dark" type="submit" disabled={!remoteTypeText.trim()}>
                Send
              </AppButton>
            </form>
          </section>

          <section className="nl-card">
            <div className="nl-head">
              <h2>Timeline & clipboard</h2>
              <AppButton variant="plain" className="nl-act" onClick={onRefreshDevice}>Refresh</AppButton>
            </div>
            {clipHistory.slice(0, 2).map((c) => (
              <div className="nl-row" key={c.id}>
                <div className="nl-t">
                  <b>{c.text.slice(0, 64)}</b>
                  <span>{c.subtitle}</span>
                </div>
                <AppButton variant="plain" className="nl-act" onClick={() => onCopyText(c.text)}>
                  Copy
                </AppButton>
              </div>
            ))}
            {activityRows.slice(0, 4).map((act) => (
              <div className="nl-row" key={act.id}>
                <div className="nl-t">
                  <b>{act.title}</b>
                  <span>{act.timeLabel}</span>
                </div>
                <span className="nl-muted">{act.actionLabel}</span>
              </div>
            ))}
          </section>
        </aside>
      </div>
    </div>
  )
}
