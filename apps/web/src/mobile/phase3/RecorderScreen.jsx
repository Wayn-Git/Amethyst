import { useEffect, useState } from 'react'
import { Check, Mic, Music, Pause, Play, Trash2 } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { formatTimer } from './phase3Data.js'
import { PermissionGateCard, Phase3SkyShell } from './Phase3Chrome.jsx'

export default function RecorderScreen({
  pcName = 'cavelinux',
  pcConnected,
  micPermission = 'allowed',
  recorder,
  onBack,
  onStartRecording,
  onPauseResume,
  onAddMarker,
  onRenameMarker,
  onDeleteMarker,
  onStopAndSend,
  onRequestDiscard,
  onRequestMicPermission,
}) {
  const [renamingMarker, setRenamingMarker] = useState(null)
  const [markerNameDraft, setMarkerNameDraft] = useState('')
  const [playingRec, setPlayingRec] = useState(null)
  const [playPosSec, setPlayPosSec] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)

  const status = recorder?.status || 'idle'
  const elapsedSec = recorder?.elapsedSec || 0
  const markers = recorder?.markers || []
  const earlier = recorder?.earlier || []

  useEffect(() => {
    if (!playingRec || !isPlaying) return undefined
    const id = setInterval(() => {
      setPlayPosSec((prev) => {
        if (prev + 1 >= (playingRec.durationSec || 1)) {
          setIsPlaying(false)
          return playingRec.durationSec || 0
        }
        return prev + 1
      })
    }, 1000)
    return () => clearInterval(id)
  }, [playingRec, isPlaying])

  const subtitle =
    status === 'recording'
      ? `Recording, ${formatTimer(elapsedSec)}`
      : status === 'paused'
        ? `Paused, ${formatTimer(elapsedSec)}`
        : status === 'interrupted'
          ? `Interrupted by call, ${formatTimer(elapsedSec)}`
          : 'Ready to record'

  const isActive = status === 'recording' || status === 'paused' || status === 'interrupted'

  return (
    <Phase3SkyShell
      title="Voice recorder"
      subtitle={subtitle}
      onBack={onBack}
      screenName="recorder"
      rightAction={
        isActive ? (
          <AppButton
            variant="plain"
            className="m2-icon-btn"
            aria-label="Discard recording"
            onClick={onRequestDiscard}
          >
            <Trash2 size={18} strokeWidth={1.8} />
          </AppButton>
        ) : (
          <span className="m3-header-spacer" aria-hidden="true" />
        )
      }
      footer={
        <footer className="m3-bottom-bar">
          {micPermission !== 'allowed' ? (
            <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={onRequestMicPermission}>
              Allow microphone
            </AppButton>
          ) : isActive ? (
            <>
              <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={onAddMarker}>
                Mark
              </AppButton>
              <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={onStopAndSend}>
                Stop and send
              </AppButton>
            </>
          ) : (
            <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={onStartRecording}>
              Start recording
            </AppButton>
          )}
        </footer>
      }
    >
      {micPermission !== 'allowed' && (
        <PermissionGateCard
          title="Microphone permission needed"
          body="Record local voice notes and send them to your PC when stopped."
          denied={micPermission === 'denied'}
          onGrant={onRequestMicPermission}
          onOpenSettings={onRequestMicPermission}
        />
      )}

      {status === 'interrupted' && (
        <div className="m3-banner m3-banner--warn" role="status">
          <Mic size={18} strokeWidth={1.8} color="#8A5A00" style={{ flex: 'none' }} />
          <span className="m3-banner-copy">
            <b>Recording interrupted by a call</b>
            <span>Your partial audio up to {formatTimer(elapsedSec)} is saved locally.</span>
          </span>
        </div>
      )}

      {micPermission === 'allowed' && isActive && (
        <div className="m2-group m3-group">
          <div className="m2-row">
            <AppButton
              variant="plain"
              className={`m2-row-ic${status === 'recording' ? ' m3-rec-pulse' : ''}`}
              aria-label={status === 'recording' ? 'Pause recording' : 'Resume recording'}
              onClick={onPauseResume}
            >
              {status === 'recording' ? <Mic size={18} strokeWidth={1.8} /> : <Pause size={18} strokeWidth={1.8} />}
            </AppButton>
            <span className="m2-row-copy">
              <b>New voice note</b>
              <span>
                {pcConnected ? 'Sends to PC when stopped' : `Saved locally (${pcName} offline)`}
              </span>
            </span>
            <span className="m3-tabular" style={{ fontSize: 12, color: '#5B6270' }} aria-live="off">
              {formatTimer(elapsedSec)}
            </span>
          </div>

          {markers.map((mk) => (
            <div key={mk.id} className="m2-row">
              <span className="m2-row-ic">
                <Check size={18} strokeWidth={1.8} />
              </span>
              <span className="m2-row-copy">
                <b>{mk.label}</b>
                <span className="m3-tabular">{mk.timeLabel}</span>
              </span>
              <AppButton
                variant="plain"
                className="m3-row-trail"
                onClick={() => {
                  setRenamingMarker(mk)
                  setMarkerNameDraft(mk.label)
                }}
              >
                Rename
              </AppButton>
            </div>
          ))}
        </div>
      )}

      <h2 className="m2-section-h2">Earlier</h2>
      {earlier.length === 0 ? (
        <div className="m2-group m3-group" style={{ padding: 20, textAlign: 'center' }}>
          <Music size={24} strokeWidth={1.8} color="#5B6270" style={{ margin: '0 auto 8px' }} />
          <p style={{ fontSize: 15, fontWeight: 600 }}>No saved recordings</p>
          <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
            Voice notes are saved locally first and synced to {pcName}.
          </p>
        </div>
      ) : (
        <div className="m2-group m3-group">
          {earlier.map((rec) => (
            <div key={rec.id} className="m2-row">
              <span className="m2-row-ic">
                <Music size={18} strokeWidth={1.8} />
              </span>
              <span className="m2-row-copy">
                <b>{rec.title}</b>
                <span className="m3-tabular">
                  {rec.durationLabel}, {rec.state === 'on-pc' ? 'on PC' : rec.state === 'failed' ? 'upload failed' : 'queued'}
                </span>
              </span>
              <AppButton
                variant="plain"
                className="m3-row-trail"
                onClick={() => {
                  setPlayingRec(rec)
                  setPlayPosSec(0)
                  setIsPlaying(true)
                }}
              >
                Play
              </AppButton>
            </div>
          ))}
        </div>
      )}

      {renamingMarker && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Rename marker">
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">Rename {renamingMarker.label}</h2>
            <p className="m3-tabular" style={{ fontSize: 12, color: '#5B6270' }}>
              Timestamp {renamingMarker.timeLabel}
            </p>
            <Input
              className="m2-input m3-shell-input"
              value={markerNameDraft}
              aria-label="Marker name"
              onChange={(e) => setMarkerNameDraft(e.target.value)}
            />
            <div className="m3-action-row">
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--danger-soft"
                onClick={() => {
                  onDeleteMarker(renamingMarker.id)
                  setRenamingMarker(null)
                }}
              >
                Delete
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                onClick={() => setRenamingMarker(null)}
              >
                Cancel
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--primary"
                disabled={!markerNameDraft.trim()}
                onClick={() => {
                  onRenameMarker(renamingMarker.id, markerNameDraft.trim())
                  setRenamingMarker(null)
                }}
              >
                Save
              </AppButton>
            </div>
          </div>
        </div>
      )}

      {playingRec && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label={`Playing ${playingRec.title}`}>
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">{playingRec.title}</h2>
            <p className="m3-tabular" style={{ fontSize: 12, color: '#5B6270' }}>
              {formatTimer(playPosSec)} / {formatTimer(playingRec.durationSec)} · Local copy on phone
            </p>
            <div className="m3-progress-track" aria-hidden="true">
              <div
                className="m3-progress-fill"
                style={{
                  transform: `scaleX(${Math.min(1, Math.max(0.02, playPosSec / Math.max(1, playingRec.durationSec)))})`,
                }}
              />
            </div>
            <div className="m3-action-row">
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                onClick={() => {
                  setIsPlaying(false)
                  setPlayingRec(null)
                }}
              >
                Close
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--primary"
                onClick={() => {
                  if (playPosSec >= (playingRec.durationSec || 1)) setPlayPosSec(0)
                  setIsPlaying((p) => !p)
                }}
              >
                {isPlaying ? <Pause size={16} /> : <Play size={16} />}
                <span>{isPlaying ? 'Pause' : 'Play'}</span>
              </AppButton>
            </div>
          </div>
        </div>
      )}
    </Phase3SkyShell>
  )
}

