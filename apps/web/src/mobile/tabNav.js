let pendingTab = null

export function requestTabSwitch(tab, options = {}) {
  pendingTab = { tab, ...options }
  try {
    window.dispatchEvent(new CustomEvent('amethyst:switch_tab', { detail: { tab, ...options } }))
  } catch {}
}

export function consumePendingTab() {
  const current = pendingTab
  pendingTab = null
  return current
}

