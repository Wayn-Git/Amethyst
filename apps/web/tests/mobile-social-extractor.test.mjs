import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

if (typeof globalThis.window === 'undefined') {
  const store = new Map()
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    },
  }
  globalThis.localStorage = globalThis.window.localStorage
}

import {
  detectPlatform,
  extractPlatformPost,
  extractWebPost,
  extractXPost,
  extractRedditPost,
  extractUrlsFromText,
  resolvePlayableMediaUrl,
} from '../src/mobile/socialExtractor.js'
import { parseInstagramOgHtml } from '../src/mobile/instagramExtractor.js'
import { buildSharedPayload } from '../src/mobile/shareTarget.js'
import {
  enqueueShare,
  processJob,
  clearAllShareJobs,
  isGenericItemTitle,
  summarizeInstagramItem,
} from '../src/mobile/shareQueue.js'
import { loadSavedItems, SAVED_ITEMS_STORAGE_KEY } from '../src/mobile/capturePipeline.js'
import { safeStorage } from '../src/lib/storage.js'

test('detectPlatform classifies global platforms accurately', () => {
  assert.equal(detectPlatform('https://x.com/user/status/12345'), 'x')
  assert.equal(detectPlatform('https://twitter.com/user/status/12345'), 'x')
  assert.equal(detectPlatform('https://www.reddit.com/r/programming/comments/abc/title/'), 'reddit')
  assert.equal(detectPlatform('https://redd.it/abc123'), 'reddit')
  assert.equal(detectPlatform('https://www.instagram.com/reel/DA123/'), 'instagram')
  assert.equal(detectPlatform('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'youtube')
  assert.equal(detectPlatform('https://www.tiktok.com/@user/video/987654'), 'tiktok')
  assert.equal(detectPlatform('https://www.threads.net/@user/post/C99'), 'threads')
})

test('extractPlatformPost extracts X/Twitter post via fxtwitter with video and avatar', async () => {
  const mockHttp = async ({ url }) => {
    if (url.includes('api.fxtwitter.com')) {
      return {
        status: 200,
        data: {
          tweet: {
            text: 'Shipping native video playback across X and Reddit today.',
            author: {
              screen_name: 'amethyst_dev',
              name: 'Amethyst',
              avatar_url: 'https://pbs.twimg.com/avatar.jpg',
            },
            media: {
              videos: [
                {
                  url: 'https://video.twimg.com/ext_tw_video/123/pu/vid/demo.mp4',
                  thumbnail_url: 'https://pbs.twimg.com/thumb.jpg',
                },
              ],
            },
          },
        },
      }
    }
    return { status: 404, data: null }
  }

  const res = await extractPlatformPost('https://x.com/amethyst_dev/status/1899999999999999999', { http: mockHttp })
  assert.equal(res.platform, 'x')
  assert.ok(res.author.includes('amethyst_dev'))
  assert.equal(res.kind, 'video')
  assert.equal(res.videoUrl, 'https://video.twimg.com/ext_tw_video/123/pu/vid/demo.mp4')
  assert.equal(res.thumbnailUrl, 'https://pbs.twimg.com/thumb.jpg')
  assert.ok(res.title.includes('Shipping native video playback'))

  const stream = await resolvePlayableMediaUrl(
    { url: 'https://x.com/amethyst_dev/status/1899999999999999999' },
    { http: mockHttp }
  )
  assert.equal(stream, 'https://video.twimg.com/ext_tw_video/123/pu/vid/demo.mp4')
})

test('extractPlatformPost resolves Reddit share links and extracts reddit_video MP4', async () => {
  const mockHttp = async ({ url }) => {
    if (url.includes('/s/share123')) {
      return {
        status: 200,
        url: 'https://www.reddit.com/r/LocalLLaMA/comments/xyz789/benchmark_clip/',
        data: '',
      }
    }
    if (url.includes('/comments/xyz789') && url.includes('.json')) {
      return {
        status: 200,
        data: [
          {
            data: {
              children: [
                {
                  data: {
                    title: 'Local benchmark clip on mobile GPU',
                    author: 'ml_builder',
                    subreddit_name_prefixed: 'r/LocalLLaMA',
                    selftext: 'Measured 42 tok/s locally with 4-bit weights.',
                    is_video: true,
                    thumbnail: 'https://b.thumbs.redditmedia.com/preview.jpg',
                    secure_media: {
                      reddit_video: {
                        fallback_url: 'https://v.redd.it/xyz789/DASH_720.mp4?source=fallback',
                      },
                    },
                  },
                },
              ],
            },
          },
        ],
      }
    }
    return { status: 404, data: null }
  }

  const res = await extractPlatformPost('https://www.reddit.com/r/LocalLLaMA/s/share123', { http: mockHttp })
  assert.equal(res.platform, 'reddit')
  assert.equal(res.title, 'Local benchmark clip on mobile GPU')
  assert.ok(res.author.includes('ml_builder'))
  assert.equal(res.subreddit, 'r/LocalLLaMA')
  assert.equal(res.kind, 'video')
  assert.equal(res.videoUrl, 'https://v.redd.it/xyz789/DASH_720.mp4?source=fallback')
})

test('shareQueue processes X and Reddit inbox jobs offline and saves Library items', async () => {
  clearAllShareJobs()
  safeStorage.removeItem(SAVED_ITEMS_STORAGE_KEY)

  const job = await enqueueShare('https://x.com/builder/status/1900001112223334445', { autoProcess: false })
  const fakeHttp = async ({ url }) => {
    if (url.includes('api.fxtwitter.com')) {
      return {
        status: 200,
        data: {
          tweet: {
            text: 'How we cut database p99 latency from 180ms down to 9ms with partial indexes.',
            author: { screen_name: 'builder', name: 'Builder' },
            media: {},
          },
        },
      }
    }
    return { status: 404, data: {} }
  }

  const ok = await processJob(job, {
    bundleResolver: async () => ({ device_id: 'phone_1' }),
    httpClientGet: fakeHttp,
    httpClientPost: fakeHttp,
  })

  assert.equal(ok, true)
  const saved = loadSavedItems()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].source, 'x')
  assert.ok(saved[0].author.includes('builder'))
  assert.ok(saved[0].title.includes('cut database p99 latency'))
  assert.ok(saved[0].summary.includes('partial indexes'))
})

