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
import { summarizeWithLlm, resolveProviderConfig } from './llmClient.js'
import { writeSummaryToDrive, writeInboxJobToDrive } from './composioClient.js'
import { extractInstagramTier1, extractInstagramShortcode } from './instagramExtractor.js'
import { generate240pxWebp, loadSavedItems, persistSavedItems } from './capturePipeline.js'
import { syncItemsBatchToDrive, deleteItemFromDrive, computeItemHash, getTargetDriveFolder } from './driveSync.js'
import { getSecureKey } from './secureStorage.js'
import { isTombstoned, clearTombstone } from './tombstones.js'

export const SHARE_QUEUE_STORAGE_KEY = 'amethyst.mobile.share_queue'

const BASE_BACKOFF_MS = 5000 // 5 seconds
const MAX_BACKOFF_MS = 600000 // 10 minutes

let queueState = []
let queueLoaded = false
const subscribers = new Set()
let isProcessing = false
let tickTimer = null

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

function markJobCompleted(job, progress) {
  job.state = 'completed'
  job.completedAt = new Date().toISOString()
  job.progress = progress || 'Saved to Library'
  job.error = null
  job.authError = false
  job.authSource = null
  job.updatedAt = new Date().toISOString()
  persistQueue()
  notifySubscribers()
  setTimeout(() => {
    pruneCompletedJobs()
    persistQueue()
    notifySubscribers()
  }, COMPLETED_TTL_MS)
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
export async function enqueueShare(sharedText, { autoProcess = true } = {}) {
  if (!sharedText || typeof sharedText !== 'string' || !sharedText.trim()) {
    throw new Error('Shared content is empty.')
  }

  if (!queueLoaded) {
    loadPersistedQueue()
  }

  pruneCompletedJobs()

  const rawText = sharedText.trim()
  const id = buildJobId(rawText)
  const routed = routeJob(rawText)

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
    url: routed.targetUrl, // ORIGINAL URL!
    canonicalUrl: routed.canonicalUrl,
    text: routed.rawText,
    route: routed.route,
    kind: routed.kind,
    state: 'queued',
    progress: 'Queued for processing…',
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

/**
 * Update job progress helper.
 */
function updateJobProgress(id, progress) {
  const job = queueState.find((j) => j.id === id)
  if (job) {
    job.progress = progress
    job.updatedAt = new Date().toISOString()
    persistQueue()
    notifySubscribers()
  }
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

  const promptText = [
    `Title: ${item.title || 'Instagram Reel'}`,
    creatorInfo,
    musicInfo,
    `Post URL: ${item.url || ''}`,
    `Caption / Description:`,
    captionText || 'No caption provided.',
  ].filter(Boolean).join('\n')

  const systemInstruction = `You are an expert AI content curator and knowledge analyst for Amethyst Library.
Analyze this Instagram Reel / video thoroughly from the title, creator, audio, and caption/transcript.
Extract deep, actionable knowledge into structured JSON.

CRITICAL INSTRUCTIONS FOR PRINCIPLES, RULES, STEPS, OR LAWS:
If this video describes rules, laws, principles, steps, tools, tips, recipes, or mental models (e.g. "Laws of UX", "3 Rules for Clean Code", "Top 5 Tools"):
1. Set "layout_type":
   - "principles" for design laws, UX laws, cognitive biases, mental models, guidelines, dos/don'ts.
   - "steps" for tutorials, workflows, recipes, procedures.
   - "resources" for apps, websites, tools, books, gear recommendations.
   - "takeaways" for general advice, observations, or reflections.
2. Exhaustively extract ALL enumerated items into the "items" array. DO NOT cap or truncate at 3-4 items. If there are 7 or 10 laws of UX mentioned, extract all 7 or 10!
3. For each item provide:
   - "label": The concise name of the law, rule, step, or tool (e.g. "Jakob's Law", "Fitts's Law", "Step 1: Wireframe").
   - "detail": A clear, informative 1-2 sentence explanation of what it is, how it works, and why it matters.
   - "badge": Optional category or tag (e.g. "Mental Models", "Motor Skills", "01").

CRITICAL INSTRUCTIONS FOR MEDIA, MOVIES, SHOWS, GAMES, BOOKS:
If this reel features, discusses, or is about a specific movie, TV show, anime, book, game, product, or tool:
Include an "entity" object with:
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

      const structuredItems = Array.isArray(parsed?.items)
        ? parsed.items.filter((it) => it && (it.label || it.name || it.detail || it.description))
        : []
      const keyPoints = Array.isArray(parsed?.key_points)
        ? parsed.key_points.filter(Boolean)
        : (Array.isArray(parsed?.takeaways) ? parsed.takeaways.filter(Boolean) : [])
      const layoutType = parsed?.layout_type || (structuredItems.length > 0 ? 'principles' : 'takeaways')
      const refinedTitle = parsed?.title && parsed.title.length > 5 && !item.title?.includes(parsed.title)
        ? parsed.title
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
        category: parsed.entity.category || 'movie',
        year: parsed.entity.year || '',
        creator: parsed.entity.creator || '',
        genre: parsed.entity.genre || '',
        synopsis: parsed.entity.synopsis || summary,
      } : null

      const updatedCategory = detectedEntity?.category || item.category || 'video'
      const updatedResources = Array.isArray(item.resources) ? [...item.resources] : []
      if (detectedEntity && !updatedResources.some((r) => r.name?.toLowerCase() === detectedEntity.title.toLowerCase())) {
        updatedResources.push({
          type: detectedEntity.category || 'movie',
          name: detectedEntity.title,
          detail: detectedEntity.synopsis || `${detectedEntity.genre || ''} ${detectedEntity.category || 'media'}`.trim(),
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
        notes: item.notes || summary,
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
export async function processJob(job, {
  bundleResolver = getBundle,
  httpClientGet = httpGet,
  httpClientPost = httpPost,
  maxArticleChars = DEFAULT_MAX_ARTICLE_CHARS,
} = {}) {
  job.state = 'processing'
  job.attempts += 1
  job.updatedAt = new Date().toISOString()

  if (isTombstoned(job.id, job.url)) {
    job.state = 'completed'
    job.progress = 'Cancelled'
    persistQueue()
    notifySubscribers()
    return true
  }

  updateJobProgress(job.id, 'Starting share job…')

  try {
    // 1. Check pairing bundle
    const bundle = await bundleResolver()
    if (!bundle || !bundle.device_id) {
      // Unpaired phone: queue locally without failing or setting authError
      job.state = 'queued'
      job.progress = 'Queued offline on device (standalone)'
      job.authError = false
      persistQueue()
      notifySubscribers()
      return false
    }

    if (job.route === 'summary') {
      // 2. Summary route (articles or plain text)
      let contentToSummarize = job.rawText
      let pageTitle = ''
      let wasTruncated = false

      if (job.url) {
        updateJobProgress(job.id, 'Fetching article text…')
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
      }

      const activeLlm = resolveProviderConfig(bundle.llm)
      const modelName = activeLlm?.model || bundle.llm?.model || 'LLM'
      updateJobProgress(job.id, `Generating summary with ${modelName}…`)

      const summaryText = await summarizeWithLlm({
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

      updateJobProgress(job.id, 'Saving summary to Google Drive…')
      const markdown = formatSummaryMarkdown({
        title: pageTitle,
        url: job.url || '',
        summaryText,
        processedAt: new Date().toUTCString(),
        wasTruncated,
        maxChars: maxArticleChars,
      })

      const driveRes = await writeSummaryToDrive({
        composioConfig: bundle.composio,
        driveConfig: bundle.drive,
        jobId: job.id,
        content: markdown,
        http: httpClientPost,
      })

      job.summary = summaryText
      markJobCompleted(
        job,
        driveRes.alreadyExists
          ? `Found existing summaries/${job.id}.md (skipped)`
          : `Saved to summaries/${job.id}.md`
      )
      return true
    } else if (job.route === 'instagram' || (job.url && isInstagramUrl(job.url))) {
      // 3. Instagram Reel Mobile Extraction & Google Drive Sync
      updateJobProgress(job.id, 'Reading Instagram Reel…')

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
            notes: tier1.caption || '',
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
            thumbnail_url: webpData || rawThumb || tier1.thumbnailUrl,
            thumbnailUrl: webpData || rawThumb || tier1.thumbnailUrl,
            tags: ['#instagram', '#reel'],
            resources: [],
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
        job.progress = 'Cancelled'
        persistQueue()
        notifySubscribers()
        return true
      }

      // 1. Save locally first (guaranteed zero loss) with initial is_enriching flag
      const hasLlm = Boolean(bundle?.llm && resolveProviderConfig(bundle.llm)?.api_key)
      item.is_enriching = hasLlm
      const currentItems = loadSavedItems()
      persistSavedItems([item, ...currentItems.filter((i) => i.id !== item.id && i.url !== item.url)])
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('amethyst:library:item-updated', { detail: item }))
      }

      // 2. Generate AI summary on device if LLM configured
      if (hasLlm) {
        updateJobProgress(job.id, 'Writing summary and tags…')
        const enriched = await summarizeInstagramItem(
          item,
          bundle,
          (msg) => updateJobProgress(job.id, msg),
          httpClientPost
        )

        // Abort if item deleted/tombstoned while LLM was running
        if (isTombstoned(job.id, job.url) || isTombstoned(item.id, item.url)) {
          job.state = 'completed'
          job.progress = 'Cancelled'
          persistQueue()
          notifySubscribers()
          return true
        }

        item = { ...item, ...enriched, is_enriching: false }
        const cur = loadSavedItems()
        persistSavedItems(cur.map((i) => (i.id === item.id || i.url === item.url ? item : i)))
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('amethyst:library:item-updated', { detail: item }))
        }
      }

      // 3. Sync to Google Drive
      updateJobProgress(job.id, 'Saving to Google Drive…')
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
              if (typeof window !== 'undefined') {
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
      try {
        const { api } = await import('../api.js')
        if (api && typeof api.createLibraryItem === 'function') {
          const res = await api.createLibraryItem({
            url: item.url,
            title: item.title,
            notes: item.caption,
            force: true,
          })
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
      } catch (pcErr) {
        console.info('[shareQueue] PC offline; reel saved locally and to Google Drive.')
      }

      markJobCompleted(job, 'Saved to Library')
      return true
    } else if (job.route === 'inbox') {
      // 4. PC Inbox route (YouTube, Reddit, Twitter, Threads, etc.)
      updateJobProgress(job.id, 'Saving link…')

      try {
        const { api } = await import('../api.js')
        if (api && typeof api.createLibraryItem === 'function') {
          const itemUrl = job.url || extractUrl(job.rawText)
          const res = await api.createLibraryItem({
            url: itemUrl,
            title: job.title || undefined,
            notes: (job.rawText && job.rawText !== itemUrl) ? job.rawText : undefined,
            force: true,
          })
          if (res && res.id) {
            job.backendId = res.id
            markJobCompleted(job, 'Saved to Library')
            return true
          }
        }
      } catch {
        // Fall back to Drive inbox or local item when backend not reachable
      }

      if (!bundle?.composio && !bundle?.drive?.folder_id) {
        const itemUrl = job.url || extractUrl(job.rawText) || ''
        const hash = computeItemHash(itemUrl || String(job.id))
        const item = {
          id: hash,
          url: itemUrl,
          canonicalUrl: job.canonicalUrl || itemUrl,
          title: job.title || cleanDisplayUrl(itemUrl || job.rawText),
          kind: job.kind || 'video',
          status: 'ready',
          savedAt: new Date().toISOString(),
          tags: ['#saved'],
        }
        const currentItems = loadSavedItems()
        persistSavedItems([item, ...currentItems.filter((i) => i.id !== hash && i.url !== item.url)])

        markJobCompleted(job, 'Saved locally')
        return true
      }

      updateJobProgress(job.id, 'Uploading to PC inbox…')

      const inboxJob = formatInboxJob({
        id: job.id,
        kind: job.kind || 'video',
        url: job.url, // ORIGINAL URL!
        text: job.rawText,
        createdAt: job.createdAt,
      })

      const driveRes = await writeInboxJobToDrive({
        composioConfig: bundle.composio,
        driveConfig: bundle.drive,
        inboxJob,
        http: httpClientPost,
      })

      markJobCompleted(
        job,
        driveRes.alreadyExists
          ? `Found existing inbox/${job.id}.json (skipped)`
          : 'Sent to PC inbox for video processing'
      )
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
      // Transient error: exponential backoff with jitter
      job.error = sanitizeErrorMessage(err.message || 'Operation failed')
      const backoffMs = calculateBackoffMs(job.attempts)
      job.nextRetryAt = Date.now() + backoffMs
      const seconds = Math.round(backoffMs / 1000)
      job.progress = `Failed: ${job.error}. Retrying in ${seconds}s…`
    }

    job.updatedAt = new Date().toISOString()
    persistQueue()
    notifySubscribers()
    return false
  }
}

/**
 * Drain pending jobs in the queue sequentially.
 */
export async function processQueue(options = {}) {
  if (isProcessing) return
  isProcessing = true

  try {
    if (!queueLoaded) loadPersistedQueue()

    const now = Date.now()
    const eligibleJobs = queueState.filter((job) => {
      if (job.state === 'queued') return true
      if (job.state === 'failed' && !job.authError && job.nextRetryAt <= now) {
        return true
      }
      return false
    })

    for (const job of eligibleJobs) {
      await processJob(job, options)
    }
  } finally {
    isProcessing = false
  }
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
      const hasDue = queueState.some(
        (j) => j.state === 'failed' && !j.authError && j.nextRetryAt > 0 && j.nextRetryAt <= now
      )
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
