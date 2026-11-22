import { useState, useMemo, useCallback } from 'react'
import { copyText } from '../../../api.js'
import { INK, MUTED, BLUE, BLUE_SOFT, CARD, LINE } from './tokens.js'
import { parseStructuredSummary, formatItemForClipboard } from './generativeSummary.js'

export { parseStructuredSummary, formatItemForClipboard }

export default function GenerativeSummaryCard({
  item,
  isEnriching = false,
  onReEnrich = null,
  showToast = null,
}) {
  const [summaryExpanded, setSummaryExpanded] = useState(false)
  const [copiedAll, setCopiedAll] = useState(false)
  const [copiedItemIdx, setCopiedItemIdx] = useState(null)

  const structured = useMemo(() => {
    return parseStructuredSummary(item)
  }, [item])

  const { summary, items, keyPoints, layoutType } = structured

  // One-tap copy all markdown
  const handleCopyAll = useCallback(async (e) => {
    e?.stopPropagation()
    const text = formatItemForClipboard(item, structured)
    const ok = await copyText(text)
    if (ok) {
      setCopiedAll(true)
      showToast?.('Copied summary to clipboard')
      setTimeout(() => setCopiedAll(false), 2200)
    } else {
      showToast?.('Could not copy to clipboard', 'error')
    }
  }, [item, structured, showToast])

  // Copy single principle or item
  const handleCopySingleItem = useCallback(async (entry, idx, e) => {
    e?.stopPropagation()
    const text = `**${entry.label}:** ${entry.detail}${entry.badge ? ` (${entry.badge})` : ''}`
    const ok = await copyText(text)
    if (ok) {
      setCopiedItemIdx(idx)
      setTimeout(() => setCopiedItemIdx(null), 1800)
    }
  }, [])

  const paragraphs = useMemo(() => {
    if (!summary) return []
    return summary.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  }, [summary])

  const categoryLabel = useMemo(() => {
    if (layoutType === 'principles') return 'Laws & Principles'
    if (layoutType === 'steps') return 'Workflow & Steps'
    if (layoutType === 'resources') return 'Referenced Tools'
    return 'Executive Summary'
  }, [layoutType])

  if (!summary && items.length === 0 && keyPoints.length === 0 && !isEnriching) {
    return null
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
      {/* CARD 1: OVERVIEW & SYNTHESIS */}
      <div
        className="libi-card"
        style={{
          padding: '16px 18px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          boxSizing: 'border-box',
          minWidth: 0,
          background: CARD,
          borderRadius: 20,
          border: `1px solid ${LINE}`,
          boxShadow: '0 4px 18px -2px rgba(0, 0, 0, 0.04)',
        }}
      >
        {/* Header: AI Badge + Category + One-Tap Copy Button */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <div
              style={{
                width: 24,
                height: 24,
                borderRadius: 12,
                background: BLUE_SOFT,
                color: BLUE,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={isEnriching ? 'libi-spin' : ''}>
                <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
              </svg>
            </div>
            <span style={{ fontSize: 13, fontWeight: 700, letterSpacing: '0.01em', color: BLUE, textTransform: 'uppercase' }}>
              {isEnriching ? 'Synthesizing with AI…' : categoryLabel}
            </span>
          </div>

          {/* Action Row: Re-enrich (if enriching) or One-Tap Copy */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {!isEnriching && (
              <button
                type="button"
                onClick={handleCopyAll}
                aria-label="Copy summary to clipboard"
                style={{
                  height: 32,
                  padding: '0 11px',
                  borderRadius: 16,
                  border: `1px solid ${copiedAll ? '#34C759' : '#D1D5DB'}`,
                  background: copiedAll ? '#E8F8EE' : '#F9FAFB',
                  color: copiedAll ? '#15803D' : INK,
                  fontSize: 12,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  cursor: 'pointer',
                  transition: 'all 0.18s ease',
                }}
              >
                {copiedAll ? (
                  <>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    <span>Copied ✓</span>
                  </>
                ) : (
                  <>
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                    </svg>
                    <span>Copy</span>
                  </>
                )}
              </button>
            )}

            {onReEnrich && (
              <button
                type="button"
                onClick={onReEnrich}
                disabled={isEnriching}
                aria-label="Re-enrich item"
                style={{
                  height: 32,
                  width: 32,
                  borderRadius: 16,
                  border: 0,
                  background: isEnriching ? '#D3E3FD' : '#F3F4F6',
                  color: BLUE,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: isEnriching ? 'default' : 'pointer',
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={isEnriching ? 'libi-spin' : ''}>
                  <path d="M20 12a8 8 0 11-2.6-5.9M20 4v5h-5" />
                </svg>
              </button>
            )}
          </div>
        </div>

        {/* Shimmer loading indicator during active summarization */}
        {isEnriching ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '4px 0 6px' }}>
            <div className="libi-shimmer" style={{ height: 16, width: '92%', borderRadius: 8 }} />
            <div className="libi-shimmer" style={{ height: 16, width: '100%', borderRadius: 8 }} />
            <div className="libi-shimmer" style={{ height: 16, width: '74%', borderRadius: 8 }} />
          </div>
        ) : (
          <>
            {/* Narrative text (expanded or clamped) */}
            {summaryExpanded ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {paragraphs.map((p, i) => (
                  <p key={i} style={{ margin: 0, fontSize: 16, lineHeight: '25px', color: '#1F2937', wordBreak: 'break-word' }}>
                    {p}
                  </p>
                ))}
              </div>
            ) : (
              <p
                style={{
                  margin: 0,
                  fontSize: 16,
                  lineHeight: '25px',
                  color: '#1F2937',
                  display: '-webkit-box',
                  WebkitLineClamp: 3,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  wordBreak: 'break-word',
                }}
              >
                {paragraphs.join(' ')}
              </p>
            )}

            {(summary.length > 120 || paragraphs.length > 1) && (
              <button
                type="button"
                onClick={() => setSummaryExpanded((prev) => !prev)}
                style={{
                  alignSelf: 'flex-start',
                  marginTop: 2,
                  padding: '4px 0',
                  border: 0,
                  background: 'transparent',
                  color: BLUE,
                  fontSize: 14,
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  cursor: 'pointer',
                }}
              >
                {summaryExpanded ? 'Show less' : 'Show more'}
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d={summaryExpanded ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
                </svg>
              </button>
            )}
          </>
        )}
      </div>

      {/* CARD 2: GENERATIVE STRUCTURED ITEMS (Principles, Laws, Steps, Resources) */}
      {items.length > 0 && !isEnriching && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px' }}>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, letterSpacing: '-0.01em', color: INK }}>
              {layoutType === 'principles' ? 'Laws & Principles' : layoutType === 'steps' ? 'Steps & Actions' : 'Key Concepts'}
            </h3>
            <span style={{ fontSize: 12, fontWeight: 700, color: MUTED, background: '#ECECF0', padding: '2px 9px', borderRadius: 10 }}>
              {items.length} {items.length === 1 ? 'item' : 'items'}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {items.map((entry, idx) => {
              const isCopied = copiedItemIdx === idx
              const numStr = String(idx + 1).padStart(2, '0')

              return (
                <div
                  key={idx}
                  style={{
                    background: CARD,
                    borderRadius: 16,
                    border: `1px solid ${LINE}`,
                    padding: '14px 16px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    boxShadow: '0 2px 10px rgba(0, 0, 0, 0.03)',
                  }}
                >
                  {/* Top Bar: Number Pill + Label + Badge + Copy single */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 800,
                          color: BLUE,
                          background: BLUE_SOFT,
                          padding: '2px 7px',
                          borderRadius: 6,
                          flexShrink: 0,
                        }}
                      >
                        {numStr}
                      </span>
                      <strong
                        style={{
                          fontSize: 15,
                          fontWeight: 700,
                          color: INK,
                          wordBreak: 'break-word',
                        }}
                      >
                        {entry.label}
                      </strong>
                      {entry.badge && (
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            color: '#4B5563',
                            background: '#F3F4F6',
                            padding: '2px 8px',
                            borderRadius: 6,
                            flexShrink: 0,
                          }}
                        >
                          {entry.badge}
                        </span>
                      )}
                    </div>

                    {/* Single Item Copy Button */}
                    <button
                      type="button"
                      onClick={(e) => handleCopySingleItem(entry, idx, e)}
                      aria-label={`Copy ${entry.label}`}
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 14,
                        border: 0,
                        background: isCopied ? '#E8F8EE' : '#F9FAFB',
                        color: isCopied ? '#15803D' : '#9CA3AF',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    >
                      {isCopied ? (
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      ) : (
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                      )}
                    </button>
                  </div>

                  {/* Detail description */}
                  {entry.detail && (
                    <p style={{ margin: 0, fontSize: 14, lineHeight: '21px', color: '#4B5563', wordBreak: 'break-word' }}>
                      {entry.detail}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* CARD 3: KEY TAKEAWAYS (Bullet points) */}
      {keyPoints.length > 0 && !isEnriching && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px' }}>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, letterSpacing: '-0.01em', color: INK }}>
              Key takeaways
            </h3>
          </div>

          <div
            className="libi-card"
            style={{
              padding: '6px 16px',
              display: 'flex',
              flexDirection: 'column',
              boxSizing: 'border-box',
              minWidth: 0,
              background: CARD,
              borderRadius: 20,
              border: `1px solid ${LINE}`,
              boxShadow: '0 4px 18px -2px rgba(0, 0, 0, 0.04)',
            }}
          >
            {keyPoints.map((pt, i) => {
              const isLast = i === keyPoints.length - 1
              return (
                <div
                  key={i}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 12,
                    padding: '12px 0',
                    borderBottom: isLast ? 'none' : `1px solid ${LINE}`,
                  }}
                >
                  <div
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 10,
                      background: BLUE_SOFT,
                      color: BLUE,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      marginTop: 2,
                    }}
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  </div>
                  <p style={{ margin: 0, fontSize: 15, lineHeight: '23px', color: '#1F2937', wordBreak: 'break-word', flex: 1 }}>
                    {pt}
                  </p>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