test('buildSharedPayload combines Android Intent subject/title with URL', () => {
  assert.equal(
    buildSharedPayload({ subject: 'Cool post on Reddit', text: 'https://www.reddit.com/r/tech/comments/1/a/' }),
    'Cool post on Reddit\nhttps://www.reddit.com/r/tech/comments/1/a/'
  )
  assert.equal(
    buildSharedPayload({ subject: 'Same title', text: 'Same title https://x.com/a/status/1' }),
    'Same title https://x.com/a/status/1'
  )
})

test('UI regressions fixed: friendly empty copy, See all status filter, recipe & collections padding', () => {
  const listSrc = fs.readFileSync(path.resolve('src/mobile/components/library/LibraryListView.jsx'), 'utf8')
  const gridSrc = fs.readFileSync(path.resolve('src/mobile/components/library/LibraryGridView.jsx'), 'utf8')
  const libSrc = fs.readFileSync(path.resolve('src/mobile/views/MobileLibrary.jsx'), 'utf8')
  const recipeCss = fs.readFileSync(path.resolve('src/mobile/components/library/recipe.css'), 'utf8')
  const collectionsSrc = fs.readFileSync(path.resolve('src/mobile/components/library/LibraryCollectionsView.jsx'), 'utf8')

  assert.ok(!listSrc.includes('No ${activeFilter}s found'))
  assert.ok(!gridSrc.includes('No ${activeFilter}s found'))
  assert.ok(libSrc.includes('onSeeAllInProgress'))
  assert.ok(recipeCss.includes('padding: 0 0 110px'))
  assert.ok(!collectionsSrc.includes("padding: '0 16px 20px'"))
})

test('extractUrlsFromText matches http.cats and https.cats/404 and skips photo.jpg and v2.0', () => {
  const input =
    'Check http.cats and https.cats/404 plus https://github.com/amethyst/app, ignore photo.jpg, main.py, config.json, v2.0, v2.1.io, 127.0.0.1, user@http.cats, and alice.smith+tag@foo.bar.'
  assert.deepEqual(extractUrlsFromText(input), [
    'https://http.cats',
    'https://https.cats/404',
    'https://github.com/amethyst/app',
  ])
})

