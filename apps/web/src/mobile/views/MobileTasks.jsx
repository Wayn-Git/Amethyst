import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { api, copyText, openUrl } from '../../api.js'
import './mobileTasks.css'

/* Helper date formatting and checks */
function parseDate(val) {
  if (!val) return null
  const d = new Date(val.replace(' ', 'T'))
  return Number.isNaN(d.getTime()) ? null : d
}

function formatDateLabel(val) {
  const d = parseDate(val)
  if (!d) return ''
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function formatTimeLabel(val) {
  const d = parseDate(val)
  if (!d) return ''
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

function isOverdue(task) {
  if (!task.due_at || task.status === 'done' || task.status === 'completed') return false
  const due = parseDate(task.due_at)
  if (!due) return false
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const dueDate = new Date(due.getFullYear(), due.getMonth(), due.getDate())
  return dueDate < today
}

function isDueToday(task) {
  if (!task.due_at) return false
  const due = parseDate(task.due_at)
  if (!due) return false
  const now = new Date()
  return due.toDateString() === now.toDateString()
}

function isDueTomorrow(task) {
  if (!task.due_at) return false
  const due = parseDate(task.due_at)
  if (!due) return false
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  return due.toDateString() === tomorrow.toDateString()
}

function isTaskInMyDay(task, myDayListId) {
  if (!task) return false
  if (task.my_day_date) return true
  if (myDayListId && Number(task.list_id) === Number(myDayListId)) return true
  if (Array.isArray(task.external_categories) && task.external_categories.includes('My Day')) return true
  return false
}

export default function MobileTasks() {
  // Navigation Screens: 'home' | 'my_day' | 'planned' | 'important' | 'tasks_list' | 'custom_list' | 'connect_ms'
  const [screen, setScreen] = useState('home')
  const [activeListId, setActiveListId] = useState(null)
  const [activeListName, setActiveListName] = useState('')

  // Data State
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [lastSyncText, setLastSyncText] = useState('Synced just now')
  const [counts, setCounts] = useState({
    my_day: 0,
    important: 0,
    planned: 0,
    all: 0,
    completed: 0,
  })
  const [lists, setLists] = useState([])
  const [myDayListId, setMyDayListId] = useState(null)
  const [connected, setConnected] = useState(false)
  const [tasks, setTasks] = useState([])
  const [allTasks, setAllTasks] = useState([])

  // Modal / Sheet States
  const [selectedTask, setSelectedTask] = useState(null)
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [showAddTask, setShowAddTask] = useState(false)
  const [showDuePicker, setShowDuePicker] = useState(false)
  const [duePickerMode, setDuePickerMode] = useState('add') // 'add' | 'edit'

  // Search & Filter
  const [searchQuery, setSearchQuery] = useState('')
  const [showSearch, setShowSearch] = useState(false)
  const [sortMode, setSortMode] = useState('default') // 'default' | 'importance' | 'due' | 'alpha'
  const [showCompleted, setShowCompleted] = useState(false)
  const [plannedFilter, setPlannedFilter] = useState('all') // 'all' | 'overdue' | 'today' | 'tomorrow'

  // Add Task Form State
  const [newTitle, setNewTitle] = useState('')
  const [newInMyDay, setNewInMyDay] = useState(false)
  const [newImportant, setNewImportant] = useState(false)
  const [newDueAt, setNewDueAt] = useState(null)
  const [newDueHint, setNewDueHint] = useState(null)
  const [newReminder, setNewReminder] = useState(null)
  const [newRepeat, setNewRepeat] = useState('Never')
  const [newListId, setNewListId] = useState(null)
  const [newListName, setNewListName] = useState('Tasks')

  // Due Date Picker State
  const [calendarMonth, setCalendarMonth] = useState(new Date())
  const [tempSelectedDate, setTempSelectedDate] = useState(null)

  // Microsoft Device Code Flow
  const [deviceFlow, setDeviceFlow] = useState(null)
  const [connecting, setConnecting] = useState(false)
  const [codeCopied, setCodeCopied] = useState(false)
  const pollTimerRef = useRef(null)

  // Current formatted date for My Day
  const todayFormatted = useMemo(() => {
    return new Date().toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
    })
  }, [])

  /* -------------------------------------------------------------------------
     Data Fetching
     ------------------------------------------------------------------------- */
  const loadBucketsAndLists = useCallback(async () => {
    try {
      const res = await api.taskBuckets()
      if (res) {
        setCounts({
          my_day: res.buckets?.my_day || 0,
          important: res.buckets?.important || 0,
          planned: res.buckets?.planned || 0,
          all: res.buckets?.all || 0,
          completed: res.buckets?.completed || 0,
        })
        setLists(Array.isArray(res.lists) ? res.lists : [])
        setMyDayListId(res.my_day_list_id || null)
        setConnected(Boolean(res.connected))
      }
    } catch (err) {
      console.warn('[MobileTasks] loadBucketsAndLists failed:', err.message)
    }
  }, [])

  const loadTasksForScreen = useCallback(async () => {
    setLoading(true)
    try {
      let params = { limit: 200 }
      if (screen === 'my_day') {
        params.bucket = 'my_day'
      } else if (screen === 'planned') {
        params.bucket = 'planned'
      } else if (screen === 'important') {
        params.bucket = 'important'
      } else if (screen === 'tasks_list') {
        params.bucket = 'all'
      } else if (screen === 'custom_list' && activeListId) {
        params.listId = activeListId
      } else {
        params.bucket = 'all'
      }

      const res = await api.tasks(params)
      const list = Array.isArray(res) ? res : res?.tasks || []
      setTasks(list)

      // Also refresh background pool of all tasks for suggestions
      const allRes = await api.tasks({ bucket: 'all', limit: 300 })
      if (Array.isArray(allRes)) {
        setAllTasks(allRes)
      }
    } catch (err) {
      console.warn('[MobileTasks] loadTasks failed:', err.message)
    } finally {
      setLoading(false)
    }
  }, [screen, activeListId])

  useEffect(() => {
    loadBucketsAndLists()
    loadTasksForScreen()
  }, [loadBucketsAndLists, loadTasksForScreen])

  /* -------------------------------------------------------------------------
     Sync Actions
     ------------------------------------------------------------------------- */
  const handleSync = async () => {
    setSyncing(true)
    try {
      await api.syncTasks?.()
      await loadBucketsAndLists()
      await loadTasksForScreen()
      setLastSyncText('Synced just now')
    } catch (err) {
      console.warn('[MobileTasks] sync failed:', err.message)
    } finally {
      setSyncing(false)
    }
  }

  /* -------------------------------------------------------------------------
     Task Mutations (Toggle Complete, Star, My Day, Delete)
     ------------------------------------------------------------------------- */
  const toggleTask = async (task, e) => {
    e?.stopPropagation()
    const isDone = task.status === 'done' || task.status === 'completed'
    const nextStatus = isDone ? 'todo' : 'done'

    // Optimistic update
    setTasks((prev) =>
      prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t))
    )
    if (selectedTask?.id === task.id) {
      setSelectedTask((prev) => (prev ? { ...prev, status: nextStatus } : null))
    }

    try {
      await api.updateTask(task.id, { status: nextStatus })
      loadBucketsAndLists()
    } catch (err) {
      console.error('[MobileTasks] toggle failed:', err.message)
      loadTasksForScreen()
    }
  }

  const toggleStar = async (task, e) => {
    e?.stopPropagation()
    const nextImportant = !task.important

    // Optimistic update
    setTasks((prev) =>
      prev.map((t) => (t.id === task.id ? { ...t, important: nextImportant } : t))
    )
    if (selectedTask?.id === task.id) {
      setSelectedTask((prev) => (prev ? { ...prev, important: nextImportant } : null))
    }

    try {
      await api.updateTask(task.id, { important: nextImportant })
      loadBucketsAndLists()
    } catch (err) {
      console.error('[MobileTasks] star failed:', err.message)
      loadTasksForScreen()
    }
  }

  const toggleTaskInMyDay = async (task, e) => {
    e?.stopPropagation()
    const currentlyInMyDay = isTaskInMyDay(task, myDayListId)
    const nextInMyDay = !currentlyInMyDay

    // Optimistic update
    setTasks((prev) =>
      prev.map((t) =>
        t.id === task.id
          ? {
              ...t,
              my_day_date: nextInMyDay ? new Date().toISOString().slice(0, 10) : null,
            }
          : t
      )
    )
    if (selectedTask?.id === task.id) {
      setSelectedTask((prev) =>
        prev
          ? {
              ...prev,
              my_day_date: nextInMyDay ? new Date().toISOString().slice(0, 10) : null,
            }
          : null
      )
    }

    try {
      await api.updateTask(task.id, { add_to_my_day: nextInMyDay })
      loadBucketsAndLists()
      loadTasksForScreen()
    } catch (err) {
      console.error('[MobileTasks] my_day toggle failed:', err.message)
      loadTasksForScreen()
    }
  }

  const deleteTask = async (taskId) => {
    try {
      await api.deleteTask(taskId)
      setTasks((prev) => prev.filter((t) => t.id !== taskId))
      setSelectedTask(null)
      loadBucketsAndLists()
    } catch (err) {
      console.error('[MobileTasks] delete failed:', err.message)
    }
  }

  /* -------------------------------------------------------------------------
     Subtask (Checklist) Mutations
     ------------------------------------------------------------------------- */
  const toggleStep = async (stepId) => {
    if (!selectedTask) return
    const curSteps = Array.isArray(selectedTask.checklist_items)
      ? selectedTask.checklist_items
      : []
    const updated = curSteps.map((s) =>
      s.id === stepId ? { ...s, isChecked: !s.isChecked } : s
    )
    setSelectedTask((prev) => ({ ...prev, checklist_items: updated }))
    setTasks((prev) =>
      prev.map((t) => (t.id === selectedTask.id ? { ...t, checklist_items: updated } : t))
    )

    try {
      await api.updateTask(selectedTask.id, { checklist_items: updated })
    } catch (err) {
      console.error('[MobileTasks] step update failed:', err.message)
    }
  }

  const addStep = async (text) => {
    if (!selectedTask || !text.trim()) return
    const curSteps = Array.isArray(selectedTask.checklist_items)
      ? selectedTask.checklist_items
      : []
    const newStep = {
      id: `step_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      displayName: text.trim(),
      isChecked: false,
    }
    const updated = [...curSteps, newStep]
    setSelectedTask((prev) => ({ ...prev, checklist_items: updated }))
    setTasks((prev) =>
      prev.map((t) => (t.id === selectedTask.id ? { ...t, checklist_items: updated } : t))
    )

    try {
      await api.updateTask(selectedTask.id, { checklist_items: updated })
    } catch (err) {
      console.error('[MobileTasks] step add failed:', err.message)
    }
  }

  const deleteStep = async (stepId) => {
    if (!selectedTask) return
    const curSteps = Array.isArray(selectedTask.checklist_items)
      ? selectedTask.checklist_items
      : []
    const updated = curSteps.filter((s) => s.id !== stepId)
    setSelectedTask((prev) => ({ ...prev, checklist_items: updated }))
    setTasks((prev) =>
      prev.map((t) => (t.id === selectedTask.id ? { ...t, checklist_items: updated } : t))
    )

    try {
      await api.updateTask(selectedTask.id, { checklist_items: updated })
    } catch (err) {
      console.error('[MobileTasks] step delete failed:', err.message)
    }
  }

  /* -------------------------------------------------------------------------
     Add Task Submission
     ------------------------------------------------------------------------- */
  const submitAddTask = async (e) => {
    e?.preventDefault()
    const cleanTitle = newTitle.trim()
    if (!cleanTitle) return

    try {
      const payload = {
        title: cleanTitle,
        add_to_my_day: newInMyDay || screen === 'my_day',
        important: newImportant,
        due_at: newDueAt,
        due_date_hint: newDueHint,
        reminder_hint: newReminder,
        list: newListName || 'Tasks',
      }
      await api.createTask(payload)
      setShowAddTask(false)
      setNewTitle('')
      setNewInMyDay(false)
      setNewImportant(false)
      setNewDueAt(null)
      setNewDueHint(null)
      setNewReminder(null)

      await loadBucketsAndLists()
      await loadTasksForScreen()
    } catch (err) {
      console.error('[MobileTasks] create task failed:', err.message)
    }
  }

  /* -------------------------------------------------------------------------
     Suggestions Computations & Actions
     ------------------------------------------------------------------------- */
  const suggestions = useMemo(() => {
    const pool = allTasks.filter(
      (t) => t.status !== 'done' && t.status !== 'completed' && !isTaskInMyDay(t, myDayListId)
    )
    const dueTomorrow = pool.filter((t) => isDueTomorrow(t))
    const fromLists = pool.filter((t) => !isDueTomorrow(t) && !isDueToday(t))
    return {
      dueTomorrow,
      fromLists: fromLists.slice(0, 10),
      totalCount: dueTomorrow.length + fromLists.slice(0, 10).length,
    }
  }, [allTasks, myDayListId])

  const addSuggestionToMyDay = async (task) => {
    try {
      await api.updateTask(task.id, { add_to_my_day: true })
      setAllTasks((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, my_day_date: new Date().toISOString() } : t))
      )
      loadBucketsAndLists()
      if (screen === 'my_day') loadTasksForScreen()
    } catch (err) {
      console.error('[MobileTasks] add suggestion failed:', err.message)
    }
  }

  const addAllSuggestionsToMyDay = async () => {
    const items = [...suggestions.dueTomorrow, ...suggestions.fromLists]
    setShowSuggestions(false)
    try {
      await Promise.allSettled(
        items.map((t) => api.updateTask(t.id, { add_to_my_day: true }))
      )
      loadBucketsAndLists()
      loadTasksForScreen()
    } catch (err) {
      console.error('[MobileTasks] add all failed:', err.message)
    }
  }

  /* -------------------------------------------------------------------------
     Due Date Picker Actions
     ------------------------------------------------------------------------- */
  const handleSaveDueDate = () => {
    if (duePickerMode === 'add') {
      if (tempSelectedDate) {
        const dateStr = tempSelectedDate.toISOString().slice(0, 10)
        setNewDueAt(`${dateStr} 18:00:00`)
      } else {
        setNewDueAt(null)
      }
    } else if (duePickerMode === 'edit' && selectedTask) {
      if (tempSelectedDate) {
        const dateStr = tempSelectedDate.toISOString().slice(0, 10)
        const dueVal = `${dateStr} 18:00:00`
        setSelectedTask((prev) => ({ ...prev, due_at: dueVal }))
        api.updateTask(selectedTask.id, { due_at: dueVal }).then(() => {
          loadBucketsAndLists()
          loadTasksForScreen()
        })
      } else {
        setSelectedTask((prev) => ({ ...prev, due_at: null }))
        api.updateTask(selectedTask.id, { clear_due: true }).then(() => {
          loadBucketsAndLists()
          loadTasksForScreen()
        })
      }
    }
    setShowDuePicker(false)
  }

  /* -------------------------------------------------------------------------
     Microsoft Device Code Flow Handlers
     ------------------------------------------------------------------------- */
  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  const startPolling = useCallback((flow) => {
    stopPolling()
    const startTime = Date.now()
    const maxDuration = (flow.expiresIn || 900) * 1000

    pollTimerRef.current = setInterval(async () => {
      if (Date.now() - startTime > maxDuration) {
        stopPolling()
        setDeviceFlow(null)
        setConnecting(false)
        return
      }

      try {
        const pollRes = await api.get(`/auth/microsoft/device/poll/${flow.deviceCode}`)
        if (pollRes?.connected || pollRes?.access_token) {
          stopPolling()
          setDeviceFlow(null)
          setConnecting(false)
          setConnected(true)
          setScreen('home')
          await loadBucketsAndLists()
          await loadTasksForScreen()
        } else if (pollRes?.status === 'expired' || pollRes?.status === 'failed') {
          stopPolling()
          setDeviceFlow(null)
          setConnecting(false)
        }
      } catch {}
    }, (flow.interval || 4) * 1000)
  }, [stopPolling, loadBucketsAndLists, loadTasksForScreen])

  const handleStartDeviceLogin = async () => {
    try {
      setConnecting(true)
      const res = await api.post('/auth/microsoft/device/start')
      if (res?.user_code || res?.userCode) {
        const flow = {
          userCode: res.user_code || res.userCode,
          deviceCode: res.device_code || res.deviceCode,
          verificationUri: res.verification_uri || res.verificationUri || 'https://microsoft.com/devicelogin',
          expiresIn: res.expires_in || 900,
          interval: res.interval || 4,
        }
        setDeviceFlow(flow)
        await copyText(flow.userCode)
        setCodeCopied(true)
        setTimeout(() => setCodeCopied(false), 3000)
        startPolling(flow)
      }
    } catch (err) {
      console.warn('[MobileTasks] device start failed:', err.message)
      setConnecting(false)
    }
  }

  /* -------------------------------------------------------------------------
     Progress calculations for My Day
     ------------------------------------------------------------------------- */
  const myDayStats = useMemo(() => {
    const myDayTasks = tasks.filter((t) => isTaskInMyDay(t, myDayListId))
    const total = myDayTasks.length
    const done = myDayTasks.filter((t) => t.status === 'done' || t.status === 'completed').length
    const left = Math.max(0, total - done)
    const percent = total > 0 ? Math.round((done / total) * 100) : 0
    return { total, done, left, percent, items: myDayTasks }
  }, [tasks, myDayListId])

  /* -------------------------------------------------------------------------
     Planned grouping
     ------------------------------------------------------------------------- */
  const plannedGroups = useMemo(() => {
    let pool = tasks.filter((t) => t.due_at || t.scheduled_at)

    if (plannedFilter === 'overdue') {
      pool = pool.filter((t) => isOverdue(t))
    } else if (plannedFilter === 'today') {
      pool = pool.filter((t) => isDueToday(t))
    } else if (plannedFilter === 'tomorrow') {
      pool = pool.filter((t) => isDueTomorrow(t))
    }

    const earlier = pool.filter((t) => isOverdue(t))
    const today = pool.filter((t) => isDueToday(t))
    const tomorrow = pool.filter((t) => isDueTomorrow(t))
    const later = pool.filter((t) => !isOverdue(t) && !isDueToday(t) && !isDueTomorrow(t))

    return { earlier, today, tomorrow, later, totalCount: pool.length }
  }, [tasks, plannedFilter])

  /* -------------------------------------------------------------------------
     Filtered / Sorted tasks for current screen
     ------------------------------------------------------------------------- */
  const displayTasks = useMemo(() => {
    let list = [...tasks]
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim()
      list = list.filter(
        (t) =>
          (t.title && t.title.toLowerCase().includes(q)) ||
          (t.notes && t.notes.toLowerCase().includes(q))
      )
    }

    if (!showCompleted) {
      list = list.filter((t) => t.status !== 'done' && t.status !== 'completed')
    }

    if (sortMode === 'importance') {
      list.sort((a, b) => (b.important ? 1 : 0) - (a.important ? 1 : 0))
    } else if (sortMode === 'due') {
      list.sort((a, b) => (a.due_at || '9999').localeCompare(b.due_at || '9999'))
    } else if (sortMode === 'alpha') {
      list.sort((a, b) => (a.title || '').localeCompare(b.title || ''))
    }

    return list
  }, [tasks, searchQuery, showCompleted, sortMode])

  /* =========================================================================
     RENDER SECTION
     ========================================================================= */
  return (
    <div className="crt-scr">
      {/* ---------------------------------------------------------------------
         SCREEN 1: Tasks Home
         --------------------------------------------------------------------- */}
      {screen === 'home' && (
        <div className="crt-pg">
          {/* Top Bar: Cloud Relay Pill + Search & Settings */}
          <div className="crt-top">
            <div className="crt-pill">
              <span className="crt-dot" />
              Cloud Relay
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                aria-label="Search"
                className="crt-ibtn"
                onClick={() => setShowSearch((prev) => !prev)}
              >
                <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="7" />
                  <path d="M20 20l-3.5-3.5" />
                </svg>
              </button>
              <button
                type="button"
                aria-label="Settings"
                className="crt-ibtn"
                onClick={() => setScreen('connect_ms')}
              >
                <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
                  <circle cx="16" cy="7" r="2" />
                  <circle cx="8" cy="17" r="2" />
                </svg>
              </button>
            </div>
          </div>

          {/* Search Bar Input (if opened) */}
          {showSearch && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              style={{ marginTop: 10 }}
            >
              <input
                type="text"
                value={searchQuery}
                placeholder="Search all tasks…"
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  width: '100%',
                  height: 44,
                  padding: '0 16px',
                  borderRadius: 22,
                  border: '1px solid #EDEDF1',
                  background: '#fff',
                  fontSize: 15,
                  outline: 'none',
                  boxSizing: 'border-box',
                }}
              />
            </motion.div>
          )}

          {/* Title & Sync Status */}
          <div style={{ marginTop: 12 }}>
            <h1 className="crt-h1">Tasks</h1>
            <button
              type="button"
              className="crt-sub"
              style={{
                marginTop: 4,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                border: 0,
                background: 'transparent',
                cursor: 'pointer',
                padding: 0,
              }}
              onClick={handleSync}
            >
              <svg
                className={`crt-i crt-i16 ${syncing ? 'crt-dot' : ''}`}
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8M3 21v-5h5M21 3v5h-5" />
              </svg>
              <span>{connected ? `Synced with Microsoft To Do, ${lastSyncText}` : 'Local storage · Tap to sync'}</span>
            </button>
          </div>

          {/* 4 Smart Buckets Bento Grid */}
          <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
            {/* 1. My Day */}
            <button
              type="button"
              className="crt-card"
              style={{ padding: 14, minHeight: 96, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', border: 0, textAlign: 'left', cursor: 'pointer' }}
              onClick={() => setScreen('my_day')}
            >
              <div style={{ width: '100%', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                <span className="crt-tile" style={{ background: '#FFF1CC', color: '#8F5A00' }}>
                  <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
                  </svg>
                </span>
                <span className="crt-num">{counts.my_day}</span>
              </div>
              <span className="crt-lbl">My Day</span>
            </button>

            {/* 2. Important */}
            <button
              type="button"
              className="crt-card"
              style={{ padding: 14, minHeight: 96, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', border: 0, textAlign: 'left', cursor: 'pointer' }}
              onClick={() => setScreen('important')}
            >
              <div style={{ width: '100%', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                <span className="crt-tile" style={{ background: '#FFE4EC', color: '#B0124F' }}>
                  <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <polygon points="12 2.5 15 9 22 9.8 16.8 14.6 18.2 21.5 12 18 5.8 21.5 7.2 14.6 2 9.8 9" />
                  </svg>
                </span>
                <span className="crt-num">{counts.important}</span>
              </div>
              <span className="crt-lbl">Important</span>
            </button>

            {/* 3. Planned */}
            <button
              type="button"
              className="crt-card"
              style={{ padding: 14, minHeight: 96, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', border: 0, textAlign: 'left', cursor: 'pointer' }}
              onClick={() => setScreen('planned')}
            >
              <div style={{ width: '100%', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                <span className="crt-tile" style={{ background: '#DDF3F0', color: '#00695C' }}>
                  <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="4.5" width="18" height="16.5" rx="3" />
                    <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
                  </svg>
                </span>
                <span className="crt-num">{counts.planned}</span>
              </div>
              <span className="crt-lbl">Planned</span>
            </button>

            {/* 4. Assigned to me */}
            <button
              type="button"
              className="crt-card"
              style={{ padding: 14, minHeight: 96, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', border: 0, textAlign: 'left', cursor: 'pointer' }}
              onClick={() => {}}
            >
              <div style={{ width: '100%', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                <span className="crt-tile" style={{ background: '#E3F5E4', color: '#276B2B' }}>
                  <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="8" r="4" />
                    <path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" />
                  </svg>
                </span>
                <span className="crt-num" style={{ color: '#6B6B73' }}>0</span>
              </div>
              <span className="crt-lbl">Assigned to me</span>
            </button>
          </div>

          {/* Full-width Tasks Card */}
          <button
            type="button"
            className="crt-card"
            style={{
              marginTop: 10,
              width: '100%',
              minHeight: 64,
              padding: '0 16px',
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              border: 0,
              cursor: 'pointer',
              textAlign: 'left',
            }}
            onClick={() => setScreen('tasks_list')}
          >
            <span className="crt-tile" style={{ background: '#E3EEFD', color: '#0B5FCC' }}>
              <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 11l9-8 9 8M5 9.5V21h14V9.5" />
              </svg>
            </span>
            <span className="crt-lbl" style={{ flex: 1 }}>Tasks</span>
            <span className="crt-num" style={{ fontSize: 22 }}>{counts.all}</span>
          </button>

          {/* Section: My lists */}
          <div className="crt-cap" style={{ marginTop: 22 }}>My lists</div>
          <div className="crt-card" style={{ marginTop: 8 }}>
            {lists.length === 0 ? (
              <div style={{ padding: '16px', color: '#8A8A94', fontSize: 14 }}>
                No custom lists yet.
              </div>
            ) : (
              lists.map((l) => {
                const isGroceries = l.name?.toLowerCase().includes('grocer')
                const isStarted = l.name?.toLowerCase().includes('started')
                return (
                  <button
                    key={l.id}
                    type="button"
                    className="crt-row"
                    onClick={() => {
                      setActiveListId(l.id)
                      setActiveListName(l.name)
                      setScreen('custom_list')
                    }}
                  >
                    <span
                      className="crt-tile"
                      style={{
                        background: isGroceries ? '#E2F7E4' : isStarted ? '#FEF3D6' : '#EEEEF3',
                        color: isGroceries ? '#1D7A27' : isStarted ? '#916000' : '#3C3C43',
                      }}
                    >
                      {isGroceries ? (
                        <svg className="crt-i" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                          <circle cx="9" cy="21" r="1" /><circle cx="20" cy="21" r="1" />
                          <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
                        </svg>
                      ) : isStarted ? (
                        <svg className="crt-i" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                          <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7" />
                        </svg>
                      ) : (
                        <svg className="crt-i" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                          <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
                        </svg>
                      )}
                    </span>
                    <span className="crt-lbl" style={{ flex: 1 }}>{l.name}</span>
                    <span className="crt-cnt">{l.open ?? 0}</span>
                  </button>
                )
              })
            )}
          </div>

          {/* Quick Connect banner if not connected */}
          {!connected && (
            <div
              className="crt-card"
              style={{
                marginTop: 14,
                padding: '14px 16px',
                background: '#E8F1FD',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: 14, color: '#0B6BDB' }}>Connect Microsoft To Do</div>
                <div style={{ fontSize: 12, color: '#4A4A52', marginTop: 2 }}>Sync your lists and reminders</div>
              </div>
              <button
                type="button"
                className="crt-btnp"
                style={{ height: 36, padding: '0 14px', fontSize: 13, borderRadius: 18 }}
                onClick={() => setScreen('connect_ms')}
              >
                Connect
              </button>
            </div>
          )}
        </div>
      )}

      {/* ---------------------------------------------------------------------
         SCREEN 2: My Day
         --------------------------------------------------------------------- */}
      {screen === 'my_day' && (
        <div className="crt-pg">
          {/* Header */}
          <div className="crt-top">
            <button
              type="button"
              aria-label="Back to Tasks"
              className="crt-ibtn"
              onClick={() => setScreen('home')}
            >
              <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M15 6l-6 6 6 6" />
              </svg>
            </button>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                aria-label="Sort"
                className="crt-ibtn"
                onClick={() => {
                  setSortMode((cur) =>
                    cur === 'default' ? 'importance' : cur === 'importance' ? 'due' : 'default'
                  )
                }}
                title={`Sort: ${sortMode}`}
              >
                <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                  <path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4" />
                </svg>
              </button>
              <button
                type="button"
                aria-label="More options"
                className="crt-ibtn"
                onClick={() => setShowCompleted((prev) => !prev)}
                title={showCompleted ? 'Hide completed' : 'Show completed'}
              >
                <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" stroke="none">
                  <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
                </svg>
              </button>
            </div>
          </div>

          {/* Hero Header */}
          <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 14 }}>
            <span className="crt-tile crt-tile-lg" style={{ background: '#FFF1CC', color: '#8F5A00' }}>
              <svg className="crt-i" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
              </svg>
            </span>
            <div>
              <h1 className="crt-h1">My Day</h1>
              <div className="crt-sub">{todayFormatted}</div>
            </div>
          </div>

          {/* Progress Card */}
          <div
            style={{
              marginTop: 16,
              background: '#111114',
              color: '#fff',
              borderRadius: 24,
              padding: '16px 20px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div>
              <div style={{ fontSize: 18, fontWeight: 800, letterSpacing: '-0.01em' }}>
                {myDayStats.left} left today
              </div>
              <div style={{ fontSize: 13, fontWeight: 500, color: '#8A8A94', marginTop: 2 }}>
                {myDayStats.done} of {myDayStats.total} done
              </div>
            </div>
            <div style={{ width: 100, height: 8, background: '#2C2C30', borderRadius: 4, overflow: 'hidden' }}>
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  background: '#fff',
                  borderRadius: 4,
                  transformOrigin: 'left',
                  transform: `scaleX(${Math.max(0, Math.min(100, myDayStats.percent)) / 100})`,
                  transition: 'transform 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
                }}
              />
            </div>
          </div>

          {/* Suggestions Banner Card */}
          {suggestions.totalCount > 0 && (
            <button
              type="button"
              className="crt-card"
              style={{
                marginTop: 10,
                width: '100%',
                padding: '12px 16px',
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                border: 0,
                textAlign: 'left',
                cursor: 'pointer',
              }}
              onClick={() => setShowSuggestions(true)}
            >
              <span className="crt-tile" style={{ background: '#FFF1CC', color: '#8F5A00' }}>
                <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                  <path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-7 7c0 2.5 1.5 4.5 2.5 5.5.5.5.5 1.5.5 2.5h8c0-1 0-2 .5-2.5 1-1 2.5-3 2.5-5.5a7 7 0 0 0-7-7z" />
                </svg>
              </span>
              <div style={{ flex: 1 }}>
                <div className="crt-lbl">Suggestions</div>
                <div className="crt-sub" style={{ fontSize: 13, marginTop: 1 }}>
                  {suggestions.totalCount} tasks you could plan for today
                </div>
              </div>
              <svg className="crt-i crt-i16" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8A8A94" strokeWidth="2">
                <path d="M9 6l6 6-6 6" />
              </svg>
            </button>
          )}

          {/* Section: To do */}
          <div className="crt-cap" style={{ marginTop: 20 }}>To do</div>
          <div className="crt-card" style={{ marginTop: 8 }}>
            {displayTasks.length === 0 ? (
              <div style={{ padding: '32px 16px', textAlign: 'center', color: '#8A8A94', fontSize: 14 }}>
                No tasks in My Day yet. Tap + to add one.
              </div>
            ) : (
              displayTasks.map((task) => {
                const isDone = task.status === 'done' || task.status === 'completed'
                const stepsCount = Array.isArray(task.checklist_items) ? task.checklist_items.length : 0
                const doneSteps = stepsCount > 0 ? task.checklist_items.filter((s) => s.isChecked).length : 0
                const overdue = isOverdue(task)

                return (
                  <div
                    key={task.id}
                    className="crt-tr"
                    onClick={() => setSelectedTask(task)}
                    style={{ cursor: 'pointer' }}
                  >
                    {/* Completion Ring Button */}
                    <button
                      type="button"
                      aria-label="Toggle task"
                      className={`crt-chk ${isDone ? 'is-done' : ''}`}
                      onClick={(e) => toggleTask(task, e)}
                    >
                      <span className="crt-chk-ring">
                        {isDone && (
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                            <path d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </span>
                    </button>

                    {/* Content */}
                    <div style={{ flex: 1, minWidth: 0, paddingTop: 4 }}>
                      <div
                        style={{
                          fontSize: 16,
                          fontWeight: 600,
                          color: isDone ? '#8A8A94' : '#111114',
                          textDecoration: isDone ? 'line-through' : 'none',
                          lineHeight: 1.3,
                        }}
                      >
                        {task.title}
                      </div>

                      {/* Meta Tags Row */}
                      <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 13, color: '#6B6B73' }}>
                        {task.reminder_at && (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 3, color: '#0B6BDB' }}>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M6 8a6 6 0 0 1 12 0c0 7 3 8.5 3 8.5H3S6 15 6 8M10 21h4" />
                            </svg>
                            {formatTimeLabel(task.reminder_at)}
                          </span>
                        )}

                        {stepsCount > 0 && (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
                            </svg>
                            {doneSteps}/{stepsCount}
                          </span>
                        )}

                        {task.list_name && task.list_name !== 'Tasks' && (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                            {task.list_name}
                          </span>
                        )}

                        {task.due_at && (
                          <span style={{ display: 'flex', alignItems: 'center', gap: 3, color: overdue ? '#B3261E' : '#6B6B73' }}>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <rect x="3" y="4.5" width="18" height="16.5" rx="3" />
                              <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
                            </svg>
                            {formatDateLabel(task.due_at)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Star Button */}
                    <button
                      type="button"
                      aria-label="Star task"
                      className={`crt-star-btn ${task.important ? 'is-active' : ''}`}
                      onClick={(e) => toggleStar(task, e)}
                    >
                      <svg width="18" height="18" viewBox="0 0 24 24" fill={task.important ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9">
                        <polygon points="12 2.5 15 9 22 9.8 16.8 14.6 18.2 21.5 12 18 5.8 21.5 7.2 14.6 2 9.8 9" />
                      </svg>
                    </button>
                  </div>
                )
              })
            )}
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------------------
         SCREEN 4: Planned
         --------------------------------------------------------------------- */}
      {screen === 'planned' && (
        <div className="crt-pg">
          {/* Top Bar */}
          <div className="crt-top">
            <div className="crt-pill">
              <span className="crt-dot" />
              Cloud Relay
            </div>
            <button
              type="button"
              aria-label="Settings"
              className="crt-ibtn"
              onClick={() => setScreen('connect_ms')}
            >
              <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
                <circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" />
              </svg>
            </button>
          </div>

          {/* Planned Header */}
          <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <button
                type="button"
                aria-label="Back"
                className="crt-ibtn"
                onClick={() => setScreen('home')}
              >
                <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M15 6l-6 6 6 6" />
                </svg>
              </button>
              <h1 className="crt-h1">Planned</h1>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="crt-ibtn" onClick={() => {}}>
                <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                  <path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4" />
                </svg>
              </button>
            </div>
          </div>

          {/* Filter Chips Horizontal Scroll */}
          <div className="crt-hs" style={{ margin: '14px -16px 0', padding: '0 16px', display: 'flex', gap: 8, overflowX: 'auto' }}>
            <button
              type="button"
              className={`crt-chip ${plannedFilter === 'all' ? 'on' : ''}`}
              onClick={() => setPlannedFilter('all')}
            >
              All {counts.planned}
            </button>
            <button
              type="button"
              className={`crt-chip ${plannedFilter === 'overdue' ? 'on' : ''}`}
              onClick={() => setPlannedFilter('overdue')}
            >
              Overdue {plannedGroups.earlier.length}
            </button>
            <button
              type="button"
              className={`crt-chip ${plannedFilter === 'today' ? 'on' : ''}`}
              onClick={() => setPlannedFilter('today')}
            >
              Today {plannedGroups.today.length}
            </button>
            <button
              type="button"
              className={`crt-chip ${plannedFilter === 'tomorrow' ? 'on' : ''}`}
              onClick={() => setPlannedFilter('tomorrow')}
            >
              Tomorrow {plannedGroups.tomorrow.length}
            </button>
          </div>

          {/* Sections */}
          {/* 1. Earlier / Overdue */}
          {plannedGroups.earlier.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 6px', fontWeight: 700, fontSize: 14, color: '#B3261E' }}>
                <span>Earlier</span>
                <span>{plannedGroups.earlier.length}</span>
              </div>
              <div className="crt-card" style={{ marginTop: 8 }}>
                {plannedGroups.earlier.map((task) => (
                  <div key={task.id} className="crt-tr" onClick={() => setSelectedTask(task)} style={{ cursor: 'pointer' }}>
                    <button type="button" className="crt-chk" onClick={(e) => toggleTask(task, e)}>
                      <span className="crt-chk-ring" />
                    </button>
                    <div style={{ flex: 1, paddingTop: 4 }}>
                      <div style={{ fontSize: 16, fontWeight: 600 }}>{task.title}</div>
                      <div style={{ marginTop: 4, display: 'flex', gap: 8, fontSize: 13, color: '#B3261E' }}>
                        <span>{task.list_name || 'Tasks'}</span>
                        <span>{formatDateLabel(task.due_at)}</span>
                      </div>
                    </div>
                    <button type="button" className={`crt-star-btn ${task.important ? 'is-active' : ''}`} onClick={(e) => toggleStar(task, e)}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill={task.important ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9">
                        <polygon points="12 2.5 15 9 22 9.8 16.8 14.6 18.2 21.5 12 18 5.8 21.5 7.2 14.6 2 9.8 9" />
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2. Today */}
          {plannedGroups.today.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 6px', fontWeight: 700, fontSize: 14 }}>
                <span>Today</span>
                <span>{plannedGroups.today.length}</span>
              </div>
              <div className="crt-card" style={{ marginTop: 8 }}>
                {plannedGroups.today.map((task) => (
                  <div key={task.id} className="crt-tr" onClick={() => setSelectedTask(task)} style={{ cursor: 'pointer' }}>
                    <button type="button" className="crt-chk" onClick={(e) => toggleTask(task, e)}>
                      <span className="crt-chk-ring" />
                    </button>
                    <div style={{ flex: 1, paddingTop: 4 }}>
                      <div style={{ fontSize: 16, fontWeight: 600 }}>{task.title}</div>
                      <div style={{ marginTop: 4, display: 'flex', gap: 8, fontSize: 13, color: '#6B6B73' }}>
                        <span>{task.list_name || 'Tasks'}</span>
                        {task.reminder_at && <span>{formatTimeLabel(task.reminder_at)}</span>}
                      </div>
                    </div>
                    <button type="button" className={`crt-star-btn ${task.important ? 'is-active' : ''}`} onClick={(e) => toggleStar(task, e)}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill={task.important ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9">
                        <polygon points="12 2.5 15 9 22 9.8 16.8 14.6 18.2 21.5 12 18 5.8 21.5 7.2 14.6 2 9.8 9" />
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3. Tomorrow */}
          {plannedGroups.tomorrow.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 6px', fontWeight: 700, fontSize: 14 }}>
                <span>Tomorrow</span>
                <span>{plannedGroups.tomorrow.length}</span>
              </div>
              <div className="crt-card" style={{ marginTop: 8 }}>
                {plannedGroups.tomorrow.map((task) => (
                  <div key={task.id} className="crt-tr" onClick={() => setSelectedTask(task)} style={{ cursor: 'pointer' }}>
                    <button type="button" className="crt-chk" onClick={(e) => toggleTask(task, e)}>
                      <span className="crt-chk-ring" />
                    </button>
                    <div style={{ flex: 1, paddingTop: 4 }}>
                      <div style={{ fontSize: 16, fontWeight: 600 }}>{task.title}</div>
                      <div style={{ marginTop: 4, display: 'flex', gap: 8, fontSize: 13, color: '#6B6B73' }}>
                        <span>{task.list_name || 'Tasks'}</span>
                      </div>
                    </div>
                    <button type="button" className={`crt-star-btn ${task.important ? 'is-active' : ''}`} onClick={(e) => toggleStar(task, e)}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill={task.important ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9">
                        <polygon points="12 2.5 15 9 22 9.8 16.8 14.6 18.2 21.5 12 18 5.8 21.5 7.2 14.6 2 9.8 9" />
                      </svg>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ---------------------------------------------------------------------
         SCREEN: Generic / Custom List / Important / Tasks
         --------------------------------------------------------------------- */}
      {(screen === 'custom_list' || screen === 'important' || screen === 'tasks_list') && (
        <div className="crt-pg">
          <div className="crt-top">
            <button
              type="button"
              aria-label="Back to Tasks"
              className="crt-ibtn"
              onClick={() => setScreen('home')}
            >
              <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M15 6l-6 6 6 6" />
              </svg>
            </button>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="crt-ibtn"
                onClick={() => setShowCompleted((prev) => !prev)}
                title={showCompleted ? 'Hide completed' : 'Show completed'}
              >
                <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" stroke="none">
                  <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
                </svg>
              </button>
            </div>
          </div>

          <div style={{ marginTop: 12 }}>
            <h1 className="crt-h1">
              {screen === 'important' ? 'Important' : screen === 'tasks_list' ? 'Tasks' : activeListName}
            </h1>
            <div className="crt-sub" style={{ marginTop: 4 }}>
              {displayTasks.length} {displayTasks.length === 1 ? 'task' : 'tasks'}
            </div>
          </div>

          <div className="crt-card" style={{ marginTop: 16 }}>
            {displayTasks.length === 0 ? (
              <div style={{ padding: '32px 16px', textAlign: 'center', color: '#8A8A94', fontSize: 14 }}>
                No tasks here yet.
              </div>
            ) : (
              displayTasks.map((task) => {
                const isDone = task.status === 'done' || task.status === 'completed'
                return (
                  <div key={task.id} className="crt-tr" onClick={() => setSelectedTask(task)} style={{ cursor: 'pointer' }}>
                    <button type="button" className={`crt-chk ${isDone ? 'is-done' : ''}`} onClick={(e) => toggleTask(task, e)}>
                      <span className="crt-chk-ring">
                        {isDone && (
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                            <path d="M5 13l4 4L19 7" />
                          </svg>
                        )}
                      </span>
                    </button>
                    <div style={{ flex: 1, minWidth: 0, paddingTop: 4 }}>
                      <div style={{ fontSize: 16, fontWeight: 600, textDecoration: isDone ? 'line-through' : 'none', color: isDone ? '#8A8A94' : '#111114' }}>
                        {task.title}
                      </div>
                      {task.due_at && (
                        <div style={{ marginTop: 4, fontSize: 13, color: isOverdue(task) ? '#B3261E' : '#6B6B73' }}>
                          {formatDateLabel(task.due_at)}
                        </div>
                      )}
                    </div>
                    <button type="button" className={`crt-star-btn ${task.important ? 'is-active' : ''}`} onClick={(e) => toggleStar(task, e)}>
                      <svg width="18" height="18" viewBox="0 0 24 24" fill={task.important ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9">
                        <polygon points="12 2.5 15 9 22 9.8 16.8 14.6 18.2 21.5 12 18 5.8 21.5 7.2 14.6 2 9.8 9" />
                      </svg>
                    </button>
                  </div>
                )
              })
            )}
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------------------
         SCREEN 8: Connect Microsoft To Do
         --------------------------------------------------------------------- */}
      {screen === 'connect_ms' && (
        <div className="crt-pg">
          <div className="crt-top">
            <div className="crt-pill">
              <span className="crt-dot" />
              Cloud Relay
            </div>
            <button type="button" className="crt-ibtn" onClick={() => setScreen('home')}>
              <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>

          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: '0.08em', color: '#6B6B73', textTransform: 'uppercase' }}>
              {new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
            </div>
            <h1 className="crt-h1" style={{ fontSize: 36, marginTop: 2 }}>Tasks</h1>
          </div>

          {/* Hero Connect Card */}
          <div className="crt-card" style={{ marginTop: 14, padding: '22px 20px 20px', borderRadius: 28 }}>
            <span style={{ width: 56, height: 56, borderRadius: '50%', background: '#E8F1FD', color: '#0B6BDB', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="9" />
                <path d="M8 12.5l3 3 5-6" />
              </svg>
            </span>

            <div style={{ marginTop: 16, fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.2 }}>
              Connect Microsoft To Do
            </div>
            <div className="crt-sub" style={{ marginTop: 8, fontSize: 14, lineHeight: 1.45 }}>
              Bring in My Day, your lists, steps and reminders. Pick how you want to sync.
            </div>

            {/* Device Code View if flow active */}
            {deviceFlow ? (
              <div style={{ marginTop: 18, padding: 16, background: '#F7F7FA', borderRadius: 20 }}>
                <div style={{ fontSize: 13, color: '#6B6B73', fontWeight: 600 }}>Enter this code at microsoft.com/devicelogin:</div>
                <div style={{ marginTop: 10, fontSize: 26, fontWeight: 800, fontFamily: 'monospace', letterSpacing: 4, textAlign: 'center', color: '#0B6BDB' }}>
                  {deviceFlow.userCode}
                </div>
                <div style={{ marginTop: 14, display: 'flex', gap: 10 }}>
                  <button
                    type="button"
                    className="crt-btns"
                    style={{ flex: 1, height: 44, borderRadius: 22, fontSize: 13 }}
                    onClick={async () => {
                      await copyText(deviceFlow.userCode)
                      setCodeCopied(true)
                      setTimeout(() => setCodeCopied(false), 3000)
                    }}
                  >
                    {codeCopied ? '✓ Copied' : 'Copy code'}
                  </button>
                  <button
                    type="button"
                    className="crt-btnp"
                    style={{ flex: 1.4, height: 44, borderRadius: 22, fontSize: 13 }}
                    onClick={async () => {
                      await copyText(deviceFlow.userCode)
                      await openUrl('https://microsoft.com/devicelogin')
                    }}
                  >
                    Open Microsoft
                  </button>
                </div>
                <div style={{ marginTop: 10, fontSize: 12, textAlign: 'center', color: '#8A8A94' }}>
                  Waiting for login confirmation…
                </div>
              </div>
            ) : (
              <div style={{ marginTop: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
                {/* Option 1: Sync from PC */}
                <button
                  type="button"
                  className="crt-btnp"
                  style={{ height: 'auto', minHeight: 64, padding: '14px 18px', borderRadius: 22, justifyContent: 'flex-start', textAlign: 'left', gap: 14 }}
                  onClick={handleSync}
                >
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" />
                  </svg>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>Sync from PC</div>
                    <div style={{ fontSize: 13, opacity: 0.85, fontWeight: 500 }}>Uses your paired PC. Fastest option.</div>
                  </div>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                </button>

                {/* Option 2: Direct Device Login */}
                <button
                  type="button"
                  className="crt-btns"
                  style={{ height: 'auto', minHeight: 64, padding: '14px 18px', borderRadius: 22, justifyContent: 'flex-start', textAlign: 'left', gap: 14 }}
                  onClick={handleStartDeviceLogin}
                >
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
                  </svg>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>Sign in directly</div>
                    <div style={{ fontSize: 13, color: '#6B6B73', fontWeight: 500 }}>Use a Microsoft device code.</div>
                  </div>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8A8A94" strokeWidth="2">
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                </button>
              </div>
            )}
          </div>

          {/* WHAT SYNCS Grid */}
          <div className="crt-cap" style={{ marginTop: 22, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            What Syncs
          </div>
          <div style={{ marginTop: 10, display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
            {[
              { label: 'My Day', icon: 'sun' },
              { label: 'Important', icon: 'star' },
              { label: 'Planned', icon: 'calendar' },
              { label: 'Lists and groups', icon: 'folder' },
              { label: 'Steps and notes', icon: 'list' },
              { label: 'Reminders', icon: 'bell' },
            ].map((item) => (
              <div
                key={item.label}
                className="crt-card"
                style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 10, borderRadius: 18 }}
              >
                <span className="crt-tile" style={{ width: 28, height: 28, borderRadius: 8, background: '#F2F2F7', color: '#111114' }}>
                  ✓
                </span>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{item.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Floating Action Button (FAB) on non-home/detail screens */}
      {screen !== 'connect_ms' && (
        <button
          type="button"
          aria-label="Add task"
          className="crt-fab"
          onClick={() => {
            setNewInMyDay(screen === 'my_day')
            setNewListName(activeListName || 'Tasks')
            setShowAddTask(true)
          }}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      )}

      {/* ---------------------------------------------------------------------
         SHEET 3: Suggestions Bottom Sheet (Page 3)
         --------------------------------------------------------------------- */}
      <AnimatePresence>
        {showSuggestions && (
          <>
            <motion.div
              className="crt-dim"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowSuggestions(false)}
            />
            <motion.div
              className="crt-sheet"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 460, damping: 42, mass: 0.9 }}
              style={{ top: 112 }}
            >
              <div className="crt-grab" />
              <div style={{ padding: '12px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span className="crt-tile" style={{ background: '#FFF1CC', color: '#8F5A00' }}>
                    <svg className="crt-i" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                      <path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-7 7c0 2.5 1.5 4.5 2.5 5.5.5.5.5 1.5.5 2.5h8c0-1 0-2 .5-2.5 1-1 2.5-3 2.5-5.5a7 7 0 0 0-7-7z" />
                    </svg>
                  </span>
                  <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>Suggestions</h2>
                </div>
                <button
                  type="button"
                  aria-label="Close"
                  className="crt-ibtn"
                  style={{ width: 36, height: 36 }}
                  onClick={() => setShowSuggestions(false)}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>

              <div style={{ padding: '0 20px 10px', fontSize: 13, color: '#6B6B73', lineHeight: 1.4 }}>
                Tasks that are due soon or sit in your other lists. Add the ones you want to focus on today.
              </div>

              {/* Scrollable Suggestions List */}
              <div className="crt-hs" style={{ flex: 1, overflowY: 'auto', padding: '0 20px 20px' }}>
                {/* Due Tomorrow Section */}
                {suggestions.dueTomorrow.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <div className="crt-cap" style={{ padding: 0 }}>Due tomorrow</div>
                    <div className="crt-card" style={{ marginTop: 8 }}>
                      {suggestions.dueTomorrow.map((item) => (
                        <div key={item.id} className="crt-row" style={{ minHeight: 60 }}>
                          <div style={{ flex: 1 }}>
                            <div style={{ fontWeight: 600, fontSize: 15 }}>{item.title}</div>
                            <div style={{ fontSize: 13, color: '#6B6B73', marginTop: 2 }}>
                              {item.list_name || 'Tasks'} · Tomorrow
                            </div>
                          </div>
                          <button
                            type="button"
                            aria-label="Add to My Day"
                            className="crt-ibtn"
                            style={{ width: 36, height: 36, background: '#E8F1FD', color: '#0B6BDB', boxShadow: 'none' }}
                            onClick={() => addSuggestionToMyDay(item)}
                          >
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <path d="M12 5v14M5 12h14" />
                            </svg>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* From your lists Section */}
                {suggestions.fromLists.length > 0 && (
                  <div style={{ marginTop: 16 }}>
                    <div className="crt-cap" style={{ padding: 0 }}>From your lists</div>
                    <div className="crt-card" style={{ marginTop: 8 }}>
                      {suggestions.fromLists.map((item) => (
                        <div key={item.id} className="crt-row" style={{ minHeight: 60 }}>
                          <div style={{ flex: 1 }}>
                            <div style={{ fontWeight: 600, fontSize: 15 }}>{item.title}</div>
                            <div style={{ fontSize: 13, color: '#6B6B73', marginTop: 2 }}>
                              {item.list_name || 'Tasks'}
                            </div>
                          </div>
                          <button
                            type="button"
                            aria-label="Add to My Day"
                            className="crt-ibtn"
                            style={{ width: 36, height: 36, background: '#E8F1FD', color: '#0B6BDB', boxShadow: 'none' }}
                            onClick={() => addSuggestionToMyDay(item)}
                          >
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                              <path d="M12 5v14M5 12h14" />
                            </svg>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Bottom Buttons */}
              <div style={{ padding: '16px 20px', borderTop: '1px solid #EEEEF2', display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="crt-btns"
                  style={{ flex: 1 }}
                  onClick={() => setShowSuggestions(false)}
                >
                  Not now
                </button>
                <button
                  type="button"
                  className="crt-btnp"
                  style={{ flex: 1.4 }}
                  onClick={addAllSuggestionsToMyDay}
                >
                  + Add all {suggestions.totalCount}
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* ---------------------------------------------------------------------
         SHEET 5: Add Task Bottom Sheet (Page 5)
         --------------------------------------------------------------------- */}
      <AnimatePresence>
        {showAddTask && (
          <>
            <motion.div
              className="crt-dim"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowAddTask(false)}
            />
            <motion.form
              className="crt-sheet"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 460, damping: 42, mass: 0.9 }}
              style={{ padding: '0 20px 24px' }}
              onSubmit={submitAddTask}
            >
              <div className="crt-grab" />

              {/* Input Row */}
              <div style={{ marginTop: 16, display: 'flex', alignItems: 'center', gap: 12, minHeight: 48 }}>
                <span style={{ width: 24, height: 24, borderRadius: '50%', border: '2px solid #8A8A94', flex: 'none' }} />
                <input
                  type="text"
                  autoFocus
                  placeholder="Add a task"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: 48,
                    border: 0,
                    outline: 'none',
                    background: 'transparent',
                    fontSize: 20,
                    fontWeight: 700,
                    letterSpacing: '-0.01em',
                    color: '#111114',
                  }}
                />
              </div>

              {/* Quick Options Chips */}
              <div className="crt-hs" style={{ margin: '8px -20px 0', padding: '0 20px', display: 'flex', gap: 8, overflowX: 'auto' }}>
                <button
                  type="button"
                  className={`crt-chip ${newInMyDay ? 'on' : ''}`}
                  onClick={() => setNewInMyDay((prev) => !prev)}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2" />
                  </svg>
                  Add to My Day
                </button>
                <button
                  type="button"
                  className={`crt-chip ${newImportant ? 'on' : ''}`}
                  onClick={() => setNewImportant((prev) => !prev)}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill={newImportant ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
                    <polygon points="12 2.5 15 9 22 9.8 16.8 14.6 18.2 21.5 12 18 5.8 21.5 7.2 14.6 2 9.8 9" />
                  </svg>
                  Important
                </button>
              </div>

              {/* Due Date Chips */}
              <div className="crt-cap" style={{ marginTop: 18, padding: 0 }}>Due</div>
              <div className="crt-hs" style={{ margin: '8px -20px 0', padding: '0 20px', display: 'flex', gap: 8, overflowX: 'auto' }}>
                <button
                  type="button"
                  className={`crt-chip ${newDueHint === 'today' ? 'on' : ''}`}
                  onClick={() => {
                    const d = new Date()
                    setNewDueAt(`${d.toISOString().slice(0, 10)} 18:00:00`)
                    setNewDueHint('today')
                  }}
                >
                  Today
                </button>
                <button
                  type="button"
                  className={`crt-chip ${newDueHint === 'tomorrow' ? 'on' : ''}`}
                  onClick={() => {
                    const d = new Date()
                    d.setDate(d.getDate() + 1)
                    setNewDueAt(`${d.toISOString().slice(0, 10)} 18:00:00`)
                    setNewDueHint('tomorrow')
                  }}
                >
                  Tomorrow
                </button>
                <button
                  type="button"
                  className={`crt-chip ${newDueHint === 'next_week' ? 'on' : ''}`}
                  onClick={() => {
                    const d = new Date()
                    d.setDate(d.getDate() + 7)
                    setNewDueAt(`${d.toISOString().slice(0, 10)} 18:00:00`)
                    setNewDueHint('next_week')
                  }}
                >
                  Next week
                </button>
                <button
                  type="button"
                  className={`crt-chip ${newDueAt && !newDueHint ? 'on' : ''}`}
                  onClick={() => {
                    setDuePickerMode('add')
                    setShowDuePicker(true)
                  }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <rect x="3" y="4.5" width="18" height="16.5" rx="3" />
                    <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
                  </svg>
                  {newDueAt ? formatDateLabel(newDueAt) : 'Pick a date'}
                </button>
              </div>

              {/* Detail Properties Rows */}
              <div className="crt-card" style={{ marginTop: 18, borderRadius: 20, background: '#F7F7FA', boxShadow: 'none' }}>
                <button
                  type="button"
                  className="crt-row"
                  onClick={() => {
                    setNewReminder((prev) => (prev ? null : 'Today, 6:30 PM'))
                  }}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#4A4A52" strokeWidth="1.9">
                    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 8.5 3 8.5H3S6 15 6 8M10 21h4" />
                  </svg>
                  <span className="crt-lbl" style={{ flex: 1 }}>Remind me</span>
                  <span className="crt-cnt">{newReminder || 'Never'}</span>
                </button>

                <button
                  type="button"
                  className="crt-row"
                  onClick={() => {
                    setNewRepeat((prev) => (prev === 'Never' ? 'Daily' : prev === 'Daily' ? 'Weekly' : 'Never'))
                  }}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#4A4A52" strokeWidth="1.9">
                    <path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" />
                  </svg>
                  <span className="crt-lbl" style={{ flex: 1 }}>Repeat</span>
                  <span className="crt-cnt">{newRepeat}</span>
                </button>

                <button
                  type="button"
                  className="crt-row"
                  onClick={() => {
                    // Cycle through available lists
                    if (lists.length > 0) {
                      const idx = lists.findIndex((l) => l.name === newListName)
                      const next = lists[(idx + 1) % lists.length]
                      setNewListName(next.name)
                      setNewListId(next.id)
                    }
                  }}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#4A4A52" strokeWidth="1.9">
                    <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
                  </svg>
                  <span className="crt-lbl" style={{ flex: 1 }}>List</span>
                  <span className="crt-cnt">{newListName}</span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8A8A94" strokeWidth="2">
                    <path d="M9 6l6 6-6 6" />
                  </svg>
                </button>
              </div>

              {/* Action Buttons */}
              <div style={{ marginTop: 18, display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="crt-btns"
                  style={{ flex: 1 }}
                  onClick={() => setShowAddTask(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="crt-btnp"
                  style={{ flex: 1.4 }}
                  disabled={!newTitle.trim()}
                >
                  + Add task
                </button>
              </div>
            </motion.form>
          </>
        )}
      </AnimatePresence>

      {/* ---------------------------------------------------------------------
         SHEET 6: Due Date Picker (Page 6)
         --------------------------------------------------------------------- */}
      <AnimatePresence>
        {showDuePicker && (
          <>
            <motion.div
              className="crt-dim"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowDuePicker(false)}
            />
            <motion.div
              className="crt-sheet"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 460, damping: 42, mass: 0.9 }}
              style={{ top: 80 }}
            >
              <div className="crt-grab" />
              <div style={{ padding: '8px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>Due date</h2>
                <button
                  type="button"
                  aria-label="Close"
                  className="crt-ibtn"
                  style={{ width: 36, height: 36 }}
                  onClick={() => setShowDuePicker(false)}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>

              <div className="crt-hs" style={{ flex: 1, overflowY: 'auto', padding: '12px 20px 16px' }}>
                {/* Quick Chips */}
                <div className="crt-hs" style={{ margin: '0 -20px', padding: '0 20px', display: 'flex', gap: 8, overflowX: 'auto' }}>
                  <button
                    type="button"
                    className="crt-chip"
                    onClick={() => {
                      setTempSelectedDate(new Date())
                    }}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    className="crt-chip"
                    onClick={() => {
                      const d = new Date()
                      d.setDate(d.getDate() + 1)
                      setTempSelectedDate(d)
                    }}
                  >
                    Tomorrow
                  </button>
                  <button
                    type="button"
                    className="crt-chip"
                    onClick={() => {
                      const d = new Date()
                      d.setDate(d.getDate() + 7)
                      setTempSelectedDate(d)
                    }}
                  >
                    Next week
                  </button>
                </div>

                {/* Calendar Month & Controls */}
                <div style={{ marginTop: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 17, fontWeight: 700 }}>
                    {calendarMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="crt-ibtn"
                      style={{ width: 36, height: 36 }}
                      onClick={() => {
                        const m = new Date(calendarMonth)
                        m.setMonth(m.getMonth() - 1)
                        setCalendarMonth(m)
                      }}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M15 6l-6 6 6 6" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      className="crt-ibtn"
                      style={{ width: 36, height: 36 }}
                      onClick={() => {
                        const m = new Date(calendarMonth)
                        m.setMonth(m.getMonth() + 1)
                        setCalendarMonth(m)
                      }}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M9 6l6 6-6 6" />
                      </svg>
                    </button>
                  </div>
                </div>

                {/* Day of Week Header */}
                <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', textAlign: 'center', fontSize: 12, fontWeight: 600, color: '#6B6B73' }}>
                  <span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span>
                </div>

                {/* Calendar Days Grid */}
                <div style={{ marginTop: 8, display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '4px 2px' }}>
                  {(() => {
                    const year = calendarMonth.getFullYear()
                    const month = calendarMonth.getMonth()
                    const firstDayIdx = (new Date(year, month, 1).getDay() + 6) % 7 // Monday = 0
                    const totalDays = new Date(year, month + 1, 0).getDate()
                    const todayDate = new Date()

                    const cells = []
                    for (let i = 0; i < firstDayIdx; i++) {
                      cells.push(<div key={`blank-${i}`} />)
                    }
                    for (let day = 1; day <= totalDays; day++) {
                      const thisDate = new Date(year, month, day)
                      const isToday = thisDate.toDateString() === todayDate.toDateString()
                      const isSelected = tempSelectedDate && thisDate.toDateString() === tempSelectedDate.toDateString()

                      cells.push(
                        <button
                          key={day}
                          type="button"
                          className={`crt-cell ${isSelected ? 's' : isToday ? 't' : ''}`}
                          onClick={() => setTempSelectedDate(thisDate)}
                        >
                          {day}
                        </button>
                      )
                    }
                    return cells
                  })()}
                </div>
              </div>

              {/* Footer Buttons */}
              <div style={{ padding: '16px 20px', borderTop: '1px solid #EEEEF2', display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="crt-btns"
                  style={{ flex: 1 }}
                  onClick={() => {
                    setTempSelectedDate(null)
                    handleSaveDueDate()
                  }}
                >
                  Clear
                </button>
                <button
                  type="button"
                  className="crt-btnp"
                  style={{ flex: 1.4 }}
                  onClick={handleSaveDueDate}
                >
                  ✓ Save
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* ---------------------------------------------------------------------
         SCREEN 7: Task Details (Page 7)
         --------------------------------------------------------------------- */}
      <AnimatePresence>
        {selectedTask && (
          <motion.div
            className="crt-scr"
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 60 }}
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 420, damping: 40, mass: 0.9 }}
          >
            <div className="crt-pg">
              {/* Header */}
              <div className="crt-top">
                <button
                  type="button"
                  aria-label="Back"
                  className="crt-ibtn"
                  onClick={() => setSelectedTask(null)}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M15 6l-6 6 6 6" />
                  </svg>
                </button>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    aria-label="Share task"
                    className="crt-ibtn"
                    onClick={async () => {
                      if (navigator.share) {
                        navigator.share({ title: selectedTask.title }).catch(() => {})
                      } else {
                        await copyText(selectedTask.title)
                      }
                    }}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                      <path d="M12 15V3M7.5 7.5L12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    aria-label="Delete task"
                    className="crt-ibtn"
                    style={{ color: '#B3261E' }}
                    onClick={() => deleteTask(selectedTask.id)}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />
                    </svg>
                  </button>
                </div>
              </div>

              {/* Main Card: Title, Checkbox, Star & Steps */}
              <div className="crt-card" style={{ marginTop: 12 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, padding: '12px 14px' }}>
                  <button
                    type="button"
                    aria-label="Toggle completed"
                    className={`crt-chk ${selectedTask.status === 'done' || selectedTask.status === 'completed' ? 'is-done' : ''}`}
                    onClick={(e) => toggleTask(selectedTask, e)}
                  >
                    <span className="crt-chk-ring">
                      {(selectedTask.status === 'done' || selectedTask.status === 'completed') && (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                          <path d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </span>
                  </button>
                  <input
                    type="text"
                    value={selectedTask.title || ''}
                    onChange={(e) => {
                      const val = e.target.value
                      setSelectedTask((prev) => ({ ...prev, title: val }))
                    }}
                    onBlur={() => {
                      api.updateTask(selectedTask.id, { title: selectedTask.title })
                    }}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      border: 0,
                      outline: 'none',
                      background: 'transparent',
                      fontSize: 20,
                      fontWeight: 700,
                      lineHeight: 1.25,
                      letterSpacing: '-0.01em',
                      color: selectedTask.status === 'done' ? '#8A8A94' : '#111114',
                      textDecoration: selectedTask.status === 'done' ? 'line-through' : 'none',
                    }}
                  />
                  <button
                    type="button"
                    aria-label="Star task"
                    className={`crt-star-btn ${selectedTask.important ? 'is-active' : ''}`}
                    onClick={(e) => toggleStar(selectedTask, e)}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill={selectedTask.important ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.9">
                      <polygon points="12 2.5 15 9 22 9.8 16.8 14.6 18.2 21.5 12 18 5.8 21.5 7.2 14.6 2 9.8 9" />
                    </svg>
                  </button>
                </div>

                {/* Steps / Subtasks list */}
                {Array.isArray(selectedTask.checklist_items) &&
                  selectedTask.checklist_items.map((step) => (
                    <div key={step.id} className="crt-st">
                      <button
                        type="button"
                        aria-label="Toggle step"
                        className="crt-sb"
                        onClick={() => toggleStep(step.id)}
                      >
                        <span className={`crt-chk-ring ${step.isChecked ? 'is-done' : ''}`} style={{ width: 20, height: 20 }}>
                          {step.isChecked && (
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                              <path d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                        </span>
                      </button>
                      <span
                        style={{
                          flex: 1,
                          fontSize: 15,
                          fontWeight: 500,
                          textDecoration: step.isChecked ? 'line-through' : 'none',
                          color: step.isChecked ? '#8A8A94' : '#111114',
                        }}
                      >
                        {step.displayName}
                      </span>
                      <button
                        type="button"
                        aria-label="Delete step"
                        className="crt-x"
                        onClick={() => deleteStep(step.id)}
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M6 6l12 12M18 6L6 18" />
                        </svg>
                      </button>
                    </div>
                  ))}

                {/* Add Step Input Form */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const input = e.target.elements.stepInput
                    addStep(input.value)
                    input.value = ''
                  }}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 14px', borderTop: '1px solid #EEEEF2', minHeight: 48 }}
                >
                  <span style={{ color: '#0B6BDB', display: 'flex', alignItems: 'center' }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  </span>
                  <input
                    name="stepInput"
                    placeholder="Add step"
                    style={{ flex: 1, border: 0, outline: 'none', background: 'transparent', fontSize: 15, fontWeight: 500, height: 44 }}
                  />
                </form>
              </div>

              {/* Properties Card */}
              <div className="crt-card" style={{ marginTop: 12 }}>
                {/* Added to My Day row */}
                <button
                  type="button"
                  className="crt-row"
                  style={{ color: isTaskInMyDay(selectedTask, myDayListId) ? '#0B6BDB' : '#4A4A52' }}
                  onClick={(e) => toggleTaskInMyDay(selectedTask, e)}
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <circle cx="12" cy="12" r="4" />
                    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
                  </svg>
                  <span className="crt-lbl" style={{ flex: 1 }}>
                    {isTaskInMyDay(selectedTask, myDayListId) ? 'Added to My Day' : 'Add to My Day'}
                  </span>
                  {isTaskInMyDay(selectedTask, myDayListId) && (
                    <span className="crt-x">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M6 6l12 12M18 6L6 18" />
                      </svg>
                    </span>
                  )}
                </button>

                {/* Remind me row */}
                <button
                  type="button"
                  className="crt-row"
                  style={{ color: selectedTask.reminder_at ? '#0B6BDB' : '#4A4A52' }}
                  onClick={() => {
                    if (selectedTask.reminder_at) {
                      api.updateTask(selectedTask.id, { clear_reminder: true }).then(() => {
                        setSelectedTask((prev) => ({ ...prev, reminder_at: null }))
                      })
                    } else {
                      const d = new Date()
                      d.setHours(18, 30, 0, 0)
                      api.updateTask(selectedTask.id, { reminder_at: d.toISOString().slice(0, 19).replace('T', ' ') }).then(() => {
                        setSelectedTask((prev) => ({ ...prev, reminder_at: d.toISOString() }))
                      })
                    }
                  }}
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 8.5 3 8.5H3S6 15 6 8M10 21h4" />
                  </svg>
                  <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <span className="crt-lbl">Remind me</span>
                    {selectedTask.reminder_at && (
                      <span style={{ fontSize: 13, fontWeight: 500 }}>{formatTimeLabel(selectedTask.reminder_at)}</span>
                    )}
                  </span>
                  {selectedTask.reminder_at && (
                    <span className="crt-x">
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M6 6l12 12M18 6L6 18" />
                      </svg>
                    </span>
                  )}
                </button>

                {/* Due date row */}
                <button
                  type="button"
                  className="crt-row"
                  style={{ color: selectedTask.due_at ? '#0B6BDB' : '#4A4A52' }}
                  onClick={() => {
                    setDuePickerMode('edit')
                    setTempSelectedDate(selectedTask.due_at ? parseDate(selectedTask.due_at) : new Date())
                    setShowDuePicker(true)
                  }}
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <rect x="3" y="4.5" width="18" height="16.5" rx="3" />
                    <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
                  </svg>
                  <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <span className="crt-lbl">Due date</span>
                    {selectedTask.due_at && (
                      <span style={{ fontSize: 13, fontWeight: 500 }}>{formatDateLabel(selectedTask.due_at)}</span>
                    )}
                  </span>
                  <span className="crt-x">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M9 6l6 6-6 6" />
                    </svg>
                  </span>
                </button>

                {/* Repeat row */}
                <button type="button" className="crt-row" style={{ color: '#4A4A52' }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <path d="M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" />
                  </svg>
                  <span className="crt-lbl" style={{ flex: 1, fontWeight: 500 }}>Repeat</span>
                  <span className="crt-x">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M9 6l6 6-6 6" />
                    </svg>
                  </span>
                </button>

                {/* List selector row */}
                <button type="button" className="crt-row" style={{ color: '#4A4A52' }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
                  </svg>
                  <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <span className="crt-lbl" style={{ fontWeight: 500, color: '#111114' }}>List</span>
                    <span className="crt-sub">{selectedTask.list_name || 'Tasks'}</span>
                  </span>
                  <span className="crt-x">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M9 6l6 6-6 6" />
                    </svg>
                  </span>
                </button>

                {/* Add file row */}
                <button
                  type="button"
                  className="crt-row"
                  style={{ color: '#4A4A52' }}
                  onClick={() => {
                    const input = document.createElement('input')
                    input.type = 'file'
                    input.onchange = async (e) => {
                      const file = e.target.files?.[0]
                      if (file) {
                        try {
                          await api.upload?.(file)
                        } catch (err) {
                          console.warn('Upload failed:', err.message)
                        }
                      }
                    }
                    input.click()
                  }}
                >
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <path d="M21 11.5l-8.6 8.6a5 5 0 0 1-7-7L14 4.5a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4L15 7.5" />
                  </svg>
                  <span className="crt-lbl" style={{ flex: 1, fontWeight: 500 }}>Add file</span>
                </button>
              </div>

              {/* Note Card */}
              <div className="crt-card" style={{ marginTop: 12, padding: '14px 20px' }}>
                <label className="crt-cap" htmlFor="task-note" style={{ display: 'block', padding: 0 }}>Note</label>
                <textarea
                  id="task-note"
                  placeholder="Add a note"
                  value={selectedTask.notes || ''}
                  onChange={(e) => {
                    const val = e.target.value
                    setSelectedTask((prev) => ({ ...prev, notes: val }))
                  }}
                  onBlur={() => {
                    api.updateTask(selectedTask.id, { notes: selectedTask.notes })
                  }}
                  style={{
                    marginTop: 6,
                    width: '100%',
                    height: 72,
                    border: 0,
                    outline: 'none',
                    resize: 'none',
                    background: 'transparent',
                    fontSize: 15,
                    lineHeight: 1.45,
                    color: '#111114',
                  }}
                />
              </div>

              {/* Footer: Created date & Delete Trash Button */}
              <div
                style={{
                  marginTop: 24,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '12px 6px',
                }}
              >
                <span className="crt-sub" style={{ fontSize: 13 }}>
                  Created {selectedTask.created_at ? formatDateLabel(selectedTask.created_at) : 'recently'}
                </span>
                <button
                  type="button"
                  aria-label="Delete task"
                  className="crt-ibtn"
                  style={{ color: '#B3261E' }}
                  onClick={() => deleteTask(selectedTask.id)}
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />
                  </svg>
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
