import { useEffect, useRef } from 'react'
import { AlertTriangle, ChevronLeft, Moon, Power, RotateCcw, Unplug } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'

const ACTION_COPY = {
  shutdown: {
    headerTitle: 'Confirm power action',
    question: (name) => `Shut down ${name}?`,
    body: 'Unsaved work on the PC may be lost.',
    verb: 'Shut down',
    nonDismissible: true,
    alternatives: [
      { id: 'sleep', title: 'Sleep instead', sub: 'Keeps the PC wakeable', actionLabel: 'Sleep', icon: 'moon' },
      { id: 'hibernate', title: 'Hibernate', sub: 'Saves state and powers off', actionLabel: 'Hibernate', icon: 'power' },
      { id: 'restart', title: 'Restart', sub: 'Reboots Windows cleanly', actionLabel: 'Restart', icon: 'restart' },
    ],
  },
  sleep: {
    headerTitle: 'Confirm power action',
    question: (name) => `Put ${name} to sleep?`,
    body: 'Active transfers pause until wake-on-LAN resumes.',
    verb: 'Sleep',
    nonDismissible: false,
    alternatives: [
      { id: 'hibernate', title: 'Hibernate', sub: 'Saves state and powers off', actionLabel: 'Hibernate', icon: 'power' },
    ],
  },
  hibernate: {
    headerTitle: 'Confirm power action',
    question: (name) => `Hibernate ${name}?`,
    body: 'Session state is written to disk before power off.',
    verb: 'Hibernate',
    nonDismissible: false,
    alternatives: [
      { id: 'sleep', title: 'Sleep instead', sub: 'Keeps the PC wakeable', actionLabel: 'Sleep', icon: 'moon' },
    ],
  },
  restart: {
    headerTitle: 'Confirm power action',
    question: (name) => `Restart ${name}?`,
    body: 'Open apps will close and the PC will reconnect after boot.',
    verb: 'Restart',
    nonDismissible: false,
    alternatives: [
      { id: 'sleep', title: 'Sleep instead', sub: 'Keeps the PC wakeable', actionLabel: 'Sleep', icon: 'moon' },
    ],
  },
  disconnect: {
    headerTitle: 'Confirm disconnect',
    question: (name) => `Disconnect from ${name}?`,
    body: 'You can reconnect anytime from Home or Add a PC.',
    verb: 'Disconnect',
    nonDismissible: false,
    alternatives: [],
  },
  'clear-clipboard': {
    headerTitle: 'Clear clipboard history',
    question: (_name, meta) => `Clear all ${meta?.count || 0} clips?`,
    body: 'Pinned clips are also removed. This cannot be undone.',
    verb: 'Clear history',
    nonDismissible: false,
    alternatives: [],
  },
  'clear-timeline': {
    headerTitle: 'Clear timeline',
    question: (_name, meta) => `Clear ${meta?.count || 0} timeline events?`,
    body: 'Underlying files, clips, and recordings on this phone are kept.',
    verb: 'Clear timeline',
    nonDismissible: false,
    alternatives: [],
  },
  'discard-recording': {
    headerTitle: 'Discard recording',
    question: () => 'Discard current voice note?',
    body: 'The active recording and its markers will be deleted.',
    verb: 'Discard',
    nonDismissible: false,
    alternatives: [],
  },
  'end-mirror-recording': {
    headerTitle: 'Stop mirroring',
    question: () => 'Stop mirroring and end the recording?',
    body: 'Your screen recording will be saved and sent to the PC.',
    verb: 'Stop mirroring',
    nonDismissible: false,
    alternatives: [],
  },
  'end-present': {
    headerTitle: 'End presentation',
    question: () => 'End presentation?',
    body: 'Exits slide presenter view and clears the laser pointer.',
    verb: 'End',
    nonDismissible: false,
    alternatives: [],
  },
  'reset-deck': {
    headerTitle: 'Reset Deck group',
    question: (_name, meta) => `Reset Deck group "${meta?.group || 'main'}" to default?`,
    body: 'Restores the default shortcut tiles and order for this PC.',
    verb: 'Reset group',
    nonDismissible: false,
    alternatives: [],
  },
  'unpair-pc': {
    headerTitle: 'Unpair PC',
    question: (name) => `Unpair ${name}?`,
    body: 'Clipboard, notifications, and remote control will stop. This phone keeps its local library.',
    verb: 'Unpair',
    nonDismissible: false,
    alternatives: [],
  },
  'clear-library-cache': {
    headerTitle: 'Clear cache',
    question: (_name, meta) => `Clear ${meta?.sizeLabel || 'Library'} cache?`,
    body: 'Cached thumbnails are removed. Saved Library items and collections stay on this phone.',
    verb: 'Clear cache',
    nonDismissible: false,
    alternatives: [],
  },
  'disconnect-todo': {
    headerTitle: 'Disconnect Microsoft To Do',
    question: () => 'Disconnect Microsoft To Do?',
    body: 'Local tasks stay editable on this phone, but remote To Do tasks stop syncing.',
    verb: 'Disconnect',
    nonDismissible: false,
    alternatives: [],
  },
  'remove-provider-key': {
    headerTitle: 'Remove API key',
    question: (_name, meta) => `Remove ${meta?.providerName || 'provider'} key?`,
    body: 'Removes the key from your phone keystore. Other providers stay usable.',
    verb: 'Remove key',
    nonDismissible: false,
    alternatives: [],
  },
}

