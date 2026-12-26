import { useEffect, useId, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  ArrowUp,
  Calendar,
  Check,
  ChevronLeft,
  Clipboard,
  FileText,
  KeyRound,
  ListTodo,
  MessageSquare,
  Settings,
  Trash2,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import NovaMark from '../../components/NovaMark.jsx'
import { RealModelIcon } from '../onboarding/OnbIcons.jsx'
import { getSecureKey } from '../secureStorage.js'
import { M_SPRING_PILL } from '../motionTokens.js'
import { EmptyStateCard } from '../phase5/StatePrimitives.jsx'
import {
  fetchConversationMessages,
  isLiveBackendAvailable,
  runLiveAskTurn,
} from '../liveBridge.js'
import { ASK_MODELS, ASK_SUGGESTIONS } from './phase2Data.js'

function SuggestionIcon({ name }) {
  if (name === 'calendar') return <Calendar size={18} strokeWidth={2} />
  if (name === 'note') return <FileText size={18} strokeWidth={2} />
  if (name === 'clip') return <Clipboard size={18} strokeWidth={2} />
  return <ListTodo size={18} strokeWidth={2} />
}

function AskSegmentedTabs({ subTab, onSelect }) {
  const pillId = useId()
  return (
    <div className="m2-seg" role="tablist" aria-label="Ask sections">
      {[
        { id: 'new', label: 'New chat' },
        { id: 'history', label: 'History' },
        { id: 'models', label: 'Models' },
      ].map((tab) => {
        const active = subTab === tab.id
        return (
          <AppButton
            key={tab.id}
            variant="plain"
            role="tab"
            aria-selected={active}
            className={`m2-seg-btn has-motion-pill${active ? ' is-active' : ''}`}
            onClick={() => onSelect(tab.id)}
          >
            {active ? (
              <motion.span layoutId={pillId} className="m2-seg-active-bg" aria-hidden="true" transition={M_SPRING_PILL} />
            ) : null}
            <span className="m2-seg-label">{tab.label}</span>
          </AppButton>
        )
      })}
    </div>
  )
}

export default function AskTab({
  state,
  onSelectModel,
  onUpsertChat,
  onDeleteChat,
  onOpenLibraryItem,
  onNavigateTab,
  onOpenGeminiSetup,
  onOpenAccountSettings,
  onToast,
}) {
  const [subTab, setSubTab] = useState('new') // 'new' | 'history' | 'models'
  const [activeChatId, setActiveChatId] = useState(null)
  const [promptInput, setPromptInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [geminiHasKey, setGeminiHasKey] = useState(true)
  const abortRef = useRef(null)

  const activeModel = ASK_MODELS.find((m) => m.id === state.selectedModelId) || ASK_MODELS[0]
  const activeChat = state.chats.find((c) => c.id === activeChatId) || null
  const backendLive = isLiveBackendAvailable()

  useEffect(() => {
    let alive = true
    getSecureKey('GEMINI_API_KEY')
      .then((val) => {
        if (alive) setGeminiHasKey(Boolean(val))
      })
      .catch(() => {
        if (alive) setGeminiHasKey(false)
      })
    return () => {
      alive = false
      abortRef.current?.abort()
    }
  }, [])

  const idSeqRef = useRef(0)
  const nextId = (prefix) => `${prefix}-${++idSeqRef.current}`

  const openChatThread = async (chat) => {
    if (!chat) return
    setActiveChatId(chat.id)
    setSubTab('new')
    if (chat._remoteId && (!chat.messages || chat.messages.length === 0)) {
      try {
        const msgs = await fetchConversationMessages(chat._remoteId)
        if (Array.isArray(msgs)) {
          onUpsertChat({ ...chat, messages: msgs })
        }
      } catch {
        // Keep cached summary if offline
      }
    }
  }

  const sendPrompt = async (textValue) => {
    const trimmed = String(textValue || '').trim()
    if (!trimmed || streaming) return

    const existing = activeChat
    const chatId = existing ? existing.id : nextId('chat')
    const userMsg = { id: nextId('m'), role: 'user', text: trimmed }
    const assistantMsgId = nextId('m')

    const baseMessages = existing ? [...existing.messages, userMsg] : [userMsg]
    const initialChat = {
      id: chatId,
      _remoteId: existing?._remoteId || null,
      title: existing ? existing.title : trimmed.slice(0, 36),
      meta: 'Just now',
      model: activeModel.name,
      messages: [...baseMessages, { id: assistantMsgId, role: 'assistant', text: 'Thinking…', citations: [] }],
    }

    onUpsertChat(initialChat)
    setActiveChatId(chatId)
    setSubTab('new')
    setPromptInput('')
    setStreaming(true)

    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl

    try {
      const result = await runLiveAskTurn({
        chat: existing,
        prompt: trimmed,
        modelObj: activeModel,
        signal: ctrl.signal,
        onDelta: (partialText) => {
          onUpsertChat({
            ...initialChat,
            messages: [
              ...baseMessages,
              { id: assistantMsgId, role: 'assistant', text: partialText, citations: [] },
            ],
          })
        },
      })
      onUpsertChat({
        ...initialChat,
        _remoteId: result?.remoteId || initialChat._remoteId,
        meta: `Just now, ${baseMessages.length + 1} messages`,
        messages: [
          ...baseMessages,
          { id: assistantMsgId, role: 'assistant', text: result?.text || 'Done.', citations: [] },
        ],
      })
    } catch (err) {
      if (err?.name !== 'AbortError') {
        const msg = err?.message || 'Could not reach assistant.'
        onUpsertChat({
          ...initialChat,
          meta: 'Failed',
          messages: [
            ...baseMessages,
            { id: assistantMsgId, role: 'assistant', text: msg, citations: [] },
          ],
        })
        onToast?.(msg)
      }
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null
      setStreaming(false)
    }
  }

  return (
    <div className="m2-sky m2-sky--sheet" data-screen="ask">
      <header className="m2-header">
        {activeChat ? (
          <AppButton
            variant="plain"
            className="m2-icon-btn"
            aria-label="Back to Ask suggestions"
            onClick={() => setActiveChatId(null)}
          >
            <ChevronLeft size={20} strokeWidth={2} />
          </AppButton>
        ) : (
          <div className="m2-header-logo" aria-hidden="true">
            <NovaMark size={22} variant="white" />
          </div>
        )}
        <div className="m2-header-text">
          <h1>{activeChat ? activeChat.title : 'Ask'}</h1>
          <p>{activeModel.name}</p>
        </div>
        <AppButton
          variant="plain"
          className="m2-icon-btn"
          aria-label="Settings"
          onClick={() => (onOpenAccountSettings ? onOpenAccountSettings() : onOpenGeminiSetup?.())}
        >
          <Settings size={19} strokeWidth={2} />
        </AppButton>
      </header>

      <main className="m2-scroll m2-scroll--sheet" style={{ paddingBottom: 18 }}>
        <AskSegmentedTabs
          subTab={subTab}
          onSelect={(tabId) => {
            if (tabId === 'new' && subTab === 'new') setActiveChatId(null)
            setSubTab(tabId)
          }}
        />

        {subTab === 'new' && !activeChat && (
          <>
            {!geminiHasKey && !backendLive && activeModel.requiresGemini && (
              <div className="m2-status-card" style={{ justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}>
                  <KeyRound size={18} color="#0A5FE0" style={{ flex: 'none' }} />
                  <span>
                    <b>Gemini key not set</b>
                    <span>Connect your PC or add a Gemini key.</span>
                  </span>
                </div>
                <AppButton variant="plain" className="m2-row-action" onClick={onOpenGeminiSetup}>
                  Add key
                </AppButton>
              </div>
            )}

            <h2 className="m2-section-h2">Try</h2>
            <div className="m2-group">
              {ASK_SUGGESTIONS.map((sug) => (
                <div key={sug.id} className="m2-row">
                  <span className="m2-row-ic">
                    <SuggestionIcon name={sug.icon} />
                  </span>
                  <span className="m2-row-copy">
                    <b>{sug.title}</b>
                    <span>{sug.subtitle}</span>
                  </span>
                  <AppButton
                    variant="plain"
                    className="m2-row-action"
                    onClick={() => sendPrompt(sug.title)}
                  >
                    Ask
                  </AppButton>
                </div>
              ))}
            </div>

            <h2 className="m2-section-h2">Recent chats</h2>
            <div className="m2-group">
              {state.chats.map((chat) => (
                <div key={chat.id} className="m2-row">
                  <span className="m2-row-ic">
                    <MessageSquare size={18} strokeWidth={2} />
                  </span>
                  <span className="m2-row-copy">
                    <b>{chat.title}</b>
                    <span>{chat.meta}</span>
                  </span>
                  <AppButton
                    variant="plain"
                    className="m2-row-action"
                    onClick={() => openChatThread(chat)}
                  >
                    Open
                  </AppButton>
                </div>
              ))}
            </div>
          </>
        )}

        {subTab === 'new' && activeChat && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {activeChat.messages.map((msg) => (
              <div
                key={msg.id}
                className="m2-selectable m5-ask-bubble"
                style={{
                  alignSelf: msg.role === 'user' ? 'flex-end' : 'stretch',
                  maxWidth: msg.role === 'user' ? '85%' : '100%',
                  padding: '12px 14px',
                  borderRadius: 18,
                  background: msg.role === 'user' ? '#0A5FE0' : '#F5F7FB',
                  color: msg.role === 'user' ? '#FFFFFF' : '#111318',
                  fontSize: 14,
                  lineHeight: 1.5,
                }}
              >
                <p>
                  {msg.text}
                  {msg.text === 'Thinking…' && (
                    <span className="m5-thinking-dots" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </span>
                  )}
                </p>
                {Array.isArray(msg.citations) && msg.citations.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                    {msg.citations.map((cit) => (
                      <AppButton
                        key={`${msg.id}-${cit.id}`}
                        variant="plain"
                        className="m2-tag-chip"
                        style={{ color: '#0A5FE0', minHeight: 30, padding: '0 10px' }}
                        onClick={() => {
                          if (cit.type === 'library') onOpenLibraryItem(cit.id)
                          else onNavigateTab('tasks')
                        }}
                      >
                        {cit.label}
                      </AppButton>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {subTab === 'history' && (
          state.chats.length === 0 ? (
            <EmptyStateCard
              tone="info"
              icon="search"
              title="No saved conversations yet"
              body="Ask a question below to start your first thread."
              primaryLabel="New chat"
              onPrimary={() => setSubTab('new')}
            />
          ) : (
            <div className="m2-group">
              {state.chats.map((chat) => (
                <div key={chat.id} className="m2-row">
                  <span className="m2-row-ic">
                    <MessageSquare size={18} strokeWidth={2} />
                  </span>
                  <span className="m2-row-copy">
                    <b>{chat.title}</b>
                    <span>{chat.meta}</span>
                  </span>
                  <AppButton
                    variant="plain"
                    className="m2-row-action"
                    onClick={() => openChatThread(chat)}
                  >
                    Open
                  </AppButton>
                  <AppButton
                    variant="plain"
                    className="m2-row-action"
                    style={{ color: '#B42318' }}
                    aria-label={`Delete ${chat.title}`}
                    onClick={() => {
                      if (activeChatId === chat.id) setActiveChatId(null)
                      onDeleteChat(chat.id)
                      onToast(`Deleted "${chat.title}"`)
                    }}
                  >
                    <Trash2 size={15} />
                  </AppButton>
                </div>
              ))}
            </div>
          )
        )}

        {subTab === 'models' && (
          <div className="m2-group">
            {ASK_MODELS.map((model) => {
              const selected = model.id === activeModel.id
              return (
                <AppButton
                  key={model.id}
                  variant="plain"
                  className="m2-row"
                  style={{ width: '100%' }}
                  onClick={() => {
                    onSelectModel(model.id)
                    onToast(`Switched to ${model.name}`)
                  }}
                >
                  <span className="m2-row-ic">
                    <RealModelIcon name={model.name} size={18} />
                  </span>
                  <span className="m2-row-copy">
                    <b>{model.name}</b>
                    <span>{model.subtitle}</span>
                  </span>
                  {selected && (
                    <span
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 14,
                        background: '#EAF2FF',
                        color: '#0A5FE0',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Check size={16} strokeWidth={2.5} />
                    </span>
                  )}
                </AppButton>
              )
            })}
          </div>
        )}
      </main>

      <form
        className="m2-ask-composer"
        onSubmit={(e) => {
          e.preventDefault()
          sendPrompt(promptInput)
        }}
      >
        <Input
          className="m2-input"
          value={promptInput}
          onChange={(e) => setPromptInput(e.target.value)}
          placeholder="Ask anything"
          aria-label="Ask anything"
        />
        <AppButton
          variant="plain"
          type="submit"
          className="m2-ask-send"
          aria-label="Send"
          disabled={!promptInput.trim() || streaming}
        >
          <ArrowUp size={20} strokeWidth={2.2} />
        </AppButton>
      </form>
    </div>
  )
}
