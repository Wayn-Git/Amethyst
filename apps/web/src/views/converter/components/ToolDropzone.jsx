import { useRef, useState } from 'react'
import Icon from '../../../components/Icon.jsx'
import { Button as HouseButton } from '../../../components/ui/bento/index.jsx'
import { MAX_UPLOAD_MB } from '../catalog.js'

/**
 * Reusable drag-and-drop + click file picker used across Converter studios.
 */
export default function ToolDropzone({
  icon = 'upload',
  heading = 'Drop files here or click to browse',
  subtext = `Up to ${MAX_UPLOAD_MB} MB per file · Processed locally on this device`,
  formats = [],
  accept,
  multiple = false,
  buttonLabel = 'Select File',
  compact = false,
  onFiles,
  dataDropAttr,
}) {
  const inputRef = useRef(null)
  const [isDragging, setIsDragging] = useState(false)

  const handleFiles = (fileList) => {
    if (!fileList || fileList.length === 0) return
    onFiles?.(fileList)
  }

  return (
    <div
      className={`fc-dropzone${compact ? ' is-compact' : ''}${isDragging ? ' is-dragging' : ''}`}
      {...(dataDropAttr ? { 'data-jk-universal-drop': '' } : {})}
      onDragEnter={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setIsDragging(true)
      }}
      onDragOver={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setIsDragging(true)
      }}
      onDragLeave={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setIsDragging(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setIsDragging(false)
        handleFiles(e.dataTransfer?.files)
      }}
      onClick={() => inputRef.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          inputRef.current?.click()
        }
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="fc-sr-only"
        onChange={(e) => {
          if (e.target.files?.length) {
            handleFiles(e.target.files)
            e.target.value = ''
          }
        }}
      />

      <div className="fc-dropzone-icon">
        <Icon name={icon} size={compact ? 20 : 22} />
      </div>

      <div className="fc-dropzone-text">
        <div className="fc-dropzone-heading">
          {isDragging ? 'Release to add files' : heading}
        </div>
        <div className="fc-dropzone-subtext">{subtext}</div>
      </div>

      {formats.length > 0 && (
        <div className="fc-dropzone-formats">
          {formats.map((fmt) => (
            <span key={fmt} className="fc-format-tag">.{fmt.toLowerCase()}</span>
          ))}
        </div>
      )}

      {!compact && (
        <div className="fc-dropzone-actions">
          <HouseButton
            type="button"
            className="fc-btn fc-btn-primary"
            onClick={(e) => {
              e.stopPropagation()
              inputRef.current?.click()
            }}
          >
            <Icon name="folder-plus" size={14} />
            <span>{buttonLabel}</span>
          </HouseButton>
        </div>
      )}
    </div>
  )
}
