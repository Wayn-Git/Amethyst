import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  formatClock,
  matchIngredientsForStep,
  normalizeRecipeData,
  parseChecklist,
} from '../src/views/library/pc/phase-11-recipe-detail/recipeHelpers.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const phaseDir = path.resolve(__dirname, '../src/views/library/pc/phase-11-recipe-detail')

test('formatClock formats seconds into MM:SS', () => {
  assert.equal(formatClock(120), '02:00')
  assert.equal(formatClock(65), '01:05')
  assert.equal(formatClock(-5), '00:00')
})

test('parseChecklist normalizes JSON string and array checklists', () => {
  assert.deepEqual(parseChecklist('[{"text":"Flour","done":true}]'), [{ text: 'Flour', done: true }])
  assert.deepEqual(parseChecklist([{ text: 'Salt', checked: true }]), [{ text: 'Salt', done: true }])
  assert.deepEqual(parseChecklist('invalid-json'), [])
})

test('normalizeRecipeData parses structured entity recipe and omits missing details', () => {
  const data = normalizeRecipeData({
    id: 5,
    title: 'Miso Broth',
    url: 'https://kitchen.example/miso',
    entity: {
      servings: 2,
      difficulty: 'Medium',
      ingredients: ['Water 500 ml', 'Miso paste 2 tbsp'],
      steps: ['Boil water — Simmer for 5 minutes', 'Whisk in miso'],
    },
  })
  assert.equal(data.ingredients.length, 2)
  assert.equal(data.steps.length, 2)
  assert.equal(data.steps[0].minutes, 5)
  assert.equal(data.steps[0].seconds, 300)
  assert.equal(data.sourceSubtitle, 'Saved from kitchen.example')
  assert.ok(data.detailsRows.some((r) => r.label === 'Serves' && r.value === '2'))
  assert.ok(data.detailsRows.some((r) => r.label === 'Difficulty' && r.value === 'Medium'))
})

test('matchIngredientsForStep matches recipe ingredients mentioned in step text', () => {
  const ings = [
    { name: 'Garlic cloves', qty: '4' },
    { name: 'Butter', qty: '2 tbsp' },
    { name: 'Cream', qty: '1 cup' },
  ]
  const matched = matchIngredientsForStep('Saute the garlic in butter on medium heat', ings)
  assert.deepEqual(
    matched.map((i) => i.name),
    ['Garlic cloves', 'Butter'],
  )
})

test('Phase 11 components contain zero board sample strings', () => {
  const files = ['PcRecipeDetail.jsx', 'PcCookingMode.jsx']
  const banned = [
    'Creamy Garlic Pasta',
    'Boil the pasta',
    'Sauté the garlic',
    'Cook until al dente',
  ]
  for (const file of files) {
    const src = fs.readFileSync(path.join(phaseDir, file), 'utf8')
    for (const token of banned) {
      assert.equal(src.includes(token), false, `${file} must not contain sample "${token}"`)
    }
  }
})
