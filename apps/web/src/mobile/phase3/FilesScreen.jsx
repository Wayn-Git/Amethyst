import { useRef, useState } from 'react'
import { AlertTriangle, Check, FileText, Folder, Trash2, Upload, WifiOff } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { Phase3Header, Phase3Segmented } from './Phase3Chrome.jsx'
import { findDuplicateJobs, getTransferSummary } from './transferEngine.js'

export default function FilesScreen({
  pcName = 'cavelinux',
  pcConnected,
  queue,
  sharedFolders = [],
  onBack,
  onOpenTab,
  onPause,
  onResume,
  onRetry,
  onCancel,
  onEnqueue,
  onUpdateSharedFolders,
  onOpenDisconnected,
  onToast,
}) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [foldersOpen, setFoldersOpen] = useState(false)
  const [viewerJob, setViewerJob] = useState(null)
  const [duplicatePrompt, setDuplicatePrompt] = useState(null)
  const fileInputRef = useRef(null)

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
              if (next === 'pc') onOpenTab('files-pc')
              else if (next === 'nearby') onOpenTab('nearby')
            }}
            options={[
              { id: 'transfers', label: 'Transfers' },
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
                  ? `${job.progress}%, ${job.rate || '12 MB/s'}, resumable`
                  : isPaused
                    ? `Paused at ${job.progress}% · ${formatBytes(job.transferredBytes)}`
                    : isOffline
                      ? 'Send when reconnected'
                      : isFailed
                        ? `Failed: ${job.error || 'Connection lost'}`
                        : isComplete
                          ? job.direction === 'pc-to-phone'
                            ? 'Received from PC'
                            : job.verified
                              ? 'Sent, verified'
                              : 'Sent'
                          : 'Queued'

                return (
                  <div key={job.id} className="m2-row" style={{ alignItems: 'center' }}>
                    <span className="m2-row-ic">
                      {isFailed ? (
                        <AlertTriangle size={18} strokeWidth={1.8} color="#B42318" />
                      ) : isComplete ? (
                        <Check size={18} strokeWidth={1.8} />
                      ) : (
                        <FileText size={18} strokeWidth={1.8} />
                      )}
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
                        Open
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

              <div className="m2-row">
                <span className="m2-row-ic">
                  <Folder size={18} strokeWidth={1.8} />
                </span>
                <span className="m2-row-copy">
                  <b>Shared folders</b>
                  <span className="m3-tabular">{sharedFolders.length} visible on PC</span>
                </span>
                <AppButton variant="plain" className="m3-row-trail" onClick={() => setFoldersOpen(true)}>
                  Edit
                </AppButton>
              </div>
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

      {pickerOpen && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Choose a file to send">
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">Choose from phone</h2>
            <p style={{ fontSize: 12, color: '#5B6270' }}>
              Uses the system document picker with scoped access only.
            </p>
            <Input
              ref={fileInputRef}
              type="file"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                const picked = Array.from(e.target.files || [])
                e.target.value = ''
                if (picked.length === 0) return
                const jobs = picked.map((f) => ({
                  fileName: f.name,
                  mime: f.type || 'application/octet-stream',
                  kind: (f.type || '').startsWith('image/') ? 'image' : 'file',
                  size: f.size || 0,
                  rawFile: f,
                }))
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
              }}
            />
            <AppButton
              variant="plain"
              className="m3-btn m3-btn--primary"
              onClick={() => fileInputRef.current?.click()}
            >
              Pick files from this phone
            </AppButton>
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

      {foldersOpen && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Shared folders">
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">Shared folders</h2>
            <p style={{ fontSize: 12, color: '#5B6270' }}>
              Only folders picked here are visible on {pcName}.
            </p>
            <div className="m2-group m3-group">
              {sharedFolders.map((f) => (
                <div key={f.id} className="m2-row">
                  <span className="m2-row-ic">
                    <Folder size={18} strokeWidth={1.8} />
                  </span>
                  <span className="m2-row-copy">
                    <b>{f.name}</b>
                    <span>{f.path}</span>
                  </span>
                  <AppButton
                    variant="plain"
                    className="m3-row-trail"
                    onClick={() => {
                      onUpdateSharedFolders(sharedFolders.filter((x) => x.id !== f.id))
                      onToast(`Removed ${f.name}`)
                    }}
                  >
                    Remove
                  </AppButton>
                </div>
              ))}
            </div>
            <div className="m3-action-row">
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                onClick={() => {
                  const id = `sf-${Date.now()}`
                  onUpdateSharedFolders([
                    ...sharedFolders,
                    { id, name: 'Downloads', path: '/Download', visibleOnPc: true },
                  ])
                  onToast('Added Downloads folder')
                }}
              >
                Add folder
              </AppButton>
              <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={() => setFoldersOpen(false)}>
                Done
              </AppButton>
            </div>
          </div>
        </div>
      )}

      {viewerJob && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label={viewerJob.fileName}>
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">{viewerJob.fileName}</h2>
            <p className="m3-tabular" style={{ fontSize: 13, color: '#5B6270' }}>
              {formatBytes(viewerJob.size)} · Checksum {viewerJob.checksum} · {viewerJob.verified ? 'Verified' : 'Ready'}
            </p>
            <div className="m3-action-row">
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                onClick={() => {
                  setViewerJob(null)
                  onToast(`Saved ${viewerJob.fileName} to Downloads`)
                }}
              >
                Save copy
              </AppButton>
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--primary"
                onClick={() => {
                  setViewerJob(null)
                  onToast(`Opened ${viewerJob.fileName}`)
                }}
              >
                Open in viewer
              </AppButton>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
