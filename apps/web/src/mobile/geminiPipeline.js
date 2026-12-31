import { Filesystem, Directory } from '@capacitor/filesystem'
import { Capacitor } from '@capacitor/core'
import { httpGet, httpPost } from './nativeHttp.js'
import { validateAndNormalizeLlmOutput } from './llmClient.js'

export const GEMINI_MODEL = 'gemini-3-flash-preview'
const GEMINI_FALLBACK_MODELS = ['gemini-3-flash-preview', 'gemini-2.5-flash', 'gemini-3.5-flash-lite']
const MIN_REQUEST_INTERVAL_MS = 4000 // 15 RPM Free Tier ceiling

let lastRequestTimestamp = 0

/**
 * Token bucket pacer: enforces 4.0s minimum spacing between Gemini requests.
 */
export async function waitForTokenBucket() {
  const now = Date.now()
  const elapsed = now - lastRequestTimestamp
  if (elapsed < MIN_REQUEST_INTERVAL_MS) {
    const waitMs = MIN_REQUEST_INTERVAL_MS - elapsed
    await new Promise((resolve) => setTimeout(resolve, waitMs))
  }
  lastRequestTimestamp = Date.now()
}

/**
 * Calculate exponential backoff with jitter on 429 / 503 errors.
 */
export function calculateGeminiBackoff(attempt) {
  const base = Math.min(60000, Math.pow(2, attempt) * 2000)
  const jitter = Math.random() * 1500
  return base + jitter
}

/**
 * Download media file straight to device disk via Filesystem.downloadFile.
 * Zero byte transfer across JavaScript bridge.
 */
export async function downloadMediaToDisk(url, filename, { directory = Directory.Cache, headers = {} } = {}) {
  const downloadResult = await Filesystem.downloadFile({
    url,
    path: filename,
    directory,
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Linux; Android 15; V2246) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      'Referer': 'https://www.instagram.com/',
      'Accept': '*/*',
      'Accept-Encoding': 'identity',
      ...headers,
    },
  })

  const uriResult = await Filesystem.getUri({
    path: filename,
    directory,
  })

  return {
    path: downloadResult.path || filename,
    uri: uriResult.uri,
  }
}

/**
 * Upload local file to Gemini Files API without Base64 bridge serialization.
 */
