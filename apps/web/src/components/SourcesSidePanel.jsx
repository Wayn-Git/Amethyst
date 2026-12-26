import { useEffect, useMemo, useRef, useState } from 'react'
import { Button as HouseButton, Input as HouseInput } from './ui/bento/index.jsx'
import SidePanel from './SidePanel.jsx'
import Icon from './Icon.jsx'
import { copyText } from '../api.js'

export function extractDomain(url) {
  try {
    return new URL(String(url)).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

export function cleanSnippet(text) {
  if (!text) return ''
  return text.replace(/\s+/g, ' ').trim()
}

export function extractSourcesFromMessage(item) {
  const map = new Map()

  // 1. Explicit sources on message item
  if (Array.isArray(item.sources)) {
    for (const s of item.sources) {
      const url = s.url || s.link
      if (url && !map.has(url)) {
        map.set(url, {
          url,
          title: s.title || s.name || extractDomain(url),
          domain: s.domain || extractDomain(url),
          snippet: s.snippet || s.summary || s.description || '',
          published_date: s.published_date || s.date || '',
          authority_tier: s.authority_tier || '',
        })
      }
    }
  }

  // 2. Extract from tool calls (search_web, research_web, fetch_url)
  if (Array.isArray(item.toolCalls)) {
    for (const call of item.toolCalls) {
      const content = call.content || ''
      if (typeof content !== 'string') continue

      // Look for Title\nURL\nSnippet patterns
      const lines = content.split('\n')
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim()
        if (/^https?:\/\//i.test(line)) {
          const url = line
          const title = lines[i - 1]?.trim() || extractDomain(url)
          const snippet = lines[i + 1]?.trim() || ''
          if (url && !map.has(url)) {
            map.set(url, {
              url,
              title: title.length > 3 ? title : extractDomain(url),
              domain: extractDomain(url),
              snippet: cleanSnippet(snippet),
              published_date: '',
            })
          }
        }
      }
    }
  }

  // 3. Extract from markdown links in text: [Title](url)
  if (typeof item.text === 'string') {
    const linkRegex = /\[([^\]]+)\]\((https?:\/\/[^\s\)]+)\)/g
    let match
    while ((match = linkRegex.exec(item.text)) !== null) {
      const title = match[1].trim()
      const url = match[2].trim()
      if (url && !map.has(url)) {
        map.set(url, {
          url,
          title: title.length > 2 ? title : extractDomain(url),
          domain: extractDomain(url),
          snippet: '',
          published_date: '',
        })
      }
    }
  }

  return Array.from(map.values())
}

