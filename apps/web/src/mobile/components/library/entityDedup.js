/* Pure ESM entity & store-link deduplication helpers for Mobile Library. */

const TRACKING_PARAM_NAMES = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'yclid',
  'mc_cid',
  'mc_eid',
  'igsh',
  'igshid',
  'ig_rid',
  'rpxt',
  'ref',
  'ref_',
  'ref_src',
  'ref_url',
  'referrer',
  'source',
  'src',
  'tag',
  'linkcode',
  'linkid',
  'camp',
  'creative',
  'creativeasin',
  'ascsubtag',
  'si',
  's',
  't',
  'feature',
  'context',
  'mibextid',
  'sender_device',
  'share_id',
  'xtok',
  'mdxt',
  'cplk',
  'vrfl',
  'dlrf',
  'psln',
  'obrf',
  'dpr',
  'spm',
  'aff_id',
  'affiliate_id',
  'tracking_id',
])

const STORE_HOST_PATTERN = /(?:^|\.)(?:amazon|amzn|bestbuy|walmart|target|sony|bose|apple|bhphotovideo|newegg|microcenter|costco|homedepot|lowes|ebay|etsy|aliexpress|flipkart|myntra)\./i

const GENERIC_TITLES = new Set([
  'link',
  'site',
  'website',
  'webpage',
  'url',
  'store',
  'shop',
  'product',
  'entity',
  'other',
  'link from content',
  'related link',
  'original source',
  'source',
])

const STORE_SUFFIX_PAREN_RE = /\s*[\(\[](?:amazon(?:\.[a-z.]+)?|best\s*buy(?:\.[a-z.]+)?|walmart(?:\.[a-z.]+)?|target(?:\.[a-z.]+)?|ebay(?:\.[a-z.]+)?|apple(?:\.[a-z.]+)?|b&h(?:\s*photo)?|bhphotovideo|newegg|costco|etsy|aliexpress|flipkart|steam|store|shop|official(?:\s*(?:store|site))?|website)[\)\]]\s*$/i
const STORE_SUFFIX_SEP_RE = /\s*(?:[-–|·]|on|at)\s+(?:amazon(?:\.[a-z.]+)?|best\s*buy(?:\.[a-z.]+)?|bestbuy(?:\.[a-z.]+)?|walmart(?:\.[a-z.]+)?|target(?:\.[a-z.]+)?|ebay(?:\.[a-z.]+)?|apple(?:\.[a-z.]+)?|b&h(?:\s*photo)?|bhphotovideo|newegg|costco|etsy|aliexpress|flipkart|steam|official\s*(?:store|site))\s*$/i
const LEADING_BUY_RE = /^(?:buy|shop|order|get)\s+/i

const KIND_ALIASES = {
  film: 'movie',
  show: 'show',
  series: 'show',
  tv: 'show',
  novel: 'book',
  reading: 'book',
  destination: 'place',
  restaurant: 'place',
  cafe: 'place',
  travel: 'place',
  spot: 'place',
  hardware: 'product',
  gear: 'product',
  gadget: 'product',
  software: 'tool',
  framework: 'library',
  'open-source library': 'library',
  'open source library': 'library',
  'open-source': 'library',
  repository: 'repo',
  github: 'repo',
  package: 'library',
  project: 'repo',
  code: 'repo',
  website: 'resource',
  site: 'resource',
}

const GENERIC_KINDS = new Set(['', 'link', 'other', 'url', 'entity'])
const EXPLICIT_MOVIE_KINDS = new Set(['movie', 'film', 'show', 'series', 'tv', 'anime', 'documentary'])
const DEDICATED_CHILD_SCREENS = new Set(['movie', 'show', 'book', 'game', 'place', 'product', 'podcast', 'recipe'])

const FILM_URL_RE = /(?:imdb\.com\/title\/|letterboxd\.com\/film\/|themoviedb\.org\/(?:movie|tv)\/)/i
// Case-sensitive proper-name match so phrases like "directed by passion" do not fire.
const PROPER_CREDIT_RE = /\b(?:[Dd]irected\s+[Bb]y|[Ss]tarring)\s+[A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+){0,3}/
const POSITIVE_RELEASE_RE = /\b(?:feature\s+film|in\s+theaters|in\s+cinemas|official\s+trailer|teaser\s+trailer|box\s+office|theatrical\s+release|now\s+playing|rotten\s+tomatoes|academy\s+award|oscar[- ]winning|world\s+premiere|festival\s+premiere|runtime\s*:|cast\s*:|season\s+\d+\s+episode\s+\d+)\b/i
const STANDALONE_FILM_TAGS = new Set([
  'movie', 'movies', 'film', 'films', 'tv', 'series', 'show', 'shows', 'television', 'anime', 'documentary',
])
const NON_FILM_TERMS_RE = /\b(?:cinematic|cinematography|shader|shaders|mod|mods|modding|modpack|plugin|plugins|extension|extensions|lut|luts|preset|presets|photorealistic|blender|unreal|unity|godot|minecraft|gameplay|gaming|playthrough|b-?roll|software|recipe|recipes|tutorial|programming|coding|library|framework|dataset|repo|github|npm|pypi|workflow|davinci|premiere|lightroom|after\s+effects|capcut|figma|css|webgl|three\.?js|color\s+grading|colour\s+grading|camera\s+settings|travel\s+reel|travel\s+vlog|film\s+look|film\s+grain|film\s+emulation|movie\s+look|movie\s+style|cinema\s+mode|cinema\s+camera|visual\s+pack|resource\s+pack|texture\s+pack|iris\s+loader|optifine|fabric\s+loader|forge\s+loader|game\s+mod|ai\s+video|video\s+editing|photo\s+editing|motion\s+graphics|lighting\s+preset|shader\s+graph)\b/i
const STRICT_NON_FILM_TITLE_RE = /\b(?:minecraft|modpack|shader|shaders|iris\s+loader|optifine|fabric\s+loader|forge\s+loader|color\s+grading|colour\s+grading|lut|luts|camera\s+settings|travel\s+reel|travel\s+vlog|b-?roll|tutorial|recipe|recipes|davinci\s+resolve|blender|unreal\s+engine|gameplay|playthrough|video\s+editing|photo\s+editing|motion\s+graphics)\b/i
const DOMINANT_NON_FILM_RE = /\b(?:mod|mods|modpack|modding|shader|shaders|iris\s+loader|optifine|fabric\s+loader|forge\s+loader|minecraft|plugin|plugins|extension|lut|luts|preset|presets|color\s+grading|colour\s+grading|camera\s+settings|travel\s+reel|travel\s+vlog|b-?roll|tutorial|recipe|recipes|ingredients|programming|coding|software|library|framework|dataset|repo|github|npm|pypi|workflow|davinci\s+resolve|blender|unreal\s+engine|unity|gameplay|playthrough|video\s+editing|photo\s+editing|motion\s+graphics)\b/gi
const NON_FILM_TAG_SET = new Set([
  'cinematic', 'mod', 'mods', 'shader', 'shaders', 'plugin', 'plugins', 'minecraft',
  'gaming', 'gameplay', 'blender', 'unreal', 'unity', 'video-editing', 'photo-editing',
  'color-grading', 'lut', 'luts', 'tutorial', 'recipe', 'cooking', 'food', 'travel',
  'programming', 'coding', 'software', 'tools', 'tool', 'library', 'repo', 'workflow',
  'colorgrading', 'gamedev', '3d', 'vfx', 'photography', 'videography', 'ai', 'framework',
  'dataset', 'extension', 'extensions',
])

