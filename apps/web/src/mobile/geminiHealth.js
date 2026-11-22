import { safeStorage } from '../lib/storage.js'
import { sanitizeErrorMessage } from './shareJob.js'

export const GEMINI_HEALTH_STORAGE_KEY = 'amethyst.gemini_health'

let memoryHealth = null

/**
 * Classify Gemini errors for exact user-facing diagnostics and remediation.
 */
export function classifyGeminiError(err) {
  const status = err?.status || err?.response?.status
  const msg = String(err?.message || '')
  const isAuth = Boolean(err?.authError || status === 401 || status === 403 || /api[_ ]?key|unauthorized|permission|invalid_token|re-scan qr/i.test(msg))

  if (isAuth) {
    return {
      code: 'AUTH',
      status: status || 401,
      message: 'Gemini API key invalid (401)',
      remediation: 'Update your Gemini API key in Settings or re-scan your PC QR code.',
      isAuthError: true,
    }
  }
  if (status === 429 || /quota|rate.?limit|resource_exhausted/i.test(msg)) {
    return {
      code: 'QUOTA',
      status: 429,
      message: 'Gemini quota exceeded (429)',
      remediation: 'Rate limit reached. Retry in a few minutes or provide an upgraded key.',
      isAuthError: false,
    }
  }
  if (status === 404 || /not found|no longer available/i.test(msg)) {
    return {
      code: 'MODEL_NOT_FOUND',
      status: 404,
      message: 'Gemini model not found (404)',
      remediation: 'Select gemini-3.5-flash-lite or update model settings.',
      isAuthError: false,
    }
  }
  if (err?.name === 'AbortError' || status === 408 || /timeout|timed out/i.test(msg)) {
    return {
      code: 'TIMEOUT',
      status: 408,
      message: 'Network timeout reaching Gemini',
      remediation: 'Check your internet connection and retry.',
      isAuthError: false,
    }
  }
  if (status >= 500) {
    return {
      code: 'SERVER',
      status,
      message: `Gemini service unavailable (${status})`,
      remediation: 'Google AI service error. Trying secondary provider.',
      isAuthError: false,
    }
  }
  return {
    code: 'UNKNOWN',
    status: status || 0,
    message: msg ? `Gemini error: ${sanitizeErrorMessage(msg)}` : 'Gemini connection failed',
    remediation: 'Verify network connection or re-authenticate.',
    isAuthError: false,
  }
}

/**
 * Get persisted Gemini health tracking state.
 */
export function getGeminiHealth() {
  if (memoryHealth) return memoryHealth
  try {
    const raw = safeStorage.getItem(GEMINI_HEALTH_STORAGE_KEY)
    if (raw) {
      memoryHealth = JSON.parse(raw)
      return memoryHealth
    }
  } catch {}
  return { consecutiveFailures: 0, needsAttention: false, lastError: null }
}

/**
 * Save Gemini health tracking state and notify listeners.
 */
export function saveGeminiHealth(health) {
  memoryHealth = health
  try {
    safeStorage.setItem(GEMINI_HEALTH_STORAGE_KEY, JSON.stringify(health))
  } catch {}
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('amethyst:llm:gemini-health', { detail: health }))
  }
}

/**
 * Reset Gemini health tracking (call when key updated or QR re-scanned).
 */
export function resetGeminiHealth() {
  saveGeminiHealth({ consecutiveFailures: 0, needsAttention: false, lastError: null })
}

/**
 * Record a successful Gemini request.
 */
export function recordGeminiSuccess() {
  const current = getGeminiHealth()
  if (current.consecutiveFailures > 0 || current.needsAttention) {
    resetGeminiHealth()
  }
}

/**
 * Record a failed Gemini request.
 * Triggers needsAttention if auth failure OR >= 2 consecutive failures.
 */
export function recordGeminiFailure(err) {
  const diagnostic = classifyGeminiError(err)
  const current = getGeminiHealth()
  const consecutiveFailures = (current.consecutiveFailures || 0) + 1
  const needsAttention = diagnostic.isAuthError || consecutiveFailures >= 2
  const updated = {
    consecutiveFailures,
    needsAttention,
    lastError: { ...diagnostic, at: Date.now() },
  }
  saveGeminiHealth(updated)
  return diagnostic
}
