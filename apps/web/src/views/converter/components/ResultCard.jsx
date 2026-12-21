import Icon from '../../../components/Icon.jsx'
import { api } from '../../../api.js'
import { Button as HouseButton } from '../../../components/ui/bento/index.jsx'
import { formatBytes } from '../catalog.js'

/**
 * Unified result card shown after any backend converter job finishes.
 */
export default function ResultCard({
  result,
  originalSize = 0,
  downloadLabel = 'Download',
  onPreview,
}) {
  if (!result) return null

  const deltaPct =
    originalSize > 0 && result.size !== originalSize
      ? Math.round(((result.size - originalSize) / originalSize) * 100)
      : null

  return (
    <div className="fc-result-card">
      <div className="fc-result-card-head">
        <div className="fc-result-card-title">
          <Icon name="check-circle" size={16} />
          <span title={result.filename}>{result.filename}</span>
        </div>
        {typeof result.elapsed_ms === 'number' && (
          <span className="fc-result-card-time">
            {(result.elapsed_ms / 1000).toFixed(2)}s
          </span>
        )}
      </div>

      <div className="fc-result-card-meta">
        <span>Output: {formatBytes(result.size)}</span>
        {deltaPct !== null && (
          <span className={deltaPct < 0 ? 'fc-delta-good' : 'fc-delta-warn'}>
            {deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`}
          </span>
        )}
      </div>

      <div className="fc-result-card-actions">
        {onPreview && (
          <HouseButton
            type="button"
            className="fc-btn fc-btn-secondary"
            onClick={() => onPreview(result)}
          >
            <Icon name="eye" size={14} />
            <span>Preview</span>
          </HouseButton>
        )}
        <a
          href={api.converterDownloadUrl(result.job_id)}
          download={result.filename}
          className="fc-btn fc-btn-success"
        >
          <Icon name="download" size={14} />
          <span>{downloadLabel}</span>
        </a>
      </div>
    </div>
  )
}
