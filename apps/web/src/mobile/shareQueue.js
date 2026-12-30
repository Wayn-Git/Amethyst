import { safeStorage } from '../lib/storage.js'
import { getBundle } from './bundle.js'
import { httpGet, httpPost } from './nativeHttp.js'
import {
  buildJobId,
  routeJob,
  extractPageText,
  formatSummaryMarkdown,
  formatInboxJob,
  sanitizeErrorMessage,
  isInstagramUrl,
  normalizeUrl,
  extractUrl,
  DEFAULT_MAX_ARTICLE_CHARS,
} from './shareJob.js'
import { summarizeWithLlm, resolveProviderConfig, getOrderedProviders } from './llmClient.js'
import { writeSummaryToDrive, writeInboxJobToDrive } from './composioClient.js'
import { extractInstagramTier1, extractInstagramShortcode } from './instagramExtractor.js'
import { extractPlatformPost, extractUrlsFromText } from './socialExtractor.js'
import { analyzeVideoReel, analyzeCarousel } from './geminiPipeline.js'
import { generate240pxWebp, loadSavedItems, persistSavedItems } from './capturePipeline.js'
import { syncItemsBatchToDrive, deleteItemFromDrive, computeItemHash, getTargetDriveFolder } from './driveSync.js'
import { getSecureKey } from './secureStorage.js'
import { isTombstoned, clearTombstone } from './tombstones.js'

const CJK_CHAR_RE = /[\u4e00-\u9fff]/
const CJK_COUNT_RE = /[\u4e00-\u9fff]/g

function hasSignificantCjk(text) {
  if (!text) return false
  const matches = String(text).match(CJK_COUNT_RE)
  return Boolean(matches && matches.length >= 3)
}

function cleanDisplayUrl(url) {
  if (!url) return 'Saved Link'
  try {
    const parsed = new URL(url)
    const pathPart = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.slice(0, 36) : ''
    return `${parsed.hostname.replace(/^www\./, '')}${pathPart}`
  } catch {
    return String(url).slice(0, 48)
  }
}

const GENERIC_EXACT_TITLES = new Set([
  'instagram reel',
  'instagram post',
  'an instagram post',
  'x post',
  'twitter post',
  'reddit post',
  'tiktok video',
  'youtube video',
  'threads post',
  'pinterest pin',
  'x',
  'twitter',
  'reddit',
  'tiktok',
  'youtube',
  'threads',
  'pinterest',
  'post',
  'untitled',
])

const GENERIC_TITLE_PREFIXES = [
  'post by ',
  'video by ',
  'thread by ',
  'instagram reel ',
  'instagram reel (',
  'post on ',
  'reddit post in r/',
  'http://',
  'https://',
]

const COMMON_DOMAIN_TLDS = new Set([
  'com', 'org', 'net', 'io', 'dev', 'co', 'me', 'app', 'ai',
  'ly', 'it', 'tv', 'fm', 'gg', 'xyz', 'edu', 'gov',
  'uk', 'de', 'fr', 'jp', 'ca', 'au', 'in',
])

const SOCIAL_DOMAINS = [
  'instagram.com',
  'instagr.am',
  'x.com',
  'twitter.com',
  't.co',
  'reddit.com',
  'redd.it',
  'tiktok.com',
  'youtube.com',
  'youtu.be',
  'threads.net',
  'threads.com',
  'pinterest.com',
  'pin.it',
]

export function isGenericItemTitle(title, url = '') {
  const raw = String(title || '').trim()
  if (!raw) return true
  const lower = raw.toLowerCase()
  const cleanUrl = String(url || '').trim()
  if (cleanUrl && (raw === cleanUrl || lower === cleanUrl.toLowerCase())) return true
  if (GENERIC_EXACT_TITLES.has(lower)) return true
  if (GENERIC_TITLE_PREFIXES.some((prefix) => lower.startsWith(prefix))) return true
  if (/^@[a-z0-9_.-]+(?:\s*:|\s+on\s+x\b|\s*$)/i.test(lower)) return true
  if (lower.includes('t.co/') || lower.includes('instagram.com')) return true
  if (SOCIAL_DOMAINS.some((dom) => lower.includes(`${dom}/`))) return true
  if (!lower.includes(' ')) {
    const domainMatch = lower.match(/^(?:www\.|m\.|old\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:\/\S*)?$/)
    if (domainMatch) {
      const host = domainMatch[1]
      const tld = host.split('.').pop()
      if (lower.includes('/') || SOCIAL_DOMAINS.includes(host) || COMMON_DOMAIN_TLDS.has(tld)) {
        return true
      }
    }
  }
  if (raw.endsWith('…') || raw.endsWith('...')) return true
  return false
}

function findGeminiKeyFromBundle(bundle) {
  const ordered = getOrderedProviders(bundle?.llm)
  const google = ordered.find((p) => p.provider === 'google' && p.api_key)
  return google?.api_key || ''
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64')
}

export const SHARE_QUEUE_STORAGE_KEY = 'amethyst.mobile.share_queue'

const BASE_BACKOFF_MS = 5000 // 5 seconds
const MAX_BACKOFF_MS = 600000 // 10 minutes
const PC_SYNC_TIMEOUT_MS = 3500

/**
 * Bound LAN PC sync calls in the headless background worker so away-from-LAN
 * cellular timeouts never stall queue completion or trip the 90s service watchdog.
 */
export function withPcSyncTimeout(promise, timeoutMs = PC_SYNC_TIMEOUT_MS) {
  const isWorker = typeof window !== 'undefined' && Boolean(window.__AMETHYST_SHARE_WORKER)
  if (!isWorker) {
    return Promise.resolve(promise)
  }
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error('PC backend sync timed out'))
    }, timeoutMs)
    if (typeof timer?.unref === 'function') timer.unref()

    Promise.resolve(promise).then(
      (val) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(val)
      },
      (err) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

let queueState = []
let queueLoaded = false
const subscribers = new Set()
let isProcessing = false
let tickTimer = null
const activeProgressListeners = new Set()
let activeProcessingPromise = null
let activeProcessingJob = null
let externalProcessingGuard = null

/**
 * Register a guard predicate `(job) => boolean` so MainActivity periodic ticks
 * or queue runs skip jobs owned by an external worker (e.g. ShareSaveService).
 */
export function setExternalProcessingGuard(fn) {
  externalProcessingGuard = typeof fn === 'function' ? fn : null
}

function emitJobProgress(job) {
  if (activeProgressListeners.size === 0 || !job) return
  const payload = {
    id: job.id,
    percent: typeof job.percent === 'number' ? job.percent : null,
    progress: job.progress || '',
    title: job.title || '',
    itemId: job.itemId || null,
    state: job.state,
    error: job.error || job.lastError || null,
  }
  for (const listener of [...activeProgressListeners]) {
    try {
      listener(payload)
    } catch {
      // Ignore listener callback errors
    }
  }
}

function buildSummaryLocalItem(job, { canonical, savedId, title, summaryText, contentToSummarize, pageTitle }) {
  const domain = job.url ? (() => { try { return new URL(job.url).hostname.replace(/^www\./, '') } catch { return 'web' } })() : 'note'
  const now = new Date().toISOString()
  return {
    id: savedId,
    url: job.url || '',
    canonicalUrl: canonical,
    title,
    summary: summaryText,
    notes: job.url ? '' : contentToSummarize,
    caption: pageTitle || '',
    kind: job.url ? 'article' : 'note',
    source: domain,
    domain,
    status: 'ready',
    local_only: true,
    savedAt: now,
    created_at: now,
    updated_at: now,
    tags: [job.url ? '#article' : '#note'],
  }
}

function upsertLocalLibraryItem(item, urlForDedupe = '') {
  try {
    const currentItems = loadSavedItems()
    persistSavedItems([
      item,
      ...currentItems.filter((i) => i.id !== item.id && (!urlForDedupe || i.url !== urlForDedupe)),
    ])
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent('amethyst:library:item-updated', { detail: item }))
    }
  } catch {}
}

