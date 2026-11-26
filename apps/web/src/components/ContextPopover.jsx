import { Button as HouseButton } from './ui/bento/index.jsx'
import { useRef, useState } from 'react'
import { motion } from 'framer-motion'
import Icon from './Icon.jsx'
import { useDismiss } from '../hooks/useDismiss.js'
import { REDUCED_MOTION } from '../motion.js'

function fmtTokens(n) {
  if (!n || Number.isNaN(n)) return '0'
  if (n >= 1000000) {
    const val = (n / 1000000).toFixed(1).replace(/\.0$/, '')
    return `${val}M`
  }
  if (n >= 10000) return `${Math.round(n / 1000)}K`
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`
  return `${n}`
}

export default function ContextPopover({
  pct = 0,
  displayPct = null,
  usedTokens = 0,
  maxTokens = 128000,
  compactionTokens = 95000,
  onClose,
  onCompact,
  placement = 'up',
  ignore = '.composer-strip-context-btn, .composer-footer-context, [data-context-trigger]',
}) {
  const ref = useRef(null)
  useDismiss(ref, true, { onAway: onClose, onEscape: onClose, ignore })

  const [compacting, setCompacting] = useState(false)
  const [compactStatus, setCompactStatus] = useState('')
  const [compactError, setCompactError] = useState('')

  const handleCompact = async () => {
    if (compacting || !onCompact) return
    setCompacting(true)
    setCompactError('')
    try {
      const res = await onCompact()
      if (res?.compacted === false) {
        setCompactStatus('Already compact')
      } else if (res?.saved_tokens > 0) {
        setCompactStatus(`Saved ${fmtTokens(res.saved_tokens)} tokens`)
      } else {
        setCompactStatus('Compacted!')
      }
      setTimeout(() => {
        onClose?.()
      }, 900)
    } catch (err) {
      setCompactError(err?.message || 'Compaction failed')
      setCompacting(false)
    }
  }

  const compactPointPct = Math.min(
    95,
    Math.max(50, Math.round((compactionTokens / Math.max(1, maxTokens)) * 100))
  )

  const formattedPct = displayPct || (usedTokens > 0 && pct === 0 ? '<1%' : `${pct}%`)
  const fillWidth = usedTokens > 0
    ? Math.max(2, Math.min(100, (usedTokens / Math.max(1, maxTokens)) * 100))
    : 0

  return (
    <motion.div
      ref={ref}
      className={`context-popover context-popover--${placement}`}
      initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: placement === 'up' ? 6 : -6, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: placement === 'up' ? 4 : -4, scale: 0.96 }}
      transition={{ duration: REDUCED_MOTION ? 0.01 : 0.16, ease: [0.16, 1, 0.3, 1] }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="context-popover-head">
        <span className="context-popover-title">Conversation context</span>
        <HouseButton
          type="button"
          className="context-popover-close"
          onClick={onClose}
          aria-label="Close"
        >
          <Icon name="x" size={13} />
        </HouseButton>
      </div>

      <div className="context-popover-stat-row">
        <span className="context-popover-pct">{formattedPct}</span>
        <span className="context-popover-ratio">
          <strong>{fmtTokens(usedTokens)}</strong> / {fmtTokens(maxTokens)} tokens
        </span>
      </div>

      <div className="context-popover-progress-wrap">
        <div className="context-popover-track">
          <div
            className="context-popover-fill"
            style={{ width: `${fillWidth}%` }}
          />
          <div
            className="context-popover-marker"
            style={{ left: `${compactPointPct}%` }}
            title={`Compaction point: ${fmtTokens(compactionTokens)} tokens`}
          />
        </div>
        <div className="context-popover-marker-label">
          <span>Approx. compaction point</span>
          <span className="context-popover-marker-val">{fmtTokens(compactionTokens)}</span>
        </div>
      </div>

      <div className="context-popover-notes">
        <p className="context-popover-desc">
          Older turns and large tool outputs are summarized to free room.
        </p>
        <div className="context-popover-detail-row">
          <span>Estimated prompt</span>
          <span>{fmtTokens(usedTokens)}</span>
        </div>
        {compactError ? (
          <div className="context-popover-detail-hint" style={{ color: 'var(--stop, #ef4444)' }}>
            {compactError}
          </div>
        ) : (
          <div className="context-popover-detail-hint">
            Measured from current transcript.
          </div>
        )}
      </div>

      <div className="context-popover-actions">
        <HouseButton
          type="button"
          className={`context-popover-btn${compactStatus ? ' is-done' : ''}`}
          onClick={handleCompact}
          disabled={compacting || !onCompact || usedTokens === 0}
        >
          {compacting
            ? 'Compacting context…'
            : compactStatus || 'Compact now'}
        </HouseButton>
      </div>
    </motion.div>
  )
}
