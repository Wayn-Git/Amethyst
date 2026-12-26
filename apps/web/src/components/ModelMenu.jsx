import { Button as HouseButton, Input as HouseInput } from './ui/bento/index.jsx'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import Icon from './Icon.jsx'
import AiProviderIcon from './AiProviderIcon.jsx'
import { useApp } from '../store.jsx'
import { api } from '../api.js'
import { useDismiss } from '../hooks/useDismiss.js'
import { useMenuFit } from '../hooks/useMenuFit.js'
import { FadeScrollArea } from './ui/skiper/index.js'
import { AsciiSkeleton } from 'ascii-reveal'
import { safeStorage } from '../lib/storage.js'
import { REDUCED_MOTION } from '../motion.js'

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

const EFFORT_LABELS = {
  none: 'None',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Very high',
  max: 'Max',
}

function formatEffortLabel(level) {
  if (!level || level === 'default') return 'High'
  return EFFORT_LABELS[level] || (level.charAt(0).toUpperCase() + level.slice(1))
}

function formatProviderName(p) {
  const map = {
    openai: 'OpenAI',
    anthropic: 'Anthropic',
    google: 'Google',
    gemini: 'Google',
    openrouter: 'OpenRouter',
    kilocode: 'Kilo Code',
    'opencode-zen': 'OpenCode',
    deepseek: 'DeepSeek',
    groq: 'Groq',
    cloudflare: 'Cloudflare',
    ollama: 'Ollama',
    mistral: 'Mistral',
    moonshot: 'Moonshot',
    minimax: 'MiniMax',
    nvidia: 'NVIDIA',
    nous: 'Nous',
  }
  return map[(p || '').toLowerCase()] || p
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

const _memoryModelMap = {}

function EffortSliderFlyout({
  anchorEl,
  effort,
  levels,
  onEffortChange,
  onClose,
}) {
  const flyoutRef = useRef(null)
  const trackRef = useRef(null)
  const [pos, setPos] = useState({ top: 0, left: 0, flipped: false })
  const [dragging, setDragging] = useState(false)

  const resolvedLevels = useMemo(() => {
    const base = Array.isArray(levels) && levels.length > 0
      ? levels
      : ['low', 'medium', 'high', 'xhigh', 'max']
    return base
  }, [levels])

  const activeIdx = Math.max(0, resolvedLevels.indexOf(effort))
  const maxIdx = Math.max(1, resolvedLevels.length - 1)
  const pct = resolvedLevels.length > 1 ? (activeIdx / maxIdx) * 100 : 100
  // Keep thumb inside track padding (12px from edges)
  const thumbLeftPct = 6 + (pct / 100) * 88

  useLayoutEffect(() => {
    if (!anchorEl) return
    const updatePos = () => {
      const rect = anchorEl.getBoundingClientRect()
      const flyWidth = 244
      const flyHeight = 104
      const spaceRight = window.innerWidth - rect.right - 16
      const flipped = spaceRight < flyWidth
      const left = flipped
        ? Math.max(12, rect.left - flyWidth - 10)
        : Math.min(window.innerWidth - flyWidth - 12, rect.right + 10)
      const top = Math.max(
        12,
        Math.min(window.innerHeight - flyHeight - 12, rect.top - 10)
      )
      setPos({ top, left, flipped })
    }
    updatePos()
    window.addEventListener('resize', updatePos)
    window.addEventListener('scroll', updatePos, true)
    return () => {
      window.removeEventListener('resize', updatePos)
      window.removeEventListener('scroll', updatePos, true)
    }
  }, [anchorEl])

  useDismiss(flyoutRef, true, {
    onAway: onClose,
    onEscape: onClose,
    ignore: '[data-effort-pill]',
  })

  const pickAtClientX = useCallback((clientX) => {
    const track = trackRef.current
    if (!track || resolvedLevels.length === 0) return
    const rect = track.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
    const idx = Math.round(ratio * (resolvedLevels.length - 1))
    const nextLevel = resolvedLevels[idx]
    if (nextLevel && nextLevel !== effort) {
      onEffortChange?.(nextLevel)
    }
  }, [resolvedLevels, effort, onEffortChange])

  useEffect(() => {
    if (!dragging) return
    const onMove = (e) => pickAtClientX(e.clientX)
    const onUp = () => setDragging(false)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [dragging, pickAtClientX])

  if (!anchorEl) return null

  return createPortal(
    <motion.div
      ref={flyoutRef}
      data-effort-flyout="true"
      className="effort-flyout"
      style={{ top: pos.top, left: pos.left }}
      initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.94, x: pos.flipped ? 8 : -8 }}
      animate={{ opacity: 1, scale: 1, x: 0 }}
      exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.94, x: pos.flipped ? 6 : -6 }}
      transition={{ duration: REDUCED_MOTION ? 0.01 : 0.16, ease: [0.16, 1, 0.3, 1] }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="effort-flyout-head">
        <span className="effort-flyout-kicker">Effort</span>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={effort}
            className="effort-flyout-val"
            initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: 3, filter: 'blur(2px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: -3, filter: 'blur(2px)' }}
            transition={{ duration: REDUCED_MOTION ? 0.01 : 0.12 }}
          >
            {formatEffortLabel(effort)}
          </motion.span>
        </AnimatePresence>
      </div>

      <div className="effort-flyout-scale">
        <span>Faster</span>
        <span>Smarter</span>
      </div>

      <div
        ref={trackRef}
        className="effort-slider-track"
        role="slider"
        tabIndex={0}
        aria-label="Reasoning effort"
        aria-valuemin={0}
        aria-valuemax={maxIdx}
        aria-valuenow={activeIdx}
        aria-valuetext={formatEffortLabel(effort)}
        onPointerDown={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setDragging(true)
          pickAtClientX(e.clientX)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault()
            const next = resolvedLevels[Math.min(maxIdx, activeIdx + 1)]
            if (next) onEffortChange?.(next)
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault()
            const prev = resolvedLevels[Math.max(0, activeIdx - 1)]
            if (prev) onEffortChange?.(prev)
          }
        }}
      >
        <motion.div
          className="effort-slider-fill"
          animate={{ width: `${Math.max(10, thumbLeftPct + 4)}%` }}
          transition={REDUCED_MOTION ? { duration: 0.01 } : { type: 'spring', stiffness: 460, damping: 34 }}
        />

        <div className="effort-slider-ticks">
          {resolvedLevels.map((lvl, idx) => (
            <span
              key={lvl}
              className={`effort-slider-tick${idx <= activeIdx ? ' is-covered' : ''}`}
            />
          ))}
        </div>

        <motion.div
          className="effort-slider-thumb"
          animate={{ left: `${thumbLeftPct}%` }}
          transition={REDUCED_MOTION ? { duration: 0.01 } : { type: 'spring', stiffness: 520, damping: 34 }}
        />
      </div>
    </motion.div>,
    document.body
  )
}

