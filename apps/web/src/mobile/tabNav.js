let pendingTab = null

function buildTabPayload(tab, options) {
  const safeOptions = options && typeof options === 'object' ? { ...options } : {}
  const payload = { tab, ...safeOptions }
  Object.defineProperty(payload, 'options', {
    value: safeOptions,
    enumerable: false,
    configurable: true,
    writable: true,
  })
  return payload
}

export function requestTabSwitch(tab, options = {}) {
  pendingTab = buildTabPayload(tab, options)
  try {
    window.dispatchEvent(
      new CustomEvent('amethyst:switch_tab', { detail: buildTabPayload(tab, options) })
    )
  } catch {}
}

export function consumePendingTab() {
  const current = pendingTab
  pendingTab = null
  return current
}

