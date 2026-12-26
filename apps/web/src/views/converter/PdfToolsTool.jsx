import { useEffect, useMemo, useState } from 'react'
import { FileIcon } from '@untitledui/file-icons'
import { Button as HouseButton, Input as HouseInput, Select as HouseSelect } from '../../components/ui/bento/index.jsx'
import Icon from '../../components/Icon.jsx'
import { api } from '../../api.js'
import { useApp } from '../../store.jsx'
import { consumeHandoff } from './handoff.js'
import { formatBytes } from './catalog.js'
import ToolDropzone from './components/ToolDropzone.jsx'
import ParachuteResult from './components/ParachuteResult.jsx'

function getFileExt(name = '') {
  return name.split('.').pop()?.toLowerCase() || ''
}

function ImageThumb({ file, name }) {
  const url = useMemo(() => {
    try {
      return URL.createObjectURL(file)
    } catch {
      return null
    }
  }, [file])

  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [url])

  if (!url) {
    return (
      <div className="fc-file-icon-box">
        <FileIcon type="image" size={22} />
      </div>
    )
  }
  return <img src={url} alt={name} className="fc-file-thumb" />
}

const PDF_TABS = [
  { id: 'merge', label: 'Merge PDFs', icon: 'layers' },
  { id: 'split', label: 'Split & Extract Pages', icon: 'file' },
  { id: 'compress', label: 'Compress PDF', icon: 'arrow-down' },
  { id: 'to-images', label: 'PDF to Images', icon: 'image' },
  { id: 'from-images', label: 'Images to PDF', icon: 'image' },
  { id: 'to-word', label: 'PDF to Word (DOCX)', icon: 'book' },
]

