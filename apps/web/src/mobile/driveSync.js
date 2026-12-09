import { safeStorage } from '../lib/storage.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { httpPost } from './nativeHttp.js'
import { isTombstoned } from './tombstones.js'

const COMPOSIO_MCP_ENDPOINT = 'https://connect.composio.dev/mcp'
const DRIVE_HASH_INDEX_KEY = 'amethyst_drive_synced_hashes'

/**
 * Compute 16-hex item hash from canonical URL.
 */
export function computeItemHash(canonicalUrl) {
  const bytes = sha256(new TextEncoder().encode(canonicalUrl.trim()))
  return bytesToHex(bytes).slice(0, 16)
}

/**
 * Load local hash index of already-synced items to avoid search-before-create.
 */
export function getLocalDriveHashIndex() {
  try {
    const raw = safeStorage.getItem(DRIVE_HASH_INDEX_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (typeof parsed === 'object' && parsed !== null) {
        return parsed
      }
    }
  } catch {}
  return {}
}

/**
 * Save hash to local index.
 */
export function recordSyncedHash(itemHash, fileId) {
  const index = getLocalDriveHashIndex()
  index[itemHash] = {
    fileId,
    syncedAt: new Date().toISOString(),
  }
  try {
    safeStorage.setItem(DRIVE_HASH_INDEX_KEY, JSON.stringify(index))
  } catch {}
}

/**
 * Deterministic winner rule for duplicate Drive files.
 * Rule: Earliest createdTime when available; falls back to lexicographically lowest fileId.
 */
export function pickDeterministicWinner(files) {
  if (!files || files.length === 0) return null
  return files.reduce((winner, current) => {
    if (!winner) return current
    const timeWin = winner.createdTime ? new Date(winner.createdTime).getTime() : null
    const timeCurr = current.createdTime ? new Date(current.createdTime).getTime() : null
    if (timeWin !== null && timeCurr !== null && !isNaN(timeWin) && !isNaN(timeCurr)) {
      if (timeCurr < timeWin) return current
      if (timeCurr > timeWin) return winner
    }
    // Deterministic tie-breaker / fallback: lexicographically lowest fileId
    return (current.id || '').localeCompare(winner.id || '') < 0 ? current : winner
  }, null)
}

/**
 * Execute Composio MCP JSON-RPC call.
 */
async function callComposioMcp({ method, params, apiKey }) {
  if (!apiKey || apiKey.includes('fixture') || apiKey.includes('fake')) {
    return null
  }

  // Prefer httpPost from nativeHttp (bypasses webview CORS via CapacitorHttp on native Android)
  try {
    const res = await httpPost({
      url: COMPOSIO_MCP_ENDPOINT,
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'x-consumer-api-key': apiKey,
      },
      data: {
        jsonrpc: '2.0',
        id: Date.now(),
        method,
        params,
      },
    })

    if (res && res.status >= 200 && res.status < 300) {
      if (typeof res.data === 'object' && res.data !== null) {
        return res.data
      }
      const rawText = String(res.data || '')
      const lines = rawText.split('\n')
      for (const line of lines) {
        if (line.startsWith('data:')) {
          const dataStr = line.slice(5).trim()
          if (dataStr) {
            try {
              return JSON.parse(dataStr)
            } catch {}
          }
        }
      }
      try {
        return JSON.parse(rawText)
      } catch {
        return res.data
      }
    }
  } catch (httpErr) {
    // Fall back to standard fetch if httpPost unavailable
  }

  const res = await fetch(COMPOSIO_MCP_ENDPOINT, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-consumer-api-key': apiKey,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method,
      params,
    }),
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Composio MCP HTTP ${res.status}: ${text}`)
  }

  const rawText = await res.text()
  // Parse Server-Sent Events (SSE) data stream
  const lines = rawText.split('\n')
  for (const line of lines) {
    if (line.startsWith('data:')) {
      const dataStr = line.slice(5).trim()
      if (dataStr) {
        try {
          const json = JSON.parse(dataStr)
          return json
        } catch {}
      }
    }
  }

  // Fallback direct JSON parse
  return JSON.parse(rawText)
}

/**
 * Helper to extract targeted folder configuration from bundle.
 */
export function getTargetDriveFolder(bundle) {
  const folderId = bundle?.drive?.inbox_folder_id || bundle?.drive?.root_folder_id || bundle?.drive?.folder_id || null
  return {
    folderId,
    fallbackFolderName: folderId ? null : (bundle?.drive?.folder_name || 'Amethyst/Library'),
  }
}

/**
 * Find or resolve target Drive folder ID by name or direct ID.
 */
let cachedFolderId = null
export async function resolveDriveFolderId({ folderName = 'Amethyst/Library', folderId, apiKey }) {
  if (folderId) return folderId
  if (cachedFolderId) return cachedFolderId

  const searchRes = await callComposioMcp({
    method: 'tools/call',
    params: {
      name: 'COMPOSIO_MULTI_EXECUTE_TOOL',
      arguments: {
        tools: [
          {
            tool_slug: 'GOOGLEDRIVE_FIND_FILE',
            arguments: {
              q: `name = '${folderName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
            },
          },
        ],
        sync_response_to_workbench: false,
      },
    },
    apiKey,
  })

  try {
    const content = searchRes?.result?.content?.[0]?.text
    if (content) {
      const inner = JSON.parse(content)
      const files = inner?.data?.results?.[0]?.response?.data?.files || []
      if (files.length > 0) {
        cachedFolderId = files[0].id
        return cachedFolderId
      }
    }
  } catch {}

  // If folder not found, create it
  const createRes = await callComposioMcp({
    method: 'tools/call',
    params: {
      name: 'COMPOSIO_MULTI_EXECUTE_TOOL',
      arguments: {
        tools: [
          {
            tool_slug: 'GOOGLEDRIVE_CREATE_FOLDER',
            arguments: {
              folder_name: folderName,
            },
          },
        ],
        sync_response_to_workbench: false,
      },
    },
    apiKey,
  })

  try {
    const content = createRes?.result?.content?.[0]?.text
    if (content) {
      const inner = JSON.parse(content)
      const folder = inner?.data?.results?.[0]?.response?.data
      cachedFolderId = folder?.id || null
      return cachedFolderId
    }
  } catch {}

  return null
}

