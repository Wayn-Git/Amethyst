import { nativeVault, isNativeMobile } from '../lib/credentials.js'
import { safeStorage } from '../lib/storage.js'
import { secureStoreItem, secureGetItem, secureRemoveItem } from '../lib/cryptoStorage.js'
import { resetGeminiHealth } from './geminiHealth.js'

export const BUNDLE_KEY = 'amethyst.v2.bundle'

/**
 * Fixture bundle for sessions D and E to use before pairing works.
 * Conforms to CONTRACT v2 bundle schema with providers[] and default,
 * while maintaining top-level provider/model/api_key alias.
 */
export const BUNDLE_FIXTURE = {
  device_id: 'dev_fixture_mobile_01',
  llm: {
    providers: [
      {
        provider: 'anthropic',
        model: 'claude-3-5-sonnet-20241022',
        api_key: 'sk-ant-api03-fixture-fake-key-not-real-do-not-use',
      },
    ],
    default: 0,
    provider: 'anthropic',
    model: 'claude-3-5-sonnet-20241022',
    api_key: 'sk-ant-api03-fixture-fake-key-not-real-do-not-use',
  },
  composio: {
    api_key: 'comp_fixture_fake_key_0123456789abcdef',
    user_id: 'user_fixture_01',
  },
  drive: {
    root_folder_id: 'drive_root_folder_fixture_12345',
    inbox_folder_id: 'drive_inbox_folder_fixture_67890',
  },
  prompts: {
    summary: 'Summarize the input concisely with key takeaways and actionable points.',
  },
}

let memoryBundle = null

/**
 * Validate bundle conforms to CONTRACT v2 schema.
 * Supports both new shape (providers[] + default) and legacy alias.
 */
export function validateBundle(bundle) {
  if (!bundle || typeof bundle !== 'object') {
    return { valid: false, error: 'Bundle must be an object' }
  }
  if (!bundle.device_id || typeof bundle.device_id !== 'string') {
    return { valid: false, error: 'Bundle missing device_id' }
  }
  if (!bundle.llm || typeof bundle.llm !== 'object') {
    return { valid: false, error: 'Bundle missing llm configuration' }
  }

  const hasProvidersList = Array.isArray(bundle.llm.providers) && bundle.llm.providers.length > 0
  const hasAlias = Boolean(bundle.llm.provider && bundle.llm.api_key)

  if (!hasProvidersList && !hasAlias) {
    return { valid: false, error: 'Bundle llm must specify providers[] or provider/api_key alias' }
  }

  if (hasProvidersList) {
    const defaultIdx = typeof bundle.llm.default === 'number' ? bundle.llm.default : 0
    const def = bundle.llm.providers[defaultIdx] || bundle.llm.providers[0]
    if (!def?.provider || !def?.api_key) {
      if (!hasAlias) {
        return { valid: false, error: 'Default provider in providers[] missing provider or api_key' }
      }
    }
  }

  if (bundle.composio !== undefined && bundle.composio !== null && typeof bundle.composio !== 'object') {
    return { valid: false, error: 'Bundle composio must be an object' }
  }
  if (bundle.drive !== undefined && bundle.drive !== null && typeof bundle.drive !== 'object') {
    return { valid: false, error: 'Bundle drive must be an object' }
  }
  if (!bundle.prompts?.summary) {
    return { valid: false, error: 'Bundle missing prompts.summary' }
  }
  if (bundle.microsoft !== undefined && bundle.microsoft !== null && typeof bundle.microsoft !== 'object') {
    return { valid: false, error: 'Bundle microsoft must be an object' }
  }

  return { valid: true }
}

/**
 * Retrieve the paired bundle from Android Keystore / iOS Keychain.
 * Returns null if not paired.
 * Never logs keys or tokens.
 */
