import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import {
  Check,
  ChevronLeft,
  Copy,
  ExternalLink,
  FileText,
  FolderOpen,
  FolderUp,
  Image as ImageIcon,
  Link2,
  Pin,
  PinOff,
  Plus,
  Send,
  Smartphone,
  Trash2,
} from 'lucide-react'
import { copyText, openUrl } from '../../api.js'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { isNativeMobile } from '../../lib/credentials.js'
import {
  deleteSyncedFile,
  deleteSharedNote,
  downloadPcFileToPhone,
  fetchSharedFolder,
  getRemoteSyncedThumbUrl,
  isLiveBackendAvailable,
  listLocalPhoneSharedFiles,
  openLocalPhoneFile,
  openPhoneSharedFolder,
  readPhoneClipboardText,
  saveSharedNote,
  updateSharedNote,
  uploadSyncedFileToPc,
} from '../liveBridge.js'
import { FilePreviewSheet, FileThumbOrIcon } from './FilePreview.jsx'
import { Phase3Segmented } from './Phase3Chrome.jsx'
import { getExtensionFromName } from './fileIcons.jsx'
import { formatBytes } from './transferEngine.js'

function classifyFileKind(file) {
  const mime = String(file?.type || '').toLowerCase()
  const ext = getExtensionFromName(file?.name || '')
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'].includes(ext)) return 'image'
  if (mime.startsWith('video/') || ['mp4', 'mov', 'webm', 'mkv', 'avi'].includes(ext)) return 'video'
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'].includes(ext)) return 'audio'
  if (['zip', 'tar', 'gz', 'tgz', '7z', 'rar', 'xz', 'bz2'].includes(ext)) return 'archive'
  if (['apk', 'aab', 'appimage', 'exe', 'msi', 'deb', 'rpm', 'dmg'].includes(ext)) return 'app'
  if (['py', 'js', 'jsx', 'ts', 'tsx', 'rs', 'go', 'sh', 'json', 'html', 'css', 'yml', 'yaml', 'toml', 'sql', 'c', 'cpp', 'kt', 'swift'].includes(ext)) return 'code'
  if (['pdf', 'md', 'txt', 'doc', 'docx', 'csv', 'xlsx', 'log'].includes(ext)) return 'doc'
  return 'file'
}