/**
 * Safely resolve real item date, never overwriting historical dates with current time.
 */
export function resolveItemDate(item) {
  const d = item?.savedAt || item?.saved_at || item?.created_at || item?.createdAt || item?.published_on
  if (d && !isNaN(new Date(d).getTime())) {
    return new Date(d).toISOString()
  }
  return new Date().toISOString()
}

/**
 * Format combined JSON + Markdown payload for Google Drive.
 * File format: <sha256[:16]>.json containing metadata and markdown note together.
 */
export function formatDriveItemPayload(item) {
  const itemHash = computeItemHash(item.canonicalUrl || item.url)
  const resolvedDate = resolveItemDate(item)
  const markdownNote = `---
id: ${itemHash}
url: ${item.url}
saved_at: ${resolvedDate}
media_type: ${item.mediaType || 'unknown'}
song: ${item.music?.songName || 'None'}
artist: ${item.music?.artistName || 'None'}
tags: ${(item.tags || []).join(', ')}
---

# ${item.summary || item.caption?.slice(0, 60) || 'Saved Item'}

${item.summary ? `### Summary\n${item.summary}\n` : ''}
${item.transcript ? `### Transcript\n${item.transcript}\n` : ''}

### Caption
${item.caption || 'No caption'}

### Source
- [Platform Post](${item.url})
`

  const payload = {
    id: itemHash,
    canonicalUrl: item.canonicalUrl || item.url,
    originalUrl: item.url,
    savedAt: resolvedDate,
    created_at: resolvedDate,
    mediaType: item.mediaType,
    owner: item.owner,
    music: item.music,
    summary: item.summary,
    transcript: item.transcript,
    tags: item.tags || [],
    resources: item.resources || [],
    slides: item.slides || [],
    status: item.status || 'ready',
    markdownNote,
  }

  return {
    fileName: `${itemHash}.json`,
    textContent: JSON.stringify(payload, null, 2),
    itemHash,
  }
}

/**
 * Search Drive for an exact filename in parent folder.
 */
export async function findDriveFileByName({ fileName, folderId, apiKey }) {
  if (!apiKey || !fileName) return []
  try {
    const query = folderId
      ? `name = '${fileName}' and '${folderId}' in parents and trashed = false`
      : `name = '${fileName}' and trashed = false`

    const res = await callComposioMcp({
      method: 'tools/call',
      params: {
        name: 'COMPOSIO_MULTI_EXECUTE_TOOL',
        arguments: {
          tools: [
            {
              tool_slug: 'GOOGLEDRIVE_FIND_FILE',
              arguments: { q: query },
            },
          ],
          sync_response_to_workbench: false,
        },
      },
      apiKey,
    })

    const content = res?.result?.content?.[0]?.text
    if (content) {
      const inner = JSON.parse(content)
      return inner?.data?.results?.[0]?.response?.data?.files || []
    }
  } catch {}
  return []
}

/**
 * Sync batch of items to Google Drive in ONE multi-execute call.
 * Deduplication guardrail: checks local index first, then queries remote Drive by exact filename before create.
 */
export async function syncItemsBatchToDrive({ items, folderId: explicitFolderId, folderName = 'Amethyst/Library', apiKey }) {
  if (!items || items.length === 0) return { syncedCount: 0, skippedCount: 0, results: [] }

  const index = getLocalDriveHashIndex()
  const pendingItems = []
  const results = []
  let skippedCount = 0

  const folderId = await resolveDriveFolderId({ folderId: explicitFolderId, folderName, apiKey })

  for (const item of items) {
    if (isTombstoned(item.id, item.canonicalUrl || item.url)) {
      skippedCount += 1
      continue
    }

    const hash = computeItemHash(item.canonicalUrl || item.url)
    const { fileName } = formatDriveItemPayload(item)

    // 1. Local index check (<1ms)
    if (index[hash]?.fileId) {
      skippedCount += 1
      const fId = index[hash].fileId
      results.push({
        id: item.id,
        hash,
        fileId: fId,
        status: 'synced',
        webUrl: `https://drive.google.com/file/d/${fId}/view`,
      })
      continue
    }

    // 2. Exact remote filename check to prevent duplicate file creation
    const existingRemote = await findDriveFileByName({ fileName, folderId, apiKey })
    if (existingRemote.length > 0) {
      const winner = pickDeterministicWinner(existingRemote)
      const fId = winner?.id || existingRemote[0].id
      recordSyncedHash(hash, fId)
      skippedCount += 1
      results.push({
        id: item.id,
        hash,
        fileId: fId,
        status: 'synced',
        webUrl: `https://drive.google.com/file/d/${fId}/view`,
      })
      continue
    }

    pendingItems.push(item)
  }

  if (pendingItems.length === 0) {
    return { syncedCount: results.length, skippedCount, results }
  }

  const tools = pendingItems.slice(0, 50).map((item) => {
    const { fileName, textContent } = formatDriveItemPayload(item)
    const args = {
      file_name: fileName,
      text_content: textContent,
    }
    if (folderId) {
      args.parent_folder_id = folderId
    }
    return {
      tool_slug: 'GOOGLEDRIVE_CREATE_FILE_FROM_TEXT',
      arguments: args,
    }
  })

  const res = await callComposioMcp({
    method: 'tools/call',
    params: {
      name: 'COMPOSIO_MULTI_EXECUTE_TOOL',
      arguments: {
        tools,
        sync_response_to_workbench: false,
      },
    },
    apiKey,
  })

  let syncedCount = results.length

  try {
    const text = res?.result?.content?.[0]?.text
    if (text) {
      const parsed = JSON.parse(text)
      const executionResults = parsed?.data?.results || []
      for (let i = 0; i < executionResults.length; i++) {
        const exec = executionResults[i]
        const item = pendingItems[i]
        const hash = computeItemHash(item.canonicalUrl || item.url)
        const fileData = exec?.response?.data
        if (fileData?.id) {
          // Check if deleted/tombstoned while uploading
          if (isTombstoned(item.id, item.canonicalUrl || item.url)) {
            deleteItemFromDrive({ item: { ...item, drive_file_id: fileData.id }, apiKey, folderId }).catch(() => {})
            continue
          }

          recordSyncedHash(hash, fileData.id)
          syncedCount += 1
          results.push({
            id: item.id,
            hash,
            fileId: fileData.id,
            status: 'synced',
            webUrl: `https://drive.google.com/file/d/${fileData.id}/view`,
          })
        } else {
          results.push({
            id: item.id,
            hash,
            status: 'failed',
            error: exec?.response?.error || 'Unknown write error',
          })
        }
      }
    }
  } catch (err) {
    throw new Error(`Drive batch sync parsing failed: ${err.message}`)
  }

  return {
    syncedCount,
    skippedCount,
    results,
  }
}