test('extractXPost expands entities.urls t.co links and captures https.cats in resources', async () => {
  const mockHttp = async ({ url }) => {
    if (url.includes('cdn.syndication.twimg.com')) {
      return {
        status: 200,
        data: {
          text: 'Status codes as cats https://t.co/xyz and check https://t.co/selfstatus',
          user: { name: 'Cat Dev', screen_name: 'catdev' },
          entities: {
            urls: [
              {
                url: 'https://t.co/xyz',
                expanded_url: 'https://http.cats',
                display_url: 'http.cats',
                title: 'HTTP Cats',
              },
              {
                url: 'https://t.co/selfstatus',
                expanded_url: 'https://x.com/catdev/status/999',
                display_url: 'x.com/catdev/status/999',
              },
            ],
          },
          card: {
            url: 'card://123456',
            title: 'Cats API',
            binding_values: {
              card_url: { string_value: 'https://https.cats/202' },
            },
          },
          quoted_tweet: {
            text: 'Quoted cat link https://t.co/q1 and media https://pbs.twimg.com/media/abc.jpg',
            user: { screen_name: 'quoted_cat' },
            entities: {
              urls: [
                {
                  url: 'https://t.co/q1',
                  expanded_url: 'https://http.cats/404',
                  display_url: 'http.cats/404',
                },
              ],
            },
          },
        },
      }
    }
    return { status: 404, data: null }
  }

  const res = await extractXPost('https://x.com/catdev/status/1900000000000000001', { http: mockHttp })
  assert.equal(res.status, 'ready')
  assert.ok(res.text.includes('https://http.cats'))
  assert.ok(res.text.includes('Quoted @quoted_cat: Quoted cat link https://http.cats/404'))
  const resourceUrls = res.resources.map((r) => r.url)
  assert.ok(resourceUrls.includes('https://http.cats'))
  assert.ok(resourceUrls.includes('https://https.cats/202'))
  assert.ok(resourceUrls.includes('https://http.cats/404'))
  assert.ok(!resourceUrls.some((u) => u.includes('t.co/') || u.includes('twimg.com') || u.includes('/status/')))
  assert.ok(res.resources.some((r) => r.url === 'https://http.cats' && r.type === 'link' && r.name === 'HTTP Cats'))
})

test('extractXPost expands fxtwitter facets and vxtwitter entities', async () => {
  const fxHttp = async ({ url }) => {
    if (url.includes('api.fxtwitter.com')) {
      return {
        status: 200,
        data: {
          tweet: {
            text: 'Fx facet link https://t.co/fx1',
            author: { name: 'Fx', screen_name: 'fxuser' },
            entities: {},
            raw_text: {
              facets: [
                {
                  type: 'url',
                  original: 'https://t.co/fx1',
                  replacement: 'https://https.cats/204',
                  display: 'https.cats/204',
                },
              ],
            },
          },
        },
      }
    }
    return { status: 404, data: null }
  }

  const fxRes = await extractXPost('https://x.com/fxuser/status/1900000000000000002', { http: fxHttp })
  assert.ok(fxRes.text.includes('https://https.cats/204'))
  assert.ok(fxRes.resources.some((r) => r.url === 'https://https.cats/204'))

  const vxHttp = async ({ url }) => {
    if (url.includes('api.vxtwitter.com')) {
      return {
        status: 200,
        data: {
          text: 'Vx link https://t.co/vx1',
          user_name: 'Vx',
          user_screen_name: 'vxuser',
          entities: {
            urls: [
              {
                url: 'https://t.co/vx1',
                expanded_url: 'https://http.cats/301',
                display_url: 'http.cats/301',
              },
            ],
          },
        },
      }
    }
    return { status: 404, data: null }
  }

  const vxRes = await extractXPost('https://x.com/vxuser/status/1900000000000000003', { http: vxHttp })
  assert.ok(vxRes.text.includes('https://http.cats/301'))
  assert.ok(vxRes.resources.some((r) => r.url === 'https://http.cats/301'))
})

