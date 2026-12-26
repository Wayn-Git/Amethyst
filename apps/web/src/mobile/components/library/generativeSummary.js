/**
 * Parses and normalizes library item summaries into structured data.
 * Safely cleans raw or fenced JSON so raw code syntax NEVER leaks to the user.
 */
export function parseStructuredSummary(item) {
  if (!item) {
    return { summary: '', items: [], keyPoints: [], layoutType: 'takeaways' }
  }

  const rawText = item.summary || item.notes || item.executive_summary || ''
  const rawCandidate = typeof rawText === 'string'
    ? rawText.replace(/\n+#{2,3}\s+[^\n]+\n+\s*\d+\.\s+\[[ xX]\][\s\S]*$/m, '').trim()
    : rawText
  let parsed = null

  const parseArrayMaybe = (val) => {
    if (Array.isArray(val)) return val.filter(Boolean)
    if (typeof val === 'string' && val.trim().startsWith('[')) {
      try {
        const arr = JSON.parse(val)
        if (Array.isArray(arr)) return arr.filter(Boolean)
      } catch {}
    }
    return []
  }

  // 1. Direct structured fields if already saved on item (checking all root & extra_data variants)
  const extra = item.extra_data && typeof item.extra_data === 'object' ? item.extra_data : {}
  const overviewBlock = (extra.overview_block && typeof extra.overview_block === 'object')
    ? extra.overview_block
    : (item.overview_block && typeof item.overview_block === 'object' ? item.overview_block : {})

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

  // Extract fields from parsed JSON or direct fields
  let summary = parsed?.summary || parsed?.tldr || ''
  let keyPoints = (parsed?.key_points && Array.isArray(parsed.key_points) && parsed.key_points.length > 0)
    ? parsed.key_points.filter(Boolean)
    : directKeyPoints

  // Robustly extract bullet points from text if key_points not structured or if candidate contains them
  if (typeof rawCandidate === 'string' && rawCandidate.trim()) {
    // 1. Check for section headers with optional markdown markers (**, ###, etc.)
    const headerSplit = rawCandidate.split(/(?:\n+|^)(?:#+\s*|\*{1,2}\s*)?(?:Practical Takeaways & Recommendations|Key Takeaways|Key Points|Takeaways|Comprehensive Analysis|Highlights|Core Points|Takeaway)(?:\*{1,2})?:?\s*/i)
    if (headerSplit.length > 1) {
      if (!summary) {
        summary = headerSplit[0].replace(/^(?:Executive Overview|Quick Summary|Summary):\s*/i, '').trim()
      }
      if (keyPoints.length === 0) {
        const bulletSection = headerSplit.slice(1).join('\n')
        const lines = bulletSection.split('\n')
        const bullets = []
        for (const l of lines) {
          const trimmed = l.trim()
          if (!trimmed) continue
          if (/^[-*•]\s*|^\d+\.\s*/.test(trimmed)) {
            bullets.push(trimmed.replace(/^[-*•]\s*|^\d+\.\s*/, '').trim())
          } else if (trimmed.startsWith('**') && trimmed.endsWith('**')) {
            continue
          } else if (trimmed.length > 3) {
            bullets.push(trimmed)
          }
        }
        if (bullets.length > 0) {
          keyPoints = bullets
        }
      }
    }

    // 2. If keyPoints is still empty, scan rawCandidate for any standalone bullet lists
    if (keyPoints.length === 0) {
      const allLines = rawCandidate.split('\n')
      const standaloneBullets = []
      for (const line of allLines) {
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
    // Strip JSON boilerplate if JSON parse failed
    if (rawCandidate.trim().startsWith('{')) {
      const sumMatch = rawCandidate.match(/"summary"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/i)
      if (sumMatch && sumMatch[1]) {
        summary = sumMatch[1].replace(/\\"/g, '"').replace(/\\n/g, ' ')
      } else {
        summary = rawCandidate.replace(/[{}"\\]/g, ' ').replace(/\s+/g, ' ').trim()
      }
    } else {
      // Strip markdown header and any trailing takeaways block
      summary = rawCandidate
        .replace(/^(?:Executive Overview|Quick Summary|Summary):\s*/i, '')
        .split(/\n+(?:#+\s*|\*{1,2}\s*)?(?:Practical Takeaways & Recommendations|Key Takeaways|Key Points|Takeaways|Comprehensive Analysis|Highlights)(?:\*{1,2})?:?\s*/i)[0]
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

  // Deduplicate keyPoints against structured items so points do not repeat twice
  const itemFingerprintSet = new Set(
    normalizedItems.map((it) => `${it.label} ${it.detail}`.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()).filter(Boolean)
  )
  const dedupedKeyPoints = normalizedItems.length > 0
    ? keyPoints.filter((pt) => {
        const normPt = String(pt || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
        if (!normPt) return false
        for (const fp of itemFingerprintSet) {
          if (fp.includes(normPt) || normPt.includes(fp)) return false
        }
        return true
      })
    : keyPoints

  return {
    summary: summary || '',
    items: normalizedItems,
    keyPoints: dedupedKeyPoints,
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
