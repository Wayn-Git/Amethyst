import { useEffect, useRef, useState } from 'react'
import { Bookmark, ChevronLeft, Heart, Inbox, Sparkles } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'

const COLORS = ['#0A5FE0', '#FF6A3D', '#4F46E5', '#0D9488', '#111318']
const ICONS = [
  { id: 'bookmark', label: 'Bookmark', Comp: Bookmark },
  { id: 'heart', label: 'Heart', Comp: Heart },
  { id: 'inbox', label: 'Inbox', Comp: Inbox },
  { id: 'sparkles', label: 'Sparkles', Comp: Sparkles },
]

export default function NewCollectionSheet({ existingCollections, onCreate, onCancel }) {
  const [name, setName] = useState('')
  const [color, setColor] = useState(COLORS[0])
  const [icon, setIcon] = useState('bookmark')
  const inputRef = useRef(null)

  useEffect(() => {
    inputRef.current?.focus?.()
  }, [])

  const trimmed = name.trim()
  const isDuplicate = (existingCollections || []).some(
    (col) => col.name.trim().toLowerCase() === trimmed.toLowerCase()
  )
  const canCreate = Boolean(trimmed) && !isDuplicate

  const handleSubmit = (e) => {
    e?.preventDefault?.()
    if (!canCreate) return
    onCreate({ name: trimmed, color, icon })
  }

  return (
    <div
      className="m2-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="New collection"
      data-screen="new-collection"
    >
      <div className="m2-sky m2-sky--sheet">
        <header className="m2-header">
          <AppButton variant="plain" className="m2-icon-btn" aria-label="Back" onClick={onCancel}>
            <ChevronLeft size={20} strokeWidth={2} />
          </AppButton>
          <div className="m2-header-text" style={{ textAlign: 'center' }}>
            <h1>New collection</h1>
            <p style={{ justifyContent: 'center' }}>Organize Library items</p>
          </div>
          <span style={{ width: 44, flex: 'none' }} aria-hidden="true" />
        </header>

        <form id="m2-new-collection-form" className="m2-scroll m2-scroll--sheet m2-scroll--overlay" onSubmit={handleSubmit}>
          <label htmlFor="m2-col-name" style={{ fontSize: 13, fontWeight: 600, color: '#3D4450' }}>
            Collection name
          </label>
          <Input
            id="m2-col-name"
            ref={inputRef}
            className="m2-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Weekend reading"
            aria-invalid={isDuplicate}
          />
          {isDuplicate && (
            <p role="alert" style={{ fontSize: 12, color: '#B42318', fontWeight: 600 }}>
              A collection named “{trimmed}” already exists.
            </p>
          )}

          <h2 className="m2-section-h2">Color</h2>
          <div style={{ display: 'flex', gap: 12, paddingTop: 4 }}>
            {COLORS.map((hex) => (
              <AppButton
                key={hex}
                variant="plain"
                aria-label={`Color ${hex}`}
                aria-pressed={color === hex}
                onClick={() => setColor(hex)}
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  background: hex,
                  boxShadow: color === hex ? '0 0 0 3px #FFFFFF, 0 0 0 5px #0A5FE0' : 'none',
                }}
              />
            ))}
          </div>

          <h2 className="m2-section-h2">Icon</h2>
          <div style={{ display: 'flex', gap: 10, paddingTop: 4 }}>
            {ICONS.map(({ id, label, Comp }) => {
              const selected = icon === id
              return (
                <AppButton
                  key={id}
                  variant="plain"
                  aria-label={label}
                  aria-pressed={selected}
                  onClick={() => setIcon(id)}
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 16,
                    background: selected ? '#EAF2FF' : '#F1F3F8',
                    color: selected ? '#0A5FE0' : '#5B6270',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Comp size={20} />
                </AppButton>
              )
            })}
          </div>
        </form>

        <footer className="m2-footer-actions">
          <AppButton variant="plain" className="m2-footer-btn m2-footer-btn--cancel" onClick={onCancel}>
            Cancel
          </AppButton>
          <AppButton
            variant="plain"
            className="m2-footer-btn m2-footer-btn--primary"
            disabled={!canCreate}
            onClick={handleSubmit}
          >
            Create
          </AppButton>
        </footer>
      </div>
    </div>
  )
}
