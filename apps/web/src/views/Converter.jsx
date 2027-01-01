import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { FileIcon } from '@untitledui/file-icons'
import { Button as HouseButton, Input as HouseInput, Select as HouseSelect } from '../components/ui/bento/index.jsx'
import Icon from '../components/Icon.jsx'
import { useApp } from '../store.jsx'
import { api } from '../api.js'
import { REDUCED_MOTION } from '../motion.js'

import {
  CATEGORY_TOOL_COUNTS,
  formatBytes,
  getMissingEngines,
  MAX_UPLOAD_MB,
  STUDIO_CATEGORIES,
  TOOLS_CATALOG,
} from './converter/catalog.js'
import ToolDropzone from './converter/components/ToolDropzone.jsx'

// Dedicated tool views
import ImageResizerTool from './converter/ImageResizerTool.jsx'
import PdfToolsTool from './converter/PdfToolsTool.jsx'
import VideoToolsTool from './converter/VideoToolsTool.jsx'
import OcrTool from './converter/OcrTool.jsx'
import QrGeneratorTool from './converter/QrGeneratorTool.jsx'
import UnitConverterTool from './converter/UnitConverterTool.jsx'
import TimeZoneTool from './converter/TimeZoneTool.jsx'
import ColorConverterTool from './converter/ColorConverterTool.jsx'
import CodeFormatterTool from './converter/CodeFormatterTool.jsx'
import TextToolsTool from './converter/TextToolsTool.jsx'

function getFileCategory(ext) {
  const e = (ext || '').toLowerCase().replace(/^\./, '')
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tiff', 'tif', 'ico', 'avif', 'svg', 'heic'].includes(e)) return 'image'
  if (e === 'pdf') return 'pdf'
  if (['docx', 'doc', 'xlsx', 'xls', 'pptx', 'ppt', 'txt', 'md', 'csv', 'html', 'rtf', 'odt'].includes(e)) return 'document'
  if (['mp4', 'webm', 'mkv', 'mov', 'avi', 'wmv', 'flv', 'm4v'].includes(e)) return 'video'
  if (['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus', 'wma'].includes(e)) return 'audio'
  if (['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar'].includes(e)) return 'archive'
  return 'other'
}

function getUntitledIconType(ext) {
  const e = (ext || '').toLowerCase().replace(/^\./, '')
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tiff', 'ico', 'avif', 'svg', 'heic'].includes(e)) return 'image'
  if (e === 'pdf') return 'pdf'
  if (['doc', 'docx', 'rtf', 'odt'].includes(e)) return 'document'
  if (['xls', 'xlsx', 'csv'].includes(e)) return 'spreadsheet'
  if (['ppt', 'pptx'].includes(e)) return 'presentation'
  if (['mp4', 'webm', 'mkv', 'mov', 'avi', 'wmv'].includes(e)) return 'video'
  if (['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'].includes(e)) return 'audio'
  if (['zip', 'tar', 'gz', 'rar', '7z'].includes(e)) return 'archive'
  return 'file'
}

function getQuickTargets(cat) {
  switch (cat) {
    case 'image': return ['webp', 'png', 'jpg', 'avif', 'ico', 'pdf']
    case 'document':
    case 'pdf': return ['pdf', 'docx', 'png', 'txt']
    case 'video': return ['mp4', 'webm', 'gif', 'mp3']
    case 'audio': return ['mp3', 'wav', 'aac', 'flac']
    case 'archive': return ['zip', 'tar.gz', 'tar']
    default: return ['pdf', 'txt']
  }
}

function getAvailableTargets(item) {
  const all = {
    image: ['png', 'jpg', 'webp', 'avif', 'gif', 'ico', 'tiff', 'bmp', 'pdf'],
    document: ['pdf', 'docx', 'txt', 'html'],
    pdf: ['docx', 'png', 'jpg', 'webp', 'txt'],
    video: ['mp4', 'webm', 'gif', 'mp3', 'wav'],
    audio: ['mp3', 'wav', 'aac', 'ogg', 'flac'],
    archive: ['zip', 'tar.gz', 'tar'],
    other: ['txt', 'pdf'],
  }
  return (all[item.category] || ['pdf', 'txt']).filter((t) => t !== item.ext)
}

function groupToolsByGroup(tools) {
  const map = new Map()
  for (const t of tools) {
    const key = t.group || 'Tools'
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(t)
  }
  return Array.from(map.entries())
}

const STUDIO_NAV_CATEGORIES = STUDIO_CATEGORIES.filter((c) => !['all', 'files'].includes(c.id))
const HOME_FILTER_CATEGORIES = STUDIO_CATEGORIES.filter((c) => c.id !== 'files')

const CONVERTER_EASE = [0.22, 1, 0.36, 1]

function getViewDepth(category, toolId) {
  if (toolId) return 2
  if (category === 'all') return 0
  return 1
}

const converterViewVariants = {
  enter: (dir) => (
    REDUCED_MOTION
      ? { opacity: 0 }
      : { opacity: 0, x: dir * 8, filter: 'blur(3px)' }
  ),
  center: {
    opacity: 1,
    x: 0,
    filter: 'blur(0px)',
    transition: {
      duration: REDUCED_MOTION ? 0.01 : 0.25,
      ease: CONVERTER_EASE,
    },
  },
  exit: (dir) => (
    REDUCED_MOTION
      ? { opacity: 0 }
      : {
          opacity: 0,
          x: dir * -8,
          filter: 'blur(2px)',
          transition: {
            duration: 0.15,
            ease: CONVERTER_EASE,
          },
        }
  ),
}

