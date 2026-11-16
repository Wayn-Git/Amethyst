import { useEffect, useMemo, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { api } from '../../api.js'
import { GlassIconButton } from '../components/libraryUi.jsx'
import { getLibraryDetailScreen } from './libraryPresentation.js'
import LibraryTypeDetails from './LibraryTypeDetails.jsx'
import ItemActionSheet from '../components/library/ItemActionSheet.jsx'
import ConfirmDeleteModal from '../components/library/ConfirmDeleteModal.jsx'
import SavingToast from '../components/library/SavingToast.jsx'
import { AddToCollectionSheet } from '../components/libraryUi.jsx'
import { INK, MUTED } from '../components/library/tokens.js'

import './libraryItem.css'

export default function MobileLibraryItem({ item: initialItem, onBack, onAskAgent, onDeleteItem }) {
  const [item, setItem] = useState(initialItem)
  const [resources, setResources] = useState(initialItem?.resources || [])
  const [actionMenuOpen, setActionMenuOpen] = useState(false)
  const [collectionSheetOpen, setCollectionSheetOpen] = useState(false)
  const [deleteModalOpen, setDeleteModalOpen] = useState(false)
  const [isEnriching, setIsEnriching] = useState(false)
  const [toast, setToast] = useState({ visible: false, status: 'success', message: '' })

  const showToast = (message, status = 'success') => {
    setToast({ visible: true, status, message })
    setTimeout(() => setToast((prev) => ({ ...prev, visible: false })), 3000)
  }

  // Load latest enriched item details & links if id exists
  useEffect(() => {
    if (!initialItem?.id || initialItem.is_optimistic) return
    let cancelled = false

    api.libraryItem(initialItem.id)
      .then((fullItem) => {
        if (cancelled || !fullItem) return
        setItem(fullItem)
        if (Array.isArray(fullItem.resources)) {
          setResources(fullItem.resources)
        }
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [initialItem?.id, initialItem?.is_optimistic])

  // Screen kind router
  const screen = useMemo(() => {
    return getLibraryDetailScreen(item, resources)
  }, [item, resources])

  const isFavorite = item.is_favorite || item.favorite

  const handleUpdate = async (idOrPatch, maybePatch) => {
    const patch = maybePatch !== undefined ? maybePatch : idOrPatch
    const targetId = maybePatch !== undefined ? idOrPatch : item.id
    setItem((prev) => ({ ...prev, ...patch }))
    try {
      await api.updateLibraryItem(targetId, patch)
    } catch (err) {
      showToast('Could not save changes', 'error')
      throw err
    }
  }

  const handleToggleFavorite = async () => {
    const nextFav = !isFavorite
    handleUpdate(item.id, { is_favorite: nextFav, favorite: nextFav })
    showToast(nextFav ? 'Added to favorites' : 'Removed from favorites')
  }

  const handleDelete = async () => {
    setDeleteModalOpen(false)
    try {
      await api.deleteLibraryItem(item.id)
      onDeleteItem?.(item.id)
      onBack?.()
    } catch {
      showToast('Could not delete item', 'error')
    }
  }

  const handleOpenLink = (url) => {
    if (!url) return
    window.open(url, '_blank')
  }

  const handleShare = () => {
    if (navigator.share) {
      navigator.share({ title: item.title, url: item.url }).catch(() => {})
    } else {
      showToast('Link copied to clipboard')
    }
  }

  const handleReEnrich = async () => {
    if (isEnriching || !item?.id) return
    setIsEnriching(true)
    showToast('Enriching item…')
    try {
      const updated = await api.enrichLibraryItem?.(item.id)
      if (updated && updated.id) {
        setItem(updated)
        if (Array.isArray(updated.resources)) {
          setResources(updated.resources)
        }
        showToast('Enriched successfully')
      } else {
        const fullItem = await api.libraryItem?.(item.id)
        if (fullItem) {
          setItem(fullItem)
          if (Array.isArray(fullItem.resources)) {
            setResources(fullItem.resources)
          }
        }
        showToast('Enriched')
      }
    } catch (err) {
      showToast(`Enrichment failed: ${err.message || 'Error'}`, 'error')
    } finally {
      setIsEnriching(false)
    }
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
          onClick={onBack}
          style={{
            width: 46,
            height: 46,
            borderRadius: 23,
            border: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#151517',
            cursor: 'pointer',
          }}
        >
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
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
              color: '#151517',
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
              color: '#151517',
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
        <LibraryTypeDetails
          item={item}
          screen={screen}
          resources={resources}
          sourceText={item.text_content || item.notes || ''}
          isEnriching={isEnriching}
          onUpdate={handleUpdate}
          onOpenLink={handleOpenLink}
          onReEnrich={handleReEnrich}
          showToast={showToast}
        />
      </main>

      {/* Floating Bottom Bar */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          paddingLeft: 16,
          paddingRight: 16,
          paddingBottom: 'max(calc(env(safe-area-inset-bottom, 0px) + 16px), 24px)',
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
            color: '#151517',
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

      {/* Sheets & Dialogs */}
      <ItemActionSheet
        isOpen={actionMenuOpen}
        item={item}
        onClose={() => setActionMenuOpen(false)}
        onShare={handleShare}
        onAddToCollection={() => setCollectionSheetOpen(true)}
        onToggleFavorite={handleToggleFavorite}
        onReEnrich={handleReEnrich}
        onOpenOriginal={() => handleOpenLink(item.url)}
        onDelete={() => setDeleteModalOpen(true)}
      />

      <ConfirmDeleteModal
        isOpen={deleteModalOpen}
        title="Delete this save?"
        itemName={item.title}
        onConfirm={handleDelete}
        onCancel={() => setDeleteModalOpen(false)}
      />

      <AddToCollectionSheet
        open={collectionSheetOpen}
        item={item}
        onClose={() => setCollectionSheetOpen(false)}
        showToast={showToast}
      />

      <SavingToast
        visible={toast.visible}
        status={toast.status}
        message={toast.message}
      />
    </div>
  )
}
