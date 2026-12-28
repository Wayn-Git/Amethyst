import { useEffect, useMemo, useRef, useState } from 'react'
import { appendAuthToken, api, getBase } from '../../api'
import { confirm } from '../../components/ui/confirmStore.js'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState, Switch } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import ClipCard from './PhoneHubClipCard.jsx'
import {
  formatClockTime,
  formatNotifyTime,
  formatSize,
} from './phonehubUtils.js'

const KIND_ICONS = {
  image: 'file_image',
  video: 'file_video',
  audio: 'file_audio',
  code: 'file_code',
  archive: 'file_archive',
  app: 'package',
  doc: 'file_text',
  file: 'file',
}

function inferKind(kind, mime = '', name = '') {
  if (kind && KIND_ICONS[kind] && kind !== 'file') return kind
  const m = String(mime || '').toLowerCase()
  const lower = String(name || '').toLowerCase()
  if (m.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg|heic|heif|avif)$/.test(lower)) return 'image'
  if (m.startsWith('video/') || /\.(mp4|mov|mkv|webm|avi|m4v)$/.test(lower)) return 'video'
  if (m.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac|aac|opus)$/.test(lower)) return 'audio'
  if (/\.(zip|tar|gz|7z|rar|bz2|xz)$/.test(lower)) return 'archive'
  if (/\.(apk|exe|msi|deb|rpm|dmg|appimage)$/.test(lower)) return 'app'
  if (/\.(js|jsx|ts|tsx|py|json|md|yml|yaml|toml|css|html|xml|sh|java|kt|rs|go|c|cpp|h|sql)$/.test(lower)) return 'code'
  if (/\.(pdf|txt|csv|log|doc|docx|rtf|odt)$/.test(lower)) return 'doc'
  return 'file'
}

function toEpochMs(value) {
  const n = Number(value || 0)
  if (!Number.isFinite(n) || n <= 0) return 0
  return n < 1e12 ? n * 1000 : n
}

function FileThumb({ thumbUrl, kind, mime, name }) {
  const [failed, setFailed] = useState(false)
  const resolvedKind = inferKind(kind, mime, name)
  if (thumbUrl && !failed) {
    return (
      <img
        src={thumbUrl}
        alt=""
        className="phx-file-thumb"
        loading="lazy"
        onError={() => setFailed(true)}
      />
    )
  }
  return (
    <span className="phx-file-row-ico">
      <Icon name={KIND_ICONS[resolvedKind] || 'file'} size={17} />
    </span>
  )
}

function UploadProgressBanner({ progress }) {
  if (!progress?.active) return null
  const pct = Math.max(0, Math.min(100, Number(progress.pct || 0)))
  const countLabel = progress.total > 1 ? ` (${Math.min(progress.done + 1, progress.total)}/${progress.total})` : ''
  return (
    <div className="phx-upload-prog" role="status" aria-live="polite">
      <div className="phx-upload-prog-head">
        <b>Uploading {progress.currentName || 'file'}{countLabel}</b>
        <span className="phx-mut">{pct}%</span>
      </div>
      <div className="phx-upload-prog-track" aria-hidden="true">
        <div className="phx-upload-prog-fill" style={{ transform: `scaleX(${pct / 100})` }} />
      </div>
    </div>
  )
}

