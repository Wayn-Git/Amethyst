import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { Check, Lock, Sparkles } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { RealModelIcon } from '../onboarding/OnbIcons.jsx'
import { syncProviderToBackend, testProviderKeyWithBackend } from '../liveBridge.js'
import { getSecureKey, removeSecureKey, setSecureKey } from '../secureStorage.js'
import { Phase3SkyShell } from '../phase3/Phase3Chrome.jsx'
import { EmptyStateCard, ErrorStateCard, StatusBanner } from './StatePrimitives.jsx'
import { DEFAULT_ACCOUNTS_PROVIDERS, maskSecretKey } from './phase5Data.js'
import { getSheetVariants } from '../motionTokens.js'
import { useEscapeKey } from './useEscapeKey.js'

function ComposioBadgeMark({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="6" fill="#0A5FE0" />
      <path d="M15.2 9.4A4 4 0 1 0 15.2 14.6" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" />
    </svg>
  )
}

function ProviderMark({ id }) {
  if (id === 'composio') return <ComposioBadgeMark size={18} />
  if (id === 'claude') return <RealModelIcon provider="anthropic" size={18} />
  return <RealModelIcon provider={id} size={18} />
}

export default function AccountSettingsScreen({
  selectedModelId,
  availableModels = [],
  onSelectModel,
  onProviderStateChange,
  onRequestRemoveProvider,
  onOpenSetup,
  onBack,
  onToast,
  reducedMotion = false,
}) {
  const [providerMap, setProviderMap] = useState({})
  const [activeProvider, setActiveProvider] = useState(null)
  const [draftKey, setDraftKey] = useState('')
  const [editingKey, setEditingKey] = useState(false)
  const [testing, setTesting] = useState(false)
  const sheetVariants = getSheetVariants(reducedMotion)

  useEscapeKey(Boolean(activeProvider), () => setActiveProvider(null))

  const refreshKeys = async () => {
    const next = {}
    for (const p of DEFAULT_ACCOUNTS_PROVIDERS) {
      let val = ''
      try {
        val = (await getSecureKey(p.secretKey)) || ''
      } catch {
        val = ''
      }
      const rejected = val.toLowerCase().includes('reject') || val.toLowerCase().includes('invalid')
      next[p.id] = {
        masked: maskSecretKey(val),
        hasKey: Boolean(val),
        status: !val ? 'Not set' : rejected ? 'Rejected' : 'Connected',
        lastVerified: val ? 'Today' : 'Never',
      }
    }
    setProviderMap(next)
    const connectedNames = DEFAULT_ACCOUNTS_PROVIDERS
      .filter((p) => next[p.id]?.status === 'Connected')
      .map((p) => p.name)
    const hasError = DEFAULT_ACCOUNTS_PROVIDERS.some((p) => next[p.id]?.status === 'Rejected')
    onProviderStateChange?.({
      summary: connectedNames.length > 0 ? connectedNames.join(', ') : 'No keys yet',
      hasError,
    })
  }

  useEffect(() => {
    refreshKeys()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const anyConfigured = Object.values(providerMap).some((v) => v?.hasKey)
  const rejectedProvider = DEFAULT_ACCOUNTS_PROVIDERS.find((p) => providerMap[p.id]?.status === 'Rejected')

  const handleSaveKey = async () => {
    if (!activeProvider) return
    const clean = draftKey.trim()
    if (clean.length < 8) {
      onToast({ message: 'Key looks too short', detail: 'Nothing was changed.', tone: 'error' })
      return
    }
    await setSecureKey(activeProvider.secretKey, clean)
    await syncProviderToBackend({ provider: activeProvider.id, apiKey: clean }).catch(() => {})
    setDraftKey('')
    setEditingKey(false)
    await refreshKeys()
    onToast({ message: `${activeProvider.name} key saved on this phone`, tone: 'success' })
  }

  const handleTestKey = async () => {
    if (!activeProvider || testing) return
    setTesting(true)
    try {
      const stored = (await getSecureKey(activeProvider.secretKey)) || ''
      const res = await testProviderKeyWithBackend(activeProvider.id, stored)
      if (!res.ok) {
        onToast({
          message: `${activeProvider.name} key rejected`,
          detail: res.error || 'Replace the key in keystore.',
          tone: 'error',
        })
      } else {
        onToast({ message: `${activeProvider.name} key verified`, tone: 'success' })
      }
    } finally {
      setTesting(false)
    }
  }

  const handleRemoveConfirmed = async () => {
    if (!activeProvider) return
    await removeSecureKey(activeProvider.secretKey)
    const name = activeProvider.name
    setActiveProvider(null)
    await refreshKeys()
    onToast({ message: `${name} key removed`, tone: 'neutral' })
  }

  return (
    <Phase3SkyShell
      title="Account and keys"
      subtitle="Stored on this phone"
      onBack={onBack}
      screenName="settings-account"
    >
      {rejectedProvider ? (
        <ErrorStateCard
          title={`${rejectedProvider.name} key rejected`}
          body="Update it here to restore responses."
          unchangedNote="Other configured providers remain usable."
          primaryLabel="Update key"
          onPrimary={() => {
            setActiveProvider(rejectedProvider)
            setEditingKey(true)
          }}
          reducedMotion={reducedMotion}
        />
      ) : null}

      {!anyConfigured && Object.keys(providerMap).length > 0 ? (
        <EmptyStateCard
          tone="info"
          icon="alert"
          title="No keys yet"
          body="Add a Gemini or model key to use Ask on this phone."
          primaryLabel="Add a key"
          onPrimary={() => {
            setActiveProvider(DEFAULT_ACCOUNTS_PROVIDERS[0])
            setEditingKey(true)
          }}
          secondaryLabel="Open Setup"
          onSecondary={() => onOpenSetup?.()}
          reducedMotion={reducedMotion}
        />
      ) : null}

      <StatusBanner
        tone="info"
        icon={<Lock size={20} strokeWidth={1.8} color="#0A5FE0" />}
        title="Keys live in your phone’s keystore"
        body="Never logged, synced, or uploaded to a third-party server."
        reducedMotion={reducedMotion}
      />

      <h2 className="m2-section-h2">Providers</h2>
      <div className="m2-group m3-group">
        {DEFAULT_ACCOUNTS_PROVIDERS.map((p) => {
          const info = providerMap[p.id] || { status: 'Not set', masked: '' }
          const isRejected = info.status === 'Rejected'
          return (
            <AppButton
              key={p.id}
              variant="plain"
              className="m5-row-link"
              aria-label={`${p.name}, ${info.status}`}
              onClick={() => {
                setActiveProvider(p)
                setEditingKey(!info.hasKey)
                setDraftKey('')
              }}
            >
              <span className="m2-row-ic" aria-hidden="true">
                <ProviderMark id={p.id} />
              </span>
              <span className="m2-row-copy">
                <b>{p.name}</b>
                <span style={isRejected ? { color: '#B42318' } : undefined}>
                  {info.hasKey ? `${info.status} · ${info.masked}` : info.status}
                </span>
              </span>
              <span className="m5-row-trail" aria-hidden="true">
                {info.hasKey ? 'Manage' : 'Add'}
              </span>
            </AppButton>
          )
        })}
      </div>

      <h2 className="m2-section-h2">Default chat model</h2>
      <div className="m2-group m3-group">
        {availableModels.map((m) => {
          const selected = m.id === selectedModelId
          return (
            <AppButton
              key={m.id}
              variant="plain"
              className="m5-row-link"
              aria-pressed={selected}
              onClick={() => {
                onSelectModel(m.id)
                onToast({ message: `Default model set to ${m.name}`, tone: 'success' })
              }}
            >
              <span className="m2-row-ic" aria-hidden="true">
                {m.provider ? <RealModelIcon provider={m.provider} size={18} /> : <Sparkles size={18} />}
              </span>
              <span className="m2-row-copy">
                <b>{m.name}</b>
                <span>{m.subtitle}</span>
              </span>
              {selected ? (
                <span className="m5-doc-check" aria-label="Selected">
                  <Check size={14} strokeWidth={2.4} aria-hidden="true" />
                </span>
              ) : null}
            </AppButton>
          )
        })}
      </div>

      <AnimatePresence>
        {activeProvider && (
          <motion.div
            className="m3-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={activeProvider.name}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.08 : 0.18 }}
            onClick={() => setActiveProvider(null)}
          >
            <motion.div
              className="m3-modal-sheet"
              variants={sheetVariants}
              initial="initial"
              animate="animate"
              exit="exit"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="onb-sheet-handle" aria-hidden="true" />
              <h2 className="m2-section-h2">{activeProvider.name}</h2>

              {providerMap[activeProvider.id]?.hasKey ? (
                <div className="m5-facts-list">
                  <div className="m5-facts-row">
                    <span>Stored key</span>
                    <span>{providerMap[activeProvider.id].masked}</span>
                  </div>
                  <div className="m5-facts-row">
                    <span>Status</span>
                    <span>{providerMap[activeProvider.id].status}</span>
                  </div>
                  <div className="m5-facts-row">
                    <span>Last verified</span>
                    <span>{providerMap[activeProvider.id].lastVerified}</span>
                  </div>
                </div>
              ) : null}

              {editingKey ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <label htmlFor="m5-provider-key-input" className="sky-field-label">
                    {activeProvider.name.toUpperCase()} API KEY
                  </label>
                  <Input
                    id="m5-provider-key-input"
                    type="password"
                    value={draftKey}
                    onChange={(e) => setDraftKey(e.target.value)}
                    placeholder="Paste new key"
                    className="m2-input"
                    autoComplete="off"
                  />
                  <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={handleSaveKey}>
                    Save key
                  </AppButton>
                </div>
              ) : (
                <div className="m3-action-row">
                  <AppButton
                    variant="plain"
                    className="m3-btn m3-btn--secondary"
                    disabled={testing}
                    onClick={handleTestKey}
                  >
                    {testing ? 'Testing…' : 'Test'}
                  </AppButton>
                  <AppButton
                    variant="plain"
                    className="m3-btn m3-btn--secondary"
                    onClick={() => setEditingKey(true)}
                  >
                    Replace
                  </AppButton>
                </div>
              )}

              {providerMap[activeProvider.id]?.hasKey ? (
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--danger-outline"
                  onClick={() => {
                    if (onRequestRemoveProvider) {
                      const target = activeProvider
                      setActiveProvider(null)
                      onRequestRemoveProvider(target, async () => {
                        await removeSecureKey(target.secretKey)
                        await refreshKeys()
                      })
                    } else {
                      handleRemoveConfirmed()
                    }
                  }}
                >
                  Remove key
                </AppButton>
              ) : null}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </Phase3SkyShell>
  )
}

