/* Pure data-normalization helpers for Phase 11 (Recipe detail & Cooking mode). */

import { parseRecipe, splitIngredient, splitStep, getIngredientEmoji } from '../../../../mobile/views/recipeParser.js'

function parseJsonObject(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch {
      return {}
    }
  }
  return {}
}

function parseJsonList(raw) {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
  return []
}

function cleanRecipeOverview(raw) {
  if (!raw || typeof raw !== 'string') return ''
  const cleaned = raw
    .replace(/^#+\s*[^\n]+\n+/g, '')
    .replace(/\n+##\s*(?:Caption|Pinned Comment|Visual Content|Ingredients|Steps|Instructions|Method|Directions|Mentioned)[\s\S]*/gi, '')
    .replace(/_{1,2}Summary, tags and the list above[\s\S]*?_{1,2}/gi, '')
    .replace(/\n*(?:\*\*)?Tags:(?:\*\*)?[^\n]*/gi, '')
    .replace(/^#+\s*(?:Overview|Summary|About)[^\n]*\n+/gi, '')
    .replace(/\*\*(?:Key Takeaways|Takeaways|Summary):\*\*\s*/gi, '')
    .trim()
  if (!cleaned || /^saved as plain link$/i.test(cleaned)) return ''
  return cleaned
}

export function parseChecklist(raw) {
  let list = raw
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list)
    } catch {
      list = []
    }
  }
  if (!Array.isArray(list)) return []
  return list
    .filter((entry) => entry && typeof entry === 'object' && String(entry.text || '').trim())
    .map((entry) => ({
      text: String(entry.text).trim(),
      done: Boolean(entry.done || entry.checked),
    }))
}

