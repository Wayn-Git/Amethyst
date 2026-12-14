import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const store = new Map()
const mockStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)) },
  removeItem: (k) => { store.delete(k) },
  clear: () => { store.clear() },
}
globalThis.localStorage = mockStorage
globalThis.window = { localStorage: mockStorage }

const {
  ONBOARDING_STORAGE_KEY,
  INITIAL_PERMISSIONS,
  loadOnboardingState,
  saveOnboardingState,
  clearOnboardingState,
  countAllowedPermissions,
} = await import('../src/mobile/onboarding/onboardingState.js')

const SRC_DIR = fileURLToPath(new URL('../src', import.meta.url))
const ONB_DIR = path.join(SRC_DIR, 'mobile/onboarding')

test('Phase 1 onboarding state resumes step and status across reload without storing secrets', () => {
  clearOnboardingState()
  const state = loadOnboardingState()
  assert.equal(state.step, 'welcome')
  assert.equal(countAllowedPermissions(state.permissions), 6)

  const updated = {
    ...state,
    step: 'drive',
    path: 'phone',
    geminiConfigured: true,
    apiKey: 'SHOULD_NOT_PERSIST',
    permissions: state.permissions.map((p) => (
      p.key === 'microphone' ? { ...p, state: 'allowed' }
        : p.key === 'files' ? { ...p, state: 'denied' }
          : p
    )),
  }
  saveOnboardingState(updated)

  const rawStored = globalThis.localStorage.getItem(ONBOARDING_STORAGE_KEY)
  assert.ok(rawStored)
  assert.equal(rawStored.includes('SHOULD_NOT_PERSIST'), false)

  const reloaded = loadOnboardingState()
  assert.equal(reloaded.step, 'drive')
  assert.equal(reloaded.path, 'phone')
  assert.equal(reloaded.geminiConfigured, true)
  assert.equal(countAllowedPermissions(reloaded.permissions), 7)
  assert.equal(reloaded.permissions.find((p) => p.key === 'files')?.state, 'denied')
})

test('Phase 1 onboarding permissions cover all 12 rows and derive allowed count', () => {
  assert.equal(INITIAL_PERMISSIONS.length, 12)
  assert.equal(countAllowedPermissions(INITIAL_PERMISSIONS), 6)

  const allAllowed = INITIAL_PERMISSIONS.map((p) => ({ ...p, state: 'allowed' }))
  assert.equal(countAllowedPermissions(allAllowed), 12)
})

test('Phase 1 onboarding screens route live calls through liveBridge/api without raw fetch', () => {
  const files = fs.readdirSync(ONB_DIR).filter((f) => f.endsWith('.js') || f.endsWith('.jsx'))
  files.push('../views/MobileOnboarding.jsx', '../views/MobileSplash.jsx')

  for (const file of files) {
    const content = fs.readFileSync(path.join(ONB_DIR, file), 'utf8')
    assert.equal(/\bfetch\s*\(/.test(content), false, `Unexpected raw fetch() call in ${file}`)
  }
})
