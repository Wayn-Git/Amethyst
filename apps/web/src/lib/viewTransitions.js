import { flushSync } from 'react-dom'

let activeTransition = null

export function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return true
  if (document.documentElement?.dataset?.mobileReducedMotion === 'on') return true
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)
}

/**
 * Run a DOM/route update inside the View Transitions API when supported,
 * interrupting any active transition cleanly and falling back to direct
 * execution under reduced motion or unsupported runtimes.
 */
export function runViewTransition(
  mutate,
  { kind = 'route', direction = 1, heroEl = null } = {},
) {
  if (typeof mutate !== 'function') return undefined

  if (
    typeof document === 'undefined' ||
    typeof document.startViewTransition !== 'function' ||
    prefersReducedMotion()
  ) {
    return mutate()
  }

  const root = document.documentElement
  if (activeTransition?.skipTransition) {
    try {
      activeTransition.skipTransition()
    } catch {}
  }

  root.dataset.vtKind = kind
  root.dataset.vtDir = direction < 0 ? '-1' : '1'

  let prevHeroName = ''
  if (heroEl && heroEl.style) {
    prevHeroName = heroEl.style.viewTransitionName || ''
    heroEl.style.viewTransitionName = 'vt-hero'
  }

  let result
  const cleanup = () => {
    delete root.dataset.vtKind
    delete root.dataset.vtDir
    if (heroEl && heroEl.style) {
      heroEl.style.viewTransitionName = prevHeroName
    }
    if (activeTransition === transition) {
      activeTransition = null
    }
  }

  let transition = null
  try {
    transition = document.startViewTransition(() => {
      flushSync(() => {
        result = mutate()
      })
    })
    activeTransition = transition
    Promise.resolve(transition.finished).finally(cleanup)
    return result
  } catch {
    cleanup()
    return mutate()
  }
}

