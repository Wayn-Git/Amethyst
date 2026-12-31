import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { getSubTabVariants, getCrossfadeScaleVariants } from '../motionTokens.js'
import { App } from '@capacitor/app'
import { api, onServerState } from '../../api.js'
import { safeStorage } from '../../lib/storage.js'
import { storedIdentity } from '../../lib/credentials.js'
import { getTransportManager } from '../../lib/sync/transportManager.js'
import { shareContentNative } from '../liveBridge.js'
import {
  getStoredCollections,
  loadCollectionsFromStore,
  saveCollectionsToStore,
  syncCollections,
  getCollectionsDisplayState,
  getLastSyncedTime,
  formatLastSyncedTime,
  subscribeCollections,
} from '../collectionsSync.js'
import {
  mergeOptimisticItems,
  pickFresherLibraryItem,
  reconcileHydratedLibraryItems,
  reconcileSavedItemsWithServer,
} from '../libraryMerge.js'
import {
  loadSavedItems,
  persistSavedItems,
  subscribePipeline,
  enqueueSave,
  initCapturePipeline,
  refreshSavedItemsFromDb,
} from '../capturePipeline.js'
import { resolveWebOrFallbackThumbnail, preloadThumbnails, isSmallFaviconUrl } from '../thumbnailLoader.jsx'
import { markItemEnriching, clearItemEnriching, isItemActivelyEnriching, isInFlightEnrich } from '../enrichmentState.js'
import { deleteLibraryItemEverywhere, flushPendingDeletes, getPendingDeletes, isTombstoned, clearTombstone } from '../deleteLibraryItem.js'
import { reconcileTombstonesWithServer } from '../tombstones.js'
import { resolveItemDate } from '../driveSync.js'
import { mapSavedPipelineItem as mapSavedPipelineItemBase } from './mapSavedPipelineItem.js'
import {
  migrateLegacyLocalStorageToIdb,
  loadCachedLibraryFromDb,
  persistCachedLibraryToDb,
  pruneThumbnailsFromDb,
} from '../storageDb.js'
import { GlassIconButton, Segmented } from '../components/libraryUi.jsx'
import {
  normalizeClientTagList,
  filterItemsByFacetState,
} from '../components/library/librarySearchUtils.js'
import { INK, MUTED, BLUE, BLUE_SOFT, ALL_11_TYPES, GLASS_STYLE } from '../components/library/tokens.js'

// Global Modular Subviews
import LibraryListView from '../components/library/LibraryListView.jsx'
import LibraryGridView from '../components/library/LibraryGridView.jsx'
import LibraryCollectionsView from '../components/library/LibraryCollectionsView.jsx'
import CollectionDetailView from '../components/library/CollectionDetailView.jsx'
import LibrarySearchScreen from '../components/library/LibrarySearchScreen.jsx'
import LibrarySettingsScreen from '../components/library/LibrarySettingsScreen.jsx'

// Global Sheets & Modals
import CreateItemSheet from '../components/library/CreateItemSheet.jsx'
import ShareExtensionSheet from '../components/library/ShareExtensionSheet.jsx'
import FilterSortSheet from '../components/library/FilterSortSheet.jsx'
import ItemActionSheet from '../components/library/ItemActionSheet.jsx'
import ConfirmDeleteModal from '../components/library/ConfirmDeleteModal.jsx'
import TagManagerSheet from '../components/library/TagManagerSheet.jsx'
import MultiSelectBar from '../components/library/MultiSelectBar.jsx'
import SavingToast from '../components/library/SavingToast.jsx'
import SavingBanners from '../components/library/SavingBanners.jsx'
import GeminiHealthBanner from '../components/library/GeminiHealthBanner.jsx'
import RecipeReminderSheet from '../components/library/RecipeReminderSheet.jsx'
import { AddToCollectionSheet } from '../components/libraryUi.jsx'

import './libraryList.css'

export function getResolvedBase() {
  const origin = api.getApiOrigin?.()
  if (origin) {
    return origin.replace(/\/+$/, '')
  }
  const tm = getTransportManager?.()
  const tmHost = tm?.getState?.()?.hostUrl
  if (tmHost) {
    return tmHost.replace(/\/+$/, '')
  }
  try {
    const rawBundle = safeStorage.getItem('amethyst.v2.bundle')
    if (rawBundle) {
      const b = JSON.parse(rawBundle)
      const hostList = Array.isArray(b?.hosts) ? b.hosts : (b?.host ? [b.host] : [])
      const validHost = hostList[0]
      const port = b?.api_port || 8000
      if (validHost) {
        return validHost.startsWith('http') ? validHost : `http://${validHost}:${port}`
      }
    }
  } catch {}
  const id = storedIdentity()
  if (id?.hostUrl) {
    return id.hostUrl.replace(/\/+$/, '')
  }
  try {
    const pcHost = safeStorage.getItem('amethyst.pc_host')
    if (pcHost) {
      return pcHost.replace(/\/+$/, '')
    }
  } catch {}
  const base = api.getBase?.()?.replace?.(/\/api$/, '') || ''
  if (base) return base.replace(/\/+$/, '')
  return ''
}

export function mapSavedPipelineItem(p) {
  return mapSavedPipelineItemBase(p, {
    resolveThumbnail: resolveWebOrFallbackThumbnail,
    resolveDate: resolveItemDate,
  })
}

const INFLIGHT_SERVER_PUSH_KEYS = new Set()

async function pushUnsyncedSavedItemsToServer(toPush, apiClient) {
  if (!Array.isArray(toPush) || !toPush.length || !apiClient?.createLibraryItem) return false
  let pushedAny = false
  for (const item of toPush) {
    const normTitle = String(item.title || '').trim().toLowerCase()
    const notePushKey = !item.url && normTitle ? `note:${String(item.kind || 'note').toLowerCase()}:${normTitle}` : ''
    const key = String(item.url || notePushKey || item.id || '')
    if (!key || INFLIGHT_SERVER_PUSH_KEYS.has(key)) continue
    INFLIGHT_SERVER_PUSH_KEYS.add(key)
    try {
      const payload = {
        url: item.url || undefined,
        title: item.title || undefined,
        kind: item.kind || 'article',
        notes: item.notes || undefined,
        text: item.url ? undefined : (item.text || item.summary || item.notes || item.title),
        tags: Array.isArray(item.tags) ? item.tags : undefined,
      }
      const created = await apiClient.createLibraryItem(payload)
      if (created && created.id) {
        pushedAny = true
        const currentSaved = await refreshSavedItemsFromDb().catch(() => loadSavedItems())
        const nextList = currentSaved.map((entry) =>
          String(entry.id) === String(item.id)
            ? { ...entry, backend_id: created.id, local_only: false, is_offline: false, synced_to_backend: true }
            : entry
        )
        await persistSavedItems(nextList)
        apiClient.enrichLibraryItem?.(created.id).catch(() => {})
      }
    } catch {
      // Keep local item untouched for next sync opportunity
    } finally {
      INFLIGHT_SERVER_PUSH_KEYS.delete(key)
    }
  }
  return pushedAny
}

