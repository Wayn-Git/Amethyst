import { Button as HouseButton } from './ui/bento/index.jsx'
import { AnimatePresence, motion } from 'framer-motion'
import Icon from './Icon.jsx'
import { REDUCED_MOTION } from '../motion.js'

const IMAGE_EXTS = new Set(['PNG', 'JPG', 'JPEG', 'WEBP', 'GIF', 'BMP', 'SVG', 'HEIC', 'AVIF'])
const SHEET_EXTS = new Set(['CSV', 'TSV', 'XLS', 'XLSX', 'ODS', 'NUMBERS'])
const SLIDE_EXTS = new Set(['PPT', 'PPTX', 'KEY', 'ODP'])
const CODE_EXTS = new Set([
  'JS', 'TS', 'JSX', 'TSX', 'PY', 'JSON', 'HTML', 'CSS', 'SCSS',
  'SH', 'BASH', 'RS', 'GO', 'SQL', 'YAML', 'YML', 'TOML', 'C', 'CPP', 'H', 'JAVA', 'RB',
])
const MEDIA_EXTS = new Set(['MP4', 'MOV', 'WEBM', 'MKV', 'AVI', 'MP3', 'WAV', 'M4A', 'OGG', 'FLAC'])

function classifyFile(file) {
  const name = String(file?.name || 'file')
  const parts = name.split('.')
  const ext = (parts.length > 1 ? parts.pop() : 'FILE').toUpperCase()
  const mime = String(file?.content_type || file?.type || '').toLowerCase()

  if (mime.startsWith('image/') || IMAGE_EXTS.has(ext)) return { kind: 'image', ext }
  if (SHEET_EXTS.has(ext) || mime.includes('spreadsheet') || mime.includes('csv')) return { kind: 'sheet', ext }
  if (SLIDE_EXTS.has(ext) || mime.includes('presentation')) return { kind: 'slide', ext }
  if (CODE_EXTS.has(ext)) return { kind: 'code', ext }
  if (MEDIA_EXTS.has(ext) || mime.startsWith('video/') || mime.startsWith('audio/')) return { kind: 'media', ext }
  return { kind: 'doc', ext }
}

function TileBadge({ kind }) {
  const iconName =
    kind === 'sheet'
      ? 'grid'
      : kind === 'slide'
        ? 'layers'
        : kind === 'code'
          ? 'code'
          : kind === 'media'
            ? 'play'
            : 'paperclip'

  return (
    <span className={`doc-tile-icon-badge doc-tile-icon-badge--${kind}`} aria-hidden="true">
      <Icon name={iconName} size={13} weight="bold" />
    </span>
  )
}

function AttachmentTile({
  item,
  isUploading,
  progress = 100,
  onRemove,
}) {
  const { kind } = classifyFile(item)
  const isImage = kind === 'image' && Boolean(item.previewUrl)
  const pct = Math.max(0, Math.min(100, Math.round(progress)))
  const showProgress = isUploading || (item._justFinished && pct <= 100)
  const showDismiss = !isUploading

  return (
    <motion.div
      layout={!REDUCED_MOTION}
      initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.86, filter: 'blur(4px)' }}
      animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
      exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.84, filter: 'blur(4px)' }}
      transition={{ duration: REDUCED_MOTION ? 0.01 : 0.2, ease: [0.16, 1, 0.3, 1] }}
      className={`doc-tile${isImage ? ' doc-tile--image' : ' doc-tile--file'}`}
      title={item.name}
    >
      {/* Clockwise Accent Progress Border */}
      {showProgress && (
        <svg className="doc-tile-progress-svg" viewBox="0 0 56 56" aria-hidden="true">
          <rect
            className="doc-tile-progress-rect"
            x="1"
            y="1"
            width="54"
            height="54"
            rx="11"
            ry="11"
            pathLength="100"
            strokeDasharray="100"
            strokeDashoffset={100 - pct}
            style={{ opacity: isUploading ? 1 : 0 }}
          />
        </svg>
      )}

      {/* Corner Slot: 9px % while uploading -> blurs into X dismiss on settle */}
      <div className="doc-tile-corner-slot">
        <AnimatePresence mode="wait" initial={false}>
          {showDismiss ? (
            <motion.span
              key="dismiss"
              initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.72, filter: 'blur(3px)' }}
              animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
              exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.72, filter: 'blur(3px)' }}
              transition={{ duration: REDUCED_MOTION ? 0.01 : 0.16, ease: [0.16, 1, 0.3, 1] }}
              style={{ display: 'inline-flex' }}
            >
              <HouseButton
                type="button"
                className="doc-tile-dismiss"
                onClick={() => onRemove?.(item)}
                title={`Remove ${item.name}`}
                aria-label={`Remove ${item.name}`}
              >
                <Icon name="x" size={9} weight="bold" />
              </HouseButton>
            </motion.span>
          ) : (
            <motion.span
              key="pct"
              className="doc-tile-pct"
              initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.85, filter: 'blur(2px)' }}
              animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
              exit={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, scale: 0.75, filter: 'blur(4px)' }}
              transition={{ duration: REDUCED_MOTION ? 0.01 : 0.15, ease: [0.16, 1, 0.3, 1] }}
            >
              {pct}%
            </motion.span>
          )}
        </AnimatePresence>
      </div>

      {/* Tile Content */}
      {isImage ? (
        <img
          src={item.previewUrl}
          alt={item.name}
          className="doc-tile-thumb"
          draggable={false}
        />
      ) : (
        <>
          <TileBadge kind={kind} />
          <span className="doc-tile-filename">{item.name}</span>
        </>
      )}
    </motion.div>
  )
}

export default function DocumentCardsTray({
  attachments = [],
  uploadingFiles = [],
  uploadingCount = 0,
  onRemove,
}) {
  const hasQueued = uploadingFiles.length > 0 || uploadingCount > 0
  if (attachments.length === 0 && !hasQueued) return null

  return (
    <div className="doc-cards-tray" role="list" aria-label="Attached files">
      <div className="doc-cards-scroll">
        <AnimatePresence mode="popLayout" initial={false}>
          {attachments.map((file) => (
            <AttachmentTile
              key={file.clientId || file.path || file.name}
              item={file}
              isUploading={false}
              progress={100}
              onRemove={onRemove}
            />
          ))}

          {uploadingFiles.length > 0
            ? uploadingFiles.map((uf) => (
                <AttachmentTile
                  key={uf.id}
                  item={uf}
                  isUploading={uf.status === 'uploading'}
                  progress={uf.progress ?? 0}
                  onRemove={onRemove}
                />
              ))
            : Array.from({ length: uploadingCount }).map((_, i) => (
                <AttachmentTile
                  key={`uploading-fallback-${i}`}
                  item={{ name: 'Uploading…' }}
                  isUploading
                  progress={50}
                />
              ))}
        </AnimatePresence>
      </div>
    </div>
  )
}
