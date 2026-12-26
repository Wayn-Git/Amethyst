import { httpPost } from './nativeHttp.js'
import { sanitizeErrorMessage, parseRetryAfter } from './shareJob.js'
import { safeStorage } from '../lib/storage.js'
import {
  GEMINI_HEALTH_STORAGE_KEY,
  classifyGeminiError,
  getGeminiHealth,
  saveGeminiHealth,
  resetGeminiHealth,
  recordGeminiSuccess,
  recordGeminiFailure,
} from './geminiHealth.js'

export {
  GEMINI_HEALTH_STORAGE_KEY,
  classifyGeminiError,
  getGeminiHealth,
  saveGeminiHealth,
  resetGeminiHealth,
  recordGeminiSuccess,
  recordGeminiFailure,
}

/**
 * Resolve provider config from bundle.llm.
 * Reads providers[] and default; falls back to top-level alias (provider, model, api_key).
 * Routes each call by the provider's own entry, not by guessing from the model name.
 */
export function resolveProviderConfig(llmConfig, targetProvider = null) {
  if (!llmConfig || typeof llmConfig !== 'object') {
    return null
  }

  const providers = Array.isArray(llmConfig.providers) ? llmConfig.providers : []
  let entry = null

  // 1. Explicit target provider requested (by index or provider name)
  if (targetProvider !== null && targetProvider !== undefined) {
    if (typeof targetProvider === 'number' && providers[targetProvider]) {
      entry = providers[targetProvider]
    } else if (typeof targetProvider === 'string') {
      entry = providers.find(
        (p) => p.provider?.toLowerCase() === targetProvider.toLowerCase() ||
               p.id?.toLowerCase() === targetProvider.toLowerCase() ||
               p.name?.toLowerCase() === targetProvider.toLowerCase()
      )
    }
  }

  // 2. Read from default pointer if present
  if (!entry && providers.length > 0) {
    const def = llmConfig.default
    if (typeof def === 'number' && providers[def]) {
      entry = providers[def]
    } else if (typeof def === 'string') {
      entry = providers.find(
        (p) => p.provider?.toLowerCase() === def.toLowerCase() ||
               p.id?.toLowerCase() === def.toLowerCase() ||
               p.name?.toLowerCase() === def.toLowerCase()
      )
    }
    // Fall back to first provider in list
    if (!entry) {
      entry = providers[0]
    }
  }

  // 3. Fallback to top-level alias if providers[] missing, empty, or unresolvable
  if (!entry) {
    if (llmConfig.provider || llmConfig.api_key) {
      entry = {
        provider: llmConfig.provider,
        model: llmConfig.model,
        api_key: llmConfig.api_key,
        base_url: llmConfig.base_url,
      }
    }
  }

  if (!entry || !entry.api_key) {
    return null
  }

  return {
    provider: (entry.provider || llmConfig.provider || 'anthropic').toLowerCase(),
    model: entry.model || llmConfig.model || '',
    api_key: entry.api_key || llmConfig.api_key || '',
    base_url: entry.base_url || llmConfig.base_url || '',
    models: entry.models || [],
  }
}

/**
 * Returns a sane default model for known provider names.
 */
export function getDefaultModelForProvider(provider) {
  const p = (provider || '').toLowerCase()
  if (p === 'anthropic') return 'claude-3-5-sonnet-20241022'
  if (p === 'google' || p === 'gemini') return 'gemini-3.5-flash-lite'
  if (p === 'openai') return 'gpt-4o'
  if (p === 'openrouter') return 'anthropic/claude-3.5-sonnet'
  if (p === 'groq') return 'llama-3.3-70b-versatile'
  return 'default'
}

function normalizeGeminiModel(model, fallback = 'gemini-3.5-flash-lite') {
  let clean = String(model || fallback).trim()
  if (clean.startsWith('models/')) clean = clean.slice(7)
  if (clean === 'gemini-2.0-flash' || clean === 'gemini-2.5-flash' || clean === 'gemini-2.5-flash-lite') {
    return 'gemini-3.5-flash-lite'
  }
  return clean || fallback
}

/**
 * Returns configured providers ordered by priority (target or default first, then all fallbacks).
 * When forLibrary is true, strictly places Google Gemini first regardless of bundle.llm.default.
 */
