import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { api, appendAuthToken, copyText, getBase } from '../api'
import AppButton from '../components/ui/AppButton.jsx'
import { Input } from '../components/ui/input.tsx'
import NativePhonePanel from './NativePhonePanel.jsx'
import PhoneFeatures from './PhoneFeatures.jsx'
import PhoneDock from './phonehub/PhoneDock.jsx'
import PhoneHomeSection from './phonehub/PhoneHomeSection.jsx'
import PhoneNotificationsSection from './phonehub/PhoneNotificationsSection.jsx'
import PhoneMessagesSection from './phonehub/PhoneMessagesSection.jsx'
import PhoneCallsSection from './phonehub/PhoneCallsSection.jsx'
import PhonePhotosSection from './phonehub/PhonePhotosSection.jsx'
import PhoneAppsSection from './phonehub/PhoneAppsSection.jsx'
import { PhoneDeckSection, PhoneGuideSection, PhoneSettingsSection } from './phonehub/PhoneMetaSections.jsx'
import PhoneScreenMirror from './phonehub/PhoneScreenMirror.jsx'
import { parseAvcCodecString } from '../lib/phone/h264.js'
import {
  askPhonePermission,
  extractFirstUrl,
  extractOtpCode,
  formatFullDate,
  getPhoneSoundPrefs,
  loadPhoneHubBaseSnapshot,
  runNativePhoneCommand,
  setPhoneSoundPrefs,
  subscribePhoneEvents,
  subscribeRemoteDesktopWs,
  uploadPhoneFile,
} from './phoneHubClient.js'
import './phone-hub.css'

const CUSTOMIZE_KEY = 'amethyst.phonehub.cards.v1'

const DEFAULT_CARDS = {
  screen: true,
  controls: true,
  notifications: true,
  messages: true,
  media: true,
  send: true,
  clipboard: true,
  chat: true,
  photos: true,
  apps: true,
  activity: true,
}

function loadCardPrefs() {
  try {
    const raw = localStorage.getItem(CUSTOMIZE_KEY)
    if (!raw) return DEFAULT_CARDS
    return { ...DEFAULT_CARDS, ...JSON.parse(raw) }
  } catch {
    return DEFAULT_CARDS
  }
}

function normalizeMediaSnapshot(raw) {
  if (!raw || typeof raw !== 'object') {
    return { title: 'Nothing playing', artist: 'No active media', playing: false, muted: false, volume: 100, players: [], activePlayer: '', default_sink: null, position: 0, duration: 0 }
  }
  const players = Array.isArray(raw.players) ? raw.players : []
  const primary = players[0] || null
  return {
    title: primary?.title || raw.now_playing?.title || raw.title || 'Nothing playing',
    artist: primary?.artist || raw.now_playing?.artist || raw.artist || 'No active media',
    playing: String(primary?.status || raw.status || '').toLowerCase() === 'playing',
    muted: Boolean(raw.muted),
    volume: typeof raw.volume === 'number' ? raw.volume : 100,
    players,
    activePlayer: raw.activePlayer || primary?.player || '',
    default_sink: raw.default_sink || null,
    sink: raw.default_sink?.description || raw.sink || '',
    position: typeof primary?.position === 'number' ? primary.position : Number(raw.position || 0),
    duration: typeof primary?.duration === 'number' ? primary.duration : Number(raw.duration || 0),
  }
}

