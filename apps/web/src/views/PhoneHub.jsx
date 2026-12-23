import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, appendAuthToken, copyText as copyClipboardText, getAuthHeaders, getBase } from '../api'
import NativePhonePanel from './NativePhonePanel.jsx'
import PhoneFeatures from './PhoneFeatures.jsx'
import { PhoneHubContext } from './phonehub/PhoneHubContext.jsx'
import { Pivot, SheetHeader, TopBar } from './phonehub/PhoneHubChrome.jsx'
import { Icon } from './phonehub/PhoneHubIcons.jsx'
import PhoneHubHomeSection from './phonehub/PhoneHubHomeSection.jsx'
import PhoneHubMessagesSection from './phonehub/PhoneHubMessagesSection.jsx'
import PhoneHubCallsSection from './phonehub/PhoneHubCallsSection.jsx'
import PhoneHubPhotosSection from './phonehub/PhoneHubPhotosSection.jsx'
import PhoneHubShareSection from './phonehub/PhoneHubShareSection.jsx'
import PhoneHubAppsSection from './phonehub/PhoneHubAppsSection.jsx'
import PhoneHubScreenSection from './phonehub/PhoneHubScreenSection.jsx'
import PhoneHubDeckSection, { DEFAULT_DECK_TILES } from './phonehub/PhoneHubDeckSection.jsx'
import PhoneHubToolsSection, { DEFAULT_RULES } from './phonehub/PhoneHubToolsSection.jsx'
import PhoneHubNotificationsSection from './phonehub/PhoneHubNotificationsSection.jsx'
import PhoneHubSettingsSection from './phonehub/PhoneHubSettingsSection.jsx'
import PhoneHubSearchSection from './phonehub/PhoneHubSearchSection.jsx'
import PhoneHubGuideSection from './phonehub/PhoneHubGuideSection.jsx'
import PhoneHubPairSection from './phonehub/PhoneHubPairSection.jsx'
import PhoneHubConnectSection from './phonehub/PhoneHubConnectSection.jsx'
import PhoneHubCameraModal from './phonehub/PhoneHubCameraModal.jsx'
import {
  askPhonePermission,
  extractFirstUrl,
  extractOtpCode,
  formatFullDate,
  formatGreeting,
  getPhoneSoundPrefs,
  loadPhoneHubBaseSnapshot,
  runNativePhoneCommand,
  setPhoneSoundPrefs,
  subscribePhoneEvents,
  subscribeRemoteDesktopWs,
  uploadPhoneFile,
} from './phoneHubClient.js'
import {
  appColor,
  clipKind,
  formatNotifyTime,
  hashText,
} from './phonehub/phonehubUtils.js'
import './phone-hub.css'

const UI_KEY = 'amethyst.phonehub.ui.v2'
const CLIPS_KEY = 'amethyst.phonehub.clips.v1'
const MAX_LOCAL_IDS = 400

const DEFAULT_UI = {
  textSize: 100,
  clipboardHistory: true,
  clipPins: {},
  appRules: {},
  popups: true,
  autoCopyOtp: true,
  showIsland: false,
  defaultCamera: '',
  mirrorQuality: 'Auto',
  mirrorFps: 60,
  activityDays: 30,
  timelineClearedAt: 0,
  rules: DEFAULT_RULES,
  deckTiles: DEFAULT_DECK_TILES,
  readNotifications: [],
  archivedNotifications: [],
  archivedThreads: [],
  readThreads: [],
}

function idList(value) {
  return Array.isArray(value)
    ? Array.from(new Set(value.filter((id) => typeof id === 'string' && id))).slice(-MAX_LOCAL_IDS)
    : []
}

function loadUiPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(UI_KEY) || '{}')
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_UI, uiVersion: 2 }
    const textSize = Number(raw.textSize ?? raw.size)
    let rules = Array.isArray(raw.rules) && raw.rules.length ? raw.rules : DEFAULT_RULES
    if (raw.uiVersion !== 2) {
      rules = rules.map((r) => (r?.id === 'rule-away' ? { ...r, enabled: false } : r))
    }
    return {
      ...DEFAULT_UI,
      ...raw,
      uiVersion: 2,
      textSize: [100, 110, 125, 150].includes(textSize) ? textSize : 100,
      clipPins: raw.clipPins && typeof raw.clipPins === 'object' ? raw.clipPins : {},
      appRules: raw.appRules && typeof raw.appRules === 'object' ? raw.appRules : {},
      rules,
      deckTiles: Array.isArray(raw.deckTiles) && raw.deckTiles.length ? raw.deckTiles : DEFAULT_DECK_TILES,
      readNotifications: idList(raw.readNotifications),
      archivedNotifications: idList(raw.archivedNotifications),
      archivedThreads: idList(raw.archivedThreads),
      readThreads: idList(raw.readThreads),
    }
  } catch {
    return { ...DEFAULT_UI, uiVersion: 2 }
  }
}

function loadStoredClips() {
  try {
    const raw = JSON.parse(localStorage.getItem(CLIPS_KEY) || '[]')
    if (!Array.isArray(raw)) return []
    return raw.filter((c) => c && typeof c.text === 'string').slice(0, 40)
  } catch {
    return []
  }
}

function normalizeMediaSnapshot(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const rawPlayers = Array.isArray(r.players) ? r.players : []
  const nowClientSec = Date.now() / 1000
  const resolveArtwork = (val) => {
    const s = String(val || '').trim()
    if (!s) return ''
    if (s.startsWith('/api/')) return appendAuthToken(`${getBase()}${s.replace(/^\/api/, '')}`)
    return s
  }
  const players = rawPlayers
    .filter((p) => p && typeof p === 'object')
    .map((p, idx) => ({
      id: String(p.player_id || p.player || p.id || `player-${idx}`),
      player: String(p.player || p.active_player || ''),
      app: String(p.app_name || p.session_label || p.player || 'Media'),
      app_icon: String(p.app_icon || ''),
      stream_only: Boolean(p.stream_only),
      muted: Boolean(p.muted),
      page_url: String(p.page_url || ''),
      site_domain: String(p.site_domain || ''),
      site_name: String(p.site_name || ''),
      site_icon_url: resolveArtwork(p.site_icon_url),
      title: String(p.title || 'Unknown title'),
      artist: String(p.artist || (Array.isArray(p.artists) ? p.artists.join(', ') : '') || ''),
      album: String(p.album || ''),
      playing: String(p.status || '').toLowerCase() === 'playing',
      duration: Number(p.duration) || 0,
      position: Number(p.position) || 0,
      position_ts: nowClientSec,
      can_seek: p.can_seek !== false,
      artwork_url: resolveArtwork(p.remote_artwork_url || p.artwork_url),
      controls: p.controls && typeof p.controls === 'object' ? p.controls : null,
      session_label: String(p.session_label || ''),
      volume: typeof p.volume === 'number' ? p.volume : null,
    }))
  if (players.length === 0 && (r.title || r.now_playing?.title)) {
    const now = r.now_playing || r
    players.push({
      id: String(r.player_id || r.active_player || 'primary'),
      player: String(r.player || r.active_player || ''),
      app: String(r.app_name || r.session_label || 'Media'),
      app_icon: String(r.app_icon || now.app_icon || ''),
      stream_only: Boolean(r.stream_only),
      muted: Boolean(r.muted),
      page_url: String(r.page_url || now.page_url || ''),
      site_domain: String(r.site_domain || now.site_domain || ''),
      site_name: String(r.site_name || now.site_name || ''),
      site_icon_url: resolveArtwork(r.site_icon_url || now.site_icon_url),
      title: String(now.title || 'Nothing playing'),
      artist: String(now.artist || (Array.isArray(now.artists) ? now.artists.join(', ') : '') || ''),
      album: String(now.album || ''),
      playing: String(r.status || now.status || '').toLowerCase() === 'playing',
      duration: Number(r.duration ?? now.duration ?? 0) || 0,
      position: Number(r.position ?? now.position ?? 0) || 0,
      position_ts: nowClientSec,
      can_seek: r.can_seek !== false,
      artwork_url: resolveArtwork(r.remote_artwork_url || r.artwork_url),
      controls: r.controls && typeof r.controls === 'object' ? r.controls : null,
      session_label: String(r.session_label || ''),
      volume: typeof r.volume === 'number' ? r.volume : null,
    })
  }
  const primary = players[0] || null
  return {
    supported: r.supported !== false,
    players,
    activePlayer: primary?.id || '',
    title: primary?.title || 'Nothing playing',
    artist: primary?.artist || 'No active media',
    playing: Boolean(primary?.playing),
    muted: Boolean(r.muted),
    mic_muted: Boolean(r.mic_muted),
    volume: typeof r.volume === 'number' ? r.volume : 100,
    default_sink: r.default_sink || null,
    sinks: Array.isArray(r.sinks) ? r.sinks : [],
  }
}

function mapNotification(n, idx = 0) {
  const title = n?.title || n?.app || n?.appName || 'Notification'
  const body = n?.text ?? n?.body ?? ''
  const app = n?.app || n?.appName || n?.package || n?.packageName || 'Phone'
  const actions = Array.isArray(n?.actions) ? n.actions : []
  const canReply = typeof n?.canReply === 'boolean' ? n.canReply : actions.some((a) => a && a.reply)
  const key = n?.key || ''
  return {
    id: key || `notif-${idx}-${n?.when || n?.postTime || Date.now()}`,
    key,
    title,
    body,
    app,
    package: n?.package || n?.packageName || '',
    postTime: Number(n?.postTime || n?.when || Date.now()),
    timeLabel: 'Live',
    otp: extractOtpCode(`${title} ${body}`),
    canReply,
    actions,
  }
}

