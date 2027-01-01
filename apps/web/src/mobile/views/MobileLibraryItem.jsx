import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { getSubTabVariants } from '../motionTokens.js'
import { api, openUrl } from '../../api.js'
import { safeStorage } from '../../lib/storage.js'
import { deleteLibraryItemEverywhere } from '../deleteLibraryItem.js'
import { getBundle } from '../bundle.js'
import { getSecureKey } from '../secureStorage.js'
import { syncItemsBatchToDrive, getTargetDriveFolder } from '../driveSync.js'
import { summarizeInstagramItem } from '../shareQueue.js'
import { shareContentNative } from '../liveBridge.js'
import { loadSavedItems, persistSavedItems } from '../capturePipeline.js'
import { loadCachedLibraryFromDb } from '../storageDb.js'
import { isInstagramUrl } from '../shareJob.js'
import { extractInstagramTier1 } from '../instagramExtractor.js'
import { extractPlatformPost } from '../socialExtractor.js'
import { GlassIconButton } from '../components/libraryUi.jsx'
import { getLibraryDetailScreen } from './libraryPresentation.js'
import LibraryTypeDetails from './LibraryTypeDetails.jsx'
import ItemActionSheet from '../components/library/ItemActionSheet.jsx'
import ConfirmDeleteModal from '../components/library/ConfirmDeleteModal.jsx'
import SavingToast from '../components/library/SavingToast.jsx'
import RecipeReminderSheet from '../components/library/RecipeReminderSheet.jsx'
import { AddToCollectionSheet } from '../components/libraryUi.jsx'
import { INK, MUTED } from '../components/library/tokens.js'
import { markItemEnriching, clearItemEnriching, isItemActivelyEnriching, isInFlightEnrich } from '../enrichmentState.js'
import {
  buildSyntheticEntityItem,
  applyNestedEntityPatch,
  buildLibraryNotePayload,
} from '../components/library/entityDedup.js'

import './libraryItem.css'

