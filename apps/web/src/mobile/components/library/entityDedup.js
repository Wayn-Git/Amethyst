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

const STORE_HOST_PATTERN = /(?:^|\.)(?:amazon|amzn|bestbuy|walmart|target|ebay|bhphotovideo|newegg|costco|homedepot|lowes|etsy|aliexpress|flipkart|myntra)\./i

const STORE_SUFFIX_PAREN_RE = /\s*[\(\[](?:amazon(?:\.[a-z.]+)?|best\s*buy(?:\.[a-z.]+)?|walmart(?:\.[a-z.]+)?|target(?:\.[a-z.]+)?|ebay(?:\.[a-z.]+)?|apple(?:\.[a-z.]+)?|b&h(?:\s*photo)?|bhphotovideo|newegg|costco|etsy|aliexpress|flipkart|steam|store|shop|official(?:\s*(?:store|site))?|website)[\)\]]\s*$/i
const STORE_SUFFIX_SEP_RE = /\s*(?:[-–|·]|on|at)\s+(?:amazon(?:\.[a-z.]+)?|best\s*buy(?:\.[a-z.]+)?|bestbuy(?:\.[a-z.]+)?|walmart(?:\.[a-z.]+)?|target(?:\.[a-z.]+)?|ebay(?:\.[a-z.]+)?|apple(?:\.[a-z.]+)?|b&h(?:\s*photo)?|bhphotovideo|newegg|costco|etsy|aliexpress|flipkart|steam|official\s*(?:store|site))\s*$/i
const LEADING_BUY_RE = /^(?:buy|shop|order|get)\s+/i

const KIND_ALIASES = {
  film: 'movie',
  show: 'movie',
  series: 'movie',
  tv: 'movie',
  cinema: 'movie',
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
}

const GENERIC_KINDS = new Set(['', 'link', 'site', 'other', 'url', 'entity'])

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '')
  } catch {
    return String(url || '')
  }
}

function normalizeKind(raw) {
  const k = String(raw || '').trim().toLowerCase()
  if (GENERIC_KINDS.has(k)) return ''
  return KIND_ALIASES[k] || k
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

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue

    const rawTitle = String(raw.title || raw.name || raw.entity?.title || '').trim()
    const normName = normalizeEntityKey(rawTitle)
    const kind = normalizeKind(raw.kind || raw.type || raw.entity?.category || raw.entity?.type)
    const parentUrlKey = canonicalUrlKey(raw.rawItem?.url || raw.savedFrom?.url || '')
    const rawUrl = String(raw.url || '').trim()
    const rawUrlKey = canonicalUrlKey(rawUrl)
    const entryActions = collectActionsFromEntry(raw, parentUrlKey)

    const entryUrlKeys = new Set()
    if (rawUrlKey && rawUrlKey !== parentUrlKey) entryUrlKeys.add(rawUrlKey)
    for (const act of entryActions) {
      const k = canonicalUrlKey(act.url)
      if (k && k !== parentUrlKey) entryUrlKeys.add(k)
    }

    let match = null
    for (const bucket of buckets) {
      const sharesUrl = [...entryUrlKeys].some((k) => bucket.urlKeys.has(k))
      const compatibleKind = !kind || !bucket.kind || kind === bucket.kind
      const sharesName = Boolean(normName && bucket.normName === normName && compatibleKind)
      if (sharesUrl || sharesName) {
        match = bucket
        break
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
        ...(clonedEntity ? { entity: clonedEntity } : {}),
      }
      if (!initialEntry.url && entryActions[0]?.url) {
        initialEntry.url = entryActions[0].url
      }
      buckets.push({
        entry: initialEntry,
        normName,
        kind,
        urlKeys: new Set(entryUrlKeys),
      })
      continue
    }

    const existing = match.entry
    if (!match.kind && kind) {
      match.kind = kind
      if (existing.kind !== undefined) existing.kind = kind
      if (existing.type !== undefined) existing.type = kind
    }

    const existingTitle = String(existing.title || existing.name || '').trim()
    if (
      rawTitle &&
      (!existingTitle ||
        (STORE_SUFFIX_PAREN_RE.test(existingTitle) && !STORE_SUFFIX_PAREN_RE.test(rawTitle)))
    ) {
      if (existing.title !== undefined) existing.title = rawTitle
      if (existing.name !== undefined) existing.name = rawTitle
      if (existing.entity && typeof existing.entity === 'object') {
        existing.entity.title = rawTitle
      }
    }

    if (!existing.poster && raw.poster) existing.poster = raw.poster
    if (!existing.subtitle && raw.subtitle) existing.subtitle = raw.subtitle
    if (!existing.detail && raw.detail) existing.detail = raw.detail
    if ((!existing.url || canonicalUrlKey(existing.url) === parentUrlKey) && rawUrl) {
      existing.url = rawUrl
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
