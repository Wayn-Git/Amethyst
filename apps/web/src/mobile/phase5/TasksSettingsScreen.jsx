import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { MicrosoftToDoIcon } from '../onboarding/OnbIcons.jsx'
import { Phase2Switch } from '../phase2/Phase2Primitives.jsx'
import { Phase3Segmented, Phase3SkyShell } from '../phase3/Phase3Chrome.jsx'
import { EmptyStateCard, ErrorStateCard } from './StatePrimitives.jsx'

export default function TasksSettingsScreen({
  todoConnected,
  tasksPrefs,
  onUpdateTasksPrefs,
  onConnectTodo,
  onSyncNow,
  onRequestDisconnectTodo,
  onBack,
  onToast,
  reducedMotion = false,
}) {
  const [syncing, setSyncing] = useState(false)
  const tokenExpired = Boolean(tasksPrefs?.tokenExpired)

  const handleSync = async () => {
    if (syncing || !todoConnected) return
    setSyncing(true)
    try {
      await onSyncNow?.()
      onToast({ message: 'Tasks synced with Microsoft To Do', tone: 'success' })
    } catch {
      onToast({ message: 'Task sync failed', tone: 'error' })
    } finally {
      setSyncing(false)
    }
  }

  return (
    <Phase3SkyShell
      title="Tasks"
      subtitle="Microsoft To Do"
      onBack={onBack}
      screenName="settings-tasks"
    >
      {tokenExpired && todoConnected ? (
        <ErrorStateCard
          title="Microsoft To Do needs reconnect"
          body="Your sign-in token expired."
          unchangedNote="Local tasks remain editable on this phone."
          primaryLabel="Reconnect"
          onPrimary={() => {
            onUpdateTasksPrefs({ tokenExpired: false })
            onToast({ message: 'Microsoft To Do reconnected', tone: 'success' })
          }}
          reducedMotion={reducedMotion}
        />
      ) : null}

      {!todoConnected ? (
        <EmptyStateCard
          tone="info"
          icon={<MicrosoftToDoIcon size={26} />}
          title="Use local tasks or connect"
          body="Tasks work offline on this phone. Connect Microsoft To Do anytime for two-way sync."
          primaryLabel="Connect Microsoft To Do"
          onPrimary={() => {
            onConnectTodo?.()
            onToast({ message: 'Microsoft To Do connected', tone: 'success' })
          }}
          secondaryLabel="Use local tasks"
          onSecondary={onBack}
          reducedMotion={reducedMotion}
        />
      ) : null}

      <div className="m2-group m3-group">
        <div className="m2-row">
          <span className="m2-row-ic" aria-hidden="true">
            <MicrosoftToDoIcon size={20} />
          </span>
          <span className="m2-row-copy">
            <b>Microsoft To Do</b>
            <span>
              {todoConnected
                ? tokenExpired
                  ? 'Reconnect needed'
                  : tasksPrefs?.accountEmail || 'Connected'
                : 'Not connected'}
            </span>
          </span>
          <AppButton
            variant="plain"
            className="m5-row-trail"
            onClick={() => {
              if (!todoConnected) {
                onConnectTodo?.()
                onToast({ message: 'Microsoft To Do connected', tone: 'success' })
              } else if (tokenExpired) {
                onUpdateTasksPrefs({ tokenExpired: false })
                onToast({ message: 'Microsoft To Do reconnected', tone: 'success' })
              } else {
                onRequestDisconnectTodo?.()
              }
            }}
          >
            {!todoConnected ? 'Connect' : tokenExpired ? 'Reconnect' : 'Disconnect'}
          </AppButton>
        </div>

        <div className="m2-row">
          <span className="m2-row-copy">
            <b>Two-way sync</b>
            <span>Keep completions synced with Microsoft To Do</span>
          </span>
          <Phase2Switch
            label="Two-way sync"
            checked={Boolean(tasksPrefs?.twoWaySync) && todoConnected}
            disabled={!todoConnected}
            onToggle={(v) => onUpdateTasksPrefs({ twoWaySync: v })}
          />
        </div>

        <AppButton
          variant="plain"
          className="m5-row-link"
          disabled={!todoConnected || syncing}
          onClick={handleSync}
        >
          <span className="m2-row-ic" aria-hidden="true">
            <RefreshCw size={18} strokeWidth={1.8} />
          </span>
          <span className="m2-row-copy">
            <b>{syncing ? 'Syncing…' : 'Sync now'}</b>
            <span>{todoConnected ? 'Update tasks now' : 'Connect Microsoft To Do first'}</span>
          </span>
          <span className="m5-row-trail" aria-hidden="true">
            {syncing ? 'Syncing' : 'Run'}
          </span>
        </AppButton>
      </div>

      <h2 className="m2-section-h2">Default list</h2>
      <div className="m2-group m3-group" style={{ padding: 12 }}>
        <Phase3Segmented
          label="Default task list"
          value={tasksPrefs?.defaultList || 'Personal'}
          onChange={(v) => {
            onUpdateTasksPrefs({ defaultList: v })
            onToast({ message: `Default list set to ${v}`, tone: 'neutral' })
          }}
          options={[
            { id: 'Personal', label: 'Personal' },
            { id: 'Work', label: 'Work' },
            { id: 'Today', label: 'Today' },
          ]}
        />
      </div>
    </Phase3SkyShell>
  )
}

