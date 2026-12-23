import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, Download, ExternalLink, Maximize2, Play, Trash2, X } from 'lucide-react'
import { copyText } from '../../api.js'
import AppButton from '../../components/ui/AppButton.jsx'
import { isNativeMobile } from '../../lib/credentials.js'
import {
  downloadPcFileToPhone,
  fetchRemoteFilePreview,
  fetchRemoteImageUrl,
  fetchRemoteMediaBlobUrl,
  getCachedRemoteImageUrl,
  getRemoteFileIconUrl,
  getRemotePcThumbUrl,
  getRemoteTransferThumbUrl,
  isLiveBackendAvailable,
  openLocalPhoneFile,
} from '../liveBridge.js'
import {
  getExtensionFromName,
  inferMediaCategory,
  renderFolderGlyph,
  renderRichAppOrFileIcon,
} from './fileIcons.jsx'
import { formatBytes } from './transferEngine.js'

function resolveThumbCandidate({ thumbUrl = '', path = '', remoteName = '', fileName = '', category = '' }) {
  if (thumbUrl) return thumbUrl
  if (category !== 'image' && category !== 'video') return ''
  if (path) return getRemotePcThumbUrl(path)
  if (remoteName) return getRemoteTransferThumbUrl(remoteName)
  if (fileName) return getRemoteTransferThumbUrl(fileName)
  return ''
}

function resolveHostIconCandidate({ lowerExt = '', path = '', fileName = '', isFolder = false }) {
  if (isFolder) return ''
  if (lowerExt === 'desktop' || lowerExt === 'appimage' || lowerExt === 'py') {
    return getRemoteFileIconUrl({ path, ext: lowerExt, name: fileName })
  }
  return ''
}

export function FileThumbOrIcon({
  fileName = '',
  mime = '',
  kind = '',
  ext = '',
  path = '',
  remoteName = '',
  thumbUrl = '',
  localUrl = '',
  isFolder = false,
  folderId = '',
  size = 40,
  radius = 12,
}) {
  const hostRef = useRef(null)
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined')
  const lowerExt = getExtensionFromName(fileName, ext)
  const category = inferMediaCategory({ fileName, mime, kind, ext: lowerExt })
  const effectiveThumbUrl = resolveThumbCandidate({
    thumbUrl,
    path,
    remoteName,
    fileName,
    category,
  })
  const [localFailed, setLocalFailed] = useState('')
  const effectiveLocalUrl = localUrl && localFailed !== localUrl ? localUrl : ''
  const hostIconUrl = resolveHostIconCandidate({ lowerExt, path, fileName, isFolder })
  const fetchTargetUrl = effectiveLocalUrl ? '' : effectiveThumbUrl || hostIconUrl

  const [fetched, setFetched] = useState({ target: '', url: '', failed: false })

  useEffect(() => {
    if (!visible || !fetchTargetUrl) return undefined
    const cached = getCachedRemoteImageUrl(fetchTargetUrl)
    if (cached) return undefined
    let active = true
    fetchRemoteImageUrl(fetchTargetUrl).then((url) => {
      if (!active) return
      if (url) {
        setFetched({ target: fetchTargetUrl, url, failed: false })
      }
    })
    return () => {
      active = false
    }
  }, [fetchTargetUrl, visible])

  useEffect(() => {
    if (visible || !fetchTargetUrl) return undefined
    const el = hostRef.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      const id = setTimeout(() => setVisible(true), 0)
      return () => clearTimeout(id)
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
          obs.disconnect()
        }
      },
      { rootMargin: '220px' }
    )
    obs.observe(el)
    return () => obs.disconnect()
  }, [visible, fetchTargetUrl])

  const cachedNow = fetchTargetUrl ? getCachedRemoteImageUrl(fetchTargetUrl) : ''
  const activeUrl = effectiveLocalUrl || cachedNow || (fetched.target === fetchTargetUrl ? fetched.url : '')
  const failedForTarget = Boolean(!effectiveLocalUrl && fetched.target === fetchTargetUrl && fetched.failed)

  const boxStyle = {
    width: size,
    height: size,
    borderRadius: radius,
    flex: 'none',
    position: 'relative',
    overflow: 'hidden',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  }

  if (isFolder) {
    return (
      <span
        ref={hostRef}
        className="m3-file-thumb"
        style={{ ...boxStyle, background: 'linear-gradient(155deg, #E8F1FF 0%, #D7E7FF 100%)', color: '#0A5FE0' }}
      >
        {renderFolderGlyph(fileName, folderId, Math.round(size * 0.48), 1.9)}
      </span>
    )
  }

  const showThumbImg = Boolean(activeUrl && !failedForTarget && (category === 'image' || category === 'video'))
  if (showThumbImg) {
    return (
      <span ref={hostRef} className="m3-file-thumb" style={{ ...boxStyle, background: '#E9EEF7' }}>
        <img
          src={activeUrl}
          alt=""
          loading="lazy"
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          onError={() => {
            if (effectiveLocalUrl) setLocalFailed(effectiveLocalUrl)
            else setFetched({ target: fetchTargetUrl, url: '', failed: true })
          }}
        />
        {category === 'video' && (
          <span className="m3-thumb-play" aria-hidden="true">
            <Play size={10} fill="#FFFFFF" color="#FFFFFF" />
          </span>
        )}
      </span>
    )
  }

  const showHostAppIcon = Boolean(activeUrl && !failedForTarget && hostIconUrl)
  if (showHostAppIcon) {
    return (
      <span
        ref={hostRef}
        className="m3-file-thumb"
        style={{ ...boxStyle, background: '#F6F8FC', padding: Math.round(size * 0.08) }}
      >
        <img
          src={activeUrl}
          alt=""
          loading="lazy"
          style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
          onError={() => {
            if (effectiveLocalUrl) setLocalFailed(effectiveLocalUrl)
            else setFetched({ target: fetchTargetUrl, url: '', failed: true })
          }}
        />
      </span>
    )
  }

  return (
    <span ref={hostRef} className="m3-file-thumb" style={boxStyle}>
      {renderRichAppOrFileIcon({ ext: lowerExt, kind, mime, size })}
    </span>
  )
}

