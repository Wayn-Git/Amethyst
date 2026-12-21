/* Unified Mobile Motion Language — 60fps compositor-only tokens & Framer Motion presets.
 * Honors both OS `prefers-reduced-motion` and the in-app Reduced Motion override. */

export const M_EASE_CUSTOM = [0.19, 1, 0.22, 1]
export const M_EASE_OUT = [0.22, 1, 0.36, 1]
export const M_EASE_IN_OUT = [0.77, 0, 0.175, 1]
export const M_EASE_SHEET = [0.32, 0.72, 0, 1]
export const M_EASE_SPRING = [0.34, 1.56, 0.64, 1]
export const M_EASE_PAGE = [0.2, 0, 0, 1]

export const M_SPRING_TACTILE = {
  type: 'spring',
  stiffness: 480,
  damping: 32,
  mass: 0.78,
}

export const M_SPRING_PILL = {
  type: 'spring',
  stiffness: 440,
  damping: 33,
  mass: 0.8,
}

export const M_SPRING_SHEET = {
  type: 'spring',
  stiffness: 380,
  damping: 34,
  mass: 0.9,
}

export const M_SPRING_GENTLE = {
  type: 'spring',
  stiffness: 300,
  damping: 26,
  mass: 0.85,
}

export const M_DUR = {
  instant: 0.08,
  fast: 0.12,
  quick: 0.16,
  standard: 0.2,
  medium: 0.25,
  moderate: 0.3,
  slow: 0.4,
}

export function isReducedMotionActive(override = 'system') {
  if (override === 'on') return true
  if (override === 'off') return false
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }
  return false
}

export function triggerHaptic(kind = 'light') {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return
    if (isReducedMotionActive()) return
    const patterns = {
      light: 8,
      selection: 12,
      medium: 16,
      heavy: 24,
      success: [10, 35, 18],
      warning: [16, 40, 16],
      error: [20, 30, 20, 30, 24],
    }
    navigator.vibrate(patterns[kind] ?? 8)
  } catch {
    // Ignore unsupported vibration APIs
  }
}

export function getTabSlideVariants(reduced = false) {
  if (reduced) {
    return {
      enter: { opacity: 0 },
      center: { opacity: 1, transition: { duration: 0.1 } },
      exit: { opacity: 0, transition: { duration: 0.08 } },
    }
  }
  return {
    enter: (dir = 1) => ({
      opacity: 0,
      x: dir * 18,
      scale: 0.992,
    }),
    center: {
      opacity: 1,
      x: 0,
      scale: 1,
      transition: { duration: 0.24, ease: M_EASE_CUSTOM },
    },
    exit: (dir = 1) => ({
      opacity: 0,
      x: dir * -18,
      scale: 0.992,
      transition: { duration: 0.19, ease: M_EASE_SHEET },
    }),
  }
}

export function getBackdropRecessVariants(reduced = false) {
  if (reduced) {
    return {
      resting: { opacity: 1, transition: { duration: 0.1 } },
      recessed: { opacity: 0.88, transition: { duration: 0.1 } },
    }
  }
  return {
    resting: {
      scale: 1,
      opacity: 1,
      y: 0,
      borderRadius: 0,
      transition: { duration: 0.28, ease: M_EASE_CUSTOM },
    },
    recessed: {
      scale: 0.955,
      opacity: 0.72,
      y: -4,
      borderRadius: 24,
      transition: { duration: 0.3, ease: M_EASE_CUSTOM },
    },
  }
}

export function getPushPageVariants(reduced = false) {
  if (reduced) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1, transition: { duration: 0.12 } },
      exit: { opacity: 0, transition: { duration: 0.1 } },
    }
  }
  return {
    initial: { x: '100%', opacity: 0.98 },
    animate: {
      x: 0,
      opacity: 1,
      transition: { duration: 0.32, ease: M_EASE_CUSTOM },
    },
    exit: {
      x: '100%',
      opacity: 0.94,
      transition: { duration: 0.23, ease: M_EASE_SHEET },
    },
  }
}

/* Overlay navigation has distinct jobs, so each surface gets the motion its
   role calls for instead of one right-slide for everything:
   - stack: hierarchical push/pop (dir 1 forward, -1 back) with covered
     parallax so opening and closing are true reverses of each other
   - mode: sibling mode switch (Remote / Air mouse / Present / Screen) that
     shifts a few pixels in the tab order instead of re-pushing the screen
   - lift: short modal forms that rise and fade out of the current context
   - soft/swap: sibling tabs and same-depth replacements that cross through

   Entering and exiting descriptors are resolved independently via custom:
   child `custom` drives initial/animate, AnimatePresence `custom` drives exit. */