export function formatClock(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0))
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`
}

export function matchIngredientsForStep(stepText, ingredients) {
  const text = String(stepText || '').toLowerCase()
  if (!text || !Array.isArray(ingredients) || !ingredients.length) return []
  return ingredients.filter((ing) => {
    const words = String(ing?.name || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4)
    return words.some((w) => text.includes(w))
  })
}

const PLACEHOLDER_STEP_RES = [
  /^prepare ingredients:\s*gather and measure all recipe ingredients/i,
  /^cook and assemble:\s*combine ingredients and cook according to recipe/i,
  /^plate and serve:\s*season to taste,\s*garnish,\s*and enjoy fresh/i,
]

function isGenericPlaceholderStep(st) {
  const txt = typeof st === 'string'
    ? st
    : `${st?.title || ''}${st?.desc || st?.sub ? `: ${st.desc || st.sub}` : ''}`
  return PLACEHOLDER_STEP_RES.some((re) => re.test(txt.trim()))
}

function extractMarkdownRecipeSections(rawContent) {
  const text = String(rawContent || '')
  if (!text) return ''
  const chunks = []
  const re = /^#{1,3}\s*(Ingredients|Steps|Instructions|Method|Directions)\s*\n([\s\S]*?)(?=\n#{1,3}\s|\n---|\Z)/gim
  let m
  while ((m = re.exec(text)) !== null) {
    chunks.push(`${m[1]}\n${m[2].trim()}`)
  }
  return chunks.join('\n\n')
}

export function normalizeRecipeData(item) {
  if (!item) return null
  const entity = parseJsonObject(item.entity)
  const extra = parseJsonObject(item.extra_data)
  const attrs = parseJsonObject(entity.attributes)
  const overviewBlock = parseJsonObject(extra.overview_block || item.overview_block || entity.overview_block)
  const resources = parseJsonList(item.resources)

  const mdRecipeSections = extractMarkdownRecipeSections(item.content || item.text || '')
  const recipeResources = resources
    .filter((r) => String(r?.type || '').toLowerCase() === 'recipe')
    .map((r) => r.detail || '')
    .filter(Boolean)

  const recipeCorpus = [
    ...recipeResources,
    mdRecipeSections,
    item.caption || '',
    item.text_content || '',
  ]
    .filter(Boolean)
    .join('\n\n')

  // Strip checklist & summary before calling parseRecipe so stale DB checklists or prose notes never turn into fake ingredients/steps
  const safeRecipeItem = {
    ...item,
    checklist: undefined,
    summary: undefined,
    notes: undefined,
  }
  const parsed = recipeCorpus ? parseRecipe(recipeCorpus, safeRecipeItem) : { ingredients: [], steps: [] }

  // Prefer structured ingredient objects directly so unit fields (e.g. amount=400, unit="g") stay intact
  const structuredIngs = [
    overviewBlock.ingredients,
    extra.ingredients,
    entity.ingredients,
    attrs.ingredients,
    item.ingredients,
  ].find((arr) => Array.isArray(arr) && arr.length > 0)

  const rawIngredients = structuredIngs || (Array.isArray(parsed?.ingredients) ? parsed.ingredients : [])

  const ingredients = rawIngredients
    .map((ing) => {
      if (typeof ing === 'string') {
        const s = splitIngredient(ing)
        return { ...s, emoji: s.emoji || getIngredientEmoji(s.name || s.raw) }
      }
      const name = ing.name || ing.raw || ing.text || ''
      const qtyText =
        ing.qty != null && String(ing.qty).trim() !== ''
          ? String(ing.qty).trim()
          : [ing.amount ?? ing.quantity, ing.unit].filter((v) => v != null && String(v).trim() !== '').join(' ').trim()
      const raw = ing.raw || [qtyText, name].filter(Boolean).join(' ')
      return {
        raw,
        name,
        qty: qtyText,
        emoji: ing.emoji || getIngredientEmoji(name || raw),
      }
    })
    .filter((ing) => String(ing.name || ing.raw || '').trim())

  const structuredSteps = [
    overviewBlock.steps,
    extra.steps,
    entity.steps,
    attrs.steps,
    item.steps,
  ].find((arr) => Array.isArray(arr) && arr.length > 0)

  const hasExplicitStepSource = Boolean(
    structuredSteps ||
    recipeResources.length > 0 ||
    /\b(?:Steps|Instructions|Method|Directions)\b/i.test(mdRecipeSections) ||
    item.caption ||
    item.text_content
  )

  const rawSteps = hasExplicitStepSource
    ? (structuredSteps || (Array.isArray(parsed?.steps) ? parsed.steps : []))
        .filter((st) => !isGenericPlaceholderStep(st))
    : []

  const steps = rawSteps.map((st, idx) => {
    if (typeof st === 'string') {
      const s = splitStep(st)
      const matched = matchIngredientsForStep(`${s.title} ${s.sub}`, ingredients)
      return {
        index: idx,
        title: s.title || `Step ${idx + 1}`,
        desc: s.sub || '',
        minutes: s.minutes || 0,
        seconds: (s.minutes || 0) * 60,
        ingredients: matched,
      }
    }
    const mins = Number(st.minutes || (st.time ? Math.round(st.time / 60) : 0)) || 0
    const explicitIngs = Array.isArray(st.ingredients) && st.ingredients.length > 0 ? st.ingredients : null
    return {
      index: idx,
      title: st.title || `Step ${idx + 1}`,
      desc: st.desc || st.sub || '',
      minutes: mins,
      seconds: Number(st.time || mins * 60) || 0,
      ingredients: explicitIngs || matchIngredientsForStep(`${st.title || ''} ${st.desc || st.sub || ''}`, ingredients),
    }
  })

  const prepTime = attrs['Prep Time'] || attrs.prep_time || extra.prep_time || overviewBlock.prep_time || entity.prep_time || null
  const cookTime = attrs['Cook Time'] || attrs.cook_time || extra.cook_time || overviewBlock.cook_time || entity.cook_time || null
  const extractMinutes = (val) => {
    const m = String(val || '').match(/(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)?/i)
    if (!m) return 0
    const n = parseFloat(m[1])
    if (m[2] && /^h/i.test(m[2])) return Math.round(n * 60)
    return Math.round(n)
  }
  const combinedPrepCookMins = extractMinutes(prepTime) + extractMinutes(cookTime)
  const totalTime =
    attrs.total_time ||
    attrs.time ||
    extra.total_time ||
    overviewBlock.total_time ||
    entity.total_time ||
    (prepTime && !cookTime ? String(prepTime) : null) ||
    (combinedPrepCookMins > 0 ? `${combinedPrepCookMins} min` : null) ||
    parsed?.totalTime ||
    item.duration ||
    (item.duration_seconds ? `${Math.round(item.duration_seconds / 60)} min` : null)
  const rawServes =
    parsed?.servings ||
    attrs.serves ||
    attrs.servings ||
    attrs.yield ||
    extra.servings ||
    overviewBlock.servings ||
    entity.servings ||
    null
  const servesMatch = rawServes != null && rawServes !== '' ? String(rawServes).match(/\d+/) : null
  const baseServings = servesMatch ? Math.max(1, parseInt(servesMatch[0], 10)) : 4
  const serves = rawServes ? String(rawServes) : null
  const difficulty = attrs.difficulty || extra.difficulty || entity.difficulty || parsed?.difficulty || null
  const cuisine = attrs.cuisine || attrs.Cuisine || extra.cuisine || entity.cuisine || null
  const bestFor = attrs['Best For'] || attrs.best_for || null
  const season = attrs.Season || attrs.season || null
  const location = attrs.Location || attrs.location || null
  const takeaways = Array.isArray(overviewBlock.takeaways)
    ? overviewBlock.takeaways.map((t) => String(t || '').trim()).filter(Boolean)
    : []

  const detailsRows = []
  if (totalTime) detailsRows.push({ label: 'Time', value: String(totalTime) })
  if (prepTime) detailsRows.push({ label: 'Prep', value: String(prepTime) })
  if (cookTime) detailsRows.push({ label: 'Cook', value: String(cookTime) })
  if (serves) detailsRows.push({ label: 'Serves', value: serves })
  if (difficulty) detailsRows.push({ label: 'Difficulty', value: String(difficulty) })
  if (cuisine) detailsRows.push({ label: 'Cuisine', value: String(cuisine) })
  if (bestFor) detailsRows.push({ label: 'Best for', value: String(bestFor) })
  if (season) detailsRows.push({ label: 'Season', value: String(season) })
  if (location) detailsRows.push({ label: 'Setting', value: String(location) })

  const overview = cleanRecipeOverview(
    entity.synopsis ||
    entity.overview ||
    attrs.overview ||
    attrs.description ||
    extra.overview ||
    item.summary ||
    item.excerpt ||
    ''
  )

  let host = ''
  try {
    host = item.url ? new URL(item.url).hostname.replace(/^www\./, '') : ''
  } catch {
    host = ''
  }

  const isReel = Boolean(item.is_reel || (host && host.includes('instagram.com')))
  const sourceSubtitle = isReel
    ? 'Saved from a reel'
    : host
      ? `Saved from ${host}`
      : (entity.subtitle || 'Saved recipe')

  return {
    ingredients,
    steps,
    detailsRows,
    takeaways,
    prepTime: prepTime ? String(prepTime) : null,
    cookTime: cookTime ? String(cookTime) : null,
    totalTime: totalTime ? String(totalTime) : null,
    serves,
    baseServings,
    difficulty: difficulty ? String(difficulty) : null,
    cuisine: cuisine ? String(cuisine) : null,
    overview,
    sourceSubtitle,
    isReel,
    host,
    checklist: parseChecklist(item.checklist),
  }
}
