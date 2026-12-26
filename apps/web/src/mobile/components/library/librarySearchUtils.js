const GARBAGE_TAGS = new Set(['', '[]', 'null', 'none', 'undefined', 'nan'])

export function normalizeClientTag(raw) {
  if (raw == null) return ''
  let s = String(raw).trim()
  if (!s) return ''
  // Strip outer JSON/YAML array brackets & quotes iteratively
  for (let i = 0; i < 3; i += 1) {
    s = s.trim()
    if ((s.startsWith('[') && s.endsWith(']')) || (s.startsWith('(') && s.endsWith(')'))) {
      s = s.slice(1, -1).trim()
    }
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      s = s.slice(1, -1).trim()
    }
    s = s.replace(/^[\[\]"']+/, '').replace(/[\[\]"']+$/, '').trim()
  }
  s = s.replace(/^#+/, '').trim().toLowerCase()
  if (!s || GARBAGE_TAGS.has(s)) return ''
  if (!/[a-z0-9]/i.test(s)) return ''
  return s
}

export function normalizeClientTagList(raw) {
  if (!raw) return []
  let entries = []
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry === 'string' && entry.trim().startsWith('[') && entry.trim().endsWith(']')) {
        try {
          const parsed = JSON.parse(entry)
          if (Array.isArray(parsed)) {
            entries.push(...parsed)
            continue
          }
        } catch {}
      }
      entries.push(entry)
    }
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return []
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed)
        if (Array.isArray(parsed)) {
          entries = parsed
        }
      } catch {
        entries = trimmed.split(/[\n,]+/)
      }
    } else {
      entries = trimmed.split(/[\n,]+/)
    }
  } else {
    return []
  }

  const out = []
  const seen = new Set()
  for (const item of entries) {
    const clean = normalizeClientTag(item)
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
  }
  return out
}

export function extractItemDomain(item) {
  const candidates = [item?.site, item?.url].filter(Boolean)
  for (const cand of candidates) {
    const raw = String(cand).trim()
    if (!raw) continue
    try {
      const urlObj = new URL(raw.includes('://') ? raw : `https://${raw}`)
      const host = urlObj.hostname.toLowerCase().replace(/^www\./, '')
      if (host && host.includes('.')) return host
    } catch {
      const cleaned = raw.toLowerCase().replace(/^www\./, '').split('/')[0]
      if (cleaned && cleaned.includes('.')) return cleaned
    }
  }
  return ''
}

export function extractItemDateKey(item) {
  const raw = item?.consumed_on || item?.saved_at || item?.created_at || ''
  const key = String(raw).slice(0, 10)
  return /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : ''
}

export function aggregateLocalFacets(items = []) {
  const tagMap = new Map()
  const creatorMap = new Map()
  const sourceMap = new Map()
  const dateMap = new Map()

  for (const item of items || []) {
    if (!item || item.deleted_at) continue
    const itemTags = normalizeClientTagList(item.tags)
    for (const tag of itemTags) {
      tagMap.set(tag, (tagMap.get(tag) || 0) + 1)
    }
    const creator = String(item.author || '').trim()
    if (creator) {
      creatorMap.set(creator, (creatorMap.get(creator) || 0) + 1)
    }
    const domain = extractItemDomain(item)
    if (domain) {
      sourceMap.set(domain, (sourceMap.get(domain) || 0) + 1)
    }
    const date = extractItemDateKey(item)
    if (date) {
      dateMap.set(date, (dateMap.get(date) || 0) + 1)
    }
  }

  const tags = Array.from(tagMap.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  const creators = Array.from(creatorMap.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  const sources = Array.from(sourceMap.entries())
    .map(([domain, count]) => ({ domain, count }))
    .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain))
  const dates = Array.from(dateMap.entries())
    .map(([date, count]) => ({ date, count }))
    .sort((a, b) => b.date.localeCompare(a.date))

  return { tags, creators, sources, dates }
}