export function getOrderedProviders(llmConfig, targetProvider = null, { forLibrary = false } = {}) {
  if (!llmConfig || typeof llmConfig !== 'object') {
    return []
  }

  const providers = Array.isArray(llmConfig.providers) && llmConfig.providers.length > 0
    ? llmConfig.providers
    : (llmConfig.provider && llmConfig.api_key ? [llmConfig] : [])

  const withKeys = providers
    .map((p, idx) => ({ ...p, providerIndex: idx }))
    .filter((p) => (p.api_key || p.apiKey) && String(p.api_key || p.apiKey).trim())

  if (withKeys.length === 0) {
    return []
  }

  // 1. Explicit target provider requested
  if (targetProvider !== null && targetProvider !== undefined) {
    let targetIdx = -1
    if (typeof targetProvider === 'number') {
      targetIdx = withKeys.findIndex((p) => p.providerIndex === targetProvider)
    } else if (typeof targetProvider === 'string') {
      targetIdx = withKeys.findIndex(
        (p) => p.provider?.toLowerCase() === targetProvider.toLowerCase() ||
               p.id?.toLowerCase() === targetProvider.toLowerCase() ||
               p.name?.toLowerCase() === targetProvider.toLowerCase()
      )
    }
    if (targetIdx >= 0) {
      const chosen = withKeys[targetIdx]
      return [chosen, ...withKeys.filter((_, i) => i !== targetIdx)]
    }
  }

  // 2. Strict Gemini Precedence for Library:
  // Google Gemini is strictly default for Library summarization, regardless of bundle.llm.default
  if (forLibrary) {
    const isGemini = (p) => {
      const name = (p.provider || p.id || p.name || '').toLowerCase()
      return name === 'google' || name === 'gemini'
    }
    const geminis = withKeys.filter(isGemini)
    const others = withKeys.filter((p) => !isGemini(p))
    if (geminis.length > 0) {
      return [...geminis, ...others]
    }
  }

  // 3. Default provider requested in config
  const def = llmConfig.default
  let defIdx = -1
  if (typeof def === 'number' && def >= 0) {
    defIdx = withKeys.findIndex((p) => p.providerIndex === def)
  } else if (typeof def === 'string') {
    defIdx = withKeys.findIndex(
      (p) => p.provider?.toLowerCase() === def.toLowerCase() ||
             p.id?.toLowerCase() === def.toLowerCase() ||
             p.name?.toLowerCase() === def.toLowerCase()
    )
  }
  if (defIdx >= 0) {
    const chosen = withKeys[defIdx]
    return [chosen, ...withKeys.filter((_, i) => i !== defIdx)]
  }

  return withKeys
}

/**
 * Collect all models available across all configured providers in bundle.llm.
 * Preselects default model based on bundle.llm.default.
 */
export function getAvailableModels(llmConfig) {
  if (!llmConfig || typeof llmConfig !== 'object') {
    return { models: [], defaultModelId: null }
  }

  const providers = Array.isArray(llmConfig.providers) && llmConfig.providers.length > 0
    ? llmConfig.providers
    : (llmConfig.provider && llmConfig.api_key ? [llmConfig] : [])

  if (providers.length === 0) {
    return { models: [], defaultModelId: null }
  }

  const defaultIdx = typeof llmConfig.default === 'number'
    ? llmConfig.default
    : (typeof llmConfig.default === 'string'
        ? providers.findIndex((p) => p.provider?.toLowerCase() === llmConfig.default?.toLowerCase())
        : 0)
  const safeDefaultIdx = defaultIdx >= 0 && defaultIdx < providers.length ? defaultIdx : 0

  const models = []
  let defaultModelId = null

  providers.forEach((p, pIdx) => {
    const providerName = (p.provider || 'anthropic').toLowerCase()
    let modelList = []
    if (Array.isArray(p.models) && p.models.length > 0) {
      modelList = p.models
    } else if (p.model) {
      modelList = [p.model]
    } else {
      modelList = [getDefaultModelForProvider(providerName)]
    }

    modelList.forEach((m) => {
      const modelName = typeof m === 'string' ? m : (m.id || m.name || String(m))
      const id = `${pIdx}:${modelName}`
      const capitalized = providerName.charAt(0).toUpperCase() + providerName.slice(1)
      models.push({
        id,
        providerIndex: pIdx,
        provider: providerName,
        model: modelName,
        label: `${capitalized} · ${modelName}`,
      })

      if (pIdx === safeDefaultIdx && (!defaultModelId || modelName === p.model)) {
        defaultModelId = id
      }
    })
  })

  if (!defaultModelId && models.length > 0) {
    defaultModelId = models[0].id
  }

  return { models, defaultModelId }
}

