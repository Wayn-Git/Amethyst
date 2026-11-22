const QTY_KEYWORDS = 'to taste|to serve|as needed|a pinch|for garnish|for frying|for dusting|for greasing|optional'
const KEY_TAIL_RE = new RegExp(`^(.+?)\\s+(${QTY_KEYWORDS})$`, 'i')
const QTY_TAIL_RE = /^(.+?)\s+(\d[\d.,/×x]*(?:\s*[a-zA-Zµ°%][a-zA-Zµ°%./-]*)?|\([^)]+\))$/
const QTY_HEAD_RE = /^(\d[\d.,/×x]*(?:\s*[a-zA-Zµ°%][a-zA-Zµ°%./-]*)?)\s+(.+)$/

export function splitIngredient(raw) {
  const text = String(raw || '').trim()
  if (!text) return { raw: '', name: '', qty: '' }
  const key = text.match(KEY_TAIL_RE)
  if (key) return { raw: text, name: key[1].replace(/[,;]$/, ''), qty: key[2].toLowerCase() }
  const tail = text.match(QTY_TAIL_RE)
  if (tail) return { raw: text, name: tail[1].replace(/[,;]$/, ''), qty: tail[2] }
  const head = text.match(QTY_HEAD_RE)
  if (head) return { raw: text, name: head[2], qty: head[1] }
  return { raw: text, name: text, qty: '' }
}

const STEP_SPLIT_RE = /^(.+?)\s*(?:\s[\u2014\u2013-]\s|\s\/\s|\s*:\s)(.+)$/
const STEP_MINUTES_RE = /\b(\d+)\s*(?:minutes?|mins?)\b/i

export function splitStep(raw) {
  const text = String(raw || '').trim()
  if (!text) return { title: '', sub: '', minutes: 0 }
  const split = text.match(STEP_SPLIT_RE)
  const timeMatch = text.match(STEP_MINUTES_RE)
  return {
    title: (split ? split[1] : text).trim(),
    sub: split ? split[2].trim() : '',
    minutes: timeMatch ? Math.max(1, parseInt(timeMatch[1], 10) || 0) : 0,
  }
}

export function scaleQuantity(qtyStr, baseServings = 4, currentServings = 4) {
  if (!qtyStr || typeof qtyStr !== 'string') return qtyStr || ''
  const trimmed = qtyStr.trim()
  if (!trimmed) return ''

  const base = Number(baseServings) || 4
  const current = Number(currentServings) || base
  if (current === base) return trimmed

  const ratio = current / base

  // Match numbers and fractions (e.g. "1/2", "3/4", "200", "1.5")
  const numMatch = trimmed.match(/^(\d+\/\d+|\d+(?:\.\d+)?)\s*(.*)$/)
  if (!numMatch) {
    const tailNumMatch = trimmed.match(/^(.*?)(\d+\/\d+|\d+(?:\.\d+)?)$/)
    if (!tailNumMatch) return trimmed
    let val = 0
    if (tailNumMatch[2].includes('/')) {
      const [n, d] = tailNumMatch[2].split('/')
      val = (Number(n) / Number(d)) || 0
    } else {
      val = parseFloat(tailNumMatch[2]) || 0
    }
    const scaled = Math.round(val * ratio * 10) / 10
    return `${tailNumMatch[1]}${scaled}`.trim()
  }

  let numVal = 0
  if (numMatch[1].includes('/')) {
    const [num, den] = numMatch[1].split('/')
    numVal = (Number(num) / Number(den)) || 0
  } else {
    numVal = parseFloat(numMatch[1]) || 0
  }

  if (numVal <= 0) return trimmed
  const scaled = Math.round(numVal * ratio * 10) / 10
  const unit = numMatch[2] ? ` ${numMatch[2].trim()}` : ''
  return `${scaled}${unit}`
}

export function parseRecipe(text, item = null) {
  const result = { ingredients: [], steps: [] }

  // 1. Check overview_block in extra_data or summary
  let extra = item?.extra_data
  if (typeof extra === 'string') {
    try { extra = JSON.parse(extra) } catch { extra = {} }
  }
  const block = extra?.overview_block || item?.overview_block
  if (block?.type === 'ingredients_and_steps' || (Array.isArray(block?.ingredients) && block.ingredients.length > 0)) {
    for (const ing of block.ingredients || []) {
      if (typeof ing === 'string' && ing.trim()) {
        result.ingredients.push(ing.trim())
      } else if (ing && typeof ing === 'object' && ing.name) {
        result.ingredients.push(ing.amount ? `${ing.name} ${ing.amount}` : ing.name)
      }
    }
    for (const st of block.steps || []) {
      if (typeof st === 'string' && st.trim()) {
        result.steps.push(st.trim())
      } else if (st && typeof st === 'object' && st.instruction) {
        const timeStr = st.time ? ` (${st.time})` : ''
        result.steps.push(`${st.instruction}${timeStr}`)
      }
    }
  }

  // 2. Parse text content
  if (text) {
    let section = ''
    for (const rawLine of String(text).split('\n')) {
      const line = rawLine.trim()
      if (!line) continue
      const heading = line.replace(/^#{1,6}\s*/, '').replace(/[*_`]/g, '').replace(/:$/, '').toLowerCase()
      if (/^(ingredients|what you.?ll need)$/.test(heading)) {
        section = 'ingredients'
        continue
      }
      if (/^(steps|instructions|method|directions|preparation)$/.test(heading)) {
        section = 'steps'
        continue
      }
      if (/^#{1,6}\s/.test(line) || /^(notes|nutrition|source|equipment)\s*:?$/i.test(line)) {
        section = ''
        continue
      }
      const itemText = line.replace(/^[-*+]\s+/, '').replace(/^\[[ xX]\]\s*/, '').replace(/^\d+[.)]\s*/, '').trim()
      if (!itemText) continue
      if (section === 'ingredients' && !result.ingredients.includes(itemText)) {
        result.ingredients.push(itemText)
      }
      if (section === 'steps' && !result.steps.includes(itemText)) {
        result.steps.push(itemText)
      }
    }
  }

  // 3. Fallback to checklist if no ingredients parsed from text or block
  if (result.ingredients.length === 0 && item?.checklist) {
    let cl = item.checklist
    if (typeof cl === 'string') {
      try { cl = JSON.parse(cl) } catch { cl = [] }
    }
    if (Array.isArray(cl) && cl.length > 0) {
      for (const entry of cl) {
        if (entry?.text) result.ingredients.push(entry.text.trim())
      }
    }
  }

  return result
}