export function safeHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!/^https?:\/\//i.test(trimmed)) return ''
  try {
    const parsed = new URL(trimmed)
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') ? trimmed : ''
  } catch {
    return ''
  }
}

export function isGenuineMovieContext({
  title = '',
  text = '',
  summary = '',
  caption = '',
  notes = '',
  url = '',
  tags = [],
  extra_data = null,
  verifiedTmdbMatch = false,
} = {}) {
  const titleStr = String(title || '')
  const bodyStr = [text, summary, caption, notes, url]
    .filter((v) => typeof v === 'string' && v.trim())
    .join('\n')
  const combined = `${titleStr}\n${bodyStr}`

  let tagList = []
  if (Array.isArray(tags)) {
    tagList = tags
  } else if (typeof tags === 'string' && tags.trim()) {
    tagList = tags.split(',')
  } else if (Array.isArray(extra_data?.hashtags)) {
    tagList = extra_data.hashtags
  }
  const tagSet = new Set(
    tagList.map((t) => String(t || '').trim().toLowerCase().replace(/^#/, '')).filter(Boolean),
  )

  const hasFilmUrl = FILM_URL_RE.test(combined)
  const hasProperCredit = PROPER_CREDIT_RE.test(combined)
  const hasPositiveRelease = POSITIVE_RELEASE_RE.test(combined)
  const hasReleaseEvidence = hasFilmUrl || hasProperCredit || hasPositiveRelease
  const hasStandaloneFilmTag = [...tagSet].some((t) => STANDALONE_FILM_TAGS.has(t))

  const titleConflictTerms = new Set(
    (titleStr.match(DOMINANT_NON_FILM_RE) || []).map((m) => m.toLowerCase()),
  )
  const bodyConflictTerms = new Set(
    (bodyStr.match(DOMINANT_NON_FILM_RE) || []).map((m) => m.toLowerCase()),
  )
  const tagConflictTerms = new Set(
    [...tagSet].filter((t) => t !== 'cinematic' && NON_FILM_TAG_SET.has(t)),
  )
  const strictTitleConflict = STRICT_NON_FILM_TITLE_RE.test(titleStr)
  const allConflictTerms = new Set([...titleConflictTerms, ...bodyConflictTerms, ...tagConflictTerms])
  const hasClearNonFilmDomain = Boolean(
    strictTitleConflict ||
    allConflictTerms.size >= 2 ||
    (titleConflictTerms.size > 0 && bodyConflictTerms.size > 0) ||
    (tagConflictTerms.size > 0 && (titleConflictTerms.size > 0 || bodyConflictTerms.size > 0)),
  )
  const hasDominantConflict =
    titleConflictTerms.size > 0 || bodyConflictTerms.size > 0 || tagConflictTerms.size > 0
  const hasAnyNonFilm =
    hasDominantConflict ||
    [...tagSet].some((t) => NON_FILM_TAG_SET.has(t)) ||
    NON_FILM_TERMS_RE.test(combined)

  if (hasFilmUrl) return true
  if (verifiedTmdbMatch) return !hasClearNonFilmDomain
  if (strictTitleConflict) return false

  if (titleConflictTerms.size > 0) {
    return Boolean(hasProperCredit && hasPositiveRelease && !hasClearNonFilmDomain)
  }

  if (hasDominantConflict) {
    if (hasProperCredit && hasPositiveRelease) return true
    if (hasStandaloneFilmTag && !hasClearNonFilmDomain && tagConflictTerms.size === 0) return true
    return false
  }

  if (hasAnyNonFilm) {
    return Boolean(hasReleaseEvidence || (hasStandaloneFilmTag && bodyConflictTerms.size === 0))
  }

  return Boolean(hasReleaseEvidence || hasStandaloneFilmTag)
}

function isGoogleSearchStubUrl(url) {
  return /^https?:\/\/(?:www\.)?google\.com\/search\?/i.test(String(url || '').trim())
}

function brandStemFromTitleOrUrl(title, url = '') {
  const t = String(title || '').trim()
  if (t && !/\s/.test(t) && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(t)) {
    return t.toLowerCase().replace(/^www\./, '').split('.')[0]
  }
  const host = url ? hostOf(url).toLowerCase() : ''
  if (host && !isGoogleSearchStubUrl(url) && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) {
    return host.split('.')[0]
  }
  return ''
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '')
  } catch {
    return String(url || '')
  }
}

const TECH_COMPAT_KINDS = new Set([
  'tool', 'library', 'repo', 'website', 'resource', 'app', 'mod',
  'plugin', 'extension', 'software', 'framework', 'package', 'project', 'link', 'product',
])

const BARE_SOCIAL_HOSTS = new Set([
  'instagram.com', 'instagr.am', 'youtube.com', 'youtu.be', 'tiktok.com',
  'x.com', 'twitter.com', 'reddit.com', 'threads.net', 'threads.com',
  'pinterest.com', 'github.com', 'facebook.com',
])

