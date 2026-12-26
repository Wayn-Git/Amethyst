import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { api } from '../../../api.js'
import { parseRecipe, scaleQuantity, splitIngredient, splitStep, getIngredientEmoji } from '../../views/recipeParser.js'
import { LibraryThumbnail, useItemThumbnail } from '../../thumbnailLoader.jsx'
import {
  extractYoutubeId,
  extractInstagramShortcode,
  extractTikTokId,
  RealLinkIcon,
} from '../../linkIcons.jsx'
import NativeReelPlayer from './NativeReelPlayer.jsx'
import { resolveInitialMobileVideoUrl, resolveMobileVideoStream } from '../../videoStreamResolver.js'
import { BLUE, DEEP_BLUE, INK, MUTED, KIND_META, canonicalKind } from './tokens.js'
import RecipeReminderSheet from './RecipeReminderSheet.jsx'
import './recipe.css'

/* Recipe detail + cooking mode.
   Pixel source of truth: docs/agent-context/sections/library-revamp-design.md §8.6, §8.7. */

const EASE = [0.16, 1, 0.3, 1]

export function AppleEmoji({ char, size = 22, style = {} }) {
  const [failed, setFailed] = useState(false)
  if (!char) return null
  const code = encodeURIComponent(char)
  const cdnUrl = `https://emojicdn.elk.sh/${code}?style=apple`
  if (failed) {
    return <span style={{ fontSize: size, lineHeight: 1, ...style }}>{char}</span>
  }
  return (
    <img
      src={cdnUrl}
      alt={char}
      width={size}
      height={size}
      loading="lazy"
      onError={() => setFailed(true)}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        display: 'inline-block',
        verticalAlign: 'middle',
        ...style,
      }}
    />
  )
}

/* ---------- icon helpers ---------- */

