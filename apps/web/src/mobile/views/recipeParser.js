const QTY_KEYWORDS = 'to taste|to serve|as needed|a pinch|for garnish|for topping|for sprinkling|to top|for frying|for dusting|for greasing|optional'
const KEY_TAIL_RE = new RegExp(`^(.+?)\\s+(${QTY_KEYWORDS})$`, 'i')
const QTY_TAIL_RE = /^(.+?)\s+(\d[\d.,/×x]*(?:\s*[a-zA-Zµ°%][a-zA-Zµ°%./-]*)?|\([^)]+\))$/
const QTY_HEAD_RE = /^(\d[\d.,/×x]*(?:\s*[a-zA-Zµ°%][a-zA-Zµ°%./-]*)?)\s+(.+)$/

export function normalizeFractions(str) {
  if (!str) return ''
  return String(str)
    .replace(/¼/g, ' 1/4')
    .replace(/½/g, ' 1/2')
    .replace(/¾/g, ' 3/4')
    .replace(/⅓/g, ' 1/3')
    .replace(/⅔/g, ' 2/3')
    .replace(/⅛/g, ' 1/8')
    .replace(/⅜/g, ' 3/8')
    .replace(/⅝/g, ' 5/8')
    .replace(/⅞/g, ' 7/8')
    .replace(/\s+/g, ' ')
    .trim()
}