test('extractRedditPost captures url_overridden_by_dest even when selftext exists and parses Markdown links', async () => {
  const mockHttp = async ({ url }) => {
    if (url.includes('.json')) {
      return {
        status: 200,
        data: [
          {
            data: {
              children: [
                {
                  data: {
                    title: 'Useful status code references',
                    author: 'dev_user',
                    subreddit_name_prefixed: 'r/webdev',
                    selftext: 'Check out [HTTP Cats](https://http.cats/200) and also https.cats/404 or [Reddit ref](https://www.reddit.com/r/webdev/comments/abc).',
                    url_overridden_by_dest: 'https://sony.com/wh1000xm4',
                  },
                },
              ],
            },
          },
        ],
      }
    }
    return { status: 404, data: null }
  }

  const res = await extractRedditPost('https://www.reddit.com/r/webdev/comments/12345/useful/', { http: mockHttp })
  assert.equal(res.status, 'ready')
  const urls = res.resources.map((r) => r.url)
  assert.ok(urls.includes('https://http.cats/200'))
  assert.ok(urls.includes('https://https.cats/404'))
  assert.ok(urls.includes('https://sony.com/wh1000xm4'))
  assert.ok(!urls.some((u) => u.includes('reddit.com')))
  assert.ok(res.resources.some((r) => r.url === 'https://http.cats/200' && r.name === 'HTTP Cats'))
  assert.ok(res.text.includes('https://sony.com/wh1000xm4'))
})

test('isGenericItemTitle recognizes generic social titles and bare domains', () => {
  assert.equal(isGenericItemTitle('@handle: check this out'), true)
  assert.equal(isGenericItemTitle('https://t.co/abc123'), true)
  assert.equal(isGenericItemTitle('t.co/abc123'), true)
  assert.equal(isGenericItemTitle('example.com'), true)
  assert.equal(isGenericItemTitle('X Post'), true)
  assert.equal(isGenericItemTitle('Reddit Post'), true)
  assert.equal(isGenericItemTitle('Reddit post in r/programming'), true)
  assert.equal(isGenericItemTitle('Instagram Reel (DdGyPefg5MS)'), true)
  assert.equal(isGenericItemTitle('7 Essential Laws of UX for Designers'), false)
})

test('shareQueue inbox flow keeps item.notes empty and replaces @handle: title with AI headline', async () => {
  clearAllShareJobs()
  safeStorage.removeItem(SAVED_ITEMS_STORAGE_KEY)

  const job = await enqueueShare('https://x.com/builder/status/1900001112223334455', { autoProcess: false })
  const tweetBody = 'How we cut database p99 latency from 180ms down to 9ms with partial indexes on Postgres.'

  const fakeHttp = async ({ url }) => {
    if (url.includes('api.fxtwitter.com')) {
      return {
        status: 200,
        data: {
          tweet: {
            text: tweetBody,
            author: { screen_name: 'builder', name: 'Builder' },
            media: {},
          },
        },
      }
    }
    if (url.includes('generativelanguage.googleapis.com')) {
      return {
        status: 200,
        data: {
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      title: 'Cutting Postgres P99 Latency With Partial Indexes',
                      summary: 'An engineering breakdown showing how partial indexes lowered database p99 latency from 180ms to 9ms.',
                      key_points: ['Use partial indexes for skewed query predicates'],
                      tags: ['#postgres', '#performance'],
                    }),
                  },
                ],
              },
            },
          ],
        },
      }
    }
    return { status: 404, data: {} }
  }

  const ok = await processJob(job, {
    bundleResolver: async () => ({
      device_id: 'phone_1',
      llm: { provider: 'google', model: 'gemini-3.5-flash-lite', api_key: 'test-gemini-key' },
    }),
    httpClientGet: fakeHttp,
    httpClientPost: fakeHttp,
  })

  assert.equal(ok, true)
  const saved = loadSavedItems()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].notes, '')
  assert.equal(saved[0].caption, tweetBody)
  assert.equal(saved[0].title, 'Cutting Postgres P99 Latency With Partial Indexes')
})

