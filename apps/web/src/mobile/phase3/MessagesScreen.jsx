import { useMemo, useState } from 'react'
import { Image as ImageIcon, MessageSquare, Plus, ShieldCheck, WifiOff } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { PermissionGateCard, Phase3Segmented, Phase3SkyShell } from './Phase3Chrome.jsx'

function ThreadIcon({ icon }) {
  if (icon === 'img') return <ImageIcon size={18} strokeWidth={1.8} />
  if (icon === 'shield') return <ShieldCheck size={18} strokeWidth={1.8} />
  return <MessageSquare size={18} strokeWidth={1.8} />
}

export default function MessagesScreen({
  pcName = 'cavelinux',
  pcConnected,
  smsPermission = 'allowed',
  conversations = [],
  onBack,
  onOpenChat,
  onOpenContacts,
  onToggleThreadRead,
  onToggleThreadPin,
  onToggleThreadMute,
  onDeleteThread,
  onRequestSmsPermission,
}) {
  const [tab, setTab] = useState('all')
  const [menuThread, setMenuThread] = useState(null)

  const totalUnread = useMemo(
    () => conversations.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
    [conversations]
  )

  const visibleThreads = useMemo(() => {
    const filtered = tab === 'unread' ? conversations.filter((c) => c.unreadCount > 0) : conversations
    return [...filtered].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
  }, [conversations, tab])

  return (
    <Phase3SkyShell
      title="Messages"
      subtitle={totalUnread > 0 ? `${totalUnread} unread` : 'All caught up'}
      onBack={onBack}
      screenName="messages"
      rightAction={
        <AppButton
          variant="plain"
          className="m2-icon-btn"
          aria-label="New message"
          onClick={onOpenContacts}
        >
          <Plus size={20} strokeWidth={1.8} />
        </AppButton>
      }
    >
      <Phase3Segmented
        label="Messages filter"
        value={tab}
        onChange={(next) => {
          if (next === 'contacts') {
            onOpenContacts()
            return
          }
          setTab(next)
        }}
        options={[
          { id: 'all', label: 'All' },
          { id: 'unread', label: totalUnread > 0 ? `Unread (${totalUnread})` : 'Unread' },
          { id: 'contacts', label: 'Contacts' },
        ]}
      />

      {smsPermission !== 'allowed' && (
        <PermissionGateCard
          title="SMS and contacts access needed"
          body="Read and reply to messages from your phone or paired PC."
          denied={smsPermission === 'denied'}
          onGrant={onRequestSmsPermission}
          onOpenSettings={onRequestSmsPermission}
        />
      )}

      {!pcConnected && (
        <div className="m3-banner m3-banner--warn" role="status">
          <WifiOff size={18} strokeWidth={1.8} color="#8A5A00" style={{ flex: 'none' }} />
          <span className="m3-banner-copy">
            <b>{pcName} is offline</b>
            <span>Showing cached phone threads. Replies queue when offline.</span>
          </span>
        </div>
      )}

      {visibleThreads.length === 0 ? (
        <div className="m2-group m3-group" style={{ padding: 22, textAlign: 'center' }}>
          <MessageSquare size={24} strokeWidth={1.8} color="#5B6270" style={{ margin: '0 auto 8px' }} />
          <p style={{ fontSize: 15, fontWeight: 600 }}>
            {tab === 'unread' ? 'No unread messages' : 'No messages yet'}
          </p>
          <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
            Start a new conversation from Contacts.
          </p>
          <AppButton variant="plain" className="m3-btn m3-btn--primary" style={{ marginTop: 12 }} onClick={onOpenContacts}>
            New message
          </AppButton>
        </div>
      ) : (
        <div className="m2-group m3-group">
          {visibleThreads.map((thread) => (
            <div key={thread.id} className="m2-row">
              <AppButton
                variant="plain"
                style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 14, textAlign: 'left' }}
                onClick={() => onOpenChat(thread.id)}
                onContextMenu={(e) => {
                  e.preventDefault()
                  setMenuThread(thread)
                }}
              >
                <span className="m2-row-ic">
                  <ThreadIcon icon={thread.icon} />
                </span>
                <span className="m2-row-copy">
                  <b style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span>{thread.contact}</span>
                    {thread.unreadCount > 0 && <span className="m3-unread-dot" aria-label="Unread" />}
                  </b>
                  <span style={{ fontWeight: thread.unreadCount > 0 ? 600 : 400, color: thread.unreadCount > 0 ? '#111318' : '#5B6270' }}>
                    {thread.lastMessage}
                  </span>
                </span>
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-row-trail m3-row-trail--muted m3-tabular"
                aria-label={`Thread options for ${thread.contact}`}
                onClick={() => setMenuThread(thread)}
              >
                {thread.timeLabel}
              </AppButton>
            </div>
          ))}
        </div>
      )}

      {menuThread && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label={`${menuThread.contact} options`}>
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">{menuThread.contact}</h2>
            <p style={{ fontSize: 12, color: '#5B6270' }}>
              {menuThread.channel} · {menuThread.number}
            </p>
            <div className="m3-action-row">
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                onClick={() => {
                  onToggleThreadRead(menuThread.id)
                  setMenuThread(null)
                }}
              >
                {menuThread.unreadCount > 0 ? 'Mark read' : 'Mark unread'}
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                onClick={() => {
                  onToggleThreadPin(menuThread.id)
                  setMenuThread(null)
                }}
              >
                {menuThread.pinned ? 'Unpin' : 'Pin'}
              </AppButton>
            </div>
            <div className="m3-action-row">
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                onClick={() => {
                  onToggleThreadMute(menuThread.id)
                  setMenuThread(null)
                }}
              >
                {menuThread.muted ? 'Unmute' : 'Mute'}
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--danger-soft"
                onClick={() => {
                  onDeleteThread(menuThread.id)
                  setMenuThread(null)
                }}
              >
                Delete
              </AppButton>
            </div>
            <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={() => setMenuThread(null)}>
              Close
            </AppButton>
          </div>
        </div>
      )}
    </Phase3SkyShell>
  )
}