/**
 * Notify all UI subscribers of queue changes.
 */
function notifySubscribers() {
  const snapshot = [...queueState]
  for (const sub of subscribers) {
    try {
      sub(snapshot)
    } catch {
      // Ignore subscriber callback errors
    }
  }
}

const COMPLETED_TTL_MS = 8000

export function pruneCompletedJobs() {
  const now = Date.now()
  queueState = queueState.filter((j) => {
    if (j.state !== 'completed') return true
    const completedAt = j.completedAt ? new Date(j.completedAt).getTime() : new Date(j.updatedAt || 0).getTime()
    return now - completedAt < COMPLETED_TTL_MS
  })
}

export function markJobCompleted(job, progress, itemId = null) {
  if (!job) return
  job.state = 'completed'
  job.percent = 100
  job.itemId = itemId || job.itemId || null
  job.completedAt = new Date().toISOString()
  job.progress = progress || 'Saved to Library'
  job.error = null
  job.authError = false
  job.authSource = null
  job.updatedAt = new Date().toISOString()
  persistQueue()
  notifySubscribers()
  emitJobProgress(job)
  const pruneTimer = setTimeout(() => {
    pruneCompletedJobs()
    persistQueue()
    notifySubscribers()
  }, COMPLETED_TTL_MS)
  if (typeof pruneTimer?.unref === 'function') pruneTimer.unref()
}

export function markJobFailed(job, errorMsg) {
  if (!job) return
  job.state = 'failed'
  if (errorMsg !== undefined) {
    job.error = errorMsg
  }
  job.updatedAt = new Date().toISOString()
  persistQueue()
  notifySubscribers()
  emitJobProgress(job)
}

/**
 * Load queue from persistent storage.
 */
export function loadPersistedQueue() {
  try {
    const raw = safeStorage.getItem(SHARE_QUEUE_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        // If app was killed while a job was 'processing', reset state to 'queued'
        queueState = parsed.map((job) => {
          if (job.state === 'processing') {
            return { ...job, state: 'queued', progress: 'Resuming after app restart…' }
          }
          return { ...job }
        })
        pruneCompletedJobs()
        queueLoaded = true
        return queueState
      }
    }
  } catch {
    // If parse fails, reset to empty
  }
  queueState = []
  queueLoaded = true
  return queueState
}

/**
 * Reload queue state from persistent storage when not actively processing locally,
 * keeping MainActivity synchronized with background ShareSaveService writes.
 */
export function reloadShareQueue() {
  if (isProcessing) {
    return [...queueState]
  }
  const loaded = loadPersistedQueue()
  queueLoaded = true
  notifySubscribers()
  return [...loaded]
}

/**
 * Persist queue to storage.
 */
export function persistQueue() {
  try {
    safeStorage.setItem(SHARE_QUEUE_STORAGE_KEY, JSON.stringify(queueState))
  } catch {
    // Non-blocking in restricted storage
  }
}

/**
 * Calculate exponential backoff with jitter.
 * Never retries in a tight loop.
 */
export function calculateBackoffMs(attempts) {
  const safeAttempts = Math.max(1, attempts)
  const exponential = Math.min(
    MAX_BACKOFF_MS,
    BASE_BACKOFF_MS * Math.pow(2, safeAttempts - 1)
  )
  // Jitter factor between 0.85 and 1.15 (+/- 15%)
  const jitter = 0.85 + Math.random() * 0.3
  return Math.round(Math.max(BASE_BACKOFF_MS, exponential * jitter))
}

/**
 * Get all current jobs (sorted newest first).
 */
export function getShareJobs() {
  if (!queueLoaded) {
    loadPersistedQueue()
  }
  return [...queueState].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
}

/**
 * Get job by ID.
 */
export function getShareJob(id) {
  if (!queueLoaded) {
    loadPersistedQueue()
  }
  return queueState.find((j) => j.id === id) || null
}

/**
 * Enqueue a shared item.
 * Deduplicates by hash: if the job already exists, returns existing job.
 */
export async function enqueueShare(sharedText, options = {}) {
  let resolvedText = sharedText
  let resolvedOptions = options && typeof options === 'object' ? options : {}

  if (sharedText && typeof sharedText === 'object') {
    const objText = typeof sharedText.text === 'string' ? sharedText.text.trim() : ''
    const objUrl = typeof sharedText.url === 'string' ? sharedText.url.trim() : ''
    const objTitle = typeof sharedText.title === 'string' ? sharedText.title.trim() : ''
    if (objUrl && objText && !objText.includes(objUrl)) {
      resolvedText = `${objText}\n${objUrl}`
    } else {
      resolvedText = objText || objUrl || objTitle
    }
    resolvedOptions = {
      ...sharedText,
      ...resolvedOptions,
      title: resolvedOptions.title !== undefined ? resolvedOptions.title : objTitle,
    }
  }

  const { autoProcess = true, title = '', route: routeOverride = '' } = resolvedOptions

  if (!resolvedText || typeof resolvedText !== 'string' || !resolvedText.trim()) {
    throw new Error('Shared content is empty.')
  }

  if (!queueLoaded) {
    loadPersistedQueue()
  }

  pruneCompletedJobs()

  const rawText = resolvedText.trim()
  const cleanTitle = typeof title === 'string' ? title.trim() : ''
  const id = buildJobId(rawText)
  const routed =
    routeOverride === 'note'
      ? {
          route: 'note',
          kind: 'note',
          targetUrl: null,
          canonicalUrl: `text:${id}`,
          rawText,
        }
      : routeJob(rawText)

  clearTombstone(id, routed.targetUrl || rawText)

  // 1. Deduplication check
  const existingIndex = queueState.findIndex((j) => j.id === id)
  if (existingIndex >= 0) {
    const existing = queueState[existingIndex]
    // If currently active, return existing without re-triggering
    if (existing.state === 'processing' || existing.state === 'queued') {
      return existing
    }
    if (existing.state === 'completed') {
      const completedAt = existing.completedAt ? new Date(existing.completedAt).getTime() : new Date(existing.updatedAt || 0).getTime()
      if (Date.now() - completedAt < COMPLETED_TTL_MS) {
        return existing
      }
    }
    // If previously failed or stale completed, reset to queued so it can retry/re-process
    const updated = {
      ...existing,
      state: 'queued',
      progress: 'Processing shared content…',
      percent: null,
      itemId: null,
      error: null,
      authError: false,
      authSource: null,
      nextRetryAt: 0,
      updatedAt: new Date().toISOString(),
    }
    queueState[existingIndex] = updated
    persistQueue()
    notifySubscribers()
    if (autoProcess) triggerQueueProcessing()
    return updated
  }

  // 2. Check for unsupported URL scheme
  if (routed.route === 'unsupported') {
    const unsupportedJob = {
      id,
      rawText,
      url: routed.targetUrl,
      canonicalUrl: routed.canonicalUrl,
      text: routed.rawText,
      route: 'unsupported',
      kind: 'unknown',
      state: 'failed',
      progress: routed.error || 'Unsupported content',
      percent: null,
      itemId: null,
      error: routed.error || 'Unsupported content',
      authError: false,
      attempts: 1,
      nextRetryAt: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      summary: null,
    }
    queueState.unshift(unsupportedJob)
    persistQueue()
    notifySubscribers()
    return unsupportedJob
  }

  // 3. Create fresh job
  const job = {
    id,
    rawText,
    title: cleanTitle || undefined,
    url: routed.targetUrl, // ORIGINAL URL!
    canonicalUrl: routed.canonicalUrl,
    text: routed.rawText,
    route: routed.route,
    kind: routed.kind,
    state: 'queued',
    progress: 'Queued for processing…',
    percent: null,
    itemId: null,
    error: null,
    authError: false,
    authSource: null,
    attempts: 0,
    nextRetryAt: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    summary: null,
  }

  queueState.unshift(job)
  persistQueue()
  notifySubscribers()

  // 4. Immediately kick off queue processing
  if (autoProcess) triggerQueueProcessing()
  return job
}

