import { describe, it, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyGeminiError,
  getGeminiHealth,
  resetGeminiHealth,
  recordGeminiSuccess,
  recordGeminiFailure,
} from '../src/mobile/geminiHealth.js'
import { getOrderedProviders, summarizeWithLlm } from '../src/mobile/llmClient.js'
import { saveBundle } from '../src/mobile/bundle.js'

describe('Gemini Health & Library Prioritization', { concurrency: 1 }, () => {
  beforeEach(() => {
    resetGeminiHealth()
  })

  it('classifies errors accurately', () => {
    const authErr = classifyGeminiError({ status: 401, message: 'API key not valid' })
    assert.equal(authErr.code, 'AUTH')
    assert.equal(authErr.isAuthError, true)
    assert.ok(authErr.message.includes('401'))

    const quotaErr = classifyGeminiError({ status: 429, message: 'RESOURCE_EXHAUSTED' })
    assert.equal(quotaErr.code, 'QUOTA')
    assert.equal(quotaErr.isAuthError, false)

    const notFoundErr = classifyGeminiError({ status: 404, message: 'models/gemini-2.0-flash is no longer available' })
    assert.equal(notFoundErr.code, 'MODEL_NOT_FOUND')

    const timeoutErr = classifyGeminiError({ name: 'AbortError', message: 'The user aborted a request.' })
    assert.equal(timeoutErr.code, 'TIMEOUT')

    const serverErr = classifyGeminiError({ status: 503, message: 'Service Unavailable' })
    assert.equal(serverErr.code, 'SERVER')
  })

  it('strictly places Google Gemini first for library tasks', () => {
    const llmConfig = {
      providers: [
        { provider: 'kilocode', api_key: 'kilo-key-1' },
        { provider: 'anthropic', api_key: 'sk-ant-1' },
        { provider: 'google', api_key: 'gemini-key-1' },
      ],
      default: 0, // kilocode is configured as default
    }

    // Non-library: respects default (index 0 = kilocode)
    const generalOrdered = getOrderedProviders(llmConfig, null, { forLibrary: false })
    assert.equal(generalOrdered[0].provider, 'kilocode')

    // Library: strictly overrides default to put google first
    const libraryOrdered = getOrderedProviders(llmConfig, null, { forLibrary: true })
    assert.equal(libraryOrdered[0].provider, 'google')
    assert.equal(libraryOrdered[1].provider, 'kilocode')
    assert.equal(libraryOrdered[2].provider, 'anthropic')
  })

  it('single transient failure allows fallback; consecutive failures trigger needsAttention and halt fallback', async () => {
    const llmConfig = {
      providers: [
        { provider: 'kilocode', api_key: 'kilo-key', base_url: 'https://api.kilo.ai' },
        { provider: 'google', api_key: 'gemini-key' },
      ],
      default: 0,
    }

    // Call 1: Gemini fails with 429 (transient). Single transient failure -> falls back to secondary
    let attemptsCall1 = []
    const mockHttpCall1 = async ({ url }) => {
      if (url.includes('generativelanguage.googleapis.com')) {
        attemptsCall1.push('gemini')
        return { status: 429, data: { error: 'quota exceeded' } }
      }
      if (url.includes('api.kilo.ai')) {
        attemptsCall1.push('kilocode')
        return { status: 200, data: { choices: [{ message: { content: 'Summary from kilo' } }] } }
      }
      throw new Error('Unexpected URL: ' + url)
    }

    const result1 = await summarizeWithLlm({
      llmConfig,
      prompt: 'Summarize',
      text: 'Test content 1',
      http: mockHttpCall1,
      forLibrary: true,
    })

    assert.equal(result1, 'Summary from kilo')
    assert.deepEqual(attemptsCall1, ['gemini', 'kilocode'])

    const healthAfter1 = getGeminiHealth()
    assert.equal(healthAfter1.consecutiveFailures, 1)
    assert.equal(healthAfter1.needsAttention, false) // 1 transient failure does not prompt yet

    // Call 2: Gemini fails again (2nd consecutive failure). Must NOT fallback to kilo!
    // Instead, it must halt fallback and throw the Gemini diagnostic so user is asked to update key.
    let attemptsCall2 = []
    const mockHttpCall2 = async ({ url }) => {
      if (url.includes('generativelanguage.googleapis.com')) {
        attemptsCall2.push('gemini')
        return { status: 429, data: { error: 'quota exceeded again' } }
      }
      if (url.includes('api.kilo.ai')) {
        attemptsCall2.push('kilocode')
        return { status: 200, data: { choices: [{ message: { content: 'Kilo summary' } }] } }
      }
      throw new Error('Unexpected URL: ' + url)
    }

    await assert.rejects(
      async () => {
        await summarizeWithLlm({
          llmConfig,
          prompt: 'Summarize',
          text: 'Test content 2',
          http: mockHttpCall2,
          forLibrary: true,
        })
      },
      (err) => {
        assert.ok(err.geminiDiagnostic, 'Should have geminiDiagnostic')
        assert.equal(err.geminiDiagnostic.code, 'QUOTA')
        assert.ok(err.message.includes('Gemini quota exceeded'))
        return true
      }
    )

    // Verify kilocode was NOT called on call 2 because fallback was halted!
    assert.deepEqual(attemptsCall2, ['gemini'])

    const healthAfter2 = getGeminiHealth()
    assert.equal(healthAfter2.consecutiveFailures, 2)
    assert.equal(healthAfter2.needsAttention, true) // Needs attention now
  })

  it('401 auth failure immediately halts fallback and flags needsAttention', async () => {
    const llmConfig = {
      providers: [
        { provider: 'kilocode', api_key: 'kilo-key', base_url: 'https://api.kilo.ai' },
        { provider: 'google', api_key: 'bad-gemini-key' },
      ],
      default: 0,
    }

    let attempts = []
    const mockHttp = async ({ url }) => {
      if (url.includes('generativelanguage.googleapis.com')) {
        attempts.push('gemini')
        return { status: 401, data: { error: { message: 'API key not valid. Please pass a valid API key.' } } }
      }
      if (url.includes('api.kilo.ai')) {
        attempts.push('kilocode')
        return { status: 200, data: { choices: [{ message: { content: 'Fallback kilo' } }] } }
      }
      throw new Error('Unexpected URL: ' + url)
    }

    await assert.rejects(
      async () => {
        await summarizeWithLlm({
          llmConfig,
          prompt: 'Summarize',
          text: 'Test auth fail',
          http: mockHttp,
          forLibrary: true,
        })
      },
      (err) => {
        assert.equal(err.authError, true)
        assert.equal(err.source, 'gemini')
        assert.equal(err.geminiDiagnostic?.code, 'AUTH')
        return true
      }
    )

    // Verify kilocode was NEVER attempted on auth error
    assert.deepEqual(attempts, ['gemini'])

    const health = getGeminiHealth()
    assert.equal(health.needsAttention, true)
    assert.equal(health.consecutiveFailures, 1)
  })

  it('saveBundle resets health tracking state', async () => {
    // Simulate failed health state
    recordGeminiFailure({ status: 401, message: 'API key not valid' })
    assert.equal(getGeminiHealth().needsAttention, true)

    const newBundle = {
      device_id: 'dev_test_bundle_01',
      llm: {
        providers: [
          { provider: 'google', model: 'gemini-3.5-flash-lite', api_key: 'new-valid-key' },
        ],
        default: 0,
      },
      prompts: {
        summary: 'Summarize concisely',
      },
    }

    await saveBundle(newBundle)

    const healthAfterSave = getGeminiHealth()
    assert.equal(healthAfterSave.needsAttention, false)
    assert.equal(healthAfterSave.consecutiveFailures, 0)
    assert.equal(healthAfterSave.lastError, null)
  })
})
