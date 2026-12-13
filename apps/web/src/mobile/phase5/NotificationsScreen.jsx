import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  Bell,
  Check,
  Clipboard,
  Lock,
  Monitor,
  Phone,
  WifiOff,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Phase2Switch } from '../phase2/Phase2Primitives.jsx'
import { Phase3SkyShell } from '../phase3/Phase3Chrome.jsx'
import { StatusBanner } from './StatePrimitives.jsx'
import { NOTIFICATION_CHANNELS } from './phase5Data.js'
import { getSheetVariants } from '../motionTokens.js'
import { useEscapeKey } from './useEscapeKey.js'

export default function NotificationsScreen({
  pcName = 'cavelinux',
  pcConnected = true,
  bankingActive = false,
  notificationsState,
  activeCall = null,
  onUpdateNotifications,
  onBack,
  onOpenFiles,
  onOpenCalls,
  onOpenDisconnected,
  onSendClipboardConfirmed,
  onApproveUnlock,
  onToast,
  reducedMotion = false,
}) {
  const [clipboardPreviewOpen, setClipboardPreviewOpen] = useState(false)
  const [unlockSheetOpen, setUnlockSheetOpen] = useState(false)
  const [foregroundNoteOpen, setForegroundNoteOpen] = useState(false)
  const [unlockStatus, setUnlockStatus] = useState('pending') // 'pending' | 'approved' | 'expired'
  const sheetVariants = getSheetVariants(reducedMotion)

  useEscapeKey(clipboardPreviewOpen || unlockSheetOpen || foregroundNoteOpen, () => {
    setClipboardPreviewOpen(false)
    setUnlockSheetOpen(false)
    setForegroundNoteOpen(false)
  })

  const osPerm = notificationsState?.osPermission || 'granted'
  const channels = notificationsState?.channels || {}
  const lockScreenHidden = notificationsState?.lockScreenHideSensitive !== false

  const triggerPreviewToast = (kind) => {
    if (kind === 'sent') {
      onToast({
        eventId: 'preview-sent',
        message: 'File sent to PC',
        detail: 'design.zip (preview)',
        tone: 'success',
        actionLabel: 'Open',
        onAction: () => {
          onToast({ message: 'Preview only — opening Files', tone: 'neutral' })
          onOpenFiles?.()
        },
      })
    } else if (kind === 'failed') {
      onToast({
        eventId: 'preview-failed',
        message: 'Transfer failed',
        detail: 'Connection lost (preview)',
        tone: 'error',
        actionLabel: 'Retry',
        onAction: () => {
          onToast({ message: 'Preview only — retry dismissed', tone: 'neutral' })
        },
      })
    } else {
      onToast({
        eventId: 'preview-undo',
        message: 'Copied from PC',
        detail: 'Sample snippet (preview)',
        tone: 'neutral',
        actionLabel: 'Undo',
        onAction: () => {
          onToast({ message: 'Preview only — undo dismissed', tone: 'neutral' })
        },
      })
    }
  }

  return (
    <Phase3SkyShell
      title="Notifications"
      subtitle="Toasts and system alerts"
      onBack={onBack}
      screenName="notifications-settings"
    >
      {osPerm !== 'granted' ? (
        <StatusBanner
          tone="warning"
          icon={<Bell size={20} strokeWidth={1.8} color="#8A5A00" />}
          title="Notifications are off"
          body="Toasts still work. System alerts need permission."
          actionLabel={osPerm === 'denied' ? 'Open settings' : 'Allow'}
          onAction={() => {
            onUpdateNotifications({ osPermission: 'granted' })
            onToast({ message: 'Notification permission granted', tone: 'success' })
          }}
          reducedMotion={reducedMotion}
        />
      ) : (
        <>
          <h2 className="m2-section-h2">Preferences</h2>
          <div className="m2-group m3-group">
            {NOTIFICATION_CHANNELS.map((ch) => {
              const chState = channels[ch.id] || { enabled: ch.defaultEnabled, blockedInSystem: false }
              const suppressedByBanking = bankingActive && (ch.id === 'transfers')
              return (
                <div key={ch.id} className="m2-row">
                  <span className="m2-row-copy">
                    <b>{ch.name}</b>
                    <span>
                      {chState.blockedInSystem
                        ? 'Blocked in system settings'
                        : suppressedByBanking
                          ? 'Paused during banking apps'
                          : ch.id === 'connection'
                            ? `${ch.subtitle} · ${ch.behaviourNote}`
                            : ch.subtitle}
                    </span>
                  </span>
                  {chState.blockedInSystem ? (
                    <AppButton
                      variant="plain"
                      className="m5-row-trail"
                      aria-label={`Manage ${ch.name} notification channel`}
                      onClick={() => {
                        onUpdateNotifications({
                          channels: {
                            ...channels,
                            [ch.id]: { ...chState, blockedInSystem: false, enabled: true },
                          },
                        })
                        onToast({ message: `${ch.name} channel enabled`, tone: 'success' })
                      }}
                    >
                      Manage
                    </AppButton>
                  ) : (
                    <Phase2Switch
                      label={ch.name}
                      checked={Boolean(chState.enabled)}
                      onToggle={(nextVal) => {
                        if (ch.id === 'connection' && !nextVal) {
                          setForegroundNoteOpen(true)
                        }
                        onUpdateNotifications({
                          channels: {
                            ...channels,
                            [ch.id]: { ...chState, enabled: nextVal },
                          },
                        })
                      }}
                    />
                  )}
                </div>
              )
            })}

            <div className="m2-row">
              <span className="m2-row-copy">
                <b>Lock-screen previews</b>
                <span>
                  {lockScreenHidden
                    ? 'Hide sensitive content'
                    : 'Show callers, messages, and file names'}
                </span>
              </span>
              <Phase2Switch
                label="Hide sensitive content on lock screen"
                checked={lockScreenHidden}
                onToggle={(v) => {
                  onUpdateNotifications({ lockScreenHideSensitive: v })
                  onToast({
                    message: v ? 'Lock-screen previews hidden' : 'Lock-screen previews visible',
                    tone: 'neutral',
                  })
                }}
              />
            </div>

            <AppButton
              variant="plain"
              className="m5-row-link"
              aria-label="Open system notification settings"
              onClick={() =>
                onToast({
                  message: 'Android notification channels',
                  detail: 'Connection, Transfers, Calls, Security',
                  tone: 'neutral',
                })
              }
            >
              <span className="m2-row-copy">
                <b style={{ color: '#0A5FE0' }}>Open system notification settings</b>
                <span>Channels keep their importance after creation</span>
              </span>
            </AppButton>
          </div>
        </>
      )}

      <h2 className="m2-section-h2">Toasts</h2>
      <div className="m2-group m3-group">
        <AppButton
          variant="plain"
          className="m5-row-link"
          aria-label="Preview File sent to PC toast"
          onClick={() => triggerPreviewToast('sent')}
        >
          <span className="m2-row-ic" aria-hidden="true">
            <Check size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>File sent to PC</b>
            <span>Toast, 3 seconds</span>
          </span>
          <span className="m5-row-trail" aria-hidden="true">Open</span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m5-row-link"
          aria-label="Preview Transfer failed toast"
          onClick={() => triggerPreviewToast('failed')}
        >
          <span className="m2-row-ic" aria-hidden="true">
            <AlertTriangle size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Transfer failed</b>
            <span>Toast with Retry</span>
          </span>
          <span className="m5-row-trail" aria-hidden="true">Retry</span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m5-row-link"
          aria-label="Preview Copied from PC toast"
          onClick={() => triggerPreviewToast('undo')}
        >
          <span className="m2-row-ic" aria-hidden="true">
            <Clipboard size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Copied from PC</b>
            <span>Toast with Undo</span>
          </span>
          <span className="m5-row-trail" aria-hidden="true">Undo</span>
        </AppButton>
      </div>
      <p className="m5-helper-note">Previews use sample data.</p>

      <h2 className="m2-section-h2">Android notifications</h2>
      <div className="m2-group m3-group">
        <div className="m2-row">
          <span className="m2-row-ic" aria-hidden="true">
            <Monitor size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Amethyst connected</b>
            <span>{pcConnected ? 'Ongoing, Send clipboard action' : 'Not active while offline'}</span>
          </span>
          <AppButton
            variant="plain"
            className="m5-row-trail"
            disabled={!pcConnected || bankingActive}
            aria-label="Send clipboard from notification"
            onClick={() => setClipboardPreviewOpen(true)}
          >
            Send
          </AppButton>
        </div>

        <div className="m2-row">
          <span className="m2-row-ic" aria-hidden="true">
            <Phone size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>{activeCall?.contact ? `Incoming call, ${activeCall.contact}` : 'Incoming call, Asha'}</b>
            <span>{activeCall ? 'Answer or decline on PC' : 'Preview example · Open Calls'}</span>
          </span>
          <AppButton
            variant="plain"
            className="m5-row-trail"
            aria-label="Open Calls"
            onClick={() => onOpenCalls?.()}
          >
            Open
          </AppButton>
        </div>

        <div className="m2-row">
          <span className="m2-row-ic" aria-hidden="true">
            <WifiOff size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>PC disconnected</b>
            <span>Reconnect or dismiss</span>
          </span>
          <AppButton
            variant="plain"
            className="m5-row-trail"
            aria-label="Retry connection to PC"
            onClick={() => onOpenDisconnected?.()}
          >
            Retry
          </AppButton>
        </div>

        <div className="m2-row">
          <span className="m2-row-ic" aria-hidden="true">
            <Lock size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Unlock request from PC</b>
            <span>Confirm with fingerprint</span>
          </span>
          <AppButton
            variant="plain"
            className="m5-row-trail"
            aria-label="Open biometric unlock confirmation"
            onClick={() => {
              setUnlockStatus('pending')
              setUnlockSheetOpen(true)
            }}
          >
            Open
          </AppButton>
        </div>
      </div>

      {/* In-flow status card examples matching export */}
      <div className="m5-state-card m5-state-card--success" role="status">
        <span className="m5-state-card-ic" aria-hidden="true">
          <Check size={20} strokeWidth={1.8} color="#0A7A3D" />
        </span>
        <span className="m5-state-card-copy">
          <b>Sent to Desktop PC</b>
          <span>design.zip</span>
        </span>
      </div>

      <div className="m5-state-card m5-state-card--error" role="status">
        <span className="m5-state-card-ic" aria-hidden="true">
          <AlertTriangle size={20} strokeWidth={1.8} color="#B42318" />
        </span>
        <span className="m5-state-card-copy">
          <b>Couldn’t send</b>
          <span>Connection lost. Tap Retry.</span>
        </span>
      </div>

      <AnimatePresence>
        {clipboardPreviewOpen && (
          <motion.div
            className="m3-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Send clipboard confirmation"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
            onClick={() => setClipboardPreviewOpen(false)}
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
              <h2 className="m2-section-h2">Send clipboard to {pcName}?</h2>
              <p className="m5-sheet-note" style={{ fontSize: 13 }}>
                Clipboard content is only read after you tap Send. It is never stored on the lock screen.
              </p>
              <div className="m3-action-row">
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--secondary"
                  onClick={() => setClipboardPreviewOpen(false)}
                >
                  Cancel
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--primary"
                  onClick={() => {
                    setClipboardPreviewOpen(false)
                    onSendClipboardConfirmed?.()
                  }}
                >
                  Send to {pcName}
                </AppButton>
              </div>
            </motion.div>
          </motion.div>
        )}

        {unlockSheetOpen && (
          <motion.div
            className="m3-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Confirm PC unlock"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
            onClick={() => setUnlockSheetOpen(false)}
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
              <h2 className="m2-section-h2">Unlock {pcName}?</h2>
              <p className="m5-sheet-note" style={{ fontSize: 13 }}>
                Biometric confirmation is required in the app. Requests expire after 60 seconds and never approve from the lock screen.
              </p>
              <div className="m3-action-row">
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--secondary"
                  onClick={() => setUnlockSheetOpen(false)}
                >
                  Dismiss
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--primary"
                  disabled={unlockStatus === 'approved'}
                  onClick={() => {
                    setUnlockStatus('approved')
                    setUnlockSheetOpen(false)
                    onApproveUnlock?.()
                    onToast({ message: `Unlocked ${pcName}`, tone: 'success' })
                  }}
                >
                  Confirm with fingerprint
                </AppButton>
              </div>
            </motion.div>
          </motion.div>
        )}

        {foregroundNoteOpen && (
          <motion.div
            className="m3-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Connection notification note"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
            onClick={() => setForegroundNoteOpen(false)}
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
              <h2 className="m2-section-h2">Foreground capture notification</h2>
              <p className="m5-sheet-note" style={{ fontSize: 13 }}>
                While webcam, mirror, or live audio capture is running, Android requires a visible ongoing notification. Minimise the channel in system settings instead of turning it off during capture.
              </p>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--primary"
                onClick={() => setForegroundNoteOpen(false)}
              >
                Got it
              </AppButton>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Phase3SkyShell>
  )
}