export default function PhoneHub() {
  const [activeSection, setActiveSection] = useState('home')
  const [prefillSmsAddress, setPrefillSmsAddress] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [cardPrefs, setCardPrefs] = useState(loadCardPrefs)

  // Host + devices state
  const [pcHostname, setPcHostname] = useState('this PC')
  const [pingMs, setPingMs] = useState(null)
  const [nlAvailable, setNlAvailable] = useState(false)
  const [nlDevices, setNlDevices] = useState([])
  const [nativePhones, setNativePhones] = useState([])
  const [selectedKey, setSelectedKey] = useState('')
  const [pcRadios, setPcRadios] = useState({ wifi: null, bluetooth: null })
  const [audioState, setAudioState] = useState({ speakerOn: false, micOn: false })
  const [soundPrefs, setSoundPrefs] = useState({ enabled: true, volume: 100 })

  // Live phone state
  const [phoneStatus, setPhoneStatus] = useState(null)
  const [phoneControls, setPhoneControls] = useState(null)
  const [phonePerms, setPhonePerms] = useState(null)
  const [ringing, setRinging] = useState(false)
  const [notifications, setNotifications] = useState([])
  const [clipHistory, setClipHistory] = useState([])
  const [photos, setPhotos] = useState([])
  const [activityRows, setActivityRows] = useState([])
  const [media, setMedia] = useState(() => normalizeMediaSnapshot(null))
  const [screenPreviewUrl, setScreenPreviewUrl] = useState('')
  const [callState, setCallState] = useState(null)

  // Interactive panels & transfers
  const [transfers, setTransfers] = useState([])
  const [noteInput, setNoteInput] = useState('')
  const [sentNotes, setSentNotes] = useState([])
  const [modal, setModal] = useState(null) // 'pair' | 'files' | 'control' | 'advanced' | 'camera'
  const [remoteTypeText, setRemoteTypeText] = useState('')
  const [phoneFiles, setPhoneFiles] = useState([])
  const [phoneFilesPath, setPhoneFilesPath] = useState('')
  const [webcamShot, setWebcamShot] = useState('')
  const [webcamSource, setWebcamSource] = useState('phone')
  const [phoneCamLive, setPhoneCamLive] = useState(false)
  const [phoneCamMeta, setPhoneCamMeta] = useState(null)

  // Pairing modal state
  const [v2Pair, setV2Pair] = useState(null)
  const [v2Status, setV2Status] = useState(null)
  const [v2Qr, setV2Qr] = useState('')

  const fileInputRef = useRef(null)
  const remoteWsRef = useRef(null)

  const devices = useMemo(() => {
    const out = []
    for (const d of nativePhones) {
      out.push({
        key: `native:${d.id}`,
        kind: 'native',
        id: d.id,
        name: d.name || 'Android Companion',
        online: true,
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
    [devices, selectedKey]
  )

  const hydrateDeviceLiveData = useCallback(async (dev) => {
    if (!dev) return
    if (dev.nativeDevice && dev.nativeDevice.permissions?.phone === true) {
      const id = dev.nativeDevice.id
      const [stRes, ctrlRes, notifRes, clipRes, photosRes] = await Promise.allSettled([
        runNativePhoneCommand(id, 'status.get', {}, 9000),
        runNativePhoneCommand(id, 'control.get', {}, 9000),
        runNativePhoneCommand(id, 'notifications.list', { limit: 30 }, 9000),
        runNativePhoneCommand(id, 'clipboard.get', {}, 7000),
        runNativePhoneCommand(id, 'photos.list', { limit: 8 }, 7000),
      ])

      if (stRes.status === 'fulfilled' && stRes.value) {
        setPhoneStatus(stRes.value)
        if (stRes.value.permissions) setPhonePerms(stRes.value.permissions)
      }
      if (ctrlRes.status === 'fulfilled' && ctrlRes.value) {
        setPhoneControls(ctrlRes.value)
      }
      const rawNotifs = notifRes.status === 'fulfilled'
        ? (notifRes.value?.items || notifRes.value?.notifications || [])
        : []
      if (Array.isArray(rawNotifs)) {
        setNotifications(
          rawNotifs.map((n, idx) => ({
            id: n.key || `notif-${idx}`,
            key: n.key || '',
            title: n.title || n.app || n.appName || 'Notification',
            body: n.text || '',
            app: n.app || n.appName || n.package || n.packageName || 'Phone',
            postTime: n.postTime || 0,
            timeLabel: 'Now',
            otp: extractOtpCode(`${n.title || ''} ${n.text || ''}`),
          }))
        )
      }
      if (photosRes.status === 'fulfilled' && Array.isArray(photosRes.value?.items)) {
        const items = photosRes.value.items.slice(0, 4)
        setPhotos(items.map((row) => ({ ...row, thumbUrl: '' })))
        // Hydrate small Home preview thumbnails quietly
        Promise.allSettled(
          items.map(async (row) => {
            if (!row.id) return null
            const tRes = await runNativePhoneCommand(id, 'photos.thumbnail', { id: row.id, size: 180 }, 7000)
            return tRes?.ok && tRes?.dataUrl ? { id: row.id, dataUrl: tRes.dataUrl } : null
          })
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
      if (clipRes.status === 'fulfilled' && clipRes.value?.text) {
        const txt = String(clipRes.value.text)
        setClipHistory((prev) => {
          const filtered = prev.filter((c) => c.source !== 'Phone')
          return [
            { id: 'clip-phone', text: txt, subtitle: 'Copied on your phone', source: 'Phone', url: extractFirstUrl(txt) },
            ...filtered,
          ]
        })
      }
    }

    try {
      const adbShot = await api.get('/phone/screen/snapshot')
      if (adbShot?.image) setScreenPreviewUrl(adbShot.image)
    } catch {
      // Optional USB ADB capture
    }
  }, [])

  const refreshAll = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [snap, snd] = await Promise.all([
        loadPhoneHubBaseSnapshot(),
        getPhoneSoundPrefs().catch(() => null),
      ])
      if (snd && typeof snd === 'object') setSoundPrefs(snd)
      setNlAvailable(snap.nlAvailable)
      setNlDevices(snap.nlDevices)
      setNativePhones(snap.nativePhones)
      setPcHostname(snap.pcHostname)
      setMedia((prev) => ({ ...prev, ...normalizeMediaSnapshot(snap.media) }))

      const primaryNativeId = snap.nativePhones?.[0]?.id
      const liveDev = primaryNativeId ? snap.liveState?.devices?.[primaryNativeId] : null
      if (liveDev) {
        if (liveDev.battery || liveDev.connectivity) {
          setPhoneStatus((prev) => ({
            ...(prev || {}),
            ...(liveDev.battery ? { battery: liveDev.battery } : {}),
            ...(liveDev.connectivity ? { connectivity: liveDev.connectivity } : {}),
          }))
        }
        if (liveDev.controls) setPhoneControls(liveDev.controls)
        if (liveDev.permissions) setPhonePerms(liveDev.permissions)
        if (Array.isArray(liveDev.notifications) && liveDev.notifications.length > 0) {
          setNotifications(
            liveDev.notifications.map((n, idx) => ({
              id: n.key || `notif-init-${idx}`,
              key: n.key || '',
              title: n.title || n.app || n.appName || 'Notification',
              body: n.text || '',
              app: n.app || n.appName || n.package || n.packageName || 'Phone',
              postTime: n.postTime || Date.now(),
              timeLabel: 'Live',
              otp: extractOtpCode(`${n.title || ''} ${n.text || ''}`),
            }))
          )
        }
      }

      const pcClips = snap.pcClipboard
        ? [
            {
              id: 'clip-pc',
              text: snap.pcClipboard,
              subtitle: `Copied on ${snap.pcHostname}`,
              source: 'PC',
              url: extractFirstUrl(snap.pcClipboard),
            },
          ]
        : []
      setClipHistory(pcClips)

      const mediaFiles = [...snap.receivedFiles, ...snap.nlFiles]
      const activities = [
        ...mediaFiles.slice(0, 4).map((f, idx) => ({
          id: `act-file-${idx}`,
          title: `${f.name} received`,
          timeLabel: f.modified ? new Date(Number(f.modified) * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Recent',
          actionLabel: 'Open',
          url: f.url ? appendAuthToken(f.url) : '',
        })),
        ...snap.auditRows.slice(0, 4).map((r) => ({
          id: `act-audit-${r.id}`,
          title: String(r.action || 'Action').replace(/nectarlink/gi, 'phone_link').replace(/_/g, ' '),
          timeLabel: r.created_at ? new Date(r.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Recent',
          actionLabel: r.decision || 'Done',
          url: '',
        })),
      ]
      setActivityRows(activities.slice(0, 6))
    } catch (err) {
      setError(err.message || 'Could not reach Amethyst backend.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    Promise.resolve().then(() => refreshAll())
  }, [refreshAll])

  // Real-time sub-20ms PC telemetry WS (/api/remote/ws)
  useEffect(() => {
    const conn = subscribeRemoteDesktopWs({
      onLatency: (ms) => setPingMs(ms),
      onSnapshot: (data) => {
        if (data.media) setMedia((prev) => ({ ...normalizeMediaSnapshot(data.media), activePlayer: prev.activePlayer || '' }))
        if (data.radios) setPcRadios(data.radios)
        if (data.audio) setAudioState(data.audio)
      },
      onEvent: (event, data) => {
        if (event === 'media_state' && data) {
          setMedia((prev) => ({ ...normalizeMediaSnapshot(data), activePlayer: prev.activePlayer || '' }))
        } else if (event === 'radios_state' && data) {
          setPcRadios(data)
        } else if (event === 'audio_state' && data) {
          setAudioState(data)
        }
      },
    })
    remoteWsRef.current = conn
    return () => conn.close()
  }, [])

  // Auto-hydrate selected device telemetry once loaded
  const lastHydratedKeyRef = useRef('')
  useEffect(() => {
    if (!activeDevice) return
    if (lastHydratedKeyRef.current === activeDevice.key) return
    lastHydratedKeyRef.current = activeDevice.key
    Promise.resolve().then(() => hydrateDeviceLiveData(activeDevice))
  }, [activeDevice, hydrateDeviceLiveData])

  // Real-time phone bridge SSE (/api/phone/events/stream)
  useEffect(() => {
    const nativeId = activeDevice?.nativeDevice?.id || null
    const mapNotif = (n, idx = 0) => ({
      id: n.key || `notif-${idx}-${Date.now()}`,
      key: n.key || '',
      title: n.title || n.app || n.appName || 'Notification',
      body: n.text || '',
      app: n.app || n.appName || n.package || n.packageName || 'Phone',
      postTime: n.postTime || Date.now(),
      timeLabel: 'Live',
      otp: extractOtpCode(`${n.title || ''} ${n.text || ''}`),
    })
    return subscribePhoneEvents(nativeId, {
      onSnapshot: (snap) => {
        if (snap?.sound_prefs) setSoundPrefs(snap.sound_prefs)
        const devState = snap?.device || (nativeId ? snap?.devices?.[nativeId] : null)
        if (devState) {
          if (devState.battery || devState.connectivity) {
            setPhoneStatus((prev) => ({
              ...(prev || {}),
              ...(devState.battery ? { battery: devState.battery } : {}),
              ...(devState.connectivity ? { connectivity: devState.connectivity } : {}),
            }))
          }
          if (devState.controls) setPhoneControls(devState.controls)
          if (devState.permissions) setPhonePerms(devState.permissions)
          if (Array.isArray(devState.notifications) && devState.notifications.length > 0) {
            setNotifications(devState.notifications.map((n, idx) => mapNotif(n, idx)))
          }
        }
        const clipText = snap?.clipboard?.text
        if (clipText) {
          const src = snap.clipboard.source === 'phone' ? 'Phone' : 'PC'
          setClipHistory((prev) => [
            { id: `clip-${src.toLowerCase()}`, text: clipText, subtitle: `Synced from ${src}`, source: src, url: extractFirstUrl(clipText) },
            ...prev.filter((c) => c.source !== src),
          ])
        }
      },
      onSync: (msg) => {
        const kind = msg?.kind
        const payload = msg?.payload || {}
        if (kind === 'sound_prefs') {
          setSoundPrefs(payload)
        } else if (kind === 'battery') {
          setPhoneStatus((prev) => ({ ...(prev || {}), battery: payload }))
        } else if (kind === 'connectivity') {
          setPhoneStatus((prev) => ({ ...(prev || {}), connectivity: payload }))
        } else if (kind === 'status') {
          setPhoneStatus((prev) => ({ ...(prev || {}), ...payload }))
          if (payload.permissions) setPhonePerms(payload.permissions)
        } else if (kind === 'controls') {
          setPhoneControls(payload)
        } else if (kind === 'permissions') {
          setPhonePerms(payload)
        } else if (kind === 'notifications_snapshot' && Array.isArray(payload.items)) {
          setNotifications(payload.items.map((n, idx) => mapNotif(n, idx)))
        } else if (kind === 'notification') {
          const entry = mapNotif(payload)
          setNotifications((prev) => [entry, ...prev.filter((x) => !entry.key || x.key !== entry.key)].slice(0, 40))
        } else if (kind === 'notification_removed' && payload.key) {
          setNotifications((prev) => prev.filter((x) => x.key !== payload.key))
        } else if (kind === 'clipboard' && payload.text) {
          const src = payload.source === 'pc' ? 'PC' : 'Phone'
          setClipHistory((prev) => [
            { id: `clip-${src.toLowerCase()}`, text: payload.text, subtitle: `Synced live (${src})`, source: src, url: extractFirstUrl(payload.text) },
            ...prev.filter((c) => c.source !== src),
          ])
        } else if (kind === 'file_received' && payload.name) {
          setActivityRows((prev) => [
            { id: `act-live-${Date.now()}`, title: `${payload.name} synced`, timeLabel: 'Live', actionLabel: 'Open', url: '' },
            ...prev.slice(0, 5),
          ])
        }
      },
    })
  }, [activeDevice])

  // Pairing modal poll & QR generation
  useEffect(() => {
    if (modal !== 'pair') return undefined
    let active = true
    const timer = window.setInterval(async () => {
      try {
        if (v2Pair) {
          const st = await api.pairingV2Status()
          if (active) setV2Status(st)
          if (st?.status === 'approved' || st?.status === 'completed') refreshAll()
        }
      } catch {}
    }, 1500)
    return () => { active = false; window.clearInterval(timer) }
  }, [modal, v2Pair, refreshAll])

  useEffect(() => {
    const payload = v2Pair?.qr_payload || v2Pair?.qr_text || ''
    let active = true
    if (!payload) { Promise.resolve().then(() => { if (active) setV2Qr('') }); return () => { active = false } }
    QRCode.toDataURL(typeof payload === 'string' ? payload : JSON.stringify(payload), { width: 176, margin: 1 })
      .then((url) => { if (active) setV2Qr(url) })
      .catch(() => {})
    return () => { active = false }
  }, [v2Pair])

  const openPairingModal = async () => {
    setModal('pair')
    setError('')
    try {
      const res = await api.startPairingV2()
      setV2Pair(res)
      setV2Status({ status: 'waiting_for_phone' })
    } catch (err) {
      setError(err.message || 'Could not start pairing window')
    }
  }

  const closePairingModal = async () => {
    setModal(null)
    setV2Pair(null)
    setV2Status(null)
    api.cancelPairingV2().catch(() => {})
    api.nectarlinkCancelPairing().catch(() => {})
  }

  const handleSwitchDevice = () => {
    if (devices.length <= 1) return
    const idx = devices.findIndex((d) => d.key === activeDevice?.key)
    const nextDev = devices[(idx + 1) % devices.length]
    setSelectedKey(nextDev.key)
    hydrateDeviceLiveData(nextDev)
  }

  const handleDisconnect = async () => {
    if (!activeDevice) return
    if (activeDevice.nativeDevice) {
      await api.revokeDeviceV2(activeDevice.nativeDevice.id).catch(() => {})
    }
    setNotice(`Disconnected ${activeDevice.name}`)
    await refreshAll()
  }

  const handleMediaAction = async (action, player) => {
    if (remoteWsRef.current?.send({ type: 'media_action', action, player })) return
    setBusy(true)
    try {
      await api.post('/remote/media/action', { action, player })
    } catch (err) {
      setError(err.message || 'Media control unavailable')
    } finally {
      setBusy(false)
    }
  }

  const handleMediaSeek = async (posSec, player) => {
    setMedia((prev) => ({ ...prev, position: posSec }))
    if (remoteWsRef.current?.send({ type: 'media_seek', position: posSec, player })) return
    await api.post('/remote/media/seek', { position: posSec, player }).catch(() => {})
  }

  const handlePcVolumeChange = async (vol) => {
    setMedia((prev) => ({ ...prev, volume: vol, muted: false }))
    if (remoteWsRef.current?.send({ type: 'set_volume', volume: vol })) return
    await api.post('/remote/media/volume', { level: vol }).catch(() => {})
  }

  const handleTogglePcMute = async () => {
    const nextMuted = !media.muted
    setMedia((prev) => ({ ...prev, muted: nextMuted }))
    if (remoteWsRef.current?.send({ type: 'set_mute', muted: nextMuted })) return
    await api.post('/remote/media/mute', { muted: nextMuted }).catch((err) => setError(err.message))
  }

  const handleRingToggle = async () => {
    if (!activeDevice) { openPairingModal(); return }
    setBusy(true)
    try {
      const next = !ringing
      await runNativePhoneCommand(activeDevice.nativeDevice?.id, 'ring', { on: next })
      setRinging(next)
      setNotice(next ? `Ringing ${activeDevice.name}…` : 'Stopped ringing')
    } catch (err) {
      setError(err.message || 'Could not ring phone')
    } finally {
      setBusy(false)
    }
  }

  const handleToggleNativeControl = async (name, value) => {
    if (!activeDevice?.nativeDevice?.permissions?.phone) {
      setError('Pair the Amethyst Android app with phone access first.')
      return
    }
    try {
      const res = await runNativePhoneCommand(activeDevice.nativeDevice.id, 'control.set', { name, value })
      setPhoneControls((prev) => ({ ...(prev || {}), ...(res || {}), [name]: value }))
      setNotice(`Updated ${name}`)
    } catch (err) {
      setError(err.message)
    }
  }

  const handleToggleSpeakerBridge = async (on) => {
    if (!activeDevice?.nativeDevice?.permissions?.phone) {
      setError('Pair your phone first to route PC audio to it.')
      return
    }
    try {
      const res = await runNativePhoneCommand(activeDevice.nativeDevice.id, 'audio.speaker', { on })
      setPhoneControls((prev) => ({ ...(prev || {}), speakerOn: Boolean(res?.speakerOn ?? on) }))
      setNotice(on ? 'Streaming PC audio to phone' : 'Stopped phone speaker stream')
    } catch (err) {
      setError(err.message || 'Could not toggle phone speaker')
    }
  }

  const handleToggleMicBridge = async (on) => {
    if (!activeDevice?.nativeDevice?.permissions?.phone) {
      setError('Pair your phone first to use phone microphone.')
      return
    }
    try {
      const res = await runNativePhoneCommand(activeDevice.nativeDevice.id, 'audio.mic', { on })
      setPhoneControls((prev) => ({ ...(prev || {}), micOn: Boolean(res?.micOn ?? on) }))
      setNotice(on ? 'Phone microphone streaming to PC' : 'Stopped phone mic stream')
    } catch (err) {
      setError(err.message || 'Could not toggle phone mic')
    }
  }

  const handleSoundPrefChange = async (patch) => {
    const next = { ...soundPrefs, ...patch }
    setSoundPrefs(next)
    try {
      const saved = await setPhoneSoundPrefs(patch)
      setSoundPrefs(saved)
    } catch (err) {
      setError(err.message || 'Could not update notification sound prefs')
    }
  }

  const handleAskPermission = async (permission, reason) => {
    if (!activeDevice?.nativeDevice?.id) { openPairingModal(); return }
    setBusy(true)
    try {
      await askPhonePermission(activeDevice.nativeDevice.id, permission, reason)
      setNotice(`Sent permission prompt (${permission.replace(/_/g, ' ')})`)
    } catch (err) {
      setError(err.message || 'Could not prompt phone permission')
    } finally {
      setBusy(false)
    }
  }

  const handleDismissNotification = async (n) => {
    if (activeDevice?.nativeDevice && n.key) {
      await runNativePhoneCommand(activeDevice.nativeDevice.id, 'notification.dismiss', { key: n.key }).catch(() => {})
    }
    setNotifications((prev) => prev.filter((x) => x.id !== n.id))
  }

  const handleReplyNotification = async (n, text) => {
    if (!activeDevice?.nativeDevice || !n.key) return
    try {
      await runNativePhoneCommand(activeDevice.nativeDevice.id, 'notification.reply', { key: n.key, text })
      setNotice(`Replied to ${n.title}`)
    } catch (err) {
      setError(err.message || 'Reply failed')
    }
  }

  const handleCopyText = async (txt, msg = 'Copied to clipboard') => {
    await copyText(txt)
    setNotice(msg)
  }

  const handleSendNote = async (e) => {
    e?.preventDefault?.()
    const clean = noteInput.trim()
    if (!clean) return
    setNoteInput('')
    try {
      if (activeDevice?.nativeDevice?.permissions?.phone) {
        await runNativePhoneCommand(activeDevice.nativeDevice.id, 'clipboard.set', { text: clean })
      } else {
        await api.remoteClipboardSet(clean)
      }
      setSentNotes((prev) => [{ id: `note-${Date.now()}`, text: clean, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }, ...prev])
      setNotice('Sent to phone clipboard')
    } catch (err) {
      setError(err.message || 'Could not send note')
    }
  }

  const handleRemoteType = async (e) => {
    e?.preventDefault?.()
    const text = remoteTypeText.trim()
    if (!text) return
    try {
      try {
        await api.post('/phone/input', { text })
      } catch {
        if (activeDevice?.nativeDevice?.permissions?.phone) {
          await runNativePhoneCommand(activeDevice.nativeDevice.id, 'clipboard.set', { text })
        } else {
          throw new Error('Connect USB cable or pair phone first.')
        }
      }
      setRemoteTypeText('')
      setNotice('Sent text to phone')
    } catch (err) {
      setError(err.message || 'Could not type on phone')
    }
  }

  const handleMirrorScreen = async () => {
    if (activeDevice?.nativeDevice?.id) {
      setModal('screen-mirror')
      return
    }
    setBusy(true)
    try {
      const adbMirror = await api.post('/phone/mirror', {})
      setScreenPreviewUrl(appendAuthToken(`${getBase()}/phone/screen/stream?t=${Date.now()}`))
      setNotice(adbMirror?.already_running ? 'Phone mirror window already open.' : 'Opened live phone mirror window.')
    } catch (err) {
      setError(err.message || 'Mirroring requires USB ADB connection + scrcpy.')
    } finally {
      setBusy(false)
    }
  }

  const phoneCamBlobUrlRef = useRef('')
  const phoneCamCanvasRef = useRef(null)
  const phoneCamRotationRef = useRef(0)
  const [phoneCamH264Ready, setPhoneCamH264Ready] = useState(false)

  const handleOpenCamera = async (src = 'phone') => {
    setModal('camera')
    setWebcamSource(src)
    if (src === 'phone') {
      const pStatus = await api.get('/remote/phone-camera/status').catch(() => null)
      if (pStatus?.active || pStatus?.has_frame) {
        setPhoneCamLive(Boolean(pStatus?.active))
        setPhoneCamMeta(pStatus)
        if (!pStatus?.active) {
          setWebcamShot(appendAuthToken(`${getBase()}/remote/phone-camera/snapshot?format=binary&t=${Date.now()}`))
        }
        return
      }
      setPhoneCamLive(false)
      setPhoneCamMeta(null)
      setWebcamShot('')
    } else {
      try {
        const shot = await api.remoteCameraSnapshot()
        setWebcamShot(shot?.image || '')
      } catch (err) {
        setWebcamShot('')
        setError(err.message || 'No PC webcam available')
      }
    }
  }

  useEffect(() => {
    if (modal !== 'camera' || webcamSource !== 'phone') return undefined
    const timer = setInterval(async () => {
      const pStatus = await api.get('/remote/phone-camera/status').catch(() => null)
      if (pStatus?.active) {
        setPhoneCamLive(true)
        setPhoneCamMeta(pStatus)
      } else {
        setPhoneCamLive(false)
        if (!pStatus?.has_frame) {
          setPhoneCamMeta(null)
          setWebcamShot('')
        }
      }
    }, 1500)
    return () => clearInterval(timer)
  }, [modal, webcamSource])

  useEffect(() => {
    phoneCamRotationRef.current = Number(phoneCamMeta?.rotation || 0)
  }, [phoneCamMeta?.rotation])

  useEffect(() => {
    const isH264 = phoneCamMeta?.codec === 'h264' && typeof window.VideoDecoder === 'function'
    if (modal !== 'camera' || webcamSource !== 'phone' || !phoneCamLive) {
      setPhoneCamH264Ready(false)
      if (phoneCamBlobUrlRef.current) {
        URL.revokeObjectURL(phoneCamBlobUrlRef.current)
        phoneCamBlobUrlRef.current = ''
      }
      return undefined
    }
    let closed = false
    const rawBase = getBase()
    const absBase = rawBase.startsWith('http')
      ? rawBase
      : `${window.location.origin}${rawBase.startsWith('/') ? '' : '/'}${rawBase}`
    const wsBase = absBase.replace(/^http/i, 'ws').replace(/\/+$/, '')

    if (isH264) {
      let configured = false
      const decoder = new window.VideoDecoder({
        output: (frame) => {
          if (closed) {
            frame.close()
            return
          }
          const canvas = phoneCamCanvasRef.current
          if (!canvas) {
            frame.close()
            return
          }
          const rot = ((phoneCamRotationRef.current % 360) + 360) % 360
          const fw = frame.displayWidth || frame.codedWidth
          const fh = frame.displayHeight || frame.codedHeight
          const swap = rot === 90 || rot === 270
          const cw = swap ? fh : fw
          const ch = swap ? fw : fh
          if (canvas.width !== cw || canvas.height !== ch) {
            canvas.width = cw
            canvas.height = ch
          }
          const ctx = canvas.getContext('2d', { alpha: false })
          if (ctx) {
            ctx.save()
            ctx.translate(cw / 2, ch / 2)
            if (rot) ctx.rotate((rot * Math.PI) / 180)
            ctx.drawImage(frame, -fw / 2, -fh / 2, fw, fh)
            ctx.restore()
            setPhoneCamH264Ready(true)
          }
          frame.close()
        },
        error: () => {
          configured = false
        },
      })

      const ws = new WebSocket(appendAuthToken(`${wsBase}/remote/phone-camera/ws?mode=h264`))
      ws.binaryType = 'arraybuffer'
      ws.onmessage = (evt) => {
        if (closed || !(evt.data instanceof ArrayBuffer) || evt.data.byteLength <= 2) return
        const view = new Uint8Array(evt.data)
        const isKey = (view[1] & 0x01) !== 0
        const h264 = view.subarray(2)
        if (!configured) {
          if (!isKey) return
          try {
            decoder.configure({
              codec: parseAvcCodecString(h264),
              optimizeForLatency: true,
            })
            configured = true
          } catch {
            return
          }
        }
        if (decoder.decodeQueueSize > 3 && !isKey) {
          return
        }
        try {
          decoder.decode(
            new window.EncodedVideoChunk({
              type: isKey ? 'key' : 'delta',
              timestamp: performance.now() * 1000,
              data: h264,
            })
          )
        } catch {
          configured = false
        }
      }
      return () => {
        closed = true
        setPhoneCamH264Ready(false)
        try { ws.close() } catch {}
        try { decoder.close() } catch {}
      }
    }

    const ws = new WebSocket(appendAuthToken(`${wsBase}/remote/phone-camera/ws`))
    ws.binaryType = 'blob'
    ws.onmessage = (evt) => {
      if (closed || !(evt.data instanceof Blob)) return
      const nextUrl = URL.createObjectURL(evt.data)
      const prevUrl = phoneCamBlobUrlRef.current
      phoneCamBlobUrlRef.current = nextUrl
      setWebcamShot(nextUrl)
      if (prevUrl) {
        setTimeout(() => URL.revokeObjectURL(prevUrl), 100)
      }
    }
    return () => {
      closed = true
      try { ws.close() } catch {}
      if (phoneCamBlobUrlRef.current) {
        URL.revokeObjectURL(phoneCamBlobUrlRef.current)
        phoneCamBlobUrlRef.current = ''
      }
    }
  }, [modal, webcamSource, phoneCamLive, phoneCamMeta?.codec])

  const handleLoadPhoneFiles = async (dirPath = '') => {
    if (!activeDevice) { openPairingModal(); return }
    setModal('files')
    setBusy(true)
    try {
      if (activeDevice.nativeDevice?.permissions?.phone) {
        const res = await runNativePhoneCommand(activeDevice.nativeDevice.id, 'files.list', { path: dirPath, limit: 40 })
        setPhoneFiles(Array.isArray(res?.entries) ? res.entries : Array.isArray(res?.files) ? res.files : [])
        setPhoneFilesPath(dirPath || '/')
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const handleSendFiles = async (fileList) => {
    const picked = Array.from(fileList || [])
    if (picked.length === 0) return
    for (const file of picked) {
      const id = `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      setTransfers((prev) => [{ id, name: file.name, progress: 25, status: 'sending' }, ...prev])
      try {
        await uploadPhoneFile(file)
        setTransfers((prev) => prev.map((t) => (t.id === id ? { ...t, progress: 100, status: 'done' } : t)))
        setNotice(`Sent ${file.name}`)
      } catch (err) {
        setTransfers((prev) => prev.map((t) => (t.id === id ? { ...t, status: 'failed', error: err.message } : t)))
        setError(err.message)
      }
    }
  }

  const toggleCardPref = (key) => {
    setCardPrefs((prev) => {
      const next = { ...prev, [key]: !prev[key] }
      try { localStorage.setItem(CUSTOMIZE_KEY, JSON.stringify(next)) } catch {}
      return next
    })
  }

  const now = new Date()

  return (
    <div className="nl-home-shell">
      <Input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={(e) => {
          handleSendFiles(e.target.files)
          e.target.value = ''
        }}
      />

      <main className="nl-wrap">
        <header className="nl-bar">
          <div className="nl-header-title">
            <h1>{activeSection === 'home' ? 'Phone Hub' : activeSection.charAt(0).toUpperCase() + activeSection.slice(1)}</h1>
            <p className="nl-muted">{formatFullDate(now)}</p>
          </div>
          <AppButton
            variant="plain"
            className="nl-soft nl-soft--white nl-soft--search"
            onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))}
          >
            <span>Search or commands</span>
            <span className="nl-muted">Ctrl K</span>
          </AppButton>
          <AppButton variant="plain" className="nl-dark" onClick={openPairingModal}>
            Pair a device
          </AppButton>
        </header>

        {error && (
          <div className="nl-alert" role="alert">
            <span>{error}</span>
            <AppButton variant="plain" className="nl-act" onClick={() => setError('')}>Dismiss</AppButton>
          </div>
        )}
        {notice && (
          <div className="nl-notice" role="status">
            <span>{notice}</span>
            <AppButton variant="plain" className="nl-act" onClick={() => setNotice('')}>Dismiss</AppButton>
          </div>
        )}

        {activeSection === 'home' && (
          <PhoneHomeSection
            activeDevice={activeDevice}
            devices={devices}
            loading={loading}
            busy={busy}
            pcHostname={pcHostname}
            pingMs={pingMs}
            phoneStatus={phoneStatus}
            phoneControls={phoneControls}
            phonePerms={phonePerms}
            ringing={ringing}
            notifications={notifications}
            clipHistory={clipHistory}
            sentNotes={sentNotes}
            noteInput={noteInput}
            setNoteInput={setNoteInput}
            photos={photos}
            activityRows={activityRows}
            transfers={transfers}
            media={media}
            audioState={audioState}
            soundPrefs={soundPrefs}
            callState={callState}
            setCallState={setCallState}
            screenPreviewUrl={screenPreviewUrl}
            remoteTypeText={remoteTypeText}
            setRemoteTypeText={setRemoteTypeText}
            onSelectSection={setActiveSection}
            onSwitchDevice={handleSwitchDevice}
            onOpenPair={openPairingModal}
            onDisconnect={handleDisconnect}
            onRefreshDevice={() => activeDevice && hydrateDeviceLiveData(activeDevice)}
            onMirrorScreen={handleMirrorScreen}
            onOpenCamera={handleOpenCamera}
            onOpenControlModal={() => setModal('control')}
            onOpenFiles={() => handleLoadPhoneFiles('')}
            onTriggerUpload={() => fileInputRef.current?.click()}
            onRingToggle={handleRingToggle}
            onMediaAction={handleMediaAction}
            onMediaSelectPlayer={(player) => setMedia((prev) => ({ ...prev, activePlayer: player }))}
            onMediaSeek={handleMediaSeek}
            onPcVolumeChange={handlePcVolumeChange}
            onTogglePcMute={handleTogglePcMute}
            onToggleNativeControl={handleToggleNativeControl}
            onToggleSpeakerBridge={handleToggleSpeakerBridge}
            onToggleMicBridge={handleToggleMicBridge}
            onSoundPrefChange={handleSoundPrefChange}
            onAskPermission={handleAskPermission}
            onDismissNotification={handleDismissNotification}
            onReplyNotification={handleReplyNotification}
            onCopyText={handleCopyText}
            onSendNote={handleSendNote}
            onRemoteType={handleRemoteType}
            onClearTransfer={(id) => setTransfers((prev) => prev.filter((x) => x.id !== id))}
          />
        )}

        {activeSection === 'notifications' && (
          <PhoneNotificationsSection
            notifications={notifications}
            phonePerms={phonePerms}
            activeDevice={activeDevice}
            busy={busy}
            onRefresh={() => activeDevice && hydrateDeviceLiveData(activeDevice)}
            onAskPermission={handleAskPermission}
            onDismissNotification={handleDismissNotification}
            onReplyNotification={handleReplyNotification}
            onCopyText={handleCopyText}
          />
        )}

        {activeSection === 'messages' && (
          <PhoneMessagesSection
            activeDevice={activeDevice}
            notifications={notifications}
            phonePerms={phonePerms}
            prefillAddress={prefillSmsAddress}
            onAskPermission={handleAskPermission}
            onReplyNotification={handleReplyNotification}
            onNotice={setNotice}
            onError={setError}
          />
        )}

        {activeSection === 'calls' && (
          <PhoneCallsSection
            activeDevice={activeDevice}
            phonePerms={phonePerms}
            pcRadios={pcRadios}
            onAskPermission={handleAskPermission}
            onTextNumber={(num) => {
              setPrefillSmsAddress(num)
              setActiveSection('messages')
            }}
            onEnablePcBluetooth={() => {
              if (!remoteWsRef.current?.send({ type: 'set_radio', bluetooth: true })) {
                api.post('/remote/system/radios', { bluetooth: true }).catch(() => {})
              }
            }}
            onNotice={setNotice}
            onError={setError}
          />
        )}

        {activeSection === 'photos' && (
          <PhonePhotosSection
            activeDevice={activeDevice}
            phonePerms={phonePerms}
            onAskPermission={handleAskPermission}
            onTakePhoto={() => handleOpenCamera('phone')}
            onScanDoc={() => fileInputRef.current?.click()}
            onNotice={setNotice}
            onError={setError}
            onRefreshTransfers={refreshAll}
          />
        )}

        {activeSection === 'apps' && (
          <PhoneAppsSection
            activeDevice={activeDevice}
            onNotice={setNotice}
            onError={setError}
          />
        )}

        {activeSection === 'deck' && (
          <PhoneDeckSection
            activeDevice={activeDevice}
            media={media}
            phoneControls={phoneControls}
            ringing={ringing}
            onMediaAction={handleMediaAction}
            onTogglePcMute={handleTogglePcMute}
            onToggleNativeControl={handleToggleNativeControl}
            onRingToggle={handleRingToggle}
            onMirrorScreen={handleMirrorScreen}
            onNotice={setNotice}
            onError={setError}
          />
        )}

        {activeSection === 'guide' && (
          <PhoneGuideSection
            activeDevice={activeDevice}
            phonePerms={phonePerms}
            onAskPermission={handleAskPermission}
            onOpenPair={openPairingModal}
          />
        )}

        {activeSection === 'settings' && (
          <PhoneSettingsSection
            activeDevice={activeDevice}
            devices={devices}
            cardPrefs={cardPrefs}
            toggleCardPref={toggleCardPref}
            onSwitchDevice={handleSwitchDevice}
            onOpenPair={openPairingModal}
            onDisconnect={handleDisconnect}
            onOpenAdvanced={() => setModal('advanced')}
          />
        )}
      </main>

      <PhoneDock
        activeSection={activeSection}
        onSelectSection={(sec) => {
          setActiveSection(sec)
          if (sec !== 'messages') setPrefillSmsAddress('')
        }}
        unreadNotifications={notifications.length}
        unreadMessages={notifications.filter((n) => /(whatsapp|discord|messages|telegram|signal)/i.test(n.app || '')).length}
        activeDevice={activeDevice}
        devices={devices}
        onSwitchDevice={handleSwitchDevice}
        onOpenPair={openPairingModal}
      />

      {/* Shared Modals */}
      {modal === 'pair' && (
        <div className="nl-modal-backdrop" role="dialog" aria-modal="true" aria-label="Pair a device">
          <div className="nl-modal">
            <div className="nl-head">
              <h2>Pair a device</h2>
              <AppButton variant="plain" className="nl-act" onClick={closePairingModal}>Close</AppButton>
            </div>
            <p className="nl-muted">
              Scan this QR code or enter the 6-digit pairing code in the Amethyst Android app.
            </p>
            <div className="nl-qr-box">
              {v2Qr && <img src={v2Qr} alt="Amethyst pairing QR code" width={160} height={160} />}
              <div className="nl-t">
                <span>6-digit code</span>
                <div className="nl-code">{v2Pair?.code ? `${v2Pair.code.slice(0, 3)} ${v2Pair.code.slice(3)}` : 'Loading…'}</div>
                <span>{v2Status?.status === 'pending_approval' ? `Waiting to approve "${v2Status.device_label || 'Phone'}"` : 'Waiting for phone…'}</span>
              </div>
            </div>
            {v2Status?.status === 'pending_approval' && (
              <div className="nl-bar">
                <AppButton
                  variant="plain"
                  className="nl-dark"
                  onClick={async () => {
                    await api.approvePairingV2(v2Status.device_label || 'Android Phone')
                    setNotice('Phone paired')
                    closePairingModal()
                    refreshAll()
                  }}
                >
                  Approve pairing
                </AppButton>
                <AppButton variant="plain" className="nl-danger" onClick={() => api.denyPairingV2()}>
                  Deny
                </AppButton>
              </div>
            )}
          </div>
        </div>
      )}

      {modal === 'files' && (
        <div className="nl-modal-backdrop" role="dialog" aria-modal="true" aria-label="Phone files">
          <div className="nl-modal">
            <div className="nl-head">
              <h2>Phone files · {phoneFilesPath || '/'}</h2>
              <AppButton variant="plain" className="nl-act" onClick={() => setModal(null)}>Close</AppButton>
            </div>
            {phoneFiles.length === 0 ? (
              <p className="nl-muted">No readable files returned from phone storage.</p>
            ) : (
              phoneFiles.map((f, idx) => (
                <div className="nl-row" key={f.uri || f.path || idx}>
                  <div className="nl-t">
                    <b>{f.name || f.raw || 'Item'}</b>
                    <span>{f.size ? `${Math.round(f.size / 1024)} KB` : f.path || ''}</span>
                  </div>
                  {(f.uri || f.path) && (
                    <AppButton
                      variant="plain"
                      className="nl-act"
                      onClick={async () => {
                        if (activeDevice?.nativeDevice && (f.uri || f.path)) {
                          await runNativePhoneCommand(activeDevice.nativeDevice.id, 'files.download', { uri: f.uri || f.path })
                          setNotice(`Saved ${f.name} to Transfers`)
                          refreshAll()
                        }
                      }}
                    >
                      Download
                    </AppButton>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {modal === 'control' && (
        <div className="nl-modal-backdrop" role="dialog" aria-modal="true" aria-label="Control phone">
          <div className="nl-modal">
            <div className="nl-head">
              <h2>Control phone</h2>
              <AppButton variant="plain" className="nl-act" onClick={() => setModal(null)}>Close</AppButton>
            </div>
            <div className="nl-tiles">
              {['back', 'home', 'enter', 'volume_up', 'volume_down'].map((k) => (
                <AppButton
                  key={k}
                  variant="plain"
                  className="nl-soft"
                  onClick={async () => {
                    try {
                      await api.post('/phone/input', { key: k })
                      setNotice(`Sent ${k.replace('_', ' ')}`)
                    } catch (err) {
                      setError(err.message || 'Connect USB ADB for hardware keys.')
                    }
                  }}
                >
                  {k.replace('_', ' ')}
                </AppButton>
              ))}
            </div>
          </div>
        </div>
      )}

      {modal === 'camera' && (
        <div className="nl-modal-backdrop" role="dialog" aria-modal="true" aria-label="Webcam preview">
          <div className="nl-modal">
            <div className="nl-head">
              <h2>{webcamSource === 'phone' ? 'Phone camera stream' : 'PC webcam snapshot'}</h2>
              <AppButton variant="plain" className="nl-act" onClick={() => setModal(null)}>Close</AppButton>
            </div>
            <div className="nl-bar">
              <AppButton variant="plain" className={webcamSource === 'phone' ? 'nl-dark' : 'nl-soft'} onClick={() => handleOpenCamera('phone')}>
                Phone camera{phoneCamLive ? ' (Live)' : ''}
              </AppButton>
              <AppButton variant="plain" className={webcamSource === 'pc' ? 'nl-dark' : 'nl-soft'} onClick={() => handleOpenCamera('pc')}>
                PC webcam
              </AppButton>
              {webcamSource === 'phone' && phoneCamLive && (
                <AppButton
                  variant="plain"
                  className="nl-soft"
                  onClick={async () => {
                    await api.post('/remote/phone-camera/stop', {}).catch(() => {})
                    setPhoneCamLive(false)
                    setPhoneCamMeta(null)
                    setWebcamShot('')
                  }}
                >
                  Stop stream
                </AppButton>
              )}
            </div>
            {webcamSource === 'phone' && phoneCamMeta && (
              <p className="nl-muted" style={{ marginBottom: 8 }}>
                {[
                  phoneCamMeta.width && phoneCamMeta.height ? `${phoneCamMeta.width}×${phoneCamMeta.height}` : null,
                  phoneCamMeta.fps ? `${phoneCamMeta.fps} fps` : null,
                  phoneCamMeta.facing ? `${phoneCamMeta.facing} camera` : null,
                  phoneCamMeta.zoom ? `${Number(phoneCamMeta.zoom).toFixed(1)}x` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
            {webcamSource === 'phone' && phoneCamLive && phoneCamMeta?.codec === 'h264' ? (
              <canvas
                ref={phoneCamCanvasRef}
                style={{ width: '100%', maxHeight: '72vh', objectFit: 'contain', borderRadius: 16, background: '#101216', display: phoneCamH264Ready ? 'block' : 'none' }}
              />
            ) : null}
            {webcamSource === 'phone' && phoneCamLive && phoneCamMeta?.codec === 'h264' && !phoneCamH264Ready ? (
              <p className="nl-muted">Connecting H.264 stream…</p>
            ) : null}
            {!(webcamSource === 'phone' && phoneCamLive && phoneCamMeta?.codec === 'h264') && (
              webcamShot ? (
                <img src={webcamShot} alt="Camera feed" style={{ width: '100%', borderRadius: 16 }} />
              ) : (
                <p className="nl-muted">
                  {webcamSource === 'phone'
                    ? 'Phone webcam is not streaming yet. Tap Webcam in the Amethyst phone app.'
                    : 'No PC camera frame available yet.'}
                </p>
              )
            )}
          </div>
        </div>
      )}

      {modal === 'screen-mirror' && (
        <PhoneScreenMirror
          deviceId={activeDevice?.nativeDevice?.id || ''}
          deviceName={activeDevice?.name || ''}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'advanced' && (
        <div className="nl-modal-backdrop" role="dialog" aria-modal="true" aria-label="Advanced bridge tools">
          <div className="nl-modal" style={{ width: 'min(100%, 960px)' }}>
            <div className="nl-head">
              <h2>Advanced Phone Link Tools</h2>
              <AppButton variant="plain" className="nl-act" onClick={() => setModal(null)}>Close</AppButton>
            </div>
            <NativePhonePanel onRefreshDevices={refreshAll} />
            {nlAvailable && <PhoneFeatures devices={nlDevices} onNearbyPaired={refreshAll} />}
          </div>
        </div>
      )}
    </div>
  )
}