function normalizeKind(raw) {
  const k = String(raw || '').trim().toLowerCase()
  if (GENERIC_KINDS.has(k)) return ''
  if (KIND_ALIASES[k]) return KIND_ALIASES[k]
  if (k.includes('library') || k.includes('framework')) return 'library'
  if (k.includes('repo')) return 'repo'
  return k
}

function isGenericOrDomainTitle(title, url = '') {
  const t = String(title || '').trim()
  if (!t) return true
  const lower = t.toLowerCase()
  if (GENERIC_TITLES.has(lower)) return true
  const host = url ? hostOf(url).toLowerCase() : ''
  if (host && (lower === host || lower === `www.${host}`)) return true
  return !/\s/.test(t) && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(t)
}

export function normalizeEntityKey(name) {
  if (!name || typeof name !== 'string') return ''
  let clean = name.trim().toLowerCase()
  if (!clean) return ''

  clean = clean.replace(LEADING_BUY_RE, '')
  let prev
  do {
    prev = clean
    clean = clean.replace(STORE_SUFFIX_PAREN_RE, '').replace(STORE_SUFFIX_SEP_RE, '').trim()
  } while (clean !== prev)

  return clean
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function canonicalUrlKey(url) {
  if (!url || typeof url !== 'string') return ''
  const trimmed = url.trim()
  if (!/^https?:\/\//i.test(trimmed)) return ''
  try {
    const parsed = new URL(trimmed)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    if (!host) return ''
    const cleanPath = parsed.pathname.replace(/\/+$/, '')
    const keptParams = []
    for (const [k, v] of parsed.searchParams.entries()) {
      const lowerKey = k.toLowerCase()
      if (lowerKey.startsWith('utm_') || TRACKING_PARAM_NAMES.has(lowerKey)) continue
      keptParams.push([k, v])
    }
    keptParams.sort((a, b) => {
      const ka = a[0].toLowerCase()
      const kb = b[0].toLowerCase()
      if (ka !== kb) return ka < kb ? -1 : 1
      if (a[1] === b[1]) return 0
      return a[1] < b[1] ? -1 : 1
    })
    const query = keptParams
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&')
    return `${host}${cleanPath}${query ? `?${query}` : ''}`
  } catch {
    return ''
  }
}

export function dedupeStoreLinks(shops) {
  const list = Array.isArray(shops) ? shops : []
  const seen = new Set()
  const result = []

  for (const shop of list) {
    if (!shop || typeof shop !== 'object') continue
    const rawUrl = String(shop.url || '').trim()
    if (!/^https?:\/\//i.test(rawUrl)) continue
    const key = canonicalUrlKey(rawUrl)
    if (!key || seen.has(key)) continue
    seen.add(key)
    const label = String(shop.label || '').trim() || hostOf(rawUrl)
    result.push({ ...shop, label, url: rawUrl })
  }

  return result
}

function collectActionsFromEntry(entry, parentUrlKey) {
  const candidates = []
  const rawActions = Array.isArray(entry?.entity?.actions) ? entry.entity.actions : []
  for (const act of rawActions) {
    if (act && typeof act === 'object' && /^https?:\/\//i.test(act.url || '')) {
      candidates.push({
        label: String(act.label || '').trim() || hostOf(act.url),
        url: act.url,
        kind: act.kind || 'store',
      })
    }
  }
  const entryUrl = String(entry?.url || '').trim()
  const entryUrlKey = canonicalUrlKey(entryUrl)
  const kind = normalizeKind(entry?.kind || entry?.type || entry?.entity?.category || entry?.entity?.type)
  if (
    entryUrl &&
    /^https?:\/\//i.test(entryUrl) &&
    entryUrlKey &&
    entryUrlKey !== parentUrlKey &&
    (kind === 'product' || STORE_HOST_PATTERN.test(hostOf(entryUrl)))
  ) {
    candidates.push({
      label: hostOf(entryUrl),
      url: entryUrl,
      kind: 'store',
    })
  }
  return dedupeStoreLinks(candidates)
}

export function dedupeEntityEntries(entries) {
  const list = Array.isArray(entries) ? entries : []
  const buckets = []
  const byKey = new Map()

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue

    const rawTitle = String(raw.title || raw.name || raw.entity?.title || '').trim()
    const rawUrl = String(raw.url || '').trim()
    const cleanRawUrl = isGoogleSearchStubUrl(rawUrl) ? '' : rawUrl
    const isGenericTitle = isGenericOrDomainTitle(rawTitle, cleanRawUrl)
    const stemKey = brandStemFromTitleOrUrl(rawTitle, cleanRawUrl)
    const normName = isGenericTitle ? stemKey : normalizeEntityKey(rawTitle)
    const kind = normalizeKind(raw.kind || raw.type || raw.entity?.category || raw.entity?.type)
    const parentUrlKey = canonicalUrlKey(raw.rawItem?.url || raw.savedFrom?.url || '')
    const rawUrlKey = canonicalUrlKey(cleanRawUrl)
    const entryActions = collectActionsFromEntry({ ...raw, url: cleanRawUrl }, parentUrlKey)

    const entryUrlKeys = new Set()
    if (rawUrlKey && rawUrlKey !== parentUrlKey) entryUrlKeys.add(rawUrlKey)
    for (const act of entryActions) {
      const k = canonicalUrlKey(act.url)
      if (k && k !== parentUrlKey) entryUrlKeys.add(k)
    }

    let match = (kind && normName) ? (byKey.get(`${kind}::${normName}`) || null) : null
    if (!match) {
      for (const bucket of buckets) {
        const sharesUrl = [...entryUrlKeys].some((k) => bucket.urlKeys.has(k))
        const compatibleKind = !kind || !bucket.kind || kind === bucket.kind ||
          (TECH_COMPAT_KINDS.has(kind) && TECH_COMPAT_KINDS.has(bucket.kind))
        const sharesName = Boolean(normName && bucket.normName === normName && compatibleKind)
        if (sharesUrl || sharesName) {
          match = bucket
          break
        }
      }
    }

    if (!match) {
      const clonedEntity = raw.entity && typeof raw.entity === 'object'
        ? { ...raw.entity }
        : (rawTitle ? { title: rawTitle, category: kind || raw.type || 'entity' } : undefined)
      if (clonedEntity) {
        clonedEntity.actions = entryActions
      }
      const initialEntry = {
        ...raw,
        ...(cleanRawUrl !== rawUrl ? { url: cleanRawUrl } : {}),
        ...(clonedEntity ? { entity: clonedEntity } : {}),
      }
      if (!initialEntry.url && entryActions[0]?.url) {
        initialEntry.url = entryActions[0].url
      }
      const bucket = {
        entry: initialEntry,
        normName,
        kind,
        urlKeys: new Set(entryUrlKeys),
      }
      buckets.push(bucket)
      if (kind && normName) {
        byKey.set(`${kind}::${normName}`, bucket)
      }
      continue
    }

    const existing = match.entry
    const upgradedFromGenericKind = !match.kind && Boolean(kind)
    if (upgradedFromGenericKind) {
      match.kind = kind
      if (existing.kind !== undefined) existing.kind = kind
      if (existing.type !== undefined) existing.type = kind
      if (existing.entity && typeof existing.entity === 'object') {
        existing.entity.category = kind
        if (existing.entity.type !== undefined) existing.entity.type = kind
      }
    }

    const existingTitle = String(existing.title || existing.name || existing.entity?.title || '').trim()
    const shouldUpgradeTitle =
      Boolean(rawTitle) &&
      !isGenericTitle &&
      (upgradedFromGenericKind ||
        !existingTitle ||
        isGenericOrDomainTitle(existingTitle, existing.url) ||
        (STORE_SUFFIX_PAREN_RE.test(existingTitle) && !STORE_SUFFIX_PAREN_RE.test(rawTitle)))

    if (shouldUpgradeTitle) {
      if (existing.title !== undefined) existing.title = rawTitle
      if (existing.name !== undefined) existing.name = rawTitle
      if (existing.entity && typeof existing.entity === 'object') {
        existing.entity.title = rawTitle
      }
      if (normName) {
        match.normName = normName
      }
    } else if (upgradedFromGenericKind && normName && !match.normName) {
      match.normName = normName
    }

    if (match.kind && match.normName && !byKey.has(`${match.kind}::${match.normName}`)) {
      byKey.set(`${match.kind}::${match.normName}`, match)
    }

    if (!existing.poster && raw.poster) existing.poster = safeHttpUrl(raw.poster) || existing.poster
    if (!existing.subtitle && raw.subtitle) existing.subtitle = raw.subtitle
    if (!existing.detail && raw.detail) existing.detail = raw.detail
    if (!existing.source_excerpt && raw.source_excerpt) existing.source_excerpt = raw.source_excerpt
    if (!existing.note_markdown && raw.note_markdown) existing.note_markdown = raw.note_markdown
    if (!existing.search_url && raw.search_url) existing.search_url = safeHttpUrl(raw.search_url)
    if (existing.url_verified === false && raw.url_verified === true && cleanRawUrl) {
      existing.url_verified = true
    }
    if (raw.specs && typeof raw.specs === 'object') {
      existing.specs = { ...sanitizeSpecs(raw.specs), ...sanitizeSpecs(existing.specs) }
    }
    if (Array.isArray(raw.links) && raw.links.length > 0) {
      existing.links = normalizeFoundLinks([...(existing.links || []), ...raw.links], '', false, '')
    }
    if ((!existing.url || isGoogleSearchStubUrl(existing.url) || canonicalUrlKey(existing.url) === parentUrlKey) && cleanRawUrl) {
      existing.url = cleanRawUrl
    }

    if (raw.entity && typeof raw.entity === 'object') {
      const prevEnt = existing.entity && typeof existing.entity === 'object' ? existing.entity : {}
      existing.entity = {
        ...raw.entity,
        ...prevEnt,
        attributes: {
          ...(raw.entity.attributes || {}),
          ...(prevEnt.attributes || {}),
        },
        actions: dedupeStoreLinks([...(prevEnt.actions || []), ...entryActions]),
      }
    } else if (entryActions.length > 0) {
      const prevEnt = existing.entity && typeof existing.entity === 'object' ? existing.entity : {}
      existing.entity = {
        ...prevEnt,
        actions: dedupeStoreLinks([...(prevEnt.actions || []), ...entryActions]),
      }
    }

    for (const k of entryUrlKeys) {
      match.urlKeys.add(k)
    }
  }

  return buckets.map((b) => b.entry)
}

export function foldSingleProductStoreLinks(entities, resources) {
  const list = Array.isArray(entities) ? entities : []
  const resList = Array.isArray(resources) ? resources : []
  const productIndices = []
  list.forEach((entry, idx) => {
    const k = normalizeKind(entry?.kind || entry?.type || entry?.entity?.category || entry?.entity?.type)
    if (k === 'product') productIndices.push(idx)
  })
  if (productIndices.length !== 1) return list

  const targetIdx = productIndices[0]
  const target = list[targetIdx]
  const parentUrlKey = canonicalUrlKey(target?.rawItem?.url || target?.savedFrom?.url || '')

  const storeLinks = resList
    .filter((r) => {
      if (!r || typeof r !== 'object') return false
      const rt = String(r.type || '').trim().toLowerCase()
      const ru = String(r.url || '').trim()
      const urlKey = canonicalUrlKey(ru)
      if (!urlKey || urlKey === parentUrlKey) return false
      const isAllowedType =
        rt === '' || ['link', 'site', 'store', 'other', 'product', 'hardware', 'gear', 'gadget'].includes(rt)
      return isAllowedType && STORE_HOST_PATTERN.test(hostOf(ru))
    })
    .map((r) => ({
      label: String(r.detail || r.name || r.title || '').trim() || hostOf(r.url),
      url: String(r.url).trim(),
      kind: 'store',
    }))

  if (storeLinks.length === 0) return list

  const next = [...list]
  next[targetIdx] = {
    ...target,
    entity: {
      ...(target.entity || {}),
      actions: dedupeStoreLinks([...(target.entity?.actions || []), ...storeLinks]),
    },
  }
  return next
}

function parseObjectField(raw) {
  if (!raw) return {}
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
      return {}
    }
  }
  return typeof raw === 'object' ? raw : {}
}

