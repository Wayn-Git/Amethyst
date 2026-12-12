import AppButton from '../../components/ui/AppButton.jsx'
import { Phase5ToastHost } from '../phase5/Phase5ToastHost.jsx'

export function Phase2Switch({ checked, onToggle, label, disabled = false }) {
  return (
    <AppButton
      variant="plain"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      disabled={Boolean(disabled)}
      className={`m2-switch-wrap${checked ? ' is-on' : ''}${disabled ? ' is-disabled' : ''}`}
      onClick={() => {
        if (!disabled) onToggle?.(!checked)
      }}
    >
      <span className="m2-switch-track" aria-hidden="true">
        <span className="m2-switch-thumb" />
      </span>
    </AppButton>
  )
}

export function Phase2Toast({ toast, onDismiss, reducedMotion = false }) {
  return <Phase5ToastHost toast={toast} onDismiss={onDismiss} reducedMotion={reducedMotion} />
}
