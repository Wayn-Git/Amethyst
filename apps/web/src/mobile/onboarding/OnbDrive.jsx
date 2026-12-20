import React, { useState } from 'react'
import { Lock, Eye, EyeOff } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { setSecureKey } from '../secureStorage.js'
import { syncProviderToBackend } from '../liveBridge.js'
import { SkyShell, SkyInfoCard } from './SkyShell.jsx'
import './onboarding.css'

/* Drive.dc.html: Sky header ("Google Drive" / "Step 2 of 4"),
   COMPOSIO API KEY input, Paste + Open dashboard buttons,
   keystore reassurance card, Continue (and optional Skip) footer. */
export default function OnbDrive({
  initialKey = '',
  onBack,
  onOpenHelp,
  onSaved,
  onSkip,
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
      // Clipboard blocked
    }
    onNotify?.('Paste your Composio key into the field')
  }

  const handleOpenDashboard = () => {
    if (typeof window !== 'undefined') {
      window.open('https://app.composio.dev/settings', '_blank', 'noopener,noreferrer')
    }
  }

  const handleContinue = async () => {
    const clean = apiKey.trim()
    if (!clean) {
      setErrorMsg('Enter your Composio API key or skip for now.')
      return
    }
    if (clean.length < 8) {
      setErrorMsg('That key wasn’t accepted. Check it and try again.')
      return
    }
    setSaving(true)
    setErrorMsg('')
    try {
      await setSecureKey('COMPOSIO_API_KEY', clean)
      await setSecureKey('SPIKE_DRIVE_FOLDER', 'amethyst-library')
      await syncProviderToBackend({ provider: 'composio', apiKey: clean, userId: 'default' })
      onSaved?.(clean)
    } catch {
      setErrorMsg('Could not store key in keystore. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <SkyShell
      title="Google Drive"
      subtitle="Step 2 of 4"
      onBack={onBack}
      onOpenHelp={onOpenHelp}
      footer={(
        <>
          {onSkip ? (
            <AppButton
              variant="plain"
              className="sky-btn sky-btn--secondary"
              onClick={onSkip}
            >
              Skip for now
            </AppButton>
          ) : null}
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--primary"
            disabled={saving}
            onClick={handleContinue}
          >
            {saving ? 'Saving…' : 'Continue'}
          </AppButton>
        </>
      )}
    >
      <div>
        <label className="sky-field-label" htmlFor="onb-drive-key">
          COMPOSIO API KEY
        </label>
        <div className="sky-field-wrap">
          <Input
            id="onb-drive-key"
            type={revealed ? 'text' : 'password'}
            value={apiKey}
            placeholder="ck_..."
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
          onClick={handleOpenDashboard}
        >
          Open dashboard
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
