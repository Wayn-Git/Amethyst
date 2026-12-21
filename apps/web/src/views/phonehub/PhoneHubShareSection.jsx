import { useEffect, useMemo, useRef, useState } from 'react'
import { appendAuthToken, api, getBase } from '../../api'
import { confirm } from '../../components/ui/confirmStore.js'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState, Segmented, Switch } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import ClipCard from './PhoneHubClipCard.jsx'
import {
  formatClockTime,
  formatNotifyTime,
  formatSize,
} from './phonehubUtils.js'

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
    <div className="phx-lay phx-lay--wide">
      <section className="phx-sec" aria-label="Clipboard history">
        <div className="phx-hd" style={{ marginBottom: 4 }}>
          <h2>History</h2>
          <span className="phx-mut">{filtered.length} {filtered.length === 1 ? 'clip' : 'clips'}</span>
        </div>
        <div className="phx-search-wrap">
          <Icon name="search" size={16} />
          <input
            className="phx-srch"
            aria-label="Search clips"
            placeholder="Search clips"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {filtered.length === 0 ? (
          <EmptyState
            compact
            icon="clipboard"
            title={search ? 'No matching clips' : 'Clipboard is empty'}
            text={search ? 'Try a different word or source.' : 'Copy text on this PC or your phone and it appears here.'}
          />
        ) : (
          <div className="phx-clips">
            {filtered.map((clip) => <ClipCard key={clip.id} clip={clip} />)}
          </div>
        )}
      </section>

      <aside className="phx-col" aria-label="Clipboard options">
        <section className="phx-well is-plain">
          <div className="phx-hd" style={{ marginBottom: 6 }}>
            <h2>Send to phone</h2>
            <button type="button" className="phx-b phx-btn-sm" onClick={refreshClipboards}>
              <Icon name="refresh" size={13} /> Refresh
            </button>
          </div>
          <form onSubmit={handleSend}>
            <textarea
              className="phx-inp"
              style={{ minHeight: 84, marginBottom: 8 }}
              aria-label="Text to send to phone clipboard"
              placeholder="Paste text or a link for the phone clipboard"
              value={sendText}
              onChange={(e) => setSendText(e.target.value)}
            />
            <div className="phx-actions-row" style={{ marginTop: 0 }}>
              <button type="submit" className="phx-p phx-btn-sm" disabled={!sendText.trim() || sending || !activeDevice || !online}>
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
        </section>

        <section className="phx-well">
          <div className="phx-row">
            <span className="phx-ico"><Icon name="clipboard" size={17} /></span>
            <div className="phx-t">
              <b>Keep clipboard history</b>
              <span className="phx-mut">Stores recent clips locally on this PC</span>
            </div>
            <Switch
              label="Keep clipboard history"
              checked={Boolean(uiPrefs.clipboardHistory)}
              onChange={(next) => updateUiPrefs({ clipboardHistory: next })}
            />
          </div>
          <div className="phx-row">
            <span className="phx-ico"><Icon name="history" size={17} /></span>
            <div className="phx-t">
              <b>History entries</b>
              <span className="phx-mut">{clips.length} stored on this device</span>
            </div>
            <button type="button" className="phx-b phx-btn-sm" disabled={clips.length === 0} onClick={clearClipHistory}>
              Clear history
            </button>
          </div>
        </section>
      </aside>
    </div>
  )
}