test('summarizeInstagramItem respects extra_data.title_edited and keeps notes empty', async () => {
  const item = {
    id: 'job-edited-1',
    url: 'https://x.com/user/status/123',
    title: '@user: My custom edited title',
    caption: 'Original tweet text about systems architecture.',
    notes: '',
    extra_data: { title_edited: true },
    tags: ['#x'],
  }
  const bundle = {
    llm: { provider: 'google', model: 'gemini-3.5-flash-lite', api_key: 'test-key' },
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
                  title: 'AI Generated Headline',
                  summary: 'Detailed architectural summary.',
                  tags: ['#architecture'],
                }),
              },
            ],
          },
        },
      ],
    },
  })

  const enriched = await summarizeInstagramItem(item, bundle, null, mockHttp)
  assert.equal(enriched.title, '@user: My custom edited title')
  assert.equal(enriched.notes, '')
  assert.equal(enriched.summary, 'Detailed architectural summary.')
})

test('MobileLibrary separates notes from summary/caption in pipeline formatting and hydration', () => {
  const libSrc = fs.readFileSync(path.resolve('src/mobile/views/MobileLibrary.jsx'), 'utf8')
  assert.ok(!libSrc.includes('notes: p.summary || p.caption'))
  assert.ok(libSrc.includes("notes: p.notes || ''"))
  assert.ok(libSrc.includes("summary: p.summary || ''"))
})

test('extractXPost oEmbed fallback unshortens t.co links via res.url, headers.location, meta refresh, and title', async () => {
  const mockHttp = async ({ url }) => {
    if (url.includes('publish.twitter.com/oembed')) {
      return {
        status: 200,
        data: {
          author_name: 'Alice',
          author_url: 'https://twitter.com/alice',
          html: '<blockquote class="twitter-tweet"><p>One https://t.co/r1 two https://t.co/r2 three https://t.co/r3 four https://t.co/r4</p></blockquote>',
        },
      }
    }
    if (url === 'https://t.co/r1') {
      return { status: 200, url: 'https://http.cats/200', data: '' }
    }
    if (url === 'https://t.co/r2') {
      return { status: 301, headers: { Location: 'https://http.cats/301' }, data: '' }
    }
    if (url === 'https://t.co/r3') {
      return {
        status: 200,
        data: '<html><head><meta http-equiv="refresh" content="0;URL=\'https://http.cats/404\'"></head></html>',
      }
    }
    if (url === 'https://t.co/r4') {
      return { status: 200, data: '<html><head><title>https://http.cats/418</title></head></html>' }
    }
    return { status: 404, data: null }
  }

  const res = await extractXPost('https://x.com/alice/status/190000123456789', { http: mockHttp })
  assert.equal(res.status, 'ready')
  for (const code of ['200', '301', '404', '418']) {
    assert.ok(res.text.includes(`https://http.cats/${code}`), `expected expanded link ${code} in text`)
    assert.ok(res.resources.some((r) => r.url === `https://http.cats/${code}`), `expected ${code} in resources`)
  }
  assert.ok(!res.text.includes('t.co/'))
  assert.ok(!res.resources.some((r) => r.url.includes('t.co/')))
})

test('extractWebPost and parseInstagramOgHtml do not suffer ReDoS on pathological meta attributes', async () => {
  const evilMeta = '<meta ' + 'content="a" '.repeat(2500) + '>'
  const html = `<html><head>${evilMeta}<meta property="og:title" content="Safe Title"><meta content="Safe Desc" property="og:description"></head><body><p>Body</p></body></html>`

  const t0 = performance.now()
  const webRes = await extractWebPost('https://www.threads.com/@user/post/Abc123', {
    http: async () => ({ status: 200, data: html, headers: {} }),
  })
  const igRes = parseInstagramOgHtml(html, 'Abc123')
  const elapsedMs = performance.now() - t0

  assert.ok(elapsedMs < 150, `Expected linear-time meta parsing (<150ms), took ${Math.round(elapsedMs)}ms`)
  assert.equal(webRes.title, 'Safe Title')
  assert.ok(webRes.caption.includes('Safe Desc'))
  assert.equal(igRes?.caption || igRes?.title, 'Safe Title')
})
