import { useState } from 'react'
import {
  Bookmark,
  ChevronLeft,
  ExternalLink,
  FolderPlus,
  Pause,
  Play,
  Share2,
  Sparkles,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'

export default function ItemDetailScreen({
  item,
  collections,
  onClose,
  onToggleSaved,
  onToggleItemCollection,
  onAskAboutItem,
  onToast,
}) {
  const [playing, setPlaying] = useState(false)
  const [collectionPickerOpen, setCollectionPickerOpen] = useState(false)

  if (!item) return null

  return (
    <div
      className="m2-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={item.title}
      data-screen="item-detail"
    >
      <div className="m2-sky m2-sky--sheet">
        <header className="m2-header">
          <AppButton variant="plain" className="m2-icon-btn" aria-label="Back" onClick={onClose}>
            <ChevronLeft size={20} strokeWidth={2} />
          </AppButton>
          <div className="m2-header-text">
            <h1>{item.source || 'Library'}</h1>
            <p>{item.badge}</p>
          </div>
          <AppButton
            variant="plain"
            className="m2-icon-btn"
            aria-label="Share"
            onClick={() => onToast(`Copied share link for "${item.title}"`)}
          >
            <Share2 size={18} strokeWidth={2} />
          </AppButton>
        </header>

        <main className="m2-scroll m2-scroll--sheet m2-scroll--overlay m2-selectable">
          <div
            style={{
              borderRadius: 20,
              padding: 18,
              color: '#FFFFFF',
              background: item.thumbGradient || (item.bannerTone === 'slate' ? '#26304A' : '#0B4F9E'),
            }}
          >
            <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', opacity: 0.9 }}>
              {item.badge}
            </span>
            <h2 style={{ fontSize: 22, fontWeight: 600, marginTop: 6, color: '#FFFFFF', lineHeight: 1.25 }}>
              {item.title}
            </h2>
            <p style={{ fontSize: 13, marginTop: 6, opacity: 0.9 }}>
              {[item.author, item.dateLabel].filter(Boolean).join(' • ')}
            </p>
          </div>

          {item.type === 'video' && (
            <div className="m2-glass-card">
              <AppButton
                variant="plain"
                className="m2-pill-btn m2-pill-btn--dark"
                style={{ width: 44, height: 44, padding: 0, borderRadius: 22 }}
                aria-label={playing ? 'Pause preview' : 'Play preview'}
                onClick={() => setPlaying((p) => !p)}
              >
                {playing ? <Pause size={18} /> : <Play size={18} />}
              </AppButton>
              <span className="m2-row-copy">
                <b>{playing ? 'Playing preview' : 'Saved video'}</b>
                <span>Duration {item.duration || '01:00'}</span>
              </span>
            </div>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <AppButton
              variant="plain"
              className="m2-pill-btn m2-pill-btn--light"
              style={item.saved ? { background: '#EAF2FF', color: '#0A5FE0' } : undefined}
              onClick={() => {
                onToggleSaved(item.id)
                onToast(item.saved ? 'Removed from Saved' : 'Saved to Library')
              }}
            >
              <Bookmark size={16} />
              <span>{item.saved ? 'Saved' : 'Save'}</span>
            </AppButton>
            <AppButton
              variant="plain"
              className="m2-pill-btn m2-pill-btn--light"
              onClick={() => setCollectionPickerOpen((v) => !v)}
            >
              <FolderPlus size={16} />
              <span>Collections</span>
            </AppButton>
            {item.url && (
              <AppButton
                variant="plain"
                className="m2-pill-btn m2-pill-btn--light"
                onClick={() => onToast(`Original source: ${item.source}`)}
              >
                <ExternalLink size={16} />
                <span>Original</span>
              </AppButton>
            )}
          </div>

          {collectionPickerOpen && (
            <div className="m2-group">
              {collections.map((col) => {
                const active = (item.collections || []).includes(col.id)
                return (
                  <AppButton
                    key={col.id}
                    variant="plain"
                    className="m2-row"
                    style={{ width: '100%' }}
                    onClick={() => onToggleItemCollection(item.id, col.id)}
                  >
                    <span className="m2-row-copy">
                      <b>{col.name}</b>
                      <span>{active ? 'Included' : 'Tap to add'}</span>
                    </span>
                    <span className="m2-row-action">{active ? 'Added' : 'Add'}</span>
                  </AppButton>
                )
              })}
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 16, lineHeight: 1.5, color: '#111318' }}>
            {(item.body || [item.snippet]).map((para, i) => (
              <p key={i}>{para}</p>
            ))}
          </div>

          {(item.tags || []).length > 0 && (
            <div className="m2-lib-tags">
              {item.tags.map((tag) => (
                <span key={tag} className="m2-tag-chip" style={{ background: '#F1F3F8' }}>
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </main>

        <footer className="m2-footer-actions">
          <AppButton
            variant="plain"
            className="m2-footer-btn m2-footer-btn--primary"
            onClick={() => onAskAboutItem(item)}
          >
            <Sparkles size={17} style={{ marginRight: 8 }} />
            Ask about this item
          </AppButton>
        </footer>
      </div>
    </div>
  )
}

