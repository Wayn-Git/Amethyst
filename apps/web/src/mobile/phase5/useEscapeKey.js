import { useEffect } from 'react'

/**
 * Dismiss active modal sheets on Escape key press without stealing tab focus.
 */
export function useEscapeKey(enabled, onEscape) {
  useEffect(() => {
    if (!enabled) return undefined
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onEscape?.()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [enabled, onEscape])
}