function sanitizeSpecs(rawSpecs) {
  if (!rawSpecs || typeof rawSpecs !== 'object' || Array.isArray(rawSpecs)) return {}
  const out = {}
  for (const [k, v] of Object.entries(rawSpecs)) {
    if (v === null || v === undefined) continue
    const str = String(v).trim()
    if (!str) continue
    out[String(k).trim()] = str
  }
  return out
}

function normalizeFoundLinks(rawLinks, primaryUrl, urlVerified, searchUrl) {
  const out = []
  const seen = new Set()

  const pushLink = (lnk) => {
    if (!lnk || typeof lnk !== 'object') return
    const rawU = safeHttpUrl(lnk.url)
    const rawSearch = safeHttpUrl(lnk.search_url)
    const isStub = isGoogleSearchStubUrl(rawU)
    const verified = lnk.url_verified !== undefined ? Boolean(lnk.url_verified) : (Boolean(rawU) && !isStub)
    const cleanUrl = (rawU && !isStub && verified) ? rawU : ''
    const cleanSearch = rawSearch || (isStub ? rawU : '')
    if (!cleanUrl && !cleanSearch) return
    const dedupKey = cleanUrl ? `u:${canonicalUrlKey(cleanUrl)}` : `s:${cleanSearch}`
    if (!dedupKey || seen.has(dedupKey)) return
    seen.add(dedupKey)
    out.push({
      label: String(lnk.label || '').trim() || (cleanUrl ? hostOf(cleanUrl) : 'Web search'),
      url: cleanUrl || null,
      url_verified: Boolean(cleanUrl && verified),
      ...(cleanSearch ? { search_url: cleanSearch } : {}),
    })
  }

  if (Array.isArray(rawLinks)) {
    for (const l of rawLinks) pushLink(l)
  }
  if (primaryUrl || searchUrl) {
    pushLink({
      label: primaryUrl ? hostOf(primaryUrl) : 'Web search',
      url: primaryUrl || null,
      url_verified: urlVerified,
      search_url: searchUrl || undefined,
    })
  }
  return out
}