export default function SharedFolderScreen({
  pcName = 'cavelinux',
  pcConnected = false,
  pinned = false,
  sharedFiles = [],
  sharedNotes = [],
  onSyncSnapshot,
  onTogglePin,
  onUploadPickedFiles,
  onOpenPcFolder,
  onBack,
  onToast,
}) {
  const [section, setSection] = useState('all') // 'all' | 'files' | 'notes' | 'phone'
  const [draft, setDraft] = useState('')
  const [savingNote, setSavingNote] = useState(false)
  const [copiedId, setCopiedId] = useState(null)
  const [previewItem, setPreviewItem] = useState(null)
  const [detailNote, setDetailNote] = useState(null)
  const [localFiles, setLocalFiles] = useState([])
  const [syncedFilesState, setSyncedFilesState] = useState([])
  const [loadingPhone, setLoadingPhone] = useState(false)
  const fileInputRef = useRef(null)
  const mediaInputRef = useRef(null)

  const liveEnabled = isLiveBackendAvailable()

  const refreshShared = useCallback(async () => {
    if (liveEnabled && pcConnected) {
      try {
        const snap = await fetchSharedFolder()
        if (snap) {
          if (Array.isArray(snap.files)) setSyncedFilesState(snap.files)
          onSyncSnapshot?.(snap)
        }
      } catch {
        // Keep cached snapshot visible when host unreachable
      }
    }
    if (isNativeMobile()) {
      setLoadingPhone(true)
      const localList = await listLocalPhoneSharedFiles(80).catch(() => [])
      setLocalFiles(localList)
      setLoadingPhone(false)
    }
  }, [liveEnabled, pcConnected, onSyncSnapshot])

  useEffect(() => {
    const id = setTimeout(() => {
      refreshShared().catch(() => {})
    }, 0)
    return () => clearTimeout(id)
  }, [refreshShared])

  const normalizedFiles = useMemo(() => {
    const sourceList = syncedFilesState.length > 0
      ? syncedFilesState
      : (Array.isArray(sharedFiles) ? sharedFiles : [])
    return sourceList
      .filter((f) => !f.is_dir)
      .map((f) => {
        const name = f.fileName || f.name || 'File'
        const ext = f.ext || getExtensionFromName(name)
        const kind = f.kind || classifyFileKind({ name, type: f.mime })
        const thumbUrl = f.thumbUrl || (kind === 'image' || kind === 'video' ? getRemoteSyncedThumbUrl(name) : '')
        return {
          ...f,
          id: f.id || `synced-file-${name}`,
          name,
          fileName: name,
          remoteName: f.remoteName || name,
          isSynced: true,
          ext,
          kind,
          thumbUrl,
          size: Number(f.size ?? f.size_bytes ?? f.transferredBytes ?? 0),
        }
      })
  }, [syncedFilesState, sharedFiles])

  const sortedNotes = useMemo(() => {
    const list = Array.isArray(sharedNotes) ? [...sharedNotes] : []
    return list.sort((a, b) => (Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))) || ((b.updatedAt || 0) - (a.updatedAt || 0)))
  }, [sharedNotes])

  const handleSaveTextOrLink = async () => {
    const value = draft.trim()
    if (!value || savingNote) return
    setSavingNote(true)
    try {
      if (liveEnabled && pcConnected) {
        const res = await saveSharedNote({ text: value, source: 'phone' })
        if (res?.note) {
          onSyncSnapshot?.({
            notes: [res.note, ...sortedNotes.filter((n) => n.id !== res.note.id)],
          })
        }
      } else {
        const isUrl = /^(?:https?:\/\/|www\.)\S+$/i.test(value)
        const synthetic = {
          id: `local-note-${Date.now()}`,
          kind: isUrl ? 'link' : 'note',
          title: value.slice(0, 72),
          text: value,
          url: isUrl ? (value.startsWith('http') ? value : `https://${value}`) : '',
          domain: '',
          pinned: false,
          source: 'phone',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }
        onSyncSnapshot?.({ notes: [synthetic, ...sortedNotes] })
      }
      setDraft('')
      onToast?.('Saved to shared folder')
    } catch (err) {
      onToast?.(err?.message || 'Could not save to shared folder')
    } finally {
      setSavingNote(false)
    }
  }

  const handlePasteClip = async () => {
    const text = await readPhoneClipboardText()
    if (!text) {
      onToast?.('Phone clipboard is empty')
      return
    }
    setDraft(text)
  }

  const handleCopyNote = async (note) => {
    const ok = await copyText(note.url || note.text)
    if (ok) {
      setCopiedId(note.id)
      setTimeout(() => setCopiedId((prev) => (prev === note.id ? null : prev)), 1200)
      onToast?.(note.kind === 'link' ? 'Link copied' : 'Text copied')
    }
  }

  const handleToggleNotePin = async (note) => {
    const nextPinned = !note.pinned
    onSyncSnapshot?.({
      notes: sortedNotes.map((n) => (n.id === note.id ? { ...n, pinned: nextPinned } : n)),
    })
    if (liveEnabled && pcConnected) {
      try {
        await updateSharedNote(note.id, { pinned: nextPinned })
      } catch {
        // Optimistic state stays until next sync
      }
    }
  }

  const handleDeleteNote = async (note) => {
    onSyncSnapshot?.({
      notes: sortedNotes.filter((n) => n.id !== note.id),
    })
    if (detailNote?.id === note.id) setDetailNote(null)
    if (liveEnabled && pcConnected) {
      try {
        await deleteSharedNote(note.id)
      } catch {}
    }
    onToast?.('Removed from shared folder')
  }

  const handleDeleteFile = async (file) => {
    const name = file.remoteName || file.fileName || file.name
    if (!name) return
    setPreviewItem(null)
    if (liveEnabled && pcConnected) {
      try {
        await deleteSyncedFile(name)
        setSyncedFilesState((prev) => prev.filter((f) => (f.remoteName || f.fileName || f.name) !== name))
        onToast?.(`Removed ${name}`)
      } catch (err) {
        onToast?.(err?.message || `Could not delete ${name}`)
      }
    }
  }

  const handlePickFiles = async (fileList) => {
    const picked = Array.from(fileList || [])
    if (picked.length === 0) return
    if (liveEnabled && pcConnected) {
      onToast?.(`Syncing ${picked[0].name}…`)
      for (const f of picked) {
        try {
          await uploadSyncedFileToPc(f)
        } catch (err) {
          onToast?.(err?.message || `Failed syncing ${f.name}`)
        }
      }
      await refreshShared().catch(() => {})
      onToast?.(`Synced ${picked.length} ${picked.length === 1 ? 'item' : 'items'}`)
      return
    }
    await onUploadPickedFiles?.(picked)
    setTimeout(() => refreshShared().catch(() => {}), 400)
  }

  const handleOpenPhoneDir = async () => {
    try {
      await openPhoneSharedFolder()
    } catch {
      onToast?.('Saved files are in Downloads/Amethyst on your phone')
    }
  }

  const showNotes = section === 'all' || section === 'notes'
  const showFiles = section === 'all' || section === 'files'
  const showPhone = section === 'phone'

  return (
    <div className="m2-overlay" data-screen="shared">
      <div className="m2-sky m2-sky--sheet">
        <header className="m2-header">
          <AppButton variant="plain" className="m2-icon-btn" aria-label="Back" onClick={onBack}>
            <ChevronLeft size={20} strokeWidth={1.8} />
          </AppButton>
          <div className="m3-header-center">
            <h1>Synced folder</h1>
            <p>
              {normalizedFiles.length} {normalizedFiles.length === 1 ? 'file' : 'files'} · {sortedNotes.length}{' '}
              {sortedNotes.length === 1 ? 'note' : 'notes'} · {pinned ? 'Pinned' : pcName}
            </p>
          </div>
          <AppButton
            variant="plain"
            className="m2-icon-btn"
            aria-label={pinned ? 'Unpin synced folder' : 'Pin synced folder'}
            aria-pressed={Boolean(pinned)}
            onClick={() => onTogglePin?.()}
            style={pinned ? { background: '#FFFFFF', color: '#0A5FE0' } : undefined}
          >
            {pinned ? <Pin size={18} strokeWidth={2.1} fill="#0A5FE0" /> : <Pin size={18} strokeWidth={2} />}
          </AppButton>
        </header>

        <main className="m2-scroll m2-scroll--sheet m2-scroll--overlay">
          {/* Compact folder path pill */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '8px 12px',
              borderRadius: 14,
              background: '#EEF4FF',
              border: '1px solid rgba(10, 95, 224, 0.12)',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <FolderUp size={16} strokeWidth={2} color="#0A5FE0" style={{ flex: 'none' }} />
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: '#1D2939',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                Downloads/Amethyst ↔ ~/Amethyst Synced
              </span>
            </span>
            {isNativeMobile() ? (
              <AppButton
                variant="plain"
                className="m3-row-trail"
                style={{ minHeight: 28, padding: '0 10px', fontSize: 12, flex: 'none' }}
                onClick={handleOpenPhoneDir}
              >
                Open
              </AppButton>
            ) : (
              <AppButton
                variant="plain"
                className="m3-row-trail"
                style={{ minHeight: 28, padding: '0 10px', fontSize: 12, flex: 'none' }}
                onClick={() => onOpenPcFolder?.('/Downloads/Amethyst Transfers')}
              >
                PC view
              </AppButton>
            )}
          </div>

          {/* Inline composer for Text & Links */}
          <div style={{ display: 'flex', gap: 8, flex: 'none', alignItems: 'center' }}>
            <Input
              className="m2-input m3-shell-input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveTextOrLink()
              }}
              placeholder="Save link or text note to synced folder…"
              aria-label="Save link or text note to synced folder"
              style={{ flex: 1 }}
            />
            {!draft.trim() ? (
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                style={{ flex: 'none', minHeight: 48, padding: '0 14px' }}
                onClick={handlePasteClip}
              >
                Paste
              </AppButton>
            ) : (
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--blue"
                disabled={savingNote}
                style={{ flex: 'none', minHeight: 48, padding: '0 14px' }}
                onClick={handleSaveTextOrLink}
              >
                <Send size={15} strokeWidth={2} />
                <span>{savingNote ? 'Saving…' : 'Save'}</span>
              </AppButton>
            )}
          </div>

          <Phase3Segmented
            label="Shared folder filter"
            value={section}
            onChange={setSection}
            options={[
              { id: 'all', label: 'All' },
              { id: 'files', label: `Files (${normalizedFiles.length})` },
              { id: 'notes', label: `Links & Text (${sortedNotes.length})` },
              ...(isNativeMobile() ? [{ id: 'phone', label: `On phone (${localFiles.length})` }] : []),
            ]}
          />

          <motion.div
            key={section}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            style={{ display: 'flex', flexDirection: 'column', gap: 12, willChange: 'transform, opacity' }}
          >
          {/* Links & Text section */}
          {showNotes && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 className="m2-section-h2">Links &amp; Text</h2>
                {pinned ? (
                  <AppButton
                    variant="plain"
                    className="m3-row-trail m3-row-trail--muted"
                    onClick={() => onTogglePin?.()}
                  >
                    <PinOff size={13} strokeWidth={2} />
                    <span style={{ marginLeft: 4 }}>Unpin folder</span>
                  </AppButton>
                ) : (
                  <AppButton variant="plain" className="m3-row-trail" onClick={() => onTogglePin?.()}>
                    <Pin size={13} strokeWidth={2} />
                    <span style={{ marginLeft: 4 }}>Pin folder</span>
                  </AppButton>
                )}
              </div>

              {sortedNotes.length === 0 ? (
                <div className="m2-group m3-group" style={{ padding: 16, textAlign: 'center' }}>
                  <p style={{ fontSize: 13, fontWeight: 600 }}>No saved links or notes yet</p>
                  <p style={{ fontSize: 12, color: '#5B6270', marginTop: 3 }}>
                    Paste a URL or type text above to keep it synced in your Shared folder.
                  </p>
                </div>
              ) : (
                <div className="m2-group m3-group">
                  {sortedNotes.map((note) => {
                    const isLink = note.kind === 'link' && Boolean(note.url)
                    return (
                      <div key={note.id} className="m2-row">
                        <AppButton
                          variant="plain"
                          onClick={() => (isLink ? openUrl(note.url) : setDetailNote(note))}
                          style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left' }}
                        >
                          <span
                            className="m2-row-ic"
                            style={{
                              borderRadius: 12,
                              background: isLink ? '#EAF2FF' : '#EEF2F9',
                              color: isLink ? '#0A5FE0' : '#111318',
                            }}
                          >
                            {isLink ? <Link2 size={17} strokeWidth={2} /> : <FileText size={17} strokeWidth={2} />}
                          </span>
                          <span className="m2-row-copy">
                            <b>{note.title || note.text}</b>
                            <span>
                              {note.pinned ? 'Pinned · ' : ''}
                              {isLink ? note.url : note.text}
                            </span>
                          </span>
                        </AppButton>
                        <AppButton
                          variant="plain"
                          className="m3-row-trail m3-row-trail--muted"
                          aria-label={note.pinned ? 'Unpin note' : 'Pin note'}
                          onClick={() => handleToggleNotePin(note)}
                        >
                          <Pin size={15} strokeWidth={1.9} color={note.pinned ? '#0A5FE0' : '#5B6270'} />
                        </AppButton>
                        <AppButton variant="plain" className="m3-row-trail" onClick={() => handleCopyNote(note)}>
                          {copiedId === note.id ? <Check size={15} strokeWidth={2.2} /> : 'Copy'}
                        </AppButton>
                      </div>
                    )
                  })}
                </div>
              )}
            </>
          )}

          {/* Shared Files section */}
          {showFiles && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 className="m2-section-h2">Shared files</h2>
                <AppButton
                  variant="plain"
                  className="m3-row-trail"
                  onClick={() => onOpenPcFolder?.('/Downloads/Amethyst Transfers')}
                >
                  Open in PC files
                </AppButton>
              </div>

              {normalizedFiles.length === 0 ? (
                <div className="m2-group m3-group" style={{ padding: 18, textAlign: 'center' }}>
                  <FolderOpen size={22} strokeWidth={1.8} color="#5B6270" style={{ margin: '0 auto 6px' }} />
                  <p style={{ fontSize: 14, fontWeight: 600 }}>No shared files yet</p>
                  <p style={{ fontSize: 12, color: '#5B6270', marginTop: 3 }}>
                    Send a file or photo below to sync between phone and {pcName}.
                  </p>
                </div>
              ) : (
                <div className="m2-group m3-group">
                  {normalizedFiles.map((file) => (
                    <div key={file.id} className="m2-row">
                      <AppButton
                        variant="plain"
                        onClick={() => setPreviewItem(file)}
                        style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left' }}
                      >
                        <FileThumbOrIcon
                          fileName={file.fileName}
                          mime={file.mime}
                          kind={file.kind}
                          ext={file.ext}
                          remoteName={file.remoteName}
                          thumbUrl={file.thumbUrl}
                          size={42}
                          radius={12}
                        />
                        <span className="m2-row-copy">
                          <b>{file.fileName}</b>
                          <span className="m3-tabular">
                            {file.size > 0 ? formatBytes(file.size) : file.size_human || 'Synced'}
                            {file.modified_at ? ` · ${file.modified_at}` : ''}
                          </span>
                        </span>
                      </AppButton>
                      <AppButton variant="plain" className="m3-row-trail" onClick={() => setPreviewItem(file)}>
                        Open
                      </AppButton>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {/* Local On-Phone Downloads/Amethyst files */}
          {showPhone && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 className="m2-section-h2">On phone (Downloads/Amethyst)</h2>
                <AppButton variant="plain" className="m3-row-trail" onClick={handleOpenPhoneDir}>
                  Open folder
                </AppButton>
              </div>
              {loadingPhone ? (
                <div className="m3-skeleton" />
              ) : localFiles.length === 0 ? (
                <div className="m2-group m3-group" style={{ padding: 18, textAlign: 'center' }}>
                  <Smartphone size={22} strokeWidth={1.8} color="#5B6270" style={{ margin: '0 auto 6px' }} />
                  <p style={{ fontSize: 14, fontWeight: 600 }}>Nothing saved to phone yet</p>
                  <p style={{ fontSize: 12, color: '#5B6270', marginTop: 3 }}>
                    Open any shared file and tap &ldquo;Save to phone&rdquo; to store it in Downloads/Amethyst.
                  </p>
                </div>
              ) : (
                <div className="m2-group m3-group">
                  {localFiles.map((lf, idx) => (
                    <div key={`${lf.name}-${idx}`} className="m2-row">
                      <AppButton
                        variant="plain"
                        onClick={() => openLocalPhoneFile({ uri: lf.uri, name: lf.name, mime: lf.mime }).catch(() => onToast?.('Could not open file'))}
                        style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left' }}
                      >
                        <FileThumbOrIcon
                          fileName={lf.name}
                          mime={lf.mime}
                          ext={getExtensionFromName(lf.name)}
                          size={40}
                          radius={12}
                        />
                        <span className="m2-row-copy">
                          <b>{lf.name}</b>
                          <span className="m3-tabular">{formatBytes(lf.size)} · Downloads/Amethyst</span>
                        </span>
                      </AppButton>
                      <AppButton
                        variant="plain"
                        className="m3-row-trail"
                        onClick={() => openLocalPhoneFile({ uri: lf.uri, name: lf.name, mime: lf.mime }).catch(() => onToast?.('Could not open file'))}
                      >
                        Open
                      </AppButton>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
          </motion.div>
        </main>

        <footer className="m3-bottom-bar">
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--secondary"
            onClick={() => mediaInputRef.current?.click()}
          >
            <ImageIcon size={16} strokeWidth={2} />
            <span>Add photos</span>
          </AppButton>
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--primary"
            onClick={() => fileInputRef.current?.click()}
          >
            <Plus size={16} strokeWidth={2.2} />
            <span>Add files</span>
          </AppButton>
        </footer>
      </div>

      <Input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          handlePickFiles(e.target.files)
          e.target.value = ''
        }}
      />
      <Input
        ref={mediaInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          handlePickFiles(e.target.files)
          e.target.value = ''
        }}
      />

      {detailNote && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label={detailNote.title} onClick={() => setDetailNote(null)}>
          <div className="m3-modal-sheet" onClick={(e) => e.stopPropagation()}>
            <h2 className="m2-section-h2">{detailNote.title || 'Shared note'}</h2>
            <p className="m2-selectable" style={{ fontSize: 14, lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {detailNote.text}
            </p>
            <div className="m3-action-row">
              {detailNote.kind === 'link' && detailNote.url && (
                <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => openUrl(detailNote.url)}>
                  <ExternalLink size={15} strokeWidth={2} />
                  <span>Open link</span>
                </AppButton>
              )}
              <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={() => handleCopyNote(detailNote)}>
                <Copy size={15} strokeWidth={2} />
                <span>Copy</span>
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--danger-soft"
                style={{ flex: 'none', padding: '0 14px' }}
                aria-label="Delete shared note"
                onClick={() => handleDeleteNote(detailNote)}
              >
                <Trash2 size={15} strokeWidth={2} />
              </AppButton>
            </div>
          </div>
        </div>
      )}

      {previewItem && (
        <FilePreviewSheet
          item={previewItem}
          onClose={() => setPreviewItem(null)}
          onSaveCopy={async (it) => {
            const res = await downloadPcFileToPhone(it)
            onToast?.(res?.savedPath ? `Saved ${res.name} to ${res.savedPath}` : `Saved ${res.name}`)
            refreshShared().catch(() => {})
          }}
          onDelete={pcConnected ? handleDeleteFile : undefined}
          onToast={onToast}
        />
      )}
    </div>
  )
}