export async function uploadToGeminiFilesApi({ fileUri, mimeType, displayName, apiKey }) {
  if (!apiKey) throw new Error('Gemini API key is required')

  // 1. Get file blob from native file URL via Capacitor local asset loader
  const webSrc = Capacitor.isNativePlatform() ? Capacitor.convertFileSrc(fileUri) : fileUri
  const localRes = await fetch(webSrc)
  const blob = await localRes.blob()
  const fileSize = blob.size

  // 2. Initialize resumable upload
  const startUrl = 'https://generativelanguage.googleapis.com/upload/v1beta/files'
  const startHeaders = {
    'X-Goog-Upload-Protocol': 'resumable',
    'X-Goog-Upload-Command': 'start',
    'X-Goog-Upload-Header-Content-Length': String(fileSize),
    'X-Goog-Upload-Header-Content-Type': mimeType,
    'Content-Type': 'application/json',
    'x-goog-api-key': apiKey,
  }

  const startRes = await fetch(startUrl, {
    method: 'POST',
    headers: startHeaders,
    body: JSON.stringify({
      file: { display_name: displayName || 'amethyst_media' },
    }),
  })

  if (!startRes.ok) {
    const errText = await startRes.text()
    throw new Error(`Gemini Files API upload initialization failed (${startRes.status}): ${errText}`)
  }

  const uploadUrl =
    startRes.headers.get('X-Goog-Upload-URL') || startRes.headers.get('x-goog-upload-url')
  if (!uploadUrl) {
    throw new Error('Gemini Files API did not return upload URL')
  }

  // 3. Upload binary file bytes directly
  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Content-Length': String(fileSize),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
    },
    body: blob,
  })

  if (!uploadRes.ok) {
    const errText = await uploadRes.text()
    throw new Error(`Gemini Files API upload transfer failed (${uploadRes.status}): ${errText}`)
  }

  const uploadData = await uploadRes.json()
  const fileInfo = uploadData.file
  const fileUriResult = fileInfo.uri
  const fileName = fileInfo.name

  // 4. Poll until state is ACTIVE (if initially PROCESSING)
  let currentState = fileInfo.state
  let pollAttempts = 0
  while (currentState === 'PROCESSING' && pollAttempts < 20) {
    pollAttempts += 1
    await new Promise((r) => setTimeout(r, 2000))
    const checkRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${fileName}`,
      { headers: { 'x-goog-api-key': apiKey } }
    )
    if (checkRes.ok) {
      const checkData = await checkRes.json()
      currentState = checkData.state
    }
  }

  if (currentState !== 'ACTIVE' && currentState !== 'STATE_UNSPECIFIED') {
    throw new Error(`Gemini file processing did not become active (state: ${currentState})`)
  }

  return {
    fileUri: fileUriResult,
    fileName,
    mimeType,
  }
}

/**
 * Execute Gemini generateContent with token-bucket pacing and retry backoff.
 */
export async function executeGeminiWithRetry(url, payload, { maxRetries = 5, apiKey = '' } = {}) {
  let attempt = 0
  const headers = { 'Content-Type': 'application/json' }
  if (apiKey) {
    headers['x-goog-api-key'] = apiKey
  }
  while (attempt <= maxRetries) {
    attempt += 1
    await waitForTokenBucket()

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      })

      const status = res.status
      if (status === 200) {
        return await res.json()
      }

      if (status === 429 || status === 503 || status === 404) {
        const peekText = status === 429 ? await res.clone().text().catch(() => '') : ''
        const isHardQuotaOrMissing = status === 404 || /quota exceeded|daily|limit:\s*\d+/i.test(peekText)
        if (isHardQuotaOrMissing) {
          const err = new Error(`Gemini model unavailable (${status}): ${peekText.slice(0, 200)}`)
          err.isModelUnavailable = true
          throw err
        }
        if (attempt <= maxRetries) {
          const backoffMs = calculateGeminiBackoff(attempt)
          console.warn(`[Gemini] Hit HTTP ${status} (attempt ${attempt}). Backing off for ${Math.round(backoffMs)}ms…`)
          await new Promise((r) => setTimeout(r, backoffMs))
          continue
        }
      }

      const errText = await res.text()
      throw new Error(`Gemini request failed (${status}): ${errText}`)
    } catch (err) {
      if (err?.isModelUnavailable || attempt > maxRetries) throw err
      const backoffMs = calculateGeminiBackoff(attempt)
      await new Promise((r) => setTimeout(r, backoffMs))
    }
  }
  throw new Error('Gemini max retries exceeded')
}

async function generateWithGeminiCascade(payload, { apiKey } = {}) {
  let lastErr = null
  for (const modelName of GEMINI_FALLBACK_MODELS) {
    const modelUrl = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent`
    try {
      return await executeGeminiWithRetry(modelUrl, payload, { maxRetries: 2, apiKey })
    } catch (err) {
      lastErr = err
      if (!err?.isModelUnavailable && !/429|503|404|quota/i.test(String(err?.message || ''))) {
        throw err
      }
    }
  }
  throw lastErr || new Error('All Gemini models failed')
}

/**
 * Analyze Video Reel or social clip with Gemini in one call.
 * Supports inlineData (base64) or fileUri (Files API).
 */
