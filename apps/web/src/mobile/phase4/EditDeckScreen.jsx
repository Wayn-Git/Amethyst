import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowUp, ChevronRight, Eye, EyeOff, Monitor, Plus, RotateCcw } from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { Input } from '../../components/ui/input'
import { Phase2Switch } from '../phase2/Phase2Primitives'
import { Phase3Segmented, Phase3SkyShell } from '../phase3/Phase3Chrome'
import { fetchInstalledPcApps, fetchRemoteImageUrl, getCachedRemoteImageUrl, getRemoteAppIconUrl } from '../liveBridge'
import { EXTRA_DECK_KEYS } from './phase4Data'

function AppIconThumb({ iconUrl }) {
  const [src, setSrc] = useState(() => (iconUrl ? getCachedRemoteImageUrl(iconUrl) || iconUrl : ''))
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    setFailed(false)
    if (!iconUrl) {
      setSrc('')
      return
    }
    const cached = getCachedRemoteImageUrl(iconUrl)
    if (cached) {
      setSrc(cached)
      return
    }
    setSrc(iconUrl)
    fetchRemoteImageUrl(iconUrl).then((resolved) => {
      if (active && resolved) setSrc(resolved)
    })
    return () => { active = false }
  }, [iconUrl])
  if (src && !failed) {
    return <img src={src} alt="" className="m4-app-pick-icon" onError={() => setFailed(true)} />
  }
  return (
    <span className="m4-app-pick-icon m4-app-pick-icon--fallback" aria-hidden="true">
      <Monitor size={15} strokeWidth={2} />
    </span>
  )
}

/**
 * Reorder, show/hide, add, or reset Deck shortcuts per PC (/pc/deck/edit).
 */
