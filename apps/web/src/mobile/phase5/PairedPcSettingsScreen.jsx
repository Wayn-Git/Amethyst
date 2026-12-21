import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, Edit3, Monitor, Power, Unplug, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { Phase3SkyShell } from '../phase3/Phase3Chrome.jsx'
import { EmptyStateCard } from './StatePrimitives.jsx'
import { getSheetVariants } from '../motionTokens.js'
import { useEscapeKey } from './useEscapeKey.js'

const CAPABILITY_ROWS = [
  { key: 'mirror', label: 'Mirror phone screen' },
  { key: 'webcam', label: 'Phone as webcam' },
  { key: 'remoteInput', label: 'Remote input & touchpad' },
  { key: 'gamepad', label: 'Virtual gamepad' },
  { key: 'appWindows', label: 'App windows on PC' },
  { key: 'wakeOnLan', label: 'Wake-on-LAN' },
  { key: 'fingerprintUnlock', label: 'Fingerprint unlock' },
]

export default function PairedPcSettingsScreen({
  pc,
  pcDetail,
  onWakePc,
  onRenamePc,
  onRequestUnpair,
  onOpenPairing,
  onBack,
  onToast,
  reducedMotion = false,
}) {
  const [renameOpen, setRenameOpen] = useState(false)
  const [nameDraft, setNameDraft] = useState(pc?.name || 'cavelinux')
  const sheetVariants = getSheetVariants(reducedMotion)

  useEscapeKey(renameOpen, () => setRenameOpen(false))

  if (!pc?.name) {
    return (
      <Phase3SkyShell title="Paired PC" subtitle="No PC paired" onBack={onBack} screenName="settings-pc">
        <EmptyStateCard
          tone="info"
          icon="offline"
          title="No PC paired"
          body="Pair a computer to mirror screens, sync clipboard, and control apps."
          primaryLabel="Pair a PC"
          onPrimary={() => onOpenPairing?.('pair')}
          reducedMotion={reducedMotion}
        />
      </Phase3SkyShell>
    )
  }

  return (
    <Phase3SkyShell
      title="Paired PC"
      subtitle={pc.name}
      onBack={onBack}
      screenName="settings-pc"
    >
      <div className="m2-group m3-group" style={{ padding: '12px 14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
          <span className="m2-row-ic" aria-hidden="true">
            <Monitor size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>{pc.name}</b>
            <span>{pcDetail?.platform || 'Linux · Desktop PC'}</span>
          </span>
          <span
            className={`m5-row-trail${pc.connected ? ' m5-row-trail--success' : ' m5-row-trail--muted'}`}
          >
            {pc.connected ? 'Connected' : 'Offline'}
          </span>
        </div>

        <div className="m5-facts-list">
          <div className="m5-facts-row">
            <span>Latency</span>
            <span>{pc.connected ? `${pc.latencyMs} ms` : 'Stale'}</span>
          </div>
          <div className="m5-facts-row">
            <span>PC battery</span>
            <span>{pc.connected ? `${pc.battery}%` : 'Stale'}</span>
          </div>
          <div className="m5-facts-row">
            <span>Last seen</span>
            <span>{pc.connected ? 'Just now' : '12 min ago'}</span>
          </div>
        </div>
      </div>

      <div className="m3-action-row">
        <AppButton
          variant="plain"
          className="m3-btn m3-btn--secondary"
          onClick={() => {
            onWakePc?.()
            onToast({ message: `Wake-on-LAN sent to ${pc.name}`, tone: 'neutral' })
          }}
        >
          <Power size={16} strokeWidth={2} aria-hidden="true" />
          <span>Wake PC</span>
        </AppButton>
        <AppButton
          variant="plain"
          className="m3-btn m3-btn--secondary"
          onClick={() => {
            setNameDraft(pc.name)
            setRenameOpen(true)
          }}
        >
          <Edit3 size={16} strokeWidth={2} aria-hidden="true" />
          <span>Rename</span>
        </AppButton>
      </div>

      <h2 className="m2-section-h2">Capabilities</h2>
      <div className="m2-group m3-group">
        {CAPABILITY_ROWS.map((cap) => {
          const supported = pcDetail?.capabilities?.[cap.key] !== false
          return (
            <div key={cap.key} className="m2-row" style={!supported ? { opacity: 0.45 } : undefined}>
              <span className="m2-row-copy">
                <b>{cap.label}</b>
                <span>{supported ? 'Supported on this PC' : 'Unavailable'}</span>
              </span>
              {supported ? (
                <span className="m5-doc-check" aria-label="Supported">
                  <Check size={14} strokeWidth={2.4} aria-hidden="true" />
                </span>
              ) : (
                <span className="m5-doc-warn" aria-label="Unavailable">
                  <X size={14} strokeWidth={2.2} aria-hidden="true" />
                </span>
              )}
            </div>
          )
        })}
      </div>

      <AppButton
        variant="plain"
        className="m3-btn m3-btn--danger-outline"
        onClick={() => onRequestUnpair?.()}
      >
        <Unplug size={16} strokeWidth={2} aria-hidden="true" />
        <span>Unpair {pc.name}</span>
      </AppButton>

      <AnimatePresence>
        {renameOpen && (
          <motion.div
            className="m3-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Rename PC"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
            onClick={() => setRenameOpen(false)}
          >
            <motion.div
              className="m3-modal-sheet"
              variants={sheetVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="onb-sheet-handle" aria-hidden="true" />
              <h2 className="m2-section-h2">Rename paired PC</h2>
              <Input
                className="m2-input"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                aria-label="PC name"
              />
              <div className="m3-action-row">
                <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => setRenameOpen(false)}>
                  Cancel
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--primary"
                  onClick={() => {
                    const clean = nameDraft.trim()
                    if (!clean) return
                    onRenamePc?.(clean)
                    setRenameOpen(false)
                    onToast({ message: `Renamed PC to ${clean}`, tone: 'success' })
                  }}
                >
                  Save
                </AppButton>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Phase3SkyShell>
  )
}

