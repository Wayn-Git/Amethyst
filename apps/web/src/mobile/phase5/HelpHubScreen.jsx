import { CircleHelp, KeyRound, LayoutGrid, ShieldCheck, Usb, Wifi } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Phase3SkyShell } from '../phase3/Phase3Chrome.jsx'

export function HelpHubScreen({
  onBack,
  onOpenRoute,
}) {
  return (
    <Phase3SkyShell
      title="Help and states"
      subtitle="Guides, diagnostics, recovery"
      onBack={onBack}
      screenName="help-hub"
    >
      <div className="m2-group m3-group">
        <AppButton
          variant="plain"
          className="m5-row-link"
          aria-label="States you may see, Waiting, empty, offline, errors"
          onClick={() => onOpenRoute('help-states')}
        >
          <span className="m2-row-ic" aria-hidden="true">
            <CircleHelp size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>States you may see</b>
            <span>Waiting, empty, offline, errors</span>
          </span>
          <span className="m5-row-trail" aria-hidden="true">Open</span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m5-row-link"
          aria-label="USB cable and debugging"
          onClick={() => onOpenRoute('help-usb')}
        >
          <span className="m2-row-ic" aria-hidden="true">
            <Usb size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>USB cable pairing</b>
            <span>Authorise ADB and USB-only mode</span>
          </span>
          <span className="m5-row-trail" aria-hidden="true">Open</span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m5-row-link"
          aria-label="Connection doctor"
          onClick={() => onOpenRoute('doctor')}
        >
          <span className="m2-row-ic" aria-hidden="true">
            <Wifi size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Connection doctor</b>
            <span>Check Wi-Fi, TLS, battery, USB, relay</span>
          </span>
          <span className="m5-row-trail" aria-hidden="true">Open</span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m5-row-link"
          aria-label="Account and keys"
          onClick={() => onOpenRoute('settings-account')}
        >
          <span className="m2-row-ic" aria-hidden="true">
            <KeyRound size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>API keys and providers</b>
            <span>Gemini, Composio, OpenAI, Claude</span>
          </span>
          <span className="m5-row-trail" aria-hidden="true">Open</span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m5-row-link"
          aria-label="Phone permissions"
          onClick={() => onOpenRoute('permissions')}
        >
          <span className="m2-row-ic" aria-hidden="true">
            <ShieldCheck size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Phone permissions</b>
            <span>Camera, notifications, battery, files</span>
          </span>
          <span className="m5-row-trail" aria-hidden="true">Open</span>
        </AppButton>

        <AppButton
          variant="plain"
          className="m5-row-link"
          aria-label="Widgets and tiles"
          onClick={() => onOpenRoute('settings-shortcuts')}
        >
          <span className="m2-row-ic" aria-hidden="true">
            <LayoutGrid size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Widgets and quick tiles</b>
            <span>How to pin tiles and widgets</span>
          </span>
          <span className="m5-row-trail" aria-hidden="true">Open</span>
        </AppButton>
      </div>
    </Phase3SkyShell>
  )
}

export function UsbHelpScreen({ onBack, onOpenDoctor }) {
  return (
    <Phase3SkyShell
      title="USB cable"
      subtitle="Wired connection help"
      onBack={onBack}
      screenName="help-usb"
    >
      <div className="m2-group m3-group">
        <div className="m2-row">
          <span className="m2-row-copy">
            <b>1. Plug in a data-capable USB cable</b>
            <span style={{ whiteSpace: 'normal', lineHeight: 1.4 }}>
              Some charging cables carry power only. Use the cable that supports file transfer.
            </span>
          </span>
        </div>
        <div className="m2-row">
          <span className="m2-row-copy">
            <b>2. Allow USB debugging when prompted</b>
            <span style={{ whiteSpace: 'normal', lineHeight: 1.4 }}>
              Accept the RSA fingerprint dialog on your phone and tick Always allow from this computer.
            </span>
          </span>
        </div>
        <div className="m2-row">
          <span className="m2-row-copy">
            <b>3. Re-run Connection doctor</b>
            <span style={{ whiteSpace: 'normal', lineHeight: 1.4 }}>
              Once authorised, USB-only mode can route traffic without local Wi-Fi or relay.
            </span>
          </span>
        </div>
      </div>

      <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={onOpenDoctor}>
        Back to Connection doctor
      </AppButton>
    </Phase3SkyShell>
  )
}

