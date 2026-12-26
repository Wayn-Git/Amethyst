import { Button as HouseButton, Input as HouseInput } from './ui/bento/index.jsx'
import { useState, useRef, useEffect, useCallback, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import {
  Sparkles,
  HelpCircle,
  Scissors,
  Smile,
  Type,
  Check,
  X,
  RotateCw,
  Copy,
  Quote,
  Code,
  ArrowUp,
  ChevronRight,
  MessageSquare,
} from 'lucide-react'
import { copyText, api } from '../api.js'
import { TextShimmer } from './motion/text-shimmer'
import { StreamText } from './agents/StreamText'
import { MOD_LABEL } from '../keys.js'

export function cleanAiTransformOutput(result, originalText = '') {
  if (!result || typeof result !== 'string') return originalText
  let ans = result.trim()

  // Strip code fences if whole response is fenced
  if (ans.startsWith('```') && ans.endsWith('```')) {
    const lines = ans.split('\n')
    ans = lines.length >= 3 ? lines.slice(1, -1).join('\n').trim() : ans.replace(/^`+|`+$/g, '').trim()
  }

  // Strip conversational lead-ins: "Here's the refined text:\n\n..."
  ans = ans.replace(/^(?:here(?:’|')?s|here is|revised|improved|polished|corrected)[^\n]*:?\s*\n+/i, '').trim()

  // Cut off optional notes / alternatives
  const optIdx = ans.search(/\n\n\s*(\*\(|\()?(?:optional|note|alternative|option\s*2)/i)
  if (optIdx !== -1) {
    ans = ans.slice(0, optIdx).trim()
  }

  // Strip enclosing bold quotes **"..."** or quotes "..."
  const boldQuoteMatch = ans.match(/^\*\*["“']([\s\S]+?)["”']\*\*$/)
  if (boldQuoteMatch) {
    ans = boldQuoteMatch[1].trim()
  } else if ((ans.startsWith('"') && ans.endsWith('"')) || (ans.startsWith('“') && ans.endsWith('”'))) {
    ans = ans.slice(1, -1).trim()
  } else if (ans.startsWith('**') && ans.endsWith('**') && !(originalText.startsWith('**') && originalText.endsWith('**'))) {
    ans = ans.slice(2, -2).trim()
  }

  return ans || originalText
}

const BUSY_LABELS = {
  Explain: 'Explaining',
  Improve: 'Improving',
  Shorten: 'Shortening',
  Tone: 'Adjusting tone',
  Grammar: 'Fixing grammar',
  Rewrite: 'Editing',
}

export default function SelectionActionMenu({
  containerRef,
  onRefer,
  onAskQuote,
  onFormat,
  onApplyChanges,
  allowFormatting = false,
}) {
  const [coords, setCoords] = useState(null)
  const [selectedText, setSelectedText] = useState('')
  const [copied, setCopied] = useState(false)
  const [explainCopied, setExplainCopied] = useState(false)
  const [mode, setMode] = useState('idle') // 'idle' | 'thinking' | 'result' | 'explain'
  const [currentAction, setCurrentAction] = useState('Improve')
  const [prompt, setPrompt] = useState('')
  const [typingWidth, setTypingWidth] = useState(null)
  const [expanded, setExpanded] = useState(false)
  const [transformedResult, setTransformedResult] = useState('')
  const [explanationText, setExplanationText] = useState('')
  const [explainDepth, setExplainDepth] = useState('standard') // 'standard' | 'simpler' | 'deeper'

  const menuRef = useRef(null)
  const barRef = useRef(null)
  const contentRef = useRef(null)
  const inputRef = useRef(null)
  const savedRangeRef = useRef(null)
  const selectedTextRef = useRef('')
  const isInteractingRef = useRef(false)
  const interactTimeoutRef = useRef(null)
  const isExternalRef = useRef(false)
  const externalFormatHandlerRef = useRef(null)
  const previousModeRef = useRef('idle')
  const lastWidthRef = useRef(0)
  const widthAnimationRef = useRef(null)

  const reset = useCallback(() => {
    widthAnimationRef.current?.cancel()
    setMode('idle')
    setPrompt('')
    setTypingWidth(null)
    setExpanded(false)
    setTransformedResult('')
    setExplanationText('')
    setExplainDepth('standard')
    setCoords(null)
    setSelectedText('')
    selectedTextRef.current = ''
    savedRangeRef.current = null
    isInteractingRef.current = false
    isExternalRef.current = false
    externalFormatHandlerRef.current = null
    try {
      const sel = window.getSelection()
      if (sel && !sel.isCollapsed) {
        sel.removeAllRanges()
      }
    } catch {}
  }, [])

  const updatePosition = useCallback(() => {
    if (isExternalRef.current) return
    if (mode !== 'idle' || isInteractingRef.current) return

    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) {
      if (mode === 'idle' && !isInteractingRef.current) {
        setCoords(null)
        setSelectedText('')
        selectedTextRef.current = ''
        savedRangeRef.current = null
      }
      return
    }

    const container = containerRef?.current
    if (!container) return

    const range = sel.getRangeAt(0)
    const belongs =
      container.contains(range.commonAncestorContainer) ||
      (typeof range.intersectsNode === 'function' && range.intersectsNode(container))
    if (!belongs) {
      if (mode === 'idle' && !isInteractingRef.current) {
        setCoords(null)
        setSelectedText('')
        selectedTextRef.current = ''
        savedRangeRef.current = null
      }
      return
    }

    const node = range.commonAncestorContainer
    const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement
    if (el?.closest('.composer-card, [contenteditable="true"]')) {
      if (mode === 'idle' && !isInteractingRef.current) {
        setCoords(null)
        setSelectedText('')
        selectedTextRef.current = ''
        savedRangeRef.current = null
      }
      return
    }

    const text = sel.toString().trim()
    if (text.length < 2) {
      if (mode === 'idle' && !isInteractingRef.current) {
        setCoords(null)
        setSelectedText('')
        selectedTextRef.current = ''
        savedRangeRef.current = null
      }
      return
    }

    const rect = range.getBoundingClientRect()
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      setCoords(null)
      return
    }

    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      setCoords(null)
      return
    }

    savedRangeRef.current = range.cloneRange()
    selectedTextRef.current = text
    setSelectedText(text)

    const menuWidth = menuRef.current?.offsetWidth || 380
    const menuHeight = menuRef.current?.offsetHeight || 38

    let left = rect.left + rect.width / 2
    left = Math.max(menuWidth / 2 + 12, Math.min(window.innerWidth - menuWidth / 2 - 12, left))

    // Anchor cleanly beneath the selection like Beautiful UI SelectionActions, flipping above if near bottom
    let top = rect.bottom + 8
    let placement = 'below'
    if (top + menuHeight > window.innerHeight - 96) {
      top = Math.max(12, rect.top - menuHeight - 8)
      placement = 'above'
    }

    setCoords({ top, left, placement })
  }, [containerRef, mode])

  useEffect(() => {
    const handleMouseUp = (e) => {
      if (menuRef.current?.contains(e.target)) return
      requestAnimationFrame(updatePosition)
    }
    const handleSelectionChange = () => {
      if (isInteractingRef.current || (menuRef.current && menuRef.current.contains(document.activeElement))) {
        return
      }
      requestAnimationFrame(updatePosition)
    }

    document.addEventListener('mouseup', handleMouseUp)
    document.addEventListener('selectionchange', handleSelectionChange)
    return () => {
      document.removeEventListener('mouseup', handleMouseUp)
      document.removeEventListener('selectionchange', handleSelectionChange)
    }
  }, [updatePosition])

  useEffect(() => {
    const handleExternalSelection = (e) => {
      if (mode !== 'idle' || isInteractingRef.current) return
      const { text, rect, onFormat } = e.detail || {}
      if (!text || !rect) return

      const menuWidth = menuRef.current?.offsetWidth || 380
      const menuHeight = menuRef.current?.offsetHeight || 38

      let left = rect.left + rect.width / 2
      left = Math.max(menuWidth / 2 + 12, Math.min(window.innerWidth - menuWidth / 2 - 12, left))

      let top = rect.bottom + 8
      let placement = 'below'
      if (top + menuHeight > window.innerHeight - 96) {
        top = Math.max(12, rect.top - menuHeight - 8)
        placement = 'above'
      }

      savedRangeRef.current = null
      isExternalRef.current = true
      externalFormatHandlerRef.current = onFormat || null
      selectedTextRef.current = text
      setSelectedText(text)
      setCoords({ top, left, placement })
    }

    const handleExternalSelectionCleared = () => {
      if (isExternalRef.current && mode === 'idle' && !isInteractingRef.current) {
        setCoords(null)
        setSelectedText('')
        selectedTextRef.current = ''
        isExternalRef.current = false
        externalFormatHandlerRef.current = null
      }
    }

    window.addEventListener('amethyst:external-selection', handleExternalSelection)
    window.addEventListener('amethyst:external-selection-cleared', handleExternalSelectionCleared)
    return () => {
      window.removeEventListener('amethyst:external-selection', handleExternalSelection)
      window.removeEventListener('amethyst:external-selection-cleared', handleExternalSelectionCleared)
    }
  }, [mode])

  useEffect(() => {
    const handlePointerDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        if (mode === 'idle' || mode === 'explain') {
          reset()
        }
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    return () => document.removeEventListener('pointerdown', handlePointerDown)
  }, [mode, reset])

  useEffect(() => {
    if (!coords) return
    const onScrollOrResize = () => requestAnimationFrame(updatePosition)
    window.addEventListener('scroll', onScrollOrResize, true)
    window.addEventListener('resize', onScrollOrResize)
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true)
      window.removeEventListener('resize', onScrollOrResize)
    }
  }, [coords, updatePosition])

  /* Smooth WAAPI width transition between modes (Beautiful UI SelectionActions pattern) */
  useLayoutEffect(() => {
    const bar = barRef.current
    const content = contentRef.current
    if (!bar || !content) return

    const nextWidth = Math.ceil(content.getBoundingClientRect().width) + 8
    const previousWidth = lastWidthRef.current || Math.ceil(bar.getBoundingClientRect().width)

    if (previousModeRef.current !== mode && Math.abs(nextWidth - previousWidth) > 1 && previousWidth > 0) {
      widthAnimationRef.current?.cancel()
      const animation = bar.animate(
        [{ width: `${previousWidth}px` }, { width: `${nextWidth}px` }],
        { duration: 320, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
      )
      widthAnimationRef.current = animation
      animation.onfinish = () => {
        lastWidthRef.current = nextWidth
        widthAnimationRef.current = null
      }
    } else {
      lastWidthRef.current = nextWidth
    }

    previousModeRef.current = mode
  }, [mode, expanded])

  useEffect(() => {
    const content = contentRef.current
    if (!content || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (widthAnimationRef.current?.playState === 'running') return
      lastWidthRef.current = Math.ceil(content.getBoundingClientRect().width) + 8
    })
    observer.observe(content)
    return () => {
      observer.disconnect()
      widthAnimationRef.current?.cancel()
    }
  }, [])

  const setInteracting = () => {
    isInteractingRef.current = true
    if (interactTimeoutRef.current) clearTimeout(interactTimeoutRef.current)
    interactTimeoutRef.current = setTimeout(() => {
      isInteractingRef.current = false
    }, 450)
  }

  const handleRefer = useCallback((e) => {
    e?.preventDefault()
    e?.stopPropagation()
    const text = selectedTextRef.current || selectedText
    if (!text) return

    if (onRefer) {
      onRefer(text)
    } else if (onAskQuote) {
      onAskQuote(text)
    }
    window.dispatchEvent(new CustomEvent('amethyst-refer-quote', { detail: { text } }))
    reset()
  }, [onRefer, onAskQuote, selectedText, reset])

  const handleAskInChat = useCallback((e, extraContext = '') => {
    e?.preventDefault()
    e?.stopPropagation()
    const text = selectedTextRef.current || selectedText
    if (!text) return
    const payload = extraContext ? `${text}\n\nExplanation: ${extraContext}` : text

    if (onAskQuote) {
      onAskQuote(payload)
    } else if (onRefer) {
      onRefer(payload)
    }
    window.dispatchEvent(new CustomEvent('amethyst-refer-quote', { detail: { text: payload, isQuestion: true } }))
    reset()
  }, [onAskQuote, onRefer, selectedText, reset])

  const handleCopy = useCallback(async (e) => {
    e?.preventDefault()
    e?.stopPropagation()
    const text = selectedTextRef.current || selectedText
    if (!text) return
    try {
      await copyText(text)
      setCopied(true)
      setTimeout(() => {
        setCopied(false)
        reset()
      }, 650)
    } catch (err) {
      console.error('Failed to copy text:', err)
    }
  }, [selectedText, reset])

  useEffect(() => {
    const handleKeyDown = (e) => {
      const text = selectedTextRef.current || selectedText
      if (!text || !coords) return

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        e.stopPropagation()
        handleRefer(e)
        return
      }

      if (e.key === 'Escape') {
        e.preventDefault()
        reset()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [coords, selectedText, reset, handleRefer])

  const runExplain = useCallback(async (depth = 'standard') => {
    const text = selectedTextRef.current || selectedText
    if (!text) return

    setCurrentAction('Explain')
    setExplainDepth(depth)
    setExpanded(false)
    setMode('thinking')

    const instructionByDepth = {
      standard: 'Explain this selected passage clearly and concisely in 2-4 sentences, covering what it means and any important context or implications.',
      simpler: 'Explain this selected passage in plain, simple everyday language (2 short sentences) as if explaining to someone new to the topic.',
      deeper: 'Give a deeper, detailed technical and analytical explanation of this selected passage (3-5 sentences), covering nuances and implications.',
    }

    try {
      const res = await api.aiTransform({
        text,
        action: 'explain',
        instruction: instructionByDepth[depth] || instructionByDepth.standard,
      })
      const explanation = (res.result || res.transformed || '').trim()
      if (explanation) {
        setExplanationText(explanation)
        setMode('explain')
        return
      }
      reset()
    } catch (err) {
      console.error('Inline explain failed:', err)
      reset()
    }
  }, [selectedText, reset])

  const runAiAction = useCallback(async (actionName, customInstruction = '') => {
    if (actionName === 'Explain') {
      await runExplain('standard')
      return
    }

    const text = selectedTextRef.current || selectedText
    if (!text) return

    setCurrentAction(actionName)
    setExpanded(false)
    setMode('thinking')

    const instructionMap = {
      Improve: 'Rewrite and polish the text to improve clarity, vocabulary, conciseness, and flow while preserving all key facts.',
      Shorten: 'Make the text significantly more concise while preserving all key meaning.',
      Tone: 'Refine the tone of the text so it reads natural, balanced, and clear.',
      Grammar: 'Fix all grammar, spelling, and punctuation issues without altering meaning.',
    }

    try {
      const instruction = customInstruction || instructionMap[actionName] || actionName
      const apiAction = actionName === 'Grammar' ? 'fix_grammar' : actionName.toLowerCase()
      const res = await api.aiTransform({
        text,
        action: apiAction,
        instruction,
      })
      const rawResult = res.result || res.transformed || ''
      const result = cleanAiTransformOutput(rawResult, text)
      if (result) {
        setTransformedResult(result)
        setMode('result')
        return
      }
      reset()
    } catch (err) {
      console.error('Inline AI action failed:', err)
      reset()
    }
  }, [selectedText, reset, runExplain])

  const handleKeep = useCallback(() => {
    const text = selectedTextRef.current || selectedText
    if (onApplyChanges && transformedResult) {
      onApplyChanges(text, transformedResult, true)
    }
    reset()
  }, [selectedText, transformedResult, onApplyChanges, reset])

  if (!coords || !selectedText) return null

  const hasPrompt = prompt.trim().length > 0
  const busyLabel = BUSY_LABELS[currentAction] || 'Editing'

  const menu = (
    <div
      ref={menuRef}
      className="selection-action-menu-portal"
      style={{
        top: `${coords.top}px`,
        left: `${coords.left}px`,
      }}
      role="toolbar"
      aria-label="Text selection tools"
      onPointerDown={setInteracting}
      onMouseDown={setInteracting}
    >
      {/* Inline Explanation Card (Explain mode) */}
      {mode === 'explain' && explanationText && (
        <div
          className={`selection-explain-card${coords.placement === 'above' ? ' is-above' : ' is-below'}`}
          role="dialog"
          aria-label="Selection explanation"
        >
          <div className="selection-explain-header">
            <div className="selection-explain-title-group">
              <span className="selection-explain-badge">
                <HelpCircle size={12} strokeWidth={2} />
                <span>Explanation</span>
              </span>
              <span className="selection-explain-quote" title={selectedText}>
                &ldquo;{selectedText}&rdquo;
              </span>
            </div>
            <HouseButton
              type="button"
              className="selection-explain-close"
              onClick={reset}
              aria-label="Close explanation"
            >
              <X size={13} />
            </HouseButton>
          </div>

          <div className="selection-explain-body">
            <StreamText text={explanationText} blurTail={true} showCaret={false} />
          </div>

          <div className="selection-explain-footer">
            <div className="selection-explain-depth-group">
              <HouseButton
                type="button"
                className={`selection-explain-chip${explainDepth === 'simpler' ? ' is-active' : ''}`}
                onClick={() => runExplain('simpler')}
              >
                Simpler
              </HouseButton>
              <HouseButton
                type="button"
                className={`selection-explain-chip${explainDepth === 'deeper' ? ' is-active' : ''}`}
                onClick={() => runExplain('deeper')}
              >
                Deeper
              </HouseButton>
            </div>

            <div className="selection-explain-actions">
              <HouseButton
                type="button"
                className="selection-explain-action-btn"
                onClick={async () => {
                  const ok = await copyText(explanationText)
                  if (ok) {
                    setExplainCopied(true)
                    setTimeout(() => setExplainCopied(false), 1300)
                  }
                }}
              >
                {explainCopied ? <Check size={12} /> : <Copy size={12} />}
                <span>{explainCopied ? 'Copied' : 'Copy'}</span>
              </HouseButton>
              <HouseButton
                type="button"
                className="selection-explain-action-btn is-primary"
                onClick={(e) => handleAskInChat(e, explanationText)}
              >
                <MessageSquare size={12} />
                <span>Ask in chat</span>
              </HouseButton>
            </div>
          </div>
        </div>
      )}

      {/* Rewrite Preview Card (Result mode) */}
      {mode === 'result' && transformedResult && (
        <div
          className={`selection-explain-card${coords.placement === 'above' ? ' is-above' : ' is-below'}`}
          role="region"
          aria-label="Suggested edit preview"
        >
          <div className="selection-explain-header">
            <div className="selection-explain-title-group">
              <span className="selection-explain-badge">
                <Sparkles size={12} strokeWidth={2} />
                <span>{currentAction}</span>
              </span>
            </div>
            <HouseButton
              type="button"
              className="selection-explain-close"
              onClick={reset}
              aria-label="Discard preview"
            >
              <X size={13} />
            </HouseButton>
          </div>
          <div className="selection-explain-body">
            <StreamText text={transformedResult} blurTail={true} showCaret={false} />
          </div>
        </div>
      )}

      {/* Floating Pill Toolbar (Beautiful UI SelectionActions 36px pill) */}
      <div
        ref={barRef}
        className="selection-action-menu"
        style={{
          width: mode === 'idle' && hasPrompt && typingWidth ? `${typingWidth}px` : undefined,
        }}
      >
        <div
          ref={contentRef}
          className="selection-menu-content"
          style={{
            width: mode === 'idle' && hasPrompt && typingWidth ? `${typingWidth - 8}px` : undefined,
          }}
        >
          {/* Busy / Thinking Mode */}
          {mode === 'thinking' && (
            <span className="selection-menu-thinking">
              <span className="selection-pill-spinner" aria-hidden="true" />
              <TextShimmer duration={1.4}>{busyLabel}…</TextShimmer>
            </span>
          )}

          {/* Explain Mode Bar */}
          {mode === 'explain' && (
            <>
              <HouseButton
                type="button"
                onClick={() => setMode('idle')}
                className="selection-menu-btn"
              >
                Back
              </HouseButton>
              <span className="selection-menu-divider" />
              <HouseButton
                type="button"
                onClick={() => runExplain(explainDepth)}
                className="selection-menu-btn"
              >
                <RotateCw size={13} strokeWidth={1.9} />
                <span>Regenerate</span>
              </HouseButton>
              <HouseButton
                type="button"
                onClick={(e) => handleAskInChat(e, explanationText)}
                className="selection-menu-btn selection-menu-btn--keep"
              >
                <MessageSquare size={13} strokeWidth={2} />
                <span>Ask in chat</span>
              </HouseButton>
            </>
          )}

          {/* Result Mode: Keep / Discard / Retry */}
          {mode === 'result' && (
            <>
              <HouseButton
                type="button"
                onClick={handleKeep}
                className="selection-menu-btn selection-menu-btn--keep"
                title="Apply edit"
              >
                <Check size={14} strokeWidth={2.2} />
                <span>Keep</span>
              </HouseButton>
              <HouseButton
                type="button"
                onClick={reset}
                className="selection-menu-btn"
                title="Discard edit"
              >
                <X size={14} strokeWidth={1.9} />
                <span>Discard</span>
              </HouseButton>
              <span className="selection-menu-divider" />
              <HouseButton
                type="button"
                title="Try again"
                aria-label="Try again"
                onClick={() => runAiAction(currentAction, prompt)}
                className="selection-menu-btn selection-menu-btn--icon-only"
              >
                <RotateCw size={13.5} strokeWidth={1.9} />
              </HouseButton>
            </>
          )}

          {/* Idle Mode: Inline "Describe edits" input + Expandable actions */}
          {mode === 'idle' && (
            <>
              <div
                className="selection-menu-input-slot"
                style={{
                  maxWidth: expanded ? 0 : hasPrompt && typingWidth ? typingWidth - 40 : 132,
                  opacity: expanded ? 0 : 1,
                  transform: expanded ? 'translateX(-8px)' : 'translateX(0)',
                }}
              >
                <form
                  className="selection-menu-inline-form"
                  style={{
                    width: hasPrompt && typingWidth ? typingWidth - 40 : 132,
                  }}
                  onSubmit={(event) => {
                    event.preventDefault()
                    if (prompt.trim()) {
                      runAiAction('Rewrite', prompt.trim())
                    }
                  }}
                >
                  <HouseInput
                    ref={inputRef}
                    value={prompt}
                    onChange={(event) => {
                      const next = event.target.value
                      if (!prompt.trim() && next.trim()) {
                        setTypingWidth(Math.ceil(barRef.current?.getBoundingClientRect().width ?? 0))
                      } else if (!next.trim()) {
                        setTypingWidth(null)
                      }
                      setPrompt(next)
                    }}
                    aria-label="Describe edits"
                    placeholder="Describe edits"
                    className="selection-menu-inline-input"
                  />
                </form>
              </div>

              <div
                className="selection-menu-actions-slot"
                style={{
                  maxWidth: hasPrompt ? 0 : expanded ? 560 : 320,
                  opacity: hasPrompt ? 0 : 1,
                  transform: hasPrompt ? 'translateX(-8px)' : 'translateX(0)',
                }}
              >
                {!expanded && <span className="selection-menu-divider" />}

                <HouseButton
                  type="button"
                  title="Explain highlighted text"
                  onClick={() => runExplain('standard')}
                  className="selection-menu-btn"
                >
                  <HelpCircle size={14} strokeWidth={1.85} />
                  <span>Explain</span>
                </HouseButton>

                <HouseButton
                  type="button"
                  title="Improve writing"
                  onClick={() => runAiAction('Improve')}
                  className="selection-menu-btn"
                >
                  <Sparkles size={14} strokeWidth={1.85} />
                  <span>Improve</span>
                </HouseButton>

                {!expanded && (
                  <HouseButton
                    type="button"
                    title={`Quote in chat (${MOD_LABEL}+K)`}
                    onClick={handleRefer}
                    className="selection-menu-btn selection-menu-btn--highlight"
                  >
                    <Quote size={13} strokeWidth={2} />
                    <span>Quote</span>
                    <kbd className="selection-menu-kbd">{MOD_LABEL}K</kbd>
                  </HouseButton>
                )}

                <div
                  className="selection-menu-more-slot"
                  style={{
                    maxWidth: expanded ? 420 : 0,
                    opacity: expanded ? 1 : 0,
                    marginLeft: expanded ? 2 : 0,
                  }}
                >
                  <HouseButton
                    type="button"
                    onClick={() => runAiAction('Shorten')}
                    className="selection-menu-btn"
                  >
                    <Scissors size={14} strokeWidth={1.85} />
                    <span>Shorten</span>
                  </HouseButton>
                  <HouseButton
                    type="button"
                    onClick={() => runAiAction('Tone')}
                    className="selection-menu-btn"
                  >
                    <Smile size={14} strokeWidth={1.85} />
                    <span>Tone</span>
                  </HouseButton>
                  <HouseButton
                    type="button"
                    onClick={() => runAiAction('Grammar')}
                    className="selection-menu-btn"
                  >
                    <Type size={14} strokeWidth={1.85} />
                    <span>Grammar</span>
                  </HouseButton>
                  <HouseButton
                    type="button"
                    title="Copy selected text"
                    onClick={handleCopy}
                    className="selection-menu-btn"
                  >
                    {copied ? <Check size={13.5} strokeWidth={2.2} style={{ color: 'var(--live)' }} /> : <Copy size={13.5} strokeWidth={1.85} />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </HouseButton>
                  {(allowFormatting || isExternalRef.current) && (onFormat || externalFormatHandlerRef.current) && (
                    <>
                      <span className="selection-menu-divider" />
                      <HouseButton
                        type="button"
                        title="Bold"
                        onClick={() => {
                          if (externalFormatHandlerRef.current) externalFormatHandlerRef.current('bold')
                          else if (onFormat) onFormat('bold', selectedTextRef.current || selectedText)
                        }}
                        className="selection-menu-btn selection-menu-btn--icon-only font-bold"
                      >
                        B
                      </HouseButton>
                      <HouseButton
                        type="button"
                        title="Italic"
                        onClick={() => {
                          if (externalFormatHandlerRef.current) externalFormatHandlerRef.current('italic')
                          else if (onFormat) onFormat('italic', selectedTextRef.current || selectedText)
                        }}
                        className="selection-menu-btn selection-menu-btn--icon-only italic"
                      >
                        I
                      </HouseButton>
                      <HouseButton
                        type="button"
                        title="Inline code"
                        onClick={() => {
                          if (externalFormatHandlerRef.current) externalFormatHandlerRef.current('code')
                          else if (onFormat) onFormat('code', selectedTextRef.current || selectedText)
                        }}
                        className="selection-menu-btn selection-menu-btn--icon-only"
                      >
                        <Code size={13} />
                      </HouseButton>
                    </>
                  )}
                </div>

                <span className="selection-menu-divider" />
                <HouseButton
                  type="button"
                  aria-label={expanded ? 'Show fewer actions' : 'Show more actions'}
                  aria-expanded={expanded}
                  onClick={() => setExpanded((value) => !value)}
                  className="selection-menu-btn selection-menu-btn--icon-only"
                >
                  <span
                    className="selection-menu-chevron"
                    style={{
                      transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)',
                    }}
                  >
                    <ChevronRight size={14} strokeWidth={1.9} />
                  </span>
                </HouseButton>
              </div>

              {/* Circular Send button revealed when user types an instruction */}
              <div
                className="selection-menu-send-slot"
                style={{
                  maxWidth: hasPrompt ? 30 : 0,
                  opacity: hasPrompt ? 1 : 0,
                  transform: hasPrompt ? 'scale(1)' : 'scale(0.88)',
                }}
              >
                <HouseButton
                  type="button"
                  aria-label="Send edit instruction"
                  onClick={() => runAiAction('Rewrite', prompt.trim())}
                  className="selection-menu-send-circle"
                >
                  <ArrowUp size={15} strokeWidth={2.4} />
                </HouseButton>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(menu, document.body) : null
}