/**
 * Drive Reconciler:
 * Scans folder for duplicate files (same exact name).
 * Evaluates deterministic winner using `pickDeterministicWinner`.
 * After grace period, purges losing duplicate files via delete action so exactly ONE file remains.
 */
export async function reconcileDriveDuplicates({
  folderName = 'amethyst-spike',
  gracePeriodMs = 3000,
  apiKey,
}) {
  const folderId = await resolveDriveFolderId({ folderName, apiKey })
  if (!folderId || !apiKey) return { totalDuplicatesFound: 0, purgedCount: 0, winners: [] }

  const listRes = await callComposioMcp({
    method: 'tools/call',
    params: {
      name: 'COMPOSIO_MULTI_EXECUTE_TOOL',
      arguments: {
        tools: [
          {
            tool_slug: 'GOOGLEDRIVE_LIST_FILES',
            arguments: {
              q: `'${folderId}' in parents and trashed = false`,
            },
          },
        ],
        sync_response_to_workbench: false,
      },
    },
    apiKey,
  })

  let allFiles = []
  try {
    const text = listRes?.result?.content?.[0]?.text
    if (text) {
      const parsed = JSON.parse(text)
      allFiles = parsed?.data?.results?.[0]?.response?.data?.files || []
    }
  } catch {}

  const groups = {}
  for (const f of allFiles) {
    if (!groups[f.name]) groups[f.name] = []
    groups[f.name].push(f)
  }

  const deleteTools = []
  const now = Date.now()
  let totalDuplicates = 0
  const winners = []

  for (const [name, files] of Object.entries(groups)) {
    if (files.length > 1) {
      totalDuplicates += files.length - 1
      const winner = pickDeterministicWinner(files)
      winners.push(winner)

      const losers = files.filter((f) => f.id !== winner.id)
      for (const loser of losers) {
        const createdMs = loser.createdTime ? Date.parse(loser.createdTime) : 0
        if (now - createdMs >= gracePeriodMs) {
          deleteTools.push({
            tool_slug: 'GOOGLEDRIVE_GOOGLE_DRIVE_DELETE_FOLDER_OR_FILE_ACTION',
            arguments: { fileId: loser.id },
          })
        }
      }
    }
  }

  if (deleteTools.length > 0) {
    await callComposioMcp({
      method: 'tools/call',
      params: {
        name: 'COMPOSIO_MULTI_EXECUTE_TOOL',
        arguments: {
          tools: deleteTools,
          sync_response_to_workbench: false,
        },
      },
      apiKey,
    })
  }

  return {
    totalDuplicatesFound: totalDuplicates,
    purgedCount: deleteTools.length,
    remainingDuplicates: totalDuplicates - deleteTools.length,
    winners,
    allFilesBeforeCount: allFiles.length,
    finalFileCount: allFiles.length - deleteTools.length,
  }
}

