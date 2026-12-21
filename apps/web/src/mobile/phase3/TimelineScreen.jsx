import { useEffect, useMemo, useState } from 'react'
import { Clipboard, Clock, FileText, Image as ImageIcon, MessageSquare, Phone, Search, Trash2, Video, X } from 'lucide-react'
import AppButton from '../../components/ui/AppButton.jsx'
import { Input } from '../../components/ui/input.tsx'
import { TIMELINE_RETENTION_DAYS } from './phase3Data.js'
import { Phase3Segmented, Phase3SkyShell } from './Phase3Chrome.jsx'

function EventIcon({ icon }) {
  if (icon === 'cam') return <Video size={18} strokeWidth={1.8} />
  if (icon === 'clip') return <Clipboard size={18} strokeWidth={1.8} />
  if (icon === 'call') return <Phone size={18} strokeWidth={1.8} />
  if (icon === 'img') return <ImageIcon size={18} strokeWidth={1.8} />
  if (icon === 'msg') return <MessageSquare size={18} strokeWidth={1.8} />
  return <FileText size={18} strokeWidth={1.8} />
}

export default function TimelineScreen({
  events = [],
  onBack,
  onOpenEventTarget,
  onRequestClearTimeline,
}) {
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [tab, setTab] = useState('all')
  const [detailEvent, setDetailEvent] = useState(null)

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim().toLowerCase()), 120)
    return () => clearTimeout(t)
  }, [query])

  const filtered = useMemo(() => {
    return events.filter((ev) => {
      if (tab !== 'all' && ev.type !== tab) return false
      if (!debounced) return true
      return `${ev.title} ${ev.detail} ${ev.device}`.toLowerCase().includes(debounced)
    })
  }, [events, tab, debounced])

  const subtitle = `${events.length} events, searchable on this phone`

  return (
    <Phase3SkyShell
      title="Timeline"
      subtitle={subtitle}
      onBack={onBack}
      screenName="timeline"
      rightAction={
        events.length > 0 ? (
          <AppButton
            variant="plain"
            className="m2-icon-btn"
            aria-label="Clear timeline"
            onClick={() => onRequestClearTimeline(events.length)}
          >
            <Trash2 size={18} strokeWidth={1.8} />
          </AppButton>
        ) : (
          <span className="m3-header-spacer" aria-hidden="true" />
        )
      }
    >
      <div className="m3-search-wrap">
        <Input
          className="m2-input m3-shell-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search timeline"
          aria-label="Search timeline"
          style={{ paddingRight: query ? 48 : 16 }}
        />
        {query && (
          <AppButton
            variant="plain"
            className="m3-search-clear"
            aria-label="Clear timeline search"
            onClick={() => {
              setQuery('')
              setDebounced('')
            }}
          >
            <X size={16} strokeWidth={2} />
          </AppButton>
        )}
      </div>

      <Phase3Segmented
        label="Timeline filter"
        value={tab}
        onChange={setTab}
        options={[
          { id: 'all', label: 'All' },
          { id: 'files', label: 'Files' },
          { id: 'clipboard', label: 'Clipboard' },
          { id: 'calls', label: 'Calls' },
        ]}
      />

      {events.length === 0 ? (
        <div className="m2-group m3-group" style={{ padding: 22, textAlign: 'center' }}>
          <Clock size={24} strokeWidth={1.8} color="#5B6270" style={{ margin: '0 auto 8px' }} />
          <p style={{ fontSize: 15, fontWeight: 600 }}>No timeline events</p>
          <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
            Activity between your phone and PC appears here for {TIMELINE_RETENTION_DAYS} days.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="m2-group m3-group" style={{ padding: 22, textAlign: 'center' }}>
          <Search size={24} strokeWidth={1.8} color="#5B6270" style={{ margin: '0 auto 8px' }} />
          <p style={{ fontSize: 15, fontWeight: 600 }}>No matching events</p>
          <p style={{ fontSize: 12, color: '#5B6270', marginTop: 4 }}>
            Try another keyword or clear your filter.
          </p>
        </div>
      ) : (
        <>
          <h2 className="m2-section-h2">Today and earlier</h2>
          <div className="m2-group m3-group">
            {filtered.map((ev) => (
              <AppButton
                key={ev.id}
                variant="plain"
                className="m3-row-btn"
                onClick={() => {
                  const handled = onOpenEventTarget?.(ev)
                  if (!handled) setDetailEvent(ev)
                }}
              >
                <span className="m2-row-ic">
                  <EventIcon icon={ev.icon} />
                </span>
                <span className="m2-row-copy">
                  <b>{ev.title}</b>
                  <span>{ev.detail}</span>
                </span>
                <span className="m3-tabular" style={{ fontSize: 12, color: '#5B6270', flex: 'none' }}>
                  {ev.timeLabel}
                </span>
              </AppButton>
            ))}
          </div>
          <p style={{ fontSize: 12, color: '#5B6270', padding: '0 2px' }}>
            Metadata stored locally for {TIMELINE_RETENTION_DAYS} days. Sensitive clips and message bodies are never stored.
          </p>
        </>
      )}

      {detailEvent && (
        <div className="m3-sheet-backdrop" role="dialog" aria-modal="true" aria-label={detailEvent.title}>
          <div className="m3-modal-sheet">
            <h2 className="m2-section-h2">{detailEvent.title}</h2>
            <p style={{ fontSize: 13, color: '#5B6270' }}>
              {detailEvent.detail} · {detailEvent.device} · {detailEvent.timeLabel}
            </p>
            <AppButton variant="plain" className="m3-btn m3-btn--primary" onClick={() => setDetailEvent(null)}>
              Done
            </AppButton>
          </div>
        </div>
      )}
    </Phase3SkyShell>
  )
}