export function FilePreviewSheet({
  item,
  rawFile = null,
  onClose,
  onSaveCopy,
  onDelete,
  onToast,
}) {
  const fileName = item?.fileName || item?.name || 'File'
  const fileSize = Number(item?.size ?? item?.bytes ?? rawFile?.size ?? 0)
  const ext = getExtensionFromName(fileName, item?.ext)
  const category = useMemo(
    () => inferMediaCategory({ fileName, mime: item?.mime || rawFile?.type, kind: item?.kind, ext }),
    [fileName, item?.mime, item?.kind, rawFile?.type, ext]
  )

  const [asyncPreview, setAsyncPreview] = useState({
    key: '',
    loading: false,
    mediaUrl: '',
    textPreview: '',
    truncated: false,
    error: '',
  })
  const [saving, setSaving] = useState(false)
  const [openingNative, setOpeningNative] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)

  const itemKey = `${item?.id || ''}:${item?.path || ''}:${item?.remoteName || ''}:${fileName}:${rawFile ? 'raw' : 'remote'}`

  useEffect(() => {
    let active = true
    let tempUrl = ''

    const loadPreview = async () => {
      try {
        if (rawFile instanceof File || rawFile instanceof Blob) {
          if (category === 'text') {
            const slice = rawFile.slice(0, 65536)
            const txt = await slice.text()
            if (!active) return
            setAsyncPreview({
              key: itemKey,
              loading: false,
              mediaUrl: '',
              textPreview: txt,
              truncated: rawFile.size > 65536,
              error: '',
            })
            return
          }
          if (category === 'image' || category === 'video' || category === 'audio' || category === 'pdf') {
            tempUrl = URL.createObjectURL(rawFile)
            if (active) {
              setAsyncPreview({
                key: itemKey,
                loading: false,
                mediaUrl: tempUrl,
                textPreview: '',
                truncated: false,
                error: '',
              })
            }
            return
          }
          if (active) {
            setAsyncPreview({ key: itemKey, loading: false, mediaUrl: '', textPreview: '', truncated: false, error: '' })
          }
          return
        }

        if (item?.localUrl && !String(item.localUrl).startsWith('blob:') && (category === 'image' || category === 'video' || category === 'audio')) {
          if (active) {
            setAsyncPreview({
              key: itemKey,
              loading: false,
              mediaUrl: item.localUrl,
              textPreview: '',
              truncated: false,
              error: '',
            })
          }
          return
        }

        if (!isLiveBackendAvailable()) {
          if (active) {
            setAsyncPreview({
              key: itemKey,
              loading: false,
              mediaUrl: item?.thumbUrl || '',
              textPreview: '',
              truncated: false,
              error: '',
            })
          }
          return
        }

        if (category === 'text') {
          const res = await fetchRemoteFilePreview(item)
          if (!active) return
          if (typeof res?.text === 'string') {
            setAsyncPreview({
              key: itemKey,
              loading: false,
              mediaUrl: '',
              textPreview: res.text,
              truncated: Boolean(res.truncated),
              error: '',
            })
          } else {
            setAsyncPreview({
              key: itemKey,
              loading: false,
              mediaUrl: '',
              textPreview: '',
              truncated: false,
              error: 'Text preview unavailable',
            })
          }
          return
        }

        if (category === 'image' || category === 'video' || category === 'audio') {
          const blobUrl = await fetchRemoteMediaBlobUrl(item, { inline: true })
          if (!active) return
          if (blobUrl) {
            setAsyncPreview({
              key: itemKey,
              loading: false,
              mediaUrl: blobUrl,
              textPreview: '',
              truncated: false,
              error: '',
            })
            return
          }
          const fallbackThumb = resolveThumbCandidate({
            thumbUrl: item?.thumbUrl,
            path: item?.path,
            remoteName: item?.remoteName,
            fileName,
            category,
          })
          if (fallbackThumb) {
            const thumb = await fetchRemoteImageUrl(fallbackThumb)
            if (active && thumb) {
              setAsyncPreview({
                key: itemKey,
                loading: false,
                mediaUrl: thumb,
                textPreview: '',
                truncated: false,
                error: '',
              })
              return
            }
          }
        }
        if (active) {
          setAsyncPreview({ key: itemKey, loading: false, mediaUrl: '', textPreview: '', truncated: false, error: '' })
        }
      } catch (err) {
        if (active) {
          setAsyncPreview({
            key: itemKey,
            loading: false,
            mediaUrl: '',
            textPreview: '',
            truncated: false,
            error: err?.message || 'Could not load preview',
          })
        }
      }
    }

    loadPreview()
    return () => {
      active = false
      if (tempUrl) {
        setTimeout(() => URL.revokeObjectURL(tempUrl), 1000)
      }
    }
  }, [itemKey, item, rawFile, category, fileName])

  const loading = asyncPreview.key !== itemKey || asyncPreview.loading
  const mediaUrl = asyncPreview.key === itemKey ? asyncPreview.mediaUrl : ''
  const textPreview = asyncPreview.key === itemKey ? asyncPreview.textPreview : ''
  const truncated = asyncPreview.key === itemKey ? asyncPreview.truncated : false
  const previewError = asyncPreview.key === itemKey ? asyncPreview.error : ''

  const handleSave = async () => {
    if (saving) return
    setSaving(true)
    try {
      if (onSaveCopy) {
        await onSaveCopy(item, rawFile)
      } else {
        const res = await downloadPcFileToPhone(rawFile ? { ...item, rawFile } : item)
        onToast?.(res?.savedPath ? `Saved to ${res.savedPath}` : `Saved ${fileName}`)
      }
    } catch (err) {
      onToast?.(err?.message || `Failed to save ${fileName}`)
    } finally {
      setSaving(false)
    }
  }

  const handleOpenOnPhone = async () => {
    if (openingNative) return
    setOpeningNative(true)
    try {
      if (item?.nativeUri) {
        await openLocalPhoneFile({ uri: item.nativeUri, name: fileName, mime: item?.mime })
        return
      }
      const saved = await downloadPcFileToPhone(rawFile ? { ...item, rawFile } : item)
      await openLocalPhoneFile({ uri: saved.uri, name: saved.name || fileName, mime: saved.mime || item?.mime })
    } catch (err) {
      onToast?.(err?.message || 'Saved to Downloads/Amethyst; open with phone Files app')
    } finally {
      setOpeningNative(false)
    }
  }

  const handleCopyText = async () => {
    if (!textPreview) return
    const ok = await copyText(textPreview)
    if (ok) {
      setCopiedCode(true)
      setTimeout(() => setCopiedCode(false), 1200)
      onToast?.('Copied preview text')
    }
  }

  return (
    <>
      <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label={fileName} onClick={onClose}>
        <div className="m3-modal-sheet m3-preview-sheet" onClick={(e) => e.stopPropagation()}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <FileThumbOrIcon
              fileName={fileName}
              mime={item?.mime}
              kind={item?.kind}
              ext={ext}
              path={item?.path}
              remoteName={item?.remoteName}
              thumbUrl={item?.thumbUrl}
              localUrl={item?.localUrl}
              size={44}
              radius={12}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2
                className="m2-section-h2"
                style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
              >
                {fileName}
              </h2>
              <p className="m3-tabular" style={{ fontSize: 12, color: '#5B6270', marginTop: 2 }}>
                {fileSize > 0 ? formatBytes(fileSize) : item?.meta || 'File'}
                {ext ? ` · ${ext.toUpperCase()}` : ''}
                {item?.verified ? ' · Verified' : ''}
              </p>
            </div>
            {(category === 'image' || category === 'video' || (category === 'text' && textPreview)) && (
              <AppButton
                variant="plain"
                className="m3-row-trail m3-row-trail--muted"
                aria-label="Expand preview"
                onClick={() => setFullscreen(true)}
              >
                <Maximize2 size={17} strokeWidth={1.9} />
              </AppButton>
            )}
            <AppButton
              variant="plain"
              className="m3-row-trail m3-row-trail--muted"
              aria-label="Close preview"
              onClick={onClose}
            >
              <X size={18} strokeWidth={2} />
            </AppButton>
          </div>

          <div className="m3-preview-stage">
            {loading ? (
              <p style={{ fontSize: 13, color: '#5B6270' }}>Loading preview…</p>
            ) : category === 'image' && mediaUrl ? (
              <AppButton
                variant="plain"
                className="m3-preview-media-btn"
                onClick={() => setFullscreen(true)}
                aria-label="Open full image"
              >
                <img src={mediaUrl} alt={fileName} className="m3-preview-img" />
              </AppButton>
            ) : category === 'video' && mediaUrl ? (
              <video src={mediaUrl} controls playsInline preload="metadata" className="m3-preview-video" />
            ) : category === 'audio' && mediaUrl ? (
              <div style={{ width: '100%', padding: '16px 14px', display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}>
                <FileThumbOrIcon fileName={fileName} mime={item?.mime} kind="audio" ext={ext} size={56} radius={16} />
                <audio src={mediaUrl} controls style={{ width: '100%' }} />
              </div>
            ) : category === 'text' && textPreview ? (
              <pre className="m3-preview-code m2-selectable">
                <code>{textPreview}{truncated ? '\n\n… (truncated to 64 KB)' : ''}</code>
              </pre>
            ) : (
              <div style={{ padding: '22px 16px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                <FileThumbOrIcon
                  fileName={fileName}
                  mime={item?.mime}
                  kind={item?.kind}
                  ext={ext}
                  path={item?.path}
                  remoteName={item?.remoteName}
                  thumbUrl={item?.thumbUrl}
                  localUrl={item?.localUrl}
                  size={60}
                  radius={16}
                />
                <p style={{ fontSize: 13, fontWeight: 600, color: '#111318' }}>
                  {previewError || (category === 'pdf' ? 'PDF document ready' : 'Ready to open or save')}
                </p>
                {item?.path && (
                  <p style={{ fontSize: 11, color: '#5B6270', wordBreak: 'break-all' }}>
                    {item.path}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="m3-action-row" style={{ flexWrap: 'wrap' }}>
            {category === 'text' && textPreview && (
              <AppButton variant="plain" className="m3-btn m3-btn--secondary" onClick={handleCopyText}>
                {copiedCode ? <Check size={15} strokeWidth={2.2} /> : <Copy size={15} strokeWidth={1.9} />}
                <span>{copiedCode ? 'Copied' : 'Copy'}</span>
              </AppButton>
            )}
            {isNativeMobile() && (
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--secondary"
                disabled={openingNative}
                onClick={handleOpenOnPhone}
              >
                <ExternalLink size={15} strokeWidth={2} />
                <span>{openingNative ? 'Opening…' : 'Open app'}</span>
              </AppButton>
            )}
            <AppButton
              variant="plain"
              className="m3-btn m3-btn--primary"
              disabled={saving}
              onClick={handleSave}
            >
              <Download size={15} strokeWidth={2} />
              <span>{saving ? 'Saving…' : 'Save to phone'}</span>
            </AppButton>
            {onDelete && (
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--danger-soft"
                style={{ flex: 'none', padding: '0 14px' }}
                aria-label={`Delete ${fileName}`}
                onClick={() => onDelete(item)}
              >
                <Trash2 size={15} strokeWidth={2} />
              </AppButton>
            )}
          </div>
        </div>
      </div>

      {fullscreen && (
        <div className="m3-lightbox" role="dialog" aria-modal="true" aria-label={`Full preview ${fileName}`} onClick={() => setFullscreen(false)}>
          <div className="m3-lightbox-bar" onClick={(e) => e.stopPropagation()}>
            <span className="m3-lightbox-title">{fileName}</span>
            <AppButton variant="plain" className="m2-icon-btn" aria-label="Close fullscreen" onClick={() => setFullscreen(false)}>
              <X size={20} strokeWidth={2} />
            </AppButton>
          </div>
          <div className="m3-lightbox-body" onClick={(e) => e.stopPropagation()}>
            {category === 'image' && mediaUrl && (
              <img src={mediaUrl} alt={fileName} className="m3-lightbox-img" />
            )}
            {category === 'video' && mediaUrl && (
              <video src={mediaUrl} controls autoPlay playsInline className="m3-lightbox-img" />
            )}
            {category === 'text' && textPreview && (
              <pre className="m3-lightbox-code m2-selectable">
                <code>{textPreview}</code>
              </pre>
            )}
          </div>
        </div>
      )}
    </>
  )
}
