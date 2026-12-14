import React, { useEffect, useState } from 'react'
import { Check, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { api } from '../../api.js'
import { isLiveBackendAvailable } from '../liveBridge.js'
import OnbMsConsent from './OnbMsConsent.jsx'
import { MicrosoftQuadIcon } from './OnbIcons.jsx'
import { SkyShell, SkyGroup, SkyRow, SkyCheckPill, SkyInfoCard } from './SkyShell.jsx'
import './onboarding.css'

/* Todo.dc.html: Sky header ("Connect To Do" / "Step 3 of 4"),
   "Sign in with Microsoft" primary button, Access grouped card,
   "Skip for now" (or "Continue" once signed in) footer. */
export default function OnbMicrosoft({
  connected: initialConnected = false,
  onBack,
  onOpenHelp,
  onSkip,
  onConnected,
  onContinue,
}) {
  const [showConsent, setShowConsent] = useState(false)
  const [connected, setConnected] = useState(initialConnected)
  const [devicePrompt, setDevicePrompt] = useState(null)

  useEffect(() => {
    if (!isLiveBackendAvailable()) return
    let alive = true
    api.microsoftStatus()
      .then((res) => {
        if (alive && res?.connected) {
          setConnected(true)
          onConnected?.({ connected: true })
        }
      })
      .catch(() => {})
    return () => { alive = false }
  }, [onConnected])

  const handleAllowConsent = async () => {
    setShowConsent(false)
    if (isLiveBackendAvailable()) {
      try {
        const st = await api.microsoftStatus()
        if (st?.connected) {
          setConnected(true)
          onConnected?.({ connected: true })
          return
        }
        const flow = await api.startMicrosoftDeviceAuth()
        if (flow?.user_code && flow?.device_code) {
          setDevicePrompt(flow)
          const poll = async () => {
            for (let i = 0; i < 40; i += 1) {
              await new Promise((r) => setTimeout(r, 3000))
              try {
                const res = await api.pollMicrosoftDeviceAuth(flow.device_code)
                if (res?.status === 'authorized' || res?.connected) {
                  setDevicePrompt(null)
                  setConnected(true)
                  onConnected?.({ connected: true })
                  return
                }
                if (res?.status === 'expired' || res?.status === 'denied') {
                  setDevicePrompt(null)
                  return
                }
              } catch {
                // continue polling
              }
            }
          }
          poll()
          return
        }
      } catch {
        // Fallback to local consent state when backend OAuth is not configured
      }
    }
    setConnected(true)
    onConnected?.({ connected: true })
  }

  return (
    <>
      <SkyShell
        title="Connect To Do"
        subtitle="Step 3 of 4"
        onBack={onBack}
        onOpenHelp={onOpenHelp}
        footer={connected ? (
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--primary"
            onClick={onContinue}
          >
            Continue
          </AppButton>
        ) : (
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--secondary"
            onClick={onSkip}
          >
            Skip for now
          </AppButton>
        )}
      >
        {connected ? (
          <SkyInfoCard
            tone="success"
            icon={<Check size={20} strokeWidth={2} />}
            title="Signed in with Microsoft To Do"
            body="Tasks will sync to the Tasks tab."
          />
        ) : (
          <div style={{ display: 'flex', gap: 8, flex: 'none' }}>
            <AppButton
              variant="plain"
              className="sky-btn sky-btn--primary"
              aria-label="Sign in with Microsoft for task access only"
              onClick={() => setShowConsent(true)}
            >
              <MicrosoftQuadIcon size={18} />
              <span>Sign in with Microsoft</span>
            </AppButton>
          </div>
        )}

        <h2 className="sky-section-title">Access</h2>

        <SkyGroup>
          <SkyRow
            icon={<Check size={18} strokeWidth={1.8} />}
            title="Read your task lists"
            subtitle="After sign-in"
            trailing={<SkyCheckPill label="Included" />}
          />
          <SkyRow
            icon={<Check size={18} strokeWidth={1.8} />}
            title="Add and complete tasks"
            subtitle="In the Tasks tab"
            trailing={<SkyCheckPill label="Included" />}
          />
          <SkyRow
            icon={<X size={18} strokeWidth={1.8} />}
            title="Never mail, calendar or files"
            subtitle="Not requested"
            trailing={<span className="sky-row-meta">Never</span>}
          />
        </SkyGroup>

        {devicePrompt ? (
          <SkyInfoCard
            icon={<MicrosoftQuadIcon size={18} />}
            title={`Enter code ${devicePrompt.user_code} on Microsoft`}
            body={devicePrompt.verification_uri || 'https://microsoft.com/devicelogin'}
          />
        ) : null}

        <div className="sky-spacer" />
      </SkyShell>

      {showConsent ? (
        <OnbMsConsent
          onAllow={handleAllowConsent}
          onClose={() => setShowConsent(false)}
        />
      ) : null}
    </>
  )
}
