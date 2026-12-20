import React, { useState } from 'react'
import { Lock, Eye, EyeOff } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { setSecureKey } from '../secureStorage.js'
import { syncProviderToBackend } from '../liveBridge.js'
import { SkyShell, SkyInfoCard } from './SkyShell.jsx'
import './onboarding.css'

/* Gemini.dc.html: Sky header ("Gemini key" / "Step 1 of 4"),
   API KEY password input, Paste + Get a free key buttons,
   keystore reassurance card, Continue footer. */
export default function OnbGemini({
  initialKey = '',
  onBack,
  onOpenHelp,
  onSaved,
  onNotify,
}) {
  const [apiKey, setApiKey] = useState(initialKey)
  const [revealed, setRevealed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const handlePaste = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText()
        if (text && text.trim()) {
          setApiKey(text.trim())
          setErrorMsg('')
          onNotify?.('Pasted from clipboard')
          return
        }
      }
    } catch {
      // Clipboard blocked in headless/non-HTTPS context
    }
    onNotify?.('Paste your Gemini key into the field')
  }

  const handleGetFreeKey = () => {
    if (typeof window !== 'undefined') {
      window.open('https://aistudio.google.com/app/apikey', '_blank', 'noopener,noreferrer')
    }
  }

  const handleContinue = async () => {
    const clean = apiKey.trim()
    if (!clean) {
      setErrorMsg('Enter your Gemini API key to continue.')
      return
    }
    if (clean.length < 10) {
      setErrorMsg('Key looks too short. Check it and try again.')
      return
    }
    setSaving(true)
    setErrorMsg('')
    try {
      await setSecureKey('GEMINI_API_KEY', clean)
      await syncProviderToBackend({ provider: 'google', model: 'gemini-2.5-flash', apiKey: clean })
      onSaved?.(clean)
    } catch {
      setErrorMsg('Could not store key in keystore. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <SkyShell
      title="Gemini key"
      subtitle="Step 1 of 4"
      onBack={onBack}
      onOpenHelp={onOpenHelp}
      footer={(
        <AppButton
          variant="plain"
          className="sky-btn sky-btn--primary"
          disabled={saving}
          onClick={handleContinue}
        >
          {saving ? 'Saving…' : 'Continue'}
        </AppButton>
      )}
    >
      <div>
        <label className="sky-field-label" htmlFor="onb-gemini-key">
          API KEY
        </label>
        <div className="sky-field-wrap">
          <Input
            id="onb-gemini-key"
            type={revealed ? 'text' : 'password'}
            value={apiKey}
            placeholder="AIzaSy..."
            autoComplete="off"
            spellCheck={false}
            aria-invalid={Boolean(errorMsg)}
            className={`sky-input${errorMsg ? ' sky-input--error' : ''}`}
            onChange={(e) => {
              setApiKey(e.target.value)
              if (errorMsg) setErrorMsg('')
            }}
          />
          <AppButton
            variant="plain"
            className="sky-input-eye"
            aria-label={revealed ? 'Hide API key' : 'Show API key'}
            onClick={() => setRevealed((r) => !r)}
          >
            {revealed ? <EyeOff size={18} strokeWidth={1.8} aria-hidden="true" /> : <Eye size={18} strokeWidth={1.8} aria-hidden="true" />}
          </AppButton>
        </div>
        {errorMsg ? (
          <p role="alert" style={{ marginTop: 6, fontSize: 12, fontWeight: 600, color: 'var(--onb-danger)' }}>
            {errorMsg}
          </p>
        ) : null}
      </div>

      <div style={{ display: 'flex', gap: 8, flex: 'none' }}>
        <AppButton
          variant="plain"
          className="sky-btn sky-btn--secondary"
          onClick={handlePaste}
        >
          Paste
        </AppButton>
        <AppButton
          variant="plain"
          className="sky-btn sky-btn--secondary"
          onClick={handleGetFreeKey}
        >
          Get a free key
        </AppButton>
      </div>

      <SkyInfoCard
        icon={<Lock size={20} strokeWidth={1.8} />}
        title="Stored in your phone’s keystore"
        body="Never uploaded to a third-party server."
      />

      <div className="sky-spacer" />
    </SkyShell>
  )
}
