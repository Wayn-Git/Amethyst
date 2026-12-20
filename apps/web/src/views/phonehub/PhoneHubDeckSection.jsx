import { useEffect, useMemo, useState } from 'react'
import { api } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { Icon } from './PhoneHubIcons.jsx'

export const DECK_ACTIONS = [
  { id: 'play-pause', label: 'Play / Pause', icon: 'play', sub: 'Media key' },
  { id: 'previous', label: 'Previous', icon: 'previous', sub: 'Media key' },
  { id: 'next', label: 'Next', icon: 'next', sub: 'Media key' },
  { id: 'vol-up', label: 'Volume up', icon: 'sound', sub: '+5%' },
  { id: 'vol-down', label: 'Volume down', icon: 'sound', sub: '-5%' },
  { id: 'mute', label: 'Mute', icon: 'mute', sub: 'PC speaker' },
  { id: 'mic-mute', label: 'Mic mute', icon: 'mic', sub: 'PC microphone' },
  { id: 'desktop', label: 'Desktop', icon: 'desktop', sub: 'Super + D' },
  { id: 'screenshot', label: 'Snip', icon: 'camera', sub: 'Capture PC screen' },
  { id: 'lock', label: 'Lock', icon: 'lock', sub: 'Lock this PC' },
  { id: 'ring', label: 'Ring phone', icon: 'bell', sub: 'Find phone' },
  { id: 'dnd', label: 'Do not disturb', icon: 'dnd', sub: 'Phone DND' },
  { id: 'torch', label: 'Torch', icon: 'torch', sub: 'Phone flashlight' },
  { id: 'mirror', label: 'Mirror screen', icon: 'screen', sub: 'Open mirror' },
  { id: 'command', label: 'Run command', icon: 'tools', sub: 'Reviewed shell command' },
]

export const DEFAULT_DECK_TILES = [
  { id: 'tile-play', label: 'Play', action: 'play-pause', icon: 'play' },
  { id: 'tile-prev', label: 'Previous', action: 'previous', icon: 'previous' },
  { id: 'tile-next', label: 'Next', action: 'next', icon: 'next' },
  { id: 'tile-volup', label: 'Volume up', action: 'vol-up', icon: 'sound' },
  { id: 'tile-voldown', label: 'Volume down', action: 'vol-down', icon: 'sound' },
  { id: 'tile-mute', label: 'Mute', action: 'mute', icon: 'mute' },
  { id: 'tile-mic', label: 'Mic mute', action: 'mic-mute', icon: 'mic' },
  { id: 'tile-desktop', label: 'Desktop', action: 'desktop', icon: 'desktop' },
  { id: 'tile-snip', label: 'Snip', action: 'screenshot', icon: 'camera' },
  { id: 'tile-lock', label: 'Lock', action: 'lock', icon: 'lock' },
]

const TILE_ICONS = [
  { id: 'play', label: 'Play' },
  { id: 'pause', label: 'Pause' },
  { id: 'previous', label: 'Previous' },
  { id: 'next', label: 'Next' },
  { id: 'sound', label: 'Volume' },
  { id: 'mute', label: 'Mute' },
  { id: 'mic', label: 'Microphone' },
  { id: 'desktop', label: 'Desktop' },
  { id: 'camera', label: 'Screenshot' },
  { id: 'lock', label: 'Lock' },
  { id: 'bell', label: 'Bell' },
  { id: 'dnd', label: 'Do not disturb' },
  { id: 'torch', label: 'Torch' },
  { id: 'screen', label: 'Screen' },
  { id: 'tools', label: 'Tools' },
  { id: 'folder', label: 'Folder' },
  { id: 'send', label: 'Send' },
]

function actionById(id) {
  return DECK_ACTIONS.find((a) => a.id === id) || DECK_ACTIONS[0]
}

