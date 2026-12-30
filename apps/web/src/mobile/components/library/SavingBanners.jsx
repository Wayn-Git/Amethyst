import { useState, useEffect, useCallback, useMemo } from 'react'
import { BLUE, MUTED, INK } from './tokens.js'
import { getShareJobs, getShareJob, retryShareJob, removeShareJob } from '../../shareQueue.js'
import { api } from '../../../api.js'
import { loadSavedItems, persistSavedItems } from '../../capturePipeline.js'
import { syncItemsBatchToDrive, computeItemHash, getTargetDriveFolder } from '../../driveSync.js'
import { getSecureKey } from '../../secureStorage.js'
import { getBundle } from '../../bundle.js'
import { deleteLibraryItemEverywhere } from '../../deleteLibraryItem.js'
import { isInstagramUrl } from '../../shareJob.js'
import { extractInstagramTier1, extractInstagramShortcode } from '../../instagramExtractor.js'

function cleanDisplayUrl(raw) {
  if (!raw) return ''
  try {
    const s = String(raw).trim()
    return s.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
  } catch {
    return String(raw)
  }
}

function formatErrorReason(err) {
  if (!err) return 'The site blocked access'
  const msg = String(err).toLowerCase()
  if (
    msg.includes('block') ||
    msg.includes('403') ||
    msg.includes('forbidden') ||
    msg.includes('captcha') ||
    msg.includes('cloudflare') ||
    msg.includes('waf') ||
    msg.includes('denied')
  ) {
    return 'The site blocked access'
  }
  if (
    msg.includes('login') ||
    msg.includes('auth') ||
    msg.includes('401') ||
    msg.includes('paywall') ||
    msg.includes('sign in') ||
    msg.includes('cookie') ||
    msg.includes('re-scan qr')
  ) {
    return 'Sign-in or pairing needed'
  }
  if (
    msg.includes('timeout') ||
    msg.includes('network') ||
    msg.includes('connect') ||
    msg.includes('dns') ||
    msg.includes('unreachable') ||
    msg.includes('econnrefused') ||
    msg.includes('offline')
  ) {
    return 'Couldn’t reach this page right now'
  }
  if (
    msg.includes('drive') ||
    msg.includes('composio') ||
    msg.includes('folder') ||
    msg.includes('storage')
  ) {
    return 'Cloud sync paused'
  }
  if (
    msg.includes('gemini') ||
    msg.includes('llm') ||
    msg.includes('model') ||
    msg.includes('quota') ||
    msg.includes('429') ||
    msg.includes('rate limit')
  ) {
    return 'AI summary paused — try again shortly'
  }
  if (msg.includes('404') || msg.includes('not found')) {
    return 'This link could not be found'
  }
  if (msg.includes('unsupported') || msg.includes('malformed')) {
    return 'Unsupported link format'
  }
  return 'Could not load details from this site'
}

