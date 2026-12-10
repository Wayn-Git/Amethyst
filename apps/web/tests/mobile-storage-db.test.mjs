import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { resolveItemDate, formatDriveItemPayload, computeItemHash } from '../src/mobile/driveSync.js'

describe('Mobile Storage & Date Preservation', () => {
  it('strictly preserves historical created_at timestamp', () => {
    const historical = '2026-09-04T23:10:59.000Z'
    const item = {
      id: 'test1234',
      url: 'https://www.instagram.com/reel/Dc4iTrxkWg7/',
      created_at: historical,
      savedAt: null,
    }
    const resolved = resolveItemDate(item)
    assert.equal(resolved, new Date(historical).toISOString())
  })

  it('strictly preserves historical savedAt timestamp over created_at', () => {
    const savedDate = '2026-08-08T15:41:38.000Z'
    const item = {
      id: 'test5678',
      url: 'https://www.instagram.com/reel/DbyNa6Np-pz/',
      savedAt: savedDate,
      created_at: '2026-11-08T20:03:26.000Z',
    }
    const resolved = resolveItemDate(item)
    assert.equal(resolved, new Date(savedDate).toISOString())
  })

  it('formatDriveItemPayload embeds preserved date in both JSON and Markdown frontmatter', () => {
    const historical = '2026-09-05T04:59:24.000Z'
    const item = {
      id: 'item999',
      url: 'https://www.instagram.com/reel/Dc5KLk2R6pD/',
      canonicalUrl: 'https://www.instagram.com/reel/Dc5KLk2R6pD/',
      created_at: historical,
      title: 'Claude AI LinkedIn',
      mediaType: 'video',
      tags: ['#claude', '#ai'],
    }
    const payload = formatDriveItemPayload(item)
    assert.ok(payload.fileName.endsWith('.json'))
    const parsed = JSON.parse(payload.textContent)
    assert.equal(parsed.savedAt, new Date(historical).toISOString())
    assert.equal(parsed.created_at, new Date(historical).toISOString())
    assert.ok(parsed.markdownNote.includes(`saved_at: ${new Date(historical).toISOString()}`))
  })

  it('computes consistent 16-hex hash for Drive filenames', () => {
    const url = 'https://www.instagram.com/reel/Dc4iTrxkWg7/'
    const hash = computeItemHash(url)
    assert.equal(hash.length, 16)
    assert.equal(hash, computeItemHash(url.trim()))
  })
})