/**
 * Detect whether LLM output appears truncated mid-JSON or mid-sentence.
 */
export function looksTruncated(text) {
  if (!text || typeof text !== 'string') return false
  const trimmed = text.trim()
  if (!trimmed) return false
  const stripped = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  if (stripped.startsWith('{') || stripped.startsWith('[')) {
    try {
      JSON.parse(stripped)
      return false
    } catch {
      return true
    }
  }
  return false
}

/**
 * Detect template placeholder copy or leaked YAML frontmatter prefixes.
 */
export function hasPlaceholderCopy(text) {
  if (!text || typeof text !== 'string') return false
  if (/\b(?:Mod|Item|Section|Step|Tool|Tip|Rule)\s+\d+\s+summary\b/i.test(text)) return true
  if (/\bSummary pending\b/i.test(text)) return true
  if (/A structured breakdown of this article will appear once enriched\./i.test(text)) return true
  if (/^\s*---\s*\n[\s\S]*?\n---\s*(?:\n|$)/.test(text)) return true
  const lines = text.replace(/^\uFEFF/, '').split('\n')
  let metaCount = 0
  for (const line of lines) {
    const trimmed = line.trim()
    if (/^(?:category|title|tags|consumed_on|date|author|kind|url|status|topic_type)\s*:/i.test(trimmed)) {
      metaCount += 1
      if (metaCount >= 2) return true
    } else {
      break
    }
  }
  return false
}

/**
 * Attempt to repair truncated JSON by closing unclosed strings and brackets/braces.
 */
export function repairTruncatedJson(raw) {
  if (!raw || typeof raw !== 'string') return null
  let s = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  const startIdx = s.search(/[\{\[]/)
  if (startIdx < 0) return null
  s = s.slice(startIdx)

  try {
    return JSON.parse(s)
  } catch {}

  const stack = []
  let inString = false
  let escaped = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
    } else if (ch === '{' || ch === '[') {
      stack.push(ch)
    } else if (ch === '}' && stack[stack.length - 1] === '{') {
      stack.pop()
    } else if (ch === ']' && stack[stack.length - 1] === '[') {
      stack.pop()
    }
  }

  let candidate = s
  if (escaped) candidate = candidate.slice(0, -1)
  if (inString) candidate += '"'
  candidate = candidate.replace(/,\s*$/, '')
  // If ending after a key colon with no value, drop the dangling key
  candidate = candidate.replace(/,\s*"[^"]*"\s*:\s*$/, '')

  for (let i = stack.length - 1; i >= 0; i--) {
    candidate += stack[i] === '{' ? '}' : ']'
  }

  try {
    return JSON.parse(candidate)
  } catch {
    return null
  }
}

export function validateAndNormalizeLlmOutput(rawText, expectJson) {
  const text = typeof rawText === 'string' ? rawText : ''
  if (hasPlaceholderCopy(text)) {
    throw new Error('LLM returned placeholder copy or leaked YAML frontmatter')
  }
  if (expectJson && looksTruncated(text)) {
    const repaired = repairTruncatedJson(text)
    if (repaired && typeof repaired === 'object') {
      const serialized = JSON.stringify(repaired)
      if (hasPlaceholderCopy(serialized)) {
        throw new Error('LLM returned placeholder copy')
      }
      return serialized
    }
    throw new Error('LLM returned truncated JSON')
  }
  return text
}

/**
 * Execute summarization on a single active provider configuration.
 */
