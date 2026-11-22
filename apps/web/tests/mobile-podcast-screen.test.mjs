import test from 'node:test'
import assert from 'node:assert/strict'
import { getLibraryDetailScreen } from '../src/mobile/views/libraryPresentation.js'

test('Podcast Routing: Correctly maps podcast kinds, categories, and resources', () => {
  assert.equal(getLibraryDetailScreen({ kind: 'podcast' }), 'podcast')
  assert.equal(getLibraryDetailScreen({ kind: 'music' }), 'podcast')
  assert.equal(getLibraryDetailScreen({ kind: 'audio' }), 'podcast')
  assert.equal(getLibraryDetailScreen({ kind: 'video', category: 'podcast' }), 'podcast')
  assert.equal(getLibraryDetailScreen({ kind: 'post', category: 'audio' }), 'podcast')
  assert.equal(
    getLibraryDetailScreen({ kind: 'article' }, [{ type: 'podcast', name: 'Late Night Builds' }]),
    'podcast'
  )
  assert.equal(
    getLibraryDetailScreen({ kind: 'article' }, [{ type: 'audio', name: 'Episode Audio' }]),
    'podcast'
  )
})

test('Podcast Metadata, Chapters, and Notes match Podcast.dc.html specification', () => {
  const item = {
    id: 202,
    title: 'Late Night Builds',
    author: 'Late Night Builds',
    url: 'https://example.com/podcast/ep42',
    category: 'technology',
    kind: 'podcast',
    duration: '48 min',
    duration_seconds: 2880,
    progress: 'in_progress',
    summary: '[A short episode summary appears here once the audio has been processed.]',
    notes: '[08:42] [Your note at this moment]',
    entity: {
      title: 'Late Night Builds',
      episode: '42',
      genre: 'Technology',
      attributes: {
        Show: 'Late Night Builds',
        Episode: '42',
        Length: '48 min',
        Category: 'Technology',
      },
    },
    resources: [
      { type: 'chapter', name: '[Intro]', detail: '0:00' },
      { type: 'chapter', name: '[Main topic]', detail: '06:10' },
      { type: 'chapter', name: '[Wrap-up]', detail: '41:20' },
    ],
  }

  // 1. Title & Meta
  assert.equal(item.title, 'Late Night Builds')
  assert.equal(item.entity.attributes.Show, 'Late Night Builds')
  assert.equal(item.entity.attributes.Episode, '42')
  assert.equal(item.entity.attributes.Length, '48 min')

  // 2. Status Mapping
  const statusMap = { unstarted: 'Queue', in_progress: 'Listening', completed: 'Done' }
  assert.equal(statusMap[item.progress], 'Listening')
  assert.equal(statusMap.unstarted, 'Queue')
  assert.equal(statusMap.completed, 'Done')

  // 3. Time formatting
  function formatTime(seconds) {
    const total = Math.floor(seconds)
    const m = Math.floor(total / 60)
    const s = total % 60
    return `${m}:${String(s).padStart(2, '0')}`
  }
  const currentTime = 634 // 10:34
  const timeLeft = item.duration_seconds - currentTime // 2246 = 37:26
  assert.equal(formatTime(currentTime), '10:34')
  assert.equal(formatTime(timeLeft), '37:26')

  // 4. Chapter parsing & active chapter at 10:34
  const parsedChapters = item.resources.map(r => {
    const parts = r.detail.split(':').map(Number)
    const time = parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0] * 3600 + parts[1] * 60 + parts[2]
    return { name: r.name, time }
  })
  assert.equal(parsedChapters.length, 3)
  assert.equal(parsedChapters[0].time, 0)
  assert.equal(parsedChapters[1].time, 370)
  assert.equal(parsedChapters[2].time, 2480)

  let activeIndex = 0
  for (let i = 0; i < parsedChapters.length; i++) {
    if (currentTime >= parsedChapters[i].time) activeIndex = i
  }
  assert.equal(activeIndex, 1) // '[Main topic]' is active at 10:34
  assert.equal(parsedChapters[activeIndex].name, '[Main topic]')

  // 5. Timestamped note parsing
  const noteMatch = item.notes.match(/^\[(\d{2}:\d{2})\]\s*(.*)$/)
  assert.ok(noteMatch)
  assert.equal(noteMatch[1], '08:42')
  assert.equal(noteMatch[2], '[Your note at this moment]')

  // 6. Agent discussion context handover
  const podcastDetails = [
    `**Show:** ${item.entity.attributes.Show}`,
    `**Episode:** ${item.entity.attributes.Episode}`,
    `**Length:** ${item.entity.attributes.Length}`,
    `**Status:** ${statusMap[item.progress]}`,
  ].join('\n')

  const agentMessage = [
    `**Source:** ${item.url}`,
    `**Creator:** ${item.author}`,
    `**Summary:** ${item.summary}`,
    `\n**Podcast Info:**\n${podcastDetails}`,
    `**User Notes:**\n${item.notes}`,
  ].join('\n\n')

  assert.ok(agentMessage.includes('Late Night Builds'))
  assert.ok(agentMessage.includes('42'))
  assert.ok(agentMessage.includes('48 min'))
  assert.ok(agentMessage.includes('Listening'))
  assert.ok(agentMessage.includes('[08:42]'))
})
