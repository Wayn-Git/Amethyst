import { Button as HouseButton } from './ui/bento/index.jsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import Icon from './Icon.jsx'
import AiProviderIcon from './AiProviderIcon.jsx'
import { useApp } from '../store.jsx'
import { api } from '../api.js'
import { useDismiss } from '../hooks/useDismiss.js'
import { useMenuFit } from '../hooks/useMenuFit.js'
import { FadeScrollArea, SmoothInput } from './ui/skiper/index.js'
import { AsciiSkeleton } from 'ascii-reveal'
import { safeStorage } from '../lib/storage.js'

const RECENT_MODELS_KEY = 'amethyst.recent-models'
const RECENT_MODELS_LIMIT = 5

export function readRecentModels() {
  try {
    const value = JSON.parse(safeStorage.getItem(RECENT_MODELS_KEY, '[]'))
    return Array.isArray(value) ? value.filter((x) => x && typeof x.provider === 'string' && typeof x.model === 'string') : []
  } catch {
    return []
  }
}

function rememberModel(selection) {
  const next = [selection, ...readRecentModels().filter((x) => !(x.provider === selection.provider && x.model === selection.model))]
  safeStorage.setItem(RECENT_MODELS_KEY, JSON.stringify(next.slice(0, RECENT_MODELS_LIMIT)))
}

export function isModelFree(m, provider) {
  if (m?.free === true) return true
  const id = (m?.id || '').toLowerCase()
  if (id.endsWith(':free') || id.includes(':free') || id.endsWith('-free')) return true
  if (provider === 'ollama') return true
  return false
}

