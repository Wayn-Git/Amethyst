import React, { useMemo, useState } from 'react'
import { Check, Search, ShieldCheck, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { Input } from '../../components/ui/input'
import { Phase2Switch } from '../phase2/Phase2Primitives'
import { Phase3SkyShell } from '../phase3/Phase3Chrome'
import { DEFAULT_BANKING_APPS } from './phase4Data'

/**
 * Privacy & banking pause settings (/settings/banking).
 * Master switch syncs directly with Phase 03 bankingPause state.
 */
export function BankingScreen({
  banking,
  onUpdateBanking,
  onSyncPhase3Banking,
  onBack,
  onToast,
}) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')

  const chosenCount = banking.chosenApps?.length || 0

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return DEFAULT_BANKING_APPS
    return DEFAULT_BANKING_APPS.filter(
      (a) => a.name.toLowerCase().includes(q) || a.pkg.toLowerCase().includes(q)
    )
  }, [searchQuery])

  const toggleChosenApp = (appId) => {
    const current = banking.chosenApps || []
    const next = current.includes(appId)
      ? current.filter((id) => id !== appId)
      : [...current, appId]
    onUpdateBanking({ chosenApps: next })
  }

  return (
    <>
      <Phase3SkyShell
        screenName="banking"
        title="Banking pause"
        subtitle={
          banking.enabled
            ? `On, ${chosenCount} ${chosenCount === 1 ? 'app' : 'apps'}`
            : 'Off'
        }
        onBack={onBack}
      >
        <div className="m4-status-card">
          <div>
            <p className="m4-status-title">Clipboard, notifications & mirror privacy</p>
            <p className="m4-status-sub">
              Pauses syncing while sensitive apps are open on your phone.
            </p>
          </div>
          <ShieldCheck size={22} strokeWidth={2} />
        </div>

        <div className="m2-list-card">
          <div className="m2-list-row">
            <div>
              <p className="m2-list-title">Unlock PC with fingerprint</p>
              <p className="m2-list-sub">
                Require biometric prompt before resuming sensitive actions
              </p>
            </div>
            <Phase2Switch
              checked={Boolean(banking.fingerprintUnlock)}
              label="Unlock PC with fingerprint"
              onToggle={() =>
                onUpdateBanking({ fingerprintUnlock: !banking.fingerprintUnlock })
              }
            />
          </div>

          <div className="m2-list-row">
            <div>
              <p className="m2-list-title">Pause for banking apps</p>
              <p className="m2-list-sub">
                Pause clipboard sync, mirroring, and notifications
              </p>
            </div>
            <Phase2Switch
              checked={Boolean(banking.enabled)}
              label="Pause for banking apps"
              onToggle={() => {
                const next = !banking.enabled
                onUpdateBanking({ enabled: next })
                onSyncPhase3Banking?.(next)
                onToast?.(next ? 'Banking pause on' : 'Banking pause off')
              }}
            />
          </div>

          <div className="m2-list-row">
            <div>
              <p className="m2-list-title">Chosen apps</p>
              <p className="m2-list-sub">{chosenCount} selected</p>
            </div>
            <AppButton
              variant="plain"
              className="m4-row-pill"
              onClick={() => setPickerOpen(true)}
            >
              Edit
            </AppButton>
          </div>

          <div className="m2-list-row">
            <div>
              <p className="m2-list-title">Developer options and debugging</p>
              <p className="m2-list-sub">
                Pause Amethyst ADB automation bridge during protected sessions
              </p>
            </div>
            <Phase2Switch
              checked={Boolean(banking.pauseAdbBridge)}
              label="Developer options and debugging"
              onToggle={() =>
                onUpdateBanking({ pauseAdbBridge: !banking.pauseAdbBridge })
              }
            />
          </div>

          <div className="m2-list-row">
            <div>
              <p className="m2-list-title">Assist on demand</p>
              <p className="m2-list-sub">
                Pause context hints when a protected app comes forward
              </p>
            </div>
            <Phase2Switch
              checked={Boolean(banking.assistOnDemand)}
              label="Assist on demand"
              onToggle={() =>
                onUpdateBanking({ assistOnDemand: !banking.assistOnDemand })
              }
            />
          </div>

          <div className="m2-list-row">
            <div>
              <p className="m2-list-title">Show a toast when paused</p>
              <p className="m2-list-sub">
                Confirm privacy pause visually when switching apps
              </p>
            </div>
            <Phase2Switch
              checked={Boolean(banking.toastOnPause)}
              label="Show a toast when paused"
              onToggle={() =>
                onUpdateBanking({ toastOnPause: !banking.toastOnPause })
              }
            />
          </div>
        </div>
      </Phase3SkyShell>

      {pickerOpen && (
        <div
          className="m4-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Choose protected apps"
          onClick={() => setPickerOpen(false)}
        >
          <div className="m4-sheet-card" onClick={(e) => e.stopPropagation()}>
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">Chosen apps</h2>
              <AppButton
                variant="plain"
                className="m3-header-btn"
                aria-label="Close app picker"
                onClick={() => setPickerOpen(false)}
              >
                <X size={18} strokeWidth={2} />
              </AppButton>
            </div>

            <div className="m2-search-bar" style={{ background: '#F4F6FA' }}>
              <Search size={16} color="#8D93A1" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search installed banking apps"
                aria-label="Search installed banking apps"
                style={{ border: 0, background: 'transparent', padding: 0, height: 24 }}
              />
            </div>

            <div className="m2-list-card">
              {filteredApps.map((app) => {
                const selected = (banking.chosenApps || []).includes(app.id)
                return (
                  <div key={app.id} className="m2-list-row">
                    <div>
                      <p className="m2-list-title">{app.name}</p>
                      <p className="m2-list-sub">{app.pkg}</p>
                    </div>
                    <AppButton
                      variant="plain"
                      className={`m4-row-pill ${selected ? 'm4-row-pill--primary' : ''}`}
                      aria-pressed={selected}
                      onClick={() => toggleChosenApp(app.id)}
                    >
                      {selected && <Check size={14} strokeWidth={2.5} />}
                      <span>{selected ? 'Selected' : 'Select'}</span>
                    </AppButton>
                  </div>
                )
              })}
            </div>

            <AppButton
              variant="plain"
              className="m3-btn m3-btn--primary"
              onClick={() => setPickerOpen(false)}
            >
              Done
            </AppButton>
          </div>
        </div>
      )}
    </>
  )
}
