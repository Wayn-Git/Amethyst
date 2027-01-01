import React from 'react'
import { motion } from 'framer-motion'
import { M_EASE_CUSTOM } from '../motionTokens.js'
import './MobileSplash.css'

const CENTER_ORIGIN = { transformBox: 'view-box', transformOrigin: '295px 570px' }
const WING_ORIGIN = { transformBox: 'view-box', transformOrigin: '295px 452px' }
const BASE_ORIGIN = { transformBox: 'view-box', transformOrigin: '295px 570px' }

/* SkySplash boot screen:
   Single luminous Nova crystal centerpiece (Prägnanz + Occam's Razor),
   Doherty-fast emergence (<400ms), continuous crystalline breath while held,
   and radial iris bloom into the live view. */
export default function MobileSplash({ blooming = false, onSkip }) {
  return (
    <div
      className={'m-splash' + (blooming ? ' is-blooming' : '')}
      role="status"
      aria-label="Starting"
      onClick={onSkip}
    >
      <div className="m-splash-bg" />

      <div className="m-splash-lockup">
        <div className="m-splash-crystal-wrap">
          <motion.span
            className="m-splash-halo"
            aria-hidden="true"
            initial={{ opacity: 0.65, scale: 0.42 }}
            animate={{ opacity: 0, scale: 1.75 }}
            transition={{ duration: 0.9, ease: M_EASE_CUSTOM, delay: 0.04 }}
          />
          <motion.span
            className="m-splash-glow"
            aria-hidden="true"
            initial={{ opacity: 0, scale: 0.7 }}
            animate={{ opacity: [0.35, 0.72, 0.45], scale: [0.96, 1.08, 0.98] }}
            transition={{ duration: 2.8, ease: 'easeInOut', repeat: Infinity }}
          />
          <motion.svg
            className="m-splash-crystal"
            width="92"
            height="106"
            viewBox="78 78 434 494"
            fill="#fff"
            role="img"
            aria-label="Amethyst logo"
            initial={{ scale: 0.94, opacity: 0.3 }}
            animate={blooming ? { scale: 1.08, opacity: 0 } : { scale: [1, 1.025, 1], opacity: 1 }}
            transition={
              blooming
                ? { duration: 0.42, ease: [0.22, 1, 0.36, 1] }
                : {
                    opacity: { duration: 0.24, ease: M_EASE_CUSTOM },
                    scale: { duration: 3.0, ease: 'easeInOut', repeat: Infinity, delay: 0.38 },
                  }
            }
          >
            <motion.path
              d="M295 80L405 183 310 515H283L185 183z"
              style={CENTER_ORIGIN}
              initial={{ opacity: 0.25, y: 42, scale: 0.68, rotate: -7 }}
              animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 240, damping: 21, mass: 0.84 }}
            />
            <motion.path
              d="M100 230l80 18 75 239-97-99-78-20z"
              style={WING_ORIGIN}
              initial={{ opacity: 0, x: 18, scale: 0.76, rotate: 13 }}
              animate={{ opacity: 0.82, x: 0, scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 215, damping: 22, mass: 0.86, delay: 0.07 }}
            />
            <motion.path
              d="M490 230l-80 18-73 239 98-99 75-20z"
              style={WING_ORIGIN}
              initial={{ opacity: 0, x: -18, scale: 0.76, rotate: -13 }}
              animate={{ opacity: 0.82, x: 0, scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 215, damping: 22, mass: 0.86, delay: 0.11 }}
            />
            <motion.path
              d="M82 402h76l125 113h27l125-113h73L295 570z"
              style={BASE_ORIGIN}
              initial={{ opacity: 0, y: 34, scaleX: 0.86, scaleY: 0.52 }}
              animate={{ opacity: 0.58, y: 0, scaleX: 1, scaleY: 1 }}
              transition={{ type: 'spring', stiffness: 195, damping: 23, mass: 0.9, delay: 0.16 }}
            />
          </motion.svg>
        </div>
      </div>
    </div>
  )
}
