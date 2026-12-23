import React, { useState, useEffect, useCallback, useRef } from 'react'
import { motion, AnimatePresence, MotionConfig } from 'framer-motion'
import { safeStorage } from '../../lib/storage.js'
import { getSecureKey } from '../secureStorage.js'
import { getBundle, saveBundle } from '../bundle.js'
import { decodeAndValidateQr } from '../pairingClient.js'
import { pairFromCode, pairFromQrCode } from '../liveBridge.js'
import { syncCollections } from '../collectionsSync.js'
import { isReducedMotionActive } from '../motionTokens.js'
import { applyAppearanceToDocument, loadPhase5State } from '../phase5/phase5Data.js'

import {
  loadOnboardingState,
  saveOnboardingState,
  clearOnboardingState,
} from '../onboarding/onboardingState.js'
import { SkyToast } from '../onboarding/SkyShell.jsx'

import OnbWelcome from '../onboarding/OnbWelcome.jsx'
import OnbHub from '../onboarding/OnbHub.jsx'
import OnbScan from '../onboarding/OnbScan.jsx'
import OnbCamera from '../onboarding/OnbCamera.jsx'
import OnbScanError from '../onboarding/OnbScanError.jsx'
import OnbEnterCode from '../onboarding/OnbEnterCode.jsx'
import OnbConnecting from '../onboarding/OnbConnecting.jsx'
import OnbDrive from '../onboarding/OnbDrive.jsx'
import OnbMicrosoft from '../onboarding/OnbMicrosoft.jsx'
import OnbGemini from '../onboarding/OnbGemini.jsx'
import OnbModels from '../onboarding/OnbModels.jsx'
import OnbAllSet from '../onboarding/OnbAllSet.jsx'
import OnbPermissions from '../onboarding/OnbPermissions.jsx'
import OnbHelp from '../onboarding/OnbHelp.jsx'
import '../onboarding/onboarding.css'
import '../phase5/phase5.css'
import '../phase5/mobileMotion.css'

const pageEase = { duration: 0.25, ease: [0.22, 1, 0.36, 1] }
const reducedEase = { duration: 0.12 }

const reducedStepVariants = {
  enter: { opacity: 0, zIndex: 2 },
  center: { opacity: 1, zIndex: 2, transition: reducedEase },
  exit: { opacity: 0, zIndex: 1, pointerEvents: 'none', transition: reducedEase },
}

const stepVariants = {
  enter: (dir) => ({
    x: dir > 0 ? '100%' : '-100%',
    opacity: 1,
    zIndex: 2,
  }),
  center: {
    x: 0,
    opacity: 1,
    zIndex: 2,
    transition: pageEase,
  },
  exit: (dir) => ({
    x: dir > 0 ? '-24%' : '24%',
    opacity: 0.4,
    zIndex: 1,
    pointerEvents: 'none',
    transition: pageEase,
  }),
}

const pageStyle = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  overflow: 'hidden',
  backfaceVisibility: 'hidden',
}