export default function PhoneHub() {
  const [view, setView] = useState('home')
  const [photoTab, setPhotoTab] = useState('photos')
  const [shareTab, setShareTab] = useState('clipboard')
  const [screenTab, setScreenTab] = useState('mirror')
  const [toolTab, setToolTab] = useState('deck')
  const [settingsCategory, setSettingsCategory] = useState(null)
  const [photoSelectMode, setPhotoSelectMode] = useState(false)
  const [smsPrefill, setSmsPrefill] = useState('')
  const [deckSelectedId, setDeckSelectedId] = useState('')
  const [mirrorStartNonce, setMirrorStartNonce] = useState(0)
  const [cameraModal, setCameraModal] = useState(null)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [uiPrefs, setUiPrefs] = useState(loadUiPrefs)
  const [clipHistory, setClipHistory] = useState(() => {
    const prefs = loadUiPrefs()
    return prefs.clipboardHistory === false ? [] : loadStoredClips()
  })

  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [toasts, setToasts] = useState([])

  // Host + devices
  const [pcHostname, setPcHostname] = useState('this PC')
  const [pingMs, setPingMs] = useState(null)
  const [nlAvailable, setNlAvailable] = useState(false)
  const [nlDevices, setNlDevices] = useState([])
  const [nativePhones, setNativePhones] = useState([])
  const [selectedKey, setSelectedKey] = useState('')
  const [pcRadios, setPcRadios] = useState({ wifi: null, bluetooth: null })
  const [audioState, setAudioState] = useState({ speakerOn: false, micOn: false })
  const [soundPrefs, setSoundPrefs] = useState({ enabled: true, volume: 100 })

  // Live phone data
  const [phoneStatus, setPhoneStatus] = useState(null)
  const [phoneControls, setPhoneControls] = useState(null)
  const [phonePerms, setPhonePerms] = useState(null)
  const [ringing, setRinging] = useState(false)
  const [notifications, setNotifications] = useState([])
  const [photos, setPhotos] = useState([])
  const [activityAudit, setActivityAudit] = useState([])
  const [media, setMedia] = useState(() => normalizeMediaSnapshot(null))
  const [shared, setShared] = useState(null)
  const [transfers, setTransfers] = useState([])
  const [apiSettings, setApiSettings] = useState(null)
  const [apiHealth, setApiHealth] = useState(null)
  const [appVersion, setAppVersion] = useState('')

  const fileInputRef = useRef(null)
  const remoteWsRef = useRef(null)
  const searchReturnRef = useRef('home')
  const viewRef = useRef(view)
  viewRef.current = view
  const lastHydratedKeyRef = useRef('')
  const lastFocusSyncRef = useRef(0)
  const seenNotifsRef = useRef(new Set())
  const notifPrimedRef = useRef(false)
  const autoCopiedRef = useRef(new Set())
  const toastTimersRef = useRef(new Set())
  const prevOnlineRef = useRef(null)
  const skipAutoRuleRef = useRef(false)
  const batteryAlertRef = useRef(false)
  const uiPrefsRef = useRef(uiPrefs)
  uiPrefsRef.current = uiPrefs
  const disconnectGraceRef = useRef(new Map())
  const mediaOptimisticRef = useRef({ until: 0, playerId: '', fields: null })
  const volumeThrottleRef = useRef({ lastSent: 0, timer: null, pendingVol: null })
  const nativeIdRef = useRef('')
  nativeIdRef.current = ''

  // ------------------------------------------------------------------ prefs
  const updateUiPrefs = useCallback((patch) => {
    setUiPrefs((prev) => {
      const next = typeof patch === 'function' ? patch(prev) : { ...prev, ...patch }
      return next
    })
  }, [])

  useEffect(() => {
    try { localStorage.setItem(UI_KEY, JSON.stringify(uiPrefs)) } catch {}
    if (uiPrefs.clipboardHistory === false) {
      try { localStorage.removeItem(CLIPS_KEY) } catch {}
    }
  }, [uiPrefs])

  useEffect(() => {
    if (uiPrefs.clipboardHistory === false) return
    try { localStorage.setItem(CLIPS_KEY, JSON.stringify(clipHistory.slice(0, 40))) } catch {}
  }, [clipHistory, uiPrefs.clipboardHistory])

  useEffect(() => {
    if (!notice) return undefined
    const timer = window.setTimeout(() => setNotice(''), 4200)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => () => {
    for (const timer of toastTimersRef.current) window.clearTimeout(timer)
    toastTimersRef.current.clear()
  }, [])

  const pushClip = useCallback((text, source, subtitle = '') => {
    const clean = String(text || '').trim()
    if (!clean) return
    const id = `clip-${hashText(clean)}`
    const entry = {
      id,
      text: clean.slice(0, 8000),
      source,
      subtitle,
      ts: Date.now(),
      url: extractFirstUrl(clean) || '',
    }
    setClipHistory((prev) => {
      const existing = prev.find((c) => c.id === id)
      if (existing && existing.text === entry.text && existing.source === entry.source) return prev
      return [entry, ...prev.filter((c) => c.id !== id)].slice(0, 40)
    })
  }, [])

  const pushToast = useCallback((toast) => {
    const id = toast.id || `toast-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`
    setToasts((prev) => [{ ...toast, id }, ...prev].slice(0, 3))
    const timer = window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id))
      toastTimersRef.current.delete(timer)
    }, 4500)
    toastTimersRef.current.add(timer)
  }, [])

  // ------------------------------------------------------------------ devices
  const devices = useMemo(() => {
    const out = []
    for (const d of nativePhones) {
      out.push({
        key: `native:${d.id}`,
        kind: 'native',
        id: d.id,
        name: d.name || 'Android Companion',
        online: Boolean(d.online),
        nativeDevice: d,
        nlDevice: nlDevices.find((n) => n.name === d.name) || nlDevices[0] || null,
      })
    }
    for (const d of nlDevices) {
      if (out.some((x) => x.nlDevice?.id === d.id)) continue
      out.push({
        key: `nl:${d.id}`,
        kind: 'nectarlink',
        id: d.id,
        name: d.name || d.id,
        online: d.status === 'online',
        nativeDevice: null,
        nlDevice: d,
      })
    }
    return out
  }, [nativePhones, nlDevices])

  const activeDevice = useMemo(
    () => devices.find((d) => d.key === selectedKey) || devices[0] || null,
    [devices, selectedKey],
  )
  const online = Boolean(activeDevice?.online)
  const nativeId = activeDevice?.nativeDevice?.id || ''
  nativeIdRef.current = nativeId
  const canPhone = Boolean(nativeId && activeDevice?.nativeDevice?.permissions?.phone)

  useEffect(() => {
    if (devices.length === 0) return
    const current = devices.find((d) => d.key === selectedKey)
    const firstOnline = devices.find((d) => d.online)
    if (!current || (!current.online && firstOnline)) {
      setSelectedKey((firstOnline || devices[0]).key)
    }
  }, [devices, selectedKey])

  const clips = useMemo(() => {
    const pins = uiPrefs.clipPins || {}
    return clipHistory
      .map((c) => ({
        ...c,
        kind: clipKind(c.text),
        pinned: Boolean(pins[c.id]),
        timeLabel: c.ts ? formatNotifyTime(c.ts) : c.subtitle,
      }))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (Number(b.ts) || 0) - (Number(a.ts) || 0))
  }, [clipHistory, uiPrefs.clipPins])

  const readNotifSet = useMemo(() => new Set(uiPrefs.readNotifications || []), [uiPrefs.readNotifications])
  const archivedNotifSet = useMemo(() => new Set(uiPrefs.archivedNotifications || []), [uiPrefs.archivedNotifications])
  const archivedThreadSet = useMemo(() => new Set(uiPrefs.archivedThreads || []), [uiPrefs.archivedThreads])
  const readThreadSet = useMemo(() => new Set(uiPrefs.readThreads || []), [uiPrefs.readThreads])
  const ruleNotifications = useMemo(() => {
    const rules = uiPrefs.appRules || {}
    return [...notifications]
      .filter((n) => String(rules[n.app] || 'show').toLowerCase() !== 'block')
      .sort((a, b) => Number(b.postTime || 0) - Number(a.postTime || 0))
  }, [notifications, uiPrefs.appRules])
  const visibleNotifications = useMemo(
    () => ruleNotifications.filter((n) => !archivedNotifSet.has(n.id)),
    [ruleNotifications, archivedNotifSet],
  )
  const unreadNotifications = useMemo(
    () => visibleNotifications.filter((n) => !readNotifSet.has(n.id)).length,
    [visibleNotifications, readNotifSet],
  )
  const unreadMessages = useMemo(
    () => visibleNotifications.filter((n) => !readNotifSet.has(n.id) && /(whatsapp|instagram|discord|messages|telegram|signal|messenger|slack|sms)/i.test(`${n.app || ''} ${n.package || ''}`)).length,
    [visibleNotifications, readNotifSet],
  )
  const unreadThreads = unreadMessages

  const latestOtp = useMemo(
    () => visibleNotifications.find((n) => n.otp)?.otp || '',
    [visibleNotifications],
  )
  const latestOtpRef = useRef('')
  latestOtpRef.current = latestOtp

  const setNotificationRead = useCallback((id, read = true) => {
    if (!id) return
    updateUiPrefs((prev) => {
      const cur = new Set(prev.readNotifications || [])
      if (read) cur.add(id)
      else cur.delete(id)
      return { ...prev, readNotifications: Array.from(cur).slice(-MAX_LOCAL_IDS) }
    })
  }, [updateUiPrefs])

  const markNotificationsRead = useCallback((ids, read = true) => {
    const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean)
    if (list.length === 0) return
    updateUiPrefs((prev) => {
      const cur = new Set(prev.readNotifications || [])
      for (const id of list) {
        if (read) cur.add(id)
        else cur.delete(id)
      }
      return { ...prev, readNotifications: Array.from(cur).slice(-MAX_LOCAL_IDS) }
    })
  }, [updateUiPrefs])

  const markAllNotificationsRead = useCallback(() => {
    markNotificationsRead(visibleNotifications.filter((n) => !readNotifSet.has(n.id)).map((n) => n.id), true)
  }, [markNotificationsRead, readNotifSet, visibleNotifications])

  const setNotificationsArchived = useCallback((ids, archived = true) => {
    const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean)
    if (list.length === 0) return
    updateUiPrefs((prev) => {
      const cur = new Set(prev.archivedNotifications || [])
      for (const id of list) {
        if (archived) cur.add(id)
        else cur.delete(id)
      }
      return { ...prev, archivedNotifications: Array.from(cur).slice(-MAX_LOCAL_IDS) }
    })
  }, [updateUiPrefs])

  const setThreadsArchived = useCallback((ids, archived = true) => {
    const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean)
    if (list.length === 0) return
    updateUiPrefs((prev) => {
      const cur = new Set(prev.archivedThreads || [])
      for (const id of list) {
        if (archived) cur.add(id)
        else cur.delete(id)
      }
      return { ...prev, archivedThreads: Array.from(cur).slice(-MAX_LOCAL_IDS) }
    })
  }, [updateUiPrefs])

  const setThreadsRead = useCallback((ids, read = true, notifIds = []) => {
    const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean)
    updateUiPrefs((prev) => {
      const cur = new Set(prev.readThreads || [])
      for (const id of list) {
        if (read) cur.add(id)
        else cur.delete(id)
      }
      return { ...prev, readThreads: Array.from(cur).slice(-MAX_LOCAL_IDS) }
    })
    if (read && notifIds.length > 0) markNotificationsRead(notifIds, true)
  }, [markNotificationsRead, updateUiPrefs])

  // ------------------------------------------------------------------ fetch
  const refreshTransfers = useCallback(async () => {
    try {
      const res = await api.remoteFiles()
      setTransfers(Array.isArray(res?.files) ? res.files : [])
    } catch {
      // Keep the last good list if the host bridge blips.
    }
  }, [])

  const refreshShared = useCallback(async () => {
    try {
      const res = await api.get('/remote/shared')
      setShared(res && typeof res === 'object' ? res : null)
      return res
    } catch {
      return null
    }
  }, [])

  const hydrateDeviceLiveData = useCallback(async (dev) => {
    if (!dev) return
    if (dev.nativeDevice && dev.nativeDevice.permissions?.phone) {
      const id = dev.nativeDevice.id
      const [stRes, ctrlRes, notifRes, clipRes, photosRes] = await Promise.allSettled([
        runNativePhoneCommand(id, 'status.get', {}, 9000),
        runNativePhoneCommand(id, 'control.get', {}, 9000),
        runNativePhoneCommand(id, 'notifications.list', { limit: 30 }, 9000),
        runNativePhoneCommand(id, 'clipboard.get', {}, 7000),
        runNativePhoneCommand(id, 'photos.list', { limit: 6 }, 9000),
      ])

      if (stRes.status === 'fulfilled' && stRes.value) {
        setPhoneStatus((prev) => ({ ...(prev || {}), ...stRes.value }))
        if (stRes.value.permissions) setPhonePerms(stRes.value.permissions)
        setNativePhones((prev) => prev.map((p) => (p.id === id ? { ...p, online: true } : p)))
      }
      if (ctrlRes.status === 'fulfilled' && ctrlRes.value) {
        setPhoneControls((prev) => ({ ...(prev || {}), ...ctrlRes.value }))
      }
      if (notifRes.status === 'fulfilled') {
        const raw = notifRes.value?.items || notifRes.value?.notifications || []
        if (Array.isArray(raw)) setNotifications(raw.map((n, i) => mapNotification(n, i)))
      }
      if (clipRes.status === 'fulfilled' && clipRes.value?.text) {
        pushClip(String(clipRes.value.text), 'Phone', 'Synced from phone')
      }
      if (photosRes.status === 'fulfilled' && Array.isArray(photosRes.value?.items)) {
        const items = photosRes.value.items.slice(0, 6)
        setPhotos(items.map((row) => ({ ...row, thumbUrl: '' })))
        Promise.allSettled(
          items.map(async (row) => {
            if (!row.id) return null
            const tRes = await runNativePhoneCommand(id, 'photos.thumbnail', { id: row.id, size: 180 }, 7000)
            return tRes?.ok && tRes?.dataUrl ? { id: row.id, dataUrl: tRes.dataUrl } : null
          }),
        ).then((results) => {
          const map = {}
          for (const r of results) {
            if (r.status === 'fulfilled' && r.value) map[r.value.id] = r.value.dataUrl
          }
          if (Object.keys(map).length > 0) {
            setPhotos((prev) => prev.map((p) => (map[p.id] ? { ...p, thumbUrl: map[p.id] } : p)))
          }
        })
      }
    }
  }, [pushClip])

  const refreshAll = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [snapRes, sndRes, sharedRes, transfersRes, settingsRes, healthRes] = await Promise.allSettled([
        loadPhoneHubBaseSnapshot(),
        getPhoneSoundPrefs(),
        api.get('/remote/shared'),
        api.remoteFiles(),
        api.settings(),
        api.health(),
      ])
      if (snapRes.status !== 'fulfilled') {
        throw snapRes.reason || new Error('Could not reach Amethyst backend.')
      }
      const snap = snapRes.value
      if (sndRes.status === 'fulfilled' && sndRes.value && typeof sndRes.value === 'object') setSoundPrefs(sndRes.value)
      if (sharedRes.status === 'fulfilled') setShared(sharedRes.value && typeof sharedRes.value === 'object' ? sharedRes.value : null)
      if (transfersRes.status === 'fulfilled') setTransfers(Array.isArray(transfersRes.value?.files) ? transfersRes.value.files : [])
      if (settingsRes.status === 'fulfilled' && settingsRes.value) setApiSettings(settingsRes.value)
      if (healthRes.status === 'fulfilled' && healthRes.value) {
        setApiHealth(healthRes.value)
        if (healthRes.value.version) setAppVersion(healthRes.value.version)
      }

      setNlAvailable(snap.nlAvailable)
      setNlDevices(snap.nlDevices)
      setPcHostname(snap.pcHostname)
      setMedia(normalizeMediaSnapshot(snap.media))
      setActivityAudit(Array.isArray(snap.auditRows) ? snap.auditRows : [])

      const liveDevices = snap.liveState?.devices || {}
      const nowSec = Date.now() / 1000
      const mappedPhones = (snap.nativePhones || []).map((d) => {
        const live = liveDevices[d.id]
        const lastSeen = Number(live?.last_seen || 0)
        const isOnline = Boolean(
          d.online === true ||
          live?.online === true ||
          (live && live.online !== false && lastSeen > 0 && nowSec - lastSeen < 45),
        )
        return { ...d, online: isOnline, live: live || null }
      })
      setNativePhones(mappedPhones)

      const primaryNativeId = mappedPhones[0]?.id
      const liveDev = primaryNativeId ? liveDevices[primaryNativeId] : null
      if (liveDev) {
        if (liveDev.battery || liveDev.connectivity) {
          setPhoneStatus((prev) => ({
            ...(prev || {}),
            ...(liveDev.battery ? { battery: liveDev.battery } : {}),
            ...(liveDev.connectivity ? { connectivity: liveDev.connectivity } : {}),
          }))
        }
        if (liveDev.controls) setPhoneControls((prev) => ({ ...(prev || {}), ...liveDev.controls }))
        if (liveDev.permissions) setPhonePerms(liveDev.permissions)
        if (Array.isArray(liveDev.notifications) && liveDev.notifications.length > 0) {
          setNotifications(liveDev.notifications.map((n, i) => mapNotification(n, i)))
        }
        if (liveDev.clipboard) pushClip(String(liveDev.clipboard), 'Phone', 'Synced from phone')
      }

      if (snap.pcClipboard) pushClip(String(snap.pcClipboard), 'This PC', snap.pcHostname || 'PC clipboard')
    } catch (err) {
      setError(err.message || 'Could not reach Amethyst backend.')
    } finally {
      setLoading(false)
    }
  }, [pushClip])

  useEffect(() => {
    Promise.resolve().then(() => refreshAll())
  }, [refreshAll])

  // Real-time PC telemetry WebSocket (/api/remote/ws)
  useEffect(() => {
    const conn = subscribeRemoteDesktopWs({
      onLatency: (ms) => setPingMs(ms),
      onSnapshot: (data) => {
        if (data.media) {
          const norm = normalizeMediaSnapshot(data.media)
          const opt = mediaOptimisticRef.current
          if (opt.until > Date.now() && opt.playerId && opt.fields) {
            norm.players = norm.players.map((p) => (p.id === opt.playerId ? { ...p, ...opt.fields } : p))
          }
          setMedia(norm)
        }
        if (data.radios) setPcRadios(data.radios)
        if (data.audio) {
          setAudioState((prev) => ({
            ...prev,
            ...data.audio,
            ...(typeof data.audio.speaker_active === 'boolean' ? { speakerOn: data.audio.speaker_active } : {}),
            ...(typeof data.audio.mic_active === 'boolean' ? { micOn: data.audio.mic_active } : {}),
          }))
        }
      },
      onEvent: (event, data) => {
        if ((event === 'media_state' || event === 'media_changed') && data) {
          const payload = event === 'media_changed' && data.result ? data.result : data
          if (payload && (payload.players || payload.title || payload.status)) {
            setMedia((prev) => {
              const next = normalizeMediaSnapshot(payload)
              const opt = mediaOptimisticRef.current
              if (opt.until > Date.now() && opt.playerId && opt.fields) {
                next.players = next.players.map((p) => (p.id === opt.playerId ? { ...p, ...opt.fields } : p))
              }
              return next.players.length ? next : { ...prev, ...next }
            })
          }
        } else if ((event === 'radios_state' || event === 'radios_changed') && data) {
          setPcRadios((prev) => ({ ...prev, ...data }))
        } else if (event === 'audio_state' && data) {
          setAudioState((prev) => ({
            ...prev,
            ...data,
            ...(typeof data.speaker_active === 'boolean' ? { speakerOn: data.speaker_active } : {}),
            ...(typeof data.mic_active === 'boolean' ? { micOn: data.mic_active } : {}),
          }))
        } else if (event === 'clipboard_changed' && data?.text) {
          pushClip(String(data.text), data.source === 'phone' ? 'Phone' : 'This PC', 'Synced clipboard')
        } else if (event === 'files_changed') {
          refreshTransfers()
        } else if (event === 'shared_changed') {
          refreshShared()
        }
      },
    })
    remoteWsRef.current = conn
    return () => conn.close()
  }, [pushClip, refreshShared, refreshTransfers])

  // Hydrate selected device telemetry once per device
  useEffect(() => {
    if (!activeDevice) return
    if (lastHydratedKeyRef.current === activeDevice.key) return
    if (activeDevice.kind === 'native' && !activeDevice.online && activeDevice.nativeDevice?.live) return
    lastHydratedKeyRef.current = activeDevice.key
    Promise.resolve().then(() => hydrateDeviceLiveData(activeDevice))
  }, [activeDevice, hydrateDeviceLiveData])

  // Keep phone controls (volume, brightness, ringer, DND, torch) in tight sync on Home/Screen
  useEffect(() => {
    const devId = activeDevice?.nativeDevice?.id
    const canSync = Boolean(devId && activeDevice?.online && activeDevice?.nativeDevice?.permissions?.phone)
    if (!canSync) return
    const syncControls = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      const now = Date.now()
      if (now - lastFocusSyncRef.current < 3000) return
      lastFocusSyncRef.current = now
      runNativePhoneCommand(devId, 'control.get', {}, 6000)
        .then((res) => {
          if (res && typeof res === 'object') {
            setPhoneControls((prev) => ({ ...(prev || {}), ...res }))
          }
        })
        .catch(() => {})
    }
    const onFocusOrVis = () => {
      if (document.visibilityState === 'visible') syncControls()
    }
    window.addEventListener('focus', onFocusOrVis)
    document.addEventListener('visibilitychange', onFocusOrVis)
    const timer = (view === 'home' || view === 'screen') ? window.setInterval(syncControls, 5000) : null
    return () => {
      window.removeEventListener('focus', onFocusOrVis)
      document.removeEventListener('visibilitychange', onFocusOrVis)
      if (timer) window.clearInterval(timer)
    }
  }, [activeDevice, view])

  // Periodic presence sync while on Home/active so brief blips never stick out of sync
  useEffect(() => {
    if (!online && view !== 'home') return undefined
    const intervalMs = online ? 4500 : 5000
    const timer = window.setInterval(async () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      try {
        const res = await api.devices()
        const rows = Array.isArray(res?.devices) ? res.devices : null
        if (!rows) return
        const byId = new Map(rows.map((d) => [d.id, d]))
        setNativePhones((prev) =>
          prev.map((p) => {
            const row = byId.get(p.id)
            if (!row) return { ...p, online: false }
            if (typeof row.online === 'boolean' && row.online !== p.online) {
              return { ...p, online: row.online, name: row.name || p.name }
            }
            return p
          }),
        )
      } catch {}
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [online, view])

  // Real-time phone bridge SSE (/api/phone/events/stream)
  useEffect(() => {
    const clearDisconnectTimer = (targetId) => {
      const existing = disconnectGraceRef.current.get(targetId)
      if (existing) {
        window.clearTimeout(existing)
        disconnectGraceRef.current.delete(targetId)
      }
    }
    return subscribePhoneEvents(nativeId || null, {
      onSnapshot: (snap) => {
        if (snap?.sound_prefs) setSoundPrefs(snap.sound_prefs)
        if (snap?.devices && typeof snap.devices === 'object') {
          setNativePhones((prev) =>
            prev.map((p) => {
              const entry = snap.devices[p.id]
              if (!entry || typeof entry.online !== 'boolean') return p
              if (entry.online) clearDisconnectTimer(p.id)
              return p.online === entry.online ? p : { ...p, online: entry.online }
            }),
          )
        }
        const devState = snap?.device || (nativeId ? snap?.devices?.[nativeId] : null)
        if (devState) {
          if (nativeId && typeof devState.online === 'boolean') {
            if (devState.online) clearDisconnectTimer(nativeId)
            setNativePhones((prev) =>
              prev.map((p) => (p.id === nativeId && p.online !== devState.online ? { ...p, online: devState.online } : p)),
            )
          }
          if (devState.battery || devState.connectivity) {
            setPhoneStatus((prev) => ({
              ...(prev || {}),
              ...(devState.battery ? { battery: devState.battery } : {}),
              ...(devState.connectivity ? { connectivity: devState.connectivity } : {}),
            }))
          }
          if (devState.controls) setPhoneControls((prev) => ({ ...(prev || {}), ...devState.controls }))
          if (devState.permissions) setPhonePerms(devState.permissions)
          if (Array.isArray(devState.notifications) && devState.notifications.length > 0) {
            setNotifications(devState.notifications.map((n, i) => mapNotification(n, i)))
          }
        }
        const clipText = snap?.clipboard?.text
        if (clipText) {
          const src = snap.clipboard.source === 'phone' ? 'Phone' : 'This PC'
          pushClip(clipText, src, `Synced from ${src}`)
        }
      },
      onSync: (msg) => {
        const kind = msg?.kind
        const payload = msg?.payload || {}
        const targetId = msg?.device_id || payload?.device_id || ''
        if (targetId && ['device_connected', 'status', 'battery', 'connectivity', 'controls', 'notification'].includes(kind)) {
          clearDisconnectTimer(targetId)
        }
        if (kind === 'device_connected' && targetId) {
          let known = false
          setNativePhones((prev) =>
            prev.map((p) => {
              if (p.id !== targetId) return p
              known = true
              return { ...p, online: true }
            }),
          )
          if (!known) {
            refreshAll()
          } else {
            lastHydratedKeyRef.current = ''
          }
        } else if (kind === 'device_disconnected' && targetId) {
          const explicit = ['client_disconnect', 'host_disconnect', 'host_revoked'].includes(String(payload?.reason || ''))
          if (explicit) {
            clearDisconnectTimer(targetId)
            setNativePhones((prev) => prev.map((p) => (p.id === targetId ? { ...p, online: false } : p)))
          } else {
            clearDisconnectTimer(targetId)
            const timer = window.setTimeout(async () => {
              disconnectGraceRef.current.delete(targetId)
              try {
                const res = await api.devices()
                const row = (Array.isArray(res?.devices) ? res.devices : []).find((d) => d.id === targetId)
                if (row?.online) return
              } catch {}
              setNativePhones((prev) => prev.map((p) => (p.id === targetId ? { ...p, online: false } : p)))
            }, 4500)
            disconnectGraceRef.current.set(targetId, timer)
          }
        } else if (kind === 'device_reconnect_declined' && targetId) {
          setError('Reconnect declined on phone')
        } else if (kind === 'device_renamed' && targetId && payload?.name) {
          setNativePhones((prev) => prev.map((p) => (p.id === targetId ? { ...p, name: payload.name } : p)))
        } else if (kind === 'device_paired') {
          lastHydratedKeyRef.current = ''
          refreshAll()
          if (viewRef.current === 'pair') setView('home')
        } else if (kind === 'device_revoked') {
          lastHydratedKeyRef.current = ''
          refreshAll()
        } else if (kind === 'sound_prefs') {
          setSoundPrefs(payload)
        } else if (kind === 'battery') {
          setPhoneStatus((prev) => ({ ...(prev || {}), battery: payload }))
        } else if (kind === 'connectivity') {
          setPhoneStatus((prev) => ({ ...(prev || {}), connectivity: payload }))
        } else if (kind === 'status') {
          setPhoneStatus((prev) => ({ ...(prev || {}), ...payload }))
          if (payload.permissions) setPhonePerms(payload.permissions)
        } else if (kind === 'controls') {
          setPhoneControls((prev) => ({ ...(prev || {}), ...payload }))
        } else if (kind === 'permissions') {
          setPhonePerms(payload)
        } else if (kind === 'notifications_snapshot' && Array.isArray(payload.items)) {
          setNotifications(payload.items.map((n, i) => mapNotification(n, i)))
        } else if (kind === 'notification') {
          const entry = mapNotification(payload)
          setNotifications((prev) => [entry, ...prev.filter((x) => !entry.key || x.key !== entry.key)].slice(0, 40))
        } else if (kind === 'notification_removed' && payload.key) {
          setNotifications((prev) => prev.filter((x) => x.key !== payload.key))
        } else if (kind === 'clipboard' && payload.text) {
          const src = payload.source === 'pc' ? 'This PC' : 'Phone'
          pushClip(payload.text, src, `Synced live (${src})`)
        } else if (kind === 'file_received' && payload.name) {
          refreshTransfers()
        }
      },
    })
  }, [nativeId, pushClip, refreshAll, refreshTransfers])

  // New notification pop-ups + auto copy one-time codes
  useEffect(() => {
    if (!notifPrimedRef.current) {
      if (notifications.length === 0) return
      notifPrimedRef.current = true
      notifications.forEach((n) => seenNotifsRef.current.add(n.id))
      return
    }
    const rules = uiPrefsRef.current.appRules || {}
    for (const n of notifications) {
      if (seenNotifsRef.current.has(n.id)) continue
      seenNotifsRef.current.add(n.id)
      const rule = String(rules[n.app] || 'show').toLowerCase()
      if (rule === 'block') continue
      if (uiPrefsRef.current.popups !== false && rule !== 'silent') {
        pushToast({ app: n.app, title: n.title, body: n.body, color: appColor(n.app, n.package) })
      }
      if (uiPrefsRef.current.autoCopyOtp !== false && n.otp && !autoCopiedRef.current.has(n.id)) {
        autoCopiedRef.current.add(n.id)
        copyClipboardText(n.otp).then((ok) => {
          if (ok) setNotice(`Copied one-time code ${n.otp}`)
        }).catch(() => {})
      }
    }
  }, [notifications, pushToast])

  // ------------------------------------------------------------------ local actions
  const navigate = useCallback((next, opts = {}) => {
    const target = next === 'deck' ? 'tools' : next === 'files' ? 'share' : next
    if (opts.filesTab) setShareTab(opts.filesTab)
    if (opts.shareTab) setShareTab(opts.shareTab)
    if (opts.photoTab) setPhotoTab(opts.photoTab)
    if (opts.screenTab) setScreenTab(opts.screenTab)
    if (opts.toolTab) setToolTab(opts.toolTab)
    else if (next === 'deck') setToolTab('deck')
    if (target === 'settings') setSettingsCategory(opts.settingsCategory ?? null)
    if (target !== 'messages') setSmsPrefill('')
    if (target !== 'photos') setPhotoSelectMode(false)
    setView(target)
  }, [])

  const openSearch = useCallback(() => {
    if (viewRef.current !== 'search') searchReturnRef.current = viewRef.current
    setView('search')
  }, [])

  const closeSearch = useCallback(() => {
    setView(searchReturnRef.current || 'home')
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey && e.altKey && (e.code === 'Space' || e.key === ' ')) {
        e.preventDefault()
        e.stopPropagation()
        openSearch()
        return
      }
      if (e.ctrlKey && e.altKey && e.code === 'KeyV' && latestOtpRef.current) {
        e.preventDefault()
        e.stopPropagation()
        const otp = latestOtpRef.current
        copyClipboardText(otp).then((ok) => {
          if (!ok) return
          pushClip(otp, 'This PC', 'Copied one-time code')
          setNotice(`Copied one-time code ${otp}`)
        }).catch(() => {})
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [openSearch, pushClip])

  const setErrorNotice = useCallback((err, fallback) => {
    setError(err?.message || (typeof err === 'string' ? err : fallback) || 'Something went wrong.')
  }, [])

  const openCamera = useCallback((opts = {}) => {
    setCameraModal({ mode: opts.mode || 'photo', source: opts.source || 'phone' })
  }, [])
  const closeCamera = useCallback(() => setCameraModal(null), [])
  const openAdvanced = useCallback(() => setAdvancedOpen(true), [])

  const startMirror = useCallback(() => {
    setScreenTab('mirror')
    setView('screen')
    setMirrorStartNonce((n) => n + 1)
  }, [])

  const triggerUpload = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const refreshClipboards = useCallback(async () => {
    try {
      const pc = await api.remoteClipboardGet().catch(() => null)
      if (pc?.text) pushClip(pc.text, 'This PC', 'PC clipboard')
      if (canPhone) {
        const res = await runNativePhoneCommand(nativeId, 'clipboard.get', {}, 7000)
        if (res?.text) pushClip(String(res.text), 'Phone', 'Synced from phone')
      }
      setNotice('Clipboards refreshed')
    } catch (err) {
      setErrorNotice(err, 'Could not refresh clipboard')
    }
  }, [canPhone, nativeId, pushClip, setErrorNotice])

  const uploadFiles = useCallback(async (fileList) => {
    const picked = Array.from(fileList || [])
    if (picked.length === 0) return []
    let uploaded = 0
    let firstErr = null
    for (const file of picked) {
      try {
        await uploadPhoneFile(file)
        uploaded += 1
      } catch (err) {
        firstErr = err
        break
      }
    }
    await refreshTransfers()
    if (uploaded > 0) setNotice(`Uploaded ${uploaded} file${uploaded === 1 ? '' : 's'} to Transfers`)
    if (firstErr) throw firstErr
    return picked.slice(0, uploaded)
  }, [refreshTransfers])

  const handleFileInput = async (e) => {
    const files = e.target.files
    e.target.value = ''
    setBusy(true)
    try {
      await uploadFiles(files)
    } catch (err) {
      setErrorNotice(err, 'Upload failed')
    } finally {
      setBusy(false)
    }
  }

  const uploadSharedFile = useCallback(async (file) => {
    if (!file) return null
    const form = new FormData()
    form.append('file', file)
    const res = await fetch(`${getBase()}/remote/shared/upload`, {
      method: 'POST',
      headers: { ...getAuthHeaders() },
      body: form,
    })
    if (!res.ok) {
      let detail = res.statusText
      try { detail = (await res.json()).detail || detail } catch {}
      throw new Error(detail || `Upload failed (${res.status})`)
    }
    const saved = await res.json()
    await refreshShared()
    return saved
  }, [refreshShared])

  const deleteSharedFile = useCallback(async (filename) => {
    await api.delete(`/remote/shared/files/${encodeURIComponent(filename)}`)
    await refreshShared()
  }, [refreshShared])

  const sendSharedNote = useCallback(async (text) => {
    const clean = String(text || '').trim()
    if (!clean) return null
    const res = await api.post('/remote/shared/notes', { text: clean, source: 'pc' })
    await refreshShared()
    let copied = false
    if (nativeIdRef.current) {
      try {
        await runNativePhoneCommand(nativeIdRef.current, 'clipboard.set', { text: clean }, 6000)
        copied = true
      } catch {
        // The note still lives in the shared folder when the phone is offline.
      }
    }
    setNotice(copied ? 'Saved note and copied it to the phone clipboard' : 'Saved note to the shared folder')
    return res?.note || null
  }, [refreshShared])

  const toggleSharedNotePin = useCallback(async (note) => {
    await api.patch(`/remote/shared/notes/${encodeURIComponent(note.id)}`, { pinned: !note.pinned })
    await refreshShared()
  }, [refreshShared])

  const deleteSharedNote = useCallback(async (note) => {
    await api.delete(`/remote/shared/notes/${encodeURIComponent(note.id)}`)
    await refreshShared()
  }, [refreshShared])

  const togglePinClip = useCallback((id) => {
    updateUiPrefs((prev) => ({
      ...prev,
      clipPins: { ...(prev.clipPins || {}), [id]: !(prev.clipPins || {})[id] },
    }))
  }, [updateUiPrefs])

  const clearClipHistory = useCallback(() => {
    setClipHistory([])
    try { localStorage.removeItem(CLIPS_KEY) } catch {}
  }, [])

  const copyClip = useCallback(async (clip) => {
    try {
      const ok = await copyClipboardText(clip.text)
      if (ok) {
        pushClip(clip.text, 'This PC', 'Copied on this PC')
        setNotice('Copied to clipboard')
      }
      return ok
    } catch (err) {
      setErrorNotice(err, 'Copy failed')
      return false
    }
  }, [pushClip, setErrorNotice])

  const handleCopyText = useCallback(async (text, msg = 'Copied to clipboard') => {
    const ok = await copyClipboardText(text)
    if (ok) {
      pushClip(text, 'This PC', 'Copied on this PC')
      setNotice(msg)
    }
    return ok
  }, [pushClip])

  const sendToPhoneClipboard = useCallback(async (text, msg = 'Sent to phone clipboard') => {
    const clean = String(text || '').trim()
    if (!clean) return false
    if (!activeDevice?.nativeDevice || !activeDevice.nativeDevice.permissions?.phone) {
      throw new Error('Pair an Amethyst Android phone with phone access first.')
    }
    await runNativePhoneCommand(activeDevice.nativeDevice.id, 'clipboard.set', { text: clean }, 9000)
    pushClip(clean, 'This PC', 'Sent to phone')
    setNotice(msg)
    return true
  }, [activeDevice, pushClip])

  const sendLinkToPhone = useCallback(async (text) => {
    await sendToPhoneClipboard(text, 'Sent link to the phone clipboard')
  }, [sendToPhoneClipboard])

  const sendPcClipboardToPhone = useCallback(async () => {
    try {
      let text = ''
      const pc = await api.remoteClipboardGet().catch(() => null)
      if (pc?.text) text = String(pc.text)
      if (!text) text = clipHistory.find((c) => c.source === 'This PC')?.text || ''
      if (!text.trim()) {
        setNotice('Copy something on your PC first.')
        navigate('share', { shareTab: 'clipboard' })
        return
      }
      await sendToPhoneClipboard(text, 'Sent PC clipboard to phone')
    } catch (err) {
      setErrorNotice(err, 'Could not send clipboard to phone')
    }
  }, [clipHistory, navigate, sendToPhoneClipboard, setErrorNotice])

  const clearTimeline = useCallback(() => {
    updateUiPrefs({ timelineClearedAt: Date.now() })
  }, [updateUiPrefs])

  const addDeckTile = useCallback(() => {
    const current = Array.isArray(uiPrefsRef.current.deckTiles) && uiPrefsRef.current.deckTiles.length
      ? uiPrefsRef.current.deckTiles
      : DEFAULT_DECK_TILES
    const tile = { id: `tile-${Date.now().toString(36)}`, label: 'New tile', action: 'ring', icon: 'bell' }
    updateUiPrefs({ deckTiles: [...current, tile] })
    setDeckSelectedId(tile.id)
    setNotice('New tile added')
  }, [updateUiPrefs])

  // ------------------------------------------------------------------ device actions
  const askPermission = useCallback(async (permission, reason) => {
    if (!activeDevice?.nativeDevice?.id) { navigate('pair'); return }
    setBusy(true)
    try {
      await askPhonePermission(activeDevice.nativeDevice.id, permission, reason)
      setNotice(`Sent permission prompt (${permission.replace(/_/g, ' ')})`)
    } catch (err) {
      setErrorNotice(err, 'Could not prompt phone permission')
    } finally {
      setBusy(false)
    }
  }, [activeDevice, navigate, setErrorNotice])

  const toggleRing = useCallback(async () => {
    if (!activeDevice) { navigate('pair'); return }
    if (!activeDevice.nativeDevice?.id) {
      setError('Find phone needs the paired Amethyst Android app.')
      return
    }
    setBusy(true)
    try {
      const next = !ringing
      await runNativePhoneCommand(activeDevice.nativeDevice.id, 'ring', { on: next }, 9000)
      setRinging(next)
      setNotice(next ? `Ringing ${activeDevice.name}…` : 'Stopped ringing')
    } catch (err) {
      setErrorNotice(err, 'Could not ring phone')
    } finally {
      setBusy(false)
    }
  }, [activeDevice, navigate, ringing, setErrorNotice])

  const toggleNativeControl = useCallback(async (name, value) => {
    if (!activeDevice?.nativeDevice?.permissions?.phone) {
      setError('Pair the Amethyst Android app with phone access first.')
      return
    }
    try {
      const res = await runNativePhoneCommand(activeDevice.nativeDevice.id, 'control.set', { name, value }, 9000)
      setPhoneControls((prev) => {
        const next = { ...(prev || {}), ...(res && typeof res === 'object' ? res : {}), [name]: value }
        if (name === 'volume') next.volumePercent = Number(value)
        if (name === 'brightness') {
          next.brightness = Number(value)
          next.brightnessMax = Number(prev?.brightnessMax) || 255
        }
        return next
      })
      if (res?.requiresUserAction) {
        setNotice(res.message || `Opened the ${name} panel on your phone`)
      } else if (name !== 'volume' && name !== 'brightness') {
        setNotice(`Updated ${name}`)
      }
    } catch (err) {
      setErrorNotice(err, `Could not update ${name}`)
    }
  }, [activeDevice, setErrorNotice])

  const toggleSpeakerBridge = useCallback(async (on) => {
    if (!activeDevice?.nativeDevice?.permissions?.phone) {
      setError('Pair your phone first to route PC audio to it.')
      return
    }
    try {
      const res = await runNativePhoneCommand(activeDevice.nativeDevice.id, 'audio.speaker', { on }, 9000)
      const next = Boolean(res?.speakerOn ?? on)
      setPhoneControls((prev) => ({ ...(prev || {}), speakerOn: next }))
      setAudioState((prev) => ({ ...prev, speakerOn: next }))
      setNotice(next ? 'Streaming PC audio to phone' : 'Stopped phone speaker stream')
    } catch (err) {
      setErrorNotice(err, 'Could not toggle phone speaker')
    }
  }, [activeDevice, setErrorNotice])

  const toggleMicBridge = useCallback(async (on) => {
    if (!activeDevice?.nativeDevice?.permissions?.phone) {
      setError('Pair your phone first to use its microphone.')
      return
    }
    try {
      const res = await runNativePhoneCommand(activeDevice.nativeDevice.id, 'audio.mic', { on }, 9000)
      const next = Boolean(res?.micOn ?? on)
      setPhoneControls((prev) => ({ ...(prev || {}), micOn: next }))
      setAudioState((prev) => ({ ...prev, micOn: next }))
      setNotice(next ? 'Phone microphone streaming to PC' : 'Stopped phone mic stream')
    } catch (err) {
      setErrorNotice(err, 'Could not toggle phone microphone')
    }
  }, [activeDevice, setErrorNotice])

  const updateSoundPrefs = useCallback(async (patch) => {
    const next = { ...(soundPrefs || {}), ...patch }
    setSoundPrefs(next)
    try {
      const saved = await setPhoneSoundPrefs(patch)
      if (saved && typeof saved === 'object') setSoundPrefs(saved)
    } catch (err) {
      setErrorNotice(err, 'Could not update notification sound preferences')
    }
  }, [soundPrefs, setErrorNotice])

  const dismissNotification = useCallback((n) => {
    setNotifications((prev) => prev.filter((x) => x.id !== n.id))
    if (activeDevice?.nativeDevice && n.key) {
      runNativePhoneCommand(activeDevice.nativeDevice.id, 'notification.dismiss', { key: n.key }, 7000).catch(() => {})
    }
  }, [activeDevice])

  const dismissAllNotifications = useCallback(() => {
    const list = visibleNotifications
    if (list.length === 0) return
    const ids = new Set(list.map((n) => n.id))
    setNotifications((prev) => prev.filter((n) => !ids.has(n.id)))
    if (activeDevice?.nativeDevice) {
      for (const n of list) {
        if (n.key) runNativePhoneCommand(activeDevice.nativeDevice.id, 'notification.dismiss', { key: n.key }, 7000).catch(() => {})
      }
    }
    setNotice(`Dismissed ${list.length} notification${list.length === 1 ? '' : 's'}`)
  }, [activeDevice, visibleNotifications])

  const replyNotification = useCallback(async (n, text) => {
    if (!activeDevice?.nativeDevice || !n.key) return false
    try {
      await runNativePhoneCommand(activeDevice.nativeDevice.id, 'notification.reply', { key: n.key, text }, 9000)
      setNotice(`Replied to ${n.title}`)
      return true
    } catch (err) {
      setErrorNotice(err, 'Reply failed')
      return false
    }
  }, [activeDevice, setErrorNotice])

  const mediaAction = useCallback(async (action, playerId) => {
    const targetId = playerId || media.activePlayer || ''
    const nowSec = Date.now() / 1000
    let patchFields = null
    if (action === 'play') patchFields = { playing: true, position_ts: nowSec }
    else if (action === 'pause') patchFields = { playing: false, position_ts: nowSec }
    else if (action === 'mute') patchFields = { muted: true }
    else if (action === 'unmute') patchFields = { muted: false }
    if (targetId && (patchFields || action === 'toggle-mute' || action === 'play-pause')) {
      setMedia((prev) => {
        const players = (prev.players || []).map((p) => {
          if (p.id !== targetId) return p
          const nextFields = patchFields || (action === 'toggle-mute' ? { muted: !p.muted } : { playing: !p.playing, position_ts: nowSec })
          mediaOptimisticRef.current = { until: Date.now() + 800, playerId: targetId, fields: nextFields }
          return { ...p, ...nextFields }
        })
        return { ...prev, players }
      })
    }
    if (remoteWsRef.current?.send({ type: 'media_action', action, player: playerId || null })) return
    try {
      await api.post('/remote/media/action', { action, player: playerId || null })
    } catch (err) {
      setErrorNotice(err, 'Media control unavailable')
    }
  }, [media.activePlayer, setErrorNotice])

  const mediaSeek = useCallback(async (posSec, playerId) => {
    const pos = Math.max(0, Math.round(posSec))
    const tsNow = Date.now() / 1000
    if (playerId) {
      mediaOptimisticRef.current = { until: Date.now() + 700, playerId, fields: { position: pos, position_ts: tsNow } }
    }
    setMedia((prev) => ({
      ...prev,
      players: (prev.players || []).map((p) => (p.id === playerId ? { ...p, position: pos, position_ts: tsNow } : p)),
      position: pos,
    }))
    if (remoteWsRef.current?.send({ type: 'media_seek', position: pos, player: playerId || null })) return
    await api.post('/remote/media/seek', { position: pos, player: playerId || null }).catch(() => {})
  }, [])

  const pcVolumeChange = useCallback((vol, flush = false) => {
    const next = Math.max(0, Math.min(100, Math.round(Number(vol) || 0)))
    setMedia((prev) => ({ ...prev, volume: next, muted: false }))
    const pushVol = (val) => {
      if (remoteWsRef.current?.send({ type: 'set_volume', volume: val })) return
      api.post('/remote/media/volume', { volume: val }).catch((err) => setErrorNotice(err, 'Volume unavailable'))
    }
    const state = volumeThrottleRef.current
    if (flush) {
      if (state.timer) {
        window.clearTimeout(state.timer)
        state.timer = null
      }
      state.pendingVol = null
      state.lastSent = Date.now()
      pushVol(next)
      return
    }
    const now = Date.now()
    if (now - state.lastSent >= 50) {
      state.lastSent = now
      state.pendingVol = null
      pushVol(next)
      return
    }
    state.pendingVol = next
    if (!state.timer) {
      state.timer = window.setTimeout(() => {
        state.timer = null
        if (state.pendingVol !== null) {
          const v = state.pendingVol
          state.pendingVol = null
          state.lastSent = Date.now()
          pushVol(v)
        }
      }, 50)
    }
  }, [setErrorNotice])

  const togglePcMute = useCallback(async () => {
    const nextMuted = !media.muted
    setMedia((prev) => ({ ...prev, muted: nextMuted }))
    if (remoteWsRef.current?.send({ type: 'set_mute', muted: nextMuted })) return
    await api.post('/remote/media/mute', { muted: nextMuted }).catch((err) => setErrorNotice(err, 'Mute unavailable'))
  }, [media.muted, setErrorNotice])

  const togglePcMicMute = useCallback(async (nextArg) => {
    const desired = typeof nextArg === 'boolean' ? nextArg : !media.mic_muted
    setMedia((prev) => ({ ...prev, mic_muted: desired }))
    if (remoteWsRef.current?.send({ type: 'set_mic_mute', muted: desired })) return
    await api.post('/remote/media/mic', { muted: desired }).catch((err) => setErrorNotice(err, 'Microphone control unavailable'))
  }, [media.mic_muted, setErrorNotice])

  const togglePcRadio = useCallback(async (patch) => {
    setPcRadios((prev) => ({ ...prev, ...patch }))
    if (remoteWsRef.current?.send({ type: 'set_radio', ...patch })) return
    try {
      const res = await api.post('/remote/system/radios', patch)
      if (res && typeof res === 'object') setPcRadios((prev) => ({ ...prev, ...res }))
    } catch (err) {
      setErrorNotice(err, 'Could not update PC radio')
      await refreshAll()
    }
  }, [refreshAll, setErrorNotice])

  const runPowerAction = useCallback(async (action, label) => {
    try {
      const res = await api.remotePower(action)
      setNotice(`${label} requested`)
      return res
    } catch (err) {
      const msg = err?.message || ''
      if (/denied|cancel|dismiss/i.test(msg)) setNotice('Action cancelled')
      else setErrorNotice(err, `${label} failed`)
      return null
    }
  }, [setErrorNotice])

  const sendTextToPhone = useCallback(async (text) => {
    const clean = String(text || '').trim()
    if (!clean) return
    try {
      await api.post('/phone/input', { text: clean })
      setNotice('Typed text on the phone')
      return
    } catch {
      // Fall through to the paired companion clipboard when ADB is unavailable.
    }
    if (activeDevice?.nativeDevice?.permissions?.phone) {
      try {
        await runNativePhoneCommand(activeDevice.nativeDevice.id, 'clipboard.set', { text: clean }, 9000)
        setNotice('Copied text to the phone clipboard')
        return
      } catch (err) {
        setErrorNotice(err, 'Could not type on the phone')
        return
      }
    }
    setError('Connect USB ADB or pair the Amethyst Android app to type on the phone.')
  }, [activeDevice, setErrorNotice])

  const sendPhoneKey = useCallback(async (key) => {
    try {
      await api.post('/phone/input', { key })
      setNotice(`Sent ${String(key).replace(/_/g, ' ')}`)
    } catch (err) {
      setErrorNotice(err, 'Hardware keys require a USB ADB connection.')
    }
  }, [setErrorNotice])

  const updateDevicePermission = useCallback(async (name, value) => {
    const dev = activeDevice?.nativeDevice
    if (!dev) return
    const nextPerms = { ...(dev.permissions || {}), [name]: value }
    try {
      await api.updateDevicePermissions(dev.id, nextPerms)
      setNativePhones((prev) => prev.map((p) => (p.id === dev.id ? { ...p, permissions: nextPerms } : p)))
      setNotice(`Updated ${name} permission`)
    } catch (err) {
      setErrorNotice(err, 'Could not update device permission')
    }
  }, [activeDevice, setErrorNotice])

  const updateBackendSetting = useCallback(async (patch) => {
    try {
      const res = await api.updateSettings(patch)
      setApiSettings(res)
      setNotice('Setting saved')
    } catch (err) {
      setErrorNotice(err, 'Could not save setting')
    }
  }, [setErrorNotice])

  const refreshDevice = useCallback(async () => {
    if (activeDevice) await hydrateDeviceLiveData(activeDevice)
  }, [activeDevice, hydrateDeviceLiveData])

  const disconnectDevice = useCallback(async (device) => {
    const target = device || activeDevice
    if (!target) return
    skipAutoRuleRef.current = true
    if (target.kind === 'native' || target.nativeDevice) {
      await api.disconnectDevice(target.id).catch(() => {})
      setNativePhones((prev) => prev.map((p) => (p.id === target.id ? { ...p, online: false } : p)))
    } else {
      await api.revokeDevice(target.id).catch(() => {})
    }
    setNotice(`Disconnected ${target.name}`)
    lastHydratedKeyRef.current = ''
    await refreshAll()
  }, [activeDevice, refreshAll])

  const unpairDevice = useCallback(async (device) => {
    const target = device || activeDevice
    if (!target) return
    skipAutoRuleRef.current = true
    if (target.kind === 'native' || target.nativeDevice) {
      await api.revokeDeviceV2(target.id)
    } else {
      await api.revokeDevice(target.id)
    }
    if (selectedKey === target.key) setSelectedKey('')
    setNotice(`Unpaired ${target.name}`)
    lastHydratedKeyRef.current = ''
    await refreshAll()
  }, [activeDevice, refreshAll, selectedKey])

  const reconnectDevice = useCallback(async (device) => {
    const target = device || activeDevice
    if (!target) {
      navigate('pair')
      return false
    }
    setBusy(true)
    try {
      if (target.key && target.key !== selectedKey) setSelectedKey(target.key)
      if (target.nativeDevice?.id) {
        const res = await api.requestDeviceReconnect(target.nativeDevice.id)
        if (res?.already_online) {
          await hydrateDeviceLiveData(target)
          setNativePhones((prev) => prev.map((p) => (p.id === target.id ? { ...p, online: true } : p)))
          setNotice(`Connected to ${target.name}`)
        } else {
          setNotice(`Reconnect request sent to ${target.name}. Tap Approve on your phone.`)
        }
      } else {
        setNotice(`Refreshing connection to ${target.name}`)
      }
      await refreshAll()
      return true
    } catch (err) {
      setErrorNotice(err, `Could not send reconnect request to ${target.name}.`)
      return false
    } finally {
      setBusy(false)
    }
  }, [activeDevice, hydrateDeviceLiveData, navigate, refreshAll, selectedKey, setErrorNotice])

  // ------------------------------------------------------------------ derived data
  const timeline = useMemo(() => {
    const now = Date.now()
    const days = Number(uiPrefs.activityDays) || 30
    const clearedAt = Number(uiPrefs.timelineClearedAt) || 0
    const rows = []
    for (const file of transfers) {
      const ts = Number(file.modified) ? Number(file.modified) * 1000 : 0
      rows.push({
        id: `tl-file-${file.name}`,
        icon: 'files',
        title: `${file.name} in Transfers`,
        detail: file.size_bytes || file.size ? `${Math.max(1, Math.round(Number(file.size_bytes || file.size) / 1024))} KB` : 'File',
        timeLabel: ts ? formatNotifyTime(ts) : 'Recent',
        ts,
        actionLabel: 'Download',
        url: appendAuthToken(`${getBase()}/remote/files/download/${encodeURIComponent(file.name)}`),
        download: file.name,
      })
    }
    for (const file of Array.isArray(shared?.files) ? shared.files : []) {
      const ts = Number(file.modified) ? Number(file.modified) * 1000 : 0
      rows.push({
        id: `tl-shared-${file.name}`,
        icon: 'files',
        title: `${file.name} in synced folder`,
        detail: 'Shared folder',
        timeLabel: ts ? formatNotifyTime(ts) : 'Recent',
        ts,
        actionLabel: 'Download',
        url: appendAuthToken(`${getBase()}/remote/shared/download/${encodeURIComponent(file.name)}`),
        download: file.name,
      })
    }
    for (const note of Array.isArray(shared?.notes) ? shared.notes : []) {
      const ts = Number(note.createdAt || note.updatedAt) || 0
      rows.push({
        id: `tl-note-${note.id}`,
        icon: 'clipboard',
        title: `Note saved: ${String(note.text || '').slice(0, 48)}${String(note.text || '').length > 48 ? '…' : ''}`,
        detail: note.source === 'phone' ? 'From phone' : 'From this PC',
        timeLabel: ts ? formatNotifyTime(ts) : 'Recent',
        ts,
        actionLabel: '',
      })
    }
    for (const r of activityAudit) {
      const parsed = r.created_at ? Date.parse(r.created_at) : 0
      rows.push({
        id: `tl-audit-${r.id}`,
        icon: 'shield',
        title: String(r.action || 'Action').replace(/nectarlink/gi, 'phone link').replace(/_/g, ' '),
        detail: r.decision || 'Audit',
        timeLabel: parsed ? formatNotifyTime(parsed) : 'Recent',
        ts: Number.isFinite(parsed) ? parsed : 0,
        actionLabel: r.decision || '',
      })
    }
    return rows
      .filter((row) => {
        if (clearedAt && row.ts && row.ts < clearedAt) return false
        if (row.ts && row.ts > 0 && now - row.ts > days * 86400 * 1000) return false
        return true
      })
      .sort((a, b) => (b.ts || 0) - (a.ts || 0))
      .slice(0, 50)
  }, [transfers, shared, activityAudit, uiPrefs.activityDays, uiPrefs.timelineClearedAt])

  // Automation engine: phone disconnect/connect and battery rules
  useEffect(() => {
    if (!activeDevice) {
      prevOnlineRef.current = null
      return
    }
    const prev = prevOnlineRef.current
    prevOnlineRef.current = online
    if (prev === null || prev === online) return
    if (skipAutoRuleRef.current) {
      skipAutoRuleRef.current = false
      return
    }
    const rules = Array.isArray(uiPrefsRef.current.rules) && uiPrefsRef.current.rules.length
      ? uiPrefsRef.current.rules
      : DEFAULT_RULES
    const trigger = prev && !online ? 'disconnect' : !prev && online ? 'connect' : null
    if (!trigger) return
    for (const rule of rules) {
      if (!rule.enabled || rule.trigger !== trigger) continue
      if (rule.action === 'lock') runPowerAction('lock', 'Lock PC')
      else if (rule.action === 'alert') setNotice(trigger === 'disconnect' ? 'Phone disconnected' : 'Phone connected')
      else if (rule.action === 'unmute' && media.muted) togglePcMute()
      else if (rule.action === 'mute' && !media.muted) togglePcMute()
    }
  }, [online, activeDevice, media.muted, runPowerAction, togglePcMute])

  useEffect(() => {
    const level = Number(phoneStatus?.battery?.level)
    const charging = Boolean(phoneStatus?.battery?.charging)
    if (!activeDevice || !Number.isFinite(level)) {
      batteryAlertRef.current = false
      return
    }
    const rules = (Array.isArray(uiPrefsRef.current.rules) && uiPrefsRef.current.rules.length
      ? uiPrefsRef.current.rules
      : DEFAULT_RULES).filter((r) => r.enabled && r.trigger === 'battery_low')
    const maxThreshold = rules.reduce((m, r) => Math.max(m, Number(r.threshold) || 20), 0)
    if (charging || (maxThreshold && level > maxThreshold + 5)) {
      batteryAlertRef.current = false
      return
    }
    if (batteryAlertRef.current) return
    for (const rule of rules) {
      const threshold = Number(rule.threshold) || 20
      if (level <= threshold) {
        batteryAlertRef.current = true
        if (rule.action === 'alert') {
          setNotice(`Phone battery is at ${level}%`)
          pushToast({ app: 'Phone', title: 'Battery low', body: `${activeDevice.name} is at ${level}%`, color: '#b3650a' })
        } else if (rule.action === 'unmute' && media.muted) togglePcMute()
        else if (rule.action === 'mute' && !media.muted) togglePcMute()
        else if (rule.action === 'lock') runPowerAction('lock', 'Lock PC')
        break
      }
    }
  }, [activeDevice, phoneStatus?.battery?.level, phoneStatus?.battery?.charging, pushToast, runPowerAction, togglePcMute, media.muted])

  // ------------------------------------------------------------------ sheet metadata
  const now = new Date()
  const homeNeedsConnection = view === 'home' && (!activeDevice || !online)
  let title = 'Home'
  let sub = formatFullDate(now)
  let actions = []
  let pivot = null

  if (view === 'home') {
    if (homeNeedsConnection) {
      title = 'Connect your phone'
      sub = 'Pair once, then it reconnects on its own'
      actions = [{ id: 'pair', label: 'Pair a device', primary: true, icon: 'plus', onClick: () => navigate('pair') }]
    } else {
      title = formatGreeting(now)
      sub = formatFullDate(now)
    }
  } else if (view === 'notifications') {
    title = 'Notifications'
    sub = 'Everything your phone has shown you'
  } else if (view === 'messages') {
    title = 'Messages'
    sub = 'SMS, WhatsApp, Instagram and more, in one place'
  } else if (view === 'calls') {
    title = 'Calls'
    sub = 'Calls on this PC'
  } else if (view === 'photos') {
    title = 'Photos and files'
    sub = 'Folders, photos and the files on your phone'
    actions = [
      { id: 'take', label: 'Take a photo', icon: 'camera', onClick: () => openCamera({ mode: 'photo', source: 'phone' }) },
      { id: 'scan', label: 'Scan document', icon: 'scan', onClick: () => openCamera({ mode: 'scan', source: 'phone' }) },
    ]
    pivot = {
      active: photoTab,
      onChange: (id) => { setPhotoTab(id); if (id !== 'photos') setPhotoSelectMode(false) },
      items: [
        { id: 'photos', label: 'Photos' },
        { id: 'files', label: 'Files' },
      ],
    }
  } else if (view === 'share') {
    title = 'Share'
    sub = 'Clipboard, transfers, notes and sync'
    actions = shareTab === 'transfers'
      ? [{ id: 'upload', label: 'Upload', icon: 'upload', onClick: triggerUpload }]
      : []
    pivot = {
      active: shareTab,
      onChange: (id) => setShareTab(id),
      items: [
        { id: 'clipboard', label: 'Clipboard' },
        { id: 'transfers', label: 'Transfers' },
        { id: 'chat', label: 'Notes' },
        { id: 'timeline', label: 'Timeline' },
        { id: 'folders', label: 'Folder sync' },
      ],
    }
  } else if (view === 'apps') {
    title = 'Apps'
    sub = 'Each opens in its own window'
    actions = [{
      id: 'install',
      label: 'Install on phone',
      icon: 'download',
      onClick: () => navigate('settings', { settingsCategory: 'Install on a phone' }),
    }]
  } else if (view === 'screen') {
    title = 'Screen'
    sub = 'Mirror, camera, sound and remote control'
    actions = [{ id: 'mirror', label: 'Start mirroring', primary: true, onClick: startMirror }]
    pivot = {
      active: screenTab,
      onChange: (id) => setScreenTab(id),
      items: [
        { id: 'mirror', label: 'Mirror' },
        { id: 'webcam', label: 'Webcam' },
        { id: 'audio', label: 'Audio' },
        { id: 'remote', label: 'Remote control' },
      ],
    }
  } else if (view === 'tools') {
    title = 'Tools'
    sub = 'Deck, automations, power and windows'
    actions = toolTab === 'deck'
      ? [{ id: 'add', label: 'Add tile', icon: 'plus', onClick: addDeckTile }]
      : []
    pivot = {
      active: toolTab,
      onChange: (id) => setToolTab(id),
      items: [
        { id: 'deck', label: 'Deck' },
        { id: 'automations', label: 'Automations' },
        { id: 'api', label: 'Agents and API' },
        { id: 'power', label: 'Power and security' },
        { id: 'windows', label: 'Windows and tray' },
      ],
    }
  } else if (view === 'settings') {
    title = settingsCategory || 'Settings'
    sub = settingsCategory ? 'Phone Hub settings' : 'All options'
  } else if (view === 'search') {
    title = 'Command palette'
    sub = 'Actions, contacts, apps, clips and files'
  } else if (view === 'guide') {
    title = 'Guide'
    sub = 'What Phone Hub can do'
  } else if (view === 'pair') {
    title = 'Pair a device'
    sub = 'Phone or another PC'
  }

  const isCanvasView = view === 'home' || view === 'share' || view === 'screen' || view === 'apps' || view === 'tools' || view === 'pair'
  const hideSheetHeader = view === 'home' || view === 'pair'
  const fillSheet = view === 'messages' || view === 'calls' || (view === 'share' && shareTab === 'chat')
  const appsFull = view === 'apps'

  let content = null
  if (view === 'home') content = homeNeedsConnection ? <PhoneHubConnectSection /> : <PhoneHubHomeSection />
  else if (view === 'notifications') content = <PhoneHubNotificationsSection />
  else if (view === 'messages') content = <PhoneHubMessagesSection />
  else if (view === 'calls') content = <PhoneHubCallsSection />
  else if (view === 'photos') content = <PhoneHubPhotosSection key={photoTab} />
  else if (view === 'share') content = <PhoneHubShareSection key={shareTab} />
  else if (view === 'apps') content = <PhoneHubAppsSection />
  else if (view === 'screen') content = <PhoneHubScreenSection key={screenTab} />
  else if (view === 'tools') content = toolTab === 'deck' ? <PhoneHubDeckSection /> : <PhoneHubToolsSection key={toolTab} />
  else if (view === 'settings') content = <PhoneHubSettingsSection key={settingsCategory || 'root'} />
  else if (view === 'search') content = <PhoneHubSearchSection />
  else if (view === 'guide') content = <PhoneHubGuideSection />
  else if (view === 'pair') content = <PhoneHubPairSection />

  const textScale = (Number(uiPrefs.textSize) || 100) / 100

  const contextValue = {
    // UI
    view, navigate, openSearch, closeSearch, photoTab, setPhotoTab, shareTab, setShareTab,
    screenTab, setScreenTab, toolTab, setToolTab, settingsCategory, setSettingsCategory,
    photoSelectMode, setPhotoSelectMode,
    smsPrefill, setSmsPrefill, clearSmsPrefill: () => setSmsPrefill(''),
    deckSelectedId, setDeckSelectedId, mirrorStartNonce, startMirror, addDeckTile,
    uiPrefs, updateUiPrefs, textScale, latestOtp,
    // status + data
    loading, busy, error, setError, notice, setNotice, setErrorNotice,
    activeDevice, devices, online, phoneStatus, phoneControls, phonePerms,
    pcHostname, pingMs, pcRadios, audioState, soundPrefs, ringing,
    notifications, ruleNotifications, visibleNotifications, unreadNotifications, unreadMessages, unreadThreads,
    readNotifSet, archivedNotifSet, readThreadSet, archivedThreadSet,
    setNotificationRead, markNotificationsRead, markAllNotificationsRead,
    setNotificationsArchived, setThreadsArchived, setThreadsRead,
    clips, photos, media, shared, transfers, timeline, apiSettings, apiHealth, appVersion,
    // modals
    cameraModal, openCamera, closeCamera, advancedOpen, openAdvanced, closeAdvanced: () => setAdvancedOpen(false),
    // binders
    refreshAll, refreshDevice, reconnectDevice, disconnectDevice, unpairDevice, hydrateDeviceLiveData,
    askPermission, toggleRing, toggleNativeControl, toggleSpeakerBridge, toggleMicBridge,
    updateSoundPrefs, dismissNotification, dismissAllNotifications, replyNotification,
    copyText: handleCopyText,
    mediaAction, mediaSeek, pcVolumeChange, togglePcMute, togglePcMicMute, togglePcRadio,
    runPowerAction, sendTextToPhone, sendPhoneKey,
    updateDevicePermission, updateBackendSetting,
    // clipboard
    togglePinClip, copyClip, clearClipHistory, sendToPhoneClipboard, sendPcClipboardToPhone,
    sendLinkToPhone, refreshClipboards,
    // transfers + shared
    refreshTransfers, uploadFiles, triggerUpload,
    refreshShared, uploadSharedFile, deleteSharedFile, sendSharedNote, toggleSharedNotePin, deleteSharedNote,
    clearTimeline,
    // advanced
    nlAvailable, nlDevices,
  }

  return (
    <PhoneHubContext.Provider value={contextValue}>
      <div className="phx-app" style={{ '--phx-text-scale': textScale }}>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={handleFileInput}
          aria-hidden="true"
          tabIndex={-1}
        />

        <TopBar />

        <div className={`phx-body is-wide${fillSheet ? ' is-fill' : ''}${appsFull ? ' is-apps-full' : ''}`}>
          <main className={`phx-sheet ${isCanvasView ? 'is-canvas' : 'is-card-full'}${fillSheet ? ' is-fill' : ''}${appsFull ? ' is-apps-full' : ''}`}>
            {!hideSheetHeader && <SheetHeader title={title} sub={sub} actions={actions} />}
            {pivot && <Pivot items={pivot.items} active={pivot.active} onChange={pivot.onChange} label={`${title} sections`} />}
            <div key={view} className="phx-view">
              {content}
            </div>
          </main>
        </div>

        {(error || notice) && (
          <div className={`phx-banner${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'}>
            <span>{error || notice}</span>
            <button type="button" onClick={() => (error ? setError('') : setNotice(''))}>Dismiss</button>
          </div>
        )}

        {toasts.length > 0 && (
          <div className="phx-toasts" aria-live="polite">
            {toasts.map((t) => (
              <div className="phx-toast" key={t.id}>
                <span className="phx-appd" style={{ background: t.color || 'var(--phx-accent)' }} aria-hidden="true" />
                <div style={{ minWidth: 0 }}>
                  <div className="phx-nm" style={{ marginBottom: 2 }}>
                    <span>{t.app}</span>
                    <span className="phx-tm" style={{ marginLeft: 'auto' }}>Now</span>
                  </div>
                  <b>{t.title}</b>
                  {t.body ? <div className="phx-mut">{t.body}</div> : null}
                </div>
              </div>
            ))}
          </div>
        )}

        {cameraModal && <PhoneHubCameraModal />}

        {advancedOpen && (
          <div
            className="phx-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Advanced bridge tools"
            onMouseDown={(e) => { if (e.target === e.currentTarget) setAdvancedOpen(false) }}
          >
            <div className="phx-modal is-wide">
              <div className="phx-modal-head">
                <h2>Advanced phone bridge tools</h2>
                <button type="button" className="phx-b phx-btn-sm" onClick={() => setAdvancedOpen(false)}>
                  <Icon name="x" size={14} /> Close
                </button>
              </div>
              <NativePhonePanel onRefreshDevices={refreshAll} />
              {nlAvailable && <PhoneFeatures devices={nlDevices} onNearbyPaired={refreshAll} />}
            </div>
          </div>
        )}
      </div>
    </PhoneHubContext.Provider>
  )
}
