import React from 'react'
import { motion } from 'framer-motion'
import './MobileSplash.css'

const cascade = [0, 0.18, 0.36]

/* SkySplash boot screen matching SkySplash.dc.html:
   #1766CF -> #3F8AE6, white 84x96 Nova mark, 36px Amethyst wordmark, 20px gap.
   Tap anywhere skips the wait and blooms straight into the app. */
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
            style={{ transformBox: 'view-box', transformOrigin: '295px 570px' }}
            initial={{ opacity: 0, y: 140, scale: 0.2, rotate: -25 }}
            animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }}
            transition={{ type: 'spring', stiffness: 170, damping: 22, mass: 1.05, delay: cascade[0] }}
          />
          <motion.path
            d="M100 230l80 18 75 239-97-99-78-20zM490 230l-80 18-73 239 98-99 75-20z"
            style={{ transformBox: 'view-box', transformOrigin: '295px 570px' }}
            initial={{ opacity: 0, y: 140 }}
            animate={{ opacity: 0.78, y: 0 }}
            transition={{ type: 'spring', stiffness: 150, damping: 24, mass: 1.05, delay: cascade[1] }}
          />
          <motion.path
            d="M82 402h76l125 113h27l125-113h73L295 570z"
            style={{ transformBox: 'view-box', transformOrigin: '295px 570px' }}
            initial={{ opacity: 0, y: 140 }}
            animate={{ opacity: 0.55, y: 0 }}
            transition={{ type: 'spring', stiffness: 150, damping: 24, mass: 1.05, delay: cascade[2] }}
          />
        </svg>

        <motion.h1
          className="m-splash-word"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.52, delay: 0.5, ease: [0.22, 1, 0.36, 1] }}
        >
          Amethyst
        </motion.h1>
      </div>
    </div>
  )
}