export default function Converter() {
  const { toast, sidebar, setSidebar, compact, closeRail } = useApp()

  // Auto-collapse the main Amethyst navbar when entering File Converter,
  // and restore it on exit if it was open before.
  const railStateRef = useRef({ sidebar, setSidebar, compact, closeRail })
  railStateRef.current = { sidebar, setSidebar, compact, closeRail }
  useEffect(() => {
    const { sidebar: wasOpen, setSidebar: setMainSidebar, compact: isCompact, closeRail: closeDrawer } = railStateRef.current
    if (isCompact) {
      closeDrawer?.()
      return undefined
    }
    if (wasOpen) {
      setMainSidebar?.(false)
      return () => {
        railStateRef.current.setSidebar?.(true)
      }
    }
    return undefined
  }, [])

  // Navigation state:
  // selectedCategory: 'all' | 'files' | 'image' | 'pdf' | 'media' | 'developer' | 'utilities'
  // activeToolId: null (shows directory / studio overview / workbench) | tool.id (opens dedicated tool)
  const [selectedCategory, setSelectedCategory] = useState('all')
  const [activeToolId, setActiveToolId] = useState(null)
  const [navDirection, setNavDirection] = useState(1)
  const [headerActionsNode, setHeaderActionsNode] = useState(null)
  const [sidebarSearch, setSidebarSearch] = useState('')
  const [gridSearch, setGridSearch] = useState('')
  const [homeCategoryFilter, setHomeCategoryFilter] = useState('all')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem('amethyst.converter.sidebarCollapsed') === '1'
    } catch {
      return false
    }
  })
  const [toolSidebarExpanded, setToolSidebarExpanded] = useState(false)
  const sidebarSearchRef = useRef(null)

  const effectiveSidebarCollapsed = activeToolId ? !toolSidebarExpanded : sidebarCollapsed

  const toggleSidebarCollapsed = useCallback(() => {
    if (activeToolId) {
      setToolSidebarExpanded((prev) => !prev)
      return
    }
    setSidebarCollapsed((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem('amethyst.converter.sidebarCollapsed', next ? '1' : '0')
      } catch {}
      return next
    })
  }, [activeToolId])

  const handleCollapsedSearchClick = useCallback(() => {
    if (activeToolId) {
      setToolSidebarExpanded(true)
    } else {
      setSidebarCollapsed(false)
      try {
        window.localStorage.setItem('amethyst.converter.sidebarCollapsed', '0')
      } catch {}
    }
    window.setTimeout(() => sidebarSearchRef.current?.focus(), 220)
  }, [activeToolId])

  // Backend capabilities
  const [capabilities, setCapabilities] = useState(null)
  const [loadingCaps, setLoadingCaps] = useState(true)

  // Universal converter queue
  const [queue, setQueue] = useState([])
  const queueRef = useRef(queue)
  queueRef.current = queue

  const [previewItem, setPreviewItem] = useState(null)
  const [batchMerging, setBatchMerging] = useState(false)
  const addMoreInputRef = useRef(null)

  // Fetch capabilities on mount
  useEffect(() => {
    let cancelled = false
    api.converterCapabilities()
      .then((data) => {
        if (!cancelled) {
          setCapabilities(data)
          setLoadingCaps(false)
        }
      })
      .catch((err) => {
        console.warn('Converter capabilities error:', err)
        if (!cancelled) setLoadingCaps(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Revoke any remaining object URLs on unmount
  useEffect(() => {
    return () => {
      for (const item of queueRef.current) {
        if (item.localThumb) URL.revokeObjectURL(item.localThumb)
      }
    }
  }, [])

  const activeTool = useMemo(
    () => (activeToolId ? TOOLS_CATALOG.find((t) => t.id === activeToolId) || null : null),
    [activeToolId]
  )

  const currentCategoryMeta = useMemo(
    () => STUDIO_CATEGORIES.find((c) => c.id === selectedCategory) || STUDIO_CATEGORIES[0],
    [selectedCategory]
  )

  const engineStats = useMemo(() => {
    const engines = capabilities?.engines || {}
    const keys = Object.keys(engines)
    const available = keys.filter((k) => engines[k]).length
    return { available, total: keys.length, engines }
  }, [capabilities])

  const openCategory = useCallback((catId) => {
    setNavDirection(getViewDepth(catId, null) >= getViewDepth(selectedCategory, activeToolId) ? 1 : -1)
    setSelectedCategory(catId)
    setActiveToolId(null)
    setToolSidebarExpanded(false)
    setHomeCategoryFilter('all')
    setMobileNavOpen(false)
  }, [selectedCategory, activeToolId])

  const openTool = useCallback((tool) => {
    if (!tool) return
    if (tool.view === 'files') {
      setNavDirection(getViewDepth('files', null) >= getViewDepth(selectedCategory, activeToolId) ? 1 : -1)
      setSelectedCategory('files')
      setActiveToolId(null)
      setToolSidebarExpanded(false)
    } else {
      setNavDirection(1)
      setSelectedCategory(tool.category)
      setActiveToolId(tool.id)
      setToolSidebarExpanded(false)
    }
    setMobileNavOpen(false)
  }, [selectedCategory, activeToolId])

  // Add files to Universal Converter queue
  const addFilesToQueue = useCallback((fileList) => {
    if (!fileList || fileList.length === 0) return

    const newItems = Array.from(fileList).map((file) => {
      const ext = file.name.split('.').pop()?.toLowerCase() || ''
      const cat = getFileCategory(ext)

      let op = 'convert'
      let targetFormat = 'pdf'
      if (cat === 'image') targetFormat = ext === 'png' ? 'webp' : 'png'
      else if (cat === 'pdf') { op = 'pdf_to_images'; targetFormat = 'png' }
      else if (cat === 'video') targetFormat = ext === 'mp4' ? 'webm' : 'mp4'
      else if (cat === 'audio') targetFormat = ext === 'mp3' ? 'wav' : 'mp3'
      else if (cat === 'archive') targetFormat = ext === 'zip' ? 'tar.gz' : 'zip'

      let localThumb = null
      if (file.type?.startsWith('image/')) {
        try {
          localThumb = URL.createObjectURL(file)
        } catch {}
      }

      return {
        id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        name: file.name,
        size: file.size,
        ext,
        category: cat,
        localThumb,
        status: 'ready',
        uploadProgress: 0,
        operation: op,
        targetFormat,
        showOptions: false,
        options: {
          quality: 85,
          width: '',
          height: '',
          percentage: 50,
          angle: 90,
          pages: '1',
          format: 'png',
          fps: 15,
        },
        uploadedId: null,
        result: null,
        error: null,
      }
    })

    setQueue((prev) => [...prev, ...newItems])
    setSelectedCategory('files')
    setActiveToolId(null)
  }, [])

  // Paste listener when on converter view
  useEffect(() => {
    const handlePaste = (e) => {
      const activeTag = document.activeElement?.tagName
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return
      const items = e.clipboardData?.items
      const files = []
      if (items?.length) {
        for (const item of items) {
          if (item.kind === 'file') {
            const f = item.getAsFile()
            if (f) files.push(f)
          }
        }
      }
      if (files.length === 0 && e.clipboardData?.files?.length) {
        files.push(...Array.from(e.clipboardData.files))
      }
      if (files.length > 0) {
        addFilesToQueue(files)
        toast(`Added ${files.length} pasted file${files.length > 1 ? 's' : ''} to queue`, 'good')
      }
    }
    document.addEventListener('paste', handlePaste)
    return () => document.removeEventListener('paste', handlePaste)
  }, [addFilesToQueue, toast])

  const updateItem = useCallback((id, patch) => {
    setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }, [])

  const removeItem = useCallback((id) => {
    setQueue((prev) => {
      const target = prev.find((i) => i.id === id)
      if (target?.localThumb) URL.revokeObjectURL(target.localThumb)
      if (target?.uploadedId) api.converterDelete(target.uploadedId).catch(() => {})
      if (target?.result?.job_id) api.converterDelete(target.result.job_id).catch(() => {})
      return prev.filter((item) => item.id !== id)
    })
  }, [])

  const clearQueue = useCallback(() => {
    setQueue((prev) => {
      for (const item of prev) {
        if (item.localThumb) URL.revokeObjectURL(item.localThumb)
        if (item.uploadedId) api.converterDelete(item.uploadedId).catch(() => {})
        if (item.result?.job_id) api.converterDelete(item.result.job_id).catch(() => {})
      }
      return []
    })
  }, [])

  const processItem = useCallback(async (id) => {
    const item = queueRef.current.find((i) => i.id === id)
    if (!item) return

    updateItem(id, { status: 'uploading', uploadProgress: 15, error: null })
    try {
      let uploadedId = item.uploadedId
      if (!uploadedId) {
        const uploadRes = await api.converterUpload([item.file], (prog) => {
          updateItem(id, { uploadProgress: Math.min(prog, 90) })
        })
        if (!uploadRes.uploaded?.length) throw new Error('Local upload failed')
        uploadedId = uploadRes.uploaded[0].file_id
        updateItem(id, { uploadedId, uploadProgress: 95 })
      }

      updateItem(id, { status: 'processing', uploadProgress: 100 })

      const payload = { file_id: uploadedId, operation: item.operation }
      if (item.operation === 'convert') {
        payload.target_format = item.targetFormat
      } else if (item.operation === 'resize') {
        payload.options = {
          width: item.options.width ? Number(item.options.width) : undefined,
          height: item.options.height ? Number(item.options.height) : undefined,
          percentage: Number(item.options.percentage) || 50,
          quality: Number(item.options.quality) || 85,
        }
      } else if (item.operation === 'compress') {
        if (item.category === 'video') {
          payload.operation = 'video_compress'
          payload.options = { crf: 28, preset: 'fast' }
        } else {
          payload.options = { quality: Number(item.options.quality) || 75 }
        }
      } else if (item.operation === 'rotate') {
        payload.options = { angle: Number(item.options.angle) || 90 }
      } else if (item.operation === 'pdf_to_images') {
        payload.options = { format: item.options.format || 'png' }
      } else if (item.operation === 'pdf_extract_pages') {
        payload.options = { pages: item.options.pages || '1' }
      } else if (item.operation === 'video_compress') {
        payload.options = { crf: 28, preset: 'fast' }
      } else if (item.operation === 'video_to_gif') {
        payload.options = { fps: 15 }
      } else if (item.operation === 'video_to_audio') {
        payload.options = { format: item.targetFormat || 'mp3' }
      }

      const res = await api.converterProcess(payload)
      updateItem(id, { status: 'completed', result: res })
      toast(`Converted ${item.name} → ${res.filename}`, 'good')
    } catch (err) {
      updateItem(id, { status: 'error', error: err.message || 'Operation failed' })
      toast(`Failed: ${err.message}`, 'bad')
    }
  }, [updateItem, toast])

  const processAll = useCallback(async () => {
    const readyIds = queueRef.current
      .filter((i) => i.status === 'ready' || i.status === 'error')
      .map((i) => i.id)
    for (const id of readyIds) {
      await processItem(id)
    }
  }, [processItem])

  const handleMergePdfs = useCallback(async () => {
    const pdfItems = queueRef.current.filter((i) => i.category === 'pdf')
    if (pdfItems.length < 2) {
      toast('Add at least 2 PDF files to merge', 'bad')
      return
    }
    setBatchMerging(true)
    try {
      const uploadRes = await api.converterUpload(pdfItems.map((i) => i.file))
      const fileIds = uploadRes.uploaded.map((u) => u.file_id)
      const res = await api.converterProcess({
        file_ids: fileIds,
        operation: 'pdf_merge',
        options: { output_name: 'merged_document.pdf' },
      })
      setPreviewItem(res)
      toast('Merged PDFs successfully', 'good')
    } catch (err) {
      toast(`Merge failed: ${err.message}`, 'bad')
    } finally {
      setBatchMerging(false)
    }
  }, [toast])

  const setAllTargets = useCallback((target) => {
    setQueue((prev) =>
      prev.map((item) => (item.status === 'ready' ? { ...item, targetFormat: target, operation: 'convert' } : item))
    )
    toast(`Set batch target to .${target}`, 'info')
  }, [toast])

  // Filtering for directory & sidebar search
  const effectiveSearch = (sidebarSearch || gridSearch).trim().toLowerCase()

  const featuredTools = useMemo(() => TOOLS_CATALOG.filter((t) => t.featured).slice(0, 3), [])

  const filteredDirectoryTools = useMemo(() => {
    return TOOLS_CATALOG.filter((t) => {
      const matchCat = homeCategoryFilter === 'all' || t.category === homeCategoryFilter
      const matchSearch = !effectiveSearch ||
        t.title.toLowerCase().includes(effectiveSearch) ||
        t.shortDesc.toLowerCase().includes(effectiveSearch) ||
        t.tag.toLowerCase().includes(effectiveSearch) ||
        t.category.toLowerCase().includes(effectiveSearch)
      return matchCat && matchSearch
    })
  }, [homeCategoryFilter, effectiveSearch])

  const studioTools = useMemo(() => {
    return TOOLS_CATALOG.filter((t) => t.category === selectedCategory)
  }, [selectedCategory])

  const studioGroups = useMemo(() => groupToolsByGroup(studioTools), [studioTools])

  const sidebarMatches = useMemo(() => {
    if (!sidebarSearch.trim()) return []
    const q = sidebarSearch.trim().toLowerCase()
    return TOOLS_CATALOG.filter((t) =>
      t.title.toLowerCase().includes(q) ||
      t.shortDesc.toLowerCase().includes(q) ||
      t.tag.toLowerCase().includes(q)
    ).slice(0, 8)
  }, [sidebarSearch])

  const pdfItems = queue.filter((i) => i.category === 'pdf')
  const totalQueueBytes = queue.reduce((acc, i) => acc + (i.size || 0), 0)
  const completedCount = queue.filter((i) => i.status === 'completed').length
  const workingCount = queue.filter((i) => i.status === 'uploading' || i.status === 'processing').length

  const isStudioMode = STUDIO_NAV_CATEGORIES.some((c) => c.id === selectedCategory)

  const renderToolCard = (tool, variant = 'standard') => {
    const missing = getMissingEngines(tool, capabilities)
    const isUnavailable = missing.length > 0

    if (variant === 'featured-row') {
      return (
        <HouseButton
          key={tool.id}
          type="button"
          className={`fc-home-featured-row${isUnavailable ? ' is-missing-engine' : ''}`}
          onClick={() => openTool(tool)}
        >
          <span className="fc-home-featured-icon">
            <Icon name={tool.icon} size={16} />
          </span>
          <span className="fc-home-featured-text">
            <span className="fc-home-featured-title">{tool.title}</span>
            <span className="fc-home-featured-desc">{tool.shortDesc}</span>
          </span>
          {isUnavailable ? (
            <span className="fc-engine-missing-pill shrink-0">Needs {missing.join(', ')}</span>
          ) : (
            <span className="fc-home-featured-arrow" aria-hidden="true">
              <Icon name="arrow-up-right" size={14} />
            </span>
          )}
        </HouseButton>
      )
    }

    return (
      <HouseButton
        key={tool.id}
        type="button"
        className={`fc-tool-card${isUnavailable ? ' is-missing-engine' : ''}`}
        onClick={() => openTool(tool)}
      >
        <div className="fc-tool-card-head">
          <span className="fc-card-icon"><Icon name={tool.icon} size={18} /></span>
          <div className="fc-tool-card-head-right">
            {isUnavailable ? (
              <span className="fc-engine-missing-pill">Needs {missing.join(', ')}</span>
            ) : (
              <span className="fc-tool-card-tag">{tool.tag}</span>
            )}
            <span className="fc-tool-card-arrow">
              <Icon name="arrow-up-right" size={14} />
            </span>
          </div>
        </div>
        <div className="fc-tool-card-body">
          <span className="fc-card-title">{tool.title}</span>
          <p className="fc-card-desc">{tool.shortDesc}</p>
        </div>
      </HouseButton>
    )
  }

  const isStudioToolActive = ['image-resizer', 'video-tools'].includes(activeTool?.view)

  return (
    <div className={`fc-shell${isStudioToolActive ? ' is-studio-active' : ''}`}>
      {/* Mobile overlay backdrop */}
      {mobileNavOpen && (
        <div
          className="fc-sidebar-backdrop"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* 1. Secondary Sub-Sidebar for File Converter */}
      <aside
        className={`fc-sidebar${mobileNavOpen ? ' is-open' : ''}${effectiveSidebarCollapsed ? ' is-collapsed' : ''}`}
        aria-label="File Converter navigation"
        aria-expanded={!effectiveSidebarCollapsed}
      >
        <div className="fc-sidebar-brand">
          <div className="fc-sidebar-brand-text">
            <div className="fc-sidebar-brand-title">File Studio</div>
            <div className="fc-sidebar-brand-sub">Local tools on this device.</div>
          </div>
          <button
            type="button"
            className="fc-sidebar-toggle"
            onClick={toggleSidebarCollapsed}
            title={effectiveSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={effectiveSidebarCollapsed ? 'Expand File Converter sidebar' : 'Collapse File Converter sidebar'}
            aria-pressed={effectiveSidebarCollapsed}
          >
            <Icon name="sidebar" size={16} />
          </button>
        </div>

        <div className="fc-sidebar-search">
          {effectiveSidebarCollapsed ? (
            <button
              type="button"
              className="fc-sidebar-search-btn"
              onClick={handleCollapsedSearchClick}
              title="Search all tools"
              aria-label="Search all tools"
            >
              <Icon name="search" size={15} />
            </button>
          ) : (
            <>
              <Icon name="search" size={14} className="fc-sidebar-search-icon" />
              <input
                ref={sidebarSearchRef}
                type="text"
                className="fc-sidebar-search-input"
                placeholder="Search all tools…"
                value={sidebarSearch}
                onChange={(e) => setSidebarSearch(e.target.value)}
                aria-label="Search converter tools"
              />
              {sidebarSearch && (
                <button
                  type="button"
                  className="fc-sidebar-search-clear"
                  onClick={() => setSidebarSearch('')}
                  aria-label="Clear search"
                >
                  <Icon name="x" size={12} />
                </button>
              )}
            </>
          )}
        </div>

        <div className="fc-sidebar-scroll">
          {!effectiveSidebarCollapsed && sidebarSearch.trim() ? (
            <div className="fc-sidebar-group">
              <div className="fc-sidebar-section-label">Matches</div>
              {sidebarMatches.length === 0 ? (
                <div className="fc-sidebar-empty">No tools found</div>
              ) : (
                sidebarMatches.map((tool) => (
                  <button
                    key={tool.id}
                    type="button"
                    className={`fc-sidebar-item${activeToolId === tool.id ? ' is-active' : ''}`}
                    onClick={() => {
                      openTool(tool)
                      setSidebarSearch('')
                    }}
                    title={tool.title}
                  >
                    <Icon name={tool.icon} size={15} />
                    <span className="fc-sidebar-item-label">{tool.title}</span>
                    <span className="fc-sidebar-count">{tool.tag}</span>
                  </button>
                ))
              )}
            </div>
          ) : (
            <>
              <div className="fc-sidebar-group">
                <button
                  type="button"
                  className={`fc-sidebar-item${selectedCategory === 'all' && !activeToolId ? ' is-active' : ''}`}
                  onClick={() => openCategory('all')}
                  title={`All tools (${CATEGORY_TOOL_COUNTS.all})`}
                  aria-label="All tools"
                >
                  <Icon name="grid" size={16} />
                  <span className="fc-sidebar-item-label">All tools</span>
                  <span className="fc-sidebar-count">{CATEGORY_TOOL_COUNTS.all}</span>
                </button>
                <button
                  type="button"
                  className={`fc-sidebar-item${selectedCategory === 'files' ? ' is-active' : ''}`}
                  onClick={() => openCategory('files')}
                  title={queue.length > 0 ? `Universal Converter (${queue.length} queued)` : 'Universal Converter'}
                  aria-label="Universal Converter"
                >
                  <Icon name="convert" size={16} />
                  <span className="fc-sidebar-item-label">Universal Converter</span>
                  {queue.length > 0 && (
                    <span className="fc-sidebar-count is-accent">{queue.length}</span>
                  )}
                </button>
              </div>

              <div className="fc-sidebar-divider" />
              <div className="fc-sidebar-section-label">Studios</div>

              <div className="fc-sidebar-group">
                {STUDIO_NAV_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    className={`fc-sidebar-item${selectedCategory === cat.id ? ' is-active' : ''}`}
                    onClick={() => openCategory(cat.id)}
                    title={`${cat.label} (${CATEGORY_TOOL_COUNTS[cat.id] || 0})`}
                    aria-label={cat.label}
                  >
                    <Icon name={cat.icon} size={16} />
                    <span className="fc-sidebar-item-label">{cat.label}</span>
                    <span className="fc-sidebar-count">{CATEGORY_TOOL_COUNTS[cat.id] || 0}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        <div className="fc-sidebar-footer">
          <div
            className="fc-engine-status"
            title={
              loadingCaps
                ? 'Checking local engines…'
                : engineStats.total > 0
                  ? `${engineStats.available}/${engineStats.total} local engines ready`
                  : 'Local engine status unavailable'
            }
          >
            <span className={`fc-status-dot${engineStats.total > 0 && engineStats.available === engineStats.total ? ' is-live' : ''}`} />
            <span className="fc-engine-status-label">
              {loadingCaps
                ? 'Checking local engines…'
                : engineStats.total > 0
                  ? `${engineStats.available}/${engineStats.total} local engines ready`
                  : 'Local engine status unavailable'}
            </span>
          </div>
        </div>
      </aside>

      {/* 2. Scrollable Main Workspace */}
      <main className="fc-main">
        <div className={`fc-main-inner${['image-resizer', 'video-tools'].includes(activeTool?.view) ? ' fc-main-inner--full' : ''}`}>
          {/* Mobile menu trigger */}
          <div className="fc-mobile-bar">
            <button
              type="button"
              className="fc-btn fc-btn-secondary"
              onClick={() => setMobileNavOpen(true)}
            >
              <Icon name="grid" size={15} />
              <span>Tools & Studios</span>
            </button>
          </div>

          <AnimatePresence mode="wait" initial={false} custom={navDirection}>
            <motion.div
              key={activeTool ? `tool:${activeTool.id}` : `cat:${selectedCategory}`}
              custom={navDirection}
              variants={converterViewVariants}
              initial="enter"
              animate="center"
              exit="exit"
              className="flex-1 flex flex-col min-h-0"
            >
          {/* VIEW A: Active Dedicated Tool */}
          {activeTool ? (
            <section className="fc-workspace-view">
              <div className="fc-tool-topbar">
                <div className="fc-breadcrumb">
                  <HouseButton
                    type="button"
                    className="fc-breadcrumb-back"
                    onClick={() => {
                      setNavDirection(-1)
                      setActiveToolId(null)
                      setToolSidebarExpanded(false)
                    }}
                  >
                    <Icon name="arrow-left" size={14} />
                    <span>{currentCategoryMeta.studioTitle || currentCategoryMeta.label}</span>
                  </HouseButton>
                  <span className="fc-breadcrumb-sep">/</span>
                  <h1 className="fc-tool-topbar-title">{activeTool.title}</h1>
                </div>
                <div className="fc-page-header-actions" ref={setHeaderActionsNode} />
              </div>

              {(() => {
                const missing = getMissingEngines(activeTool, capabilities)
                if (missing.length === 0) return null
                return (
                  <div className="fc-engine-warning" role="alert">
                    <Icon name="alert" size={15} />
                    <span>
                      Missing local engine{missing.length > 1 ? 's' : ''}: <strong>{missing.join(', ')}</strong>. Install to enable processing in this tool.
                    </span>
                  </div>
                )
              })()}

              {activeTool.view === 'image-resizer' && <ImageResizerTool headerActionsTarget={headerActionsNode} />}
              {activeTool.view === 'pdf-tools' && <PdfToolsTool initialTab={activeTool.tab || ''} />}
              {activeTool.view === 'video-tools' && <VideoToolsTool initialTab={activeTool.tab || ''} headerActionsTarget={headerActionsNode} />}
              {activeTool.view === 'ocr' && <OcrTool />}
              {activeTool.view === 'qr-code' && <QrGeneratorTool />}
              {activeTool.view === 'unit-converter' && <UnitConverterTool />}
              {activeTool.view === 'timezone' && <TimeZoneTool />}
              {activeTool.view === 'color-converter' && <ColorConverterTool />}
              {activeTool.view === 'code-formatter' && <CodeFormatterTool />}
              {activeTool.view === 'text-tools' && <TextToolsTool />}
            </section>
          ) : selectedCategory === 'files' ? (
            /* VIEW B: Universal File Converter Workbench */
            <section className="fc-workspace-view">
              <div className="fc-page-header">
                <div className="fc-page-eyebrow">
                  <span className="fc-status-dot is-live" />
                  <span>Everything runs locally</span>
                </div>
                <h1 className="fc-page-title">Universal Converter</h1>
                <p className="fc-page-sub">
                  Drop images, PDFs, Office docs, video, audio, or archives to convert formats in batch. Max {MAX_UPLOAD_MB} MB per file.
                </p>
              </div>

              <ToolDropzone
                icon="upload"
                heading="Drop files here or click to browse"
                subtext={`Up to ${MAX_UPLOAD_MB} MB per file · Paste with Ctrl+V · 100% on-device`}
                formats={['PDF', 'PNG', 'JPG', 'WEBP', 'AVIF', 'DOCX', 'XLSX', 'MP4', 'MP3', 'WAV', 'ZIP']}
                multiple
                buttonLabel="Select Files"
                onFiles={addFilesToQueue}
                dataDropAttr
              />

              {queue.length > 0 && (
                <div className="fc-queue-section">
                  <div className="fc-workbench-toolbar">
                    <div className="fc-workbench-meta">
                      <h2 className="fc-workbench-title">Queue</h2>
                      <span className="fc-meta-pill">
                        {queue.length} {queue.length === 1 ? 'file' : 'files'} · {formatBytes(totalQueueBytes)}
                      </span>
                      {completedCount > 0 && (
                        <span className="fc-meta-pill is-done">
                          <Icon name="check" size={12} />
                          {completedCount} done
                        </span>
                      )}
                      {workingCount > 0 && (
                        <span className="fc-meta-pill is-working">
                          <Icon name="loader" size={12} />
                          {workingCount} working
                        </span>
                      )}
                    </div>

                    <div className="fc-workbench-actions">
                      <div className="fc-batch-target-picker">
                        <span>Batch:</span>
                        <div className="fc-target-chips">
                          {['pdf', 'webp', 'jpg', 'png', 'mp3', 'docx'].map((tgt) => (
                            <button
                              key={tgt}
                              type="button"
                              className="fc-target-chip"
                              onClick={() => setAllTargets(tgt)}
                            >
                              .{tgt.toUpperCase()}
                            </button>
                          ))}
                        </div>
                      </div>

                      {pdfItems.length >= 2 && (
                        <HouseButton
                          type="button"
                          className="fc-btn fc-btn-secondary"
                          disabled={batchMerging}
                          onClick={handleMergePdfs}
                        >
                          <Icon name="layers" size={14} />
                          <span>{batchMerging ? 'Merging…' : `Merge ${pdfItems.length} PDFs`}</span>
                        </HouseButton>
                      )}

                      {queue.some((i) => i.status === 'ready' || i.status === 'error') && (
                        <HouseButton
                          type="button"
                          className="fc-btn fc-btn-primary"
                          onClick={processAll}
                        >
                          <Icon name="convert" size={14} />
                          <span>Convert All ({queue.filter((i) => i.status === 'ready' || i.status === 'error').length})</span>
                        </HouseButton>
                      )}

                      <input
                        ref={addMoreInputRef}
                        type="file"
                        multiple
                        className="fc-sr-only"
                        onChange={(e) => {
                          if (e.target.files?.length) {
                            addFilesToQueue(e.target.files)
                            e.target.value = ''
                          }
                        }}
                      />
                      <HouseButton
                        type="button"
                        className="fc-btn fc-btn-secondary"
                        onClick={() => addMoreInputRef.current?.click()}
                      >
                        <Icon name="plus" size={14} />
                        <span>Add More</span>
                      </HouseButton>

                      <HouseButton
                        type="button"
                        className="fc-btn fc-btn-danger-ghost"
                        onClick={clearQueue}
                      >
                        <Icon name="trash" size={14} />
                        <span>Clear</span>
                      </HouseButton>
                    </div>
                  </div>

                  <div className="fc-queue-list">
                    <AnimatePresence>
                      {queue.map((item) => {
                        const isWorking = item.status === 'uploading' || item.status === 'processing'
                        const isDone = item.status === 'completed'
                        const hasError = item.status === 'error'
                        const quickTargets = getQuickTargets(item.category)

                        return (
                          <motion.div
                            key={item.id}
                            layout="position"
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.98 }}
                            transition={{ duration: 0.16 }}
                            className={`fc-file-item${isDone ? ' is-success' : ''}${hasError ? ' is-error' : ''}`}
                          >
                            <div className="fc-file-top-row">
                              <div className="fc-file-identity">
                                {item.localThumb ? (
                                  <img src={item.localThumb} alt={item.name} className="fc-file-thumb" />
                                ) : (
                                  <div className="fc-file-icon-box">
                                    <FileIcon type={getUntitledIconType(item.ext)} size={22} />
                                  </div>
                                )}
                                <div className="fc-file-meta">
                                  <span className="fc-file-name" title={item.name}>{item.name}</span>
                                  <div className="fc-file-specs">
                                    <span>{formatBytes(item.size)}</span>
                                    <span>·</span>
                                    <span className="fc-file-format-badge">.{item.ext || 'FILE'}</span>
                                    <span>·</span>
                                    <span>{item.category}</span>
                                  </div>
                                </div>
                              </div>

                              <div className="fc-file-controls">
                                {!isDone && (
                                  <HouseButton
                                    type="button"
                                    className="fc-btn fc-btn-primary"
                                    disabled={isWorking}
                                    onClick={() => processItem(item.id)}
                                  >
                                    <Icon name="convert" size={14} />
                                    <span>{isWorking ? (item.status === 'uploading' ? 'Uploading…' : 'Converting…') : 'Convert'}</span>
                                  </HouseButton>
                                )}
                                <HouseButton
                                  type="button"
                                  className="fc-btn fc-btn-danger-ghost"
                                  onClick={() => removeItem(item.id)}
                                  aria-label={`Remove ${item.name}`}
                                >
                                  <Icon name="x" size={15} />
                                </HouseButton>
                              </div>
                            </div>

                            {!isDone && (
                              <>
                                <div className="fc-pipeline-strip">
                                  <div className="fc-pipeline-flow">
                                    <span className="fc-pipeline-source">.{item.ext?.toUpperCase() || 'FILE'}</span>
                                    <span className="fc-pipeline-arrow"><Icon name="arrow-right" size={13} /></span>
                                    <div className="fc-target-chips">
                                      {quickTargets.map((fmt) => (
                                        <button
                                          key={fmt}
                                          type="button"
                                          className={`fc-target-chip${item.targetFormat === fmt && item.operation === 'convert' ? ' is-active' : ''}`}
                                          onClick={() => updateItem(item.id, { targetFormat: fmt, operation: 'convert' })}
                                        >
                                          .{fmt.toUpperCase()}
                                        </button>
                                      ))}
                                    </div>
                                    <HouseSelect
                                      className="fc-select fc-pipeline-select"
                                      value={item.operation === 'convert' ? item.targetFormat : item.operation}
                                      onChange={(e) => {
                                        const val = e.target.value
                                        if (['resize', 'compress', 'rotate', 'grayscale', 'pdf_to_images', 'extract_text', 'pdf_extract_pages', 'pdf_compress', 'video_to_audio', 'video_to_gif', 'video_compress'].includes(val)) {
                                          updateItem(item.id, { operation: val })
                                        } else {
                                          updateItem(item.id, { operation: 'convert', targetFormat: val })
                                        }
                                      }}
                                    >
                                      <optgroup label="Formats">
                                        {getAvailableTargets(item).map((fmt) => (
                                          <option key={fmt} value={fmt}>.{fmt}</option>
                                        ))}
                                      </optgroup>
                                      {item.category === 'image' && (
                                        <optgroup label="Operations">
                                          <option value="resize">Resize</option>
                                          <option value="compress">Compress</option>
                                          <option value="rotate">Rotate</option>
                                          <option value="grayscale">Grayscale</option>
                                        </optgroup>
                                      )}
                                      {item.category === 'pdf' && (
                                        <optgroup label="PDF">
                                          <option value="pdf_to_images">Render Images</option>
                                          <option value="extract_text">Extract Text</option>
                                          <option value="pdf_compress">Compress PDF</option>
                                        </optgroup>
                                      )}
                                      {item.category === 'video' && (
                                        <optgroup label="Video">
                                          <option value="video_compress">Compress Video</option>
                                          <option value="video_to_gif">Animated GIF</option>
                                          <option value="video_to_audio">Extract Audio</option>
                                        </optgroup>
                                      )}
                                    </HouseSelect>
                                  </div>

                                  {['image', 'video', 'pdf'].includes(item.category) && (
                                    <button
                                      type="button"
                                      className="fc-pipeline-options-btn"
                                      onClick={() => updateItem(item.id, { showOptions: !item.showOptions })}
                                    >
                                      <Icon name="sliders" size={13} />
                                      <span>Options {item.showOptions ? '▴' : '▾'}</span>
                                    </button>
                                  )}
                                </div>

                                {item.showOptions && (
                                  <div className="fc-options-drawer">
                                    {item.operation === 'resize' && (
                                      <div className="fc-option-item">
                                        <span>Scale:</span>
                                        <HouseSelect
                                          className="fc-select"
                                          value={item.options.percentage || 50}
                                          onChange={(e) => updateItem(item.id, { options: { ...item.options, percentage: Number(e.target.value) } })}
                                        >
                                          <option value="25">25%</option>
                                          <option value="50">50%</option>
                                          <option value="75">75%</option>
                                          <option value="150">150%</option>
                                          <option value="200">200%</option>
                                        </HouseSelect>
                                      </div>
                                    )}
                                    <div className="fc-option-item">
                                      <span>Quality:</span>
                                      <HouseInput
                                        type="range"
                                        min="10"
                                        max="100"
                                        className="fc-range-slider"
                                        value={item.options.quality || 85}
                                        onChange={(e) => updateItem(item.id, { options: { ...item.options, quality: Number(e.target.value) } })}
                                      />
                                      <span className="fc-mono">{item.options.quality || 85}%</span>
                                    </div>
                                    {item.category === 'image' && (
                                      <div className="fc-option-item">
                                        <span>Rotate:</span>
                                        <HouseSelect
                                          className="fc-select"
                                          value={item.options.angle || 0}
                                          onChange={(e) => updateItem(item.id, { options: { ...item.options, angle: Number(e.target.value) } })}
                                        >
                                          <option value="0">None</option>
                                          <option value="90">90° CW</option>
                                          <option value="180">180°</option>
                                          <option value="270">270° CCW</option>
                                        </HouseSelect>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </>
                            )}

                            {isWorking && (
                              <div className="fc-progress-wrap">
                                <div className="fc-progress-meta">
                                  <span>{item.status === 'uploading' ? `Uploading… ${item.uploadProgress}%` : 'Processing locally…'}</span>
                                  <span>{item.uploadProgress || 10}%</span>
                                </div>
                                <div className="fc-progress-bar-wrap">
                                  <div className="fc-progress-bar-fill" style={{ width: `${item.uploadProgress || 20}%` }} />
                                </div>
                              </div>
                            )}

                            {isDone && item.result && (
                              <motion.div
                                initial={REDUCED_MOTION ? { opacity: 0 } : { opacity: 0, y: 6, filter: 'blur(2px)' }}
                                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                                transition={{ duration: REDUCED_MOTION ? 0.01 : 0.25, ease: CONVERTER_EASE }}
                                className="fc-result-banner"
                              >
                                <div className="fc-result-info">
                                  <span className="t-success-check" data-state="in" aria-hidden="true">
                                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none">
                                      <path
                                        d="M5 12.5l4.2 4.2L19 7"
                                        stroke="currentColor"
                                        strokeWidth="2.4"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                      />
                                    </svg>
                                  </span>
                                  <span className="fc-result-name">{item.result.filename}</span>
                                  <span className="fc-result-delta">
                                    {formatBytes(item.result.size)}
                                    {item.size > 0 && item.result.size !== item.size && (
                                      <span> ({Math.round(((item.result.size - item.size) / item.size) * 100)}%)</span>
                                    )}
                                  </span>
                                  <span className="fc-result-speed">{(item.result.elapsed_ms / 1000).toFixed(2)}s</span>
                                </div>
                                <div className="fc-result-actions">
                                  <HouseButton
                                    type="button"
                                    className="fc-btn fc-btn-secondary"
                                    onClick={() => setPreviewItem(item.result)}
                                  >
                                    <Icon name="eye" size={14} />
                                    <span>Preview</span>
                                  </HouseButton>
                                  <a
                                    href={api.converterDownloadUrl(item.result.job_id)}
                                    download={item.result.filename}
                                    className="fc-btn fc-btn-primary"
                                  >
                                    <Icon name="download" size={14} />
                                    <span>Download</span>
                                  </a>
                                </div>
                              </motion.div>
                            )}

                            {hasError && (
                              <div className="fc-error-banner">
                                <div className="fc-error-text">
                                  <Icon name="alert" size={15} />
                                  <span>{item.error}</span>
                                </div>
                                <HouseButton
                                  type="button"
                                  className="fc-btn fc-btn-secondary"
                                  onClick={() => processItem(item.id)}
                                >
                                  Retry
                                </HouseButton>
                              </div>
                            )}
                          </motion.div>
                        )
                      })}
                    </AnimatePresence>
                  </div>
                </div>
              )}
            </section>
          ) : isStudioMode ? (
            /* VIEW C: Studio Overview (Image Studio / PDF Studio / etc.) */
            <section className="fc-studio-view">
              <div className="fc-studio-hero">
                <div>
                  <div className="fc-page-eyebrow">
                    <Icon name={currentCategoryMeta.icon} size={13} />
                    <span>Studio</span>
                  </div>
                  <h1 className="fc-page-title">
                    {currentCategoryMeta.studioTitle || currentCategoryMeta.label}
                  </h1>
                  <p className="fc-page-sub">
                    {currentCategoryMeta.studioDescription || currentCategoryMeta.description}
                  </p>
                </div>
                <span className="fc-count-pill">
                  {studioTools.length} working {studioTools.length === 1 ? 'tool' : 'tools'}
                </span>
              </div>

              {studioGroups.map(([groupName, groupTools]) => (
                <div key={groupName} className="fc-section">
                  <div className="fc-section-head">
                    <h2 className="fc-section-label">{groupName}</h2>
                    <span className="fc-section-count">{groupTools.length} {groupTools.length === 1 ? 'tool' : 'tools'}</span>
                  </div>
                  <div className="fc-card-grid">
                    {groupTools.map((tool) => renderToolCard(tool, 'standard'))}
                  </div>
                </div>
              ))}
            </section>
          ) : (
            /* VIEW D: All Tools Home — Dropzone Hero + Featured Quick Links + Filterable Tool Grid */
            <section className="fc-home-view">
              <div className="fc-page-header">
                <h1 className="fc-page-title">File Converter</h1>
                <p className="fc-page-sub">
                  Convert, compress, and transform files locally. Nothing leaves this device.
                </p>
              </div>

              {/* Top Bento Split: Live Dropzone (left) + 3 Featured Quick-Launch Rows (right) */}
              <div className="fc-home-hero">
                <ToolDropzone
                  heading="Drop files here to convert"
                  formats={['PNG', 'JPG', 'WEBP', 'PDF', 'DOCX', 'MP4', 'MP3', 'ZIP']}
                  multiple
                  onFiles={addFilesToQueue}
                  dataDropAttr
                  className="fc-home-dropzone"
                />

                <div className="fc-home-featured-stack" aria-label="Featured tools">
                  {featuredTools.map((tool) => renderToolCard(tool, 'featured-row'))}
                </div>
              </div>

              {/* Filter Pills + Inline Tool Search */}
              <div className="fc-home-filter-bar">
                <div className="fc-home-filter-pills" role="tablist" aria-label="Filter tools by category">
                  {HOME_FILTER_CATEGORIES.map((cat) => {
                    const active = homeCategoryFilter === cat.id
                    return (
                      <HouseButton
                        key={cat.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`fc-home-filter-pill${active ? ' is-active' : ''}`}
                        onClick={() => setHomeCategoryFilter(cat.id)}
                      >
                        {cat.id === 'all' ? 'All' : cat.label}
                      </HouseButton>
                    )
                  })}
                </div>

                <div className="fc-home-filter-search">
                  <Icon name="search" size={14} className="fc-sidebar-search-icon" />
                  <HouseInput
                    type="text"
                    className="fc-sidebar-search-input"
                    placeholder="Filter tools…"
                    value={gridSearch}
                    onChange={(e) => setGridSearch(e.target.value)}
                    aria-label="Filter tools"
                  />
                  {gridSearch && (
                    <HouseButton
                      type="button"
                      className="fc-sidebar-search-clear"
                      onClick={() => setGridSearch('')}
                      aria-label="Clear filter"
                    >
                      <Icon name="x" size={12} />
                    </HouseButton>
                  )}
                </div>
              </div>

              {/* Tools Directory Grid */}
              {filteredDirectoryTools.length === 0 ? (
                <div className="fc-empty-state">
                  <Icon name="search" size={20} />
                  <span>No tools match your current filter.</span>
                  <HouseButton
                    type="button"
                    className="fc-btn fc-btn-secondary"
                    onClick={() => {
                      setGridSearch('')
                      setSidebarSearch('')
                      setHomeCategoryFilter('all')
                    }}
                  >
                    Reset filters
                  </HouseButton>
                </div>
              ) : (
                <div className="fc-home-grid">
                  {filteredDirectoryTools.map((tool) => renderToolCard(tool, 'standard'))}
                </div>
              )}
            </section>
          )}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      {/* 3. Result Preview Modal */}
      <AnimatePresence>
        {previewItem && (
          <div className="fc-modal-backdrop" onClick={() => setPreviewItem(null)}>
            <motion.div
              className="fc-modal-card"
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.16 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="fc-modal-header">
                <span className="fc-modal-title">{previewItem.filename}</span>
                <div className="fc-modal-actions">
                  <a
                    href={api.converterDownloadUrl(previewItem.job_id)}
                    download={previewItem.filename}
                    className="fc-btn fc-btn-primary"
                  >
                    <Icon name="download" size={14} />
                    <span>Download</span>
                  </a>
                  <HouseButton
                    type="button"
                    className="fc-btn fc-btn-danger-ghost"
                    onClick={() => setPreviewItem(null)}
                    aria-label="Close preview"
                  >
                    <Icon name="x" size={16} />
                  </HouseButton>
                </div>
              </div>

              <div className="fc-modal-body">
                {['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'].includes(previewItem.ext) && (
                  <img
                    src={api.converterPreviewUrl(previewItem.job_id)}
                    alt={previewItem.filename}
                    className="fc-modal-media"
                  />
                )}
                {['mp4', 'webm', 'mov'].includes(previewItem.ext) && (
                  <video
                    controls
                    src={api.converterPreviewUrl(previewItem.job_id)}
                    className="fc-modal-media"
                  />
                )}
                {['mp3', 'wav', 'aac', 'ogg', 'flac', 'm4a'].includes(previewItem.ext) && (
                  <div className="fc-modal-audio">
                    <Icon name="speaker" size={40} />
                    <audio controls src={api.converterPreviewUrl(previewItem.job_id)} />
                  </div>
                )}
                {previewItem.preview_text && (
                  <div className="fc-modal-text-wrap">
                    <div className="fc-modal-text-head">
                      <span>Extracted Content ({previewItem.preview_text.length} chars)</span>
                      <HouseButton
                        type="button"
                        className="fc-btn fc-btn-secondary"
                        onClick={() => {
                          navigator.clipboard.writeText(previewItem.preview_text)
                          toast('Copied text to clipboard', 'good')
                        }}
                      >
                        <Icon name="copy" size={13} />
                        <span>Copy</span>
                      </HouseButton>
                    </div>
                    <pre className="fc-modal-text-content">{previewItem.preview_text}</pre>
                  </div>
                )}
                {!['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'mp4', 'webm', 'mov', 'mp3', 'wav', 'aac', 'ogg', 'flac', 'm4a'].includes(previewItem.ext) &&
                  !previewItem.preview_text && (
                    <div className="fc-modal-fallback">
                      <Icon name="file" size={36} />
                      <p>Preview unavailable for .{previewItem.ext} files.</p>
                      <a
                        href={api.converterDownloadUrl(previewItem.job_id)}
                        download={previewItem.filename}
                        className="fc-btn fc-btn-primary"
                      >
                        <Icon name="download" size={14} />
                        <span>Download ({formatBytes(previewItem.size)})</span>
                      </a>
                    </div>
                  )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  )
}
