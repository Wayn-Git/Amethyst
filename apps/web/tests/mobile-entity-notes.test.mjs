import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildFoundItemsForPost,
  buildSyntheticEntityItem,
  buildLibraryNotePayload,
  dedupeEntityEntries,
  isGenuineMovieContext,
  safeHttpUrl,
  FOUND_IN_POST_TYPES,
} from '../src/mobile/components/library/entityDedup.js'

test('FOUND_IN_POST_TYPES includes all canonical domain-agnostic entity types', () => {
  const required = [
    'tool', 'library', 'repo', 'mod', 'shader', 'plugin', 'extension',
    'model', 'dataset', 'app', 'workflow', 'book', 'article', 'paper',
    'movie', 'show', 'game', 'music', 'podcast', 'video', 'creator',
    'recipe', 'ingredient', 'place', 'product', 'course', 'event',
    'technique', 'resource', 'other',
  ]
  for (const t of required) {
    assert.ok(FOUND_IN_POST_TYPES.has(t), `Missing entity type: ${t}`)
  }
})

test('isGenuineMovieContext rejects non-film aesthetic cinema/shader/mod/travel/recipe posts', () => {
  assert.equal(
    isGenuineMovieContext({
      title: 'Cinematic Visual Tools',
      tags: ['cinema', 'shaders'],
      summary: 'Breakdown of Photon Shaders and Iris.',
    }),
    false,
  )
  assert.equal(
    isGenuineMovieContext({
      title: 'My Favorite Cinema LUTs & Color Grading Workflow',
      tags: ['cinema', 'colorgrading', 'tutorial'],
      caption: 'Film grain preset for DaVinci Resolve',
    }),
    false,
  )
  assert.equal(
    isGenuineMovieContext({
      title: 'Cinematic Travel Reel in Kyoto',
      tags: ['travel', 'reel', 'cinematic'],
      summary: 'Aesthetic travel reel through Kyoto alleys.',
    }),
    false,
  )
  assert.equal(
    isGenuineMovieContext({
      title: 'Dune: Part Two (2024)',
      tags: ['movie', 'scifi'],
      summary: 'Directed by Denis Villeneuve, starring Timothee Chalamet. In theaters now.',
    }),
    true,
  )
  assert.equal(
    isGenuineMovieContext({
      title: 'Untitled Reel',
      tags: ['cinema'],
      verifiedTmdbMatch: true,
    }),
    true,
  )
})

test('non-film cinematic post never produces synthetic Movie and preserves all domain item types', () => {
  const item = {
    id: 832351,
    title: 'Cinematic Visual Tools',
    tags: ['cinema', 'shaders'],
    summary: 'Breakdown of Photon Shaders and Iris.',
    entities: [
      {
        type: 'shader',
        name: 'Photon Shaders',
        detail: 'Volumetric lighting pack',
        specs: { version: '1.21.4', compatibility: 'Iris' },
        url: 'https://modrinth.com/shader/photon',
        url_verified: true,
        source_excerpt: 'Use Photon Shaders 1.21.4 with Iris for volumetric clouds.',
      },
      {
        type: 'library',
        name: 'Three.js',
        detail: 'WebGL renderer',
        url: 'https://threejs.org',
      },
    ],
  }
  assert.equal(isGenuineMovieContext(item), false)
  const found = buildFoundItemsForPost(item)
  assert.equal(found.some((f) => f.kind === 'movie' || f.type === 'movie'), false)
  const photon = found.find((f) => f.title === 'Photon Shaders' || f.name === 'Photon Shaders')
  assert.ok(photon, 'Photon Shaders should be present in found items')
  assert.equal(photon.type, 'shader')
  assert.equal(photon.specs?.version, '1.21.4')
  assert.equal(photon.source_ref, 'entity:832351:photon shaders')

  const built = buildSyntheticEntityItem(item, photon)
  assert.equal(built.screen, 'note')
  assert.ok(built.item.notes.includes('Photon Shaders'))
  assert.ok(built.item.notes.includes('1.21.4'))
  assert.ok(built.item.notes.includes('https://modrinth.com/shader/photon'))
  assert.ok(built.item.notes.includes('Cinematic Visual Tools'))
  assert.equal(built.item.source_ref, 'entity:832351:photon shaders')
})

test('buildFoundItemsForPost preserves verified links vs unverified search_url shortcuts', () => {
  const item = {
    id: 'uuid-abc-123',
    uuid: 'uuid-abc-123',
    title: 'Local AI Stack',
    resources: [
      {
        type: 'model',
        name: 'Qwen2.5-Coder',
        detail: 'Code generation model',
        url: null,
        url_verified: false,
        search_url: 'https://duckduckgo.com/?q=Qwen2.5-Coder',
        links: [
          { label: 'Hugging Face', url: 'https://huggingface.co/Qwen', url_verified: true },
          { label: 'Search', url: null, url_verified: false, search_url: 'https://duckduckgo.com/?q=Qwen2.5-Coder' },
        ],
      },
    ],
  }

  const found = buildFoundItemsForPost(item, item.resources)
  assert.equal(found.length, 1)
  assert.equal(found[0].type, 'model')
  assert.equal(found[0].url, '')
  assert.equal(found[0].url_verified, false)
  assert.equal(found[0].search_url, 'https://duckduckgo.com/?q=Qwen2.5-Coder')
  assert.equal(found[0].links.length, 2)
  assert.equal(found[0].links[0].url_verified, true)
  assert.equal(found[0].links[1].url_verified, false)
})

