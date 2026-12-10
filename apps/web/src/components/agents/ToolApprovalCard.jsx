import { Button as HouseButton } from '../ui/bento/index.jsx'
/**
 * ToolApprovalCard - Unified Amethyst Tool Approval Card
 * Shares exact surface, header, squircle icon pill, inset detail box,
 * and footer button language with ApprovalCard (questions/plan/review).
 */

import { useState, useMemo, useCallback } from 'react'
import { ShieldAlert, ChevronDown, Check, Copy, X } from 'lucide-react'
import { computeApprovalScope, formatToolArguments } from './toolApprovalUtils.js'
import { copyText } from '../../api.js'
import './tool-approval-card.css'

export { computeApprovalScope, formatToolArguments }

export default function ToolApprovalCard({
  item,
  onDecide,
  disabled = false,
  className = '',
}) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copiedCmd, setCopiedCmd] = useState(false)

  const toolName = item?.tool_name || item?.name || 'terminal.run'
  const risk = String(item?.risk || 'medium').toLowerCase()
  const args = item?.arguments || {}
  const details = useMemo(() => formatToolArguments(toolName, args), [toolName, args])

  const description = useMemo(() => {
    if (item?.reason && !/^\S+ is rated \w+ risk\.?$/.test(item.reason.trim())) {
      return item.reason
    }
    if (details.command) {
      return `The agent wants to execute a command in the current workspace.`
    }
    if (details.path) {
      return `The agent wants to modify a file on disk.`
    }
    return `The agent requested permission to run ${toolName}.`
  }, [item?.reason, details, toolName])

  const handleDecision = useCallback(async (allow, remember) => {
    if (disabled || busy || !onDecide) return
    setBusy(true)
    try {
      const scope = remember ? computeApprovalScope(toolName, args) : null
      await onDecide(item.id, { allow, remember, scope })
    } finally {
      setBusy(false)
    }
  }, [disabled, busy, onDecide, item?.id, toolName, args])

  const handleCopyDetail = async () => {
    const target = details.command || details.path || JSON.stringify(details.raw || {}, null, 2)
    if (!target) return
    const ok = await copyText(target)
    if (ok) {
      setCopiedCmd(true)
      setTimeout(() => setCopiedCmd(false), 1300)
    }
  }

  if (!item) return null

  const riskClass = risk === 'high' || risk === 'critical'
    ? 'is-high-risk'
    : risk === 'medium'
      ? 'is-medium-risk'
      : ''

  return (
    <div
      className={`tool-approval-card ${riskClass} ${className}`}
      role="region"
      aria-label="Tool approval request"
    >
      {/* Header — matches ApprovalCard header layout */}
      <div className="tool-approval-header">
        <div className="tool-approval-header-left">
          <div className="tool-approval-icon-badge" aria-hidden="true">
            <ShieldAlert className="size-3.5" />
          </div>
          <div className="tool-approval-title-box">
            <h4 className="tool-approval-title">Allow this tool to run?</h4>
            <span className="tool-approval-tool-name">{toolName}</span>
          </div>
        </div>

        <span className="tool-approval-status-badge" data-risk={risk}>
          <span className="tool-approval-status-dash" />
          {risk === 'high' || risk === 'critical' ? `${risk.toUpperCase()} RISK` : 'Approval required'}
        </span>
      </div>

      {/* Description */}
      <p className="tool-approval-description">{description}</p>

      {/* Collapsible Details */}
      {(details.command || details.directory || details.path) && (
        <>
          <div className="tool-approval-details-bar">
            <HouseButton
              type="button"
              className="tool-approval-details-toggle"
              onClick={() => setDetailsOpen((o) => !o)}
              aria-expanded={detailsOpen}
            >
              <span>{detailsOpen ? 'Hide details' : 'View details'}</span>
              <ChevronDown
                size={14}
                style={{
                  transform: detailsOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                  transition: 'transform 200ms cubic-bezier(0.23, 1, 0.32, 1)',
                }}
              />
            </HouseButton>

            {detailsOpen && (
              <HouseButton
                type="button"
                className="tool-approval-copy-btn"
                onClick={handleCopyDetail}
                title="Copy target"
              >
                {copiedCmd ? <Check size={12} /> : <Copy size={12} />}
                <span>{copiedCmd ? 'Copied' : 'Copy'}</span>
              </HouseButton>
            )}
          </div>

          <div
            className="grid transition-[grid-template-rows,opacity] duration-250"
            style={{
              gridTemplateRows: detailsOpen ? '1fr' : '0fr',
              opacity: detailsOpen ? 1 : 0,
              transitionTimingFunction: 'cubic-bezier(0.23, 1, 0.32, 1)',
            }}
          >
            <div className="overflow-hidden">
              <div className="tool-approval-details-box">
                {details.command && (
                  <div className="tool-approval-detail-row">
                    <span className="tool-approval-detail-label">Command</span>
                    <div className="tool-approval-command-pill">{details.command}</div>
                  </div>
                )}
                {details.directory && (
                  <div className="tool-approval-detail-row">
                    <span className="tool-approval-detail-label">Directory</span>
                    <span className="tool-approval-detail-value">{details.directory}</span>
                  </div>
                )}
                {details.path && (
                  <div className="tool-approval-detail-row">
                    <span className="tool-approval-detail-label">Path</span>
                    <span className="tool-approval-detail-value">{details.path}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Footer Actions — matches ApprovalCard footer & 10px squircle buttons */}
      <div className="tool-approval-actions">
        <span className="tool-approval-revocation-hint">
          Revocable in Settings
        </span>

        <div className="tool-approval-actions-group">
          <HouseButton
            type="button"
            disabled={disabled || busy}
            onClick={() => handleDecision(false, false)}
            className="tool-approval-btn-ghost"
          >
            <X className="size-3.5" />
            Deny
          </HouseButton>

          <HouseButton
            type="button"
            disabled={disabled || busy}
            onClick={() => handleDecision(true, true)}
            className="tool-approval-btn-secondary"
          >
            Always allow
          </HouseButton>

          <HouseButton
            type="button"
            disabled={disabled || busy}
            onClick={() => handleDecision(true, false)}
            className="tool-approval-btn-primary"
          >
            <Check className="size-3.5" />
            Allow once
          </HouseButton>
        </div>
      </div>
    </div>
  )
}
