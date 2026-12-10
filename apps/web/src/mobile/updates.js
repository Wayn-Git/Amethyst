import { Capacitor, CapacitorHttp } from '@capacitor/core'

export const GITHUB_REPO = 'Wayn-Git/Amethyst'
export const GITHUB_LATEST_METADATA =
  `https://github.com/${GITHUB_REPO}/releases/latest/download/latest-android.json`
export const GITHUB_APK_URL =
  `https://github.com/${GITHUB_REPO}/releases/latest/download/Amethyst-Companion.apk`
export const MAX_APK_SIZE = 150 * 1024 * 1024

const GITHUB_RELEASE_PREFIX = `/${GITHUB_REPO}/releases/`.toLowerCase()

export function isTrustedApkUrl(value) {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) return false
    if (url.search || url.hash || url.hostname.toLowerCase() !== 'github.com') return false
    return url.pathname.toLowerCase().startsWith(GITHUB_RELEASE_PREFIX)
  } catch {
    return false
  }
}

export function validateUpdate(release) {
  if (!release || typeof release !== 'object'
    || (release.schema !== undefined && release.schema !== 1)
    || !Number.isSafeInteger(release.version_code) || release.version_code < 1
    || typeof release.version !== 'string' || !release.version.trim()
    || !/^[0-9a-f]{64}$/.test(release.sha256 || '')
    || !Number.isSafeInteger(release.size) || release.size < 1 || release.size > MAX_APK_SIZE
    || (release.apk_url !== undefined && !isTrustedApkUrl(release.apk_url))) {
    throw new Error('The update server returned invalid update information.')
  }
  return release
}

export function newerUpdate(release, installedBuild) {
  validateUpdate(release)
  const current = Number(installedBuild)
  if (!Number.isSafeInteger(current) || current < 1) throw new Error('Could not read the installed app version.')
  return release.version_code > current
}

async function readJson(url) {
  if (Capacitor.getPlatform() !== 'web') {
    const response = await CapacitorHttp.get({
      url,
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      responseType: 'json',
      connectTimeout: 10000,
      readTimeout: 15000,
    })
    if (response.status !== 200) throw new Error(`GitHub returned ${response.status}`)
    return typeof response.data === 'string' ? JSON.parse(response.data) : response.data
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`)
    return await response.json()
  } finally {
    clearTimeout(timer)
  }
}

export async function githubLatestUpdate() {
  const release = validateUpdate(await readJson(GITHUB_LATEST_METADATA))
  // The manifest pins the exact tag, so a newer release cannot swap the APK
  // between the metadata fetch and the download.
  if (!release.apk_url) throw new Error('GitHub update metadata is missing its APK URL.')
  return release
}