export function buildEntitySourceRef(parentItem, found) {
  const parentId = parentItem?.uuid || parentItem?.id || 'unknown'
  const entityName = found?.title || found?.name || found?.entity?.title || 'item'
  const entityKey = normalizeEntityKey(entityName) || 'item'
  return `entity:${parentId}:${entityKey}`
}

export function buildRichEntityNoteMarkdown(parentItem, found) {
  if (!found) return ''
  if (typeof found.note_markdown === 'string' && found.note_markdown.trim()) {
    return found.note_markdown.trim()
  }

  const lines = []
  const summary = String(
    found.detail || found.entity?.synopsis || found.note || found.description || '',
  ).trim()
  if (summary) {
    lines.push('### What it does')
    lines.push(summary)
    lines.push('')
  }

  const specs = sanitizeSpecs(found.specs || found.entity?.specs)
  const specEntries = Object.entries(specs)
  if (specEntries.length > 0) {
    lines.push('### Specs & Compatibility')
    for (const [k, v] of specEntries) {
      lines.push(`- **${k}**: ${v}`)
    }
    lines.push('')
  }

  const links = Array.isArray(found.links) ? found.links : []
  if (links.length > 0 || (found.url && found.url_verified !== false) || found.search_url) {
    lines.push('### Links')
    const rendered = links.length > 0
      ? links
      : normalizeFoundLinks([], found.url, found.url_verified !== false, found.search_url)
    for (const lnk of rendered) {
      if (lnk.url && lnk.url_verified !== false) {
        lines.push(`- [${lnk.label || hostOf(lnk.url)}](${lnk.url})`)
      } else if (lnk.search_url) {
        lines.push(`- Web search shortcut: [${lnk.label || 'Search'}](${lnk.search_url})`)
      }
    }
    lines.push('')
  }

  const excerpt = String(found.source_excerpt || found.entity?.source_excerpt || '').trim()
  if (excerpt) {
    lines.push('### Source Excerpt')
    lines.push(`> ${excerpt}`)
    lines.push('')
  }

  if (parentItem?.title || parentItem?.url) {
    const pTitle = String(parentItem.title || 'Original post').trim()
    const pUrl = String(parentItem.url || '').trim()
    lines.push(pUrl ? `From: [${pTitle}](${pUrl})` : `From: ${pTitle}`)
  }

  return lines.join('\n').trim()
}