export default function ModelMenu({
  provider,
  model,
  effort = 'high',
  effortLevels,
  supportsEffort = true,
  onEffortChange,
  onChange,
  onClose,
  placement = 'up',
  ignore = '.composer-model-pill, .hero-composer-model-pill, .ldm-model-pill, .lib-model-select-btn, [data-model-trigger], [data-effort-flyout]',
}) {
  const { health, toast } = useApp()
  const ref = useRef(null)
  const searchInputRef = useRef(null)
  const effortPillRef = useRef(null)
  const [selectedProvider, setSelectedProvider] = useState('all')
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [modelMap, setModelMap] = useState(() => ({ ..._memoryModelMap }))
  const [loading, setLoading] = useState(() => Object.keys(_memoryModelMap).length === 0)
  const [recentModels, setRecentModels] = useState(readRecentModels)
  const [effortFlyoutOpen, setEffortFlyoutOpen] = useState(false)

  const providers = health?.providers ?? []
  const defaults = health?.provider_defaults ?? {}
  const canRoute = health?.routing ?? false

  useDismiss(ref, true, {
    onAway: () => {
      setEffortFlyoutOpen(false)
      onClose?.()
    },
    onEscape: () => {
      if (effortFlyoutOpen) setEffortFlyoutOpen(false)
      else if (searchOpen) { setSearchOpen(false); setQuery('') }
      else onClose?.()
    },
    ignore,
  })
  useMenuFit(ref, [providers.length, selectedProvider, query, loading])

  useEffect(() => {
    if (searchOpen) {
      requestAnimationFrame(() => searchInputRef.current?.focus())
    }
  }, [searchOpen])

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

    return () => { live = false }
  }, [providers, defaults, provider, model])

  const flatModels = useMemo(() => {
    const q = query.trim().toLowerCase()
    const items = []
    for (const p of providers) {
      if (selectedProvider !== 'all' && selectedProvider !== p) continue
      let pModels = modelMap[p] || FALLBACK_MODELS[p] || []
      if (pModels.length === 0 && defaults[p]) {
        pModels = [{ id: defaults[p], context_length: 131072 }]
      }
      for (const m of pModels) {
        if (!q || m.id.toLowerCase().includes(q) || p.toLowerCase().includes(q) || formatProviderName(p).toLowerCase().includes(q)) {
          items.push({ ...m, provider: p, free: isModelFree(m, p) })
        }
      }
    }
    return items
  }, [providers, selectedProvider, modelMap, defaults, query])

  const hasExactMatch = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return true
    return flatModels.some((m) => m.id.toLowerCase() === q)
  }, [flatModels, query])

  useEffect(() => {
    if (provider && model) {
      rememberModel({ provider, model })
      setRecentModels(readRecentModels())
    }
  }, [provider, model])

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
    setEffortFlyoutOpen(false)
    onChange(selection)
    onClose()
  }

  const handleSelectCustom = (customName) => {
    const clean = customName.trim()
    if (!clean) return
    const targetProvider = selectedProvider !== 'all' ? selectedProvider : (provider || providers[0] || 'cloudflare')
    onChange({ provider: targetProvider, model: clean })
    onClose()
  }

  return (
    <motion.div
      className={`model-menu-v2 model-menu-v2--${placement}`}
      ref={ref}
      initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: placement === 'up' ? 8 : -8, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: placement === 'up' ? 6 : -6, scale: 0.96 }}
      transition={{ duration: REDUCED_MOTION ? 0.01 : 0.16, ease: [0.16, 1, 0.3, 1] }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Left Provider Icon Rail */}
      <div className="model-menu-sidebar" role="tablist" aria-label="Filter by provider">
        <HouseButton
          type="button"
          className={`model-menu-sidebar-btn${selectedProvider === 'all' ? ' is-active' : ''}`}
          onClick={() => { setSelectedProvider('all'); setEffortFlyoutOpen(false) }}
          title="All providers"
          aria-label="All providers"
        >
          <AiProviderIcon provider="all" size={16} />
        </HouseButton>

        {providers.map((p) => (
          <HouseButton
            key={p}
            type="button"
            className={`model-menu-sidebar-btn${selectedProvider === p ? ' is-active' : ''}`}
            onClick={() => {
              setSelectedProvider(selectedProvider === p ? 'all' : p)
              setEffortFlyoutOpen(false)
            }}
            title={formatProviderName(p)}
            aria-label={formatProviderName(p)}
          >
            <AiProviderIcon provider={p} size={17} />
          </HouseButton>
        ))}
      </div>

      {/* Main Column */}
      <div className="model-menu-main">
        {/* Header: Models <-> Quick Search */}
        <div className="model-menu-header">
          <AnimatePresence mode="wait" initial={false}>
            {searchOpen ? (
              <motion.div
                key="search-bar"
                className="model-menu-search-inline"
                initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, x: 6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, x: -6 }}
                transition={{ duration: REDUCED_MOTION ? 0.01 : 0.13 }}
              >
                <HouseInput
                  ref={searchInputRef}
                  type="text"
                  className="model-menu-search-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search models"
                  aria-label="Search models"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && query.trim() && !hasExactMatch) {
                      handleSelectCustom(query)
                    }
                  }}
                />
                <HouseButton
                  type="button"
                  className="model-menu-search-clear"
                  onClick={() => {
                    if (query) setQuery('')
                    else setSearchOpen(false)
                  }}
                  aria-label={query ? 'Clear search' : 'Close search'}
                >
                  <Icon name={query ? 'x' : 'search'} size={14} />
                </HouseButton>
              </motion.div>
            ) : (
              <motion.div
                key="header-bar"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}
                initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, x: 6 }}
                transition={{ duration: REDUCED_MOTION ? 0.01 : 0.13 }}
              >
                <span className="model-menu-title">
                  {selectedProvider === 'all' ? 'Models' : formatProviderName(selectedProvider)}
                </span>
                <HouseButton
                  type="button"
                  className="model-menu-quick-btn"
                  onClick={() => setSearchOpen(true)}
                >
                  <span>Quick Search</span>
                  <Icon name="search" size={14} />
                </HouseButton>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <FadeScrollArea className="model-menu-list" fadeHeight={14}>
          {loading && Object.keys(modelMap).length === 0 && (
            <div className="model-menu-loading" style={{ padding: '14px 8px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <AsciiSkeleton variant="scan" lines={3} widths={['80%', '65%', '90%']} />
            </div>
          )}

          {flatModels.length === 0 && !loading && (
            <div className="model-menu-empty-state">
              {query ? 'No models match' : 'No models connected.'}
            </div>
          )}

          {/* Optional compact Recent hint if not searching and all providers shown */}
          {!query.trim() && selectedProvider === 'all' && recentModels.length > 0 && flatModels.length > 8 && (
            <div className="model-menu-group">
              <div className="model-menu-group-head">
                <span className="model-menu-group-name">Recent</span>
              </div>
              {recentModels
                .filter((r) => providers.length === 0 || providers.includes(r.provider))
                .slice(0, 2)
                .map((recent) => {
                  const isSelected = recent.provider === provider && recent.model === model
                  const shortName = recent.model.split('/').pop()
                  return (
                    <div key={`recent:${recent.provider}:${recent.model}`} className="model-menu-row-wrap">
                      <div
                        role="button"
                        tabIndex={0}
                        className={`model-menu-item${isSelected ? ' is-active' : ''}`}
                        onClick={() => selectModel({ provider: recent.provider, model: recent.model })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            selectModel({ provider: recent.provider, model: recent.model })
                          }
                        }}
                      >
                        <span className="model-menu-item-icon">
                          <AiProviderIcon model={recent.model} provider={recent.provider} size={16} />
                        </span>
                        <span className="model-menu-item-main">
                          <span className="model-menu-item-name">{shortName}</span>
                          <span className="model-menu-item-provider">{formatProviderName(recent.provider)}</span>
                        </span>
                        {isSelected && supportsEffort && onEffortChange && (
                          <HouseButton
                            ref={effortPillRef}
                            type="button"
                            data-effort-pill="true"
                            className={`model-effort-pill${effortFlyoutOpen ? ' is-open' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              setEffortFlyoutOpen((o) => !o)
                            }}
                          >
                            <span>{formatEffortLabel(effort)}</span>
                            <Icon name="chevron" size={9} />
                          </HouseButton>
                        )}
                        <span className={`model-radio-dot${isSelected ? ' is-selected' : ''}`} aria-hidden="true">
                          {isSelected && <span className="model-radio-dot-inner" />}
                        </span>
                      </div>
                    </div>
                  )
                })}
            </div>
          )}

          {/* Model Rows */}
          {flatModels.map((m) => {
            const isSelected = m.id === model && m.provider === provider
            const shortName = m.id.split('/').pop()
            return (
              <div key={`${m.provider}:${m.id}`} className="model-menu-row-wrap">
                <div
                  role="button"
                  tabIndex={0}
                  className={`model-menu-item${isSelected ? ' is-active' : ''}`}
                  onClick={() =>
                    selectModel({
                      provider: m.provider,
                      model: m.id,
                      capabilities: m.capabilities,
                      context_length: m.context_length,
                    })
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      selectModel({
                        provider: m.provider,
                        model: m.id,
                        capabilities: m.capabilities,
                        context_length: m.context_length,
                      })
                    }
                  }}
                  title={m.id}
                >
                  <span className="model-menu-item-icon">
                    <AiProviderIcon model={m.id} provider={m.provider} size={16} />
                  </span>
                  <span className="model-menu-item-main">
                    <span className="model-menu-item-name">{shortName}</span>
                    {selectedProvider === 'all' && (
                      <span className="model-menu-item-provider">{formatProviderName(m.provider)}</span>
                    )}
                    {m.free && <span className="model-menu-free-badge">Free</span>}
                  </span>

                  {isSelected && supportsEffort && onEffortChange && (
                    <HouseButton
                      ref={effortPillRef}
                      type="button"
                      data-effort-pill="true"
                      className={`model-effort-pill${effortFlyoutOpen ? ' is-open' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        setEffortFlyoutOpen((o) => !o)
                      }}
                    >
                      <span>{formatEffortLabel(effort)}</span>
                      <Icon name="chevron" size={9} />
                    </HouseButton>
                  )}

                  <span className={`model-radio-dot${isSelected ? ' is-selected' : ''}`} aria-hidden="true">
                    {isSelected && <span className="model-radio-dot-inner" />}
                  </span>
                </div>
              </div>
            )
          })}

          {query.trim() && !hasExactMatch && (
            <HouseButton
              type="button"
              className="model-menu-item"
              onClick={() => handleSelectCustom(query)}
            >
              <span className="model-menu-item-icon"><Icon name="plus" size={15} /></span>
              <span className="model-menu-item-main">
                <span className="model-menu-item-name">Use &ldquo;{query.trim()}&rdquo;</span>
              </span>
            </HouseButton>
          )}
        </FadeScrollArea>

        {canRoute && (
          <div className="model-menu-auto-row">
            <HouseButton
              type="button"
              className={`model-menu-item${provider === 'auto' ? ' is-active' : ''}`}
              onClick={() => {
                setEffortFlyoutOpen(false)
                onChange({ provider: 'auto', model: '', capabilities: null })
                onClose()
              }}
            >
              <span className="model-menu-item-icon">
                <AiProviderIcon provider="auto" size={16} />
              </span>
              <span className="model-menu-item-main">
                <span className="model-menu-item-name">Auto</span>
                <span className="model-menu-item-provider">Smart routing</span>
              </span>
              <span className={`model-radio-dot${provider === 'auto' ? ' is-selected' : ''}`} aria-hidden="true">
                {provider === 'auto' && <span className="model-radio-dot-inner" />}
              </span>
            </HouseButton>
          </div>
        )}
      </div>

      {/* Effort Slider Flyout */}
      <AnimatePresence>
        {effortFlyoutOpen && effortPillRef.current && (
          <EffortSliderFlyout
            anchorEl={effortPillRef.current}
            effort={effort}
            levels={effortLevels}
            onEffortChange={onEffortChange}
            onClose={() => setEffortFlyoutOpen(false)}
          />
        )}
      </AnimatePresence>
    </motion.div>
  )
}