export default function SavingBanners({ items = [], onRefresh, showToast, onSyncingChange }) {
  const [shareQueueJobs, setShareQueueJobs] = useState([])
  const [retryingIds, setRetryingIds] = useState(() => new Set())
  const [savingPlainIds, setSavingPlainIds] = useState(() => new Set())

  // Poll shareQueue
  useEffect(() => {
    const update = () => {
      const all = getShareJobs()
      setShareQueueJobs(all)
    }
    update()
    const timer = setInterval(update, 1500)
    return () => clearInterval(timer)
  }, [])

  // Aggregate active & failed jobs from shareQueue and backend items
  const { activeJobs, failedJobs } = useMemo(() => {
    const seenUrls = new Set()
    const seenIds = new Set()

    const active = []
    const failed = []

    // 1. Share queue jobs
    for (const j of shareQueueJobs) {
      const normUrl = cleanDisplayUrl(j.url || j.rawText)
      const jIdStr = String(j.id)
      const isRetrying = retryingIds.has(jIdStr)
      const isSavingPlain = savingPlainIds.has(jIdStr)

      if ((j.state === 'queued' || j.state === 'processing' || isRetrying || isSavingPlain)) {
        const jobTs = new Date(j.updatedAt || j.createdAt || 0).getTime()
        const isStaleJob = !isRetrying && !isSavingPlain && jobTs > 0 && (Date.now() - jobTs > 3 * 60 * 1000)
        if (isStaleJob) continue
        if (normUrl) seenUrls.add(normUrl)
        seenIds.add(jIdStr)
        active.push({
          id: jIdStr,
          url: j.url || j.rawText,
          title: isSavingPlain
            ? 'Saving plain link…'
            : isRetrying
            ? 'Retrying…'
            : j.title || (j.state === 'processing' ? 'Reading link…' : cleanDisplayUrl(j.url || j.rawText)),
          progressPercent: isSavingPlain ? 80 : isRetrying ? 60 : j.state === 'processing' ? 55 : 25,
          progressText: isSavingPlain
            ? 'Saving to device and Google Drive…'
            : isRetrying
            ? 'Retrying link capture…'
            : j.progress || (j.state === 'processing' ? 'Step 2 of 4 · Finding title and creator' : 'Queued…'),
          isQueued: j.state === 'queued' && !isRetrying && !isSavingPlain,
          isShareQueue: true,
        })
      } else if (j.state === 'completed') {
        const completedAge = Date.now() - new Date(j.completedAt || j.updatedAt || 0).getTime()
        if (completedAge < 4000) {
          if (normUrl) seenUrls.add(normUrl)
          seenIds.add(jIdStr)
          active.push({
            id: jIdStr,
            url: j.url || j.rawText,
            title: j.title || cleanDisplayUrl(j.url || j.rawText) || 'Saved to Library',
            progressPercent: 100,
            progressText: 'Saved to Library',
            isQueued: false,
            isCompleted: true,
            isShareQueue: true,
          })
        }
      } else if (j.state === 'failed') {
        if (normUrl) seenUrls.add(normUrl)
        seenIds.add(jIdStr)
        failed.push({
          id: jIdStr,
          url: j.url || j.rawText,
          title: j.title || cleanDisplayUrl(j.url || j.rawText),
          error: j.error || 'The site blocked access',
          isShareQueue: true,
        })
      }
    }

    // 2. Backend items with status received/processing/enriching/failed
    if (Array.isArray(items)) {
      for (const it of items) {
        const itId = String(it.id)
        const normUrl = cleanDisplayUrl(it.url)
        if (seenIds.has(itId) || (normUrl && seenUrls.has(normUrl))) {
          continue
        }

        const isRetrying = retryingIds.has(itId)
        const isSavingPlain = savingPlainIds.has(itId)

        if (isRetrying || isSavingPlain) {
          seenIds.add(itId)
          if (normUrl) seenUrls.add(normUrl)
          active.push({
            id: itId,
            backendId: it.id,
            url: it.url,
            title: isSavingPlain ? 'Saving plain link…' : 'Retrying…',
            progressPercent: isSavingPlain ? 80 : 60,
            progressText: isSavingPlain ? 'Saving to device and Google Drive…' : 'Retrying link capture…',
            isQueued: false,
            isBackend: true,
          })
        } else if (it.status === 'received' || it.status === 'processing' || it.status === 'enriching') {
          const itemTs = new Date(it.updated_at || it.savedAt || it.created_at || 0).getTime()
          const isStaleItem = itemTs > 0 && (Date.now() - itemTs > 3 * 60 * 1000)
          if (isStaleItem) continue
          seenIds.add(itId)
          if (normUrl) seenUrls.add(normUrl)
          active.push({
            id: itId,
            backendId: it.id,
            url: it.url,
            title: it.title && it.title !== it.url ? it.title : 'Reading link…',
            progressPercent: it.status === 'enriching' ? 75 : 55,
            progressText:
              it.status === 'enriching'
                ? 'Step 3 of 4 · Writing summary and tags'
                : 'Step 2 of 4 · Finding title and creator',
            isQueued: it.status === 'received',
            isBackend: true,
          })
        } else if (it.status === 'failed') {
          seenIds.add(itId)
          if (normUrl) seenUrls.add(normUrl)
          failed.push({
            id: itId,
            backendId: it.id,
            url: it.url,
            title: it.title || cleanDisplayUrl(it.url),
            error: it.capture_note || 'The site blocked access',
            isBackend: true,
          })
        }
      }
    }

    return { activeJobs: active, failedJobs: failed }
  }, [shareQueueJobs, items, retryingIds, savingPlainIds])

  // Inform parent of active syncing count
  useEffect(() => {
    onSyncingChange?.(activeJobs.length)
  }, [activeJobs.length, onSyncingChange])

  // Retry action
  const handleTryAgain = useCallback(
    async (job) => {
      const jobId = String(job.id)
      setRetryingIds((prev) => new Set(prev).add(jobId))
      try {
        const inQueue = getShareJob(job.id)
        if (inQueue) {
          await retryShareJob(job.id)
          await new Promise((r) => setTimeout(r, 600))
        }

        const backendId =
          job.backendId || (typeof job.id === 'number' || /^\d+$/.test(job.id) ? job.id : null)
        if (backendId) {
          try {
            await api.retryLibraryItem(backendId)
          } catch (err) {
            console.warn('Backend retry item notice:', err)
          }
        }

        if (job.url) {
          try {
            const { enqueueSave } = await import('../../capturePipeline.js')
            await enqueueSave(job.url)
          } catch {}
        }

        onRefresh?.()
        showToast?.('Retrying link capture…', 'saving')
      } catch (err) {
        console.warn('Retry failed:', err)
        showToast?.('Retry failed', 'error')
      } finally {
        setTimeout(() => {
          setRetryingIds((prev) => {
            const next = new Set(prev)
            next.delete(jobId)
            return next
          })
        }, 1200)
      }
    },
    [onRefresh, showToast]
  )

  // Save as plain link action
  const handleSaveAsPlainLink = useCallback(
    async (job) => {
      const jobId = String(job.id)
      setSavingPlainIds((prev) => new Set(prev).add(jobId))
      try {
        const rawUrl = (job.url || job.rawText || '').trim()
        const isReel = isInstagramUrl(rawUrl)
        const shortcode = isReel ? extractInstagramShortcode(rawUrl) : null
        const title = job.title && job.title !== rawUrl
          ? job.title
          : (isReel && shortcode ? `Instagram Reel (${shortcode})` : cleanDisplayUrl(rawUrl))
        const hash = computeItemHash(rawUrl || String(jobId))

        const plainItem = {
          id: hash,
          url: rawUrl,
          canonicalUrl: rawUrl,
          title: title || (isReel ? 'Instagram Reel' : 'Plain link'),
          kind: isReel ? 'video' : 'article',
          mediaType: isReel ? 'video' : 'url',
          media_type: isReel ? 'video' : 'url',
          route: isReel ? 'instagram' : 'link',
          status: 'ready',
          local_only: true,
          notes: '',
          embedUrl: isReel && shortcode ? `https://www.instagram.com/reel/${shortcode}/embed/` : (isReel ? rawUrl : ''),
          savedAt: new Date().toISOString(),
          tags: isReel ? ['#instagram', '#reel'] : ['#link'],
          resources: [],
          thumbnail_url: job.thumbnail_url || job.partialItem?.thumbnail_url || null,
        }

        // 1. Local storage save (guaranteed zero loss)
        const saved = loadSavedItems()
        persistSavedItems([plainItem, ...saved.filter((i) => i.id !== hash && (!rawUrl || i.url !== rawUrl))])

        // 2. Sync to Google Drive
        try {
          const bundle = await getBundle().catch(() => null)
          const composioKey = (await getSecureKey('COMPOSIO_API_KEY')) || bundle?.composio?.api_key
          const folderConfig = getTargetDriveFolder(bundle)
          if (composioKey) {
            await syncItemsBatchToDrive({
              items: [plainItem],
              folderId: folderConfig.folderId,
              folderName: folderConfig.fallbackFolderName,
              apiKey: composioKey,
            })
          }
        } catch (driveErr) {
          console.warn('[PlainLink] Drive sync deferred:', driveErr)
        }

        // 3. Remove from shareQueue if it was a queue job
        removeShareJob(job.id)
        if (hash !== job.id) removeShareJob(hash)

        // 4. If Instagram, trigger background Tier 1 extraction without blocking user
        if (isReel) {
          (async () => {
            try {
              const tier1 = await extractInstagramTier1(rawUrl)
              if (tier1 && tier1.status !== 'unavailable' && tier1.status !== 'error') {
                const thumb = tier1.thumbnailUrl || tier1.displayUrl
                const rawTitle = tier1.caption ? tier1.caption.trim().split('\n')[0] : ''
                const displayTitle = rawTitle
                  ? (rawTitle.length > 70 ? rawTitle.slice(0, 70) + '…' : rawTitle)
                  : plainItem.title
                const updated = {
                  ...plainItem,
                  title: displayTitle || plainItem.title,
                  caption: tier1.caption || '',
                  notes: '',
                  thumbnail_url: thumb || plainItem.thumbnail_url,
                  thumbnailUrl: thumb || plainItem.thumbnail_url,
                  video_url: tier1.videoUrl || null,
                  videoUrl: tier1.videoUrl || null,
                  author: (typeof tier1.owner === 'object' ? tier1.owner?.username : tier1.owner) || '',
                }
                const cur = loadSavedItems()
                persistSavedItems(cur.map((i) => (i.id === hash || i.url === rawUrl ? { ...i, ...updated } : i)))
                window.dispatchEvent(new CustomEvent('amethyst:library:item-updated', { detail: updated }))
              }
            } catch (bgErr) {
              console.warn('[PlainLink] Background Tier 1 extraction notice:', bgErr)
            }
          })()
        }

        // 5. Best-effort PC backend sync
        const backendId =
          job.backendId || (typeof job.id === 'number' || /^\d+$/.test(job.id) ? job.id : null)
        if (backendId) {
          try {
            await api.updateLibraryItem(backendId, {
              status: 'ready',
              notes: plainItem.notes,
            })
          } catch {}
        } else if (rawUrl) {
          try {
            await api.createLibraryItem({
              url: rawUrl,
              title: plainItem.title,
              kind: plainItem.kind,
              notes: plainItem.notes,
              text: `> ${rawUrl}\n\n${plainItem.notes}`,
              force: true,
            })
          } catch {}
        }

        // Trigger refresh so the item appears under Saved
        onRefresh?.()

        // Show Liquid Glass Toast with Undo
        showToast?.('Saved to Library', 'success', 'Undo', async () => {
          try {
            await deleteLibraryItemEverywhere(plainItem)
            onRefresh?.()
            showToast?.('Save undone', 'success')
          } catch (err) {
            console.warn('Undo plain link save failed:', err)
          }
        })
      } catch (err) {
        console.warn('Save as plain link failed:', err)
        showToast?.('Could not save plain link', 'error')
      } finally {
        setTimeout(() => {
          setSavingPlainIds((prev) => {
            const next = new Set(prev)
            next.delete(jobId)
            return next
          })
        }, 800)
      }
    },
    [onRefresh, showToast]
  )

  if (activeJobs.length === 0 && failedJobs.length === 0) return null

  return (
    <div style={{ marginBottom: 16 }}>
      {/* 1. SAVING NOW SECTION (§5.3) */}
      {activeJobs.length > 0 && (
        <div style={{ marginBottom: 18 }}>
          <div
            style={{
              margin: '20px 4px 12px',
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: '0.07em',
              textTransform: 'uppercase',
              color: '#636366',
            }}
          >
            Saving now
          </div>

          {activeJobs.map((job) => {
            if (job.isQueued) {
              return (
                <div
                  key={job.id}
                  style={{
                    display: 'flex',
                    gap: 12,
                    padding: 14,
                    borderRadius: 22,
                    background: '#fff',
                    boxShadow: '0 1px 2px rgba(0,0,0,.05), 0 4px 14px rgba(0,0,0,.05)',
                    marginBottom: 8,
                  }}
                >
                  <div
                    style={{
                      flex: 'none',
                      width: 84,
                      height: 84,
                      borderRadius: 16,
                      background: '#E5E5EA',
                      animation: 'pulse 1.8s ease-in-out infinite',
                    }}
                  />
                  <div
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center',
                      gap: 8,
                    }}
                  >
                    <div
                      style={{
                        height: 14,
                        width: '92%',
                        borderRadius: 6,
                        background: '#E5E5EA',
                        animation: 'pulse 1.8s ease-in-out infinite',
                      }}
                    />
                    <div
                      style={{
                        height: 14,
                        width: '64%',
                        borderRadius: 6,
                        background: '#E5E5EA',
                        animation: 'pulse 1.8s ease-in-out infinite',
                      }}
                    />
                    <div
                      style={{
                        height: 10,
                        width: '38%',
                        marginTop: 4,
                        borderRadius: 6,
                        background: '#E5E5EA',
                        animation: 'pulse 1.8s ease-in-out infinite',
                      }}
                    />
                  </div>
                </div>
              )
            }

            return (
              <div
                key={job.id}
                style={{
                  display: 'flex',
                  gap: 12,
                  padding: 14,
                  borderRadius: 22,
                  background: '#fff',
                  boxShadow: '0 1px 2px rgba(0,0,0,.05), 0 4px 14px rgba(0,0,0,.05)',
                  marginBottom: 8,
                }}
              >
                {/* Thumbnail 84x84 r16 bg #E5E5EA with spinner arc */}
                <div
                  style={{
                    position: 'relative',
                    flex: 'none',
                    width: 84,
                    height: 84,
                    borderRadius: 16,
                    background: '#E5E5EA',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {job.isCompleted ? (
                    <svg
                      width="30"
                      height="30"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#34C759"
                      strokeWidth="2.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <circle cx="12" cy="12" r="9" stroke="#34C759" strokeWidth="2.2" opacity="0.25" />
                      <path d="M8 12.5l2.5 2.5 5.5-5.5" />
                    </svg>
                  ) : (
                    <svg
                      width="30"
                      height="30"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="#0B5FD9"
                      strokeWidth="2.6"
                      strokeLinecap="round"
                      aria-hidden="true"
                      style={{ animation: 'spin 1s linear infinite' }}
                    >
                      <circle cx="12" cy="12" r="9" stroke="#C7C7CC" strokeWidth="2.6" opacity="0.6" />
                      <path d="M12 3a9 9 0 0 1 9 9" />
                    </svg>
                  )}
                </div>

                {/* Text, progress bar, step description */}
                <div
                  style={{
                    flex: 1,
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'center',
                    gap: 6,
                  }}
                >
                  <div
                    style={{
                      fontSize: 16,
                      fontWeight: 650,
                      letterSpacing: '-0.01em',
                      color: INK,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {job.title || 'Reading link…'}
                  </div>
                  <div
                    style={{
                      fontSize: 13,
                      color: MUTED,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {cleanDisplayUrl(job.url)}
                  </div>
                  <div
                    style={{
                      height: 6,
                      borderRadius: 3,
                      background: '#E5E5EA',
                      overflow: 'hidden',
                    }}
                  >
                    <div
                      style={{
                        width: `${job.progressPercent || 55}%`,
                        height: '100%',
                        borderRadius: 3,
                        background: job.isCompleted ? '#34C759' : BLUE,
                        transition: 'width 0.35s ease',
                      }}
                    />
                  </div>
                  <div style={{ fontSize: 12, color: MUTED }}>
                    {job.progressText || 'Step 2 of 4 · Finding title and creator'}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* 2. NEEDS ATTENTION / FAILED SECTION (§5.3) */}
      {failedJobs.length > 0 && (
        <div>
          <div
            style={{
              margin: '22px 4px 12px',
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: '0.07em',
              textTransform: 'uppercase',
              color: '#636366',
            }}
          >
            Needs attention
          </div>

          {failedJobs.map((job) => (
            <div
              key={job.id}
              style={{
                padding: 12,
                borderRadius: 22,
                background: '#fff',
                boxShadow: '0 0 0 1.5px #E8B4AF',
                marginBottom: 10,
              }}
            >
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                {/* Red warning triangle badge 44x44 r14 */}
                <div
                  style={{
                    flex: 'none',
                    width: 44,
                    height: 44,
                    borderRadius: 14,
                    background: '#FDECEA',
                    color: '#B3261E',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <svg
                    width="22"
                    height="22"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 8v5M12 16.5h.01" />
                    <path d="M10.3 4.2L2.7 17.5A2 2 0 004.4 20.5h15.2a2 2 0 001.7-3L13.7 4.2a2 2 0 00-3.4 0z" />
                  </svg>
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 16, fontWeight: 650, color: '#B3261E' }}>
                    Couldn’t read this link
                  </div>
                  <div
                    style={{
                      fontSize: 13,
                      color: MUTED,
                      marginTop: 2,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {formatErrorReason(job.error)} · {cleanDisplayUrl(job.url)}
                  </div>
                </div>
              </div>

              {/* Action Buttons: Try again & Save as plain link */}
              <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                <button
                  type="button"
                  disabled={retryingIds.has(job.id)}
                  onClick={() => handleTryAgain(job)}
                  style={{
                    flex: 1,
                    height: 44,
                    borderRadius: 12,
                    border: 0,
                    background: BLUE,
                    color: '#fff',
                    fontSize: 15,
                    fontWeight: 700,
                    cursor: 'pointer',
                    opacity: retryingIds.has(job.id) ? 0.75 : 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                  }}
                >
                  {retryingIds.has(job.id) ? 'Retrying…' : 'Try again'}
                </button>

                <button
                  type="button"
                  disabled={savingPlainIds.has(job.id)}
                  onClick={() => handleSaveAsPlainLink(job)}
                  style={{
                    flex: 1,
                    height: 44,
                    borderRadius: 12,
                    border: 0,
                    background: '#E5E5EA',
                    color: INK,
                    fontSize: 15,
                    fontWeight: 650,
                    cursor: 'pointer',
                    opacity: savingPlainIds.has(job.id) ? 0.75 : 1,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                  }}
                >
                  {savingPlainIds.has(job.id) ? 'Saving…' : 'Save as plain link'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
