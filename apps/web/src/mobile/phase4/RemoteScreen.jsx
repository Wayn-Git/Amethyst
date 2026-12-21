import React, { useEffect, useRef, useState } from 'react'
import { Keyboard, Maximize2, Mic, MousePointerClick, RotateCcw, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { Input } from '../../components/ui/input'
import NotchSlider from '../components/NotchSlider'
import { Phase3Segmented, Phase3SkyShell } from '../phase3/Phase3Chrome'
import { PcKeyboardSheet } from './PcKeyboardSheet'

function MouseButtonIcon({ side = 'left' }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="6" y="3" width="12" height="18" rx="6" />
      <path d="M12 3v7" />
      <path d="M6 10h12" />
      {side === 'left' ? (
        <path d="M7.5 8.5V6.5A3.5 3.5 0 0 1 11 3.5v5h-3.5Z" fill="currentColor" stroke="none" />
      ) : (
        <path d="M13 3.5A3.5 3.5 0 0 1 16.5 6.5v2H13v-5Z" fill="currentColor" stroke="none" />
      )}
    </svg>
  )
}

/**
 * Shared top mode switcher for Remote, Air mouse, and Present.
 */
export function RemoteModeTabs({ mode, onSelectMode }) {
  return (
    <Phase3Segmented
      label="Remote control mode"
      value={mode}
      pillLayoutId="m4-remote-mode-pill"
      options={[
        { id: 'touchpad', label: 'Touchpad' },
        { id: 'air-mouse', label: 'Air mouse' },
        { id: 'present', label: 'Present' },
        { id: 'screen', label: 'Screen' },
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
  onSendDelta,
  onOpenFullScreen,
  onReconnect,
  onBack,
  onToast,
}) {
  const [sheet, setSheet] = useState(null) // 'keyboard' | 'dictate' | null
  const [dictatedText, setDictatedText] = useState('')
  const [touchDot, setTouchDot] = useState({ active: false, x: 50, y: 50 })
  const [draggingLock, setDraggingLock] = useState(false)

  const padRef = useRef(null)
  const pointersRef = useRef(new Map())
  const downTimeRef = useRef(0)
  const dragDistRef = useRef(0)
  const maxPointersRef = useRef(0)
  const remRef = useRef({ x: 0, y: 0, scrollY: 0 })
  const lastTapRef = useRef(0)
  const dragHoldRef = useRef(false)
  const sendDeltaRef = useRef(onSendDelta)

  useEffect(() => {
    sendDeltaRef.current = onSendDelta
  }, [onSendDelta])

  const updateTouchVisual = (clientX, clientY, active) => {
    const rect = padRef.current?.getBoundingClientRect()
    if (!rect || !active) {
      setTouchDot((prev) => (prev.active ? { ...prev, active: false } : prev))
      return
    }
    const x = Math.max(4, Math.min(96, ((clientX - rect.left) / Math.max(1, rect.width)) * 100))
    const y = Math.max(6, Math.min(94, ((clientY - rect.top) / Math.max(1, rect.height)) * 100))
    setTouchDot({ active: true, x, y })
  }

  const handlePointerDown = (e) => {
    if (!pcConnected) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    maxPointersRef.current = Math.max(maxPointersRef.current, pointersRef.current.size)
    if (pointersRef.current.size === 1) {
      const now = Date.now()
      downTimeRef.current = now
      dragDistRef.current = 0
      maxPointersRef.current = 1
      remRef.current = { x: 0, y: 0, scrollY: 0 }
      if (now - lastTapRef.current < 280) {
        dragHoldRef.current = true
        setDraggingLock(true)
        onSendCommand?.('remote.mouseDown', 'left')
      }
    }
    updateTouchVisual(e.clientX, e.clientY, true)
    if (!remote.hintSeen) onUpdateRemote({ hintSeen: true })
  }

  const handlePointerMove = (e) => {
    if (!pcConnected) return
    const prev = pointersRef.current.get(e.pointerId)
    if (!prev) return
    const rawDx = e.clientX - prev.x
    const rawDy = e.clientY - prev.y
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    updateTouchVisual(e.clientX, e.clientY, true)

    dragDistRef.current += Math.hypot(rawDx, rawDy)

    // Two-finger vertical scroll
    if (pointersRef.current.size >= 2) {
      remRef.current.scrollY += rawDy * 0.14
      const steps = Math.trunc(remRef.current.scrollY)
      if (steps !== 0) {
        remRef.current.scrollY -= steps
        onSendCommand?.('remote.scroll', { dx: 0, dy: steps })
      }
      return
    }

    // Single-finger accelerated relative pointer move, sent immediately for lowest latency
    const dist = Math.hypot(rawDx, rawDy)
    const speedScale = Math.max(0.2, (remote.touchpadSpeed || 100) / 100)
    const gain = (dist > 14 ? 1.6 : dist > 5 ? 1.25 : 1.0) * speedScale
    remRef.current.x += rawDx * gain
    remRef.current.y += rawDy * gain
    const dx = Math.trunc(remRef.current.x)
    const dy = Math.trunc(remRef.current.y)
    if (dx !== 0 || dy !== 0) {
      remRef.current.x -= dx
      remRef.current.y -= dy
      sendDeltaRef.current?.(dx, dy)
    }
  }

  const handlePointerUp = (e) => {
    pointersRef.current.delete(e.pointerId)
    if (pointersRef.current.size === 0) {
      updateTouchVisual(0, 0, false)
      const elapsed = Date.now() - downTimeRef.current
      if (dragHoldRef.current) {
        dragHoldRef.current = false
        setDraggingLock(false)
        onSendCommand?.('remote.mouseUp', 'left')
        if (pcConnected && dragDistRef.current < 8 && elapsed < 260) {
          lastTapRef.current = 0
          onSendCommand?.('remote.tapClick', 'Left click')
        }
        return
      }
      if (pcConnected && dragDistRef.current < 10 && elapsed < 320) {
        if (maxPointersRef.current >= 2) {
          lastTapRef.current = 0
          onSendCommand?.('remote.rightClick', 'Right click')
        } else {
          lastTapRef.current = Date.now()
          onSendCommand?.('remote.tapClick', 'Left click')
        }
      }
      maxPointersRef.current = 0
    }
  }

  const openDictate = () => {
    if (permissions?.microphone !== 'granted') {
      onGrantPermission?.('microphone')
    }
    setDictatedText('')
    setSheet('dictate')
    const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)
    if (!SR) {
      onToast?.('Voice recognition unavailable on this WebView — type below')
      return
    }
    try {
      const rec = new SR()
      rec.lang = navigator.language || 'en-US'
      rec.interimResults = true
      rec.maxAlternatives = 1
      rec.onresult = (evt) => {
        const transcript = Array.from(evt.results || [])
          .map((r) => r[0]?.transcript || '')
          .join(' ')
          .trim()
        if (transcript) setDictatedText(transcript)
      }
      rec.onerror = () => {
        onToast?.('Mic speech error — type below to send')
      }
      rec.start()
    } catch {
      onToast?.('Voice recognition unavailable — type below')
    }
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
        >
          <div className="m4-touchpad-meta">
            <span>Touchpad · {session?.transport || 'LAN'}</span>
            <span>{pcConnected ? (typeof session?.latencyMs === 'number' ? `${session.latencyMs} ms` : 'Measuring…') : 'Offline'}</span>
          </div>

          {touchDot.active && (
            <div
              className="m4-touchpad-dot"
              style={{
                left: `${touchDot.x}%`,
                top: `${touchDot.y}%`,
              }}
            />
          )}

          <div className="m4-touchpad-hint">
            {draggingLock
              ? 'Dragging (left button held) · lift to drop'
              : remote.hintSeen
                ? `${pcName} ready · 2× tap & hold to drag · 2-finger tap right-click`
                : 'Move, tap, double-tap & hold to drag, 2-finger scroll'}
          </div>
        </div>

        <div className="m4-click-row">
          <AppButton
            variant="plain"
            className="m4-click-btn"
            disabled={!pcConnected}
            onClick={() => onSendCommand?.('remote.leftClick', 'Left click')}
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
          >
            <MouseButtonIcon side="left" />
            <span>Left click</span>
          </AppButton>
          <AppButton
            variant="plain"
            className="m4-click-btn"
            disabled={!pcConnected}
            onClick={() => onSendCommand?.('remote.rightClick', 'Right click')}
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
          >
            <MouseButtonIcon side="right" />
            <span>Right click</span>
          </AppButton>
        </div>

        <div className="m4-quick-keys" aria-label="Quick shortcuts">
          {[
            { label: 'Esc', cmd: 'remote.key', arg: 'Escape' },
            { label: 'Tab', cmd: 'remote.key', arg: 'Tab' },
            { label: 'Win', cmd: 'remote.key', arg: 'Super' },
            { label: 'Alt+Tab', cmd: 'remote.combo', arg: ['alt', 'tab'] },
          ].map((item) => (
            <AppButton
              key={item.label}
              variant="plain"
              className="m4-quick-key-btn"
              disabled={!pcConnected}
              onClick={() => onSendCommand?.(item.cmd, item.arg)}
            >
              {item.label}
            </AppButton>
          ))}
        </div>

        <div className="m4-range-card">
          <div className="m4-range-head">
            <span>Touchpad speed</span>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span>{remote.touchpadSpeed || 100}%</span>
              <AppButton
                variant="plain"
                className="m4-mini-reset-btn"
                aria-label="Reset touchpad speed"
                disabled={(remote.touchpadSpeed || 100) === 100}
                onClick={() => onUpdateRemote({ touchpadSpeed: 100 })}
              >
                <RotateCcw size={12} strokeWidth={2.2} />
                <span>Reset</span>
              </AppButton>
            </div>
          </div>
          <NotchSlider
            variant="compact"
            ticks
            showValue={false}
            min={30}
            max={160}
            value={remote.touchpadSpeed || 100}
            label="Touchpad speed"
            onChange={(v) => onUpdateRemote({ touchpadSpeed: v })}
          />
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

      <PcKeyboardSheet
        open={sheet === 'keyboard'}
        pcName={pcName}
        pcConnected={pcConnected}
        onSendCommand={onSendCommand}
        onClose={() => setSheet(null)}
      />

      {sheet === 'dictate' && (
        <div
          className="m4-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Voice dictation to PC"
          onClick={() => setSheet(null)}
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
            <p className="m4-status-sub">
              {permissions?.microphone === 'granted'
                ? 'Microphone listening for speech-to-text...'
                : 'Microphone permission needed for live voice dictation.'}
            </p>
            <Input
              value={dictatedText}
              onChange={(e) => setDictatedText(e.target.value)}
              placeholder="Spoken or typed text appears here"
              aria-label="Dictated text"
            />
            <AppButton
              variant="plain"
              className="m3-btn m3-btn--primary"
              onClick={() => {
                if (dictatedText.trim()) onSendCommand?.('remote.dictate', dictatedText.trim())
                setDictatedText('')
                setSheet(null)
              }}
            >
              Send to {pcName}
            </AppButton>
          </div>
        </div>
      )}
    </>
  )
}
