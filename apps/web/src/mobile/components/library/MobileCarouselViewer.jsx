import { useEffect, useRef, useState } from 'react'
import { AuthorizedSlideImg, prefetchMobileSlide } from '../../thumbnailLoader.jsx'

/**
 * Shared mobile multi-slide carousel viewer with swipe navigation, arrows,
 * pill counter, pagination dots, adjacent slide prefetching, and blurred ambient backdrop.
 */
export default function MobileCarouselViewer({
  slides = [],
  title = '',
  height,
  aspectRatio = '4 / 5',
  maxHeight = '58vh',
  borderRadius = 24,
}) {
  const [activeSlide, setActiveSlide] = useState(0)
  const swipeXRef = useRef(null)

  useEffect(() => {
    setActiveSlide(0)
  }, [slides?.length, title])

  useEffect(() => {
    if (!slides || slides.length <= 1) return
    const next = slides[activeSlide + 1]
    const prev = slides[activeSlide - 1]
    if (next?.url) prefetchMobileSlide(next.url, next.remoteUrl)
    if (prev?.url) prefetchMobileSlide(prev.url, prev.remoteUrl)
  }, [activeSlide, slides])

  if (!Array.isArray(slides) || slides.length <= 1) return null
  const safeIndex = Math.min(slides.length - 1, Math.max(0, activeSlide))
  const current = slides[safeIndex]

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        ...(height ? { height } : { aspectRatio, maxHeight }),
        borderRadius,
        overflow: 'hidden',
        background: 'linear-gradient(160deg, #141724 0%, #0d0f14 100%)',
        touchAction: 'pan-y',
        userSelect: 'none',
        WebkitUserSelect: 'none',
      }}
      onTouchStart={(e) => {
        if (e.touches?.length === 1) {
          swipeXRef.current = e.touches[0].clientX
        }
      }}
      onTouchEnd={(e) => {
        if (swipeXRef.current == null) return
        const endX = e.changedTouches?.[0]?.clientX
        if (typeof endX !== 'number') {
          swipeXRef.current = null
          return
        }
        const dx = endX - swipeXRef.current
        swipeXRef.current = null
        if (Math.abs(dx) >= 36) {
          if (dx < 0) setActiveSlide((prev) => Math.min(slides.length - 1, prev + 1))
          else setActiveSlide((prev) => Math.max(0, prev - 1))
        }
      }}
    >
      {/* Ambient blurred fill behind slide so margins never look flat or black */}
      <AuthorizedSlideImg
        key={`bg-${current?.url}`}
        src={current?.url}
        fallbackSrc={current?.remoteUrl}
        alt=""
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          filter: 'blur(24px) brightness(0.55) saturate(1.15)',
          transform: 'scale(1.12)',
          pointerEvents: 'none',
        }}
      />

      <AuthorizedSlideImg
        key={`fg-${current?.url}`}
        src={current?.url}
        fallbackSrc={current?.remoteUrl}
        alt={`${title || 'Slide'} (${safeIndex + 1} of ${slides.length})`}
        style={{
          position: 'relative',
          zIndex: 1,
          width: '100%',
          height: '100%',
          objectFit: 'contain',
          display: 'block',
        }}
      />

      {safeIndex > 0 && (
        <button
          type="button"
          aria-label="Previous slide"
          className="libi-glass-dark"
          onClick={(e) => {
            e.stopPropagation()
            setActiveSlide((prev) => Math.max(0, prev - 1))
          }}
          style={{
            position: 'absolute',
            left: 12,
            top: '50%',
            transform: 'translateY(-50%)',
            width: 38,
            height: 38,
            borderRadius: 19,
            border: 0,
            color: '#fff',
            fontSize: 22,
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            zIndex: 4,
          }}
        >
          ‹
        </button>
      )}

      {safeIndex < slides.length - 1 && (
        <button
          type="button"
          aria-label="Next slide"
          className="libi-glass-dark"
          onClick={(e) => {
            e.stopPropagation()
            setActiveSlide((prev) => Math.min(slides.length - 1, prev + 1))
          }}
          style={{
            position: 'absolute',
            right: 12,
            top: '50%',
            transform: 'translateY(-50%)',
            width: 38,
            height: 38,
            borderRadius: 19,
            border: 0,
            color: '#fff',
            fontSize: 22,
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            zIndex: 4,
          }}
        >
          ›
        </button>
      )}

      <span
        className="libi-glass-dark"
        style={{
          position: 'absolute',
          right: 12,
          top: 12,
          padding: '4px 10px',
          borderRadius: 12,
          color: '#fff',
          fontSize: 12,
          fontWeight: 700,
          zIndex: 4,
        }}
      >
        {safeIndex + 1} / {slides.length}
      </span>

      <div
        style={{
          position: 'absolute',
          bottom: 12,
          left: '50%',
          transform: 'translateX(-50%)',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '5px 10px',
          borderRadius: 999,
          background: 'rgba(13, 15, 20, 0.55)',
          backdropFilter: 'blur(8px)',
          zIndex: 4,
        }}
      >
        {slides.slice(0, 12).map((_, idx) => (
          <button
            key={idx}
            type="button"
            aria-label={`Slide ${idx + 1}`}
            onClick={(e) => {
              e.stopPropagation()
              setActiveSlide(idx)
            }}
            style={{
              width: idx === safeIndex ? 16 : 6,
              height: 6,
              borderRadius: 999,
              border: 0,
              padding: 0,
              background: idx === safeIndex ? '#fff' : 'rgba(255,255,255,0.42)',
              cursor: 'pointer',
              transition: 'all 0.2s ease',
            }}
          />
        ))}
        {slides.length > 12 && (
          <span style={{ color: '#fff', fontSize: 10, fontWeight: 700, marginLeft: 2 }}>
            +{slides.length - 12}
          </span>
        )}
      </div>
    </div>
  )
}

