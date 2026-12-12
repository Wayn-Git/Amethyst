import React from 'react'
import { Monitor } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { SkyShell, SkyInfoCard } from './SkyShell.jsx'
import './onboarding.css'

/* Code.dc.html: Sky header, read-only 6-digit pairing code (48/700, 0.1em),
   Desktop PC found status card, No match / Codes match bottom actions. */
export default function OnbEnterCode({
  code = '482 913',
  pcFound = true,
  pcSubtitle = 'Same Wi-Fi network',
  onBack,
  onNoMatch,
  onCodesMatch,
}) {
  const spokenCode = String(code || '482 913').replace(/\s+/g, '')

  return (
    <SkyShell
      title="Enter code"
      subtitle="Match it with your PC"
      onBack={onBack}
      footer={(
        <>
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--secondary"
            onClick={onNoMatch}
          >
            No match
          </AppButton>
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--primary"
            onClick={onCodesMatch}
          >
            Codes match
          </AppButton>
        </>
      )}
    >
      <p
        className="sky-code-display onb-rise"
        aria-label={`Pairing code ${spokenCode}`}
      >
        {code}
      </p>

      <SkyInfoCard
        icon={<Monitor size={20} strokeWidth={1.8} />}
        title={pcFound ? 'Desktop PC found' : 'Looking for Desktop PC'}
        body={pcSubtitle}
      />

      <div className="sky-spacer" />
    </SkyShell>
  )
}