function AltIcon({ name }) {
  if (name === 'moon') return <Moon size={18} strokeWidth={2} />
  if (name === 'restart') return <RotateCcw size={18} strokeWidth={2} />
  if (name === 'power') return <Power size={18} strokeWidth={2} />
  return <Unplug size={18} strokeWidth={2} />
}

export default function ConfirmScreen({ action = 'shutdown', actionMeta = null, pcName = 'cavelinux', onConfirm, onCancel }) {
  const cancelBtnRef = useRef(null)
  const spec = ACTION_COPY[action] || ACTION_COPY.shutdown

  useEffect(() => {
    // Cancel is the default focus on destructive confirmation screens.
    cancelBtnRef.current?.focus?.()
  }, [action])

  return (
    <div
      className="m2-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="m2-confirm-heading"
      data-screen="confirm"
      data-confirm-action={action}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !spec.nonDismissible) onCancel()
      }}
    >
      <div className="m2-sky m2-sky--sheet">
        <header className="m2-header">
          <AppButton variant="plain" className="m2-icon-btn" aria-label="Back" onClick={onCancel}>
            <ChevronLeft size={20} strokeWidth={2} />
          </AppButton>
          <div className="m2-header-text" style={{ textAlign: 'center' }}>
            <h1 id="m2-confirm-heading">{spec.headerTitle}</h1>
            <p style={{ justifyContent: 'center' }}>Desktop PC, {pcName}</p>
          </div>
          <span style={{ width: 44, flex: 'none' }} aria-hidden="true" />
        </header>

        <main className="m2-scroll m2-scroll--sheet m2-scroll--overlay">
          <div className="m2-status-card m2-status-card--warn" role="status">
            <AlertTriangle size={20} color="#B45309" strokeWidth={2} style={{ flex: 'none' }} />
            <span>
              <b>{spec.question(pcName, actionMeta)}</b>
              <span>{spec.body}</span>
            </span>
          </div>

          {spec.alternatives.length > 0 && (
            <div className="m2-group">
              {spec.alternatives.map((alt) => (
                <div key={alt.id} className="m2-row">
                  <span className="m2-row-ic">
                    <AltIcon name={alt.icon} />
                  </span>
                  <span className="m2-row-copy">
                    <b>{alt.title}</b>
                    <span>{alt.sub}</span>
                  </span>
                  <AppButton
                    variant="plain"
                    className="m2-row-action"
                    onClick={() => onConfirm(alt.id)}
                  >
                    {alt.actionLabel}
                  </AppButton>
                </div>
              ))}
            </div>
          )}
        </main>

        <footer className="m2-footer-actions">
          <AppButton
            ref={cancelBtnRef}
            variant="plain"
            className="m2-footer-btn m2-footer-btn--cancel"
            onClick={onCancel}
          >
            Cancel
          </AppButton>
          <AppButton
            variant="plain"
            className="m2-footer-btn m2-footer-btn--danger"
            onClick={() => onConfirm(action)}
          >
            {spec.verb}
          </AppButton>
        </footer>
      </div>
    </div>
  )
}