async function executeProviderSummarize(active, { prompt, text, title, url, http }) {
  const provider = active.provider
  const model = active.model || getDefaultModelForProvider(provider)
  const apiKey = active.api_key || active.apiKey
  const baseUrl = active.base_url || active.baseUrl
  const systemPrompt = prompt || 'Summarize the input concisely with key takeaways and actionable points.'
  const expectJson = /json/i.test(systemPrompt)

  let userContent = ''
  if (title) userContent += `Title: ${title}\n`
  if (url) userContent += `Source URL: ${url}\n`
  if (userContent) userContent += '\n'
  userContent += text

  // 1. Anthropic Claude (routed strictly by provider's own entry)
  if (provider === 'anthropic') {
    const res = await http({
      url: 'https://api.anthropic.com/v1/messages',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      data: {
        model,
        max_tokens: 8192,
        system: systemPrompt,
        messages: [{ role: 'user', content: userContent }],
      },
    })

    if (res.status === 401 || res.status === 403) {
      const err = new Error('Re-scan QR on your PC')
      err.authError = true
      err.source = 'llm'
      throw err
    }

    if (res.status === 429) {
      const retryHeader = res.headers?.['retry-after'] || res.headers?.['Retry-After']
      const delayMs = parseRetryAfter(retryHeader)
      const err = new Error('LLM rate limit reached (429). Retrying soon.')
      err.isRateLimit = true
      err.retryAfterMs = delayMs
      err.source = 'llm'
      throw err
    }

    if (res.status >= 400) {
      const rawMsg = res.data?.error?.message || `LLM request failed with status ${res.status}`
      throw new Error(sanitizeErrorMessage(rawMsg))
    }

    const contentBlocks = res.data?.content || []
    const textBlock = contentBlocks.find((b) => b.type === 'text') || contentBlocks[0]
    return validateAndNormalizeLlmOutput(textBlock?.text || '', expectJson)
  }

  // 2. Google Gemini
  // IMPORTANT: Key is passed via header 'x-goog-api-key', NEVER in query parameter.
  if (provider === 'google' || provider === 'gemini') {
    const cleanModel = normalizeGeminiModel(model, 'gemini-3.5-flash')

    const geminiData = {
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: userContent }] }],
      generationConfig: {
        maxOutputTokens: 8192,
      },
    }
    if (expectJson) {
      geminiData.generationConfig.responseMimeType = 'application/json'
    }

    let res = await http({
      url: `https://generativelanguage.googleapis.com/v1beta/models/${cleanModel}:generateContent`,
      headers: {
        'x-goog-api-key': apiKey,
      },
      data: geminiData,
    })

    if ((res.status === 404 || res.status >= 500) && cleanModel !== 'gemini-3.5-flash-lite') {
      res = await http({
        url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
        headers: {
          'x-goog-api-key': apiKey,
        },
        data: geminiData,
      })
    }

    if (res.status === 401 || res.status === 403) {
      const err = new Error('Re-scan QR on your PC')
      err.status = res.status
      err.authError = true
      err.source = 'gemini'
      throw err
    }

    if (res.status === 429) {
      const retryHeader = res.headers?.['retry-after'] || res.headers?.['Retry-After']
      const delayMs = parseRetryAfter(retryHeader)
      const err = new Error('Google Gemini rate limit reached (429). Retrying soon.')
      err.status = 429
      err.isRateLimit = true
      err.retryAfterMs = delayMs
      err.source = 'gemini'
      throw err
    }

    if (res.status >= 400) {
      const rawMsg = res.data?.error?.message || `Google Gemini request failed with status ${res.status}`
      const err = new Error(sanitizeErrorMessage(rawMsg))
      err.status = res.status
      err.source = 'gemini'
      throw err
    }

    const candidate = res.data?.candidates?.[0]
    const part = candidate?.content?.parts?.[0]
    return validateAndNormalizeLlmOutput(part?.text || '', expectJson)
  }

  // 3. OpenAI / OpenRouter / Groq / OpenAI-compatible
  let endpoint = 'https://api.openai.com/v1/chat/completions'
  if (baseUrl) {
    const root = baseUrl.replace(/\/+$/, '')
    endpoint = root.endsWith('/chat/completions') ? root : `${root}/chat/completions`
  } else if (provider === 'openrouter') {
    endpoint = 'https://openrouter.ai/api/v1/chat/completions'
  } else if (provider === 'groq') {
    endpoint = 'https://api.groq.com/openai/v1/chat/completions'
  }

  const openaiPayload = {
    model,
    max_tokens: 8192,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent },
    ],
  }
  if (expectJson && !provider.includes('groq')) {
    openaiPayload.response_format = { type: 'json_object' }
  }

  const res = await http({
    url: endpoint,
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    data: openaiPayload,
  })

  if (res.status === 401 || res.status === 403) {
    const err = new Error('Re-scan QR on your PC')
    err.authError = true
    err.source = 'llm'
    throw err
  }

  if (res.status === 429) {
    const retryHeader = res.headers?.['retry-after'] || res.headers?.['Retry-After']
    const delayMs = parseRetryAfter(retryHeader)
    const err = new Error('LLM rate limit reached (429). Retrying soon.')
    err.isRateLimit = true
    err.retryAfterMs = delayMs
    err.source = 'llm'
    throw err
  }

  if (res.status >= 400) {
    const rawMsg = res.data?.error?.message || `LLM request failed with status ${res.status}`
    throw new Error(sanitizeErrorMessage(rawMsg))
  }

  return validateAndNormalizeLlmOutput(res.data?.choices?.[0]?.message?.content || '', expectJson)
}

