import React, { useState } from 'react'
import { Sparkles, Monitor } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import OnbAddModel from './OnbAddModel.jsx'
import OnbModelResult from './OnbModelResult.jsx'
import { RealModelIcon } from './OnbIcons.jsx'
import { setSecureKey } from '../secureStorage.js'
import { syncProviderToBackend } from '../liveBridge.js'
import { SkyShell, SkyGroup, SkyRow, SkyCheckPill } from './SkyShell.jsx'
import './onboarding.css'

const INITIAL_PROVIDERS = [
  { id: 'openai', name: 'OpenAI', subtitle: '3 models' },
  { id: 'anthropic', name: 'Anthropic', subtitle: 'Claude models' },
  { id: 'openrouter', name: 'OpenRouter', subtitle: 'Many models, one key' },
  { id: 'groq', name: 'Groq', subtitle: 'Fast open models' },
  { id: 'custom', name: 'Custom endpoint', subtitle: 'Ollama, LM Studio or any URL', isCustom: true },
]

/* Models.dc.html: Sky header ("Chat models" / "Step 4 of 4"),
   6 rows in one grouped card (Gemini 2.5 Flash Default + 5 addable providers),
   Done primary action. */
export default function OnbModels({
  connectedProviders = [],
  onBack,
  onOpenHelp,
  onProviderConnected,
  onDone,
}) {
  const [activeProvider, setActiveProvider] = useState(null)
  const [sheetMode, setSheetMode] = useState(null) // 'add' | 'result' | null

  const handleOpenAdd = (provider) => {
    setActiveProvider(provider)
    setSheetMode('add')
  }

  const handleSaveProvider = async (providerData) => {
    try {
      if (providerData.apiKey) {
        await setSecureKey(`PROVIDER_${providerData.provider.toUpperCase()}_KEY`, providerData.apiKey)
        await syncProviderToBackend({
          provider: providerData.provider,
          model: providerData.model || '',
          apiKey: providerData.apiKey,
        })
      }
      if (providerData.baseUrl) {
        await setSecureKey(`PROVIDER_${providerData.provider.toUpperCase()}_URL`, providerData.baseUrl)
      }
    } catch {
      // non-blocking
    }
    onProviderConnected?.(providerData.provider)
    setSheetMode('result')
  }

  const handleResultDone = () => {
    setSheetMode(null)
    setActiveProvider(null)
  }

  return (
    <>
      <SkyShell
        title="Chat models"
        subtitle="Step 4 of 4"
        onBack={onBack}
        onOpenHelp={onOpenHelp}
        footer={(
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--primary"
            onClick={() => onDone?.(connectedProviders)}
          >
            Done
          </AppButton>
        )}
      >
        <SkyGroup>
          <SkyRow
            icon={<Sparkles size={18} strokeWidth={1.8} />}
            title="Gemini 2.5 Flash"
            subtitle="Used for the Library"
            trailing={<span className="sky-row-meta">Default</span>}
          />

          {INITIAL_PROVIDERS.map((p) => {
            const isConnected = connectedProviders.includes(p.id)
            return (
              <SkyRow
                key={p.id}
                icon={p.isCustom ? (
                  <Monitor size={18} strokeWidth={1.8} />
                ) : (
                  <RealModelIcon provider={p.id} size={18} />
                )}
                title={p.name}
                subtitle={p.subtitle}
                trailing={isConnected ? (
                  <SkyCheckPill label={`${p.name} connected`} />
                ) : (
                  <AppButton
                    variant="plain"
                    className="sky-row-action"
                    aria-label={`Add ${p.name}`}
                    onClick={() => handleOpenAdd(p)}
                  >
                    Add
                  </AppButton>
                )}
              />
            )
          })}
        </SkyGroup>

        <div className="sky-spacer" />
      </SkyShell>

      {sheetMode === 'add' && activeProvider ? (
        <OnbAddModel
          provider={activeProvider}
          onSave={handleSaveProvider}
          onClose={() => setSheetMode(null)}
        />
      ) : null}

      {sheetMode === 'result' && activeProvider ? (
        <OnbModelResult
          providerName={activeProvider.name}
          onDone={handleResultDone}
        />
      ) : null}
    </>
  )
}
