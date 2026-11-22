import test from 'node:test'
import assert from 'node:assert/strict'

function parseDate(val) {
  if (!val) return null
  const d = new Date(val.replace(' ', 'T'))
  return Number.isNaN(d.getTime()) ? null : d
}

function isOverdue(task, refDate = new Date()) {
  if (!task.due_at || task.status === 'done' || task.status === 'completed') return false
  const due = parseDate(task.due_at)
  if (!due) return false
  const today = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate())
  const dueDate = new Date(due.getFullYear(), due.getMonth(), due.getDate())
  return dueDate < today
}

function isDueToday(task, refDate = new Date()) {
  if (!task.due_at) return false
  const due = parseDate(task.due_at)
  if (!due) return false
  return due.toDateString() === refDate.toDateString()
}

function isDueTomorrow(task, refDate = new Date()) {
  if (!task.due_at) return false
  const due = parseDate(task.due_at)
  if (!due) return false
  const tomorrow = new Date(refDate)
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

test('Mobile Tasks: accurately classifies overdue, today, and tomorrow tasks', () => {
  const ref = new Date('2026-11-19T12:00:00Z')

  const overdueTask = { title: 'LinkedIn Agent', due_at: '2026-08-24 18:00:00', status: 'todo' }
  const todayTask = { title: 'Study system design', due_at: '2026-11-19 18:30:00', status: 'todo' }
  const tomorrowTask = { title: 'RAG notes', due_at: '2026-11-20 09:00:00', status: 'todo' }
  const completedTask = { title: 'Old completed', due_at: '2026-08-24 18:00:00', status: 'done' }

  assert.equal(isOverdue(overdueTask, ref), true)
  assert.equal(isOverdue(todayTask, ref), false)
  assert.equal(isOverdue(completedTask, ref), false)

  assert.equal(isDueToday(todayTask, ref), true)
  assert.equal(isDueToday(overdueTask, ref), false)

  assert.equal(isDueTomorrow(tomorrowTask, ref), true)
  assert.equal(isDueTomorrow(todayTask, ref), false)
})

test('Mobile Tasks: identifies tasks in My Day via date, list_id, or external category', () => {
  const myDayListId = 42

  assert.equal(isTaskInMyDay({ my_day_date: '2026-11-19' }, myDayListId), true)
  assert.equal(isTaskInMyDay({ list_id: 42 }, myDayListId), true)
  assert.equal(isTaskInMyDay({ external_categories: ['Work', 'My Day'] }, myDayListId), true)
  assert.equal(isTaskInMyDay({ list_id: 99, my_day_date: null }, myDayListId), false)
})

test('Mobile Tasks: suggestions filters tasks due soon or in other lists', () => {
  const ref = new Date('2026-11-19T12:00:00Z')
  const myDayListId = 10

  const pool = [
    { id: 1, title: 'In My Day Already', my_day_date: '2026-11-19', status: 'todo' },
    { id: 2, title: 'Plan next week study', due_at: '2026-11-20 18:00:00', list_name: 'Tasks', status: 'todo' },
    { id: 3, title: 'Read RAG notes', due_at: '2026-11-20 18:00:00', list_name: 'Long Term', status: 'todo' },
    { id: 4, title: 'Review long-term goals', list_name: 'Long Term', status: 'todo' },
    { id: 5, title: 'Buy groceries', list_name: 'Groceries', status: 'todo' },
    { id: 6, title: 'Completed item', list_name: 'Tasks', status: 'done' },
  ]

  const eligible = pool.filter(
    (t) => t.status !== 'done' && t.status !== 'completed' && !isTaskInMyDay(t, myDayListId)
  )

  const dueTomorrow = eligible.filter((t) => isDueTomorrow(t, ref))
  const fromLists = eligible.filter((t) => !isDueTomorrow(t, ref) && !isDueToday(t, ref))

  assert.equal(dueTomorrow.length, 2)
  assert.deepEqual(dueTomorrow.map((t) => t.title), ['Plan next week study', 'Read RAG notes'])

  assert.equal(fromLists.length, 2)
  assert.deepEqual(fromLists.map((t) => t.title), ['Review long-term goals', 'Buy groceries'])
})

test('Mobile Tasks: calculates subtask steps completion ratio correctly', () => {
  const checklist = [
    { id: '1', displayName: 'Read attention notes', isChecked: true },
    { id: '2', displayName: 'Sketch architecture', isChecked: false },
    { id: '3', displayName: 'Write trade-offs', isChecked: false },
  ]

  const doneCount = checklist.filter((s) => s.isChecked).length
  assert.equal(doneCount, 1)
  assert.equal(checklist.length, 3)

  // Toggling step 2
  const updated = checklist.map((s) => (s.id === '2' ? { ...s, isChecked: true } : s))
  assert.equal(updated.filter((s) => s.isChecked).length, 2)
})
