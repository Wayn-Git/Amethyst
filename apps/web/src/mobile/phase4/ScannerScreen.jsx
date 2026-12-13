import React, { useState } from 'react'
import { Check, Crop, HelpCircle, RotateCcw, Send, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton'
import { PermissionGateCard } from '../phase3/Phase3Chrome'

/**
 * Document scanner screen (/pc/scanner).
 * Routes scanned pages directly into the Phase 03 transfer queue.
 */
export function ScannerScreen({
  pcName,
  scanner,
  permissions,
  onGrantPermission,
  onUpdateScanner,
  onSendScanToPc,
  onBack,
  onToast,
}) {
  const [showHelp, setShowHelp] = useState(false)
  const camPerm = permissions?.camera || 'prompt'
  const pages = scanner?.pages || []

  const handleCapture = () => {
    if (camPerm !== 'granted') {
      onGrantPermission?.('camera')
      return
    }
    const nextIdx = pages.length + 1
    const nextPage = {
      id: `scan-${Date.now()}`,
      label: `Page ${nextIdx}`,
      edges: scanner.adjustingCorners ? 'Custom crop' : 'Edges aligned',
      sizeBytes: 380000 + nextIdx * 64000,
    }
    onUpdateScanner({
      pages: [...pages, nextPage],
      edgesFound: true,
      adjustingCorners: false,
    })
    onToast?.(`Captured Page ${nextIdx}`)
  }

  const handleRetake = () => {
    if (!pages.length) {
      onToast?.('No captured pages to clear')
      return
    }
    onUpdateScanner({ pages: pages.slice(0, -1) })
    onToast?.('Removed last captured page')
  }

  return (
    <div className="m4-dark-screen" data-screen="scanner">
      <div className="m4-dark-top">
        <AppButton
          variant="plain"
          className="m4-circle-btn"
          aria-label="Close scanner"
          onClick={onBack}
        >
          <X size={20} strokeWidth={2} />
        </AppButton>

        <div className="m4-top-pill">
          <span>
            Scan to {pcName}, {pages.length} {pages.length === 1 ? 'page' : 'pages'}
          </span>
        </div>

        <AppButton
          variant="plain"
          className="m4-circle-btn"
          aria-label="Scanner tips"
          onClick={() => setShowHelp((v) => !v)}
        >
          <HelpCircle size={20} strokeWidth={2} />
        </AppButton>
      </div>

      <div className="m4-viewport-stage">
        {camPerm !== 'granted' ? (
          <div style={{ width: '100%', maxWidth: 340 }}>
            <PermissionGateCard
              title="Camera needed for scanner"
              body="Allow camera access to detect page corners and send scans to your PC."
              denied={camPerm === 'denied'}
              onGrant={() => onGrantPermission?.('camera')}
              onOpenSettings={() =>
                onToast?.('Enable camera in system app settings')
              }
            />
          </div>
        ) : (
          <div className="m4-scan-frame" data-testid="scanner-viewfinder">
            <span className="m4-scan-beam" aria-hidden="true" />
            <span className="m4-corner m4-corner--tl" />
            <span className="m4-corner m4-corner--tr" />
            <span className="m4-corner m4-corner--bl" />
            <span className="m4-corner m4-corner--br" />

            <p className="m4-placeholder-title">
              {scanner.adjustingCorners
                ? 'Adjust the corners'
                : 'Hold steady. Edges are found automatically.'}
            </p>
            <p className="m4-placeholder-sub" style={{ marginTop: 6 }}>
              {pages.length > 0
                ? `${pages.length} captured ${pages.length === 1 ? 'page' : 'pages'} queued for PDF`
                : 'Place document inside the brackets'}
            </p>

            {pages.length > 0 && (
              <div className="m4-scan-pages" style={{ marginTop: 12 }}>
                {pages.map((p) => (
                  <span key={p.id} className="m4-scan-page-chip">
                    <Check size={12} strokeWidth={2.5} style={{ marginRight: 4 }} />
                    {p.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="m4-dark-panel">
        <div className="m4-cam-tools-row">
          <AppButton
            variant="plain"
            className={`m4-torch-btn ${
              scanner.adjustingCorners ? 'm4-torch-btn--active' : ''
            }`}
            onClick={() =>
              onUpdateScanner({ adjustingCorners: !scanner.adjustingCorners })
            }
          >
            <Crop size={15} strokeWidth={2} />
            <span>
              {scanner.adjustingCorners ? 'Lock corners' : 'Adjust corners'}
            </span>
          </AppButton>
          <span style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.72)' }}>
            {scanner.docTitle}
          </span>
        </div>

        <div className="m4-scan-actions">
          <AppButton
            variant="plain"
            className="m4-dark-pill-btn"
            onClick={handleRetake}
          >
            <RotateCcw size={15} strokeWidth={2} />
            <span>Retake</span>
          </AppButton>

          <AppButton
            variant="plain"
            className="m4-dark-pill-btn m4-dark-pill-btn--primary"
            onClick={handleCapture}
          >
            <span>Capture page</span>
          </AppButton>

          <AppButton
            variant="plain"
            className="m4-dark-pill-btn"
            disabled={pages.length === 0}
            onClick={() => onSendScanToPc?.(pages)}
          >
            <Send size={15} strokeWidth={2} />
            <span>Send to PC</span>
          </AppButton>
        </div>
      </div>

      {showHelp && (
        <div
          className="m4-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Scanner tips"
          onClick={() => setShowHelp(false)}
        >
          <div
            className="m4-sheet-card m4-sheet-card--dark"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="m4-sheet-head">
              <h2 className="m4-sheet-title">Document scanner</h2>
              <AppButton
                variant="plain"
                className="m4-circle-btn"
                aria-label="Close help"
                onClick={() => setShowHelp(false)}
              >
                <X size={18} strokeWidth={2} />
              </AppButton>
            </div>
            <p className="m4-placeholder-sub" style={{ textAlign: 'left' }}>
              Capture multiple pages and tap Send to PC. Scans are sent through
              the Phase 03 transfer queue and appear in Files.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