export default function SourcesSidePanel({
  sources = [],
  activeUrl,
  onClose,
}) {
  const [highlightedUrl, setHighlightedUrl] = useState(activeUrl || null)
  const [filterQuery, setFilterQuery] = useState('')
  const [copiedUrl, setCopiedUrl] = useState(null)
  const [copiedAll, setCopiedAll] = useState(false)
  const cardRefs = useRef({})

  useEffect(() => {
    if (activeUrl) {
      setHighlightedUrl(activeUrl)
      const el = cardRefs.current[activeUrl]
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
    }
  }, [activeUrl])

  const filteredSources = useMemo(() => {
    const q = filterQuery.trim().toLowerCase()
    if (!q) return sources
    return sources.filter((src) => {
      const host = (src.domain || extractDomain(src.url)).toLowerCase()
      const title = (src.title || '').toLowerCase()
      const snippet = (src.snippet || '').toLowerCase()
      return host.includes(q) || title.includes(q) || snippet.includes(q)
    })
  }, [sources, filterQuery])

  const handleCopyAll = async () => {
    const links = sources.map((s) => `- ${s.title || s.domain}: ${s.url}`).join('\n')
    if (!links) return
    const ok = await copyText(links)
    if (ok) {
      setCopiedAll(true)
      setTimeout(() => setCopiedAll(false), 1400)
    }
  }

  return (
    <SidePanel
      title={`Sources · ${sources.length}`}
      eyebrow="Research"
      count={sources.length}
      onClose={onClose}
      closeLabel="Close sources drawer"
    >
      <div className="sources-drawer-container">
        <div className="sources-drawer-header">
          <span className="sources-count-label">Sources · {sources.length}</span>
          {sources.length > 0 && (
            <HouseButton
              type="button"
              className="sources-copy-all-btn"
              onClick={handleCopyAll}
              title="Copy all cited links"
            >
              <Icon name={copiedAll ? 'check' : 'copy'} size={11} />
              <span>{copiedAll ? 'Copied' : 'Copy all'}</span>
            </HouseButton>
          )}
        </div>

        {sources.length > 3 && (
          <div className="sources-filter-wrap">
            <Icon name="search" size={12} />
            <HouseInput
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Filter sources by title or domain…"
              className="sources-filter-input"
              aria-label="Filter sources"
            />
            {filterQuery && (
              <HouseButton
                type="button"
                className="sources-filter-clear"
                onClick={() => setFilterQuery('')}
                aria-label="Clear filter"
              >
                <Icon name="x" size={11} />
              </HouseButton>
            )}
          </div>
        )}

        {sources.length === 0 ? (
          <div className="sources-empty-state">
            <Icon name="book" size={24} />
            <p className="sources-empty-text">No external sources cited for this response.</p>
          </div>
        ) : filteredSources.length === 0 ? (
          <div className="sources-empty-state">
            <Icon name="search" size={20} />
            <p className="sources-empty-text">No sources match "{filterQuery}".</p>
          </div>
        ) : (
          <div className="sources-card-list">
            {filteredSources.map((src, index) => {
              const host = src.domain || extractDomain(src.url)
              const isHighlighted = highlightedUrl && (highlightedUrl === src.url || src.url.includes(highlightedUrl))
              const initial = (host.charAt(0) || 'S').toUpperCase()
              const isCopied = copiedUrl === src.url

              return (
                <div
                  key={src.url || index}
                  ref={(el) => { if (el && src.url) cardRefs.current[src.url] = el }}
                  className={`source-activity-card ${isHighlighted ? 'is-highlighted' : ''}`}
                >
                  <div className="source-card-header">
                    <div className="source-avatar-wrap">
                      <img
                        src={`https://www.google.com/s2/favicons?domain=${host}&sz=32`}
                        alt=""
                        className="source-card-favicon source-avatar"
                        onError={(e) => {
                          e.target.style.display = 'none'
                          e.target.nextSibling.style.display = 'flex'
                        }}
                      />
                      <div className="source-fallback-badge" style={{ display: 'none' }}>
                        {initial}
                      </div>
                    </div>
                    <span className="source-publisher-name">{host}</span>
                    <div className="source-card-actions">
                      <HouseButton
                        type="button"
                        className="source-card-action-btn"
                        title={isCopied ? 'Copied URL' : 'Copy source URL'}
                        aria-label={`Copy URL for ${src.title || host}`}
                        onClick={async (e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          const ok = await copyText(src.url)
                          if (ok) {
                            setCopiedUrl(src.url)
                            setTimeout(() => setCopiedUrl(null), 1300)
                          }
                        }}
                      >
                        <Icon name={isCopied ? 'check' : 'copy'} size={11} />
                      </HouseButton>
                      <HouseButton
                        type="button"
                        className="source-card-action-btn"
                        title="Ask about this source"
                        aria-label={`Ask about ${src.title || host}`}
                        onClick={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          window.dispatchEvent(new CustomEvent('amethyst-refer-quote', {
                            detail: { text: `${src.title || host} (${src.url})`, isQuestion: true },
                          }))
                        }}
                      >
                        <Icon name="quote" size={11} />
                      </HouseButton>
                    </div>
                  </div>

                  <a
                    href={src.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="source-card-title-link"
                    title={`Open ${src.title || host}`}
                  >
                    <span className="source-card-title animated-underline">
                      {src.title || host}
                    </span>
                  </a>

                  {(src.snippet || src.published_date) && (
                    <div className="source-card-snippet">
                      {src.published_date && (
                        <span className="source-date-tag">{src.published_date} — </span>
                      )}
                      {src.snippet}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </SidePanel>
  )
}
