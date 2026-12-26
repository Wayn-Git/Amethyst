import React, { useState } from 'react'
import { QrCode, Sparkles, KeyRound, Smartphone, MessageSquare, Wifi } from 'lucide-react'
import { SkyShell, SkyGroup, SkyRow, SkyInfoCard } from './SkyShell.jsx'
import { probeBackendHealth } from '../liveBridge.js'
import './onboarding.css'

/* Help.dc.html: Sky header ("Help" / "Setup and pairing"),
   6 help rows inside a grouped card linking to Pair, Gemini, Drive, Setup,
   support mailto, and inline connection doctor check. */
export default function OnbHelp({
  onBack,
  onOpenPair,
  onOpenGemini,
  onOpenDrive,
  onOpenSetup,
}) {
  const [doctorStatus, setDoctorStatus] = useState(null)
  const [supportOpen, setSupportOpen] = useState(false)

  const handleRunDoctor = async () => {
    setDoctorStatus({
      title: 'Checking connection…',
      body: 'Probing local Wi-Fi, backend reachability, and device capabilities.',
    })
    const health = await probeBackendHealth()
    const lat = health.latencyMs >= 0 ? ` (${health.latencyMs} ms)` : ''
    const hostLabel = health.hostUrl || 'not configured'
    setDoctorStatus({
      title: health.pingOk ? `PC reachable${lat}` : 'PC not reachable yet',
      body: health.pingOk
        ? `Transport: ${health.transport}, host: ${hostLabel}.`
        : `Transport: ${health.transport}, host: ${hostLabel}. Ensure PC and phone share Wi-Fi or USB.`,
    })
  }

  return (
    <SkyShell
      title="Help"
      subtitle="Setup and pairing"
      onBack={onBack}
    >
      <SkyGroup>
        <SkyRow
          icon={<QrCode size={18} strokeWidth={1.8} />}
          title="Where is the QR code?"
          subtitle="PC: Settings, then Connect phone"
          onClick={onOpenPair}
          trailing={<span className="sky-row-action">Open</span>}
        />

        <SkyRow
          icon={<Sparkles size={18} strokeWidth={1.8} />}
          title="Get a Gemini key"
          subtitle="Free from Google AI Studio"
          onClick={onOpenGemini}
          trailing={<span className="sky-row-action">Open</span>}
        />

        <SkyRow
          icon={<KeyRound size={18} strokeWidth={1.8} />}
          title="Get a Composio key"
          subtitle="Needed for Google Drive"
          onClick={onOpenDrive}
          trailing={<span className="sky-row-action">Open</span>}
        />

        <SkyRow
          icon={<Smartphone size={18} strokeWidth={1.8} />}
          title="Use without a computer"
          subtitle="Everything stays on this phone"
          onClick={onOpenSetup}
          trailing={<span className="sky-row-action">Open</span>}
        />

        <SkyRow
          icon={<MessageSquare size={18} strokeWidth={1.8} />}
          title="Contact support"
          subtitle="Usually replies within a day"
          onClick={() => setSupportOpen((s) => !s)}
          trailing={<span className="sky-row-action">Open</span>}
        />

        <SkyRow
          icon={<Wifi size={18} strokeWidth={1.8} />}
          title="Connection doctor"
          subtitle="Fix pairing problems"
          onClick={handleRunDoctor}
          trailing={<span className="sky-row-action">Run</span>}
        />
      </SkyGroup>

      {supportOpen ? (
        <SkyInfoCard
          icon={<MessageSquare size={20} strokeWidth={1.8} />}
          title="Email support@amethyst.app"
          body="Include your OS version and whether you paired over Wi-Fi or USB."
        />
      ) : null}

      {doctorStatus ? (
        <SkyInfoCard
          tone="success"
          icon={<Wifi size={20} strokeWidth={1.8} />}
          title={doctorStatus.title}
          body={doctorStatus.body}
        />
      ) : null}

      <div className="sky-spacer" />
    </SkyShell>
  )
}
