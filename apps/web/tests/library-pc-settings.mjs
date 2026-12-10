import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const settingsFile = path.resolve(
  __dirname,
  '../src/views/library/pc/phase-12-settings/PcLibrarySettings.jsx',
)

test('PcLibrarySettings wires to real existing endpoints and omits sample placeholders', () => {
  const src = fs.readFileSync(settingsFile, 'utf8')

  const requiredApis = [
    'libraryCounts',
    'librarySettings',
    'updateLibrarySettings',
    'libraryLists',
    'storedIdentity',
    'removeIdentity',
  ]
  for (const sym of requiredApis) {
    assert.equal(src.includes(sym), true, `PcLibrarySettings must use ${sym}`)
  }

  const banned = ['[Your name]', '[Your email]', '[Size]']
  for (const token of banned) {
    assert.equal(src.includes(token), false, `PcLibrarySettings must not contain sample "${token}"`)
  }

  assert.equal(src.includes('pc-lib-btn--danger'), true, 'Sign out button must use pc-lib-btn--danger')
  assert.equal(src.includes('SectionIcon'), true, 'Nav items must render section icons')
})
