import React, { useEffect, useRef, useState } from 'react'
import { Keyboard, Maximize2, Mic, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { Input } from '../../components/ui/input'
import { Phase3Segmented, Phase3SkyShell } from '../phase3/Phase3Chrome'
import { coalescePointerDelta } from './phase4Data'

/**
 * Shared top mode switcher for Remote, Air mouse, and Present.
 */
export function RemoteModeTabs({ mode, onSelectMode }) {
  return (
    <Phase3Segmented
      label="Remote control mode"
      value={mode}
      options={[
        { id: 'touchpad', label: 'Touchpad' },
        { id: 'air-mouse', label: 'Air mouse' },
        { id: 'present', label: 'Present' },
      ]}
      onChange={onSelectMode}
    />
  )
}

/**
 * Touchpad + keyboard + dictation + fullscreen launch (/pc/remote).
 */
export function RemoteScreen({
  pcName,
  pcConnected,
  session,
  remote,
  permissions,
  onGrantPermission,
  onSelectMode,
  onUpdateRemote,
  onSendCommand,
  onOpenFullScreen,
  onReconnect,
  onBack,
  onToast,
}) {
  const [sheet, setSheet] = useState(null) // 'keyboard' | 'dictate' | null
  const [typedText, setTypedText] = useState('')
  const [dictatedText, setDictatedText] = useState('')
  const padRef = useRef(null)
  const lastPtrRef = useRef(null)
  const pendingDeltaRef = useRef(null)
  const rafRef = useRef(null)

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  const flushDelta = () => {
    rafRef.current = null
    const pending = pendingDeltaRef.current
    if (!pending) return
    pendingDeltaRef.current = null
    onUpdateRemote({
      cursorX: Math.max(8, Math.min(92, (remote.cursorX ?? 50) + pending.dx * 0.2)),
      cursorY: Math.max(12, Math.min(88, (remote.cursorY ?? 50) + pending.dy * 0.2)),
      hintSeen: true,
    })
  }

  const handlePointerDown = (e) => {
    if (!pcConnected) return
    lastPtrRef.current = { x: e.clientX, y: e.clientY }
    if (!remote.hintSeen) onUpdateRemote({ hintSeen: true })
  }

  const handlePointerMove = (e) => {
    if (!pcConnected || !lastPtrRef.current) return
    const dx = e.clientX - lastPtrRef.current.x
    const dy = e.clientY - lastPtrRef.current.y
    lastPtrRef.current = { x: e.clientX, y: e.clientY }
    pendingDeltaRef.current = coalescePointerDelta(pendingDeltaRef.current, dx, dy)
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(flushDelta)
    }
  }

  const handlePointerUp = () => {
    lastPtrRef.current = null
  }

  const closeKeyboardSheet = () => {
    setTypedText('')
    setSheet(null)
  }

  const submitTypedText = () => {
    if (!typedText.trim()) return
    onSendCommand?.('remote.type', typedText.trim())
    onToast?.(`Typed on ${pcName}`)
    closeKeyboardSheet()
  }

  const openDictate = () => {
    if (permissions?.microphone !== 'granted') {
      onGrantPermission?.('microphone')
    }
    setDictatedText('Open desktop notes and review sprint checklist')
    setSheet('dictate')
  }

  return (
    <>
      <Phase3SkyShell
        screenName="remote"
        title="Remote"
        subtitle={pcConnected ? `Controlling ${pcName}` : `${pcName} offline`}
        onBack={onBack}
        rightAction={
          <AppButton
            variant="plain"
            className="m3-header-action"
            aria-label="Full screen"
            onClick={onOpenFullScreen}
          >
            <Maximize2 size={15} strokeWidth={2} />
            <span>Screen</span>
          </AppButton>
        }
      >
        <RemoteModeTabs mode="touchpad" onSelectMode={onSelectMode} />

        {!pcConnected && (
          <div className="m4-status-card m4-status-card--warn">
            <div>
              <p className="m4-status-title">PC connection lost</p>
              <p className="m4-status-sub">Touchpad input resumes when {pcName} reconnects.</p>
            </div>
            <AppButton variant="plain" className="m4-row-pill" onClick={onReconnect}>
              Reconnect
            </AppButton>
          </div>
        )}

        <div
          ref={padRef}
          className="m4-touchpad"
          role="application"
          aria-label="PC Touchpad"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onClick={() => {
            if (!pcConnected) return
            onSendCommand?.('remote.tapClick', 'Left click')
          }}
        >
          <div className="m4-touchpad-meta">
            <span>Touchpad · {session?.transport || 'LAN'}</span>
            <span>{pcConnected ? `${session?.latencyMs || 24} ms` : 'Offline'}</span>
          </div>

          <div
            className="m4-touchpad-dot"
            style={{
              left: `${remote.cursorX ?? 50}%`,
              top: `${remote.cursorY ?? 50}%`,
            }}
          />

          <div className="m4-touchpad-hint">
            {remote.hintSeen
              ? `${pcName} cursor ready`
              : 'Move, tap, two-finger scroll'}
          </div>
        </div>

        <div className="m4-click-row">
          <AppButton
            variant="plain"
            className="m4-click-btn"
            disabled={!pcConnected}
            onClick={() => onSendCommand?.('remote.leftClick', 'Left click')}
          >
            Left click
          </AppButton>
          <AppButton
            variant="plain"
            className="m4-click-btn"
            disabled={!pcConnected}
            onClick={() => onSendCommand?.('remote.rightClick', 'Right click')}
          >
            Right click
          </AppButton>
        </div>

        <div className="m4-tool-row-3">
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--ghost"
            onClick={() => setSheet('keyboard')}
          >
            <Keyboard size={16} strokeWidth={2} />
            <span>Keyboard</span>
          </AppButton>
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--ghost"
            onClick={openDictate}
          >
            <Mic size={16} strokeWidth={2} />
            <span>Dictate</span>
          </AppButton>
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--primary"
            onClick={onOpenFullScreen}
          >
            <Maximize2 size={16} strokeWidth={2} />
            <span>Full screen</span>
          </AppButton>
        </div>
      </Phase3SkyShell>

      {sheet === 'keyboard' && (
        <div
          className="m4-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="PC keyboard input"
          onClick={closeKeyboardSheet}
        >
          <div className="m4-sheet-card" onClick={(e) => e.stopPropagation()}>
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">Keyboard to {pcName}</h2>
              <AppButton
                variant="plain"
                className="m3-header-btn"
                aria-label="Close keyboard"
                onClick={closeKeyboardSheet}
              >
                <X size={18} strokeWidth={2} />
              </AppButton>
            </div>
            <Input
              value={typedText}
              onChange={(e) => setTypedText(e.target.value)}
              placeholder="Type text to send to PC"
              aria-label="Text to send to PC"
            />
            <div className="m4-tool-row-3">
              {['Esc', 'Tab', 'Enter'].map((keyName) => (
                <AppButton
                  key={keyName}
                  variant="plain"
                  className="m4-row-pill"
                  onClick={() => onSendCommand?.('remote.key', keyName)}
                >
                  {keyName}
                </AppButton>
              ))}
            </div>
            <div className="m4-click-row">
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--ghost"
                onClick={closeKeyboardSheet}
              >
                Close
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--primary"
                onClick={submitTypedText}
              >
                Send text
              </AppButton>
            </div>
          </div>
        </div>
      )}

      {sheet === 'dictate' && (
        <div
          className="m4-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Voice dictation"
          onClick={() => {
            setDictatedText('')
            setSheet(null)
          }}
        >
          <div className="m4-sheet-card" onClick={(e) => e.stopPropagation()}>
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">Dictate to {pcName}</h2>
              <AppButton
                variant="plain"
                className="m3-header-btn"
                aria-label="Close dictation"
                onClick={() => setSheet(null)}
              >
                <X size={18} strokeWidth={2} />
              </AppButton>
            </div>
            <Input
              value={dictatedText}
              onChange={(e) => setDictatedText(e.target.value)}
              aria-label="Dictated transcript"
            />
            <div className="m4-click-row">
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--ghost"
                onClick={() => {
                  setDictatedText('')
                  setSheet(null)
                }}
              >
                Cancel
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--primary"
                onClick={() => {
                  if (dictatedText.trim()) {
                    onSendCommand?.('remote.type', dictatedText.trim())
                  }
                  setDictatedText('')
                  setSheet(null)
                }}
              >
                Insert text
              </AppButton>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
