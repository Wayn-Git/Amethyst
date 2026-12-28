export function formatSecs(sec) {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return '0:00'
  const s = Math.floor(sec)
  const mins = Math.floor(s / 60)
  const rem = s % 60
  return `${mins}:${rem < 10 ? '0' : ''}${rem}`
}

export function formatDurationMs(ms) {
  const totalSec = Math.max(0, Math.round(Number(ms || 0) / 1000))
  const m = Math.floor(totalSec / 60)
  const s = totalSec % 60
  return `${m}:${s < 10 ? '0' : ''}${s}`
}

export function formatClockTime(value, fallback = '') {
  if (!value) return fallback
  const d = new Date(Number(value))
  if (Number.isNaN(d.getTime())) return fallback
  const now = new Date()
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function formatNotifyTime(value) {
  if (!value) return 'Now'
  const d = new Date(Number(value))
  if (Number.isNaN(d.getTime())) return 'Now'
  const now = new Date()
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  }
  const diff = now.getTime() - d.getTime()
  if (diff >= 0 && diff < 24 * 3600 * 1000) return 'Yesterday'
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function formatDateLabel(value) {
  if (!value) return 'Recent'
  const d = new Date(Number(value))
  if (Number.isNaN(d.getTime())) return 'Recent'
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return 'Today'
  const yest = new Date(now)
  yest.setDate(now.getDate() - 1)
  if (d.toDateString() === yest.toDateString()) return 'Yesterday'
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function formatSize(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

export function formatBytes(bytes) {
  return formatSize(bytes) || '0 B'
}

const APP_COLORS = {
  messages: '#0f6cbd',
  sms: '#0f6cbd',
  messaging: '#0f6cbd',
  whatsapp: '#1f9d55',
  telegram: '#2a9bd8',
  signal: '#3a76f0',
  discord: '#5865f2',
  instagram: '#c13584',
  gmail: '#c42b1c',
  mail: '#c42b1c',
  phone: '#107c10',
  dialer: '#107c10',
  spotify: '#1db954',
  youtube: '#ff0033',
  slack: '#4a154b',
  pinterest: '#e60023',
  chess: '#4b6455',
}

export function appColor(app, pkg = '') {
  const name = String(app || '').trim().toLowerCase()
  if (APP_COLORS[name]) return APP_COLORS[name]
  for (const [key, color] of Object.entries(APP_COLORS)) {
    if (pkg.toLowerCase().includes(key)) return color
  }
  let total = 0
  for (const ch of String(app || pkg || 'app')) total += ch.charCodeAt(0) * 11
  return `hsl(${total % 360} 62% 46%)`
}

const CHAT_APP_NAMES = /(whatsapp|instagram|messenger|telegram|signal|discord|slack|teams|snapchat|viber|wechat|sms|messag|chat|line)/i
const NON_CHAT_APPS = /^(phone|dialer|system|calendar|gmail|mail|bank|clock|settings|files?)$/i

export function isChatApp(app, pkg = '') {
  const name = String(app || '').trim()
  const meta = String(pkg || '')
  if (NON_CHAT_APPS.test(name)) return false
  if (/(whatsapp|instagram|telegram|discord|slack|signal|messenger|sms|mms)/i.test(meta)) return true
  return CHAT_APP_NAMES.test(name) || CHAT_APP_NAMES.test(meta)
}

export function firstUrl(text) {
  const match = String(text || '').match(/https?:\/\/[^\s]+/i)
  return match ? match[0] : ''
}

export function formatNotificationHeading(n) {
  const app = String(n?.app || n?.appName || 'Phone').trim() || 'Phone'
  const rawTitle = String(n?.title || '').trim()
  const rawConv = String(n?.conversationTitle || '').trim()
  const rawSub = String(n?.subtext || n?.summary || '').trim()

  const lowApp = app.toLowerCase()
  const lowTitle = rawTitle.toLowerCase()
  const lowConv = rawConv.toLowerCase()

  let title = rawTitle || rawConv || app
  let pill = ''
  if (rawConv && lowConv !== lowApp) {
    if (!rawTitle || lowTitle === lowApp || lowConv.includes(lowTitle)) {
      title = rawConv
    } else if (lowTitle.includes(lowConv)) {
      title = rawTitle
    } else {
      title = rawTitle
      pill = rawConv
    }
  }
  const sub =
    rawSub
    && rawSub.toLowerCase() !== lowApp
    && rawSub.toLowerCase() !== title.toLowerCase()
    && rawSub.toLowerCase() !== lowConv
      ? rawSub
      : ''

  return { app, title, pill, sub }
}

export function classifyNotification(n) {
  const text = `${n?.title || ''} ${n?.body || ''}`.toLowerCase()
  if (firstUrl(n?.body)) return 'link'
  if (/\b(reel|reels|sent you a reel|video)\b/.test(text)) return 'reel'
  if (/\b(replied to your story|story reply)\b/.test(text)) return 'story'
  if (/\b(photo|picture|image)\b/.test(text)) return 'photo'
  return 'text'
}

export function clipKind(text) {
  const value = String(text || '').trim()
  if (!value) return 'Empty'
  if (/^https?:\/\/\S+$/i.test(value) || /^(www\.)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(value) && value.includes('.')) return 'Link'
  if (/^\d{4,8}$/.test(value)) return 'Code'
  return 'Text'
}

export function clipTitle(text) {
  const value = String(text || '').trim()
  const kind = clipKind(value)
  if (kind === 'Link') {
    try {
      const url = new URL(value.startsWith('http') ? value : `https://${value}`)
      return {
        title: `${url.hostname.replace(/^www\./, '')}${url.pathname !== '/' ? url.pathname : ''}`,
        subtitle: url.href,
      }
    } catch {
      return { title: value.slice(0, 70), subtitle: value }
    }
  }
  return { title: value.length > 90 ? `${value.slice(0, 87)}…` : value, subtitle: value }
}

export function hashText(text) {
  let h = 2166136261
  for (let i = 0; i < String(text).length; i++) {
    h ^= String(text).charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

export function errorMessage(err, fallback = 'Something went wrong.') {
  if (!err) return fallback
  if (typeof err === 'string') return err
  return err.message || fallback
}