function FilePreviewModal({ target, onClose, onSendToPhone, hasDevice, sending }) {
  const [meta, setMeta] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState('')

  const scope = target?.scope || 'files'
  const file = target?.file || null
  const fileName = file?.name || ''

  useEffect(() => {
    if (!fileName) return undefined
    let cancelled = false
    setLoading(true)
    setLoadErr('')
    setMeta(null)
    api.get(`/remote/${scope}/preview/${encodeURIComponent(fileName)}`)
      .then((res) => {
        if (!cancelled) {
          setMeta(res || null)
          setLoading(false)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadErr(err?.message || 'Could not load preview metadata')
          setLoading(false)
        }
      })
    return () => { cancelled = true }
  }, [fileName, scope])

  useEffect(() => {
    if (!target) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, target])

  if (!target || !file) return null

  const inlineUrl = appendAuthToken(`${getBase()}/remote/${scope}/download/${encodeURIComponent(file.name)}?inline=true`)
  const downloadUrl = appendAuthToken(`${getBase()}/remote/${scope}/download/${encodeURIComponent(file.name)}`)
  const previewType = meta?.previewType || inferKind(file.kind, file.mime, file.name)
  const isPdf = meta?.ext === 'pdf' || meta?.mime === 'application/pdf' || /\.pdf$/i.test(file.name)
  const resolvedKind = inferKind(meta?.kind || file.kind, meta?.mime || file.mime, file.name)

  return (
    <div
      className="phx-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${file.name}`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose?.() }}
    >
      <div className="phx-modal is-wide">
        <div className="phx-modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <span className="phx-ico"><Icon name={KIND_ICONS[resolvedKind] || 'file'} size={17} /></span>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.name}</h2>
              <span className="phx-mut">
                {[meta?.size_human || formatSize(file.size_bytes ?? file.size), meta?.mime || file.mime].filter(Boolean).join(' · ') || 'Ready'}
              </span>
            </div>
          </div>
          <div className="phx-row-actions">
            {hasDevice && onSendToPhone && (
              <button
                type="button"
                className="phx-p"
                disabled={sending}
                onClick={() => onSendToPhone(file, scope)}
              >
                <Icon name="send" size={14} /> {sending ? 'Sending…' : 'Send to phone'}
              </button>
            )}
            <a href={downloadUrl} download={file.name} className="phx-b">
              <Icon name="download" size={14} /> Download
            </a>
            <button type="button" className="phx-b" aria-label="Close preview" onClick={onClose}>
              <Icon name="x" size={14} /> Close
            </button>
          </div>
        </div>

        <div className="phx-preview-stage">
          {loading ? (
            <p className="phx-mut">Loading preview…</p>
          ) : previewType === 'image' ? (
            <img
              src={inlineUrl}
              alt={file.name}
              style={{ maxWidth: '100%', maxHeight: '55vh', objectFit: 'contain', borderRadius: 8 }}
            />
          ) : previewType === 'video' ? (
            <video
              src={inlineUrl}
              controls
              playsInline
              style={{ maxWidth: '100%', maxHeight: '55vh', borderRadius: 8 }}
            />
          ) : previewType === 'audio' ? (
            <audio src={inlineUrl} controls style={{ width: '100%', maxWidth: 520 }} />
          ) : previewType === 'text' && typeof meta?.text === 'string' ? (
            <div style={{ width: '100%' }}>
              <pre className="phx-preview-code">{meta.text || '(Empty file)'}</pre>
              {meta.truncated && (
                <p className="phx-mut" style={{ marginTop: 8 }}>Showing first 64 KB. Download the file for the complete contents.</p>
              )}
            </div>
          ) : isPdf ? (
            <iframe
              title={file.name}
              src={inlineUrl}
              style={{ width: '100%', height: '54vh', border: 0, borderRadius: 8, background: '#fff' }}
            />
          ) : (
            <div style={{ textAlign: 'center', padding: 16 }}>
              <p className="phx-mut" style={{ marginBottom: 10 }}>
                {loadErr || 'Inline preview is unavailable for this file type.'}
              </p>
              <a href={downloadUrl} download={file.name} className="phx-p">
                <Icon name="download" size={14} /> Download {file.name}
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

const RETENTION_OPTIONS = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
]

function ClipboardTab({ setError }) {
  const ctx = usePhoneHub()
  const {
    clips, uiPrefs, updateUiPrefs, clearClipHistory, sendPcClipboardToPhone,
    sendToPhoneClipboard, refreshClipboards, activeDevice, online,
  } = ctx
  const [search, setSearch] = useState('')
  const [sendText, setSendText] = useState('')
  const [sending, setSending] = useState(false)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return clips
    return clips.filter((c) => `${c.text} ${c.kind} ${c.source}`.toLowerCase().includes(q))
  }, [clips, search])

  const handleSend = async (e) => {
    e.preventDefault()
    const clean = sendText.trim()
    if (!clean || sending) return
    setSending(true)
    try {
      await sendToPhoneClipboard(clean)
      setSendText('')
    } catch (err) {
      setError(err.message || 'Could not send text to phone clipboard')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="phx-share-split">
      <section className="phx-share-main" aria-label="Clipboard history">
        <div className="phx-share-sec-head">
          <h2>History</h2>
          <span className="phx-sync-ts">{filtered.length} {filtered.length === 1 ? 'clip' : 'clips'}</span>
        </div>

        <div className="phx-search-wrap phx-share-search">
          <Icon name="search" size={16} />
          <input
            className="phx-srch"
            aria-label="Search clips"
            placeholder="Search clips"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button type="button" className="phx-ib is-sm phx-search-clear" aria-label="Clear search" onClick={() => setSearch('')}>
              <Icon name="x" size={14} />
            </button>
          )}
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            compact
            icon="clipboard"
            title={search ? 'No matching clips' : 'Clipboard is empty'}
            text={search ? 'Try a different word or source.' : 'Copy text on this PC or your phone and it appears here.'}
          />
        ) : (
          <div className="phx-clips phx-share-clips-grid">
            {filtered.map((clip) => <ClipCard key={clip.id} clip={clip} />)}
          </div>
        )}
      </section>

      <aside className="phx-share-aside" aria-label="Clipboard options">
        <div className="phx-bcard phx-aside-info-card">
          <div className="phx-aside-card-head">
            <h2>Send to phone</h2>
            <button type="button" className="phx-b phx-btn-sm" onClick={refreshClipboards}>
              <Icon name="refresh" size={13} /> Refresh
            </button>
          </div>
          <form onSubmit={handleSend} className="phx-share-clip-form">
            <textarea
              className="phx-inp"
              rows={3}
              aria-label="Text to send to phone clipboard"
              placeholder="Paste text or a link for the phone clipboard"
              value={sendText}
              onChange={(e) => setSendText(e.target.value)}
            />
            <div className="phx-acts" style={{ width: '100%' }}>
              <button
                type="submit"
                className="phx-p phx-btn-sm"
                style={{ flex: 1 }}
                disabled={!sendText.trim() || sending || !activeDevice || !online}
              >
                {sending ? 'Sending…' : 'Send to phone'}
              </button>
              <button
                type="button"
                className="phx-b phx-btn-sm"
                disabled={!activeDevice || !online}
                onClick={() => sendPcClipboardToPhone()}
              >
                Send PC clipboard
              </button>
            </div>
          </form>
        </div>

        <div className="phx-bcard phx-options-card">
          <div className="phx-opt-row">
            <div className="phx-opt-txt">
              <b>Keep clipboard history</b>
              <span>Stores recent clips locally on this PC</span>
            </div>
            <Switch
              label="Keep clipboard history"
              checked={Boolean(uiPrefs.clipboardHistory)}
              onChange={(next) => updateUiPrefs({ clipboardHistory: next })}
            />
          </div>
          <div className="phx-opt-row is-divided">
            <div className="phx-opt-txt">
              <b>History entries</b>
              <span className="phx-mono-caption">{clips.length} stored on this device</span>
            </div>
            <button type="button" className="phx-b phx-btn-sm" disabled={clips.length === 0} onClick={clearClipHistory}>
              Clear history
            </button>
          </div>
        </div>
      </aside>
    </div>
  )
}

