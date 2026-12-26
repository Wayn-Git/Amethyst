import { Button as HouseButton } from './ui/bento/index.jsx'
import { useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import Icon from './Icon.jsx'
import { useDismiss } from '../hooks/useDismiss.js'
import { REDUCED_MOTION } from '../motion.js'

const PERMISSION_OPTIONS = [
  {
    id: 'auto',
    guard: 'guard-auto-edit',
    mode: 'chat',
    icon: 'dash',
    label: 'Auto',
    desc: 'Agent decides by itself',
  },
  {
    id: 'manual',
    guard: 'guard',
    mode: 'chat',
    icon: 'branch',
    label: 'Manual',
    desc: 'Always ask before making a change',
  },
  {
    id: 'plan',
    guard: null,
    mode: 'plan',
    icon: 'list-checks',
    label: 'Plan mode',
    desc: 'Create a plan before proceeding',
  },
  {
    id: 'bypass',
    guard: 'full-access',
    mode: 'chat',
    icon: 'shield-check',
    label: 'Bypass all',
    desc: 'Agent handles permission decisions',
  },
]

export function resolvePermissionId(guard, mode) {
  if (mode === 'plan') return 'plan'
  if (guard === 'full-access' || guard === 'full') return 'bypass'
  if (guard === 'guard-auto-edit') return 'auto'
  return 'manual'
}

export function resolvePermissionMeta(guard, mode) {
  const id = resolvePermissionId(guard, mode)
  return PERMISSION_OPTIONS.find((opt) => opt.id === id) || PERMISSION_OPTIONS[1]
}

export default function GuardMenu({
  guard,
  mode = 'chat',
  onChange,
  onModeChange,
  onSelect,
  onClose,
  placement = 'up',
  ignore = '.composer-perm-pill, .composer-guard-pill, [data-guard-trigger]',
}) {
  const ref = useRef(null)
  const [learnOpen, setLearnOpen] = useState(false)
  useDismiss(ref, true, { onAway: onClose, onEscape: onClose, ignore })

  const activeId = resolvePermissionId(guard, mode)

  const handleChoose = (opt) => {
    if (onSelect) {
      onSelect({ guard: opt.guard, mode: opt.mode })
    } else {
      if (opt.mode && onModeChange) onModeChange(opt.mode)
      if (opt.guard && onChange) onChange(opt.guard)
    }
    onClose?.()
  }

  return (
    <motion.div
      ref={ref}
      className={`guard-menu guard-menu--${placement}`}
      role="menu"
      aria-label="Permissions"
      initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: placement === 'up' ? 6 : -6, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: placement === 'up' ? 4 : -4, scale: 0.96 }}
      transition={{ duration: REDUCED_MOTION ? 0.01 : 0.16, ease: [0.16, 1, 0.3, 1] }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="guard-menu-header">
        <span className="guard-menu-title">Permissions</span>
        <HouseButton
          type="button"
          className="guard-learn-btn"
          onClick={() => setLearnOpen((v) => !v)}
          aria-expanded={learnOpen}
        >
          {learnOpen ? 'Hide' : 'Learn more'}
        </HouseButton>
      </div>

      <AnimatePresence initial={false}>
        {learnOpen && (
          <motion.div
            initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={{ duration: REDUCED_MOTION ? 0.01 : 0.14, ease: [0.16, 1, 0.3, 1] }}
            className="guard-learn-panel"
          >
            <strong>Auto</strong> applies file edits while still asking before destructive commands.{' '}
            <strong>Manual</strong> confirms every sensitive action.{' '}
            <strong>Plan mode</strong> withholds writes until you approve a plan.{' '}
            <strong>Bypass all</strong> runs tools without prompts.
          </motion.div>
        )}
      </AnimatePresence>

      <div className="guard-menu-list">
        {PERMISSION_OPTIONS.map((opt) => {
          const active = activeId === opt.id
          return (
            <HouseButton
              key={opt.id}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              className={`guard-item${active ? ' is-active' : ''}`}
              onClick={() => handleChoose(opt)}
            >
              <span className="guard-item-icon">
                <Icon name={opt.icon} size={17} />
              </span>
              <span className="guard-item-text">
                <span className="guard-item-label">{opt.label}</span>
                <span className="guard-item-desc">{opt.desc}</span>
              </span>
            </HouseButton>
          )
        })}
      </div>
    </motion.div>
  )
}