export async function getBundle() {
  try {
    const vault = await nativeVault()
    if (vault) {
      const stored = await vault.get(BUNDLE_KEY)
      if (!stored) return null
      return typeof stored === 'string' ? JSON.parse(stored) : stored
    }
  } catch {
    // If native vault fails, check in-memory / safe fallback
  }

  if (memoryBundle) return memoryBundle

  try {
    const fallback = await secureGetItem(BUNDLE_KEY)
    if (fallback) return fallback
  } catch {
    return null
  }
  return null
}

/**
 * Save the paired bundle into Android Keystore / iOS Keychain only.
 * Never logs keys or tokens.
 */
export async function saveBundle(bundle) {
  if (!bundle || typeof bundle !== 'object') {
    throw new Error('Invalid bundle')
  }

  const check = validateBundle(bundle)
  if (!check.valid) {
    throw new Error(`Invalid bundle: ${check.error}`)
  }

  // Preserve existing valid Microsoft credentials if new bundle omits them (e.g. re-pairing after handoff)
  if (!bundle.microsoft || (!bundle.microsoft.refreshToken && !bundle.microsoft.refresh_token)) {
    try {
      const existing = await getBundle()
      if (existing?.microsoft && (existing.microsoft.refreshToken || existing.microsoft.refresh_token)) {
        bundle.microsoft = existing.microsoft
      }
    } catch {}
  }

  memoryBundle = bundle

  // If bundle carries Microsoft credentials, persist them to secure vault connections
  if (bundle.microsoft && (bundle.microsoft.refreshToken || bundle.microsoft.refresh_token)) {
    try {
      const { updateServiceConnection } = await import('./connectionStatus.js')
      const ms = bundle.microsoft
      const rawExp = ms.expiresAt || ms.expires_at
      let expiresAt = Date.now() + 3600000
      if (typeof rawExp === 'number') {
        expiresAt = rawExp > 1e11 ? rawExp : rawExp * 1000
      }
      await updateServiceConnection('microsoftTodo', {
        accessToken: ms.accessToken || ms.access_token || '',
        refreshToken: ms.refreshToken || ms.refresh_token,
        accountId: ms.accountId || ms.account_id || '',
        email: ms.email || ms.account_email || '',
        scopes: ms.scopes || ms.scope || 'Tasks.ReadWrite offline_access',
        expiresAt,
        expired: false,
      })
    } catch {
      // Non-blocking in test environment
    }
  }

  // Reset Gemini health tracking so re-pairing / PC QR scans clear failure banner
  try {
    resetGeminiHealth()
  } catch {}

  const vault = await nativeVault()
  if (vault) {
    await vault.set(BUNDLE_KEY, bundle)
    try {
      secureRemoveItem(BUNDLE_KEY)
      safeStorage.removeItem(BUNDLE_KEY)
    } catch {}
    return
  }

  if (!isNativeMobile()) {
    try {
      await secureStoreItem(BUNDLE_KEY, bundle)
    } catch {
      // Non-blocking in test environment
    }
  }
}

/**
 * Clear the paired bundle from Keystore / Keychain.
 */
export async function clearBundle() {
  memoryBundle = null
  try {
    const vault = await nativeVault()
    if (vault) {
      await vault.remove(BUNDLE_KEY)
    }
  } catch {
    // Ignore vault remove error on cleanup
  }
  try {
    secureRemoveItem(BUNDLE_KEY)
    safeStorage.removeItem(BUNDLE_KEY)
  } catch {
    // Ignore storage remove error
  }
}

/**
 * Check whether a bundle currently exists.
 */
export async function hasBundle() {
  const b = await getBundle()
  return Boolean(b?.device_id)
}

/**
 * Load fixture bundle into Keystore / Keychain for sessions D and E.
 */
export async function loadFixtureBundle() {
  await saveBundle(BUNDLE_FIXTURE)
  try {
    const { saveIdentity } = await import('../lib/credentials.js')
    await saveIdentity({
      deviceId: BUNDLE_FIXTURE.device_id,
      token: 'tok_fixture_companion_demo',
      hostUrl: typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8000',
      name: 'Amethyst Demo Phone',
      permissions: { library: true, agent: true, terminal: true, pc: true },
    })
  } catch {}
  return BUNDLE_FIXTURE
}
