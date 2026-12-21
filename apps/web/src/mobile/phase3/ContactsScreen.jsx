import { useEffect, useMemo, useState } from 'react'
import { Search, User, WifiOff, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { deduplicateContacts } from './phase3Data.js'
import { PermissionGateCard, Phase3SkyShell } from './Phase3Chrome.jsx'

export default function ContactsScreen({
  pcName = 'cavelinux',
  pcConnected,
  contacts = [],
  contactsPermission = 'allowed',
  onBack,
  onOpenChatForContact,
  onCallContact,
  onOpenDial,
  onRequestContactsPermission,
  onToast,
}) {
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [detailContact, setDetailContact] = useState(null)

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim().toLowerCase()), 120)
    return () => clearTimeout(t)
  }, [query])

  const uniqueContacts = useMemo(() => deduplicateContacts(contacts), [contacts])

  const filtered = useMemo(() => {
    if (!debounced) return uniqueContacts
    return uniqueContacts.filter((c) =>
      `${c.name} ${c.label} ${c.number}`.toLowerCase().includes(debounced)
    )
  }, [uniqueContacts, debounced])

  return (
    <Phase3SkyShell
      title="Contacts"
      subtitle={pcConnected ? 'Synced to your PC' : `Local contacts · ${pcName} offline`}
      onBack={onBack}
      screenName="contacts"
    >
      <div className="m3-search-wrap">
        <Input
          className="m2-input m3-shell-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search contacts"
          aria-label="Search contacts"
          style={{ paddingRight: query ? 48 : 16 }}
        />
        {query && (
          <AppButton
            variant="plain"
            className="m3-search-clear"
            aria-label="Clear contact search"
            onClick={() => {
              setQuery('')
              setDebounced('')
            }}
          >
            <X size={16} strokeWidth={2} />
          </AppButton>
        )}
      </div>

      {contactsPermission !== 'allowed' ? (
        <>
          <PermissionGateCard
            title="Contacts permission needed"
            body="Search contacts and start a chat or call. Contacts stay private on your devices."
            denied={contactsPermission === 'denied'}
            onGrant={onRequestContactsPermission}
            onOpenSettings={onRequestContactsPermission}
          />
          <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={onOpenDial}>
            Enter a number manually
          </AppButton>
        </>
      ) : (
        <>
          {!pcConnected && (
            <div className="m3-banner m3-banner--warn" role="status">
              <WifiOff size={18} strokeWidth={1.8} color="#8A5A00" style={{ flex: 'none' }} />
              <span className="m3-banner-copy">
                <b>Sync offline</b>
                <span>Showing cached contacts on this phone.</span>
              </span>
            </div>
          )}

          <h2 className="m2-section-h2">Recent</h2>
          {filtered.length === 0 ? (
            <div className="m2-group m3-group" style={{ padding: 22, textAlign: 'center' }}>
              <Search size={24} strokeWidth={1.8} color="#5B6270" style={{ margin: '0 auto 8px' }} />
              <p style={{ fontSize: 15, fontWeight: 600 }}>
                {uniqueContacts.length === 0 ? 'No contacts yet' : 'No matching contacts'}
              </p>
              <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
                {uniqueContacts.length === 0
                  ? 'Add a contact in your phone app or dial a number directly.'
                  : 'Check the name or number and try again.'}
              </p>
            </div>
          ) : (
            <div className="m2-group m3-group">
              {filtered.map((contact) => {
                const sub =
                  contact.name === 'Asha' && contact.number
                    ? `${contact.label}, ${contact.number}`
                    : contact.label
                return (
                  <div key={contact.id} className="m2-row">
                    <AppButton
                      variant="plain"
                      style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 14, textAlign: 'left' }}
                      onClick={() => setDetailContact(contact)}
                    >
                      <span className="m2-row-ic">
                        <User size={18} strokeWidth={1.8} />
                      </span>
                      <span className="m2-row-copy">
                        <b>{contact.name}</b>
                        <span>{sub}</span>
                      </span>
                    </AppButton>
                    <AppButton
                      variant="plain"
                      className="m3-row-trail"
                      onClick={() => onOpenChatForContact(contact)}
                    >
                      Chat
                    </AppButton>
                  </div>
                )
              })}
            </div>
          )}
        </>
      )}

      {detailContact && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label={detailContact.name}>
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">{detailContact.name}</h2>
            <p className="m3-tabular" style={{ fontSize: 13, color: '#5B6270' }}>
              {detailContact.label} · {detailContact.number}
            </p>
            <div className="m3-action-row">
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                onClick={() => {
                  onCallContact(detailContact)
                  setDetailContact(null)
                }}
              >
                Call
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                onClick={() => {
                  onToast(`Copied ${detailContact.number}`)
                  setDetailContact(null)
                }}
              >
                Share number
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--primary"
                onClick={() => {
                  onOpenChatForContact(detailContact)
                  setDetailContact(null)
                }}
              >
                Message
              </AppButton>
            </div>
            <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => setDetailContact(null)}>
              Close
            </AppButton>
          </div>
        </div>
      )}
    </Phase3SkyShell>
  )
}