export function getIngredientEmoji(rawName) {
  const name = String(rawName || '').toLowerCase()
  if (!name) return '🍽️'
  if (/garlic/i.test(name)) return '🧄'
  if (/onion|shallot|scallion|leek|chive/i.test(name)) return '🧅'
  if (/pasta|spaghetti|fettuccine|linguine|penne|rigatoni|noodle|ramen|macaroni|lasagna/i.test(name)) return '🍝'
  if (/butter|ghee|margarine/i.test(name)) return '🧈'
  if (/olive\s*oil|oil|olive|vinegar/i.test(name)) return '🫒'
  if (/cheese|parmesan|parmigiano|mozzarella|cheddar|ricotta|gouda|feta|pecorino|provolone/i.test(name)) return '🧀'
  if (/tomato|tomatoes|marinara|passata/i.test(name)) return '🍅'
  if (/heavy\s*cream|cream|milk|buttermilk|yogurt|sour\s*cream/i.test(name)) return '🥛'
  if (/egg|eggs|yolk/i.test(name)) return '🥚'
  if (/chicken|poultry|turkey/i.test(name)) return '🍗'
  if (/beef|steak|meat|lamb|veal/i.test(name)) return '🥩'
  if (/bacon|pancetta|ham|prosciutto|pork|sausage/i.test(name)) return '🥓'
  if (/fish|salmon|tuna|cod|tilapia|halibut|anchovy|anchovies/i.test(name)) return '🐟'
  if (/shrimp|prawn|prawns|crab|lobster|seafood/i.test(name)) return '🦐'
  if (/mushroom|mushrooms|champignon|portobello/i.test(name)) return '🍄'
  if (/salt|black\s*pepper|white\s*pepper|seasoning|kosher\s*salt/i.test(name)) return '🧂'
  if (/chili|chilli|jalapeño|jalapeno|habanero|cayenne|paprika|peppercorn|sriracha/i.test(name)) return '🌶️'
  if (/lemon|lime|citrus|zest/i.test(name)) return '🍋'
  if (/basil|parsley|oregano|rosemary|thyme|herb|herbs|cilantro|coriander|mint|sage|dill|tarragon/i.test(name)) return '🌿'
  if (/rice|risotto|grain|quinoa|oat|oats/i.test(name)) return '🍚'
  if (/bread|toast|crumb|breadcrumbs|baguette|bun|brioche/i.test(name)) return '🍞'
  if (/flour|wheat|dough|yeast|cornstarch/i.test(name)) return '🌾'
  if (/sugar|honey|syrup|maple|sweetener|agave|molasses/i.test(name)) return '🍯'
  if (/potato|potatoes/i.test(name)) return '🥔'
  if (/carrot|carrots/i.test(name)) return '🥕'
  if (/bell\s*pepper|capsicum/i.test(name)) return '🫑'
  if (/avocado|guacamole/i.test(name)) return '🥑'
  if (/broccoli|cauliflower|broccolini/i.test(name)) return '🥦'
  if (/cucumber|zucchini|courgette/i.test(name)) return '🥒'
  if (/corn|sweetcorn|maize/i.test(name)) return '🌽'
  if (/salad|lettuce|spinach|greens|arugula|kale|cabbage/i.test(name)) return '🥗'
  if (/apple|apples/i.test(name)) return '🍎'
  if (/banana|bananas/i.test(name)) return '🍌'
  if (/orange|tangerine|clementine/i.test(name)) return '🍊'
  if (/strawberry|strawberries|berry|berries|blueberry|blueberries|raspberry|raspberries/i.test(name)) return '🍓'
  if (/grape|grapes|raisin|raisins/i.test(name)) return '🍇'
  if (/watermelon|melon/i.test(name)) return '🍉'
  if (/peach|apricot/i.test(name)) return '🍑'
  if (/cherry|cherries/i.test(name)) return '🍒'
  if (/pineapple/i.test(name)) return '🍍'
  if (/coconut/i.test(name)) return '🥥'
  if (/nut|nuts|walnut|walnuts|almond|almonds|peanut|peanuts|cashew|pecan|pistachio/i.test(name)) return '🥜'
  if (/bean|beans|chickpea|chickpeas|lentil|lentils|peas/i.test(name)) return '🫘'
  if (/wine|white\s*wine|red\s*wine/i.test(name)) return '🍷'
  if (/beer|ale|cider/i.test(name)) return '🍺'
  if (/water|broth|stock|bouillon|soup/i.test(name)) return '🥣'
  if (/chocolate|cocoa|cacao/i.test(name)) return '🍫'
  if (/coffee|espresso/i.test(name)) return '☕'
  if (/tea|matcha/i.test(name)) return '🍵'
  if (/vanilla/i.test(name)) return '🍦'
  return '🍽️'
}