function TransfersTab({ setNotice, setError }) {
  const ctx = usePhoneHub()
  const { activeDevice, transfers, refreshTransfers, uploadFiles, triggerUpload, sendLinkToPhone, online } = ctx
  const [dragOver, setDragOver] = useState(false)
  const [link, setLink] = useState('')
  const [uploading, setUploading] = useState(false)
  const [sendingLink, setSendingLink] = useState(false)

  useEffect(() => {
    Promise.resolve().then(() => refreshTransfers?.())
  }, [refreshTransfers])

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

  return (
    <div className="phx-lay phx-lay--wide">
      <section className="phx-sec" aria-label="Transfers">
        <button
          type="button"
          className={`phx-drop${dragOver ? ' is-over' : ''}`}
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
          <span className="phx-mut" style={{ fontWeight: 400 }}>or click to choose files</span>
        </button>
        <form onSubmit={handleLink} className="phx-toolbar" style={{ flexWrap: 'nowrap', marginBottom: 12 }}>
          <input
            className="phx-inp"
            style={{ flex: 1, minWidth: 0 }}
            aria-label="Paste a link to send"
            placeholder="Paste a link to send"
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
          <button type="submit" className="phx-p phx-btn-sm" disabled={!link.trim() || sendingLink || !activeDevice || !online}>
            {sendingLink ? 'Sending…' : 'Send link'}
          </button>
        </form>
        <div className="phx-well">
          {transfers.length === 0 ? (
            <p className="phx-mut" style={{ padding: '14px 0' }}>No files yet. Files arrive here from the phone or when you send them.</p>
          ) : (
            transfers.map((file) => {
              const href = appendAuthToken(`${getBase()}/remote/files/download/${encodeURIComponent(file.name)}`)
              return (
                <div className="phx-row" key={file.name}>
                  <span className="phx-ico"><Icon name="file" size={17} /></span>
                  <div className="phx-t">
                    <b>{file.name}</b>
                    <span className="phx-mut">
                      {[formatSize(file.size_bytes ?? file.size), file.modified_at || (file.modified ? formatNotifyTime(Number(file.modified) * 1000) : '')].filter(Boolean).join(', ') || 'Ready'}
                    </span>
                  </div>
                  <div className="phx-row-actions">
                    <a href={href} download={file.name} className="phx-b phx-btn-sm">
                      <Icon name="download" size={14} /> Download
                    </a>
                    <button
                      type="button"
                      className="phx-icon-btn is-danger"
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

      <aside className="phx-col" aria-label="Transfer options">
        <section className="phx-well is-plain">
          <h2 style={{ marginBottom: 6 }}>Transfers</h2>
          <div className="phx-kv"><span>Save location</span><b>~/Downloads/Amethyst Transfers</b></div>
          <div className="phx-kv"><span>Files waiting</span><b>{transfers.length}</b></div>
          <p className="phx-mut" style={{ marginTop: 8 }}>
            Files sent from this PC are available to your phone from its Transfers screen. Files your phone shares arrive in this folder.
          </p>
          <div className="phx-actions-row">
            <button type="button" className="phx-b phx-btn-sm" onClick={() => refreshTransfers?.()}>
              <Icon name="refresh" size={13} /> Refresh
            </button>
            <button type="button" className="phx-b phx-btn-sm" onClick={triggerUpload}>
              <Icon name="upload" size={13} /> Upload file
            </button>
          </div>
        </section>
      </aside>
    </div>
  )
}

function SharedNoteRow({ note, onPin, onDelete, busy }) {
  const [open, setOpen] = useState(false)
  const fromPhone = note.source === 'phone'
  const stamp = formatClockTime(note.createdAt || note.updatedAt)
  return (
    <article className={`phx-note-row${fromPhone ? '' : ' is-out'}`}>
      <span className="phx-ava is-sm" aria-hidden="true">{fromPhone ? 'P' : 'A'}</span>
      <div className="phx-notif-main">
        <div className="phx-notif-meta">
          <b style={{ color: 'var(--phx-text)', fontSize: 'var(--phx-fs-sm)', fontWeight: 600 }}>{fromPhone ? 'Phone' : 'This PC'}</b>
          <span className="phx-tm">{stamp}</span>
          {note.pinned && <span className="phx-chip-tag">Pinned</span>}
        </div>
        <div className="phx-notif-body" style={{ color: 'var(--phx-text)' }}>{note.text}</div>
        {open && (
          <div className="phx-actions-row" style={{ marginTop: 2 }}>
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
      <div className="phx-notif-actions">
        <button
          type="button"
          className="phx-ib"
          aria-label={open ? 'Close note actions' : 'Note actions'}
          title="Note actions"
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name="more" size={16} />
        </button>
      </div>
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
    <div className="phx-col" style={{ flex: 1, minHeight: 0 }}>
      <div className="phx-th">
        <span className="phx-ava is-lg" aria-hidden="true">N</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <b>Notes to this phone</b>
          <span className="phx-mut">Saved to the shared folder</span>
        </div>
        <button
          type="button"
          className="phx-icon-btn"
          aria-label="Refresh notes"
          title="Refresh notes"
          onClick={() => refreshShared?.()}
        >
          <Icon name="refresh" size={15} />
        </button>
      </div>
      <div className="phx-well" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '2px 12px' }} aria-label="Shared notes">
        {notes.length === 0 ? (
          <p className="phx-mut" style={{ padding: '14px 0' }}>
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
      <form className="phx-cmp" onSubmit={submit}>
        <input
          aria-label="Write a note or paste a link"
          placeholder="Write a note or paste a link"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={32000}
        />
        <button
          type="submit"
          className="phx-snd"
          aria-label="Send note"
          title="Send note"
          disabled={sending || !draft.trim()}
        >
          <Icon name="send" size={16} />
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

  return (
    <div className="phx-lay phx-lay--wide">
      <section className="phx-sec" aria-label="Activity timeline">
        <div className="phx-search-wrap">
          <Icon name="search" size={16} />
          <input
            className="phx-srch"
            aria-label="Filter activity"
            placeholder="Filter activity"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="phx-well">
          {filtered.length === 0 ? (
            <p className="phx-mut" style={{ padding: '14px 0' }}>No recent activity retained.</p>
          ) : (
            filtered.map((row) => (
              <div className="phx-row" key={row.id}>
                <span className="phx-ico"><Icon name={row.icon || 'clock'} size={17} /></span>
                <div className="phx-t">
                  <b>{row.title}</b>
                  <span className="phx-mut">{[row.timeLabel, row.detail].filter(Boolean).join(', ')}</span>
                </div>
                {row.url ? (
                  <a href={row.url} download={row.download || undefined} className="phx-lnk" style={{ textDecoration: 'none' }}>
                    {row.actionLabel || 'Open'}
                  </a>
                ) : (
                  <span className="phx-mut">{row.actionLabel || ''}</span>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      <aside className="phx-col" aria-label="Timeline options">
        <section className="phx-well">
          <div className="phx-row">
            <span className="phx-ico"><Icon name="clock" size={17} /></span>
            <div className="phx-t">
              <b>Keep activity</b>
              <span className="phx-mut">Older local entries are hidden</span>
            </div>
            <Segmented
              label="Timeline retention"
              options={RETENTION_OPTIONS}
              value={Number(uiPrefs.activityDays) || 30}
              onChange={(value) => updateUiPrefs({ activityDays: value })}
            />
          </div>
          <div className="phx-row">
            <span className="phx-ico"><Icon name="trash" size={17} /></span>
            <div className="phx-t">
              <b>Clear timeline</b>
              <span className="phx-mut">Hides entries recorded before now on this PC</span>
            </div>
            <button
              type="button"
              className="phx-b phx-btn-sm"
              onClick={() => { clearTimeline?.(); setNotice?.('Timeline cleared on this PC') }}
            >
              Clear
            </button>
          </div>
        </section>
      </aside>
    </div>
  )
}

function FolderSyncTab({ setNotice, setError }) {
  const ctx = usePhoneHub()
  const { shared, uploadSharedFile, deleteSharedFile, refreshShared, navigate } = ctx
  const inputRef = useRef(null)
  const [busy, setBusy] = useState(false)

  const folder = shared?.folder || null
  const files = Array.isArray(shared?.files) ? shared.files : []

  const handleUpload = async (file) => {
    if (!file) return
    setBusy(true)
    try {
      await uploadSharedFile(file)
      setNotice(`Uploaded ${file.name} to synced folder`)
    } catch (err) {
      setError(err.message || 'Upload to synced folder failed')
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const handleDelete = async (filename) => {
    const ok = await confirm({
      title: 'Remove synced file?',
      description: `Remove "${filename}" from the shared folder on this PC.`,
      confirmLabel: 'Remove file',
      tone: 'danger',
    })
    if (!ok) return
    try {
      await deleteSharedFile(filename)
      setNotice(`Removed ${filename}`)
    } catch (err) {
      setError(err.message || 'Could not remove file')
    }
  }

  return (
    <div className="phx-lay phx-lay--wide">
      <section className="phx-sec" aria-label="Synced folder">
        <div className="phx-hd" style={{ alignItems: 'flex-start', marginBottom: 8 }}>
          <div style={{ minWidth: 0 }}>
            <h2>{folder?.name || 'Synced folder'}</h2>
            <p className="phx-mut" style={{ overflowWrap: 'anywhere' }}>
              {folder?.displayPath || '~/Amethyst Synced'}{folder?.phonePath ? `, ${folder.phonePath}` : ''}
            </p>
          </div>
          <div className="phx-row-actions">
            <input
              ref={inputRef}
              type="file"
              style={{ display: 'none' }}
              onChange={(e) => handleUpload(e.target.files?.[0])}
            />
            <button
              type="button"
              className="phx-b phx-btn-sm"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
            >
              <Icon name="upload" size={13} /> {busy ? 'Uploading…' : 'Upload'}
            </button>
            <button type="button" className="phx-icon-btn" aria-label="Refresh synced folder" title="Refresh" onClick={() => refreshShared?.()}>
              <Icon name="refresh" size={15} />
            </button>
          </div>
        </div>
        <div className="phx-well">
          {files.length === 0 ? (
            <p className="phx-mut" style={{ padding: '14px 0' }}>No files in the synced folder yet.</p>
          ) : (
            files.map((file) => {
              const href = appendAuthToken(`${getBase()}/remote/shared/download/${encodeURIComponent(file.name)}`)
              return (
                <div className="phx-row" key={file.name}>
                  <span className="phx-ico"><Icon name="file" size={17} /></span>
                  <div className="phx-t">
                    <b>{file.name}</b>
                    <span className="phx-mut">{formatSize(file.size_bytes ?? file.size) || 'File'}</span>
                  </div>
                  <div className="phx-row-actions">
                    <a href={href} download={file.name} className="phx-b phx-btn-sm">
                      <Icon name="download" size={14} /> Download
                    </a>
                    <button
                      type="button"
                      className="phx-icon-btn is-danger"
                      aria-label={`Remove ${file.name}`}
                      title="Remove from synced folder"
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

      <aside className="phx-col" aria-label="Folder sync details">
        <section className="phx-well is-plain">
          <h2 style={{ marginBottom: 6 }}>Shared folder</h2>
          <div className="phx-kv"><span>This PC</span><b>{folder?.pcPath || '~/Amethyst Synced'}</b></div>
          <div className="phx-kv"><span>Phone</span><b>{folder?.phonePath || 'Downloads/Amethyst'}</b></div>
          <div className="phx-kv"><span>Files</span><b>{files.length}</b></div>
          <div className="phx-kv"><span>Notes</span><b>{Array.isArray(shared?.notes) ? shared.notes.length : 0}</b></div>
          <div className="phx-actions-row">
            <button type="button" className="phx-b phx-btn-sm" onClick={() => refreshShared?.()}>Refresh</button>
            <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('share', { shareTab: 'chat' })}>
              Open notes
            </button>
          </div>
        </section>
      </aside>
    </div>
  )
}

export default function PhoneHubShareSection() {
  const ctx = usePhoneHub()
  const { shareTab, setNotice, setError } = ctx

  if (shareTab === 'chat') {
    return <SharedChatTab setNotice={setNotice} setError={setError} />
  }
  return (
    <div className="phx-view">
      {shareTab === 'clipboard' && <ClipboardTab setError={setError} />}
      {shareTab === 'transfers' && <TransfersTab setNotice={setNotice} setError={setError} />}
      {shareTab === 'timeline' && <TimelineTab />}
      {shareTab === 'folders' && <FolderSyncTab setNotice={setNotice} setError={setError} />}
    </div>
  )
}
