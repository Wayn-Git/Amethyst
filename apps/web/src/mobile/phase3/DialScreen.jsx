import { useRef, useState } from 'react'
import { Delete, Phone } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { formatPhoneDisplay, isEmergencyNumber, isValidDialNumber } from './phase3Data.js'
import { PermissionGateCard, Phase3SkyShell } from './Phase3Chrome.jsx'

const KEYS = [
  { digit: '1', sub: '' },
  { digit: '2', sub: 'ABC' },
  { digit: '3', sub: 'DEF' },
  { digit: '4', sub: 'GHI' },
  { digit: '5', sub: 'JKL' },
  { digit: '6', sub: 'MNO' },
  { digit: '7', sub: 'PQRS' },
  { digit: '8', sub: 'TUV' },
  { digit: '9', sub: 'WXYZ' },
  { digit: '*', sub: '' },
  { digit: '0', sub: '+' },
  { digit: '#', sub: '' },
]

export default function DialScreen({
  pcName = 'cavelinux',
  pcConnected,
  phonePermission = 'allowed',
  simAvailable = true,
  onBack,
  onPlaceCall,
  onRequestPhonePermission,
  onToast,
}) {
  const [rawNumber, setRawNumber] = useState('+919876543210')
  const zeroTimerRef = useRef(null)
  const zeroLongPressedRef = useRef(false)
  const delTimerRef = useRef(null)

  const formatted = formatPhoneDisplay(rawNumber)
  const valid = isValidDialNumber(rawNumber)
  const emergency = isEmergencyNumber(rawNumber)

  const appendChar = (ch) => {
    setRawNumber((prev) => (prev.length >= 18 ? prev : `${prev}${ch}`))
  }

  const handleBackspace = () => {
    setRawNumber((prev) => prev.slice(0, -1))
  }

  const handleCall = () => {
    if (!valid) return
    if (emergency) {
      onToast(`Emergency number ${formatted} handed off to native phone dialer`)
      return
    }
    if (phonePermission !== 'allowed') {
      onRequestPhonePermission()
      return
    }
    if (!simAvailable) {
      onToast('No SIM card available')
      return
    }
    onPlaceCall(formatted, pcConnected ? 'pc' : 'phone')
  }

  return (
    <Phase3SkyShell
      title="Dial pad"
      subtitle={pcConnected ? 'Calls from this phone, audio on your PC' : `Calls from this phone (${pcName} offline)`}
      onBack={onBack}
      screenName="dial"
      footer={
        <footer className="m3-bottom-bar">
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--primary"
            disabled={!valid}
            onClick={handleCall}
          >
            <Phone size={17} strokeWidth={2} />
            <span>{emergency ? 'Call via phone dialer' : 'Call'}</span>
          </AppButton>
        </footer>
      }
    >
      {phonePermission !== 'allowed' && !emergency && (
        <PermissionGateCard
          title="Phone permission needed"
          body="Needed to start calls from this keypad. Emergency numbers work anytime."
          denied={phonePermission === 'denied'}
          onGrant={onRequestPhonePermission}
          onOpenSettings={onRequestPhonePermission}
        />
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ width: 44, flex: 'none' }} aria-hidden="true" />
        <p className="m3-dial-display" style={{ flex: 1 }} aria-live="polite">
          {formatted || 'Enter number'}
        </p>
        <AppButton
          variant="plain"
          className="m2-icon-btn"
          aria-label="Backspace"
          disabled={!rawNumber}
          style={{
            background: '#F3F5F9',
            color: '#111318',
            opacity: rawNumber ? 1 : 0.4,
          }}
          onPointerDown={() => {
            delTimerRef.current = setTimeout(() => {
              setRawNumber('')
            }, 480)
          }}
          onPointerUp={() => {
            if (delTimerRef.current) clearTimeout(delTimerRef.current)
          }}
          onPointerCancel={() => {
            if (delTimerRef.current) clearTimeout(delTimerRef.current)
          }}
          onClick={handleBackspace}
        >
          <Delete size={19} strokeWidth={1.8} />
        </AppButton>
      </div>

      <div className="m3-dial-grid" role="group" aria-label="Phone keypad">
        {KEYS.map((k) => (
          <AppButton
            key={k.digit}
            variant="plain"
            className="m3-dial-key"
            aria-label={k.digit === '0' ? '0 or plus' : k.digit}
            onPointerDown={() => {
              if (k.digit !== '0') return
              zeroLongPressedRef.current = false
              zeroTimerRef.current = setTimeout(() => {
                zeroLongPressedRef.current = true
                appendChar('+')
              }, 420)
            }}
            onPointerUp={() => {
              if (zeroTimerRef.current) clearTimeout(zeroTimerRef.current)
            }}
            onPointerCancel={() => {
              if (zeroTimerRef.current) clearTimeout(zeroTimerRef.current)
            }}
            onClick={() => {
              if (k.digit === '0' && zeroLongPressedRef.current) {
                zeroLongPressedRef.current = false
                return
              }
              appendChar(k.digit)
            }}
          >
            <span>{k.digit}</span>
            {k.sub && <span className="m3-dial-sub">{k.sub}</span>}
          </AppButton>
        ))}
      </div>
    </Phase3SkyShell>
  )
}

