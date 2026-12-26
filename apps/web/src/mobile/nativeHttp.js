import { Capacitor, CapacitorHttp } from '@capacitor/core'

let customHttpHandler = null
const pendingWorkerRequests = new Map()
let workerRequestSeq = 0

function getWorkerBridge() {
  return typeof window !== 'undefined' && typeof window.AmethystWorkerBridge?.httpRequest === 'function'
    ? window.AmethystWorkerBridge
    : null
}

function ensureWorkerResultHandler() {
  if (typeof window === 'undefined' || typeof window.__onWorkerHttpResult === 'function') return
  window.__onWorkerHttpResult = (requestId, payloadJson) => {
    const pending = pendingWorkerRequests.get(requestId)
    if (!pending) return
    pendingWorkerRequests.delete(requestId)
    clearTimeout(pending.timer)

    let payload
    try {
      payload = typeof payloadJson === 'string' ? JSON.parse(payloadJson) : payloadJson
    } catch (err) {
      pending.reject(new Error(`Invalid worker HTTP payload: ${err.message}`))
      return
    }

    if (payload?.error) {
      pending.reject(new Error(payload.error))
      return
    }

    pending.resolve({
      status: payload?.status,
      data: payload?.data,
      headers: payload?.headers || {},
      url: payload?.url,
    })
  }
}

function workerHttpRequest({ method, url, headers = {}, data, timeout }) {
  const bridge = getWorkerBridge()
  if (!bridge) {
    return Promise.reject(new Error('AmethystWorkerBridge.httpRequest is unavailable'))
  }

  ensureWorkerResultHandler()
  const requestId = `worker_req_${++workerRequestSeq}`
  const timeoutMs = Number.isFinite(timeout) ? timeout : 25000

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingWorkerRequests.delete(requestId)
      reject(new Error(`Worker HTTP request timed out after ${timeoutMs}ms`))
    }, timeoutMs + 2000)

    pendingWorkerRequests.set(requestId, { resolve, reject, timer })

    try {
      const reqPayload = { method, url, headers, timeout: timeoutMs }
      if (data !== undefined) {
        reqPayload.data = data
      }
      bridge.httpRequest(requestId, JSON.stringify(reqPayload))
    } catch (err) {
      pendingWorkerRequests.delete(requestId)
      clearTimeout(timer)
      reject(err)
    }
  })
}

/**
 * Configure a custom HTTP handler (used for test fakes and dependency injection).
 */
export function setCustomHttpHandler(handler) {
  customHttpHandler = handler
}

export function clearCustomHttpHandler() {
  customHttpHandler = null
}

/**
 * Execute native GET request.
 * Bypasses webview CORS restrictions on mobile via CapacitorHttp.
 */
export async function httpGet({ url, headers = {}, timeout = 25000, retryOnNetworkError = true }) {
  if (customHttpHandler) {
    return customHttpHandler({ method: 'GET', url, headers, timeout })
  }

  let attempt = 0
  const maxAttempts = retryOnNetworkError ? 2 : 1

  while (attempt < maxAttempts) {
    attempt++
    try {
      if (getWorkerBridge()) {
        return await workerHttpRequest({ method: 'GET', url, headers, timeout })
      }

      if (Capacitor.isNativePlatform()) {
        const res = await CapacitorHttp.get({
          url,
          headers,
          connectTimeout: timeout,
          readTimeout: timeout,
        })
        if (res.status === 0 || !res.status) {
          throw new Error(`CapacitorHttp error: status ${res.status}`)
        }
        return {
          status: res.status,
          data: res.data,
          headers: res.headers || {},
        }
      }

      // Fallback for webview / test runner
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeout)
      try {
        const res = await fetch(url, {
          method: 'GET',
          headers,
          signal: controller.signal,
        })
        const contentType = res.headers.get('content-type') || ''
        const data = contentType.includes('application/json')
          ? await res.json().catch(() => '')
          : await res.text()
        return {
          status: res.status,
          data,
          headers: Object.fromEntries(res.headers.entries()),
        }
      } finally {
        clearTimeout(timer)
      }
    } catch (err) {
      if (attempt < maxAttempts) {
        console.warn(`[nativeHttp] Network error on GET ${url.slice(0, 60)}: ${err.message}. Retrying after 3s delay…`)
        await new Promise((r) => setTimeout(r, 3000))
        continue
      }
      throw err
    }
  }
}

/**
 * Execute native POST request.
 * Bypasses webview CORS restrictions on mobile via CapacitorHttp.
 */
export async function httpPost({ url, headers = {}, data = {}, timeout = 40000 }) {
  if (customHttpHandler) {
    return customHttpHandler({ method: 'POST', url, headers, data, timeout })
  }

  const postHeaders = { 'Content-Type': 'application/json', ...headers }

  if (getWorkerBridge()) {
    return workerHttpRequest({ method: 'POST', url, headers: postHeaders, data, timeout })
  }

  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.post({
      url,
      headers: postHeaders,
      data,
      connectTimeout: timeout,
      readTimeout: timeout,
    })
    return {
      status: res.status,
      data: res.data,
      headers: res.headers || {},
    }
  }

  // Fallback for webview / test runner
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: postHeaders,
      body: typeof data === 'string' ? data : JSON.stringify(data),
      signal: controller.signal,
    })
    const contentType = res.headers.get('content-type') || ''
    const responseData = contentType.includes('application/json')
      ? await res.json().catch(() => ({}))
      : await res.text()
    return {
      status: res.status,
      data: responseData,
      headers: Object.fromEntries(res.headers.entries()),
    }
  } finally {
    clearTimeout(timer)
  }
}