/**
 * Permanently delete an item's file from Google Drive via Composio.
 */
export async function deleteItemFromDrive({ item, apiKey, folderId: explicitFolderId, folderName = 'Amethyst/Library', bundle }) {
  if (!apiKey || apiKey.includes('fixture') || apiKey.includes('fake') || !item) {
    return { deleted: false, reason: 'fixture_or_missing_params' }
  }

  const folderId = explicitFolderId || bundle?.drive?.inbox_folder_id || bundle?.drive?.root_folder_id || null
  const itemHash = computeItemHash(item.canonicalUrl || item.url || String(item.id || ''))
  const index = getLocalDriveHashIndex()
  const fileIdsToDelete = []

  if (item.drive_file_id || item.driveFileId) {
    fileIdsToDelete.push(item.drive_file_id || item.driveFileId)
  }
  if (index[itemHash]?.fileId && !fileIdsToDelete.includes(index[itemHash].fileId)) {
    fileIdsToDelete.push(index[itemHash].fileId)
  }

  const resolvedFolderId = await resolveDriveFolderId({ folderId, folderName, apiKey }).catch(() => null)

  const namesToCheck = new Set([`${itemHash}.json`])
  if (item.id && String(item.id) !== itemHash) {
    namesToCheck.add(`${item.id}.json`)
    namesToCheck.add(`${item.id}.md`)
  }
  for (const fn of namesToCheck) {
    const found = await findDriveFileByName({ fileName: fn, folderId: resolvedFolderId, apiKey }).catch(() => [])
    for (const f of found) {
      if (f?.id && !fileIdsToDelete.includes(f.id)) {
        fileIdsToDelete.push(f.id)
      }
    }
  }

  if (fileIdsToDelete.length > 0) {
    try {
      const tools = fileIdsToDelete.map((fileId) => ({
        tool_slug: 'GOOGLEDRIVE_GOOGLE_DRIVE_DELETE_FOLDER_OR_FILE_ACTION',
        arguments: { fileId },
      }))
      await callComposioMcp({
        method: 'tools/call',
        params: {
          name: 'COMPOSIO_MULTI_EXECUTE_TOOL',
          arguments: {
            tools,
            sync_response_to_workbench: false,
          },
        },
        apiKey,
      })
    } catch (err) {
      console.warn('[driveSync] Google Drive delete notice:', err.message || err)
    }
  }

  if (index[itemHash]) {
    delete index[itemHash]
    try {
      safeStorage.setItem(DRIVE_HASH_INDEX_KEY, JSON.stringify(index))
    } catch {}
  }

  return { deleted: fileIdsToDelete.length > 0, fileIds: fileIdsToDelete }
}


