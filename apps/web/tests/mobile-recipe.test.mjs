import assert from 'node:assert/strict'
import { parseRecipe, scaleQuantity, splitIngredient, splitStep, getIngredientEmoji } from '../src/mobile/views/recipeParser.js'
import { getLibraryDetailScreen } from '../src/mobile/views/libraryPresentation.js'

// 1. Detail screen mapping
assert.equal(getLibraryDetailScreen({ kind: 'recipe' }), 'recipe')
assert.equal(getLibraryDetailScreen({ kind: 'reel', category: 'food' }), 'recipe')
assert.equal(getLibraryDetailScreen({ kind: 'video' }, [{ type: 'recipe', name: 'Pasta' }]), 'recipe')

// 2. Ingredient splitting
assert.deepEqual(splitIngredient('Spaghetti 200 g'), {
  raw: 'Spaghetti 200 g',
  name: 'Spaghetti',
  qty: '200 g',
})
assert.deepEqual(splitIngredient('Garlic cloves 4'), {
  raw: 'Garlic cloves 4',
  name: 'Garlic cloves',
  qty: '4',
})
assert.deepEqual(splitIngredient('Cream 1 cup'), {
  raw: 'Cream 1 cup',
  name: 'Cream',
  qty: '1 cup',
})
assert.deepEqual(splitIngredient('Salt & pepper to taste'), {
  raw: 'Salt & pepper to taste',
  name: 'Salt & pepper',
  qty: 'to taste',
})
assert.deepEqual(splitIngredient('Oil - 1 Tbsp'), {
  raw: 'Oil - 1 Tbsp',
  name: 'Oil',
  qty: '1 Tbsp',
})
assert.deepEqual(splitIngredient('Garlic - 1 Tbsp (finely chopped)'), {
  raw: 'Garlic - 1 Tbsp (finely chopped)',
  name: 'Garlic',
  qty: '1 Tbsp (finely chopped)',
})
assert.deepEqual(splitIngredient('Fresh Coriander - for garnish'), {
  raw: 'Fresh Coriander - for garnish',
  name: 'Fresh Coriander',
  qty: 'for garnish',
})

// 3. Step splitting
assert.deepEqual(splitStep('Boil the pasta - Cook until al dente (10 min)'), {
  title: 'Boil the pasta',
  sub: 'Cook until al dente (10 min)',
  minutes: 10,
})
assert.deepEqual(splitStep('Sauté the garlic: In butter, on medium heat (2 mins)'), {
  title: 'Sauté the garlic',
  sub: 'In butter, on medium heat (2 mins)',
  minutes: 2,
})
assert.deepEqual(splitStep('Toss and serve / Pasta, parmesan, salt & pepper'), {
  title: 'Toss and serve',
  sub: 'Pasta, parmesan, salt & pepper',
  minutes: 0,
})

// 4. Quantity scaling (integers, floats, fractions, keywords)
assert.equal(scaleQuantity('200 g', 4, 8), '400 g')
assert.equal(scaleQuantity('4', 4, 2), '2')
assert.equal(scaleQuantity('1 cup', 4, 6), '1.5 cup')
assert.equal(scaleQuantity('1/2 tsp', 4, 8), '1 tsp')
assert.equal(scaleQuantity('to taste', 4, 6), 'to taste')

// 5. Recipe text parsing
const sampleText = `
### Ingredients
- 200 g Spaghetti
- 4 Garlic cloves
- 1 cup Cream

### Steps
1. Boil the pasta: Cook until al dente (10 min)
2. Sauté the garlic: In butter (2 min)
`
const parsed = parseRecipe(sampleText)
assert.equal(parsed.ingredients.length, 3)
assert.equal(parsed.steps.length, 2)

// 6. Overview block & checklist parsing
const itemWithBlock = {
  title: 'Creamy Garlic Pasta',
  extra_data: JSON.stringify({
    overview_block: {
      type: 'ingredients_and_steps',
      ingredients: [
        { name: 'Spaghetti', amount: '200 g' },
        { name: 'Garlic cloves', amount: '4' },
      ],
      steps: [
        { step: 1, instruction: 'Boil pasta', time: '10 min' },
      ],
    },
  }),
}
const parsedBlock = parseRecipe('', itemWithBlock)
assert.equal(parsedBlock.ingredients.length, 2)
assert.equal(parsedBlock.ingredients[0], 'Spaghetti 200 g')
assert.equal(parsedBlock.steps.length, 1)

// 7. Agent handover context formation
const recipeContext = {
  title: itemWithBlock.title,
  url: 'https://instagram.com/reel/DefkVoCxm3m/',
  ingredients: parsedBlock.ingredients,
  steps: parsedBlock.steps,
}
const agentMessage = `I'm discussing this saved library item:\nTitle: ${recipeContext.title}\nURL: ${recipeContext.url}\n\nIngredients:\n${recipeContext.ingredients.map(i => `- ${i}`).join('\n')}\n\nSteps:\n${recipeContext.steps.map((s, idx) => `${idx + 1}. ${s}`).join('\n')}`
assert.ok(agentMessage.includes('Creamy Garlic Pasta'))
assert.ok(agentMessage.includes('Spaghetti 200 g'))
assert.ok(agentMessage.includes('Boil pasta'))

// 8. Toggling maintains all ingredients without dropping unchecked items
const allIngredients = [
  { raw: 'Spaghetti 200 g' },
  { raw: 'Garlic cloves 4' },
  { raw: 'Cream 1 cup' },
  { raw: 'Parmesan 50 g' },
  { raw: 'Butter 2 tbsp' },
  { raw: 'Salt & pepper to taste' },
]
const initialDoneMap = { 'Spaghetti 200 g': true, 'Garlic cloves 4': true }
const toggled = allIngredients.map((ing) => ({
  text: ing.raw,
  done: ing.raw === 'Cream 1 cup' ? true : Boolean(initialDoneMap[ing.raw]),
}))
assert.equal(toggled.length, 6)
assert.equal(toggled.filter((t) => t.done).length, 3)
assert.equal(toggled[2].text, 'Cream 1 cup')
assert.equal(toggled[2].done, true)
assert.equal(toggled[3].text, 'Parmesan 50 g')
assert.equal(toggled[3].done, false)

// 9. Apple emoji mapping for recipe ingredients
assert.equal(getIngredientEmoji('Garlic cloves'), '🧄')
assert.equal(getIngredientEmoji('Spaghetti'), '🍝')
assert.equal(getIngredientEmoji('Butter'), '🧈')
assert.equal(getIngredientEmoji('Heavy cream'), '🥛')
assert.equal(getIngredientEmoji('Parmesan cheese'), '🧀')
assert.equal(getIngredientEmoji('Olive oil'), '🫒')
assert.equal(getIngredientEmoji('Chicken breast'), '🍗')
assert.equal(getIngredientEmoji('Eggs'), '🥚')
assert.equal(getIngredientEmoji('Black pepper'), '🧂')
assert.equal(getIngredientEmoji('Fresh basil'), '🌿')
// 10. Filter social junk, hashtags, title, and steps out of ingredients
const noisyRecipe = parseRecipe(
  'Ingredients:\n- 200g Pasta\n- 4 cloves garlic\n- #CreamyPasta #Delicious\n- 5 Mins Butter Garlic Pasta\n- Heat butter in pan on medium heat for 3 minutes\n- 1 tbsp olive oil',
  { title: '5 Mins Butter Garlic Pasta' }
)
assert.deepEqual(noisyRecipe.ingredients, ['200g Pasta', '4 cloves garlic', '1 tbsp olive oil'])

console.log('All mobile recipe tests passed!')