export function splitIngredient(raw) {
  const text = normalizeFractions(String(raw || '').trim())
  if (!text) return { raw: '', name: '', qty: '' }

  // Strip leading list decorations/emojis
  const clean = text
    .replace(/^[-*+•▫️▪️◽◾◻️◼️👉🛒🥄]+\s*/u, '')
    .replace(/^\d+[.)]\s*/, '')
    .trim()

  if (!clean) return { raw: text, name: text, qty: '' }

  // Handle "Ingredient - Quantity" format common in social reels (e.g. "Oil - 1 Tbsp", "Garlic - 1 Tbsp (finely chopped)", "Coriander - for garnish")
  const dashSep = clean.match(/^([a-zA-Z\s&',/]+?)\s*[-–—:]\s+(\d.+|\([^)]+\)|to taste|to serve|as needed|a pinch|for garnish|for topping|for sprinkling|to top|for frying|for dusting|for greasing|optional.*)$/i)
  if (dashSep) {
    return {
      raw: text,
      name: dashSep[1].trim(),
      qty: dashSep[2].trim(),
    }
  }

  const key = clean.match(KEY_TAIL_RE)
  if (key) return { raw: text, name: key[1].replace(/[,;:–—-]+$/, '').trim(), qty: key[2].toLowerCase() }

  const tail = clean.match(QTY_TAIL_RE)
  if (tail) return { raw: text, name: tail[1].replace(/[,;:–—-]+$/, '').trim(), qty: tail[2].trim() }

  const head = clean.match(QTY_HEAD_RE)
  if (head) return { raw: text, name: head[2].replace(/^of\s+/i, '').replace(/^[–—:-]\s*/, '').trim(), qty: head[1].trim() }

  return { raw: text, name: clean.replace(/[,;:–—-]+$/, '').trim(), qty: '' }
}

const STEP_SPLIT_RE = /^(.+?)\s*(?:\s[\u2014\u2013-]\s|\s\/\s|\s*:\s)(.+)$/
const STEP_MINUTES_RE = /\b(\d+)\s*(?:minutes?|mins?)\b/i
const STEP_PREFIX_RE = /^(?:step\s*\d+[:.\s-]*|\d+[:.)\s-]+)/i

export function splitStep(raw) {
  const text = String(raw || '').trim()
  if (!text) return { title: '', sub: '', minutes: 0 }

  const timeMatch = text.match(STEP_MINUTES_RE)
  const minutes = timeMatch ? Math.max(1, parseInt(timeMatch[1], 10) || 0) : 0

  const cleaned = text.replace(STEP_PREFIX_RE, '').trim()
  if (!cleaned) return { title: text, sub: '', minutes }

  const split = cleaned.match(STEP_SPLIT_RE)
  if (split && split[1] && split[2] && split[1].length < 40) {
    return {
      title: split[1].trim(),
      sub: split[2].trim(),
      minutes,
    }
  }

  const firstSentenceMatch = cleaned.match(/^([^.!?\n]+[.!?])\s*(.*)$/s)
  if (firstSentenceMatch && firstSentenceMatch[2]?.trim()) {
    return {
      title: firstSentenceMatch[1].trim(),
      sub: firstSentenceMatch[2].trim(),
      minutes,
    }
  }

  return {
    title: cleaned,
    sub: '',
    minutes,
  }
}

export function scaleQuantity(qtyStr, baseServings = 4, currentServings = 4) {
  if (!qtyStr || typeof qtyStr !== 'string') return qtyStr || ''
  const trimmed = normalizeFractions(qtyStr.trim())
  if (!trimmed) return ''

  const base = Number(baseServings) || 4
  const current = Number(currentServings) || base
  if (current === base) return trimmed

  const ratio = current / base

  // Match compound fractions e.g. "1 1/2" or "2 1/4"
  const compoundMatch = trimmed.match(/^(\d+)\s+(\d+)\/(\d+)\s*(.*)$/)
  if (compoundMatch) {
    const whole = parseFloat(compoundMatch[1]) || 0
    const frac = (Number(compoundMatch[2]) / Number(compoundMatch[3])) || 0
    const total = (whole + frac) * ratio
    const scaled = Math.round(total * 10) / 10
    const unit = compoundMatch[4] ? ` ${compoundMatch[4].trim()}` : ''
    return `${scaled}${unit}`
  }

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

const MEASURE_UNITS_RE = /\b(?:\d+[\d.,/]*|\d+\s+\d+\/\d+|\d*\.?\d+)\s*(?:tbsp|tbsps|tablespoons?|tsp|tsps|teaspoons?|cups?|c\b|grams?|g\b|kg|kilos?|oz|ounces?|lbs?|pounds?|ml|milliliters?|l\b|liters?|litres?|pinch|pinches|dash|dashes|cloves?|cans?|slices?|pieces?|bunch|bunches|sprigs?|stalks?|packages?|pkgs?|packets?|handfuls?|drizzles?|drops?|heads?)\b/i

export function stripAllEmojiAndDecorations(str) {
  if (!str) return ''
  return String(str)
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2000}-\u{27BF}\u{FE00}-\u{FE0F}\u{E0020}-\u{E007F}]/gu, '')
    .replace(/^[0-9#*]\uFE0F?\u20E3/gu, '')
    .replace(/[*_`#~]/g, '')
    .replace(/^[:：\s\-—–]+|[:：\s\-—–]+$/g, '')
    .trim()
}

export function isSocialNoiseOrJunk(str, itemTitle = '') {
  if (!str) return true
  const trimmed = str.trim()
  if (!trimmed) return true

  // Hashtags line: e.g. #CreamyPasta #CheesePasta or #EasyRecipes
  if (/^#\w+/i.test(trimmed) || (trimmed.match(/#\w+/g) || []).length >= 2) return true

  // Social media tags / calls to action
  if (/^(?:follow|subscribe|like|share|comment|save this|link in bio|credits?|foodreels|reels?|audio|sound|instagram|tiktok)\b/i.test(trimmed)) return true

  // Promo / intro text e.g. "Learn how to make a super creamy..." or "Super creamy, cheesy & full of flavour!"
  if (/^(?:learn how to|here is how|here's how|today we are making|this is the best|you have to try|so easy to make|perfect for|super creamy.*flavour|one of my all time)\b/i.test(trimmed)) return true

  // Exact or near match with item title
  if (itemTitle && stripAllEmojiAndDecorations(trimmed).toLowerCase() === stripAllEmojiAndDecorations(itemTitle).toLowerCase()) return true

  // Step action or measured ingredient lines are never social noise
  const lineWithoutNumber = trimmed.replace(STEP_NUMBER_START_RE, '').replace(/^[-*+•▫️▪️◽◾◻️◼️👉🛒🥄]+\s*/u, '').trim()
  if (ACTION_VERBS_RE.test(lineWithoutNumber)) return false
  if (MEASURE_UNITS_RE.test(lineWithoutNumber)) return false

  // Dish name ending in "recipe" or containing "recipe" without context
  if (/\brecipe\b/i.test(trimmed) && !/for this recipe\b/i.test(trimmed)) return true

  return false
}

const ACTION_VERBS_RE = /^(?:heat|add|cook|garnish|bake|boil|stir|pour|whisk|mix|season|sear|serve|chop|dice|drain|saute|sauté|simmer|roast|fry|combine|preheat|remove|transfer|cover|let|wait|turn|flip|place|blend|melt)\b/i
const STEP_NUMBER_START_RE = /^(?:[0-9\u{30}-\u{39}]\uFE0F?\u20E3|\d+[.)]+(?:\s+|$)|(?:\d+\s*[-—–]\s+)|step\s*\d+[:.\s-]*)/iu

export function parseRecipe(text, item = null) {
  const result = { ingredients: [], steps: [] }

  const addIngredient = (val) => {
    if (!val) return
    let str = ''
    if (typeof val === 'string') {
      str = val.trim()
    } else if (typeof val === 'object') {
      if (val.text) {
        str = val.text.trim()
      } else if (val.name) {
        const amt = val.amount || val.qty || val.quantity || ''
        str = amt ? `${val.name} ${amt}`.trim() : val.name.trim()
      }
    }
    if (!str) return
    if (isSocialNoiseOrJunk(str, item?.title)) return
    const cleaned = str.replace(/^[-*+•▫️▪️◽◾◻️◼️👉🛒🥄]+\s*/u, '').trim()
    if (ACTION_VERBS_RE.test(cleaned) && cleaned.length > 25) return
    if (/^(?:step\s*\d+|\d+[.)]\s+)/i.test(cleaned)) return
    if (!result.ingredients.includes(str)) {
      result.ingredients.push(str)
    }
  }

  const addStep = (val) => {
    if (!val) return
    let str = ''
    if (typeof val === 'string') {
      str = val.trim()
    } else if (typeof val === 'object') {
      const instr = val.instruction || val.text || val.title || val.description || ''
      const time = val.time || val.timer_seconds ? ` (${val.time || Math.round(val.timer_seconds / 60) + ' min'})` : ''
      str = `${instr}${time}`.trim()
    }
    // Clean step prefix and emoji
    const cleaned = str
      .replace(STEP_NUMBER_START_RE, '')
      .replace(/^[-*+•▫️▪️◽◾◻️◼️👉🛒🥄]+\s*/u, '')
      .trim()
    if (cleaned && cleaned.length > 5 && !result.steps.includes(cleaned) && !isSocialNoiseOrJunk(cleaned, item?.title)) {
      result.steps.push(cleaned)
    }
  }

  // 1. Structured data in extra_data, item properties or overview_block
  let extra = item?.extra_data
  if (typeof extra === 'string') {
    try { extra = JSON.parse(extra) } catch { extra = {} }
  }

  const block = extra?.overview_block || item?.overview_block
  if (Array.isArray(block?.ingredients)) {
    block.ingredients.forEach(addIngredient)
  }
  if (Array.isArray(block?.steps)) {
    block.steps.forEach(addStep)
  }

  const entity = item?.entity && typeof item.entity === 'object' ? item.entity : {}
  const attrs = entity.attributes && typeof entity.attributes === 'object' ? entity.attributes : {}
  const rawIngs = attrs.ingredients || entity.ingredients || item?.ingredients || extra?.ingredients || extra?.recipe?.ingredients
  if (Array.isArray(rawIngs)) {
    rawIngs.forEach(addIngredient)
  } else if (typeof rawIngs === 'string' && rawIngs.trim()) {
    try {
      const parsed = JSON.parse(rawIngs)
      if (Array.isArray(parsed)) parsed.forEach(addIngredient)
    } catch {
      rawIngs.split(/[\n,]+/).forEach(addIngredient)
    }
  }

  const rawSteps = attrs.steps || attrs.instructions || entity.steps || entity.instructions || item?.steps || extra?.steps || extra?.instructions
  if (Array.isArray(rawSteps)) {
    rawSteps.forEach(addStep)
  } else if (typeof rawSteps === 'string' && rawSteps.trim()) {
    try {
      const parsed = JSON.parse(rawSteps)
      if (Array.isArray(parsed)) parsed.forEach(addStep)
    } catch {
      rawSteps.split(/\n+/).forEach(addStep)
    }
  }

  // 2. Parse text content (caption, text_content, notes) — exclude summary and description to prevent AI overview leaking into steps
  const fullText = [
    text,
    item?.caption,
    item?.text_content,
    item?.notes,
  ].filter(Boolean).join('\n\n')

  if (fullText) {
    let section = ''
    const candidateIngredientLines = []
    const candidateStepLines = []

    for (const rawLine of String(fullText).split('\n')) {
      const line = rawLine.trim()
      if (!line) continue

      // Ignore hashtags and social noise immediately
      if (isSocialNoiseOrJunk(line, item?.title)) continue

      const strippedHeading = stripAllEmojiAndDecorations(line)
      const cleanAlpha = strippedHeading.replace(/[^a-zA-Z\s]/g, '').trim().toLowerCase()

      // Section switches
      if (/^(?:ingredients?|what you('?ll| need)|for the [a-z\s]+|sauce|dressing|dough|filling|toppings?|marinade|batter|crust|seasonings?|you('?ll| will) need|recipe)$/i.test(cleanAlpha)) {
        section = 'ingredients'
        continue
      }
      if (/^(?:steps?|instructions?|method|directions?|preparation|how to make|how to cook|procedure)$/i.test(cleanAlpha)) {
        section = 'steps'
        continue
      }
      if (/^(?:notes?|nutrition|source|macros?|equipment|storage|tags?|credits?|faqs?)$/i.test(cleanAlpha) || /^#{1,6}\s/.test(line)) {
        section = ''
        continue
      }

      // Check for step action lines even while in ingredients section (e.g. 1️⃣ Heat oil...)
      const startsWithStepNumber = STEP_NUMBER_START_RE.test(line)
      const lineWithoutBullet = line.replace(/^[-*+•▫️▪️◽◾◻️◼️👉🛒🥄]+\s*/u, '').replace(STEP_NUMBER_START_RE, '').trim()
      const startsWithActionVerb = ACTION_VERBS_RE.test(lineWithoutBullet)

      if (startsWithStepNumber || (startsWithActionVerb && lineWithoutBullet.length > 25)) {
        section = 'steps'
        addStep(lineWithoutBullet)
        continue
      }

      const itemText = line
        .replace(/^[-*+•▫️▪️◽◾◻️◼️👉🛒🥄]+\s*/u, '')
        .replace(/^\[[ xX]\]\s*/, '')
        .replace(/^\d+[.)]\s*/, '')
        .trim()
      if (!itemText) continue

      if (section === 'ingredients') {
        // Validate that this line is a genuine ingredient, not an outro or title
        const hasMeasurement = MEASURE_UNITS_RE.test(itemText) || KEY_TAIL_RE.test(itemText) || QTY_HEAD_RE.test(itemText)
        const hasFoodEmoji = getIngredientEmoji(itemText) !== '🍽️'
        if (hasMeasurement || hasFoodEmoji) {
          addIngredient(itemText)
        }
      } else if (section === 'steps') {
        if (!ACTION_VERBS_RE.test(itemText) && !STEP_NUMBER_START_RE.test(itemText) && (MEASURE_UNITS_RE.test(itemText) || KEY_TAIL_RE.test(itemText))) {
          addIngredient(itemText)
        } else {
          addStep(itemText)
        }
      } else {
        if (/^(?:step\s*\d+|\d+[.)])\s+/i.test(itemText)) {
          candidateStepLines.push(itemText)
        } else if (MEASURE_UNITS_RE.test(itemText) || KEY_TAIL_RE.test(itemText)) {
          candidateIngredientLines.push(itemText)
        }
      }
    }

    if (result.ingredients.length === 0 && candidateIngredientLines.length > 0) {
      candidateIngredientLines.forEach(addIngredient)
    }

    if (result.steps.length === 0 && candidateStepLines.length > 0) {
      candidateStepLines.forEach(addStep)
    }
  }

  // 3. Fallback to checklist if no ingredients parsed
  if (result.ingredients.length === 0 && item?.checklist) {
    let cl = item.checklist
    if (typeof cl === 'string') {
      try { cl = JSON.parse(cl) } catch { cl = [] }
    }
    if (Array.isArray(cl) && cl.length > 0) {
      for (const entry of cl) {
        if (entry?.text) addIngredient(entry.text)
      }
    }
  }

  // 4. Fallback steps extraction from summary, notes or caption so Cooking Mode always functions
  if (result.steps.length === 0) {
    const fallbackText = [text, item?.summary, item?.notes, item?.caption, item?.text_content].filter(Boolean).join('\n\n')
    if (fallbackText) {
      const candidates = fallbackText
        .split(/(?:\r?\n)+/)
        .map((l) => stripAllEmojiAndDecorations(l).replace(/^[-*+•▫️▪️👉]+\s*/u, '').replace(/^\d+[.)]\s*/, '').trim())
        .filter((l) => l.length > 15 && !isSocialNoiseOrJunk(l) && !/^(ingredients|what you|tags|overview|resources|recipe):?/i.test(l))
      if (candidates.length >= 2) {
        for (const c of candidates.slice(0, 8)) {
          addStep(c)
        }
      }
    }
  }

  if (result.steps.length === 0) {
    result.steps = [
      'Prepare Ingredients: Gather and measure all recipe ingredients ready for prep.',
      'Cook and Assemble: Combine ingredients and cook according to recipe notes or video.',
      'Plate and Serve: Season to taste, garnish, and enjoy fresh.',
    ]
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
