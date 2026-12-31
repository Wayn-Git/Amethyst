import { Button as HouseButton } from '../components/ui/bento/index.jsx'
import { useCallback, useEffect, useMemo, useRef, useState, startTransition } from 'react'
import { useSearchParams } from 'react-router-dom'
import Icon from '../components/Icon.jsx'
import { useApp } from '../store.jsx'
import { useViewEntrance } from '../motion.js'
import { api } from '../api.js'
import { SkeletonLibraryGrid } from '../components/Skeleton.jsx'
import { EmptyState } from '../components/application/empty-state/empty-state.tsx'
import ErrorState from '../components/ui/ErrorState.jsx'

import LibraryToolbar from './library/LibraryToolbar.jsx'
import LibraryFilterBar from './library/LibraryFilterBar.jsx'
import LibraryListsShelf from './library/LibraryListsShelf.jsx'
import LibraryGrid from './library/LibraryGrid.jsx'
import LibraryListView from './library/LibraryListView.jsx'
import LibraryDetailModal from './library/LibraryDetailModal.jsx'
import { getLibraryDetailScreen } from '../mobile/views/libraryPresentation.js'
import { buildLibraryNotePayload } from '../mobile/components/library/entityDedup.js'
import { getDesktopDetailScreen, buildSyntheticEntityItem } from './library/pc/phase-07-video-detail/desktopDetailScreen.js'
import PcVideoDetail from './library/pc/phase-07-video-detail/PcVideoDetail.jsx'
import PcArticleDetail from './library/pc/phase-08-reading-detail/PcArticleDetail.jsx'
import PcBookDetail from './library/pc/phase-08-reading-detail/PcBookDetail.jsx'
import PcNoteDetail from './library/pc/phase-08-reading-detail/PcNoteDetail.jsx'
import PcMovieDetail from './library/pc/phase-09-watch-detail/PcMovieDetail.jsx'
import PcGameDetail from './library/pc/phase-09-watch-detail/PcGameDetail.jsx'
import PcPodcastDetail from './library/pc/phase-09-watch-detail/PcPodcastDetail.jsx'
import { PcPlaceDetail, PcPlacesMap, PcProductDetail } from './library/pc/phase-10-place-product-detail/index.js'
import { PcRecipeDetail } from './library/pc/phase-11-recipe-detail/index.js'
import { PcLibrarySettings } from './library/pc/phase-12-settings/index.js'
import AddContentModal from './library/AddContentModal.jsx'
import ExportPlaylistModal from './library/ExportPlaylistModal.jsx'
import MergeListsModal from './library/MergeListsModal.jsx'
import CreateListModal from './library/CreateListModal.jsx'
import ManageListsModal from './library/ManageListsModal.jsx'
import { CaptureIntegrationsModal } from './library/SharePanels.jsx'
import { getDomain } from './library/LibraryCard.jsx'
import { ShareSaveSheet, SavingStatesPopover } from './library/pc/phase-04-save-and-share-states/index.js'
import { FilterSortDrawer, TagManagerView } from './library/pc/phase-05-filter-sort-and-tags/index.js'
import { ItemActionMenu, MultiSelectBar, ConfirmDeleteDialog } from './library/pc/phase-06-item-actions/index.js'
import PcLibraryShell from './library/pc/phase-00-shell-and-library-list/PcLibraryShell.jsx'
import { AnimatePresence, motion } from 'framer-motion'
import { safeStorage } from '../lib/storage.js'
import { IS_MAC } from '../keys.js'

