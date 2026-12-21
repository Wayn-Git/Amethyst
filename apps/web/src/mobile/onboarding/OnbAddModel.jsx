import React, { useState } from 'react'
import { X, Monitor } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { RealModelIcon } from './OnbIcons.jsx'
import './onboarding.css'

export default function OnbAddModel({ provider, onSave, onClose }) {
  const [apiKey, setApiKey] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const providerName = provider?.name || 'Anthropic'
  const defaultUrl = provider?.defaultUrl || (
    provider?.id === 'anthropic'
      ? 'https://api.anthropic.com'
      : provider?.id === 'openai'
        ? 'https://api.openai.com/v1'
        : provider?.id === 'openrouter'
          ? 'https://openrouter.ai/api/v1'
          : provider?.id === 'groq'
            ? 'https://api.groq.com/openai/v1'
            : 'http://localhost:11434/v1'
  )

  const handlePaste = async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText()
        if (text && text.trim()) {
          setApiKey(text.trim())
          setErrorMsg('')
        }
      }
    } catch {
      // clipboard unavailable
    }
  }

  const handleSave = async () => {
    if (!apiKey.trim() && provider?.id !== 'custom') {
      setErrorMsg('Enter an API key to continue.')
      return
    }
    if (provider?.id === 'custom' && baseUrl.trim()) {
      try {
        new URL(baseUrl.trim())
      } catch {
        setErrorMsg('Enter a valid endpoint URL.')
        return
      }
    }

    setSaving(true)
    setErrorMsg('')
    try {
      await onSave?.({
        provider: provider?.id || 'anthropic',
        name: providerName,
        apiKey: apiKey.trim(),
        baseUrl: baseUrl.trim() || defaultUrl,
      })
    } catch (err) {
      setErrorMsg(err.message || 'Could not save provider.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="onb-sheet-backdrop" onClick={onClose} />
      <div className="onb-sheet onb-rise" role="dialog" aria-modal="true" aria-labelledby="add-model-title">
        <div className="onb-sheet-handle" />

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 44 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="sky-badge" style={{ background: 'var(--onb-surface-2)' }} aria-hidden="true">
              {provider?.isCustom ? <Monitor size={18} strokeWidth={1.8} /> : <RealModelIcon provider={provider?.id} size={18} />}
            </span>
            <h2 id="add-model-title" style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--onb-ink)' }}>
              Add {providerName}
            </h2>
          </div>

          <AppButton
            variant="plain"
            aria-label="Close"
            style={{
              width: 44,
              height: 44,
              borderRadius: 22,
              background: 'var(--onb-ground)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--onb-ink)',
            }}
            onClick={onClose}
          >
            <X size={18} strokeWidth={1.8} aria-hidden="true" />
          </AppButton>
        </div>

        <div style={{ marginTop: 12 }}>
          <label className="sky-field-label" htmlFor="onb-model-key">
            API KEY{provider?.id === 'custom' ? ' (OPTIONAL)' : ''}
          </label>
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <Input
              id="onb-model-key"
              type="password"
              placeholder="API key..."
              value={apiKey}
              className={`sky-input${errorMsg ? ' sky-input--error' : ''}`}
              style={{ paddingRight: 14 }}
              onChange={(e) => {
                setApiKey(e.target.value)
                if (errorMsg) setErrorMsg('')
              }}
            />
            <AppButton
              variant="plain"
              className="sky-btn sky-btn--secondary"
              style={{ flex: 'none', minWidth: 76 }}
              onClick={handlePaste}
            >
              Paste
            </AppButton>
          </div>
        </div>

        <div style={{ marginTop: 12 }}>
          <label className="sky-field-label" htmlFor="onb-model-url">
            BASE URL (OPTIONAL)
          </label>
          <div style={{ marginTop: 6 }}>
            <Input
              id="onb-model-url"
              type="url"
              placeholder={defaultUrl}
              value={baseUrl}
              className="sky-input"
              style={{ paddingRight: 14 }}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          </div>
        </div>

        {errorMsg ? (
          <p role="alert" style={{ marginTop: 8, fontSize: 12, fontWeight: 600, color: 'var(--onb-danger)' }}>
            {errorMsg}
          </p>
        ) : null}

        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--secondary"
            onClick={onClose}
          >
            Cancel
          </AppButton>
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--primary"
            disabled={saving}
            onClick={handleSave}
          >
            {saving ? 'Saving…' : 'Save'}
          </AppButton>
        </div>
      </div>
    </>
  )
}
