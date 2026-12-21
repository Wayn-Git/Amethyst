import React, { useState } from 'react'
import { TriangleAlert, Wifi, Monitor, Usb } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { SkyShell, SkyGroup, SkyRow, SkyInfoCard, SkyCheckPill } from './SkyShell.jsx'
import './onboarding.css'

/* PairFail.dc.html: "Couldn't connect" / "Nothing was changed",
   alert banner, 3 recovery rows (Same Wi-Fi, Amethyst open on PC, USB cable),
   Skip PC / Try again footer. */
export default function OnbScanError({
  errorTitle = 'Pairing timed out',
  errorMessage = 'The PC didn’t answer in time.',
  onBack,
  onTryAgain,
  onSkipPc,
  onStartUsb,
  onOpenHelp,
}) {
  const [wifiChecked, setWifiChecked] = useState(false)
  const [pcChecked, setPcChecked] = useState(false)

  return (
    <SkyShell
      title="Couldn’t connect"
      subtitle="Nothing was changed"
      onBack={onBack}
      footer={(
        <>
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--secondary"
            onClick={onSkipPc}
          >
            Skip PC
          </AppButton>
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--primary"
            onClick={onTryAgain}
          >
            Try again
          </AppButton>
        </>
      )}
    >
      <SkyInfoCard
        tone="alert"
        role="alert"
        icon={<TriangleAlert size={20} strokeWidth={1.8} />}
        title={errorTitle}
        body={errorMessage}
      />

      <SkyGroup>
        <SkyRow
          icon={<Wifi size={18} strokeWidth={1.8} />}
          title="Same Wi-Fi?"
          subtitle={wifiChecked ? 'Check both devices use the same router' : 'Both devices on one network'}
          trailing={wifiChecked ? (
            <SkyCheckPill label="Checked" />
          ) : (
            <AppButton
              variant="plain"
              className="sky-row-action"
              onClick={() => {
                setWifiChecked(true)
                onOpenHelp?.()
              }}
            >
              Check
            </AppButton>
          )}
        />

        <SkyRow
          icon={<Monitor size={18} strokeWidth={1.8} />}
          title="Amethyst open on PC?"
          subtitle={pcChecked ? 'Settings then Connect phone shows the code' : 'Keep the code visible'}
          trailing={pcChecked ? (
            <SkyCheckPill label="Checked" />
          ) : (
            <AppButton
              variant="plain"
              className="sky-row-action"
              onClick={() => setPcChecked(true)}
            >
              Check
            </AppButton>
          )}
        />

        <SkyRow
          icon={<Usb size={18} strokeWidth={1.8} />}
          title="Try a USB cable"
          subtitle="Works without Wi-Fi"
          trailing={(
            <AppButton
              variant="plain"
              className="sky-row-action"
              onClick={onStartUsb}
            >
              Start
            </AppButton>
          )}
        />
      </SkyGroup>

      <div className="sky-spacer" />
    </SkyShell>
  )
}
