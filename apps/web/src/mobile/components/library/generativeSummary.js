/**
 * Parses and normalizes library item summaries into structured data.
 * Safely cleans raw or fenced JSON and YAML frontmatter so raw syntax NEVER leaks to the user.
 */

function stripYamlFrontmatter(text) {
  if (typeof text !== 'string') return ''
  let out = text.replace(/^\uFEFF/, '')
  // 1. Standard --- ... --- frontmatter block
  out = out.replace(/^\s*---\s*\n[\s\S]*?\n---\s*(?:\n|$)/, '')
  // 2. Leading >= 2 consecutive YAML metadata lines (optionally terminated by ---)
  const lines = out.split('\n')
  let idx = 0
  let metaCount = 0
  while (idx < lines.length) {
    const line = lines[idx].trim()
    if (/^(?:category|title|tags|consumed_on|date|author|kind|url|status|topic_type)\s*:/i.test(line)) {
      metaCount += 1
      idx += 1
      continue
    }
    break
  }
  if (metaCount >= 2) {
    if (idx < lines.length && /^---\s*$/.test(lines[idx].trim())) {
      idx += 1
    }
    out = lines.slice(idx).join('\n')
  }
  return out.trim()
}

function parseArrayMaybe(val) {
  if (Array.isArray(val)) return val.filter(Boolean)
  if (typeof val === 'string' && val.trim().startsWith('[')) {
    try {
      const arr = JSON.parse(val)
      if (Array.isArray(arr)) return arr.filter(Boolean)
    } catch {}
  }
  return []
}

function normalizeSectionItem(entry, idx = 0) {
  if (entry === null || entry === undefined) return null
  if (typeof entry === 'string') {
    const trimmed = entry.trim()
    if (!trimmed) return null
    const boldMatch = trimmed.match(/^\*\*([^*]+)\*\*:?\s*(.*)$/)
    if (boldMatch) {
      return { label: boldMatch[1].replace(/:$/, '').trim(), detail: boldMatch[2].trim(), badge: '' }
    }
    const colonMatch = trimmed.match(/^([^:]{2,50}):\s+(.+)$/)
    if (colonMatch) {
      return { label: colonMatch[1].trim(), detail: colonMatch[2].trim(), badge: '' }
    }
    return { label: '', detail: trimmed, badge: '' }
  }
  if (typeof entry === 'object') {
    const label = entry.label || entry.name || entry.title || (entry.step ? `Step ${entry.step}` : '')
    const detail = entry.detail || entry.description || entry.text || entry.instruction || ''
    const badge = entry.badge || entry.category || entry.type || entry.time || ''
    if (!label && !detail) return null
    return { label, detail, badge }
  }
  return { label: `Item ${idx + 1}`, detail: String(entry), badge: '' }
}

function parseSectionBodyToItems(bodyText) {
  const lines = String(bodyText || '').split('\n')
  const items = []
  let i = 0
  while (i < lines.length) {
    const trimmed = lines[i].trim()
    if (!trimmed) {
      i += 1
      continue
    }
    // Markdown table row
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      const cells = trimmed.slice(1, -1).split('|').map((c) => c.trim())
      const isSeparator = cells.every((c) => /^:?-{2,}:?$/.test(c))
      if (!isSeparator && cells.some(Boolean)) {
        // Skip header row if next line is separator
        const nextLine = (lines[i + 1] || '').trim()
        const nextIsSep = nextLine.startsWith('|') && /^\|[\s:|-]+\|$/.test(nextLine)
        if (!nextIsSep) {
          items.push({
            label: cells[0] || '',
            detail: cells.slice(1).filter(Boolean).join(' · '),
            badge: '',
          })
        }
      }
      i += 1
      continue
    }
    if (/^[-*•]\s+/.test(trimmed)) {
      const cleaned = trimmed.replace(/^[-*•]\s+/, '').trim()
      const norm = normalizeSectionItem(cleaned, items.length)
      if (norm) items.push(norm)
    } else if (/^\d+\.\s+/.test(trimmed)) {
      const cleaned = trimmed.replace(/^\d+\.\s+/, '').trim()
      const norm = normalizeSectionItem(cleaned, items.length)
      if (norm) items.push(norm)
    } else if (!(trimmed.startsWith('**') && trimmed.endsWith('**')) && trimmed.length > 2) {
      const norm = normalizeSectionItem(trimmed, items.length)
      if (norm) items.push(norm)
    }
    i += 1
  }
  return items
}

