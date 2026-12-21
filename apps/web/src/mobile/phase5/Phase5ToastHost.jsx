import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, Check, Info } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { M_EASE_OUT, triggerHaptic } from '../motionTokens.js'

/**
 * Global single-toast host (Phase 05 contract):
 * - Centered via inset-inline: 0 + margin-inline: auto + width: fit-content (never collides with translateY)
 * - Enters from bottom edge (220ms ease-out, 16px lift + fade), exits down (160ms, 8px + fade)
 * - Reduced motion: 120ms fade only, zero travel
 * - Pauses auto-dismiss timer on hover, pointerDown, or focus-within
 * - Dismisses via swipe-down/horizontal drag, tap on toast body, or Escape
 * - Never steals focus; uses role="alert" for errors and role="status" for neutral/success
 */
export function Phase5ToastHost({ toast, onDismiss, reducedMotion = false }) {
  const [pausedToastId, setPausedToastId] = useState(null)
  const paused = Boolean(toast && pausedToastId === (toast.id || toast.message))
  const timerRef = useRef(null)
  const startedAtRef = useRef(0)
  const remainingRef = useRef(0)

  const duration = toast
    ? toast.duration || (toast.tone === 'error' || toast.actionLabel ? 6000 : 3000)
    : 0

  useEffect(() => {
    if (!toast) return undefined
    remainingRef.current = duration
    startedAtRef.current = Date.now()
    if (toast.tone === 'error') triggerHaptic('error')
    else if (toast.tone === 'success') triggerHaptic('success')
    return undefined
  }, [toast?.id, duration, toast])

  const setPaused = (flag) => {
    const key = toast ? (toast.id || toast.message) : null
    setPausedToastId(flag && key ? key : null)
  }

  useEffect(() => {
    if (!toast) return undefined
    if (paused) {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      const elapsed = Date.now() - startedAtRef.current
      remainingRef.current = Math.max(400, remainingRef.current - elapsed)
      return undefined
    }
    startedAtRef.current = Date.now()
    timerRef.current = setTimeout(() => {
      onDismiss?.()
    }, remainingRef.current || duration)
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [toast, paused, duration, onDismiss])

  useEffect(() => {
    if (!toast) return undefined
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        onDismiss?.()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toast, onDismiss])

  const isError = toast?.tone === 'error'
  const isSuccess = toast?.tone === 'success'

  return (
    <AnimatePresence>
      {toast ? (
        <motion.div
          key={toast.id || toast.message}
          className={`m2-toast m5-toast${isError ? ' m5-toast--error' : ''}`}
          role={isError ? 'alert' : 'status'}
          aria-live={isError ? 'assertive' : 'polite'}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 16 }}
          animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
          transition={
            reducedMotion
              ? { duration: 0.12 }
              : { duration: 0.22, ease: M_EASE_OUT }
          }
          drag={reducedMotion ? false : 'y'}
          dragConstraints={{ top: 0, bottom: 56 }}
          dragElastic={0.2}
          onDragEnd={(_e, info) => {
            if (info.offset.y > 22 || info.velocity.y > 220) {
              onDismiss?.()
            }
          }}
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
          onFocusCapture={() => setPaused(true)}
          onBlurCapture={() => setPaused(false)}
          onClick={() => onDismiss?.()}
        >
          <span className="m5-toast-ic" aria-hidden="true">
            {isError ? (
              <AlertTriangle size={18} strokeWidth={2} color="#FCA5A5" />
            ) : isSuccess ? (
              <Check size={18} strokeWidth={2.2} color="#86EFAC" />
            ) : (
              <Info size={18} strokeWidth={2} color="#8CC2FF" />
            )}
          </span>
          <span className="m5-toast-copy">
            <span className="m5-toast-title">{toast.message}</span>
            {toast.detail ? <span className="m5-toast-detail">{toast.detail}</span> : null}
          </span>
          {toast.actionLabel && toast.onAction ? (
            <AppButton
              variant="plain"
              className="m5-toast-action"
              aria-label={`${toast.actionLabel} — ${toast.message}`}
              onClick={(e) => {
                e.stopPropagation()
                toast.onAction()
                onDismiss?.()
              }}
            >
              {toast.actionLabel}
            </AppButton>
          ) : null}
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}
