import { useEffect, useRef, useState } from 'react'
import { usePhoneHub } from './PhoneHubContext.jsx'
import { Icon } from './PhoneHubIcons.jsx'

export default function ClipCard({ clip, compact = false }) {
  const { togglePinClip, copyClip } = usePhoneHub()
  const [copied, setCopied] = useState(false)
  const timerRef = useRef(null)

  useEffect(() => () => { if (timerRef.current) window.clearTimeout(timerRef.current) }, [])

  const handleCopy = async () => {
    const ok = await copyClip(clip)
    if (ok !== false) {
      setCopied(true)
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setCopied(false), 1400)
    }
  }

  return (
    <article className={`phx-clip${compact ? ' is-compact' : ''}`}>
      <div className="phx-clh">
        <span className="phx-kt">{clip.kind}</span>
        <button
          type="button"
          className="phx-ib is-sm"
          aria-label={clip.pinned ? 'Unpin clip' : 'Pin clip'}
          aria-pressed={clip.pinned}
          title={clip.pinned ? 'Unpin' : 'Pin'}
          onClick={() => togglePinClip(clip.id)}
        >
          <Icon name="pin" size={14} />
        </button>
      </div>
      <p className="phx-ctx">{clip.text}</p>
      <div className="phx-clf">
        <span className="phx-mut">{clip.source}{clip.timeLabel ? `, ${clip.timeLabel}` : ''}</span>
        <button type="button" className="phx-lnk" onClick={handleCopy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </article>
  )
}
