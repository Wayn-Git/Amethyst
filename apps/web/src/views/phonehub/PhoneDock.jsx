import {
  Bell,
  BookOpen,
  ChatCircleText,
  DeviceMobile,
  Gear,
  House,
  Image as ImageIcon,
  Phone,
  Plus,
  SquaresFour,
  Stack,
} from '@phosphor-icons/react'
import { motion, useReducedMotion } from 'framer-motion'
import AppButton from '../../components/ui/AppButton.jsx'

const PHONE_HUB_SECTIONS = [
  { id: 'home', label: 'Home', Icon: House },
  { id: 'notifications', label: 'Notifications', Icon: Bell },
  { id: 'messages', label: 'Messages', Icon: ChatCircleText },
  { id: 'calls', label: 'Calls', Icon: Phone },
  { id: 'photos', label: 'Photos', Icon: ImageIcon },
  { id: 'apps', label: 'Apps', Icon: SquaresFour },
  { id: 'deck', label: 'Deck', Icon: Stack },
  { id: 'guide', label: 'Guide', Icon: BookOpen },
  { id: 'settings', label: 'Settings', Icon: Gear },
]

export default function PhoneDock({
  activeSection,
  onSelectSection,
  unreadNotifications = 0,
  unreadMessages = 0,
  activeDevice = null,
  devices = [],
  onSwitchDevice,
  onOpenPair,
}) {
  const reducedMotion = useReducedMotion()

  const badgeFor = (id) => {
    if (id === 'notifications' && unreadNotifications > 0) return unreadNotifications > 99 ? '99+' : unreadNotifications
    if (id === 'messages' && unreadMessages > 0) return unreadMessages > 99 ? '99+' : unreadMessages
    return null
  }

  return (
    <div className="ph-dock-anchor">
      <nav className="ph-dock" aria-label="Phone hub sections">
        <div className="ph-dock-items">
          {PHONE_HUB_SECTIONS.map((item) => {
            const active = activeSection === item.id
            const badge = badgeFor(item.id)
            const Glyph = item.Icon
            return (
              <AppButton
                key={item.id}
                variant="plain"
                className={`ph-dock-btn${active ? ' is-active' : ''}`}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                title={item.label}
                onClick={() => onSelectSection(item.id)}
              >
                {active && (
                  <motion.span
                    layoutId="phonehub-dock-pill"
                    className="ph-dock-pill"
                    transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 480, damping: 34 }}
                  />
                )}
                <span className="ph-dock-icon">
                  <Glyph size={18} weight={active ? 'fill' : 'regular'} />
                  {badge !== null && <span className="ph-dock-badge">{badge}</span>}
                </span>
                {active && <span className="ph-dock-label">{item.label}</span>}
              </AppButton>
            )
          })}
        </div>

        <span className="ph-dock-divider" aria-hidden="true" />

        <div className="ph-dock-device">
          <AppButton
            variant="plain"
            className="ph-dock-dev-btn"
            title={devices.length > 1 ? 'Switch paired phone' : activeDevice ? `${activeDevice.name} (pair or inspect)` : 'Pair a device'}
            onClick={() => {
              if (devices.length > 1 && onSwitchDevice) {
                onSwitchDevice()
              } else {
                onOpenPair?.()
              }
            }}
          >
            <span className={`ph-dock-dot${activeDevice?.online ? ' is-online' : ''}`} aria-hidden="true" />
            <DeviceMobile size={15} weight="duotone" />
            <span className="ph-dock-dev-name">{activeDevice ? activeDevice.name : 'Pair phone'}</span>
          </AppButton>
          <AppButton
            variant="plain"
            className="ph-dock-plus"
            aria-label="Pair a device"
            title="Pair a device"
            onClick={() => onOpenPair?.()}
          >
            <Plus size={15} weight="bold" />
          </AppButton>
        </div>
      </nav>
    </div>
  )
}