/**
 * Call the configured LLM to generate a concise summary.
 * Conforms to provider specifications:
 * - Anthropic: Messages API v2023-06-01
 * - Google Gemini: generateContent v1beta (x-goog-api-key header ONLY, NEVER in URL)
 * - OpenAI / OpenRouter / Groq / OpenAI-compatible: Chat Completions API
 *
 * For Library (forLibrary = true), Google Gemini is strictly default.
 * If Gemini fails, it records the exact diagnostic (401/429/network), tracks consecutive failures,
 * and falls back temporarily to secondary providers for the current request without switching default.
 * If Gemini fails >= 2 times or with auth error, needsAttention is flagged so user is asked for key.
 */
export async function summarizeWithLlm({
  llmConfig,
  prompt,
  text,
  title = '',
  url = '',
  http = httpPost,
  targetProvider = null,
  forLibrary = true,
}) {
  const ordered = getOrderedProviders(llmConfig, targetProvider, { forLibrary })
  if (ordered.length === 0) {
    const active = resolveProviderConfig(llmConfig, targetProvider)
    if (!active || !active.api_key) {
      const err = new Error('Re-scan QR on your PC')
      err.authError = true
      err.source = 'llm'
      throw err
    }
    return executeProviderSummarize(active, { prompt, text, title, url, http })
  }

  let lastError = null
  let geminiDiagnostic = null

  for (const p of ordered) {
    const isGemini = (p.provider || '').toLowerCase() === 'google' || (p.provider || '').toLowerCase() === 'gemini'
    try {
      const active = {
        provider: (p.provider || 'anthropic').toLowerCase(),
        model: p.model || getDefaultModelForProvider(p.provider),
        api_key: p.api_key || p.apiKey || '',
        base_url: p.base_url || p.baseUrl || '',
      }
      const result = await executeProviderSummarize(active, { prompt, text, title, url, http })
      if (isGemini) {
        recordGeminiSuccess()
      }
      return result
    } catch (err) {
      lastError = err
      if (isGemini) {
        geminiDiagnostic = recordGeminiFailure(err)
        const health = getGeminiHealth()
        // If Gemini failed repeatedly or failed due to invalid auth, halt fallback and prompt user for key
        if (health.needsAttention) {
          const geminiErr = new Error(`${geminiDiagnostic.message}. ${geminiDiagnostic.remediation}`)
          geminiErr.geminiDiagnostic = geminiDiagnostic
          geminiErr.authError = geminiDiagnostic.isAuthError
          geminiErr.source = 'gemini'
          throw geminiErr
        }
      }
      console.warn(`[llmClient] Provider ${p.provider} (${p.model || 'default'}) failed (${err.message}). Trying fallback provider...`)
    }
  }

  // If Gemini failed, report exact reason and remediation
  if (geminiDiagnostic) {
    const err = new Error(`${geminiDiagnostic.message}. ${geminiDiagnostic.remediation}`)
    err.geminiDiagnostic = geminiDiagnostic
    err.authError = geminiDiagnostic.isAuthError
    err.source = 'gemini'
    throw err
  }

  throw (lastError || new Error('All configured LLM providers failed.'))
}

