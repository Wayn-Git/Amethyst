import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Clipboard,
  FileText,
  LayoutGrid,
  MessageSquare,
  Music,
  Send,
  Usb,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Phase2Switch } from '../phase2/Phase2Primitives.jsx'
import { Phase3SkyShell } from '../phase3/Phase3Chrome.jsx'
import { AnimatedCheckSvg } from './StatePrimitives.jsx'
import { getShortcutAvailability, SHORTCUT_DEFINITIONS } from './phase5Data.js'
import { getSheetVariants } from '../motionTokens.js'
import { useEscapeKey } from './useEscapeKey.js'

function createAddedShortcutItems(items, defId) {
  return {
    ...items,
    [defId]: { status: 'added_now', addedAt: Date.now() },
  }
}

function ShortcutIcon({ icon }) {
  if (icon === 'clip') return <Clipboard size={18} strokeWidth={1.8} />
  if (icon === 'usb') return <Usb size={18} strokeWidth={1.8} />
  if (icon === 'grid') return <LayoutGrid size={18} strokeWidth={1.8} />
  if (icon === 'music') return <Music size={18} strokeWidth={1.8} />
  if (icon === 'file') return <FileText size={18} strokeWidth={1.8} />
  if (icon === 'send') return <Send size={18} strokeWidth={1.8} />
  return <MessageSquare size={18} strokeWidth={1.8} />
}

const PC_ACTION_CHOICES = ['Lock', 'Ring', 'Screenshot', 'Wake', 'Sleep']

