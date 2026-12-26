import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseStructuredSummary,
  formatItemForClipboard,
} from '../src/mobile/components/library/generativeSummary.js'

test('Generative Summary: cleans raw leaked JSON and extracts structured laws of UX', () => {
  // Leaked raw JSON scenario
  const item = {
    title: 'Instagram Reel (Laws of UX)',
    url: 'https://www.instagram.com/reel/DV79WToDXwb/',
    summary: '```json\n{\n  "title": "7 Laws of UX",\n  "layout_type": "principles",\n  "summary": "Core UX psychology laws every designer must know.",\n  "items": [\n    {"label": "Jakob\'s Law", "detail": "Users expect familiarity from existing sites.", "badge": "Mental Models"},\n    {"label": "Fitts\'s Law", "detail": "Larger and closer targets are easier to hit.", "badge": "Ergonomics"}\n  ],\n  "key_points": [\n    "Keep design conventions familiar",\n    "Make primary action buttons large"\n  ]\n}\n```',
  }

  const structured = parseStructuredSummary(item)
  // Summary must NEVER contain raw JSON code fences or braces
  assert.equal(structured.summary, 'Core UX psychology laws every designer must know.')
  assert.ok(!structured.summary.includes('{'))
  assert.ok(!structured.summary.includes('```'))

  assert.equal(structured.layoutType, 'principles')
  assert.equal(structured.items.length, 2)
  assert.equal(structured.items[0].label, "Jakob's Law")
  assert.equal(structured.items[0].badge, 'Mental Models')
  assert.equal(structured.items[1].label, "Fitts's Law")
  assert.equal(structured.keyPoints.length, 2)
})

test('Generative Summary: formatItemForClipboard produces clean Markdown for copy button', () => {
  const item = {
    title: 'Top UX Laws',
    url: 'https://www.instagram.com/reel/123/',
  }
  const structured = {
    summary: 'Essential UX design guidelines.',
    layoutType: 'principles',
    items: [
      { label: "Jakob's Law", detail: 'Users prefer familiarity.', badge: 'Mental Models' },
      { label: "Hick's Law", detail: 'More choices mean longer decision times.', badge: 'Choices' },
    ],
    keyPoints: ['Reduce choices on checkout', 'Follow standard mobile patterns'],
  }

  const md = formatItemForClipboard(item, structured)

  assert.ok(md.startsWith('# Top UX Laws'))
  assert.ok(md.includes('Essential UX design guidelines.'))
  assert.ok(md.includes('### Full Breakdown'))
  assert.ok(md.includes("- **Jakob's Law:** _(Mental Models)_ Users prefer familiarity."))
  assert.ok(md.includes("- **Hick's Law:** _(Choices)_ More choices mean longer decision times."))
  assert.ok(md.includes('### Key Takeaways'))
  assert.ok(md.includes('- Reduce choices on checkout'))
  assert.ok(md.includes('- Follow standard mobile patterns'))
  assert.ok(md.includes('Source: https://www.instagram.com/reel/123/'))
})

test('Generative Summary: handles plain text gracefully without crashing', () => {
  const item = {
    title: 'Cooking Pasta',
    url: 'https://example.com/pasta',
    summary: 'Executive Overview: Simple pasta recipe.\n\nKey Takeaways:\n- Boil water\n- Add salt\n- Cook al dente',
  }

  const structured = parseStructuredSummary(item)
  assert.equal(structured.summary, 'Simple pasta recipe.')
  assert.equal(structured.keyPoints.length, 3)
  assert.equal(structured.keyPoints[0], 'Boil water')
})

test('Generative Summary: extracts all 20 steps from overview_block without truncation and dedupes overlapping keyPoints', () => {
  const steps = Array.from({ length: 20 }, (_, i) => ({
    step: i + 1,
    instruction: `**Rule ${i + 1}:** Use subtle easing ${i + 1} for UI motion.`,
  }))
  const item = {
    title: '20 Ways to Make AI Animations Beautiful',
    summary: 'Micro-animations make UI feel physical.',
    extra_data: {
      overview_block: {
        type: 'steps',
        steps,
      },
      takeaways: ['Rule 1: Use subtle easing 1 for UI motion.', 'Keep exits shorter than entrances.'],
    },
  }

  const structured = parseStructuredSummary(item)
  assert.equal(structured.layoutType, 'steps')
  assert.equal(structured.items.length, 20)
  assert.equal(structured.items[0].label, 'Rule 1')
  assert.equal(structured.items[19].label, 'Rule 20')
  assert.deepEqual(structured.keyPoints, ['Keep exits shorter than entrances.'])
})

test('parseStructuredSummary handles Steps, Places and Tips, Pros and Cons, Featured List, and strips YAML prefix', () => {
  const res = parseStructuredSummary({
    summary: 'category: "general"\ntitle: "Guide"\n---\nPractical workflow overview.\n\n### Steps\n1. Install runtime\n2. Run check\n\n### Pros and Cons\n- Fast\n- Needs GPU\n\n### Places & Tips\n- Kyoto Station: Arrive early\n\n### Featured List\n- Tool A: Great CLI',
  })
  assert.ok(!res.overview.includes('category:'))
  assert.ok(!res.summary.includes('category:'))
  assert.ok(res.sections.some((s) => /steps/i.test(s.title) && s.items.length === 2))
  assert.ok(res.sections.some((s) => /pros/i.test(s.title) && s.items.length === 2))
  assert.ok(res.sections.some((s) => /places/i.test(s.title) && s.items.length === 1))
  assert.ok(res.sections.some((s) => /featured/i.test(s.title) && s.items.length === 1))
})

test('parseStructuredSummary strips --- YAML frontmatter and reads direct sections & what_it_is', () => {
  const res = parseStructuredSummary({
    what_it_is: 'A local-first knowledge base',
    sections: [
      { title: 'Compatibility & Requirements', type: 'compatibility', items: [{ label: 'Node', detail: '20+' }] },
      { title: 'Notes', type: 'analysis', text: 'Runs offline on device.' },
    ],
    summary: '---\ncategory: "reference"\ntags: ["ai", "tools"]\n---\nClean summary body.',
  })
  assert.equal(res.whatItIs, 'A local-first knowledge base')
  assert.equal(res.summary, 'Clean summary body.')
  assert.ok(res.sections.some((s) => /compatibility/i.test(s.title) && s.items.length === 1))
  assert.ok(res.sections.some((s) => /notes/i.test(s.title) && s.text === 'Runs offline on device.'))
})

test('parseStructuredSummary parses generic domain headings without leaking ### markdown into prose', () => {
  const res = parseStructuredSummary({
    summary: 'Domain overview.\n\n### Ingredients\n- 200g spaghetti\n- 2 cloves garlic\n\n### Itinerary\n- Day 1: Tokyo\n\n### Specifications\n- Weight: 1.2kg',
  })
  assert.equal(res.summary, 'Domain overview.')
  assert.ok(!res.summary.includes('###'))
  assert.ok(res.sections.some((s) => s.title === 'Ingredients' && s.items.length === 2))
  assert.ok(res.sections.some((s) => s.title === 'Itinerary' && s.items.length === 1))
  assert.ok(res.sections.some((s) => s.title === 'Specifications' && s.items.length === 1))
})
