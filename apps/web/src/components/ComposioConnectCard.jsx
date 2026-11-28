import Icon from './Icon.jsx'
import ServiceIcon from './ServiceIcon.jsx'

export function extractComposioAuth(content, toolName = '') {
  if (!content) return null
  let url = null
  let app = null

  if (typeof content === 'object') {
    url = content.redirect_url || content.redirectUrl || content.connection_url || content.connect_url || content.url
    app = content.app_name || content.appName || content.toolkit || content.integration
  } else if (typeof content === 'string') {
    const trimmed = content.trim()
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        const obj = JSON.parse(trimmed)
        if (typeof obj === 'object' && obj !== null) {
          url = obj.redirect_url || obj.redirectUrl || obj.connection_url || obj.connect_url || obj.url
          app = obj.app_name || obj.appName || obj.toolkit || obj.integration
        }
      } catch {}
    }
    if (!url) {
      const match = content.match(/https?:\/\/(?:[a-zA-Z0-9-]+\.)?composio\.dev\/[^\s"'>)]+/)
      if (match) url = match[0]
    }
  }

  if (url && (String(url).includes('composio') || String(url).includes('redirect') || String(url).includes('oauth') || String(url).includes('connect'))) {
    if (!app && toolName) {
      const base = toolName.split('__mcp__')[0]
      app = base.split('_')[0]
    }
    return { url, app: app || 'App' }
  }
  return null
}

export default function ComposioConnectCard({ url, app = 'App' }) {
  const formattedApp = app ? app.charAt(0).toUpperCase() + app.slice(1) : 'App'
  return (
    <div
      className="composio-connect-card"
      style={{
        width: '100%',
        maxWidth: '44rem',
        margin: '0.75rem 0',
        padding: '16px 20px',
        borderRadius: '12px',
        border: '1px solid var(--hairline-strong)',
        background: 'var(--raised)',
        boxShadow: 'var(--shadow-card)',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        boxSizing: 'border-box',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          paddingBottom: 12,
          borderBottom: '1px solid var(--hairline)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 28,
              height: 28,
              borderRadius: '8px',
              background: 'var(--accent-soft)',
              border: '1px solid color-mix(in srgb, var(--accent) 28%, transparent)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <ServiceIcon name={app.toLowerCase()} size={16} />
          </div>
          <div style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text)', letterSpacing: '-0.01em' }}>
            Authorize {formattedApp}
          </div>
        </div>
        <span
          style={{
            padding: '2px 8px',
            borderRadius: '6px',
            fontSize: '11px',
            fontWeight: 600,
            background: 'var(--surface-2)',
            border: '1px solid var(--hairline)',
            color: 'var(--text-dim)',
          }}
        >
          Integration
        </span>
      </div>
      <div style={{ fontSize: '13.5px', color: 'var(--text-dim)', lineHeight: 1.5 }}>
        Click below to complete {formattedApp} authorization in Composio so this tool can run.
      </div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          paddingTop: 12,
          borderTop: '1px solid var(--hairline)',
        }}
      >
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            height: 36,
            padding: '0 16px',
            borderRadius: '10px',
            background: 'var(--accent)',
            color: 'var(--on-accent, #fff)',
            fontSize: '13px',
            fontWeight: 500,
            textDecoration: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          <span>Authorize {formattedApp}</span>
          <Icon name="arrow-up-right" size={13} />
        </a>
      </div>
    </div>
  )
}