/**
 * Manual retry for a failed job.
 */
export async function retryShareJob(id) {
  if (!queueLoaded) loadPersistedQueue()
  const job = queueState.find((j) => j.id === id)
  if (!job) return null

  job.state = 'queued'
  job.authError = false
  job.authSource = null
  job.error = null
  job.percent = null
  job.nextRetryAt = 0
  job.progress = 'Retrying…'
  job.updatedAt = new Date().toISOString()

  persistQueue()
  notifySubscribers()
  triggerQueueProcessing()
  return job
}

/**
 * Remove a job from the queue.
 */
export function removeShareJob(id) {
  if (!queueLoaded) loadPersistedQueue()
  queueState = queueState.filter((j) => j.id !== id)
  persistQueue()
  notifySubscribers()
}

/**
 * Clear all completed jobs.
 */
export function clearCompletedShareJobs() {
  if (!queueLoaded) loadPersistedQueue()
  queueState = queueState.filter((j) => j.state !== 'completed')
  persistQueue()
  notifySubscribers()
}

/**
 * Clear entire queue (used in tests or reset).
 */
export function clearAllShareJobs() {
  queueState = []
  persistQueue()
  notifySubscribers()
}

export const clearQueue = clearAllShareJobs

/**
 * Subscribe to queue changes.
 * Returns unsubscribe function.
 */
export function subscribeShareQueue(listener) {
  subscribers.add(listener)
  if (!queueLoaded) loadPersistedQueue()
  listener([...queueState])
  return () => subscribers.delete(listener)
}

export const subscribeQueue = subscribeShareQueue

/**
 * Update job progress helper.
 */
export function updateJobProgress(id, progress, percent = null, extra = {}) {
  const job =
    typeof id === 'object' && id !== null
      ? id
      : queueState.find((j) => j.id === id) ||
        (activeProcessingJob?.id === id ? activeProcessingJob : null)
  if (!job) return
  job.progress = progress
  if (typeof percent === 'number' && !Number.isNaN(percent)) {
    job.percent = percent
  }
  if (extra && typeof extra === 'object') {
    if (extra.itemId !== undefined && extra.itemId !== null) {
      job.itemId = extra.itemId
    }
    if (extra.title !== undefined && extra.title !== null) {
      job.title = extra.title
    }
  }
  job.updatedAt = new Date().toISOString()
  persistQueue()
  notifySubscribers()
  emitJobProgress(job)
}

/**
 * Summarize an Instagram item using configured LLM bundle.
 */
