import React from 'react'
import { motion } from 'framer-motion'
import { QrCode, Smartphone, ChevronRight } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import NovaMark from '../../components/NovaMark.jsx'
import './onboarding.css'

/* SkyOnboarding.dc.html: #F3F5F9 canvas, 68x68 #0A5FE0 Nova tile,
   32px Inter Tight heading, two flat white choice cards, footer reassurance. */
export default function OnbWelcome({ onScanPc, onSetupPhone }) {
  return (
    <div className="onb-shell onb-welcome">
      <main className="onb-welcome-content">
        <motion.div
          className="onb-welcome-tile"
          initial={{ scale: 0.85, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 360, damping: 26, mass: 0.8 }}
        >
          <NovaMark size={34} />
        </motion.div>

        <motion.h1
          className="onb-welcome-title"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.06, ease: [0.23, 1, 0.32, 1] }}
        >
          Welcome to Amethyst
        </motion.h1>

        <motion.p
          className="onb-welcome-sub"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.12, ease: [0.23, 1, 0.32, 1] }}
        >
          Everything you save, ask and plan, in one place.
        </motion.p>

        <div className="onb-welcome-spacer" />

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.42, delay: 0.16, ease: [0.23, 1, 0.32, 1] }}
        >
          <AppButton variant="plain" className="onb-wcard" onClick={onScanPc}>
            <span className="onb-wcard-icon" aria-hidden="true">
              <QrCode size={26} strokeWidth={1.8} />
            </span>
            <span className="onb-wcard-copy">
              <b>Scan from your computer</b>
              <span>Recommended. Imports keys and accounts.</span>
            </span>
            <ChevronRight size={22} strokeWidth={1.8} className="onb-wcard-chevron" aria-hidden="true" />
          </AppButton>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.42, delay: 0.22, ease: [0.23, 1, 0.32, 1] }}
        >
          <AppButton variant="plain" className="onb-wcard" onClick={onSetupPhone}>
            <span className="onb-wcard-icon" aria-hidden="true">
              <Smartphone size={26} strokeWidth={1.8} />
            </span>
            <span className="onb-wcard-copy">
              <b>Set up on this phone</b>
              <span>No computer needed. Add a PC later.</span>
            </span>
            <ChevronRight size={22} strokeWidth={1.8} className="onb-wcard-chevron" aria-hidden="true" />
          </AppButton>
        </motion.div>

        <motion.p
          className="onb-welcome-footer"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.36, delay: 0.28 }}
        >
          Your keys stay on this phone.
        </motion.p>
      </main>
    </div>
  )
}