export function filterItemsByFacetState(items = [], applied = {}) {
  const wantedTags = normalizeClientTagList(applied.tags || [])
  const wantedKinds = (applied.types || applied.kinds || []).map((k) => String(k).toLowerCase()).filter(Boolean)
  const wantedCreators = (applied.creators || []).map((c) => String(c).trim().toLowerCase()).filter(Boolean)
  const wantedSources = (applied.sources || []).map((s) => String(s).trim().toLowerCase().replace(/^www\./, '')).filter(Boolean)
  const rawFrom = applied.dateFrom ? String(applied.dateFrom).trim() : ''
  const rawTo = applied.dateTo ? String(applied.dateTo).trim() : ''
  const dateFrom = /^\d{4}-\d{2}$/.test(rawFrom) ? `${rawFrom}-01` : rawFrom.slice(0, 10)
  const dateTo = /^\d{4}-\d{2}$/.test(rawTo) ? `${rawTo}-31` : rawTo.slice(0, 10)

  return (items || []).filter((item) => {
    if (!item) return false
    if (wantedKinds.length > 0) {
      const k = String(item.kind || '').toLowerCase()
      if (!wantedKinds.includes(k)) return false
    }
    if (wantedTags.length > 0) {
      const itemTagSet = new Set(normalizeClientTagList(item.tags))
      const appTag = normalizeClientTag(item.app)
      if (appTag) itemTagSet.add(appTag)
      if (!wantedTags.every((t) => itemTagSet.has(t))) return false
    }
    if (wantedCreators.length > 0) {
      const author = String(item.author || '').trim().toLowerCase()
      if (!wantedCreators.includes(author)) return false
    }
    if (wantedSources.length > 0) {
      const domain = extractItemDomain(item)
      if (!wantedSources.includes(domain)) return false
    }
    if (dateFrom || dateTo) {
      const d = extractItemDateKey(item)
      if (!d) return false
      if (dateFrom && d < dateFrom) return false
      if (dateTo && d > dateTo) return false
    }
    return true
  })
}

export function parseClientSearchQuery(rawQuery) {
  const tokens = String(rawQuery || '').trim().split(/\s+/).filter(Boolean)
  const tagFilters = []
  const textTerms = []
  for (const tok of tokens) {
    if (tok.startsWith('#') && tok.length > 1) {
      const clean = normalizeClientTag(tok)
      if (clean && !tagFilters.includes(clean)) tagFilters.push(clean)
    } else {
      textTerms.push(tok.toLowerCase())
    }
  }
  return { tagFilters, textTerms }
}

export function matchesLocalSearchQuery(item, rawQuery) {
  const { tagFilters, textTerms } = parseClientSearchQuery(rawQuery)
  if (tagFilters.length === 0 && textTerms.length === 0) return false
  const itemTags = normalizeClientTagList(item?.tags)
  const tagSet = new Set(itemTags)
  const appTag = normalizeClientTag(item?.app)
  if (appTag) tagSet.add(appTag)
  if (tagFilters.length > 0 && !tagFilters.every((t) => tagSet.has(t))) {
    return false
  }
  if (textTerms.length === 0) return true

  const resourceText = [
    ...(Array.isArray(item?.resources) ? item.resources : []),
    ...(Array.isArray(item?.entities) ? item.entities : []),
    ...(Array.isArray(item?.extra_data?.entities) ? item.extra_data.entities : []),
  ]
    .map((r) => `${r?.name || r?.title || ''} ${r?.detail || ''} ${r?.type || ''}`)
    .join(' ')

  const haystack = [
    item?.title,
    item?.what_it_is,
    item?.summary,
    item?.notes,
    item?.description,
    item?.capture_note,
    item?.excerpt,
    itemTags.join(' '),
    item?.url,
    item?.author,
    item?.site,
    resourceText,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()

  return textTerms.every((w) => haystack.includes(w))
}