export function getOverlayVariants(reduced = false) {
  if (reduced) {
    return {
      initial: { opacity: 0, zIndex: 82 },
      animate: { opacity: 1, transition: { duration: 0.12 } },
      exit: { opacity: 0, zIndex: 84, pointerEvents: 'none', transition: { duration: 0.08 } },
    }
  }
  const resolve = (motion) => {
    const kind = motion?.kind || 'stack'
    const dir = (motion?.dir ?? 1) >= 0 ? 1 : -1
    return { kind, dir }
  }
  return {
    initial: (motion) => {
      const { kind, dir } = resolve(motion)
      if (kind === 'mode') return { opacity: 0, x: dir * 20, scale: 0.992, zIndex: 81 }
      if (kind === 'lift') return { opacity: 0, y: 24, scale: 0.985, zIndex: 81 }
      if (kind === 'soft') return { opacity: 0, x: dir * 14, zIndex: 81 }
      if (kind === 'swap') return { opacity: 0, scale: 0.988, zIndex: 81 }
      return dir > 0
        ? { x: '100%', opacity: 1, zIndex: 82 }
        : { x: '-22%', opacity: 0.9, zIndex: 80 }
    },
    animate: (motion) => {
      const { kind } = resolve(motion)
      const duration = kind === 'soft' ? 0.18 : kind === 'mode' || kind === 'swap' ? 0.2 : 0.3
      return {
        x: 0,
        y: 0,
        scale: 1,
        opacity: 1,
        zIndex: 80,
        transition: { duration, ease: M_EASE_CUSTOM },
      }
    },
    exit: (motion) => {
      const { kind, dir } = resolve(motion)
      if (kind === 'mode') {
        return {
          opacity: 0,
          x: dir * -14,
          scale: 0.994,
          zIndex: 80,
          pointerEvents: 'none',
          transition: { duration: 0.13, ease: M_EASE_OUT },
        }
      }
      if (kind === 'lift') {
        return {
          opacity: 0,
          y: 12,
          scale: 0.992,
          zIndex: 80,
          pointerEvents: 'none',
          transition: { duration: 0.15, ease: M_EASE_OUT },
        }
      }
      if (kind === 'soft') {
        return {
          opacity: 0,
          x: dir * -10,
          zIndex: 80,
          pointerEvents: 'none',
          transition: { duration: 0.12, ease: M_EASE_OUT },
        }
      }
      if (kind === 'swap') {
        return {
          opacity: 0,
          scale: 0.992,
          zIndex: 80,
          pointerEvents: 'none',
          transition: { duration: 0.12, ease: M_EASE_OUT },
        }
      }
      return dir > 0
        ? {
            x: '-22%',
            opacity: 0.9,
            zIndex: 79,
            pointerEvents: 'none',
            transition: { duration: 0.26, ease: M_EASE_CUSTOM },
          }
        : {
            x: '100%',
            opacity: 0.96,
            zIndex: 84,
            pointerEvents: 'none',
            transition: { duration: 0.25, ease: M_EASE_SHEET },
          }
    },
  }
}

export function getSubTabVariants(reduced = false) {
  if (reduced) {
    return {
      enter: { opacity: 0 },
      center: { opacity: 1, transition: { duration: 0.1 } },
      exit: { opacity: 0, transition: { duration: 0.08 } },
    }
  }
  return {
    enter: (dir = 1) => ({ opacity: 0, x: dir * 24 }),
    center: {
      opacity: 1,
      x: 0,
      transition: { duration: 0.24, ease: M_EASE_CUSTOM },
    },
    exit: (dir = 1) => ({
      opacity: 0,
      x: dir * -16,
      transition: { duration: 0.13, ease: M_EASE_SHEET },
    }),
  }
}

export function getCrossfadeScaleVariants(reduced = false) {
  if (reduced) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1, transition: { duration: 0.1 } },
      exit: { opacity: 0, transition: { duration: 0.08 } },
    }
  }
  return {
    initial: { opacity: 0, scale: 0.985 },
    animate: {
      opacity: 1,
      scale: 1,
      transition: { duration: 0.22, ease: M_EASE_CUSTOM },
    },
    exit: {
      opacity: 0,
      scale: 0.985,
      transition: { duration: 0.15, ease: M_EASE_SHEET },
    },
  }
}

export function getSheetVariants(reduced = false) {
  if (reduced) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1, transition: { duration: 0.12 } },
      exit: { opacity: 0, transition: { duration: 0.1 } },
    }
  }
  return {
    initial: { y: '100%', opacity: 0.9 },
    animate: {
      y: 0,
      opacity: 1,
      transition: M_SPRING_SHEET,
    },
    exit: {
      y: '100%',
      opacity: 0.85,
      transition: { duration: 0.18, ease: M_EASE_SHEET },
    },
  }
}

export function getBannerSwapVariants(reduced = false) {
  if (reduced) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1, transition: { duration: 0.1 } },
      exit: { opacity: 0, transition: { duration: 0.08 } },
    }
  }
  return {
    initial: { opacity: 0, y: 4 },
    animate: { opacity: 1, y: 0, transition: { duration: 0.18, ease: M_EASE_OUT } },
    exit: { opacity: 0, y: -4, transition: { duration: 0.14, ease: M_EASE_OUT } },
  }
}

export function getStaggerContainer(reduced = false, delayChildren = 0.02) {
  if (reduced) {
    return {
      hidden: { opacity: 1 },
      show: { opacity: 1 },
    }
  }
  return {
    hidden: { opacity: 1 },
    show: {
      opacity: 1,
      transition: {
        staggerChildren: 0.04,
        delayChildren,
      },
    },
  }
}

export function getStaggerItem(reduced = false) {
  if (reduced) {
    return {
      hidden: { opacity: 1, y: 0 },
      show: { opacity: 1, y: 0 },
    }
  }
  return {
    hidden: { opacity: 0, y: 8 },
    show: {
      opacity: 1,
      y: 0,
      transition: { duration: 0.24, ease: M_EASE_OUT },
    },
  }
}

export function getTactileButtonProps(reduced = false, scale = 0.96) {
  if (reduced) return {}
  return {
    whileTap: { scale },
    transition: { duration: 0.12, ease: M_EASE_OUT },
  }
}

