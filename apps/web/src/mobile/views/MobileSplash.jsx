import React from 'react'
import { motion } from 'framer-motion'
import { M_EASE_CUSTOM } from '../motionTokens.js'
import './MobileSplash.css'

const WORDMARK = 'Amethyst'.split('')
const CENTER_ORIGIN = { transformBox: 'view-box', transformOrigin: '295px 570px' }
const WING_ORIGIN = { transformBox: 'view-box', transformOrigin: '295px 452px' }
const BASE_ORIGIN = { transformBox: 'view-box', transformOrigin: '295px 570px' }

/* SkySplash boot screen: #1766CF -> #3F8AE6, white 84x96 Nova mark,
   measured Amethyst wordmark, 20px gap.
   The Nova crystal blooms open facet by facet from a halo, the wordmark
   tracks in letter by letter, then tapping or booting skips straight into
   the app with the radial mask bloom. */
export default function MobileSplash({ blooming = false, onSkip }) {
  return (
    <div
      className={'m-splash' + (blooming ? ' is-blooming' : '')}
      role="status"
      aria-label="Amethyst is starting"
      onClick={onSkip}
    >
      <div className="m-splash-bg" />

      <div className="m-splash-lockup">
        <div className="m-splash-crystal-wrap">
          <motion.span
            className="m-splash-halo"
            aria-hidden="true"
            initial={{ opacity: 0.55, scale: 0.5 }}
            animate={{ opacity: 0, scale: 1.45 }}
            transition={{ duration: 0.95, ease: M_EASE_CUSTOM, delay: 0.08 }}
          />
          <svg
            className="m-splash-crystal"
            width="84"
            height="96"
            viewBox="78 78 434 494"
            fill="#fff"
            role="img"
            aria-label="Nova"
          >
            <motion.path
              d="M295 80L405 183 310 515H283L185 183z"
              style={CENTER_ORIGIN}
              initial={{ opacity: 0, y: 74, scale: 0.58, rotate: -10 }}
              animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 190, damping: 20, mass: 0.92, delay: 0.04 }}
            />
            <motion.path
              d="M100 230l80 18 75 239-97-99-78-20z"
              style={WING_ORIGIN}
              initial={{ opacity: 0, scale: 0.72, rotate: 16 }}
              animate={{ opacity: 0.78, scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 170, damping: 21, mass: 0.92, delay: 0.14 }}
            />
            <motion.path
              d="M490 230l-80 18-73 239 98-99 75-20z"
              style={WING_ORIGIN}
              initial={{ opacity: 0, scale: 0.72, rotate: -16 }}
              animate={{ opacity: 0.78, scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 170, damping: 21, mass: 0.92, delay: 0.19 }}
            />
            <motion.path
              d="M82 402h76l125 113h27l125-113h73L295 570z"
              style={BASE_ORIGIN}
              initial={{ opacity: 0, y: 52, scaleX: 0.84, scaleY: 0.45 }}
              animate={{ opacity: 0.55, y: 0, scaleX: 1, scaleY: 1 }}
              transition={{ type: 'spring', stiffness: 155, damping: 23, mass: 0.95, delay: 0.28 }}
            />
          </svg>
        </div>

        <h1 className="m-splash-word" aria-label="Amethyst">
          {WORDMARK.map((char, i) => (
            <span key={`${char}-${i}`} className="m-splash-char-mask" aria-hidden="true">
              <motion.span
                className="m-splash-char"
                initial={{ opacity: 0, y: '108%' }}
                animate={{ opacity: 1, y: '0%' }}
                transition={{
                  duration: 0.46,
                  ease: M_EASE_CUSTOM,
                  delay: 0.44 + i * 0.035,
                }}
              >
                {char}
              </motion.span>
            </span>
          ))}
        </h1>
      </div>
    </div>
  )
}
