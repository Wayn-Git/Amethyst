import { Filesystem, Directory } from '@capacitor/filesystem'
import { Capacitor } from '@capacitor/core'
import { httpGet, httpPost } from './nativeHttp.js'
import { validateAndNormalizeLlmOutput } from './llmClient.js'

export const GEMINI_MODEL = 'gemini-3.5-flash'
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

      if (status === 429 || status === 503) {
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
      if (attempt > maxRetries) throw err
      const backoffMs = calculateGeminiBackoff(attempt)
      await new Promise((r) => setTimeout(r, backoffMs))
    }
  }
  throw new Error('Gemini max retries exceeded')
}

/**
 * Analyze Video Reel with Gemini 3.5 Flash Lite in one call.
 * Supports inlineData (base64) or fileUri (Files API).
 */
export async function analyzeVideoReel({ fileUri, inlineData, mimeType = 'video/mp4', caption = '', music = null, apiKey }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`

  const musicContext = music?.songName
    ? `Audio attribution from platform: Song "${music.songName}" by "${music.artistName || 'Unknown'}" (${music.usesOriginalAudio ? 'Original Audio' : 'Licensed Audio'}). Do not guess different songs.`
    : 'No platform song metadata provided.'

  const prompt = `You are extracting structured metadata from this social video for a personal knowledge library.
Caption provided: "${caption}"
${musicContext}

CRITICAL RULES:
- ALWAYS write "title", "summary", "tags", and any visual description in English, unless the spoken audio AND caption are clearly in another language. NEVER output Chinese characters for English, silent, or music-only videos.
- Carefully watch the video frames, read EVERY on-screen text overlay, numbered tip, law, library/tool name, URL/domain, and listen to spoken audio.
- If the video lists numbered ways, rules, laws, or multiple tools/libraries (e.g. "20 ways...", "5 UI libraries"), transcribe ALL of them in "transcript" in order so none are skipped.
- If there is only background music or ambient sound (no speech) with on-screen text/list items, capture ALL visible on-screen text and items in "transcript" and summarize the full video in "summary". If completely silent with no text, set "transcript" to "" and describe what happens visually in "summary".
- Ground "title" strictly in what is actually shown or said in the video and caption (4-9 words, concise and specific). Do NOT invent unrelated topics.
- Classify "category" into one of: "roundup", "tutorial", "review", "analysis", "reference", "story", "recipe", "travel", "media", "general". Do NOT classify non-film visual topics (like "cinematic" lighting, game mods, shaders, color grading, or UI motion) as movies/cinema/film.
- NEVER emit placeholder text like "Mod 1 summary", "Item 1 summary", or YAML frontmatter.

Return a valid JSON object matching this schema exactly:
{
  "title": "string: concise 4-9 word descriptive title based on the video and caption",
  "category": "roundup|tutorial|review|analysis|reference|story|recipe|travel|media|general",
  "topic_type": "string: specific domain label (e.g. 'minecraft mods', 'ui animation', 'color grading')",
  "what_it_is": "string: crisp 1-sentence definition of what this item is",
  "transcript": "string: accurate spoken audio transcript (empty string if music-only or silent)",
  "summary": "string: clear 2-3 sentence English summary grounded in the video visuals, on-screen text, speech, and caption",
  "key_points": ["string: concise key takeaways"],
  "sections": [
    {
      "title": "string: e.g. 'Steps', 'Featured List', 'Pros and Cons', 'Compatibility & Requirements'",
      "type": "steps|list|pros_and_cons|places_and_tips|compatibility|analysis",
      "items": [{"label": "string", "detail": "string", "badge": "string"}]
    }
  ],
  "entities": [
    {
      "name": "string",
      "type": "tool|app|book|movie|game|place|product|person|website|other",
      "role": "subject|referenced",
      "detail": "string",
      "url": "string",
      "specs": {},
      "source_excerpt": "string"
    }
  ],
  "tags": ["string: 3 to 7 relevant English categorization tags"],
  "resources": ["string: URLs, books, tools, or references shown or mentioned in the video or caption"]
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

  const responseJson = await executeGeminiWithRetry(url, payload, { apiKey })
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
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`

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

  const prompt = `This is a multi-slide carousel post (${slideImages.length} slides).
Post caption: "${caption}"

CRITICAL RULES:
- ALWAYS write "title", "summary", and "tags" in English, unless the slides and caption are clearly in another language. NEVER output Chinese characters for English or sparse content.
- Ground everything strictly in visible slide text, slide visuals, and caption. Extract EVERY numbered item, law, library, tool, and URL shown on every slide without skipping any. Do not invent facts.
- Classify "category" into one of: "roundup", "tutorial", "review", "analysis", "reference", "story", "recipe", "travel", "media", "general". Do NOT classify non-film visual topics (like "cinematic" lighting, game mods, shaders, color grading, or UI motion) as movies/cinema/film.
- NEVER emit placeholder text like "Mod 1 summary", "Item 1 summary", or YAML frontmatter.

Analyze all slides sequentially and return a single valid JSON object:
{
  "title": "concise 4-9 word descriptive English title grounded in the slides and caption",
  "category": "roundup|tutorial|review|analysis|reference|story|recipe|travel|media|general",
  "topic_type": "specific domain label",
  "what_it_is": "crisp 1-sentence definition of what this post covers",
  "slides": [
    {
      "slideIndex": 1,
      "ocrText": "exact text on slide",
      "description": "visual description of slide"
    }
  ],
  "summary": "comprehensive English summary of entire carousel",
  "key_points": ["concise key takeaways"],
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
      "type": "tool|app|book|movie|game|place|product|person|website|other",
      "role": "subject|referenced",
      "detail": "string",
      "url": "string",
      "specs": {},
      "source_excerpt": "string"
    }
  ],
  "tags": ["3 to 7 English tags"],
  "resources": ["any URLs, tools or resources referenced"]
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

  const responseJson = await executeGeminiWithRetry(url, payload, { apiKey })
  const candidateText = responseJson?.candidates?.[0]?.content?.parts?.[0]?.text
  if (!candidateText) {
    throw new Error('Gemini returned empty candidate response')
  }

  return JSON.parse(validateAndNormalizeLlmOutput(candidateText, true))
}

