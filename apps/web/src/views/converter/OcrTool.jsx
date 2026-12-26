import { Input as HouseInput, Button as HouseButton, Textarea as HouseTextarea } from '../../components/ui/bento/index.jsx'
import { useEffect, useState } from 'react'
import Icon from '../../components/Icon.jsx'
import { api } from '../../api.js'
import { useApp } from '../../store.jsx'
import ToolDropzone from './components/ToolDropzone.jsx'

export default function OcrTool() {
  const { toast } = useApp()

  const [file, setFile] = useState(null)
  const [filePreview, setFilePreview] = useState(null)
  const [extractedText, setExtractedText] = useState('')
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    return () => {
      if (filePreview) URL.revokeObjectURL(filePreview)
    }
  }, [filePreview])

  const handleFileSelect = (selectedFile) => {
    if (!selectedFile) return
    setFile(selectedFile)
    setExtractedText('')

    if (selectedFile.type.startsWith('image/')) {
      setFilePreview(URL.createObjectURL(selectedFile))
    } else {
      setFilePreview(null)
    }

    // Automatically trigger extraction
    executeExtraction(selectedFile)
  }

  const executeExtraction = async (targetFile) => {
    const f = targetFile || file
    if (!f) {
      toast('Please select a file to extract text from', 'bad')
      return
    }

    setLoading(true)
    try {
      // 1. Upload file
      const up = await api.converterUpload([f])
      const fileId = up.uploaded[0]?.file_id
      if (!fileId) throw new Error('Upload failed')

      // 2. Call backend extract_text
      const res = await api.converterProcess({
        file_id: fileId,
        operation: 'extract_text',
      })

      if (res.preview_text) {
        setExtractedText(res.preview_text)
        toast('Text successfully extracted!', 'good')
      } else {
        // Fallback: fetch downloaded text file if preview_text is omitted
        const textRes = await fetch(api.converterDownloadUrl(res.job_id))
        const textContent = await textRes.text()
        setExtractedText(textContent)
        toast('Text successfully extracted!', 'good')
      }
    } catch (err) {
      console.error(err)
      toast(`Extraction failed: ${err.message}`, 'bad')
    } finally {
      setLoading(false)
    }
  }

  const handleCopy = () => {
    if (!extractedText) return
    navigator.clipboard.writeText(extractedText)
    setCopied(true)
    toast('Copied extracted text to clipboard!', 'good')
    setTimeout(() => setCopied(false), 2000)
  }

  const handleDownload = () => {
    if (!extractedText) return
    const blob = new Blob([extractedText], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${file ? file.name.replace(/\.[^/.]+$/, '') : 'extracted'}_ocr.txt`
    a.click()
    URL.revokeObjectURL(url)
  }

  const wordCount = extractedText.trim() ? extractedText.trim().split(/\s+/).length : 0
  const charCount = extractedText.length
  const lineCount = extractedText ? extractedText.split('\n').length : 0

  return (
    <div className="fc-tool-workspace">
      <div className="fc-tool-grid">
        {/* Left Panel: Dropzone & File Details */}
        <div className="fc-tool-panel flex flex-col justify-between">
          <div>
            <div className="fc-panel-title mb-1">OCR & Text Extractor</div>
            <p className="fc-panel-desc mb-4">
              Extract clean readable text from images (PNG, JPG), PDF documents, Word (DOCX), and Excel spreadsheets.
            </p>

            <ToolDropzone
              icon="type"
              heading={file ? file.name : 'Drop document or image, or click to browse'}
              subtext="PDF, DOCX, XLSX, PNG, JPG · up to 500 MB · On-device OCR"
              accept="image/*,.pdf,.docx,.xlsx,.txt,.csv"
              compact
              onFiles={(files) => {
                if (files?.[0]) handleFileSelect(files[0])
              }}
            />

            {file && (
              <div className="flex items-center justify-between p-3 rounded-xl bg-[var(--fc-surface-2)] border border-[var(--fc-border)] text-xs mb-4">
                <span className="truncate max-w-[220px] font-semibold text-[var(--fc-text)]">{file.name}</span>
                <HouseButton
                  type="button"
                  className="fc-btn fc-btn-danger-ghost text-xs"
                  onClick={() => {
                    setFile(null)
                    setFilePreview(null)
                    setExtractedText('')
                  }}
                >
                  Clear
                </HouseButton>
              </div>
            )}

            {filePreview && (
              <div className="p-2 rounded-xl bg-[var(--fc-surface-2)] border border-[var(--fc-border)] flex items-center justify-center max-h-48 overflow-hidden">
                <img src={filePreview} alt="Preview" className="max-h-44 object-contain rounded" />
              </div>
            )}
          </div>

          <HouseButton
            type="button"
            className="fc-btn fc-btn-primary w-full mt-4"
            disabled={loading || !file}
            onClick={() => executeExtraction()}
          >
            <Icon name="convert" size={16} />
            <span>{loading ? 'Extracting Text Content…' : 'Re-extract Text'}</span>
          </HouseButton>
        </div>

        {/* Right Panel: Extracted Output */}
        <div className="fc-tool-panel flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-[var(--fc-border)]">
              <div className="fc-panel-title">Extracted Text</div>
              {extractedText && (
                <div className="flex items-center gap-2">
                  <HouseButton
                    type="button"
                    className="fc-btn fc-btn-secondary text-xs h-8 py-0"
                    onClick={handleCopy}
                  >
                    <Icon name={copied ? 'check' : 'copy'} size={14} />
                    <span>{copied ? 'Copied!' : 'Copy'}</span>
                  </HouseButton>
                  <HouseButton
                    type="button"
                    className="fc-btn fc-btn-primary text-xs h-8 py-0"
                    onClick={handleDownload}
                  >
                    <Icon name="download" size={14} />
                    <span>Download .txt</span>
                  </HouseButton>
                </div>
              )}
            </div>

            {/* Metrics Row */}
            <div className="flex items-center gap-4 py-2.5 text-xs text-[var(--fc-text-dim)] font-mono border-b border-[var(--fc-border)] mb-3">
              <span>{wordCount} words</span>
              <span>·</span>
              <span>{charCount} characters</span>
              <span>·</span>
              <span>{lineCount} lines</span>
            </div>

            {/* Textarea View */}
            <div className="relative">
              {loading && (
                <div className="fc-ocr-loading">
                  <Icon name="loader" size={16} />
                  <span>Extracting readable text…</span>
                </div>
              )}
              <HouseTextarea
                readOnly
                rows={14}
                className="fc-textarea font-mono text-xs leading-relaxed w-full"
                placeholder="Extracted document or image text will appear here automatically…"
                value={extractedText}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
