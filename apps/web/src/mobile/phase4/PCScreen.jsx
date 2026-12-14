import React, { useState } from 'react'
import {
  ChevronLeft,
  Keyboard,
  Monitor,
  Power,
  Tablet,
  Volume2,
  X,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { Input } from '../../components/ui/input'
import { getRemoteScreenStreamUrl } from '../liveBridge'

/**
 * Landscape full-screen PC remote view (/pc/screen, 844x390).
 */
export function PCScreen({
  pcName,
  pcConnected,
  session,
  remote,
  metrics,
  onUpdateRemote,
  onUpdateMetrics,
  onSendCommand,
  onRequestPowerAction,
  onReconnect,
  onBack,
  onToast,
}) {
  const [sheet, setSheet] = useState(null) // 'keyboard' | 'sound' | 'power' | null
  const [textInput, setTextInput] = useState('')
  const [streamFailed, setStreamFailed] = useState(false)
  const streamUrl = pcConnected ? getRemoteScreenStreamUrl() : ''

  return (
    <div className="m4-landscape-screen" data-screen="pc-screen">
      <h1 className="m4-sr-only">PC full screen view on {pcName}</h1>

      <nav className="m4-pc-rail" aria-label="Full screen controls">
        <AppButton
          variant="plain"
          className="m4-pc-rail-btn"
          aria-label="Exit full screen"
          onClick={onBack}
        >
          <ChevronLeft size={20} strokeWidth={2.2} />
        </AppButton>

        <AppButton
          variant="plain"
          className={`m4-pc-rail-btn ${sheet === 'keyboard' ? 'm4-pc-rail-btn--active' : ''}`}
          aria-label="Keyboard"
          onClick={() => setSheet((s) => (s === 'keyboard' ? null : 'keyboard'))}
        >
          <Keyboard size={19} strokeWidth={2} />
        </AppButton>

        <AppButton
          variant="plain"
          className={`m4-pc-rail-btn ${remote.touchDirect ? 'm4-pc-rail-btn--active' : ''}`}
          aria-label="Touch input"
          aria-pressed={remote.touchDirect}
          onClick={() => {
            const next = !remote.touchDirect
            onUpdateRemote({ touchDirect: next })
            onToast?.(next ? 'Direct touch input on' : 'Trackpad mode on')
          }}
        >
          <Tablet size={19} strokeWidth={2} />
        </AppButton>

        <AppButton
          variant="plain"
          className={`m4-pc-rail-btn ${sheet === 'sound' ? 'm4-pc-rail-btn--active' : ''}`}
          aria-label="Sound"
          onClick={() => setSheet((s) => (s === 'sound' ? null : 'sound'))}
        >
          <Volume2 size={19} strokeWidth={2} />
        </AppButton>

        <AppButton
          variant="plain"
          className={`m4-pc-rail-btn ${sheet === 'power' ? 'm4-pc-rail-btn--active' : ''}`}
          aria-label="Power"
          onClick={() => setSheet((s) => (s === 'power' ? null : 'power'))}
        >
          <Power size={19} strokeWidth={2} />
        </AppButton>
      </nav>

      <div
        className="m4-pc-stream-frame"
        style={{ position: 'relative', overflow: 'hidden' }}
        onClick={(e) => {
          if (!pcConnected) return
          const rect = e.currentTarget.getBoundingClientRect()
          const x = Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * 100)
          const y = Math.round(((e.clientY - rect.top) / Math.max(1, rect.height)) * 100)
          onUpdateRemote({ cursorX: x, cursorY: y })
          onSendCommand?.('remote.tapClick', `Tap (${x}%, ${y}%)`)
        }}
      >
        <div className="m4-pc-latency">
          {pcConnected
            ? `${session?.fps || 60} fps · ${session?.latencyMs || 24} ms`
            : 'Connection lost'}
        </div>

        {streamUrl && !streamFailed ? (
          <img
            src={streamUrl}
            alt={`${pcName} screen stream`}
            onError={() => setStreamFailed(true)}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }}
          />
        ) : (
          <>
            <Monitor size={34} strokeWidth={1.7} />
            <p className="m4-placeholder-title" style={{ marginTop: 10 }}>
              {pcConnected
                ? `${pcName} desktop stream (${remote.touchDirect ? 'Direct touch' : 'Trackpad'})`
                : `${pcName} disconnected`}
            </p>
            <p className="m4-placeholder-sub">
              Tap anywhere to send pointer click.
            </p>
          </>
        )}

        {!pcConnected && (
          <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
            <AppButton
              variant="plain"
              className="m4-dark-pill-btn m4-dark-pill-btn--primary"
              onClick={onReconnect}
            >
              Reconnect
            </AppButton>
            <AppButton
              variant="plain"
              className="m4-dark-pill-btn"
              onClick={onBack}
            >
              Exit
            </AppButton>
          </div>
        )}
      </div>

      {sheet === 'keyboard' && (
        <div className="m4-sheet-backdrop" onClick={() => setSheet(null)}>
          <div className="m4-sheet-card" onClick={(e) => e.stopPropagation()}>
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">PC Keyboard</h2>
              <AppButton
                variant="plain"
                className="m3-header-btn"
                aria-label="Close"
                onClick={() => setSheet(null)}
              >
                <X size={18} strokeWidth={2} />
              </AppButton>
            </div>
            <Input
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder="Type text to send"
              aria-label="PC text input"
            />
            <AppButton
              variant="plain"
              className="m3-btn m3-btn--primary"
              onClick={() => {
                if (textInput.trim()) onSendCommand?.('remote.type', textInput.trim())
                setTextInput('')
                setSheet(null)
              }}
            >
              Send
            </AppButton>
          </div>
        </div>
      )}

      {sheet === 'sound' && (
        <div className="m4-sheet-backdrop" onClick={() => setSheet(null)}>
          <div className="m4-sheet-card" onClick={(e) => e.stopPropagation()}>
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">PC Sound · {metrics.volume}%</h2>
              <AppButton
                variant="plain"
                className="m3-header-btn"
                aria-label="Close"
                onClick={() => setSheet(null)}
              >
                <X size={18} strokeWidth={2} />
              </AppButton>
            </div>
            <Input
              type="range"
              min={0}
              max={100}
              value={metrics.volume}
              aria-label="PC sound volume"
              className="m4-range-input"
              onChange={(e) => onUpdateMetrics({ volume: Number(e.target.value) })}
            />
          </div>
        </div>
      )}

      {sheet === 'power' && (
        <div className="m4-sheet-backdrop" onClick={() => setSheet(null)}>
          <div className="m4-sheet-card" onClick={(e) => e.stopPropagation()}>
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">Power actions for {pcName}</h2>
              <AppButton
                variant="plain"
                className="m3-header-btn"
                aria-label="Close"
                onClick={() => setSheet(null)}
              >
                <X size={18} strokeWidth={2} />
              </AppButton>
            </div>
            <div className="m4-tool-row-3">
              <AppButton
                variant="plain"
                className="m4-row-pill"
                onClick={() => {
                  onSendCommand?.('sys.lock', 'Lock')
                  setSheet(null)
                }}
              >
                Lock
              </AppButton>
              <AppButton
                variant="plain"
                className="m4-row-pill"
                onClick={() => {
                  setSheet(null)
                  onRequestPowerAction?.('sleep-pc')
                }}
              >
                Sleep
              </AppButton>
              <AppButton
                variant="plain"
                className="m4-row-pill"
                onClick={() => {
                  setSheet(null)
                  onRequestPowerAction?.('shutdown-pc')
                }}
              >
                Shut down
              </AppButton>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
