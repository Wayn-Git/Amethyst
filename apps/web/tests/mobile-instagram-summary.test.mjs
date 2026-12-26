import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeInstagramItem } from '../src/mobile/shareQueue.js'

test('Instagram Summary: parses JSON output and enriches item', async () => {
  const item = {
    id: 'job-ig-1',
    url: 'https://www.instagram.com/reel/DdGyPefg5MS/',
    title: 'Instagram Reel',
    caption: '10 min quick high-protein breakfast recipe #healthy #food',
    owner: 'chef_alex',
    music: { songName: 'Morning Vibes', artistName: 'ChillBeats' },
    tags: ['#instagram', '#reel'],
    is_enriching: true,
  }

  const mockBundle = {
    llm: {
      provider: 'google',
      model: 'gemini-2.0-flash',
      api_key: 'test-key-12345',
    },
  }

  const mockHttp = async ({ data }) => {
    return {
      status: 200,
      data: {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: '```json\n{\n  "summary": "Chef Alex presents a 10-minute high-protein breakfast idea featuring scrambled eggs and avocado.",\n  "key_points": ["Cook eggs on medium-low heat", "Add ripe avocado for healthy fats"],\n  "tags": ["#breakfast", "#protein", "#quickmeal"]\n}\n```',
                },
              ],
            },
          },
        ],
      },
    }
  }

  const progressUpdates = []
  const enriched = await summarizeInstagramItem(
    item,
    mockBundle,
    (msg) => progressUpdates.push(msg),
    mockHttp
  )

  assert.equal(enriched.is_enriching, false)
  assert.equal(
    enriched.summary,
    'Chef Alex presents a 10-minute high-protein breakfast idea featuring scrambled eggs and avocado.'
  )
  assert.equal(enriched.key_points.length, 2)
  assert.ok(enriched.tags.includes('#breakfast'))
  assert.ok(enriched.tags.includes('#protein'))
  assert.ok(enriched.tags.includes('#instagram'))
  assert.ok(progressUpdates.includes('Writing summary and tags…'))
})

test('Instagram Summary: gracefully handles empty or non-JSON output without failing', async () => {
  const item = {
    id: 'job-ig-2',
    url: 'https://www.instagram.com/reel/xyz123/',
    title: 'Instagram Reel',
    caption: 'Cool video',
    tags: ['#instagram', '#reel'],
    is_enriching: true,
  }

  const mockBundle = {
    llm: {
      provider: 'google',
      model: 'gemini-2.0-flash',
      api_key: 'test-key-12345',
    },
  }

  const mockHttp = async () => ({
    status: 200,
    data: {
      candidates: [
        {
          content: {
            parts: [{ text: 'This is plain text without any JSON formatting.' }],
          },
        },
      ],
    },
  })

  const enriched = await summarizeInstagramItem(item, mockBundle, null, mockHttp)
  assert.equal(enriched.is_enriching, false)
  assert.equal(enriched.summary, 'This is plain text without any JSON formatting.')
  assert.deepEqual(enriched.tags, ['#instagram', '#reel'])
})

test('Instagram Summary: strictly prioritizes Gemini and fails over to secondary on transient 429', async () => {
  const item = {
    id: 'job-ig-failover',
    url: 'https://www.instagram.com/reel/Df2Bw7zomYc/',
    title: 'Instagram Reel',
    caption: 'Cooking demonstration',
    tags: ['#instagram', '#reel'],
    is_enriching: true,
  }

  const mockBundle = {
    llm: {
      providers: [
        {
          provider: 'kilocode',
          model: 'kilo-auto/free',
          api_key: 'good-kilo-key',
          base_url: 'https://api.kilo.ai/api/gateway',
        },
        {
          provider: 'google',
          model: 'gemini-3.5-flash-lite',
          api_key: 'gemini-key',
        },
      ],
      default: 0,
    },
  }

  const callOrder = []
  const mockHttp = async ({ url, headers }) => {
    if (url.includes('generativelanguage.googleapis.com')) {
      callOrder.push('gemini')
      // Gemini is called FIRST (strictly default for Library), but hits transient 429
      return { status: 429, data: { error: 'resource_exhausted' } }
    }
    if (url.includes('api.kilo.ai')) {
      callOrder.push('kilocode')
      // Secondary fallback provider succeeds
      return {
        status: 200,
        data: {
          choices: [
            {
              message: {
                content: '{"summary": "Fallback provider successfully summarized the reel.", "tags": ["#cooking", "#food"]}',
              },
            },
          ],
        },
      }
    }
    throw new Error('Unexpected URL: ' + url)
  }

  const enriched = await summarizeInstagramItem(item, mockBundle, null, mockHttp)
  assert.deepEqual(callOrder, ['gemini', 'kilocode'])
  assert.equal(enriched.is_enriching, false)
  assert.equal(enriched.summary, 'Fallback provider successfully summarized the reel.')
  assert.ok(enriched.tags.includes('#cooking'))
})

test('Instagram Summary: exhaustively extracts Laws of UX with principles layout, structured items, and keypoints', async () => {
  const item = {
    id: 'job-ig-laws',
    url: 'https://www.instagram.com/reel/LawsOfUX123/',
    title: 'Instagram Reel',
    caption: 'Top Laws of UX every designer needs to master: 1. Jakob\'s Law, 2. Fitts\'s Law, 3. Hick\'s Law. #ux #design',
    is_enriching: true,
  }

  const mockBundle = {
    llm: {
      provider: 'google',
      model: 'gemini-3.5-flash-lite',
      api_key: 'test-key',
    },
  }

  const mockHttp = async () => ({
    status: 200,
    data: {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  title: 'Top 3 Laws of UX Every Designer Must Know',
                  layout_type: 'principles',
                  summary: 'An essential breakdown of core UX laws that shape how users interact with digital interfaces.',
                  items: [
                    {
                      label: "Jakob's Law",
                      detail: 'Users spend most of their time on other sites, so they prefer your site to behave similarly.',
                      badge: 'Mental Models',
                    },
                    {
                      label: "Fitts's Law",
                      detail: 'The time to acquire a target is a function of the distance to and size of the target.',
                      badge: 'Target Size',
                    },
                    {
                      label: "Hick's Law",
                      detail: 'Decision time increases logarithmically with the number and complexity of choices.',
                      badge: 'Decision Time',
                    },
                  ],
                  key_points: [
                    'Align UI patterns with user expectations to reduce cognitive friction.',
                    'Make critical CTA buttons larger and closer to user thumbs.',
                    'Minimize menu options on critical flow screens.',
                  ],
                  tags: ['#ux', '#design', '#principles'],
                }),
              },
            ],
          },
        },
      ],
    },
  })

  const enriched = await summarizeInstagramItem(item, mockBundle, null, mockHttp)
  assert.equal(enriched.title, 'Top 3 Laws of UX Every Designer Must Know')
  assert.equal(enriched.layout_type, 'principles')
  assert.equal(enriched.items.length, 3)
  assert.equal(enriched.items[0].label, "Jakob's Law")
  assert.equal(enriched.items[0].badge, 'Mental Models')
  assert.equal(enriched.key_points.length, 3)
  assert.deepEqual(enriched.takeaways, enriched.key_points)
  assert.ok(enriched.tags.includes('#ux'))
})



