import React, { useEffect, useRef, useState } from 'react'
import { api } from '../../../../api.js'
import { PcIcon } from '../phase-00-shell-and-library-list/PcIcons.jsx'
import {
  formatDuration,
  getItemDomain,
  getKindIcon,
  getKindLabel,
  getKindTint,
} from '../phase-00-shell-and-library-list/PcLibraryHelpers.js'
import './phase-03.css'

const CREATE_TYPES = [
  { id: 'note', label: 'Note', icon: 'note' },
  { id: 'checklist', label: 'Checklist', icon: 'checklist' },
  { id: 'recipe', label: 'Recipe', icon: 'recipe' },
  { id: 'place', label: 'Place', icon: 'place' },
  { id: 'book', label: 'Book', icon: 'book' },
  { id: 'movie', label: 'Movie', icon: 'movie' },
  { id: 'game', label: 'Game', icon: 'game' },
]

const LINK_AS_TYPES = [
  { id: 'video', label: 'Video', icon: 'video' },
  { id: 'article', label: 'Article', icon: 'article' },
  { id: 'post', label: 'Post', icon: 'post' },
  { id: 'podcast', label: 'Podcast', icon: 'podcast' },
  { id: 'product', label: 'Product', icon: 'product' },
]

function looksLikeUrl(value) {
  const s = String(value || '').trim()
  if (!s) return false
  if (/^https?:\/\//i.test(s)) return true
  if (!s.includes(' ') && /^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(s)) return true
  return false
}

export default function PcCreateModal({
  open,
  onClose,
  onAddResource,
  onSaved,
  toast,
}) {
  const [viewMode, setViewMode] = useState('main') // 'main' | 'more' | 'manual'
  const [urlInput, setUrlInput] = useState('')
  const [detecting, setDetecting] = useState(false)
  const [detected, setDetected] = useState(null)
  const [forcedKind, setForcedKind] = useState('')
  const [detectError, setDetectError] = useState('')
  const [saving, setSaving] = useState(false)

  const [manualKind, setManualKind] = useState('note')
  const [manualTitle, setManualTitle] = useState('')
  const [manualNotes, setManualNotes] = useState('')

  const inputRef = useRef(null)
  const fileInputRef = useRef(null)

  useEffect(() => {
    if (!open) return
    setViewMode('main')
    setUrlInput('')
    setDetected(null)
    setForcedKind('')
    setDetectError('')
    setManualTitle('')
    setManualNotes('')
    setTimeout(() => inputRef.current?.focus(), 40)

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose?.()
      }
    }
    const onPaste = (e) => {
      const target = e.target
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      const pasted = e.clipboardData?.getData('text/plain')?.trim()
      if (pasted) {
        e.preventDefault()
        setViewMode('main')
        setUrlInput(pasted)
      }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('paste', onPaste)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('paste', onPaste)
    }
  }, [open, onClose])

  // Debounced link detection via backend api.libraryDetect
  useEffect(() => {
    if (!open || viewMode !== 'main') return
    const trimmed = urlInput.trim()
    if (!trimmed || !looksLikeUrl(trimmed)) {
      setDetected(null)
      setDetecting(false)
      setDetectError('')
      return
    }

    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    let cancelled = false
    setDetecting(true)
    setDetectError('')

    const timer = setTimeout(() => {
      api
        .libraryDetect(normalized)
        .then((res) => {
          if (cancelled) return
          if (res && (res.url || res.title || res.detected_kind)) {
            setDetected({ ...res, url: res.url || normalized })
          } else {
            setDetected({
              url: normalized,
              title: normalized,
              detected_kind: forcedKind || 'article',
              source: getItemDomain(normalized) || 'Web',
            })
          }
        })
        .catch((err) => {
          if (cancelled) return
          setDetectError(err?.message || 'Could not preview link')
          setDetected({
            url: normalized,
            title: normalized,
            detected_kind: forcedKind || 'article',
            source: getItemDomain(normalized) || 'Web',
          })
        })
        .finally(() => {
          if (!cancelled) setDetecting(false)
        })
    }, 250)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [open, viewMode, urlInput, forcedKind])

  if (!open) return null

  const handlePasteFromClipboard = async () => {
    try {
      if (navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText()
        if (text && text.trim()) {
          setViewMode('main')
          setUrlInput(text.trim())
          return
        }
      }
    } catch {
      // Clipboard permission denied; focus input so user can Ctrl+V
    }
    inputRef.current?.focus()
  }

  const activeKind =
    forcedKind || detected?.detected_kind || (looksLikeUrl(urlInput) ? 'article' : 'note')

  const handleSaveDetected = async () => {
    const trimmed = urlInput.trim()
    if (!trimmed || saving) return
    setSaving(true)
    try {
      if (looksLikeUrl(trimmed)) {
        const normalized = detected?.url || (/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
        await onAddResource?.({
          url: normalized,
          title: detected?.title || undefined,
          kind: activeKind,
          author: detected?.author || undefined,
        })
      } else {
        await onAddResource?.({
          title: trimmed.slice(0, 80),
          notes: trimmed,
          kind: forcedKind || 'note',
        })
      }
      onSaved?.()
    } finally {
      setSaving(false)
    }
  }

  const handleSaveManual = async (e) => {
    e.preventDefault()
    const cleanTitle = manualTitle.trim()
    if (!cleanTitle || saving) return
    setSaving(true)
    try {
      await onAddResource?.({
        title: cleanTitle,
        notes: manualNotes.trim() || undefined,
        kind: manualKind,
      })
      onSaved?.()
    } finally {
      setSaving(false)
    }
  }

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0]
    if (!file || saving) return
    setSaving(true)
    try {
      const uploaded = await api.upload(file)
      await onAddResource?.({
        title: file.name,
        kind: file.type.startsWith('image/') ? 'image' : 'file',
        notes: uploaded?.path ? `Uploaded file: ${uploaded.path}` : undefined,
      })
      onSaved?.()
    } catch (err) {
      toast?.(`Upload failed: ${err.message}`, 'error')
    } finally {
      setSaving(false)
      e.target.value = ''
    }
  }

  const durationStr = formatDuration(detected?.duration_seconds || detected?.duration)
  const kindLabel = getKindLabel(activeKind)

  return (
    <div
      className="pc-lib-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={viewMode === 'more' ? 'More ways to add' : 'New save'}
      onClick={onClose}
    >
      <div
        className={`pc-lib-glass ${viewMode === 'more' ? 'pc-lib-modal-660' : 'pc-lib-modal-600'}`}
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={fileInputRef}
          type="file"
          style={{ display: 'none' }}
          onChange={handleFileUpload}
        />

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 18,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {viewMode !== 'main' ? (
              <button
                type="button"
                className="pc-lib-btn pc-lib-btn--icon"
                style={{ width: 32, height: 32 }}
                aria-label="Back"
                onClick={() => setViewMode('main')}
              >
                <PcIcon name="arrow-left" size={15} />
              </button>
            ) : null}
            <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, letterSpacing: '-0.02em' }}>
              {viewMode === 'more'
                ? 'More ways to add'
                : viewMode === 'manual'
                  ? `New ${getKindLabel(manualKind)}`
                  : 'New save'}
            </h2>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            {viewMode === 'main' ? (
              <button
                type="button"
                className="pc-lib-btn pc-lib-btn--soft"
                style={{ height: 32 }}
                onClick={handlePasteFromClipboard}
              >
                <PcIcon name="copy" size={15} />
                <span>Paste</span>
              </button>
            ) : null}
            <button
              type="button"
              aria-label="Close"
              className="pc-lib-btn pc-lib-btn--icon"
              style={{ width: 32, height: 32 }}
              onClick={onClose}
            >
              <PcIcon name="close" size={16} />
            </button>
          </div>
        </div>

        {viewMode === 'more' ? (
          <>
            <div style={{ marginBottom: 10 }}>
              <div
                className="pc-lib-mono"
                style={{
                  fontSize: 11,
                  fontWeight: 500,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  color: 'var(--mute2)',
                }}
              >
                Save a link as
              </div>
            </div>
            <div className="pc-lib-create-grid-5">
              {LINK_AS_TYPES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className="pc-lib-create-tile pc-lib-create-tile--72 pc-lib-focus"
                  onClick={() => {
                    setForcedKind(t.id)
                    setViewMode('main')
                    setTimeout(() => inputRef.current?.focus(), 40)
                  }}
                >
                  <span style={{ color: 'var(--blue-ink)', display: 'inline-flex' }}>
                    <PcIcon name={t.icon} size={19} strokeWidth={1.9} />
                  </span>
                  <span>{t.label}</span>
                </button>
              ))}
            </div>

            <div style={{ margin: '20px 0 10px' }}>
              <div
                className="pc-lib-mono"
                style={{
                  fontSize: 11,
                  fontWeight: 500,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  color: 'var(--mute2)',
                }}
              >
                Capture
              </div>
            </div>
            <div className="pc-lib-create-grid-4">
              <button
                type="button"
                className="pc-lib-create-tile pc-lib-create-tile--72 pc-lib-focus"
                onClick={() => fileInputRef.current?.click()}
              >
                <span style={{ color: 'var(--blue-ink)', display: 'inline-flex' }}>
                  <PcIcon name="folder" size={19} strokeWidth={1.9} />
                </span>
                <span>Import image</span>
              </button>
              <button
                type="button"
                className="pc-lib-create-tile pc-lib-create-tile--72 pc-lib-focus"
                onClick={() => fileInputRef.current?.click()}
              >
                <span style={{ color: 'var(--blue-ink)', display: 'inline-flex' }}>
                  <PcIcon name="download" size={19} strokeWidth={1.9} />
                </span>
                <span>Import file</span>
              </button>
            </div>
          </>
        ) : viewMode === 'manual' ? (
          <form onSubmit={handleSaveManual} style={{ display: 'grid', gap: 12 }}>
            <input
              type="text"
              value={manualTitle}
              onChange={(e) => setManualTitle(e.target.value)}
              placeholder={`${getKindLabel(manualKind)} title…`}
              autoFocus
              style={{
                height: 40,
                padding: '0 12px',
                borderRadius: 8,
                border: '1px solid var(--line)',
                background: 'var(--surf2)',
                color: 'var(--ink)',
                fontSize: 14,
                fontWeight: 600,
                outline: 'none',
              }}
            />
            <textarea
              value={manualNotes}
              onChange={(e) => setManualNotes(e.target.value)}
              placeholder="Notes or details (optional)…"
              rows={4}
              style={{
                padding: 12,
                borderRadius: 8,
                border: '1px solid var(--line)',
                background: 'var(--surf2)',
                color: 'var(--ink)',
                fontSize: 13.5,
                lineHeight: '20px',
                fontFamily: 'inherit',
                resize: 'vertical',
                outline: 'none',
              }}
            />
            <button
              type="submit"
              className="pc-lib-btn pc-lib-btn--primary"
              style={{ width: '100%', height: 42, fontSize: 14 }}
              disabled={saving || !manualTitle.trim()}
            >
              {saving ? 'Saving…' : `Save ${getKindLabel(manualKind)}`}
            </button>
          </form>
        ) : (
          <>
            {detected ? (
              <>
                <div className="pc-lib-detect-card">
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 12,
                      fontWeight: 600,
                      color: 'var(--blue-ink)',
                    }}
                  >
                    <PcIcon name="link" size={13} />
                    <span>{detecting ? 'Detecting link…' : 'Link ready to save'}</span>
                  </div>

                  <div style={{ display: 'flex', gap: 14, marginTop: 12 }}>
                    <div
                      style={{
                        position: 'relative',
                        flex: 'none',
                        width: 140,
                        height: 80,
                        borderRadius: 5,
                        background: getKindTint(activeKind),
                        color: 'var(--mute2)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        overflow: 'hidden',
                      }}
                    >
                      {detected.thumbnail_url ? (
                        <img
                          src={detected.thumbnail_url}
                          alt=""
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          onError={(e) => {
                            e.currentTarget.style.display = 'none'
                          }}
                        />
                      ) : (
                        <PcIcon name={getKindIcon(activeKind)} size={26} strokeWidth={1.5} />
                      )}
                      {durationStr ? (
                        <span className="pc-lib-glass-dark pc-lib-mono pc-lib-duration">
                          {durationStr}
                        </span>
                      ) : null}
                    </div>

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          height: 22,
                          padding: '0 9px',
                          borderRadius: 6,
                          background: 'var(--soft)',
                          color: 'var(--blue-ink)',
                          fontSize: 12,
                          fontWeight: 600,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {kindLabel} · {forcedKind ? 'selected' : 'detected'}
                      </span>
                      <div
                        className="pc-lib-clamp2"
                        style={{ marginTop: 8, fontSize: 15, fontWeight: 700, lineHeight: '20px' }}
                      >
                        {detected.title || detected.url}
                      </div>
                      <div
                        className="pc-lib-clamp1"
                        style={{ marginTop: 3, fontSize: 12, color: 'var(--mute)' }}
                      >
                        {detected.source || getItemDomain(detected.url)}
                        {detected.author ? ` · ${detected.author}` : ''}
                      </div>
                    </div>
                  </div>

                  {detected.suggested_collection ? (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        marginTop: 12,
                        fontSize: 12.5,
                        color: 'var(--mute)',
                      }}
                    >
                      <PcIcon name="folder" size={14} />
                      <span>{detected.suggested_collection}</span>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          height: 22,
                          padding: '0 9px',
                          borderRadius: 6,
                          background: 'var(--soft)',
                          color: 'var(--blue-ink)',
                          fontSize: 12,
                          fontWeight: 600,
                        }}
                      >
                        Suggested
                      </span>
                    </div>
                  ) : null}

                  {detectError ? (
                    <div style={{ marginTop: 8, fontSize: 12, color: 'var(--mute)' }}>
                      {detectError}
                    </div>
                  ) : null}
                </div>

                <div className="pc-lib-url-input-wrap">
                  <input
                    ref={inputRef}
                    type="text"
                    className="pc-lib-url-input"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="Paste a URL or note…"
                    aria-label="URL or note"
                  />
                </div>

                <div style={{ marginTop: 14 }}>
                  <button
                    type="button"
                    className="pc-lib-btn pc-lib-btn--primary"
                    style={{ width: '100%', height: 42, fontSize: 14 }}
                    onClick={handleSaveDetected}
                    disabled={saving || detecting}
                  >
                    {saving ? 'Saving…' : `Save as ${kindLabel}`}
                  </button>
                </div>
              </>
            ) : (
              <div className="pc-lib-drop-zone">
                <div
                  style={{
                    display: 'inline-flex',
                    width: 44,
                    height: 44,
                    borderRadius: 12,
                    background: 'var(--soft)',
                    color: 'var(--blue-ink)',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <PcIcon name="link" size={21} />
                </div>
                <div
                  style={{
                    margin: '12px auto 0',
                    fontSize: 13.5,
                    lineHeight: '20px',
                    color: 'var(--mute)',
                    maxWidth: 400,
                  }}
                >
                  Paste a link and Amethyst picks the type, title, cover and collection for you.
                </div>

                <div className="pc-lib-url-input-wrap" style={{ maxWidth: 460, margin: '14px auto 0' }}>
                  <input
                    ref={inputRef}
                    type="text"
                    className="pc-lib-url-input"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && urlInput.trim()) {
                        e.preventDefault()
                        handleSaveDetected()
                      }
                    }}
                    placeholder={
                      forcedKind
                        ? `Paste a ${getKindLabel(forcedKind).toLowerCase()} URL…`
                        : 'Paste a URL or type a quick note…'
                    }
                    aria-label="URL or note"
                  />
                  {urlInput.trim() ? (
                    <button
                      type="button"
                      className="pc-lib-btn pc-lib-btn--primary"
                      style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                      onClick={handleSaveDetected}
                      disabled={saving}
                    >
                      Save
                    </button>
                  ) : null}
                </div>

                <div
                  style={{
                    marginTop: 12,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: 12,
                    color: 'var(--mute)',
                  }}
                >
                  <span>Press</span>
                  <span
                    className="pc-lib-mono"
                    style={{
                      padding: '2px 7px',
                      borderRadius: 5,
                      background: 'var(--surf3)',
                      color: 'var(--ink)',
                    }}
                  >
                    Ctrl+V
                  </span>
                  <span>to paste a link</span>
                </div>
              </div>
            )}

            <div style={{ margin: '22px 0 10px' }}>
              <div
                className="pc-lib-mono"
                style={{
                  fontSize: 11,
                  fontWeight: 500,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  color: 'var(--mute2)',
                }}
              >
                Or create something new
              </div>
            </div>

            <div className="pc-lib-create-grid-4">
              {CREATE_TYPES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className="pc-lib-create-tile pc-lib-focus"
                  onClick={() => {
                    setManualKind(t.id)
                    setViewMode('manual')
                  }}
                >
                  <span style={{ color: 'var(--blue-ink)', display: 'inline-flex' }}>
                    <PcIcon name={t.icon} size={19} strokeWidth={1.9} />
                  </span>
                  <span>{t.label}</span>
                </button>
              ))}
              <button
                type="button"
                className="pc-lib-create-tile pc-lib-focus"
                onClick={() => setViewMode('more')}
              >
                <span style={{ color: 'var(--blue-ink)', display: 'inline-flex' }}>
                  <PcIcon name="more" size={19} strokeWidth={1.9} />
                </span>
                <span>More</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

