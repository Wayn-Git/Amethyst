import { useCallback, useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'

export default function QrScanner({
  onScan,
  onError,
  onCancel,
  inline = false,
  showReticle = true,
  torch = false,
  onTorchSupport,
}) {
  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const [errorMsg, setErrorMsg] = useState(null)
  const [cameraReady, setCameraReady] = useState(false)
  const streamRef = useRef(null)
  const animFrameRef = useRef(null)
  const torchSupportedRef = useRef(false)
  const onScanRef = useRef(onScan)
  const onErrorRef = useRef(onError)
  const onTorchSupportRef = useRef(onTorchSupport)
  const torchRef = useRef(torch)
  onScanRef.current = onScan
  onErrorRef.current = onError
  onTorchSupportRef.current = onTorchSupport
  torchRef.current = torch

  const stop = useCallback(() => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current)
      animFrameRef.current = null
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop()
        } catch {}
      })
      streamRef.current = null
    }
  }, [])

  // Apply torch state when prop changes
  useEffect(() => {
    if (!streamRef.current) return
    const track = streamRef.current.getVideoTracks()?.[0]
    if (track && 'applyConstraints' in track && torchSupportedRef.current) {
      track.applyConstraints({ advanced: [{ torch: Boolean(torch) }] }).catch(() => {})
    }
  }, [torch])

  useEffect(() => {
    let cancelled = false
    let isProcessing = false
    let lastScanTime = 0
    const SCAN_THROTTLE_MS = 35

    const run = async () => {
      if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
        try {
          await window.Capacitor.Plugins?.NativePhone?.requestFeaturePermissions?.({
            which: 'camera',
            reason: 'Camera access is needed to scan the pairing QR code on your PC.',
          })
        } catch {}
      }

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) {
          const isHttp = typeof window !== 'undefined' && window.isSecureContext === false
          const err = new Error(
            isHttp
              ? 'Camera requires HTTPS or localhost on mobile browsers.'
              : 'Camera access is not supported on this device.'
          )
          err.code = isHttp ? 'INSECURE_CONTEXT' : 'UNSUPPORTED'
          setErrorMsg(err.message)
          onErrorRef.current?.(err)
        }
        return
      }

      let stream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { min: 640, ideal: 1280, max: 1920 },
            height: { min: 480, ideal: 720, max: 1080 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        })
      } catch (err) {
        if (!cancelled) {
          const isDenied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
          const customErr = new Error(
            isDenied
              ? 'Camera access was declined. Please allow camera permissions to scan the pairing QR code.'
              : 'No camera available on this device.'
          )
          customErr.code = isDenied ? 'PERMISSION_DENIED' : 'NO_CAMERA'
          customErr.original = err
          setErrorMsg(customErr.message)
          onErrorRef.current?.(customErr)
        }
        return
      }

      if (cancelled) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      streamRef.current = stream

      const track = stream.getVideoTracks()?.[0]
      if (track) {
        try {
          const caps = track.getCapabilities?.() || {}
          if (caps.torch) {
            torchSupportedRef.current = true
            onTorchSupportRef.current?.(true)
            if (torchRef.current) {
              track.applyConstraints({ advanced: [{ torch: true }] }).catch(() => {})
            }
          }
          if (caps.focusMode?.includes('continuous')) {
            track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {})
          }
        } catch {}
      }

      const video = videoRef.current
      if (video) {
        video.srcObject = stream
        video.setAttribute('playsinline', 'true')
        const markReady = () => {
          if (!cancelled) setCameraReady(true)
        }
        video.onloadeddata = markReady
        video.oncanplay = markReady
        video.onplaying = markReady
        try {
          await video.play()
          markReady()
        } catch {}
      }

      // Check native BarcodeDetector
      let detector = null
      if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
        try {
          detector = new window.BarcodeDetector({ formats: ['qr_code'] })
        } catch {
          detector = null
        }
      }

      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      canvasRef.current = canvas

      let frameCount = 0
      const loop = async () => {
        if (cancelled) return

        const now = Date.now()
        const videoEl = videoRef.current

        if (
          !isProcessing &&
          now - lastScanTime >= 16 &&
          videoEl &&
          videoEl.readyState >= 2 &&
          videoEl.videoWidth > 0 &&
          videoEl.videoHeight > 0
        ) {
          isProcessing = true
          lastScanTime = now
          frameCount += 1
          const inversionMode = frameCount % 3 === 0 ? 'attemptBoth' : 'dontInvert'
          let detectedValue = null

          // Pass 1: Hardware-accelerated BarcodeDetector
          if (detector) {
            try {
              const results = await detector.detect(videoEl)
              if (results && results.length > 0) {
                const found = results.find((r) => r.rawValue)?.rawValue
                if (found) detectedValue = found
              }
            } catch {
              // BarcodeDetector fallback to canvas
            }
          }

          // Pass 2: Downsampled full frame (detects code anywhere in view)
          if (!detectedValue && ctx) {
            try {
              const vw = videoEl.videoWidth
              const vh = videoEl.videoHeight

              const scale = Math.min(1, 640 / Math.max(vw, vh))
              const fw = Math.round(vw * scale)
              const fh = Math.round(vh * scale)

              if (canvas.width !== fw || canvas.height !== fh) {
                canvas.width = fw
                canvas.height = fh
              }
              ctx.drawImage(videoEl, 0, 0, fw, fh)
              const fullImg = ctx.getImageData(0, 0, fw, fh)
              const fullDecoded = jsQR(fullImg.data, fw, fh, {
                inversionAttempts: inversionMode,
              })

              if (fullDecoded?.data) {
                detectedValue = fullDecoded.data
              } else {
                // Pass 3: Reticle-aligned high-res crop (for distant or small codes)
                const cropDim = Math.min(vw, vh) * 0.65
                const sx = Math.max(0, Math.floor((vw - cropDim) / 2))
                const sy = Math.max(0, Math.floor((vh - cropDim) * 0.35))
                const roiSize = Math.min(Math.max(Math.round(cropDim), 320), 640)

                canvas.width = roiSize
                canvas.height = roiSize
                ctx.drawImage(videoEl, sx, sy, cropDim, cropDim, 0, 0, roiSize, roiSize)

                const roiImg = ctx.getImageData(0, 0, roiSize, roiSize)
                const roiDecoded = jsQR(roiImg.data, roiSize, roiSize, {
                  inversionAttempts: inversionMode,
                })
                if (roiDecoded?.data) {
                  detectedValue = roiDecoded.data
                }
              }
            } catch {
              // Ignore frame decode glitch
            }
          }

          isProcessing = false

          if (detectedValue && !cancelled) {
            cancelled = true
            // Instant haptic feedback
            if (typeof navigator !== 'undefined' && navigator.vibrate) {
              try {
                navigator.vibrate([40])
              } catch {}
            }
            stop()
            onScanRef.current?.(detectedValue)
            return
          }
        }

        if (!cancelled) {
          animFrameRef.current = requestAnimationFrame(loop)
        }
      }

      animFrameRef.current = requestAnimationFrame(loop)
    }

    run()

    return () => {
      cancelled = true
      stop()
    }
  }, [stop])

  if (inline) {
    return (
      <div style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'hidden', background: showReticle ? '#0a0d14' : 'transparent' }}>
        <video
          ref={videoRef}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            position: 'absolute',
            inset: 0,
            opacity: cameraReady ? 1 : 0,
            transition: 'opacity 0.18s ease-out',
            willChange: 'opacity',
          }}
          playsInline
          muted
          autoPlay
        />
        {/* Reticle brackets matching OnbScan.dc.html */}
        {showReticle ? (
          <>
            <div
              style={{
                position: 'absolute',
                top: 'calc(max(48px, env(safe-area-inset-top, 24px)) + 148px)',
                left: '50%',
                transform: 'translateX(-50%)',
                width: 260,
                height: 260,
                pointerEvents: 'none',
                zIndex: 2,
              }}
              aria-hidden="true"
            >
              <div style={{ position: 'absolute', inset: 0, borderRadius: 28, background: 'rgba(255,255,255,0.06)', overflow: 'hidden' }}>
                <i className="scanline" />
              </div>
              <svg style={{ position: 'absolute', top: -6, left: -6 }} width="44" height="44" viewBox="0 0 44 44" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round">
                <path d="M4 28V12a8 8 0 018-8h16" />
              </svg>
              <svg style={{ position: 'absolute', top: -6, right: -6, transform: 'rotate(90deg)' }} width="44" height="44" viewBox="0 0 44 44" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round">
                <path d="M4 28V12a8 8 0 018-8h16" />
              </svg>
              <svg style={{ position: 'absolute', bottom: -6, right: -6, transform: 'rotate(180deg)' }} width="44" height="44" viewBox="0 0 44 44" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round">
                <path d="M4 28V12a8 8 0 018-8h16" />
              </svg>
              <svg style={{ position: 'absolute', bottom: -6, left: -6, transform: 'rotate(270deg)' }} width="44" height="44" viewBox="0 0 44 44" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round">
                <path d="M4 28V12a8 8 0 018-8h16" />
              </svg>
              <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#5E6068', opacity: 0.6 }}>
                <svg width="72" height="72" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="4" y="4" width="6" height="6" rx="1" />
                  <rect x="14" y="4" width="6" height="6" rx="1" />
                  <rect x="4" y="14" width="6" height="6" rx="1" />
                  <path d="M14 14h3v3M20 14v.01M14 20h.01M17 20h3v-3" />
                </svg>
              </div>
            </div>

            <div
              style={{
                position: 'absolute',
                top: 'calc(max(48px, env(safe-area-inset-top, 24px)) + 430px)',
                left: 0,
                right: 0,
                textAlign: 'center',
                fontSize: 17,
                fontWeight: 600,
                color: errorMsg ? '#f87171' : '#ffffff',
                textShadow: '0 1px 4px rgba(0,0,0,0.8)',
                zIndex: 3,
                padding: '0 20px',
              }}
            >
              {errorMsg || 'Point at the code on your PC'}
            </div>
          </>
        ) : null}
      </div>
    )
  }

  return (
    <div className="qr-scan">
      <div className="qr-scan-frame">
        <video ref={videoRef} className="qr-scan-video" playsInline muted autoPlay />
        <div className="qr-scan-reticle" aria-hidden="true" />
      </div>
      <p className="qr-scan-hint" style={{ color: errorMsg ? '#ef4444' : '#141414', opacity: errorMsg ? 1 : 0.75 }}>
        {errorMsg || 'Point this at the code on your computer.'}
      </p>
      {onCancel && (
        <div style={{ display: 'flex', gap: 10, width: '100%', justifyContent: 'center', marginTop: 8 }}>
          <button
            type="button"
            style={{
              background: '#111113',
              color: '#fff',
              borderRadius: 999,
              padding: '10px 20px',
              border: 0,
              fontSize: 14,
              fontWeight: 500,
              cursor: 'pointer',
            }}
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  )
}
