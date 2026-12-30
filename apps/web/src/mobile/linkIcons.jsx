import React, { useState } from 'react'
export {
  extractYoutubeId,
  getYoutubeThumbnail,
  extractInstagramShortcode,
  extractTikTokId,
  getCleanDomain,
  getLinkPlatform,
  resolveInstantThumbnail,
} from './linkPlatform.js'
import { getLinkPlatform } from './linkPlatform.js'

/**
 * Real Website Link Icon component with accurate brand SVGs and live Google favicon resolution.
 */
export function RealLinkIcon({ url, explicitType = null, size = 24, style = {} }) {
  const meta = getLinkPlatform(url, explicitType)
  const [favError, setFavError] = useState(false)

  // Instagram SVG
  if (meta.platform === 'instagram') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: '#C13584', ...style }}>
        <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
        <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
        <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
      </svg>
    )
  }

  // YouTube SVG
  if (meta.platform === 'youtube') {
    return (
      <svg width={Math.round(size * 1.15)} height={size} viewBox="0 0 26 20" aria-hidden="true" style={style}>
        <rect width="26" height="20" rx="5" fill="#E32D2D" />
        <path d="M10.5 6l6 4-6 4z" fill="#fff" />
      </svg>
    )
  }

  // X / Twitter SVG
  if (meta.platform === 'x') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={{ color: '#151517', ...style }}>
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
      </svg>
    )
  }

  // TikTok SVG
  if (meta.platform === 'tiktok') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={{ color: '#000000', ...style }}>
        <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64c.298-.002.595.042.88.13V9.4a6.33 6.33 0 0 0-1-.08A6.34 6.34 0 0 0 3 15.66a6.34 6.34 0 0 0 10.86 4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1.04-.52 4.8 4.8 0 0 1-1.28-1.4z" />
      </svg>
    )
  }

  // Reddit SVG
  if (meta.platform === 'reddit') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={{ color: '#FF4500', ...style }}>
        <circle cx="12" cy="12" r="10" />
        <path d="M17 11.5a1.5 1.5 0 0 0-2.5-1.1c-.8-.5-1.9-.8-3.1-.9l.6-2.9 2 .4a1 1 0 1 0 .2-.6l-2.4-.5a.4.4 0 0 0-.4.3l-.8 3.6c-1.3.1-2.4.4-3.2.9a1.5 1.5 0 1 0-1.2 2.4c0 .3 0 .6.1.9 0 2.2 2.3 4 5.2 4s5.2-1.8 5.2-4c0-.3 0-.6-.1-.9a1.5 1.5 0 0 0 .3-1.6zm-7.5.5a1 1 0 1 1-1 1 1 1 0 0 1 1-1zm5 4.2c-.8.8-2.2.8-2.5.8s-1.7 0-2.5-.8a.3.3 0 0 1 .4-.4c.6.6 1.7.6 2.1.6s1.5 0 2.1-.6a.3.3 0 1 1 .4.4zm-.2-3.2a1 1 0 1 1 1-1 1 1 0 0 1-1 1z" fill="#fff" />
      </svg>
    )
  }

  // GitHub SVG
  if (meta.platform === 'github') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={{ color: '#24292E', ...style }}>
        <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z" />
      </svg>
    )
  }

  // Spotify SVG
  if (meta.platform === 'spotify') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" style={{ color: '#1DB954', ...style }}>
        <path d="M12 2C6.477 2 2 6.477 2 12s4.477 10 10 10 10-4.477 10-10S17.523 2 12 2zm4.586 14.424c-.18.295-.563.387-.857.207-2.35-1.435-5.308-1.76-8.794-.963-.335.077-.67-.133-.746-.469-.077-.334.132-.67.467-.747 3.812-.871 7.08-.504 9.723 1.115.294.18.386.563.207.857zm1.224-2.72c-.226.367-.706.482-1.072.257-2.69-1.653-6.79-2.131-9.97-1.165-.413.125-.85-.108-.975-.521-.125-.413.108-.85.52-9.75 3.633-1.102 8.163-.568 11.24 1.324.366.225.48.705.257 1.072zm.105-2.835C14.692 8.95 9.375 8.775 6.297 9.71c-.494.15-1.016-.129-1.166-.623-.15-.494.13-1.015.623-1.165 3.532-1.072 9.404-.866 13.115 1.338.445.264.59.838.327 1.282-.264.443-.838.59-1.281.327z" />
      </svg>
    )
  }

  // Type-specific inline icons (offline-safe & works when no favicon/URL exists)
  const t = String(explicitType || meta.platform || '').toLowerCase()
  const typeColor = meta.iconColor || '#0A55C4'

  if (!meta.faviconUrl || favError) {
    if (['mod', 'shader', 'plugin', 'extension', 'library', 'repo'].includes(t)) {
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: typeColor, ...style }}>
          <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
          <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
          <line x1="12" y1="22.08" x2="12" y2="12" />
        </svg>
      )
    }
    if (['tool', 'app', 'workflow', 'software', 'framework', 'technique'].includes(t)) {
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: typeColor, ...style }}>
          <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
        </svg>
      )
    }
    if (['book', 'paper', 'article', 'course'].includes(t)) {
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: typeColor, ...style }}>
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
        </svg>
      )
    }
    if (['movie', 'film', 'show', 'series', 'video'].includes(t)) {
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: typeColor, ...style }}>
          <rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18" />
          <line x1="7" y1="2" x2="7" y2="22" />
          <line x1="17" y1="2" x2="17" y2="22" />
          <line x1="2" y1="12" x2="22" y2="12" />
        </svg>
      )
    }
    if (t === 'game') {
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: typeColor, ...style }}>
          <line x1="6" y1="12" x2="10" y2="12" />
          <line x1="8" y1="10" x2="8" y2="14" />
          <line x1="15" y1="13" x2="15.01" y2="13" />
          <line x1="18" y1="11" x2="18.01" y2="11" />
          <rect x="2" y="6" width="20" height="12" rx="2" />
        </svg>
      )
    }
    if (['place', 'restaurant', 'cafe'].includes(t)) {
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: typeColor, ...style }}>
          <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
          <circle cx="12" cy="10" r="3" />
        </svg>
      )
    }
    if (['product', 'hardware', 'gear', 'gadget'].includes(t)) {
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: typeColor, ...style }}>
          <path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" />
          <line x1="3" y1="6" x2="21" y2="6" />
          <path d="M16 10a4 4 0 0 1-8 0" />
        </svg>
      )
    }
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: typeColor, ...style }}>
        <circle cx="12" cy="12" r="10" />
        <line x1="2" y1="12" x2="22" y2="12" />
        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
      </svg>
    )
  }

  // Live Favicon lookup via Google's high-res favicon service
  return (
    <img
      src={meta.faviconUrl}
      alt=""
      width={size}
      height={size}
      style={{
        borderRadius: 5,
        objectFit: 'contain',
        display: 'block',
        ...style,
      }}
      onError={() => setFavError(true)}
    />
  )
}
