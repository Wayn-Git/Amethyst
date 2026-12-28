import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { appendAuthToken, getBase } from '../../api'
import { getCachedPhoneCommand, runNativePhoneCommand } from '../phoneHubClient.js'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { EmptyState, NotchSlider } from './PhoneHubChrome.jsx'
import { AppIconBadge, usePhoneAppIcons } from './AppIconBadge.jsx'
import { Icon, hueFor } from './PhoneHubIcons.jsx'
import { clipKind, formatNotificationHeading, formatNotifyTime, formatSecs } from './phonehubUtils.js'

const CLIP_KIND_ICON = {
  Link: 'link',
  OTP: 'shield',
  Code: 'terminal',
  Path: 'folder',
  Text: 'file_text',
}

function mediaAppIconUrl(appIcon) {
  const icon = String(appIcon || '').trim()
  if (!icon) return ''
  return appendAuthToken(`${getBase()}/remote/applications/icon?name=${encodeURIComponent(icon)}`)
}

function mediaSiteIconUrl(siteIconUrl) {
  const raw = String(siteIconUrl || '').trim()
  if (!raw) return ''
  return raw.startsWith('/api/')
    ? appendAuthToken(`${getBase()}${raw.replace(/^\/api/, '')}`)
    : raw
}

function MediaAppIcon({ app = '', appIcon = '', siteIconUrl = '', siteName = '', size = 18, radius = 5, className = '' }) {
  const [failedUrls, setFailedUrls] = useState({})
  const siteUrl = useMemo(() => mediaSiteIconUrl(siteIconUrl), [siteIconUrl])
  const appUrl = useMemo(() => mediaAppIconUrl(appIcon), [appIcon])
  const activeUrl = (siteUrl && !failedUrls[siteUrl])
    ? siteUrl
    : (appUrl && !failedUrls[appUrl] ? appUrl : '')
  if (activeUrl) {
    return (
      <img
        src={activeUrl}
        alt={siteName || app || ''}
        width={size}
        height={size}
        className={className || undefined}
        onError={() => setFailedUrls((prev) => ({ ...prev, [activeUrl]: true }))}
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          objectFit: 'contain',
          flexShrink: 0,
          display: 'block',
        }}
      />
    )
  }
  return <AppIconBadge app={siteName || app} size={size} radius={radius} className={className} />
}

function NowPlayingArt({ player }) {
  const [failedSrc, setFailedSrc] = useState('')
  const rawArt = String(player?.artwork_url || '').trim()
  const artSrc = rawArt.startsWith('/api/')
    ? appendAuthToken(`${getBase()}${rawArt.replace(/^\/api/, '')}`)
    : rawArt
  const hasArt = Boolean(artSrc && failedSrc !== artSrc)
  const hasSite = Boolean(player?.site_icon_url)
  return (
    <div className={`phx-art${hasArt ? ' is-thumb' : ''}`} style={{ '--h': hueFor(player?.site_name || player?.app || player?.title) }}>
      {hasArt ? (
        <>
          <img
            src={artSrc}
            alt=""
            className="phx-art-img"
            onError={() => setFailedSrc(artSrc)}
          />
          {hasSite && (
            <span className="phx-art-badge" aria-hidden="true">
              <MediaAppIcon
                app={player?.app}
                appIcon={player?.app_icon}
                siteIconUrl={player?.site_icon_url}
                siteName={player?.site_name}
                size={14}
                radius={3}
              />
            </span>
          )}
        </>
      ) : hasSite ? (
        <MediaAppIcon
          app={player?.app}
          appIcon={player?.app_icon}
          siteIconUrl={player?.site_icon_url}
          siteName={player?.site_name}
          size={30}
          radius={6}
        />
      ) : (
        <MediaAppIcon app={player?.app} appIcon={player?.app_icon} size={30} radius={7} />
      )}
    </div>
  )
}

function ControlSlider({ icon, title, value, onCommit, min = 0, max = 100, label, disabled, ticks = true, inline = false }) {
  const [draft, setDraft] = useState(value)
  const dirtyRef = useRef(false)
  const timerRef = useRef(null)

  useEffect(() => {
    if (!dirtyRef.current) setDraft(value)
  }, [value])

  useEffect(() => () => { if (timerRef.current) window.clearTimeout(timerRef.current) }, [])

  const scheduleCommit = (next) => {
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      dirtyRef.current = false
      onCommit(next)
    }, 220)
  }

  const handleChange = (next) => {
    setDraft(next)
    dirtyRef.current = true
    scheduleCommit(next)
  }

  return (
    <NotchSlider
      inline={inline}
      variant={inline ? 'compact' : 'bar'}
      icon={icon}
      title={inline ? undefined : title}
      value={draft}
      min={min}
      max={max}
      ticks={ticks}
      label={label}
      disabled={disabled}
      onChange={handleChange}
      onCommit={(next) => {
        if (timerRef.current) window.clearTimeout(timerRef.current)
        dirtyRef.current = false
        onCommit(next)
      }}
    />
  )
}

function useCarouselDots(scrollRef, itemCount, pageSize = 2) {
  const [page, setPage] = useState(0)
  const pages = Math.max(1, Math.ceil(itemCount / pageSize))

  useEffect(() => {
    setPage((cur) => Math.min(cur, pages - 1))
  }, [pages])

  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const maxScroll = el.scrollWidth - el.clientWidth
    if (maxScroll <= 4) {
      setPage(0)
      return
    }
    const ratio = el.scrollLeft / maxScroll
    const idx = Math.round(ratio * (pages - 1))
    setPage(Math.min(pages - 1, Math.max(0, idx)))
  }, [pages, scrollRef])

  const scrollToPage = useCallback((idx) => {
    const el = scrollRef.current
    if (!el) return
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth)
    const target = pages > 1 ? (maxScroll * idx) / (pages - 1) : 0
    el.scrollTo({ left: target, behavior: 'smooth' })
    setPage(idx)
  }, [pages, scrollRef])

  return { page, pages, handleScroll, scrollToPage }
}

function useHorizontalWheel(ref) {
  const [canScroll, setCanScroll] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return undefined

    const check = () => {
      setCanScroll(el.scrollWidth > el.clientWidth + 2)
    }
    check()

    const onWheel = (e) => {
      if (el.scrollWidth <= el.clientWidth + 2) return
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX
      if (delta !== 0) {
        el.scrollLeft += delta
        e.preventDefault()
      }
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    let ro = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(check)
      ro.observe(el)
    }
    window.addEventListener('resize', check)
    return () => {
      el.removeEventListener('wheel', onWheel)
      ro?.disconnect()
      window.removeEventListener('resize', check)
    }
  }, [ref])

  return canScroll
}

function PaginationDots({ pages, activePage, onSelect, label }) {
  if (pages <= 1) return null
  return (
    <div className="phx-dots" role="tablist" aria-label={label}>
      {Array.from({ length: pages }, (_, idx) => {
        const active = idx === activePage
        return (
          <button
            key={idx}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={`${label} page ${idx + 1}`}
            className={`phx-dot${active ? ' is-on' : ''}`}
            onClick={() => onSelect(idx)}
          />
        )
      })}
    </div>
  )
}

