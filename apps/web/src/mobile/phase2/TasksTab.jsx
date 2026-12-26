import { useId, useState } from 'react'
import { motion } from 'framer-motion'
import {
  Code2,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Mail,
  Plane,
  Plus,
  Presentation,
  Receipt,
} from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import NovaMark from '../../components/NovaMark.jsx'
import { M_SPRING_PILL } from '../motionTokens.js'
import { AnimatedCheckSvg, EmptyStateCard } from '../phase5/StatePrimitives.jsx'
import { getTaskMetrics } from './phase2Data.js'

function TaskKindIcon({ kind }) {
  if (kind === 'code') return <Code2 size={18} strokeWidth={2} />
  if (kind === 'slides') return <Presentation size={18} strokeWidth={2} />
  if (kind === 'receipt') return <Receipt size={18} strokeWidth={2} />
  if (kind === 'plane') return <Plane size={18} strokeWidth={2} />
  if (kind === 'library') return <FolderOpen size={18} strokeWidth={2} />
  if (kind === 'message') return <Mail size={18} strokeWidth={2} />
  if (kind === 'photo') return <ImageIcon size={18} strokeWidth={2} />
  return <FileText size={18} strokeWidth={2} />
}

export default function TasksTab({ state, onToggleTask, onOpenAddTask }) {
  const pillId = useId()
  const [filter, setFilter] = useState('today') // 'today' | 'upcoming' | 'done'
  const tasks = state.tasks || []
  const { done, total } = getTaskMetrics(tasks)

  const visibleTasks = tasks.filter((task) => {
    if (filter === 'done') return task.done
    if (filter === 'upcoming') {
      return !task.done && (task.bucket === 'upcoming' || ['Fri', 'Sat', 'Sun', 'Next week'].includes(task.dueLabel))
    }
    return !task.done && task.bucket !== 'upcoming'
  })

  return (
    <div className="m2-sky m2-sky--tasks" data-screen="tasks">
      <header className="m2-header">
        <div className="m2-header-logo" aria-hidden="true">
          <NovaMark size={22} variant="white" />
        </div>
        <div className="m2-header-text">
          <h1>Tasks</h1>
          <p>{done} of {total} done today</p>
        </div>
        <AppButton variant="plain" className="m2-icon-btn" aria-label="Add task" onClick={onOpenAddTask}>
          <Plus size={20} strokeWidth={2.2} />
        </AppButton>
      </header>

      <main className="m2-scroll">
        <div style={{ textAlign: 'center', padding: '6px 0 16px', flex: 'none' }}>
          <p className="m2-hero-big m2-hero-big--tasks">
            {done}/{total}
          </p>
          <p className="m2-hero-sub m2-hero-sub--tasks">done today</p>
        </div>

        <div className="m2-seg" role="tablist" aria-label="Task buckets">
          {[
            { id: 'today', label: 'Today' },
            { id: 'upcoming', label: 'Upcoming' },
            { id: 'done', label: 'Done' },
          ].map((tab) => {
            const active = filter === tab.id
            return (
              <AppButton
                key={tab.id}
                variant="plain"
                role="tab"
                aria-selected={active}
                className={`m2-seg-btn has-motion-pill${active ? ' is-active' : ''}`}
                onClick={() => setFilter(tab.id)}
              >
                {active ? (
                  <motion.span layoutId={pillId} className="m2-seg-active-bg" aria-hidden="true" transition={M_SPRING_PILL} />
                ) : null}
                <span className="m2-seg-label">{tab.label}</span>
              </AppButton>
            )
          })}
        </div>

        {visibleTasks.length === 0 ? (
          filter === 'today' && (tasks.length === 0 || tasks.every((t) => t.done)) ? (
            <EmptyStateCard
              tone="success"
              icon="check"
              title="All tasks done"
              body="Nothing left for today."
              primaryLabel="Add task"
              onPrimary={onOpenAddTask}
            />
          ) : (
            <EmptyStateCard
              tone="info"
              icon="search"
              title={filter === 'done' ? 'No completed tasks yet' : 'No tasks match'}
              body={
                filter === 'done'
                  ? 'Complete a task in Today to track your progress.'
                  : 'No tasks match this filter.'
              }
              primaryLabel={filter === 'done' ? 'Add task' : 'Show Today'}
              onPrimary={filter === 'done' ? onOpenAddTask : () => setFilter('today')}
            />
          )
        ) : (
          <div className="m2-group">
            {visibleTasks.map((task) => (
              <div key={task.id} className="m2-row">
                <AppButton
                  variant="plain"
                  className="m2-task-check"
                  aria-label={task.done ? `Mark ${task.title} incomplete` : `Complete ${task.title}`}
                  onClick={() => onToggleTask(task.id)}
                >
                  <span className={`m2-task-circle${task.done ? ' is-done' : ''}`}>
                    {task.done && <AnimatedCheckSvg size={14} strokeWidth={3} duration={0.22} />}
                  </span>
                </AppButton>
                <span className="m2-row-ic" style={{ width: 32, height: 32, borderRadius: 16 }}>
                  <TaskKindIcon kind={task.kind} />
                </span>
                <span className="m2-row-copy">
                  <b style={task.done ? { textDecoration: 'line-through', color: '#5B6270' } : undefined}>
                    {task.title}
                  </b>
                  <span>{task.note}</span>
                </span>
                <span style={{ fontSize: 12, color: '#5B6270', flex: 'none' }}>{task.dueLabel}</span>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  )
}

