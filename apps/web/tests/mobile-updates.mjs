import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isTrustedApkUrl, newerUpdate } from '../src/mobile/updates.js'
const release = { version_code: 2, version: '1.0.1', sha256: 'a'.repeat(64), size: 6000000 }
test('update check compares Android build codes and never offers a downgrade', () => {
  assert.equal(newerUpdate(release, '1'), true)
  assert.equal(newerUpdate(release, '2'), false)
  assert.equal(newerUpdate(release, '3'), false)
})
test('untrusted update metadata and oversized APKs are refused', () => {
  for (const change of [{ sha256: 'bad' }, { version_code: 2.5 }, { size: 0 }, { size: 151 * 1024 * 1024 }, { version: '' }, { apk_url: 'https://example.com/app.apk' }]) {
    assert.throws(() => newerUpdate({ ...release, ...change }, '1'))
  }
  assert.throws(() => newerUpdate(release, 'unknown'))
})
test('only canonical GitHub release URLs are accepted for direct APK downloads', () => {
  assert.equal(isTrustedApkUrl(
    'https://github.com/Wayn-Git/Amethyst/releases/download/v1.0.4/Amethyst-Companion.apk',
  ), true)
  assert.equal(isTrustedApkUrl(
    'https://github.com/Wayn-Git/Amethyst/releases/latest/download/Amethyst-Companion.apk',
  ), true)
  for (const url of [
    'http://github.com/Wayn-Git/Amethyst/releases/download/v1/app.apk',
    'https://github.com/other/repo/releases/download/v1/app.apk',
    'https://github.com/Wayn-Git/Amethyst/releases/download/v1/app.apk?redirect=evil',
    'https://user:pass@github.com/Wayn-Git/Amethyst/releases/download/v1/app.apk',
  ]) {
    assert.equal(isTrustedApkUrl(url), false)
  }
})
