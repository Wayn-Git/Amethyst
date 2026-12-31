import { Button as HouseButton } from './ui/bento/index.jsx'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  ArrowLeftRight,
  Bell,
  Blocks,
  Bookmark,
  BrainCircuit,
  CheckSquare,
  Edit3,
  MessageSquarePlus,
  MoreHorizontal,
  MessagesSquare,
  PanelLeft,
  Plus,
  Search,
  Smartphone,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import BrandMark from './BrandMark.jsx'
import { useApp } from '../store.jsx'
import { MOD_LABEL } from '../keys.js'
import { prefetchView } from '../views/registry.js'
import { api, fmtDate, serverTime } from '../api.js'
import { useConfirm } from './ui/ConfirmDialog.jsx'
import { useDismiss } from '../hooks/useDismiss.js'
import { SmoothInput } from './ui/skiper/index.js'
import { AnimatePresence, motion } from 'framer-motion'
import UserMenu from './UserMenu.jsx'
import ModeSwitcher from './ModeSwitcher.jsx'

const APP_PRIMARY_PLACES = [
  { id: 'today', label: 'Phone', icon: Smartphone, digit: 8 },
  { id: 'tasks', label: 'Tasks', icon: CheckSquare, digit: 2 },
  { id: 'library', label: 'Library', icon: Bookmark, digit: 9 },
  { id: 'converter', label: 'File Converter', icon: ArrowLeftRight },
]

const APP_WORKSPACE_PLACES = [
  { id: 'memory', label: 'Memory', icon: BrainCircuit, digit: 6 },
  { id: 'logs', label: 'Activity', icon: Activity, digit: 7 },
]

function parseSessionTime(val) {
  if (!val) return null
  if (typeof val === 'number' || (!Number.isNaN(Number(val)) && !String(val).includes('-'))) {
    const n = Number(val)
    return new Date(n > 1e11 ? n : n * 1000)
  }
  return serverTime(val) || new Date(val)
}

