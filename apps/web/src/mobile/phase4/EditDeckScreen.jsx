import React, { useState } from 'react'
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, RotateCcw } from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { Phase2Switch } from '../phase2/Phase2Primitives'
import { Phase3Segmented, Phase3SkyShell } from '../phase3/Phase3Chrome'
import { EXTRA_DECK_KEYS } from './phase4Data'

/**
 * Reorder, show/hide, add, or reset Deck shortcuts per PC (/pc/deck/edit).
 */
export function EditDeckScreen({
  pcName,
  initialGroup = 'main',
  deckGroups,
  onSaveDeckGroups,
  onRequestResetGroup,
  onBack,
  onToast,
}) {
  const [group, setGroup] = useState(initialGroup)
  const [draft, setDraft] = useState(() => JSON.parse(JSON.stringify(deckGroups)))
  const [showPicker, setShowPicker] = useState(false)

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
                return (
                  <div key={tile.id} className="m2-list-row">
                    <div>
                      <p className="m2-list-title">{tile.label}</p>
                      <p className="m2-list-sub">
                        {isVis ? 'Visible on Deck' : 'Hidden from Deck'}
                      </p>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <AppButton
                        variant="plain"
                        className="m3-header-btn"
                        aria-label={`Move ${tile.label} up`}
                        disabled={tIdx === 0}
                        onClick={() => moveTile(sIdx, tIdx, -1)}
                      >
                        <ArrowUp size={15} strokeWidth={2} />
                      </AppButton>
                      <AppButton
                        variant="plain"
                        className="m3-header-btn"
                        aria-label={`Move ${tile.label} down`}
                        disabled={tIdx === section.tiles.length - 1}
                        onClick={() => moveTile(sIdx, tIdx, 1)}
                      >
                        <ArrowDown size={15} strokeWidth={2} />
                      </AppButton>
                      <AppButton
                        variant="plain"
                        className="m4-row-pill"
                        aria-label={`${isVis ? 'Hide' : 'Show'} ${tile.label}`}
                        onClick={() => toggleVisible(sIdx, tIdx)}
                      >
                        {isVis ? <Eye size={14} /> : <EyeOff size={14} />}
                        <span>{isVis ? 'Visible' : 'Hidden'}</span>
                      </AppButton>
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