export async function summarizeInstagramItem(item, bundle, updateProgress, httpClient = httpPost) {
  if (!bundle?.llm || !item) return item
  const activeLlm = resolveProviderConfig(bundle.llm)
  if (!activeLlm?.api_key) return item

  updateProgress?.('Writing summary and tags…')

  const musicInfo = item.music ? `Audio: ${item.music.songName || ''} by ${item.music.artistName || ''}` : ''
  const creatorInfo = item.owner || item.author ? `Creator: @${item.owner || item.author}` : ''
  const captionText = (item.caption || item.notes || '').trim()
  const transcriptText = (item.transcript || '').trim()
  const sourceLabel = item.source ? String(item.source).toUpperCase() : 'Social Post'

  const promptText = [
    `Platform: ${sourceLabel}`,
    `Title: ${item.title || `${sourceLabel} Post`}`,
    creatorInfo,
    musicInfo,
    `Post URL: ${item.url || ''}`,
    `Caption / Description:`,
    captionText || 'No caption provided.',
    transcriptText ? `Video Audio / Visual Transcript:\n${transcriptText}` : '',
  ].filter(Boolean).join('\n')

  const systemInstruction = `You are an expert AI content curator and knowledge analyst for Amethyst Library.
Analyze this saved post or video thoroughly from its title, creator, audio, transcript, and caption.
Extract accurate, structured knowledge into valid JSON.

CRITICAL LANGUAGE & GROUNDING RULES:
- ALWAYS write "title", "summary", "items", "key_points", and "tags" in ENGLISH, unless the source caption/transcript is clearly written in another language. NEVER output Chinese characters for English, music-only, or sparse posts.
- Ground every claim strictly in the provided title, caption, creator, music, or transcript.
- If the caption and transcript are minimal or missing, give a concise, honest description based only on the creator/URL/audio—NEVER invent fake plotlines, unrelated tutorials, or hallucinated facts!

CRITICAL INSTRUCTIONS FOR LISTS, PRINCIPLES, RULES, STEPS, OR LIBRARIES:
If this video describes rules, laws, principles, ways, steps, tools, libraries, tips, recipes, or mental models (e.g. "20 Ways to Make AI Animations Beautiful", "Laws of UX", "5 UI Libraries"):
1. Set "layout_type":
   - "principles" for design laws, UX laws, numbered ways/tips, cognitive biases, mental models, guidelines, dos/don'ts.
   - "steps" for tutorials, workflows, recipes, procedures.
   - "resources" for apps, websites, UI/animation libraries, tools, books, gear recommendations.
   - "takeaways" for general advice, observations, or reflections.
2. Exhaustively extract ALL enumerated items into the "items" array. DO NOT cap or truncate at 2, 3, or 5 items! If there are 20 ways or 10 laws or 5 animation libraries mentioned, extract ALL 20 ways, ALL 10 laws, or ALL 5 libraries!
3. For each item provide:
   - "label": The concise name of the law, rule, step, library, or tool (e.g. "Jakob's Law", "0.97 Press Scale", "Motion Primitives").
   - "detail": A clear, informative 1-2 sentence explanation of what it is, how it works, URL/domain if shown, and why it matters.
   - "badge": Optional category or tag (e.g. "Micro-interactions", "Library", "01").

CRITICAL INSTRUCTIONS FOR MEDIA, MOVIES, SHOWS, GAMES, BOOKS:
ONLY include an "entity" object when the post is specifically recommending or reviewing a discrete external work or product (a movie, TV show, anime, book, game, or physical product).
- NEVER set "entity" for general tip/list/principle guides like "20 Ways to Make AI Animations Beautiful" or "10 UX Laws".
- NEVER set "category": "movie" unless it is genuinely a film, TV show, series, or anime.
If applicable, "entity" has:
- "title": Exact title of the work (e.g. "Runner", "Reacher", "Batman Begins", "Hades II").
- "category": "movie" | "show" | "book" | "game" | "tool" | "product".
- "year": Release year if mentioned or known (e.g. "2026").
- "creator": Director / Studio / Author.
- "genre": Genre (e.g. "Action / Thriller").
- "synopsis": Concise 1-2 sentence synopsis of that movie/work.
If no specific work or entity is featured, omit "entity" or set null.

Return ONLY valid JSON matching this exact structure:
{
  "title": "Precise informative title (e.g. '7 Essential Laws of UX for Designers')",
  "layout_type": "principles" | "steps" | "resources" | "takeaways",
  "summary": "Comprehensive, multi-paragraph executive overview (2-4 rich, substantive paragraphs) capturing the background, full context, main ideas, examples, and significance of the post. Provide deep detail and clear explanations; never write a short 1-line summary or superficial blurb.",
  "items": [
    {
      "label": "Law / Step / Tool Name",
      "detail": "Actionable explanation or guideline",
      "badge": "Category or Number"
    }
  ],
  "key_points": [
    "High-impact takeaway or summary insight 1",
    "High-impact takeaway or summary insight 2",
    "High-impact takeaway or summary insight 3"
  ],
  "resources": [
    {
      "type": "repo | library | tool | link",
      "name": "Resource or Repo Name",
      "url": "https://...",
      "detail": "What it is"
    }
  ],
  "tags": ["#tag1", "#tag2", "#tag3"],
  "entity": {
    "title": "Movie or Show or Book or Game Title",
    "category": "movie",
    "year": "2026",
    "genre": "Action / Thriller",
    "synopsis": "Overview of the movie"
  }
}`

  try {
    const rawOutput = await summarizeWithLlm({
      llmConfig: bundle.llm,
      prompt: systemInstruction,
      text: promptText,
      title: item.title,
      url: item.url,
      http: httpClient,
    })

    if (rawOutput && rawOutput.trim()) {
      let parsed = null
      const clean = rawOutput.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim()
      const jsonMatch = clean.match(/\{[\s\S]*\}/)
      if (jsonMatch) {
        try {
          parsed = JSON.parse(jsonMatch[0])
        } catch {}
      }

      // Safe clean summary: NEVER allow raw JSON braces or code syntax to leak into visible text
      let summary = parsed?.summary || parsed?.tldr || ''
      if (!summary && clean) {
        const sumMatch = clean.match(/"summary"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/i)
        if (sumMatch && sumMatch[1]) {
          summary = sumMatch[1].replace(/\\"/g, '"').replace(/\\n/g, ' ')
        } else {
          summary = clean
            .replace(/^\s*\{[\s\S]*?"(?:summary|description|tldr)"\s*:\s*"([^"]+)"[\s\S]*$/i, '$1')
            .replace(/[{}"\\]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
        }
      }

      const sourceHasCjk = CJK_CHAR_RE.test(`${captionText} ${transcriptText} ${item.title || ''}`)

      // Reject unexpected Chinese hallucination when source text contains no CJK
      if (!sourceHasCjk && hasSignificantCjk(summary)) {
        summary = captionText || item.summary || `Saved ${sourceLabel} post${item.author ? ` by @${item.author}` : ''}.`
      }

      const structuredItems = Array.isArray(parsed?.items)
        ? parsed.items.filter((it) => it && (it.label || it.name || it.detail || it.description))
        : []
      const keyPoints = Array.isArray(parsed?.key_points)
        ? parsed.key_points.filter(Boolean)
        : (Array.isArray(parsed?.takeaways) ? parsed.takeaways.filter(Boolean) : [])
      const layoutType = parsed?.layout_type || (structuredItems.length > 0 ? 'principles' : 'takeaways')
      const candidateTitle = parsed?.title && typeof parsed.title === 'string' ? parsed.title.trim() : ''
      const titleIsClean = candidateTitle && candidateTitle.length > 5 && (!hasSignificantCjk(candidateTitle) || sourceHasCjk)
      const titleEdited = Boolean(item.extra_data?.title_edited)
      const refinedTitle = !titleEdited && titleIsClean && (isGenericItemTitle(item.title, item.url) || !item.title?.includes(candidateTitle))
        ? candidateTitle
        : item.title

      const extraTags = Array.isArray(parsed?.tags)
        ? parsed.tags.map((t) => (t.startsWith('#') ? t.toLowerCase() : `#${t.toLowerCase()}`))
        : []

      const combinedTags = Array.from(new Set([...(item.tags || ['#instagram', '#reel']), ...extraTags]))

      const resolvedKeyPoints = (keyPoints && keyPoints.length > 0)
        ? keyPoints
        : (item.key_points?.length ? item.key_points : (item.extra_data?.key_points?.length ? item.extra_data.key_points : item.takeaways || []))
      const resolvedItems = (structuredItems && structuredItems.length > 0)
        ? structuredItems
        : (item.items?.length ? item.items : (item.extra_data?.items?.length ? item.extra_data.items : []))

      const detectedEntity = (parsed?.entity && parsed.entity.title) ? {
        title: parsed.entity.title,
        category: parsed.entity.category || 'tool',
        type: parsed.entity.category || 'tool',
        year: parsed.entity.year || '',
        creator: parsed.entity.creator || '',
        genre: parsed.entity.genre || '',
        synopsis: parsed.entity.synopsis || summary,
      } : null

      const updatedCategory = detectedEntity?.category || item.category || 'video'
      const updatedResources = Array.isArray(item.resources) ? [...item.resources] : []
      const seenResourceKeys = new Set(
        updatedResources
          .map((r) => String(r?.url || r?.name || '').trim().toLowerCase().replace(/\/+$/, ''))
          .filter(Boolean)
      )
      if (Array.isArray(parsed?.resources)) {
        for (const r of parsed.resources) {
          if (!r || typeof r !== 'object') continue
          const rName = String(r.name || r.title || '').trim()
          const rUrl = String(r.url || '').trim()
          const key = (rUrl || rName).toLowerCase().replace(/\/+$/, '')
          if (!key || seenResourceKeys.has(key)) continue
          seenResourceKeys.add(key)
          updatedResources.push({
            type: r.type || 'link',
            name: rName || rUrl,
            url: rUrl || undefined,
            detail: String(r.detail || r.description || '').trim(),
          })
        }
      }
      const itemBlobText = [
        captionText,
        transcriptText,
        summary,
        ...structuredItems.map((it) => `${it.label || it.name || ''} ${it.detail || it.description || ''}`),
      ].filter(Boolean).join('\n')
      for (const foundUrl of extractUrlsFromText(itemBlobText)) {
        const key = foundUrl.toLowerCase().replace(/\/+$/, '')
        if (seenResourceKeys.has(key)) continue
        seenResourceKeys.add(key)
        updatedResources.push({
          type: /github\.com/i.test(foundUrl) ? 'repo' : 'link',
          name: cleanDisplayUrl(foundUrl),
          url: foundUrl,
          detail: 'Link from post',
        })
      }
      if (
        detectedEntity &&
        ['movie', 'show', 'book', 'game', 'product', 'place'].includes(detectedEntity.category) &&
        !updatedResources.some((r) => r.name?.toLowerCase() === detectedEntity.title.toLowerCase())
      ) {
        updatedResources.push({
          type: detectedEntity.category,
          name: detectedEntity.title,
          detail: detectedEntity.synopsis || `${detectedEntity.genre || ''} ${detectedEntity.category}`.trim(),
        })
      }

      return {
        ...item,
        title: refinedTitle,
        category: updatedCategory,
        entity: detectedEntity || item.entity || null,
        resources: updatedResources,
        summary: summary || item.summary || '',
        layout_type: layoutType,
        items: resolvedItems,
        key_points: resolvedKeyPoints,
        takeaways: resolvedKeyPoints, // alias for backwards compatibility
        tags: combinedTags,
        notes: item.notes || '',
        extra_data: {
          ...(item.extra_data || {}),
          entity: detectedEntity || item.extra_data?.entity || null,
          key_points: resolvedKeyPoints,
          takeaways: resolvedKeyPoints,
          items: resolvedItems,
          layout_type: layoutType,
        },
        is_enriching: false,
      }
    }
  } catch (err) {
    console.warn('[shareQueue] Instagram summarization notice:', err.message || err)
  }

  return {
    ...item,
    is_enriching: false,
  }
}

/**
 * Process a single share job.
 */
export async function processJob(job, optionsOrListener = {}) {
  const opts =
    typeof optionsOrListener === 'function'
      ? { onProgress: optionsOrListener }
      : optionsOrListener || {}
  const {
    bundleResolver = getBundle,
    httpClientGet = httpGet,
    httpClientPost = httpPost,
    maxArticleChars = DEFAULT_MAX_ARTICLE_CHARS,
    backendSync = typeof document !== 'undefined',
    onProgress = null,
  } = opts

  const prevJob = activeProcessingJob
  activeProcessingJob = job
  const ownListener =
    typeof onProgress === 'function' && !activeProgressListeners.has(onProgress)
      ? onProgress
      : null
  if (ownListener) {
    activeProgressListeners.add(ownListener)
  }

  job.state = 'processing'
  job.attempts += 1
  job.updatedAt = new Date().toISOString()

  try {
    if (isTombstoned(job.id, job.url)) {
      job.state = 'completed'
      job.percent = 100
      job.progress = 'Cancelled'
      persistQueue()
      notifySubscribers()
      emitJobProgress(job)
      return true
    }

    updateJobProgress(job.id, 'Starting share job…')

    // 1. Check pairing bundle
    const bundle = await bundleResolver()
    if (!bundle || !bundle.device_id) {
      // Unpaired phone: queue locally without failing or setting authError
      job.state = 'queued'
      job.progress = 'Queued offline on device (standalone)'
      job.authError = false
      persistQueue()
      notifySubscribers()
      emitJobProgress(job)
      return false
    }

    if (job.route === 'note') {
      updateJobProgress(job.id, 'Saving note…', 20)
      const canonical = job.canonicalUrl || `text:${job.id}`
      const savedId = computeItemHash(canonical)
      const noteText = (job.rawText || job.text || '').trim()
      const firstLine = noteText.split('\n')[0]?.trim() || ''
      const noteTitle =
        job.title ||
        (firstLine.length > 70 ? `${firstLine.slice(0, 70)}…` : firstLine) ||
        'Shared Note'

      if (!job.title && noteTitle) {
        job.title = noteTitle
      }

      const savedNote = {
        id: savedId,
        url: '',
        canonicalUrl: canonical,
        title: noteTitle,
        summary: '',
        notes: noteText,
        caption: '',
        kind: 'note',
        source: 'note',
        domain: 'note',
        status: 'ready',
        local_only: true,
        savedAt: new Date().toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        tags: ['#note'],
      }
      try {
        const currentItems = loadSavedItems()
        persistSavedItems([savedNote, ...currentItems.filter((i) => i.id !== savedId)])
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent('amethyst:library:item-updated', { detail: savedNote }))
        }
      } catch {}

      if (backendSync) try {
        const { api } = await import('../api.js')
        if (api && typeof api.createLibraryItem === 'function') {
          const res = await withPcSyncTimeout(
            api.createLibraryItem({
              title: savedNote.title,
              notes: savedNote.notes,
              kind: 'note',
              force: true,
            })
          )
          if (res?.id) {
            job.backendId = res.id
          }
        }
      } catch {}

      markJobCompleted(job, 'Saved to Library', savedId)
      return true
    } else if (job.route === 'summary') {
      // 2. Summary route (articles or plain text)
      let contentToSummarize = job.rawText
      let pageTitle = ''
      let wasTruncated = false

      if (job.url) {
        updateJobProgress(job.id, 'Fetching article text…', 15)
        try {
          // Fetch with ORIGINAL URL (Item 6)
          const pageRes = await httpClientGet({ url: job.url })

          // IMPORTANT (Item 2): Article fetch 401/403/404/5xx must NOT set authError
          if (pageRes && pageRes.status >= 200 && pageRes.status < 300 && pageRes.data) {
            // Strip HTML and cap article text (Item 3)
            const parsed = extractPageText(pageRes.data, { maxChars: maxArticleChars })
            if (parsed.text && parsed.text.length > 50) {
              contentToSummarize = parsed.text
              pageTitle = parsed.title || ''
              wasTruncated = parsed.wasTruncated
            }
          } else {
            // Paywall, login wall, 404, or 5xx: fall back to raw URL without setting authError
            updateJobProgress(
              job.id,
              `Page returned HTTP ${pageRes?.status || 'error'}; summarizing link…`
            )
          }
        } catch {
          // Network timeout or unreachable: fall back to raw URL
          updateJobProgress(job.id, 'Page fetch unreachable; summarizing link…')
        }
      } else {
        updateJobProgress(job.id, 'Preparing note…', 15)
      }

      const canonical = job.canonicalUrl || (job.url ? normalizeUrl(job.url) : `text:${job.id}`)
      const savedId = computeItemHash(canonical)
      const resolvedTitle = pageTitle || job.title || (job.url ? cleanDisplayUrl(job.url) : 'Shared Note')
      if (!job.title && resolvedTitle) {
        job.title = resolvedTitle
      }

      const activeLlm = resolveProviderConfig(bundle.llm)
      const modelName = activeLlm?.model || bundle.llm?.model || 'LLM'
      updateJobProgress(job.id, `Generating summary with ${modelName}…`, 40)

      let summaryText = ''
      let driveRes = null
      try {
        summaryText = await summarizeWithLlm({
          llmConfig: bundle.llm,
          prompt: bundle.prompts?.summary,
          text: contentToSummarize,
          title: pageTitle,
          url: job.url || '',
          http: httpClientPost,
        })

        if (!summaryText || !summaryText.trim()) {
          throw new Error('LLM returned an empty summary.')
        }

        updateJobProgress(job.id, 'Saving summary to Google Drive…', 70)
        const markdown = formatSummaryMarkdown({
          title: pageTitle,
          url: job.url || '',
          summaryText,
          processedAt: new Date().toUTCString(),
          wasTruncated,
          maxChars: maxArticleChars,
        })

        driveRes = await writeSummaryToDrive({
          composioConfig: bundle.composio,
          driveConfig: bundle.drive,
          jobId: job.id,
          content: markdown,
          http: httpClientPost,
        })
      } catch (summaryErr) {
        job.itemId = savedId
        upsertLocalLibraryItem(
          buildSummaryLocalItem(job, {
            canonical,
            savedId,
            title: resolvedTitle,
            summaryText: '',
            contentToSummarize,
            pageTitle,
          }),
          job.url
        )
        throw summaryErr
      }

      job.summary = summaryText
      upsertLocalLibraryItem(
        buildSummaryLocalItem(job, {
          canonical,
          savedId,
          title: resolvedTitle,
          summaryText,
          contentToSummarize,
          pageTitle,
        }),
        job.url
      )
      updateJobProgress(job.id, 'Finalizing saved item…', 90, { itemId: savedId })
      markJobCompleted(
        job,
        driveRes.alreadyExists
          ? `Found existing summaries/${job.id}.md (skipped)`
          : `Saved to summaries/${job.id}.md`,
        savedId
      )
      return true
    } else if (job.route === 'instagram' || (job.url && isInstagramUrl(job.url))) {
      // 3. Instagram Reel Mobile Extraction & Google Drive Sync
      updateJobProgress(job.id, 'Reading Instagram Reel…', 15)

      let item = null
      const shortcode = extractInstagramShortcode(job.url)
      const canonical = job.canonicalUrl || normalizeUrl(job.url)

      try {
        const tier1 = await extractInstagramTier1(job.url)
        if (tier1 && tier1.status !== 'unavailable' && tier1.status !== 'error') {
          let webpData = null
          const rawThumb =
            tier1.thumbnailUrl || tier1.displayUrl || tier1.carouselMedia?.[0]?.displayUrl || null
          if (rawThumb) {
            try {
              webpData = await generate240pxWebp(rawThumb)
            } catch {}
          }

          const rawTitle = tier1.caption ? tier1.caption.trim().split('\n')[0] : ''
          const displayTitle = rawTitle
            ? (rawTitle.length > 70 ? rawTitle.slice(0, 70) + '…' : rawTitle)
            : (shortcode ? `Instagram Reel (${shortcode})` : 'Instagram Reel')

          item = {
            id: job.id,
            url: job.url,
            canonicalUrl: canonical,
            savedAt: new Date().toISOString(),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            status: 'ready',
            local_only: true,
            is_optimistic: false,
            progress: 'unstarted',
            route: 'instagram',
            source: 'instagram',
            domain: 'instagram.com',
            kind: 'video',
            mediaType: tier1.mediaType || 'video',
            media_type: tier1.mediaType || 'video',
            embedUrl: tier1.embedUrl || (shortcode ? `https://www.instagram.com/reel/${shortcode}/embed/` : job.url),
            caption: tier1.caption || '',
            notes: job.notes || '',
            summary: '',
            author: (typeof tier1.owner === 'object' ? tier1.owner?.username : tier1.owner) || '',
            author_image: tier1.authorAvatar || tier1.owner?.profilePic || tier1.owner?.profile_pic_url || null,
            author_avatar: tier1.authorAvatar || tier1.owner?.profilePic || tier1.owner?.profile_pic_url || null,
            owner_profile_pic_url: tier1.authorAvatar || tier1.owner?.profilePic || tier1.owner?.profile_pic_url || null,
            extra_data: {
              author_image: tier1.authorAvatar || tier1.owner?.profilePic || tier1.owner?.profile_pic_url || null,
              author_avatar: tier1.authorAvatar || tier1.owner?.profilePic || tier1.owner?.profile_pic_url || null,
            },
            title: displayTitle,
            owner: tier1.owner || null,
            music: tier1.music || null,
            video_url: tier1.videoUrl || null,
            videoUrl: tier1.videoUrl || null,
            carouselMedia: tier1.carouselMedia || null,
            thumbnail_url: webpData || rawThumb || tier1.thumbnailUrl,
            thumbnailUrl: webpData || rawThumb || tier1.thumbnailUrl,
            tags: ['#instagram', '#reel'],
            resources: extractUrlsFromText(tier1.caption || '').map((u) => ({
              type: /github\.com/i.test(u) ? 'repo' : 'link',
              name: cleanDisplayUrl(u),
              url: u,
              detail: 'Link from post',
            })),
            drive_file_id: null,
          }
        }
      } catch (err) {
        console.warn('[shareQueue] Tier 1 fetch notice:', err)
      }

      // Graceful Embed Fallback if blocked/restricted
      if (!item) {
        item = {
          id: job.id,
          url: job.url,
          canonicalUrl: canonical,
          savedAt: new Date().toISOString(),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          status: 'ready',
          local_only: true,
          is_optimistic: false,
          progress: 'unstarted',
          route: 'instagram',
          source: 'instagram',
          domain: 'instagram.com',
          kind: 'video',
          mediaType: 'video',
          media_type: 'video',
          embedUrl: shortcode ? `https://www.instagram.com/reel/${shortcode}/embed/` : job.url,
          caption: shortcode ? `Instagram Reel (${shortcode})` : 'Instagram Reel',
          notes: '',
          summary: '',
          author: '',
          title: shortcode ? `Instagram Reel (${shortcode})` : 'Instagram Reel',
          owner: null,
          music: null,
          thumbnail_url: null,
          thumbnailUrl: null,
          tags: ['#instagram', '#reel'],
          resources: [],
          drive_file_id: null,
        }
      }

      // In-flight cancellation/deletion guard
      if (isTombstoned(job.id, job.url) || (item && isTombstoned(item.id, item.url))) {
        job.state = 'completed'
        job.percent = 100
        job.progress = 'Cancelled'
        persistQueue()
        notifySubscribers()
        emitJobProgress(job)
        return true
      }

      // 1. Save locally first (guaranteed zero loss) with initial is_enriching flag
      const hasLlm = Boolean(bundle?.llm && resolveProviderConfig(bundle.llm)?.api_key)
      item.is_enriching = hasLlm
      if (!job.title && item.title) {
        job.title = item.title
      }
      const currentItems = loadSavedItems()
      persistSavedItems([item, ...currentItems.filter((i) => i.id !== item.id && i.url !== item.url)])
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('amethyst:library:item-updated', { detail: item }))
      }
      updateJobProgress(job.id, 'Saved locally…', 40, { itemId: item.id })

      // 2. Multimodal video / carousel inspection when Gemini key is available and caption is sparse
      const geminiKey = findGeminiKeyFromBundle(bundle)
      const captionTrimmed = (item.caption || '').trim()
      const captionLooksEmpty = !captionTrimmed || isGenericItemTitle(captionTrimmed) || captionTrimmed.length < 40
      if (geminiKey && captionLooksEmpty) {
        try {
          if (item.carouselMedia && item.carouselMedia.length > 1) {
            updateJobProgress(job.id, 'Reading carousel slides…')
            const slideInputs = []
            for (const slide of item.carouselMedia.slice(0, 6)) {
              const sUrl = slide.displayUrl || slide.thumbnailUrl
              if (!sUrl || typeof fetch !== 'function') continue
              const sRes = await fetch(sUrl)
              if (!sRes.ok) continue
              const buf = await sRes.arrayBuffer()
              if (buf.byteLength > 0 && buf.byteLength <= 4 * 1024 * 1024) {
                slideInputs.push({
                  inlineData: arrayBufferToBase64(buf),
                  mimeType: sRes.headers.get('content-type') || 'image/jpeg',
                })
              }
            }
            if (slideInputs.length > 0) {
              const carouselAnalysis = await analyzeCarousel({
                slideImages: slideInputs,
                caption: captionTrimmed,
                apiKey: geminiKey,
              })
              if (carouselAnalysis?.title && !item.extra_data?.title_edited && isGenericItemTitle(item.title, item.url)) {
                item.title = carouselAnalysis.title
              }
              if (carouselAnalysis?.summary) {
                item.summary = carouselAnalysis.summary
              }
              if (Array.isArray(carouselAnalysis?.slides)) {
                item.transcript = carouselAnalysis.slides
                  .map((s) => `Slide ${s.slideIndex}: ${s.ocrText || s.description || ''}`)
                  .join('\n')
              }
              if (Array.isArray(carouselAnalysis?.tags) && carouselAnalysis.tags.length > 0) {
                item.tags = Array.from(new Set([...(item.tags || []), ...carouselAnalysis.tags.map((t) => (t.startsWith('#') ? t.toLowerCase() : `#${t.toLowerCase()}`))]))
              }
            }
          } else if (item.video_url && typeof fetch === 'function') {
            updateJobProgress(job.id, 'Analyzing video context…')
            const vRes = await fetch(item.video_url)
            if (vRes.ok) {
              const buf = await vRes.arrayBuffer()
              if (buf.byteLength > 0 && buf.byteLength <= 12 * 1024 * 1024) {
                const videoAnalysis = await analyzeVideoReel({
                  inlineData: arrayBufferToBase64(buf),
                  mimeType: 'video/mp4',
                  caption: captionTrimmed,
                  music: item.music || null,
                  apiKey: geminiKey,
                })
                if (videoAnalysis?.title && !item.extra_data?.title_edited && isGenericItemTitle(item.title, item.url)) {
                  item.title = videoAnalysis.title
                }
                if (videoAnalysis?.transcript) {
                  item.transcript = videoAnalysis.transcript
                }
                if (videoAnalysis?.summary) {
                  item.summary = videoAnalysis.summary
                }
              }
            }
          }
        } catch (visionErr) {
          console.warn('[shareQueue] Multimodal reel inspection skipped:', visionErr?.message || visionErr)
        }
      }

      // 3. Generate AI summary on device if LLM configured
      if (hasLlm) {
        const enriched = await summarizeInstagramItem(
          item,
          bundle,
          (msg) => updateJobProgress(job.id, msg, 70, { itemId: item.id }),
          httpClientPost
        )

        // Abort if item deleted/tombstoned while LLM was running
        if (isTombstoned(job.id, job.url) || isTombstoned(item.id, item.url)) {
          job.state = 'completed'
          job.percent = 100
          job.progress = 'Cancelled'
          persistQueue()
          notifySubscribers()
          emitJobProgress(job)
          return true
        }

        item = { ...item, ...enriched, is_enriching: false }
        if ((!job.title || isGenericItemTitle(job.title, job.url)) && item.title) {
          job.title = item.title
        }
        const cur = loadSavedItems()
        persistSavedItems(cur.map((i) => (i.id === item.id || i.url === item.url ? item : i)))
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent('amethyst:library:item-updated', { detail: item }))
        }
      }

      // 3. Sync to Google Drive
      updateJobProgress(job.id, 'Saving to Google Drive…', 90, { itemId: item.id })
      const composioKey =
        (await getSecureKey('COMPOSIO_API_KEY')) || bundle?.composio?.api_key
      const folderConfig = getTargetDriveFolder(bundle)
      if (composioKey) {
        try {
          const driveResult = await syncItemsBatchToDrive({
            items: [item],
            folderId: folderConfig.folderId,
            folderName: folderConfig.fallbackFolderName,
            apiKey: composioKey,
          })
          const itemRes = driveResult?.results?.find(
            (r) => r.id === item.id || r.hash === computeItemHash(item.canonicalUrl || item.url)
          )
          if (itemRes?.fileId) {
            item.drive_file_id = itemRes.fileId
            item.drive_web_url = itemRes.webUrl || `https://drive.google.com/file/d/${itemRes.fileId}/view`
            item.drive_sync_status = 'synced'

            if (isTombstoned(item.id, item.canonicalUrl || item.url)) {
              await deleteItemFromDrive({ item, apiKey: composioKey, folderId: folderConfig.folderId, bundle })
            } else {
              const curSaved = loadSavedItems()
              persistSavedItems(
                curSaved.map((i) =>
                  (i.id === item.id || i.url === item.url)
                    ? {
                        ...i,
                        drive_file_id: item.drive_file_id,
                        drive_web_url: item.drive_web_url,
                        drive_sync_status: 'synced',
                      }
                    : i
                )
              )
              if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
                window.dispatchEvent(
                  new CustomEvent('amethyst:library:item-updated', { detail: item })
                )
              }
            }
          }
        } catch (driveErr) {
          console.warn('[shareQueue] Google Drive sync deferred:', driveErr)
        }
      }

      // 3. Best-effort PC backend sync (non-blocking if offline)
      if (backendSync) try {
        const { api } = await import('../api.js')
        if (api && typeof api.createLibraryItem === 'function') {
          const userNotes = item.notes && String(item.notes).trim() ? String(item.notes).trim() : undefined
          const res = await withPcSyncTimeout(
            api.createLibraryItem({
              url: item.url,
              title: item.title || undefined,
              ...(userNotes ? { notes: userNotes } : {}),
              caption: item.caption || undefined,
              force: true,
            })
          )
          if (res?.id) {
            item.backend_id = res.id
            job.backendId = res.id
            try {
              const curSaved = loadSavedItems()
              persistSavedItems(
                curSaved.map((i) =>
                  (i.id === item.id || i.url === item.url)
                    ? { ...i, backend_id: res.id }
                    : i
                )
              )
            } catch {}
          }
        }
      } catch {
        console.info('[shareQueue] PC offline; reel saved locally and to Google Drive.')
      }

      markJobCompleted(job, 'Saved to Library', item.id)
      return true
    } else if (job.route === 'inbox') {
      // 4. Universal social & media route (X/Twitter, Reddit, YouTube, TikTok, Threads, Pinterest, MP4)
      const itemUrl = job.url || extractUrl(job.rawText) || ''
      const canonical = job.canonicalUrl || (itemUrl ? normalizeUrl(itemUrl) : `inbox:${job.id}`)
      const hash = computeItemHash(canonical || itemUrl || String(job.id))

      updateJobProgress(job.id, 'Extracting post details…', 15)
      let meta = null
      try {
        meta = await extractPlatformPost(itemUrl, {
          http: httpClientGet,
          rawText: job.rawText,
          fallbackTitle: job.title,
        })
      } catch (extErr) {
        console.warn('[shareQueue] Social extractor notice:', extErr?.message || extErr)
      }

      let webpData = null
      const rawThumb = meta?.thumbnailUrl || null
      if (rawThumb) {
        try {
          webpData = await generate240pxWebp(rawThumb)
        } catch {}
      }

      const sourcePlatform = meta?.platform || meta?.source || 'web'
      const domain = meta?.site || meta?.domain || (() => { try { return new URL(itemUrl).hostname.replace(/^www\./, '') } catch { return 'web' } })()
      const avatarPic = meta?.avatarUrl || meta?.authorAvatar || null
      const displayTitle = (meta?.title && !isGenericItemTitle(meta.title, itemUrl))
        ? meta.title
        : ((job.title && !isGenericItemTitle(job.title, itemUrl))
          ? job.title
          : (meta?.title || job.title || cleanDisplayUrl(itemUrl || job.rawText)))
      const baseTags = Array.isArray(meta?.tags) && meta.tags.length > 0 ? meta.tags : [`#${sourcePlatform}`]

      let item = {
        id: hash,
        url: itemUrl,
        canonicalUrl: canonical,
        savedAt: new Date().toISOString(),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        status: 'ready',
        local_only: true,
        is_optimistic: false,
        progress: 'unstarted',
        route: sourcePlatform,
        source: sourcePlatform,
        domain,
        kind: meta?.kind || job.kind || 'post',
        mediaType: meta?.mediaType || (meta?.videoUrl ? 'video' : 'post'),
        media_type: meta?.mediaType || (meta?.videoUrl ? 'video' : 'post'),
        title: displayTitle,
        caption: meta?.caption || meta?.text || '',
        notes: job.notes || '',
        summary: meta?.text && meta.text.length > 40 ? meta.text : '',
        author: meta?.author || '',
        author_avatar: avatarPic,
        author_image: avatarPic,
        embed_url: meta?.embedUrl || null,
        embedUrl: meta?.embedUrl || null,
        video_url: meta?.videoUrl || null,
        videoUrl: meta?.videoUrl || null,
        thumbnail_url: webpData || rawThumb || null,
        thumbnailUrl: webpData || rawThumb || null,
        threads_slides: Array.isArray(meta?.slideUrls) ? meta.slideUrls : [],
        resources: Array.isArray(meta?.resources) ? meta.resources : [],
        extra_data: {
          subreddit: meta?.subreddit || null,
          platform: sourcePlatform,
          author_avatar: avatarPic,
          author_image: avatarPic,
          threads_slides: Array.isArray(meta?.slideUrls) ? meta.slideUrls : [],
        },
        tags: baseTags,
        drive_file_id: null,
      }

      if (isTombstoned(job.id, itemUrl) || isTombstoned(item.id, item.url)) {
        job.state = 'completed'
        job.percent = 100
        job.progress = 'Cancelled'
        persistQueue()
        notifySubscribers()
        emitJobProgress(job)
        return true
      }

      const hasLlm = Boolean(bundle?.llm && resolveProviderConfig(bundle.llm)?.api_key)
      item.is_enriching = hasLlm
      if (!job.title && item.title) {
        job.title = item.title
      }
      const currentItems = loadSavedItems()
      persistSavedItems([item, ...currentItems.filter((i) => i.id !== hash && (!itemUrl || i.url !== itemUrl))])
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('amethyst:library:item-updated', { detail: item }))
      }
      updateJobProgress(job.id, 'Saved locally…', 40, { itemId: item.id })

      // Multimodal or text AI summary if LLM configured on phone
      if (hasLlm) {
        const geminiKey = findGeminiKeyFromBundle(bundle)
        const textTrimmed = (item.caption || item.notes || '').trim()
        if (geminiKey && item.video_url && textTrimmed.length < 40 && typeof fetch === 'function') {
          try {
            updateJobProgress(job.id, 'Analyzing video context…')
            const vRes = await fetch(item.video_url)
            if (vRes.ok) {
              const buf = await vRes.arrayBuffer()
              if (buf.byteLength > 0 && buf.byteLength <= 12 * 1024 * 1024) {
                const videoAnalysis = await analyzeVideoReel({
                  inlineData: arrayBufferToBase64(buf),
                  mimeType: 'video/mp4',
                  caption: textTrimmed,
                  apiKey: geminiKey,
                })
                if (videoAnalysis?.title && !item.extra_data?.title_edited && isGenericItemTitle(item.title, item.url)) {
                  item.title = videoAnalysis.title
                }
                if (videoAnalysis?.transcript) item.transcript = videoAnalysis.transcript
                if (videoAnalysis?.summary) item.summary = videoAnalysis.summary
              }
            }
          } catch {}
        }

        const enriched = await summarizeInstagramItem(
          item,
          bundle,
          (msg) => updateJobProgress(job.id, msg, 70, { itemId: item.id }),
          httpClientPost
        )

        if (isTombstoned(job.id, itemUrl) || isTombstoned(item.id, item.url)) {
          job.state = 'completed'
          job.percent = 100
          job.progress = 'Cancelled'
          persistQueue()
          notifySubscribers()
          emitJobProgress(job)
          return true
        }

        item = { ...item, ...enriched, is_enriching: false }
        if ((!job.title || isGenericItemTitle(job.title, item.url)) && item.title) {
          job.title = item.title
        }
        const cur = loadSavedItems()
        persistSavedItems(cur.map((i) => (i.id === item.id || (item.url && i.url === item.url) ? item : i)))
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
          window.dispatchEvent(new CustomEvent('amethyst:library:item-updated', { detail: item }))
        }
      }

      // Sync saved item to Google Drive if Composio is connected
      updateJobProgress(job.id, 'Syncing to Library…', 90, { itemId: item.id })
      const composioKey =
        (await getSecureKey('COMPOSIO_API_KEY')) || bundle?.composio?.api_key
      const folderConfig = getTargetDriveFolder(bundle)
      if (composioKey) {
        try {
          const driveResult = await syncItemsBatchToDrive({
            items: [item],
            folderId: folderConfig.folderId,
            folderName: folderConfig.fallbackFolderName,
            apiKey: composioKey,
          })
          const itemRes = driveResult?.results?.find(
            (r) => r.id === item.id || r.hash === hash
          )
          if (itemRes?.fileId) {
            item.drive_file_id = itemRes.fileId
            item.drive_web_url = itemRes.webUrl || `https://drive.google.com/file/d/${itemRes.fileId}/view`
            item.drive_sync_status = 'synced'
            const curSaved = loadSavedItems()
            persistSavedItems(
              curSaved.map((i) =>
                (i.id === item.id || (item.url && i.url === item.url))
                  ? { ...i, drive_file_id: item.drive_file_id, drive_web_url: item.drive_web_url, drive_sync_status: 'synced' }
                  : i
              )
            )
          }
        } catch (driveErr) {
          console.warn('[shareQueue] Google Drive sync deferred:', driveErr)
        }
      }

      // Best-effort PC backend sync (non-blocking if offline)
      let syncedToBackend = false
      if (backendSync) try {
        const { api } = await import('../api.js')
        if (api && typeof api.createLibraryItem === 'function') {
          const userNotes = item.notes && String(item.notes).trim() ? String(item.notes).trim() : undefined
          const res = await withPcSyncTimeout(
            api.createLibraryItem({
              url: itemUrl,
              title: item.title || undefined,
              ...(userNotes ? { notes: userNotes } : {}),
              caption: item.caption || undefined,
              force: true,
            })
          )
          if (res && res.id) {
            job.backendId = res.id
            syncedToBackend = true
            const curSaved = loadSavedItems()
            persistSavedItems(
              curSaved.map((i) => (i.id === item.id || (item.url && i.url === item.url)) ? { ...i, backend_id: res.id } : i)
            )
          }
        }
      } catch {
        // PC backend offline; item is already extracted & saved locally
      }

      // Optionally drop an inbox job to Drive for deeper PC desktop processing (if Drive configured & PC offline)
      if (!syncedToBackend && (bundle?.composio || bundle?.drive?.folder_id)) {
        try {
          updateJobProgress(job.id, 'Syncing to PC inbox…')
          const inboxJob = formatInboxJob({
            id: job.id,
            kind: item.kind || job.kind || 'video',
            url: itemUrl,
            text: job.rawText,
            createdAt: job.createdAt,
          })
          await writeInboxJobToDrive({
            composioConfig: bundle.composio,
            driveConfig: bundle.drive,
            inboxJob,
            http: httpClientPost,
          })
        } catch {
          // Non-blocking: local item is already saved and usable on phone
        }
      }

      markJobCompleted(job, 'Saved to Library', item.id)
      return true
    } else {
      throw new Error(job.error || 'Unsupported job route')
    }
  } catch (err) {
    const isRate = Boolean(err.isRateLimit)
    const isAuth = Boolean(err.authError)

    job.state = 'failed'
    job.authError = isAuth
    job.authSource = err.source || null

    if (isAuth) {
      // Classify error text by source (Item 2)
      if (err.source === 'composio') {
        job.error = 'Reconnect Google Drive on the PC'
      } else {
        job.error = 'Re-scan QR on your PC'
      }
      job.progress = job.error
      job.nextRetryAt = 0 // Never auto-retry auth errors in a loop
    } else if (isRate) {
      // 429 Rate Limit honoring Retry-After (Item 2)
      const delayMs = err.retryAfterMs || 60000
      job.nextRetryAt = Date.now() + delayMs
      job.error = err.message
      const seconds = Math.round(delayMs / 1000)
      job.progress = `Rate limited (429). Retrying in ${seconds}s…`
    } else {
      // Transient error: exponential backoff up to 4 attempts, then stop until manual retry
      job.error = sanitizeErrorMessage(err.message || 'Operation failed')
      if ((job.attempts || 0) >= 4) {
        job.nextRetryAt = 0
        job.progress = `Failed: ${job.error}`
      } else {
        const backoffMs = calculateBackoffMs(job.attempts)
        job.nextRetryAt = Date.now() + backoffMs
        const seconds = Math.round(backoffMs / 1000)
        job.progress = `Failed: ${job.error}. Retrying in ${seconds}s…`
      }
    }

    markJobFailed(job, job.error)
    return false
  } finally {
    activeProcessingJob = prevJob
    if (ownListener) {
      activeProgressListeners.delete(ownListener)
    }
  }
}