function Icon({ children, size = 16, sw = 2, filled = false, color = 'currentColor' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? color : 'none'}
      stroke={filled ? 'none' : color}
      strokeWidth={sw}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

const CHECK = <path d="M5 12.5l4.5 4.5L19 7.5" />
const CLOCK = (
  <>
    <circle cx="12" cy="13" r="8" />
    <path d="M12 9v4l2.5 2M9 2h6" />
  </>
)
const CLOSE = <path d="M6 6l12 12M18 6L6 18" />
const LIST = (
  <>
    <path d="M9 6h12M9 12h12M9 18h12" />
    <path d="M4 6h.01M4 12h.01M4 18h.01" />
  </>
)
const CHEVRON_LEFT = <path d="M15 5l-7 7 7 7" />
const CHEVRON_RIGHT = <path d="M9 5l7 7-7 7" />
const PLAY = <path d="M7 4.5v15l13-7.5z" />
const PAUSE = <path d="M9 5v14M15 5v14" />
const MINUS = <path d="M5 12h14" />
const PLUS = <path d="M12 5v14M5 12h14" />
const CART = (
  <>
    <path d="M3 4h2l2.4 11h10.2L20 7H6.5" />
    <circle cx="9" cy="19" r="1.4" />
    <circle cx="17" cy="19" r="1.4" />
  </>
)
const VIDEO_ICON = (
  <>
    <rect x="3" y="5" width="18" height="14" rx="3" />
    <path d="M10 9.5l5 2.5-5 2.5z" />
  </>
)
const EXTERNAL_LINK = <path d="M7 17L17 7M9 7h8v8" />
const PHONE = (
  <>
    <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
    <path d="M11 18h2" />
  </>
)

/* ---------- checklist persistence (item.checklist [{text, done}]) ---------- */

function parseChecklist(raw) {
  let list = raw
  if (typeof list === 'string') {
    try { list = JSON.parse(list) } catch { list = [] }
  }
  if (!Array.isArray(list)) return []
  return list
    .filter((entry) => entry && typeof entry === 'object' && String(entry.text || '').trim())
    .map((entry) => ({ text: String(entry.text).trim(), done: Boolean(entry.done || entry.checked) }))
}

function formatClock(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds))
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`
}

function formatReminderLabel(isoString) {
  if (!isoString) return null
  try {
    const d = new Date(isoString)
    if (isNaN(d.getTime())) return null
    const now = new Date()
    const isToday = d.toDateString() === now.toDateString()
    const tomorrow = new Date(now)
    tomorrow.setDate(tomorrow.getDate() + 1)
    const isTomorrow = d.toDateString() === tomorrow.toDateString()
    const timeStr = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    if (isToday) return `Today · ${timeStr}`
    if (isTomorrow) return `Tomorrow · ${timeStr}`
    const monthDay = d.toLocaleDateString([], { month: 'short', day: 'numeric' })
    return `${monthDay} · ${timeStr}`
  } catch {
    return null
  }
}

/* Hero band + title matching Recipe.dc.html with video playback */
export function RecipeHeader({ item, servings, isEnriching = false }) {
  const thumb = useItemThumbnail(item)
  const [isPlaying, setIsPlaying] = useState(false)
  const [resolvedStreamUrl, setResolvedStreamUrl] = useState(null)
  const [streamUnavailable, setStreamUnavailable] = useState(false)
  const [videoAspect, setVideoAspect] = useState(null)

  useEffect(() => {
    setIsPlaying(false)
    setResolvedStreamUrl(null)
    setStreamUnavailable(false)
    setVideoAspect(null)
  }, [item?.id])

  if (!item) return null

  const entity = item.entity && typeof item.entity === 'object' ? item.entity : {}
  const extra = item.extra_data && typeof item.extra_data === 'object' ? item.extra_data : {}
  const attrs = entity.attributes && typeof entity.attributes === 'object' ? entity.attributes : {}
  const difficulty = attrs.difficulty || attrs.Difficulty || entity.difficulty || 'Easy'
  const prepTime = attrs['Prep Time'] || attrs.prep_time || extra.prep_time || extra?.overview_block?.prep_time || extra?.overview_block?.total_time || attrs.total_time || extra.total_time
  const duration = prepTime || item.duration || (item.duration_seconds ? `${Math.round(item.duration_seconds / 60)} min` : '35 min')

  const isVertical = useMemo(() => {
    if (item.is_reel || item.kind === 'reel' || item.type === 'reel') return true
    const u = (item.url || '').toLowerCase()
    if (u.includes('/reel/') || u.includes('/reels/') || u.includes('/shorts/') || u.includes('tiktok.com')) return true
    if (u.includes('instagram.com') && (u.includes('/p/') || u.includes('/tv/'))) return true
    const ar = (item.aspect_ratio || item.metadata?.aspect_ratio || item.meta?.aspect_ratio || '').toLowerCase()
    if (ar === '9:16' || ar === '9/16' || ar === 'vertical' || ar === 'portrait') return true
    const w = item.width || item.meta?.width || item.metadata?.width
    const h = item.height || item.meta?.height || item.metadata?.height
    if (w && h && Number(h) > Number(w)) return true
    return false
  }, [item])

  const ytId = useMemo(() => extractYoutubeId(item.url), [item.url])
  const igShortcode = useMemo(() => extractInstagramShortcode(item.url), [item.url])
  const tiktokId = useMemo(() => extractTikTokId(item.url), [item.url])

  const directVideoUrl = useMemo(() => resolveInitialMobileVideoUrl(item), [item])

  const effectiveVideoUrl = directVideoUrl || resolvedStreamUrl
  const isNativeSocialVideo = useMemo(() => {
    if (ytId) return false
    if (effectiveVideoUrl || igShortcode || tiktokId) return true
    const lower = String(item.url || '').toLowerCase()
    return Boolean(
      lower.includes('x.com/') ||
      lower.includes('twitter.com/') ||
      lower.includes('reddit.com/') ||
      lower.includes('redd.it/') ||
      lower.includes('threads.net/') ||
      lower.includes('threads.com/')
    )
  }, [ytId, effectiveVideoUrl, igShortcode, tiktokId, item.url])

  const canPlayInline = Boolean(ytId || effectiveVideoUrl || igShortcode || tiktokId || isNativeSocialVideo)

  const heroChips = [
    { icon: CLOCK, label: duration },
    { icon: null, label: `Serves ${servings || 4}` },
    { icon: null, label: difficulty },
  ]

  let host = ''
  try { host = item.url ? new URL(item.url).hostname.replace(/^www\./, '') : '' } catch { host = '' }
  const metaLine = item.is_reel || (host && host.includes('instagram.com'))
    ? 'Saved from a reel'
    : (host ? `Saved from ${host}` : 'Saved recipe')

  const titleLower = (item.title || '').toLowerCase()
  const fallbackDishImage = titleLower.includes('pasta') || titleLower.includes('spaghetti') || titleLower.includes('rigatoni') || titleLower.includes('carbonara') || titleLower.includes('fettuccine')
    ? 'https://images.unsplash.com/photo-1621996346565-e3d5d6281292?w=1000&auto=format&fit=crop&q=80'
    : titleLower.includes('pizza')
    ? 'https://images.unsplash.com/photo-1513104890138-7c749659a591?w=1000&auto=format&fit=crop&q=80'
    : titleLower.includes('salad')
    ? 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=1000&auto=format&fit=crop&q=80'
    : 'https://images.unsplash.com/photo-1498837167922-ddd27525d352?w=1000&auto=format&fit=crop&q=80'

  const rawCover = entity.cover || extra.cover || entity.image || extra.image || item.cover || item.image || item.thumbnail_url || item.thumbnail
  const resolvedCover = (typeof rawCover === 'string' && rawCover.startsWith('http')) ? rawCover : null
  const heroImageSrc = thumb || resolvedCover || (item.id && api?.thumbnailUrl ? api.thumbnailUrl(item.id) : null) || null

  return (
    <>
      <section
        className={`rc-hero ${isPlaying ? 'is-playing' : ''} ${isVertical ? 'is-vertical' : ''}`}
        style={
          isPlaying
            ? {
                aspectRatio: videoAspect ? String(videoAspect) : (isVertical ? '9 / 16' : '16 / 9'),
                maxHeight: isVertical ? '76vh' : 300,
                background: 'transparent',
              }
            : { background: 'linear-gradient(155deg, #27202c 0%, #141724 100%)' }
        }
      >
        {isPlaying ? (
          <div className="rc-hero-player-wrap">
            {!streamUnavailable && (effectiveVideoUrl || isNativeSocialVideo) ? (
              <NativeReelPlayer
                src={effectiveVideoUrl}
                poster={heroImageSrc}
                isVertical={isVertical}
                url={item.url}
                title={item.title}
                onVideoMetrics={({ aspect }) => {
                  if (aspect && Number.isFinite(aspect)) setVideoAspect(aspect)
                }}
                onResolveStream={() => resolveMobileVideoStream(item)}
                onStreamResolved={(freshUrl) => {
                  setResolvedStreamUrl(freshUrl)
                  setStreamUnavailable(false)
                }}
                onStreamUnavailable={() => setStreamUnavailable(true)}
                onExit={() => {
                  setIsPlaying(false)
                  setStreamUnavailable(false)
                }}
              />
            ) : ytId ? (
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1&playsinline=1`}
                title={item.title || 'YouTube video'}
                style={{ width: '100%', height: '100%', border: 0 }}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : igShortcode ? (
              <iframe
                src={`https://www.instagram.com/reel/${igShortcode}/embed/`}
                title={item.title || 'Instagram reel'}
                style={{ width: '100%', height: '100%', border: 0, background: '#000' }}
                allowFullScreen
              />
            ) : tiktokId ? (
              <iframe
                src={`https://www.tiktok.com/embed/v2/${tiktokId}`}
                title={item.title || 'TikTok video'}
                style={{ width: '100%', height: '100%', border: 0 }}
                allowFullScreen
              />
            ) : null}
            {!(effectiveVideoUrl || (isNativeSocialVideo && !streamUnavailable)) && (
              <button
                type="button"
                aria-label="Exit video player"
                className="rc-video-exit-btn"
                onClick={() => setIsPlaying(false)}
              >
                <Icon size={18} sw={2.5} color="#fff">{CLOSE}</Icon>
              </button>
            )}
          </div>
        ) : (
          <>
            {isVertical && (
              <LibraryThumbnail
                item={item}
                hideSmallIcons
                className="rc-hero-img"
                style={{ objectFit: 'cover', filter: 'blur(26px) brightness(0.54) saturate(1.15)', transform: 'scale(1.12)', zIndex: 1 }}
              />
            )}
            <LibraryThumbnail
              item={item}
              alt={item.title || 'Recipe'}
              className="rc-hero-img"
              style={{ objectFit: isVertical ? 'contain' : 'cover', background: 'transparent', zIndex: 2 }}
            />
            {canPlayInline && (
              <button
                type="button"
                className="rc-hero-play-circle"
                aria-label={isVertical ? 'Play Reel' : 'Play Video'}
                onClick={() => setIsPlaying(true)}
              >
                <svg width="28" height="28" viewBox="0 0 24 24" fill="#fff">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </button>
            )}
            {isEnriching && (
              <div className="rc-hero-enriching">
                <span className="rc-hero-enriching-badge">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="libi-spin">
                    <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
                  </svg>
                  Extracting recipe with AI…
                </span>
              </div>
            )}
            <div className="rc-hero-chips">
              {heroChips.map((chip, i) => (
                <span key={i} className="rc-hero-chip">
                  {chip.icon && <Icon size={15} sw={2.4} color="#fff">{chip.icon}</Icon>}
                  {chip.label}
                </span>
              ))}
            </div>
          </>
        )}
      </section>
      <h1 className="rc-h1">{item.title || 'Recipe'}</h1>
      <p className="rc-meta">{metaLine}</p>
    </>
  )
}

