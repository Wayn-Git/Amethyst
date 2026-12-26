import { AnimatePresence, motion } from 'framer-motion'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Cloud,
  Search,
  ShieldAlert,
  WifiOff,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { getBannerSwapVariants, M_EASE_OUT } from '../motionTokens.js'

const TONE_MAP = {
  info: { bg: '#E6F0FF', ink: '#0A5FE0', className: 'm5-state-card--info' },
  warning: { bg: '#FFF4E0', ink: '#8A5A00', className: 'm5-state-card--warn' },
  error: { bg: '#FDECEC', ink: '#B42318', className: 'm5-state-card--error' },
  success: { bg: '#DFF5E8', ink: '#0A7A3D', className: 'm5-state-card--success' },
}

function DefaultStateIcon({ icon, size = 20, color }) {
  if (icon === 'cloud') return <Cloud size={size} strokeWidth={1.8} color={color} aria-hidden="true" />
  if (icon === 'offline') return <WifiOff size={size} strokeWidth={1.8} color={color} aria-hidden="true" />
  if (icon === 'shield') return <ShieldAlert size={size} strokeWidth={1.8} color={color} aria-hidden="true" />
  if (icon === 'book') return <BookOpen size={size} strokeWidth={1.8} color={color} aria-hidden="true" />
  if (icon === 'check') return <CheckCircle2 size={size} strokeWidth={1.8} color={color} aria-hidden="true" />
  if (icon === 'search') return <Search size={size} strokeWidth={1.8} color={color} aria-hidden="true" />
  return <AlertTriangle size={size} strokeWidth={1.8} color={color} aria-hidden="true" />
}

/**
 * Draw-on SVG checkmark (240ms–720ms, zero loop, keeps final frame, instant under reduced motion).
 */
export function AnimatedCheckSvg({
  size = 20,
  color = 'currentColor',
  duration = 0.24,
  reducedMotion = false,
  strokeWidth = 2.2,
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <motion.path
        d="M20 6 9 17l-5-5"
        pathLength="1"
        initial={reducedMotion ? { pathLength: 1, opacity: 1 } : { pathLength: 0, opacity: 0.4 }}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={
          reducedMotion
            ? { duration: 0.01 }
            : { duration, ease: M_EASE_OUT }
        }
      />
    </svg>
  )
}

/**
 * Form 1: In-flow StatusBanner above content (13x14px padding, 18px radius, 20px icon).
 */
export function StatusBanner({
  id,
  tone = 'info',
  icon = 'alert',
  title,
  body,
  actionLabel,
  onAction,
  actionAriaLabel,
  reducedMotion = false,
}) {
  const palette = TONE_MAP[tone] || TONE_MAP.info
  const role = tone === 'error' ? 'alert' : 'status'
  const variants = getBannerSwapVariants(reducedMotion)

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={id || `${tone}:${title}`}
        className={`m5-state-card ${palette.className}`}
        role={role}
        variants={variants}
        initial="initial"
        animate="animate"
        exit="exit"
      >
        <span className="m5-state-card-ic" aria-hidden="true">
          {typeof icon === 'string' ? (
            <DefaultStateIcon icon={icon} size={20} color={palette.ink} />
          ) : (
            icon
          )}
        </span>
        <span className="m5-state-card-copy">
          <b>{title}</b>
          {body ? <span>{body}</span> : null}
        </span>
        {actionLabel && onAction ? (
          <AppButton
            variant="plain"
            className="m5-state-card-action"
            aria-label={actionAriaLabel || `${actionLabel}: ${title}`}
            onClick={onAction}
          >
            {actionLabel}
          </AppButton>
        ) : null}
      </motion.div>
    </AnimatePresence>
  )
}

/**
 * Form 2: EmptyStateCard (48px soft icon badge, 18/600 title, 14/400 body, primary + optional secondary action).
 */
export function EmptyStateCard({
  tone = 'info',
  icon = 'book',
  title,
  body,
  primaryLabel,
  onPrimary,
  secondaryLabel,
  onSecondary,
  reducedMotion = false,
}) {
  const palette = TONE_MAP[tone] || TONE_MAP.info
  return (
    <motion.div
      className="m5-empty-card"
      role="status"
      initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0.01 : 0.22, ease: M_EASE_OUT }}
    >
      <div className="m5-empty-badge" style={{ background: palette.bg, color: palette.ink }} aria-hidden="true">
        {typeof icon === 'string' ? <DefaultStateIcon icon={icon} size={24} color={palette.ink} /> : icon}
      </div>
      <h2 className="m5-empty-title">{title}</h2>
      <p className="m5-empty-body">{body}</p>
      {(primaryLabel || secondaryLabel) ? (
        <div className="m5-empty-actions">
          {primaryLabel && onPrimary ? (
            <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={onPrimary}>
              {primaryLabel}
            </AppButton>
          ) : null}
          {secondaryLabel && onSecondary ? (
            <AppButton variant="plain" className="m5-text-action" onClick={onSecondary}>
              {secondaryLabel}
            </AppButton>
          ) : null}
        </div>
      ) : null}
    </motion.div>
  )
}

/**
 * Form 3: ErrorStateCard (same geometry + explicit "what was not changed" + recovery action).
 */
export function ErrorStateCard({
  title,
  body,
  unchangedNote = 'Nothing on this phone was changed.',
  primaryLabel = 'Retry',
  onPrimary,
  secondaryLabel,
  onSecondary,
  reducedMotion = false,
}) {
  return (
    <motion.div
      className="m5-empty-card"
      role="alert"
      initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0.01 : 0.22, ease: M_EASE_OUT }}
    >
      <div className="m5-empty-badge" style={{ background: '#FDECEC', color: '#B42318' }} aria-hidden="true">
        <AlertTriangle size={24} strokeWidth={1.8} color="#B42318" />
      </div>
      <h2 className="m5-empty-title">{title}</h2>
      <p className="m5-empty-body">
        {body} {unchangedNote}
      </p>
      <div className="m5-empty-actions">
        {primaryLabel && onPrimary ? (
          <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={onPrimary}>
            {primaryLabel}
          </AppButton>
        ) : null}
        {secondaryLabel && onSecondary ? (
          <AppButton variant="plain" className="m5-text-action" onClick={onSecondary}>
            {secondaryLabel}
          </AppButton>
        ) : null}
      </div>
    </motion.div>
  )
}

/**
 * Loading skeleton rows matching grouped row height (58px, opacity pulse only, zero shimmer sweep).
 */
export function SkeletonList({ rows = 4, label = 'Loading content' }) {
  return (
    <div className="m5-skeleton-group" role="status" aria-label={label}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="m5-skeleton-row" aria-hidden="true">
          <span className="m5-skeleton-circle" />
          <span className="m5-skeleton-lines">
            <span className="m5-skeleton-line m5-skeleton-line--lg" />
            <span className="m5-skeleton-line m5-skeleton-line--sm" />
          </span>
        </div>
      ))}
    </div>
  )
}


