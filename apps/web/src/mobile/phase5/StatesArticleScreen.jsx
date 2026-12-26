import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Cloud,
  Search,
  ShieldCheck,
  WifiOff,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Phase3SkyShell } from '../phase3/Phase3Chrome.jsx'
import { getSheetVariants } from '../motionTokens.js'
import { useEscapeKey } from './useEscapeKey.js'

const EXPORTED_STATES = [
  {
    id: 'syncing',
    title: 'Syncing Library…',
    body: '12 of 384',
    bg: '#E6F0FF',
    icon: Cloud,
    color: '#0A5FE0',
    usage: 'Shown above Library content while syncing. Local items remain usable; stalled syncs after 10 seconds offer Sync now.',
    actionName: 'Sync now',
  },
  {
    id: 'offline',
    title: 'You’re offline',
    body: 'Saves are kept and sync later.',
    bg: '#FFF4E0',
    icon: WifiOff,
    color: '#8A5A00',
    usage: 'Shown in Library, Files, and Home when offline. Queued saves stay on this phone and drain automatically when reconnected.',
    actionName: 'Retry',
  },
  {
    id: 'gemini-rejected',
    title: 'Gemini key rejected',
    body: 'Update it in Settings.',
    bg: '#FDECEC',
    icon: AlertTriangle,
    color: '#B42318',
    usage: 'Shown in Ask and Setup when Gemini rejects a key. Your draft and conversation stay intact while you update the key.',
    actionName: 'Update key',
    targetRoute: 'settings-account',
  },
  {
    id: 'camera-denied',
    title: 'Camera permission denied',
    body: 'Allow it to scan or use webcam.',
    bg: '#FFF4E0',
    icon: ShieldCheck,
    color: '#8A5A00',
    usage: 'Shown in Scanner and Camera when OS camera access is denied. Offers Settings or Photos/gallery fallback without looping.',
    actionName: 'Open settings',
    targetRoute: 'permissions',
  },
  {
    id: 'library-empty',
    title: 'Library is empty',
    body: 'Share a link to Amethyst to save it.',
    bg: '#E6F0FF',
    icon: BookOpen,
    color: '#0A5FE0',
    usage: 'Shown only when the Library genuinely has zero items. Never uses fake seed items or search-empty wording.',
    actionName: 'Share a link',
  },
  {
    id: 'all-tasks-done',
    title: 'All tasks done',
    body: 'Nothing left for today.',
    bg: '#DFF5E8',
    icon: CheckCircle2,
    color: '#0A7A3D',
    usage: 'Shown in Tasks only when every item for today is genuinely complete. Filtered lists show No tasks match instead.',
    actionName: 'Add task',
  },
  {
    id: 'no-results',
    title: 'No results',
    body: 'Try a shorter search.',
    bg: '#E6F0FF',
    icon: Search,
    color: '#0A5FE0',
    usage: 'Shown in Search, Library, Messages, and Contacts when a query matches zero items. Preserves your query until cleared.',
    actionName: 'Clear search',
  },
]

const ADDITIONAL_STATES = [
  { title: 'Loading skeleton', body: 'Matches the final row height with an opacity pulse while data loads.' },
  { title: 'Generic error', body: 'Names the failed operation, confirms nothing was changed, and offers Retry.' },
  { title: 'PC offline', body: 'Keeps layout visible, marks values stale, and offers Reconnect.' },
  { title: 'No PC paired', body: 'Phone features stay active with Pair a PC where needed.' },
  { title: 'Transfer failed', body: 'Names the file, direction, partial state, and offers Resume or Retry.' },
  { title: 'Sync conflict', body: 'Shows both versions and asks which to keep instead of overwriting silently.' },
]

export default function StatesArticleScreen({
  onBack,
  onOpenRoute,
  reducedMotion = false,
}) {
  const [selectedState, setSelectedState] = useState(null)
  const sheetVariants = getSheetVariants(reducedMotion)

  useEscapeKey(Boolean(selectedState), () => setSelectedState(null))

  return (
    <Phase3SkyShell
      title="Waiting and empty"
      subtitle="What the user sees"
      onBack={onBack}
      screenName="help-states"
    >
      {EXPORTED_STATES.map((item) => {
        const IconComp = item.icon
        return (
          <AppButton
            key={item.id}
            variant="plain"
            className="m5-state-card"
            style={{ background: item.bg, textAlign: 'left', width: '100%' }}
            onClick={() => setSelectedState(item)}
          >
            <span className="m5-state-card-ic" aria-hidden="true">
              <IconComp size={20} strokeWidth={1.8} color={item.color} />
            </span>
            <span className="m5-state-card-copy">
              <h2 style={{ fontSize: 14, fontWeight: 600, margin: '0 0 1px', color: '#111318' }}>
                {item.title}
              </h2>
              <span>{item.body}</span>
            </span>
          </AppButton>
        )
      })}

      <h2 className="m2-section-h2">Other states in the app</h2>
      <div className="m2-group">
        {ADDITIONAL_STATES.map((st) => (
          <div key={st.title} className="m2-row">
            <span className="m2-row-copy">
              <b>{st.title}</b>
              <span style={{ whiteSpace: 'normal', lineHeight: 1.4 }}>{st.body}</span>
            </span>
          </div>
        ))}
      </div>

      <AnimatePresence>
        {selectedState && (
          <motion.div
            className="m3-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={selectedState.title}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
            onClick={() => setSelectedState(null)}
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
              <h2 className="m2-section-h2">{selectedState.title}</h2>
              <p className="m5-sheet-note" style={{ fontSize: 13 }}>
                {selectedState.usage}
              </p>
              <p className="m5-sheet-note">
                In-app action available on that screen: <b>{selectedState.actionName}</b>
              </p>
              <div className="m3-action-row">
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--secondary"
                  onClick={() => setSelectedState(null)}
                >
                  Close
                </AppButton>
                {selectedState.targetRoute ? (
                  <AppButton
                    variant="plain"
                    className="m3-btn m3-btn--primary"
                    onClick={() => {
                      const route = selectedState.targetRoute
                      setSelectedState(null)
                      onOpenRoute?.(route)
                    }}
                  >
                    {selectedState.actionName}
                  </AppButton>
                ) : null}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Phase3SkyShell>
  )
}