export async function analyzeVideoReel({ fileUri, inlineData, mimeType = 'video/mp4', caption = '', music = null, apiKey }) {
  const musicContext = music?.songName
    ? `Audio metadata: "${music.songName}" by "${music.artistName || 'Unknown'}".`
    : ''

  const prompt = `Analyze this video along with any caption/audio metadata for a personal knowledge library.
${caption ? `Caption: "${caption}"` : ''}
${musicContext}

Ground every field strictly in what is actually visible, spoken, written, or heard in the video and caption.
Write in English unless the source audio and caption are clearly in another language. Never invent information not present in the source.

Return valid JSON matching this schema:
{
  "title": "concise descriptive title",
  "category": "roundup|tutorial|review|analysis|reference|story|recipe|travel|media|general",
  "topic_type": "domain label for the subject",
  "what_it_is": "1-sentence definition",
  "transcript": "spoken audio or visible on-screen text transcript (empty string if silent/none)",
  "summary": "clear summary grounded in video visuals, text, speech, and caption",
  "key_points": ["key takeaways"],
  "sections": [
    {
      "title": "section heading",
      "type": "steps|list|pros_and_cons|places_and_tips|compatibility|analysis",
      "items": [{"label": "string", "detail": "string", "badge": "string"}]
    }
  ],
  "entities": [
    {
      "name": "string",
      "type": "tool|library|repo|app|book|movie|game|place|product|person|website|other",
      "role": "subject|referenced",
      "detail": "string",
      "url": "string",
      "specs": {},
      "source_excerpt": "string"
    }
  ],
  "tags": ["3 to 7 topical tags"],
  "resources": ["URLs, tools, or references shown or mentioned"]
}`

  const mediaPart = inlineData
    ? { inline_data: { mime_type: mimeType, data: inlineData } }
    : { file_data: { mime_type: mimeType, file_uri: fileUri } }

  const payload = {
    contents: [
      {
        parts: [
          mediaPart,
          { text: prompt },
        ],
      },
    ],
    generationConfig: {
      response_mime_type: 'application/json',
      temperature: 0.2,
      maxOutputTokens: 8192,
    },
  }

  const responseJson = await generateWithGeminiCascade(payload, { apiKey })
  const candidateText = responseJson?.candidates?.[0]?.content?.parts?.[0]?.text
  if (!candidateText) {
    throw new Error('Gemini returned empty candidate response')
  }

  return JSON.parse(validateAndNormalizeLlmOutput(candidateText, true))
}

/**
 * Analyze Carousel with multiple slides in ONE single Gemini call.
 */
export async function analyzeCarousel({ slideImages, caption = '', apiKey }) {
  const parts = []

  // Add all slide images as parts
  for (let i = 0; i < slideImages.length; i++) {
    const slide = slideImages[i]
    if (slide.inlineData) {
      parts.push({
        inline_data: {
          mime_type: slide.mimeType || 'image/jpeg',
          data: slide.inlineData,
        },
      })
    } else if (slide.fileUri) {
      parts.push({
        file_data: {
          mime_type: slide.mimeType || 'image/jpeg',
          file_uri: slide.fileUri,
        },
      })
    }
  }

  const prompt = `Analyze this multi-slide post (${slideImages.length} slides) for a personal knowledge library.
${caption ? `Caption: "${caption}"` : ''}

Ground every field strictly in visible slide text, slide visuals, and caption. Write in English unless slides and caption are clearly in another language.

Return valid JSON matching this schema:
{
  "title": "concise descriptive title",
  "category": "roundup|tutorial|review|analysis|reference|story|recipe|travel|media|general",
  "topic_type": "domain label",
  "what_it_is": "1-sentence definition",
  "slides": [
    {
      "slideIndex": 1,
      "ocrText": "exact text on slide",
      "description": "visual description of slide"
    }
  ],
  "summary": "comprehensive summary of the carousel",
  "key_points": ["key takeaways"],
  "sections": [
    {
      "title": "section heading",
      "type": "steps|list|pros_and_tips|pros_and_cons|compatibility|analysis",
      "items": [{"label": "string", "detail": "string", "badge": "string"}]
    }
  ],
  "entities": [
    {
      "name": "string",
      "type": "tool|library|repo|app|book|movie|game|place|product|person|website|other",
      "role": "subject|referenced",
      "detail": "string",
      "url": "string",
      "specs": {},
      "source_excerpt": "string"
    }
  ],
  "tags": ["3 to 7 topical tags"],
  "resources": ["URLs, tools or resources referenced"]
}`

  parts.push({ text: prompt })

  const payload = {
    contents: [{ parts }],
    generationConfig: {
      response_mime_type: 'application/json',
      temperature: 0.2,
      maxOutputTokens: 8192,
    },
  }

  const responseJson = await generateWithGeminiCascade(payload, { apiKey })
  const candidateText = responseJson?.candidates?.[0]?.content?.parts?.[0]?.text
  if (!candidateText) {
    throw new Error('Gemini returned empty candidate response')
  }

  return JSON.parse(validateAndNormalizeLlmOutput(candidateText, true))
}

