import { LayoutGrid, Phone, User } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { formatTimer } from './phase3Data.js'
import { PermissionGateCard, Phase3SkyShell, WhatsAppMark } from './Phase3Chrome.jsx'

export default function CallsScreen({
  pcName = 'cavelinux',
  pcConnected,
  phonePermission = 'allowed',
  simAvailable = true,
  whatsappInstalled = true,
  activeCall,
  callRecents = [],
  onBack,
  onToggleMute,
  onToggleRoute,
  onToggleHold,
  onEndCall,
  onCallRecent,
  onOpenContacts,
  onOpenDial,
  onRequestPhonePermission,
  onToast,
}) {
  const missedCount = callRecents.filter((c) => c.missed).length
  const subtitle = missedCount > 0 ? `${missedCount} missed` : 'Recent calls'

  const effectiveRoute = activeCall ? (pcConnected ? activeCall.route : 'phone') : 'phone'
  const isEnded = activeCall?.state === 'ended'
  const isHeld = Boolean(activeCall?.held || activeCall?.state === 'held')

  const callStatusLabel = isEnded
    ? 'Call ended'
    : isHeld
      ? `On hold, ${effectiveRoute === 'pc' ? 'audio on PC' : 'audio on this phone'}`
      : activeCall?.state === 'ringing'
        ? 'Ringing…'
        : effectiveRoute === 'pc'
          ? 'Ongoing, audio on PC'
          : 'Ongoing, audio on this phone'

  return (
    <Phase3SkyShell
      title="Calls"
      subtitle={subtitle}
      onBack={onBack}
      screenName="calls"
    >
      {phonePermission !== 'allowed' && (
        <PermissionGateCard
          title="Phone and call log access needed"
          body="Place calls and mirror call audio with your PC."
          denied={phonePermission === 'denied'}
          onGrant={onRequestPhonePermission}
          onOpenSettings={onRequestPhonePermission}
        />
      )}

      {!simAvailable && (
        <div className="m3-banner m3-banner--warn" role="status">
          <Phone size={18} strokeWidth={1.8} color="#8A5A00" style={{ flex: 'none' }} />
          <span className="m3-banner-copy">
            <b>No SIM card detected</b>
            <span>Emergency calls still work through the native phone dialer.</span>
          </span>
        </div>
      )}

      {activeCall && activeCall.state !== 'none' && (
        <>
          <div
            className={`m3-banner ${isEnded ? 'm3-banner--warn' : 'm3-banner--info'}`}
            role="status"
            aria-live="off"
          >
            <Phone size={20} strokeWidth={1.8} color="#111318" style={{ flex: 'none' }} />
            <span className="m3-banner-copy">
              <b className="m3-tabular">
                {activeCall.contact}, {formatTimer(activeCall.elapsedSec)}
              </b>
              <span>{callStatusLabel}</span>
            </span>
            {!isEnded && (
              <span
                className={`m3-eq${activeCall.muted || isHeld ? ' is-paused' : ''}`}
                aria-hidden="true"
              >
                <span />
                <span />
                <span />
              </span>
            )}
          </div>

          {!isEnded && (
            <div className="m3-action-row">
              <AppButton
                variant="plain"
                className={`m3-btn ${activeCall.muted ? 'm3-btn--blue-soft' : 'm3-btn--secondary'}`}
                aria-pressed={Boolean(activeCall.muted)}
                onClick={onToggleMute}
              >
                Mute
              </AppButton>
              <AppButton
                variant="plain"
                className={`m3-btn ${effectiveRoute === 'pc' ? 'm3-btn--blue-soft' : 'm3-btn--secondary'}`}
                aria-pressed={effectiveRoute === 'pc'}
                disabled={!pcConnected}
                onClick={onToggleRoute}
              >
                {effectiveRoute === 'pc' ? 'Speaker' : 'PC audio'}
              </AppButton>
              <AppButton
                variant="plain"
                className={`m3-btn ${isHeld ? 'm3-btn--blue-soft' : 'm3-btn--secondary'}`}
                aria-pressed={isHeld}
                onClick={onToggleHold}
              >
                Hold
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--danger-soft"
                onClick={onEndCall}
              >
                End
              </AppButton>
            </div>
          )}
        </>
      )}

      <h2 className="m2-section-h2">Recent</h2>
      <div className="m2-group m3-group">
        {callRecents.map((item) => (
          <div key={item.id} className="m2-row">
            <span className="m2-row-ic">
              {item.app === 'whatsapp' ? <WhatsAppMark size={16} /> : <Phone size={18} strokeWidth={1.8} />}
            </span>
            <span className="m2-row-copy">
              <b>{item.contact}</b>
              <span>{item.meta}</span>
            </span>
            <AppButton
              variant="plain"
              className="m3-row-trail"
              onClick={() => {
                if (item.app === 'whatsapp' && !whatsappInstalled) {
                  onToast('WhatsApp isn’t installed on this phone')
                  return
                }
                if (phonePermission !== 'allowed') {
                  onRequestPhonePermission()
                  return
                }
                onCallRecent(item)
              }}
            >
              Call
            </AppButton>
          </div>
        ))}

        <AppButton variant="plain" className="m3-row-btn" onClick={onOpenContacts}>
          <span className="m2-row-ic">
            <User size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Contacts</b>
            <span>Search by name</span>
          </span>
          <span className="m3-row-trail">Open</span>
        </AppButton>

        <AppButton variant="plain" className="m3-row-btn" onClick={onOpenDial}>
          <span className="m2-row-ic">
            <LayoutGrid size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>Dial pad</b>
            <span>Call any number</span>
          </span>
          <span className="m3-row-trail">Open</span>
        </AppButton>
      </div>

      {!pcConnected && (
        <p style={{ fontSize: 12, color: '#5B6270', padding: '0 2px' }}>
          {pcName} is offline. Active calls stay on your phone network without dropping.
        </p>
      )}
    </Phase3SkyShell>
  )
}