export default function PhoneHubDeckSection() {
  const ctx = usePhoneHub()
  const {
    uiPrefs, updateUiPrefs, deckSelectedId, setDeckSelectedId, busy,
    media, mediaAction, pcVolumeChange, togglePcMute, togglePcMicMute,
    toggleRing, toggleNativeControl, phoneControls, startMirror, runPowerAction,
    uploadFiles, setNotice, setError,
  } = ctx

  const tiles = useMemo(() => {
    const stored = uiPrefs.deckTiles
    if (!Array.isArray(stored) || stored.length === 0) return DEFAULT_DECK_TILES
    return stored.map((t) => ({ ...t, icon: t.icon || actionById(t.action).icon }))
  }, [uiPrefs.deckTiles])

  const selectedTile = useMemo(
    () => tiles.find((t) => t.id === deckSelectedId) || null,
    [tiles, deckSelectedId]
  )
  const [draftLabel, setDraftLabel] = useState('')
  const [draftAction, setDraftAction] = useState('play-pause')
  const [draftIcon, setDraftIcon] = useState('play')
  const [draftCommand, setDraftCommand] = useState('')
  const [runningId, setRunningId] = useState('')

  useEffect(() => {
    if (!selectedTile) return
    setDraftLabel(selectedTile.label || '')
    setDraftAction(selectedTile.action || 'play-pause')
    setDraftIcon(selectedTile.icon || actionById(selectedTile.action || 'play-pause').icon)
    setDraftCommand(selectedTile.command || '')
  }, [selectedTile])

  const activePlayer = useMemo(() => {
    const players = Array.isArray(media?.players) ? media.players : []
    return players.find((p) => p.id === media?.activePlayer) || players[0] || null
  }, [media])

  const runAction = async (tile) => {
    if (!tile) return
    const id = tile.action
    const playerId = activePlayer?.id
    try {
      if (id === 'play-pause') {
        if (!activePlayer) throw new Error('Nothing is playing on this PC.')
        await mediaAction(activePlayer.playing ? 'pause' : 'play', playerId)
      } else if (id === 'previous' || id === 'next') {
        if (!activePlayer) throw new Error('Nothing is playing on this PC.')
        await mediaAction(id, playerId)
      } else if (id === 'vol-up' || id === 'vol-down') {
        const cur = typeof media?.volume === 'number' ? media.volume : 50
        pcVolumeChange(Math.max(0, Math.min(100, cur + (id === 'vol-up' ? 5 : -5))))
      } else if (id === 'mute') {
        await togglePcMute()
      } else if (id === 'mic-mute') {
        await togglePcMicMute(!media?.mic_muted)
      } else if (id === 'desktop') {
        const res = await api.remoteKeyboard({ action: 'combo', keys: ['super', 'd'] })
        if (res?.ok === false) throw new Error(res.error || 'Could not press Super + D')
        setNotice?.('Pressed Super + D')
      } else if (id === 'screenshot') {
        setNotice?.('Capturing PC screen…')
        const res = await api.remoteScreenshot()
        if (!res?.image) throw new Error('No screenshot returned')
        const blob = await (await fetch(res.image)).blob()
        const file = new File([blob], `snip-${Date.now()}.jpg`, { type: blob.type || 'image/jpeg' })
        await uploadFiles?.([file])
        setNotice?.('Saved snip to Transfers')
      } else if (id === 'lock') {
        await runPowerAction('lock', 'Lock PC')
      } else if (id === 'ring') {
        await toggleRing()
      } else if (id === 'dnd') {
        await toggleNativeControl('dnd', !phoneControls?.dnd)
      } else if (id === 'torch') {
        await toggleNativeControl('flashlight', !phoneControls?.flashlight)
      } else if (id === 'mirror') {
        startMirror()
      } else if (id === 'command') {
        const cmd = String(tile.command || '').trim()
        if (!cmd) throw new Error('Edit this tile and enter a command first.')
        const res = await api.remoteCommand(cmd)
        setNotice?.(res?.ok === false ? (res.error || 'Command failed') : 'Command ran on this PC')
      }
    } catch (err) {
      setError(err.message || 'Deck action failed')
    }
  }

  const handleTile = async (tile) => {
    setDeckSelectedId(tile.id)
    setRunningId(tile.id)
    try {
      await runAction(tile)
    } finally {
      setRunningId('')
    }
  }

  const saveTile = () => {
    if (!selectedTile) return
    const next = tiles.map((tile) => (
      tile.id === selectedTile.id
        ? {
            ...tile,
            label: draftLabel.trim() || actionById(draftAction).label,
            action: draftAction,
            icon: draftIcon || actionById(draftAction).icon,
            command: draftAction === 'command' ? draftCommand.trim() : undefined,
          }
        : tile
    ))
    updateUiPrefs({ deckTiles: next })
    setNotice?.('Tile saved')
  }

  const removeTile = () => {
    if (!selectedTile) return
    const next = tiles.filter((tile) => tile.id !== selectedTile.id)
    updateUiPrefs({ deckTiles: next.length > 0 ? next : DEFAULT_DECK_TILES })
    setDeckSelectedId('')
    setNotice?.('Tile removed')
  }

  const tileIsActive = (tile) => {
    const id = tile.action
    if (id === 'mute') return Boolean(media?.muted)
    if (id === 'mic-mute') return Boolean(media?.mic_muted)
    if (id === 'dnd') return Boolean(phoneControls?.dnd)
    if (id === 'torch') return Boolean(phoneControls?.flashlight)
    if (id === 'ring') return Boolean(ctx.ringing)
    return false
  }

  return (
    <div className="phx-view">
      <div className="phx-lay phx-lay--wide">
        <section className="phx-sec" aria-label="Deck tiles">
          <div className="phx-tiles">
            {tiles.map((tile) => {
              const info = actionById(tile.action)
              const icon = tile.icon || info.icon
              const active = tileIsActive(tile)
              return (
                <button
                  key={tile.id}
                  type="button"
                  className={`phx-tile${active ? ' is-yes' : ''}`}
                  aria-pressed={deckSelectedId === tile.id}
                  onClick={() => handleTile(tile)}
                  disabled={busy || runningId === tile.id}
                >
                  <span className="phx-chip"><Icon name={icon} size={20} /></span>
                  <span>
                    <b>{tile.label || info.label}</b>
                    <span className="phx-mut">{tile.action === 'command' && tile.command ? tile.command : info.sub}</span>
                  </span>
                </button>
              )
            })}
          </div>
          <p className="phx-hint" style={{ marginTop: 10 }}>
            Click a tile to run it. Use Add tile in the header to create a shortcut, then pick it here to edit.
          </p>
        </section>

        <aside className="phx-col" aria-label="Deck editor">
          <section className="phx-well" style={{ padding: 14 }}>
            <h2 style={{ marginBottom: 8 }}>Edit tile</h2>
            {!selectedTile ? (
              <p className="phx-mut">Select a tile on the left to change its label, action or command.</p>
            ) : (
              <>
                <div className="phx-field">
                  <label htmlFor="phx-deck-label">Label</label>
                  <input
                    id="phx-deck-label"
                    className="phx-inp"
                    value={draftLabel}
                    onChange={(e) => setDraftLabel(e.target.value)}
                  />
                </div>
                <div className="phx-field">
                  <label htmlFor="phx-deck-action">Action</label>
                  <select
                    id="phx-deck-action"
                    className="phx-inp"
                    value={draftAction}
                    onChange={(e) => {
                      const next = e.target.value
                      setDraftAction(next)
                      setDraftIcon(actionById(next).icon)
                    }}
                  >
                    {DECK_ACTIONS.map((a) => (
                      <option key={a.id} value={a.id}>{a.label}</option>
                    ))}
                  </select>
                </div>
                <div className="phx-field">
                  <label htmlFor="phx-deck-icon">Icon</label>
                  <select
                    id="phx-deck-icon"
                    className="phx-inp"
                    value={draftIcon}
                    onChange={(e) => setDraftIcon(e.target.value)}
                  >
                    {TILE_ICONS.map((item) => (
                      <option key={item.id} value={item.id}>{item.label}</option>
                    ))}
                  </select>
                </div>
                {draftAction === 'command' && (
                  <div className="phx-field">
                    <label htmlFor="phx-deck-command">Command</label>
                    <input
                      id="phx-deck-command"
                      className="phx-inp"
                      placeholder="e.g. notify-send hello"
                      value={draftCommand}
                      onChange={(e) => setDraftCommand(e.target.value)}
                    />
                  </div>
                )}
                <div className="phx-actions-row">
                  <button type="button" className="phx-p phx-btn-sm" onClick={saveTile}>Save tile</button>
                  <button type="button" className="phx-b phx-btn-sm" onClick={removeTile}>Remove</button>
                </div>
              </>
            )}
          </section>

          <section className="phx-well" style={{ padding: 14 }}>
            <h2 style={{ marginBottom: 8 }}>Now playing</h2>
            {activePlayer ? (
              <>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  <span className="phx-chip"><Icon name="sound" size={20} /></span>
                  <div className="phx-t">
                    <b>{activePlayer.title}</b>
                    <span className="phx-mut">{[activePlayer.app, activePlayer.playing ? 'playing' : 'paused'].filter(Boolean).join(', ')}</span>
                  </div>
                </div>
                <div className="phx-tr" style={{ marginTop: 10 }}>
                  <button
                    type="button"
                    className="phx-pp"
                    aria-label={activePlayer.playing ? 'Pause' : 'Play'}
                    onClick={() => mediaAction(activePlayer.playing ? 'pause' : 'play', activePlayer.id)}
                  >
                    <Icon name={activePlayer.playing ? 'pause' : 'play'} size={18} />
                  </button>
                </div>
              </>
            ) : (
              <p className="phx-mut">Nothing is playing on this PC.</p>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}
