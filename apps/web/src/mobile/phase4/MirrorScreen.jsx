import React, { useEffect } from 'react'
import { Check, Eye, EyeOff, Laptop, Smartphone, Video } from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { Phase2Switch } from '../phase2/Phase2Primitives'
import { Phase3Segmented, Phase3SkyShell } from '../phase3/Phase3Chrome'
import { formatDurationClock, formatLiveClock } from './phase4Data'

/**
 * Phone screen mirroring controls (/pc/mirror).
 */
export function MirrorScreen({
  pcName,
  pcConnected,
  session,
  mirror,
  openAppCount,
  onUpdateMirror,
  onUpdatePc,
  onTakeScreenshot,
  onToggleRecording,
  onStopMirror,
  onOpenApps,
  onBack,
  onToast,
}) {
  const [clock, setClock] = React.useState(() => formatLiveClock())

  useEffect(() => {
    const id = setInterval(() => setClock(formatLiveClock()), 30000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    if (!mirror.recording) return undefined
    const id = setInterval(() => {
      onUpdateMirror({ recordingSec: (mirror.recordingSec || 0) + 1 })
    }, 1000)
    return () => clearInterval(id)
  }, [mirror.recording, mirror.recordingSec, onUpdateMirror])

  const statusTone = !pcConnected
    ? 'warn'
    : mirror.live
      ? 'live'
      : 'idle'

  const statusTitle = !pcConnected
    ? `${pcName} is disconnected`
    : mirror.applying
      ? `Applying ${mirror.quality} stream profile`
      : mirror.live
        ? 'Your screen is on the PC'
        : 'Mirroring paused'

  const statusSub = !pcConnected
    ? 'Reconnect PC to resume mirroring'
    : mirror.live
      ? [
          typeof session?.fps === 'number' && session.fps > 0 ? `${session.fps} fps` : null,
          mirror.phoneSound ? 'sound included' : 'muted',
          typeof session?.latencyMs === 'number' ? `${session.latencyMs} ms` : null,
        ].filter(Boolean).join(', ')
      : 'Tap resume to cast your phone screen'

  return (
    <>
      <Phase3SkyShell
        screenName="mirror"
        gradient="files"
        title="Mirroring"
        subtitle={mirror.live ? `Live on ${pcName}, ${clock}` : `Ready for ${pcName}`}
        onBack={onBack}
      >
        <div style={{ paddingTop: 4 }}>
          <div className="m4-hero-counter" aria-label={`Current time ${clock}`}>
            {clock}
          </div>
          <p className="m4-hero-sub">
            {mirror.live ? `${mirror.quality} stream` : 'Preview idle'}
          </p>
        </div>

        <div
          className={`m4-status-card ${
            statusTone === 'warn'
              ? 'm4-status-card--warn'
              : statusTone === 'idle'
                ? 'm4-status-card--idle'
                : ''
          }`}
        >
          <div>
            <p className="m4-status-title">{statusTitle}</p>
            <p className="m4-status-sub">{statusSub}</p>
          </div>
          <AppButton
            variant="plain"
            className="m4-row-pill"
            onClick={() => {
              const next = !mirror.live
              onUpdateMirror({ live: next })
              onUpdatePc?.({ sharingScreen: next })
            }}
          >
            {mirror.live ? 'Pause' : 'Resume'}
          </AppButton>
        </div>

        <Phase3Segmented
          label="Mirror quality"
          value={mirror.quality}
          options={[
            { id: 'Auto', label: 'Quality: Auto' },
            { id: '1080p', label: '1080p' },
            { id: '720p', label: '720p' },
          ]}
          onChange={(q) => {
            onUpdateMirror({ quality: q, applying: true })
            setTimeout(() => onUpdateMirror({ applying: false }), 240)
            onToast?.(`Mirror quality set to ${q}`)
          }}
        />

        <div className="m2-list-card">
          <div className="m2-list-row">
            <div>
              <p className="m2-list-title">Phone sound on PC</p>
              <p className="m2-list-sub">Route media audio through PC speakers</p>
            </div>
            <Phase2Switch
              checked={Boolean(mirror.phoneSound)}
              label="Phone sound on PC"
              onToggle={() => onUpdateMirror({ phoneSound: !mirror.phoneSound })}
            />
          </div>

          <div className="m2-list-row">
            <div>
              <p className="m2-list-title">Darken phone screen</p>
              <p className="m2-list-sub">Save OLED power while mirroring</p>
            </div>
            <Phase2Switch
              checked={Boolean(mirror.darkenScreen)}
              label="Darken phone screen"
              onToggle={() =>
                onUpdateMirror({ darkenScreen: !mirror.darkenScreen })
              }
            />
          </div>

          <div className="m2-list-row">
            <div>
              <p className="m2-list-title">Keep awake</p>
              <p className="m2-list-sub">Prevent lock screen during session</p>
            </div>
            <Phase2Switch
              checked={Boolean(mirror.keepAwake)}
              label="Keep awake"
              onToggle={() => onUpdateMirror({ keepAwake: !mirror.keepAwake })}
            />
          </div>

          <div className="m2-list-row">
            <div>
              <p className="m2-list-title">Screenshot</p>
              <p className="m2-list-sub">
                {mirror.lastScreenshotAt
                  ? 'Saved on PC'
                  : 'Capture phone frame to PC'}
              </p>
            </div>
            <AppButton
              variant="plain"
              className="m4-row-pill"
              onClick={onTakeScreenshot}
            >
              {mirror.lastScreenshotAt ? (
                <>
                  <Check size={14} strokeWidth={2.5} />
                  <span>Saved</span>
                </>
              ) : (
                <span>Take</span>
              )}
            </AppButton>
          </div>

          <div className="m2-list-row">
            <div>
              <p className="m2-list-title">Record</p>
              <p className="m2-list-sub">
                {mirror.recording
                  ? `Recording ${formatDurationClock(mirror.recordingSec)}`
                  : 'Save mirrored video to PC'}
              </p>
            </div>
            <AppButton
              variant="plain"
              className={`m4-row-pill ${mirror.recording ? 'm4-row-pill--primary' : ''}`}
              onClick={onToggleRecording}
            >
              <Video size={14} strokeWidth={2} />
              <span>{mirror.recording ? 'Stop' : 'Start'}</span>
            </AppButton>
          </div>

          <div className="m2-list-row">
            <div>
              <p className="m2-list-title">App windows</p>
              <p className="m2-list-sub">
                {openAppCount} {openAppCount === 1 ? 'app' : 'apps'} open
              </p>
            </div>
            <AppButton
              variant="plain"
              className="m4-row-pill"
              onClick={onOpenApps}
            >
              <Laptop size={14} strokeWidth={2} />
              <span>Manage</span>
            </AppButton>
          </div>

          <div className="m2-list-row">
            <div>
              <p className="m2-list-title">PC keyboard and mouse</p>
              <p className="m2-list-sub">Let {pcName} control this phone</p>
            </div>
            <Phase2Switch
              checked={Boolean(mirror.edgeCrossing)}
              label="PC keyboard and mouse"
              onToggle={() =>
                onUpdateMirror({ edgeCrossing: !mirror.edgeCrossing })
              }
            />
          </div>
        </div>

        <AppButton
          variant="plain"
          className="m3-btn m3-btn--danger-soft"
          onClick={onStopMirror}
        >
          <Smartphone size={16} strokeWidth={2} />
          <span>Stop mirroring</span>
        </AppButton>
      </Phase3SkyShell>

      {mirror.darkenScreen && (
        <div className="m4-darken-overlay" role="dialog" aria-label="Screen darkened">
          <EyeOff size={28} strokeWidth={1.8} />
          <p className="m4-placeholder-title">Phone screen darkened</p>
          <p className="m4-placeholder-sub">
            Mirroring remains active on {pcName}.
          </p>
          <AppButton
            variant="plain"
            className="m4-dark-pill-btn m4-dark-pill-btn--primary"
            onClick={() => onUpdateMirror({ darkenScreen: false })}
          >
            <Eye size={16} strokeWidth={2} />
            <span>Wake phone screen</span>
          </AppButton>
          <AppButton
            variant="plain"
            className="m4-dark-pill-btn"
            onClick={onStopMirror}
          >
            <span>Stop mirroring</span>
          </AppButton>
        </div>
      )}
    </>
  )
}
