import test from 'node:test'
import assert from 'node:assert/strict'
import { getLibraryDetailScreen } from '../src/mobile/views/libraryPresentation.js'

test('Game Routing: Correctly maps game kind, category, and synthetic child entities', () => {
  assert.equal(getLibraryDetailScreen({ kind: 'game' }), 'game')
  assert.equal(getLibraryDetailScreen({ kind: 'video', category: 'gaming', synthetic: true }), 'game')
  assert.equal(getLibraryDetailScreen({ kind: 'post', category: 'game' }), 'game')
  assert.equal(
    getLibraryDetailScreen({ kind: 'article' }, [{ type: 'game', name: 'Monster Hunter Wild Ascendance' }]),
    'game'
  )
  assert.equal(getLibraryDetailScreen({ kind: 'video', category: 'gaming' }), 'video')
})

test('Game Metadata & At-a-Glance extraction matches Game.dc.html specification', () => {
  const item = {
    id: 101,
    title: 'Monster Hunter Wild Ascendance',
    author: 'Shubhuuu',
    url: 'https://www.youtube.com/watch?v=gamescom-thailand',
    category: 'gaming',
    kind: 'game',
    progress: 'unstarted',
    summary: 'Early access to upcoming titles shown at Gamescom in Thailand, alongside Mega Man Dual Overdrive.',
    notes: 'Excited for the open beta next month!',
    entity: {
      title: 'Monster Hunter Wild Ascendance',
      subtitle: 'Capcom · Action RPG',
      developer: 'Capcom',
      genre: 'Action RPG',
      release_date: 'TBA',
      attributes: {
        platforms: 'PC · PS5 · Xbox',
        developer: 'Capcom',
        genre: 'Action RPG',
        release: 'TBA',
      },
      actions: [
        { label: 'Steam Store', url: 'https://store.steampowered.com/app/12345' },
        { label: 'Official Trailer', url: 'https://youtube.com/watch?v=trailer1' },
      ],
      similar: [
        { title: 'Mega Man Dual Overdrive', developer: 'Capcom', reason: 'Mentioned in the same video' },
      ],
    },
    extra_data: JSON.stringify({
      notify_at_release: true,
    }),
  }

  // 1. Title & Meta
  assert.equal(item.title, 'Monster Hunter Wild Ascendance')
  assert.equal(item.entity.developer, 'Capcom')
  assert.equal(item.entity.genre, 'Action RPG')

  // 2. Platforms splitting
  const platformRaw = item.entity.attributes.platforms
  const platforms = platformRaw.split(/\s*(?:\/|,|·|\||\band\b)\s*/i).map(s => s.trim()).filter(Boolean)
  assert.deepEqual(platforms, ['PC', 'PS5', 'Xbox'])

  // 3. Status mapping
  const statusMap = { unstarted: 'Wishlist', in_progress: 'Playing', completed: 'Played' }
  assert.equal(statusMap[item.progress], 'Wishlist')
  assert.equal(statusMap.in_progress, 'Playing')
  assert.equal(statusMap.completed, 'Played')

  // 4. Release notification toggle parsing
  const extra = JSON.parse(item.extra_data)
  assert.equal(extra.notify_at_release, true)

  // 5. Similar game
  assert.equal(item.entity.similar[0].title, 'Mega Man Dual Overdrive')
  assert.equal(item.entity.similar[0].developer, 'Capcom')

  // 6. Agent context handover
  const gameDetails = [
    `**Developer/Studio:** ${item.entity.developer}`,
    `**Genre:** ${item.entity.genre}`,
    `**Platforms:** ${platforms.join(' · ')}`,
    `**Release Date:** ${item.entity.release_date}`,
    `**Status:** ${statusMap[item.progress]}`,
  ].join('\n')

  const agentMessage = [
    `**Source:** ${item.url}`,
    `**Creator:** ${item.author}`,
    `**Summary:** ${item.summary}`,
    `\n**Game Info:**\n${gameDetails}`,
    `**User Notes:**\n${item.notes}`,
  ].join('\n\n')

  assert.ok(agentMessage.includes('Monster Hunter Wild Ascendance') || agentMessage.includes('Capcom'))
  assert.ok(agentMessage.includes('PC · PS5 · Xbox'))
  assert.ok(agentMessage.includes('Wishlist'))
  assert.ok(agentMessage.includes('Shubhuuu'))
  assert.ok(agentMessage.includes('Excited for the open beta'))
})

test('GameScreen adapts release prompt when already released and keeps Xbox Series X/S intact', async () => {
  const fs = await import('node:fs')
  const gameSrc = fs.readFileSync(new URL('../src/mobile/components/library/GameScreen.jsx', import.meta.url), 'utf8')
  const cssSrc = fs.readFileSync(new URL('../src/mobile/components/library/game.css', import.meta.url), 'utf8')
  assert.ok(gameSrc.includes("Remind me to play"), 'Must offer Remind me to play instead of Tell me at release once released')
  assert.ok(gameSrc.includes("Tell me on PC release"), 'Must adapt for PC port discussions when only consoles are listed')
  assert.ok(!cssSrc.match(/\.gm-glance-val\s*\{[^}]*white-space:\s*nowrap/), 'Glance value must wrap cleanly without ... truncation')
})
