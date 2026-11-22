import React, { useState, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { safeStorage } from '../../lib/storage.js'
import { getSecureKey, setSecureKey } from '../secureStorage.js'
import { getBundle, saveBundle } from '../bundle.js'
import { decodeAndValidateQr, pairDevice } from '../pairingClient.js'
import { storedIdentity, saveIdentity } from '../../lib/credentials.js'

import OnbWelcome from '../onboarding/OnbWelcome.jsx'
import OnbHub from '../onboarding/OnbHub.jsx'
import OnbScan from '../onboarding/OnbScan.jsx'
import OnbCamera from '../onboarding/OnbCamera.jsx'
import OnbScanError from '../onboarding/OnbScanError.jsx'
import OnbEnterCode from '../onboarding/OnbEnterCode.jsx'
import OnbImported from '../onboarding/OnbImported.jsx'
import OnbDrive from '../onboarding/OnbDrive.jsx'
import OnbMicrosoft from '../onboarding/OnbMicrosoft.jsx'
import OnbGemini from '../onboarding/OnbGemini.jsx'
import OnbModels from '../onboarding/OnbModels.jsx'
import OnbHelp from '../onboarding/OnbHelp.jsx'
import OnbAllSet from '../onboarding/OnbAllSet.jsx'
import '../onboarding/onboarding.css'

const stepVariants = {
  enter: (dir) => ({
    opacity: 0,
    x: dir > 0 ? 32 : -32,
    transition: {
      duration: 0.22,
      ease: [0.22, 1, 0.36, 1],
    },
  }),
  center: {
    opacity: 1,
    x: 0,
    transition: {
      duration: 0.22,
      ease: [0.22, 1, 0.36, 1],
    },
  },
  exit: (dir) => ({
    opacity: 0,
    x: dir > 0 ? -24 : 24,
    transition: {
      duration: 0.18,
      ease: [0.22, 1, 0.36, 1],
    },
  }),
}

const pageStyle = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  willChange: 'transform, opacity',
  overflow: 'hidden',
}

