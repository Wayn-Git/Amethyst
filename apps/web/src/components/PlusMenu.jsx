import { Button as HouseButton, Input as HouseInput } from './ui/bento/index.jsx'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import Icon from './Icon.jsx'
import ServiceIcon from './ServiceIcon.jsx'
import { api } from '../api.js'
import { useApp } from '../store.jsx'
import { MOD_LABEL } from '../keys.js'
import { useDismiss } from '../hooks/useDismiss.js'
import { REDUCED_MOTION } from '../motion.js'
import './PlusMenu.css'
import './composer/Composer.css'

const THEME_OPTIONS = [
  { id: 'system', label: 'System' },
  { id: 'graphite', label: 'Graphite (Dark)' },
  { id: 'nocturne', label: 'Nocturne (OLED)' },
  { id: 'apple', label: 'Apple (Light)' },
  { id: 'anthropic', label: 'Anthropic (Warm)' },
  { id: 'cohere', label: 'Cohere' },
  { id: 'sunshine', label: 'Sunshine' },
  { id: 'stripe', label: 'Stripe' },
  { id: 'ink', label: 'Ink' },
  { id: 'paper', label: 'Paper' },
  { id: 'sand', label: 'Sand' },
]

const WORKFLOW_PLUGINS = [
  {
    name: 'documents',
    label: 'Documents',
    desc: 'Create and edit documents',
    icon: 'file',
    badgeClass: 'doc',
  },
  {
    name: 'spreadsheets',
    label: 'Spreadsheets',
    desc: 'Generate spreadsheets',
    icon: 'grid',
    badgeClass: 'sheet',
  },
  {
    name: 'presentations',
    label: 'Presentations',
    desc: 'Create marketing assets',
    icon: 'layers',
    badgeClass: 'slide',
  },
  {
    name: 'code',
    label: 'Code blocks',
    desc: 'Write and edit existing code',
    icon: 'code',
    badgeClass: 'code',
  },
]