export default function MobileOnboarding({
  onGetStarted,
  onPaired,
  onComplete,
  onCancel,
  direction: initialDirection = 1,
  initialStep,
}) {
  const [state, setState] = useState(() => {
    const loaded = loadOnboardingState()
    if (initialStep) loaded.step = initialStep
    return loaded
  })
  const [navDirection, setNavDirection] = useState(initialDirection)
  const [helpReturnStep, setHelpReturnStep] = useState('welcome')
  const [geminiKey, setGeminiKeyState] = useState('')
  const [driveKey, setDriveKeyState] = useState('')
  const [pendingPairTask, setPendingPairTask] = useState(null)
  const [toast, setToast] = useState(null)
  const [appearance] = useState(() => loadPhase5State().appearance)
  const reducedMotion = isReducedMotionActive(appearance?.reducedMotion)
  const toastTimerRef = useRef(null)

  useEffect(() => {
    applyAppearanceToDocument(appearance)
  }, [appearance])

  const showToast = useCallback((message, tone = 'status') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    setToast({ message, tone })
    toastTimerRef.current = setTimeout(() => setToast(null), 2400)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }
  }, [])

  // Persist non-secret Phase 1 progress so closing/reloading resumes cleanly.
  useEffect(() => {
    saveOnboardingState(state)
  }, [state])

  // Load any previously saved keys from secureStorage (zero network calls).
  useEffect(() => {
    let active = true
    const loadKeys = async () => {
      try {
        const [gk, dk] = await Promise.all([
          getSecureKey('GEMINI_API_KEY'),
          getSecureKey('COMPOSIO_API_KEY'),
        ])
        if (!active) return
        if (gk) setGeminiKeyState(gk)
        if (dk) setDriveKeyState(dk)
      } catch {
        // non-blocking
      }
    }
    loadKeys()
    return () => { active = false }
  }, [])

  const goTo = useCallback((nextStep, dir = 1, patch = null) => {
    setNavDirection(dir)
    setState((prev) => ({
      ...prev,
      ...(patch || {}),
      step: nextStep,
    }))
  }, [])

  const openHelpFrom = useCallback((fromStep) => {
    setHelpReturnStep(fromStep)
    goTo('help', 1)
  }, [goTo])

  const handleQrScanned = useCallback((rawCode) => {
    try {
      const qrPayload = decodeAndValidateQr(rawCode)
      setPendingPairTask(() => (opts) => pairFromQrCode(rawCode, opts))
      goTo('connecting', 1, {
        path: 'pc',
        pcName: qrPayload.hosts?.[0] || 'Desktop PC',
        pairingTransport: 'wifi',
      })
    } catch (err) {
      goTo('pair_fail', 1, {
        pairErrorTitle: err?.code === 'EXPIRED_QR' ? 'QR code expired' : 'Couldn’t read QR code',
        pairErrorBody: err?.message || 'The PC didn’t answer in time.',
      })
    }
  }, [goTo])

  const handleFinish = useCallback(async () => {
    safeStorage.setItem('amethyst.onboarding_seen', '1')
    clearOnboardingState()

    try {
      let b = await getBundle()
      if (!b) {
        const gk = geminiKey || (await getSecureKey('GEMINI_API_KEY')) || ''
        const dk = driveKey || (await getSecureKey('COMPOSIO_API_KEY')) || ''
        b = {
          device_id: `phone_${Date.now().toString(36)}`,
          llm: {
            provider: 'gemini',
            model: 'gemini-2.5-flash',
            api_key: gk,
            providers: [
              {
                provider: 'gemini',
                model: 'gemini-2.5-flash',
                api_key: gk,
              },
            ],
            default: 0,
          },
          composio: dk ? { api_key: dk, user_id: 'default' } : {},
          drive: { root_folder_id: 'amethyst-library', inbox_folder_id: 'amethyst-inbox' },
          microsoft: { connected: state.todoConnected },
          prompts: { summary: 'Summarize concisely with key takeaways and actions.' },
        }
        await saveBundle(b)
      }
    } catch {
      // non-blocking in UI-only phase
    }

    if (onComplete) {
      onComplete()
    } else if (onPaired) {
      onPaired(true)
    } else if (onGetStarted) {
      onGetStarted()
    }
  }, [driveKey, geminiKey, onComplete, onGetStarted, onPaired, state.todoConnected])

  const step = state.step

  return (
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
      <div className="onb-shell">
        <AnimatePresence mode="sync" custom={navDirection} initial={false}>
        {step === 'welcome' && (
          <motion.div
            key="welcome"
            style={pageStyle}
            custom={navDirection}
            variants={reducedMotion ? reducedStepVariants : stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbWelcome
              onScanPc={() => goTo('pair', 1, { path: 'pc' })}
              onSetupPhone={() => goTo('setup', 1, { path: 'phone' })}
            />
          </motion.div>
        )}

        {step === 'pair' && (
          <motion.div
            key="pair"
            style={pageStyle}
            custom={navDirection}
            variants={reducedMotion ? reducedStepVariants : stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbScan
              onScan={handleQrScanned}
              onClose={() => (onCancel ? onCancel() : goTo('welcome', -1))}
              onOpenHelp={() => openHelpFrom('pair')}
              onEnterCode={() => goTo('code', 1, { path: 'pc', pairingTransport: 'wifi' })}
              onNotify={(msg) => showToast(msg)}
            />
          </motion.div>
        )}

        {step === 'camera_off' && (
          <motion.div
            key="camera_off"
            style={pageStyle}
            custom={navDirection}
            variants={reducedMotion ? reducedStepVariants : stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbCamera
              onBack={() => goTo('pair', -1)}
              onOpenHelp={() => openHelpFrom('camera_off')}
              onRetry={() => goTo('pair', -1)}
              onEnterCode={() => goTo('code', 1)}
            />
          </motion.div>
        )}

        {step === 'code' && (
          <motion.div
            key="code"
            style={pageStyle}
            custom={navDirection}
            variants={reducedMotion ? reducedStepVariants : stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbEnterCode
              code={state.pairingCode}
              pcFound
              pcSubtitle={state.pairingTransport === 'usb' ? 'Connected over USB cable' : 'Same Wi-Fi network'}
              onBack={() => goTo('pair', -1)}
              onNoMatch={() => goTo('pair_fail', 1, {
                pairErrorTitle: 'Pairing timed out',
                pairErrorBody: 'The PC didn’t answer in time.',
              })}
              onCodesMatch={({ code, host } = {}) => {
                const digits = String(code || state.pairingCode || '').replace(/\D/g, '')
                const formatted = digits.length === 6 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : state.pairingCode
                setPendingPairTask(() => (opts) => pairFromCode(digits, { customHost: host || '', ...opts }))
                goTo('connecting', 1, {
                  path: 'pc',
                  pairingCode: formatted,
                  pcName: host || state.pcName || 'Desktop PC',
                })
              }}
            />
          </motion.div>
        )}

        {step === 'connecting' && (
          <motion.div
            key="connecting"
            style={pageStyle}
            custom={navDirection}
            variants={reducedMotion ? reducedStepVariants : stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbConnecting
              pcName={state.pcName}
              runPair={pendingPairTask}
              onBack={() => goTo('code', -1)}
              onCancel={() => {
                setPendingPairTask(null)
                goTo('welcome', -1, { path: null })
              }}
              onPairFailed={(err) => {
                setPendingPairTask(null)
                goTo('pair_fail', 1, {
                  pairErrorTitle: err?.code === 'DENIED' ? 'Pairing denied' : 'Couldn’t connect',
                  pairErrorBody: err?.message || 'The PC didn’t answer in time.',
                })
              }}
              onCompleteImport={async (bundle) => {
                const hasLlm = Boolean(bundle?.llm?.api_key || bundle?.llm?.providers?.some((p) => p.api_key))
                const hasDrive = Boolean(bundle?.composio?.api_key || bundle?.drive?.connected)
                const hasMs = Boolean(bundle?.microsoft?.refresh_token || bundle?.microsoft?.refreshToken)
                await Promise.race([
                  syncCollections().catch(() => {}),
                  new Promise((resolve) => setTimeout(resolve, 2500)),
                ])
                setState((prev) => ({
                  ...prev,
                  geminiConfigured: hasLlm || prev.geminiConfigured,
                  driveConfigured: hasDrive || prev.driveConfigured,
                  todoConnected: hasMs || prev.todoConnected,
                  pcName: bundle?.hosts?.[0] || prev.pcName,
                }))
              }}
              onContinue={() => {
                if (initialStep === 'pair' || initialStep === 'code' || safeStorage.getItem('amethyst.onboarding_seen') === '1') {
                  handleFinish()
                } else {
                  goTo('permissions', 1)
                }
              }}
            />
          </motion.div>
        )}

        {step === 'pair_fail' && (
          <motion.div
            key="pair_fail"
            style={pageStyle}
            custom={navDirection}
            variants={reducedMotion ? reducedStepVariants : stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbScanError
              errorTitle={state.pairErrorTitle}
              errorMessage={state.pairErrorBody}
              onBack={() => goTo('pair', -1)}
              onOpenHelp={() => openHelpFrom('pair_fail')}
              onTryAgain={() => goTo('pair', -1)}
              onSkipPc={() => goTo('setup', 1, { path: 'phone' })}
              onStartUsb={() => goTo('code', 1, { pairingTransport: 'usb', path: 'pc' })}
            />
          </motion.div>
        )}

        {step === 'setup' && (
          <motion.div
            key="setup"
            style={pageStyle}
            custom={navDirection}
            variants={reducedMotion ? reducedStepVariants : stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbHub
              geminiConfigured={state.geminiConfigured}
              driveConfigured={state.driveConfigured}
              driveSkipped={state.driveSkipped}
              msConfigured={state.todoConnected}
              msSkipped={state.todoSkipped}
              modelsCount={state.connectedModels.length}
              onBack={() => goTo('welcome', -1)}
              onOpenHelp={() => openHelpFrom('setup')}
              onOpenGemini={() => goTo('gemini', 1)}
              onOpenDrive={() => goTo('drive', 1)}
              onOpenMicrosoft={() => goTo('todo', 1)}
              onOpenModels={() => goTo('models', 1)}
              onContinue={() => {
                if (initialStep === 'pair' || initialStep === 'code' || safeStorage.getItem('amethyst.onboarding_seen') === '1') {
                  finishOnboarding()
                } else {
                  goTo('permissions', 1)
                }
              }}
            />
          </motion.div>
        )}

        {step === 'gemini' && (
          <motion.div
            key="gemini"
            style={pageStyle}
            custom={navDirection}
            variants={reducedMotion ? reducedStepVariants : stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbGemini
              initialKey={geminiKey}
              onBack={() => goTo('setup', -1)}
              onOpenHelp={() => openHelpFrom('gemini')}
              onNotify={(msg) => showToast(msg)}
              onSaved={(key) => {
                setGeminiKeyState(key)
                goTo('drive', 1, { geminiConfigured: true })
              }}
            />
          </motion.div>
        )}

        {step === 'drive' && (
          <motion.div
            key="drive"
            style={pageStyle}
            custom={navDirection}
            variants={reducedMotion ? reducedStepVariants : stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbDrive
              initialKey={driveKey}
              onBack={() => goTo('gemini', -1)}
              onOpenHelp={() => openHelpFrom('drive')}
              onNotify={(msg) => showToast(msg)}
              onSaved={(key) => {
                setDriveKeyState(key)
                goTo('todo', 1, { driveConfigured: true, driveSkipped: false })
              }}
              onSkip={() => goTo('todo', 1, { driveSkipped: true })}
            />
          </motion.div>
        )}

        {step === 'todo' && (
          <motion.div
            key="todo"
            style={pageStyle}
            custom={navDirection}
            variants={reducedMotion ? reducedStepVariants : stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbMicrosoft
              connected={state.todoConnected}
              onBack={() => goTo('drive', -1)}
              onOpenHelp={() => openHelpFrom('todo')}
              onSkip={() => goTo('models', 1, { todoSkipped: true })}
              onConnected={() => {
                setState((prev) => ({ ...prev, todoConnected: true, todoSkipped: false }))
                showToast('Microsoft To Do connected')
              }}
              onContinue={() => goTo('models', 1)}
            />
          </motion.div>
        )}

        {step === 'models' && (
          <motion.div
            key="models"
            style={pageStyle}
            custom={navDirection}
            variants={reducedMotion ? reducedStepVariants : stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbModels
              connectedProviders={state.connectedModels}
              onBack={() => goTo('todo', -1)}
              onOpenHelp={() => openHelpFrom('models')}
              onProviderConnected={(providerId) => {
                setState((prev) => ({
                  ...prev,
                  connectedModels: prev.connectedModels.includes(providerId)
                    ? prev.connectedModels
                    : [...prev.connectedModels, providerId],
                }))
              }}
              onDone={() => goTo('done', 1)}
            />
          </motion.div>
        )}

        {step === 'done' && (
          <motion.div
            key="done"
            style={pageStyle}
            custom={navDirection}
            variants={reducedMotion ? reducedStepVariants : stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbAllSet
              geminiReady={state.geminiConfigured}
              driveReady={state.driveConfigured}
              msReady={state.todoConnected}
              modelsReady
              pcPaired={state.path === 'pc'}
              onBack={() => goTo('models', -1)}
              onPairPc={() => goTo('pair', 1, { path: 'pc' })}
              onFinish={handleFinish}
            />
          </motion.div>
        )}

        {step === 'permissions' && (
          <motion.div
            key="permissions"
            style={pageStyle}
            custom={navDirection}
            variants={reducedMotion ? reducedStepVariants : stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbPermissions
              permissions={state.permissions}
              onUpdatePermission={(key, nextState) => {
                setState((prev) => ({
                  ...prev,
                  permissions: prev.permissions.map((p) => (
                    p.key === key ? { ...p, state: nextState } : p
                  )),
                }))
              }}
              onBack={() => goTo(state.path === 'pc' ? 'connecting' : 'setup', -1)}
              onDone={() => {
                if (state.path === 'pc') {
                  handleFinish()
                } else {
                  goTo('done', 1)
                }
              }}
            />
          </motion.div>
        )}

        {step === 'help' && (
          <motion.div
            key="help"
            style={pageStyle}
            custom={navDirection}
            variants={reducedMotion ? reducedStepVariants : stepVariants}
            initial="enter"
            animate="center"
            exit="exit"
          >
            <OnbHelp
              onBack={() => goTo(helpReturnStep || 'welcome', -1)}
              onOpenPair={() => goTo('pair', 1, { path: 'pc' })}
              onOpenGemini={() => goTo('gemini', 1, { path: 'phone' })}
              onOpenDrive={() => goTo('drive', 1, { path: 'phone' })}
              onOpenSetup={() => goTo('setup', 1, { path: 'phone' })}
            />
          </motion.div>
        )}
      </AnimatePresence>

      <SkyToast toast={toast} />
      </div>
    </MotionConfig>
  )
}
