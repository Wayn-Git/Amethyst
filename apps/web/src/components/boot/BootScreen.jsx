import { useEffect, useRef, useState } from 'react'
import './BootScreen.css'

/* How long the wait has been going, in whole seconds.

   Keyed on `since`, so pressing "Try again" restarts the count rather than
   continuing to report how long ago the *first* attempt began. */
function useElapsed(since) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const tick = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(tick)
  }, [since])
  return since ? Math.max(0, Math.round((now - since) / 1000)) : 0
}

/* The resolved theme lives on <html data-theme>. The boot screen is drawn
   before the workbench, so it reads that attribute instead of a store value
   and follows the same light/dark choice the rest of the app uses. */
function useNightTheme() {
  const read = () => (typeof document !== 'undefined'
    ? document.documentElement.getAttribute('data-theme') === 'dark'
    : true)
  const [night, setNight] = useState(read)
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return undefined
    const root = document.documentElement
    const watch = new MutationObserver(() => setNight(read()))
    watch.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
    setNight(read())
    return () => watch.disconnect()
  }, [])
  return night
}

const BOOT_WORDS = ['Waking up', 'Connecting', 'Restoring chats', 'Ready']
const RECOVERY_WORDS = ['Engine dropped', 'Reconnecting', 'Engine offline']

const HEIGHTS = { starting: '40%', connecting: '54%', restoring: '72%', ready: '190%' }
const WORD_INDEX = { starting: 0, connecting: 1, restoring: 2, ready: 3, offline: 2 }

/* The backend reports three states, and the design has four boot steps plus an
   offline step. The mapping is time-based: a wake that answers in under two
   seconds never leaves "Waking up", and one that runs long enough to be a cold
   start reaches "Restoring chats" before the ninety-second give-up. */
function bootPhase(server, seconds) {
  if (server?.phase === 'ready') return 'ready'
  if (server?.phase === 'down') return 'offline'
  if (seconds >= 9 || (server?.attempts || 0) >= 8) return 'restoring'
  if (seconds >= 2) return 'connecting'
  return 'starting'
}

const TONE = { starting: 'violet', connecting: 'violet', restoring: 'violet', ready: 'violet', offline: 'rose' }

export default function BootScreen({ server = {}, onRetry, onRemote } = {}) {
  const seconds = useElapsed(server?.since)
  const night = useNightTheme()
  const phase = bootPhase(server, seconds)
  const [leaving, setLeaving] = useState(false)
  const readyTimer = useRef(null)

  useEffect(() => {
    if (phase !== 'ready') {
      setLeaving(false)
      return undefined
    }
    readyTimer.current = setTimeout(() => setLeaving(true), 850)
    return () => clearTimeout(readyTimer.current)
  }, [phase])

  const offline = phase === 'offline'
  const tone = TONE[phase] || 'violet'
  const words = offline ? RECOVERY_WORDS : BOOT_WORDS
  const at = WORD_INDEX[phase] ?? 1
  const done = phase === 'ready' ? 3 : at
  const canOpenLogs = typeof window !== 'undefined' && Boolean(window.amethystDesktop?.openLogs)

  const messages = {
    starting: 'Starting the engine.',
    connecting: (server?.attempts || 0) > 1
      ? `Waiting for the engine. Attempt ${server.attempts}.`
      : 'Linking the app to the engine.',
    restoring: 'Bringing back your chats and settings. This is the slow path.',
    ready: 'Opening your workspace.',
    offline: server?.error || 'No reply from the engine. Restart it, or check the logs.',
  }

  const steps = Array.from({ length: 3 }, (_, i) => ({
    filled: i < done,
    live: !offline && phase !== 'ready' && i === done,
  }))

  return (
    <div
      className={`boot-scene is-${phase}${night ? ' is-night' : ''}${leaving ? ' is-leaving' : ''}`}
      role="status"
      aria-live="polite"
      aria-label={`${words[at]}. ${messages[phase]}`}
    >
      <div className={`boot-tide boot-tide--${tone}`} style={{ '--tide-h': HEIGHTS[phase] || '54%' }}>
        {!offline && (
          <>
            <span className="boot-blob boot-blob--a" aria-hidden="true" />
            <span className="boot-blob boot-blob--b" aria-hidden="true" />
          </>
        )}
      </div>

      <div className="boot-words" aria-hidden="true">
        <div className="boot-words-track" style={{ transform: `translateY(${(1 - at) * 1.2}em)` }}>
          {words.map((text, i) => (
            <div
              key={text}
              className="boot-word"
              style={{ opacity: i === at ? 1 : Math.abs(i - at) === 1 ? 0.13 : 0 }}
            >
              {text}
            </div>
          ))}
        </div>
      </div>

      <div className="boot-foot">
        <div className="boot-id">
          <div className="boot-brand" aria-hidden="true">
            <svg width="46" height="52" viewBox="119 124 608 688" role="img" aria-label="Amethyst">
              <g fill="#8540ff">
                <path d="M420 127 L578 270 L444 724 L450 733 L636 573 L712 573 L708 586 L420 808 L132 586 L128 575 L212 574 L392 737 L398 729 L262 270 Z" />
                <path d="M150 336 L258 354 L384 704 L220 548 L122 524 Z" />
                <path d="M692 334 L580 358 L460 704 L626 546 L718 523 Z" />
              </g>
            </svg>
          </div>
          <div className="boot-copy">
            <p className="boot-name">Amethyst</p>
            <p className="boot-message">{messages[phase]}</p>
          </div>
        </div>

        {!offline && (
          <div className="boot-steps" role="img" aria-label={`Step ${Math.min(done + 1, 3)} of 3`}>
            {steps.map((step, i) => (
              <span key={i} className={`boot-step${step.filled ? ' is-filled' : ''}${step.live ? ' is-live' : ''}`}>
                {step.live && <span className="boot-step-sweep" aria-hidden="true" />}
              </span>
            ))}
          </div>
        )}

        {offline && (
          <div className="boot-actions">
            <button type="button" className="boot-btn boot-btn--primary" onClick={onRetry}>
              Try again
            </button>
            {canOpenLogs && (
              <button type="button" className="boot-btn boot-btn--ghost" onClick={() => window.amethystDesktop.openLogs()}>
                View logs
              </button>
            )}
            {onRemote && (
              <button type="button" className="boot-btn boot-btn--ghost" onClick={onRemote}>
                This is not the machine
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