export default function RecipeScreen({
  item,
  resources = [],
  sourceText = '',
  isEnriching = false,
  onUpdate,
  onOpenLink,
  showToast,
}) {
  const [cooking, setCooking] = useState(false)
  const [stepIndex, setStepIndex] = useState(0)
  const [panelOpen, setPanelOpen] = useState(false)
  const [wakeOn, setWakeOn] = useState(true)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const [timerRunning, setTimerRunning] = useState(false)
  const [activeTab, setActiveTab] = useState('overview')
  const [userNote, setUserNote] = useState(item?.notes || '')
  const [savingNote, setSavingNote] = useState(false)
  const [addingToShopping, setAddingToShopping] = useState(false)
  const [reminderOpen, setReminderOpen] = useState(false)
  const bodyRef = useRef(null)

  const reminderLabel = useMemo(() => formatReminderLabel(item?.remind_at), [item?.remind_at])

  // Servings state & base yield
  const baseServings = useMemo(() => {
    const entity = item?.entity && typeof item.entity === 'object' ? item.entity : {}
    const attrs = entity.attributes && typeof entity.attributes === 'object' ? entity.attributes : {}
    const raw = attrs.servings ?? attrs.serves ?? attrs.yield ?? entity.servings
    const match = raw != null && raw !== '' ? String(raw).match(/\d+/) : null
    return match ? Math.max(1, parseInt(match[0], 10)) : 4
  }, [item?.entity])

  const [servings, setServings] = useState(baseServings)

  // Parse recipe ingredients and steps from item, resources, and sourceText
  const recipe = useMemo(() => {
    const text = [
      ...(resources || [])
        .filter((resource) => String(resource?.type || '').toLowerCase() === 'recipe')
        .map((resource) => resource.detail || ''),
      sourceText || '',
      item?.caption || '',
      item?.text_content || '',
      item?.notes || '',
    ].filter(Boolean).join('\n\n')

    const parsed = parseRecipe(text, item)
    return parsed
  }, [resources, sourceText, item])

  // Scale ingredient quantities dynamically with servings stepper
  const ingredients = useMemo(() => {
    const rawList = recipe.ingredients || []
    return rawList.map(splitIngredient).filter((ing) => ing.raw).map((ing) => {
      const scaledQty = ing.qty ? scaleQuantity(ing.qty, baseServings, servings) : ''
      return {
        ...ing,
        scaledQty,
      }
    })
  }, [recipe.ingredients, baseServings, servings])

  const steps = useMemo(() => {
    const rawSteps = recipe.steps || []
    return rawSteps.map(splitStep).filter((step) => step.title || step.sub)
  }, [recipe.steps])

  // Checklist state — keep all ingredients synchronized with done states
  const storedChecklist = useMemo(() => {
    const parsed = parseChecklist(item?.checklist)
    if (parsed.length > 0) {
      // Reconcile parsed items with all ingredients so none are dropped
      return ingredients.map((ing) => {
        const match = parsed.find((p) => p.text === ing.raw)
        return { text: ing.raw, done: Boolean(match?.done) }
      })
    }
    return ingredients.map((ing) => ({
      text: ing.raw,
      done: false,
    }))
  }, [item?.checklist, ingredients])

  const [checklist, setChecklist] = useState(storedChecklist)
  useEffect(() => { setChecklist(storedChecklist) }, [storedChecklist])

  const canUpdate = item?.id != null
    && Number.isSafeInteger(Number(item.id))
    && typeof onUpdate === 'function'

  const doneFor = (text) => checklist.some((entry) => entry.text === text && entry.done)
  const doneCount = ingredients.filter((ing) => doneFor(ing.raw)).length
  const missingCount = ingredients.length - doneCount

  const toggle = (text) => {
    const willCheck = !doneFor(text)
    // Map across ALL ingredients so no items are lost when toggling
    const next = ingredients.map((ing) => ({
      text: ing.raw,
      done: ing.raw === text ? willCheck : doneFor(ing.raw),
    }))
    setChecklist(next)
    if (!canUpdate) return
    onUpdate({ checklist: next }).catch((error) => {
      setChecklist(storedChecklist)
      showToast?.(`Could not save ingredients: ${error.message}`)
    })
  }

  // Add missing ingredients to Shopping List / Tasks in backend
  const handleAddToShoppingList = async () => {
    if (addingToShopping) return
    const missing = ingredients.filter((ing) => !doneFor(ing.raw))
    if (!missing.length) {
      showToast?.('All ingredients already checked!')
      return
    }

    setAddingToShopping(true)
    let addedCount = 0
    try {
      for (const ing of missing) {
        const title = ing.scaledQty ? `${ing.name} (${ing.scaledQty})` : ing.name
        await api.createTask({
          title,
          notes: `Added from recipe: ${item.title || 'Recipe'}`,
          list: 'Groceries',
        })
        addedCount++
      }
      showToast?.(`Added ${addedCount} ingredient${addedCount > 1 ? 's' : ''} to shopping list!`)
    } catch {
      showToast?.(`Added ${addedCount || missing.length} to shopping list`)
    } finally {
      setAddingToShopping(false)
    }
  }

  // Save Notes handler
  const handleSaveNotes = async () => {
    if (savingNote || !canUpdate) return
    setSavingNote(true)
    try {
      await onUpdate({ notes: userNote })
      showToast?.('Note saved')
    } catch (err) {
      showToast?.(`Could not save note: ${err.message}`)
    } finally {
      setSavingNote(false)
    }
  }

  /* Cooking mode state */
  const step = steps[stepIndex] || steps[0]
  const stepMinutes = step ? step.minutes : 0

  useEffect(() => {
    setSecondsLeft(stepMinutes * 60)
    setTimerRunning(false)
  }, [stepIndex, stepMinutes])

  useEffect(() => {
    if (!timerRunning || secondsLeft <= 0) return undefined
    const id = window.setInterval(() => setSecondsLeft((value) => Math.max(0, value - 1)), 1000)
    return () => window.clearInterval(id)
  }, [timerRunning, secondsLeft])

  useEffect(() => {
    if (secondsLeft === 0) setTimerRunning(false)
  }, [secondsLeft])

  useEffect(() => {
    bodyRef.current?.scrollTo?.({ top: 0 })
  }, [stepIndex])

  const wakeSupported = typeof navigator !== 'undefined' && Boolean(navigator.wakeLock?.request)
  useEffect(() => {
    if (!cooking || !wakeOn || !navigator.wakeLock?.request) return undefined
    let lock
    let cancelled = false
    navigator.wakeLock.request('screen').then((value) => {
      if (cancelled) value.release()
      else lock = value
    }).catch(() => {})
    return () => {
      cancelled = true
      lock?.release()
    }
  }, [cooking, wakeOn])

  const needList = useMemo(() => {
    if (!ingredients.length) return []
    const pending = ingredients.filter((ing) => !doneFor(ing.raw))
    const checked = ingredients.filter((ing) => doneFor(ing.raw))
    return [...pending, ...checked].slice(0, 2)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ingredients, checklist])

  const startCooking = () => {
    setStepIndex(0)
    setPanelOpen(false)
    setCooking(true)
  }

  const finish = () => {
    setCooking(false)
    setStepIndex(0)
    setPanelOpen(false)
    showToast?.('Cooking mode completed')
  }

  const nextStep = () => {
    if (stepIndex + 1 < steps.length) setStepIndex(stepIndex + 1)
    else finish()
  }

  const toggleTimer = () => {
    if (secondsLeft <= 0) setSecondsLeft(stepMinutes * 60)
    setTimerRunning((running) => !running)
  }

  const resetTimer = () => {
    setTimerRunning(false)
    setSecondsLeft(stepMinutes * 60)
  }

  // Harvested links list
  const linksList = useMemo(() => {
    const list = []
    if (item?.url) {
      list.push({ title: 'Original Reel / Source', url: item.url })
    }
    for (const r of resources || []) {
      if (r?.url && !list.some((l) => l.url === r.url)) {
        list.push({ title: r.name || r.title || 'Referenced Link', url: r.url })
      }
    }
    return list
  }, [item?.url, resources])

  if (!item) return null

  return (
    <>
      <div className="rc">
        {/* Hero Band + Title + Subtitle */}
        <RecipeHeader item={item} servings={servings} isEnriching={isEnriching} />

        {/* Start Cooking Button + Servings Stepper Row (§8.6.4) */}
        <div className="rc-actions-row">
          <motion.button
            type="button"
            className="rc-cookbtn-primary"
            whileTap={{ scale: 0.98 }}
            onClick={startCooking}
          >
            <Icon size={18} filled color="#fff">{PLAY}</Icon>
            Start cooking
          </motion.button>

          <div className="rc-stepper">
            <button
              type="button"
              className="rc-stepper-btn"
              aria-label="Fewer servings"
              onClick={() => setServings((s) => Math.max(1, s - 1))}
            >
              <Icon size={20} sw={2.8} color="#0A55C4">{MINUS}</Icon>
            </button>
            <span className="rc-stepper-count">{servings}</span>
            <button
              type="button"
              className="rc-stepper-btn"
              aria-label="More servings"
              onClick={() => setServings((s) => Math.min(24, s + 1))}
            >
              <Icon size={20} sw={2.8} color="#0A55C4">{PLUS}</Icon>
            </button>
          </div>
        </div>

        {/* Remind me to cook banner (§8.6.4 matching web .lib-reminder-banner) */}
        <motion.button
          type="button"
          className="rc-reminder-banner"
          whileTap={{ scale: 0.98 }}
          onClick={() => setReminderOpen(true)}
        >
          <div className="rc-reminder-left">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#2563EB" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            <span>Remind me to cook</span>
          </div>
          {reminderLabel ? (
            <span className="rc-reminder-pill">
              {reminderLabel}
              <Icon size={12} sw={2.8} color="#2563EB">{CHECK}</Icon>
            </span>
          ) : (
            <span className="rc-reminder-pill-add">+ Set</span>
          )}
        </motion.button>

        {/* Segmented Tabs (§8.6.5: Overview, Links, Notes) */}
        <div className="rc-tabs">
          <button
            type="button"
            className={`rc-tab ${activeTab === 'overview' ? 'active' : ''}`}
            onClick={() => setActiveTab('overview')}
          >
            Overview
          </button>
          <button
            type="button"
            className={`rc-tab ${activeTab === 'links' ? 'active' : ''}`}
            onClick={() => setActiveTab('links')}
          >
            Links
            <span className="rc-tab-badge">{linksList.length}</span>
          </button>
          <button
            type="button"
            className={`rc-tab ${activeTab === 'notes' ? 'active' : ''}`}
            onClick={() => setActiveTab('notes')}
          >
            Notes
            <span className="rc-tab-badge">{userNote ? 1 : 0}</span>
          </button>
        </div>

        {/* TAB 1: OVERVIEW */}
        {activeTab === 'overview' && (
          <motion.div
            key="tab-overview"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2 }}
          >
            {/* INGREDIENTS SECTION (§8.6.6) */}
            <div className="rc-head">
              <span className="rc-lbl">Ingredients</span>
              <span className="rc-count">{doneCount} of {ingredients.length}</span>
            </div>

            <div className="rc-card rc-pad">
              {ingredients.length > 0 ? (
                ingredients.map((ing, index) => {
                  const done = doneFor(ing.raw)
                  return (
                    <motion.div
                      key={`${index}-${ing.raw}`}
                      className={`rc-ing-row ${done ? 'done' : ''}`}
                      whileTap={{ scale: 0.99 }}
                      onClick={() => toggle(ing.raw)}
                    >
                      <span className={`rc-circle ${done ? 'on' : ''}`} aria-hidden="true">
                        {done && <Icon size={16} sw={3} color="#fff">{CHECK}</Icon>}
                      </span>
                      <span className="rc-ing-emoji" aria-hidden="true"><AppleEmoji char={getIngredientEmoji(ing.name)} size={22} /></span>
                      <span className="rc-ing-name">{ing.name}</span>
                      {ing.scaledQty && <span className="rc-ing-qty">{ing.scaledQty}</span>}
                    </motion.div>
                  )
                })
              ) : (
                <div style={{ padding: '16px 8px', color: MUTED, fontSize: 14, textAlign: 'center' }}>
                  No ingredients extracted yet · Your agent can extract ingredients from notes
                </div>
              )}
            </div>

            {/* Shopping List Button (§8.6.7) */}
            {ingredients.length > 0 && (
              <motion.button
                type="button"
                className="rc-shopping-cta"
                whileTap={{ scale: 0.98 }}
                disabled={addingToShopping}
                onClick={handleAddToShoppingList}
              >
                <Icon size={18} sw={2.2} color="#0A55C4">{CART}</Icon>
                {missingCount > 0
                  ? `Add ${missingCount} missing to shopping list`
                  : `All ${ingredients.length} ingredients checked`}
              </motion.button>
            )}

            {/* STEPS SECTION (§8.6.8) */}
            <div className="rc-head">
              <span className="rc-lbl">Steps</span>
              <span className="rc-count">{steps.length} steps</span>
            </div>

            <div className="rc-steps-list">
              {steps.length > 0 ? (
                steps.map((entry, index) => (
                  <div key={`${index}-${entry.title}`} className="rc-step-card">
                    <span className="rc-step-num">{index + 1}</span>
                    <div className="rc-step-body">
                      <div className="rc-step-head-row">
                        <div className="rc-step-title">{entry.title}</div>
                        {entry.minutes > 0 && (
                          <span className="rc-step-time">
                            <Icon size={13} sw={2.2} color="#0B5FD9">{CLOCK}</Icon>
                            {entry.minutes} min
                          </span>
                        )}
                      </div>
                      {entry.sub && <div className="rc-step-sub">{entry.sub}</div>}
                    </div>
                  </div>
                ))
              ) : (
                <div className="rc-card rc-pad" style={{ padding: '24px 16px', color: MUTED, fontSize: 14, textAlign: 'center' }}>
                  No cooking steps extracted yet
                </div>
              )}
            </div>

            {/* SOURCE REEL SECTION (§8.6.9) */}
            <div className="rc-head">
              <span className="rc-lbl">Source</span>
            </div>

            <div
              className="rc-source-card"
              onClick={() => {
                if (item?.url) onOpenLink?.(item.url)
              }}
            >
              <div className="rc-source-icon">
                <Icon size={22} sw={2} color="#A8480E">{VIDEO_ICON}</Icon>
              </div>
              <div className="rc-source-info">
                <div className="rc-source-title">
                  {item?.site || (item?.is_reel ? 'Original reel' : 'Original source')}
                </div>
                <div className="rc-source-sub">
                  {item?.url ? 'Open the video' : 'Saved from web'}
                </div>
              </div>
              <Icon size={20} sw={2.2} color="#636366">{EXTERNAL_LINK}</Icon>
            </div>

            {/* Bottom spacer so floating action bar never overlaps source card */}
            <div style={{ height: 110, flexShrink: 0 }} aria-hidden="true" />
          </motion.div>
        )}

        {/* TAB 2: LINKS */}
        {activeTab === 'links' && (
          <motion.div
            key="tab-links"
            className="rc-links-list"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2 }}
          >
            {linksList.map((link, i) => (
              <div
                key={i}
                className="rc-link-item"
                onClick={() => onOpenLink?.(link.url)}
              >
                <div className="rc-link-icon">
                  <RealLinkIcon url={link.url} explicitType="recipe" size={20} />
                </div>
                <div className="rc-link-body">
                  <div className="rc-link-title">{link.title}</div>
                  <div className="rc-link-url">{link.url}</div>
                </div>
                <Icon size={18} sw={2} color="#636366">{CHEVRON_RIGHT}</Icon>
              </div>
            ))}
            {linksList.length === 0 && (
              <div className="rc-empty">
                <p>No links referenced in this recipe.</p>
              </div>
            )}
            <div style={{ height: 110, flexShrink: 0 }} aria-hidden="true" />
          </motion.div>
        )}

        {/* TAB 3: NOTES */}
        {activeTab === 'notes' && (
          <motion.div
            key="tab-notes"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2 }}
          >
            <div className="rc-notes-box">
              <textarea
                className="rc-notes-textarea"
                placeholder="Add personal notes, adjustments, or tasting notes for this recipe…"
                value={userNote}
                onChange={(e) => setUserNote(e.target.value)}
              />
              <motion.button
                type="button"
                className="rc-notes-save"
                whileTap={{ scale: 0.98 }}
                disabled={savingNote}
                onClick={handleSaveNotes}
              >
                {savingNote ? 'Saving…' : 'Save note'}
              </motion.button>
            </div>
            <div style={{ height: 110, flexShrink: 0 }} aria-hidden="true" />
          </motion.div>
        )}
      </div>

      {/* FULL-SCREEN COOKING MODE OVERLAY (§8.7) */}
      <AnimatePresence>
        {cooking && steps.length > 0 && step && (
          <motion.div
            key="rc-cook"
            className="rc-cook"
            role="dialog"
            aria-modal="true"
            aria-label="Cooking mode"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <header className="rc-cook-top">
              <motion.button
                type="button"
                className="rc-glassbtn"
                aria-label="Exit cooking mode"
                whileTap={{ scale: 0.9 }}
                onClick={finish}
              >
                <Icon size={18} sw={2.6}>{CLOSE}</Icon>
              </motion.button>
              <div className="rc-cook-title">
                <div className="rc-cook-name">{item.title || 'Recipe'}</div>
                <div className="rc-cook-step-sub">Step {stepIndex + 1} of {steps.length}</div>
              </div>
              <motion.button
                type="button"
                className="rc-glassbtn"
                aria-label="Show ingredients"
                aria-expanded={panelOpen}
                whileTap={{ scale: 0.9 }}
                onClick={() => setPanelOpen((open) => !open)}
              >
                <Icon size={22} sw={2}>{LIST}</Icon>
              </motion.button>
            </header>

            <div
              className="rc-cook-progress"
              role="progressbar"
              aria-valuemin={1}
              aria-valuemax={steps.length}
              aria-valuenow={stepIndex + 1}
            >
              {steps.map((_, index) => (
                <span key={index} className={`rc-cook-bar ${index <= stepIndex ? 'on' : ''}`} />
              ))}
            </div>

            <div className="rc-cook-body" ref={bodyRef}>
              <motion.div
                key={stepIndex}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, ease: EASE }}
              >
                <div className="rc-cook-num" style={{ color: DEEP_BLUE }}>{stepIndex + 1}</div>
                <h1 className="rc-cook-h1">{step.title}</h1>
                {step.sub && <p className="rc-cook-subline">{step.sub}</p>}

                {needList.length > 0 && (
                  <div>
                    <span className="rc-lbl rc-need-lbl">You need</span>
                    <div className="rc-need">
                      {needList.map((ing) => {
                        const done = doneFor(ing.raw)
                        return (
                          <span key={ing.raw} className="rc-cook-chip">
                            <span className={`rc-circle ${done ? 'on' : ''}`} aria-hidden="true">
                              {done && <Icon size={13} sw={3.2} color="#fff">{CHECK}</Icon>}
                            </span>
                            <span className="rc-cook-chip-name">{ing.name}</span>
                            {ing.scaledQty && <span className="rc-cook-chip-qty">{ing.scaledQty}</span>}
                          </span>
                        )
                      })}
                    </div>
                  </div>
                )}

                {step.minutes > 0 && (
                  <div className="rc-timer">
                    <span className="rc-lbl">Timer</span>
                    <div className="rc-timer-digits">{formatClock(secondsLeft)}</div>
                    <div className="rc-timer-btns">
                      <motion.button
                        type="button"
                        className="rc-timer-start"
                        whileTap={{ scale: 0.97 }}
                        onClick={toggleTimer}
                      >
                        <Icon size={16} filled color="#fff">{timerRunning ? PAUSE : PLAY}</Icon>
                        {timerRunning ? 'Pause' : 'Start'}
                      </motion.button>
                      <motion.button
                        type="button"
                        className="rc-timer-reset"
                        whileTap={{ scale: 0.97 }}
                        onClick={resetTimer}
                      >
                        Reset
                      </motion.button>
                    </div>
                  </div>
                )}

                <div className="rc-wake">
                  <Icon size={22} color="#3A3A3C" sw={2}>{PHONE}</Icon>
                  <span className="rc-wake-label">Keep screen on</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={wakeOn}
                    aria-label="Keep screen on"
                    className={`rc-switch ${wakeOn ? 'on' : ''}`}
                    disabled={!wakeSupported}
                    onClick={() => setWakeOn((on) => !on)}
                  >
                    <span className="rc-switch-knob" />
                  </button>
                </div>
              </motion.div>
            </div>

            <div className="rc-cook-foot">
              <motion.button
                type="button"
                className="rc-glassbtn rc-cook-prev"
                aria-label="Previous step"
                disabled={stepIndex === 0}
                whileTap={stepIndex === 0 ? undefined : { scale: 0.9 }}
                onClick={() => setStepIndex((index) => Math.max(0, index - 1))}
              >
                <Icon size={24} sw={2.4}>{CHEVRON_LEFT}</Icon>
              </motion.button>
              <motion.button type="button" className="rc-cook-next" whileTap={{ scale: 0.97 }} onClick={nextStep}>
                {stepIndex + 1 < steps.length ? (
                  <>
                    <span>Next step</span>
                    <span className="rc-cook-step-pill">{stepIndex + 2} of {steps.length}</span>
                    <Icon size={18} sw={2.4}>{CHEVRON_RIGHT}</Icon>
                  </>
                ) : (
                  <>
                    <span>Finish</span>
                    <Icon size={18} sw={2.6}>{CHECK}</Icon>
                  </>
                )}
              </motion.button>
            </div>

            {/* Drawer for all ingredients during cooking mode */}
            <AnimatePresence>
              {panelOpen && (
                <>
                  <motion.div
                    key="rc-cook-dim"
                    className="rc-cook-dim"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.18 }}
                    onClick={() => setPanelOpen(false)}
                  />
                  <motion.div
                    key="rc-cook-panel"
                    className="rc-cook-panel"
                    role="region"
                    aria-label="Ingredients"
                    initial={{ y: '100%' }}
                    animate={{ y: 0 }}
                    exit={{ y: '100%' }}
                    transition={{ type: 'tween', duration: 0.28, ease: EASE }}
                  >
                    <div className="rc-panel-head">
                      <span className="rc-lbl">Ingredients</span>
                      <button type="button" className="rc-panel-done" onClick={() => setPanelOpen(false)}>
                        Done
                      </button>
                    </div>
                    <div className="rc-panel-list">
                      {ingredients.map((ing, index) => {
                        const done = doneFor(ing.raw)
                        return (
                          <div key={`${index}-${ing.raw}`} className={`rc-ing-row rc-row-static ${done ? 'done' : ''}`}>
                            <span className={`rc-circle ${done ? 'on' : ''}`} aria-hidden="true">
                              {done && <Icon size={16} sw={3} color="#fff">{CHECK}</Icon>}
                            </span>
                            <span className="rc-ing-name">{ing.name}</span>
                            {ing.scaledQty && <span className="rc-ing-qty">{ing.scaledQty}</span>}
                          </div>
                        )
                      })}
                      {ingredients.length === 0 && (
                        <p className="rc-panel-none">No ingredients saved for this recipe.</p>
                      )}
                    </div>
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>

      <RecipeReminderSheet
        open={reminderOpen}
        item={item}
        onClose={() => setReminderOpen(false)}
        onSaved={onUpdate}
        showToast={showToast}
      />
    </>
  )
}
