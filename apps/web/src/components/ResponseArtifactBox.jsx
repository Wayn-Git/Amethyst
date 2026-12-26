import { Button as HouseButton } from './ui/bento/index.jsx'
import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { ThumbsUp, ThumbsDown } from 'lucide-react'
import Icon from './Icon.jsx'
import PinToHome from '../dashboard/PinToHome.jsx'
import Markdown from './markdown/Markdown.jsx'
import ResponseEditor from './ResponseEditor.jsx'
import SelectionActionMenu, { cleanAiTransformOutput } from './SelectionActionMenu.jsx'
import { extractSourcesFromMessage } from './SourcesSidePanel.jsx'
import { replaceSelectedInMarkdown } from './markdown/parse.js'
import { api, copyText } from '../api.js'
import WidgetRenderer from './widgets/WidgetRenderer.jsx'
import StreamingResponse from './agents/streaming-response.tsx'

function extractFollowUps(item, text) {
  if (Array.isArray(item?.followUps) && item.followUps.length > 0) return item.followUps
  if (Array.isArray(item?.suggestions) && item.suggestions.length > 0) return item.suggestions

  if (typeof text !== 'string') return []
  const followUpMatch = text.match(/(?:(?:###\s*|(?:\*\*))?(?:Follow-up[s]?|Suggested questions|Next steps)(?:\*\*)?:?\s*\n)([\s\S]+?)$/i)
  if (followUpMatch) {
    const lines = followUpMatch[1]
      .split('\n')
      .map((l) => l.replace(/^[-*•\d.]+\s*/, '').trim())
      .filter((l) => l.length > 5 && l.length < 120 && (l.endsWith('?') || !l.includes('.')))
    if (lines.length > 0) return lines.slice(0, 3)
  }
  return []
}

export default function ResponseArtifactBox({
  text,
  widget,
  blocks,
  item,
  minimalToolbar = false,
  hideToolbar = false,
  conversationId,
  isEditing,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onOpenFullScreen,
  onRegenerate,
  onPin,
  onExportDocx,
  onViewSources,
  onBranchInNewChat,
  onFollowUp,
  onRefer,
  onAskQuote,
}) {
  const [versionMenuOpen, setVersionMenuOpen] = useState(false)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [vote, setVote] = useState(null)
  const [artifact, setArtifact] = useState(null)
  const [copied, setCopied] = useState(false)
  const [justUpdated, setJustUpdated] = useState(false)
  const [copiedSourceUrl, setCopiedSourceUrl] = useState(null)
  const [speaking, setSpeaking] = useState(false)

  const docRef = useRef(null)
  const versionRef = useRef(null)
  const exportRef = useRef(null)
  const moreRef = useRef(null)

  const sources = useMemo(() => extractSourcesFromMessage(item), [item])
  const followUps = useMemo(() => extractFollowUps(item, text), [item, text])

  // Load artifact metadata and version history
  useEffect(() => {
    if (!conversationId || !item.rowId) return
    let active = true
    api.messageArtifact(conversationId, item.rowId)
      .then((data) => {
        if (active && data && data.id) setArtifact(data)
      })
      .catch(() => {})
    return () => { active = false }
  }, [conversationId, item.rowId])

  // Click away for dropdowns
  useEffect(() => {
    const handleDown = (e) => {
      if (versionRef.current && !versionRef.current.contains(e.target)) {
        setVersionMenuOpen(false)
      }
      if (exportRef.current && !exportRef.current.contains(e.target)) {
        setExportMenuOpen(false)
      }
      if (moreRef.current && !moreRef.current.contains(e.target)) {
        setMoreMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleDown)
    return () => document.removeEventListener('mousedown', handleDown)
  }, [])

  const handleCopyDocument = async () => {
    let copyContent = text || ''
    if (!copyContent && blocks?.length) {
      copyContent = blocks
        .map((b) => (b.type === 'widget' ? (b.widget?.data?.title || '') : b.content || ''))
        .filter(Boolean)
        .join('\n\n')
    }
    if (!copyContent && widget?.data?.title) {
      copyContent = widget.data.title
    }
    const ok = await copyText(copyContent)
    setCopied(ok)
    setTimeout(() => setCopied(false), 1500)
  }

// Helper to toggle markdown formatting (bold, italic, code, strike) without stacking asterisks
function toggleMarkdownFormat(fullMarkdown, selectedText, formatType) {
  if (!fullMarkdown || !selectedText) return fullMarkdown

  const clean = selectedText.replace(/^[*_`~]+|[*_`~]+$/g, '').trim()
  if (!clean) return fullMarkdown

  const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const escaped = escapeRegExp(clean)

  if (formatType === 'bold') {
    const anyBoldPattern = new RegExp(`(\\*{2,}|_{2,})\\s*${escaped}\\s*(\\*{2,}|_{2,})`)
    if (anyBoldPattern.test(fullMarkdown)) {
      return fullMarkdown.replace(anyBoldPattern, clean)
    }
    return replaceSelectedInMarkdown(fullMarkdown, selectedText, `**${clean}**`)
  }

  if (formatType === 'italic') {
    const italicPattern = new RegExp(`(?<!\\*)\\*(?!\\*)\\s*${escaped}\\s*(?<!\\*)\\*(?!\\*)|(?<!_)\\b_(?!_)\\s*${escaped}\\s*(?<!_)\\b_(?!_)`)
    if (italicPattern.test(fullMarkdown)) {
      return fullMarkdown.replace(italicPattern, clean)
    }
    return replaceSelectedInMarkdown(fullMarkdown, selectedText, `*${clean}*`)
  }

  if (formatType === 'code') {
    const codePattern = new RegExp(`\`+\\s*${escaped}\\s*\`+`)
    if (codePattern.test(fullMarkdown)) {
      return fullMarkdown.replace(codePattern, clean)
    }
    return replaceSelectedInMarkdown(fullMarkdown, selectedText, `\`${clean}\``)
  }

  if (formatType === 'strike') {
    const strikePattern = new RegExp(`~{2,}\\s*${escaped}\\s*~{2,}`)
    if (strikePattern.test(fullMarkdown)) {
      return fullMarkdown.replace(strikePattern, clean)
    }
    return replaceSelectedInMarkdown(fullMarkdown, selectedText, `~~${clean}~~`)
  }

  return fullMarkdown
}

  // Handle AI Transformation requested from floating selection menu
  const handleApplyAiChanges = useCallback(async (selectedText, promptOrResult, isAlreadyTransformed = false) => {
    if (!selectedText || !promptOrResult) return
    try {
      let transformed = ''
      if (isAlreadyTransformed) {
        transformed = cleanAiTransformOutput(promptOrResult, selectedText)
      } else {
        const res = await api.aiTransform({
          text: selectedText,
          instruction: promptOrResult,
          action: 'improve',
        })
        transformed = cleanAiTransformOutput(res.result || res.transformed, selectedText)
      }
      if (transformed && transformed !== selectedText) {
        const updatedFullText = replaceSelectedInMarkdown(text, selectedText, transformed)
        if (updatedFullText !== text && onSaveEdit) {
          setJustUpdated(true)
          setTimeout(() => setJustUpdated(false), 1200)
          await onSaveEdit(item, updatedFullText)
        }
        if (conversationId && item.rowId) {
          const fresh = await api.messageArtifact(conversationId, item.rowId)
          if (fresh) setArtifact(fresh)
        }
      }
    } catch (err) {
      console.error('Failed to apply inline AI changes:', err)
    }
  }, [text, item, onSaveEdit, conversationId])

  // Handle format actions (Bold, Italic, Code, Links, Block formatting) from selection menu
  const handleFormat = useCallback(async (type, selectedText) => {
    if (!selectedText) return
    let updated = text

    if (['bold', 'italic', 'code', 'strike'].includes(type)) {
      updated = toggleMarkdownFormat(text, selectedText, type)
    } else if (type === 'link') {
      const url = window.prompt('Enter link destination URL:', 'https://')
      if (!url) return
      updated = replaceSelectedInMarkdown(text, selectedText, `[${selectedText}](${url})`)
    } else if (type === 'h1') {
      updated = replaceSelectedInMarkdown(text, selectedText, `\n# ${selectedText.replace(/^#+\s*/, '')}\n`)
    } else if (type === 'h2') {
      updated = replaceSelectedInMarkdown(text, selectedText, `\n## ${selectedText.replace(/^#+\s*/, '')}\n`)
    } else if (type === 'h3') {
      updated = replaceSelectedInMarkdown(text, selectedText, `\n### ${selectedText.replace(/^#+\s*/, '')}\n`)
    } else if (type === 'ol') {
      updated = replaceSelectedInMarkdown(text, selectedText, `\n1. ${selectedText}\n`)
    } else if (type === 'ul') {
      updated = replaceSelectedInMarkdown(text, selectedText, `\n- ${selectedText}\n`)
    } else if (type === 'check') {
      updated = replaceSelectedInMarkdown(text, selectedText, `\n- [ ] ${selectedText}\n`)
    } else if (type === 'p') {
      const cleanP = selectedText.replace(/^(\#{1,6}\s+|-\s+\[[\sx]\]\s+|-\s+|\d+\.\s+)/i, '')
      updated = replaceSelectedInMarkdown(text, selectedText, cleanP)
    }

    if (updated !== text && onSaveEdit) {
      setJustUpdated(true)
      setTimeout(() => setJustUpdated(false), 1200)
      await onSaveEdit(item, updated)
    }
  }, [text, item, onSaveEdit])

  const handleRevertVersion = async (verNum) => {
    if (!conversationId || !item.rowId) return
    setVersionMenuOpen(false)
    try {
      const rev = await api.revertMessageArtifact(conversationId, item.rowId, verNum)
      if (rev && rev.current_content) {
        setArtifact(rev)
        if (onSaveEdit) {
          setJustUpdated(true)
          setTimeout(() => setJustUpdated(false), 1200)
          await onSaveEdit(item, rev.current_content)
        }
      }
    } catch (err) {
      console.error('Revert failed:', err)
    }
  }

  const handleExport = (format) => {
    setExportMenuOpen(false)
    const baseName = `amethyst-response-${item.rowId || 'doc'}`
    if (format === 'docx' && onExportDocx) {
      onExportDocx(text, baseName)
    } else if (format === 'md') {
      const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${baseName}.md`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } else if (format === 'txt') {
      const plain = text.replace(/#+\s+/g, '').replace(/(\*\*|\*|`)/g, '')
      const blob = new Blob([plain], { type: 'text/plain;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${baseName}.txt`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } else if (format === 'html') {
      const htmlDoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${baseName}</title><style>body{font-family:system-ui,-apple-system,sans-serif;line-height:1.6;max-width:800px;margin:40px auto;padding:0 24px;color:#18181b;background:#fafafa;}pre{background:#f4f4f5;padding:12px;border-radius:6px;overflow-x:auto;}table{border-collapse:collapse;width:100%;}th,td{border:1px solid #e4e4e7;padding:8px 12px;text-align:left;}</style></head><body><pre style="white-space:pre-wrap;font-family:inherit;">${text}</pre></body></html>`
      const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${baseName}.html`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
  }

  const handleReadAloud = () => {
    if (!('speechSynthesis' in window)) return
    if (speaking) {
      window.speechSynthesis.cancel()
      setSpeaking(false)
      setMoreMenuOpen(false)
      return
    }
    window.speechSynthesis.cancel()
    const cleanText = text.replace(/[`#*_\[\]]/g, '')
    const utterance = new SpeechSynthesisUtterance(cleanText.slice(0, 4000))
    utterance.onend = () => setSpeaking(false)
    utterance.onerror = () => setSpeaking(false)
    window.speechSynthesis.speak(utterance)
    setSpeaking(true)
    setMoreMenuOpen(false)
  }

  const getFormattedTime = () => {
    const d = item.created_at || item.timestamp ? new Date(item.created_at || item.timestamp) : new Date()
    const timeStr = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    const isToday = new Date().toDateString() === d.toDateString()
    return isToday ? `Today, ${timeStr}` : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${timeStr}`
  }

  const hasSources = sources.length > 0

  // If in edit mode, render the response editor
  if (isEditing) {
    return (
      <div className="chat-assistant-response is-editing-box">
        <ResponseEditor
          initialText={text}
          conversationId={conversationId}
          messageId={item.rowId}
          isFullScreen={false}
          onSave={(newText) => onSaveEdit?.(item, newText)}
          onCancel={onCancelEdit}
        />
      </div>
    )
  }

  const versions = artifact?.versions || []
  const currentVer = artifact?.version || 1
  const canUndo = versions.length > 1 && currentVer > 1
  const canRedo = versions.some((v) => v.version > currentVer)

  return (
    <div className="chat-assistant-response">
      {/* Floating selection capsule for AI transformations & formatting */}
      <SelectionActionMenu
        containerRef={docRef}
        onFormat={handleFormat}
        onApplyChanges={handleApplyAiChanges}
        allowFormatting={true}
        onRefer={onRefer}
        onAskQuote={onAskQuote}
      />

      {/* Modern Prose Body */}
      <div
        className={`chat-assistant-prose${justUpdated ? ' is-ai-updated' : ''}`}
        ref={docRef}
      >
        {item?.live ? (
          <StreamingResponse
            text={text}
            live={true}
            sources={sources}
            followUps={followUps}
            onFollowUp={onFollowUp}
            showActions={false}
          >
            {text ? <Markdown text={text} sources={sources} streaming={true} /> : null}
          </StreamingResponse>
        ) : blocks && blocks.length > 0 ? (
          blocks.map((block, idx) =>
            block.type === 'widget' ? (
              <div key={idx} className="chat-assistant-widget-wrap">
                <WidgetRenderer widget={block.widget} />
              </div>
            ) : (
              <Markdown key={idx} text={block.content} sources={sources} />
            )
          )
        ) : (
          <StreamingResponse
            text={text}
            live={false}
            sources={sources}
            followUps={followUps}
            onFollowUp={onFollowUp}
            showActions={false}
          >
            {widget && (
              <div className="chat-assistant-widget-wrap">
                <WidgetRenderer widget={widget} />
              </div>
            )}
            {text ? <Markdown text={text} sources={sources} /> : null}
          </StreamingResponse>
        )}
      </div>

      {/* Action Toolbar */}
      {!hideToolbar && (
        minimalToolbar ? (
        <div className="chat-assistant-toolbar chat-assistant-toolbar--minimal" role="toolbar" aria-label="Step actions">
          <HouseButton
            type="button"
            className="resp-action-btn resp-action-btn--subtle"
            title={copied ? 'Copied!' : 'Copy'}
            aria-label="Copy step text"
            onClick={handleCopyDocument}
          >
            <Icon name={copied ? 'check' : 'copy'} size={14} />
          </HouseButton>
        </div>
      ) : (
        <div className="chat-assistant-toolbar" role="toolbar" aria-label="Response message actions">
          {/* Copy */}
          <HouseButton
            type="button"
            className="resp-action-btn"
            title={copied ? 'Copied!' : 'Copy'}
            aria-label="Copy response"
            onClick={handleCopyDocument}
          >
            <Icon name={copied ? 'check' : 'copy'} size={16} />
          </HouseButton>

          {/* Edit */}
          {onStartEdit && (
            <HouseButton
              type="button"
              className="resp-action-btn"
              title="Edit response"
              aria-label="Edit response"
              onClick={onStartEdit}
            >
              <Icon name="edit" size={16} />
            </HouseButton>
          )}

          {/* Regenerate */}
          {onRegenerate && (
            <HouseButton
              type="button"
              className="resp-action-btn"
              title="Regenerate"
              aria-label="Regenerate response"
              onClick={onRegenerate}
            >
              <Icon name="refresh" size={16} />
            </HouseButton>
          )}

          {/* Thumbs up */}
          <HouseButton
            type="button"
            className={`resp-action-btn${vote === 'up' ? ' is-active text-emerald-500' : ''}`}
            title="Good response"
            aria-label="Thumbs up"
            onClick={() => setVote((v) => (v === 'up' ? null : 'up'))}
          >
            <ThumbsUp size={15.5} strokeWidth={vote === 'up' ? 2.4 : 1.8} />
          </HouseButton>

          {/* Thumbs down */}
          <HouseButton
            type="button"
            className={`resp-action-btn${vote === 'down' ? ' is-active text-rose-500' : ''}`}
            title="Bad response"
            aria-label="Thumbs down"
            onClick={() => setVote((v) => (v === 'down' ? null : 'down'))}
          >
            <ThumbsDown size={15.5} strokeWidth={vote === 'down' ? 2.4 : 1.8} />
          </HouseButton>

          {/* Sources Toggle Button with avatar stack */}
          {hasSources && (
            <HouseButton
              type="button"
              className={`resp-sources-toggle-btn${sourcesOpen ? ' is-active' : ''}`}
              onClick={() => setSourcesOpen((o) => !o)}
              title={`${sources.length} ${sources.length === 1 ? 'source' : 'sources'} (Click to toggle list)`}
              aria-expanded={sourcesOpen}
            >
              <span className="flex -space-x-1 overflow-hidden">
                {sources.slice(0, 3).map((s, idx) => (
                  <img
                    key={idx}
                    src={`https://www.google.com/s2/favicons?domain=${s.domain}&sz=32`}
                    alt=""
                    className="source-avatar size-4 rounded-full bg-[var(--surface)] shadow-[0_0_0_1.5px_var(--canvas)]"
                    onError={(e) => { e.currentTarget.style.display = 'none' }}
                  />
                ))}
              </span>
              <span className="text-[13px]">{sources.length} {sources.length === 1 ? 'source' : 'sources'}</span>
            </HouseButton>
          )}

          {/* Version History Pill & Undo/Redo */}
          {artifact?.versions?.length > 1 && (
            <div className="resp-version-group" ref={versionRef}>
              <HouseButton
                type="button"
                className={`resp-version-pill${versionMenuOpen ? ' is-active' : ''}`}
                title={`Version ${artifact.version} (Click for history)`}
                onClick={() => setVersionMenuOpen((v) => !v)}
              >
                <span className="v-num">v{artifact.version}</span>
                <span className="v-tag">Edited</span>
              </HouseButton>

              <HouseButton
                type="button"
                className="resp-action-btn resp-action-btn--subtle"
                title="Undo version"
                disabled={!canUndo}
                onClick={() => {
                  const prevVer = [...versions].reverse().find((v) => v.version < currentVer)?.version
                  if (prevVer) handleRevertVersion(prevVer)
                }}
              >
                <Icon name="undo" size={13} />
              </HouseButton>

              <HouseButton
                type="button"
                className="resp-action-btn resp-action-btn--subtle"
                title="Redo version"
                disabled={!canRedo}
                onClick={() => {
                  const nextVer = versions.find((v) => v.version > currentVer)?.version
                  if (nextVer) handleRevertVersion(nextVer)
                }}
              >
                <Icon name="redo" size={13} />
              </HouseButton>

              {versionMenuOpen && (
                <div className="artifact-version-popover">
                  <div className="version-popover-title">Version History</div>
                  {artifact.versions.map((ver) => (
                    <HouseButton
                      key={ver.version}
                      type="button"
                      className={`version-popover-item${ver.version === artifact.version ? ' is-current' : ''}`}
                      onClick={() => handleRevertVersion(ver.version)}
                    >
                      <div className="version-meta-row">
                        <span className="v-pill">v{ver.version}</span>
                        <span className="v-author">
                          {ver.author === 'assistant' ? 'Original' : ver.author === 'ai_edit' ? 'AI edit' : 'User edit'}
                        </span>
                        {ver.version === artifact.version && <span className="v-active-pill">Current</span>}
                      </div>
                      {ver.change_summary && (
                        <div className="v-summary-row">{ver.change_summary}</div>
                      )}
                    </HouseButton>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Share & Export */}
          <div className="resp-menu-anchor" ref={exportRef}>
            <HouseButton
              type="button"
              className={`resp-action-btn${exportMenuOpen ? ' is-active' : ''}`}
              title="Share & Export"
              aria-label="Share and export"
              onClick={() => { setExportMenuOpen((v) => !v); setMoreMenuOpen(false) }}
            >
              <Icon name="share" size={16} />
            </HouseButton>

            {exportMenuOpen && (
              <div className="response-popover-dropdown export-dropdown">
                <HouseButton type="button" onClick={() => handleExport('docx')}>
                  <Icon name="page" size={14} />
                  <span>Word Document (.docx)</span>
                </HouseButton>
                <HouseButton type="button" onClick={() => handleExport('md')}>
                  <Icon name="code" size={14} />
                  <span>Markdown (.md)</span>
                </HouseButton>
                <HouseButton type="button" onClick={() => handleExport('html')}>
                  <Icon name="globe" size={14} />
                  <span>Standalone HTML (.html)</span>
                </HouseButton>
                <HouseButton type="button" onClick={() => handleExport('txt')}>
                  <Icon name="type" size={14} />
                  <span>Plain Text (.txt)</span>
                </HouseButton>
              </div>
            )}
          </div>

          {/* Fullscreen Workspace */}
          {onOpenFullScreen && (
            <HouseButton
              type="button"
              className="resp-action-btn"
              title="Fullscreen workspace"
              aria-label="Open fullscreen"
              onClick={onOpenFullScreen}
            >
              <Icon name="expand" size={16} />
            </HouseButton>
          )}

          {/* More Menu (...) */}
          <div className="resp-menu-anchor" ref={moreRef}>
            <HouseButton
              type="button"
              className={`resp-action-btn${moreMenuOpen ? ' is-active' : ''}`}
              title="More actions"
              aria-label="More actions"
              onClick={() => { setMoreMenuOpen((v) => !v); setExportMenuOpen(false) }}
            >
              <Icon name="more" size={16} />
            </HouseButton>

            {moreMenuOpen && (
              <div className="response-popover-dropdown more-dropdown">
                <div className="popover-timestamp-header">
                  {getFormattedTime()}
                </div>

                <HouseButton type="button" onClick={handleReadAloud}>
                  <Icon name="speaker" size={14} />
                  <span>{speaking ? 'Stop reading' : 'Read aloud'}</span>
                </HouseButton>

                {onBranchInNewChat && (
                  <HouseButton
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false)
                      onBranchInNewChat?.(item)
                    }}
                  >
                    <Icon name="branch" size={14} />
                    <span>Branch in new chat</span>
                  </HouseButton>
                )}

                {onPin && (
                  <HouseButton
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false)
                      onPin(item, !item.pinned)
                    }}
                  >
                    <Icon name="pin" size={14} />
                    <span>{item.pinned ? 'Unpin message' : 'Pin message'}</span>
                  </HouseButton>
                )}

                {onViewSources && hasSources && (
                  <HouseButton
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false)
                      onViewSources?.(item)
                    }}
                  >
                    <Icon name="book" size={14} />
                    <span>Open in sources panel</span>
                  </HouseButton>
                )}
              </div>
            )}
          </div>
        </div>
      )
    )}

      {!hideToolbar && !minimalToolbar && !item.live && <PinToHome conversationId={conversationId} messageId={item.rowId} />}

      {/* Collapsible Sources Accordion (Beautiful UI StreamingText contract + interactive actions) */}
      {hasSources && (
        <div
          className="grid transition-[grid-template-rows,opacity] duration-300"
          style={{
            gridTemplateRows: sourcesOpen ? '1fr' : '0fr',
            opacity: sourcesOpen ? 1 : 0,
            transitionTimingFunction: 'cubic-bezier(0.23, 1, 0.32, 1)',
          }}
        >
          <div className="overflow-hidden">
            <div className="resp-sources-container">
              <div className="resp-sources-header">
                <span className="resp-sources-header-label">Cited sources</span>
                {onViewSources && (
                  <HouseButton
                    type="button"
                    className="resp-sources-panel-link"
                    onClick={() => onViewSources(item)}
                  >
                    <span>Open panel</span>
                    <Icon name="arrow-up-right" size={11} />
                  </HouseButton>
                )}
              </div>
              {sources.map((source, i) => {
                const isCopied = copiedSourceUrl === source.url
                return (
                  <div key={source.url || i} className="resp-source-item group">
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="resp-source-link"
                    >
                      <img
                        src={`https://www.google.com/s2/favicons?domain=${source.domain}&sz=32`}
                        alt=""
                        className="resp-source-favicon source-avatar"
                        onError={(e) => { e.currentTarget.style.display = 'none' }}
                      />
                      <span className="resp-source-title animated-underline">{source.title}</span>
                      <span className="resp-source-domain">{source.domain}</span>
                    </a>
                    <div className="resp-source-actions">
                      <HouseButton
                        type="button"
                        className="resp-source-action-btn"
                        title={isCopied ? 'Copied URL' : 'Copy source URL'}
                        aria-label={`Copy URL for ${source.title}`}
                        onClick={async (e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          const ok = await copyText(source.url)
                          if (ok) {
                            setCopiedSourceUrl(source.url)
                            setTimeout(() => setCopiedSourceUrl(null), 1300)
                          }
                        }}
                      >
                        <Icon name={isCopied ? 'check' : 'copy'} size={13} />
                      </HouseButton>
                      <HouseButton
                        type="button"
                        className="resp-source-action-btn"
                        title="Inspect in Sources panel"
                        aria-label={`Inspect ${source.title} in Sources panel`}
                        onClick={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          window.dispatchEvent(new CustomEvent('amethyst-open-sources', {
                            detail: { url: source.url, host: source.domain, title: source.title },
                          }))
                        }}
                      >
                        <Icon name="book" size={13} />
                      </HouseButton>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* Follow-ups Section (Beautiful UI StreamingText contract) */}
      {followUps.length > 0 && (
        <div className="resp-followups-section">
          <p className="resp-followups-heading">Follow-ups</p>
          <div className="resp-followups-list">
            {followUps.map((promptText, i) => (
              <HouseButton
                key={i}
                type="button"
                onClick={() => onFollowUp?.(promptText, i)}
                className="resp-followup-row"
                style={{ animation: `fade-up 350ms cubic-bezier(0.23,1,0.32,1) ${i * 90}ms both` }}
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="resp-followup-icon shrink-0"
                >
                  <path d="M9 10l-5 5 5 5" />
                  <path d="M20 4v7a4 4 0 0 1-4 4H4" />
                </svg>
                <span className="truncate">{promptText}</span>
              </HouseButton>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