async function executeProviderChat(active, {
  messages = [],
  tools = [],
  systemPrompt = '',
  onDelta = null,
  signal = null,
  http = httpPost,
}) {
  const provider = (active.provider || 'anthropic').toLowerCase()
  const model = active.model || getDefaultModelForProvider(provider)
  const apiKey = active.api_key || active.apiKey || ''
  const baseUrl = active.base_url || active.baseUrl || ''

  // 1. ANTHROPIC (Messages API)
  if (provider === 'anthropic') {
    const anthropicMessages = []
    for (const msg of messages) {
      if (msg.role === 'system') continue

      if (msg.role === 'user') {
        anthropicMessages.push({
          role: 'user',
          content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content),
        })
      } else if (msg.role === 'assistant') {
        const blocks = []
        if (msg.content) {
          blocks.push({ type: 'text', text: msg.content })
        }
        if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
          for (const tc of msg.tool_calls) {
            blocks.push({
              type: 'tool_use',
              id: tc.id || `toolu_${Math.random().toString(36).slice(2, 10)}`,
              name: tc.name,
              input: typeof tc.arguments === 'string' ? JSON.parse(tc.arguments || '{}') : (tc.arguments || {}),
            })
          }
        }
        anthropicMessages.push({ role: 'assistant', content: blocks.length > 0 ? blocks : '' })
      } else if (msg.role === 'tool') {
        const toolResultBlock = {
          type: 'tool_result',
          tool_use_id: msg.tool_call_id,
          content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content),
          is_error: msg.is_error || msg.status === 'error',
        }
        const lastMsg = anthropicMessages[anthropicMessages.length - 1]
        if (lastMsg && lastMsg.role === 'user' && Array.isArray(lastMsg.content)) {
          lastMsg.content.push(toolResultBlock)
        } else {
          anthropicMessages.push({
            role: 'user',
            content: [toolResultBlock],
          })
        }
      }
    }

    const anthropicTools = tools.map((t) => ({
      name: t.name,
      description: t.description || '',
      input_schema: t.parameters || { type: 'object', properties: {} },
    }))

    const payload = {
      model,
      max_tokens: 8192,
      messages: anthropicMessages,
    }
    if (systemPrompt) payload.system = systemPrompt
    if (anthropicTools.length > 0) payload.tools = anthropicTools

    const res = await http({
      url: 'https://api.anthropic.com/v1/messages',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      data: payload,
    })

    if (signal?.aborted) {
      const err = new Error('Turn interrupted by user')
      err.name = 'AbortError'
      throw err
    }

    if (res.status === 401 || res.status === 403) {
      const err = new Error('Re-scan QR on your PC')
      err.authError = true
      err.source = 'llm'
      throw err
    }

    if (res.status === 429) {
      const retryHeader = res.headers?.['retry-after'] || res.headers?.['Retry-After']
      const delayMs = parseRetryAfter(retryHeader)
      const err = new Error('LLM rate limit reached (429). Retrying soon.')
      err.isRateLimit = true
      err.retryAfterMs = delayMs
      err.source = 'llm'
      throw err
    }

    if (res.status >= 400) {
      const rawMsg = res.data?.error?.message || `Anthropic request failed with status ${res.status}`
      throw new Error(sanitizeErrorMessage(rawMsg))
    }

    const contentBlocks = res.data?.content || []
    let text = ''
    const toolCalls = []

    for (const b of contentBlocks) {
      if (b.type === 'text') {
        text += b.text
        if (onDelta) onDelta(b.text)
      } else if (b.type === 'tool_use') {
        toolCalls.push({
          id: b.id,
          name: b.name,
          arguments: b.input || {},
        })
      }
    }

    return { text, tool_calls: toolCalls, raw: res.data }
  }

  // 2. GOOGLE GEMINI (generateContent)
  // Key passed strictly via header x-goog-api-key, never in URL
  if (provider === 'google' || provider === 'gemini') {
    const contents = []
    for (const msg of messages) {
      if (msg.role === 'system') continue

      if (msg.role === 'user') {
        contents.push({
          role: 'user',
          parts: [{ text: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content) }],
        })
      } else if (msg.role === 'assistant') {
        const parts = []
        if (msg.content) {
          parts.push({ text: msg.content })
        }
        if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
          for (const tc of msg.tool_calls) {
            parts.push({
              functionCall: {
                name: tc.name,
                args: typeof tc.arguments === 'string' ? JSON.parse(tc.arguments || '{}') : (tc.arguments || {}),
              },
            })
          }
        }
        contents.push({ role: 'model', parts: parts.length > 0 ? parts : [{ text: '' }] })
      } else if (msg.role === 'tool') {
        contents.push({
          role: 'user',
          parts: [
            {
              functionResponse: {
                name: msg.name,
                response: {
                  content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content),
                },
              },
            },
          ],
        })
      }
    }

    const geminiTools = tools.length > 0
      ? [
          {
            function_declarations: tools.map((t) => ({
              name: t.name,
              description: t.description || '',
              parameters: t.parameters || { type: 'OBJECT', properties: {} },
            })),
          },
        ]
      : undefined

    const payload = { contents }
    if (systemPrompt) {
      payload.system_instruction = { parts: [{ text: systemPrompt }] }
    }
    if (geminiTools) {
      payload.tools = geminiTools
    }

    const cleanModel = normalizeGeminiModel(model, 'gemini-3.5-flash-lite')
    let res = await http({
      url: `https://generativelanguage.googleapis.com/v1beta/models/${cleanModel}:generateContent`,
      headers: {
        'x-goog-api-key': apiKey,
      },
      data: payload,
    })

    if ((res.status === 404 || res.status >= 500) && cleanModel !== 'gemini-3.5-flash-lite') {
      res = await http({
        url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
        headers: {
          'x-goog-api-key': apiKey,
        },
        data: payload,
      })
    }

    if (signal?.aborted) {
      const err = new Error('Turn interrupted by user')
      err.name = 'AbortError'
      throw err
    }

    if (res.status === 401 || res.status === 403) {
      const err = new Error('Re-scan QR on your PC')
      err.status = res.status
      err.authError = true
      err.source = 'gemini'
      throw err
    }

    if (res.status === 429) {
      const retryHeader = res.headers?.['retry-after'] || res.headers?.['Retry-After']
      const delayMs = parseRetryAfter(retryHeader)
      const err = new Error('Google Gemini rate limit reached (429). Retrying soon.')
      err.status = 429
      err.isRateLimit = true
      err.retryAfterMs = delayMs
      err.source = 'gemini'
      throw err
    }

    if (res.status >= 400) {
      const rawMsg = res.data?.error?.message || `Google Gemini request failed with status ${res.status}`
      const err = new Error(sanitizeErrorMessage(rawMsg))
      err.status = res.status
      err.source = 'gemini'
      throw err
    }

    const candidate = res.data?.candidates?.[0]
    const parts = candidate?.content?.parts || []
    let text = ''
    const toolCalls = []

    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]
      if (p.text) {
        text += p.text
        if (onDelta) onDelta(p.text)
      } else if (p.functionCall) {
        toolCalls.push({
          id: `call_${Date.now()}_${i}`,
          name: p.functionCall.name,
          arguments: p.functionCall.args || {},
        })
      }
    }

    return { text, tool_calls: toolCalls, raw: res.data }
  }

  // 3. OPENAI / OPENROUTER / GROQ / OPENAI-COMPATIBLE
  let endpoint = 'https://api.openai.com/v1/chat/completions'
  if (baseUrl) {
    const root = baseUrl.replace(/\/+$/, '')
    endpoint = root.endsWith('/chat/completions') ? root : `${root}/chat/completions`
  } else if (provider === 'openrouter') {
    endpoint = 'https://openrouter.ai/api/v1/chat/completions'
  } else if (provider === 'groq') {
    endpoint = 'https://api.groq.com/openai/v1/chat/completions'
  }

  const openaiMessages = []
  if (systemPrompt) {
    openaiMessages.push({ role: 'system', content: systemPrompt })
  }

  for (const msg of messages) {
    if (msg.role === 'system') continue

    if (msg.role === 'user') {
      openaiMessages.push({
        role: 'user',
        content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content),
      })
    } else if (msg.role === 'assistant') {
      const item = {
        role: 'assistant',
        content: msg.content || null,
      }
      if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
        item.tool_calls = msg.tool_calls.map((tc) => ({
          id: tc.id || `call_${Math.random().toString(36).slice(2, 10)}`,
          type: 'function',
          function: {
            name: tc.name,
            arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments || {}),
          },
        }))
      }
      openaiMessages.push(item)
    } else if (msg.role === 'tool') {
      openaiMessages.push({
        role: 'tool',
        tool_call_id: msg.tool_call_id,
        name: msg.name,
        content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content),
      })
    }
  }

  const openaiTools = tools.length > 0
    ? tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description || '',
          parameters: t.parameters || { type: 'object', properties: {} },
        },
      }))
    : undefined

  const payload = {
    model,
    messages: openaiMessages,
  }
  if (openaiTools) payload.tools = openaiTools

  const res = await http({
    url: endpoint,
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    data: payload,
  })

  if (signal?.aborted) {
    const err = new Error('Turn interrupted by user')
    err.name = 'AbortError'
    throw err
  }

  if (res.status === 401 || res.status === 403) {
    const err = new Error('Re-scan QR on your PC')
    err.authError = true
    err.source = 'llm'
    throw err
  }

  if (res.status === 429) {
    const retryHeader = res.headers?.['retry-after'] || res.headers?.['Retry-After']
    const delayMs = parseRetryAfter(retryHeader)
    const err = new Error('LLM rate limit reached (429). Retrying soon.')
    err.isRateLimit = true
    err.retryAfterMs = delayMs
    err.source = 'llm'
    throw err
  }

  if (res.status >= 400) {
    const rawMsg = res.data?.error?.message || `LLM request failed with status ${res.status}`
    throw new Error(sanitizeErrorMessage(rawMsg))
  }

  const choice = res.data?.choices?.[0]
  const message = choice?.message || {}
  const text = message.content || ''
  if (text && onDelta) onDelta(text)

  const toolCalls = []
  if (Array.isArray(message.tool_calls)) {
    for (const tc of message.tool_calls) {
      let parsedArgs = {}
      try {
        parsedArgs = typeof tc.function?.arguments === 'string'
          ? JSON.parse(tc.function.arguments)
          : (tc.function?.arguments || {})
      } catch {
        parsedArgs = {}
      }
      toolCalls.push({
        id: tc.id,
        name: tc.function?.name,
        arguments: parsedArgs,
      })
    }
  }

  return { text, tool_calls: toolCalls, raw: res.data }
}

