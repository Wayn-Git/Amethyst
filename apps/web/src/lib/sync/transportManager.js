/**
 * Transport Manager for Mobile Companion.
 *
 * Manages direct LAN connection to PC backend.
 */

export class TransportManager {
  constructor({ getHostUrl, getHostUrls, getTunnelUrl, ensureTunnelUrl, getTunnelStatus, getToken, onStateChange, isOnline } = {}) {
    this.getHostUrl = getHostUrl || (() => '')
    this.getHostUrls = getHostUrls || (() => [])
    this.getTunnelUrl = getTunnelUrl || (() => '')
    this.ensureTunnelUrl = ensureTunnelUrl || null
    this.getTunnelStatus = getTunnelStatus || (() => null)
    this.getToken = getToken || (() => '')
    this.onStateChange = onStateChange || (() => {})
    this.isOnline = isOnline || (() => (typeof navigator !== 'undefined' ? Boolean(navigator.onLine) : true))

    this._state = {
      path: 'offline', // 'direct' | 'relayed' | 'standalone' | 'offline'
      tunnelPath: '', // 'direct' (hole-punched P2P QUIC) | 'relay' (n0 relay) | ''
      latency: -1,
      lastProbe: 0,
      hostUrl: '',
      error: null,
      openFlows: 0,
    }

    this._probeTimer = null
    this._probing = false
    this._probePromise = null
    this._onOnline = null
    this._onOffline = null
    this._onVisibility = null
  }

