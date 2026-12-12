import { useEffect, useRef, useState } from 'react'
import { ChevronLeft } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'

export default function AddTaskSheet({ todoConnected, onSave, onCancel }) {
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [list, setList] = useState(todoConnected ? 'Microsoft To Do' : 'Local')
  const [duePreset, setDuePreset] = useState('Today') // 'Today' | 'Tomorrow' | 'Next week'
  const [dueDate, setDueDate] = useState('')
  const [priority, setPriority] = useState('medium') // 'low' | 'medium' | 'high'
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const titleRef = useRef(null)

  useEffect(() => {
    titleRef.current?.focus?.()
  }, [])

  const trimmed = title.trim()
  const isDirty = Boolean(trimmed || note.trim())

  const handleClose = () => {
    if (isDirty && !confirmDiscard) {
      setConfirmDiscard(true)
      return
    }
    onCancel()
  }

  const handleSubmit = (e) => {
    e?.preventDefault?.()
    if (!trimmed) return
    const dueLabel = dueDate || duePreset
    const bucket = duePreset === 'Today' && !dueDate ? 'today' : 'upcoming'
    onSave({
      title: trimmed,
      note: note.trim() || list,
      list,
      dueLabel,
      bucket,
      priority,
    })
  }

  return (
    <div
      className="m2-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="New task"
      data-screen="add-task"
    >
      <div className="m2-sky m2-sky--sheet">
        <header className="m2-header">
          <AppButton variant="plain" className="m2-icon-btn" aria-label="Back" onClick={handleClose}>
            <ChevronLeft size={20} strokeWidth={2} />
          </AppButton>
          <div className="m2-header-text" style={{ textAlign: 'center' }}>
            <h1>New task</h1>
            <p style={{ justifyContent: 'center' }}>{list}</p>
          </div>
          <span style={{ width: 44, flex: 'none' }} aria-hidden="true" />
        </header>

        <form className="m2-scroll m2-scroll--sheet m2-scroll--overlay" onSubmit={handleSubmit}>
          {confirmDiscard && (
            <div className="m2-status-card m2-status-card--warn" style={{ justifyContent: 'space-between' }}>
              <span>
                <b>Discard this task?</b>
                <span>Your draft has not been saved.</span>
              </span>
              <AppButton variant="plain" className="m2-row-action" style={{ color: '#B42318' }} onClick={onCancel}>
                Discard
              </AppButton>
            </div>
          )}

          <label htmlFor="m2-task-title" style={{ fontSize: 13, fontWeight: 600, color: '#3D4450' }}>
            Task title
          </label>
          <Input
            id="m2-task-title"
            ref={titleRef}
            className="m2-input"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value)
              setConfirmDiscard(false)
            }}
            placeholder="e.g. Review weekend notes"
          />

          <label htmlFor="m2-task-note" style={{ fontSize: 13, fontWeight: 600, color: '#3D4450' }}>
            Notes
          </label>
          <Input
            id="m2-task-note"
            className="m2-input"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional context or link"
          />

          <h2 className="m2-section-h2">List</h2>
          <div className="m2-seg">
            {(todoConnected ? ['Microsoft To Do', 'Local'] : ['Local']).map((itemList) => (
              <AppButton
                key={itemList}
                variant="plain"
                className={`m2-seg-btn${list === itemList ? ' is-active' : ''}`}
                onClick={() => setList(itemList)}
              >
                {itemList}
              </AppButton>
            ))}
          </div>

          <h2 className="m2-section-h2">Due date</h2>
          <div className="m2-seg">
            {['Today', 'Tomorrow', 'Next week'].map((preset) => (
              <AppButton
                key={preset}
                variant="plain"
                className={`m2-seg-btn${duePreset === preset && !dueDate ? ' is-active' : ''}`}
                onClick={() => {
                  setDuePreset(preset)
                  setDueDate('')
                }}
              >
                {preset}
              </AppButton>
            ))}
          </div>
          <Input
            type="date"
            aria-label="Pick due date"
            className="m2-input"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
          />

          <h2 className="m2-section-h2">Priority</h2>
          <div className="m2-seg">
            {['low', 'medium', 'high'].map((p) => (
              <AppButton
                key={p}
                variant="plain"
                className={`m2-seg-btn${priority === p ? ' is-active' : ''}`}
                style={{ textTransform: 'capitalize' }}
                onClick={() => setPriority(p)}
              >
                {p}
              </AppButton>
            ))}
          </div>
        </form>

        <footer className="m2-footer-actions">
          <AppButton variant="plain" className="m2-footer-btn m2-footer-btn--cancel" onClick={handleClose}>
            Cancel
          </AppButton>
          <AppButton
            variant="plain"
            className="m2-footer-btn m2-footer-btn--primary"
            disabled={!trimmed}
            onClick={handleSubmit}
          >
            Save
          </AppButton>
        </footer>
      </div>
    </div>
  )
}