const MobileLibrary = memo(function MobileLibrary({ onSelectItem, onOpenAsk, onOpenCapture, onOverlayChange, onUnpair, onOpenPairing }) {
  // Navigation & View Mode State
  const [mainTab, setMainTab] = useState('library') // 'library' | 'collections'
  const [mainTabDirection, setMainTabDirection] = useState(1)
  const [viewMode, setViewMode] = useState(() => safeStorage.getItem('amethyst.default_view') || 'list') // 'list' | 'grid'
  const prefersReduced = useReducedMotion()
  const subTabVariants = useMemo(() => getSubTabVariants(Boolean(prefersReduced)), [prefersReduced])
  const crossfadeVariants = useMemo(() => getCrossfadeScaleVariants(Boolean(prefersReduced)), [prefersReduced])

  const switchMainTab = useCallback((targetTab) => {
    if (targetTab === mainTab) return
    setMainTabDirection(targetTab === 'collections' ? 1 : -1)
    setMainTab(targetTab)
  }, [mainTab])
  const [activeFilter, setActiveFilter] = useState('all')
  const [sortOrder, setSortOrder] = useState('new')
  const [statusFilter, setStatusFilter] = useState('all')
  const [selectedTags, setSelectedTags] = useState([])

  // Subview overlays
  const [searchOpen, setSearchOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [activeCollection, setActiveCollection] = useState(null)

  // Sheets & Modals
  const [createOpen, setCreateOpen] = useState(false)
  const [typeMenuOpen, setTypeMenuOpen] = useState(false)
  const [shareSheetData, setShareSheetData] = useState(null)
  const [filterOpen, setFilterOpen] = useState(false)
  const [tagManagerOpen, setTagManagerOpen] = useState(false)
  const [actionItem, setActionItem] = useState(null)
  const [collectionSheetItem, setCollectionSheetItem] = useState(null)
  const [deleteModal, setDeleteModal] = useState({ open: false, item: null, count: 1 })

  // Multi-Select
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState(() => new Set())

  // Format pipeline items (saved offline/on-device) to Library schema
  const formatPipelineItem = useCallback((p) => {
    if (!p || isTombstoned(p.id, p.canonicalUrl || p.url)) return null
    return mapSavedPipelineItem(p)
  }, [])

  // Data & Toast
  const [items, setItems] = useState(() => {
    let baseList = []
    try {
      const cached = safeStorage.getItem('amethyst.cached_library')
      if (cached) {
        const parsed = JSON.parse(cached)
        if (Array.isArray(parsed) && parsed.length > 0) baseList = parsed
      }
    } catch {}
    try {
      const saved = loadSavedItems()
      if (Array.isArray(saved) && saved.length > 0) {
        const mapped = saved.map(mapSavedPipelineItem)
        baseList = mergeOptimisticItems(mapped, baseList)
      }
    } catch {}
    return baseList.filter((it) => !isTombstoned(it.id, it.url))
  })
  const [resumeItems, setResumeItems] = useState([])
  const [reminderItem, setReminderItem] = useState(null)

  // Report overlay state to Companion navigation bar
  const hasOverlay = Boolean(
    createOpen ||
      searchOpen ||
      settingsOpen ||
      activeCollection ||
      shareSheetData ||
      actionItem ||
      collectionSheetItem ||
      filterOpen ||
      tagManagerOpen ||
      reminderItem ||
      deleteModal.open ||
      selectMode
  )
  useEffect(() => {
    onOverlayChange?.(hasOverlay)
  }, [hasOverlay, onOverlayChange])
  const [collections, setCollections] = useState(() => {
    const store = getStoredCollections()
    if (Array.isArray(store)) return store
    if (Array.isArray(store?.lists)) return store.lists
    return []
  })
  const [loading, setLoading] = useState(true)
  const [syncingCount, setSyncingCount] = useState(0)
  const [manualSyncing, setManualSyncing] = useState(false)
  const [syncNotice, setSyncNotice] = useState(null)
  const [lastSynced, setLastSynced] = useState(() => formatLastSyncedTime(getLastSyncedTime()))
  const [toast, setToast] = useState({ visible: false, status: 'success', message: '', actionLabel: null, onAction: null })
  const scrollContainerRef = useRef(null)

  // Restore scroll position on mount
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem('amethyst.library_scroll_top')
      if (saved && scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = Number(saved)
      }
    } catch {}
  }, [])

  const scrollSaveTimerRef = useRef(null)
  const handleScroll = useCallback((e) => {
    const top = e.currentTarget.scrollTop
    if (scrollSaveTimerRef.current) clearTimeout(scrollSaveTimerRef.current)
    scrollSaveTimerRef.current = setTimeout(() => {
      try {
        sessionStorage.setItem('amethyst.library_scroll_top', String(top))
      } catch {}
    }, 180)
  }, [])

  const showToast = useCallback((message, status = 'success', actionLabel = null, onAction = null) => {
    setToast({ visible: true, status, message, actionLabel, onAction })
    setTimeout(() => {
      setToast((prev) => ({ ...prev, visible: false }))
    }, 3200)
  }, [])

  const serverSyncedRef = useRef(false)

  // 1. Initial Load & Background Refresh from API
  const loadData = useCallback(async () => {
    try {
      const [libRes, resumeRes, listsRes] = await Promise.allSettled([
        api.library({ limit: 2000 }),
        api.libraryResume(),
        api.getLibraryLists(),
      ])

      if (libRes.status === 'fulfilled' && Array.isArray(libRes.value?.items)) {
        serverSyncedRef.current = true
        setSyncNotice(null)
        reconcileTombstonesWithServer(libRes.value.items, getPendingDeletes())
        const fresh = libRes.value.items
          .filter((it) => !isTombstoned(it.id, it.url))
          .map((it) => {
            if (it.status === 'enriching' || it.is_enriching || isInFlightEnrich(it)) {
              markItemEnriching(it)
              return { ...it, status: 'enriching', is_enriching: true }
            }
            if (isItemActivelyEnriching(it)) {
              return { ...it, status: 'enriching', is_enriching: true }
            }
            clearItemEnriching(it)
            return { ...it, is_enriching: false }
          })
        if (fresh.some((it) => it.status === 'enriching' || it.is_enriching)) {
          setTimeout(() => {
            if (mountedRef.current) loadData()
          }, 3000)
        }
        const currentSaved = await refreshSavedItemsFromDb().catch(() => loadSavedItems())
        const { nextSaved, toPush, changed } = reconcileSavedItemsWithServer(currentSaved, fresh, isTombstoned)
        if (changed) {
          await persistSavedItems(nextSaved).catch(() => {})
        }
        setItems(
          reconcileHydratedLibraryItems(
            nextSaved.map(formatPipelineItem).filter(Boolean),
            fresh
          ).filter((it) => !isTombstoned(it.id, it.url))
        )
        persistCachedLibraryToDb(fresh).catch(() => {})
        const thumbKeepIds = [
          ...fresh
            .filter((it) => Boolean(it.has_thumbnail || it.thumbnail_path || (typeof it.thumbnail_url === 'string' && !isSmallFaviconUrl(it.thumbnail_url))))
            .map((it) => String(it.id)),
          ...nextSaved.filter((s) => Boolean(s?.local_thumbnail || s?.thumbnail)).map((s) => String(s.id)),
        ]
        pruneThumbnailsFromDb(thumbKeepIds).catch(() => {})
        const syncedIso = new Date().toISOString()
        setLastSynced(formatLastSyncedTime(syncedIso))
        try {
          const curStore = getStoredCollections()
          saveCollectionsToStore({
            lists: Array.isArray(curStore?.lists) ? curStore.lists : [],
            items: Array.isArray(curStore?.items) ? curStore.items : [],
            lastSyncedAt: syncedIso,
          }).catch(() => {})
        } catch {}
        try {
          safeStorage.setItem('amethyst.cached_library', JSON.stringify(fresh.slice(0, 1000)))
        } catch {}
        if (toPush.length > 0) {
          pushUnsyncedSavedItemsToServer(toPush, api)
            .then((pushed) => {
              if (pushed && mountedRef.current) loadData()
            })
            .catch(() => {})
        }
      } else {
        // Off-LAN fallback: pull structured library-catalog.json via Drive / Composio store
        const synced = await syncCollections({ apiClient: api }).catch(() => null)
        const idbCached = await loadCachedLibraryFromDb().catch(() => [])
        const storeItems = synced?.store?.items || getStoredCollections()?.items || []
        const fallbackItems = storeItems.length > 0 ? storeItems : idbCached
        if (Array.isArray(fallbackItems) && fallbackItems.length > 0) {
          const fresh = fallbackItems.filter((it) => !isTombstoned(it.id, it.url))
          const currentSaved = await refreshSavedItemsFromDb().catch(() => loadSavedItems())
          const { nextSaved, changed } = reconcileSavedItemsWithServer(currentSaved, fresh, isTombstoned)
          if (changed) {
            await persistSavedItems(nextSaved).catch(() => {})
          }
          setItems(
            reconcileHydratedLibraryItems(
              nextSaved.map(formatPipelineItem).filter(Boolean),
              fresh
            ).filter((it) => !isTombstoned(it.id, it.url))
          )
          persistCachedLibraryToDb(fresh).catch(() => {})
          try {
            safeStorage.setItem('amethyst.cached_library', JSON.stringify(fresh.slice(0, 1000)))
          } catch {}
        }
        if (synced?.store?.lists?.length) {
          setCollections(synced.store.lists)
        }
        if ((!fallbackItems || fallbackItems.length === 0) && (!serverSyncedRef.current)) {
          const id = storedIdentity()
          const hasHost = Boolean(id?.token && (id?.hostUrl || safeStorage.getItem('amethyst.pc_host')))
          if (synced?.driveError && /reconnect|invalid|key/i.test(synced.driveError)) {
            setSyncNotice({
              title: 'Google Drive key needs updating',
              body: 'Pair with your running PC or update your Google Drive / Composio key in Library Settings to pull your library.',
              primaryLabel: 'Pair with PC',
            })
          } else if (!hasHost) {
            setSyncNotice({
              title: 'Not connected to PC',
              body: 'Start Amethyst on your PC and pair this phone (or connect Google Drive in Settings) to sync your saved items.',
              primaryLabel: 'Connect PC',
            })
          } else {
            setSyncNotice({
              title: 'PC unreachable right now',
              body: 'Your PC backend did not answer. Make sure Amethyst is running on your PC or enable Google Drive sync in Settings.',
              primaryLabel: 'Reconnect PC',
            })
          }
        } else {
          setSyncNotice(null)
        }
      }

      if (resumeRes.status === 'fulfilled') {
        const resumeList = Array.isArray(resumeRes.value)
          ? resumeRes.value
          : Array.isArray(resumeRes.value?.items)
          ? resumeRes.value.items
          : null
        if (resumeList) {
          setResumeItems(resumeList)
        }
      }

      if (listsRes.status === 'fulfilled' && Array.isArray(listsRes.value)) {
        setCollections(listsRes.value)
        saveCollectionsToStore({ lists: listsRes.value })
      }
    } catch (err) {
      console.warn('Library load notice:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  const handleManualSync = useCallback(async () => {
    if (manualSyncing) return
    setManualSyncing(true)
    try {
      let driveErr = null
      try {
        await api.librarySyncStart?.()
      } catch (err) {
        driveErr = err?.message || ''
      }
      const synced = await syncCollections({ isManual: true, fullPull: true, apiClient: api }).catch(() => null)
      await loadData()
      setLastSynced(formatLastSyncedTime(new Date().toISOString()))
      if (synced?.itemsCount > 0) {
        showToast(`Synced ${synced.itemsCount} items`)
      } else if (driveErr && /not connected|re-authentication|settings/i.test(driveErr)) {
        showToast('Connect Google Drive in Library Settings to sync', 'info', 'Settings', () => setSettingsOpen(true))
      } else {
        showToast('Library synced')
      }
    } catch (err) {
      showToast(err?.message || 'Sync failed', 'error')
    } finally {
      setManualSyncing(false)
    }
  }, [manualSyncing, loadData, showToast])

  useEffect(() => {
    loadData()
    const unsubServer = onServerState((st) => {
      if (st?.verified && !serverSyncedRef.current) {
        loadData()
      }
    })
    let prevTransportPath = getTransportManager?.()?.getState?.()?.path || ''
    const unsubTransport = getTransportManager?.()?.subscribe?.((st) => {
      const nextPath = st?.path || ''
      if ((nextPath === 'direct' || nextPath === 'relayed') && nextPath !== prevTransportPath) {
        loadData()
      }
      prevTransportPath = nextPath
    })
    const unsub = subscribeCollections((cols) => {
      if (Array.isArray(cols)) {
        setCollections(cols)
      } else if (Array.isArray(cols?.lists)) {
        setCollections(cols.lists)
      }
    })
    const unsubPipeline = subscribePipeline((saved) => {
      if (Array.isArray(saved)) {
        const mapped = saved.map(formatPipelineItem).filter(Boolean)
        setItems((prev) => mergeOptimisticItems(mapped, prev).filter((it) => !isTombstoned(it.id, it.url)))
      }
    })
    return () => {
      unsubServer?.()
      unsubTransport?.()
      unsub?.()
      unsubPipeline?.()
    }
  }, [loadData, formatPipelineItem])

  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

function sanitizeStaleProcessingItems(list) {
  if (!Array.isArray(list)) return { items: [], changed: false }
  const now = Date.now()
  const STALE_MS = 3 * 60 * 1000
  let changed = false
  const cleaned = list.map((it) => {
    if (!it || typeof it !== 'object') return it
    let itemChanged = false
    const copy = { ...it }
    const tsRaw = copy.updated_at || copy.savedAt || copy.created_at
    const ageMs = tsRaw ? (now - new Date(tsRaw).getTime()) : STALE_MS + 1
    const isStale = Number.isNaN(ageMs) || ageMs > STALE_MS
    const activelyEnriching = isItemActivelyEnriching(copy)
    if (activelyEnriching || ((copy.status === 'enriching' || copy.is_enriching) && !isStale)) {
      if (!copy.is_enriching || copy.status !== 'enriching') {
        copy.is_enriching = true
        copy.status = 'enriching'
        itemChanged = true
      }
    } else {
      if (copy.is_enriching) {
        copy.is_enriching = false
        itemChanged = true
      }
      if (copy.is_deleting) {
        copy.is_deleting = false
        itemChanged = true
      }
      if (copy.status === 'enriching' || (isStale && (copy.status === 'processing' || copy.status === 'received'))) {
        copy.status = (copy.summary || copy.caption || copy.title) ? 'ready' : 'ready_partial'
        itemChanged = true
      }
    }
    if (itemChanged) changed = true
    return copy
  })
  return { items: cleaned, changed }
}

  const hydrateFromLocalAndDb = useCallback(async () => {
    const readJsonArray = (key) => {
      try {
        const raw = safeStorage.getItem(key)
        if (!raw) return []
        const parsed = JSON.parse(raw)
        return Array.isArray(parsed) ? parsed : []
      } catch {
        return []
      }
    }

    const rawLocalSaved = readJsonArray('amethyst_saved_items')
    const [refreshedSaved, idbCached] = await Promise.all([
      refreshSavedItemsFromDb().catch(() => loadSavedItems()),
      loadCachedLibraryFromDb().catch(() => []),
    ])
    if (!mountedRef.current) return

    const byId = new Map()
    for (const arr of [rawLocalSaved, refreshedSaved]) {
      if (!Array.isArray(arr)) continue
      for (const entry of arr) {
        if (entry && entry.id != null) {
          const key = String(entry.id)
          if (byId.has(key)) {
            byId.set(key, pickFresherLibraryItem([byId.get(key), entry]))
          } else {
            byId.set(key, entry)
          }
        }
      }
    }
    const combinedSaved = Array.from(byId.values())
    const rawCached = idbCached.length > 0 ? [] : readJsonArray('amethyst.cached_library')

    if (combinedSaved.length === 0 && idbCached.length === 0 && rawCached.length === 0) {
      return
    }

    const mappedSaved = sanitizeStaleProcessingItems(combinedSaved.map(formatPipelineItem).filter(Boolean)).items
    const fallbackCached = sanitizeStaleProcessingItems(idbCached.length > 0 ? idbCached : rawCached).items

    setItems((prev) => {
      if (serverSyncedRef.current && prev.length > 0) return prev
      const base = fallbackCached.length > 0 ? fallbackCached : prev
      const reconciled = reconcileHydratedLibraryItems(mappedSaved, base)
      return reconciled.filter((it) => !isTombstoned(it.id, it.url))
    })
  }, [formatPipelineItem])

  // One-time IndexedDB migration & boot hydration
  useEffect(() => {
    let cancelled = false
    migrateLegacyLocalStorageToIdb().then(async () => {
      if (cancelled) return
      await Promise.all([initCapturePipeline(), preloadThumbnails()])
      if (cancelled) return
      await hydrateFromLocalAndDb()
    }).catch(() => {})
    return () => { cancelled = true }
  }, [hydrateFromLocalAndDb])

  // Re-hydrate from IndexedDB / localStorage on app resume or background-save refresh
  useEffect(() => {
    const handleRefresh = () => {
      hydrateFromLocalAndDb().catch(() => {})
    }
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleRefresh()
      }
    }

    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener('amethyst:library:refresh', handleRefresh)

    let disposed = false
    let appStateHandle = null
    try {
      const maybePromise = App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          handleRefresh()
        }
      })
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then((handle) => {
          if (disposed) {
            try { handle?.remove?.() } catch {}
          } else {
            appStateHandle = handle
          }
        }).catch(() => {})
      } else {
        appStateHandle = maybePromise
      }
    } catch {}

    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener('amethyst:library:refresh', handleRefresh)
      try {
        appStateHandle?.remove?.()
      } catch {}
    }
  }, [hydrateFromLocalAndDb])

  // Sanitize transient flags on mount & trigger pending deletes flush
  useEffect(() => {
    try {
      const saved = loadSavedItems()
      const { items: cleaned, changed } = sanitizeStaleProcessingItems(saved)
      if (changed) {
        persistSavedItems(cleaned)
      }
    } catch {}

    flushPendingDeletes().catch(() => {})
  }, [])

  // Periodic last-synced display refresh
  useEffect(() => {
    const timer = setInterval(() => {
      setLastSynced(formatLastSyncedTime(getLastSyncedTime()))
    }, 15000)
    return () => clearInterval(timer)
  }, [])

  // Central item update handler (syncs state and caches)
  const handleItemUpdated = useCallback((idOrItem, maybePatch) => {
    const updated = (maybePatch !== undefined && typeof idOrItem === 'number')
      ? { id: idOrItem, ...maybePatch }
      : (idOrItem?.detail || idOrItem)
    if (!updated || (updated.id == null && updated.backend_id == null && !updated.url)) return
    setItems((prev) => {
      const next = prev.map((item) => {
        const matches =
          (updated.id != null && (String(item.id) === String(updated.id) || String(item.backend_id) === String(updated.id))) ||
          (updated.backend_id != null && (String(item.id) === String(updated.backend_id) || String(item.backend_id) === String(updated.backend_id))) ||
          (updated.url && item.url && item.url === updated.url)
        return matches ? { ...item, ...updated, id: item.id, backend_id: updated.backend_id || item.backend_id } : item
      })
      queueMicrotask(() => {
        persistCachedLibraryToDb(next).catch(() => {})
        try {
          safeStorage.setItem('amethyst.cached_library', JSON.stringify(next.slice(0, 100)))
        } catch {}
      })
      return next
    })
  }, [])

  // Listen for global create, share, or item update events
  useEffect(() => {
    const handleOpenCreate = () => setCreateOpen(true)
    const handleShareReceived = (e) => {
      if (e.detail) setShareSheetData(e.detail)
    }
    const handleItemDeleted = (e) => {
      const deletedId = e.detail?.id != null ? String(e.detail.id) : null
      const deletedUrl = e.detail?.url || ''
      if (!deletedId && !deletedUrl) return
      setItems((prev) =>
        prev.filter((item) => {
          if (deletedId && String(item.id) === deletedId) return false
          if (deletedUrl && (item.url === deletedUrl || item.canonicalUrl === deletedUrl)) return false
          return true
        })
      )
    }
    const handleResetFilters = () => {
      setActiveFilter('all')
      setStatusFilter('all')
      setSelectedTag(null)
      try {
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = 0
        }
      } catch {}
    }
    const handleSwitchTab = (e) => {
      const target = typeof e.detail === 'string' ? e.detail : e.detail?.tab
      if (target === 'library') {
        handleResetFilters()
      }
    }
    window.addEventListener('amethyst:library:create', handleOpenCreate)
    window.addEventListener('amethyst:library:share', handleShareReceived)
    window.addEventListener('amethyst:library:item-updated', handleItemUpdated)
    window.addEventListener('amethyst:library:item-deleted', handleItemDeleted)
    window.addEventListener('amethyst:library:reset_filters', handleResetFilters)
    window.addEventListener('amethyst:switch_tab', handleSwitchTab)
    return () => {
      window.removeEventListener('amethyst:library:create', handleOpenCreate)
      window.removeEventListener('amethyst:library:share', handleShareReceived)
      window.removeEventListener('amethyst:library:item-updated', handleItemUpdated)
      window.removeEventListener('amethyst:library:item-deleted', handleItemDeleted)
      window.removeEventListener('amethyst:library:reset_filters', handleResetFilters)
      window.removeEventListener('amethyst:switch_tab', handleSwitchTab)
    }
  }, [])

  // Collect all unique normalized tags for filter sheet
  const allTags = useMemo(() => {
    const set = new Set()
    for (const it of items) {
      for (const t of normalizeClientTagList(it.tags)) set.add(t)
    }
    return Array.from(set).sort()
  }, [items])

  // Processed Items (filtered & sorted) - exclude in-flight/failed saves handled by SavingBanners
  const processedItems = useMemo(() => {
    let list = items.filter(
      (it) => it.status !== 'received' && it.status !== 'processing' && it.status !== 'failed'
    )

    // Type filter
    if (activeFilter !== 'all') {
      const targetFilter = String(activeFilter).toLowerCase().replace(/s$/, '')
      list = list.filter((it) => {
        const kind = String(it.kind || it.mediaType || it.category || '').toLowerCase()
        if (kind === targetFilter || kind === activeFilter) return true
        const tagsStr = (Array.isArray(it.tags) ? it.tags.join(' ') : String(it.tags || '')).toLowerCase()
        if ((targetFilter === 'movie' || targetFilter === 'film') &&
            (/\b(film|movie|movies)\b/.test(tagsStr) || kind === 'movie' || kind === 'film' || kind === 'show' || kind === 'series')) {
          return true
        }
        if (targetFilter === 'recipe' && (tagsStr.includes('recipe') || tagsStr.includes('cooking') || tagsStr.includes('food') || kind === 'recipe')) {
          return true
        }
        if (targetFilter === 'video' && (tagsStr.includes('video') || tagsStr.includes('reel') || tagsStr.includes('youtube') || kind === 'video')) {
          return true
        }
        return false
      })
    }

    // Multi-tag exact normalized AND filter
    if (selectedTags.length > 0) {
      list = filterItemsByFacetState(list, { tags: selectedTags })
    }

    // Status filter
    if (statusFilter !== 'all') {
      if (statusFilter === 'favorites') {
        list = list.filter((it) => it.is_favorite || it.favorite)
      } else if (statusFilter === 'unopened') {
        list = list.filter((it) => it.progress === 'unstarted' || it.progress === 'unread' || it.progress === 'unopened' || !it.progress)
      } else if (statusFilter === 'wishlist' || statusFilter === 'want_to_go') {
        list = list.filter((it) =>
          it.progress === 'wishlist' ||
          it.progress === 'watchlist' ||
          it.progress === 'want_to_go' ||
          it.progress === 'unstarted' ||
          !it.progress
        )
      } else if (statusFilter === 'planned' || statusFilter === 'in_progress') {
        const resumeIds = new Set((resumeItems || []).map((r) => String(r.id)))
        list = list.filter((it) =>
          it.progress === 'in_progress' ||
          it.progress === 'planned' ||
          it.progress === 'reading' ||
          it.progress === 'watching' ||
          it.progress === 'playing' ||
          it.progress === 'cooking' ||
          resumeIds.has(String(it.id))
        )
      } else if (statusFilter === 'visited' || statusFilter === 'completed') {
        list = list.filter((it) => it.progress === 'completed' || it.progress === 'visited' || it.progress === 'finished' || it.progress === 'watched')
      } else {
        list = list.filter((it) => it.progress === statusFilter)
      }
    }

    // Sort order using canonical date key (consumed_on -> saved_at -> created_at) matching section headers
    const getSortMs = (it) => {
      const key = String(it?.consumed_on || it?.saved_at || it?.created_at || '').slice(0, 10)
      const tsStr = it?.saved_at || it?.created_at || it?.consumed_on || ''
      const ts = new Date(tsStr).getTime()
      if (/^\d{4}-\d{2}-\d{2}$/.test(key)) {
        const [y, m, d] = key.split('-').map(Number)
        const base = new Date(y, m - 1, d).getTime()
        if (!Number.isNaN(ts)) {
          const tsDay = new Date(ts)
          const sameDay = tsDay.getFullYear() === y && (tsDay.getMonth() + 1) === m && tsDay.getDate() === d
          if (sameDay) return ts
        }
        return base + 43200000
      }
      return Number.isNaN(ts) ? 0 : ts
    }
    if (sortOrder === 'old') {
      list.sort((a, b) => getSortMs(a) - getSortMs(b) || (Number(a.id) || 0) - (Number(b.id) || 0))
    } else if (sortOrder === 'alpha') {
      list.sort((a, b) => (a.title || '').localeCompare(b.title || ''))
    } else {
      list.sort((a, b) => getSortMs(b) - getSortMs(a) || (Number(b.id) || 0) - (Number(a.id) || 0))
    }

    return list
  }, [items, resumeItems, activeFilter, selectedTags, statusFilter, sortOrder])

  // Jump items (in-progress items)
  const jumpItems = useMemo(() => {
    if (resumeItems.length > 0) return resumeItems.slice(0, 6)
    return items.filter((it) =>
      it.progress === 'in_progress' ||
      it.progress === 'watching' ||
      it.progress === 'reading' ||
      it.progress === 'playing' ||
      it.progress === 'cooking'
    ).slice(0, 6)
  }, [resumeItems, items])

  // Multi-Select Handlers
  const handleToggleSelect = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const handleSelectAll = useCallback(() => {
    if (selectedIds.size === processedItems.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(processedItems.map((it) => it.id)))
    }
  }, [selectedIds, processedItems])

  // CRUD Actions
  const handleSaveItem = async (payload) => {
    const tempId = payload.id || `optimistic-${Date.now()}`
    let initialThumb = payload.thumbnail_url || payload.thumbnail || null
    if (!initialThumb && payload.url) {
      initialThumb = resolveWebOrFallbackThumbnail(payload)
    }

    const optItem = {
      ...payload,
      id: tempId,
      thumbnail_url: initialThumb,
      created_at: payload.created_at || new Date().toISOString(),
      status: 'ready',
      is_optimistic: true,
    }
    setItems((prev) => {
      const next = [optItem, ...prev.filter((it) => it.id !== tempId)]
      queueMicrotask(() => {
        try {
          safeStorage.setItem('amethyst.cached_library', JSON.stringify(next.slice(0, 200)))
        } catch {}
      })
      return next
    })
    showToast('Saved to Library', 'success', 'Undo', async () => {
      setItems((prev) => prev.filter((it) => it.id !== tempId && (!optItem.id || it.id !== optItem.id)))
      try {
        await deleteLibraryItemEverywhere(optItem)
      } catch (err) {
        console.warn('Undo item deletion failed:', err)
      }
      showToast('Save undone', 'success')
    })

    // 1. Try background sync to PC server if connected
    try {
      const serverPayload = {
        url: optItem.url || undefined,
        title: optItem.title,
        kind: optItem.kind,
        notes: optItem.notes || undefined,
        text: optItem.url ? undefined : (optItem.text || optItem.notes || optItem.title),
        collection: optItem.collection,
        tags: optItem.tags,
      }
      const saved = await api.createLibraryItem(serverPayload)
      if (saved && saved.id) {
        setItems((prev) => {
          const updated = prev.map((it) => (it.id === tempId ? { ...saved, ...it, id: saved.id, is_optimistic: false } : it))
          try {
            safeStorage.setItem('amethyst.cached_library', JSON.stringify(updated.slice(0, 200)))
          } catch {}
          return updated
        })
        api.enrichLibraryItem?.(saved.id).catch(() => {})
        return
      }
    } catch (err) {
      console.warn('Backend item sync deferred (offline/unreachable):', err.message || err)
    }

    // 2. Offline / Standalone mobile pipeline
    if (optItem.url) {
      try {
        enqueueSave(optItem.url).catch((e) => console.warn('[MobilePipeline] enqueueSave notice:', e))
      } catch {}

      const hasKey = Boolean(
        safeStorage.getItem('amethyst.gemini_api_key') ||
        safeStorage.getItem('GEMINI_API_KEY')
      )
      if (!hasKey) {
        showToast('Enrichment requires Google Gemini (gemini-3.5-flash)', 'info', 'Configure', () => setSettingsOpen(true))
      }
    }
  }

  const handleToggleFavorite = async (item) => {
    const nextFav = !(item.is_favorite || item.favorite)
    setItems((prev) => {
      const next = prev.map((it) => (it.id === item.id ? { ...it, is_favorite: nextFav, favorite: nextFav } : it))
      persistCachedLibraryToDb(next).catch(() => {})
      try {
        safeStorage.setItem('amethyst.cached_library', JSON.stringify(next.slice(0, 100)))
      } catch {}
      return next
    })
    showToast(nextFav ? 'Added to favorites' : 'Removed from favorites')
    try {
      await api.updateLibraryItem(item.id, { is_favorite: nextFav, favorite: nextFav })
      try {
        updateSavedItemInDb(item.id, { is_favorite: nextFav, favorite: nextFav })
      } catch {}
    } catch {
      showToast('Could not update favorite', 'error')
    }
  }

  const handleDeleteConfirmed = async () => {
    const itemToDelete = deleteModal.item
    setDeleteModal({ open: false, item: null, count: 1 })

    if (itemToDelete) {
      // 1. Mark is_deleting in UI so list/grid row shows animated Deleting state
      setItems((prev) =>
        prev.map((it) => (it.id === itemToDelete.id ? { ...it, is_deleting: true } : it))
      )
      await new Promise((r) => setTimeout(r, 450))

      // 2. Remove from active list
      setItems((prev) => prev.filter((it) => it.id !== itemToDelete.id))
      showToast('Item deleted', 'success', 'Undo', async () => {
        try {
          clearTombstone(itemToDelete.id, itemToDelete.url)
          await api.restoreLibraryItem(itemToDelete.id)
          setItems((prev) => [{ ...itemToDelete, is_deleting: false }, ...prev])
          showToast('Item restored')
        } catch {
          showToast('Could not restore item', 'error')
        }
      })
      try {
        await deleteLibraryItemEverywhere(itemToDelete)
      } catch (err) {
        console.warn('Delete failed:', err)
        showToast('Could not delete item', 'error')
      }
    } else if (selectMode && selectedIds.size > 0) {
      // Bulk delete: mark all selected as is_deleting
      const ids = Array.from(selectedIds)
      const removedItems = items.filter((it) => selectedIds.has(it.id))
      setItems((prev) =>
        prev.map((it) => (selectedIds.has(it.id) ? { ...it, is_deleting: true } : it))
      )
      await new Promise((r) => setTimeout(r, 450))

      setItems((prev) => prev.filter((it) => !selectedIds.has(it.id)))
      setSelectedIds(new Set())
      setSelectMode(false)

      showToast(`Deleted ${ids.length} items`, 'success', 'Undo', async () => {
        try {
          for (const it of removedItems) {
            clearTombstone(it.id, it.url)
          }
          await api.libraryBulkRestore(ids)
          setItems((prev) => [...removedItems.map((it) => ({ ...it, is_deleting: false })), ...prev])
          showToast('Items restored')
        } catch {
          showToast('Could not restore items', 'error')
        }
      })
      try {
        await Promise.all(removedItems.map((it) => deleteLibraryItemEverywhere(it)))
      } catch (err) {
        console.warn('Bulk delete failed:', err)
        showToast('Could not delete items', 'error')
      }
    }
  }

  const handleToggleView = () => {
    const next = viewMode === 'list' ? 'grid' : 'list'
    setViewMode(next)
    safeStorage.setItem('amethyst.default_view', next)
  }

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleScroll}
      className="lb"
      style={{
        flex: 1,
        height: '100%',
        overflowY: 'auto',
        overflowX: 'hidden',
        scrollbarWidth: 'none',
        msOverflowStyle: 'none',
        WebkitOverflowScrolling: 'touch',
        position: 'relative',
        background: 'linear-gradient(180deg, #1766CF 0, #3B86E4 132px, #F2F2F7 132px)',
        color: INK,
        paddingBottom: 'calc(124px + env(safe-area-inset-bottom, 0px))',
        boxSizing: 'border-box',
      }}
    >
      {/* Sky Top Header matching existing app design, curving cleanly into classic Library sheet */}
      <header
        style={{
          position: 'relative',
          padding: 'max(46px, calc(env(safe-area-inset-top, 16px) + 12px)) 16px 18px',
          zIndex: 10,
          color: '#FFFFFF',
        }}
      >
        {/* Title row */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ margin: 0, fontSize: 30, lineHeight: '34px', fontWeight: 700, letterSpacing: '-0.03em', color: '#FFFFFF' }}>
              Library
            </h1>
            {syncingCount > 0 || manualSyncing ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 12.5, color: 'rgba(255,255,255,0.92)', fontWeight: 600 }}>
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  style={{ animation: 'spin 1.2s linear infinite' }}
                >
                  <path d="M20 12a8 8 0 11-2.6-5.9M20 4v5h-5" />
                </svg>
                {syncingCount > 0 ? `Syncing ${syncingCount} save${syncingCount > 1 ? 's' : ''}` : 'Syncing library…'}
              </div>
            ) : (
              <button
                type="button"
                onClick={handleManualSync}
                aria-label="Sync library now"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  marginTop: 4,
                  padding: '2px 0',
                  border: 0,
                  background: 'transparent',
                  fontSize: 12.5,
                  color: 'rgba(255,255,255,0.92)',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M20 12a8 8 0 11-2.6-5.9M20 4v5h-5" />
                </svg>
                Synced {lastSynced}
              </button>
            )}
          </div>

          {/* Top-Right Circular Sky Glass Buttons */}
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button
              type="button"
              className="m2-icon-btn"
              aria-label="Search"
              onClick={() => setSearchOpen(true)}
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-4-4" />
              </svg>
            </button>

            <button
              type="button"
              className="m2-icon-btn"
              aria-label="Sort and filter"
              onClick={() => setFilterOpen(true)}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
              </svg>
            </button>

            <button
              type="button"
              className="m2-icon-btn"
              aria-label="Settings"
              onClick={() => setSettingsOpen(true)}
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
          </div>
        </div>
      </header>

      {/* Rounded Sheet Surface containing all Classic Cards, Collections, Thumbnails & Posts */}
      <div
        style={{
          background: '#F2F2F7',
          borderRadius: '24px 24px 0 0',
          padding: '14px 16px 0',
          minHeight: 'calc(100% - 110px)',
          position: 'relative',
          zIndex: 11,
        }}
      >
        {/* Segmented Control: Saved vs Collections with Apple Hardware-Accelerated Sliding Pill */}
        <div
          role="tablist"
          aria-label="Library main view"
          style={{
            marginTop: 0,
            display: 'flex',
            padding: 3,
            borderRadius: 20,
            background: 'rgba(118,118,128,.12)',
            position: 'relative',
            height: 50,
            boxSizing: 'border-box',
          }}
        >
          {/* Hardware-accelerated sliding indicator pill */}
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: 3,
              bottom: 3,
              left: 3,
              width: 'calc(50% - 3px)',
              borderRadius: 17,
              background: '#FFFFFF',
              boxShadow: '0 2px 8px rgba(0,0,0,.12), inset 0 0 0 1px rgba(255,255,255,.9)',
              transform: `translate3d(${mainTab === 'collections' ? '100%' : '0%'}, 0, 0)`,
              transition: 'transform 0.28s cubic-bezier(0.2, 0, 0, 1)',
              zIndex: 1,
            }}
          />

          <button
            type="button"
            role="tab"
            aria-selected={mainTab === 'library'}
            onClick={() => switchMainTab('library')}
            style={{
              position: 'relative',
              flex: 1,
              height: 44,
              borderRadius: 17,
              border: 0,
              background: 'transparent',
              fontSize: 16,
              fontWeight: mainTab === 'library' ? 700 : 500,
              color: mainTab === 'library' ? INK : '#48484A',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              cursor: 'pointer',
              zIndex: 2,
              transition: 'color 0.2s ease',
            }}
          >
            <span>Saved</span>
            <span
              style={{
                fontSize: 13,
                fontWeight: 700,
                padding: '2px 9px',
                borderRadius: 10,
                background: mainTab === 'library' ? '#E5E5EA' : 'rgba(118,118,128,.16)',
                color: '#3A3A3C',
                transition: 'background 0.25s ease',
              }}
            >
              {items.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={mainTab === 'collections'}
            onClick={() => switchMainTab('collections')}
            style={{
              position: 'relative',
              flex: 1,
              height: 44,
              borderRadius: 17,
              border: 0,
              background: 'transparent',
              fontSize: 16,
              fontWeight: mainTab === 'collections' ? 700 : 500,
              color: mainTab === 'collections' ? INK : '#48484A',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              cursor: 'pointer',
              zIndex: 2,
              transition: 'color 0.2s ease',
            }}
          >
            <span>Collections</span>
            <span
              style={{
                fontSize: 13,
                fontWeight: 700,
                padding: '2px 9px',
                borderRadius: 10,
                background: mainTab === 'collections' ? '#E5E5EA' : 'rgba(118,118,128,.16)',
                color: '#3A3A3C',
                transition: 'background 0.25s ease',
              }}
            >
              {collections.length}
            </span>
          </button>
        </div>

        {/* Calm Control Row: Type Filter Pill + View Switcher */}
        {mainTab === 'library' && (
          <div style={{ marginTop: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, position: 'relative' }}>
            <button
              type="button"
              onClick={() => setTypeMenuOpen((prev) => !prev)}
              style={{
                height: 48,
                padding: '0 18px',
                borderRadius: 24,
                border: '1px solid #D8D8DE',
                background: '#fff',
                color: INK,
                fontSize: 16,
                fontWeight: 600,
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                cursor: 'pointer',
              }}
            >
              {activeFilter === 'all'
                ? 'All types'
                : (ALL_11_TYPES.find((t) => t.id === activeFilter)?.label || 'All types')}
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                style={{
                  transform: typeMenuOpen ? 'rotate(180deg)' : 'none',
                  transition: 'transform 0.2s ease',
                }}
              >
                <path d="M7 10l5 5 5-5" />
              </svg>
            </button>

            {/* View Switcher with Apple Sliding Indicator */}
            <div
              style={{
                position: 'relative',
                display: 'flex',
                gap: 4,
                background: 'rgba(118,118,128,.12)',
                padding: 3,
                borderRadius: 24,
                height: 48,
                alignItems: 'center',
                boxSizing: 'border-box',
              }}
            >
              {/* Hardware-accelerated sliding indicator pill */}
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  top: 3,
                  bottom: 3,
                  left: 3,
                  width: 42,
                  borderRadius: 21,
                  background: '#FFFFFF',
                  boxShadow: '0 2px 6px rgba(0,0,0,.12), inset 0 0 0 0.5px rgba(0,0,0,0.04)',
                  transform: `translate3d(${viewMode === 'grid' ? '46px' : '0px'}, 0, 0)`,
                  transition: 'transform 0.25s cubic-bezier(0.2, 0, 0, 1)',
                  zIndex: 1,
                }}
              />
              <button
                type="button"
                aria-label="List view"
                onClick={() => {
                  setViewMode('list')
                  safeStorage.setItem('amethyst.default_view', 'list')
                }}
                style={{
                  position: 'relative',
                  width: 42,
                  height: 42,
                  borderRadius: 21,
                  border: 0,
                  background: 'transparent',
                  color: viewMode === 'list' ? '#0A55C4' : '#636366',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  zIndex: 2,
                  transition: 'color 0.2s ease',
                }}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
              <button
                type="button"
                aria-label="Grid view"
                onClick={() => {
                  setViewMode('grid')
                  safeStorage.setItem('amethyst.default_view', 'grid')
                }}
                style={{
                  position: 'relative',
                  width: 42,
                  height: 42,
                  borderRadius: 21,
                  border: 0,
                  background: 'transparent',
                  color: viewMode === 'grid' ? '#0A55C4' : '#636366',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  zIndex: 2,
                  transition: 'color 0.2s ease',
                }}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
                  <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
                  <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
                  <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
                </svg>
              </button>
            </div>

            {/* Floating Type Filter Dropdown Menu */}
            <AnimatePresence>
              {typeMenuOpen && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.9, y: -6 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.92, y: -6 }}
                  transition={{ type: 'spring', stiffness: 450, damping: 30 }}
                  style={{
                    position: 'absolute',
                    top: 54,
                    left: 0,
                    zIndex: 50,
                    minWidth: 180,
                    background: '#FFFFFF',
                    borderRadius: 18,
                    padding: '6px',
                    boxShadow: '0 12px 36px rgba(0,0,0,.16), 0 0 0 1px rgba(0,0,0,.08)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    transformOrigin: 'top left',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveFilter('all')
                      setTypeMenuOpen(false)
                    }}
                    style={{
                      height: 38,
                      padding: '0 14px',
                      borderRadius: 12,
                      border: 0,
                      background: activeFilter === 'all' ? '#E4EDFC' : 'transparent',
                      color: activeFilter === 'all' ? '#0A55C4' : INK,
                      fontSize: 14,
                      fontWeight: activeFilter === 'all' ? 700 : 500,
                      textAlign: 'left',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                    }}
                  >
                    All types
                  </button>
                  {ALL_11_TYPES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setActiveFilter(t.id)
                        setTypeMenuOpen(false)
                      }}
                      style={{
                        height: 38,
                        padding: '0 14px',
                        borderRadius: 12,
                        border: 0,
                        background: activeFilter === t.id ? '#E4EDFC' : 'transparent',
                        color: activeFilter === t.id ? '#0A55C4' : INK,
                        fontSize: 14,
                        fontWeight: activeFilter === t.id ? 700 : 500,
                        textAlign: 'left',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                      }}
                    >
                      {t.label}
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

      {/* Main Content Area */}
      <main style={{ padding: '12px 0 0', position: 'relative' }}>
        {/* Active Filter indicator pill */}
        {mainTab === 'library' && statusFilter !== 'all' && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 14px', background: '#E4EDFC', borderRadius: 14, marginBottom: 10 }}>
            <span style={{ fontSize: 13, fontWeight: 650, color: '#0A55C4' }}>
              Filtered by: {statusFilter === 'favorites'
                ? '★ Favorites'
                : statusFilter === 'wishlist' || statusFilter === 'want_to_go'
                ? '🔖 Wishlist & watchlist'
                : statusFilter === 'unopened'
                ? '⏱ Not opened yet'
                : statusFilter === 'in_progress'
                ? '⏳ In progress'
                : statusFilter === 'planned'
                ? '🗓 Planned'
                : statusFilter === 'completed' || statusFilter === 'visited'
                ? '✓ Completed'
                : statusFilter}
            </span>
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              style={{
                border: 0,
                background: 'transparent',
                color: '#0A55C4',
                fontSize: 13,
                fontWeight: 700,
                cursor: 'pointer',
                padding: '2px 6px',
              }}
            >
              Clear
            </button>
          </div>
        )}

        {/* Real Active Saving & Attention Banners (§5.3) */}
        {mainTab === 'library' && (
          <>
            <SavingBanners
              items={items}
              onRefresh={loadData}
              showToast={showToast}
              onSyncingChange={setSyncingCount}
            />
            <GeminiHealthBanner
              onOpenSettings={() => setSettingsOpen(true)}
              onRescanQr={() => setSettingsOpen(true)}
            />
          </>
        )}

        {/* Active Filter Chips (Multi-tag & Status) */}
        {mainTab === 'library' && (selectedTags.length > 0 || statusFilter !== 'all') && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '8px 16px 4px' }}>
            {selectedTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setSelectedTags((prev) => prev.filter((t) => t !== tag))}
                style={{
                  height: 30,
                  padding: '0 10px',
                  borderRadius: 15,
                  border: 0,
                  background: '#E8F0FE',
                  color: '#0A55C4',
                  fontSize: 13,
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  cursor: 'pointer',
                }}
              >
                <span>#{tag}</span>
                <span>×</span>
              </button>
            ))}
            {statusFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                style={{
                  height: 30,
                  padding: '0 10px',
                  borderRadius: 15,
                  border: 0,
                  background: '#ECECF0',
                  color: INK,
                  fontSize: 13,
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  cursor: 'pointer',
                }}
              >
                <span>{statusFilter}</span>
                <span>×</span>
              </button>
            )}
            {(selectedTags.length > 1 || (selectedTags.length > 0 && statusFilter !== 'all')) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedTags([])
                  setStatusFilter('all')
                }}
                style={{
                  height: 30,
                  padding: '0 8px',
                  border: 0,
                  background: 'transparent',
                  color: MUTED,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Clear
              </button>
            )}
          </div>
        )}

        {/* Animated Saved ↔ Collections Sub-tab Stage */}
        <AnimatePresence mode="popLayout" custom={mainTabDirection} initial={false}>
          {mainTab === 'collections' ? (
            <motion.div
              key="subtab-collections"
              custom={mainTabDirection}
              variants={subTabVariants}
              initial="enter"
              animate="center"
              exit="exit"
              style={{ willChange: 'transform, opacity' }}
            >
              <LibraryCollectionsView
                collections={collections}
                items={items}
                onOpenCollection={setActiveCollection}
                onCreateCollection={async (title) => {
                  const tempCol = {
                    id: `col-${Date.now()}`,
                    title,
                    item_count: 0,
                    is_optimistic: true,
                  }
                  setCollections((prev) => [tempCol, ...prev])
                  setActiveCollection(tempCol)
                  showToast(`Created "${title}"`, 'success')
                  try {
                    const res = await api.createLibraryList({ title })
                    if (res?.id) {
                      setCollections((prev) =>
                        prev.map((c) => (c.id === tempCol.id ? { ...c, id: res.id, is_optimistic: false } : c))
                      )
                      setActiveCollection((prev) =>
                        prev?.id === tempCol.id ? { ...prev, id: res.id, is_optimistic: false } : prev
                      )
                    }
                  } catch (err) {
                    console.warn('Backend collection creation deferred (offline):', err)
                  }
                }}
                onOpenSmartGroup={(group) => {
                  switchMainTab('library')
                  setStatusFilter(group)
                }}
                onOpenItem={onSelectItem}
                onOpenActions={(it) => setActionItem(it)}
                showToast={showToast}
              />
            </motion.div>
          ) : (
            <motion.div
              key="subtab-library"
              custom={mainTabDirection}
              variants={subTabVariants}
              initial="enter"
              animate="center"
              exit="exit"
              style={{ willChange: 'transform, opacity' }}
            >
              <AnimatePresence mode="popLayout" initial={false}>
                {viewMode === 'grid' ? (
                  <motion.div
                    key="view-grid"
                    variants={crossfadeVariants}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    style={{ willChange: 'transform, opacity' }}
                  >
                    <LibraryGridView
                      items={processedItems}
                      activeFilter={activeFilter}
                      statusFilter={statusFilter}
                      onFilterChange={setActiveFilter}
                      onResetFilters={() => {
                        setActiveFilter('all')
                        setStatusFilter('all')
                        setSelectedTag(null)
                      }}
                      onOpenItem={onSelectItem}
                      onOpenActions={(it) => setActionItem(it)}
                      selectMode={selectMode}
                      selectedIds={selectedIds}
                      onToggleSelect={handleToggleSelect}
                    />
                  </motion.div>
                ) : (
                  <motion.div
                    key="view-list"
                    variants={crossfadeVariants}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    style={{ willChange: 'transform, opacity' }}
                  >
                    <LibraryListView
                      items={processedItems}
                      jumpItems={jumpItems}
                      activeFilter={activeFilter}
                      statusFilter={statusFilter}
                      onFilterChange={setActiveFilter}
                      onStatusFilterChange={setStatusFilter}
                      onSeeAllInProgress={() => {
                        setActiveFilter('all')
                        setSelectedTag(null)
                        setStatusFilter('in_progress')
                      }}
                      onResetFilters={() => {
                        setActiveFilter('all')
                        setStatusFilter('all')
                        setSelectedTag(null)
                      }}
                      onRefresh={loadData}
                      onOpenItem={onSelectItem}
                      onOpenActions={(it) => setActionItem(it)}
                      onOpenCreate={() => setCreateOpen(true)}
                      connectionNotice={syncNotice}
                      onOpenPairing={onOpenPairing}
                      onOpenSettings={() => setSettingsOpen(true)}
                      selectMode={selectMode}
                      selectedIds={selectedIds}
                      onToggleSelect={handleToggleSelect}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
      </div>

      {/* Modals & Action Sheets (mounted only when active) */}
      {createOpen && (
        <CreateItemSheet
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          onSave={handleSaveItem}
          onSavedOpen={(it) => onSelectItem?.(it)}
          showToast={showToast}
        />
      )}

      {Boolean(shareSheetData) && (
        <ShareExtensionSheet
          open={Boolean(shareSheetData)}
          shareData={shareSheetData}
          onClose={() => setShareSheetData(null)}
          onOpenItem={(it) => onSelectItem?.(it)}
          onUndo={(id) => {
            setItems((prev) => prev.filter((it) => it.id !== id))
          }}
          showToast={showToast}
        />
      )}

      {filterOpen && (
        <FilterSortSheet
          open={filterOpen}
          onClose={() => setFilterOpen(false)}
          filters={{
            types: activeFilter !== 'all' ? [activeFilter] : [],
            tags: selectedTags,
            status: statusFilter !== 'all' ? statusFilter : '',
            sort: sortOrder,
          }}
          onApply={(applied) => {
            if (applied.types && applied.types.length > 0) {
              setActiveFilter(applied.types[0])
            } else {
              setActiveFilter('all')
            }
            if (applied.tags && applied.tags.length > 0) {
              setSelectedTags(normalizeClientTagList(applied.tags))
            } else {
              setSelectedTags([])
            }
            if (applied.status) {
              setStatusFilter(applied.status)
            } else {
              setStatusFilter('all')
            }
            if (applied.sort) {
              setSortOrder(applied.sort)
            }
          }}
          activeType={activeFilter}
          onTypeChange={setActiveFilter}
          sortOrder={sortOrder}
          onSortChange={setSortOrder}
          statusFilter={statusFilter}
          onStatusChange={setStatusFilter}
          allTags={allTags}
          selectedTag={selectedTags[0] || null}
          onTagChange={(t) => setSelectedTags(t ? normalizeClientTagList([t]) : [])}
          resultCount={processedItems.length}
          onReset={() => {
            setActiveFilter('all')
            setSortOrder('new')
            setStatusFilter('all')
            setSelectedTags([])
          }}
        />
      )}

      {Boolean(actionItem) && (
        <ItemActionSheet
          isOpen={Boolean(actionItem)}
          item={actionItem}
          onClose={() => setActionItem(null)}
          onShare={async (it) => {
            const res = await shareContentNative({
              title: it.title,
              text: it.summary || it.notes || '',
              url: it.url,
            })
            if (res === 'copied') showToast('Link copied to clipboard')
            else if (res === 'empty') showToast('Nothing to share', 'error')
          }}
          onAddToCollection={(it) => setCollectionSheetItem(it)}
          onToggleFavorite={handleToggleFavorite}
          onRemind={(it) => setReminderItem(it)}
          onEditTags={() => setTagManagerOpen(true)}
          onReEnrich={async (it) => {
            showToast('Enriching item with AI…')
            markItemEnriching(it)
            const enrichingItem = { ...it, status: 'enriching', is_enriching: true }
            setItems((prev) => prev.map((item) => item.id === it.id ? enrichingItem : item))
            window.dispatchEvent(new CustomEvent('amethyst:library:item-updated', { detail: enrichingItem }))
            try {
              let remoteId = /^\d+$/.test(String(it.backend_id || ''))
                ? Number(it.backend_id)
                : (/^\d+$/.test(String(it.id || '')) ? Number(it.id) : null)
              if (!remoteId && it.url) {
                const searchRes = await api.library({ q: it.url, limit: 10 }).catch(() => null)
                const match = searchRes?.items?.find((x) => x.url === it.url)
                if (match?.id) remoteId = match.id
              }
              if (!remoteId && it.url) {
                const created = await api.createLibraryItem?.({
                  url: it.url,
                  title: it.title,
                  kind: it.kind,
                  notes: it.notes || undefined,
                }).catch(() => null)
                if (created?.id) remoteId = created.id
              }
              let updated = null
              if (remoteId) {
                updated = await api.enrichLibraryItem?.(remoteId, { force: true, re_extract: true }).catch(() => null)
              }
              if (!updated || !updated.id) {
                const [{ getBundle }, { summarizeInstagramItem }] = await Promise.all([
                  import('../bundle.js'),
                  import('../shareQueue.js'),
                ])
                const bundle = await getBundle().catch(() => null)
                if (bundle?.llm) {
                  updated = await summarizeInstagramItem(it, bundle)
                }
              }
              if (updated) {
                clearItemEnriching(it)
                clearItemEnriching(updated)
                const doneItem = { ...it, ...updated, id: it.id, backend_id: updated.id || it.backend_id, status: 'ready', is_enriching: false }
                setItems((prev) => prev.map((item) => item.id === it.id ? doneItem : item))
                window.dispatchEvent(new CustomEvent('amethyst:library:item-updated', { detail: doneItem }))
                showToast('Enriched successfully')
              } else {
                throw new Error('Enrichment failed')
              }
            } catch (err) {
              clearItemEnriching(it)
              const revertedItem = { ...it, status: 'ready', is_enriching: false }
              setItems((prev) => prev.map((item) => item.id === it.id ? revertedItem : item))
              window.dispatchEvent(new CustomEvent('amethyst:library:item-updated', { detail: revertedItem }))
              showToast(err?.message || 'Enrichment failed', 'error')
            }
          }}
          onOpenOriginal={(it) => {
            if (it.url) window.open(it.url, '_blank')
          }}
          onDelete={(it) => setDeleteModal({ open: true, item: it, count: 1 })}
        />
      )}

      {Boolean(reminderItem) && (
        <RecipeReminderSheet
          open={Boolean(reminderItem)}
          item={reminderItem}
          onClose={() => setReminderItem(null)}
          onSaved={handleItemUpdated}
          showToast={showToast}
        />
      )}

      {deleteModal.open && (
        <ConfirmDeleteModal
          isOpen={deleteModal.open}
          count={deleteModal.count}
          itemName={deleteModal.item?.title}
          onConfirm={handleDeleteConfirmed}
          onCancel={() => setDeleteModal({ open: false, item: null, count: 1 })}
        />
      )}

      {tagManagerOpen && (
        <TagManagerSheet
          open={tagManagerOpen}
          onClose={() => setTagManagerOpen(false)}
          items={items}
          showToast={showToast}
        />
      )}

      {Boolean(collectionSheetItem) && (
        <AddToCollectionSheet
          open={Boolean(collectionSheetItem)}
          item={collectionSheetItem}
          onClose={() => setCollectionSheetItem(null)}
          showToast={showToast}
        />
      )}

      {selectMode && (
        <MultiSelectBar
          visible={selectMode}
          selectedCount={selectedIds.size}
          isAllSelected={selectedIds.size === processedItems.length && processedItems.length > 0}
          onSelectAll={handleSelectAll}
          onCancel={() => {
            setSelectMode(false)
            setSelectedIds(new Set())
          }}
          onCollect={() => {
            showToast('Add to collection ready')
          }}
          onTag={() => setTagManagerOpen(true)}
          onShare={async () => {
            const chosen = items.filter((it) => selectedIds.has(it.id))
            const lines = chosen.map((it) => [it.title, it.url].filter(Boolean).join(' — ')).filter(Boolean)
            const res = await shareContentNative({
              title: `${chosen.length} saved items`,
              text: lines.join('\n'),
              url: chosen.length === 1 ? chosen[0]?.url || '' : '',
            })
            if (res === 'copied') showToast(`Copied ${chosen.length} item${chosen.length === 1 ? '' : 's'}`)
            setSelectMode(false)
            setSelectedIds(new Set())
          }}
          onDelete={() => setDeleteModal({ open: true, item: null, count: selectedIds.size })}
        />
      )}

      {toast.visible && (
        <SavingToast
          visible={toast.visible}
          status={toast.status}
          message={toast.message}
          actionLabel={toast.actionLabel}
          onAction={toast.onAction}
        />
      )}

      {/* Subviews with Apple iOS Push/Slide Transitions */}
      <AnimatePresence mode="popLayout" initial={false}>
        {searchOpen && (
          <LibrarySearchScreen
            key="library-search"
            open={true}
            items={items}
            onClose={() => setSearchOpen(false)}
            onSelectItem={(it) => {
              setSearchOpen(false)
              onSelectItem?.(it)
            }}
            onOpenActions={(it) => setActionItem(it)}
          />
        )}

        {settingsOpen && (
          <LibrarySettingsScreen
            key="library-settings"
            open={true}
            onClose={() => setSettingsOpen(false)}
            onOpenTags={() => {
              setSettingsOpen(false)
              setTagManagerOpen(true)
            }}
            onSyncNow={handleManualSync}
            syncing={manualSyncing}
            onSignOut={onUnpair}
            showToast={showToast}
          />
        )}

        {activeCollection && (
          <CollectionDetailView
            key={`collection-${activeCollection.id || 'active'}`}
            collection={activeCollection}
            allLibraryItems={items}
            onBack={() => setActiveCollection(null)}
            onOpenItem={onSelectItem}
            onOpenActions={(it) => setActionItem(it)}
            onDiscussWithAgent={(col) => onOpenAsk?.({ type: 'collection', ...col })}
            onUpdateCollection={(updated) => {
              setCollections((prev) => prev.map((c) => (c.id === updated.id ? { ...c, ...updated } : c)))
              setActiveCollection((prev) => ({ ...prev, ...updated }))
            }}
            onDeleteCollection={(colId) => {
              setCollections((prev) => prev.filter((c) => c.id !== colId))
              setActiveCollection(null)
              showToast('Collection deleted')
            }}
            showToast={showToast}
          />
        )}
      </AnimatePresence>
    </div>
  )
})

export default MobileLibrary