/* Fallback model definitions for providers that don't serve a live GET /models endpoint */
const FALLBACK_MODELS = {
  'opencode-zen': [
    { id: 'mimo-v2.6-flash-free', context_length: 131072, free: true },
    { id: 'big-pickle', context_length: 131072 },
  ],
  openrouter: [
    { id: 'cohere/north-mini-code:free', context_length: 128000, free: true },
    { id: 'openrouter/free', context_length: 131072, free: true },
  ],
  kilocode: [
    { id: 'kilo-auto/free', context_length: 131072, free: true },
  ],
  nvidia: [
    { id: 'deepseek-ai/deepseek-v4.1-flash', context_length: 131072 },
    { id: 'meta/llama-3.3-70b-instruct', context_length: 131072 },
  ],
  cloudflare: [
    { id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', context_length: 131072 },
    { id: '@cf/meta/llama-3.1-8b-instruct-fast', context_length: 131072 },
    { id: '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b', context_length: 131072 },
    { id: '@cf/qwen/qwen2.5-coder-32b-instruct', context_length: 32768 },
  ],
  groq: [
    { id: 'llama-3.1-8b-instant', context_length: 131072 },
    { id: 'llama-3.3-70b-versatile', context_length: 131072 },
    { id: 'mixtral-8x7b-32768', context_length: 32768 },
  ],
  deepseek: [
    { id: 'deepseek-chat', context_length: 65536 },
    { id: 'deepseek-reasoner', context_length: 65536 },
  ],
  mistral: [
    { id: 'mistral-large-3', context_length: 262144 },
    { id: 'codestral-latest', context_length: 262144 },
    { id: 'ministral-8b-2512', context_length: 131072 },
  ],
  moonshot: [
    { id: 'kimi-k2.7-code', context_length: 262144 },
    { id: 'moonshot-v1-128k', context_length: 131072 },
  ],
  minimax: [
    { id: 'minimax-m2.5', context_length: 262144 },
    { id: 'MiniMax-Text-01', context_length: 1048576 },
  ],
  nous: [
    { id: 'Hermes-4-70B', context_length: 131072 },
    { id: 'Hermes-3-Llama-3.1-8B', context_length: 131072 },
  ],
  google: [
    { id: 'gemini-3.5-flash-lite', context_length: 1048576 },
    { id: 'gemini-2.5-pro', context_length: 1048576 },
    { id: 'gemini-2.5-flash', context_length: 1048576 },
    { id: 'gemini-flash-latest', context_length: 1048576 },
  ],
  openai: [
    { id: 'gpt-4o', context_length: 131072 },
    { id: 'gpt-4o-mini', context_length: 131072 },
    { id: 'o1', context_length: 200000 },
    { id: 'o3-mini', context_length: 200000 },
  ],
  anthropic: [
    { id: 'claude-3-7-sonnet-latest', context_length: 200000 },
    { id: 'claude-3-5-sonnet-latest', context_length: 200000 },
    { id: 'claude-3-5-haiku-latest', context_length: 200000 },
  ],
}

function fmtContext(bytes) {
  if (!bytes) return ''
  const k = Math.round(bytes / 1024)
  if (k >= 1000) return `${(k / 1000).toFixed(1).replace(/\.0$/, '')}M context`
  return `${k}K context`
}

const _memoryModelMap = {}

export default function ModelMenu({
  provider,
  model,
  onChange,
  onClose,
  placement = 'down',
  ignore = '.composer-model-pill, .hero-composer-model-pill, .ldm-model-pill, .lib-model-select-btn, [data-model-trigger]',
}) {
  const { health, toast } = useApp()
  const ref = useRef(null)
  const [selectedProvider, setSelectedProvider] = useState('all')
  const [query, setQuery] = useState('')
  const [modelMap, setModelMap] = useState(() => ({ ..._memoryModelMap }))
  const [loading, setLoading] = useState(() => Object.keys(_memoryModelMap).length === 0)
  const [recentModels, setRecentModels] = useState(readRecentModels)


  const providers = health?.providers ?? []
  const defaults = health?.provider_defaults ?? {}
  const canRoute = health?.routing ?? false

  useDismiss(ref, true, { onAway: onClose, onEscape: onClose, ignore })
  useMenuFit(ref, [providers.length, selectedProvider, query, loading])

  // Concurrently fetch models for all configured providers
  useEffect(() => {
    let live = true
    setLoading(true)

    const fetchAll = async () => {
      const results = {}
      await Promise.allSettled(
        providers.map(async (p) => {
          try {
            const res = await api.providerModels(p)
            const list = res.models || []
            if (list.length > 0) {
              results[p] = list
            } else if (FALLBACK_MODELS[p]) {
              results[p] = FALLBACK_MODELS[p]
            } else if (defaults[p]) {
              results[p] = [{ id: defaults[p], context_length: 131072 }]
            } else {
              results[p] = []
            }
          } catch {
            if (FALLBACK_MODELS[p]) {
              results[p] = FALLBACK_MODELS[p]
            } else if (defaults[p]) {
              results[p] = [{ id: defaults[p], context_length: 131072 }]
            } else {
              results[p] = []
            }
          }

          // If currently selected model is from this provider, ensure it's present
          if (p === provider && model) {
            const hasIt = (results[p] || []).some((m) => m.id === model)
            if (!hasIt) {
              results[p] = [{ id: model, context_length: 131072 }, ...(results[p] || [])]
            }
          }
        })
      )

      if (live) {
        Object.assign(_memoryModelMap, results)
        setModelMap((prev) => ({ ...prev, ...results }))
        setLoading(false)
      }

    }

    if (providers.length > 0) {
      fetchAll()
    } else {
      setLoading(false)
    }

    return () => {
      live = false
    }
  }, [providers, defaults, provider, model])

  // Filter models by search query and active provider selection
  const groupedModels = useMemo(() => {
    const q = query.trim().toLowerCase()
    const groups = []

    for (const p of providers) {
      if (selectedProvider !== 'all' && selectedProvider !== p) continue

      let pModels = modelMap[p] || FALLBACK_MODELS[p] || []
      if (pModels.length === 0 && defaults[p]) {
        pModels = [{ id: defaults[p], context_length: 131072 }]
      }

      if (q) {
        pModels = pModels.filter(
          (m) => m.id.toLowerCase().includes(q) || p.toLowerCase().includes(q)
        )
      }

      if (pModels.length > 0) {
        const sorted = [...pModels].sort((a, b) => {
          const aFree = isModelFree(a, p)
          const bFree = isModelFree(b, p)
          if (aFree && !bFree) return -1
          if (!aFree && bFree) return 1
          return 0
        })
        groups.push({ provider: p, models: sorted })
      }
    }

    return groups
  }, [providers, selectedProvider, modelMap, defaults, query])

  const freeModels = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = []
    const seen = new Set()

    for (const p of providers) {
      if (selectedProvider !== 'all' && selectedProvider !== p) continue

      let pModels = modelMap[p] || FALLBACK_MODELS[p] || []
      if (pModels.length === 0 && defaults[p]) {
        pModels = [{ id: defaults[p], context_length: 131072 }]
      }

      for (const m of pModels) {
        if (isModelFree(m, p)) {
          const key = `${p}:${m.id}`
          if (!seen.has(key)) {
            seen.add(key)
            if (!q || m.id.toLowerCase().includes(q) || p.toLowerCase().includes(q)) {
              list.push({ ...m, provider: p, free: true })
            }
          }
        }
      }
    }

    return list
  }, [providers, selectedProvider, modelMap, defaults, query])

  const hasExactMatch = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return true
    for (const g of groupedModels) {
      if (g.models.some((m) => m.id.toLowerCase() === q)) return true
    }
    return false
  }, [groupedModels, query])

  useEffect(() => {
    if (provider && model) {
      rememberModel({ provider, model })
      setRecentModels(readRecentModels())
    }
  }, [provider, model])

  const recentAvailable = useMemo(() => {
    let list = recentModels
    if (list.length === 0 && provider && model) {
      list = [{ provider, model }]
    }
    if (selectedProvider !== 'all') {
      list = list.filter((item) => item.provider === selectedProvider)
    }
    return list.filter((item) => providers.length === 0 || providers.includes(item.provider))
  }, [recentModels, providers, provider, model, selectedProvider])

  const selectModel = (selection) => {
    rememberModel(selection)
    setRecentModels((prev) => [selection, ...prev.filter((x) => !(x.provider === selection.provider && x.model === selection.model))].slice(0, RECENT_MODELS_LIMIT))
    const isGemini =
      (selection?.provider || '').toLowerCase() === 'google' ||
      (selection?.provider || '').toLowerCase() === 'gemini' ||
      (selection?.model || '').toLowerCase().includes('gemini')
    if (isGemini) {
      toast?.('Notice: Google Gemini is designated for Library synthesis. Kilo Code (Free) or OpenRouter recommended for chat.', 'warn')
    }
    onChange(selection)
    onClose()
  }

  const handleSelectCustom = (customName) => {
    const clean = customName.trim()
    if (!clean) return
    // If selected provider is not all, assign to that provider; else keep current provider
    const targetProvider = selectedProvider !== 'all' ? selectedProvider : (provider || providers[0] || 'cloudflare')
    const isGemini = targetProvider === 'google' || clean.toLowerCase().includes('gemini')
    if (isGemini) {
      toast?.('Notice: Google Gemini is designated for Library synthesis. Kilo Code (Free) or OpenRouter recommended for chat.', 'warn')
    }
    onChange({ provider: targetProvider, model: clean })
    onClose()
  }

  return (
    <motion.div
      className={`model-menu-v2 model-menu-v2--${placement}`}
      ref={ref}
      initial={{ opacity: 0, y: placement === 'up' ? 6 : -6, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: placement === 'up' ? 6 : -6, scale: 0.97 }}
      transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
    >
      {/* Search bar at top */}
      <div className="model-menu-search">
        <Icon name="search" size={15} className="model-menu-search-icon" />
        <SmoothInput
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search all models..."
          inputClassName="model-menu-search-input"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && query.trim() && !hasExactMatch) {
              handleSelectCustom(query)
            }
          }}
          aria-label="Search all models"
        />
      </div>

      <div className="model-menu-body">
        {/* Left Provider Sidebar (matching Screenshot 2) */}
        <div className="model-menu-sidebar">
          {/* 1. All Providers button (≡) */}
          <HouseButton
            type="button"
            className={`model-menu-sidebar-btn${selectedProvider === 'all' ? ' is-active' : ''}`}
            onClick={() => setSelectedProvider('all')}
            title="All models"
            aria-label="All models"
          >
            <AiProviderIcon provider="all" size={15} />
          </HouseButton>

          {/* 2. Provider brand icons */}
          {providers.map((p) => (
            <HouseButton
              key={p}
              type="button"
              className={`model-menu-sidebar-btn${selectedProvider === p ? ' is-active' : ''}`}
              onClick={() => setSelectedProvider(selectedProvider === p ? 'all' : p)}
              title={p}
              aria-label={p}
            >
              <AiProviderIcon provider={p} size={16} />
            </HouseButton>
          ))}
        </div>

        {/* Right Model List with Provider Groups (matching Screenshot 2) */}
        <div className="model-menu-main">
           <FadeScrollArea className="model-menu-list" fadeHeight={16}>
            {loading && Object.keys(modelMap).length === 0 && (
              <div className="model-menu-loading" style={{ padding: '16px 12px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>Loading models…</span>
                <AsciiSkeleton variant="scan" lines={3} widths={['80%', '65%', '90%']} />
              </div>
            )}

            {groupedModels.length === 0 && !loading && (
              <div className="model-menu-empty" style={{ padding: '24px 16px', textAlign: 'center' }}>
                <div style={{ color: 'var(--text-dim)', fontSize: 13, marginBottom: 6 }}>
                  {query ? 'No models match your search.' : 'No models connected.'}
                </div>
                {!query && (
                  <div style={{ fontSize: 11.5, color: 'var(--text-subtle, #888)' }}>
                    Add an API key in Settings &gt; Models to connect a provider.
                  </div>
                )}
              </div>
            )}

            {/* 1. Pinned Free Models Section */}
            {freeModels.length > 0 && (
              <div className="model-menu-group model-menu-group--free">
                <div className="model-menu-group-head">
                  <span className="model-menu-group-name" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ok, #10b981)' }}>
                    <Icon name="sparkle" size={13} />
                    <span>Free Models</span>
                  </span>
                  <span
                    className="model-menu-group-count"
                    style={{
                      background: 'rgba(16, 185, 129, 0.12)',
                      color: 'var(--ok, #10b981)',
                      padding: '1px 6px',
                      borderRadius: 10,
                      fontSize: 10.5,
                      fontWeight: 700,
                    }}
                  >
                    {freeModels.length}
                  </span>
                </div>
                {freeModels.map((m) => {
                  const isSelected = m.id === model && m.provider === provider
                  return (
                    <HouseButton
                      key={`free:${m.provider}:${m.id}`}
                      type="button"
                      className={`model-menu-item${isSelected ? ' is-active' : ''}`}
                      onClick={() =>
                        selectModel({
                          provider: m.provider,
                          model: m.id,
                          capabilities: m.capabilities,
                          context_length: m.context_length,
                        })
                      }
                    >
                      <span className="model-menu-item-icon">
                        <AiProviderIcon model={m.id} provider={m.provider} size={16} />
                      </span>
                      <span className="model-menu-item-text">
                        <span className="model-menu-item-name">{m.id}</span>
                        <span className="model-menu-item-meta">
                          {fmtContext(m.context_length)}
                          <span
                            style={{
                              marginLeft: 6,
                              padding: '1px 5px',
                              borderRadius: 4,
                              fontSize: 9.5,
                              fontWeight: 700,
                              background: 'rgba(16, 185, 129, 0.15)',
                              color: 'var(--ok, #059669)',
                              textTransform: 'uppercase',
                              letterSpacing: '0.04em',
                            }}
                          >
                            Free
                          </span>
                          <span style={{ marginLeft: 6, opacity: 0.8 }}>· {m.provider}</span>
                        </span>
                      </span>
                      {isSelected && (
                        <Icon name="check" size={15} className="model-menu-check" />
                      )}
                    </HouseButton>
                  )
                })}
              </div>
            )}

            {/* 2. Recent Models Section */}
            {!query.trim() && recentAvailable.length > 0 && (
              <div className="model-menu-group model-menu-group--recent">
                <div className="model-menu-group-head">
                  <span className="model-menu-group-name">Recent</span>
                  <span className="model-menu-group-count">{recentAvailable.length}</span>
                </div>
                {recentAvailable.map((recent) => (
                  <HouseButton
                    key={`recent:${recent.provider}:${recent.model}`}
                    type="button"
                    className={`model-menu-item${recent.provider === provider && recent.model === model ? ' is-active' : ''}`}
                    onClick={() => selectModel({ provider: recent.provider, model: recent.model })}
                  >
                    <span className="model-menu-item-icon"><AiProviderIcon model={recent.model} provider={recent.provider} size={16} /></span>
                    <span className="model-menu-item-text">
                      <span className="model-menu-item-name">{recent.model}</span>
                      <span className="model-menu-item-meta">{recent.provider}</span>
                    </span>
                    {recent.provider === provider && recent.model === model && <Icon name="check" size={15} className="model-menu-check" />}
                  </HouseButton>
                ))}
              </div>
            )}

            {/* 3. Provider Groups */}
            {groupedModels.map((group) => (
              <div key={group.provider} className="model-menu-group">
                <div className="model-menu-group-head">
                  <span className="model-menu-group-name">
                    {group.provider}
                  </span>
                  <span className="model-menu-group-count">{group.models.length}</span>
                </div>

                {group.models.map((m) => {
                  const isSelected = m.id === model && group.provider === provider
                  const isFree = isModelFree(m, group.provider)
                  return (
                    <HouseButton
                      key={m.id}
                      type="button"
                      className={`model-menu-item${isSelected ? ' is-active' : ''}`}
                      onClick={() => selectModel({ provider: group.provider, model: m.id, capabilities: m.capabilities, context_length: m.context_length })}
                    >
                      <span className="model-menu-item-icon">
                        <AiProviderIcon model={m.id} provider={group.provider} size={16} />
                      </span>
                      <span className="model-menu-item-text">
                        <span className="model-menu-item-name">{m.id}</span>
                        <span className="model-menu-item-meta">
                          {fmtContext(m.context_length)}
                          {isFree && (
                            <span
                              style={{
                                marginLeft: 6,
                                padding: '1px 5px',
                                borderRadius: 4,
                                fontSize: 9.5,
                                fontWeight: 700,
                                background: 'rgba(16, 185, 129, 0.15)',
                                color: 'var(--ok, #059669)',
                                textTransform: 'uppercase',
                                letterSpacing: '0.04em',
                              }}
                            >
                              Free
                            </span>
                          )}
                          {(group.provider === 'google' || m.id.toLowerCase().includes('gemini')) && (
                            <span
                              style={{
                                marginLeft: 6,
                                padding: '1px 5px',
                                borderRadius: 4,
                                fontSize: 9.5,
                                fontWeight: 600,
                                background: 'rgba(59, 130, 246, 0.12)',
                                color: 'var(--accent, #3b82f6)',
                                letterSpacing: '0.02em',
                              }}
                            >
                              Library
                            </span>
                          )}
                        </span>
                      </span>
                      {isSelected && (
                        <Icon name="check" size={15} className="model-menu-check" />
                      )}
                    </HouseButton>
                  )
                })}
              </div>
            ))}

            {/* Custom model prompt if query has no exact match */}
            {query.trim() && !hasExactMatch && (
              <HouseButton
                type="button"
                className="model-menu-item model-menu-item--custom"
                onClick={() => handleSelectCustom(query)}
              >
                <span className="model-menu-item-icon">
                  <Icon name="plus" size={14} />
                </span>
                <span className="model-menu-item-text">
                  <span className="model-menu-item-name">Use custom: {query.trim()}</span>
                  <span className="model-menu-item-meta">Press Enter to select</span>
                </span>
              </HouseButton>
            )}
          </FadeScrollArea>

          {/* Pinned Auto option at the bottom (matching Screenshot 2) */}
          {canRoute && (
            <div className="model-menu-auto-row">
              <HouseButton
                type="button"
                className={`model-menu-item model-menu-item--auto${provider === 'auto' ? ' is-active' : ''}`}
                onClick={() => {
                  onChange({ provider: 'auto', model: '', capabilities: null })
                  onClose()
                }}
              >
                <span className="model-menu-item-icon model-menu-item-icon--auto">
                  <AiProviderIcon provider="auto" size={16} />
                </span>
                <span className="model-menu-item-text">
                  <span className="model-menu-item-name">Auto</span>
                  <span className="model-menu-item-meta">Let Amethyst choose for each message</span>
                </span>
                {provider === 'auto' && (
                  <Icon name="check" size={15} className="model-menu-check" />
                )}
              </HouseButton>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  )
}