/**
 * Perform a full multi-turn chat completion with automatic provider fallback.
 */
export async function chatWithLlm({
  llmConfig,
  selectedModel = null,
  messages = [],
  tools = [],
  systemPrompt = '',
  onDelta = null,
  signal = null,
  http = httpPost,
}) {
  if (signal?.aborted) {
    const err = new Error('Turn interrupted by user')
    err.name = 'AbortError'
    throw err
  }

  let providerIndex = null
  let requestedModel = null

  if (selectedModel && typeof selectedModel === 'object') {
    providerIndex = selectedModel.providerIndex ?? null
    requestedModel = selectedModel.model || null
  } else if (typeof selectedModel === 'string') {
    if (selectedModel.includes(':')) {
      const parts = selectedModel.split(':')
      const parsedIdx = parseInt(parts[0], 10)
      if (!Number.isNaN(parsedIdx)) {
        providerIndex = parsedIdx
        requestedModel = parts.slice(1).join(':')
      } else {
        requestedModel = selectedModel
      }
    } else {
      requestedModel = selectedModel
    }
  }

  const ordered = getOrderedProviders(llmConfig, providerIndex)
  if (ordered.length === 0) {
    const active = resolveProviderConfig(llmConfig, providerIndex)
    if (!active || !active.api_key) {
      const err = new Error('Re-scan QR on your PC')
      err.authError = true
      err.source = 'llm'
      throw err
    }
    return executeProviderChat(
      { ...active, model: requestedModel || active.model },
      { messages, tools, systemPrompt, onDelta, signal, http }
    )
  }

  let lastError = null
  for (let idx = 0; idx < ordered.length; idx++) {
    const p = ordered[idx]
    const active = {
      provider: (p.provider || 'anthropic').toLowerCase(),
      model: (idx === 0 && requestedModel) ? requestedModel : (p.model || getDefaultModelForProvider(p.provider)),
      api_key: p.api_key || p.apiKey || '',
      base_url: p.base_url || p.baseUrl || '',
    }
    try {
      return await executeProviderChat(active, { messages, tools, systemPrompt, onDelta, signal, http })
    } catch (err) {
      if (signal?.aborted || err.name === 'AbortError') throw err
      lastError = err
      console.warn(`[llmClient] Chat provider ${active.provider} (${active.model || 'default'}) failed (${err.message}). Trying fallback...`)
    }
  }

  throw (lastError || new Error('All configured LLM providers failed.'))
}