/**
 * Drain pending jobs in the queue sequentially.
 */
export async function processQueue(options = {}) {
  const listener = typeof options?.onProgress === 'function' ? options.onProgress : null
  if (listener) {
    activeProgressListeners.add(listener)
  }

  if (isProcessing) {
    try {
      return await activeProcessingPromise
    } finally {
      if (listener) {
        activeProgressListeners.delete(listener)
      }
    }
  }

  isProcessing = true
  activeProcessingPromise = (async () => {
    try {
      if (
        !options?.bypassExternalGuard &&
        typeof window !== 'undefined' &&
        !window.__AMETHYST_SHARE_WORKER &&
        typeof window?.Capacitor?.Plugins?.ShareTarget?.isWorkerRunning === 'function'
      ) {
        try {
          const workerStatus = await window.Capacitor.Plugins.ShareTarget.isWorkerRunning()
          if (workerStatus?.running) {
            return
          }
        } catch {}
      }

      if (!queueLoaded) loadPersistedQueue()

      const now = Date.now()
      const eligibleJobs = queueState.filter((job) => {
        if (externalProcessingGuard && !options?.bypassExternalGuard) {
          try {
            if (externalProcessingGuard(job)) return false
          } catch {}
        }
        if (job.state === 'queued') return true
        if (job.state === 'failed' && !job.authError && job.nextRetryAt > 0 && job.nextRetryAt <= now && (job.attempts || 0) < 4) {
          return true
        }
        return false
      })

      for (const job of eligibleJobs) {
        await processJob(job, options)
      }
    } finally {
      if (listener) {
        activeProgressListeners.delete(listener)
      }
      activeProcessingPromise = null
      isProcessing = false
    }
  })()

  return activeProcessingPromise
}

function triggerQueueProcessing() {
  processQueue().catch(() => {})
}

/**
 * Initialize share queue background loop and app state listener.
 */
export function initShareQueue(options = {}) {
  loadPersistedQueue()

  // Periodic tick for scheduled retries (every 5 seconds)
  if (!tickTimer && typeof setInterval !== 'undefined') {
    tickTimer = setInterval(() => {
      const now = Date.now()
      const hasDue = queueState.some((j) => {
        if (externalProcessingGuard) {
          try {
            if (externalProcessingGuard(j)) return false
          } catch {}
        }
        return j.state === 'failed' && !j.authError && j.nextRetryAt > 0 && j.nextRetryAt <= now
      })
      if (hasDue) {
        processQueue(options).catch(() => {})
      }
    }, 5000)
    if (typeof tickTimer?.unref === 'function') tickTimer.unref()
  }

  // Trigger immediate drain for pending jobs
  triggerQueueProcessing()

  return stopShareQueue
}

export function stopShareQueue() {
  if (tickTimer) {
    clearInterval(tickTimer)
    tickTimer = null
  }
}
