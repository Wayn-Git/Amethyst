import { useRef, useState } from 'react'
import { AlertTriangle, Check, ChevronRight, FolderOpen, FolderUp, Image as ImageIcon, Pin, Trash2, Upload, WifiOff } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { FilePreviewSheet, FileThumbOrIcon } from './FilePreview.jsx'
import { Phase3Header, Phase3Segmented } from './Phase3Chrome.jsx'
import { getExtensionFromName, renderFolderGlyph } from './fileIcons.jsx'
import { findDuplicateJobs, formatBytes, getTransferSummary } from './transferEngine.js'

function classifyPickedFile(file) {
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

export default function FilesScreen({
  pcName = 'cavelinux',
  pcConnected,
  queue,
  pinnedFolders = [],
  sharedNotesCount = 0,
  getRawFile,
  onSaveJobCopy,
  onBack,
  onOpenTab,
  onOpenSharedFolder,
  onOpenPinnedFolder,
  onTogglePinFolder,
  onPause,
  onResume,
  onRetry,
  onCancel,
  onEnqueue,
  onOpenDisconnected,
  onToast,
}) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [viewerJob, setViewerJob] = useState(null)
  const [duplicatePrompt, setDuplicatePrompt] = useState(null)
  const fileInputRef = useRef(null)
  const mediaInputRef = useRef(null)

  const summary = getTransferSummary(queue)
  const active = summary.firstActive
  const subtitle = pcConnected
    ? `${summary.activeCount} sending, ${summary.completeCount} done`
    : `${summary.offlineCount} queued offline, ${summary.completeCount} done`

  const { skyClass, header } = Phase3Header({
    title: 'Files',
    subtitle,
    onBack,
    gradient: 'files',
  })

  const isSharedPinned = pinnedFolders.some(
    (p) => p.id === 'shared' || p.overlayType === 'shared' || p.path === '/Downloads/Amethyst Transfers'
  )
  const otherPinned = pinnedFolders.filter(
    (p) => p.id !== 'shared' && p.overlayType !== 'shared' && p.path !== '/Downloads/Amethyst Transfers'
  )

  const startEnqueue = (item, policy = null) => {
    const jobInput = {
      ...item,
      direction: 'phone-to-pc',
      source: 'This phone',
      target: pcName,
    }
    if (!policy) {
      const dupes = findDuplicateJobs(queue, [jobInput])
      if (dupes.length > 0) {
        setDuplicatePrompt({ item: jobInput })
        return
      }
    }
    onEnqueue([jobInput], { duplicatePolicy: policy || 'keep-both' })
    setPickerOpen(false)
    setDuplicatePrompt(null)
  }

  const handlePickedFiles = (pickedList) => {
    const picked = Array.from(pickedList || [])
    if (picked.length === 0) return
    const jobs = picked.map((f) => {
      const kind = classifyPickedFile(f)
      const ext = getExtensionFromName(f.name)
      const localUrl =
        (kind === 'image' || kind === 'video') && typeof URL !== 'undefined' && URL.createObjectURL
          ? URL.createObjectURL(f)
          : ''
      return {
        fileName: f.name,
        ext,
        mime: f.type || 'application/octet-stream',
        kind,
        localUrl,
        size: f.size || 0,
        rawFile: f,
      }
    })
    if (jobs.length === 1) {
      startEnqueue(jobs[0])
    } else {
      onEnqueue(
        jobs.map((it) => ({
          ...it,
          direction: 'phone-to-pc',
          source: 'This phone',
          target: pcName,
        })),
        { duplicatePolicy: 'keep-both' }
      )
      setPickerOpen(false)
    }
  }

  return (
    <div className="m2-overlay" data-screen="files">
      <div className={skyClass}>
        {header}

        <main className="m2-scroll m2-scroll--overlay">
          <div className="m3-files-hero">
            {active ? (
              <>
                <p className="m3-files-hero-pct">{active.progress}%</p>
                <p className="m3-files-hero-sub">
                  {active.fileName}
                  {active.rate ? `, ${active.rate}` : ', queued'}
                </p>
              </>
            ) : (
              <>
                <p className="m3-files-hero-pct">{summary.completeCount}</p>
                <p className="m3-files-hero-sub">
                  {summary.offlineCount > 0
                    ? `${summary.offlineCount} waiting for ${pcName}`
                    : queue.length === 0
                      ? 'No active transfers'
                      : 'All transfers complete'}
                </p>
              </>
            )}
          </div>

          <Phase3Segmented
            label="Files sections"
            value="transfers"
            onChange={(next) => {
              if (next === 'shared') onOpenSharedFolder?.()
              else if (next === 'pc') onOpenTab('files-pc')
              else if (next === 'nearby') onOpenTab('nearby')
            }}
            options={[
              { id: 'transfers', label: 'Transfers' },
              { id: 'shared', label: 'Synced' },
              { id: 'pc', label: 'PC files' },
              { id: 'nearby', label: 'Nearby' },
            ]}
          />

          {!pcConnected && (
            <div className="m3-banner m3-banner--warn" role="status">
              <WifiOff size={20} strokeWidth={1.8} color="#111318" style={{ flex: 'none' }} />
              <span className="m3-banner-copy">
                <b>{pcName} is offline</b>
                <span>New sends queue with Send when reconnected.</span>
              </span>
              <AppButton variant="plain" className="m3-row-trail" onClick={onOpenDisconnected}>
                Recover
              </AppButton>
            </div>
          )}

          {/* Live Shared Folder & Pinned Folders Card */}
          <div className="m2-group m3-group">
            <div className="m2-row">
              <AppButton
                variant="plain"
                onClick={() => onOpenSharedFolder?.()}
                style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left' }}
              >
                <span
                  className="m2-row-ic"
                  style={{ borderRadius: 12, background: '#EAF2FF', color: '#0A5FE0' }}
                >
                  <FolderUp size={18} strokeWidth={2} />
                </span>
                <span className="m2-row-copy">
                  <b>Synced folder</b>
                  <span className="m3-tabular">
                    ~/Amethyst Synced · {sharedNotesCount} links &amp; notes
                  </span>
                </span>
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-row-trail m3-row-trail--muted"
                aria-label={isSharedPinned ? 'Unpin synced folder' : 'Pin synced folder'}
                aria-pressed={isSharedPinned}
                onClick={() =>
                  onTogglePinFolder?.({
                    id: 'shared',
                    name: 'Shared folder',
                    path: '/Downloads/Amethyst Transfers',
                    overlayType: 'shared',
                  })
                }
              >
                <Pin
                  size={15}
                  strokeWidth={2}
                  color={isSharedPinned ? '#0A5FE0' : '#5B6270'}
                  fill={isSharedPinned ? '#0A5FE0' : 'none'}
                />
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-row-trail"
                aria-label="Open shared folder"
                onClick={() => onOpenSharedFolder?.()}
              >
                <ChevronRight size={17} strokeWidth={2} />
              </AppButton>
            </div>

            {otherPinned.map((pin) => (
              <div key={pin.id || pin.path} className="m2-row">
                <AppButton
                  variant="plain"
                  onClick={() => onOpenPinnedFolder?.(pin)}
                  style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left' }}
                >
                  <span
                    className="m2-row-ic"
                    style={{ borderRadius: 12, background: '#EEF2F9', color: '#0A5FE0' }}
                  >
                    {renderFolderGlyph(pin.name, pin.name, 17, 2)}
                  </span>
                  <span className="m2-row-copy">
                    <b>{pin.name}</b>
                    <span>Pinned PC folder · {pin.path}</span>
                  </span>
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m3-row-trail m3-row-trail--muted"
                  aria-label={`Unpin ${pin.name}`}
                  onClick={() => onTogglePinFolder?.(pin)}
                >
                  <Pin size={15} strokeWidth={2} color="#0A5FE0" fill="#0A5FE0" />
                </AppButton>
                <AppButton
                  variant="plain"
                  className="m3-row-trail"
                  onClick={() => onOpenPinnedFolder?.(pin)}
                >
                  Open
                </AppButton>
              </div>
            ))}
          </div>

          {queue.length === 0 ? (
            <div className="m2-group m3-group" style={{ padding: 20, textAlign: 'center' }}>
              <Upload size={24} strokeWidth={1.8} color="#0A5FE0" style={{ margin: '0 auto 8px' }} />
              <p style={{ fontSize: 15, fontWeight: 600 }}>No transfers yet</p>
              <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
                Send a file from this phone or download from {pcName}.
              </p>
            </div>
          ) : (
            <div className="m2-group m3-group">
              {queue.map((job) => {
                const isWorking = job.status === 'working'
                const isPaused = job.status === 'paused'
                const isFailed = job.status === 'failed'
                const isOffline = job.status === 'offline'
                const isComplete = job.status === 'complete'

                const metaText = isWorking
                  ? `${job.progress}%, ${job.rate || 'Sending'}, resumable`
                  : isPaused
                    ? `Paused at ${job.progress}% · ${formatBytes(job.transferredBytes)}`
                    : isOffline
                      ? 'Send when reconnected'
                      : isFailed
                        ? `Failed: ${job.error || 'Connection lost'}`
                        : isComplete
                          ? `${formatBytes(job.size)} · ${job.direction === 'pc-to-phone' ? 'Shared / Received' : job.verified ? 'Sent, verified' : 'Sent'}`
                          : 'Queued'

                return (
                  <div key={job.id} className="m2-row" style={{ alignItems: 'center' }}>
                    <AppButton
                      variant="plain"
                      onClick={() => setViewerJob(job)}
                      style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left' }}
                    >
                      <span style={{ position: 'relative', flex: 'none', display: 'inline-flex' }}>
                        <FileThumbOrIcon
                          fileName={job.fileName}
                          mime={job.mime}
                          kind={job.kind}
                          ext={job.ext}
                          path={job.path}
                          remoteName={job.remoteName || (isComplete ? job.fileName : '')}
                          thumbUrl={job.thumbUrl}
                          localUrl={job.localUrl}
                          size={42}
                          radius={12}
                        />
                        {isFailed ? (
                          <span className="m3-thumb-status" style={{ background: '#FDECEC', color: '#B42318' }} aria-hidden="true">
                            <AlertTriangle size={9} strokeWidth={2.4} />
                          </span>
                        ) : isComplete ? (
                          <span className="m3-thumb-status" style={{ background: '#16A34A', color: '#FFFFFF' }} aria-hidden="true">
                            <Check size={9} strokeWidth={2.8} />
                          </span>
                        ) : null}
                      </span>
                      <span className="m2-row-copy">
                        <b>{job.fileName}</b>
                        <span className="m3-tabular">{metaText}</span>
                        {(isWorking || isPaused) && (
                          <div className="m3-progress-track" aria-hidden="true">
                            <div
                              className="m3-progress-fill"
                              style={{ transform: `scaleX(${Math.max(0.03, job.progress / 100)})` }}
                            />
                          </div>
                        )}
                      </span>
                    </AppButton>

                    {isWorking && (
                      <AppButton variant="plain" className="m3-row-trail" onClick={() => onPause(job.id)}>
                        Pause
                      </AppButton>
                    )}
                    {(isPaused || isOffline) && (
                      <AppButton variant="plain" className="m3-row-trail" onClick={() => onResume(job.id)}>
                        {isOffline ? 'Retry' : 'Resume'}
                      </AppButton>
                    )}
                    {isFailed && (
                      <AppButton variant="plain" className="m3-row-trail" onClick={() => onRetry(job.id)}>
                        Retry
                      </AppButton>
                    )}
                    {isComplete && (
                      <AppButton variant="plain" className="m3-row-trail" onClick={() => setViewerJob(job)}>
                        Preview
                      </AppButton>
                    )}
                    {!isComplete && (
                      <AppButton
                        variant="plain"
                        className="m3-row-trail m3-row-trail--muted"
                        aria-label={`Cancel ${job.fileName}`}
                        onClick={() => onCancel(job.id)}
                      >
                        <Trash2 size={15} strokeWidth={1.8} />
                      </AppButton>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </main>

        <footer className="m3-bottom-bar">
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--primary"
            onClick={() => setPickerOpen(true)}
          >
            Send files
          </AppButton>
        </footer>
      </div>

      <Input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          handlePickedFiles(e.target.files)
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
          handlePickedFiles(e.target.files)
          e.target.value = ''
        }}
      />

      {pickerOpen && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Choose a file to send" onClick={() => setPickerOpen(false)}>
          <div className="m3-modal-sheet" onClick={(e) => e.stopPropagation()}>
            <h2 className="m2-section-h2">Send to {pcName}</h2>
            <p style={{ fontSize: 12, color: '#5B6270' }}>
              Sends into your Shared folder with live thumbnails and verification.
            </p>
            <div className="m2-group m3-group">
              <AppButton
                variant="plain"
                className="m3-row-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <span className="m2-row-ic">
                  <FolderOpen size={18} strokeWidth={1.9} />
                </span>
                <span className="m2-row-copy">
                  <b>Documents, code &amp; files</b>
                  <span>Pick any file from device storage</span>
                </span>
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-row-btn"
                onClick={() => mediaInputRef.current?.click()}
              >
                <span className="m2-row-ic">
                  <ImageIcon size={18} strokeWidth={1.9} />
                </span>
                <span className="m2-row-copy">
                  <b>Photos &amp; videos</b>
                  <span>Pick from gallery with instant thumbnails</span>
                </span>
              </AppButton>
            </div>
            <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => setPickerOpen(false)}>
              Cancel
            </AppButton>
          </div>
        </div>
      )}

      {duplicatePrompt && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Duplicate filename">
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">File already in queue</h2>
            <p style={{ fontSize: 13, color: '#5B6270' }}>
              {duplicatePrompt.item.fileName} already exists in transfers. Keep both, replace, or skip?
            </p>
            <div className="m3-action-row">
              <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => startEnqueue(duplicatePrompt.item, 'skip')}>
                Skip
              </AppButton>
              <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={() => startEnqueue(duplicatePrompt.item, 'replace')}>
                Replace
              </AppButton>
              <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={() => startEnqueue(duplicatePrompt.item, 'keep-both')}>
                Keep both
              </AppButton>
            </div>
          </div>
        </div>
      )}

      {viewerJob && (
        <FilePreviewSheet
          item={{
            ...viewerJob,
            remoteName: viewerJob.remoteName || (viewerJob.status === 'complete' ? viewerJob.fileName : ''),
          }}
          rawFile={getRawFile?.(viewerJob.id) || null}
          onClose={() => setViewerJob(null)}
          onSaveCopy={async (job, raw) => {
            await onSaveJobCopy?.(job, raw)
          }}
          onToast={onToast}
        />
      )}
    </div>
  )
}
