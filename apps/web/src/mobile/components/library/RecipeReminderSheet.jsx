import { useState, useMemo, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { api } from '../../../api.js'

function formatOptionDate(date) {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const dayName = days[date.getDay()]
  const dayNum = date.getDate()
  const monthName = months[date.getMonth()]
  let hours = date.getHours()
  const ampm = hours >= 12 ? 'PM' : 'AM'
  hours = hours % 12 || 12
  const mins = String(date.getMinutes()).padStart(2, '0')
  return `${dayName} ${dayNum} ${monthName} · ${hours}:${mins} ${ampm}`
}

function getReminderPresets() {
  const now = new Date()

  // 1. Tomorrow morning 09:00
  const tomMorning = new Date(now)
  tomMorning.setDate(tomMorning.getDate() + 1)
  tomMorning.setHours(9, 0, 0, 0)

  // 2. Tomorrow evening 18:00
  const tomEvening = new Date(now)
  tomEvening.setDate(tomEvening.getDate() + 1)
  tomEvening.setHours(18, 0, 0, 0)

  // 3. This weekend: Saturday 10:00
  const weekend = new Date(now)
  const daysUntilSat = (6 - weekend.getDay() + 7) % 7 || 7
  weekend.setDate(weekend.getDate() + daysUntilSat)
  weekend.setHours(10, 0, 0, 0)

  // 4. Next week: Next Monday 09:00
  const nextMonday = new Date(now)
  const daysUntilMon = (1 - nextMonday.getDay() + 7) % 7 || 7
  nextMonday.setDate(nextMonday.getDate() + daysUntilMon)
  nextMonday.setHours(9, 0, 0, 0)

  return [
    {
      id: 'tom_evening',
      title: 'Tomorrow evening',
      time: '18:00',
      date: tomEvening,
      sublabel: formatOptionDate(tomEvening),
      suggested: true,
    },
    {
      id: 'weekend',
      title: 'This weekend',
      time: 'Sat 10:00',
      date: weekend,
      sublabel: formatOptionDate(weekend),
      suggested: false,
    },
    {
      id: 'tom_morning',
      title: 'Tomorrow morning',
      time: '09:00',
      date: tomMorning,
      sublabel: formatOptionDate(tomMorning),
      suggested: false,
    },
    {
      id: 'next_week',
      title: 'Next week',
      time: 'Mon 09:00',
      date: nextMonday,
      sublabel: formatOptionDate(nextMonday),
      suggested: false,
    },
  ]
}

export default function RecipeReminderSheet({
  open,
  item,
  onClose,
  onSaved,
  showToast,
}) {
  const [mode, setMode] = useState('cook') // 'cook' | 'shop'
  const [selectedId, setSelectedId] = useState('tom_evening')
  const [customDate, setCustomDate] = useState('')
  const [customActive, setCustomActive] = useState(false)
  const [addToCalendar, setAddToCalendar] = useState(false)
  const [saving, setSaving] = useState(false)

  const slots = useMemo(() => getReminderPresets(), [])
  const hasExistingReminder = Boolean(item?.remind_at)

  useEffect(() => {
    if (open) {
      setSelectedId('tom_evening')
      setCustomActive(false)
      setCustomDate('')
      setSaving(false)
    }
  }, [open])

  if (!open || !item) return null

  const recipeTitle = item.title || 'Recipe'

  const handleSelectSlot = (id) => {
    setSelectedId(id)
    setCustomActive(false)
  }

  const handleCustomToggle = () => {
    setCustomActive(true)
    setSelectedId(null)
    if (!customDate) {
      const defaultNext = new Date()
      defaultNext.setDate(defaultNext.getDate() + 1)
      defaultNext.setHours(18, 0, 0, 0)
      const localIso = new Date(defaultNext.getTime() - defaultNext.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16)
      setCustomDate(localIso)
    }
  }

  const primarySlot = selectedId ? slots.find((s) => s.id === selectedId) : null
  const selectedDate = customActive && customDate
    ? new Date(customDate)
    : primarySlot?.date || slots[0].date

  const handleSaveReminder = async () => {
    if (saving || !selectedDate) return
    setSaving(true)

    try {
      const primaryIso = selectedDate.toISOString()
      const actionName = mode === 'cook' ? 'cook' : 'shop'

      // 1. Update library item with remind_at and remind_action
      await api.updateLibraryItem(item.id, {
        remind_at: primaryIso,
        remind_action: actionName,
      })

      // 2. If "Add to Calendar" checked, create task/reminder entries
      if (addToCalendar) {
        const taskTitle = mode === 'cook'
          ? `Cook: ${recipeTitle}`
          : `Shop ingredients for: ${recipeTitle}`
        await api.createTask({
          title: taskTitle,
          notes: `Recipe reminder for ${recipeTitle} (${item.url || ''})`,
          due_at: primaryIso,
          context: 'Recipe Reminder',
        }).catch(() => {})
      }

      // 3. Dispatch update event
      const updatedItem = {
        ...item,
        remind_at: primaryIso,
        remind_action: actionName,
      }
      window.dispatchEvent(
        new CustomEvent('amethyst:library:item-updated', { detail: updatedItem })
      )

      showToast?.(
        `Reminder set: ${mode === 'cook' ? 'To cook' : 'To shop'} on ${formatOptionDate(selectedDate)}!`,
        'success'
      )
      onSaved?.(updatedItem)
      onClose?.()
    } catch (err) {
      showToast?.(`Could not set reminder: ${err.message || err}`, 'error')
    } finally {
      setSaving(false)
    }
  }

  const handleClearReminder = async () => {
    try {
      await api.updateLibraryItem(item.id, {
        remind_at: null,
        remind_action: null,
      })
      const updatedItem = {
        ...item,
        remind_at: null,
        remind_action: null,
      }
      window.dispatchEvent(
        new CustomEvent('amethyst:library:item-updated', { detail: updatedItem })
      )
      showToast?.('Reminder removed', 'success')
      onSaved?.(updatedItem)
      onClose?.()
    } catch (err) {
      showToast?.(`Could not remove reminder: ${err.message || err}`, 'error')
    }
  }

  return (
    <AnimatePresence>
      <motion.div
        key="recipe-reminder-backdrop"
        style={{
          position: 'fixed',
          inset: 0,
          background: 'rgba(0, 0, 0, 0.55)',
          zIndex: 160,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
        }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose?.()
        }}
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Set reminder"
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'spring', damping: 32, stiffness: 360, mass: 0.8 }}
          style={{
            width: '100%',
            maxHeight: '90vh',
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            background: '#FFFFFF',
            color: '#0F172A',
            boxShadow: '0 -8px 36px rgba(0, 0, 0, 0.16)',
            display: 'flex',
            flexDirection: 'column',
            boxSizing: 'border-box',
            padding: '12px 20px calc(env(safe-area-inset-bottom, 0px) + 20px)',
            overflowY: 'auto',
            WebkitOverflowScrolling: 'touch',
          }}
        >
          {/* Top Grabber */}
          <div
            style={{
              width: 40,
              height: 4.5,
              borderRadius: 3,
              background: '#CBD5E1',
              margin: '0 auto 16px',
              flexShrink: 0,
            }}
          />

          {/* Title & Subtitle */}
          <div style={{ marginBottom: 18, display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                background: 'rgba(59, 130, 246, 0.10)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#2563EB',
                flexShrink: 0,
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                <path d="M13.73 21a2 2 0 0 1-3.46 0" />
              </svg>
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700, letterSpacing: '-0.02em', color: '#0F172A' }}>
                Set Reminder
              </h2>
              <p style={{ margin: '2px 0 0', fontSize: 14, color: '#64748B', maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                Remind me to {mode} · {recipeTitle}
              </p>
            </div>
          </div>

          {/* Segmented Control: [ To cook ] | [ To shop for it ] */}
          <div
            style={{
              display: 'flex',
              background: '#F1F5F9',
              borderRadius: 14,
              padding: 3,
              marginBottom: 16,
              boxSizing: 'border-box',
            }}
          >
            <button
              type="button"
              onClick={() => setMode('cook')}
              style={{
                flex: 1,
                height: 38,
                borderRadius: 11,
                border: 0,
                background: mode === 'cook' ? '#FFFFFF' : 'transparent',
                color: mode === 'cook' ? '#0F172A' : '#64748B',
                boxShadow: mode === 'cook' ? '0 1px 4px rgba(0, 0, 0, 0.08)' : 'none',
                fontSize: 14.5,
                fontWeight: mode === 'cook' ? 700 : 500,
                cursor: 'pointer',
                transition: 'all 0.16s ease',
              }}
            >
              To cook
            </button>
            <button
              type="button"
              onClick={() => setMode('shop')}
              style={{
                flex: 1,
                height: 38,
                borderRadius: 11,
                border: 0,
                background: mode === 'shop' ? '#FFFFFF' : 'transparent',
                color: mode === 'shop' ? '#0F172A' : '#64748B',
                boxShadow: mode === 'shop' ? '0 1px 4px rgba(0, 0, 0, 0.08)' : 'none',
                fontSize: 14.5,
                fontWeight: mode === 'shop' ? 700 : 500,
                cursor: 'pointer',
                transition: 'all 0.16s ease',
              }}
            >
              To shop for it
            </button>
          </div>

          {/* Presets List matching web LibraryReminderBanner */}
          <div
            style={{
              background: '#F8FAFC',
              borderRadius: 16,
              border: '1px solid #E2E8F0',
              overflow: 'hidden',
              marginBottom: 16,
            }}
          >
            {slots.map((slot, idx) => {
              const isChecked = selectedId === slot.id
              return (
                <div
                  key={slot.id}
                  onClick={() => handleSelectSlot(slot.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '14px 16px',
                    borderBottom: idx < slots.length - 1 ? '1px solid #E2E8F0' : '1px solid #E2E8F0',
                    background: isChecked ? 'rgba(59, 130, 246, 0.08)' : 'transparent',
                    cursor: 'pointer',
                    userSelect: 'none',
                    transition: 'background 0.14s ease',
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 15.5, fontWeight: isChecked ? 700 : 600, color: isChecked ? '#1E40AF' : '#0F172A' }}>
                        {slot.title}
                      </span>
                      {slot.suggested && (
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: '2px 7px',
                            borderRadius: 8,
                            background: 'rgba(59, 130, 246, 0.12)',
                            color: '#2563EB',
                          }}
                        >
                          Suggested
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 13, color: '#64748B', marginTop: 3 }}>
                      {slot.sublabel}
                    </div>
                  </div>

                  {/* Radio / Checkmark */}
                  <div
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 12,
                      border: isChecked ? 'none' : '2px solid #CBD5E1',
                      background: isChecked ? '#2563EB' : '#FFFFFF',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#FFFFFF',
                      flexShrink: 0,
                      marginLeft: 12,
                      transition: 'all 0.14s ease',
                    }}
                  >
                    {isChecked && (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </div>
                </div>
              )
            })}

            {/* Option: Pick custom date & time */}
            <div
              onClick={handleCustomToggle}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '14px 16px',
                background: customActive ? 'rgba(59, 130, 246, 0.08)' : 'transparent',
                cursor: 'pointer',
                userSelect: 'none',
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <span style={{ fontSize: 15.5, fontWeight: customActive ? 700 : 600, color: customActive ? '#1E40AF' : '#0F172A' }}>
                  Pick date & time
                </span>
                {customActive && customDate && (
                  <div style={{ fontSize: 13, color: '#2563EB', marginTop: 3 }}>
                    {formatOptionDate(new Date(customDate))}
                  </div>
                )}
              </div>

              <div
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 12,
                  border: customActive ? 'none' : '2px solid #CBD5E1',
                  background: customActive ? '#2563EB' : '#FFFFFF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#FFFFFF',
                  flexShrink: 0,
                  marginLeft: 12,
                  transition: 'all 0.14s ease',
                }}
              >
                {customActive && (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                )}
              </div>
            </div>

            {/* Custom Date Input Picker if active */}
            {customActive && (
              <div style={{ padding: '0 16px 14px' }}>
                <input
                  type="datetime-local"
                  value={customDate}
                  onChange={(e) => setCustomDate(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: '#FFFFFF',
                    border: '1px solid #CBD5E1',
                    color: '#0F172A',
                    fontSize: 14,
                    fontFamily: 'inherit',
                    outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            )}
          </div>

          {/* Add to Calendar Switch */}
          <div
            style={{
              background: '#F8FAFC',
              borderRadius: 16,
              border: '1px solid #E2E8F0',
              padding: '12px 16px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 20,
            }}
          >
            <div>
              <div style={{ fontSize: 15.5, fontWeight: 600, color: '#0F172A' }}>
                Add to Calendar
              </div>
              <div style={{ fontSize: 13, color: '#64748B', marginTop: 2 }}>
                Hold 30 minutes, {formatOptionDate(selectedDate)}
              </div>
            </div>

            {/* Toggle Switch */}
            <button
              type="button"
              role="switch"
              aria-checked={addToCalendar}
              onClick={() => setAddToCalendar((prev) => !prev)}
              style={{
                width: 48,
                height: 28,
                borderRadius: 14,
                border: 0,
                background: addToCalendar ? '#2563EB' : '#CBD5E1',
                padding: 2,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                transition: 'background 0.2s ease',
                outline: 'none',
                boxSizing: 'border-box',
              }}
            >
              <motion.div
                animate={{ x: addToCalendar ? 20 : 0 }}
                transition={{ type: 'spring', stiffness: 500, damping: 30 }}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 12,
                  background: '#FFFFFF',
                  boxShadow: '0 1px 4px rgba(0, 0, 0, 0.2)',
                }}
              />
            </button>
          </div>

          {/* Primary Action Button */}
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveReminder}
            style={{
              width: '100%',
              height: 48,
              borderRadius: 14,
              border: 0,
              background: '#2563EB',
              color: '#FFFFFF',
              fontSize: 16,
              fontWeight: 700,
              cursor: saving ? 'default' : 'pointer',
              opacity: saving ? 0.6 : 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: hasExistingReminder ? 10 : 8,
              boxShadow: '0 4px 14px rgba(37, 99, 235, 0.32)',
              transition: 'opacity 0.16s ease',
            }}
          >
            {saving ? 'Setting reminder…' : 'Set reminder'}
          </button>

          {/* Remove Reminder Button if already set */}
          {hasExistingReminder && (
            <button
              type="button"
              onClick={handleClearReminder}
              style={{
                width: '100%',
                height: 42,
                borderRadius: 12,
                border: '1px solid #FECACA',
                background: '#FEF2F2',
                color: '#DC2626',
                fontSize: 14,
                fontWeight: 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                marginBottom: 8,
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
              </svg>
              Remove reminder
            </button>
          )}

          {/* Subtext */}
          <p
            style={{
              margin: '4px 0 0',
              textAlign: 'center',
              fontSize: 12.5,
              color: 'var(--muted)',
            }}
          >
            You'll receive a notification on this device.
          </p>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  )
}
