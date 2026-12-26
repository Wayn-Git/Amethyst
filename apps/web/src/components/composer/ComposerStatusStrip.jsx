import { Button as HouseButton, Input as HouseInput } from '../ui/bento/index.jsx'
import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import Icon from '../Icon.jsx'
import ContextPopover from '../ContextPopover.jsx'
import { api } from '../../api.js'
import { useDismiss } from '../../hooks/useDismiss.js'
import { REDUCED_MOTION } from '../../motion.js'

export default function ComposerStatusStrip({
  workspace,
  onWorkspace,
  contextStats,
  contextOpen,
  onToggleContext,
  onCloseContext,
  onCompact,
}) {
  const [gitInfo, setGitInfo] = useState(null)
  const [worktrees, setWorktrees] = useState([])
  const [branchOpen, setBranchOpen] = useState(false)
  const [wsDraft, setWsDraft] = useState(workspace || '')
  const branchRef = useRef(null)

  useDismiss(branchRef, branchOpen, {
    onAway: () => setBranchOpen(false),
    onEscape: () => setBranchOpen(false),
    ignore: '[data-branch-trigger]',
  })

  useEffect(() => {
    let live = true
    const loadGit = () => {
      api.gitStatus(workspace || '')
        .then((res) => { if (live && res) setGitInfo(res) })
        .catch(() => {})
    }
    loadGit()
    const timer = setInterval(loadGit, 25000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [workspace])

  useEffect(() => {
    if (!branchOpen) return
    api.worktrees()
      .then((res) => setWorktrees(res?.worktrees || []))
      .catch(() => setWorktrees([]))
    api.gitStatus(workspace || '')
      .then((res) => { if (res) setGitInfo(res) })
      .catch(() => {})
  }, [branchOpen, workspace])

  const branchLabel = gitInfo?.branch || (gitInfo?.is_git === false ? 'Local' : 'Main')
  const projectLabel =
    gitInfo?.repo_name ||
    (workspace ? workspace.replace(/\/+$/, '').split('/').pop() : 'Amethyst') ||
    'Amethyst'

  const pct = contextStats?.pct ?? 0
  const usedTokens = contextStats?.usedTokens ?? 0
  const displayPct = contextStats?.displayPct ?? `${pct}%`
  const dashVal = Math.max(pct > 0 ? pct : (usedTokens > 0 ? 3 : 0), 0)
  const ringClass = pct >= 80 ? ' is-high' : pct >= 55 ? ' is-warn' : ''

  const applyWorkspace = (nextPath) => {
    const clean = (nextPath || '').trim()
    onWorkspace?.(clean)
    setBranchOpen(false)
  }

  return (
    <div className="composer-status-strip-wrap">
      <div className="composer-status-strip">
        <div className="composer-status-strip-left">
          <div className="composer-strip-item-wrap">
            <HouseButton
              type="button"
              data-branch-trigger="true"
              className={`composer-strip-chip${branchOpen ? ' is-active' : ''}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                setWsDraft(workspace || '')
                setBranchOpen((o) => !o)
                if (contextOpen) onCloseContext?.()
              }}
              title={
                gitInfo?.is_git
                  ? `Branch: ${branchLabel}${gitInfo.changed_files ? ` (${gitInfo.changed_files} changed)` : ' (clean)'}`
                  : 'Workspace & Git branch'
              }
            >
              <Icon name="branch" size={13} />
              <span>{branchLabel}</span>
              {gitInfo?.changed_files > 0 && (
                <span className="composer-strip-dirty-dot" aria-label={`${gitInfo.changed_files} uncommitted changes`} />
              )}
            </HouseButton>

            <AnimatePresence>
              {branchOpen && (
                <motion.div
                  ref={branchRef}
                  className="branch-popover"
                  initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.96 }}
                  transition={{ duration: REDUCED_MOTION ? 0.01 : 0.16, ease: [0.16, 1, 0.3, 1] }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <div className="branch-popover-head">
                    <span>Workspace &amp; Git</span>
                    {gitInfo?.is_git && (
                      <span className="branch-popover-meta">
                        {gitInfo.changed_files > 0 ? `${gitInfo.changed_files} changed` : 'clean'}
                      </span>
                    )}
                  </div>

                  <form
                    className="branch-popover-path-form"
                    onSubmit={(e) => {
                      e.preventDefault()
                      applyWorkspace(wsDraft)
                    }}
                  >
                    <HouseInput
                      type="text"
                      className="branch-popover-input"
                      value={wsDraft}
                      onChange={(e) => setWsDraft(e.target.value)}
                      placeholder="~/Documents/amethyst"
                      aria-label="Workspace directory"
                    />
                    <HouseButton type="submit" className="branch-popover-apply">
                      Set
                    </HouseButton>
                  </form>

                  {worktrees.length > 0 && (
                    <div className="branch-popover-list">
                      {worktrees.map((wt) => {
                        const wtName = wt.branch || (wt.path ? wt.path.split('/').pop() : 'worktree')
                        const isActive = gitInfo?.path && wt.path === gitInfo.path
                        return (
                          <HouseButton
                            key={wt.path}
                            type="button"
                            className={`branch-popover-item${isActive ? ' is-active' : ''}`}
                            onClick={() => applyWorkspace(wt.path)}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                              <Icon name="branch" size={12} />
                              <span style={{ fontWeight: 550 }}>{wtName}</span>
                            </span>
                            <span className="branch-popover-meta">{wt.path}</span>
                          </HouseButton>
                        )
                      })}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <HouseButton
            type="button"
            data-branch-trigger="true"
            className="composer-strip-chip"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => {
              setWsDraft(workspace || '')
              setBranchOpen((o) => !o)
              if (contextOpen) onCloseContext?.()
            }}
            title={`Workspace: ${gitInfo?.path || workspace || 'Default'}`}
          >
            <Icon name="folder" size={13} />
            <span>{projectLabel}</span>
          </HouseButton>
        </div>

        <div className="composer-status-strip-right">
          <div className="composer-strip-item-wrap">
            <HouseButton
              type="button"
              data-context-trigger="true"
              className={`composer-strip-context-btn${ringClass}${contextOpen ? ' is-active' : ''}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                setBranchOpen(false)
                onToggleContext?.()
              }}
              title={`Context window: ${displayPct} (${usedTokens.toLocaleString()} / ${(contextStats?.maxTokens || 0).toLocaleString()} tokens)`}
            >
              <svg className="composer-ring-svg" width="14" height="14" viewBox="0 0 36 36" aria-hidden="true">
                <path
                  className="composer-ring-track"
                  d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                  fill="none"
                  strokeWidth="4.5"
                />
                <path
                  className="composer-ring-fill"
                  d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                  fill="none"
                  strokeWidth="4.5"
                  strokeDasharray={`${dashVal}, 100`}
                  strokeLinecap="round"
                />
              </svg>
              <span>{displayPct}</span>
            </HouseButton>

            <AnimatePresence>
              {contextOpen && (
                <ContextPopover
                  pct={contextStats.pct}
                  displayPct={contextStats.displayPct}
                  usedTokens={contextStats.usedTokens}
                  maxTokens={contextStats.maxTokens}
                  compactionTokens={contextStats.compactionTokens}
                  onCompact={onCompact}
                  onClose={onCloseContext}
                  placement="up"
                />
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  )
}