export default function PdfToolsTool({ handoffSlug = '', initialTab = '' }) {
  const { toast } = useApp()
  const [activeTab, setActiveTab] = useState(initialTab || 'merge')

  // Multi-file merge queue
  const [mergeFiles, setMergeFiles] = useState([])

  // Single file state (split, compress, to-images, to-word)
  const [singleFile, setSingleFile] = useState(null)
  const [pageRange, setPageRange] = useState('1-3')
  const [imgFmt, setImgFmt] = useState('png')

  // Images to PDF state
  const [imageFiles, setImageFiles] = useState([])

  // Progress & results
  const [processing, setProcessing] = useState(false)
  const [result, setResult] = useState(null)

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab)
  }, [initialTab])

  useEffect(() => {
    if (!handoffSlug) return
    let cancelled = false
    consumeHandoff(handoffSlug).then((file) => {
      if (cancelled || !file) return
      if (handoffSlug === 'pdf-merge') {
        setMergeFiles([file])
      } else if (handoffSlug === 'images-to-pdf') {
        setImageFiles([file])
      } else {
        setSingleFile(file)
      }
      setResult(null)
      toast(`Loaded staged file: ${file.name}`, 'good')
    })
    return () => {
      cancelled = true
    }
  }, [handoffSlug, toast])

  // 1. Merge handlers
  const handleAddMergeFiles = (files) => {
    const valid = Array.from(files).filter(
      (f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    )
    if (valid.length === 0) {
      toast('Please upload valid PDF files', 'bad')
      return
    }
    setMergeFiles((prev) => [...prev, ...valid])
    setResult(null)
  }

  const removeMergeFile = (index) => {
    setMergeFiles((prev) => prev.filter((_, i) => i !== index))
  }

  const moveMergeFile = (index, dir) => {
    setMergeFiles((prev) => {
      const arr = [...prev]
      const target = index + dir
      if (target < 0 || target >= arr.length) return arr
      const temp = arr[index]
      arr[index] = arr[target]
      arr[target] = temp
      return arr
    })
  }

  const handleExecuteMerge = async () => {
    if (mergeFiles.length < 2) {
      toast('Please add at least 2 PDF files to merge', 'bad')
      return
    }

    setProcessing(true)
    try {
      const up = await api.converterUpload(mergeFiles)
      const fileIds = up.uploaded.map((u) => u.file_id)

      const res = await api.converterProcess({
        file_ids: fileIds,
        operation: 'pdf_merge',
        options: { output_name: 'merged_document.pdf' },
      })

      setResult(res)
      toast('PDFs merged successfully!', 'good')
    } catch (err) {
      console.error(err)
      toast(`Merge failed: ${err.message}`, 'bad')
    } finally {
      setProcessing(false)
    }
  }

  // 2. Single PDF handlers
  const handleSingleSelect = (file) => {
    if (!file || (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf')) {
      toast('Please select a PDF file', 'bad')
      return
    }
    setSingleFile(file)
    setResult(null)
  }

  const handleExecuteSingle = async () => {
    if (!singleFile) {
      toast('Please select a PDF file', 'bad')
      return
    }

    setProcessing(true)
    try {
      const up = await api.converterUpload([singleFile])
      const fileId = up.uploaded[0]?.file_id
      if (!fileId) throw new Error('Upload failed')

      let op = 'pdf_compress'
      let targetFormat = 'pdf'
      let options = {}

      if (activeTab === 'split') {
        op = 'pdf_extract_pages'
        options = { pages: pageRange || '1' }
      } else if (activeTab === 'compress') {
        op = 'pdf_compress'
      } else if (activeTab === 'to-images') {
        op = 'pdf_to_images'
        options = { format: imgFmt }
      } else if (activeTab === 'to-word') {
        op = 'convert'
        targetFormat = 'docx'
      }

      const res = await api.converterProcess({
        file_id: fileId,
        operation: op,
        target_format: targetFormat,
        options,
      })

      setResult(res)
      toast('Operation completed successfully!', 'good')
    } catch (err) {
      console.error(err)
      toast(`Operation failed: ${err.message}`, 'bad')
    } finally {
      setProcessing(false)
    }
  }

  // 3. Images to PDF handlers
  const handleAddImages = (files) => {
    const valid = Array.from(files).filter((f) => f.type.startsWith('image/'))
    if (valid.length === 0) {
      toast('Please select valid images (PNG, JPG, etc.)', 'bad')
      return
    }
    setImageFiles((prev) => [...prev, ...valid])
    setResult(null)
  }

  const removeImageFile = (index) => {
    setImageFiles((prev) => prev.filter((_, i) => i !== index))
  }

  const moveImageFile = (index, dir) => {
    setImageFiles((prev) => {
      const arr = [...prev]
      const target = index + dir
      if (target < 0 || target >= arr.length) return arr
      const temp = arr[index]
      arr[index] = arr[target]
      arr[target] = temp
      return arr
    })
  }

  const handleExecuteImagesToPdf = async () => {
    if (imageFiles.length === 0) {
      toast('Please add at least 1 image', 'bad')
      return
    }

    setProcessing(true)
    try {
      const up = await api.converterUpload(imageFiles)
      const fileIds = up.uploaded.map((u) => u.file_id)

      const res = await api.converterProcess({
        file_ids: fileIds,
        operation: 'images_to_pdf',
        options: { output_name: 'combined_images.pdf' },
      })

      setResult(res)
      toast('Images combined into PDF successfully!', 'good')
    } catch (err) {
      console.error(err)
      toast(`Failed: ${err.message}`, 'bad')
    } finally {
      setProcessing(false)
    }
  }

  // Active file list for the full-width bottom queue section
  const isMerge = activeTab === 'merge'
  const isFromImages = activeTab === 'from-images'
  const isSingle = ['split', 'compress', 'to-images', 'to-word'].includes(activeTab)

  const activeFiles = isMerge
    ? mergeFiles
    : isFromImages
      ? imageFiles
      : singleFile
        ? [singleFile]
        : []

  const totalBytes = activeFiles.reduce((acc, f) => acc + (f.size || 0), 0)

  const clearActiveFiles = () => {
    if (isMerge) setMergeFiles([])
    else if (isFromImages) setImageFiles([])
    else setSingleFile(null)
    setResult(null)
  }

  const handleMove = (idx, dir) => {
    if (isMerge) moveMergeFile(idx, dir)
    else if (isFromImages) moveImageFile(idx, dir)
  }

  const handleRemove = (idx) => {
    if (isMerge) removeMergeFile(idx)
    else if (isFromImages) removeImageFile(idx)
    else {
      setSingleFile(null)
      setResult(null)
    }
  }

  return (
    <div className="fc-tool-workspace">
      {/* 1. PDF Sub-tool Navigation Tabs */}
      <div className="fc-cat-tabs">
        {PDF_TABS.map((tab) => (
          <HouseButton
            key={tab.id}
            type="button"
            className={`fc-cat-tab${activeTab === tab.id ? ' is-active' : ''}`}
            onClick={() => {
              setActiveTab(tab.id)
              setResult(null)
            }}
          >
            <Icon name={tab.icon} size={15} />
            <span>{tab.label}</span>
          </HouseButton>
        ))}
      </div>

      {/* 2. Top 2-Column Row: Drop Box (Left) + Result Panel (Right) */}
      <div className="fc-tool-grid">
        <div className="fc-tool-panel">
          <div>
            <div className="fc-panel-title">
              {activeTab === 'merge' && 'Merge Multiple PDFs'}
              {activeTab === 'split' && 'Extract Pages from PDF'}
              {activeTab === 'compress' && 'Compress & Optimize PDF'}
              {activeTab === 'to-images' && 'Convert PDF to Images (ZIP)'}
              {activeTab === 'from-images' && 'Combine Images to PDF'}
              {activeTab === 'to-word' && 'Convert PDF to Word DOCX'}
            </div>
            <p className="fc-panel-desc">
              {activeTab === 'merge' && 'Combine multiple PDF documents into one ordered file.'}
              {activeTab === 'split' && 'Extract specific pages or ranges into a new standalone PDF.'}
              {activeTab === 'compress' && 'Reduce PDF file size by optimizing internal streams and objects.'}
              {activeTab === 'to-images' && 'Render each page into JPG or PNG images packed in a ZIP.'}
              {activeTab === 'from-images' && 'Select JPG, PNG, or WebP images to build a multi-page PDF.'}
              {activeTab === 'to-word' && 'Convert PDF documents into editable Microsoft Word (.docx) files.'}
            </p>
          </div>

          {isMerge && (
            <ToolDropzone
              icon="layers"
              heading="Drop PDFs to merge"
              subtext="Select 2 or more PDFs · Preserves bookmarks & vector layers"
              accept=".pdf,application/pdf"
              multiple
              compact
              onFiles={handleAddMergeFiles}
            />
          )}

          {isSingle && (
            <ToolDropzone
              icon="file"
              heading="Drop a PDF to upload"
              subtext="PDF up to 500 MB · 100% on-device processing"
              accept=".pdf,application/pdf"
              compact
              onFiles={(files) => {
                if (files?.[0]) handleSingleSelect(files[0])
              }}
            />
          )}

          {isFromImages && (
            <ToolDropzone
              icon="image"
              heading="Drop images to combine"
              subtext="PNG, JPG, WebP images · Auto-formatted to PDF"
              accept="image/*"
              multiple
              compact
              onFiles={handleAddImages}
            />
          )}

          {activeTab === 'split' && (
            <div className="fc-option-item">
              <label className="fc-panel-desc" htmlFor="fc-pdf-pages">Pages:</label>
              <HouseInput
                id="fc-pdf-pages"
                type="text"
                className="fc-input fc-mono"
                placeholder="e.g. 1, 3-5, 8"
                value={pageRange}
                onChange={(e) => setPageRange(e.target.value)}
              />
            </div>
          )}

          {activeTab === 'to-images' && (
            <div className="fc-option-item">
              <label className="fc-panel-desc" htmlFor="fc-pdf-imgfmt">Format:</label>
              <HouseSelect
                id="fc-pdf-imgfmt"
                className="fc-select fc-mono"
                value={imgFmt}
                onChange={(e) => setImgFmt(e.target.value)}
              >
                <option value="png">PNG (Lossless & Crisp)</option>
                <option value="jpg">JPG (Smaller file size)</option>
              </HouseSelect>
            </div>
          )}

          <HouseButton
            type="button"
            className="fc-btn fc-btn-primary"
            disabled={
              processing ||
              (isMerge && mergeFiles.length < 2) ||
              (isSingle && !singleFile) ||
              (isFromImages && imageFiles.length === 0)
            }
            onClick={() => {
              if (isMerge) handleExecuteMerge()
              else if (isFromImages) handleExecuteImagesToPdf()
              else handleExecuteSingle()
            }}
          >
            <Icon name={isMerge ? 'layers' : 'convert'} size={15} />
            <span>
              {processing
                ? 'Processing…'
                : isMerge
                  ? `Merge ${mergeFiles.length} PDFs`
                  : isFromImages
                    ? `Create PDF from ${imageFiles.length} ${imageFiles.length === 1 ? 'Image' : 'Images'}`
                    : activeTab === 'split'
                      ? 'Extract Pages'
                      : activeTab === 'compress'
                        ? 'Compress PDF'
                        : activeTab === 'to-images'
                          ? 'Render Pages as Images'
                          : 'Convert to Word'}
            </span>
          </HouseButton>
        </div>

        <div className="fc-tool-panel">
          <div>
            <div className="fc-panel-title">Result</div>
            <p className="fc-panel-desc">
              {result
                ? 'Your processed file is ready to download.'
                : 'Files are processed 100% locally with PyMuPDF and Pillow. Output will appear here when ready.'}
            </p>
          </div>

          <ParachuteResult
            processing={processing}
            result={result}
            originalSize={isSingle && singleFile ? singleFile.size : totalBytes}
            downloadLabel={
              isMerge
                ? 'Download Merged PDF'
                : isFromImages
                  ? 'Download PDF Document'
                  : 'Download Result'
            }
          />
        </div>
      </div>

      {/* 3. Full-Width Uploaded File Details Below (matches Universal Converter) */}
      {activeFiles.length > 0 && (
        <div className="fc-queue-section">
          <div className="fc-workbench-toolbar">
            <div className="fc-workbench-meta">
              <h3 className="fc-workbench-title">Uploaded Files</h3>
              <span className="fc-meta-pill">
                {activeFiles.length} {activeFiles.length === 1 ? 'file' : 'files'} · {formatBytes(totalBytes)}
              </span>
            </div>
            <div className="fc-workbench-actions">
              <HouseButton
                type="button"
                className="fc-btn fc-btn-danger-ghost"
                onClick={clearActiveFiles}
              >
                <Icon name="trash" size={14} />
                <span>Clear</span>
              </HouseButton>
            </div>
          </div>

          <div className="fc-queue-list">
            {activeFiles.map((file, idx) => {
              const ext = getFileExt(file.name)
              const isImg = isFromImages || file.type?.startsWith('image/')
              return (
                <div key={`${file.name}-${file.size}-${idx}`} className="fc-file-item">
                  <div className="fc-file-top-row">
                    <div className="fc-file-identity">
                      {isImg ? (
                        <ImageThumb file={file} name={file.name} />
                      ) : (
                        <div className="fc-file-icon-box">
                          <FileIcon type="pdf" size={22} />
                        </div>
                      )}
                      <div className="fc-file-meta">
                        <span className="fc-file-name" title={file.name}>{file.name}</span>
                        <div className="fc-file-specs">
                          {(isMerge || isFromImages) && (
                            <>
                              <span className="fc-mono">#{idx + 1}</span>
                              <span>·</span>
                            </>
                          )}
                          <span>{formatBytes(file.size)}</span>
                          <span>·</span>
                          <span className="fc-file-format-badge">.{ext || 'FILE'}</span>
                          <span>·</span>
                          <span>{isImg ? 'image' : 'pdf'}</span>
                        </div>
                      </div>
                    </div>

                    <div className="fc-file-controls">
                      {(isMerge || isFromImages) && activeFiles.length > 1 && (
                        <>
                          <HouseButton
                            type="button"
                            className="fc-btn fc-btn-secondary"
                            disabled={idx === 0}
                            onClick={() => handleMove(idx, -1)}
                            aria-label={`Move ${file.name} up`}
                          >
                            <Icon name="arrow-up" size={13} />
                          </HouseButton>
                          <HouseButton
                            type="button"
                            className="fc-btn fc-btn-secondary"
                            disabled={idx === activeFiles.length - 1}
                            onClick={() => handleMove(idx, 1)}
                            aria-label={`Move ${file.name} down`}
                          >
                            <Icon name="arrow-down" size={13} />
                          </HouseButton>
                        </>
                      )}
                      <HouseButton
                        type="button"
                        className="fc-btn fc-btn-danger-ghost"
                        onClick={() => handleRemove(idx)}
                        aria-label={`Remove ${file.name}`}
                      >
                        <Icon name="x" size={15} />
                      </HouseButton>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