test('buildLibraryNotePayload produces deterministic idempotent source_ref and rich note payload', () => {
  const parent = {
    id: 42,
    uuid: 'parent-uuid-42',
    title: 'Shader Guide',
    url: 'https://instagram.com/reel/xyz',
    tags: ['shaders', 'minecraft'],
  }
  const found = {
    id: 'res-0',
    title: 'Iris Shaders',
    name: 'Iris Shaders',
    type: 'mod',
    kind: 'mod',
    detail: 'Modern shaders mod for Fabric',
    specs: { loader: 'Fabric', license: 'LGPL-3.0' },
    links: [{ label: 'irisshaders.dev', url: 'https://irisshaders.dev', url_verified: true }],
    url: 'https://irisshaders.dev',
    url_verified: true,
    source_excerpt: 'Install Iris for Fabric 1.21.',
  }

  const p1 = buildLibraryNotePayload(parent, found)
  const p2 = buildLibraryNotePayload(parent, found)
  assert.equal(p1.kind, 'note')
  assert.equal(p1.title, 'Iris Shaders')
  assert.equal(p1.source_ref, 'entity:parent-uuid-42:iris shaders')
  assert.equal(p1.source_ref, p2.source_ref)
  assert.equal(p1.text, p1.notes)
  assert.ok(p1.notes.includes('Modern shaders mod for Fabric'))
  assert.ok(p1.notes.includes('Fabric'))
  assert.ok(p1.notes.includes('https://irisshaders.dev'))
  assert.ok(p1.notes.includes('Shader Guide'))
  assert.equal(p1.url, 'https://irisshaders.dev')
})

test('isGenuineMovieContext rejects lowercase "directed by passion" and conflicting verifiedTmdbMatch', () => {
  assert.equal(
    isGenuineMovieContext({
      title: 'Aesthetic Visuals',
      summary: 'A creator directed by passion and craft.',
      tags: ['cinematic'],
    }),
    false,
  )
  assert.equal(
    isGenuineMovieContext({
      title: 'Minecraft Shaders Modpack',
      tags: ['cinema', 'shaders'],
      verifiedTmdbMatch: true,
    }),
    false,
  )
})

test('safeHttpUrl blocks javascript: and data: schemes and allows http/https', () => {
  assert.equal(safeHttpUrl('javascript:alert(1)'), '')
  assert.equal(safeHttpUrl('data:text/html,<h1>x</h1>'), '')
  assert.equal(safeHttpUrl('https://modrinth.com/shader/photon'), 'https://modrinth.com/shader/photon')
  assert.equal(safeHttpUrl('http://localhost:8000/test'), 'http://localhost:8000/test')
})

test('dedupeEntityEntries merges specs, links, and source_excerpt across duplicate entries', () => {
  const merged = dedupeEntityEntries([
    {
      title: 'Photon Shaders',
      kind: 'shader',
      specs: { version: '1.21.4' },
      links: [{ label: 'Modrinth', url: 'https://modrinth.com/shader/photon', url_verified: true }],
    },
    {
      title: 'Photon Shaders',
      kind: 'shader',
      specs: { compatibility: 'Iris' },
      links: [{ label: 'GitHub', url: 'https://github.com/sixthsurge/photon', url_verified: true }],
      source_excerpt: 'Volumetric lighting shader pack.',
    },
  ])
  assert.equal(merged.length, 1)
  assert.equal(merged[0].specs.version, '1.21.4')
  assert.equal(merged[0].specs.compatibility, 'Iris')
  assert.equal(merged[0].links.length, 2)
  assert.equal(merged[0].source_excerpt, 'Volumetric lighting shader pack.')
})

test('buildFoundItemsForPost never falls back to cropped parent post thumbnail for game/movie entities', () => {
  const found = buildFoundItemsForPost({
    id: 832363,
    kind: 'video',
    title: 'Is this the best GTA 6 PC port?',
    thumbnail_url: 'http://127.0.0.1:8000/api/library/832363/thumbnail',
    entity: {
      title: 'Grand Theft Auto VI',
      type: 'game',
      category: 'game',
    },
  })
  assert.equal(found.length, 1)
  assert.equal(found[0].poster, null)

  const withPoster = buildFoundItemsForPost({
    id: 832363,
    kind: 'video',
    title: 'Is this the best GTA 6 PC port?',
    thumbnail_url: 'http://127.0.0.1:8000/api/library/832363/thumbnail',
    entity: {
      title: 'Grand Theft Auto VI',
      type: 'game',
      category: 'game',
      poster: 'https://upload.wikimedia.org/wikipedia/en/4/46/Grand_Theft_Auto_VI.png',
    },
  })
  assert.equal(withPoster[0].poster, 'https://upload.wikimedia.org/wikipedia/en/4/46/Grand_Theft_Auto_VI.png')
})