export function buildLibraryNotePayload(parentItem, found) {
  if (!found) return null
  const cleanTitle = String(found.title || found.name || found.entity?.title || 'Saved Note').trim()
  const canonicalType = String(found.type || found.kind || found.entity?.category || 'other').toLowerCase()
  const sourceRef = found.source_ref || buildEntitySourceRef(parentItem, found)
  const specs = sanitizeSpecs(found.specs || found.entity?.specs)
  const links = Array.isArray(found.links) && found.links.length > 0
    ? found.links
    : normalizeFoundLinks([], found.url, found.url_verified !== false, found.search_url)
  const firstVerifiedUrl = links.find((l) => l.url && l.url_verified !== false)?.url || (
    found.url && found.url_verified !== false && !isGoogleSearchStubUrl(found.url) ? found.url : undefined
  )
  const parentTags = Array.isArray(parentItem?.tags)
    ? parentItem.tags
    : (typeof parentItem?.tags === 'string'
        ? parentItem.tags.split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean)
        : [])
  const mergedTags = Array.from(
    new Set([...parentTags.map((t) => String(t).trim().replace(/^#/, '')).filter(Boolean), canonicalType].filter(Boolean)),
  )

  const richNotes = buildRichEntityNoteMarkdown(parentItem, found)
  return {
    kind: 'note',
    title: cleanTitle,
    text: richNotes,
    notes: richNotes,
    ...(firstVerifiedUrl ? { url: firstVerifiedUrl } : {}),
    tags: mergedTags,
    source_ref: sourceRef,
    extra_data: {
      source_ref: sourceRef,
      entity_type: canonicalType,
      specs,
      links,
      source_excerpt: String(found.source_excerpt || found.entity?.source_excerpt || '').trim(),
      parent_id: parentItem?.id ?? null,
      parent_uuid: parentItem?.uuid ?? null,
      parent_title: parentItem?.title || '',
      parent_url: parentItem?.url || '',
    },
  }
}

/**
 * Build an isolated synthetic child item from a parent library post and a tapped entity entry.
 * Parent post coordinates, location, progress, notes, and roundup overview_block never leak onto the child.
 */
export function buildSyntheticEntityItem(parentItem, found) {
  if (!parentItem || !found) return null
  const ent = parseObjectField(found.entity)
  const parentExtra = parseObjectField(parentItem.extra_data)

  const rawKind = String(found.type || found.kind || ent.category || ent.type || '').toLowerCase()
  const normalized = normalizeKind(rawKind)
  const parentCat = String(parentItem.category || '').toLowerCase()
  const parentKind = String(parentItem.kind || '').toLowerCase()
  const resolvedKind = normalized || (
    (EXPLICIT_MOVIE_KINDS.has(parentCat) || EXPLICIT_MOVIE_KINDS.has(parentKind)) && isGenuineMovieContext(parentItem)
      ? 'movie'
      : 'note'
  )
  const cleanEntityTitle = found.title || found.name || ent.title || parentItem.title
  const { overview_block: _parentOverviewBlock, ...restExtra } = parentExtra

  const screen = DEDICATED_CHILD_SCREENS.has(resolvedKind) ? (resolvedKind === 'show' ? 'movie' : resolvedKind) : 'note'
  const foundUrl = found.url && found.url_verified !== false && !isGoogleSearchStubUrl(found.url) ? found.url : ''
  const resolvedUrl = foundUrl || ent.actions?.[0]?.url || ''
  const specs = sanitizeSpecs(found.specs || ent.specs)
  const links = Array.isArray(found.links) && found.links.length > 0
    ? found.links
    : normalizeFoundLinks([], foundUrl, found.url_verified !== false, found.search_url)
  const sourceExcerpt = String(found.source_excerpt || ent.source_excerpt || '').trim()
  const sourceRef = found.source_ref || buildEntitySourceRef(parentItem, found)
  const richNote = screen === 'note'
    ? buildRichEntityNoteMarkdown(parentItem, {
        ...found,
        title: cleanEntityTitle,
        specs,
        links,
        source_excerpt: sourceExcerpt,
      })
    : (ent.synopsis || found.note || found.detail || '')

  const syntheticItem = {
    ...parentItem,
    id: parentItem.id,
    realId: parentItem.id,
    synthetic: true,
    entityKey: found.id ?? null,
    entityTitle: cleanEntityTitle,
    title: cleanEntityTitle,
    kind: resolvedKind,
    type: resolvedKind,
    category: resolvedKind,
    url: resolvedUrl || parentItem.url,
    sourceUrl: parentItem.url,
    source_ref: sourceRef,
    specs,
    links,
    source_excerpt: sourceExcerpt,
    url_verified: found.url_verified !== undefined ? Boolean(found.url_verified) : Boolean(foundUrl),
    search_url: found.search_url || '',
    thumbnail_url: found.poster || ent.poster || ent.cover || null,
    thumbnail: found.poster || ent.poster || ent.cover || null,
    latitude: ent.latitude ?? found.latitude ?? null,
    longitude: ent.longitude ?? found.longitude ?? null,
    lat: ent.lat ?? found.lat ?? null,
    lng: ent.lng ?? found.lng ?? null,
    coords: ent.coords ?? found.coords ?? null,
    coordinates: ent.coordinates ?? found.coordinates ?? null,
    location: ent.location || ent.attributes?.location || ent.attributes?.address || found.location || '',
    progress: found.progress || ent.progress || 'unstarted',
    notes: found.user_notes || richNote,
    private_notes: found.private_notes || '',
    rating: found.rating ?? ent.rating ?? null,
    overview_block: undefined,
    resources: Array.isArray(found.resources)
      ? found.resources
      : (Array.isArray(ent.resources)
          ? ent.resources
          : (links.length > 0
              ? links.map((l) => ({
                  type: resolvedKind,
                  name: l.label || cleanEntityTitle,
                  url: l.url,
                  url_verified: l.url_verified,
                  search_url: l.search_url,
                }))
              : (foundUrl ? [{ type: resolvedKind, name: cleanEntityTitle, url: foundUrl }] : []))),
    extra_data: {
      ...restExtra,
      source_ref: sourceRef,
      specs,
      links,
      source_excerpt: sourceExcerpt,
      trailers: ent.trailers || parentExtra.trailers,
      where_to_watch: ent.where_to_watch || parentExtra.where_to_watch,
      ratings: ent.ratings || parentExtra.ratings,
      cast_crew: ent.cast_crew || parentExtra.cast_crew,
      similar: ent.similar || parentExtra.similar,
    },
    ...(found.poster ? {} : { thumbnail_path: null }),
    entity: {
      ...ent,
      title: cleanEntityTitle,
      poster: found.poster || ent.poster || ent.cover || null,
      cover: found.poster || ent.cover || ent.poster || null,
      category: resolvedKind,
      synopsis: ent.synopsis || found.note || parentItem.summary || '',
      specs,
      links,
      source_excerpt: sourceExcerpt,
      actions: ent.actions || [],
      attributes: ent.attributes || {},
      trailers: ent.trailers || parentExtra.trailers,
      where_to_watch: ent.where_to_watch || parentExtra.where_to_watch,
      ratings: ent.ratings || parentExtra.ratings,
      cast_crew: ent.cast_crew || parentExtra.cast_crew,
      similar: ent.similar || parentExtra.similar,
    },
    savedFrom: parentItem,
    foundEntry: { ...found, source_ref: sourceRef, specs, links, source_excerpt: sourceExcerpt },
  }

  return {
    screen,
    item: syntheticItem,
    parentItem,
  }
}

export const FOUND_IN_POST_TYPES = new Set([
  'tool', 'library', 'repo', 'mod', 'shader', 'plugin', 'extension',
  'model', 'dataset', 'app', 'workflow', 'book', 'article', 'paper',
  'movie', 'show', 'game', 'music', 'podcast', 'video', 'creator',
  'recipe', 'ingredient', 'place', 'product', 'course', 'event',
  'technique', 'resource', 'other',
  'link', 'site', 'github', 'package', 'project', 'code',
  // Legacy aliases accepted as input types
  'film', 'series', 'restaurant', 'cafe', 'software', 'framework',
  'website', 'hardware', 'gear', 'gadget',
])

const SELF_ONLY_ENTITY_KINDS = new Set(['article', 'post', 'video', 'note', 'general', 'entity'])

/**
 * Build a clean, deduplicated "Found in this post" list.
 * Excludes the post's own self-describing entity, Google search stubs, and person credits.
 */
export function buildFoundItemsForPost(item, resources = []) {
  if (!item) return []
  const list = []
  const parentTitleKey = normalizeEntityKey(item.title || '')

  let ent = item.entity || item.extra_data?.entity
  if (typeof ent === 'string' && ent.trim()) {
    try { ent = JSON.parse(ent) } catch { ent = null }
  }

  if (ent && typeof ent === 'object' && (ent.title || ent.name)) {
    const entTitle = String(ent.title || ent.name).trim()
    const entKey = normalizeEntityKey(entTitle)
    const rawEntKind = String(ent.type || ent.category || '').toLowerCase()
    const isNoiseEntity = /^(list of|linkedin sign|sign (up|in)|log in|agree\s*&\s*join|security verification)/i.test(entTitle)
    const isSameAsPostTitle = Boolean(parentTitleKey && entKey && (entKey === parentTitleKey || (parentTitleKey.includes(entKey) && entKey.length >= 6)))
    const isNonCatalogPostEntity = !rawEntKind || SELF_ONLY_ENTITY_KINDS.has(rawEntKind)
    const isCatalogable = [
      'movie', 'film', 'show', 'series', 'book', 'game', 'product', 'place',
      'tool', 'library', 'repo', 'mod', 'plugin', 'app', 'model', 'dataset',
      'framework', 'package', 'project', 'github', 'software', 'website', 'site',
    ].includes(rawEntKind)

    const parentIsContainer = ['video', 'reel', 'post', 'article', 'newsletter', 'note'].includes(
      String(item.kind || '').toLowerCase(),
    )
    const isMediaCatalogKind = ['movie', 'film', 'show', 'series', 'book', 'game'].includes(rawEntKind)
    if (!isNoiseEntity && !isNonCatalogPostEntity && (isCatalogable || !isSameAsPostTitle)) {
      const normKind = normalizeKind(rawEntKind) || rawEntKind
      const primaryUrl = (ent.actions?.[0]?.url && !isGoogleSearchStubUrl(ent.actions[0].url)) ? safeHttpUrl(ent.actions[0].url) : ''
      const specs = sanitizeSpecs(ent.specs)
      const links = normalizeFoundLinks(ent.links, primaryUrl, Boolean(primaryUrl), ent.search_url)
      list.push({
        id: ent.id || `ent-${item.id}`,
        title: entTitle,
        name: entTitle,
        subtitle: ent.subtitle || normKind.charAt(0).toUpperCase() + normKind.slice(1),
        detail: ent.synopsis || ent.detail || '',
        kind: normKind,
        type: normKind,
        poster: safeHttpUrl(
          ent.poster || ent.cover || ent.backdrop || (isMediaCatalogKind && !parentIsContainer ? (item.thumbnail_url || item.thumbnailUrl) : ''),
        ) || null,
        url: primaryUrl,
        url_verified: Boolean(primaryUrl),
        search_url: safeHttpUrl(ent.search_url),
        specs,
        links,
        source_excerpt: ent.source_excerpt || '',
        note_markdown: ent.note_markdown || '',
        source_ref: buildEntitySourceRef(item, { title: entTitle }),
        entity: ent,
        rawItem: item,
      })
    }
  }

  const structuredEntities = Array.isArray(item.entities)
    ? item.entities
    : (Array.isArray(item.extra_data?.entities) ? item.extra_data.entities : [])
  const rawResList = Array.isArray(resources) && resources.length > 0
    ? resources
    : (Array.isArray(item.resources) ? item.resources : [])
  const combinedEntries = [...structuredEntities, ...rawResList]

  const parentUrlKey = canonicalUrlKey(item.url || item.canonicalUrl || '')

  combinedEntries.forEach((r, idx) => {
    if (!r || typeof r !== 'object') return
    const type = String(r.type || r.kind || '').toLowerCase()
    const normKindType = normalizeKind(type) || type
    const title = String(r.name || r.title || '').trim()
    if (!title || title.toLowerCase().startsWith('list of') || title.toLowerCase().startsWith('category:')) return
    if (type === 'person' || type === 'author') return
    if (!FOUND_IN_POST_TYPES.has(type) && !FOUND_IN_POST_TYPES.has(normKindType)) return

    const rUrl = safeHttpUrl(r.url)
    const rUrlKey = canonicalUrlKey(rUrl)
    if (parentUrlKey && rUrlKey && rUrlKey === parentUrlKey) return
    if (rUrl) {
      try {
        const parsed = new URL(rUrl)
        const h = parsed.hostname.replace(/^www\./i, '').toLowerCase()
        const pathTrim = parsed.pathname.replace(/\/+$/, '')
        if (BARE_SOCIAL_HOSTS.has(h) && !pathTrim && !parsed.search) return
      } catch {}
    }
    const isStub = isGoogleSearchStubUrl(rUrl)
    const urlVerified = r.url_verified !== undefined ? Boolean(r.url_verified) : (Boolean(rUrl) && !isStub)
    const cleanUrl = (rUrl && !isStub && urlVerified) ? rUrl : ''
    const searchUrl = safeHttpUrl(r.search_url) || (isStub ? rUrl : '')
    if (isStub && /^search for\b/i.test(String(r.detail || '').trim())) return

    const normalizedType = normalizeKind(type) || type
    const labelType = normalizedType.charAt(0).toUpperCase() + normalizedType.slice(1)
    const detailText = String(r.detail || r.description || '').trim()
    const cleanDetail = (detailText && !/^search for\b/i.test(detailText) && !/^https?:\/\//i.test(detailText))
      ? detailText
      : ''
    const specs = sanitizeSpecs(r.specs || r.entity?.specs)
    const links = normalizeFoundLinks(r.links, cleanUrl, urlVerified, searchUrl)
    const sourceExcerpt = String(r.source_excerpt || r.excerpt || '').trim()
    const noteMarkdown = String(r.note_markdown || '').trim()

    list.push({
      id: r.id || `res-${idx}`,
      title,
      name: title,
      subtitle: cleanDetail ? `${labelType} · ${cleanDetail}` : labelType,
      detail: cleanDetail,
      kind: normalizedType,
      type: normalizedType,
      poster: safeHttpUrl(r.poster || r.cover || r.entity?.poster || r.entity?.cover || r.image || r.thumbnail) || null,
      url: cleanUrl,
      url_verified: urlVerified,
      search_url: searchUrl,
      specs,
      links,
      source_excerpt: sourceExcerpt,
      note_markdown: noteMarkdown,
      source_ref: buildEntitySourceRef(item, { title }),
      rawItem: item,
      resource: r,
      entity: { title, category: normalizedType, ...(r.entity || {}), ...r, url: cleanUrl, specs, links },
    })
  })

  let finalEntries = foldSingleProductStoreLinks(dedupeEntityEntries(list), rawResList)

  // Drop bare domain-root links when a deeper URL on the same host already exists
  const deepHosts = new Set()
  for (const entry of finalEntries) {
    if (!entry?.url) continue
    try {
      const p = new URL(entry.url)
      if (p.pathname.replace(/\/+$/, '') || p.search) {
        deepHosts.add(p.hostname.replace(/^www\./i, '').toLowerCase())
      }
    } catch {}
  }
  if (deepHosts.size > 0) {
    finalEntries = finalEntries.filter((entry) => {
      if (!entry?.url || entry.type !== 'link') return true
      try {
        const p = new URL(entry.url)
        const h = p.hostname.replace(/^www\./i, '').toLowerCase()
        if (!p.pathname.replace(/\/+$/, '') && !p.search && deepHosts.has(h) && isGenericOrDomainTitle(entry.title, entry.url)) {
          return false
        }
      } catch {}
      return true
    })
  }

  // Exclude entities already listed verbatim in MobileEntityChecklist to avoid back-to-back duplicate cards
  const extraObj = parseObjectField(item.extra_data)
  const overviewBlk = (item.overview_block && typeof item.overview_block === 'object')
    ? item.overview_block
    : (extraObj.overview_block && typeof extraObj.overview_block === 'object' ? extraObj.overview_block : null)
  if (overviewBlk?.type === 'entity_checklist' && Array.isArray(overviewBlk.items) && overviewBlk.items.length >= 2) {
    const checklistNames = new Set(
      overviewBlk.items.map((c) => normalizeEntityKey(c?.title || c?.name || '')).filter(Boolean)
    )
    const checklistUrls = new Set(
      overviewBlk.items.map((c) => canonicalUrlKey(c?.url || c?.entity_data?.url || '')).filter(Boolean)
    )
    return finalEntries.filter((entry) => {
      const kName = normalizeEntityKey(entry?.title || entry?.name || '')
      const kUrl = canonicalUrlKey(entry?.url || '')
      if (kName && checklistNames.has(kName)) return false
      if (kUrl && checklistUrls.has(kUrl)) return false
      return true
    })
  }
  return finalEntries
}

/**
 * Apply a child-screen patch without mutating parent post top-level coordinates, location, notes, or progress.
 * When a matching overview_block.items entry exists on the parent, persists updates inside that nested entry.
 */
export function applyNestedEntityPatch(parentItem, activeEntityScreen, patch) {
  const safePatch = patch && typeof patch === 'object' ? patch : {}
  const nextChildItem = { ...(activeEntityScreen?.item || {}), ...safePatch }
  const parentExtra = parseObjectField(parentItem?.extra_data)
  const overviewBlock =
    (parentItem?.overview_block && typeof parentItem.overview_block === 'object'
      ? parentItem.overview_block
      : null) ||
    (parentExtra.overview_block && typeof parentExtra.overview_block === 'object'
      ? parentExtra.overview_block
      : null)

  const items = Array.isArray(overviewBlock?.items) ? overviewBlock.items : null
  if (!items || items.length === 0) {
    return {
      nextActiveEntityScreen: activeEntityScreen ? { ...activeEntityScreen, item: nextChildItem } : null,
      parentPatch: null,
      remotePatch: null,
    }
  }

  const targetKey = activeEntityScreen?.item?.entityKey
  const targetNormTitle = normalizeEntityKey(
    activeEntityScreen?.item?.entityTitle || activeEntityScreen?.item?.title || '',
  )
  const matchIdx = items.findIndex((entry) => {
    if (!entry || typeof entry !== 'object') return false
    if (targetKey && entry.id && entry.id === targetKey) return true
    if (targetNormTitle) {
      return normalizeEntityKey(entry.title || entry.name || '') === targetNormTitle
    }
    return false
  })

  if (matchIdx < 0) {
    return {
      nextActiveEntityScreen: activeEntityScreen ? { ...activeEntityScreen, item: nextChildItem } : null,
      parentPatch: null,
      remotePatch: null,
    }
  }

  const entryPatch = {}
  for (const [key, value] of Object.entries(safePatch)) {
    if (key === 'notes') {
      entryPatch.user_notes = value
    } else {
      entryPatch[key] = value
    }
  }

  const nextItems = items.map((entry, idx) => {
    if (idx !== matchIdx) return entry
    const prevEntityData = parseObjectField(entry.entity_data)
    const geoEntityUpdates = {}
    if ('latitude' in safePatch) geoEntityUpdates.latitude = safePatch.latitude
    if ('longitude' in safePatch) geoEntityUpdates.longitude = safePatch.longitude
    if ('location' in safePatch) geoEntityUpdates.location = safePatch.location
    const hasGeoEntityUpdates = Object.keys(geoEntityUpdates).length > 0
    return {
      ...entry,
      ...entryPatch,
      ...(hasGeoEntityUpdates || (entry.entity_data && typeof entry.entity_data === 'object')
        ? { entity_data: { ...prevEntityData, ...geoEntityUpdates } }
        : {}),
    }
  })

  const nextBlock = { ...overviewBlock, items: nextItems }
  const nextExtra = { ...parentExtra, overview_block: nextBlock }
  const nextParent = { ...parentItem, extra_data: nextExtra, overview_block: nextBlock }

  return {
    nextActiveEntityScreen: activeEntityScreen
      ? {
          ...activeEntityScreen,
          item: { ...nextChildItem, savedFrom: nextParent },
          parentItem: nextParent,
        }
      : null,
    parentPatch: { extra_data: nextExtra, overview_block: nextBlock },
    remotePatch: { extra_data: nextExtra },
  }
}