export default function MobileLibraryItem({ item: initialItem, onBack, onAskAgent, onDeleteItem, onOpenLibraryItem }) {
  const mainScrollRef = useRef(null)
  const prefersReduced = useReducedMotion()
  const drillVariants = useMemo(() => getSubTabVariants(Boolean(prefersReduced)), [prefersReduced])
  const [item, setItem] = useState(initialItem)
  const [resources, setResources] = useState(initialItem?.resources || [])
  const [entityStack, setEntityStack] = useState([])
  const activeEntityScreen = entityStack.length > 0 ? entityStack[entityStack.length - 1] : null
  const [actionMenuOpen, setActionMenuOpen] = useState(false)
  const [collectionSheetOpen, setCollectionSheetOpen] = useState(false)
  const [deleteModalOpen, setDeleteModalOpen] = useState(false)
  const [reminderOpen, setReminderOpen] = useState(false)
  const [isEnriching, setIsEnriching] = useState(false)
  const [savingToLibrary, setSavingToLibrary] = useState(false)
  const [savingAllNotes, setSavingAllNotes] = useState(false)
  const [savedNotesByRef, setSavedNotesByRef] = useState(() => {
    const map = {}
    try {
      const local = loadSavedItems()
      for (const it of local) {
        const ref = it?.source_ref || it?.extra_data?.source_ref
        if (ref) map[ref] = it
      }
    } catch {}
    return map
  })
  const [toast, setToast] = useState({ visible: false, status: 'success', message: '' })

  const effectiveEnriching = Boolean(
    isEnriching ||
    item?.is_enriching ||
    item?.status === 'enriching' ||
    isInFlightEnrich(item) ||
    isItemActivelyEnriching(item)
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    window.__amethystItemBack = () => {
      if (actionMenuOpen) {
        setActionMenuOpen(false)
        return true
      }
      if (collectionSheetOpen) {
        setCollectionSheetOpen(false)
        return true
      }
      if (deleteModalOpen) {
        setDeleteModalOpen(false)
        return true
      }
      if (reminderOpen) {
        setReminderOpen(false)
        return true
      }
      if (entityStack.length > 0) {
        setEntityStack((prev) => prev.slice(0, -1))
        return true
      }
      return false
    }
    return () => {
      if (window.__amethystItemBack) {
        delete window.__amethystItemBack
      }
    }
  }, [entityStack.length, actionMenuOpen, collectionSheetOpen, deleteModalOpen, reminderOpen])

  useEffect(() => {
    const onItemUpdated = (e) => {
      const updated = e?.detail
      if (!updated || typeof updated !== 'object') return
      const sameId =
        (updated.id != null && (String(updated.id) === String(item?.id) || String(updated.id) === String(item?.backend_id))) ||
        (updated.backend_id != null && String(updated.backend_id) === String(item?.backend_id || item?.id)) ||
        (updated.url && item?.url && updated.url === item.url)
      if (!sameId) return
      setItem((prev) => ({ ...prev, ...updated }))
      if (Array.isArray(updated.resources)) {
        setResources(updated.resources)
      }
      if (!updated.is_enriching && updated.status === 'ready') {
        clearItemEnriching(updated)
      }
    }
    window.addEventListener('amethyst:library:item-updated', onItemUpdated)
    return () => window.removeEventListener('amethyst:library:item-updated', onItemUpdated)
  }, [item?.id, item?.backend_id, item?.url])

  useEffect(() => {
    if (!effectiveEnriching || isEnriching) return
    const targetId = /^\d+$/.test(String(item?.backend_id || ''))
      ? Number(item.backend_id)
      : (/^\d+$/.test(String(item?.id || '')) ? Number(item.id) : null)
    if (!targetId) return

    let cancelled = false
    let ticks = 0
    const poll = setInterval(async () => {
      if (cancelled || ticks >= 45) {
        clearInterval(poll)
        return
      }
      ticks += 1
      try {
        const latest = await api.libraryItem?.(targetId)
        if (cancelled || !latest) return
        if (!latest.is_enriching && latest.status !== 'enriching') {
          clearItemEnriching(latest)
          clearItemEnriching(item)
          const done = { ...item, ...latest, is_enriching: false, status: 'ready' }
          setItem(done)
          if (Array.isArray(latest.resources)) setResources(latest.resources)
          window.dispatchEvent(new CustomEvent('amethyst:library:item-updated', { detail: done }))
          clearInterval(poll)
        }
      } catch {}
    }, 2500)

    return () => {
      cancelled = true
      clearInterval(poll)
    }
  }, [effectiveEnriching, isEnriching, item?.id, item?.backend_id])

  const showToast = (message, status = 'success') => {
    setToast({ visible: true, status, message })
    setTimeout(() => setToast((prev) => ({ ...prev, visible: false })), 3000)
  }

  useEffect(() => {
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0
    }
  }, [initialItem?.id])

  // Hydrate savedNotesByRef from remote library so cross-device saved notes show "Saved ✓"
  useEffect(() => {
    let cancelled = false
    api.library?.({ kind: 'note', limit: 200 })
      .then((res) => {
        if (cancelled || !Array.isArray(res?.items)) return
        setSavedNotesByRef((prev) => {
          const next = { ...prev }
          for (const it of res.items) {
            const ref = it?.source_ref || it?.extra_data?.source_ref
            if (ref && !next[ref]) next[ref] = it
          }
          return next
        })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // Load latest enriched item details & links if id exists
  useEffect(() => {
    if (!initialItem || initialItem.is_optimistic) return
    let cancelled = false

    const loadRemoteItem = async () => {
      let fullItem = null
      const isLocal = typeof initialItem.id === 'string' && !/^\d+$/.test(initialItem.id)
      const targetId = !isLocal ? initialItem.id : (initialItem.backend_id || initialItem.realId)

      if (targetId && /^\d+$/.test(String(targetId))) {
        try {
          fullItem = await api.libraryItem(targetId)
        } catch {}
      }

      if (!fullItem && initialItem?.id != null) {
        try {
          const cachedList = await loadCachedLibraryFromDb()
          const localSaved = loadSavedItems()
          const needle = String(initialItem.id)
          fullItem =
            cachedList?.find((it) => String(it.id) === needle || String(it.backend_id) === needle) ||
            localSaved?.find((it) => String(it.id) === needle || String(it.backend_id) === needle) ||
            null
        } catch {}
      }

      // If still not resolved and we have a url, search remote library by url
      if (!fullItem && initialItem.url) {
        try {
          const searchRes = await api.library({ q: initialItem.url, limit: 10 })
          const normUrl = (u) => String(u || '').split('?')[0].replace(/\/+$/, '').toLowerCase()
          const targetNorm = normUrl(initialItem.canonicalUrl || initialItem.url)
          const match = searchRes?.items?.find((i) =>
            i.url === initialItem.url ||
            (initialItem.canonicalUrl && i.url === initialItem.canonicalUrl) ||
            (targetNorm && normUrl(i.url) === targetNorm)
          )
          if (match?.id) {
            fullItem = await api.libraryItem(match.id)
            if (fullItem?.id && isLocal) {
              // Store backend_id on local storage item
              try {
                const saved = loadSavedItems()
                const idx = saved.findIndex((s) => s.id === initialItem.id || s.url === initialItem.url)
                if (idx >= 0) {
                  saved[idx] = {
                    ...saved[idx],
                    backend_id: fullItem.id,
                    local_only: false,
                    entity: fullItem.entity || saved[idx].entity,
                    category: fullItem.category || saved[idx].category,
                  }
                  persistSavedItems(saved)
                }
              } catch {}
            }
          }
        } catch {}
      }

      if (cancelled || !fullItem) return

      if (fullItem.status === 'enriching' || fullItem.is_enriching) {
        markItemEnriching(fullItem)
      } else {
        clearItemEnriching(fullItem)
        clearItemEnriching(initialItem)
      }

      const resolvedIsEnriching = Boolean(
        isInFlightEnrich(fullItem) ||
        isInFlightEnrich(initialItem) ||
        fullItem.is_enriching ||
        fullItem.status === 'enriching'
      )

      setItem((prev) => {
        const resolvedKeyPoints = (Array.isArray(fullItem.key_points) && fullItem.key_points.length > 0)
          ? fullItem.key_points
          : (prev.key_points?.length ? prev.key_points : (prev.extra_data?.key_points?.length ? prev.extra_data.key_points : prev.takeaways))
        const resolvedTakeaways = (Array.isArray(fullItem.takeaways) && fullItem.takeaways.length > 0)
          ? fullItem.takeaways
          : (prev.takeaways?.length ? prev.takeaways : (prev.extra_data?.takeaways?.length ? prev.extra_data.takeaways : resolvedKeyPoints))
        const resolvedItems = (Array.isArray(fullItem.items) && fullItem.items.length > 0)
          ? fullItem.items
          : (prev.items?.length ? prev.items : (prev.extra_data?.items?.length ? prev.extra_data.items : []))
        const prevSumTrim = String(prev.summary || '').trim()
        const prevLooksPolluted = /^category:\s*["']?/i.test(prevSumTrim)
        const resolvedSummary = fullItem.summary && (
          fullItem.enriched_at !== prev.enriched_at ||
          prev.is_enriching ||
          prevLooksPolluted ||
          !prevSumTrim ||
          fullItem.summary.length >= prevSumTrim.length
        )
          ? fullItem.summary
          : (prev.summary || fullItem.summary || '')

        return {
          ...prev,
          ...fullItem,
          is_enriching: resolvedIsEnriching,
          status: resolvedIsEnriching ? 'enriching' : (fullItem.status === 'enriching' ? 'ready' : (fullItem.status || 'ready')),
          summary: resolvedSummary,
          key_points: resolvedKeyPoints,
          takeaways: resolvedTakeaways,
          items: resolvedItems,
          layout_type: fullItem.layout_type || prev.layout_type || (resolvedItems?.length ? 'principles' : 'takeaways'),
          extra_data: {
            ...(prev.extra_data || {}),
            ...(fullItem.extra_data || {}),
            key_points: resolvedKeyPoints,
            takeaways: resolvedTakeaways,
            items: resolvedItems,
          },
        }
      })
      if (Array.isArray(fullItem.resources)) {
        setResources(fullItem.resources)
      }
    }

    loadRemoteItem()

    return () => {
      cancelled = true
    }
  }, [initialItem?.id, initialItem?.backend_id, initialItem?.url, initialItem?.is_optimistic])

  // Screen kind router
  const screen = useMemo(() => {
    return getLibraryDetailScreen(item, resources)
  }, [item, resources])

  useLayoutEffect(() => {
    const el = mainScrollRef.current
    if (!el || el.scrollTop === 0) return
    el.scrollTop = 0
    const raf = requestAnimationFrame(() => {
      if (mainScrollRef.current && mainScrollRef.current.scrollTop !== 0) {
        mainScrollRef.current.scrollTop = 0
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [entityStack.length, activeEntityScreen, item?.id])

  const savedSourceRefs = useMemo(() => new Set(Object.keys(savedNotesByRef)), [savedNotesByRef])

  const activeChildSourceRef = activeEntityScreen?.item?.source_ref || activeEntityScreen?.item?.extra_data?.source_ref || null
  const savedChildNote = activeChildSourceRef ? (savedNotesByRef[activeChildSourceRef] || null) : null

  const saveEntityNote = async (targetEntry) => {
    const payload = buildLibraryNotePayload(item, targetEntry?.foundEntry || targetEntry)
    if (!payload) return null
    if (savedNotesByRef[payload.source_ref]) {
      return savedNotesByRef[payload.source_ref]
    }

    let created = null
    try {
      const remote = await api.createLibraryItem(payload)
      if (remote && remote.id) {
        created = { ...payload, ...remote, backend_id: remote.id, local_only: false }
      }
    } catch {}

    if (!created) {
      created = {
        ...payload,
        id: `local-note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        local_only: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
    }

    try {
      const saved = loadSavedItems()
      const existsIdx = saved.findIndex((s) => (s?.source_ref || s?.extra_data?.source_ref) === payload.source_ref)
      if (existsIdx >= 0) {
        saved[existsIdx] = { ...saved[existsIdx], ...created }
      } else {
        saved.unshift(created)
      }
      persistSavedItems(saved)
    } catch {}

    setSavedNotesByRef((prev) => ({ ...prev, [payload.source_ref]: created }))
    window.dispatchEvent(new CustomEvent('amethyst:library:item-added', { detail: created }))
    return created
  }

  const handleSaveToLibrary = async (targetItem) => {
    if (savingToLibrary) return
    setSavingToLibrary(true)
    try {
      const saved = await saveEntityNote(targetItem)
      if (saved) {
        showToast(saved.local_only ? 'Saved note offline' : 'Saved to Library')
      }
    } catch {
      showToast('Could not save note', 'error')
    } finally {
      setSavingToLibrary(false)
    }
  }

  const handleSaveAllNotes = async (foundList) => {
    if (savingAllNotes || !Array.isArray(foundList) || foundList.length === 0) return
    setSavingAllNotes(true)
    try {
      let count = 0
      for (const fi of foundList) {
        const ref = fi?.source_ref
        if (ref && savedNotesByRef[ref]) continue
        const res = await saveEntityNote(fi)
        if (res) count += 1
      }
      showToast(count > 0 ? `Saved ${count} ${count === 1 ? 'note' : 'notes'} to Library` : 'All notes already saved')
    } catch {
      showToast('Could not save notes', 'error')
    } finally {
      setSavingAllNotes(false)
    }
  }

  const handleOpenSavedNote = (savedNote) => {
    if (!savedNote) return
    const currentParent = activeEntityScreen ? activeEntityScreen.item : item
    setEntityStack((prev) => [
      ...prev,
      {
        screen: 'note',
        item: {
          ...savedNote,
          synthetic: true,
          savedFrom: currentParent,
        },
        parentItem: currentParent,
      },
    ])
  }

  const handleNavigateToEntity = (found) => {
    if (!found) return
    const currentParent = activeEntityScreen ? activeEntityScreen.item : item
    const built = buildSyntheticEntityItem(currentParent, found)
    if (!built) return
    setEntityStack((prev) => [
      ...prev,
      {
        ...built,
        item: {
          ...built.item,
          savedFrom: currentParent,
        },
        parentItem: currentParent,
      },
    ])
  }

  const isFavorite = item.is_favorite || item.favorite

  const handleUpdate = async (idOrPatch, maybePatch) => {
    if (activeEntityScreen && maybePatch === undefined) {
      const patch = idOrPatch && typeof idOrPatch === 'object' ? idOrPatch : {}
      const targetId = activeEntityScreen.parentItem?.id || item.id
      const { nextActiveEntityScreen, parentPatch, remotePatch } = applyNestedEntityPatch(
        item,
        activeEntityScreen,
        patch,
      )
      setEntityStack((prev) =>
        prev.length > 0 && nextActiveEntityScreen
          ? [...prev.slice(0, -1), nextActiveEntityScreen]
          : prev,
      )
      if (parentPatch) {
        setItem((prev) => ({ ...prev, ...parentPatch }))
        try {
          const saved = loadSavedItems()
          const idx = saved.findIndex((i) => i.id === targetId || (item.url && i.url === item.url))
          if (idx >= 0) {
            saved[idx] = { ...saved[idx], ...parentPatch }
            persistSavedItems(saved)
          }
        } catch {}
        window.dispatchEvent(
          new CustomEvent('amethyst:library:item-updated', { detail: { id: targetId, ...parentPatch } }),
        )
        const remotePatchId = /^\d+$/.test(String(item.backend_id || ''))
          ? Number(item.backend_id)
          : (/^\d+$/.test(String(targetId || '')) ? Number(targetId) : null)
        if (remotePatchId && !item.is_optimistic && remotePatch) {
          try {
            await api.updateLibraryItem(remotePatchId, remotePatch)
          } catch (err) {
            console.warn('[MobileLibraryItem] PC nested update deferred/offline:', err.message)
          }
        }
      }
      return
    }

    const patch = maybePatch !== undefined ? maybePatch : idOrPatch
    const targetId = (maybePatch !== undefined && typeof idOrPatch === 'number')
      ? idOrPatch
      : (activeEntityScreen?.parentItem?.id || item.id)

    setItem((prev) => ({ ...prev, ...patch }))
    if (activeEntityScreen) {
      setActiveEntityScreen((cur) => cur ? { ...cur, parentItem: { ...(cur.parentItem || item), ...patch } } : cur)
    }

    // Always update local device storage immediately
    try {
      const saved = loadSavedItems()
      const idx = saved.findIndex((i) => i.id === targetId || (item.url && i.url === item.url))
      if (idx >= 0) {
        saved[idx] = { ...saved[idx], ...patch }
        persistSavedItems(saved)
      }
    } catch {}

    window.dispatchEvent(new CustomEvent('amethyst:library:item-updated', { detail: { id: targetId, ...patch } }))

    // Best-effort remote PC backend sync (non-blocking if offline)
    const remotePatchId = /^\d+$/.test(String(item.backend_id || ''))
      ? Number(item.backend_id)
      : (/^\d+$/.test(String(targetId || '')) ? Number(targetId) : null)
    if (remotePatchId && !item.is_optimistic) {
      try {
        await api.updateLibraryItem(remotePatchId, patch)
      } catch (err) {
        console.warn('[MobileLibraryItem] PC update deferred/offline:', err.message)
      }
    }
  }

  const handleToggleFavorite = async () => {
    const nextFav = !isFavorite
    handleUpdate(item.id, { is_favorite: nextFav, favorite: nextFav })
    showToast(nextFav ? 'Added to favorites' : 'Removed from favorites')
  }

  const handleDelete = async () => {
    setDeleteModalOpen(false)
    onDeleteItem?.(item.id)
    onBack?.()
    showToast('Deleted from library')
    try {
      await deleteLibraryItemEverywhere(item)
    } catch {
      showToast('Could not delete item', 'error')
    }
  }

  const handleOpenLink = (url) => {
    if (!url) return
    openUrl(url)
  }

  const handleShare = async () => {
    const res = await shareContentNative({
      title: item.title,
      text: item.summary || item.notes || '',
      url: item.url,
    })
    if (res === 'copied') showToast('Link copied to clipboard')
    else if (res === 'empty') showToast('Nothing to share yet', 'error')
  }

  const handleReEnrich = async () => {
    if (effectiveEnriching || !item?.id) return
    setIsEnriching(true)
    markItemEnriching(item)
    const enrichingState = { ...item, is_enriching: true, status: 'enriching' }
    setItem(enrichingState)
    window.dispatchEvent(
      new CustomEvent('amethyst:library:item-updated', { detail: enrichingState })
    )
    showToast('Writing summary and tags…')

    let working = { ...item }

    // 1. If missing thumbnail, caption, or has generic title, extract Tier 1 metadata first
    const isReel = isInstagramUrl(working.url)
    const isGenericTitle = !working.title || working.title === 'Plain link' || working.title.startsWith('Instagram Reel')
    if (isReel && (!working.thumbnail_url || !working.caption || isGenericTitle)) {
      try {
        const tier1 = await extractInstagramTier1(working.url)
        if (tier1 && tier1.status !== 'unavailable' && tier1.status !== 'error') {
          const thumb = tier1.thumbnailUrl || tier1.displayUrl
          const rawTitle = tier1.caption ? tier1.caption.trim().split('\n')[0] : ''
          const displayTitle = rawTitle
            ? (rawTitle.length > 70 ? rawTitle.slice(0, 70) + '…' : rawTitle)
            : working.title

          working = {
            ...working,
            kind: 'video',
            mediaType: 'video',
            media_type: 'video',
            thumbnail_url: thumb || working.thumbnail_url,
            thumbnailUrl: thumb || working.thumbnail_url,
            video_url: tier1.videoUrl || working.video_url || working.videoUrl || null,
            videoUrl: tier1.videoUrl || working.videoUrl || working.video_url || null,
            caption: tier1.caption || working.caption,
            notes: working.notes,
            title: displayTitle || working.title,
            author: (typeof tier1.owner === 'object' ? tier1.owner?.username : tier1.owner) || working.author,
            embedUrl: tier1.embedUrl || working.embedUrl,
          }
          setItem(working)
          window.dispatchEvent(
            new CustomEvent('amethyst:library:item-updated', { detail: working })
          )
        }
      } catch (t1Err) {
        console.warn('[ReEnrich] Tier 1 fetch notice:', t1Err)
      }
    } else if (!isReel && working.url && (!working.thumbnail_url || !working.caption || !working.resources?.length || isGenericTitle)) {
      try {
        const meta = await extractPlatformPost(working.url)
        if (meta && meta.status !== 'error') {
          working = {
            ...working,
            title: (isGenericTitle && meta.title) ? meta.title : working.title,
            caption: working.caption || meta.caption || meta.text || '',
            thumbnail_url: working.thumbnail_url || meta.thumbnailUrl || null,
            thumbnailUrl: working.thumbnailUrl || meta.thumbnailUrl || null,
            video_url: working.video_url || meta.videoUrl || null,
            videoUrl: working.videoUrl || meta.videoUrl || null,
            resources: (Array.isArray(working.resources) && working.resources.length > 0)
              ? working.resources
              : (Array.isArray(meta.resources) ? meta.resources : []),
          }
          setItem(working)
          window.dispatchEvent(
            new CustomEvent('amethyst:library:item-updated', { detail: working })
          )
        }
      } catch (extErr) {
        console.warn('[ReEnrich] Platform extract notice:', extErr)
      }
    }

    let finalItem = null

    // 2. Try PC backend enrichment first when configured/reachable (resolves numeric ID or URL)
    try {
      let remoteId = /^\d+$/.test(String(working.backend_id || ''))
        ? Number(working.backend_id)
        : (/^\d+$/.test(String(working.id || '')) ? Number(working.id) : null)

      if (!remoteId && working.url) {
        const normUrl = (u) => String(u || '').split('?')[0].replace(/\/+$/, '').toLowerCase()
        const targetNorm = normUrl(working.canonicalUrl || working.url)
        const searchRes = await api.library({ q: working.url, limit: 10 }).catch(() => null)
        const match = searchRes?.items?.find((i) =>
          i.url === working.url ||
          (working.canonicalUrl && i.url === working.canonicalUrl) ||
          (targetNorm && normUrl(i.url) === targetNorm)
        )
        if (match?.id) remoteId = match.id
      }

      if (!remoteId && working.url) {
        const created = await api.createLibraryItem({
          url: working.url,
          title: working.title,
          kind: working.kind,
          notes: working.notes || undefined,
          collection: working.collection,
          tags: working.tags,
        }).catch(() => null)
        if (created?.id) remoteId = created.id
      }

      if (remoteId) {
        const needsReExtract = Boolean(!working.caption || !working.resources?.length || isGenericTitle)
        const pcPromise = api.enrichLibraryItem?.(remoteId, { force: true, re_extract: needsReExtract })
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('PC timeout')), 105000)
        )
        const updated = await Promise.race([pcPromise, timeoutPromise])
        if (updated && updated.id) {
          finalItem = { ...updated, backend_id: updated.id, local_only: false }
        }
      }
    } catch (pcErr) {
      // Fall back to on-device LLM
    }

    // 3. Fall back to on-device LLM summarization
    if (!finalItem) {
      try {
        const bundle = await getBundle().catch(() => null)
        if (bundle?.llm) {
          const enriched = await summarizeInstagramItem(working, bundle)
          finalItem = { ...working, ...enriched, status: 'ready', is_enriching: false }

          // Sync updated summary to Google Drive
          const composioKey =
            (await getSecureKey('COMPOSIO_API_KEY')) || bundle?.composio?.api_key
          const folderConfig = getTargetDriveFolder(bundle)
          if (composioKey) {
            syncItemsBatchToDrive({
              items: [finalItem],
              folderId: folderConfig.folderId,
              folderName: folderConfig.fallbackFolderName,
              apiKey: composioKey,
            }).catch(() => {})
          }
        } else {
          throw new Error('Configure mobile AI engine in Settings to summarize offline.')
        }
      } catch (err) {
        clearItemEnriching(working)
        showToast(err.message || 'Enrichment failed', 'error')
        const reverted = { ...working, is_enriching: false, status: 'ready' }
        setItem(reverted)
        window.dispatchEvent(
          new CustomEvent('amethyst:library:item-updated', { detail: reverted })
        )
        setIsEnriching(false)
        return
      }
    }

    clearItemEnriching(working)
    if (finalItem) {
      clearItemEnriching(finalItem)
      finalItem.is_enriching = false
      finalItem.status = 'ready'
      setEntityStack([])
      setItem(finalItem)
      if (Array.isArray(finalItem.resources)) {
        setResources(finalItem.resources)
      }
      try {
        const saved = loadSavedItems()
        const idx = saved.findIndex((i) =>
          i.id === finalItem.id ||
          (finalItem.backend_id && i.backend_id === finalItem.backend_id) ||
          (finalItem.url && i.url === finalItem.url)
        )
        if (idx >= 0) {
          saved[idx] = { ...saved[idx], ...finalItem, id: saved[idx].id, backend_id: finalItem.backend_id || finalItem.id, local_only: false }
        } else {
          saved.unshift(finalItem)
        }
        persistSavedItems(saved)
      } catch {}
      try {
        const cached = JSON.parse(safeStorage.getItem('amethyst.cached_library') || '[]')
        if (Array.isArray(cached)) {
          const idx = cached.findIndex((i) =>
            i.id === finalItem.id ||
            (finalItem.backend_id && i.backend_id === finalItem.backend_id) ||
            (finalItem.url && i.url === finalItem.url)
          )
          if (idx >= 0) {
            cached[idx] = { ...cached[idx], ...finalItem }
          } else {
            cached.unshift(finalItem)
          }
          safeStorage.setItem('amethyst.cached_library', JSON.stringify(cached.slice(0, 200)))
        }
      } catch {}
      window.dispatchEvent(
        new CustomEvent('amethyst:library:item-updated', { detail: finalItem })
      )
      showToast('Enriched successfully')
    }
    setIsEnriching(false)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', background: '#F2F2F7', color: INK, position: 'relative', overflow: 'hidden' }}>
      {/* Pinned Top Bar */}
      <div
        style={{
          flexShrink: 0,
          background: '#F2F2F7',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: 'calc(env(safe-area-inset-top, 0px) + 12px) 16px 8px',
          zIndex: 50,
        }}
      >
        <button
          type="button"
          aria-label="Back"
          className="libi-glass"
          onClick={entityStack.length > 0 ? () => setEntityStack((prev) => prev.slice(0, -1)) : onBack}
          style={{
            width: 46,
            height: 46,
            borderRadius: 23,
            border: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--card)',
            cursor: 'pointer',
          }}
        >
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {(item.drive_web_url || item.drive_file_id) && (
            <button
              type="button"
              aria-label="Open in Google Drive"
              title="Open in Google Drive"
              className="libi-glass"
              onClick={() => {
                const driveUrl =
                  item.drive_web_url ||
                  `https://drive.google.com/file/d/${item.drive_file_id}/view`
                handleOpenLink(driveUrl)
              }}
              style={{
                width: 46,
                height: 46,
                borderRadius: 23,
                border: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--card)',
                cursor: 'pointer',
              }}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z" />
              </svg>
            </button>
          )}

          <button
            type="button"
            aria-label="Share"
            className="libi-glass"
            onClick={handleShare}
            style={{
              width: 46,
              height: 46,
              borderRadius: 23,
              border: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--card)',
              cursor: 'pointer',
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7" />
            </svg>
          </button>

          <button
            type="button"
            aria-label="More actions"
            className="libi-glass"
            onClick={() => setActionMenuOpen(true)}
            style={{
              width: 46,
              height: 46,
              borderRadius: 23,
              border: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--card)',
              cursor: 'pointer',
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
              <circle cx="5.5" cy="12" r="1.8" />
              <circle cx="12" cy="12" r="1.8" />
              <circle cx="18.5" cy="12" r="1.8" />
            </svg>
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <main
        ref={mainScrollRef}
        className="libi-scroll"
        style={{
          flex: 1,
          overflowY: 'auto',
          overflowX: 'hidden',
          WebkitOverflowScrolling: 'touch',
          scrollbarWidth: 'none',
          msOverflowStyle: 'none',
          padding: '4px 16px 130px',
          boxSizing: 'border-box',
          width: '100%',
        }}
      >
        <AnimatePresence mode="popLayout" custom={entityStack.length > 0 ? 1 : -1} initial={false}>
          <motion.div
            key={
              entityStack.length > 0
                ? `entity-${entityStack.length}-${activeEntityScreen?.item?.entityKey || activeEntityScreen?.item?.title || activeEntityScreen?.screen}`
                : `root-${item.id}`
            }
            custom={entityStack.length > 0 ? 1 : -1}
            variants={drillVariants}
            initial="enter"
            animate="center"
            exit="exit"
            style={{ width: '100%', willChange: 'transform, opacity' }}
          >
            <LibraryTypeDetails
              item={activeEntityScreen ? activeEntityScreen.item : item}
              screen={activeEntityScreen ? activeEntityScreen.screen : screen}
              resources={activeEntityScreen ? (activeEntityScreen.item?.resources || []) : resources}
              sourceText={item.text_content || item.notes || ''}
              isEnriching={effectiveEnriching}
              onUpdate={handleUpdate}
              onOpenLink={handleOpenLink}
              onReEnrich={handleReEnrich}
              showToast={showToast}
              onNavigateToEntity={handleNavigateToEntity}
              onBackToParent={entityStack.length > 0 ? () => setEntityStack((prev) => prev.slice(0, -1)) : undefined}
              onSaveToLibrary={handleSaveToLibrary}
              savedChildNote={savedChildNote}
              savingToLibrary={savingToLibrary}
              onOpenSavedNote={handleOpenSavedNote}
              onOpenParent={entityStack.length > 0 ? () => setEntityStack((prev) => prev.slice(0, -1)) : undefined}
              onOpenLibraryItem={onOpenLibraryItem}
              onSaveAllNotes={handleSaveAllNotes}
              savedSourceRefs={savedSourceRefs}
              savingAllNotes={savingAllNotes}
            />
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Floating Bottom Bar with soft bottom fade scrim so scrolled text never collides */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          paddingTop: 28,
          paddingLeft: 16,
          paddingRight: 16,
          paddingBottom: 'max(calc(env(safe-area-inset-bottom, 0px) + 16px), 24px)',
          background: 'linear-gradient(to top, rgba(242, 242, 247, 0.97) 58%, rgba(242, 242, 247, 0))',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          zIndex: 40,
          pointerEvents: 'none',
        }}
      >
        <button
          type="button"
          aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          className="libi-glass"
          onClick={handleToggleFavorite}
          style={{
            flex: 'none',
            width: 58,
            height: 58,
            borderRadius: 29,
            border: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            pointerEvents: 'auto',
            color: 'var(--card)',
          }}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill={isFavorite ? '#F5A524' : 'none'} stroke={isFavorite ? '#F5A524' : 'currentColor'} strokeWidth="2" strokeLinejoin="round">
            <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8 6.8 19.6l1-5.8L3.5 9.7l5.9-.8z" />
          </svg>
        </button>

        <button
          type="button"
          className="libi-glass-dark"
          onClick={() => {
            if (onAskAgent) {
              onAskAgent(item)
            } else if (item.url) {
              handleOpenLink(item.url)
            } else {
              showToast('Ready for agent analysis')
            }
          }}
          style={{
            flex: 1,
            height: 58,
            borderRadius: 29,
            border: 0,
            color: '#fff',
            fontSize: 17,
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            cursor: 'pointer',
            pointerEvents: 'auto',
          }}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10 3l1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8z" />
            <path d="M18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9z" />
          </svg>
          Discuss with Agent
        </button>
      </div>

      {/* Sheets & Dialogs (mount only when open to keep post-click mount fast) */}
      {actionMenuOpen && (
        <ItemActionSheet
          isOpen={actionMenuOpen}
          item={item}
          onClose={() => setActionMenuOpen(false)}
          onShare={handleShare}
          onAddToCollection={() => setCollectionSheetOpen(true)}
          onToggleFavorite={handleToggleFavorite}
          onRemind={() => setReminderOpen(true)}
          onReEnrich={handleReEnrich}
          onOpenOriginal={() => handleOpenLink(item.url)}
          onOpenDrive={() => {
            const driveUrl =
              item.drive_web_url ||
              (item.drive_file_id ? `https://drive.google.com/file/d/${item.drive_file_id}/view` : null)
            if (driveUrl) handleOpenLink(driveUrl)
          }}
          onDelete={() => setDeleteModalOpen(true)}
        />
      )}

      {deleteModalOpen && (
        <ConfirmDeleteModal
          isOpen={deleteModalOpen}
          title="Delete this save?"
          itemName={item.title}
          onConfirm={handleDelete}
          onCancel={() => setDeleteModalOpen(false)}
        />
      )}

      {collectionSheetOpen && (
        <AddToCollectionSheet
          open={collectionSheetOpen}
          item={item}
          onClose={() => setCollectionSheetOpen(false)}
          showToast={showToast}
        />
      )}

      {reminderOpen && (
        <RecipeReminderSheet
          open={reminderOpen}
          item={item}
          onClose={() => setReminderOpen(false)}
          onSaved={handleUpdate}
          showToast={showToast}
        />
      )}

      {toast.visible && (
        <SavingToast
          visible={toast.visible}
          status={toast.status}
          message={toast.message}
        />
      )}
    </div>
  )
}
