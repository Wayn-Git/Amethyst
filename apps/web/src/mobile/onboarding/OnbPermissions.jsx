import React, { useEffect, useState } from 'react'
import {
  Bell,
  MessageSquare,
  Phone,
  Video,
  Mic,
  Image,
  Folder,
  Bluetooth,
  Power,
  Tablet,
  ShieldCheck,
  Usb,
  X,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { SkyShell, SkyGroup, SkyRow, SkyCheckPill, SkyInfoCard } from './SkyShell.jsx'
import { INITIAL_PERMISSIONS, countAllowedPermissions } from './onboardingState.js'
import { getNativeCapabilities, openNativePermissionSettings } from '../liveBridge.js'
import './onboarding.css'

const ICON_MAP = {
  bell: Bell,
  msg: MessageSquare,
  call: Phone,
  cam: Video,
  mic: Mic,
  img: Image,
  folder: Folder,
  bt: Bluetooth,
  power: Power,
  pad: Tablet,
  shield: ShieldCheck,
  usb: Usb,
}

/* Permissions.dc.html: Sky header ("Phone permissions" / "X of 12 allowed"),
   12 transparent permission rows, Allow/Deny explainer sheet, Done action. */
export default function OnbPermissions({
  permissions = INITIAL_PERMISSIONS,
  onUpdatePermission,
  onBack,
  onDone,
}) {
  const [activePerm, setActivePerm] = useState(null)
  const allowedCount = countAllowedPermissions(permissions)

  useEffect(() => {
    let alive = true
    getNativeCapabilities().then((caps) => {
      if (!alive || !caps?.native) return
      if (caps.notificationListenerConnected || caps.notifications) {
        onUpdatePermission?.('notifications', 'allowed')
      }
    }).catch(() => {})
    return () => { alive = false }
  }, [onUpdatePermission])

  const handleAllow = async () => {
    if (!activePerm) return
    const osKeyMap = {
      notifications: 'notifications',
      accessibility: 'dnd',
      usage_access: 'write',
      nearby_devices: 'bluetooth',
    }
    const osTarget = osKeyMap[activePerm.key]
    if (osTarget) {
      await openNativePermissionSettings(osTarget)
    }
    onUpdatePermission?.(activePerm.key, 'allowed')
    setActivePerm(null)
  }

  const handleDeny = () => {
    if (!activePerm) return
    onUpdatePermission?.(activePerm.key, 'denied')
    setActivePerm(null)
  }

  return (
    <>
      <SkyShell
        title="Phone permissions"
        subtitle={`${allowedCount} of ${permissions.length} allowed`}
        onBack={onBack}
        footer={(
          <AppButton
            variant="plain"
            className="sky-btn sky-btn--primary"
            onClick={onDone}
          >
            Done
          </AppButton>
        )}
      >
        <SkyGroup>
          {permissions.map((perm) => {
            const IconCmp = ICON_MAP[perm.icon] || ShieldCheck
            const isAllowed = perm.state === 'allowed'
            const isDenied = perm.state === 'denied'

            return (
              <SkyRow
                key={perm.key}
                icon={<IconCmp size={18} strokeWidth={1.8} />}
                title={perm.label}
                subtitle={isDenied ? `${perm.reason} · Denied` : perm.reason}
                dangerSubtitle={isDenied}
                trailing={isAllowed ? (
                  <SkyCheckPill label={`${perm.label} allowed`} />
                ) : (
                  <AppButton
                    variant="plain"
                    className="sky-row-action"
                    aria-label={`${perm.actionLabel || 'Allow'} ${perm.label}`}
                    onClick={() => setActivePerm(perm)}
                  >
                    {isDenied ? 'Open Settings' : (perm.actionLabel || 'Allow')}
                  </AppButton>
                )}
              />
            )
          })}
        </SkyGroup>

        <SkyInfoCard
          icon={<ShieldCheck size={20} strokeWidth={1.8} />}
          title="Only allow what you use"
          body="Everything can be changed later."
        />
      </SkyShell>

      {activePerm ? (
        <>
          <div className="onb-sheet-backdrop" onClick={() => setActivePerm(null)} />
          <div
            className="onb-sheet onb-rise"
            role="dialog"
            aria-modal="true"
            aria-labelledby="perm-dialog-title"
          >
            <div className="onb-sheet-handle" />
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 44 }}>
              <h2 id="perm-dialog-title" style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--onb-ink)' }}>
                {activePerm.label}
              </h2>
              <AppButton
                variant="plain"
                aria-label="Close"
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  background: 'var(--onb-ground)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--onb-ink)',
                }}
                onClick={() => setActivePerm(null)}
              >
                <X size={18} strokeWidth={1.8} aria-hidden="true" />
              </AppButton>
            </div>

            <p style={{ marginTop: 8, fontSize: 14, lineHeight: 1.5, color: 'var(--onb-muted)' }}>
              {activePerm.reason}. You can change this anytime in system Settings.
            </p>

            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <AppButton
                variant="plain"
                className="sky-btn sky-btn--secondary"
                onClick={handleDeny}
              >
                Don’t allow
              </AppButton>
              <AppButton
                variant="plain"
                className="sky-btn sky-btn--primary"
                onClick={handleAllow}
              >
                Allow
              </AppButton>
            </div>
          </div>
        </>
      ) : null}
    </>
  )
}