export default function ShortcutsScreen({
  pcName = 'cavelinux',
  pcConnected = true,
  bankingActive = false,
  shortcutsState,
  doctorState,
  onUpdateShortcuts,
  onOpenPairing,
  onOpenClipboardConfirm,
  onOpenPcActionConfirm,
  onBack,
  onToast,
  reducedMotion = false,
}) {
  const [instructionTarget, setInstructionTarget] = useState(null)
  const [manageTarget, setManageTarget] = useState(null)
  const [clipboardModalOpen, setClipboardModalOpen] = useState(false)
  const sheetVariants = getSheetVariants(reducedMotion)

  useEscapeKey(Boolean(instructionTarget || manageTarget || clipboardModalOpen), () => {
    setInstructionTarget(null)
    setManageTarget(null)
    setClipboardModalOpen(false)
  })

  // Re-read OS state on resume (normalize added_now -> installed on resume)
  useEffect(() => {
    const normalizeOnResume = () => {
      if (document.visibilityState !== 'visible') return
      const curItems = shortcutsState?.items || {}
      let changed = false
      const nextItems = { ...curItems }
      Object.keys(nextItems).forEach((k) => {
        if (nextItems[k]?.status === 'added_now') {
          nextItems[k] = { ...nextItems[k], status: 'installed' }
          changed = true
        }
      })
      if (changed) onUpdateShortcuts({ items: nextItems })
    }
    document.addEventListener('visibilitychange', normalizeOnResume)
    return () => document.removeEventListener('visibilitychange', normalizeOnResume)
  }, [onUpdateShortcuts, shortcutsState?.items])

  const handleShortcutButton = (def, avail) => {
    if (avail.status === 'prerequisite_missing') {
      onOpenPairing?.('pair')
      return
    }
    if (avail.status === 'permission_denied') {
      onUpdateShortcuts({ notificationListenerGranted: true })
      onToast({ message: 'Notification listener granted', tone: 'success' })
      return
    }
    if (avail.status === 'installed' || avail.status === 'added_now') {
      setManageTarget(def)
      return
    }
    // Add flow: Android 12 or unsupported launcher opens step-by-step instructions
    if (
      (def.kind === 'tile' && (shortcutsState?.osVersion || 14) < 13) ||
      (def.kind === 'widget' && shortcutsState?.launcherSupportsPin === false)
    ) {
      setInstructionTarget(def)
      return
    }

    onUpdateShortcuts({
      items: createAddedShortcutItems(shortcutsState.items, def.id),
    })
    onToast({ message: `${def.title} added`, tone: 'success' })
  }

  return (
    <Phase3SkyShell
      title="Widgets and tiles"
      subtitle="Reach your PC faster"
      onBack={onBack}
      screenName="shortcuts"
    >
      <div className="m2-group m3-group">
        {SHORTCUT_DEFINITIONS.map((def) => {
          const avail = getShortcutAvailability(def, {
            pcConnected,
            pcName,
            shortcutsState,
            doctorState,
          })
          return (
            <div
              key={def.id}
              className="m2-row"
              style={avail.disabled ? { opacity: 0.45 } : undefined}
            >
              <span className="m2-row-ic" aria-hidden="true">
                <ShortcutIcon icon={def.icon} />
              </span>
              <span className="m2-row-copy">
                <b>{def.title}</b>
                <span>
                  {def.hasSwitch ? avail.reason : avail.subtitle}
                </span>
              </span>
              {def.hasSwitch ? (
                <Phase2Switch
                  label={def.title}
                  checked={Boolean(avail.enabled)}
                  disabled={avail.disabled}
                  onToggle={(nextVal) => {
                    onUpdateShortcuts({
                      items: {
                        ...shortcutsState.items,
                        [def.id]: { ...shortcutsState.items[def.id], enabled: nextVal },
                      },
                    })
                    onToast({
                      message: `${def.title} ${nextVal ? 'enabled' : 'disabled'}`,
                      tone: 'neutral',
                    })
                  }}
                />
              ) : avail.disabled ? (
                <span className="m5-row-trail m5-row-trail--muted">{avail.actionLabel}</span>
              ) : (
                <AppButton
                  variant="plain"
                  className={`m5-row-trail${avail.status === 'added_now' ? ' m5-row-trail--success' : ''}`}
                  aria-label={`${avail.actionLabel} ${def.title}`}
                  onClick={() => handleShortcutButton(def, avail)}
                >
                  {avail.status === 'added_now' ? (
                    <>
                      <AnimatedCheckSvg
                        size={18}
                        color="#0A7A3D"
                        duration={0.24}
                        reducedMotion={reducedMotion}
                      />
                      <span>Added</span>
                    </>
                  ) : (
                    avail.actionLabel
                  )}
                </AppButton>
              )}
            </div>
          )
        })}
      </div>

      {bankingActive ? (
        <p className="m5-helper-note">
          Banking pause is active — Share sheet and Selected text menu block sending until you leave the protected app.
        </p>
      ) : null}

      <AnimatePresence>
        {instructionTarget && (
          <motion.div
            className="m3-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={`Add ${instructionTarget.title}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
            onClick={() => setInstructionTarget(null)}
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
              <h2 className="m2-section-h2">Add {instructionTarget.title}</h2>
              <p className="m5-sheet-note" style={{ fontSize: 13 }}>
                {instructionTarget.kind === 'tile'
                  ? 'Swipe down twice to open Quick Settings, tap the pencil edit icon, and drag the Amethyst tile into your active grid.'
                  : 'Long-press an empty space on your home screen, choose Widgets, find Amethyst, and place the widget.'}
              </p>
              <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={() => setInstructionTarget(null)}>
                Done
              </AppButton>
            </motion.div>
          </motion.div>
        )}

        {manageTarget && (
          <motion.div
            className="m3-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={`Manage ${manageTarget.title}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
            onClick={() => setManageTarget(null)}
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
              <h2 className="m2-section-h2">{manageTarget.title}</h2>

              {manageTarget.id === 'send-clipboard' && (
                <>
                  <p className="m5-sheet-note" style={{ fontSize: 13 }}>
                    Android 10+ restricts background clipboard reads. Tapping this tile opens a focused preview before sending to {pcName}.
                  </p>
                  <AppButton
                    variant="plain"
                    className="m3-btn m3-btn--blue"
                    onClick={() => {
                      setManageTarget(null)
                      setClipboardModalOpen(true)
                    }}
                  >
                    Open clipboard confirmation
                  </AppButton>
                </>
              )}

              {manageTarget.id === 'usb-only' && (
                <>
                  <p className="m5-sheet-note" style={{ fontSize: 13 }}>
                    Use USB for this PC and turn off Wi-Fi and relay transports. Saves battery and avoids local network exposure; turns off automatically if unplugged.
                  </p>
                  <div className="m2-group m3-group">
                    <div className="m2-row">
                      <span className="m2-row-copy">
                        <b>USB only mode</b>
                        <span>
                          {doctorState?.usbState === 'authorized'
                            ? 'Authorised USB connected'
                            : 'Plug in and authorise USB first'}
                        </span>
                      </span>
                      <Phase2Switch
                        label="USB only mode"
                        checked={Boolean(shortcutsState?.usbOnlyActive)}
                        disabled={doctorState?.usbState !== 'authorized'}
                        onToggle={(nextVal) => {
                          onUpdateShortcuts({ usbOnlyActive: nextVal })
                          onToast({
                            message: nextVal ? 'USB only transport enabled' : 'Previous transport policy restored',
                            tone: 'neutral',
                          })
                        }}
                      />
                    </div>
                  </div>
                </>
              )}

              {manageTarget.id === 'pc-actions' && (
                <>
                  <p className="m5-sheet-note" style={{ fontSize: 13 }}>
                    Configure quick actions on the PC actions widget. Sleep and power actions always ask for confirmation.
                  </p>
                  <div className="m2-group m3-group">
                    {PC_ACTION_CHOICES.map((act) => {
                      const active = (shortcutsState?.pcActionsSelected || []).includes(act)
                      return (
                        <div key={act} className="m2-row">
                          <span className="m2-row-copy">
                            <b>{act}</b>
                            <span>{act === 'Sleep' ? 'Opens confirmation first' : 'Quick widget action'}</span>
                          </span>
                          <Phase2Switch
                            label={`${act} widget action`}
                            checked={active}
                            onToggle={(on) => {
                              const prev = shortcutsState?.pcActionsSelected || []
                              const next = on ? [...new Set([...prev, act])] : prev.filter((x) => x !== act)
                              onUpdateShortcuts({ pcActionsSelected: next })
                            }}
                          />
                        </div>
                      )
                    })}
                  </div>
                  <AppButton
                    variant="plain"
                    className="m3-btn m3-btn--secondary"
                    onClick={() => {
                      setManageTarget(null)
                      onOpenPcActionConfirm?.('sleep')
                    }}
                  >
                    Test Sleep confirmation
                  </AppButton>
                </>
              )}

              {manageTarget.id === 'now-playing' && (
                <p className="m5-sheet-note" style={{ fontSize: 13 }}>
                  Shows live media session metadata from this phone and respects your lock-screen privacy setting.
                </p>
              )}

              {manageTarget.id === 'from-pc' && (
                <p className="m5-sheet-note" style={{ fontSize: 13 }}>
                  Shows the last three items received from {pcName} with privacy-safe labels. Tap any item to open Files or Clipboard.
                </p>
              )}

              <div className="m3-action-row">
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--danger-outline"
                  onClick={() => {
                    onUpdateShortcuts({
                      items: {
                        ...shortcutsState.items,
                        [manageTarget.id]: { status: 'not_added', addedAt: null },
                      },
                    })
                    setManageTarget(null)
                    onToast({ message: `Removed ${manageTarget.title}`, tone: 'neutral' })
                  }}
                >
                  Remove
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--primary"
                  onClick={() => setManageTarget(null)}
                >
                  Done
                </AppButton>
              </div>
            </motion.div>
          </motion.div>
        )}

        {clipboardModalOpen && (
          <motion.div
            className="m3-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Send clipboard preview"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
            onClick={() => setClipboardModalOpen(false)}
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
              <h2 className="m2-section-h2">Send clipboard</h2>
              <p className="m5-sheet-note" style={{ fontSize: 13 }}>
                Preview ready in focused activity. Content is not logged and respects Banking pause.
              </p>
              <div className="m3-action-row">
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--secondary"
                  onClick={() => setClipboardModalOpen(false)}
                >
                  Cancel
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--primary"
                  disabled={bankingActive}
                  onClick={() => {
                    setClipboardModalOpen(false)
                    onOpenClipboardConfirm?.()
                  }}
                >
                  {`Send to ${pcName}`}
                </AppButton>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Phase3SkyShell>
  )
}