export default function PlusMenu({
  conversationId,
  mode = 'chat',
  activeGoal = '',
  activeTag = null,
  terminalOpen = false,
  onModeChange,
  onOpenGoal,
  onSelectWorkflow,
  onToggleTerminal,
  onClose,
  onNavigate,
  onAttach,
  onSelectSkill,
  placement = 'up',
  isHero = false,
}) {
  const {
    caps,
    refreshCaps,
    setCapEnabled,
    busyCap,
    setCapabilitiesTab,
    toast,
    health,
    theme,
    setTheme,
  } = useApp()

  const [panel, setPanel] = useState(null) // null | 'skills' | 'connectors' | 'design' | 'tools'
  const [toolsOpen, setToolsOpen] = useState(false)
  const [memory, setMemory] = useState(null)
  const [tools, setTools] = useState([])
  const [composioToolkits, setComposioToolkits] = useState([])
  const [busy, setBusy] = useState('')
  const [layoutState, setLayoutState] = useState({
    placement: isHero ? 'down' : placement,
    maxHeight: 460,
    flipHorizontal: false,
    leftOffset: 0,
  })

  const ref = useRef(null)
  const fileRef = useRef(null)

  useEffect(() => {
    const updateLayout = () => {
      if (!ref.current) return
      const parent = ref.current.parentElement
      const parentRect = parent ? parent.getBoundingClientRect() : ref.current.getBoundingClientRect()
      const triggerBtn = parent?.querySelector('[data-plus-trigger="true"]')
      let triggerLeft = 0
      if (triggerBtn && parent) {
        const tRect = triggerBtn.getBoundingClientRect()
        triggerLeft = Math.max(0, Math.round(tRect.left - parentRect.left))
      }

      const spaceAbove = Math.max(140, Math.floor(parentRect.top - 12))
      const spaceBelow = Math.max(140, Math.floor(window.innerHeight - parentRect.bottom - 12))

      let resolvedPlacement = isHero ? 'down' : placement
      if (isHero) {
        resolvedPlacement = spaceBelow < 260 && spaceAbove > spaceBelow ? 'up' : 'down'
      } else {
        resolvedPlacement = spaceAbove < 200 && spaceBelow > spaceAbove ? 'down' : 'up'
      }

      const availableHeight = resolvedPlacement === 'down' ? spaceBelow : spaceAbove
      const maxH = Math.min(440, Math.max(200, availableHeight))
      const menuLeftViewport = parentRect.left + triggerLeft
      const flipH = menuLeftViewport + 580 > window.innerWidth - 16

      setLayoutState({
        placement: resolvedPlacement,
        maxHeight: maxH,
        flipHorizontal: flipH,
        leftOffset: triggerLeft,
      })
    }

    updateLayout()
    window.addEventListener('resize', updateLayout)
    window.addEventListener('scroll', updateLayout, true)
    return () => {
      window.removeEventListener('resize', updateLayout)
      window.removeEventListener('scroll', updateLayout, true)
    }
  }, [isHero, placement])

  const scope = conversationId || null

  useEffect(() => {
    refreshCaps(scope)
    api.memory(scope).then(setMemory).catch(() => setMemory(null))
    api.tools().then(setTools).catch(() => setTools([]))
    api.composioToolkits().then((res) => {
      if (res?.toolkits) setComposioToolkits(res.toolkits)
    }).catch(() => {})
  }, [scope, refreshCaps])

  const handleComposioClick = useCallback(async (toolkit) => {
    const slug = toolkit.slug || toolkit
    const name = toolkit.name || slug
    try {
      const res = await api.connectComposioToolkit(slug)
      if (res?.redirect_url) {
        window.open(res.redirect_url, '_blank')
        toast(`Opening ${name} authorization in a new tab`, 'ok')
      } else {
        toast(`Failed to start connection for ${name}`, 'bad')
      }
    } catch (err) {
      toast(err.message || `Failed to start connection for ${name}`, 'bad')
    }
    onClose?.()
  }, [onClose, toast])

  const escapeOneLevel = useCallback(() => {
    if (toolsOpen) setToolsOpen(false)
    else if (panel) setPanel(null)
    else onClose?.()
  }, [onClose, panel, toolsOpen])

  useDismiss(ref, true, {
    onAway: onClose,
    onEscape: escapeOneLevel,
    ignore: '.composer-plus-circle, .hero-plus-btn, .composer-tool-btn, [data-plus-trigger]',
  })

  const toggleMemory = useCallback(async () => {
    setBusy('memory')
    try {
      const next = await api.toggleMemory(!memory?.enabled, scope)
      setMemory((m) => ({ ...m, enabled: next.enabled }))
      toast(next.enabled ? 'Memory active' : 'Memory paused', 'info')
    } catch (err) {
      toast(err.message, 'bad')
    } finally {
      setBusy('')
    }
  }, [memory, scope, toast])

  const pickFiles = useCallback(
    (files) => {
      for (const f of files) onAttach?.(f)
      onClose?.()
    },
    [onAttach, onClose]
  )

  const skills = useMemo(() => caps.skills || [], [caps.skills])
  const connectors = useMemo(() => caps.connectors || [], [caps.connectors])
  const connectorErrors = useMemo(() => health?.errors || [], [health?.errors])
  const awaitingSignIn = useMemo(() => health?.awaiting_signin || [], [health?.awaiting_signin])

  const warningCount = useMemo(() => {
    let count = 0
    for (const c of connectors) {
      if (c.live?.error || connectorErrors.some(([n]) => n === c.name) || awaitingSignIn.includes(c.name)) {
        count += 1
      }
    }
    return count
  }, [connectors, connectorErrors, awaitingSignIn])

  const byServer = useMemo(() => {
    const groups = new Map()
    for (const tool of tools) {
      const server = tool.server || 'builtin'
      if (!groups.has(server)) groups.set(server, [])
      groups.get(server).push(tool)
    }
    return [...groups.entries()]
  }, [tools])

  const yOffset = layoutState.placement === 'down' ? -6 : 6
  const xOffset = layoutState.flipHorizontal ? 6 : -6

  return (
    <div
      ref={ref}
      className={`pmenu-container ${layoutState.placement === 'down' ? 'pmenu-container--down' : 'pmenu-container--up'}${layoutState.flipHorizontal ? ' pmenu-container--flip-x' : ''}`}
      style={{
        '--menu-max-height': `${layoutState.maxHeight}px`,
        left: `${layoutState.leftOffset}px`,
        zIndex: 140,
      }}
      role="menu"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <HouseInput
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          pickFiles([...e.target.files])
          e.target.value = ''
        }}
      />

      {/* Primary Menu matching 1:1 Video Structure */}
      <motion.div
        initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: yOffset }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: yOffset }}
        transition={{ duration: REDUCED_MOTION ? 0.01 : 0.16, ease: [0.16, 1, 0.3, 1] }}
        className="pmenu-primary-panel"
        style={{ transformOrigin: layoutState.placement === 'down' ? 'top left' : 'bottom left' }}
      >
        <div className="pmenu-section-title">Add</div>

        {/* 1. Files and folders */}
        <HouseButton
          type="button"
          className="pmenu-item"
          onClick={() => fileRef.current?.click()}
          onMouseEnter={() => { setPanel(null); setToolsOpen(false) }}
        >
          <div className="pmenu-item-left">
            <span className="pmenu-item-icon"><Icon name="paperclip" size={16} /></span>
            <span className="pmenu-item-inline">
              <span className="pmenu-item-label">Files and folders</span>
            </span>
          </div>
          <span className="pmenu-shortcut">{MOD_LABEL}+U</span>
        </HouseButton>

        {/* 2. Goal */}
        <HouseButton
          type="button"
          className={`pmenu-item${activeGoal ? ' is-active' : ''}`}
          onClick={() => {
            onOpenGoal?.()
            onClose?.()
          }}
          onMouseEnter={() => { setPanel(null); setToolsOpen(false) }}
        >
          <div className="pmenu-item-left">
            <span className="pmenu-item-icon"><Icon name="target" size={16} /></span>
            <span className="pmenu-item-inline">
              <span className="pmenu-item-label">Goal</span>
              <span className="pmenu-item-inline-desc">Set a goal for faster results</span>
            </span>
          </div>
          {activeGoal && <Icon name="check-simple" size={14} weight="bold" className="pmenu-check-accent" />}
        </HouseButton>

        {/* 3. Plan mode */}
        <HouseButton
          type="button"
          className={`pmenu-item${mode === 'plan' ? ' is-active' : ''}`}
          onClick={() => {
            onModeChange?.(mode === 'plan' ? 'chat' : 'plan')
            onClose?.()
          }}
          onMouseEnter={() => { setPanel(null); setToolsOpen(false) }}
        >
          <div className="pmenu-item-left">
            <span className="pmenu-item-icon"><Icon name="list-checks" size={16} /></span>
            <span className="pmenu-item-inline">
              <span className="pmenu-item-label">Plan mode</span>
              <span className="pmenu-item-inline-desc">Manage complex tasks</span>
            </span>
          </div>
          {mode === 'plan' && <Icon name="check-simple" size={14} weight="bold" className="pmenu-check-accent" />}
        </HouseButton>

        <div className="pmenu-section-title" style={{ marginTop: 4 }}>Plugins</div>

        {/* 4. Output/Plugin Modes (1:1 from video, wired as real focus tags) */}
        {WORKFLOW_PLUGINS.map((wf) => {
          const isSelected = activeTag?.name === wf.name
          return (
            <HouseButton
              key={wf.name}
              type="button"
              className={`pmenu-item${isSelected ? ' is-active' : ''}`}
              onClick={() => {
                onSelectWorkflow?.(wf)
                onClose?.()
              }}
              onMouseEnter={() => { setPanel(null); setToolsOpen(false) }}
            >
              <div className="pmenu-item-left">
                <span className={`pmenu-plugin-badge pmenu-plugin-badge--${wf.badgeClass}`}>
                  <Icon name={wf.icon} size={13} weight="bold" />
                </span>
                <span className="pmenu-item-inline">
                  <span className="pmenu-item-label">{wf.label}</span>
                  <span className="pmenu-item-inline-desc">{wf.desc}</span>
                </span>
              </div>
              {isSelected && <Icon name="check-simple" size={14} weight="bold" className="pmenu-check-accent" />}
            </HouseButton>
          )
        })}

        <div className="pmenu-divider" />

        {/* Amethyst Workspace & Capabilities Flyouts */}
        <div className="pmenu-more-grid">
          <HouseButton
            type="button"
            className={`pmenu-item${panel === 'skills' ? ' is-active' : ''}`}
            onClick={() => setPanel((p) => (p === 'skills' ? null : 'skills'))}
            onMouseEnter={() => { setPanel('skills'); setToolsOpen(false) }}
            aria-haspopup="menu"
            aria-expanded={panel === 'skills'}
          >
            <div className="pmenu-item-left">
              <span className="pmenu-item-icon"><Icon name="scroll" size={15} /></span>
              <span className="pmenu-item-inline">
                <span className="pmenu-item-label">Skills</span>
                <span className="pmenu-item-inline-desc">{skills.length} available</span>
              </span>
            </div>
            <Icon name="caret-right" size={12} className="pmenu-chevron" />
          </HouseButton>

          <HouseButton
            type="button"
            className={`pmenu-item${panel === 'connectors' ? ' is-active' : ''}`}
            onClick={() => setPanel((p) => (p === 'connectors' ? null : 'connectors'))}
            onMouseEnter={() => { setPanel('connectors'); setToolsOpen(false) }}
            aria-haspopup="menu"
            aria-expanded={panel === 'connectors'}
          >
            <div className="pmenu-item-left">
              <span className="pmenu-item-icon"><Icon name="squares-four" size={15} /></span>
              <span className="pmenu-item-inline">
                <span className="pmenu-item-label">Connectors</span>
                <span className="pmenu-item-inline-desc">MCP &amp; apps</span>
              </span>
            </div>
            <div className="pmenu-item-right">
              {warningCount > 0 && (
                <span className="pmenu-warning-pill">
                  <Icon name="warning" size={11} weight="fill" />
                  <span>{warningCount}</span>
                </span>
              )}
              <Icon name="caret-right" size={12} className="pmenu-chevron" />
            </div>
          </HouseButton>

          <HouseButton
            type="button"
            className="pmenu-item"
            onClick={toggleMemory}
            onMouseEnter={() => { setPanel(null); setToolsOpen(false) }}
            disabled={busy === 'memory'}
          >
            <div className="pmenu-item-left">
              <span className="pmenu-item-icon"><Icon name="clock-counter-clockwise" size={15} /></span>
              <span className="pmenu-item-inline">
                <span className="pmenu-item-label">Memory</span>
                <span className="pmenu-item-inline-desc">{memory?.enabled ? 'Active' : 'Paused'}</span>
              </span>
            </div>
            {memory?.enabled && (
              <Icon name="check-simple" size={14} weight="bold" className="pmenu-check-accent" />
            )}
          </HouseButton>

          {onToggleTerminal && (
            <HouseButton
              type="button"
              className={`pmenu-item${terminalOpen ? ' is-active' : ''}`}
              onClick={() => {
                onToggleTerminal()
                onClose?.()
              }}
              onMouseEnter={() => { setPanel(null); setToolsOpen(false) }}
            >
              <div className="pmenu-item-left">
                <span className="pmenu-item-icon"><Icon name="term" size={15} /></span>
                <span className="pmenu-item-inline">
                  <span className="pmenu-item-label">Terminal</span>
                  <span className="pmenu-item-inline-desc">{terminalOpen ? 'Open' : 'Toggle drawer'}</span>
                </span>
              </div>
              {terminalOpen && <Icon name="check-simple" size={14} weight="bold" className="pmenu-check-accent" />}
            </HouseButton>
          )}

          <HouseButton
            type="button"
            className={`pmenu-item${panel === 'design' ? ' is-active' : ''}`}
            onClick={() => setPanel((p) => (p === 'design' ? null : 'design'))}
            onMouseEnter={() => { setPanel('design'); setToolsOpen(false) }}
            aria-haspopup="menu"
            aria-expanded={panel === 'design'}
          >
            <div className="pmenu-item-left">
              <span className="pmenu-item-icon"><Icon name="palette" size={15} /></span>
              <span className="pmenu-item-inline">
                <span className="pmenu-item-label">Theme</span>
                <span className="pmenu-item-inline-desc">{theme}</span>
              </span>
            </div>
            <Icon name="caret-right" size={12} className="pmenu-chevron" />
          </HouseButton>
        </div>
      </motion.div>

      {/* Flyout Submenus */}
      <AnimatePresence mode="wait">
        {panel === 'skills' && (
          <motion.div
            key="skills"
            initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.97, x: xOffset }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.97, x: xOffset }}
            transition={{ duration: REDUCED_MOTION ? 0.01 : 0.14, ease: [0.16, 1, 0.3, 1] }}
            className="pmenu-submenu"
          >
            <div className="pmenu-submenu-scroll">
              {skills.length === 0 ? (
                <div className="pmenu-empty-item">No skills installed</div>
              ) : (
                skills.map((skill) => (
                  <HouseButton
                    key={skill.name}
                    type="button"
                    className="pmenu-item"
                    onClick={() => {
                      onSelectSkill?.(skill.name)
                      onClose?.()
                    }}
                    title={skill.description}
                  >
                    <div className="pmenu-item-left">
                      <span className="pmenu-item-icon"><Icon name="scroll" size={14} /></span>
                      <span className="pmenu-item-label">{skill.name}</span>
                    </div>
                  </HouseButton>
                ))
              )}
            </div>
            <div className="pmenu-divider" />
            <HouseButton
              type="button"
              className="pmenu-item"
              onClick={() => {
                setCapabilitiesTab('skills')
                onNavigate?.('capabilities')
                onClose?.()
              }}
            >
              <div className="pmenu-item-left">
                <span className="pmenu-item-icon"><Icon name="tray" size={14} /></span>
                <span className="pmenu-item-label">Manage skills</span>
              </div>
            </HouseButton>
          </motion.div>
        )}

        {panel === 'connectors' && (
          <motion.div
            key="connectors"
            initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.97, x: xOffset }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.97, x: xOffset }}
            transition={{ duration: REDUCED_MOTION ? 0.01 : 0.14, ease: [0.16, 1, 0.3, 1] }}
            className="pmenu-submenu"
          >
            <HouseButton
              type="button"
              className="pmenu-item"
              onClick={() => {
                setCapabilitiesTab('connectors')
                onNavigate?.('capabilities')
                onClose?.()
              }}
            >
              <div className="pmenu-item-left">
                <span className="pmenu-item-icon"><Icon name="plus" size={14} /></span>
                <span className="pmenu-item-label">Manage connectors</span>
              </div>
              <Icon name="caret-right" size={12} className="pmenu-chevron" />
            </HouseButton>

            <div className="pmenu-divider" />

            <div className="pmenu-submenu-scroll">
              {connectors.length === 0 && composioToolkits.length === 0 ? (
                <div className="pmenu-empty-item">No connectors configured</div>
              ) : (
                <>
                  {connectors.map((cap) => {
                    const needsSignIn = awaitingSignIn.includes(cap.name)
                    const hasError = Boolean(
                      cap.live?.error || connectorErrors.some(([n]) => n === cap.name) || needsSignIn
                    )
                    const isBusy = busyCap === `connector:${cap.name}`
                    return (
                      <div
                        key={cap.name}
                        className="pmenu-item"
                        onClick={() => {
                          if (needsSignIn) {
                            setCapabilitiesTab('connectors')
                            onNavigate?.('capabilities')
                            onClose?.()
                          } else if (!hasError) {
                            setCapEnabled(cap, !cap.enabled)
                          }
                        }}
                        title={needsSignIn ? 'Sign-in required' : cap.live?.error || cap.title || cap.name}
                      >
                        <div className="pmenu-item-left">
                          <ServiceIcon name={cap.name} size={15} className="pmenu-service-icon" />
                          <span className="pmenu-item-label">{cap.title || cap.name}</span>
                        </div>
                        <div className="pmenu-item-right">
                          {hasError ? (
                            <span className="pmenu-warning-icon-wrap">
                              <Icon name="warning" size={14} className="pmenu-warning-icon" weight="fill" />
                            </span>
                          ) : isBusy ? (
                            <span className="pmenu-busy-spinner">…</span>
                          ) : (
                            <div
                              className={`pmenu-toggle-switch${cap.enabled ? ' is-on' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation()
                                setCapEnabled(cap, !cap.enabled)
                              }}
                              role="switch"
                              aria-checked={Boolean(cap.enabled)}
                            >
                              <div className="pmenu-toggle-thumb" />
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  })}

                  {composioToolkits.length > 0 && (
                    <div className="pmenu-plugin-group">
                      <div className="pmenu-group-title">Composio Apps</div>
                      {composioToolkits.map((item) => (
                        <HouseButton
                          key={item.slug}
                          type="button"
                          className="pmenu-item"
                          onClick={() => handleComposioClick(item)}
                        >
                          <div className="pmenu-item-left">
                            <ServiceIcon name={item.slug} size={15} className="pmenu-service-icon" />
                            <span className="pmenu-item-label">{item.name}</span>
                          </div>
                          <div className="pmenu-item-right">
                            {item.connected ? (
                              <Icon name="check-simple" size={13} className="pmenu-check-accent" />
                            ) : (
                              <Icon name="external-link" size={11} style={{ opacity: 0.6 }} />
                            )}
                          </div>
                        </HouseButton>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="pmenu-divider" />

            <HouseButton
              type="button"
              className={`pmenu-item${toolsOpen ? ' is-active' : ''}`}
              onClick={() => setToolsOpen((o) => !o)}
            >
              <div className="pmenu-item-left">
                <span className="pmenu-item-icon"><Icon name="wrench" size={14} /></span>
                <span className="pmenu-item-label">Tool access ({tools.length})</span>
              </div>
              <Icon name="caret-right" size={12} className="pmenu-chevron" />
            </HouseButton>
          </motion.div>
        )}

        {panel === 'design' && (
          <motion.div
            key="design"
            initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.97, x: xOffset }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.97, x: xOffset }}
            transition={{ duration: REDUCED_MOTION ? 0.01 : 0.14, ease: [0.16, 1, 0.3, 1] }}
            className="pmenu-submenu"
          >
            <div className="pmenu-submenu-scroll">
              {THEME_OPTIONS.map((t) => {
                const isCurrent = theme === t.id
                return (
                  <HouseButton
                    key={t.id}
                    type="button"
                    className={`pmenu-item${isCurrent ? ' is-active' : ''}`}
                    onClick={() => setTheme(t.id)}
                  >
                    <div className="pmenu-item-left">
                      <span className={`pmenu-theme-dot pmenu-theme-dot--${t.id}`} />
                      <span className="pmenu-item-label">{t.label}</span>
                    </div>
                    {isCurrent && (
                      <Icon name="check-simple" size={14} weight="bold" className="pmenu-check-accent" />
                    )}
                  </HouseButton>
                )
              })}
            </div>
          </motion.div>
        )}

        {toolsOpen && (
          <motion.div
            key="tools"
            initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.97, x: xOffset }}
            animate={{ opacity: 1, scale: 1, x: 0 }}
            exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.97, x: xOffset }}
            transition={{ duration: REDUCED_MOTION ? 0.01 : 0.14, ease: [0.16, 1, 0.3, 1] }}
            className="pmenu-submenu pmenu-submenu--tertiary"
          >
            <div className="pmenu-submenu-header">
              <span className="pmenu-header-title">Tool Access ({tools.length})</span>
              <HouseButton
                type="button"
                className="pmenu-close-btn"
                onClick={() => setToolsOpen(false)}
                aria-label="Close"
              >
                <Icon name="x" size={14} />
              </HouseButton>
            </div>
            <div className="pmenu-submenu-scroll">
              {byServer.map(([server, group]) => (
                <div key={server} className="pmenu-plugin-group">
                  <div className="pmenu-group-title">{server}</div>
                  {group.map((tool) => (
                    <div key={tool.name} className="pmenu-tool-item" title={tool.description}>
                      <span className="pmenu-tool-name">{tool.name}</span>
                      <span className={`pmenu-tool-risk pmenu-tool-risk--${tool.risk}`}>
                        {tool.risk}
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
