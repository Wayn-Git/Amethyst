import React, { useState } from 'react'
import { Monitor } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { SkyShell, SkyInfoCard } from './SkyShell.jsx'
import './onboarding.css'

/* Code.dc.html: Sky header, 6-digit pairing code (48/700, 0.1em),
   Desktop PC found status card, No match / Codes match bottom actions. */
export default function OnbEnterCode({
  code = '482 913',
  initialHost = '',
  editable = true,
  pcFound = true,
  pcSubtitle = 'Same Wi-Fi network',
  onBack,
  onNoMatch,
  onCodesMatch,
}) {
  const [digits, setDigits] = useState(() => String(code || '').replace(/\D/g, '').slice(0, 6))
  const [hostInput, setHostInput] = useState(initialHost)
  const formatted = digits.length > 3 ? `${digits.slice(0, 3)} ${digits.slice(3)}` : (digits || String(code || '482 913'))
  const spokenCode = (digits || String(code || '482 913')).replace(/\s+/g, '')
  const canConnect = digits.length === 6 || !editable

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
            disabled={!canConnect}
            onClick={() => onCodesMatch?.({ code: digits, host: hostInput.trim() })}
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
        {formatted}
      </p>

      {editable ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div>
            <label className="sky-field-label" htmlFor="onb-pair-code-input">
              6-DIGIT CODE
            </label>
            <Input
              id="onb-pair-code-input"
              type="text"
              inputMode="numeric"
              maxLength={7}
              value={digits}
              onChange={(e) => setDigits(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="482913"
              className="sky-input"
            />
          </div>
          <div>
            <label className="sky-field-label" htmlFor="onb-pair-host-input">
              PC ADDRESS (OPTIONAL ON SAME WI-FI)
            </label>
            <Input
              id="onb-pair-host-input"
              type="text"
              value={hostInput}
              onChange={(e) => setHostInput(e.target.value)}
              placeholder="e.g. 192.168.1.25"
              className="sky-input"
            />
          </div>
        </div>
      ) : null}

      <SkyInfoCard
        icon={<Monitor size={20} strokeWidth={1.8} />}
        title={pcFound ? 'Desktop PC found' : 'Looking for Desktop PC'}
        body={pcSubtitle}
      />

      <div className="sky-spacer" />
    </SkyShell>
  )
}
