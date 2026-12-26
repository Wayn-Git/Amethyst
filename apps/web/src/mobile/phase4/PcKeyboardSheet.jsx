import React, { useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CornerDownLeft, Delete, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { Input } from '../../components/ui/input'

const MODIFIERS = [
  { id: 'ctrl', label: 'Ctrl' },
  { id: 'alt', label: 'Alt' },
  { id: 'shift', label: 'Shift' },
  { id: 'super', label: 'Win' },
]

const SHORTCUTS = [
  { label: 'Ctrl+C', keys: ['ctrl', 'c'] },
  { label: 'Ctrl+V', keys: ['ctrl', 'v'] },
  { label: 'Ctrl+X', keys: ['ctrl', 'x'] },
  { label: 'Ctrl+Z', keys: ['ctrl', 'z'] },
  { label: 'Ctrl+A', keys: ['ctrl', 'a'] },
  { label: 'Ctrl+S', keys: ['ctrl', 's'] },
  { label: 'Ctrl+F', keys: ['ctrl', 'f'] },
  { label: 'Ctrl+T', keys: ['ctrl', 't'] },
  { label: 'Ctrl+W', keys: ['ctrl', 'w'] },
  { label: 'Alt+Tab', keys: ['alt', 'tab'] },
  { label: 'Alt+F4', keys: ['alt', 'f4'] },
  { label: 'Win+Tab', keys: ['super', 'tab'] },
]

export function PcKeyboardSheet({ open, pcName, pcConnected, onSendCommand, onClose }) {
  const [typedText, setTypedText] = useState('')
  const [activeMods, setActiveMods] = useState([])

  if (!open || typeof document === 'undefined') return null

  const toggleMod = (modId) => {
    setActiveMods((prev) => (prev.includes(modId) ? prev.filter((m) => m !== modId) : [...prev, modId]))
  }

  const sendKeyWithMods = (key) => {
    if (!pcConnected) return
    if (activeMods.length > 0) {
      onSendCommand?.('remote.combo', [...activeMods, key])
      setActiveMods([])
    } else {
      onSendCommand?.('remote.key', key)
    }
  }

  const handleLiveChange = (next) => {
    const prev = typedText
    if (pcConnected && next !== prev) {
      let prefix = 0
      const minLen = Math.min(prev.length, next.length)
      while (prefix < minLen && prev[prefix] === next[prefix]) prefix += 1
      const backspaces = prev.length - prefix
      const added = next.slice(prefix)
      for (let i = 0; i < backspaces; i += 1) {
        sendKeyWithMods('Backspace')
      }
      if (added) {
        if (activeMods.length > 0 && added.length === 1) {
          onSendCommand?.('remote.combo', [...activeMods, added.toLowerCase()])
          setActiveMods([])
          setTypedText(prev)
          return
        }
        onSendCommand?.('remote.type', added)
      }
    }
    setTypedText(next)
  }

  const handleClose = () => {
    setTypedText('')
    setActiveMods([])
    onClose?.()
  }

  return createPortal(
    <div
      className="m4-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="PC keyboard input"
      onClick={handleClose}
    >
      <div className="m4-sheet-card" style={{ gap: 10, maxHeight: '86dvh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
        <div className="m4-sheet-head">
          <h2 className="m4-sheet-title">Keyboard · {pcName}</h2>
          <AppButton variant="plain" className="m3-header-btn" aria-label="Close keyboard" onClick={handleClose}>
            <X size={18} strokeWidth={2} />
          </AppButton>
        </div>

        <Input
          autoFocus
          className="m4-sheet-input"
          value={typedText}
          onChange={(e) => handleLiveChange(e.target.value)}
          placeholder={activeMods.length ? `Press key for ${activeMods.join('+')}+...` : `Type live to ${pcName}...`}
          aria-label="Text to type on PC"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              sendKeyWithMods('Return')
              setTypedText('')
            } else if (e.key === 'Backspace' && typedText.length === 0) {
              e.preventDefault()
              sendKeyWithMods('Backspace')
            } else if (e.key === 'Tab') {
              e.preventDefault()
              sendKeyWithMods('Tab')
            } else if (e.key === 'Escape') {
              e.preventDefault()
              sendKeyWithMods('Escape')
            }
          }}
        />

        {/* Sticky Modifiers */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6 }} role="group" aria-label="Modifier keys">
          {MODIFIERS.map((m) => {
            const active = activeMods.includes(m.id)
            return (
              <AppButton
                key={m.id}
                variant="plain"
                className="m4-quick-key-btn"
                aria-pressed={active}
                disabled={!pcConnected}
                onClick={() => toggleMod(m.id)}
                style={active ? { background: '#0A5FE0', color: '#fff', borderColor: '#0A5FE0' } : undefined}
              >
                {m.label}
              </AppButton>
            )
          })}
        </div>

        {/* Shortcuts */}
        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }} aria-label="Keyboard shortcuts">
          {SHORTCUTS.map((sc) => (
            <AppButton
              key={sc.label}
              variant="plain"
              className="m4-quick-key-btn"
              disabled={!pcConnected}
              onClick={() => onSendCommand?.('remote.combo', sc.keys)}
              style={{ flex: 'none', padding: '0 10px', height: 32, fontSize: 12 }}
            >
              {sc.label}
            </AppButton>
          ))}
        </div>

        {/* Special keys */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 6 }}>
          {[
            { label: 'Esc', key: 'Escape' },
            { label: 'Tab', key: 'Tab' },
            { label: 'Del', key: 'Delete' },
            { label: 'Home', key: 'Home' },
            { label: 'End', key: 'End' },
          ].map((k) => (
            <AppButton
              key={k.label}
              variant="plain"
              className="m4-quick-key-btn"
              disabled={!pcConnected}
              onClick={() => sendKeyWithMods(k.key)}
              style={{ height: 34, fontSize: 12 }}
            >
              {k.label}
            </AppButton>
          ))}
        </div>

        {/* Arrow + Enter/Backspace */}
        <div className="m4-arrow-row" role="group" aria-label="Arrow keys">
          <AppButton variant="plain" className="m4-arrow-btn" aria-label="Arrow Left" disabled={!pcConnected} onClick={() => sendKeyWithMods('Left')}>
            <ArrowLeft size={18} strokeWidth={2.2} />
          </AppButton>
          <AppButton variant="plain" className="m4-arrow-btn" aria-label="Arrow Up" disabled={!pcConnected} onClick={() => sendKeyWithMods('Up')}>
            <ArrowUp size={18} strokeWidth={2.2} />
          </AppButton>
          <AppButton variant="plain" className="m4-arrow-btn" aria-label="Arrow Down" disabled={!pcConnected} onClick={() => sendKeyWithMods('Down')}>
            <ArrowDown size={18} strokeWidth={2.2} />
          </AppButton>
          <AppButton variant="plain" className="m4-arrow-btn" aria-label="Arrow Right" disabled={!pcConnected} onClick={() => sendKeyWithMods('Right')}>
            <ArrowRight size={18} strokeWidth={2.2} />
          </AppButton>
        </div>

        <div className="m4-tool-row-3">
          <AppButton variant="plain" className="m3-btn m3-btn--ghost" disabled={!pcConnected} onClick={() => sendKeyWithMods('Backspace')}>
            <Delete size={15} strokeWidth={2} />
            <span>Back</span>
          </AppButton>
          <AppButton variant="plain" className="m3-btn m3-btn--ghost" disabled={!pcConnected} onClick={() => sendKeyWithMods('Space')}>
            <span>Space</span>
          </AppButton>
          <AppButton variant="plain" className="m3-btn m3-btn--primary" disabled={!pcConnected} onClick={() => { sendKeyWithMods('Return'); setTypedText('') }}>
            <CornerDownLeft size={15} strokeWidth={2} />
            <span>Enter</span>
          </AppButton>
        </div>
      </div>
    </div>,
    document.body
  )
}

