import React from 'react'
import { VideoOff } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { SkyShell, SkyGroup, SkyRow, SkyInfoCard } from './SkyShell.jsx'
import './onboarding.css'

export default function OnbCamera({ onBack, onOpenHelp, onEnterCode, onRetry }) {
  return (
    <SkyShell
      title="Camera access"
      subtitle="Scan QR code"
      onBack={onBack}
      onOpenHelp={onOpenHelp}
      footer={(
        <>
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--secondary"
            onClick={onEnterCode}
          >
            Enter code instead
          </AppButton>
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--primary"
            onClick={onRetry}
          >
            Try again
          </AppButton>
        </>
      )}
    >
      <SkyInfoCard
        tone="alert"
        icon={<VideoOff size={20} strokeWidth={1.8} />}
        title="Camera access is off"
        body="Amethyst needs the camera to read the QR code on your PC. Nothing is recorded."
      />

      <SkyGroup>
        <SkyRow title="1. Open Settings" subtitle="Tap Amethyst or Site permissions" />
        <SkyRow title="2. Turn on Camera" subtitle="Or enter the 6-digit code manually" />
      </SkyGroup>

      <div className="sky-spacer" />
    </SkyShell>
  )
}