export function EditDeckScreen({
  pcName,
  initialGroup = 'main',
  deckGroups,
  appDefaults,
  onSaveDeckGroups,
  onRequestResetGroup,
  onBack,
  onToast,
}) {
  const [group, setGroup] = useState(initialGroup)
  const [draft, setDraft] = useState(() => JSON.parse(JSON.stringify(deckGroups)))
  const [showPicker, setShowPicker] = useState(false)
  const [appPickerSlot, setAppPickerSlot] = useState(null)
  const [pcApps, setPcApps] = useState([])
  const [pcAppsLoading, setPcAppsLoading] = useState(false)
  const [appSearch, setAppSearch] = useState('')

  const openAppPicker = (sIdx, tIdx, tile) => {
    setAppSearch('')
    setAppPickerSlot({ sIdx, tIdx, tile })
    if (pcApps.length === 0 && !pcAppsLoading) {
      setPcAppsLoading(true)
      fetchInstalledPcApps()
        .then((list) => setPcApps(list))
        .finally(() => setPcAppsLoading(false))
    }
  }

  const assignAppToSlot = (app) => {
    if (!appPickerSlot) return
    const { sIdx, tIdx } = appPickerSlot
    const next = JSON.parse(JSON.stringify(draft))
    const tile = next[group]?.sections?.[sIdx]?.tiles?.[tIdx]
    if (!tile) return
    if (app) {
      tile.targetDesktopId = app.id
      tile.targetName = app.name
      tile.targetIcon = app.icon
    } else {
      delete tile.targetDesktopId
      delete tile.targetName
      delete tile.targetIcon
    }
    setDraft(next)
    onSaveDeckGroups?.(next)
    setAppPickerSlot(null)
    setAppSearch('')
  }

  const currentGroup = draft[group] || { sections: [] }
  const totalVisible = (currentGroup.sections || []).reduce(
    (sum, s) => sum + s.tiles.filter((t) => t.visible !== false).length,
    0
  )

  const toggleVisible = (sectionIdx, tileIdx) => {
    const next = JSON.parse(JSON.stringify(draft))
    const tile = next[group].sections[sectionIdx].tiles[tileIdx]
    const turningOff = tile.visible !== false
    if (turningOff && totalVisible <= 1) {
      onToast?.('Keep at least one visible tile in this group')
      return
    }
    tile.visible = !turningOff
    setDraft(next)
  }

  const moveTile = (sectionIdx, tileIdx, dir) => {
    const next = JSON.parse(JSON.stringify(draft))
    const list = next[group].sections[sectionIdx].tiles
    const target = tileIdx + dir
    if (target < 0 || target >= list.length) return
    const [item] = list.splice(tileIdx, 1)
    list.splice(target, 0, item)
    setDraft(next)
  }

  const addExtraTile = (extra) => {
    const next = JSON.parse(JSON.stringify(draft))
    const firstSection = next[group].sections[0]
    if (!firstSection) return
    if (firstSection.tiles.some((t) => t.id === extra.id)) {
      onToast?.(`${extra.label} is already in ${firstSection.title}`)
      setShowPicker(false)
      return
    }
    firstSection.tiles.push({ ...extra, visible: true })
    setDraft(next)
    setShowPicker(false)
    onToast?.(`Added ${extra.label}`)
  }

  return (
    <>
      <Phase3SkyShell
        screenName="edit-deck"
        title="Edit deck"
        subtitle={`Customize shortcuts for ${pcName}`}
        onBack={onBack}
        rightAction={
          <AppButton
            variant="plain"
            className="m3-header-action"
            onClick={() => {
              onSaveDeckGroups(draft)
              onBack()
            }}
          >
            Done
          </AppButton>
        }
      >
        <Phase3Segmented
          label="Deck group to edit"
          value={group}
          options={[
            { id: 'main', label: 'Main' },
            { id: 'apps', label: 'Apps' },
            { id: 'stream', label: 'Stream' },
            { id: 'system', label: 'System' },
          ]}
          onChange={setGroup}
        />

        {group === 'main' && (
          <div className="m2-list-card">
            <div className="m2-list-row">
              <div>
                <p className="m2-list-title">Live PC gauges</p>
                <p className="m2-list-sub">Show CPU, memory, and GPU cards</p>
              </div>
              <Phase2Switch
                checked={currentGroup.showGauges !== false}
                label="Live PC gauges"
                onToggle={() => {
                  const next = JSON.parse(JSON.stringify(draft))
                  next.main.showGauges = currentGroup.showGauges === false
                  setDraft(next)
                }}
              />
            </div>
            <div className="m2-list-row">
              <div>
                <p className="m2-list-title">Volume slider</p>
                <p className="m2-list-sub">Show volume bar below tiles</p>
              </div>
              <Phase2Switch
                checked={currentGroup.showVolume !== false}
                label="Volume slider"
                onToggle={() => {
                  const next = JSON.parse(JSON.stringify(draft))
                  next.main.showVolume = currentGroup.showVolume === false
                  setDraft(next)
                }}
              />
            </div>
          </div>
        )}

        {(currentGroup.sections || []).map((section, sIdx) => (
          <div key={section.id}>
            <div className="m2-section-header">
              <span>{section.title}</span>
            </div>
            <div className="m2-list-card">
              {section.tiles.map((tile, tIdx) => {
                const isVis = tile.visible !== false
                const isAppTile = tile.cmd === 'app.focus'
                const assignedApp = isAppTile
                  ? (tile.targetDesktopId
                      ? { id: tile.targetDesktopId, name: tile.targetName, icon: tile.targetIcon || appDefaults?.[tile.appId]?.icon }
                      : appDefaults?.[tile.appId] || null)
                  : null
                const assignedIconUrl = assignedApp?.icon ? getRemoteAppIconUrl(assignedApp.icon) : ''
                return (
                  <div key={tile.id} className="m4-edit-tile-row">
                    <div className="m4-edit-tile-top">
                      <div className="m4-edit-tile-info">
                        {isAppTile && <AppIconThumb iconUrl={assignedIconUrl} />}
                        <div className="m4-edit-tile-text">
                          <p className="m2-list-title">{tile.label}</p>
                          <p className="m2-list-sub m4-edit-tile-sub">
                            {isAppTile
                              ? (assignedApp?.name ? `${assignedApp.name}${tile.targetDesktopId ? '' : ' · Default'}` : 'System default')
                              : (isVis ? 'Visible on Deck' : 'Hidden from Deck')}
                          </p>
                        </div>
                      </div>
                      <AppButton
                        variant="plain"
                        className={`m4-edit-vis-pill ${isVis ? 'is-visible' : ''}`}
                        aria-label={`${isVis ? 'Hide' : 'Show'} ${tile.label}`}
                        onClick={() => toggleVisible(sIdx, tIdx)}
                      >
                        {isVis ? <Eye size={15} /> : <EyeOff size={15} />}
                        <span>{isVis ? 'Shown' : 'Hidden'}</span>
                      </AppButton>
                    </div>

                    <div className="m4-edit-tile-actions">
                      <AppButton
                        variant="plain"
                        className="m4-edit-move-btn"
                        aria-label={`Move ${tile.label} up`}
                        disabled={tIdx === 0}
                        onClick={() => moveTile(sIdx, tIdx, -1)}
                      >
                        <ArrowUp size={16} strokeWidth={2.2} />
                        <span>Up</span>
                      </AppButton>
                      <AppButton
                        variant="plain"
                        className="m4-edit-move-btn"
                        aria-label={`Move ${tile.label} down`}
                        disabled={tIdx === section.tiles.length - 1}
                        onClick={() => moveTile(sIdx, tIdx, 1)}
                      >
                        <ArrowDown size={16} strokeWidth={2.2} />
                        <span>Down</span>
                      </AppButton>
                      {isAppTile && (
                        <AppButton
                          variant="plain"
                          className="m4-edit-change-btn"
                          aria-label={`Change app for ${tile.label}`}
                          onClick={() => openAppPicker(sIdx, tIdx, tile)}
                        >
                          <span>Change app</span>
                          <ChevronRight size={15} strokeWidth={2.2} />
                        </AppButton>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        ))}

        <div className="m4-click-row">
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--ghost"
            onClick={() => setShowPicker(true)}
          >
            <Plus size={16} strokeWidth={2} />
            <span>Add a key</span>
          </AppButton>
          <AppButton
            variant="plain"
            className="m3-btn m3-btn--danger-soft"
            onClick={() => onRequestResetGroup(group)}
          >
            <RotateCcw size={16} strokeWidth={2} />
            <span>Reset group</span>
          </AppButton>
        </div>

        <AppButton
          variant="plain"
          className="m3-btn m3-btn--primary"
          onClick={() => {
            onSaveDeckGroups(draft)
            onBack()
          }}
        >
          Done
        </AppButton>
      </Phase3SkyShell>

      {appPickerSlot && typeof document !== 'undefined' && createPortal(
        <div
          className="m4-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Choose default PC app"
          onClick={() => setAppPickerSlot(null)}
        >
          <div className="m4-sheet-card" onClick={(e) => e.stopPropagation()}>
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">App for {appPickerSlot.tile.label}</h2>
              <AppButton
                variant="plain"
                className="m4-row-pill"
                onClick={() => setAppPickerSlot(null)}
              >
                Close
              </AppButton>
            </div>
            <Input
              type="search"
              value={appSearch}
              onChange={(e) => setAppSearch(e.target.value)}
              placeholder="Search installed PC apps..."
              aria-label="Search installed PC apps"
              className="m4-sheet-input"
            />
            {appPickerSlot.tile.targetDesktopId && (
              <AppButton
                variant="plain"
                className="m3-btn m3-btn--ghost"
                onClick={() => assignAppToSlot(null)}
              >
                <RotateCcw size={15} strokeWidth={2} />
                <span>Use system default</span>
              </AppButton>
            )}
            <div className="m2-list-card m4-app-pick-list">
              {pcAppsLoading ? (
                <div className="m2-list-row">
                  <span className="m2-list-sub">Loading installed apps from {pcName}…</span>
                </div>
              ) : pcApps.length === 0 ? (
                <div className="m2-list-row">
                  <span className="m2-list-sub">No installed apps returned from {pcName}.</span>
                </div>
              ) : (
                pcApps
                  .filter((a) => {
                    const q = appSearch.trim().toLowerCase()
                    if (!q) return true
                    return a.name.toLowerCase().includes(q) || a.id.toLowerCase().includes(q)
                  })
                  .map((app) => {
                    const isSelected = appPickerSlot.tile.targetDesktopId === app.id
                    return (
                      <div key={app.id} className="m2-list-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                          <AppIconThumb iconUrl={app.iconUrl} />
                          <div style={{ minWidth: 0 }}>
                            <p className="m2-list-title">{app.name}</p>
                            <p className="m2-list-sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{app.id}</p>
                          </div>
                        </div>
                        <AppButton
                          variant="plain"
                          className={`m4-row-pill ${isSelected ? 'm4-row-pill--primary' : ''}`}
                          onClick={() => assignAppToSlot(app)}
                        >
                          <span>{isSelected ? 'Selected' : 'Use'}</span>
                        </AppButton>
                      </div>
                    )
                  })
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {showPicker && (
        <div
          className="m4-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Add a key"
          onClick={() => setShowPicker(false)}
        >
          <div className="m4-sheet-card" onClick={(e) => e.stopPropagation()}>
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">Add a key to {group}</h2>
              <AppButton
                variant="plain"
                className="m4-row-pill"
                onClick={() => setShowPicker(false)}
              >
                Close
              </AppButton>
            </div>
            <div className="m2-list-card">
              {EXTRA_DECK_KEYS.map((extra) => (
                <div key={extra.id} className="m2-list-row">
                  <span className="m2-list-title">{extra.label}</span>
                  <AppButton
                    variant="plain"
                    className="m4-row-pill m4-row-pill--primary"
                    onClick={() => addExtraTile(extra)}
                  >
                    Add
                  </AppButton>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
