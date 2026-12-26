import React from 'react'
import { Sparkles, Cloud, CircleCheck, MessageSquare } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { SkyShell, SkyGroup, SkyRow, SkyCheckPill } from './SkyShell.jsx'
import { GoogleDriveIcon, MicrosoftToDoIcon, GeminiSparkIcon } from './OnbIcons.jsx'
import './onboarding.css'

/* Setup.dc.html: Sky header ("Set up Amethyst" / "2 required, 2 optional"),
   Required (Gemini key, Google Drive) + Optional (Microsoft To Do, Chat models)
   grouped cards, Continue primary action. */
export default function OnbHub({
  geminiConfigured = false,
  driveConfigured = false,
  driveSkipped = false,
  msConfigured = false,
  msSkipped = false,
  modelsCount = 0,
  onBack,
  onOpenHelp,
  onOpenGemini,
  onOpenDrive,
  onOpenMicrosoft,
  onOpenModels,
  onContinue,
}) {
  const handleContinue = () => {
    if (!geminiConfigured) {
      onOpenGemini?.()
      return
    }
    if (!driveConfigured && !driveSkipped) {
      onOpenDrive?.()
      return
    }
    onContinue?.()
  }

  return (
    <SkyShell
      title="Set up Amethyst"
      subtitle="2 required, 2 optional"
      onBack={onBack}
      onOpenHelp={onOpenHelp}
      footer={(
        <AppButton
          variant="plain"
          className="sky-btn sky-btn--primary"
          onClick={handleContinue}
        >
          Continue
        </AppButton>
      )}
    >
      <h2 className="sky-section-title">Required</h2>
      <SkyGroup>
        <SkyRow
          icon={geminiConfigured ? <GeminiSparkIcon size={18} /> : <Sparkles size={18} strokeWidth={1.8} />}
          title="Gemini key"
          subtitle="Summaries and default model"
          onClick={onOpenGemini}
          trailing={geminiConfigured ? (
            <SkyCheckPill label="Gemini configured" />
          ) : (
            <span className="sky-row-action">Add</span>
          )}
        />

        <SkyRow
          icon={driveConfigured ? <GoogleDriveIcon size={18} /> : <Cloud size={18} strokeWidth={1.8} />}
          title="Google Drive"
          subtitle="Library sync through Composio"
          onClick={onOpenDrive}
          trailing={driveConfigured ? (
            <SkyCheckPill label="Google Drive configured" />
          ) : driveSkipped ? (
            <span className="sky-row-meta">Skipped</span>
          ) : (
            <span className="sky-row-action">Add</span>
          )}
        />
      </SkyGroup>

      <h2 className="sky-section-title">Optional</h2>
      <SkyGroup>
        <SkyRow
          icon={msConfigured ? <MicrosoftToDoIcon size={18} /> : <CircleCheck size={18} strokeWidth={1.8} />}
          title="Microsoft To Do"
          subtitle="See your tasks"
          onClick={onOpenMicrosoft}
          trailing={msConfigured ? (
            <SkyCheckPill label="Microsoft To Do connected" />
          ) : msSkipped ? (
            <span className="sky-row-meta">Skipped</span>
          ) : (
            <span className="sky-row-action">Add</span>
          )}
        />

        <SkyRow
          icon={<MessageSquare size={18} strokeWidth={1.8} />}
          title="Chat models"
          subtitle={modelsCount > 0 ? `${modelsCount} provider${modelsCount === 1 ? '' : 's'} added` : 'OpenAI, Claude and more'}
          onClick={onOpenModels}
          trailing={modelsCount > 0 ? (
            <SkyCheckPill label="Chat models added" />
          ) : (
            <span className="sky-row-action">Add</span>
          )}
        />
      </SkyGroup>

      <div className="sky-spacer" />
    </SkyShell>
  )
}