  async waitForInitialProbe(timeoutMs = 1200) {
    if (this._state.lastProbe > 0 || !this._probePromise) return this._state.path
    let timer = null
    try {
      await Promise.race([
        this._probePromise,
        new Promise((resolve) => {
          timer = setTimeout(resolve, timeoutMs)
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
    return this._state.path
  }

  getState() {
    return { ...this._state }
  }

  forcePath(path) {
    this._state.hostUrl = (this.getHostUrl() || '').replace(/\/+$/, '')
    this._state.path = path
    this.onStateChange(this.getState())
  }

  _candidateHosts() {
    const raw = [this.getHostUrl(), ...(this.getHostUrls?.() || [])]
    const seen = new Set()
    const out = []
    for (const item of raw) {
      const clean = String(item || '').trim().replace(/\/+$/, '')
      if (clean && !seen.has(clean)) {
        seen.add(clean)
        out.push(clean)
      }
    }
    return out
  }

  /**
   * Probe LAN candidates and the off-LAN Amethyst Link QUIC tunnel concurrently.
   * Never mutates active `hostUrl` until a probe actually succeeds, preventing
   * background probes from sending live requests to an unreachable LAN IP.
   */
  async probe() {
    if (this._probePromise) return this._probePromise
    this._probing = true
    this._probePromise = this._runProbe()
    try {
      return await this._probePromise
    } finally {
      this._probing = false
      this._probePromise = null
    }
  }

  async _runProbe() {
    let tunnelUrl = String(this.getTunnelUrl?.() || '').trim().replace(/\/+$/, '')
    const ensurePromise = (!tunnelUrl && typeof this.ensureTunnelUrl === 'function')
      ? Promise.race([
          Promise.resolve(this.ensureTunnelUrl()).catch(() => ''),
          new Promise((resolve) => setTimeout(() => resolve(''), 2200)),
        ]).then((ensured) => String(ensured || this.getTunnelUrl?.() || '').trim().replace(/\/+$/, ''))
      : null

    const candidates = this._candidateHosts()
    const token = this.getToken()
    const prevPath = this._state.path
    if (!this._state.hostUrl && candidates[0] && !tunnelUrl) {
      this._state.hostUrl = candidates[0]
    }

    const headers = {
      'Content-Type': 'application/json',
      'X-Amethyst-Client': 'app.amethyst.companion',
      'X-Amethyst-Protocol': 'amethyst-link/2',
    }
    if (token) {
      headers['Authorization'] = `Bearer ${token}`
      headers['X-Amethyst-Device-Token'] = token
    }

    const lanControllers = []
    const tunnelController = tunnelUrl ? new AbortController() : null
    const abortAll = (list) => {
      for (const c of list) {
        try { c?.abort() } catch {}
      }
    }

    const lanTimeoutMs = tunnelUrl ? 700 : 1200
    let lanPromise = null
    if (candidates.length > 0) {
      lanPromise = Promise.any(
        candidates.map(async (hostUrl) => {
          const controller = new AbortController()
          lanControllers.push(controller)
          const timeout = setTimeout(() => controller.abort(), lanTimeoutMs)
          if (typeof timeout?.unref === 'function') timeout.unref()
          const start = typeof performance !== 'undefined' ? performance.now() : Date.now()
          try {
            const res = await fetch(`${hostUrl}/api/remote/status`, {
              method: 'GET',
              headers,
              signal: controller.signal,
            })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
            return { kind: 'direct', hostUrl, latency: Math.max(0, Math.round(now - start)) }
          } finally {
            clearTimeout(timeout)
          }
        })
      ).catch((err) => ({
        kind: 'lan_error',
        error: err?.errors?.[0]?.message || err?.message || 'LAN probe failed',
      }))
    }

    let tunnelPromise = null
    if (tunnelUrl || ensurePromise) {
      tunnelPromise = (async () => {
        const resolvedTunnelUrl = tunnelUrl || (ensurePromise ? await ensurePromise : '')
        if (!resolvedTunnelUrl) {
          return { kind: 'tunnel_error', error: 'Off-LAN tunnel unavailable' }
        }
        const activeController = tunnelController || new AbortController()
        const timeout = setTimeout(() => activeController.abort(), 3500)
        if (typeof timeout?.unref === 'function') timeout.unref()
        const start = typeof performance !== 'undefined' ? performance.now() : Date.now()
        try {
          const res = await fetch(`${resolvedTunnelUrl}/api/remote/status`, {
            method: 'GET',
            headers,
            signal: activeController.signal,
          })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
          const tunnelMeta = await Promise.resolve(this.getTunnelStatus?.()).catch(() => null)
          const quicRtt = typeof tunnelMeta?.rttMs === 'number' && tunnelMeta.rttMs >= 0
            ? tunnelMeta.rttMs
            : Math.max(0, Math.round(now - start))
          return {
            kind: 'relayed',
            hostUrl: resolvedTunnelUrl,
            latency: quicRtt,
            tunnelPath: String(tunnelMeta?.path || 'relay'),
          }
        } catch (err) {
          return {
            kind: 'tunnel_error',
            error: err?.message || 'Off-LAN tunnel probe failed',
          }
        } finally {
          clearTimeout(timeout)
        }
      })()
    }

    let winner = null
    let lastError = null

    if (lanPromise && tunnelPromise) {
      const first = await Promise.race([
        lanPromise.then((res) => ({ src: 'lan', res })),
        tunnelPromise.then((res) => ({ src: 'tunnel', res })),
      ])

      if (first.src === 'lan') {
        if (first.res.kind === 'direct') {
          winner = first.res
          try { tunnelController?.abort() } catch {}
        } else {
          lastError = first.res.error
          const second = await tunnelPromise
          if (second.kind === 'relayed') winner = second
          else lastError = second.error || lastError
        }
      } else if (first.res.kind === 'relayed') {
        // Already relayed -> switch/stay on tunnel immediately without waiting for dead LAN.
        // Otherwise give same-subnet LAN candidates a brief grace window to respond.
        const graceMs = prevPath === 'relayed' ? 0 : 120
        if (graceMs > 0) {
          let graceTimer = null
          const grace = await Promise.race([
            lanPromise.then((res) => ({ settled: true, res })),
            new Promise((resolve) => {
              graceTimer = setTimeout(() => resolve({ settled: false }), graceMs)
            }),
          ])
          if (graceTimer) clearTimeout(graceTimer)
          winner = grace.settled && grace.res?.kind === 'direct' ? grace.res : first.res
        } else {
          winner = first.res
        }
        abortAll(lanControllers)
      } else {
        lastError = first.res.error
        const second = await lanPromise
        if (second.kind === 'direct') winner = second
        else lastError = second.error || lastError
      }
    } else if (lanPromise) {
      const res = await lanPromise
      if (res.kind === 'direct') winner = res
      else lastError = res.error
    } else if (tunnelPromise) {
      const res = await tunnelPromise
      if (res.kind === 'relayed') winner = res
      else lastError = res.error
    }

    if (winner?.kind === 'direct') {
      this._state.hostUrl = winner.hostUrl
      this._state.latency = winner.latency
      this._state.lastProbe = Date.now()
      this._state.path = 'direct'
      this._state.tunnelPath = ''
      this._state.error = null
      this._probing = false
      this.onStateChange(this.getState())
      return 'direct'
    }

    if (winner?.kind === 'relayed') {
      this._state.hostUrl = winner.hostUrl
      this._state.latency = winner.latency
      this._state.lastProbe = Date.now()
      this._state.path = 'relayed'
      this._state.tunnelPath = winner.tunnelPath
      this._state.error = null
      this._probing = false
      this.onStateChange(this.getState())
      return 'relayed'
    }

    // 3. Direct LAN and off-LAN tunnel failed or not configured.
    // Check if network is online (Cloud Standalone) or completely offline.
    const online = this.isOnline()
    const nextPath = online ? 'standalone' : 'offline'

    this._state.error = lastError || this._state.error
    this._state.lastProbe = Date.now()
    this._state.path = nextPath
    this._state.tunnelPath = ''
    this._state.latency = -1
    this._probing = false
    this.onStateChange(this.getState())
    return nextPath
  }

  /**
   * Dispatch request according to active transport.
   * Direct routes to ${hostUrl}/api${path}
   */
  async request(path, options = {}) {
    const state = this.getState()
    const token = this.getToken()
    const headers = { ...(options.headers || {}) }

    if (token) {
      if (!headers['Authorization']) headers['Authorization'] = `Bearer ${token}`
      if (!headers['X-Amethyst-Device-Token']) headers['X-Amethyst-Device-Token'] = token
    }
    if (!headers['X-Amethyst-Client']) headers['X-Amethyst-Client'] = 'app.amethyst.companion'
    if (!headers['X-Amethyst-Protocol']) headers['X-Amethyst-Protocol'] = 'amethyst-link/2'

    let targetUrl = ''
    if ((state.path === 'direct' || state.path === 'relayed') && state.hostUrl) {
      const cleanPath = path.startsWith('/api') ? path.slice(4) : path
      const sub = cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`
      targetUrl = `${state.hostUrl}/api${sub}`
    } else {
      throw new Error(state.path === 'standalone' ? 'PC host not reachable on LAN' : 'No transport available')
    }

    return fetch(targetUrl, {
      ...options,
      headers,
    })
  }

  startAutoProbe(intervalMs = 20000) {
    if (this._probeTimer) clearInterval(this._probeTimer)

    // Initial probe
    this.probe().catch(() => {})

    this._probeTimer = setInterval(() => {
      // Don't probe if screen is off/hidden
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return
      }
      this.probe().catch(() => {})
    }, intervalMs)
    if (typeof this._probeTimer?.unref === 'function') {
      this._probeTimer.unref()
    }

    if (typeof window !== 'undefined') {
      this._onOnline = () => this.probe().catch(() => {})
      this._onOffline = () => {
        this._state.path = 'offline'
        this.onStateChange(this.getState())
      }
      window.addEventListener('online', this._onOnline)
      window.addEventListener('offline', this._onOffline)
    }
    if (typeof document !== 'undefined') {
      this._onVisibility = () => {
        if (document.visibilityState === 'visible') {
          this.probe().catch(() => {})
        }
      }
      document.addEventListener('visibilitychange', this._onVisibility)
    }
  }

  stopAutoProbe() {
    if (this._probeTimer) {
      clearInterval(this._probeTimer)
      this._probeTimer = null
    }
    if (typeof window !== 'undefined') {
      if (this._onOnline) {
        window.removeEventListener('online', this._onOnline)
        this._onOnline = null
      }
      if (this._onOffline) {
        window.removeEventListener('offline', this._onOffline)
        this._onOffline = null
      }
    }
    if (typeof document !== 'undefined' && this._onVisibility) {
      document.removeEventListener('visibilitychange', this._onVisibility)
      this._onVisibility = null
    }
  }
}

let defaultManager = null

export function getTransportManager(opts) {
  if (!defaultManager) {
    defaultManager = new TransportManager(opts)
  } else if (opts) {
    if (opts.getHostUrl) defaultManager.getHostUrl = opts.getHostUrl
    if (opts.getHostUrls) defaultManager.getHostUrls = opts.getHostUrls
    if (opts.getTunnelUrl) defaultManager.getTunnelUrl = opts.getTunnelUrl
    if (opts.ensureTunnelUrl) defaultManager.ensureTunnelUrl = opts.ensureTunnelUrl
    if (opts.getTunnelStatus) defaultManager.getTunnelStatus = opts.getTunnelStatus
    if (opts.getToken) defaultManager.getToken = opts.getToken
    if (opts.onStateChange) defaultManager.onStateChange = opts.onStateChange
    if (opts.isOnline) defaultManager.isOnline = opts.isOnline
  }
  return defaultManager
}