function bucketOf(iso) {
  if (!iso) return 'Earlier'
  const then = parseSessionTime(iso)
  if (!then || Number.isNaN(then.getTime())) return 'Earlier'
  const now = new Date()
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const thenDay = new Date(then.getFullYear(), then.getMonth(), then.getDate())
  const days = Math.floor((startOfToday - thenDay) / 86400000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return 'Previous 7 days'
  if (days < 30) return 'Previous 30 days'
  return 'Earlier'
}


function ConvItem({ conv, active, running, onOpen, onRename, onDelete, onTogglePin }) {
  const [menu, setMenu] = useState(false)
  const [up, setUp] = useState(false)
  const ref = useRef(null)
  const confirm = useConfirm()

  useDismiss(ref, menu, { onAway: () => setMenu(false) })

  const openMenu = useCallback(() => {
    const row = ref.current?.getBoundingClientRect()
    const rail = ref.current?.closest('.wb-sidebar')?.getBoundingClientRect()
    if (row && rail) setUp(rail.bottom - row.bottom < 132)
    setMenu((m) => !m)
  }, [])

  return (
    <div className={`sb-conv-item${active ? ' is-active' : ''}${running ? ' is-running' : ''}${menu ? ' menu-open' : ''}`} ref={ref}>
      <HouseButton
        type="button"
        className={`sb-conv-btn${conv.pinned ? ' has-pinned-icon' : ''}`}
        onClick={onOpen}
        onDoubleClick={onRename}
        title={`${conv.title || 'untitled'} (${fmtDate(conv.updated_at || conv.created_at)})`}
      >
        {running && (
          <span className="sb-conv-running-dot" title="Response running" aria-label="Response running" />
        )}
        {Boolean(conv.pinned) && (
          <span className="sb-conv-icon--pinned">
            <Star size={12} fill="currentColor" strokeWidth={1.8} />
          </span>
        )}
        <span className="sb-conv-title">{conv.title || 'untitled'}</span>
      </HouseButton>

      <div className="sb-conv-actions">
        <HouseButton
          type="button"
          className="sb-conv-more-btn"
          onClick={(e) => {
            e.stopPropagation()
            openMenu()
          }}
          title="Conversation options"
          aria-label="Conversation options"
          aria-expanded={menu}
        >
          <MoreHorizontal size={15} strokeWidth={1.8} />
        </HouseButton>
      </div>

      <AnimatePresence>
        {menu && (
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: up ? 4 : -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: up ? 4 : -4 }}
            transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
            className={`sb-conv-menu${up ? ' is-up' : ''}`}
            role="menu"
          >
            {onTogglePin && (
              <HouseButton
                type="button"
                onClick={() => {
                  setMenu(false)
                  onTogglePin(conv)
                }}
              >
                <Star size={13} fill={conv.pinned ? 'currentColor' : 'none'} strokeWidth={1.8} /> {conv.pinned ? 'Unpin' : 'Pin to Starred'}
              </HouseButton>
            )}
            <HouseButton
              type="button"
              onClick={() => {
                setMenu(false)
                onRename()
              }}
            >
              <Edit3 size={13} strokeWidth={1.8} /> Rename
            </HouseButton>
            <HouseButton
              type="button"
              className="danger"
              onClick={async () => {
                setMenu(false)
                const ok = await confirm({
                  title: 'Delete conversation?',
                  subject: conv.title || 'untitled',
                  description: 'This conversation and its messages will be permanently removed.',
                  confirmLabel: 'Delete',
                  tone: 'danger',
                })
                if (ok) onDelete()
              }}
            >
              <Trash2 size={13} strokeWidth={1.8} /> Delete
            </HouseButton>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

function recentItemIcon(file) {
  const kind = String(file?.kind || file?.item_type || file?.type || '').toLowerCase()
  if (kind.includes('video') || kind.includes('youtube')) return 'video'
  if (kind.includes('image') || kind.includes('photo')) return 'image'
  if (kind.includes('book')) return 'book'
  if (kind.includes('note')) return 'note'
  if (file?.url || file?.source_url || kind.includes('link') || kind.includes('article')) return 'globe'
  return 'file'
}

function recentItemSource(file) {
  const rawUrl = file?.url || file?.source_url || file?.site
  if (rawUrl) {
    try {
      const host = rawUrl.includes('://') ? new URL(rawUrl).hostname : rawUrl
      return host.replace(/^www\./, '')
    } catch { /* fall through */ }
  }
  const kind = file?.kind || file?.item_type || file?.type
  if (kind) return String(kind).charAt(0).toUpperCase() + String(kind).slice(1)
  return 'Saved'
}

function recentItemAge(file) {
  const raw = file?.updated_at || file?.created_at || file?.saved_at
  if (!raw) return ''
  const d = new Date(String(raw).replace(' ', 'T'))
  if (Number.isNaN(d.getTime())) return ''
  const diffDays = Math.floor((Date.now() - d.getTime()) / 86400000)
  if (diffDays <= 0) return 'Today'
  if (diffDays === 1) return '1d'
  if (diffDays < 30) return `${diffDays}d`
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

export default function Sidebar() {
  const {
    appMode, setAppMode,
    view, setView, navigate, setOverlay, health, healthError,
    compact, railOpen, toggleRail, closeRail,
    sidebar, setSidebar,
    conversations, activeId, runningTurnIds, chat,
    renaming, setRenaming, renameConversation, deleteConversation,
    theme, setTheme, refreshConvs, toast,
    userProfile, updateUserProfile,
    workspace, setWorkspace,
  } = useApp()

  const [filter, setFilter] = useState('')
  const [showSearchInput, setShowSearchInput] = useState(false)
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const [taskCount, setTaskCount] = useState(0)
  const [recentFiles, setRecentFiles] = useState([])
  const newMenuRef = useRef(null)

  useDismiss(newMenuRef, newMenuOpen, { onAway: () => setNewMenuOpen(false) })

  useEffect(() => {
    api.tasks({ bucket: 'pending', limit: 20 })
      .then((res) => {
        if (res?.tasks) setTaskCount(res.tasks.length)
      })
      .catch(() => {})

    api.library({ limit: 8 })
      .then((res) => {
        if (res?.items) setRecentFiles(res.items)
      })
      .catch(() => {})
  }, [])

  const runningTurnSet = useMemo(() => new Set(runningTurnIds || []), [runningTurnIds])
  const isCollapsed = compact ? !railOpen : !sidebar

  const handleToggle = useCallback(() => {
    toggleRail()
  }, [toggleRail])

  const leave = useCallback((act) => () => {
    act?.()
    if (compact) closeRail()
  }, [compact, closeRail])

  // Pinning conversations
  const togglePin = useCallback(async (conv) => {
    try {
      await api.pinConversation(conv.id, !conv.pinned)
      await refreshConvs()
    } catch (err) {
      toast(err.message, 'bad')
    }
  }, [refreshConvs, toast])

  // Split into Starred and Recents
  const { starred, recents } = useMemo(() => {
    const list = Array.isArray(conversations) ? conversations : []
    const q = filter.trim().toLowerCase()
    const matches = q
      ? list.filter((c) => (c.title || 'untitled').toLowerCase().includes(q))
      : list

    const starList = matches.filter((c) => c.pinned)
    const recentList = matches.filter((c) => !c.pinned)

    return { starred: starList, recents: recentList }
  }, [conversations, filter])

  // Group recents into temporal buckets (Today, Yesterday, Previous 7 days, etc.)
  const recentBuckets = useMemo(() => {
    if (filter.trim()) {
      return [{ label: '', items: recents }]
    }
    const order = ['Today', 'Yesterday', 'Previous 7 days', 'Previous 30 days', 'Earlier']
    const map = new Map(order.map((b) => [b, []]))

    for (const c of recents) {
      const b = bucketOf(c.updated_at || c.created_at)
      if (map.has(b)) map.get(b).push(c)
      else map.get('Earlier').push(c)
    }

    return order
      .map((label) => ({ label, items: map.get(label) }))
      .filter((b) => b.items.length > 0)
  }, [recents, filter])

  // Display user information
  const displayName = userProfile?.full_name || userProfile?.name || 'Wayne'
  const userInitials = useMemo(() => {
    const raw = (userProfile?.name || displayName || 'Wayne').trim()
    const parts = raw.split(/\s+/)
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase()
    }
    if (raw.length >= 2) {
      return raw.slice(0, 2).toUpperCase()
    }
    return 'WA'
  }, [userProfile, displayName])

  // Active workspace name for subtitle
  const workspaceName = useMemo(() => {
    if (!workspace) return 'Default Workspace'
    const parts = workspace.split('/').filter(Boolean)
    return parts[parts.length - 1] || 'Default Workspace'
  }, [workspace])

  const status = healthError
    ? 'API offline'
    : health ? `${health.tools} tools · ${health.skills} skills` : 'connecting…'

  const showExpandedView = !isCollapsed

  return (
    <aside
      id="rail"
      className={`wb-sidebar${compact && !railOpen ? ' is-hidden' : ''}${isCollapsed ? ' is-collapsed' : ' is-expanded'}`}
      aria-label="Main Navigation"
      aria-hidden={compact && !railOpen ? 'true' : undefined}
    >
      {!showExpandedView ? (
        /* ===================================================================
           1. COLLAPSED MINI RAIL (64px) — Exact 1:1 Parity with Expanded Rail
           =================================================================== */
        <div
          className="sb-mini-rail"
          onClick={(e) => {
            if (!e.target.closest('button, a, input, [role="button"], .sb-new-menu')) {
              handleToggle()
            }
          }}
          title="Click to expand sidebar"
        >
          {/* Top Actions: Brand/Expand + New + Search */}
          <div className="sb-mini-top" ref={newMenuRef}>
            <HouseButton
              type="button"
              className="sb-mini-brand-toggle-btn"
              onClick={(e) => {
                e.stopPropagation()
                handleToggle()
              }}
              title={`Expand sidebar — ${MOD_LABEL}+B`}
              aria-label="Expand sidebar"
            >
              <span className="sb-mini-brand-icon">
                <BrandMark size={20} glow={false} />
              </span>
              <span className="sb-mini-toggle-icon">
                <PanelLeft size={18} strokeWidth={1.8} />
              </span>
            </HouseButton>

            <div className="sb-new-wrap sb-new-wrap--mini">
              <HouseButton
                type="button"
                className={`sb-mini-plus-btn${newMenuOpen ? ' is-active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  if (appMode === 'agent') {
                    leave(() => {
                      setView('chat')
                      chat.startFresh?.()
                    })()
                  } else {
                    setNewMenuOpen((o) => !o)
                  }
                }}
                aria-haspopup={appMode === 'app' ? 'menu' : undefined}
                aria-expanded={appMode === 'app' ? newMenuOpen : undefined}
                title={appMode === 'agent' ? `New chat — ${MOD_LABEL}+Shift+O` : 'Create new'}
                aria-label={appMode === 'agent' ? 'New chat' : 'Create new'}
              >
                <Plus size={18} strokeWidth={1.9} />
              </HouseButton>

              {newMenuOpen && appMode === 'app' && (
                <div className="sb-new-menu sb-new-menu--flyout" role="menu">
                  <HouseButton
                    type="button"
                    role="menuitem"
                    className="sb-new-menu-item"
                    onClick={() => {
                      setNewMenuOpen(false)
                      setAppMode('agent')
                      leave(() => {
                        setView('chat')
                        chat.startFresh?.()
                      })()
                    }}
                  >
                    <MessageSquarePlus size={15} strokeWidth={1.8} />
                    <span>New chat</span>
                  </HouseButton>
                  <HouseButton
                    type="button"
                    role="menuitem"
                    className="sb-new-menu-item"
                    onClick={() => {
                      setNewMenuOpen(false)
                      leave(() => navigate('/tasks?new=1'))()
                    }}
                  >
                    <CheckSquare size={15} strokeWidth={1.8} />
                    <span>New task</span>
                  </HouseButton>
                  <HouseButton
                    type="button"
                    role="menuitem"
                    className="sb-new-menu-item"
                    onClick={() => {
                      setNewMenuOpen(false)
                      leave(() => navigate('/library?new=1'))()
                    }}
                  >
                    <Bookmark size={15} strokeWidth={1.8} />
                    <span>Add to library</span>
                  </HouseButton>
                  <HouseButton
                    type="button"
                    role="menuitem"
                    className="sb-new-menu-item"
                    onClick={() => {
                      setNewMenuOpen(false)
                      leave(() => setView('converter'))()
                    }}
                  >
                    <ArrowLeftRight size={15} strokeWidth={1.8} />
                    <span>Convert file</span>
                  </HouseButton>
                </div>
              )}
            </div>

            <HouseButton
              type="button"
              className="sb-mini-btn"
              onClick={(e) => {
                e.stopPropagation()
                if (appMode === 'agent') {
                  setSidebar(true)
                  setShowSearchInput(true)
                } else {
                  setOverlay('palette')
                }
              }}
              title={appMode === 'agent' ? `Search chats — ${MOD_LABEL}+K` : `Search everything — ${MOD_LABEL}+K`}
              aria-label="Search"
            >
              <Search size={18} strokeWidth={1.8} />
            </HouseButton>
          </div>

          <div className="sb-mini-divider" aria-hidden="true" />

          {/* Middle Nav Items: Mirrors Expanded Sidebar 1:1 */}
          {appMode === 'app' ? (
            <div className="sb-mini-nav" aria-label="Main Navigation">
              {APP_PRIMARY_PLACES.map((item) => {
                const IconComp = item.icon
                const isActive = view === item.id
                return (
                  <HouseButton
                    key={item.id}
                    type="button"
                    className={`sb-mini-btn${isActive ? ' is-active' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      leave(() => setView(item.id))()
                    }}
                    onPointerEnter={() => prefetchView(item.id)}
                    title={item.digit ? `${item.label} — ${MOD_LABEL}+${item.digit}` : item.label}
                    aria-label={item.label}
                  >
                    <IconComp size={18} strokeWidth={isActive ? 2.1 : 1.75} />
                  </HouseButton>
                )
              })}

              <div className="sb-mini-divider sb-mini-divider--inner" aria-hidden="true" />

              {APP_WORKSPACE_PLACES.map((item) => {
                const IconComp = item.icon
                const isActive = view === item.id
                return (
                  <HouseButton
                    key={item.id}
                    type="button"
                    className={`sb-mini-btn${isActive ? ' is-active' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      leave(() => setView(item.id))()
                    }}
                    onPointerEnter={() => prefetchView(item.id)}
                    title={item.digit ? `${item.label} — ${MOD_LABEL}+${item.digit}` : item.label}
                    aria-label={item.label}
                  >
                    <IconComp size={18} strokeWidth={isActive ? 2.1 : 1.75} />
                  </HouseButton>
                )
              })}
            </div>
          ) : (
            <div className="sb-mini-nav" aria-label="Agent Navigation">
              <HouseButton
                type="button"
                className={`sb-mini-btn${view === 'chat' ? ' is-active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  leave(() => setView('chat'))()
                }}
                title="Chats"
                aria-label="Chats"
              >
                <MessagesSquare size={18} strokeWidth={view === 'chat' ? 2.1 : 1.75} />
              </HouseButton>
              <HouseButton
                type="button"
                className={`sb-mini-btn${view === 'capabilities' ? ' is-active' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  leave(() => setView('capabilities'))()
                }}
                onPointerEnter={() => prefetchView('capabilities')}
                title="Skills & connectors"
                aria-label="Skills & connectors"
              >
                <Blocks size={18} strokeWidth={view === 'capabilities' ? 2.1 : 1.75} />
              </HouseButton>
            </div>
          )}

          {/* Spacious middle rail area — hover shows expand hint, click anywhere opens sidebar */}
          <div
            className="sb-mini-body"
            onClick={(e) => {
              e.stopPropagation()
              handleToggle()
            }}
            title={`Open sidebar — ${MOD_LABEL}+B`}
            aria-label="Open sidebar"
          >
            <div className="sb-mini-grab-line" aria-hidden="true" />
          </div>

          {/* Bottom Actions: User Profile Initials Square */}
          <div className="sb-mini-bottom">
            <span className="wb-foot-sub" style={{ position: 'absolute', opacity: 0, pointerEvents: 'none' }}>{status}</span>

            <UserMenu align="start" side="right" sideOffset={12}>
              <HouseButton
                type="button"
                className="sb-mini-avatar-square"
                title={`User menu for ${displayName}`}
                aria-label={`User menu for ${displayName}`}
              >
                {userInitials}
              </HouseButton>
            </UserMenu>
          </div>
        </div>
      ) : (
        /* ===================================================================
           2. EXPANDED MODERN SIDEBAR (260px) — Vibecoded
           =================================================================== */
        <div className="sb-expanded-container">
          <AnimatePresence mode="wait" initial={false}>
            {appMode === 'app' ? (
              /* ===============================================================
                 WORKSPACE APP SIDEBAR (Screenshot 1)
                 =============================================================== */
              <motion.div
                key="sb-app-mode"
                className="sb-mode-content-wrapper"
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 6 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              >
                <div className="sb-header">
                  <div className="sb-header-top-row">
                    <ModeSwitcher />
                    <HouseButton
                      type="button"
                      className="sb-header-icon-btn"
                      onClick={handleToggle}
                      title={`Collapse sidebar — ${MOD_LABEL}+B`}
                      aria-label="Collapse sidebar"
                    >
                      <PanelLeft size={17} strokeWidth={1.8} />
                    </HouseButton>
                  </div>
                </div>

                {/* Action row: + New create menu and Search */}
                <div className="sb-fennel-action-row" ref={newMenuRef}>
                  <div className="sb-new-wrap">
                    <motion.button
                      type="button"
                      className={`sb-fennel-new-btn${newMenuOpen ? ' is-open' : ''}`}
                      onClick={() => setNewMenuOpen((o) => !o)}
                      whileTap={{ scale: 0.98 }}
                      aria-haspopup="menu"
                      aria-expanded={newMenuOpen}
                      title="Create new chat, task, or library save"
                    >
                      <Plus size={16} strokeWidth={2} />
                      <span>New</span>
                    </motion.button>

                    <AnimatePresence>
                      {newMenuOpen && (
                        <motion.div
                          className="sb-new-menu"
                          role="menu"
                          initial={{ opacity: 0, scale: 0.96, y: -4 }}
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.96, y: -4 }}
                          transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                        >
                          <HouseButton
                            type="button"
                            role="menuitem"
                            className="sb-new-menu-item"
                            onClick={() => {
                              setNewMenuOpen(false)
                              setAppMode('agent')
                              leave(() => {
                                setView('chat')
                                chat.startFresh?.()
                              })()
                            }}
                          >
                            <MessageSquarePlus size={15} strokeWidth={1.8} />
                            <span>New chat</span>
                          </HouseButton>
                          <HouseButton
                            type="button"
                            role="menuitem"
                            className="sb-new-menu-item"
                            onClick={() => {
                              setNewMenuOpen(false)
                              leave(() => navigate('/tasks?new=1'))()
                            }}
                          >
                            <CheckSquare size={15} strokeWidth={1.8} />
                            <span>New task</span>
                          </HouseButton>
                          <HouseButton
                            type="button"
                            role="menuitem"
                            className="sb-new-menu-item"
                            onClick={() => {
                              setNewMenuOpen(false)
                              leave(() => navigate('/library?new=1'))()
                            }}
                          >
                            <Bookmark size={15} strokeWidth={1.8} />
                            <span>Add to library</span>
                          </HouseButton>
                          <HouseButton
                            type="button"
                            role="menuitem"
                            className="sb-new-menu-item"
                            onClick={() => {
                              setNewMenuOpen(false)
                              leave(() => setView('converter'))()
                            }}
                          >
                            <ArrowLeftRight size={15} strokeWidth={1.8} />
                            <span>Convert file</span>
                          </HouseButton>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  <motion.button
                    type="button"
                    className="sb-fennel-search-icon-btn"
                    onClick={() => setOverlay('palette')}
                    whileTap={{ scale: 0.96 }}
                    title={`Search everything — ${MOD_LABEL}+K`}
                    aria-label="Search"
                  >
                    <Search size={15} strokeWidth={1.9} />
                  </motion.button>
                </div>

                {/* Scrollable Main Content */}
                <div className="sb-fennel-scroll-content">
                  {/* Main Nav Section */}
                  <nav className="sb-fennel-nav wb-list" aria-label="App Navigation">
                    {APP_PRIMARY_PLACES.map((item) => {
                      const IconComp = item.icon
                      const isActive = view === item.id
                      return (
                        <HouseButton
                          key={item.id}
                          type="button"
                          className={`sb-fennel-nav-item${isActive ? ' is-active' : ''}`}
                          onClick={leave(() => setView(item.id))}
                          onPointerEnter={() => prefetchView(item.id)}
                        >
                          <div className="sb-fennel-nav-item-left">
                            <IconComp size={16} strokeWidth={isActive ? 2.1 : 1.75} className="sb-nav-item-icon" />
                            <span>{item.label}</span>
                          </div>
                          {item.id === 'tasks' && taskCount > 0 && (
                            <span className="sb-fennel-count-badge">{taskCount}</span>
                          )}
                        </HouseButton>
                      )
                    })}
                  </nav>

                  {/* Workspace & System Section */}
                  <div className="sb-fennel-section">
                    <div className="sb-fennel-section-label">Workspace</div>
                    <nav className="sb-fennel-nav wb-list" style={{ padding: 0 }} aria-label="Workspace Navigation">
                      {APP_WORKSPACE_PLACES.map((item) => {
                        const IconComp = item.icon
                        const isActive = view === item.id
                        return (
                          <HouseButton
                            key={item.id}
                            type="button"
                            className={`sb-fennel-nav-item${isActive ? ' is-active' : ''}`}
                            onClick={leave(() => setView(item.id))}
                            onPointerEnter={() => prefetchView(item.id)}
                          >
                            <div className="sb-fennel-nav-item-left">
                              <IconComp size={16} strokeWidth={isActive ? 2.1 : 1.75} className="sb-nav-item-icon" />
                              <span>{item.label}</span>
                            </div>
                          </HouseButton>
                        )
                      })}
                    </nav>
                  </div>

                  {/* Real Recent Saved Items section */}
                  <div className="sb-fennel-section">
                    <div className="sb-fennel-section-header">
                      <span className="sb-fennel-section-label">Recent</span>
                      {recentFiles.length > 0 && (
                        <HouseButton
                          type="button"
                          className="sb-fennel-section-manage-btn"
                          onClick={leave(() => setView('library'))}
                          title="Open Library"
                        >
                          View all
                        </HouseButton>
                      )}
                    </div>
                    <div className="sb-fennel-recent-list">
                      {recentFiles.length > 0 ? (
                        recentFiles.map((file, index) => {
                          const source = recentItemSource(file)
                          const age = recentItemAge(file)
                          const thumb =
                            file.thumbnail_url ||
                            file.image_url ||
                            file.cover_url ||
                            ((file.has_thumbnail || file.thumbnail_path) && file.id ? api.thumbnailUrl(file.id) : null)
                          return (
                            <motion.div
                              key={file.id}
                              initial={{ opacity: 0, y: 4 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{
                                duration: 0.18,
                                delay: Math.min(index * 0.02, 0.12),
                                ease: [0.16, 1, 0.3, 1],
                              }}
                            >
                              <HouseButton
                                type="button"
                                className="sb-fennel-recent-item"
                                onClick={leave(() => {
                                  if (file.id) navigate(`/library?item=${file.id}`)
                                  else setView('library')
                                })}
                                title={`${file.title || 'Untitled'} — ${source}`}
                              >
                                <span className="sb-fennel-recent-icon-wrap">
                                  {thumb ? (
                                    <img
                                      src={thumb}
                                      alt=""
                                      className="sb-fennel-recent-thumb"
                                      loading="lazy"
                                      onLoad={(e) => {
                                        const img = e.currentTarget
                                        if (img.naturalWidth > 0 && img.naturalHeight > 0 && img.naturalWidth / img.naturalHeight >= 1.5) {
                                          img.classList.add('sb-fennel-recent-thumb--wide')
                                        }
                                      }}
                                    />
                                  ) : (
                                    <Bookmark size={14} strokeWidth={1.75} className="sb-fennel-recent-icon" />
                                  )}
                                </span>
                                <span className="sb-fennel-recent-body">
                                  <span className="sb-fennel-recent-title">{file.title || 'Untitled'}</span>
                                  <span className="sb-fennel-recent-meta">
                                    <span className="sb-fennel-recent-source">{source}</span>
                                    {age && <span className="sb-fennel-recent-age">{age}</span>}
                                  </span>
                                </span>
                              </HouseButton>
                            </motion.div>
                          )
                        })
                      ) : (
                        <div className="sb-fennel-empty-hint">No saved items yet</div>
                      )}
                    </div>
                  </div>

                </div>

                {/* Footer with User Account */}
                <div className="sb-fennel-footer">
                  <span className="wb-foot-sub" style={{ position: 'absolute', opacity: 0, pointerEvents: 'none' }}>{status}</span>

                  <UserMenu align="start" side="top" sideOffset={10}>
                    <HouseButton
                      type="button"
                      className="sb-user-card-bottom"
                      title={`Account settings for ${displayName}`}
                    >
                      <div className="sb-user-avatar-square">
                        {userInitials}
                      </div>
                      <div className="sb-user-info-bottom">
                        <span className="sb-user-name-bottom">{displayName}</span>
                        <span className="sb-user-subtext-bottom">{workspaceName}</span>
                      </div>
                    </HouseButton>
                  </UserMenu>
                </div>
              </motion.div>
            ) : (
            /* ===============================================================
               AGENT MODE SIDEBAR (Screenshot 2)
               =============================================================== */
              <motion.div
                key="sb-agent-mode"
                className="sb-mode-content-wrapper"
                initial={{ opacity: 0, x: 6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -6 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              >
              <div className="sb-header">
                <div className="sb-header-top-row">
                  <ModeSwitcher />

                  <div className="sb-header-actions">
                    <HouseButton
                      type="button"
                      className="sb-header-icon-btn"
                      onClick={() => toast('No new notifications', 'info')}
                      title="Notifications"
                      aria-label="Notifications"
                    >
                      <Bell size={16} strokeWidth={1.8} />
                    </HouseButton>

                    <HouseButton
                      type="button"
                      className={`sb-header-icon-btn${showSearchInput ? ' is-active' : ''}`}
                      onClick={() => setShowSearchInput((s) => !s)}
                      title={`Search conversations — ${MOD_LABEL}+K`}
                      aria-label="Search conversations"
                    >
                      <Search size={16} strokeWidth={1.8} />
                    </HouseButton>

                    <HouseButton
                      type="button"
                      className="sb-header-icon-btn"
                      onClick={handleToggle}
                      title={`Collapse sidebar — ${MOD_LABEL}+B`}
                      aria-label="Collapse sidebar"
                    >
                      <PanelLeft size={16} strokeWidth={1.8} />
                    </HouseButton>
                  </div>
                </div>

                {/* Inline Conversation Filter */}
                <AnimatePresence>
                  {showSearchInput && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                      className="sb-search-wrapper"
                    >
                      <div className="sb-search-bar">
                        <Search size={15} strokeWidth={1.8} className="sb-search-icon" />
                        <SmoothInput
                          autoFocus
                          value={filter}
                          onChange={(e) => setFilter(e.target.value)}
                          placeholder="Search chats…"
                          className="sb-search-input"
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.stopPropagation()
                              setFilter('')
                              setShowSearchInput(false)
                            }
                          }}
                        />
                        {filter && (
                          <HouseButton
                            type="button"
                            className="sb-clear-btn"
                            onClick={() => setFilter('')}
                            aria-label="Clear search"
                          >
                            <X size={13} strokeWidth={2} />
                          </HouseButton>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Prominent + New Chat Pill Button */}
              <HouseButton
                type="button"
                className={`sb-new-chat-pill${view === 'chat' && !activeId ? ' is-active' : ''}`}
                onClick={leave(() => {
                  setView('chat')
                  chat.startFresh?.()
                })}
                title={`New chat — ${MOD_LABEL}+Shift+O`}
                aria-label="New chat"
              >
                <div className="sb-new-chat-left">
                  <Plus size={16} strokeWidth={2} />
                  <span>New Chat</span>
                </div>
                <span className="sb-new-chat-shortcut">
                  {MOD_LABEL}+Shift+O
                </span>
              </HouseButton>

              {/* Scroll Area: Starred & Time-Grouped Recent Chats */}
              <div className="sb-scroll-body wb-list">
                {starred.length > 0 && (
                  <div className="sb-starred-group">
                    <div className="sb-section-label">Starred</div>
                    {starred.map((c) => (
                      renaming === c.id ? (
                        <div key={c.id} className="sb-rename-wrap">
                          <SmoothInput
                            autoFocus
                            defaultValue={c.title || ''}
                            className="sb-rename-input"
                            onBlur={(e) => renameConversation(c.id, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                renameConversation(c.id, e.target.value)
                              }
                              if (e.key === 'Escape') {
                                e.stopPropagation()
                                setRenaming(null)
                              }
                            }}
                          />
                        </div>
                      ) : (
                        <ConvItem
                          key={c.id}
                          conv={c}
                          active={c.id === activeId && view === 'chat'}
                          running={runningTurnSet.has(c.id)}
                          onOpen={leave(() => {
                            setView('chat')
                            chat.selectConversation?.(c.id)
                          })}
                          onRename={() => setRenaming(c.id)}
                          onDelete={() => deleteConversation(c.id)}
                          onTogglePin={togglePin}
                        />
                      )
                    ))}
                  </div>
                )}

                {recentBuckets.length === 0 ? (
                  <div className="sb-empty-chats">
                    {filter ? 'No matching chats' : 'No chats yet'}
                  </div>
                ) : (
                  recentBuckets.map((bucket) => (
                    <div key={bucket.label || 'all'} className="sb-bucket-group">
                      {bucket.label && <div className="sb-section-label">{bucket.label}</div>}
                      {bucket.items.map((c) => (
                        renaming === c.id ? (
                          <div key={c.id} className="sb-rename-wrap">
                            <SmoothInput
                              autoFocus
                              defaultValue={c.title || ''}
                              className="sb-rename-input"
                              onBlur={(e) => renameConversation(c.id, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  renameConversation(c.id, e.target.value)
                                }
                                if (e.key === 'Escape') {
                                  e.stopPropagation()
                                  setRenaming(null)
                                }
                              }}
                            />
                          </div>
                        ) : (
                          <ConvItem
                            key={c.id}
                            conv={c}
                            active={c.id === activeId && view === 'chat'}
                            running={runningTurnSet.has(c.id)}
                            onOpen={leave(() => {
                              setView('chat')
                              chat.selectConversation?.(c.id)
                            })}
                            onRename={() => setRenaming(c.id)}
                            onDelete={() => deleteConversation(c.id)}
                            onTogglePin={togglePin}
                          />
                        )
                      ))}
                    </div>
                  ))
                )}
              </div>

              {/* Bottom Actions: Functional User & Workspace Card */}
              <div className="sb-bottom-container">
                <span className="wb-foot-sub" style={{ position: 'absolute', opacity: 0, pointerEvents: 'none' }}>{status}</span>

                <UserMenu align="start" side="top" sideOffset={10}>
                  <HouseButton
                    type="button"
                    className="sb-user-card-bottom"
                    title={`Account settings for ${displayName}`}
                  >
                    <div className="sb-user-avatar-square">
                      {userInitials}
                    </div>
                    <div className="sb-user-info-bottom">
                      <span className="sb-user-name-bottom">{displayName}</span>
                      <span className="sb-user-subtext-bottom">{workspaceName}</span>
                    </div>
                  </HouseButton>
                </UserMenu>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      )}
    </aside>
  )
}
