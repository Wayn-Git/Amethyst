import { useState, useRef, useEffect, useCallback } from 'react'
import { openUrl } from '../../../api.js'

/**
 * Native-feeling Reel Video Player for vertical videos (Instagram Reels, TikToks, Shorts).
 * Provides tap-to-pause with center ripple/indicator, mute toggle pill, progress bar,
 * and direct "Open in App" button without ugly web iframe chrome.
 */
export default function NativeReelPlayer({
  src,
  poster = null,
  isVertical = true,
  url = null,
  title = '',
  onExit,
}) {
  const videoRef = useRef(null)
  const [isPlaying, setIsPlaying] = useState(true)
  const [isMuted, setIsMuted] = useState(false)
  const [progress, setProgress] = useState(0)
  const [showCenterIcon, setShowCenterIcon] = useState(false)
  const [centerIconState, setCenterIconState] = useState('play')
  const iconTimerRef = useRef(null)

  // Handle play / pause toggle
  const togglePlay = useCallback((e) => {
    e?.stopPropagation()
    const video = videoRef.current
    if (!video) return

    if (video.paused) {
      video.play().then(() => {
        setIsPlaying(true)
        setCenterIconState('play')
        triggerCenterFeedback()
      }).catch(() => {})
    } else {
      video.pause()
      setIsPlaying(false)
      setCenterIconState('pause')
      triggerCenterFeedback()
    }
  }, [])

  const triggerCenterFeedback = () => {
    setShowCenterIcon(true)
    if (iconTimerRef.current) clearTimeout(iconTimerRef.current)
    iconTimerRef.current = setTimeout(() => {
      setShowCenterIcon(false)
    }, 650)
  }

  // Handle mute toggle
  const toggleMute = useCallback((e) => {
    e?.stopPropagation()
    const video = videoRef.current
    if (!video) return
    const next = !video.muted
    video.muted = next
    setIsMuted(next)
  }, [])

  // Progress updater
  const handleTimeUpdate = useCallback(() => {
    const video = videoRef.current
    if (!video || !video.duration) return
    const pct = (video.currentTime / video.duration) * 100
    setProgress(pct)
  }, [])

  // Open original link in Instagram app or browser
  const handleOpenOriginal = useCallback((e) => {
    e?.stopPropagation()
    if (!url) return
    openUrl(url)
  }, [url])

  useEffect(() => {
    return () => {
      if (iconTimerRef.current) clearTimeout(iconTimerRef.current)
    }
  }, [])

  return (
    <div
      onClick={togglePlay}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        background: '#000',
        borderRadius: isVertical ? 28 : 24,
        overflow: 'hidden',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
      }}
    >
      {/* Native HTML5 Video Element */}
      <video
        ref={videoRef}
        src={src}
        poster={poster || undefined}
        autoPlay
        playsInline
        loop
        muted={isMuted}
        onTimeUpdate={handleTimeUpdate}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        style={{
          width: '100%',
          height: '100%',
          objectFit: isVertical ? 'cover' : 'contain',
          display: 'block',
          background: '#000',
        }}
      />

      {/* Center Animated Play/Pause Feedback (Instagram style) */}
      {showCenterIcon && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
            zIndex: 15,
          }}
        >
          <div
            style={{
              width: 72,
              height: 72,
              borderRadius: 36,
              background: 'rgba(0, 0, 0, 0.65)',
              backdropFilter: 'blur(12px)',
              WebkitBackdropFilter: 'blur(12px)',
              border: '1px solid rgba(255, 255, 255, 0.2)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#FFFFFF',
              boxShadow: '0 8px 32px rgba(0, 0, 0, 0.5)',
              animation: 'amethystPopFade 0.65s cubic-bezier(0.16, 1, 0.3, 1) forwards',
            }}
          >
            {centerIconState === 'pause' ? (
              <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor">
                <rect x="6" y="4" width="4" height="16" rx="2" />
                <rect x="14" y="4" width="4" height="16" rx="2" />
              </svg>
            ) : (
              <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" style={{ marginLeft: 3 }}>
                <path d="M5 3.868v16.264c0 .858.956 1.37 1.674.903l13.136-8.132a1.06 1.06 0 000-1.806L6.674 2.965C5.956 2.497 5 3.01 5 3.868z" />
              </svg>
            )}
          </div>
        </div>
      )}

      {/* Top Bar Chrome */}
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          padding: '12px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: 'linear-gradient(to bottom, rgba(0,0,0,0.65) 0%, rgba(0,0,0,0) 100%)',
          zIndex: 20,
          pointerEvents: 'auto',
        }}
      >
        {url ? (
          <button
            type="button"
            onClick={handleOpenOriginal}
            style={{
              height: 32,
              padding: '0 12px',
              borderRadius: 16,
              border: '1px solid rgba(255, 255, 255, 0.25)',
              background: 'rgba(0, 0, 0, 0.45)',
              backdropFilter: 'blur(10px)',
              WebkitBackdropFilter: 'blur(10px)',
              color: '#FFFFFF',
              fontSize: 12,
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              cursor: 'pointer',
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
            </svg>
            <span>Instagram</span>
          </button>
        ) : <div />}

        {onExit && (
          <button
            type="button"
            aria-label="Exit video player"
            onClick={(e) => {
              e.stopPropagation()
              onExit()
            }}
            style={{
              width: 34,
              height: 34,
              borderRadius: 17,
              border: '1px solid rgba(255, 255, 255, 0.2)',
              background: 'rgba(0, 0, 0, 0.5)',
              backdropFilter: 'blur(10px)',
              WebkitBackdropFilter: 'blur(10px)',
              color: '#FFFFFF',
              fontSize: 16,
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            ✕
          </button>
        )}
      </div>

      {/* Bottom Bar Controls: Mute Toggle + Progress Bar */}
      <div
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          background: 'linear-gradient(to top, rgba(0,0,0,0.65) 0%, rgba(0,0,0,0) 100%)',
          zIndex: 20,
          pointerEvents: 'auto',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          {/* Mute / Unmute pill button */}
          <button
            type="button"
            onClick={toggleMute}
            style={{
              height: 30,
              padding: '0 10px',
              borderRadius: 15,
              border: '1px solid rgba(255, 255, 255, 0.2)',
              background: 'rgba(0, 0, 0, 0.55)',
              backdropFilter: 'blur(10px)',
              WebkitBackdropFilter: 'blur(10px)',
              color: '#FFFFFF',
              fontSize: 12,
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              cursor: 'pointer',
            }}
          >
            {isMuted ? (
              <>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M11 5L6 9H2v6h4l5 4V5z" />
                  <line x1="23" y1="9" x2="17" y2="15" />
                  <line x1="17" y1="9" x2="23" y2="15" />
                </svg>
                <span>Muted</span>
              </>
            ) : (
              <>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M11 5L6 9H2v6h4l5 4V5z" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />
                </svg>
                <span>Sound</span>
              </>
            )}
          </button>
        </div>

        {/* Slim progress bar along bottom */}
        <div
          style={{
            position: 'relative',
            width: '100%',
            height: 3,
            borderRadius: 1.5,
            background: 'rgba(255, 255, 255, 0.25)',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              height: '100%',
              width: `${Math.min(100, Math.max(0, progress))}%`,
              background: '#FFFFFF',
              borderRadius: 1.5,
              transition: 'width 0.1s linear',
            }}
          />
        </div>
      </div>
    </div>
  )
}

