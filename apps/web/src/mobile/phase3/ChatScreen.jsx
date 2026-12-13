import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, FileText, Image as ImageIcon, Paperclip, Phone, Send, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'

export default function ChatScreen({
  conversation,
  pcConnected,
  onBack,
  onSendMessage,
  onRetryMessage,
  onDeleteMessage,
  onDraftChange,
  onUpdateQueuedAttachments,
  onStartCall,
  onToast,
}) {
  const [draft, setDraft] = useState(conversation?.draft || '')
  const [pendingAttachments, setPendingAttachments] = useState([])
  const [attachOpen, setAttachOpen] = useState(false)
  const [selectedMsgId, setSelectedMsgId] = useState(null)
  const [viewerAttachment, setViewerAttachment] = useState(null)
  const threadRef = useRef(null)

  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight
    }
  }, [conversation?.messages?.length])

  if (!conversation) return null

  const canSend = Boolean(draft.trim() || pendingAttachments.length > 0)

  const handleSend = () => {
    if (!canSend) return
    onSendMessage(conversation.id, draft.trim(), pendingAttachments)
    setDraft('')
    onDraftChange?.(conversation.id, '')
    setPendingAttachments([])
  }

  const messages = conversation.messages || []

  return (
    <div className="m2-overlay" data-screen="chat">
      <div className="m3-chat-wrap">
        <header
          className="m2-header"
          style={{
            background: 'linear-gradient(180deg, #1766CF, #3F8AE6)',
            paddingTop: 'max(44px, calc(env(safe-area-inset-top, 14px) + 10px))',
          }}
        >
          <AppButton variant="plain" className="m2-icon-btn" aria-label="Back" onClick={onBack}>
            <ChevronLeft size={20} strokeWidth={1.8} />
          </AppButton>
          <div className="m3-header-center" style={{ textAlign: 'left' }}>
            <h1>{conversation.contact}</h1>
            <p>{conversation.channel}{!pcConnected ? ' · Phone only' : ''}</p>
          </div>
          {onStartCall ? (
            <AppButton
              variant="plain"
              className="m2-icon-btn"
              aria-label={`Call ${conversation.contact}`}
              onClick={() => onStartCall(conversation.contact, conversation.number)}
            >
              <Phone size={18} strokeWidth={1.8} />
            </AppButton>
          ) : (
            <span className="m3-header-spacer" aria-hidden="true" />
          )}
        </header>

        <div
          ref={threadRef}
          className="m3-chat-thread"
          role="log"
          aria-live="polite"
          aria-label={`Conversation with ${conversation.contact}`}
        >
          {messages.length === 0 ? (
            <div style={{ margin: 'auto', textAlign: 'center', color: '#5B6270', padding: 24 }}>
              <p style={{ fontSize: 15, fontWeight: 600, color: '#111318' }}>
                Start a conversation with {conversation.contact}
              </p>
              <p style={{ fontSize: 12, marginTop: 4 }}>
                Messages send over {conversation.channel || 'SMS'} from your phone.
              </p>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const prev = idx > 0 ? messages[idx - 1] : null
              const showDate = msg.dateGroup && (!prev || prev.dateGroup !== msg.dateGroup)
              const isOut = msg.direction === 'out'
              const isSelected = selectedMsgId === msg.id

              return (
                <div key={msg.id} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {showDate && (
                    <p style={{ alignSelf: 'center', fontSize: 11, fontWeight: 600, color: '#5B6270', padding: '4px 0' }}>
                      {msg.dateGroup}
                    </p>
                  )}

                  {msg.attachments?.length > 0 && msg.attachments.map((att) => (
                    <AppButton
                      key={att.id}
                      variant="plain"
                      className={`m3-bubble ${isOut ? 'm3-bubble--out' : 'm3-bubble--in'}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
                      aria-label={`${att.name}, attachment from ${isOut ? 'you' : conversation.contact}`}
                      onClick={() => setViewerAttachment(att)}
                    >
                      {att.kind === 'image' ? <ImageIcon size={16} strokeWidth={1.8} /> : <FileText size={16} strokeWidth={1.8} />}
                      <span style={{ fontWeight: 600 }}>{att.name}</span>
                    </AppButton>
                  ))}

                  {msg.body && !(msg.attachments?.length && msg.body === msg.attachments[0]?.name) && (
                    <AppButton
                      variant="plain"
                      className={`m3-bubble ${isOut ? 'm3-bubble--out' : 'm3-bubble--in'}`}
                      aria-label={`${isOut ? 'You' : conversation.contact}, ${msg.timeLabel || 'now'}: ${msg.body}`}
                      onClick={() => setSelectedMsgId((cur) => (cur === msg.id ? null : msg.id))}
                    >
                      {msg.body}
                    </AppButton>
                  )}

                  {(isSelected || msg.state === 'failed' || msg.state === 'queued' || msg.state === 'sending') && (
                    <div
                      style={{
                        alignSelf: isOut ? 'flex-end' : 'flex-start',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        fontSize: 11,
                        color: msg.state === 'failed' ? '#B42318' : '#5B6270',
                        padding: '0 4px',
                      }}
                    >
                      <span className="m3-tabular">
                        {msg.timeLabel}
                        {isOut ? ` · ${msg.state === 'queued' ? 'Queued until online' : msg.state}` : ''}
                      </span>
                      {msg.state === 'failed' && (
                        <>
                          <AppButton
                            variant="plain"
                            style={{ fontSize: 11, fontWeight: 600, color: '#0A5FE0' }}
                            onClick={() => onRetryMessage?.(conversation.id, msg.id)}
                          >
                            Retry
                          </AppButton>
                          <AppButton
                            variant="plain"
                            style={{ fontSize: 11, fontWeight: 600, color: '#B42318' }}
                            onClick={() => onDeleteMessage?.(conversation.id, msg.id)}
                          >
                            Delete
                          </AppButton>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )
            })
          )}

          {(conversation.queuedAttachmentsCount || 0) > 0 && (
            <div style={{ alignSelf: 'flex-end', display: 'flex', alignItems: 'center', gap: 8 }}>
              <p className="m3-tabular" style={{ fontSize: 12, color: '#5B6270' }}>
                {conversation.queuedAttachmentsCount} photos queued until online
              </p>
              <AppButton
                variant="plain"
                style={{ fontSize: 11, fontWeight: 600, color: '#0A5FE0' }}
                onClick={() => onUpdateQueuedAttachments?.(conversation.id, 0)}
              >
                Clear
              </AppButton>
            </div>
          )}
        </div>

        {pendingAttachments.length > 0 && (
          <div style={{ background: '#FFFFFF', padding: '8px 12px 0', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {pendingAttachments.map((att) => (
              <span
                key={att.id}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  background: '#EAF2FF',
                  color: '#0A5FE0',
                  borderRadius: 12,
                  padding: '4px 10px',
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                <span>{att.name}</span>
                <AppButton
                  variant="plain"
                  aria-label={`Remove ${att.name}`}
                  onClick={() => setPendingAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                >
                  <X size={13} strokeWidth={2.2} />
                </AppButton>
              </span>
            ))}
          </div>
        )}

        <form
          className="m3-chat-composer"
          onSubmit={(e) => {
            e.preventDefault()
            handleSend()
          }}
        >
          <AppButton
            variant="plain"
            aria-label="Attach"
            onClick={() => setAttachOpen(true)}
            style={{
              width: 44,
              height: 44,
              flex: 'none',
              borderRadius: 22,
              background: '#F3F5F9',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#111318',
            }}
          >
            <Paperclip size={20} strokeWidth={1.8} />
          </AppButton>

          <Input
            aria-label="Message"
            className="m2-input m3-shell-input"
            value={draft}
            placeholder="Message"
            onChange={(e) => {
              const val = e.target.value
              setDraft(val)
              onDraftChange?.(conversation.id, val)
            }}
            style={{
              flex: 1,
              minWidth: 0,
              height: 44,
              minHeight: 44,
              borderRadius: 22,
              background: '#F3F5F9',
              fontSize: 14,
            }}
          />

          <AppButton
            variant="plain"
            type="submit"
            aria-label="Send"
            disabled={!canSend}
            style={{
              width: 44,
              height: 44,
              flex: 'none',
              borderRadius: 22,
              background: '#E6F0FF',
              color: '#0A5FE0',
              opacity: canSend ? 1 : 0.45,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Send size={20} strokeWidth={1.8} />
          </AppButton>
        </form>
      </div>

      {attachOpen && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Attach to message">
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">Attach</h2>
            <div className="m2-group m3-group">
              <AppButton
                variant="plain"
                className="m3-row-btn"
                onClick={() => {
                  setPendingAttachments((prev) => [
                    ...prev,
                    { id: `att-${Date.now()}`, name: 'photo-select.jpg', kind: 'image', sizeLabel: '2.1 MB' },
                  ])
                  setAttachOpen(false)
                }}
              >
                <span className="m2-row-ic"><ImageIcon size={18} /></span>
                <span className="m2-row-copy">
                  <b>Photo from gallery</b>
                  <span>Attach image to message</span>
                </span>
                <span className="m3-row-trail">Add</span>
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-row-btn"
                onClick={() => {
                  setPendingAttachments((prev) => [
                    ...prev,
                    { id: `att-${Date.now()}`, name: 'schedule-update.pdf', kind: 'file', sizeLabel: '640 KB' },
                  ])
                  setAttachOpen(false)
                }}
              >
                <span className="m2-row-ic"><FileText size={18} /></span>
                <span className="m2-row-copy">
                  <b>Document</b>
                  <span>Pick from files</span>
                </span>
                <span className="m3-row-trail">Add</span>
              </AppButton>
            </div>
            <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => setAttachOpen(false)}>
              Cancel
            </AppButton>
          </div>
        </div>
      )}

      {viewerAttachment && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label={viewerAttachment.name}>
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">{viewerAttachment.name}</h2>
            <p style={{ fontSize: 13, color: '#5B6270' }}>
              {viewerAttachment.sizeLabel || 'Document'} · Shared in thread with {conversation.contact}
            </p>
            <div className="m3-action-row">
              <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => setViewerAttachment(null)}>
                Close
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--primary"
                onClick={() => {
                  onToast(`Opened ${viewerAttachment.name}`)
                  setViewerAttachment(null)
                }}
              >
                Open
              </AppButton>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
