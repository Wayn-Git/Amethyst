/**
 * Parses and normalizes library item summaries into structured data.
 * Safely cleans raw or fenced JSON so raw code syntax NEVER leaks to the user.
 */
export function parseStructuredSummary(item) {
  if (!item) {
    return { summary: '', items: [], keyPoints: [], layoutType: 'takeaways' }
  }

  const rawCandidate = item.summary || item.notes || item.executive_summary || ''
  let parsed = null

  // 1. Direct structured fields if already saved on item
  const directItems = Array.isArray(item.items) ? item.items.filter(Boolean) : []
  const directKeyPoints = Array.isArray(item.key_points)
    ? item.key_points.filter(Boolean)
    : (Array.isArray(item.keyPoints) ? item.keyPoints.filter(Boolean) : (Array.isArray(item.takeaways) ? item.takeaways.filter(Boolean) : []))
  const directLayout = item.layout_type || item.layoutType || (directItems.length > 0 ? 'principles' : 'takeaways')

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
      // Strip markdown header if present
      summary = rawCandidate
        .replace(/^(?:Executive Overview|Quick Summary|Summary):\s*/i, '')
        .split(/\n\n(?:Key Takeaways|Comprehensive Analysis|Takeaways):/i)[0]
        .trim()
    }
  }

  const items = (parsed?.items && Array.isArray(parsed.items) && parsed.items.length > 0)
    ? parsed.items.filter((it) => it && (it.label || it.name || it.detail || it.description))
    : directItems

  const normalizedItems = items.map((it) => ({
    label: it.label || it.name || it.title || '',
    detail: it.detail || it.description || it.text || '',
    badge: it.badge || it.category || it.type || '',
  }))

  let keyPoints = (parsed?.key_points && Array.isArray(parsed.key_points) && parsed.key_points.length > 0)
    ? parsed.key_points.filter(Boolean)
    : directKeyPoints

  // Fallback: extract bullet points from text if key_points not structured
  if (keyPoints.length === 0 && typeof rawCandidate === 'string') {
    const parts = rawCandidate.split(/\n*(?:Key Takeaways|Key Points|Takeaways|Comprehensive Analysis):\s*/i)
    if (parts.length > 1) {
      const bulletSection = parts.slice(1).join('\n')
      const lines = bulletSection.split('\n')
      const bullets = lines
        .map((l) => l.trim())
        .filter((l) => /^[-*•]|\d+\./.test(l))
        .map((l) => l.replace(/^[-*•]\s*|\d+\.\s*/, '').trim())
        .filter(Boolean)
      if (bullets.length > 0) {
        keyPoints = bullets
      }
    }
  }

  const layoutType = parsed?.layout_type || directLayout

  return {
    summary: summary || '',
    items: normalizedItems,
    keyPoints,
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
    lines.push('', `### ${isSteps ? 'Steps' : 'Key Principles & Laws'}`)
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
