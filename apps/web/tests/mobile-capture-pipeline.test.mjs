import test from 'node:test'
import assert from 'node:assert/strict'

// Polyfill window.localStorage for Node test environment
if (typeof globalThis.window === 'undefined') {
  const store = new Map()
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    },
    dispatchEvent: () => {},
  }
  globalThis.localStorage = globalThis.window.localStorage
}

import {
  enqueueSave,
  loadSavedItems,
  persistSavedItems,
  resumePendingPipelineItems,
  SAVED_ITEMS_STORAGE_KEY,
} from '../src/mobile/capturePipeline.js'
import { safeStorage } from '../src/lib/storage.js'

test('Capture Pipeline: Write-First Immediate Enqueue (<500ms)', async () => {
  safeStorage.removeItem(SAVED_ITEMS_STORAGE_KEY)

  const t0 = Date.now()
  const item = await enqueueSave('https://www.instagram.com/reel/DV79WToDXwb/')
  const duration = Date.now() - t0

  assert.ok(duration < 500, `Enqueue took ${duration}ms, must be <500ms`)
  assert.equal(item.status, 'queued')
  assert.equal(typeof item.id, 'string')
  assert.equal(item.id.length, 16)

  const itemsInStorage = loadSavedItems()
  assert.equal(itemsInStorage.length, 1)
  assert.equal(itemsInStorage[0].id, item.id)
})

test('Capture Pipeline: Deduplication on Duplicate Share', async () => {
  safeStorage.removeItem(SAVED_ITEMS_STORAGE_KEY)

  const item1 = await enqueueSave('https://www.instagram.com/p/Dfg7exjmqI2/')
  const item2 = await enqueueSave('https://www.instagram.com/p/Dfg7exjmqI2/')

  assert.equal(item1.id, item2.id)
  const items = loadSavedItems()
  assert.equal(items.length, 1)
})

test('Capture Pipeline: Auto-Resume Items Stuck in Processing on Relaunch', () => {
  const stuckItems = [
    {
      id: 'abc1234567890def',
      url: 'https://www.instagram.com/reel/test/',
      status: 'processing',
      progress: 'Fetching metadata…',
    },
    {
      id: 'ready1234567890a',
      url: 'https://www.instagram.com/reel/ready/',
      status: 'ready',
      progress: 'Done',
    },
  ]
  persistSavedItems(stuckItems)

  const resumed = resumePendingPipelineItems()
  const stuck = resumed.find((i) => i.id === 'abc1234567890def')
  assert.equal(stuck.status, 'queued')
  assert.match(stuck.progress, /Resuming/)

  const ready = resumed.find((i) => i.id === 'ready1234567890a')
  assert.equal(ready.status, 'ready')
})

import {
  summarizeWithLlm,
  looksTruncated,
  hasPlaceholderCopy,
  repairTruncatedJson,
} from '../src/mobile/llmClient.js'
import { mapSavedPipelineItem } from '../src/mobile/views/mapSavedPipelineItem.js'

test('llmClient: enforces 8192 token budget, rejects placeholder copy & headerless YAML, repairs truncated JSON, and cascades', async () => {
  assert.equal(hasPlaceholderCopy('{"summary":"Mod 1 summary"}'), true)
  assert.equal(hasPlaceholderCopy('category: "general"\ntitle: "Guide"\nBody text'), true)
  assert.equal(hasPlaceholderCopy('{"summary":"Real workflow summary"}'), false)
  assert.equal(looksTruncated('{"summary": "cut off'), true)
  assert.equal(looksTruncated('{"summary": "complete"}'), false)
  assert.deepEqual(repairTruncatedJson('{"summary": "partial", "tags": ["a"'), { summary: 'partial', tags: ['a'] })

  const seenBudgets = []
  const mockBundle = {
    providers: [
      { provider: 'google', model: 'gemini-3.5-flash-lite', api_key: 'g-key' },
      { provider: 'openai', model: 'gpt-4o', api_key: 'o-key' },
    ],
  }
  const mockHttp = async ({ url, data }) => {
    if (url.includes('generativelanguage.googleapis.com')) {
      seenBudgets.push(data.generationConfig?.maxOutputTokens)
      return {
        status: 200,
        data: { candidates: [{ content: { parts: [{ text: '{"summary":"Mod 1 summary"}' }] } }] },
      }
    }
    seenBudgets.push(data.max_tokens)
    return {
      status: 200,
      data: { choices: [{ message: { content: '{"summary":"Valid OpenAI summary","tags":["ai"]}' } }] },
    }
  }

  const out = await summarizeWithLlm({
    llmConfig: mockBundle,
    prompt: 'Return JSON summary',
    text: 'Test article text',
    http: mockHttp,
  })
  assert.deepEqual(seenBudgets, [8192, 8192])
  assert.match(out, /Valid OpenAI summary/)
})

test('mapSavedPipelineItem: preserves all structured intelligence fields losslessly', () => {
  const input = {
    id: 'item-42',
    url: 'https://example.com/guide',
    title: 'Guide',
    kind: 'article',
    category: 'tutorial',
    what_it_is: 'Step-by-step guide',
    summary: 'Overview',
    extra_data: { overview_block: { type: 'steps', steps: [{ step: 1, instruction: 'Run' }] } },
    overview_block: { type: 'steps', steps: [{ step: 1, instruction: 'Run' }] },
    entities: [{ name: 'ToolA', type: 'tool' }],
    resources: [{ name: 'ToolA', url: 'https://toola.dev' }],
    key_points: ['Point 1'],
    takeaways: ['Takeaway 1'],
    sections: [{ title: 'Steps', type: 'steps', items: [{ label: 'Step 1', detail: 'Run' }] }],
    enrichment_model: 'gemini-3.5-flash',
    enrichment_note: 'enriched cleanly',
    text_source: 'transcript',
  }
  const mapped = mapSavedPipelineItem(input)
  assert.deepEqual(mapped.extra_data, input.extra_data)
  assert.deepEqual(mapped.overview_block, input.overview_block)
  assert.deepEqual(mapped.entities, input.entities)
  assert.deepEqual(mapped.resources, input.resources)
  assert.deepEqual(mapped.key_points, input.key_points)
  assert.deepEqual(mapped.takeaways, input.takeaways)
  assert.equal(mapped.what_it_is, input.what_it_is)
  assert.deepEqual(mapped.sections, input.sections)
  assert.equal(mapped.category, input.category)
  assert.equal(mapped.enrichment_model, input.enrichment_model)
  assert.equal(mapped.enrichment_note, input.enrichment_note)
  assert.equal(mapped.text_source, input.text_source)
})