export default function Library() {
  const rootRef = useRef(null)
  const searchInputRef = useRef(null)
  const captureInputRef = useRef(null)
  const { toast } = useApp()
  const [params, setParams] = useSearchParams()

  // Where the bookmarklet sends a link: /library?url=…. Read on the first
  // render rather than in an effect, because the filter-sync effect below
  // rewrites the query string on mount and would have dropped it first.
  const incomingUrl = useRef(params.get('url') || null)

  // Data state
  const [items, setItems] = useState([])
  const [counts, setCounts] = useState({})
  const [categoryCounts, setCategoryCounts] = useState({})
  const [tagCounts, setTagCounts] = useState({})
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState(null)

  // Omnibar quick-capture text state
  const [quickCaptureText, setQuickCaptureText] = useState('')

  // Filter & layout state
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [selectedKinds, setSelectedKinds] = useState([])
  const [selectedCategories, setSelectedCategories] = useState([])
  const [selectedTags, setSelectedTags] = useState([])
  const [selectedRatings, setSelectedRatings] = useState([])
  const [selectedProgress, setSelectedProgress] = useState('all')
  const [order, setOrder] = useState('desc')
  const [layout, setLayout] = useState(() => safeStorage.getItem('amethyst_lib_layout', 'grid'))

  // Modals
  const [showAddModal, setShowAddModal] = useState(false)
  const [addModalMode, setAddModalMode] = useState('anything')
  const [showMergeModal, setShowMergeModal] = useState(false)
  const [showShare, setShowShare] = useState(false)
  const [showExportModal, setShowExportModal] = useState(false)
  const [exportItems, setExportItems] = useState([])
  const [detailStack, setDetailStack] = useState([])
  const activeModalItem = detailStack[detailStack.length - 1] || null
  const parentModalItem = detailStack.length > 1 ? detailStack[detailStack.length - 2] : null
  const setActiveModalItem = useCallback((nextOrUpdater) => {
    setDetailStack((prev) => {
      if (typeof nextOrUpdater === 'function') {
        if (prev.length === 0) return prev
        return prev
          .map((curr) => (curr && !curr.synthetic ? nextOrUpdater(curr) : curr))
          .filter(Boolean)
      }
      return nextOrUpdater ? [nextOrUpdater] : []
    })
  }, [])
  const [busyId, setBusyId] = useState(null)

  // Smart & Curated Lists state
  const [lists, setLists] = useState([])
  const [selectedListId, setSelectedListId] = useState(null)
  const [selectedListDetail, setSelectedListDetail] = useState(null)
  const [showCreateListModal, setShowCreateListModal] = useState(false)
  const [showManageListsModal, setShowManageListsModal] = useState(false)
  const [isClustering, setIsClustering] = useState(false)

  // Quick Filters state matching toolbar dropdown
  const [quickFilters, setQuickFilters] = useState({
    addedThisWeek: false,
    unreadOnly: false,
    hasNotes: false,
  })
  const [isSelectMode, setIsSelectMode] = useState(false)
  const [isSyncing, setIsSyncing] = useState(false)

  // Phase 04-06 redesigned surfaces state
  const [shareSaveData, setShareSaveData] = useState(null)
  const [recentSavedIds, setRecentSavedIds] = useState([])
  const [showSavingStates, setShowSavingStates] = useState(false)
  const [showFilterDrawer, setShowFilterDrawer] = useState(false)
  const [showTagManager, setShowTagManager] = useState(false)
  const [showPlacesMap, setShowPlacesMap] = useState(() => params.get('view') === 'places-map')
  const [showLibrarySettings, setShowLibrarySettings] = useState(() => params.get('view') === 'settings')
  const [savedRange, setSavedRange] = useState('any')
  const [selectedStatus, setSelectedStatus] = useState('')
  const [sortBy, setSortBy] = useState('newest')
  const [itemMenuState, setItemMenuState] = useState({ open: false, item: null, position: null })
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [confirmDeleteState, setConfirmDeleteState] = useState({ open: false, items: [] })

  // Polling tracking refs
  const loadToken = useRef(0)
  const activeProcessingIds = useRef(new Set())
  const loadAbortRef = useRef(null)
  const [processingTrigger, setProcessingTrigger] = useState(0)

  useViewEntrance(rootRef, [])

  useEffect(() => {
    return () => {
      if (loadAbortRef.current) {
        loadAbortRef.current.abort()
      }
    }
  }, [])

  const handleLayoutChange = (nextLayout) => {
    setLayout(nextLayout)
    safeStorage.setItem('amethyst_lib_layout', nextLayout)
  }

  // Load items from backend
  const load = useCallback(async () => {
    const token = ++loadToken.current
    if (loadAbortRef.current) {
      loadAbortRef.current.abort()
    }
    const controller = new AbortController()
    loadAbortRef.current = controller

    try {
      const data = await api.library({
        q: debouncedQuery,
        kind: selectedKinds.join(','),
        category: selectedCategories.join(','),
        tag: selectedTags.join(','),
        order,
        limit: 2000,
        signal: controller.signal,
      })
      if (loadToken.current !== token) return

      setItems((currentItems) => {
        const currentById = new Map(currentItems.map((it) => [it.id, it]))
        const incomingIds = new Set(data.items.map((it) => it.id))
        const remainingOptimistic = currentItems.filter((it) => it.isOptimistic && !incomingIds.has(it.id))

        let hasNewProcessing = false
        let hasChanges = remainingOptimistic.length !== currentItems.filter((it) => it.isOptimistic).length
        if (!hasChanges && currentItems.length !== (remainingOptimistic.length + data.items.length)) {
          hasChanges = true
        }

        const merged = data.items.map((it) => {
          const isProcessing =
            it.status === 'received' ||
            it.status === 'processing' ||
            it.status === 'enriching'
          if (isProcessing) {
            if (!activeProcessingIds.current.has(it.id)) {
              activeProcessingIds.current.add(it.id)
              hasNewProcessing = true
            }
          } else {
            activeProcessingIds.current.delete(it.id)
          }

          const prev = currentById.get(it.id)
          if (
            prev &&
            !prev.isOptimistic &&
            Boolean(prev.isProcessing) === isProcessing &&
            prev.status === it.status &&
            prev.title === it.title &&
            prev.summary === it.summary &&
            prev.rating === it.rating &&
            prev.thumbnail_path === it.thumbnail_path &&
            prev.notes === it.notes &&
            prev.url === it.url
          ) {
            return prev
          }

          hasChanges = true
          return isProcessing ? { ...it, isProcessing: true } : { ...it, isProcessing: false }
        })

        if (hasNewProcessing) {
          setProcessingTrigger((t) => t + 1)
        }

        if (!hasChanges && merged.length === currentItems.length) {
          let allSame = true
          for (let i = 0; i < merged.length; i++) {
            if (merged[i] !== currentItems[i]) {
              allSame = false
              break
            }
          }
          if (allSame) return currentItems
        }

        return [...remainingOptimistic, ...merged]
      })

      startTransition(() => {
        setCounts(data.counts || {})
        setCategoryCounts(data.category_counts || {})
        setTagCounts(data.tag_counts || {})
        setError(null)
        setLoaded(true)
      })
    } catch (err) {
      if (err.name === 'AbortError') return
      if (loadToken.current !== token) return
      startTransition(() => {
        setError(err.message)
        setLoaded(true)
      })
    }
  }, [debouncedQuery, selectedKinds, selectedCategories, selectedTags, order])

  const handleSync = useCallback(async () => {
    setIsSyncing(true)
    try {
      await api.librarySyncStart()
      toast('Two-way sync started with Google Drive', 'ok')
      let attempts = 0
      const poll = setInterval(async () => {
        attempts += 1
        try {
          const st = await api.librarySyncStatus()
          if (!st.is_running || attempts > 40) {
            clearInterval(poll)
            setIsSyncing(false)
            if (st.stage === 'failed') {
              toast(`Sync failed: ${st.last_error || 'Unknown error'}`, 'bad')
            } else if (st.inbound_imported > 0) {
              toast(`Sync complete: ${st.inbound_imported} items imported from Drive`, 'ok')
            } else {
              toast('Sync complete: library is up to date', 'ok')
            }
            load()
          }
        } catch {
          clearInterval(poll)
          setIsSyncing(false)
        }
      }, 1500)
    } catch (err) {
      setIsSyncing(false)
      toast(err.message || 'Sync failed', 'bad')
    }
  }, [load, toast])

  // Debounce search query to eliminate typing stutter
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query)
    }, 180)
    return () => clearTimeout(timer)
  }, [query])

  // Sync params with URL state
  useEffect(() => {
    const q = params.get('q') || ''
    const kind = params.get('kind') || ''
    const cat = params.get('category') || ''
    const tag = params.get('tag') || ''
    const ratingParam = params.get('rating') || ''
    if (q !== query) setQuery(q)
    if (kind) setSelectedKinds(kind.split(',').filter(Boolean))
    if (cat) setSelectedCategories(cat.split(',').filter(Boolean))
    if (tag) setSelectedTags(tag.split(',').filter(Boolean))
    if (ratingParam) setSelectedRatings(ratingParam.split(',').filter(Boolean))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Update URL params when filters change
  useEffect(() => {
    const next = new URLSearchParams()
    if (debouncedQuery) next.set('q', debouncedQuery)
    if (selectedKinds.length) next.set('kind', selectedKinds.join(','))
    if (selectedCategories.length) next.set('category', selectedCategories.join(','))
    if (selectedTags.length) next.set('tag', selectedTags.join(','))
    if (selectedRatings.length) next.set('rating', selectedRatings.join(','))
    setParams(next, { replace: true })
  }, [debouncedQuery, selectedKinds, selectedCategories, selectedTags, selectedRatings, setParams])

  const isMountedRef = useRef(true)
  const deepLinkSeqRef = useRef(0)
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  // Deep-link: /library?new=1 opens AddContentModal and strips param.
  const deepLinkNewParam = params.get('new')
  useEffect(() => {
    if (!deepLinkNewParam) return
    const next = new URLSearchParams(params)
    next.delete('new')
    setParams(next, { replace: true })
    setAddModalMode('anything')
    setShowAddModal(true)
  }, [deepLinkNewParam, params, setParams])

  // Deep-link: /library?item=<id> opens that item's detail modal and strips the param.
  const deepLinkItemParam = params.get('item')
  useEffect(() => {
    if (!deepLinkItemParam) return
    const next = new URLSearchParams(params)
    next.delete('item')
    setParams(next, { replace: true })

    const itemId = Number(deepLinkItemParam)
    if (!Number.isInteger(itemId) || itemId <= 0) return

    const seq = ++deepLinkSeqRef.current
    const existing = items.find((it) => Number(it.id) === itemId)
    if (existing) {
      setActiveModalItem(existing)
      return
    }
    api.libraryItem(itemId)
      .then((fetched) => {
        if (!isMountedRef.current || deepLinkSeqRef.current !== seq) return
        if (fetched) setActiveModalItem(fetched)
      })
      .catch((err) => {
        if (!isMountedRef.current || deepLinkSeqRef.current !== seq) return
        toast?.(err?.message || 'Could not open library item', 'bad')
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkItemParam])

  // Trigger data load
  useEffect(() => {
    load()
  }, [load])

  // Fetch lists
  const loadLists = useCallback(async () => {
    try {
      const data = await api.getLibraryLists()
      const listItems = Array.isArray(data) ? data : (data?.lists || [])
      setLists(listItems)
    } catch {
      // keep existing
    }
  }, [])

  const handleAutoCluster = useCallback(async () => {
    if (isClustering) return
    setIsClustering(true)
    try {
      const res = await api.autoClusterLibraryLists()
      const count = res.clusters_created !== undefined ? res.clusters_created : res.created_or_updated || 0
      toast?.(
        count > 0
          ? `Auto-grouped library into ${count} smart collections`
          : 'Smart lists are already up to date',
        'ok'
      )
      await loadLists()
    } catch (err) {
      toast?.(err.message || 'Auto-grouping failed', 'bad')
    } finally {
      setIsClustering(false)
    }
  }, [isClustering, loadLists, toast])

  const handleCreateList = useCallback(async () => {
    const title = window.prompt('Enter new list name:')
    if (!title || !title.trim()) return
    try {
      const res = await api.createLibraryList({ title: title.trim() })
      toast?.(`Created list "${title.trim()}"`, 'ok')
      await loadLists()
      if (res?.id) {
        setSelectedListId(res.id)
      }
    } catch (err) {
      toast?.(err.message || 'Failed to create list', 'bad')
    }
  }, [loadLists, toast])

  useEffect(() => {
    loadLists()
  }, [loadLists])

  // Fetch selected list details and member items/links
  useEffect(() => {
    if (!selectedListId) {
      setSelectedListDetail(null)
      return
    }
    let cancelled = false
    api.getLibraryListDetail(selectedListId)
      .then((detail) => {
        if (!cancelled) setSelectedListDetail(detail)
      })
      .catch((err) => {
        toast?.(err.message || 'Failed to load list details', 'bad')
      })
    return () => {
      cancelled = true
    }
  }, [selectedListId, toast])

  // Global keyboard shortcuts (Cmd+K / Ctrl+K for search, Cmd+N / Cmd+E for add resource)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select?.()
      }
      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'n' || e.key.toLowerCase() === 'e')) {
        e.preventDefault()
        setAddModalMode('anything')
        setShowAddModal(true)
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '/') {
        e.preventDefault()
        searchInputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // Poll active processing items
  useEffect(() => {
    if (activeProcessingIds.current.size === 0) return

    let cancelled = false
    const interval = setInterval(async () => {
      const ids = Array.from(activeProcessingIds.current)
      if (ids.length === 0) {
        clearInterval(interval)
        return
      }
      for (const id of ids) {
        if (cancelled) break
        try {
          const updated = await api.libraryItem(id)
          const isStillBusy =
            updated.status === 'received' ||
            updated.status === 'processing' ||
            updated.status === 'enriching'

          const isDone =
            updated.status === 'failed' ||
            (updated.status === 'ready' && !isStillBusy)

          if (isDone) {
            activeProcessingIds.current.delete(id)
            setItems((prev) =>
              prev.map((it) => (it.id === id ? { ...updated, isProcessing: false } : it))
            )
            setActiveModalItem((curr) =>
              curr?.id === id ? { ...updated, isProcessing: false } : curr
            )
            if (updated.status !== 'failed') {
              toast(`Ready: ${updated.title}`, 'ok')
            }
            api.library().then((res) => {
              setCounts(res.counts || {})
              setCategoryCounts(res.category_counts || {})
              setTagCounts(res.tag_counts || {})
            }).catch(() => {})
          } else {
            setItems((prev) =>
              prev.map((it) => (it.id === id ? { ...updated, isProcessing: true } : it))
            )
            setActiveModalItem((curr) =>
              curr?.id === id ? { ...updated, isProcessing: true } : curr
            )
          }
        } catch {
          activeProcessingIds.current.delete(id)
        }
      }
    }, 1000)

    return () => {
      cancelled = true
      clearInterval(interval)
    }
  }, [processingTrigger, toast])

  // General background sync poll (every 10s)
  useEffect(() => {
    let cancelled = false
    const tick = () => {
      if (!cancelled) load()
    }
    let timer = null
    const start = () => {
      if (timer === null) timer = setInterval(tick, 10000)
    }
    const stop = () => {
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') stop()
      else start()
    }
    onVisibility()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelled = true
      stop()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [load])

  // Instant optimistic add
  const handleAddResource = useCallback(
    async (body) => {
      const tempId = `opt-${Date.now()}`
      const domain = body.url ? getDomain(body.url) : null

      const optimisticItem = {
        id: tempId,
        url: body.url || null,
        title: body.title || (domain ? `Capturing ${domain}...` : 'Saving note...'),
        site: domain,
        kind: body.kind || (body.url ? 'article' : 'note'),
        category: 'general',
        consumed_on: new Date().toISOString().slice(0, 10),
        author: body.author || null,
        notes: body.notes || null,
        tags: [],
        summary: null,
        isOptimistic: true,
        isProcessing: true,
        created_at: new Date().toISOString(),
      }

      setItems((prev) => [optimisticItem, ...prev])
      setShowAddModal(false)

      try {
        const saved = await api.addLibraryItem(body)
        const isStillProcessing =
          saved.status === 'enriching' ||
          saved.status === 'processing' ||
          saved.status === 'received'

        if (isStillProcessing) {
          activeProcessingIds.current.add(saved.id)
          setProcessingTrigger((t) => t + 1)
        }

        setItems((prev) =>
          prev.map((it) =>
            it.id === tempId ? { ...saved, isProcessing: isStillProcessing } : it
          )
        )

        toast(isStillProcessing ? 'Saved! AI analysis in background...' : 'Saved to library', 'ok')

        // Refresh counts
        const meta = await api.library()
        setCounts(meta.counts || {})
        setCategoryCounts(meta.category_counts || {})
        setTagCounts(meta.tag_counts || {})
      } catch (err) {
        setItems((prev) => prev.filter((it) => it.id !== tempId))
        toast(err.message, 'bad')
      }
    },
    [toast]
  )

  // Omnibar submit handler
  const handleQuickCaptureSubmit = (e) => {
    e.preventDefault()
    const text = quickCaptureText.trim()
    if (!text) return

    const isExplicitUrl = /^https?:\/\//i.test(text)
    const isBareDomain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?:\/.*)?$/i.test(text)
    if (isExplicitUrl) {
      handleAddResource({ url: text })
    } else if (isBareDomain) {
      handleAddResource({ url: `https://${text}` })
    } else {
      const match = text.match(/^(book|place|idea|note):\s*(.+)$/i)
      if (match) {
        const kind = match[1].toLowerCase()
        const title = match[2].trim()
        handleAddResource({
          title,
          kind,
          category: kind === 'place' ? 'travel' : kind === 'book' ? 'books' : kind === 'idea' ? 'ideas' : 'general',
          notes: text,
        })
      } else {
        handleAddResource({ notes: text, title: text.slice(0, 48) })
      }
    }
    setQuickCaptureText('')
  }

  // Open Save confirmation sheet for incoming bookmarklet / share URL once.
  useEffect(() => {
    if (!incomingUrl.current) return
    const url = incomingUrl.current
    incomingUrl.current = null
    setShareSaveData({
      url,
      title: params.get('title') || '',
      note: params.get('note') || '',
      shareToken: params.get('share_token') || '',
    })
  }, [params])

  const handleEnrich = useCallback(
    async (item) => {
      setBusyId(item.id)
      try {
        const updated = await api.enrichLibraryItem(item.id, { force: true })
        activeProcessingIds.current.delete(item.id)
        setItems((prev) =>
          prev.map((it) => (it.id === item.id ? { ...updated, isProcessing: false } : it))
        )
        setActiveModalItem((curr) =>
          curr?.id === item.id ? { ...updated, isProcessing: false } : curr
        )
        toast('Enriched with AI', 'ok')
      } catch (err) {
        toast(err.message, 'bad')
      } finally {
        setBusyId(null)
      }
    },
    [toast]
  )

  const handleReindex = useCallback(
    async (item) => {
      setBusyId(item.id)
      try {
        const updated = await api.reindexLibraryItem(item.id)
        setItems((prev) => prev.map((it) => (it.id === item.id ? updated : it)))
        toast('Re-indexed embeddings', 'ok')
      } catch (err) {
        toast(err.message, 'bad')
      } finally {
        setBusyId(null)
      }
    },
    [toast]
  )

  const handleDelete = useCallback(
    async (item) => {
      setBusyId(item.id)
      try {
        await api.deleteLibraryItem(item.id)
        activeProcessingIds.current.delete(item.id)
        setItems((prev) => prev.filter((it) => it.id !== item.id))
        toast('Removed from library', 'ok')
        const meta = await api.library()
        setCounts(meta.counts || {})
        setCategoryCounts(meta.category_counts || {})
        setTagCounts(meta.tag_counts || {})
        loadLists()
        if (selectedListId) {
          api.getLibraryListDetail(selectedListId)
            .then((detail) => setSelectedListDetail(detail))
            .catch(() => {})
        }
      } catch (err) {
        toast(err.message, 'bad')
      } finally {
        setBusyId(null)
      }
    },
    [toast, loadLists, selectedListId]
  )

  const handleRequestDelete = useCallback((itemOrItems) => {
    const list = Array.isArray(itemOrItems) ? itemOrItems : [itemOrItems].filter(Boolean)
    if (list.length === 0) return
    setConfirmDeleteState({ open: true, items: list })
  }, [])

  const handleConfirmDelete = useCallback(async () => {
    const targets = confirmDeleteState.items
    setConfirmDeleteState({ open: false, items: [] })
    if (!targets.length) return

    if (targets.length === 1) {
      await handleDelete(targets[0])
      return
    }

    const ids = targets.map((it) => it.id)
    const prevItems = items
    setItems((curr) => curr.filter((it) => !ids.includes(it.id)))
    try {
      await api.libraryBulkDelete(ids)
      toast(`Removed ${ids.length} items from library`, 'ok')
      setSelectedIds(new Set())
      setIsSelectMode(false)
      load()
    } catch (err) {
      setItems(prevItems)
      toast(err?.message || 'Bulk delete failed', 'bad')
    }
  }, [confirmDeleteState.items, handleDelete, items, load, toast])

  const handleApplyFilterSort = useCallback(({ types, savedRange: nextRange, status, tags, sort }) => {
    setSelectedKinds(types || [])
    setSelectedTags(tags || [])
    setSavedRange(nextRange || 'any')
    setSelectedStatus(status || '')
    setSortBy(sort || 'newest')
    if (status === 'favorites') {
      setSelectedRatings(['5'])
    } else {
      setSelectedRatings([])
    }
    if (sort === 'oldest') {
      setOrder('asc')
    } else {
      setOrder('desc')
    }
  }, [])

  const handleItemUpdate = useCallback((updated) => {
    activeProcessingIds.current.delete(updated.id)
    setItems((prev) =>
      prev.map((it) => (it.id === updated.id ? { ...updated, isProcessing: false } : it))
    )
    setActiveModalItem((curr) =>
      curr?.id === updated.id ? { ...updated, isProcessing: false } : curr
    )
    loadLists()
    if (selectedListId) {
      api.getLibraryListDetail(selectedListId)
        .then((detail) => setSelectedListDetail(detail))
        .catch(() => {})
    }
  }, [loadLists, selectedListId])

  const handleTogglePin = useCallback(
    async (item) => {
      const nextPinned = !item.is_pinned
      setItems((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, is_pinned: nextPinned } : it))
      )
      toast(nextPinned ? 'Pinned to top' : 'Unpinned', 'ok')
      try {
        await api.updateLibraryItem(item.id, { is_pinned: nextPinned })
      } catch (err) {
        toast(err.message, 'bad')
        load()
      }
    },
    [toast, load]
  )

  const handleProgressChange = useCallback(
    async (item, nextProgress) => {
      setItems((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, progress: nextProgress } : it))
      )
      try {
        await api.updateLibraryItem(item.id, { progress: nextProgress })
      } catch (err) {
        toast(err.message, 'bad')
        load()
      }
    },
    [toast, load]
  )

  const handleSaveReminder = useCallback(
    async (item, patch) => {
      setItems((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, ...patch } : it))
      )
      toast('Reminder set', 'ok')
      try {
        await api.updateLibraryItem(item.id, patch)
      } catch (err) {
        toast(err.message, 'bad')
        load()
      }
    },
    [toast, load]
  )

  const handleClearReminder = useCallback(
    async (item) => {
      setItems((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, remind_at: null, reminded_at: null } : it))
      )
      toast('Reminder cleared', 'ok')
      try {
        await api.updateLibraryItem(item.id, { remind_at: null, reminded_at: null })
      } catch (err) {
        toast(err.message, 'bad')
        load()
      }
    },
    [toast, load]
  )

  const handleReorder = useCallback(
    async (newItems) => {
      const withPositions = newItems.map((item, idx) => ({ ...item, position: idx }))
      setItems(withPositions)
      setOrder('manual')
      try {
        await api.reorderLibrary(newItems.map((it) => it.id))
        toast('Rearranged items', 'ok')
      } catch (err) {
        toast(err.message || 'Failed to persist order', 'bad')
        load()
      }
    },
    [toast, load]
  )

  const handleSelectKinds = useCallback((kinds) => {
    setSelectedKinds(kinds)
    setSelectedProgress('all')
  }, [])

  const handleClearFilters = useCallback(() => {
    setSelectedKinds([])
    setSelectedCategories([])
    setSelectedTags([])
    setSelectedRatings([])
    setSelectedProgress('all')
    setSavedRange('any')
    setSelectedStatus('')
    setSortBy('newest')
    setOrder('desc')
    setSelectedListId(null)
    setQuery('')
    setDebouncedQuery('')
  }, [])

  const handleSelectCard = useCallback((item) => {
    setActiveModalItem(item)
  }, [])

  const handleTagFilterClick = useCallback((tag) => {
    setSelectedTags([tag])
  }, [])

  const total = useMemo(
    () => Object.values(counts).reduce((sum, n) => sum + n, 0),
    [counts]
  )

  // Compute live shelf progress statistics for media types (Movies & Video / Books / Places)
  const shelfCounts = useMemo(() => {
    const counts = { all: items.length, unstarted: 0, in_progress: 0, completed: 0 }
    for (const it of items) {
      const p = it.progress || 'unstarted'
      counts[p] = (counts[p] || 0) + 1
    }
    return counts
  }, [items])

  // Compute live rating statistics from items
  const ratingCounts = useMemo(() => {
    let count5 = 0
    let count4plus = 0
    let countRated = 0
    for (const it of items) {
      const r = it.rating || 0
      if (r === 5) count5++
      if (r >= 4) count4plus++
      if (r > 0) countRated++
    }
    return { '5': count5, '4+': count4plus, 'rated': countRated }
  }, [items])

  // Filter items reactively by selectedProgress, selectedRating, quickFilters and order
  const displayedItems = useMemo(() => {
    let result = (selectedListId && Array.isArray(selectedListDetail?.items))
      ? selectedListDetail.items
      : items

    if (selectedListId && Array.isArray(selectedListDetail?.items)) {
      if (selectedKinds.length > 0) {
        result = result.filter((it) => selectedKinds.includes(it.kind))
      }
      if (debouncedQuery && debouncedQuery.trim()) {
        const q = debouncedQuery.toLowerCase()
        result = result.filter(
          (it) =>
            (it.title || '').toLowerCase().includes(q) ||
            (it.notes || '').toLowerCase().includes(q) ||
            (it.url || '').toLowerCase().includes(q) ||
            (it.author || '').toLowerCase().includes(q)
        )
      }
    }
    if (quickFilters.addedThisWeek) {
      const oneWeekAgo = new Date()
      oneWeekAgo.setDate(oneWeekAgo.getDate() - 7)
      result = result.filter((it) => {
        const itemDate = new Date(it.created_at || it.consumed_on || 0)
        return itemDate >= oneWeekAgo
      })
    }
    if (quickFilters.unreadOnly) {
      result = result.filter((it) => !it.progress || it.progress === 'unstarted')
    }
    if (quickFilters.hasNotes) {
      result = result.filter((it) => Boolean(it.notes && it.notes.trim()))
    }
    if (selectedProgress && selectedProgress !== 'all') {
      result = result.filter((it) => (it.progress || 'unstarted') === selectedProgress)
    }
    if (selectedRatings.length) {
      result = result.filter((it) => selectedRatings.some((rating) =>
        rating === '5'
          ? (it.rating === 5 || Boolean(it.is_favorite || it.favorite))
          : rating === '4+'
            ? (it.rating || 0) >= 4
            : (it.rating || 0) > 0
      ))
    }
    if (selectedStatus && selectedStatus !== 'favorites') {
      result = result.filter((it) => it.progress === selectedStatus || it.status === selectedStatus)
    }
    if (savedRange && savedRange !== 'any') {
      const cutoff = new Date()
      if (savedRange === 'today') {
        cutoff.setHours(0, 0, 0, 0)
      } else if (savedRange === '7d') {
        cutoff.setDate(cutoff.getDate() - 7)
      } else if (savedRange === '30d') {
        cutoff.setDate(cutoff.getDate() - 30)
      }
      result = result.filter((it) => {
        const dt = new Date(it.created_at || it.consumed_on || 0)
        return dt >= cutoff
      })
    }
    if (sortBy === 'a_to_z') {
      result = [...result].sort((a, b) => (a.title || '').localeCompare(b.title || ''))
    } else if (sortBy === 'last_opened') {
      result = [...result].sort(
        (a, b) =>
          new Date(b.last_opened_at || b.updated_at || 0).getTime() -
          new Date(a.last_opened_at || a.updated_at || 0).getTime()
      )
    } else if (order === 'rating') {
      result = [...result].sort((a, b) => (b.rating || 0) - (a.rating || 0))
    } else if (order === 'manual') {
      result = [...result].sort((a, b) => (a.position || 0) - (b.position || 0))
    }
    // Always prioritize pinned items on top
    result = [...result].sort((a, b) => (b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0))
    return result
  }, [items, selectedListId, selectedListDetail, selectedProgress, selectedRatings, selectedStatus, savedRange, sortBy, quickFilters, order, selectedKinds, debouncedQuery])

  // Progressive item rendering: render initial batch first to eliminate main-thread freeze
  const PAGE_SIZE = 30
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)

  // Reset pagination when active query/filters/sorting change
  useEffect(() => {
    setVisibleCount(PAGE_SIZE)
  }, [
    debouncedQuery,
    selectedKinds,
    selectedCategories,
    selectedTags,
    selectedRatings,
    selectedProgress,
    quickFilters,
    order,
    selectedListId,
  ])

  const visibleItems = useMemo(() => {
    return displayedItems.slice(0, visibleCount)
  }, [displayedItems, visibleCount])

  const hasMoreItems = visibleCount < displayedItems.length

  const handleLoadMore = useCallback(() => {
    setVisibleCount((prev) => Math.min(prev + PAGE_SIZE, displayedItems.length))
  }, [displayedItems.length])

  const appCounts = useMemo(() => {
    const known = ['pinterest', 'youtube', 'instagram', 'x', 'github', 'reddit', 'spotify', 'threads']
    const countsMap = {}
    for (const app of known) {
      if (tagCounts[app]) countsMap[app] = tagCounts[app]
    }
    for (const it of items) {
      if (it.app && !countsMap[it.app]) {
        countsMap[it.app] = (countsMap[it.app] || 0) + 1
      }
    }
    return countsMap
  }, [tagCounts, items])

  const activeFilterCount =
    selectedKinds.length +
    selectedCategories.length +
    selectedTags.length +
    selectedRatings.length +
    (query ? 1 : 0)

  const hasFilter = Boolean(activeFilterCount > 0)

  const hasMusic = Boolean(
    counts?.music ||
    categoryCounts?.music ||
    items.some(
      (it) =>
        it.kind === 'music' ||
        it.category === 'music' ||
        ['spotify', 'apple-music', 'soundcloud', 'bandcamp'].includes(it.app) ||
        (it.resources || []).some((r) => r && (r.type === 'music' || r.type === 'song'))
    )
  )

  const handleOpenExport = async () => {
    try {
      const data = await api.library({ kind: 'music', limit: 100 })
      const existing = data.items || []
      const existingIds = new Set(existing.map((i) => i.id))
      const extra = items.filter(
        (it) =>
          !existingIds.has(it.id) &&
          (it.kind === 'music' ||
            it.category === 'music' ||
            ['spotify', 'apple-music', 'soundcloud', 'bandcamp'].includes(it.app) ||
            (it.resources || []).some((r) => r && (r.type === 'music' || r.type === 'song')))
      )
      setExportItems([...existing, ...extra])
    } catch {
      setExportItems([])
    }
    setShowExportModal(true)
  }

  const isProcessingCount = items.filter((it) => it.isProcessing).length
  const failedItemsCount = items.filter((it) => it.status === 'failed').length

  return (
    <div className={`view lib-view ${activeModalItem ? 'lib-view--detail-open' : ''}`} ref={rootRef}>
      <AnimatePresence mode="wait">
        {activeModalItem ? (() => {
          const detailScreen = getDesktopDetailScreen(activeModalItem, activeModalItem.resources)
          const backLabel = parentModalItem ? `Back to ${parentModalItem.title || 'post'}` : null

          const updateRoundupChecklistEntry = async (synItem, updater) => {
            const pId = synItem?.parentId || parentModalItem?.id
            if (!pId) return null
            const parent = detailStack.find((it) => it?.id === pId && !it?.synthetic) || items.find((it) => it?.id === pId)
            if (!parent) return null
            const rawExtra = typeof parent.extra_data === 'string'
              ? (() => { try { return JSON.parse(parent.extra_data) } catch { return {} } })()
              : (parent.extra_data || {})
            const ob = rawExtra?.overview_block || parent?.overview_block || {}
            const listItems = Array.isArray(ob.items) ? ob.items : []
            const nextItems = listItems.map((entry) => {
              const matches = (entry.id && entry.id === synItem.checklistItemId)
                || (entry.title && entry.title === synItem.title)
              return matches ? updater(entry) : entry
            })
            const nextExtra = {
              ...rawExtra,
              overview_block: { ...ob, items: nextItems },
            }
            const res = await api.updateLibraryItem(pId, { extra_data: nextExtra })
            const updatedParent = res && res.id ? res : { ...parent, extra_data: nextExtra, overview_block: nextExtra.overview_block }
            handleItemUpdate(updatedParent)
            return updatedParent
          }

          const handleOpenEntityItem = (entry) => {
            if (!entry || !activeModalItem) return
            const syn = buildSyntheticEntityItem(activeModalItem, entry)
            setDetailStack((prev) => [...prev, syn])
          }

          const handleToggleSyntheticChecked = async (synItem, forcedChecked) => {
            const prevChecked = Boolean(synItem?.checked)
            const nextChecked = typeof forcedChecked === 'boolean' ? forcedChecked : !prevChecked
            const patchParentChecked = (targetVal) => {
              const pId = synItem?.parentId || parentModalItem?.id
              setDetailStack((prev) => prev.map((it) => {
                if (it === synItem || (it?.synthetic && it?.checklistItemId === synItem?.checklistItemId)) {
                  return { ...it, checked: targetVal, progress: targetVal ? 'completed' : 'unstarted' }
                }
                if (it && !it.synthetic && pId && it.id === pId) {
                  const rawExtra = typeof it.extra_data === 'string'
                    ? (() => { try { return JSON.parse(it.extra_data) } catch { return {} } })()
                    : (it.extra_data || {})
                  const ob = rawExtra?.overview_block || it?.overview_block || {}
                  if (!Array.isArray(ob.items)) return it
                  const nextItems = ob.items.map((entry) => {
                    const matches = (entry.id && entry.id === synItem.checklistItemId)
                      || (entry.title && entry.title === synItem.title)
                    return matches ? { ...entry, checked: targetVal } : entry
                  })
                  const nextOb = { ...ob, items: nextItems }
                  return { ...it, overview_block: nextOb, extra_data: { ...rawExtra, overview_block: nextOb } }
                }
                return it
              }))
            }
            patchParentChecked(nextChecked)
            try {
              await updateRoundupChecklistEntry(synItem, (entry) => ({ ...entry, checked: nextChecked }))
              toast(nextChecked ? 'Marked as done' : 'Marked as to do', 'ok')
            } catch (err) {
              patchParentChecked(prevChecked)
              toast(err?.message || 'Could not update checklist item', 'bad')
            }
          }

          const handleSaveSynthetic = async (synItem) => {
            if (!synItem || synItem.saved_item_id) return
            try {
              const foundInput = synItem.foundEntry
                ? { ...synItem.foundEntry, url: synItem.url || synItem.foundEntry.url }
                : synItem
              const payload = buildLibraryNotePayload(parentModalItem || synItem.savedFrom || synItem, foundInput)
              const created = await api.addLibraryItem(payload || {
                title: synItem.title,
                kind: synItem.kind || 'article',
                url: synItem.url || undefined,
                notes: synItem.notes || undefined,
                entity: synItem.entity && Object.keys(synItem.entity).length > 0 ? synItem.entity : undefined,
                thumbnail_url: synItem.thumbnail_url || synItem.entity?.poster || undefined,
              })
              const savedId = created?.id || created?.item?.id || true
              setDetailStack((prev) => prev.map((it) => (
                it === synItem || (it?.synthetic && it?.checklistItemId === synItem?.checklistItemId)
                  ? { ...it, saved_item_id: savedId }
                  : it
              )))
              await updateRoundupChecklistEntry(synItem, (entry) => ({ ...entry, saved_item_id: savedId }))
              toast(`Saved "${synItem.title}" to Library`, 'ok')
              load()
            } catch (err) {
              toast(err?.message || 'Could not save item', 'bad')
            }
          }

          const handleSyntheticPatch = async (synItem, patch) => {
            if (patch && Object.prototype.hasOwnProperty.call(patch, 'progress')) {
              await handleToggleSyntheticChecked(synItem, patch.progress === 'completed')
              return { ...synItem, ...patch, checked: patch.progress === 'completed' }
            }
            if (synItem?.saved_item_id && typeof synItem.saved_item_id === 'number') {
              return api.updateLibraryItem(synItem.saved_item_id, patch)
            }
            return { ...synItem, ...patch }
          }

          const savedNotesByRef = new Map()
          const savedSourceRefs = new Set()
          for (const it of items) {
            const extraObj = typeof it?.extra_data === 'string'
              ? (() => { try { return JSON.parse(it.extra_data) } catch { return {} } })()
              : (it?.extra_data || {})
            const ref = it?.source_ref || extraObj?.source_ref
            if (ref) {
              savedSourceRefs.add(ref)
              savedNotesByRef.set(ref, it)
            }
          }

          const handleOpenSavedNote = (savedItem) => {
            if (!savedItem) return
            setDetailStack((prev) => [...prev, savedItem])
          }

          const handleOpenParentItem = (pId, pUrl) => {
            const foundParent = items.find((it) => (pId && it.id === pId) || (pUrl && it.url === pUrl))
            if (foundParent) {
              setDetailStack((prev) => [...prev, foundParent])
            } else if (pId) {
              setDetailStack((prev) => [...prev, { id: pId, kind: 'article', url: pUrl || '' }])
            }
          }

          const commonProps = {
            item: activeModalItem,
            backLabel,
            savedSourceRefs,
            savedNotesByRef,
            onClose: () => setDetailStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : [])),
            onUpdate: handleItemUpdate,
            onDelete: handleDelete,
            onOpenEntityItem: handleOpenEntityItem,
            onOpenSavedNote: handleOpenSavedNote,
            onOpenParentItem: handleOpenParentItem,
            onSavedNote: () => load(),
            onSyntheticPatch: handleSyntheticPatch,
            onSaveSynthetic: activeModalItem?.synthetic ? () => handleSaveSynthetic(activeModalItem) : null,
            onToggleSyntheticChecked: activeModalItem?.synthetic ? () => handleToggleSyntheticChecked(activeModalItem) : null,
            toast,
          }
          const detailKeySuffix = activeModalItem?.synthetic ? `syn-${activeModalItem.checklistItemId || activeModalItem.title}` : activeModalItem.id
          if (detailScreen === 'video') return <PcVideoDetail key={`pc-video-${detailKeySuffix}`} {...commonProps} />
          if (detailScreen === 'article' || detailScreen === 'post') return <PcArticleDetail key={`pc-article-${detailKeySuffix}`} {...commonProps} />
          if (detailScreen === 'book') return <PcBookDetail key={`pc-book-${detailKeySuffix}`} {...commonProps} />
          if (detailScreen === 'note') return <PcNoteDetail key={`pc-note-${detailKeySuffix}`} {...commonProps} />
          if (detailScreen === 'movie') return <PcMovieDetail key={`pc-movie-${detailKeySuffix}`} {...commonProps} />
          if (detailScreen === 'game') return <PcGameDetail key={`pc-game-${detailKeySuffix}`} {...commonProps} />
          if (detailScreen === 'podcast') return <PcPodcastDetail key={`pc-podcast-${detailKeySuffix}`} {...commonProps} />
          if (detailScreen === 'place') {
            return (
              <PcPlaceDetail
                key={`pc-place-${detailKeySuffix}`}
                {...commonProps}
                onSelectItem={(nextItem) => setActiveModalItem(nextItem)}
                onOpenPlacesMap={() => {
                  setDetailStack([])
                  setShowPlacesMap(true)
                }}
              />
            )
          }
          if (detailScreen === 'product') return <PcProductDetail key={`pc-product-${detailKeySuffix}`} {...commonProps} />
          if (detailScreen === 'recipe') return <PcRecipeDetail key={`pc-recipe-${detailKeySuffix}`} {...commonProps} />
          return (
            <LibraryDetailModal
              key="detail-studio"
              item={activeModalItem}
              items={displayedItems}
              onNavigate={(nextItem) => setActiveModalItem(nextItem)}
              onClose={() => setActiveModalItem(null)}
              onUpdate={handleItemUpdate}
              onDelete={handleDelete}
              toast={toast}
              onExportPlaylist={(playlistItems) => {
                setExportItems(playlistItems)
                setShowExportModal(true)
              }}
            />
          )
        })() : (
          <motion.div
            key="grid-canvas"
            className="view-inner view-inner--wide lib-view-inner"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
          >
            {showTagManager ? (
              <TagManagerView
                open={showTagManager}
                onClose={() => setShowTagManager(false)}
                onTagsChanged={load}
                showToast={toast}
              />
            ) : showLibrarySettings ? (
              <PcLibrarySettings
                tagCounts={tagCounts}
                onBack={() => setShowLibrarySettings(false)}
                onOpenTags={() => {
                  setShowLibrarySettings(false)
                  setShowTagManager(true)
                }}
                onLayoutChange={handleLayoutChange}
                showToast={toast}
              />
            ) : showPlacesMap ? (
              <PcPlacesMap
                places={items.filter((it) => getLibraryDetailScreen(it, it.resources) === 'place')}
                onSelectPlace={(placeItem) => {
                  setShowPlacesMap(false)
                  setActiveModalItem(placeItem)
                }}
                onBack={() => setShowPlacesMap(false)}
              />
            ) : (
              <>
                <MultiSelectBar
                  visible={isSelectMode}
                  selectedCount={selectedIds.size}
                  isAllSelected={visibleItems.length > 0 && selectedIds.size === visibleItems.length}
                  onSelectAll={() => {
                    if (selectedIds.size === visibleItems.length) {
                      setSelectedIds(new Set())
                    } else {
                      setSelectedIds(new Set(visibleItems.map((it) => it.id)))
                    }
                  }}
                  onCancel={() => {
                    setIsSelectMode(false)
                    setSelectedIds(new Set())
                  }}
                  onDelete={() => {
                    const targets = visibleItems.filter((it) => selectedIds.has(it.id))
                    handleRequestDelete(targets)
                  }}
                />
                <PcLibraryShell
                  items={displayedItems}
                  visibleItems={visibleItems}
                  counts={counts}
                  tagCounts={tagCounts}
                  lists={lists}
                  loaded={loaded}
                  error={error}
                  isSyncing={isSyncing}
                  layout={layout}
                  order={order}
                  total={total}
                  hasMore={hasMoreItems}
                  onLoadMore={handleLoadMore}
                  busyId={busyId}
                  selectedKinds={selectedKinds}
                  selectedTags={selectedTags}
                  onLayoutChange={handleLayoutChange}
                  onOrderChange={setOrder}
                  onSelectKinds={handleSelectKinds}
                  onSelectTags={setSelectedTags}
                  onSelectItem={handleSelectCard}
                  onReindex={handleReindex}
                  onEnrich={handleEnrich}
                  onDelete={handleDelete}
                  onTagClick={handleTagFilterClick}
                  onTogglePin={handleTogglePin}
                  onProgressChange={handleProgressChange}
                  onSaveReminder={handleSaveReminder}
                  onClearReminder={handleClearReminder}
                  onReorder={handleReorder}
                  onSync={handleSync}
                  onRefresh={load}
                  onRefreshLists={loadLists}
                  onAddResource={handleAddResource}
                  onAutoCluster={handleAutoCluster}
                  onOpenMerge={() => setShowMergeModal(true)}
                  onOpenManageLists={() => setShowManageListsModal(true)}
                  onOpenCreateList={() => setShowCreateListModal(true)}
                  onOpenFilter={() => setShowFilterDrawer(true)}
                  onToggleShare={() => setShowShare((prev) => !prev)}
                  onOpenSettings={() => setShowLibrarySettings(true)}
                  onRetryLoad={load}
                  toast={toast}
                />
              </>
            )}
        {/* Add Content Modal */}
        <AddContentModal
          open={showAddModal}
          initialMode={addModalMode}
          onClose={() => setShowAddModal(false)}
          onSubmit={handleAddResource}
          toast={toast}
        />

        {/* Merge Lists Modal */}
        <MergeListsModal
          open={showMergeModal}
          onClose={() => setShowMergeModal(false)}
          tagCounts={tagCounts}
          categoryCounts={categoryCounts}
          onMerged={load}
          toast={toast}
        />

        {/* Create List Modal */}
        <CreateListModal
          open={showCreateListModal}
          onClose={() => setShowCreateListModal(false)}
          onCreated={(newList) => {
            loadLists()
            if (newList?.id) setSelectedListId(newList.id)
          }}
          toast={toast}
        />

        {/* Manage Lists Modal */}
        <ManageListsModal
          open={showManageListsModal}
          onClose={() => setShowManageListsModal(false)}
          lists={lists}
          selectedListId={selectedListId}
          onSelectList={setSelectedListId}
          onRefreshLists={loadLists}
          onOpenCreateModal={() => {
            setShowManageListsModal(false)
            setShowCreateListModal(true)
          }}
          toast={toast}
        />

        {/* Capture & Sync Integrations Modal */}
        <CaptureIntegrationsModal
          open={showShare}
          onClose={() => setShowShare(false)}
          toast={toast}
        />

            {/* Export to Spotify Playlist Modal */}
            <ExportPlaylistModal
              open={showExportModal}
              items={exportItems}
              onClose={() => setShowExportModal(false)}
              toast={toast}
            />

            {/* Phase 04: Save & Share States */}
            <ShareSaveSheet
              open={Boolean(shareSaveData)}
              shareData={shareSaveData}
              collections={lists}
              onClose={() => setShareSaveData(null)}
              onSaved={(saved) => {
                if (saved?.id) {
                  setRecentSavedIds((prev) => [saved.id, ...prev.slice(0, 4)])
                }
                load()
              }}
              onOpenItem={(it) => setActiveModalItem(it)}
              onUndo={() => load()}
              showToast={toast}
            />

            {(isProcessingCount > 0 || failedItemsCount > 0 || recentSavedIds.length > 0) && !showSavingStates && (
              <button
                type="button"
                className="lb-pc-p4-btn"
                style={{ position: 'fixed', right: 22, bottom: 22, zIndex: 55, borderRadius: 20 }}
                onClick={() => setShowSavingStates(true)}
              >
                <span>
                  {isProcessingCount > 0
                    ? `Syncing ${isProcessingCount} ${isProcessingCount === 1 ? 'save' : 'saves'}`
                    : failedItemsCount > 0
                      ? `${failedItemsCount} need attention`
                      : 'Recent saves'}
                </span>
              </button>
            )}

            {showSavingStates && (
              <div style={{ position: 'fixed', right: 22, top: 72, zIndex: 65 }}>
                <SavingStatesPopover
                  open={showSavingStates}
                  items={items}
                  recentSavedIds={recentSavedIds}
                  onClose={() => setShowSavingStates(false)}
                  onRefresh={load}
                  onOpenItem={(it) => setActiveModalItem(it)}
                  showToast={toast}
                />
              </div>
            )}

            {/* Phase 05: Filter & Sort Drawer */}
            <FilterSortDrawer
              open={showFilterDrawer}
              onClose={() => setShowFilterDrawer(false)}
              filters={{
                types: selectedKinds,
                tags: selectedTags,
                savedRange,
                status: selectedStatus || (selectedRatings.includes('5') ? 'favorites' : ''),
                sort: sortBy,
              }}
              onApply={handleApplyFilterSort}
            />

            {/* Phase 06: Item Action Menu & Confirm Delete */}
            <ItemActionMenu
              open={itemMenuState.open}
              position={itemMenuState.position}
              item={itemMenuState.item}
              isFavorite={Boolean(
                itemMenuState.item?.is_favorite ||
                itemMenuState.item?.favorite ||
                itemMenuState.item?.rating === 5
              )}
              onClose={() => setItemMenuState({ open: false, item: null, position: null })}
              onToggleFavorite={async (it) => {
                const nextFav = !(it.is_favorite || it.favorite || it.rating === 5)
                try {
                  const updated = await api.updateLibraryItem(it.id, { is_favorite: nextFav })
                  handleItemUpdate(updated)
                  toast(nextFav ? 'Added to favorites' : 'Removed from favorites', 'ok')
                } catch (err) {
                  toast(err?.message || 'Could not update favorite', 'bad')
                }
              }}
              onReEnrich={(it) => handleEnrich(it)}
              onOpenOriginal={(it) => {
                if (it?.url) window.open(it.url, '_blank', 'noopener,noreferrer')
              }}
              onDelete={(it) => handleRequestDelete(it)}
            />

            <ConfirmDeleteDialog
              open={confirmDeleteState.open}
              count={confirmDeleteState.items.length}
              itemName={confirmDeleteState.items[0]?.title}
              linkCount={confirmDeleteState.items[0]?.extracted_links_count || 0}
              onConfirm={handleConfirmDelete}
              onCancel={() => setConfirmDeleteState({ open: false, items: [] })}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