function formatShortAge(ts) {
  const val = Number(ts)
  if (!val) return ''
  const sec = Math.max(0, Math.floor((Date.now() - val) / 1000))
  if (sec < 60) return 'now'
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h`
  return `${Math.floor(hr / 24)}d`
}

function notificationPreviewParts(n) {
  const heading = formatNotificationHeading(n)
  const msgs = Array.isArray(n?.messages) ? n.messages.filter((m) => m && m.text) : []
  const lastMsg = msgs.length > 0 ? msgs[msgs.length - 1] : null
  const senderFromMsg = lastMsg?.sender && String(lastMsg.sender).trim()
  const labelTitle = heading.title && heading.title !== heading.app && heading.title !== 'Notification'
    ? heading.title
    : (senderFromMsg && senderFromMsg !== heading.app ? senderFromMsg : '')
  const primaryHeading = labelTitle ? `${heading.app} · ${labelTitle}` : heading.app
  const rawBody = String(n?.body || n?.bigText || lastMsg?.text || '').trim()
  const fallbackSub = heading.pill || heading.sub || ''
  const body = rawBody || fallbackSub
  return { app: heading.app, primaryHeading, body }
}

function photoShortLabel(ph) {
  const folder = String(ph?.folder || ph?.album || '').trim()
  if (folder && folder.toLowerCase() !== 'all photos') return folder
  const raw = String(ph?.name || '').replace(/\.[^.]+$/, '').trim()
  if (!raw || /^(IMG|VID|PXL|Screenshot)[-_ ]?\d+/i.test(raw)) {
    return ph?.kind === 'video' ? 'Video' : 'Camera'
  }
  return raw
}

function HomeSkeleton() {
  return (
    <div className="phx-bento-home-3col" aria-busy="true" aria-label="Loading Phone Hub">
      <div className="phx-col">
        <div className="phx-bcard">
          <div className="phx-skel-row">
            <div className="phx-skel-block phx-skel-avatar" />
            <div className="phx-skel-lines">
              <div className="phx-skel-block phx-skel-line is-title" />
              <div className="phx-skel-block phx-skel-line is-sub" />
            </div>
          </div>
          <div className="phx-skel-block" style={{ height: 38 }} />
          <div className="phx-qt-grid">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="phx-skel-block" style={{ height: 52 }} />
            ))}
          </div>
        </div>
        <div className="phx-bcard" style={{ flex: 1 }}>
          <div className="phx-skel-block phx-skel-line is-title" />
          <div className="phx-skel-list">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="phx-skel-row">
                <div className="phx-skel-block phx-skel-avatar" />
                <div className="phx-skel-lines">
                  <div className="phx-skel-block phx-skel-line is-title" />
                  <div className="phx-skel-block phx-skel-line is-sub" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="phx-col">
        <div className="phx-bcard">
          <div className="phx-skel-block phx-skel-line is-title" />
          <div className="phx-qa-grid">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="phx-skel-block" style={{ height: 56 }} />
            ))}
          </div>
        </div>
        <div className="phx-bcard">
          <div className="phx-skel-block phx-skel-line is-title" />
          <div className="phx-skel-block" style={{ height: 112 }} />
        </div>
        <div className="phx-bcard">
          <div className="phx-skel-block phx-skel-line is-title" />
          <div className="phx-skel-block" style={{ height: 140 }} />
        </div>
        <div className="phx-bcard">
          <div className="phx-skel-block phx-skel-line is-title" />
          <div className="phx-qa-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="phx-skel-block" style={{ height: 74 }} />
            ))}
          </div>
        </div>
      </div>

      <div className="phx-col">
        <div className="phx-bcard">
          <div className="phx-skel-block phx-skel-line is-title" />
          <div className="phx-skel-block" style={{ height: 170 }} />
        </div>
        <div className="phx-bcard">
          <div className="phx-skel-block phx-skel-line is-title" />
          <div className="phx-skel-block" style={{ height: 84 }} />
        </div>
        <div className="phx-bcard" style={{ flex: 1 }}>
          <div className="phx-skel-block phx-skel-line is-title" />
          <div className="phx-skel-block" style={{ height: 176 }} />
        </div>
      </div>
    </div>
  )
}

export default function PhoneHubHomeSection() {
  const ctx = usePhoneHub()
  const {
    activeDevice, online, phoneStatus, phoneControls, audioState, soundPrefs,
    pingMs, pcHostname, busy, loading, navigate, openSearch, homeSearch, setHomeSearch, announce,
    phonePerms, askPermission, media, clips, photos, setPhotos, shared, ringing,
    visibleNotifications, unreadNotifications, copyText, actionNotification, dismissNotification, replyNotification, setError, setNotice,
    startMirror, triggerUpload, sendPcClipboardToPhone, toggleRing, toggleNativeControl,
    openCamera, mediaAction, mediaSeek, pcVolumeChange, togglePcMute,
    toggleSpeakerBridge, toggleMicBridge, updateSoundPrefs,
    sendTextToPhone, disconnectDevice, reconnectDevice,
  } = ctx

  const nativeId = activeDevice?.nativeDevice?.id
  const canPhone = Boolean(nativeId && activeDevice?.nativeDevice?.permissions?.phone)
  const [activeApp, setActiveApp] = useState('')
  const [activePlayerId, setActivePlayerId] = useState('')
  const [clipFilter, setClipFilter] = useState('all')
  const [mediaSource, setMediaSource] = useState('pc')
  const [typeDraft, setTypeDraft] = useState('')
  const [typeStatus, setTypeStatus] = useState('')
  const [typing, setTyping] = useState(false)
  const [copiedId, setCopiedId] = useState('')
  const [mediaVolDraft, setMediaVolDraft] = useState(null)
  const [seekDraft, setSeekDraft] = useState(null)
  const [nowSec, setNowSec] = useState(() => Date.now() / 1000)
  const [ringerDraft, setRingerDraft] = useState(null)
  const [reconnecting, setReconnecting] = useState(false)
  const [expandedNotifId, setExpandedNotifId] = useState('')
  const [notifReplyDraft, setNotifReplyDraft] = useState('')
  const [notifReplying, setNotifReplying] = useState(false)
  const [keypadOpen, setKeypadOpen] = useState(false)
  const [dialDigits, setDialDigits] = useState('')
  const [dialing, setDialing] = useState(false)
  const [recentCalls, setRecentCalls] = useState(() => {
    const cached = canPhone ? getCachedPhoneCommand(nativeId, 'calls.recents', { limit: 50 }) : null
    return Array.isArray(cached?.data?.items) ? cached.data.items : []
  })
  const [recentSmsThreads, setRecentSmsThreads] = useState(() => {
    const cached = canPhone ? getCachedPhoneCommand(nativeId, 'sms.threads', { limit: 100, offset: 0 }) : null
    return Array.isArray(cached?.data?.items) ? cached.data.items : []
  })

  const mediaStripRef = useRef(null)
  const appStripRef = useRef(null)
  const tabStripRef = useRef(null)
  const clipCarouselRef = useRef(null)
  const photosCarouselRef = useRef(null)
  const typeInputRef = useRef(null)
  const seekReleaseTimerRef = useRef(null)
  const volReleaseTimerRef = useRef(null)
  const typeStatusTimerRef = useRef(null)
  const thumbAttemptedRef = useRef(new Set())
  const photoListAttemptedRef = useRef('')

  const previewNotifs = useMemo(
    () => (Array.isArray(visibleNotifications) ? visibleNotifications.slice(0, 6) : []),
    [visibleNotifications],
  )
  const activeCallNotif = useMemo(
    () => (Array.isArray(visibleNotifications)
      ? visibleNotifications.find((n) => String(n.category || '').toLowerCase() === 'call') || null
      : null),
    [visibleNotifications],
  )
  const recentMessageNotifs = useMemo(
    () => (Array.isArray(visibleNotifications)
      ? visibleNotifications.filter((n) => n.canReply || n.category === 'msg' || (Array.isArray(n.messages) && n.messages.length > 0)).slice(0, 2)
      : []),
    [visibleNotifications],
  )
  const notifPackages = useMemo(
    () => previewNotifs.map((n) => n.package).filter(Boolean),
    [previewNotifs],
  )
  const appIcons = usePhoneAppIcons(nativeId, online, notifPackages)

  const players = useMemo(() => (Array.isArray(media?.players) ? media.players : []), [media?.players])
  const groups = useMemo(() => {
    const map = new Map()
    for (const p of players) {
      if (!p) continue
      const app = p.app || 'Media'
      if (!map.has(app)) map.set(app, [])
      map.get(app).push(p)
    }
    return Array.from(map.entries()).map(([app, items]) => ({ app, items }))
  }, [players])
  const activeGroup = groups.find((g) => g.app === activeApp) || groups[0] || null
  const primaryPlayer = useMemo(() => {
    if (activePlayerId) {
      const exact = players.find((p) => p && p.id === activePlayerId)
      if (exact) return exact
    }
    return activeGroup?.items?.[0] || players[0] || null
  }, [activeGroup, activePlayerId, players])
  const isPlaying = Boolean(primaryPlayer?.playing)

  useEffect(() => {
    if (!isPlaying) return undefined
    const timer = window.setInterval(() => setNowSec(Date.now() / 1000), 1000)
    return () => window.clearInterval(timer)
  }, [isPlaying])

  useEffect(() => () => {
    if (seekReleaseTimerRef.current) window.clearTimeout(seekReleaseTimerRef.current)
    if (volReleaseTimerRef.current) window.clearTimeout(volReleaseTimerRef.current)
    if (typeStatusTimerRef.current) window.clearTimeout(typeStatusTimerRef.current)
  }, [])

  const hasMediaPerm = Boolean(phonePerms?.media || phonePerms?.mediaLimited)
  useEffect(() => {
    thumbAttemptedRef.current.clear()
    photoListAttemptedRef.current = ''
  }, [nativeId, online, hasMediaPerm])

  // Load photos list on Home if permission is granted and list is empty (or just unlocked via SSE)
  useEffect(() => {
    if (!canPhone || !online || !hasMediaPerm || typeof setPhotos !== 'function') return undefined
    if (Array.isArray(photos) && photos.length > 0) return undefined
    const sig = `${nativeId}:photos`
    if (photoListAttemptedRef.current === sig) return undefined
    photoListAttemptedRef.current = sig
    let cancelled = false
    runNativePhoneCommand(nativeId, 'photos.list', { limit: 9 }, 18000)
      .then((res) => {
        if (cancelled || !Array.isArray(res?.items) || res.items.length === 0) return
        setPhotos((prev) => {
          const prevThumbById = new Map((prev || []).filter((p) => p?.id && p?.thumbUrl).map((p) => [p.id, p.thumbUrl]))
          return res.items.slice(0, 9).map((row) => ({ ...row, thumbUrl: row.thumbUrl || prevThumbById.get(row.id) || '' }))
        })
      })
      .catch(() => {
        photoListAttemptedRef.current = ''
      })
    return () => { cancelled = true }
  }, [canPhone, online, hasMediaPerm, nativeId, photos, setPhotos])

  // Fetch thumbnails for visible Home photos whenever media permission is granted
  const photoIdsSig = useMemo(
    () => (Array.isArray(photos) ? photos.slice(0, 9).map((p) => p?.id || '').join('|') : ''),
    [photos],
  )
  const photosRef = useRef(photos)
  photosRef.current = photos

  useEffect(() => {
    const list = Array.isArray(photosRef.current) ? photosRef.current : []
    if (!canPhone || !online || !hasMediaPerm || list.length === 0 || typeof setPhotos !== 'function') {
      return undefined
    }
    const targetRows = list.slice(0, 9).filter((p) => p?.id && !p.thumbUrl && !thumbAttemptedRef.current.has(p.id))
    if (targetRows.length === 0) return undefined

    let cancelled = false
    const hydratedFromCache = {}
    const toFetch = []

    targetRows.forEach((row, idx) => {
      const size = idx === 0 ? 320 : 180
      const cached = getCachedPhoneCommand(nativeId, 'photos.thumbnail', { id: row.id, size })
        || getCachedPhoneCommand(nativeId, 'photos.thumbnail', { id: row.id, size: 320 })
        || getCachedPhoneCommand(nativeId, 'photos.thumbnail', { id: row.id, size: 180 })
      if (cached?.data?.ok && cached.data.dataUrl) {
        hydratedFromCache[row.id] = cached.data.dataUrl
      } else {
        toFetch.push({ id: row.id, size })
      }
    })

    if (Object.keys(hydratedFromCache).length > 0) {
      setPhotos((prev) => prev.map((p) => (hydratedFromCache[p.id] ? { ...p, thumbUrl: hydratedFromCache[p.id] } : p)))
    }
    if (toFetch.length === 0) return undefined

    for (const item of toFetch) thumbAttemptedRef.current.add(item.id)
    let cursor = 0
    const worker = async () => {
      while (!cancelled && cursor < toFetch.length) {
        const next = toFetch[cursor++]
        try {
          const res = await runNativePhoneCommand(nativeId, 'photos.thumbnail', { id: next.id, size: next.size }, 12000)
          if (!cancelled && res?.ok && res?.dataUrl) {
            setPhotos((prev) => prev.map((p) => (p.id === next.id ? { ...p, thumbUrl: res.dataUrl } : p)))
          } else {
            thumbAttemptedRef.current.delete(next.id)
          }
        } catch {
          thumbAttemptedRef.current.delete(next.id)
        }
      }
    }
    Promise.all([worker(), worker(), worker()])
    return () => { cancelled = true }
  }, [canPhone, online, hasMediaPerm, nativeId, photoIdsSig, setPhotos])

  // Load real recent calls on Home when callLog permission is granted (shares { limit: 50 } cache with Calls tab)
  const hasCallPerm = Boolean(phonePerms?.callLog)
  useEffect(() => {
    if (!canPhone || !online || !hasCallPerm) return undefined
    let cancelled = false
    const cached = getCachedPhoneCommand(nativeId, 'calls.recents', { limit: 50 })
    if (Array.isArray(cached?.data?.items) && cached.data.items.length > 0) {
      setRecentCalls(cached.data.items)
      if (!cached.stale) return undefined
    }
    runNativePhoneCommand(nativeId, 'calls.recents', { limit: 50 }, 9000)
      .then((res) => {
        if (!cancelled && Array.isArray(res?.items)) setRecentCalls(res.items)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [canPhone, online, hasCallPerm, nativeId])

  // Load real SMS threads for Type & reply when sms permission is granted and notification replies < 2
  const hasSmsPerm = Boolean(phonePerms?.sms)
  useEffect(() => {
    if (!canPhone || !online || !hasSmsPerm || recentMessageNotifs.length >= 2) return undefined
    let cancelled = false
    const cached = getCachedPhoneCommand(nativeId, 'sms.threads', { limit: 100, offset: 0 })
    if (Array.isArray(cached?.data?.items) && cached.data.items.length > 0) {
      setRecentSmsThreads(cached.data.items)
      if (!cached.stale) return undefined
    }
    runNativePhoneCommand(nativeId, 'sms.threads', { limit: 100, offset: 0 }, 12000)
      .then((res) => {
        if (!cancelled && Array.isArray(res?.items)) setRecentSmsThreads(res.items)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [canPhone, online, hasSmsPerm, nativeId, recentMessageNotifs.length])

  const latestShared = useMemo(() => {
    const files = Array.isArray(shared?.files) ? shared.files : []
    const notes = Array.isArray(shared?.notes) ? shared.notes : []
    if (notes.length > 0) {
      return {
        icon: 'messages',
        title: notes[0].text,
        sub: `Shared note · ${formatNotifyTime(notes[0].created_at || Date.now())}`,
        tab: 'chat',
      }
    }
    if (files.length > 0) {
      return {
        icon: 'attach',
        title: files[0].name,
        sub: `Shared file · ${files[0].source || activeDevice?.name || 'Phone'}`,
        tab: 'transfers',
      }
    }
    return null
  }, [shared?.files, shared?.notes, activeDevice?.name])

  const filteredClips = useMemo(() => {
    const list = Array.isArray(clips) ? clips : []
    if (clipFilter === 'all') return list
    if (clipFilter === 'link') return list.filter((c) => clipKind(c.text) === 'Link')
    if (clipFilter === 'code') {
      return list.filter((c) => {
        const k = clipKind(c.text)
        return k === 'OTP' || k === 'Code'
      })
    }
    return list
  }, [clips, clipFilter])

  const allPhotos = useMemo(() => (Array.isArray(photos) ? photos : []), [photos])
  const heroPhoto = allPhotos[0] || null
  const stripPhotos = useMemo(() => allPhotos.slice(1, 9), [allPhotos])

  const mediaDots = useCarouselDots(
    activeGroup?.items?.length > 1 ? tabStripRef : mediaStripRef,
    activeGroup?.items?.length > 1 ? activeGroup.items.length : players.length,
    activeGroup?.items?.length > 1 ? 2 : 3,
  )
  const clipDots = useCarouselDots(clipCarouselRef, Math.min(12, filteredClips.length), 4)
  const photoDots = useCarouselDots(photosCarouselRef, stripPhotos.length, 4)

  const canScrollApps = useHorizontalWheel(appStripRef)
  const canScrollTabs = useHorizontalWheel(tabStripRef)
  useHorizontalWheel(mediaStripRef)
  useHorizontalWheel(clipCarouselRef)
  useHorizontalWheel(photosCarouselRef)

  const replyThreads = useMemo(() => {
    const out = []
    for (const n of recentMessageNotifs) {
      const info = notificationPreviewParts(n)
      out.push({
        id: `notif-${n.id}`,
        title: info.primaryHeading,
        body: info.body,
        app: info.app,
        pkg: n.package,
        onClick: () => navigate('messages'),
      })
    }
    if (out.length < 2) {
      for (const t of recentSmsThreads) {
        if (out.length >= 2) break
        const who = t.name || t.address || 'SMS'
        out.push({
          id: `sms-${t.threadId || t.id || who}`,
          title: `${who} · SMS`,
          body: t.snippet || t.body || '',
          app: 'Messages',
          pkg: '',
          onClick: () => navigate('messages'),
        })
      }
    }
    return out
  }, [navigate, recentMessageNotifs, recentSmsThreads])

  if (loading && !activeDevice) {
    return <HomeSkeleton />
  }

  if (!activeDevice) {
    return (
      <EmptyState
        icon="phone"
        title="No phone paired"
        text="Pair a phone to see calls, messages, photos and controls."
        actionLabel="Pair a phone"
        onAction={() => navigate('pair')}
      />
    )
  }

  const batteryLevel = Number(phoneStatus?.battery?.level)
  const batteryText = Number.isFinite(batteryLevel) ? `${Math.round(batteryLevel)}%` : '—'
  const batteryRatio = Number.isFinite(batteryLevel) ? Math.max(0, Math.min(1, batteryLevel / 100)) : 0
  const charging = Boolean(phoneStatus?.battery?.charging)
  const osLabel = phoneStatus?.device?.androidVersion
    ? `Android ${phoneStatus.device.androidVersion}`
    : phoneStatus?.os || 'Android'
  const connType = phoneStatus?.connectivity?.wifi || String(phoneStatus?.connectivity?.type || '').toUpperCase().includes('WIFI')
    ? 'Wi-Fi'
    : (phoneStatus?.connectivity?.type ? String(phoneStatus.connectivity.type) : 'Direct LAN')
  const signalBars = !online ? 0 : (pingMs && pingMs > 80 ? 2 : 3)
  const linkQuality = !online ? 'Offline' : (pingMs && pingMs > 80 ? 'Fair link' : 'Strong link')

  const volumePercent = Number.isFinite(Number(phoneControls?.volumePercent))
    ? Number(phoneControls.volumePercent)
    : Math.round(((Number(phoneControls?.volume) || 0) / (Number(phoneControls?.volumeMax) || 15)) * 100)
  const ringtonePercent = Number.isFinite(Number(phoneControls?.ringtonePercent))
    ? Number(phoneControls.ringtonePercent)
    : volumePercent
  const callVolumePercent = Number.isFinite(Number(phoneControls?.callVolumePercent))
    ? Number(phoneControls.callVolumePercent)
    : volumePercent
  const brightnessMax = Number(phoneControls?.brightnessMax) || 255
  const rawBrightness = Number(phoneControls?.brightness)
  const brightnessPercent = Number.isFinite(rawBrightness) && rawBrightness >= 0
    ? Math.max(0, Math.min(100, Math.round((rawBrightness / brightnessMax) * 100)))
    : 50

  const dndOn = Boolean(phoneControls?.dnd)
  const torchOn = Boolean(phoneControls?.flashlight)
  const wifiOn = phoneControls?.wifi !== false
  const btOn = Boolean(phoneControls?.bluetooth)
  const speakerOn = Boolean(audioState?.speakerOn || phoneControls?.speakerOn)
  const micOn = Boolean(audioState?.micOn || phoneControls?.micOn)
  const soundOn = Boolean(soundPrefs?.enabled)
  const ringerChoice = ringerDraft ?? phoneControls?.ringerMode ?? (dndOn ? 'vibrate' : volumePercent === 0 ? 'silent' : 'ring')

  const playerDur = Math.max(0, Math.round(Number(primaryPlayer?.duration) || 0))
  const playerBasePos = Math.max(0, Number(primaryPlayer?.position) || 0)
  const elapsedSinceSnap = primaryPlayer?.playing
    ? Math.max(0, nowSec - (Number(primaryPlayer?.position_ts) || nowSec))
    : 0
  const livePos = playerDur > 0
    ? Math.min(playerDur, Math.round(playerBasePos + elapsedSinceSnap))
    : Math.round(playerBasePos)
  const displayPos = seekDraft !== null ? Math.min(playerDur || seekDraft, Math.max(0, Math.round(seekDraft))) : livePos

  const missingPerms = phonePerms
    ? [
        !phonePerms.notificationAccess && 'notifications',
        !phonePerms.media && 'photos',
        !phonePerms.sms && 'messages',
        !phonePerms.contacts && 'contacts',
        !phonePerms.callLog && 'calls',
      ].filter(Boolean)
    : []

  const pcVolume = typeof media?.volume === 'number' ? media.volume : 100
  const effectivePcVolume = mediaVolDraft ?? (media?.muted ? 0 : pcVolume)
  const muted = Boolean(media?.muted)
  const sinkLabel = media?.default_sink?.description || media?.sink || 'PC Speakers'
  const livePlayersCount = players.filter((p) => p?.playing).length

  const handlePauseAll = () => {
    for (const p of players) {
      if (p?.playing && p?.id) mediaAction('pause', p.id)
    }
  }

  const quickToggles = [
    { id: 'dnd', label: 'DND', icon: 'dnd', on: dndOn, disabled: busy || !online, onClick: () => toggleNativeControl('dnd', !dndOn) },
    { id: 'torch', label: 'Torch', icon: 'torch', on: torchOn, disabled: busy || !online, onClick: () => toggleNativeControl('flashlight', !torchOn) },
    { id: 'wifi', label: 'Wi-Fi', icon: 'wifi', locked: true, on: wifiOn, disabled: busy || !online, onClick: () => toggleNativeControl('wifi', !wifiOn) },
    { id: 'bt', label: 'BT', icon: 'bluetooth', locked: true, on: btOn, disabled: busy || !online, onClick: () => toggleNativeControl('bluetooth', !btOn) },
    { id: 'hotspot', label: 'Hotspot', icon: 'hotspot', on: false, disabled: busy || !online, onClick: () => toggleNativeControl('hotspot', true) },
    { id: 'speaker', label: 'Speaker', title: `Play PC audio on ${activeDevice.name}`, icon: 'speaker', on: speakerOn, disabled: busy || !online, onClick: () => toggleSpeakerBridge(!speakerOn) },
    { id: 'webcam', label: 'Webcam', title: 'Open phone webcam', icon: 'webcam', on: false, disabled: false, onClick: () => navigate('screen', { screenTab: 'webcam' }) },
    { id: 'audio', label: 'Audio', title: 'Play chime on this PC for phone alerts', icon: 'phone_sound', on: soundOn, disabled: busy, onClick: () => updateSoundPrefs({ enabled: !soundOn }) },
  ]

  const quickActions = [
    { id: 'mirror', label: 'Mirror screen', sub: 'Phone window', icon: 'monitor_phone', primary: true, onClick: startMirror },
    { id: 'send', label: 'Send files', sub: 'Choose or drop', icon: 'folder_input', onClick: triggerUpload },
    { id: 'clipboard', label: 'Send clipboard', sub: `To ${activeDevice.name}`, icon: 'clipboard', onClick: sendPcClipboardToPhone },
    { id: 'photo', label: 'Camera snap', sub: 'Capture to PC', icon: 'camera', onClick: () => openCamera({ mode: 'photo', source: 'phone' }) },
    { id: 'webcam', label: 'Phone webcam', sub: '1080p wireless', icon: 'webcam', onClick: () => navigate('screen', { screenTab: 'webcam' }) },
    { id: 'ring', label: ringing ? 'Stop ringing' : 'Find phone', sub: ringing ? 'Ringing now' : 'Make it ring', icon: 'bell_ring', active: ringing, onClick: toggleRing },
  ]

  const handleDial = async (targetNumber) => {
    const clean = String(targetNumber || dialDigits || '').trim()
    if (!clean || !canPhone || !online || dialing) return
    setDialing(true)
    try {
      await runNativePhoneCommand(nativeId, 'calls.dial', { number: clean })
      setNotice?.(`Dialing ${clean} on ${activeDevice.name}…`)
      announce?.(`Dialing ${clean}`)
      setDialDigits('')
    } catch (err) {
      setError?.(err?.message || 'Could not start call')
    } finally {
      setDialing(false)
    }
  }

  const handleTypeSubmit = async (e) => {
    e.preventDefault()
    const clean = typeDraft.trim()
    if (!clean || typing || !online) return
    setTyping(true)
    setTypeStatus(`Sending to ${activeDevice.name}…`)
    try {
      await sendTextToPhone?.(clean)
      setTypeDraft('')
      setTypeStatus(`Delivered to ${activeDevice.name}`)
      announce?.(`Keystrokes delivered to ${activeDevice.name}`)
      if (typeStatusTimerRef.current) window.clearTimeout(typeStatusTimerRef.current)
      typeStatusTimerRef.current = window.setTimeout(() => setTypeStatus(''), 2000)
    } catch {
      setTypeStatus('Delivery failed — retry')
    } finally {
      setTyping(false)
    }
  }

  const handleRingerMode = async (mode) => {
    setRingerDraft(mode)
    try {
      await toggleNativeControl('ringerMode', mode)
      announce?.(`Sound mode set to ${mode}`)
    } finally {
      setRingerDraft(null)
    }
  }

  const handleCopyClip = (clip) => {
    copyText?.(clip.text, 'Copied clipboard item')
    setCopiedId(clip.id)
    announce?.('Copied to clipboard')
    window.setTimeout(() => setCopiedId((cur) => (cur === clip.id ? '' : cur)), 1200)
  }

  const handleReconnect = async () => {
    if (reconnecting || busy) return
    setReconnecting(true)
    announce?.(`Reconnecting to ${activeDevice.name}`)
    try {
      await reconnectDevice?.(activeDevice)
    } finally {
      setReconnecting(false)
    }
  }

  const latestCall = recentCalls[0] || null
  const callActions = Array.isArray(activeCallNotif?.actions) ? activeCallNotif.actions.filter((a) => a && a.title && !a.reply) : []

  const q = (homeSearch || '').trim().toLowerCase()
  const matchesCard = (keywords) => {
    if (!q) return true
    return keywords.toLowerCase().includes(q)
  }

  const showDeviceCard = matchesCard(`${activeDevice.name} ${osLabel} ${connType} ${pcHostname} dnd torch wifi bluetooth hotspot speaker webcam audio switch disconnect reconnect`)
  const showNotificationsCard = matchesCard(
    `notifications alerts ${previewNotifs.map((n) => `${n.app} ${n.title} ${n.body}`).join(' ')}`,
  )
  const showQuickActionsCard = matchesCard(
    `quick actions tools ${quickActions.map((a) => `${a.label} ${a.sub}`).join(' ')}`,
  )
  const showCallsCard = matchesCard(
    `calls dial keypad mute hold audio mic ${activeCallNotif?.title || ''} ${recentCalls.map((c) => `${c.name || ''} ${c.number || ''}`).join(' ')}`,
  )
  const showNowPlayingCard = matchesCard(
    `now playing media audio music ${players.map((p) => `${p.title} ${p.artist} ${p.app} ${p.site_name || ''}`).join(' ')}`,
  )
  const showClipboardCard = matchesCard(
    `clipboard links codes otp snippets ${clips.map((c) => c.text).join(' ')}`,
  )
  const showSoundCard = matchesCard('sound display ring vibrate silent phone volume ringtone brightness audio routing')
  const showTypeCard = matchesCard(
    `type reply keystrokes messages ${replyThreads.map((t) => `${t.title} ${t.body}`).join(' ')} ${latestShared?.title || ''}`,
  )
  const showPhotosCard = matchesCard(
    `recent photos gallery camera ${allPhotos.map((p) => p.name || '').join(' ')}`,
  )

  const anyVisibleCard = showDeviceCard || showNotificationsCard || showQuickActionsCard || showCallsCard || showNowPlayingCard || showClipboardCard || showSoundCard || showTypeCard || showPhotosCard

  return (
    <div className="phx-home-wrap">
      {q && !anyVisibleCard && (
        <div className="phx-search-empty" role="status">
          <div className="phx-search-empty-copy">
            <span className="phx-search-empty-ico" aria-hidden="true">
              <Icon name="search" size={18} />
            </span>
            <div>
              <b>No search results</b>
              <span className="phx-mut">No cards matched “{homeSearch.trim()}” on {activeDevice.name}.</span>
            </div>
          </div>
          <div className="phx-acts">
            <button type="button" className="phx-b phx-btn-sm" onClick={openSearch}>
              Search all Phone Hub
            </button>
            <button type="button" className="phx-p phx-btn-sm" onClick={() => setHomeSearch?.('')}>
              Clear search
            </button>
          </div>
        </div>
      )}

      {/* Balanced 3-Column Bento Workspace */}
      <div className="phx-bento-home-3col">
        {/* Left Column (320px): Device Hero Card + Live Notifications */}
        <aside className="phx-col">
          {showDeviceCard && (
            <section className="phx-bcard phx-dev-card phx-anim" aria-label="Connected device">
              <div className="phx-dev-head">
                <div className="phx-dev-id">
                  <span className="phx-dev-ico" aria-hidden="true">
                    <Icon name="phone" size={20} strokeWidth={1.85} />
                  </span>
                  <div className="phx-dev-meta">
                    <h1>{activeDevice.name}</h1>
                    <span className="phx-mut">
                      {osLabel} · {online ? 'Connected' : reconnecting ? 'Reconnecting…' : 'Offline'}
                    </span>
                  </div>
                </div>
                <div className="phx-dev-bat">
                  <span className="phx-dev-bat-num">
                    {charging ? <Icon name="bolt" size={12} strokeWidth={2.2} /> : null}
                    {batteryText}
                  </span>
                  <div className="phx-dev-bat-track" aria-hidden="true">
                    <span className="phx-dev-bat-fill" style={{ transform: `scaleX(${batteryRatio})` }} />
                  </div>
                </div>
              </div>

              <div className={`phx-dev-link-strip${online ? '' : ' is-offline'}`}>
                <div className="phx-dev-link-left">
                  <span className={`phx-sig-bars is-${signalBars}`} aria-hidden="true">
                    <i /><i /><i />
                  </span>
                  <div className="phx-dev-link-copy">
                    <b>{online ? `Direct ${connType}` : 'Direct link offline'}</b>
                    <span>{pcHostname} · {linkQuality}</span>
                  </div>
                </div>
                {online && pingMs ? (
                  <span className="phx-dev-lat">{pingMs} ms</span>
                ) : !online ? (
                  <button
                    type="button"
                    className="phx-p phx-btn-sm"
                    disabled={reconnecting || busy}
                    onClick={handleReconnect}
                  >
                    {reconnecting ? 'Retrying…' : 'Retry'}
                  </button>
                ) : null}
              </div>

              {missingPerms.length > 0 && (
                <div className="phx-setup-strip">
                  <div className="phx-setup-head">
                    <b>Finish {activeDevice.name} setup</b>
                    <span className="phx-bcard-meta">{missingPerms.length} pending</span>
                  </div>
                  <span className="phx-mut">Enable {missingPerms.join(', ')} for full sync.</span>
                  <button
                    type="button"
                    className="phx-p phx-btn-sm"
                    disabled={busy || !online}
                    onClick={() => askPermission('all', 'Enable companion permissions in Amethyst.')}
                  >
                    Grant permissions
                  </button>
                </div>
              )}

              <div className="phx-qt-grid" role="group" aria-label="Device quick toggles">
                {quickToggles.map((ctrl) => (
                  <button
                    key={ctrl.id}
                    type="button"
                    title={ctrl.title || ctrl.label}
                    aria-pressed={ctrl.id === 'webcam' || ctrl.id === 'hotspot' ? undefined : ctrl.on}
                    disabled={ctrl.disabled}
                    className={`phx-qt-btn${ctrl.on ? ' is-on' : ''}`}
                    onClick={ctrl.onClick}
                  >
                    <Icon name={ctrl.icon} size={17} strokeWidth={1.85} />
                    <span>{ctrl.label}</span>
                  </button>
                ))}
              </div>

              <div className="phx-dev-foot">
                <button type="button" className="phx-lnk" onClick={() => navigate('pair')}>
                  Switch device
                </button>
                {online ? (
                  <button
                    type="button"
                    className="phx-b phx-btn-sm"
                    disabled={busy}
                    onClick={() => disconnectDevice?.(activeDevice)}
                  >
                    Disconnect
                  </button>
                ) : (
                  <button
                    type="button"
                    className="phx-p phx-btn-sm"
                    disabled={busy || reconnecting}
                    onClick={handleReconnect}
                  >
                    {reconnecting ? 'Reconnecting…' : 'Reconnect'}
                  </button>
                )}
              </div>
            </section>
          )}

          {showNotificationsCard && (
            <section className="phx-bcard phx-anim phx-anim-d1" style={{ flex: 1 }} aria-label="Notifications">
              <div className="phx-bcard-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <h2>Notifications</h2>
                  {visibleNotifications.length > 0 && (
                    <span className="phx-bd">{visibleNotifications.length}</span>
                  )}
                </div>
                <button type="button" className="phx-lnk" onClick={() => navigate('notifications')}>
                  Open all →
                </button>
              </div>

              {previewNotifs.length === 0 ? (
                phonePerms && !phonePerms.notificationAccess ? (
                  <div className="phx-notif-caughtup">
                    <span className="phx-empty-icon" aria-hidden="true">
                      <Icon name="lock" size={18} />
                    </span>
                    <b>Access blocked</b>
                    <span className="phx-mut">Enable Notification Listener on {activeDevice.name}.</span>
                    <button
                      type="button"
                      className="phx-b phx-btn-sm"
                      disabled={busy || !online}
                      onClick={() => askPermission('notifications', 'Allow Notification Listener for live alerts.')}
                    >
                      Grant access
                    </button>
                  </div>
                ) : (
                  <div className="phx-notif-caughtup">
                    <span className="phx-empty-icon" aria-hidden="true">
                      <Icon name="bell_off" size={18} />
                    </span>
                    <b>No notifications yet</b>
                    <span className="phx-mut">
                      {online ? `New alerts from ${activeDevice.name} appear here.` : `Reconnect ${activeDevice.name} to sync alerts.`}
                    </span>
                  </div>
                )
              ) : (
                <div className="phx-notif-body-col">
                  <div className="phx-notif-scroll">
                    {previewNotifs.map((n) => {
                      const info = notificationPreviewParts(n)
                      const isExpanded = expandedNotifId === n.id
                      const extraActions = Array.isArray(n.actions)
                        ? n.actions.filter((a) => a && a.title && !a.reply).slice(0, 2)
                        : []
                      return (
                        <div className={`phx-notif-mini-wrap${isExpanded ? ' is-expanded' : ''}`} key={n.id}>
                          <button
                            type="button"
                            className="phx-notif-mini"
                            aria-expanded={isExpanded}
                            onClick={() => {
                              setExpandedNotifId((cur) => (cur === n.id ? '' : n.id))
                              setNotifReplyDraft('')
                            }}
                          >
                            <AppIconBadge app={info.app} pkg={n.package} icons={appIcons} size={36} radius={8} />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                <b style={{ fontSize: 'var(--phx-fs-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {info.primaryHeading}
                                </b>
                                <span className="phx-bcard-meta">{formatShortAge(n.postTime) || formatNotifyTime(n.postTime)}</span>
                              </div>
                              {info.body && !isExpanded ? (
                                <p className="phx-mut phx-notif-mini-body">
                                  {info.body}
                                </p>
                              ) : null}
                            </div>
                          </button>

                          <div className={`phx-accordion${isExpanded ? ' is-open' : ''}`}>
                            <div className="phx-accordion-inner">
                              <div className="phx-notif-expanded">
                                {info.body ? <p className="phx-notif-full-body">{info.body}</p> : null}
                                {Array.isArray(n.messages) && n.messages.length > 1 && (
                                  <div className="phx-notif-msg-list">
                                    {n.messages.slice(-4).map((m, mIdx) => (
                                      <div key={mIdx} className="phx-notif-msg-line">
                                        {m.sender ? <b>{m.sender}: </b> : null}
                                        <span>{m.text}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {n.canReply && n.key && (
                                  <form
                                    className="phx-notif-inline-reply"
                                    onSubmit={async (e) => {
                                      e.preventDefault()
                                      const txt = notifReplyDraft.trim()
                                      if (!txt || notifReplying) return
                                      setNotifReplying(true)
                                      try {
                                        const ok = await replyNotification?.(n, txt)
                                        if (ok !== false) {
                                          setNotifReplyDraft('')
                                          setExpandedNotifId('')
                                        }
                                      } finally {
                                        setNotifReplying(false)
                                      }
                                    }}
                                  >
                                    <input
                                      type="text"
                                      placeholder={`Reply on ${info.app}…`}
                                      aria-label={`Reply to ${info.primaryHeading}`}
                                      value={notifReplyDraft}
                                      onChange={(e) => setNotifReplyDraft(e.target.value)}
                                      disabled={notifReplying || !online}
                                    />
                                    <button
                                      type="submit"
                                      className="phx-p phx-btn-sm"
                                      disabled={notifReplying || !online || !notifReplyDraft.trim()}
                                    >
                                      <Icon name="send" size={12} />
                                    </button>
                                  </form>
                                )}
                                <div className="phx-notif-exp-acts">
                                  {n.otp && (
                                    <button
                                      type="button"
                                      className="phx-b phx-btn-sm"
                                      onClick={() => {
                                        copyText?.(n.otp, `Copied ${n.otp}`)
                                        announce?.(`Copied code ${n.otp}`)
                                      }}
                                    >
                                      <Icon name="copy" size={12} /> Copy {n.otp}
                                    </button>
                                  )}
                                  {extraActions.map((act, aIdx) => (
                                    <button
                                      key={act.title}
                                      type="button"
                                      className="phx-b phx-btn-sm"
                                      disabled={!online}
                                      onClick={() => actionNotification?.(n, act.index ?? aIdx)}
                                    >
                                      {act.title}
                                    </button>
                                  ))}
                                  {n.key && (
                                    <button
                                      type="button"
                                      className="phx-b phx-btn-sm"
                                      onClick={() => {
                                        dismissNotification?.(n)
                                        setExpandedNotifId('')
                                      }}
                                    >
                                      Dismiss
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>

                          {!isExpanded && n.otp && (
                            <button
                              type="button"
                              className="phx-b phx-btn-sm phx-notif-otp-btn"
                              onClick={() => {
                                copyText?.(n.otp, `Copied ${n.otp}`)
                                announce?.(`Copied code ${n.otp}`)
                              }}
                            >
                              <Icon name="copy" size={12} /> Copy {n.otp}
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>

                  <p className="phx-notif-end-note">
                    {visibleNotifications.length > previewNotifs.length
                      ? `That’s all recent · ${visibleNotifications.length - previewNotifs.length} more in Notifications`
                      : 'That’s all there was'}
                  </p>
                </div>
              )}
            </section>
          )}
        </aside>

        {/* Center Column (1fr): Quick actions, Calls, Now playing, Clipboard */}
        <section className="phx-col">
          {showQuickActionsCard && (
            <div className="phx-bcard phx-anim phx-anim-d1" aria-label="Quick actions">
              <div className="phx-bcard-head">
                <h2>Quick actions</h2>
                <button type="button" className="phx-lnk" onClick={() => navigate('tools')}>
                  All tools
                </button>
              </div>
              <div className="phx-qa-grid">
                {quickActions.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    className={`phx-qa-tile${action.primary ? ' is-pri' : ''}${action.active ? ' is-active' : ''}`}
                    onClick={action.onClick}
                    disabled={action.id === 'ring' && (busy || !online)}
                  >
                    <span className="phx-qa-ico"><Icon name={action.icon} size={18} strokeWidth={1.85} /></span>
                    <span className="phx-qa-copy">
                      <b>{action.label}</b>
                      <span>{action.sub}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {showCallsCard && (
            <div className="phx-bcard phx-anim phx-anim-d2 phx-call-card" aria-label="Calls">
              {activeCallNotif ? (
                <div className="phx-call-head">
                  <div className="phx-call-id">
                    <div className="phx-call-avatar is-live">
                      <span>{String(activeCallNotif.title || 'C').slice(0, 1).toUpperCase()}</span>
                      <span className="phx-call-dot" aria-hidden="true" />
                    </div>
                    <div className="phx-call-meta">
                      <div className="phx-call-title-row">
                        <h2>{activeCallNotif.title || activeCallNotif.app}</h2>
                        <span className="phx-call-badge is-live">Active</span>
                      </div>
                      <span className="phx-mut">
                        {activeCallNotif.body || (speakerOn ? `Audio on ${activeDevice.name}` : 'Audio on This PC')}
                      </span>
                    </div>
                  </div>
                  {callActions.length > 0 ? (
                    <div className="phx-acts">
                      {callActions.slice(0, 2).map((act, idx) => (
                        <button
                          key={act.title}
                          type="button"
                          className={/end|decline|hang|reject/i.test(act.title) ? 'phx-call-end' : 'phx-p phx-btn-sm'}
                          onClick={() => actionNotification?.(activeCallNotif, act.index ?? idx)}
                        >
                          {act.title}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('calls')}>
                      Open calls
                    </button>
                  )}
                </div>
              ) : (
                <div className="phx-call-head">
                  <div className="phx-call-id">
                    <div className="phx-call-avatar">
                      <span>{latestCall ? String(latestCall.name || latestCall.number || 'C').slice(0, 1).toUpperCase() : <Icon name="calls" size={18} />}</span>
                    </div>
                    <div className="phx-call-meta">
                      <div className="phx-call-title-row">
                        <h2>{latestCall ? (latestCall.name || latestCall.number) : 'Calls & quick dial'}</h2>
                        <span className={`phx-call-badge${latestCall?.missed ? ' is-missed' : ''}`}>
                          {latestCall
                            ? (latestCall.missed ? 'Missed' : latestCall.direction === 'outgoing' ? 'Outgoing' : 'Incoming')
                            : 'Ready'}
                        </span>
                      </div>
                      <span className="phx-mut">
                        {latestCall
                          ? [
                              formatShortAge(latestCall.date) || formatNotifyTime(latestCall.date),
                              latestCall.duration ? formatSecs(latestCall.duration) : '',
                              speakerOn ? `Audio on ${activeDevice.name}` : 'Audio on This PC',
                            ].filter(Boolean).join(' · ')
                          : (!hasCallPerm && phonePerms ? 'Allow call access to view recent callers' : 'Dial or route call audio from this PC')}
                      </span>
                    </div>
                  </div>
                  {latestCall?.number ? (
                    <button
                      type="button"
                      className="phx-p phx-btn-sm"
                      disabled={!online || dialing}
                      onClick={() => handleDial(latestCall.number)}
                    >
                      <Icon name="calls" size={14} /> {dialing ? 'Dialing…' : 'Redial'}
                    </button>
                  ) : !hasCallPerm && phonePerms ? (
                    <button
                      type="button"
                      className="phx-b phx-btn-sm"
                      disabled={!online || busy}
                      onClick={() => askPermission('call_log', 'Allow call access to view recent calls.')}
                    >
                      Allow access
                    </button>
                  ) : (
                    <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('calls')}>
                      Dialer
                    </button>
                  )}
                </div>
              )}

              <div className="phx-call-ctrls">
                <button
                  type="button"
                  aria-pressed={micOn}
                  disabled={!online || busy}
                  className={`phx-call-ctrl${micOn ? ' is-on' : ''}`}
                  onClick={() => toggleMicBridge(!micOn)}
                >
                  <Icon name={micOn ? 'mic' : 'mic_off'} size={15} />
                  <span>{micOn ? 'Mic on' : 'Mute'}</span>
                </button>
                <button
                  type="button"
                  disabled={!online || dialing || !latestCall?.number}
                  className="phx-call-ctrl"
                  onClick={() => handleDial(latestCall?.number)}
                >
                  <Icon name="calls" size={15} />
                  <span>Redial</span>
                </button>
                <button
                  type="button"
                  aria-pressed={speakerOn}
                  disabled={!online || busy}
                  className={`phx-call-ctrl${speakerOn ? ' is-on' : ''}`}
                  onClick={() => toggleSpeakerBridge(!speakerOn)}
                >
                  <Icon name="speaker" size={15} />
                  <span>PC Audio</span>
                </button>
                <button
                  type="button"
                  aria-pressed={keypadOpen}
                  className={`phx-call-ctrl${keypadOpen ? ' is-on' : ''}`}
                  onClick={() => setKeypadOpen((prev) => !prev)}
                >
                  <Icon name="keypad" size={15} />
                  <span>Keypad</span>
                </button>
              </div>

              <div className="phx-call-vol-well">
                <span className="phx-call-vol-lbl">
                  <Icon name="calls" size={15} />
                  <span>Call volume</span>
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <ControlSlider
                    inline
                    value={callVolumePercent}
                    onCommit={(v) => toggleNativeControl('callVolume', v)}
                    label="Call volume"
                    disabled={busy || !online}
                    ticks={false}
                  />
                </div>
              </div>

              <div className={`phx-accordion${keypadOpen ? ' is-open' : ''}`}>
                <div className="phx-accordion-inner">
                  <div className="phx-dtmf-wrap">
                    <div className="phx-dtmf-readout-row">
                      <input
                        type="tel"
                        className="phx-dtmf-input"
                        value={dialDigits}
                        placeholder="Enter number to dial…"
                        aria-label="Phone number"
                        onChange={(e) => setDialDigits(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') handleDial(dialDigits) }}
                      />
                      {dialDigits && (
                        <button
                          type="button"
                          className="phx-ib is-sm"
                          aria-label="Backspace"
                          onClick={() => setDialDigits((d) => d.slice(0, -1))}
                        >
                          <Icon name="backspace" size={13} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="phx-p phx-btn-sm"
                        disabled={!online || dialing || !dialDigits.trim()}
                        onClick={() => handleDial(dialDigits)}
                      >
                        <Icon name="calls" size={13} /> Call
                      </button>
                    </div>
                    <div className="phx-dtmf-grid">
                      {['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'].map((k) => (
                        <button
                          key={k}
                          type="button"
                          className="phx-dtmf-key"
                          onClick={() => setDialDigits((prev) => `${prev}${k}`.slice(0, 24))}
                        >
                          {k}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="phx-call-foot">
                <div className="phx-acts">
                  {recentCalls.slice(1, 3).map((c, idx) => (
                    <button
                      key={c.id || c.number || idx}
                      type="button"
                      className="phx-b phx-btn-sm"
                      disabled={!online || dialing || !c.number}
                      onClick={() => handleDial(c.number)}
                      title={`Call ${c.name || c.number}`}
                    >
                      <Icon name="calls" size={12} /> {c.name || c.number}
                    </button>
                  ))}
                  <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('messages')}>
                    <Icon name="messages" size={12} /> Quick SMS
                  </button>
                </div>
                <button type="button" className="phx-lnk" onClick={() => navigate('calls')}>
                  Call history →
                </button>
              </div>
            </div>
          )}

          {showNowPlayingCard && (
            <div className="phx-bcard phx-anim phx-anim-d3" aria-label="Now playing">
              <div className="phx-bcard-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
                  <h2>Now playing</h2>
                  {primaryPlayer && (
                    <span className="phx-np-source-badge">
                      {mediaSource === 'phone' ? activeDevice.name : `This PC · ${primaryPlayer.site_name || primaryPlayer.app}`}
                    </span>
                  )}
                  {primaryPlayer && livePlayersCount > 1 && (
                    <button
                      type="button"
                      className="phx-b phx-btn-sm phx-np-pause-all"
                      onClick={handlePauseAll}
                    >
                      <Icon name="pause" size={12} /> Pause all
                    </button>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="phx-field-lbl">Output:</span>
                  <div className="phx-sg" role="group" aria-label="Audio output">
                    <button type="button" className={mediaSource === 'pc' ? 'is-sel' : ''} aria-pressed={mediaSource === 'pc'} onClick={() => setMediaSource('pc')}>
                      This PC
                    </button>
                    <button type="button" className={mediaSource === 'phone' ? 'is-sel' : ''} aria-pressed={mediaSource === 'phone'} onClick={() => setMediaSource('phone')}>
                      Phone
                    </button>
                  </div>
                </div>
              </div>

              {mediaSource === 'phone' ? (
                <EmptyState
                  compact
                  icon="phone"
                  title="Phone audio controls"
                  text="Phone playback sync appears here when audio is active on your phone."
                  actionLabel="Open Audio"
                  onAction={() => navigate('screen', { screenTab: 'audio' })}
                />
              ) : !primaryPlayer ? (
                <EmptyState
                  compact
                  icon="sound"
                  title="Nothing playing"
                  text="Media playing on this PC shows up here."
                />
              ) : (
                <div className="phx-np-surface">
                  {groups.length > 0 && (
                    <div className="phx-np-chips-row">
                      {canScrollApps && (
                        <button
                          type="button"
                          className="phx-ib is-sm"
                          aria-label="Scroll media apps left"
                          onClick={() => appStripRef.current?.scrollBy({ left: -160, behavior: 'smooth' })}
                        >
                          <Icon name="chevron_left" size={14} />
                        </button>
                      )}
                      <div
                        ref={appStripRef}
                        className="phx-appr phx-np-apps"
                        role="tablist"
                        aria-label="Media apps"
                      >
                        {groups.map((group) => {
                          const isAppOn = (primaryPlayer?.app || 'Media') === group.app
                          return (
                            <button
                              key={group.app}
                              type="button"
                              role="tab"
                              aria-selected={isAppOn}
                              className={`phx-app-chip${isAppOn ? ' is-on' : ''}`}
                              onClick={() => {
                                const preferred = group.items.find((p) => p.playing) || group.items[0]
                                setActiveApp(group.app)
                                setActivePlayerId(preferred?.id || '')
                              }}
                            >
                              <MediaAppIcon app={group.app} appIcon={group.items?.[0]?.app_icon} size={15} radius={4} />
                              <span>{group.app}</span>
                              {group.items.length > 1 && <span className="phx-cnt">{group.items.length}</span>}
                            </button>
                          )
                        })}
                      </div>
                      {canScrollApps && (
                        <button
                          type="button"
                          className="phx-ib is-sm"
                          aria-label="Scroll media apps right"
                          onClick={() => appStripRef.current?.scrollBy({ left: 160, behavior: 'smooth' })}
                        >
                          <Icon name="chevron_right" size={14} />
                        </button>
                      )}
                    </div>
                  )}

                  {activeGroup?.items?.length > 1 && (
                    <div className="phx-tab-strip-row">
                      {(canScrollTabs || activeGroup.items.length > 2) && (
                        <button
                          type="button"
                          className="phx-ib is-sm"
                          aria-label="Scroll sessions left"
                          onClick={() => tabStripRef.current?.scrollBy({ left: -200, behavior: 'smooth' })}
                        >
                          <Icon name="chevron_left" size={14} />
                        </button>
                      )}
                      <div
                        ref={tabStripRef}
                        className="phx-tab-strip"
                        role="tablist"
                        aria-label="Open media sessions"
                        onScroll={mediaDots.handleScroll}
                      >
                        {activeGroup.items.map((tabItem) => {
                          const isTabOn = primaryPlayer?.id === tabItem.id
                          return (
                            <div key={tabItem.id} className={`phx-tab-pill-wrap${isTabOn ? ' is-on' : ''}`}>
                              <button
                                type="button"
                                role="tab"
                                aria-selected={isTabOn}
                                className={`phx-tab-pill${isTabOn ? ' is-on' : ''}`}
                                onClick={() => setActivePlayerId(tabItem.id)}
                                title={tabItem.site_domain ? `${tabItem.title} (${tabItem.site_domain})` : tabItem.title}
                              >
                                <MediaAppIcon
                                  app={tabItem.app}
                                  appIcon={tabItem.app_icon}
                                  siteIconUrl={tabItem.site_icon_url}
                                  siteName={tabItem.site_name}
                                  size={14}
                                  radius={3}
                                />
                                <span>{tabItem.title}</span>
                                {tabItem.playing && <span className="phx-tab-live" aria-hidden="true" />}
                              </button>
                              <button
                                type="button"
                                className="phx-tab-pill-toggle"
                                aria-label={tabItem.playing ? `Pause ${tabItem.title}` : `Play ${tabItem.title}`}
                                onClick={() => mediaAction(tabItem.stream_only ? 'toggle-mute' : (tabItem.playing ? 'pause' : 'play'), tabItem.id)}
                              >
                                <Icon name={tabItem.playing ? 'pause' : 'play'} size={11} />
                              </button>
                            </div>
                          )
                        })}
                      </div>
                      {(canScrollTabs || activeGroup.items.length > 2) && (
                        <button
                          type="button"
                          className="phx-ib is-sm"
                          aria-label="Scroll sessions right"
                          onClick={() => tabStripRef.current?.scrollBy({ left: 200, behavior: 'smooth' })}
                        >
                          <Icon name="chevron_right" size={14} />
                        </button>
                      )}
                    </div>
                  )}

                  <div className="phx-np-track">
                    <NowPlayingArt player={primaryPlayer} />
                    <div className="phx-np-copy">
                      <div className="phx-np-title-row">
                        <b title={primaryPlayer.title}>{primaryPlayer.title}</b>
                        <span className="phx-np-app-tag">{primaryPlayer.site_name || primaryPlayer.app}</span>
                        <span className={`phx-eq${primaryPlayer.playing ? '' : ' is-paused'}`} aria-hidden="true"><i /><i /><i /></span>
                      </div>
                      <span className="phx-mut phx-np-sub">
                        {primaryPlayer.stream_only
                          ? [
                              primaryPlayer.site_name || primaryPlayer.site_domain || primaryPlayer.app,
                              primaryPlayer.muted ? 'Tab muted' : 'Live stream',
                              sinkLabel,
                            ].filter(Boolean).join(' · ')
                          : [
                              primaryPlayer.artist || primaryPlayer.site_name || primaryPlayer.app,
                              primaryPlayer.album || primaryPlayer.site_domain || '',
                              primaryPlayer.playing ? 'Playing' : 'Paused',
                              sinkLabel,
                            ].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                    <div className="phx-np-track-acts">
                      {primaryPlayer.stream_only && (
                        <button
                          type="button"
                          className={`phx-b phx-btn-sm${primaryPlayer.muted ? ' is-on' : ''}`}
                          aria-pressed={Boolean(primaryPlayer.muted)}
                          aria-label={primaryPlayer.muted ? 'Unmute browser tab' : 'Mute browser tab'}
                          onClick={() => mediaAction('toggle-mute', primaryPlayer.id)}
                        >
                          <Icon name={primaryPlayer.muted ? 'mute' : 'sound'} size={14} />
                          {primaryPlayer.muted ? 'Muted' : 'Mute tab'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="phx-ib is-sm"
                        aria-label="Open PC audio controls"
                        title="Sound & display"
                        onClick={() => navigate('screen', { screenTab: 'audio' })}
                      >
                        <Icon name="fullscreen" size={14} />
                      </button>
                    </div>
                  </div>

                  {!primaryPlayer.stream_only && (
                    <div className="phx-np-prog-wrap">
                      <NotchSlider
                        variant="scrubber"
                        min={0}
                        max={Math.max(1, playerDur)}
                        value={displayPos}
                        disabled={playerDur <= 0}
                        label={`Seek ${primaryPlayer.title}`}
                        showValue={false}
                        previewTooltip
                        formatPreview={(v) => `${formatSecs(v)} / ${formatSecs(playerDur)}`}
                        onChange={(v) => {
                          if (seekReleaseTimerRef.current) window.clearTimeout(seekReleaseTimerRef.current)
                          setSeekDraft(v)
                        }}
                        onCommit={(v) => {
                          setSeekDraft(v)
                          mediaSeek(v, primaryPlayer.id)
                          if (seekReleaseTimerRef.current) window.clearTimeout(seekReleaseTimerRef.current)
                          seekReleaseTimerRef.current = window.setTimeout(() => setSeekDraft(null), 500)
                        }}
                      />
                      <div className="phx-np-times">
                        <span>{formatSecs(displayPos)}</span>
                        <span>{playerDur > 0 ? formatSecs(playerDur) : 'Live'}</span>
                      </div>
                    </div>
                  )}

                  {!primaryPlayer.stream_only && (
                    <div className="phx-np-transport" role="group" aria-label="Playback transport">
                      <button
                        type="button"
                        className="phx-np-tbtn"
                        aria-label="Previous"
                        disabled={primaryPlayer.controls?.previous === false}
                        onClick={() => mediaAction('previous', primaryPlayer.id)}
                      >
                        <Icon name="previous" size={16} strokeWidth={1.85} />
                      </button>
                      <button
                        type="button"
                        className="phx-np-play-fab"
                        aria-label={primaryPlayer.playing ? 'Pause' : 'Play'}
                        aria-pressed={Boolean(primaryPlayer.playing)}
                        onClick={() => mediaAction(primaryPlayer.playing ? 'pause' : 'play', primaryPlayer.id)}
                      >
                        <Icon name={primaryPlayer.playing ? 'pause' : 'play'} size={18} strokeWidth={1.85} />
                      </button>
                      <button
                        type="button"
                        className="phx-np-tbtn"
                        aria-label="Next"
                        disabled={primaryPlayer.controls?.next === false}
                        onClick={() => mediaAction('next', primaryPlayer.id)}
                      >
                        <Icon name="next" size={16} strokeWidth={1.85} />
                      </button>
                    </div>
                  )}

                  <div className="phx-np-vol-row">
                    <button
                      type="button"
                      className={`phx-np-vol-btn${muted ? ' is-muted' : ''}`}
                      aria-label={muted ? 'Unmute PC' : 'Mute PC'}
                      aria-pressed={muted}
                      onClick={togglePcMute}
                    >
                      <Icon name={muted ? 'mute' : 'sound'} size={16} strokeWidth={1.85} />
                    </button>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <NotchSlider
                        inline
                        variant="compact"
                        ticks
                        value={effectivePcVolume}
                        label="Media volume"
                        formatValue={() => (muted ? 'Muted' : `${effectivePcVolume}%`)}
                        onChange={(v) => {
                          if (volReleaseTimerRef.current) window.clearTimeout(volReleaseTimerRef.current)
                          setMediaVolDraft(v)
                          pcVolumeChange(v, false)
                        }}
                        onCommit={(v) => {
                          setMediaVolDraft(v)
                          pcVolumeChange(v, true)
                          if (volReleaseTimerRef.current) window.clearTimeout(volReleaseTimerRef.current)
                          volReleaseTimerRef.current = window.setTimeout(() => setMediaVolDraft(null), 450)
                        }}
                      />
                    </div>
                  </div>

                  {players.length > 1 && !(activeGroup?.items?.length > 1) && (
                    <div className="phx-np-session-carousel" ref={mediaStripRef} onScroll={mediaDots.handleScroll}>
                      {players.map((p) => {
                        const isSel = primaryPlayer?.id === p.id
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className={`phx-np-session-card${isSel ? ' is-on' : ''}`}
                            title={p.session_label || p.title}
                            onClick={() => {
                              setActiveApp(p.app || 'Media')
                              setActivePlayerId(p.id)
                            }}
                          >
                            <MediaAppIcon
                              app={p.app}
                              appIcon={p.app_icon}
                              siteIconUrl={p.site_icon_url}
                              siteName={p.site_name}
                              size={22}
                              radius={5}
                            />
                            <span className="phx-np-session-copy">
                              <b>{p.title}</b>
                              <span>{[p.site_name || p.app, p.playing ? 'Playing' : p.muted ? 'Muted' : 'Paused'].filter(Boolean).join(' · ')}</span>
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}

                  <PaginationDots
                    pages={mediaDots.pages}
                    activePage={mediaDots.page}
                    onSelect={mediaDots.scrollToPage}
                    label="Media pages"
                  />
                </div>
              )}
            </div>
          )}

          {showClipboardCard && (
            <div className="phx-bcard phx-anim phx-anim-d4" aria-label="Clipboard">
              <div className="phx-bcard-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <h2>Clipboard</h2>
                  {clips.length > 0 && <span className="phx-bd">{clips.length}</span>}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {clips.length > 0 && (
                    <div className="phx-sg" role="group" aria-label="Filter clipboard">
                      {[
                        { id: 'all', label: 'All' },
                        { id: 'link', label: 'Links' },
                        { id: 'code', label: 'Codes' },
                      ].map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          className={clipFilter === f.id ? 'is-sel' : ''}
                          aria-pressed={clipFilter === f.id}
                          onClick={() => setClipFilter(f.id)}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    className="phx-lnk"
                    onClick={() => navigate('share', { shareTab: 'clipboard' })}
                  >
                    {clips.length > 0 ? `See all ${clips.length} →` : 'Open →'}
                  </button>
                </div>
              </div>

              {clips.length === 0 ? (
                <EmptyState
                  compact
                  icon="clipboard"
                  title="Clipboard is empty"
                  text={`Copy something on this PC or ${activeDevice.name} and it appears here.`}
                />
              ) : filteredClips.length === 0 ? (
                <EmptyState
                  compact
                  icon="filter"
                  title={`No items in “${clipFilter === 'link' ? 'Links' : 'Codes'}”`}
                  text="Try another filter or view all clipboard items."
                  actionLabel={`Show all ${clips.length}`}
                  onAction={() => setClipFilter('all')}
                />
              ) : (
                <div className="phx-clip-carousel-wrap">
                  <div
                    ref={clipCarouselRef}
                    className="phx-clip-carousel"
                    onScroll={clipDots.handleScroll}
                  >
                    {filteredClips.slice(0, 12).map((clip) => {
                      const kind = clipKind(clip.text)
                      const isCode = kind === 'Code' || kind === 'OTP'
                      const kindIcon = CLIP_KIND_ICON[kind] || 'file_text'
                      const age = formatShortAge(clip.time)
                      const src = `${clip.source === 'phone' ? 'Phone' : 'PC'}${age ? ` · ${age}` : ''}`
                      return (
                        <article className="phx-clip-card" key={clip.id}>
                          <div className="phx-clip-top">
                            <span className={`phx-clip-kind${kind === 'Link' ? ' is-accent' : ''}`}>
                              <Icon name={kindIcon} size={12} strokeWidth={1.9} />
                              {kind}
                            </span>
                            <span className="phx-bcard-meta">{src}</span>
                          </div>
                          <p className={`phx-clip-val${isCode ? ' is-code' : ''}`} title={clip.text}>
                            {clip.text}
                          </p>
                          <button
                            type="button"
                            className={`phx-b phx-btn-sm phx-clip-copy${copiedId === clip.id ? ' is-copied' : ''}`}
                            onClick={() => handleCopyClip(clip)}
                          >
                            <Icon name={copiedId === clip.id ? 'copied' : 'copy'} size={12} />
                            {copiedId === clip.id ? 'Copied' : 'Copy'}
                          </button>
                        </article>
                      )
                    })}
                  </div>
                  <PaginationDots
                    pages={clipDots.pages}
                    activePage={clipDots.page}
                    onSelect={clipDots.scrollToPage}
                    label="Clipboard pages"
                  />
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right Column (344px): Sound & Display, Type & Reply, Recent Photos */}
        <aside className="phx-col">
          {showSoundCard && (
            <section className="phx-bcard phx-anim phx-anim-d2" aria-label="Sound & display">
              <div className="phx-bcard-head">
                <h2>Sound &amp; display</h2>
                <button type="button" className="phx-lnk" onClick={() => navigate('screen', { screenTab: 'audio' })}>
                  Audio routing
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span className="phx-field-lbl">Sound mode</span>
                <div className="phx-sg" role="group" aria-label="Sound mode" style={{ width: '100%' }}>
                  {[
                    { id: 'ring', label: 'Ring', icon: 'bell_ring' },
                    { id: 'vibrate', label: 'Vibrate', icon: 'vibrate' },
                    { id: 'silent', label: 'Silent', icon: 'mute' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      style={{ flex: 1 }}
                      className={ringerChoice === m.id ? 'is-sel' : ''}
                      aria-pressed={ringerChoice === m.id}
                      disabled={busy || !online}
                      onClick={() => handleRingerMode(m.id)}
                    >
                      <Icon name={m.icon} size={13} />
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span className="phx-field-lbl">Levels</span>
                <div className="phx-levels-well">
                  <ControlSlider
                    icon="sound"
                    title="Phone volume"
                    value={volumePercent}
                    onCommit={(v) => toggleNativeControl('volume', v)}
                    label="Phone volume"
                    disabled={busy || !online}
                  />
                  <div className="phx-levels-sep">
                    <ControlSlider
                      icon="bell_ring"
                      title="Ringtone"
                      value={ringtonePercent}
                      onCommit={(v) => toggleNativeControl('ringtone', v)}
                      label="Ringtone volume"
                      disabled={busy || !online}
                    />
                  </div>
                  <div className="phx-levels-sep">
                    <ControlSlider
                      icon="sun"
                      title="Brightness"
                      value={brightnessPercent}
                      onCommit={(v) => toggleNativeControl('brightness', Math.max(1, Math.round(v * 2.55)))}
                      label="Phone brightness"
                      disabled={busy || !online}
                    />
                  </div>
                </div>
              </div>
            </section>
          )}

          {showTypeCard && (
            <section className="phx-bcard phx-anim phx-anim-d3" aria-label="Type & reply">
              <div className="phx-bcard-head">
                <h2>Type &amp; reply</h2>
                <button type="button" className="phx-lnk" onClick={() => navigate('messages')}>
                  Messages
                </button>
              </div>

              <form className="phx-type-box" onSubmit={handleTypeSubmit}>
                <div className="phx-type-form">
                  <input
                    ref={typeInputRef}
                    type="text"
                    maxLength={160}
                    placeholder={`Send keystrokes to ${activeDevice.name}…`}
                    aria-label="Type on phone"
                    aria-describedby="phx-type-status"
                    value={typeDraft}
                    onChange={(e) => setTypeDraft(e.target.value)}
                    disabled={!online || typing}
                  />
                  <button
                    type="submit"
                    className="phx-p phx-btn-sm"
                    disabled={!online || typing || !typeDraft.trim()}
                  >
                    {typing ? 'Sending…' : 'Send'}
                  </button>
                </div>
                <div id="phx-type-status" className="phx-type-status" aria-live="polite">
                  <span>
                    {typeStatus || (!online
                      ? `${activeDevice.name} offline`
                      : typeDraft.trim()
                        ? 'Editing draft · Enter to send'
                        : 'Ready · Enter to send')}
                  </span>
                  <span className="phx-type-count">{typeDraft.length}/160</span>
                </div>
              </form>

              {replyThreads.length > 0 ? (
                <div className="phx-type-threads">
                  {replyThreads.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className="phx-notif-mini"
                      onClick={t.onClick}
                    >
                      <AppIconBadge app={t.app} pkg={t.pkg} icons={appIcons} size={32} radius={8} />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <b style={{ display: 'block', fontSize: 'var(--phx-fs-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {t.title}
                        </b>
                        {t.body ? (
                          <span className="phx-mut" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {t.body}
                          </span>
                        ) : null}
                      </div>
                      <Icon name="reply" size={15} className="phx-type-reply-ico" />
                    </button>
                  ))}
                </div>
              ) : latestShared ? (
                <button
                  type="button"
                  className="phx-notif-mini"
                  onClick={() => navigate('share', { shareTab: latestShared.tab })}
                >
                  <span className="phx-qa-ico" style={{ background: 'var(--phx-accent-soft)', color: 'var(--phx-accent-ink)', width: 32, height: 32 }}>
                    <Icon name={latestShared.icon} size={15} />
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <b style={{ display: 'block', fontSize: 'var(--phx-fs-sm)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {latestShared.title}
                    </b>
                    <span className="phx-mut" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {latestShared.sub}
                    </span>
                  </div>
                  <Icon name="chevron_right" size={14} className="phx-type-reply-ico" />
                </button>
              ) : null}
            </section>
          )}

          {showPhotosCard && (
            <section className="phx-bcard phx-anim phx-anim-d4" style={{ flex: 1 }} aria-label="Recent photos">
              <div className="phx-bcard-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <h2>Recent photos</h2>
                  {allPhotos.length > 0 && <span className="phx-bd">{allPhotos.length}</span>}
                </div>
                <button type="button" className="phx-lnk" onClick={() => navigate('photos')}>
                  See all →
                </button>
              </div>

              {allPhotos.length === 0 ? (
                phonePerms && !hasMediaPerm ? (
                  <div className="phx-home-collage-empty">
                    <div className="phx-collage-mosaic is-compact" aria-hidden="true">
                      <div className="phx-collage-tile is-hero">
                        <Icon name="lock" size={18} />
                      </div>
                      <div className="phx-collage-tile is-accent">
                        <Icon name="photos" size={15} />
                      </div>
                      <div className="phx-collage-tile">
                        <Icon name="camera" size={15} />
                      </div>
                    </div>
                    <div className="phx-home-collage-copy">
                      <b>Photos access pending</b>
                      <span className="phx-mut">Grant photo access on {activeDevice.name} to preview your gallery.</span>
                      <button
                        type="button"
                        className="phx-b phx-btn-sm"
                        disabled={busy || !online}
                        onClick={() => askPermission('media', 'Allow photo access to browse recent photos.')}
                      >
                        Grant photo access
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="phx-home-collage-empty">
                    <div className="phx-collage-mosaic is-compact" aria-hidden="true">
                      <div className="phx-collage-tile is-hero">
                        <Icon name="photos" size={20} />
                      </div>
                      <div className="phx-collage-tile is-accent">
                        <Icon name="camera" size={15} />
                      </div>
                      <div className="phx-collage-tile">
                        <Icon name="film" size={15} />
                      </div>
                    </div>
                    <div className="phx-home-collage-copy">
                      <span className="phx-mut">Photos from {activeDevice.name} appear here.</span>
                      <button type="button" className="phx-b phx-btn-sm" onClick={() => navigate('photos')}>
                        Open gallery
                      </button>
                    </div>
                  </div>
                )
              ) : (
                <div className="phx-photos-bento">
                  {heroPhoto && (
                    <button
                      type="button"
                      className="phx-photo-hero"
                      aria-label={`Open ${heroPhoto.name || 'featured photo'}`}
                      onClick={() => navigate('photos')}
                    >
                      {heroPhoto.thumbUrl ? (
                        <img src={heroPhoto.thumbUrl} alt={heroPhoto.name || 'Recent photo'} />
                      ) : (
                        <span className="phx-photo-hero-fallback phx-skel-block" />
                      )}
                      <div className="phx-photo-hero-scrim">
                        <div className="phx-photo-hero-copy">
                          <b>{photoShortLabel(heroPhoto)}</b>
                          <span>
                            {[
                              heroPhoto.name || (heroPhoto.kind === 'video' ? 'Video' : 'Photo'),
                              heroPhoto.width && heroPhoto.height ? `${heroPhoto.width} × ${heroPhoto.height}` : '',
                            ].filter(Boolean).join(' · ')}
                          </span>
                        </div>
                        {(heroPhoto.dateTaken || heroPhoto.modified) ? (
                          <span className="phx-photo-age-pill">
                            {formatShortAge(heroPhoto.dateTaken || heroPhoto.modified)}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  )}

                  {stripPhotos.length > 0 && (
                    <>
                      <div
                        ref={photosCarouselRef}
                        className="phx-home-collage phx-photos-strip"
                        onScroll={photoDots.handleScroll}
                      >
                        {stripPhotos.map((ph, idx) => (
                          <button
                            key={ph.id || ph.name || idx}
                            type="button"
                            className="phx-photo-tile"
                            title={ph.name || 'Open photo'}
                            aria-label={`Open ${ph.name || 'photo'}`}
                            onClick={() => navigate('photos')}
                          >
                            {ph.thumbUrl ? (
                              <img src={ph.thumbUrl} alt={ph.name || 'Photo'} />
                            ) : (
                              <span className="phx-photo-tile-skel phx-skel-block" />
                            )}
                            <div className="phx-photo-tile-scrim">
                              <span>{photoShortLabel(ph)}</span>
                              {(ph.dateTaken || ph.modified) ? (
                                <span className="phx-photo-tile-age">{formatShortAge(ph.dateTaken || ph.modified)}</span>
                              ) : null}
                            </div>
                            {ph.kind === 'video' && <span className="phx-pic-badge">Video</span>}
                          </button>
                        ))}
                      </div>
                      <PaginationDots
                        pages={photoDots.pages}
                        activePage={photoDots.page}
                        onSelect={photoDots.scrollToPage}
                        label="Recent photos pages"
                      />
                    </>
                  )}
                </div>
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  )
}