function classifyHeading(headingText) {
  const h = String(headingText || '').trim().toLowerCase()
  if (/^(?:executive\s+)?overview$|^quick\s+summary$|^summary$/i.test(h)) return 'overview'
  if (/^what\s+it\s+is$/i.test(h)) return 'what_it_is'
  if (/^(?:practical\s+takeaways\s*&\s*recommendations|key\s+takeaways|key\s+points|takeaways?|highlights|core\s+points)$/i.test(h)) return 'takeaways'
  if (/^steps$/i.test(h)) return 'steps'
  if (/^places\s*(?:&|and)\s*tips$/i.test(h)) return 'places_and_tips'
  if (/^pros\s*(?:&|and)\s*cons$/i.test(h)) return 'pros_and_cons'
  if (/^compatibility\s*(?:&|and)\s*requirements$/i.test(h)) return 'compatibility'
  if (/^(?:featured\s+list|items\s+referenced)$/i.test(h)) return 'list'
  if (/^(?:comprehensive\s+analysis|breakdown)$/i.test(h)) return 'analysis'
  return null
}

function parseMarkdownSections(text) {
  const lines = String(text || '').split('\n')
  const preamble = []
  const blocks = []
  let current = null

  for (const line of lines) {
    const trimmed = line.trim()
    const mdHeadingMatch = trimmed.match(/^#{1,4}\s+(.+?)\s*:?$/)
    const boldHeadingMatch = !mdHeadingMatch && trimmed.match(/^\*\*([^*]+?):?\*\*\s*:?$/)
    const colonHeadingMatch = !mdHeadingMatch && !boldHeadingMatch && trimmed.match(/^(Executive Overview|Quick Summary|Summary|What It Is|Key Takeaways|Key Points|Takeaways|Highlights|Steps|Places & Tips|Places and Tips|Pros & Cons|Pros and Cons|Compatibility & Requirements|Featured List|Items Referenced|Comprehensive Analysis|Breakdown)\s*:\s*(.*)$/i)

    if (mdHeadingMatch) {
      if (current) blocks.push(current)
      const kind = classifyHeading(mdHeadingMatch[1]) || 'list'
      current = { heading: mdHeadingMatch[1].trim(), kind, lines: [] }
      continue
    }
    if (boldHeadingMatch && classifyHeading(boldHeadingMatch[1])) {
      if (current) blocks.push(current)
      current = { heading: boldHeadingMatch[1].trim(), kind: classifyHeading(boldHeadingMatch[1]), lines: [] }
      continue
    }
    if (colonHeadingMatch) {
      if (current) blocks.push(current)
      current = {
        heading: colonHeadingMatch[1].trim(),
        kind: classifyHeading(colonHeadingMatch[1]),
        lines: colonHeadingMatch[2] ? [colonHeadingMatch[2]] : [],
      }
      continue
    }

    if (current) {
      current.lines.push(line)
    } else {
      preamble.push(line)
    }
  }
  if (current) blocks.push(current)

  return { preambleText: preamble.join('\n').trim(), blocks }
}

export function parseStructuredSummary(item) {
  if (!item) {
    return { summary: '', overview: '', whatItIs: '', items: [], keyPoints: [], sections: [], layoutType: 'takeaways' }
  }

  const rawText = item.summary || item.notes || item.executive_summary || ''
  const withoutChecklist = typeof rawText === 'string'
    ? rawText.replace(/\n+#{2,3}\s+[^\n]+\n+\s*\d+\.\s+\[[ xX]\][\s\S]*$/m, '').trim()
    : rawText
  const rawCandidate = typeof withoutChecklist === 'string'
    ? stripYamlFrontmatter(withoutChecklist)
    : withoutChecklist

  let parsed = null

  // 1. Direct structured fields if already saved on item (checking all root & extra_data variants)
  let extra = item.extra_data
  if (typeof extra === 'string') {
    try { extra = JSON.parse(extra) } catch { extra = {} }
  }
  if (!extra || typeof extra !== 'object') extra = {}

  const overviewBlock = (extra.overview_block && typeof extra.overview_block === 'object')
    ? extra.overview_block
    : (item.overview_block && typeof item.overview_block === 'object' ? item.overview_block : {})

  const directWhatItIs = String(item.what_it_is || extra.what_it_is || overviewBlock.what_it_is || '').trim()

  const directSectionsRaw = parseArrayMaybe(item.sections).length > 0
    ? parseArrayMaybe(item.sections)
    : parseArrayMaybe(extra.sections)
  const directSections = directSectionsRaw
    .filter((s) => s && typeof s === 'object' && (s.title || s.items || s.text || s.content))
    .map((s) => ({
      title: String(s.title || 'Details').trim(),
      type: String(s.type || 'list').trim(),
      text: String(s.text || s.content || '').trim(),
      items: (Array.isArray(s.items) ? s.items : []).map(normalizeSectionItem).filter(Boolean),
    }))
    .filter((s) => s.items.length > 0 || s.text)

  const directItems = parseArrayMaybe(item.items).length > 0
    ? parseArrayMaybe(item.items)
    : parseArrayMaybe(extra.items).length > 0
      ? parseArrayMaybe(extra.items)
      : (overviewBlock.type === 'steps' && Array.isArray(overviewBlock.steps) && overviewBlock.steps.length > 0)
        ? overviewBlock.steps.map((st, idx) => {
            const rawInstr = String(st?.instruction || st || '').trim()
            const boldMatch = rawInstr.match(/^\*\*([^*]+)\*\*:?\s*(.*)$/)
            return {
              label: boldMatch ? boldMatch[1].replace(/:$/, '').trim() : `Step ${st?.step || idx + 1}`,
              detail: boldMatch ? boldMatch[2].trim() : rawInstr,
              badge: st?.time || '',
            }
          })
        : []

  const directKeyPoints = (
    parseArrayMaybe(item.key_points).length > 0 ? parseArrayMaybe(item.key_points) :
    parseArrayMaybe(item.keyPoints).length > 0 ? parseArrayMaybe(item.keyPoints) :
    parseArrayMaybe(item.takeaways).length > 0 ? parseArrayMaybe(item.takeaways) :
    parseArrayMaybe(extra.key_points).length > 0 ? parseArrayMaybe(extra.key_points) :
    parseArrayMaybe(extra.takeaways).length > 0 ? parseArrayMaybe(extra.takeaways) :
    parseArrayMaybe(overviewBlock.takeaways).length > 0 ? parseArrayMaybe(overviewBlock.takeaways) :
    []
  )
  const directLayout = item.layout_type || item.layoutType || extra.layout_type || (
    overviewBlock.type === 'steps' ? 'steps' : (directItems.length > 0 ? 'principles' : 'takeaways')
  )

  // 2. Parse raw or fenced JSON if leaked into summary string
  if (typeof rawCandidate === 'string' && (rawCandidate.trim().startsWith('{') || rawCandidate.includes('```'))) {
    try {
      const clean = rawCandidate.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim()
      const match = clean.match(/\{[\s\S]*\}/)
      if (match) {
        parsed = JSON.parse(match[0])
      }
    } catch {}
  }

  let summary = parsed?.summary || parsed?.tldr || ''
  let whatItIs = String(parsed?.what_it_is || directWhatItIs || '').trim()
  let keyPoints = (parsed?.key_points && Array.isArray(parsed.key_points) && parsed.key_points.length > 0)
    ? parsed.key_points.filter(Boolean)
    : directKeyPoints

  const parsedSections = (Array.isArray(parsed?.sections) ? parsed.sections : [])
    .filter((s) => s && typeof s === 'object')
    .map((s) => ({
      title: String(s.title || 'Details').trim(),
      type: String(s.type || 'list').trim(),
      items: (Array.isArray(s.items) ? s.items : []).map(normalizeSectionItem).filter(Boolean),
    }))
    .filter((s) => s.items.length > 0)

  const mdSections = []

  // 3. Parse markdown headings & sections from text
  if (typeof rawCandidate === 'string' && rawCandidate.trim() && !parsed) {
    const { preambleText, blocks } = parseMarkdownSections(rawCandidate)
    if (!summary && preambleText) {
      summary = preambleText
    }
    for (const blk of blocks) {
      const body = blk.lines.join('\n').trim()
      if (!body) continue
      if (blk.kind === 'overview') {
        if (!summary) summary = body
      } else if (blk.kind === 'what_it_is') {
        if (!whatItIs) whatItIs = body
      } else if (blk.kind === 'takeaways') {
        if (keyPoints.length === 0) {
          const parsedBullets = parseSectionBodyToItems(body).map((it) =>
            it.label && it.detail ? `${it.label}: ${it.detail}` : (it.detail || it.label)
          ).filter(Boolean)
          if (parsedBullets.length > 0) {
            keyPoints = parsedBullets
          }
        }
      } else {
        const secItems = parseSectionBodyToItems(body)
        if (secItems.length > 0) {
          mdSections.push({
            title: blk.heading,
            type: blk.kind || 'list',
            items: secItems,
          })
        }
      }
    }

    // Fallback: if keyPoints is still empty and no structured sections were found, scan standalone bullets
    if (keyPoints.length === 0 && mdSections.length === 0) {
      const standaloneBullets = []
      for (const line of rawCandidate.split('\n')) {
        const trimmed = line.trim()
        if (/^[-*•]\s+[A-Za-z0-9]/.test(trimmed)) {
          standaloneBullets.push(trimmed.replace(/^[-*•]\s+/, '').trim())
        } else if (/^\d+\.\s+[A-Za-z0-9]/.test(trimmed)) {
          standaloneBullets.push(trimmed.replace(/^\d+\.\s+/, '').trim())
        }
      }
      if (standaloneBullets.length > 0) {
        keyPoints = standaloneBullets
      }
    }
  }

  if (!summary && typeof rawCandidate === 'string') {
    if (rawCandidate.trim().startsWith('{')) {
      const sumMatch = rawCandidate.match(/"summary"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/i)
      if (sumMatch && sumMatch[1]) {
        summary = sumMatch[1].replace(/\\"/g, '"').replace(/\\n/g, ' ')
      } else {
        summary = rawCandidate.replace(/[{}"\\]/g, ' ').replace(/\s+/g, ' ').trim()
      }
    } else {
      summary = rawCandidate
        .replace(/^(?:Executive Overview|Quick Summary|Summary):\s*/i, '')
        .split(/\n+(?:#+\s*|\*{1,2}\s*)?(?:Practical Takeaways & Recommendations|Key Takeaways|Key Points|Takeaways|Comprehensive Analysis|Highlights|Steps|Places & Tips|Places and Tips|Pros & Cons|Pros and Cons|Compatibility & Requirements|Featured List|Items Referenced)(?:\*{1,2})?:?\s*/i)[0]
        .trim()
    }
  }

  // Remove bullet points from summary narrative so they don't awkwardly repeat inside paragraph
  if (summary && keyPoints.length > 0) {
    const cleanLines = summary
      .split('\n')
      .filter((l) => !/^[-*•]\s+/.test(l.trim()))
      .join('\n')
      .trim()
    if (cleanLines) summary = cleanLines
  }

  const items = (parsed?.items && Array.isArray(parsed.items) && parsed.items.length > 0)
    ? parsed.items.filter((it) => it && (it.label || it.name || it.detail || it.description))
    : directItems

  const normalizedItems = items.map((it) => ({
    label: it.label || it.name || it.title || '',
    detail: it.detail || it.description || it.text || '',
    badge: it.badge || it.category || it.type || '',
  }))

  const layoutType = parsed?.layout_type || directLayout

  const rawSections = parsedSections.length > 0
    ? parsedSections
    : (directSections.length > 0 ? directSections : mdSections)

  // Suppress whatItIs when it verbatim duplicates the start of summary
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  const normSummary = norm(summary)
  const normWhat = norm(whatItIs)
  const cleanWhatItIs = (normWhat && normSummary && (normSummary.startsWith(normWhat) || normWhat === normSummary))
    ? ''
    : whatItIs

  // Deduplicate structured sections against normalizedItems
  const itemFingerprintSet = new Set(
    normalizedItems.map((it) => norm(`${it.label} ${it.detail}`)).filter(Boolean)
  )
  const labelSet = new Set(
    normalizedItems.map((it) => norm(it.label)).filter(Boolean)
  )
  const mergedSections = rawSections
    .map((sec) => {
      const uniqueItems = (sec.items || []).filter((entry) => {
        const l = norm(entry?.label)
        const full = norm(`${entry?.label || ''} ${entry?.detail || ''}`)
        if (l && labelSet.has(l)) return false
        if (full && itemFingerprintSet.has(full)) return false
        return true
      })
      return { ...sec, items: uniqueItems }
    })
    .filter((sec) => sec.items.length > 0 || (sec.text && !normSummary.includes(norm(sec.text))))

  for (const sec of mergedSections) {
    for (const entry of sec.items || []) {
      const fp = norm(`${entry?.label || ''} ${entry?.detail || ''}`)
      if (fp) itemFingerprintSet.add(fp)
    }
  }

  // Deduplicate keyPoints against structured items, sections, and summary
  const dedupedKeyPoints = keyPoints.filter((pt) => {
    const normPt = norm(pt)
    if (!normPt) return false
    for (const fp of itemFingerprintSet) {
      if (fp.includes(normPt) || normPt.includes(fp)) return false
    }
    return true
  })

  return {
    summary: summary || '',
    overview: summary || '',
    whatItIs: cleanWhatItIs,
    items: normalizedItems,
    keyPoints: dedupedKeyPoints,
    sections: mergedSections,
    layoutType,
  }
}

/**
 * Build clean Markdown text representation for one-tap clipboard copy.
 */
export function formatItemForClipboard(item, structured) {
  const lines = []
  const title = item.title || 'Saved Content'
  lines.push(`# ${title}`)

  if (structured.whatItIs) {
    lines.push('', `> ${structured.whatItIs}`)
  }

  if (structured.summary) {
    lines.push('', structured.summary)
  }

  if (structured.items && structured.items.length > 0) {
    const isSteps = structured.layoutType === 'steps'
    const isResources = structured.layoutType === 'resources'
    const heading = isSteps ? 'Steps' : isResources ? 'Referenced Tools & Links' : 'Full Breakdown'
    lines.push('', `### ${heading}`)
    structured.items.forEach((entry, idx) => {
      const num = isSteps ? `${idx + 1}.` : '-'
      const badgeText = entry.badge ? ` _(${entry.badge})_` : ''
      lines.push(`${num} **${entry.label || 'Point'}:**${badgeText} ${entry.detail}`)
    })
  }

  if (Array.isArray(structured.sections) && structured.sections.length > 0) {
    structured.sections.forEach((sec) => {
      lines.push('', `### ${sec.title}`)
      sec.items.forEach((entry, idx) => {
        const num = sec.type === 'steps' ? `${idx + 1}.` : '-'
        const badgeText = entry.badge ? ` _(${entry.badge})_` : ''
        if (entry.label) {
          lines.push(`${num} **${entry.label}:**${badgeText} ${entry.detail}`)
        } else {
          lines.push(`${num} ${entry.detail}`)
        }
      })
    })
  }

  if (structured.keyPoints && structured.keyPoints.length > 0) {
    lines.push('', '### Key Takeaways')
    structured.keyPoints.forEach((pt) => {
      lines.push(`- ${pt}`)
    })
  }

  if (item.url) {
    lines.push('', `Source: ${item.url}`)
  }

  return lines.join('\n')
}