function TransfersTab({ setNotice, setError }) {
  const ctx = usePhoneHub()
  const {
    activeDevice,
    transfers,
    refreshTransfers,
    uploadFiles,
    triggerUpload,
    uploadProgress,
    sendLinkToPhone,
    sendFileToPhone,
    copyTransferToSynced,
    openTransfersFolder,
    online,
  } = ctx
  const [dragOver, setDragOver] = useState(false)
  const [link, setLink] = useState('')
  const [query, setQuery] = useState('')
  const [uploading, setUploading] = useState(false)
  const [sendingLink, setSendingLink] = useState(false)
  const [busyKey, setBusyKey] = useState('')
  const [previewTarget, setPreviewTarget] = useState(null)

  useEffect(() => {
    Promise.resolve().then(() => refreshTransfers?.())
  }, [refreshTransfers])

  const filteredTransfers = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return transfers
    return transfers.filter((f) => (
      String(f?.name || '').toLowerCase().includes(q)
      || String(f?.kind || '').toLowerCase().includes(q)
      || String(f?.ext || '').toLowerCase().includes(q)
    ))
  }, [query, transfers])

  const handleFiles = async (fileList) => {
    const files = Array.from(fileList || [])
    if (files.length === 0) return
    setUploading(true)
    try {
      await uploadFiles?.(files)
    } catch (err) {
      setError(err.message || 'Upload failed')
    } finally {
      setUploading(false)
    }
  }

  const handleLink = async (e) => {
    e.preventDefault()
    const clean = link.trim()
    if (!clean || sendingLink) return
    setSendingLink(true)
    try {
      await sendLinkToPhone(clean)
      setLink('')
    } catch (err) {
      setError(err.message || 'Could not send link to phone')
    } finally {
      setSendingLink(false)
    }
  }

  const handleSendToPhone = async (file, scope = 'files') => {
    if (!file?.name) return
    const key = `send:${file.name}`
    setBusyKey(key)
    try {
      await sendFileToPhone?.({
        url: `/api/remote/${scope}/download/${encodeURIComponent(file.name)}`,
        name: file.name,
        mime: file.mime || 'application/octet-stream',
        overwrite: true,
      })
    } catch (err) {
      setError(err.message || 'Could not send file to phone')
    } finally {
      setBusyKey('')
    }
  }

  const handleCopyToSynced = async (file) => {
    if (!file?.name) return
    const key = `copy:${file.name}`
    setBusyKey(key)
    try {
      await copyTransferToSynced?.(file.name)
    } catch (err) {
      setError(err.message || 'Could not add file to Synced folder')
    } finally {
      setBusyKey('')
    }
  }

  const handleDelete = async (filename) => {
    const ok = await confirm({
      title: 'Delete transferred file?',
      description: `Remove "${filename}" from Amethyst Transfers on this PC.`,
      confirmLabel: 'Delete file',
      tone: 'danger',
    })
    if (!ok) return
    try {
      await api.remoteDeleteFile(filename)
      setNotice(`Deleted ${filename}`)
      refreshTransfers?.()
    } catch (err) {
      setError(err.message || 'Delete failed')
    }
  }

  const hasConnectedPhone = Boolean(activeDevice && online)

  return (
    <div className="phx-share-split">
      <section className="phx-share-main" aria-label="Transfers">
        <button
          type="button"
          className={`phx-drop phx-share-drop${dragOver ? ' is-over' : ''}`}
          onClick={triggerUpload}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            handleFiles(e.dataTransfer?.files)
          }}
        >
          <span>{uploading ? 'Uploading…' : 'Drop files here'}</span>
          <span className="phx-mut">or click to choose files for this PC and your phone</span>
        </button>

        <UploadProgressBanner progress={uploadProgress?.target === 'transfers' ? uploadProgress : null} />

        <form onSubmit={handleLink} className="phx-share-inline-form">
          <input
            className="phx-inp"
            aria-label="Paste a link to send"
            placeholder="Paste a link to send"
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
          <button type="submit" className="phx-p phx-btn-sm" disabled={!link.trim() || sendingLink || !hasConnectedPhone}>
            {sendingLink ? 'Sending…' : 'Send link'}
          </button>
        </form>

        <div className="phx-share-inline-form">
          <input
            type="search"
            className="phx-inp"
            aria-label="Filter transfers by name or type"
            placeholder="Filter transfers by name or type"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="button"
            className="phx-b phx-btn-sm"
            onClick={() => openTransfersFolder?.().catch((err) => setError(err?.message || 'Could not open folder'))}
          >
            <Icon name="folder_open" size={14} /> Open folder
          </button>
        </div>

        <div className="phx-bcard phx-list-group-card">
          {filteredTransfers.length === 0 ? (
            <p className="phx-mut" style={{ padding: '18px 16px', margin: 0 }}>
              {transfers.length === 0
                ? 'No files yet. Files arrive here from the phone or when you send them.'
                : 'No transferred files match that filter.'}
            </p>
          ) : (
            filteredTransfers.map((file) => {
              const href = appendAuthToken(`${getBase()}/remote/files/download/${encodeURIComponent(file.name)}`)
              const thumbUrl = file.hasThumb
                ? appendAuthToken(`${getBase()}/remote/files/thumbnail/${encodeURIComponent(file.name)}?size=96`)
                : ''
              const kind = inferKind(file.kind, file.mime, file.name)
              const stamp = file.modified_at || (file.modified ? formatNotifyTime(toEpochMs(file.modified)) : '')
              const sendingThis = busyKey === `send:${file.name}`
              const copyingThis = busyKey === `copy:${file.name}`
              return (
                <div className="phx-file-row" key={file.name}>
                  <div className="phx-file-row-left">
                    <FileThumb thumbUrl={thumbUrl} kind={kind} mime={file.mime} name={file.name} />
                    <div className="phx-file-row-meta">
                      <div className="phx-file-name-line">
                        <b>{file.name}</b>
                        {kind !== 'file' && <span className="phx-chip-tag">{kind}</span>}
                      </div>
                      <span>
                        {[file.size_human || formatSize(file.size_bytes ?? file.size), stamp].filter(Boolean).join(' · ') || 'Ready'}
                      </span>
                    </div>
                  </div>
                  <div className="phx-file-row-acts">
                    <button
                      type="button"
                      className="phx-box-ib"
                      aria-label={`Preview ${file.name}`}
                      title="Preview file"
                      onClick={() => setPreviewTarget({ scope: 'files', file })}
                    >
                      <Icon name="eye" size={15} />
                    </button>
                    <button
                      type="button"
                      className="phx-b phx-btn-sm"
                      disabled={!hasConnectedPhone || Boolean(busyKey)}
                      title={hasConnectedPhone ? 'Save into phone Downloads/Amethyst' : 'Connect your phone first'}
                      onClick={() => handleSendToPhone(file, 'files')}
                    >
                      <Icon name="send" size={13} /> {sendingThis ? 'Sending…' : 'Send to phone'}
                    </button>
                    <button
                      type="button"
                      className="phx-b phx-btn-sm"
                      disabled={Boolean(busyKey)}
                      title="Copy to ~/Amethyst Synced"
                      onClick={() => handleCopyToSynced(file)}
                    >
                      <Icon name="folder_sync" size={13} /> {copyingThis ? 'Adding…' : 'Add to Synced'}
                    </button>
                    <a href={href} download={file.name} className="phx-b phx-btn-sm">
                      <Icon name="download" size={14} /> Download
                    </a>
                    <button
                      type="button"
                      className="phx-box-ib is-danger"
                      aria-label={`Delete ${file.name}`}
                      title="Delete from PC"
                      onClick={() => handleDelete(file.name)}
                    >
                      <Icon name="trash" size={15} />
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </section>

      <aside className="phx-share-aside" aria-label="Transfer options">
        <div className="phx-bcard phx-aside-info-card">
          <h2>Transfers</h2>
          <div className="phx-kv-list">
            <div><span>Save location</span><b>~/Downloads/Amethyst Transfers</b></div>
            <div><span>Files waiting</span><b>{transfers.length}</b></div>
            <div>
              <span>Phone link</span>
              <span className={`phx-bt-pill${hasConnectedPhone ? ' is-on' : ''}`}>
                {hasConnectedPhone ? 'Ready' : 'Offline'}
              </span>
            </div>
          </div>
          <p>
            Files dropped here upload to Transfers and can be pushed directly into your phone&apos;s Downloads/Amethyst folder or promoted into Synced folder.
          </p>
          <div className="phx-acts">
            <button type="button" className="phx-b phx-btn-sm" onClick={() => refreshTransfers?.()}>
              <Icon name="refresh" size={13} /> Refresh
            </button>
            <button type="button" className="phx-b phx-btn-sm" onClick={triggerUpload}>
              <Icon name="upload" size={13} /> Upload file
            </button>
            <button
              type="button"
              className="phx-b phx-btn-sm"
              onClick={() => openTransfersFolder?.().catch((err) => setError(err?.message || 'Could not open folder'))}
            >
              <Icon name="folder_open" size={13} /> Open folder
            </button>
          </div>
        </div>
      </aside>

      <FilePreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
        onSendToPhone={(file, scope) => handleSendToPhone(file, scope)}
        hasDevice={hasConnectedPhone}
        sending={Boolean(busyKey)}
      />
    </div>
  )
}

function SharedNoteRow({ note, onPin, onDelete, busy }) {
  const [open, setOpen] = useState(false)
  const fromPhone = note.source === 'phone'
  const stamp = formatClockTime(note.createdAt || note.updatedAt)
  return (
    <article className="phx-note-item">
      <div className="phx-note-left">
        <span className={`phx-note-avatar${fromPhone ? '' : ' is-out'}`} aria-hidden="true">
          {fromPhone ? 'P' : 'Y'}
        </span>
        <div className="phx-note-body-col">
          <div className="phx-note-meta-line">
            <b>{fromPhone ? 'Phone' : 'This PC'}</b>
            <span>{stamp}</span>
            {note.pinned && <span className="phx-chip-tag">Pinned</span>}
          </div>
          <p className="phx-note-text">{note.text}</p>
          {open && (
            <div className="phx-acts" style={{ marginTop: 6 }}>
              <button type="button" className="phx-b phx-btn-sm" disabled={busy} onClick={onPin}>
                <Icon name="pin" size={13} /> {note.pinned ? 'Unpin' : 'Pin'}
              </button>
              <button type="button" className="phx-b phx-btn-sm" disabled={busy} onClick={onDelete}>
                <Icon name="trash" size={13} /> Delete
              </button>
              <button type="button" className="phx-b phx-btn-sm" onClick={() => setOpen(false)}>Close</button>
            </div>
          )}
        </div>
      </div>
      <button
        type="button"
        className="phx-box-ib"
        aria-label={open ? 'Close note actions' : 'Note actions'}
        title="Note actions"
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="more" size={16} />
      </button>
    </article>
  )
}

function SharedChatTab({ setNotice, setError }) {
  const ctx = usePhoneHub()
  const { shared, sendSharedNote, refreshShared, toggleSharedNotePin, deleteSharedNote } = ctx
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [busyId, setBusyId] = useState('')
  const endRef = useRef(null)

  const notes = useMemo(() => {
    const list = Array.isArray(shared?.notes) ? [...shared.notes] : []
    return list.sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0))
  }, [shared?.notes])

  useEffect(() => {
    Promise.resolve().then(() => refreshShared?.())
  }, [refreshShared])

  useEffect(() => {
    if (endRef.current) endRef.current.scrollIntoView({ block: 'end' })
  }, [notes.length])

  const submit = async (e) => {
    e.preventDefault()
    const clean = draft.trim()
    if (!clean || sending) return
    setSending(true)
    try {
      await sendSharedNote(clean)
      setDraft('')
    } catch (err) {
      setError(err.message || 'Could not save note')
    } finally {
      setSending(false)
    }
  }

  const pinNote = async (note) => {
    setBusyId(note.id)
    try {
      await toggleSharedNotePin?.(note)
      setNotice?.(note.pinned ? 'Note unpinned' : 'Note pinned')
    } catch (err) {
      setError(err.message || 'Could not update note')
    } finally {
      setBusyId('')
    }
  }

  const deleteNote = async (note) => {
    setBusyId(note.id)
    try {
      await deleteSharedNote?.(note)
      setNotice?.('Note deleted')
    } catch (err) {
      setError(err.message || 'Could not delete note')
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className="phx-notes-wrap">
      <div className="phx-notes-top">
        <div className="phx-notes-head">
          <div className="phx-notes-head-left">
            <span className="phx-notes-head-avatar" aria-hidden="true">N</span>
            <div>
              <h2>Notes to this phone</h2>
              <span>Saved to the shared folder</span>
            </div>
          </div>
          <button
            type="button"
            className="phx-box-ib"
            aria-label="Refresh notes"
            title="Refresh notes"
            onClick={() => refreshShared?.()}
          >
            <Icon name="refresh" size={16} />
          </button>
        </div>

        <div className="phx-bcard phx-notes-stream" aria-label="Shared notes">
          {notes.length === 0 ? (
            <p className="phx-mut" style={{ padding: '18px 16px', margin: 0 }}>
              Write a note or paste a link. It is saved to your shared folder and copied to the phone clipboard when a phone is connected.
            </p>
          ) : (
            notes.map((note) => (
              <SharedNoteRow
                key={note.id}
                note={note}
                busy={busyId === note.id}
                onPin={() => pinNote(note)}
                onDelete={() => deleteNote(note)}
              />
            ))
          )}
          <span ref={endRef} />
        </div>
      </div>

      <form className="phx-notes-composer" onSubmit={submit}>
        <input
          className="phx-inp"
          aria-label="Write a note or paste a link"
          placeholder="Write a note or paste a link"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={32000}
        />
        <button
          type="submit"
          className="phx-p phx-notes-send"
          aria-label="Send note"
          title="Send note"
          disabled={sending || !draft.trim()}
        >
          <Icon name="send" size={17} />
        </button>
      </form>
    </div>
  )
}

function TimelineTab() {
  const ctx = usePhoneHub()
  const { timeline, uiPrefs, updateUiPrefs, clearTimeline, setNotice } = ctx
  const [search, setSearch] = useState('')

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return timeline
    return timeline.filter((row) => `${row.title} ${row.detail || ''} ${row.actionLabel || ''}`.toLowerCase().includes(q))
  }, [timeline, search])

  const retention = Number(uiPrefs.activityDays) || 30

  return (
    <div className="phx-share-split">
      <section className="phx-share-main" aria-label="Activity timeline">
        <div className="phx-search-wrap phx-share-search">
          <Icon name="search" size={16} />
          <input
            className="phx-srch"
            aria-label="Filter activity"
            placeholder="Filter activity"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button type="button" className="phx-ib is-sm phx-search-clear" aria-label="Clear filter" onClick={() => setSearch('')}>
              <Icon name="x" size={14} />
            </button>
          )}
        </div>

        <div className="phx-bcard phx-list-group-card">
          {filtered.length === 0 ? (
            <p className="phx-mut" style={{ padding: '18px 16px', margin: 0 }}>No recent activity retained.</p>
          ) : (
            filtered.map((row) => (
              <div className="phx-file-row" key={row.id}>
                <div className="phx-file-row-left">
                  <span className="phx-file-row-ico">
                    <Icon name={row.icon || 'clock'} size={17} />
                  </span>
                  <div className="phx-file-row-meta">
                    <b>{row.title}</b>
                    <span>{[row.timeLabel, row.detail].filter(Boolean).join(' · ')}</span>
                  </div>
                </div>
                {row.url ? (
                  <a href={row.url} download={row.download || undefined} className="phx-b phx-btn-sm">
                    {row.actionLabel || 'Open'}
                  </a>
                ) : row.actionLabel ? (
                  <span className="phx-sync-ts">{row.actionLabel}</span>
                ) : null}
              </div>
            ))
          )}
        </div>
      </section>

      <aside className="phx-share-aside" aria-label="Timeline options">
        <div className="phx-bcard phx-aside-info-card">
          <div className="phx-timeline-opt-head">
            <span className="phx-opt-ico"><Icon name="clock" size={17} /></span>
            <div className="phx-opt-txt">
              <b>Keep activity</b>
              <span>Older local entries are hidden</span>
            </div>
          </div>

          <div className="phx-retention-grid" role="group" aria-label="Activity retention window">
            {RETENTION_OPTIONS.map((opt) => {
              const active = retention === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  className={active ? 'is-sel' : ''}
                  aria-pressed={active}
                  onClick={() => updateUiPrefs({ activityDays: opt.value })}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>

          <div className="phx-opt-row is-divided">
            <div className="phx-timeline-opt-head" style={{ flex: 1, minWidth: 0 }}>
              <span className="phx-opt-ico"><Icon name="trash" size={17} /></span>
              <div className="phx-opt-txt">
                <b>Clear timeline</b>
                <span>Hides entries recorded before now on this PC</span>
              </div>
            </div>
            <button
              type="button"
              className="phx-b phx-btn-sm"
              onClick={() => { clearTimeline?.(); setNotice?.('Timeline cleared on this PC') }}
            >
              Clear
            </button>
          </div>
        </div>
      </aside>
    </div>
  )
}

function FolderSyncTab({ setNotice, setError }) {
  const ctx = usePhoneHub()
  const {
    activeDevice,
    online,
    shared,
    phoneSyncedFiles,
    sharedSyncState,
    uploadSharedFiles,
    uploadProgress,
    deleteSharedFile,
    refreshShared,
    refreshPhoneSyncedFiles,
    syncSharedFolder,
    sendFileToPhone,
    pullPhoneSharedFile,
    openSyncedFolder,
    navigate,
  } = ctx
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [query, setQuery] = useState('')
  const [rowBusyKey, setRowBusyKey] = useState('')
  const [previewTarget, setPreviewTarget] = useState(null)

  const hasConnectedPhone = Boolean(activeDevice && online)
  const folder = shared?.folder || null
  const pcFiles = useMemo(() => (Array.isArray(shared?.files) ? shared.files : []), [shared])
  const phoneFiles = useMemo(() => (Array.isArray(phoneSyncedFiles) ? phoneSyncedFiles : []), [phoneSyncedFiles])

  useEffect(() => {
    Promise.resolve().then(() => refreshShared?.())
  }, [refreshShared])

  useEffect(() => {
    if (!hasConnectedPhone) return
    Promise.resolve().then(() => refreshPhoneSyncedFiles?.())
  }, [activeDevice?.key, hasConnectedPhone, refreshPhoneSyncedFiles])

  const mergedRows = useMemo(() => {
    const byName = new Map()
    for (const pc of pcFiles) {
      if (!pc?.name) continue
      const key = String(pc.name).toLowerCase()
      byName.set(key, { key, name: pc.name, pc, phone: null })
    }
    for (const ph of phoneFiles) {
      if (!ph?.name) continue
      const key = String(ph.name).toLowerCase()
      const existing = byName.get(key)
      if (existing) {
        existing.phone = ph
      } else {
        byName.set(key, { key, name: ph.name, pc: null, phone: ph })
      }
    }
    const items = Array.from(byName.values()).map((row) => {
      const pcSize = Number(row.pc?.size_bytes ?? row.pc?.size ?? 0)
      const phSize = Number(row.phone?.size ?? 0)
      let status = 'pc'
      if (row.pc && row.phone) {
        status = pcSize === phSize ? 'synced' : 'diff'
      } else if (row.phone) {
        status = 'phone'
      }
      const newestMs = Math.max(toEpochMs(row.pc?.modified), toEpochMs(row.phone?.modified))
      return { ...row, status, newestMs }
    })
    items.sort((a, b) => (b.newestMs - a.newestMs) || a.name.localeCompare(b.name))
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter((row) => (
      row.name.toLowerCase().includes(q)
      || String(row.pc?.kind || '').toLowerCase().includes(q)
    ))
  }, [pcFiles, phoneFiles, query])

  const handleUpload = async (fileList) => {
    const picked = Array.from(fileList || [])
    if (picked.length === 0) return
    setBusy(true)
    try {
      await uploadSharedFiles?.(picked)
    } catch (err) {
      setError(err.message || 'Upload to synced folder failed')
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const handleRefreshAll = async () => {
    await Promise.all([
      refreshShared?.(),
      hasConnectedPhone ? refreshPhoneSyncedFiles?.() : Promise.resolve([]),
    ])
  }

  const handleSync = async () => {
    try {
      await syncSharedFolder?.()
    } catch (err) {
      setError(err?.message || 'Folder sync failed')
    }
  }

  const handleSendToPhone = async (file) => {
    if (!file?.name) return
    setRowBusyKey(`push:${file.name}`)
    try {
      await sendFileToPhone?.({
        url: `/api/remote/shared/download/${encodeURIComponent(file.name)}`,
        name: file.name,
        mime: file.mime || 'application/octet-stream',
        overwrite: true,
      })
    } catch (err) {
      setError(err?.message || 'Could not send file to phone')
    } finally {
      setRowBusyKey('')
    }
  }

  const handlePullToPc = async (phoneFile) => {
    if (!phoneFile?.name) return
    setRowBusyKey(`pull:${phoneFile.name}`)
    try {
      await pullPhoneSharedFile?.(phoneFile)
    } catch (err) {
      setError(err?.message || 'Could not pull file to PC')
    } finally {
      setRowBusyKey('')
    }
  }

  const handleDelete = async (filename) => {
    const ok = await confirm({
      title: 'Remove synced file?',
      description: `Remove "${filename}" from ~/Amethyst Synced on this PC.`,
      confirmLabel: 'Remove file',
      tone: 'danger',
    })
    if (!ok) return
    try {
      await deleteSharedFile(filename)
      setNotice(`Removed ${filename}`)
    } catch (err) {
      setError(err?.message || 'Could not remove file')
    }
  }

  const syncSummaryText = sharedSyncState?.syncing
    ? 'Syncing ~/Amethyst Synced with Downloads/Amethyst…'
    : sharedSyncState?.error
      ? sharedSyncState.error
      : sharedSyncState?.lastSyncedAt
        ? `Last synced ${formatNotifyTime(sharedSyncState.lastSyncedAt)} (${sharedSyncState.pushed} sent, ${sharedSyncState.pulled} pulled)`
        : hasConnectedPhone
          ? `Phone connected · ${pcFiles.length} on PC, ${phoneFiles.length} in Downloads/Amethyst`
          : 'Connect your phone to sync changes with Downloads/Amethyst'

  return (
    <div className="phx-share-split">
      <section className="phx-share-main" aria-label="Synced folder">
        <div className="phx-sync-top-head">
          <div className="phx-sync-top-meta">
            <h2>{folder?.name || 'Synced folder'}</h2>
            <span>{folder?.displayPath || '~/Amethyst Synced'} ↔ {folder?.phonePath || 'Downloads/Amethyst'}</span>
          </div>
          <div className="phx-acts">
            <input
              ref={inputRef}
              type="file"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => handleUpload(e.target.files)}
            />
            <button
              type="button"
              className="phx-p phx-btn-sm"
              disabled={!hasConnectedPhone || Boolean(sharedSyncState?.syncing)}
              onClick={handleSync}
            >
              <Icon name="folder_sync" size={14} /> {sharedSyncState?.syncing ? 'Syncing…' : 'Sync with phone'}
            </button>
            <button
              type="button"
              className="phx-b phx-btn-sm"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              <Icon name="plus" size={14} /> {busy ? 'Uploading…' : 'Add files'}
            </button>
            <button
              type="button"
              className="phx-b phx-btn-sm"
              onClick={() => openSyncedFolder?.().catch((err) => setError(err?.message || 'Could not open folder'))}
            >
              <Icon name="folder_open" size={14} /> Open folder
            </button>
            <button type="button" className="phx-box-ib" aria-label="Refresh synced folder" title="Refresh" onClick={handleRefreshAll}>
              <Icon name="refresh" size={15} />
            </button>
          </div>
        </div>

        <div className="phx-sync-status-bar">
          <div className="phx-sync-status-left">
            <span className={`phx-bt-pill${sharedSyncState?.syncing ? ' is-accent' : hasConnectedPhone ? ' is-on' : ''}`}>
              {sharedSyncState?.syncing ? 'Syncing' : hasConnectedPhone ? '2-way' : 'PC ready'}
            </span>
            <span>{syncSummaryText}</span>
          </div>
          <input
            type="search"
            className="phx-inp phx-sync-filter-inp"
            aria-label="Filter synced files"
            placeholder="Filter synced files"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <button
          type="button"
          className={`phx-drop phx-share-drop is-compact${dragOver ? ' is-over' : ''}`}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragOver(false)
            handleUpload(e.dataTransfer?.files)
          }}
        >
          <span>{busy ? 'Uploading to Synced folder…' : 'Drop files to add to ~/Amethyst Synced'}</span>
          <span className="phx-mut">Supports multiple files up to 64 MB each</span>
        </button>

        <UploadProgressBanner progress={uploadProgress?.target === 'folders' ? uploadProgress : null} />

        <div className="phx-bcard phx-list-group-card">
          {mergedRows.length === 0 ? (
            <p className="phx-mut" style={{ padding: '18px 16px', margin: 0 }}>
              {pcFiles.length === 0 && phoneFiles.length === 0
                ? 'No files in the synced folder yet.'
                : 'No synced files match that filter.'}
            </p>
          ) : (
            mergedRows.map((row) => {
              const pcFile = row.pc
              const phoneFile = row.phone
              const href = pcFile
                ? appendAuthToken(`${getBase()}/remote/shared/download/${encodeURIComponent(pcFile.name)}`)
                : ''
              const thumbUrl = pcFile?.hasThumb
                ? appendAuthToken(`${getBase()}/remote/shared/thumbnail/${encodeURIComponent(pcFile.name)}?size=96`)
                : ''
              const kind = inferKind(pcFile?.kind, pcFile?.mime || phoneFile?.mime, row.name)
              const sizeStr = pcFile?.size_human || formatSize(pcFile?.size_bytes ?? pcFile?.size ?? phoneFile?.size) || 'File'
              const whenStr = pcFile?.modified_at || (row.newestMs ? formatNotifyTime(row.newestMs) : '')
              const statusLabel = row.status === 'synced'
                ? 'Synced'
                : row.status === 'diff'
                  ? 'Changed'
                  : row.status === 'phone'
                    ? 'Phone only'
                    : 'PC only'
              const pushingThis = rowBusyKey === `push:${row.name}`
              const pullingThis = rowBusyKey === `pull:${row.name}`

              return (
                <div className="phx-file-row" key={row.key}>
                  <div className="phx-file-row-left">
                    <FileThumb thumbUrl={thumbUrl} kind={kind} mime={pcFile?.mime || phoneFile?.mime} name={row.name} />
                    <div className="phx-file-row-meta">
                      <div className="phx-file-name-line">
                        <b>{row.name}</b>
                        <span className={`phx-chip-tag${row.status === 'synced' ? ' is-live' : row.status === 'diff' ? ' is-accent' : ''}`}>
                          {statusLabel}
                        </span>
                      </div>
                      <span>{[sizeStr, whenStr].filter(Boolean).join(' · ')}</span>
                    </div>
                  </div>
                  <div className="phx-file-row-acts">
                    {pcFile && (
                      <button
                        type="button"
                        className="phx-box-ib"
                        aria-label={`Preview ${row.name}`}
                        title="Preview file"
                        onClick={() => setPreviewTarget({ scope: 'shared', file: pcFile })}
                      >
                        <Icon name="eye" size={15} />
                      </button>
                    )}
                    {pcFile && row.status !== 'synced' && (
                      <button
                        type="button"
                        className="phx-b phx-btn-sm"
                        disabled={!hasConnectedPhone || Boolean(rowBusyKey)}
                        onClick={() => handleSendToPhone(pcFile)}
                      >
                        <Icon name="send" size={13} /> {pushingThis ? 'Sending…' : 'Send to phone'}
                      </button>
                    )}
                    {phoneFile && row.status === 'phone' && (
                      <button
                        type="button"
                        className="phx-p phx-btn-sm"
                        disabled={!hasConnectedPhone || Boolean(rowBusyKey)}
                        onClick={() => handlePullToPc(phoneFile)}
                      >
                        <Icon name="download" size={13} /> {pullingThis ? 'Pulling…' : 'Pull to PC'}
                      </button>
                    )}
                    {pcFile && (
                      <a href={href} download={pcFile.name} className="phx-b phx-btn-sm">
                        <Icon name="download" size={14} /> Download
                      </a>
                    )}
                    {pcFile && (
                      <button
                        type="button"
                        className="phx-box-ib is-danger"
                        aria-label={`Remove ${pcFile.name}`}
                        title="Remove from synced folder"
                        onClick={() => handleDelete(pcFile.name)}
                      >
                        <Icon name="trash" size={15} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </section>

      <aside className="phx-share-aside" aria-label="Folder sync details">
        <div className="phx-bcard phx-aside-info-card">
          <h2>Shared folder</h2>
          <div className="phx-kv-list">
            <div><span>This PC</span><b>{folder?.pcPath || '~/Amethyst Synced'}</b></div>
            <div><span>Phone</span><b>{folder?.phonePath || 'Downloads/Amethyst'}</b></div>
            <div><span>PC files</span><b>{pcFiles.length}</b></div>
            <div><span>Phone files</span><b>{hasConnectedPhone ? phoneFiles.length : 'Offline'}</b></div>
            <div><span>Notes</span><b>{Array.isArray(shared?.notes) ? shared.notes.length : 0}</b></div>
          </div>
          <div className="phx-acts">
            <button
              type="button"
              className="phx-p phx-btn-sm"
              disabled={!hasConnectedPhone || Boolean(sharedSyncState?.syncing)}
              onClick={handleSync}
            >
              <Icon name="folder_sync" size={13} /> Sync now
            </button>
            <button
              type="button"
              className="phx-b phx-btn-sm"
              onClick={() => openSyncedFolder?.().catch((err) => setError(err?.message || 'Could not open folder'))}
            >
              Open folder
            </button>
            <button type="button" className="phx-b phx-btn-sm" onClick={handleRefreshAll}>Refresh</button>
            <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('share', { shareTab: 'chat' })}>
              Open notes
            </button>
          </div>
        </div>
      </aside>

      <FilePreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
        onSendToPhone={(file) => handleSendToPhone(file)}
        hasDevice={hasConnectedPhone}
        sending={Boolean(rowBusyKey)}
      />
    </div>
  )
}

const SHARE_TABS = [
  { id: 'clipboard', label: 'Clipboard' },
  { id: 'transfers', label: 'Transfers' },
  { id: 'chat', label: 'Notes' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'folders', label: 'Folder sync' },
]

export default function PhoneHubShareSection() {
  const ctx = usePhoneHub()
  const { shareTab, setShareTab, triggerUpload, setNotice, setError } = ctx

  return (
    <div className={`phx-view phx-subview${shareTab === 'chat' ? ' is-fill' : ''}`}>
      {/* Full-Width Page Header + Inline Section Switcher */}
      <header className="phx-page-head">
        <div className="phx-page-head-title">
          <h1>Share</h1>
          <p className="phx-mut">Clipboard, transfers, notes and sync</p>
        </div>
        <div className="phx-page-head-actions">
          <nav className="phx-tabs" aria-label="Share sections">
            {SHARE_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={shareTab === t.id ? 'is-sel' : ''}
                aria-current={shareTab === t.id ? 'page' : undefined}
                onClick={() => setShareTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </nav>
          {shareTab === 'transfers' && (
            <button type="button" className="phx-p phx-btn-sm" onClick={triggerUpload}>
              <Icon name="upload" size={14} />
              <span>Upload</span>
            </button>
          )}
        </div>
      </header>

      {shareTab === 'clipboard' && <ClipboardTab setError={setError} />}
      {shareTab === 'transfers' && <TransfersTab setNotice={setNotice} setError={setError} />}
      {shareTab === 'chat' && <SharedChatTab setNotice={setNotice} setError={setError} />}
      {shareTab === 'timeline' && <TimelineTab />}
      {shareTab === 'folders' && <FolderSyncTab setNotice={setNotice} setError={setError} />}
    </div>
  )
}