export default function MobileOnboarding({
  onGetStarted,
  onHaveCode,
  onPaired,
  onComplete,
  direction: initialDirection = 1,
}) {
  // Steps: 'welcome' | 'hub' | 'scan' | 'camera_off' | 'scan_error' | 'enter_code' | 'imported' | 'gemini' | 'drive' | 'microsoft' | 'models' | 'all_set'
  const [step, setStep] = useState('welcome')
  const [navDirection, setNavDirection] = useState(initialDirection)
  const [helpOpen, setHelpOpen] = useState(false)

  // Setup state for standalone / phone hub
  const [geminiKey, setGeminiKeyState] = useState('')
  const [driveKey, setDriveKeyState] = useState('')
  const [msConnected, setMsConnected] = useState(false)
  const [modelsAdded, setModelsAdded] = useState(0)

  // PC pairing state
  const [scanErrorMsg, setScanErrorMsg] = useState('')
  const [pairedBundle, setPairedBundle] = useState(null)
  const [pcLabel, setPcLabel] = useState("Your Computer")

  // Load existing credentials on mount if present
  useEffect(() => {
    let active = true
    const checkExisting = async () => {
      try {
        const gk = await getSecureKey('GEMINI_API_KEY')
        const dk = await getSecureKey('COMPOSIO_API_KEY')
        if (active) {
          if (gk) setGeminiKeyState(gk)
          if (dk) setDriveKeyState(dk)
        }
      } catch {}
    }
    checkExisting()
    return () => { active = false }
  }, [])

  const goTo = useCallback((nextStep, dir = 1) => {
    setNavDirection(dir)
    setStep(nextStep)
  }, [])

  // Completion handler (called by AllSet or Imported)
  const handleFinish = async () => {
    safeStorage.setItem('amethyst.onboarding_seen', '1')

    try {
      let b = await getBundle()
      if (!b) {
        const gk = geminiKey || (await getSecureKey('GEMINI_API_KEY')) || ''
        const dk = driveKey || (await getSecureKey('COMPOSIO_API_KEY')) || ''
        b = {
          device_id: `phone_${Math.random().toString(36).slice(2, 10)}`,
          llm: {
            provider: 'gemini',
            model: 'gemini-2.0-flash',
            api_key: gk,
            providers: [
              {
                provider: 'gemini',
                model: 'gemini-2.0-flash',
                api_key: gk,
              },
            ],
            default: 0,
          },
          composio: dk ? { api_key: dk, user_id: 'default' } : {},
          drive: { root_folder_id: 'amethyst-library', inbox_folder_id: 'amethyst-inbox' },
          microsoft: { connected: msConnected },
          prompts: { summary: 'Summarize concisely with key takeaways and actions.' },
        }
        await saveBundle(b)
      }
    } catch (err) {
      console.warn('[Onboarding] Error preparing bundle on finish:', err)
    }

    if (onComplete) {
      onComplete()
    } else if (onPaired) {
      onPaired(true)
    } else if (onGetStarted) {
      onGetStarted()
    }
  }

  // Handle QR scan detection
  const handleQrScanned = async (rawCode) => {
    setScanErrorMsg('')

    let qrPayload
    try {
      qrPayload = decodeAndValidateQr(rawCode)
    } catch (err) {
      setScanErrorMsg(err.message || 'Invalid QR code. Please scan the pairing code shown on your PC.')
      goTo('scan_error', 1)
      return
    }

    try {
      const result = await pairDevice({
        qrPayload,
      })

      const bundle = await getBundle()
      setPairedBundle(bundle)
      if (qrPayload.hosts?.[0]) {
        setPcLabel(qrPayload.hosts[0])
      }
      goTo('imported', 1)
    } catch (err) {
      const code = err.code || 'UNKNOWN'
      const port = err.port || qrPayload?.port
      let msg = err.message || "Couldn't reach your computer."

      if (code === 'CONNECTION_REFUSED') {
        msg = `Could not connect to PC on port ${port}. Computer refused connection.`
      } else if (code === 'CONNECT_TIMEOUT') {
        msg = 'Connection timed out. Make sure phone and PC are connected to the same Wi-Fi network.'
      } else if (code === 'DENIED') {
        msg = 'Pairing was denied on your PC.'
      } else if (code === 'APPROVAL_TIMEOUT') {
        msg = 'Pairing window expired before approval was granted.'
      }

      setScanErrorMsg(msg)
      goTo('scan_error', 1)
    }
  }

  return (
    <div className="onb-shell">
      <AnimatePresence mode="popLayout" custom={navDirection} initial={false}>
        {/* Phase 1: Welcome */}
        {step === 'welcome' && (
          <motion.div
            key="welcome"
            style={pageStyle}
            custom={navDirection}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbWelcome
              onScanPc={() => goTo('scan', 1)}
              onSetupPhone={() => goTo('hub', 1)}
            />
          </motion.div>
        )}

        {/* Phase 2: Hub */}
        {step === 'hub' && (
          <motion.div
            key="hub"
            style={pageStyle}
            custom={navDirection}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbHub
              geminiConfigured={Boolean(geminiKey)}
              driveConfigured={Boolean(driveKey)}
              msConfigured={msConnected}
              modelsCount={modelsAdded}
              onBack={() => goTo('welcome', -1)}
              onOpenHelp={() => setHelpOpen(true)}
              onOpenGemini={() => goTo('gemini', 1)}
              onOpenDrive={() => goTo('drive', 1)}
              onOpenMicrosoft={() => goTo('microsoft', 1)}
              onOpenModels={() => goTo('models', 1)}
              onContinue={() => goTo('all_set', 1)}
            />
          </motion.div>
        )}

        {/* Phase 3: QR Camera Scanner */}
        {step === 'scan' && (
          <motion.div
            key="scan"
            style={pageStyle}
            custom={navDirection}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbScan
              onScan={handleQrScanned}
              onClose={() => goTo('welcome', -1)}
              onOpenHelp={() => setHelpOpen(true)}
              onEnterCode={() => goTo('enter_code', 1)}
              onCameraOff={() => goTo('camera_off', 1)}
            />
          </motion.div>
        )}

        {/* Phase 3: Camera Off Error */}
        {step === 'camera_off' && (
          <motion.div
            key="camera_off"
            style={pageStyle}
            custom={navDirection}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbCamera
              onBack={() => goTo('welcome', -1)}
              onOpenHelp={() => setHelpOpen(true)}
              onRetry={() => goTo('scan', 1)}
              onEnterCode={() => goTo('enter_code', 1)}
            />
          </motion.div>
        )}

        {/* Phase 3: Scan / Connection Error */}
        {step === 'scan_error' && (
          <motion.div
            key="scan_error"
            style={pageStyle}
            custom={navDirection}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbScanError
              errorMessage={scanErrorMsg}
              onBack={() => goTo('scan', -1)}
              onOpenHelp={() => setHelpOpen(true)}
              onScanAgain={() => goTo('scan', 1)}
              onSetupPhone={() => goTo('hub', 1)}
            />
          </motion.div>
        )}

        {/* Phase 3: Enter 6-digit Code */}
        {step === 'enter_code' && (
          <motion.div
            key="enter_code"
            style={pageStyle}
            custom={navDirection}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbEnterCode
              onBack={() => goTo('welcome', -1)}
              onOpenHelp={() => setHelpOpen(true)}
              onScanCode={() => goTo('scan', -1)}
              onPaired={(bundle) => {
                setPairedBundle(bundle)
                goTo('imported', 1)
              }}
              onSetupPhone={() => goTo('hub', 1)}
            />
          </motion.div>
        )}

        {/* Phase 3: Imported from PC */}
        {step === 'imported' && (
          <motion.div
            key="imported"
            style={pageStyle}
            custom={navDirection}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbImported
              pcName={pcLabel}
              bundleData={pairedBundle}
              onBack={() => goTo('welcome', -1)}
              onOpenHelp={() => setHelpOpen(true)}
              onContinue={handleFinish}
              onSetupMicrosoft={() => goTo('microsoft', 1)}
            />
          </motion.div>
        )}

        {/* Phase 4: Google Drive */}
        {step === 'drive' && (
          <motion.div
            key="drive"
            style={pageStyle}
            custom={navDirection}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbDrive
              initialKey={driveKey}
              onBack={() => goTo('hub', -1)}
              onOpenHelp={() => setHelpOpen(true)}
              onSaved={(key) => {
                setDriveKeyState(key)
                goTo('hub', -1)
              }}
            />
          </motion.div>
        )}

        {/* Phase 4: Microsoft To Do */}
        {step === 'microsoft' && (
          <motion.div
            key="microsoft"
            style={pageStyle}
            custom={navDirection}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbMicrosoft
              onBack={() => goTo('hub', -1)}
              onOpenHelp={() => setHelpOpen(true)}
              onSkip={() => goTo('hub', -1)}
              onConnected={() => {
                setMsConnected(true)
                goTo('hub', -1)
              }}
            />
          </motion.div>
        )}

        {/* Phase 5: Gemini Key */}
        {step === 'gemini' && (
          <motion.div
            key="gemini"
            style={pageStyle}
            custom={navDirection}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbGemini
              initialKey={geminiKey}
              onBack={() => goTo('hub', -1)}
              onOpenHelp={() => setHelpOpen(true)}
              onSaved={(key) => {
                setGeminiKeyState(key)
                goTo('hub', -1)
              }}
            />
          </motion.div>
        )}

        {/* Phase 5: Chat Models */}
        {step === 'models' && (
          <motion.div
            key="models"
            style={pageStyle}
            custom={navDirection}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbModels
              onBack={() => goTo('hub', -1)}
              onOpenHelp={() => setHelpOpen(true)}
              onDone={() => {
                setModelsAdded((prev) => Math.max(prev, 1))
                goTo('hub', -1)
              }}
            />
          </motion.div>
        )}

        {/* Phase 6: You're All Set */}
        {step === 'all_set' && (
          <motion.div
            key="all_set"
            style={pageStyle}
            custom={navDirection}
            variants={stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbAllSet
              geminiReady={Boolean(geminiKey)}
              driveReady={Boolean(driveKey)}
              msReady={msConnected}
              modelsReady={true}
              onOpenHelp={() => setHelpOpen(true)}
              onFinish={handleFinish}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Global Help Bottom Sheet */}
      {helpOpen && (
        <OnbHelp onClose={() => setHelpOpen(false)} />
      )}
    </div>
  )
}
