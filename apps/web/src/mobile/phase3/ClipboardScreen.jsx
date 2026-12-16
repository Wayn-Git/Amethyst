import { useEffect, useMemo, useState } from 'react'
import { Check, Clipboard, Image as ImageIcon, Link2, Lock, Pin, Search, Send, Trash2, X } from 'lucide-react'
import { copyText } from '../../api.js'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { Phase3SkyShell } from './Phase3Chrome.jsx'

export default function ClipboardScreen({
  pcName = 'cavelinux',
  pcConnected,
  clips = [],
  clipsLocked = false,
  bankingPause = false,
  onBack,
  onDone,
  onSendClip,
  onTogglePin,
  onDeleteClip,
  onRequestClearAll,
  onUnlockClips,
  onToast,
}) {
  const [query, setQuery] = useState('')
  const [draftText, setDraftText] = useState('')
  const [debounced, setDebounced] = useState('')
  const [copiedId, setCopiedId] = useState(null)
  const [detailClip, setDetailClip] = useState(null)

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim().toLowerCase()), 120)
    return () => clearTimeout(t)
  }, [query])

  const sortedClips = useMemo(() => {
    const filtered = clips.filter((c) => {
      if (!debounced) return true
      if (c.type === 'image') {
        return `${c.fileName || ''} ${c.sourceDevice || ''}`.toLowerCase().includes(debounced)
      }
      return `${c.preview || ''} ${c.displayLabel || ''} ${c.fullValue || ''} ${c.sourceDevice || ''}`
        .toLowerCase()
        .includes(debounced)
    })
    return [...filtered].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
  }, [clips, debounced])

  const imageClips = sortedClips.filter((c) => c.type === 'image')
  const textClips = sortedClips.filter((c) => c.type !== 'image')

  const handleCopy = async (clip) => {
    const text = clip.fullValue || clip.preview || ''
    await copyText(text)
    setCopiedId(clip.id)
    setTimeout(() => setCopiedId((prev) => (prev === clip.id ? null : prev)), 1200)
    onToast(clip.type === 'image' ? 'Image clip copied' : 'Copied to clipboard')
  }

  const handleSendDraft = async () => {
    const value = draftText.trim()
    if (!value) {
      await onSendClip?.('')
      return
    }
    await onSendClip?.(value)
    setDraftText('')
  }

  return (
    <Phase3SkyShell
      title="Clipboard history"
      subtitle="Last 50 clips, encrypted on this phone"
      onBack={onBack}
      screenName="clipboard"
      footer={
        <footer className="m3-bottom-bar">
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--danger-soft"
            disabled={clips.length === 0}
            onClick={() => onRequestClearAll(clips.length)}
          >
            Clear history
          </AppButton>
          <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={onDone}>
            Done
          </AppButton>
        </footer>
      }
    >
      {onSendClip && (
        <div style={{ display: 'flex', gap: 8, flex: 'none', alignItems: 'center' }}>
          <Input
            className="m2-input m3-shell-input"
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSendDraft()
            }}
            placeholder={`Send text to ${pcName} clipboard`}
            aria-label={`Send text to ${pcName} clipboard`}
            style={{ flex: 1 }}
          />
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--blue"
            style={{ flex: 'none', minHeight: 48, padding: '0 14px' }}
            onClick={handleSendDraft}
          >
            <Send size={15} strokeWidth={2} />
            <span>{draftText.trim() ? 'Send' : 'Paste'}</span>
          </AppButton>
        </div>
      )}

      <div className="m3-search-wrap">
        <Input
          className="m2-input m3-shell-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search clipboard history"
          aria-label="Search clipboard history"
          style={{ paddingRight: query ? 48 : 16 }}
        />
        {query && (
          <AppButton
            variant="plain"
            className="m3-search-clear"
            aria-label="Clear search"
            onClick={() => {
              setQuery('')
              setDebounced('')
            }}
          >
            <X size={16} strokeWidth={2} />
          </AppButton>
        )}
      </div>

      {bankingPause && (
        <div className="m3-banner m3-banner--info" role="status">
          <Lock size={18} strokeWidth={1.8} color="#0A5FE0" style={{ flex: 'none' }} />
          <span className="m3-banner-copy">
            <b>Banking pause is on</b>
            <span>Password managers and banking apps are excluded from capture.</span>
          </span>
        </div>
      )}

      {!pcConnected && (
        <div className="m3-banner m3-banner--warn" role="status">
          <Clipboard size={18} strokeWidth={1.8} color="#8A5A00" style={{ flex: 'none' }} />
          <span className="m3-banner-copy">
            <b>{pcName} is offline</b>
            <span>Local encrypted clips stay available; sync resumes when reconnected.</span>
          </span>
        </div>
      )}

      {clipsLocked ? (
        <div className="m2-group m3-group" style={{ padding: 20, textAlign: 'center' }}>
          <Lock size={24} strokeWidth={1.8} color="#0A5FE0" style={{ margin: '0 auto 8px' }} />
          <p style={{ fontSize: 15, fontWeight: 600 }}>Encryption key locked</p>
          <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
            Unlock your OS keystore to view clipboard history.
          </p>
          <AppButton variant="plain" className="m3-btn m3-btn--primary" style={{ marginTop: 12 }} onClick={onUnlockClips}>
            Unlock clips
          </AppButton>
        </div>
      ) : clips.length === 0 ? (
        <div className="m2-group m3-group" style={{ padding: 22, textAlign: 'center' }}>
          <Clipboard size={24} strokeWidth={1.8} color="#5B6270" style={{ margin: '0 auto 8px' }} />
          <p style={{ fontSize: 15, fontWeight: 600 }}>No clipboard history</p>
          <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
            Copy something on this phone or {pcName} to see it here.
          </p>
        </div>
      ) : sortedClips.length === 0 ? (
        <div className="m2-group m3-group" style={{ padding: 22, textAlign: 'center' }}>
          <Search size={24} strokeWidth={1.8} color="#5B6270" style={{ margin: '0 auto 8px' }} />
          <p style={{ fontSize: 15, fontWeight: 600 }}>No matching clips</p>
          <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
            Try another keyword or clear your search.
          </p>
        </div>
      ) : (
        <>
          {imageClips.map((clip) => (
            <div key={clip.id} className="m3-clip-card">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <p style={{ fontSize: 12, color: '#5B6270' }}>{clip.timeLabel}</p>
                {clip.pinned && (
                  <span style={{ fontSize: 11, fontWeight: 600, color: '#0A5FE0', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <Pin size={12} strokeWidth={2} /> Pinned
                  </span>
                )}
              </div>
              <div
                className="m3-clip-preview"
                style={{ height: clip.height || 100, background: clip.tint || '#E3ECF9' }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <ImageIcon size={18} strokeWidth={1.8} color="#0A5FE0" />
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{clip.fileName || clip.preview}</span>
                </span>
                <span style={{ fontSize: 11, color: '#3D4450' }}>Encrypted preview</span>
              </div>
              <div className="m3-action-row">
                <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={() => handleCopy(clip)}>
                  {copiedId === clip.id ? (
                    <>
                      <Check size={16} strokeWidth={2.2} />
                      <span>Copied</span>
                    </>
                  ) : (
                    'Copy'
                  )}
                </AppButton>
                <AppButton
                  variant="plain"
                  className={`m3-btn ${clip.pinned ? 'm3-btn--blue-soft' : 'm3-btn--secondary'}`}
                  aria-pressed={Boolean(clip.pinned)}
                  onClick={() => onTogglePin(clip.id)}
                >
                  {clip.pinned ? 'Pinned' : 'Pin'}
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m3-btn m3-btn--secondary"
                  onClick={() => onDeleteClip(clip.id)}
                >
                  Delete
                </AppButton>
              </div>
            </div>
          ))}

          {textClips.length > 0 && (
            <div className="m2-group m3-group">
              {textClips.map((clip) => (
                <div key={clip.id} className="m2-row">
                  <AppButton
                    variant="plain"
                    style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 14, textAlign: 'left' }}
                    onClick={() => setDetailClip(clip)}
                  >
                    <span className="m2-row-ic">
                      {clip.type === 'link' ? <Link2 size={18} strokeWidth={1.8} /> : <Clipboard size={18} strokeWidth={1.8} />}
                    </span>
                    <span className="m2-row-copy">
                      <b style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {clip.displayLabel || clip.preview}
                      </b>
                      <span>
                        {clip.pinned ? 'Pinned · ' : ''}
                        {clip.timeLabel}
                      </span>
                    </span>
                  </AppButton>
                  <AppButton
                    variant="plain"
                    className="m3-row-trail m3-row-trail--muted"
                    aria-label={clip.pinned ? `Unpin ${clip.preview}` : `Pin ${clip.preview}`}
                    aria-pressed={Boolean(clip.pinned)}
                    onClick={() => onTogglePin(clip.id)}
                  >
                    <Pin size={15} strokeWidth={1.8} color={clip.pinned ? '#0A5FE0' : '#5B6270'} />
                  </AppButton>
                  <AppButton variant="plain" className="m3-row-trail" onClick={() => handleCopy(clip)}>
                    {copiedId === clip.id ? 'Copied' : 'Copy'}
                  </AppButton>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {detailClip && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Clip detail">
          <div className="m3-modal-sheet">
            <p style={{ fontSize: 12, color: '#5B6270' }}>{detailClip.timeLabel}</p>
            <p className="m2-selectable" style={{ fontSize: 15, fontWeight: 500, lineHeight: 1.5 }}>
              {detailClip.fullValue || detailClip.preview}
            </p>
            <div className="m3-action-row">
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                onClick={() => {
                  onTogglePin(detailClip.id)
                  setDetailClip(null)
                }}
              >
                {detailClip.pinned ? 'Unpin' : 'Pin'}
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                onClick={() => {
                  onDeleteClip(detailClip.id)
                  setDetailClip(null)
                }}
              >
                <Trash2 size={15} strokeWidth={1.8} />
                <span>Delete</span>
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--primary"
                onClick={() => {
                  handleCopy(detailClip)
                  setDetailClip(null)
                }}
              >
                Copy
              </AppButton>
            </div>
            <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => setDetailClip(null)}>
              Close
            </AppButton>
          </div>
        </div>
      )}
    </Phase3SkyShell>
  )
}

