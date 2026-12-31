import { INK } from './tokens.js'
import { safeHttpUrl } from './entityDedup.js'
import { RealLinkIcon, getLinkPlatform } from '../../linkIcons.jsx'
import { openUrl } from '../../../api.js'

function hostLabel(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '')
  } catch {
    return 'Link'
  }
}

export default function FoundInPostSection({
  foundItems = [],
  savedSourceRefs = null,
  savingAll = false,
  isEnriching = false,
  onNavigateToEntity,
  onOpenLink,
  onSaveAllNotes,
}) {
  if ((!Array.isArray(foundItems) || foundItems.length === 0) && !isEnriching) return null

  const allSaved = Boolean(
    savedSourceRefs &&
    foundItems.every((fi) => fi.source_ref && savedSourceRefs.has(fi.source_ref)),
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '0 2px' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, letterSpacing: '-0.02em', color: INK }}>
            Found in this post
          </h2>
          <span style={{ fontSize: 13, color: '#636366', fontWeight: 600 }}>
            {foundItems.length} {foundItems.length === 1 ? 'thing' : 'things'}
          </span>
        </div>

        {onSaveAllNotes && (
          <button
            type="button"
            disabled={savingAll || allSaved}
            onClick={() => onSaveAllNotes(foundItems)}
            style={{
              height: 30,
              padding: '0 12px',
              borderRadius: 15,
              border: 0,
              background: allSaved ? '#E8F5E9' : '#E4EDFC',
              color: allSaved ? '#1B5E20' : '#0A55C4',
              fontSize: 12,
              fontWeight: 700,
              cursor: savingAll || allSaved ? 'default' : 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            {allSaved ? 'All Saved ✓' : savingAll ? 'Saving…' : 'Save All as Notes'}
          </button>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {isEnriching && (
          <>
            {[0, 1].map((skIdx) => (
              <div
                key={`sk-${skIdx}`}
                className="libi-card"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '12px 14px',
                  borderRadius: 18,
                  background: '#FFFFFF',
                  border: '1px solid rgba(0,0,0,0.06)',
                }}
              >
                <div className="libi-shimmer" style={{ flex: 'none', width: 48, height: 48, borderRadius: 13 }} />
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 7 }}>
                  <div className="libi-shimmer" style={{ height: 11, width: 58, borderRadius: 6 }} />
                  <div className="libi-shimmer" style={{ height: 15, width: skIdx === 0 ? '68%' : '52%', borderRadius: 7 }} />
                  <div className="libi-shimmer" style={{ height: 12, width: '88%', borderRadius: 6 }} />
                </div>
              </div>
            ))}
          </>
        )}
        {foundItems.map((fi, idx) => {
          const typeLabel = String(fi.type || fi.kind || 'item').toUpperCase()
          const summaryText = fi.detail || fi.subtitle || ''
          const specEntries = fi.specs && typeof fi.specs === 'object'
            ? Object.entries(fi.specs).slice(0, 3)
            : []
          const verifiedLinks = (Array.isArray(fi.links) && fi.links.length > 0)
            ? fi.links
                .filter((l) => l && l.url_verified !== false && safeHttpUrl(l.url))
                .map((l) => ({ ...l, url: safeHttpUrl(l.url) }))
                .slice(0, 2)
            : (fi.url_verified !== false && safeHttpUrl(fi.url)
                ? [{ label: hostLabel(fi.url), url: safeHttpUrl(fi.url), url_verified: true }]
                : [])
          const searchShortcut = verifiedLinks.length === 0
            ? safeHttpUrl(fi.links?.find((l) => safeHttpUrl(l?.search_url))?.search_url || fi.search_url)
            : ''
          const isMediaCard = ['movie', 'film', 'show', 'series', 'book', 'game', 'product', 'place'].includes(
            String(fi.type || fi.kind || '').toLowerCase()
          )
          const rawPoster = safeHttpUrl(fi.poster)
          const safePoster = (rawPoster && (isMediaCard || !/favicons\?|s2\/favicons/i.test(rawPoster)))
            ? rawPoster
            : ''
          const primaryLinkUrl = verifiedLinks[0]?.url || safeHttpUrl(fi.url) || ''
          const plat = getLinkPlatform(primaryLinkUrl, fi.type || fi.kind, `${fi.title || ''} ${fi.subtitle || ''} ${fi.detail || ''}`)
          const openTarget = onOpenLink || openUrl
          const isSaved = Boolean(savedSourceRefs && fi.source_ref && savedSourceRefs.has(fi.source_ref))

          return (
            <div
              key={fi.id || fi.source_ref || idx}
              className="libi-card"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 12,
                padding: '12px 14px',
                borderRadius: 18,
                background: '#FFFFFF',
                border: '1px solid rgba(0,0,0,0.06)',
                boxShadow: '0 2px 8px rgba(0,0,0,0.04)',
                cursor: 'pointer',
                minWidth: 0,
              }}
              onClick={() => {
                if (onNavigateToEntity) {
                  onNavigateToEntity(fi)
                } else if (verifiedLinks[0]?.url) {
                  openTarget(verifiedLinks[0].url)
                } else if (searchShortcut) {
                  openTarget(searchShortcut)
                }
              }}
            >
              {/* Entity Poster / Real Brand or Platform Icon */}
              <div
                style={{
                  flex: 'none',
                  width: 48,
                  height: 48,
                  borderRadius: 13,
                  overflow: 'hidden',
                  background: plat.iconBg || '#EEF2F8',
                  border: '1px solid rgba(0,0,0,0.06)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  position: 'relative',
                  marginTop: 2,
                }}
              >
                {safePoster ? (
                  <img
                    src={safePoster}
                    alt={fi.title}
                    style={{
                      position: 'absolute',
                      inset: 0,
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      zIndex: 1,
                    }}
                    onError={(e) => { e.currentTarget.style.display = 'none' }}
                  />
                ) : null}
                <RealLinkIcon
                  url={primaryLinkUrl}
                  explicitType={fi.type || fi.kind}
                  name={fi.title}
                  subtitle={fi.subtitle || fi.detail}
                  size={24}
                />
              </div>

              {/* Content */}
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      padding: '2px 7px',
                      borderRadius: 7,
                      background: '#F2F2F7',
                      color: '#3A3A3C',
                      fontSize: 10,
                      fontWeight: 700,
                      letterSpacing: '0.04em',
                    }}
                  >
                    {typeLabel}
                  </span>
                  {isSaved && (
                    <span
                      style={{
                        padding: '2px 7px',
                        borderRadius: 7,
                        background: '#E8F5E9',
                        color: '#1B5E20',
                        fontSize: 10,
                        fontWeight: 700,
                      }}
                    >
                      Saved ✓
                    </span>
                  )}
                </div>

                <div style={{ fontSize: 16, fontWeight: 700, color: INK, letterSpacing: '-0.01em' }} className="libi-clip">
                  {fi.title}
                </div>

                {summaryText && (
                  <div
                    style={{
                      fontSize: 13,
                      lineHeight: '18px',
                      color: '#636366',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                  >
                    {summaryText}
                  </div>
                )}

                {specEntries.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 2 }}>
                    {specEntries.map(([k, v]) => (
                      <span
                        key={k}
                        style={{
                          padding: '2px 8px',
                          borderRadius: 8,
                          background: 'rgba(11, 95, 217, 0.08)',
                          color: '#0A55C4',
                          fontSize: 11,
                          fontWeight: 600,
                        }}
                      >
                        {k}: {v}
                      </span>
                    ))}
                  </div>
                )}

                {(verifiedLinks.length > 0 || searchShortcut) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                    {verifiedLinks.map((lnk, lIdx) => (
                      <button
                        key={lIdx}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          openTarget(lnk.url)
                        }}
                        style={{
                          height: 24,
                          padding: '0 9px',
                          borderRadius: 12,
                          border: '1px solid rgba(11,95,217,0.2)',
                          background: '#F5F9FF',
                          color: '#0B5FD9',
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        <RealLinkIcon
                          url={lnk.url}
                          explicitType={fi.type || fi.kind}
                          name={lnk.label || fi.title}
                          size={13}
                        />
                        {lnk.label || hostLabel(lnk.url)} ↗
                      </button>
                    ))}
                    {searchShortcut && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          openTarget(searchShortcut)
                        }}
                        style={{
                          height: 24,
                          padding: '0 9px',
                          borderRadius: 12,
                          border: '1px dashed rgba(0,0,0,0.2)',
                          background: '#F9F9FB',
                          color: '#636366',
                          fontSize: 11,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Web search ↗
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Right Chevron */}
              <div style={{ flex: 'none', color: '#8E8E93', display: 'flex', alignItems: 'center', alignSelf: 'center' }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="9 18 15 12 9 6" />
                </svg>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
