import React from 'react'
import { Sparkles, Cloud, CircleCheck, MessageSquare, Monitor } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { SkyShell, SkyGroup, SkyRow, SkyCheckPill } from './SkyShell.jsx'
import { GoogleDriveIcon, MicrosoftToDoIcon, GeminiSparkIcon } from './OnbIcons.jsx'
import './onboarding.css'

/* Done.dc.html: Sky header ("You’re all set" / "Change anything in Settings"),
   5 summary rows (Gemini, Google Drive, Microsoft To Do, Chat models, Desktop PC),
   "Open Amethyst" primary action. */
export default function OnbAllSet({
  geminiReady = false,
  driveReady = false,
  msReady = false,
  modelsReady = true,
  pcPaired = false,
  onBack,
  onPairPc,
  onFinish,
}) {
  return (
    <SkyShell
      title="You’re all set"
      subtitle="Change anything in Settings"
      onBack={onBack}
      footer={(
        <AppButton
          variant="plain"
          className="sky-btn sky-btn--primary"
          onClick={onFinish}
        >
          Open Amethyst
        </AppButton>
      )}
    >
      <SkyGroup>
        <SkyRow
          icon={geminiReady ? <GeminiSparkIcon size={18} /> : <Sparkles size={18} strokeWidth={1.8} />}
          title="Gemini"
          subtitle="Default model"
          trailing={geminiReady ? <SkyCheckPill label="Gemini ready" /> : <span className="sky-row-meta">Later</span>}
        />

        <SkyRow
          icon={driveReady ? <GoogleDriveIcon size={18} /> : <Cloud size={18} strokeWidth={1.8} />}
          title="Google Drive"
          subtitle={driveReady ? 'Synced' : 'Optional'}
          trailing={driveReady ? <SkyCheckPill label="Google Drive synced" /> : <span className="sky-row-meta">Later</span>}
        />

        <SkyRow
          icon={msReady ? <MicrosoftToDoIcon size={18} /> : <CircleCheck size={18} strokeWidth={1.8} />}
          title="Microsoft To Do"
          subtitle="Optional"
          trailing={msReady ? <SkyCheckPill label="To Do connected" /> : <span className="sky-row-meta">Later</span>}
        />

        <SkyRow
          icon={<MessageSquare size={18} strokeWidth={1.8} />}
          title="Chat models"
          subtitle={modelsReady ? 'Enabled' : 'Default'}
          trailing={<SkyCheckPill label="Chat models enabled" />}
        />

        <SkyRow
          icon={<Monitor size={18} strokeWidth={1.8} />}
          title="Desktop PC"
          subtitle={pcPaired ? 'Paired' : 'Optional'}
          trailing={pcPaired ? (
            <SkyCheckPill label="Desktop PC paired" />
          ) : (
            <AppButton
              variant="plain"
              className="sky-row-action"
              onClick={onPairPc}
            >
              Pair
            </AppButton>
          )}
        />
      </SkyGroup>

      <div className="sky-spacer" />
    </SkyShell>
  )
}
