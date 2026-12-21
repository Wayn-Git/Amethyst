import test from 'node:test'
import assert from 'node:assert/strict'

const memory = new Map()
const mockStorage = {
  getItem: (k) => (memory.has(k) ? memory.get(k) : null),
  setItem: (k, v) => { memory.set(k, String(v)) },
  removeItem: (k) => memory.delete(k),
  clear: () => { memory.clear() },
}
globalThis.localStorage = mockStorage
globalThis.window = { localStorage: mockStorage }

const {
  PHASE2_STORAGE_KEY,
  buildSimulatedAnswer,
  getInitialPhase2State,
  getTaskMetrics,
  loadPhase2State,
  savePhase2State,
  searchPhase2Content,
} = await import('../src/mobile/phase2/phase2Data.js')

test('phase2Data seeds 8 tasks and 4 collections matching Phase 02 fixtures', () => {
  localStorage.clear()
  const seed = getInitialPhase2State()
  assert.equal(seed.pc.name, 'cavelinux')
  assert.equal(seed.pc.connected, true)
  assert.equal(seed.collections.length, 4)
  assert.equal(seed.tasks.length, 8)
  assert.deepEqual(getTaskMetrics(seed.tasks), { done: 0, total: 8 })
})

test('phase2Data searchPhase2Content matches Library, Tasks, and Commands', () => {
  const seed = getInitialPhase2State()
  const perms = { permissions: [{ key: 'camera', label: 'Camera', reason: 'Scan and webcam' }] }

  const resHades = searchPhase2Content('hades', seed, perms)
  assert.equal(resHades.library.length, 1)
  assert.equal(resHades.library[0].title, 'Hades II')

  const resInvoice = searchPhase2Content('invoice', seed, perms)
  assert.equal(resInvoice.tasks.length, 1)
  assert.equal(resInvoice.tasks[0].title, 'Send invoice')

  const resEmpty = searchPhase2Content('zzzz-missing-query', seed, perms)
  assert.equal(resEmpty.library.length + resEmpty.tasks.length + resEmpty.commands.length, 0)
})

test('phase2Data savePhase2State and loadPhase2State roundtrip without losing PC or tasks', () => {
  localStorage.clear()
  const seed = getInitialPhase2State()
  seed.pc.connected = false
  seed.tasks[0].done = true
  savePhase2State(seed)

  assert.ok(localStorage.getItem(PHASE2_STORAGE_KEY))
  const loaded = loadPhase2State()
  assert.equal(loaded.pc.connected, false)
  assert.equal(loaded.tasks[0].done, true)
  assert.deepEqual(getTaskMetrics(loaded.tasks), { done: 1, total: 8 })
})

test('phase2Data buildSimulatedAnswer returns cited Library or Task links', () => {
  const seed = getInitialPhase2State()
  const evening = buildSimulatedAnswer('Plan my evening', seed)
  assert.ok(evening.text.includes('Prepare team sync'))
  assert.ok(evening.citations.some((c) => c.type === 'library'))
  assert.ok(evening.citations.some((c) => c.type === 'task'))
})
