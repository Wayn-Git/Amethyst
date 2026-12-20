import { useEffect, useMemo, useRef, useState } from 'react'
import { appendAuthToken, getBase } from '../../api'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState } from './PhoneHubChrome.jsx'
import { Icon } from './PhoneHubIcons.jsx'
import { runNativePhoneCommand } from '../phoneHubClient.js'

const SETTINGS_CATEGORIES = [
  'Appearance', 'General', 'Devices', 'Install on a phone', 'Camera & Audio',
  'Notifications', 'Files & Sync', 'Shortcuts & Rules', 'AI agents',
  'Storage & Privacy', 'Connection & About', 'Updates', 'Community', 'Report a problem',
]

export default function PhoneHubSearchSection() {
  const ctx = usePhoneHub()
  const {
    activeDevice, phoneControls, navigate, closeSearch, toggleNativeControl, toggleRing,
    startMirror, clips, copyClip, transfers, shared, setNotice, setError, online,
  } = ctx
  const nativeId = activeDevice?.nativeDevice?.id
  const canPhone = Boolean(nativeId && activeDevice?.nativeDevice?.permissions?.phone)
  const [query, setQuery] = useState('')
  const [contacts, setContacts] = useState([])
  const [apps, setApps] = useState([])
  const [index, setIndex] = useState(0)
  const inputRef = useRef(null)

  useEffect(() => {
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30)
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (!canPhone || !nativeId) return undefined
    let active = true
    Promise.allSettled([
      runNativePhoneCommand(nativeId, 'contacts.list', { limit: 120 }, 8000),
      runNativePhoneCommand(nativeId, 'apps.list', { limit: 120 }, 9000),
    ]).then(([cRes, aRes]) => {
      if (!active) return
      if (cRes.status === 'fulfilled' && Array.isArray(cRes.value?.items)) setContacts(cRes.value.items)
      if (aRes.status === 'fulfilled' && Array.isArray(aRes.value?.items)) setApps(aRes.value.items)
    })
    return () => { active = false }
  }, [canPhone, nativeId])

  const commands = useMemo(() => {
    const nav = [
      ['Home', 'home', 'Page', 'home', null],
      ['Notifications', 'notifications', 'Page', 'bell', null],
      ['Messages', 'messages', 'Page', 'messages', null],
      ['Calls', 'calls', 'Page', 'calls', null],
      ['Photos', 'photos', 'Tab', 'photos', { photoTab: 'photos' }],
      ['Files on phone', 'photos', 'Tab', 'files', { photoTab: 'files' }],
      ['Clipboard', 'share', 'Tab', 'clipboard', { shareTab: 'clipboard' }],
      ['Transfers', 'share', 'Tab', 'upload', { shareTab: 'transfers' }],
      ['Notes to phone', 'share', 'Tab', 'notes', { shareTab: 'chat' }],
      ['Timeline', 'share', 'Tab', 'history', { shareTab: 'timeline' }],
      ['Folder sync', 'share', 'Tab', 'folder_sync', { shareTab: 'folders' }],
      ['Apps', 'apps', 'Page', 'apps', null],
      ['Mirror screen', 'screen', 'Screen', 'screen', { screenTab: 'mirror' }],
      ['Webcam', 'screen', 'Screen', 'camera', { screenTab: 'webcam' }],
      ['Audio routing', 'screen', 'Screen', 'sound', { screenTab: 'audio' }],
      ['Remote control', 'screen', 'Screen', 'keyboard', { screenTab: 'remote' }],
      ['Deck', 'tools', 'Tools', 'deck', { toolTab: 'deck' }],
      ['Automations', 'tools', 'Tools', 'tools', { toolTab: 'automations' }],
      ['Device permissions', 'tools', 'Tools', 'shield', { toolTab: 'api' }],
      ['Power and security', 'tools', 'Tools', 'power', { toolTab: 'power' }],
      ['Windows and tray', 'tools', 'Tools', 'laptop', { toolTab: 'windows' }],
      ['Settings', 'settings', 'Page', 'settings', null],
      ['Guide', 'guide', 'Page', 'guide', null],
      ['Pair a device', 'pair', 'Page', 'qr', null],
    ]
    const out = nav.map(([title, view, sub, icon, opts], i) => ({
      id: `nav-${i}`,
      group: 'Navigate',
      icon,
      title,
      sub,
      actionLabel: 'Open',
      keywords: `${title} ${view} ${opts ? Object.values(opts).join(' ') : ''} ${sub}`,
      run: () => navigate(view, opts || undefined),
    }))
    if (activeDevice) {
      out.push(
        {
          id: 'cmd-dnd', group: 'Actions', icon: 'dnd', title: phoneControls?.dnd ? 'Turn off Do not disturb' : 'Turn on Do not disturb',
          sub: 'Phone control', actionLabel: 'Run', keywords: 'dnd do not disturb silence phone toggle switch',
          run: () => toggleNativeControl('dnd', !phoneControls?.dnd),
        },
        {
          id: 'cmd-torch', group: 'Actions', icon: 'torch', title: phoneControls?.flashlight ? 'Turn off torch' : 'Turn on torch',
          sub: 'Phone control', actionLabel: 'Run', keywords: 'torch flashlight light phone toggle switch',
          run: () => toggleNativeControl('flashlight', !phoneControls?.flashlight),
        },
        {
          id: 'cmd-ring', group: 'Actions', icon: 'bell', title: 'Ring phone', sub: 'Find my phone',
          actionLabel: 'Run', keywords: 'ring find phone locate alarm',
          run: () => toggleRing(),
        },
        {
          id: 'cmd-mirror', group: 'Actions', icon: 'screen', title: 'Start mirroring', sub: 'Screen',
          actionLabel: 'Run', keywords: 'mirror screen display cast',
          run: () => startMirror(),
        },
      )
    }
    for (const cat of SETTINGS_CATEGORIES) {
      out.push({
        id: `set-${cat}`,
        group: 'Settings',
        icon: 'settings',
        title: cat,
        sub: 'Settings',
        actionLabel: 'Open',
        keywords: `settings ${cat}`,
        run: () => navigate('settings', { settingsCategory: cat }),
      })
    }
    return out
  }, [activeDevice, phoneControls, navigate, toggleNativeControl, toggleRing, startMirror])

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = []
    const push = (item) => list.push(item)

    const commandMatches = commands.filter((c) => !q || c.keywords.toLowerCase().includes(q)
      || c.title.toLowerCase().includes(q) || c.sub.toLowerCase().includes(q))
    commandMatches.forEach(push)

    if (canPhone && nativeId) {
      const contactMatches = contacts
        .filter((c) => c.number && (!q || `${c.name || ''} ${c.number}`.toLowerCase().includes(q)))
        .slice(0, q ? 8 : 0)
      for (const c of contactMatches) {
        push({
          id: `contact-${c.id || c.number}`,
          group: 'Contacts',
          icon: 'calls',
          title: c.name || c.number,
          sub: `Contact, ${c.number}`,
          actionLabel: 'Call',
          run: async () => {
            try {
              await runNativePhoneCommand(nativeId, 'calls.dial', { number: c.number }, 8000)
              setNotice(`Calling ${c.name || c.number}…`)
            } catch (err) {
              setError(err.message || 'Could not place call')
            }
          },
        })
      }
      const appMatches = apps
        .filter((a) => a.package && (!q || `${a.name || ''} ${a.package}`.toLowerCase().includes(q)))
        .slice(0, q ? 8 : 0)
      for (const a of appMatches) {
        push({
          id: `app-${a.package}`,
          group: 'Apps',
          icon: 'apps',
          title: a.name || a.package,
          sub: `App, ${a.package}`,
          actionLabel: 'Open',
          run: async () => {
            try {
              await runNativePhoneCommand(nativeId, 'apps.launch', { package: a.package }, 8000)
              setNotice(`Opened ${a.name || a.package} on phone`)
            } catch (err) {
              setError(err.message || 'Could not open app')
            }
          },
        })
      }
    }

    if (q) {
      for (const clip of clips.filter((c) => c.text.toLowerCase().includes(q)).slice(0, 6)) {
        push({
          id: `clip-${clip.id}`,
          group: 'Clips',
          icon: 'clipboard',
          title: clip.text.length > 70 ? `${clip.text.slice(0, 67)}…` : clip.text,
          sub: `Clip, ${clip.kind}`,
          actionLabel: 'Copy',
          run: () => copyClip(clip),
        })
      }
      const files = [
        ...(Array.isArray(transfers) ? transfers.map((f) => ({ ...f, source: 'Transfers' })) : []),
        ...(Array.isArray(shared?.files) ? shared.files.map((f) => ({ ...f, source: 'Synced folder' })) : []),
      ]
      for (const file of files.filter((f) => f.name && f.name.toLowerCase().includes(q)).slice(0, 6)) {
        const basePath = file.source === 'Transfers' ? '/remote/files/download/' : '/remote/shared/download/'
        const href = appendAuthToken(`${getBase()}${basePath}${encodeURIComponent(file.name)}`)
        push({
          id: `file-${file.source}-${file.name}`,
          group: 'Files',
          icon: 'files',
          title: file.name,
          sub: `File, ${file.source}`,
          actionLabel: 'Download',
          run: () => {
            const a = document.createElement('a')
            a.href = href
            a.download = file.name
            document.body.appendChild(a)
            a.click()
            a.remove()
            setNotice(`Downloading ${file.name}`)
          },
        })
      }
    }
    return list
  }, [query, commands, canPhone, nativeId, contacts, apps, clips, transfers, shared?.files, copyClip, setNotice, setError])

  const visible = query.trim() ? results : results.filter((r) => r.group === 'Navigate' || r.group === 'Actions').slice(0, 10)

  useEffect(() => {
    setIndex(0)
  }, [query])

  const runResult = async (item) => {
    if (!item) return
    try {
      await item.run?.()
    } catch (err) {
      setError(err.message || 'Action failed')
    }
  }

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      closeSearch?.()
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setIndex((i) => Math.min(visible.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setIndex((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      runResult(visible[index])
    }
  }

  const grouped = useMemo(() => {
    const map = new Map()
    for (const item of visible) {
      if (!map.has(item.group)) map.set(item.group, [])
      map.get(item.group).push(item)
    }
    return Array.from(map.entries())
  }, [visible])

  let flatIndex = -1

  return (
    <div className="phx-view">
      <div className="phx-search-wrap" style={{ marginBottom: 14 }}>
        <Icon name="search" size={18} />
        <input
          ref={inputRef}
          className="phx-srch"
          style={{ fontSize: 'var(--phx-fs-lg)' }}
          aria-label="Search actions, contacts, apps, clips and files"
          placeholder="Type to search actions, contacts, apps, clips and files"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>

      {visible.length === 0 ? (
        <EmptyState
          compact
          icon="search"
          title="No results"
          text="Try an action, contact, app, clip or file name."
        />
      ) : (
        <div className="phx-well">
          {grouped.map(([group, items]) => (
            <div key={group}>
              <p className="phx-gh">{group}</p>
              {items.map((item) => {
                flatIndex += 1
                const active = flatIndex === index
                const idx = flatIndex
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`phx-row-btn${active ? ' is-selected' : ''}`}
                    onMouseEnter={() => setIndex(idx)}
                    onClick={() => runResult(item)}
                  >
                    <span className="phx-ico"><Icon name={item.icon} size={18} strokeWidth={1.7} /></span>
                    <span className="phx-t" style={{ minWidth: 0 }}>
                      <b>{item.title}</b>
                      <span className="phx-mut">{item.sub}</span>
                    </span>
                    <span className="phx-chip-tag">{item.actionLabel}</span>
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      )}
      <p className="phx-hint" style={{ marginTop: 10 }}>
        {online ? 'Keys: Up and Down to move, Enter to run, Esc to close.' : 'Phone offline. PC actions still work.'}
      </p>
    </div>
  )
}
