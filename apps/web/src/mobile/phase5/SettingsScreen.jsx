import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Bell,
  BookOpen,
  CheckCircle2,
  CircleHelp,
  KeyRound,
  LayoutGrid,
  Lock,
  Monitor,
  ShieldCheck,
  Smartphone,
  Sun,
  Wifi,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Phase2Switch } from '../phase2/Phase2Primitives.jsx'
import { Phase3SkyShell } from '../phase3/Phase3Chrome.jsx'
import { getSheetVariants, M_EASE_OUT } from '../motionTokens.js'
import { useEscapeKey } from './useEscapeKey.js'

export default function SettingsScreen({
  pc,
  permsSummary,
  providersSummary,
  providerError,
  tasksState,
  pcPhoneToggles,
  onBack,
  onOpenRoute,
  onOpenPairing,
  onTogglePcPhoneMaster,
  onTogglePcPhoneCapability,
  onRevokeAllPcPhoneToggles,
  onToast,
  reducedMotion = false,
}) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [detailOpen, setDetailOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)

  const totalPerms = permsSummary?.permissions?.length || 12
  const allowedPerms = (permsSummary?.permissions || []).filter((p) => p.state === 'allowed').length
  const pcPaired = Boolean(pc?.name) && Boolean(pc?.connected)
  const togglesEnabled = Boolean(pcPhoneToggles?.enabled)
  const sheetVariants = getSheetVariants(reducedMotion)

  useEscapeKey(confirmOpen || detailOpen || historyOpen, () => {
    setConfirmOpen(false)
    setDetailOpen(false)
    setHistoryOpen(false)
  })

  const handleToggleRowAction = () => {
    if (!pcPaired) {
      onToast({ message: 'Pair a PC to allow phone toggles', tone: 'neutral' })
      return
    }
    if (togglesEnabled) {
      setDetailOpen(true)
    } else {
      setConfirmOpen(true)
    }
  }

  return (
    <Phase3SkyShell
      title="Settings"
      subtitle="One place for everything"
      onBack={onBack}
      screenName="settings"
    >
      <motion.div
        style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
        initial={reducedMotion ? { opacity: 1 } : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: reducedMotion ? 0.01 : 0.15, ease: M_EASE_OUT }}
      >
        <h2 className="m2-section-h2">App</h2>
        <div className="m2-group">
          <AppButton
            variant="plain"
            className="m5-row-link"
            aria-label={`Account and keys, ${providerError ? 'Action needed' : providersSummary}`}
            onClick={() => onOpenRoute('settings-account')}
          >
            <span className="m2-row-ic" aria-hidden="true">
              <KeyRound size={18} strokeWidth={1.8} />
            </span>
            <span className="m2-row-copy">
              <b>Account and keys</b>
              <span style={providerError ? { color: '#B42318' } : undefined}>
                {providerError ? 'Action needed' : providersSummary}
              </span>
            </span>
            {providerError ? <span className="m5-dot-error" aria-hidden="true" /> : null}
            <span className="m5-row-trail" aria-hidden="true">Open</span>
          </AppButton>

          <AppButton
            variant="plain"
            className="m5-row-link"
            aria-label="Library, Sync, collections, view"
            onClick={() => onOpenRoute('settings-library')}
          >
            <span className="m2-row-ic" aria-hidden="true">
              <BookOpen size={18} strokeWidth={1.8} />
            </span>
            <span className="m2-row-copy">
              <b>Library</b>
              <span>Sync, collections, view</span>
            </span>
            <span className="m5-row-trail" aria-hidden="true">Open</span>
          </AppButton>

          <AppButton
            variant="plain"
            className="m5-row-link"
            aria-label={`Tasks, ${tasksState}`}
            onClick={() => onOpenRoute('settings-tasks')}
          >
            <span className="m2-row-ic" aria-hidden="true">
              <CheckCircle2 size={18} strokeWidth={1.8} />
            </span>
            <span className="m2-row-copy">
              <b>Tasks</b>
              <span>{tasksState}</span>
            </span>
            <span className="m5-row-trail" aria-hidden="true">Open</span>
          </AppButton>
        </div>

        <h2 className="m2-section-h2">PC</h2>
        <div className="m2-group">
          <AppButton
            variant="plain"
            className="m5-row-link"
            aria-label={`Paired PC, ${pcPaired ? pc.name : 'No PC paired'}`}
            onClick={() => (pcPaired ? onOpenRoute('settings-pc') : onOpenPairing('pair'))}
          >
            <span className="m2-row-ic" aria-hidden="true">
              <Monitor size={18} strokeWidth={1.8} />
            </span>
            <span className="m2-row-copy">
              <b>Paired PC</b>
              <span>{pcPaired ? pc.name : 'No PC paired'}</span>
            </span>
            <span className="m5-row-trail" aria-hidden="true">
              {pcPaired ? 'Open' : 'Pair'}
            </span>
          </AppButton>

          <AppButton
            variant="plain"
            className="m5-row-link"
            aria-label={`Permissions, ${allowedPerms} of ${totalPerms} allowed`}
            onClick={() => onOpenRoute('permissions')}
          >
            <span className="m2-row-ic" aria-hidden="true">
              <ShieldCheck size={18} strokeWidth={1.8} />
            </span>
            <span className="m2-row-copy">
              <b>Permissions</b>
              <span className="m3-tabular">{allowedPerms} of {totalPerms} allowed</span>
            </span>
            <span className="m5-row-trail" aria-hidden="true">Open</span>
          </AppButton>

          <AppButton
            variant="plain"
            className="m5-row-link"
            aria-label={`Connection, ${pcPaired ? 'Doctor, mobile data, USB' : 'Offline · Doctor, mobile data'}`}
            onClick={() => onOpenRoute('doctor')}
          >
            <span className="m2-row-ic" aria-hidden="true">
              <Wifi size={18} strokeWidth={1.8} />
            </span>
            <span className="m2-row-copy">
              <b>Connection</b>
              <span>{pcPaired ? 'Doctor, mobile data, USB' : 'Offline · Doctor, mobile data'}</span>
            </span>
            <span className="m5-row-trail" aria-hidden="true">Open</span>
          </AppButton>

          <AppButton
            variant="plain"
            className="m5-row-link"
            aria-label="Widgets and quick tiles, Add shortcuts"
            onClick={() => onOpenRoute('settings-shortcuts')}
          >
            <span className="m2-row-ic" aria-hidden="true">
              <LayoutGrid size={18} strokeWidth={1.8} />
            </span>
            <span className="m2-row-copy">
              <b>Widgets and quick tiles</b>
              <span>Add shortcuts</span>
            </span>
            <span className="m5-row-trail" aria-hidden="true">Open</span>
          </AppButton>

          <div
            className="m2-row"
            style={!pcPaired ? { opacity: 0.4 } : undefined}
          >
            <span className="m2-row-ic" aria-hidden="true">
              <Smartphone size={18} strokeWidth={1.8} />
            </span>
            <AppButton
              variant="plain"
              className="m2-row-copy"
              style={{ textAlign: 'left', minHeight: 44 }}
              disabled={!pcPaired}
              onClick={handleToggleRowAction}
            >
              <b>Let the PC change phone toggles</b>
              <span>{pcPaired ? 'DND, ringer, torch, brightness' : 'No PC paired'}</span>
            </AppButton>
            <Phase2Switch
              label="Let the PC change phone toggles"
              checked={togglesEnabled && pcPaired}
              disabled={!pcPaired}
              onToggle={(nextVal) => {
                if (!pcPaired) return
                if (nextVal) {
                  setConfirmOpen(true)
                } else {
                  onTogglePcPhoneMaster(false)
                  onToast({ message: 'PC phone toggles revoked', tone: 'neutral' })
                }
              }}
            />
          </div>

          <AppButton
            variant="plain"
            className="m5-row-link"
            aria-label="Unlock and banking pause, Security"
            onClick={() => onOpenRoute('banking')}
          >
            <span className="m2-row-ic" aria-hidden="true">
              <Lock size={18} strokeWidth={1.8} />
            </span>
            <span className="m2-row-copy">
              <b>Unlock and banking pause</b>
              <span>Security</span>
            </span>
            <span className="m5-row-trail" aria-hidden="true">Open</span>
          </AppButton>
        </div>

        <h2 className="m2-section-h2">General</h2>
        <div className="m2-group">
          <AppButton
            variant="plain"
            className="m5-row-link"
            aria-label="Appearance, Theme and language"
            onClick={() => onOpenRoute('settings-appearance')}
          >
            <span className="m2-row-ic" aria-hidden="true">
              <Sun size={18} strokeWidth={1.8} />
            </span>
            <span className="m2-row-copy">
              <b>Appearance</b>
              <span>Theme and language</span>
            </span>
            <span className="m5-row-trail" aria-hidden="true">Open</span>
          </AppButton>

          <AppButton
            variant="plain"
            className="m5-row-link"
            aria-label="Toasts and notifications, Preview"
            onClick={() => onOpenRoute('settings-notifications')}
          >
            <span className="m2-row-ic" aria-hidden="true">
              <Bell size={18} strokeWidth={1.8} />
            </span>
            <span className="m2-row-copy">
              <b>Toasts and notifications</b>
              <span>Preview</span>
            </span>
            <span className="m5-row-trail" aria-hidden="true">Open</span>
          </AppButton>

          <AppButton
            variant="plain"
            className="m5-row-link"
            aria-label="Help and states, Empty, offline, errors"
            onClick={() => onOpenRoute('help-hub')}
          >
            <span className="m2-row-ic" aria-hidden="true">
              <CircleHelp size={18} strokeWidth={1.8} />
            </span>
            <span className="m2-row-copy">
              <b>Help and states</b>
              <span>Empty, offline, errors</span>
            </span>
            <span className="m5-row-trail" aria-hidden="true">Open</span>
          </AppButton>
        </div>
      </motion.div>

      <AnimatePresence>
        {confirmOpen && (
          <motion.div
            className="m3-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="m5-toggles-confirm-title"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
            onClick={() => setConfirmOpen(false)}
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
              <h2 id="m5-toggles-confirm-title" className="m2-section-h2">
                Let the PC change phone toggles?
              </h2>
              <p className="m5-sheet-note" style={{ fontSize: 13 }}>
                The PC can change Do Not Disturb, ringer, torch, and brightness while connected. You can revoke any of these later.
              </p>
              <div className="m2-group m3-group">
                {Object.values(pcPhoneToggles.capabilities).map((cap) => (
                  <div key={cap.key} className="m2-row">
                    <span className="m2-row-copy">
                      <b>{cap.label}</b>
                      <span>{cap.note}</span>
                    </span>
                    <Phase2Switch
                      label={cap.label}
                      checked={Boolean(cap.enabled)}
                      onToggle={(v) => onTogglePcPhoneCapability(cap.key, v)}
                    />
                  </div>
                ))}
              </div>
              <p className="m5-sheet-note">
                Some capabilities need a system permission. You will be asked when you first use them.
              </p>
              <div className="m3-action-row">
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--secondary"
                  onClick={() => setConfirmOpen(false)}
                >
                  Cancel
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--primary"
                  onClick={() => {
                    onTogglePcPhoneMaster(true)
                    setConfirmOpen(false)
                    onToast({
                      message: 'PC can change phone toggles',
                      tone: 'success',
                      actionLabel: 'Manage',
                      onAction: () => setDetailOpen(true),
                    })
                  }}
                >
                  Allow
                </AppButton>
              </div>
            </motion.div>
          </motion.div>
        )}

        {detailOpen && (
          <motion.div
            className="m3-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="m5-toggles-detail-title"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
            onClick={() => setDetailOpen(false)}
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
              <h2 id="m5-toggles-detail-title" className="m2-section-h2">
                PC phone toggles
              </h2>
              <p className="m5-sheet-note">
                Only while connected. Brightness is app-scoped unless system write access is granted.
              </p>
              <div className="m2-group m3-group">
                {Object.values(pcPhoneToggles.capabilities).map((cap) => (
                  <div key={cap.key} className="m2-row">
                    <span className="m2-row-copy">
                      <b>{cap.label}</b>
                      <span>
                        {cap.permission === 'denied'
                          ? 'Permission needed'
                          : cap.note}
                      </span>
                    </span>
                    {cap.permission === 'denied' ? (
                      <AppButton
                        variant="plain"
                        className="m5-row-trail"
                        onClick={() => {
                          onTogglePcPhoneCapability(cap.key, true, 'granted')
                          onToast({ message: `${cap.label} permission granted`, tone: 'success' })
                        }}
                      >
                        Fix
                      </AppButton>
                    ) : (
                      <Phase2Switch
                        label={cap.label}
                        checked={Boolean(cap.enabled)}
                        onToggle={(v) => onTogglePcPhoneCapability(cap.key, v)}
                      />
                    )}
                  </div>
                ))}
              </div>
              <AppButton
                variant="plain"
                className="m5-text-action"
                onClick={() => setHistoryOpen((h) => !h)}
              >
                {historyOpen ? 'Hide recent changes' : 'View recent changes'}
              </AppButton>
              {historyOpen && (
                <div className="m5-facts-list">
                  {(pcPhoneToggles.recentChanges || []).slice(0, 5).map((item) => (
                    <div key={item.id} className="m5-facts-row">
                      <span>{item.capability} · {item.value}</span>
                      <span>{item.timeLabel}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="m3-action-row">
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--danger-outline"
                  onClick={() => {
                    onRevokeAllPcPhoneToggles()
                    setDetailOpen(false)
                    onToast({ message: 'All PC phone toggles revoked', tone: 'neutral' })
                  }}
                >
                  Revoke all
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--primary"
                  onClick={() => setDetailOpen(false)}
                >
                  Done
                </AppButton>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Phase3SkyShell>
  )
}

