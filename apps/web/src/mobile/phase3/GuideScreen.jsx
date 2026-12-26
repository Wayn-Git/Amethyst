import { useState } from 'react'
import { Check, Clipboard, LayoutGrid, Lock, Phone, Tablet, Usb, Video, Volume2 } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Phase2Switch } from '../phase2/Phase2Primitives.jsx'
import { Phase3SkyShell } from './Phase3Chrome.jsx'
import { openNativePermissionSettings } from '../liveBridge.js'

export default function GuideScreen({
  pcName = 'cavelinux',
  pcConnected,
  pc,
  permissions = [],
  pcUnlockEnabled = true,
  onBack,
  onGrantPermission,
  onOpenPermissions,
  onOpenClipboard,
  onOpenRoute,
  onUpdatePc,
  onTogglePcUnlock,
  onToast,
}) {
  const [soundSheetOpen, setSoundSheetOpen] = useState(false)
  const [unlockSheetOpen, setUnlockSheetOpen] = useState(false)
  const [elevatedSheetOpen, setElevatedSheetOpen] = useState(false)

  const permState = (key) => permissions.find((p) => p.key === key)?.state || 'unasked'
  const cameraPerm = permState('camera')
  const callsSmsGranted = permState('sms_contacts') === 'allowed' && permState('phone_calls') === 'allowed'
  const wirelessDebugPerm = permState('wireless_debug')

  const renderBadge = (granted, label = 'Allow') => {
    if (granted) {
      return (
        <span className="m3-guide-check" aria-label="Granted">
          <Check size={14} strokeWidth={2.2} />
        </span>
      )
    }
    return <span className="m3-row-trail">{label}</span>
  }

  return (
    <Phase3SkyShell
      title="Features guide"
      subtitle="Every feature, with live permission badges"
      onBack={onBack}
      screenName="guide"
    >
      <div className="m2-group m3-group">
        <AppButton
          variant="plain"
          className="m3-row-btn"
          onClick={() => {
            if (onOpenRoute) {
              onOpenRoute('remote')
            } else {
              onToast(
                pcConnected
                  ? `Control PC (${pcName})`
                  : `${pcName} is offline — reconnect from Home`
              )
            }
          }}
        >
          <span className="m2-row-ic"><Tablet size={18} strokeWidth={1.8} /></span>
          <span className="m2-row-copy">
            <b>Control PC</b>
            <span>Touchpad, air mouse, present, gamepad</span>
          </span>
          {renderBadge(true)}
        </AppButton>

        <AppButton
          variant="plain"
          className="m3-row-btn"
          onClick={() => (onOpenRoute ? onOpenRoute('deck') : onToast('Macro Deck ready'))}
        >
          <span className="m2-row-ic"><LayoutGrid size={18} strokeWidth={1.8} /></span>
          <span className="m2-row-copy">
            <b>Deck</b>
            <span>Shortcuts and live PC info</span>
          </span>
          {renderBadge(true)}
        </AppButton>

        <AppButton
          variant="plain"
          className="m3-row-btn"
          onClick={() => {
            if (cameraPerm !== 'allowed') {
              onGrantPermission('camera')
            } else if (onOpenRoute) {
              onOpenRoute('camera')
            } else {
              onToast('Camera ready')
            }
          }}
        >
          <span className="m2-row-ic"><Video size={18} strokeWidth={1.8} /></span>
          <span className="m2-row-copy">
            <b>Webcam and scanner</b>
            <span>Phone as PC camera</span>
          </span>
          {renderBadge(cameraPerm === 'allowed', cameraPerm === 'denied' ? 'Open settings' : 'Allow')}
        </AppButton>

        <AppButton
          variant="plain"
          className="m3-row-btn"
          onClick={() => setSoundSheetOpen(true)}
        >
          <span className="m2-row-ic"><Volume2 size={18} strokeWidth={1.8} /></span>
          <span className="m2-row-copy">
            <b>Sound</b>
            <span>Phone as speaker or mic</span>
          </span>
          {renderBadge(true)}
        </AppButton>

        <AppButton
          variant="plain"
          className="m3-row-btn"
          onClick={() => {
            if (!callsSmsGranted) {
              onOpenPermissions()
            } else {
              onToast('Calls and SMS permissions verified')
            }
          }}
        >
          <span className="m2-row-ic"><Phone size={18} strokeWidth={1.8} /></span>
          <span className="m2-row-copy">
            <b>Calls and SMS</b>
            <span>Answer and reply on PC</span>
          </span>
          {renderBadge(callsSmsGranted, 'Allow')}
        </AppButton>

        <AppButton
          variant="plain"
          className="m3-row-btn"
          onClick={onOpenClipboard}
        >
          <span className="m2-row-ic"><Clipboard size={18} strokeWidth={1.8} /></span>
          <span className="m2-row-copy">
            <b>Clipboard and files</b>
            <span>Send, receive, resume</span>
          </span>
          {renderBadge(true)}
        </AppButton>

        <AppButton
          variant="plain"
          className="m3-row-btn"
          onClick={() => setUnlockSheetOpen(true)}
        >
          <span className="m2-row-ic"><Lock size={18} strokeWidth={1.8} /></span>
          <span className="m2-row-copy">
            <b>Unlock PC</b>
            <span>Fingerprint on this phone</span>
          </span>
          {renderBadge(pcUnlockEnabled)}
        </AppButton>

        <AppButton
          variant="plain"
          className="m3-row-btn"
          onClick={() => setElevatedSheetOpen(true)}
        >
          <span className="m2-row-ic"><Usb size={18} strokeWidth={1.8} /></span>
          <span className="m2-row-copy">
            <b>Elevated control</b>
            <span>Per-app windows, call audio</span>
          </span>
          {renderBadge(wirelessDebugPerm === 'allowed', 'Set up')}
        </AppButton>
      </div>

      {soundSheetOpen && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Sound routing">
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">Sound routing with {pcName}</h2>
            <div className="m2-group m3-group">
              <div className="m2-row">
                <span className="m2-row-copy">
                  <b>Use phone as speaker</b>
                  <span>Play PC audio on this phone</span>
                </span>
                <Phase2Switch
                  label="Use phone as speaker"
                  checked={Boolean(pc?.speakerOn)}
                  onToggle={(v) => onUpdatePc({ speakerOn: v })}
                />
              </div>
              <div className="m2-row">
                <span className="m2-row-copy">
                  <b>Use phone as microphone</b>
                  <span>Send this phone’s mic to the PC</span>
                </span>
                <Phase2Switch
                  label="Use phone as microphone"
                  checked={Boolean(pc?.micOn)}
                  onToggle={(v) => onUpdatePc({ micOn: v })}
                />
              </div>
            </div>
            <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={() => setSoundSheetOpen(false)}>
              Done
            </AppButton>
          </div>
        </div>
      )}

      {unlockSheetOpen && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Unlock PC security setup">
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">Unlock {pcName}</h2>
            <p style={{ fontSize: 13, color: '#5B6270', lineHeight: 1.45 }}>
              Use your phone’s fingerprint or biometrics to unlock your paired PC over the encrypted local channel.
            </p>
            <div className="m2-group m3-group">
              <div className="m2-row">
                <span className="m2-row-copy">
                  <b>Biometric PC unlock</b>
                  <span>Stored in OS keystore on this phone</span>
                </span>
                <Phase2Switch
                  label="Biometric PC unlock"
                  checked={pcUnlockEnabled}
                  onToggle={onTogglePcUnlock}
                />
              </div>
            </div>
            <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={() => setUnlockSheetOpen(false)}>
              Done
            </AppButton>
          </div>
        </div>
      )}

      {elevatedSheetOpen && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Elevated control setup">
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">Wireless app windows</h2>
            <p style={{ fontSize: 13, color: '#5B6270', lineHeight: 1.5, margin: '6px 0 0' }}>
              1. On PC, open <b>Apps → Wireless ADB</b> (or plug in a USB cable once for 1-click setup).
              <br />
              2. If needed on phone: <b>Settings → About phone → tap Build number 7 times</b>, then switch on <b>Wireless debugging</b>.
            </p>
            <div className="m3-action-row">
              <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => setElevatedSheetOpen(false)}>
                Later
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--primary"
                onClick={() => {
                  setElevatedSheetOpen(false)
                  openNativePermissionSettings('wireless').catch(() => onOpenPermissions?.())
                }}
              >
                Open phone settings
              </AppButton>
            </div>
          </div>
        </div>
      )}
    </Phase3SkyShell>
  )
}

