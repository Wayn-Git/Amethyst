import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const { TransportManager } = await import('../src/lib/sync/transportManager.js')

test('TransportManager keeps LAN-first preference and tolerates slower mobile-data tunnel probe', async () => {
  const originalFetch = globalThis.fetch
  try {
    // 1. LAN responds fast -> direct wins even when tunnel is configured
    globalThis.fetch = async (url) => {
      if (url.startsWith('http://192.168.1.40:8000/api/remote/status')) {
        return { ok: true, status: 200, json: async () => ({ ok: true }) }
      }
      if (url.startsWith('http://127.0.0.1:49152/api/remote/status')) {
        await new Promise((r) => setTimeout(r, 40))
        return { ok: true, status: 200, json: async () => ({ ok: true }) }
      }
      throw new Error('Unexpected URL')
    }
    const tmLan = new TransportManager({
      getHostUrl: () => 'http://192.168.1.40:8000',
      getTunnelUrl: () => 'http://127.0.0.1:49152',
      getToken: () => 'tok-1',
    })
    assert.equal(await tmLan.probe(), 'direct')

    // 2. LAN fails and tunnel takes ~2400ms (mobile CGNAT / relay path > old 2200ms cutoff) -> relayed succeeds
    globalThis.fetch = async (url) => {
      if (url.startsWith('http://192.168.1.40:8000')) {
        throw new Error('ECONNREFUSED')
      }
      if (url.startsWith('http://127.0.0.1:49152/api/remote/status')) {
        await new Promise((r) => setTimeout(r, 2350))
        return { ok: true, status: 200, json: async () => ({ ok: true }) }
      }
      throw new Error('Unexpected URL')
    }
    const tmCell = new TransportManager({
      getHostUrl: () => 'http://192.168.1.40:8000',
      getTunnelUrl: () => 'http://127.0.0.1:49152',
      getTunnelStatus: () => ({ running: true, connected: true, path: 'relay', rttMs: 140 }),
      getToken: () => 'tok-2',
    })
    const path = await tmCell.probe()
    assert.equal(path, 'relayed')
    assert.equal(tmCell.getState().tunnelPath, 'relay')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('WS2 Android native bridge, ForegroundService, and connectivity contracts are wired', () => {
  const servicePath = new URL('../android/app/src/main/java/app/amethyst/companion/PhoneBridgeService.java', import.meta.url)
  assert.ok(existsSync(servicePath), 'PhoneBridgeService.java must exist')
  const serviceSrc = readFileSync(servicePath, 'utf8')
  assert.ok(serviceSrc.includes('FOREGROUND_SERVICE_TYPE_DATA_SYNC'))
  assert.ok(serviceSrc.includes('START_STICKY'))
  assert.ok(!serviceSrc.includes('WakeLock'), 'Avoid wake-lock abuse in PhoneBridgeService')
  assert.ok(serviceSrc.includes('MediaSession'))
  assert.ok(serviceSrc.includes('Notification.MediaStyle'))
  assert.ok(serviceSrc.includes('ACTION_MEDIA_PLAY_PAUSE'))
  assert.ok(serviceSrc.includes('CHANNEL_MEDIA'))
  assert.ok(serviceSrc.includes('CHANNEL_TRANSFERS'))
  assert.ok(serviceSrc.includes('updateFromBridge'))
  assert.ok(serviceSrc.includes('postTransferResult'))

  const manifestSrc = readFileSync(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8')
  assert.ok(manifestSrc.includes('android:name=".PhoneBridgeService"'))
  assert.ok(manifestSrc.includes('android:foregroundServiceType="dataSync"'))
  assert.ok(manifestSrc.includes('android.permission.FOREGROUND_SERVICE'))
  assert.ok(manifestSrc.includes('android.permission.FOREGROUND_SERVICE_DATA_SYNC'))
  assert.ok(manifestSrc.includes('android.permission.POST_NOTIFICATIONS'))

  const sockSrc = readFileSync(new URL('../android/app/src/main/java/app/amethyst/companion/AmethystPhoneSocket.java', import.meta.url), 'utf8')
  assert.ok(sockSrc.includes('5000'))
  assert.ok(sockSrc.includes('setKeepAlive(true)'))

  const pluginSrc = readFileSync(new URL('../android/app/src/main/java/app/amethyst/companion/NativePhonePlugin.java', import.meta.url), 'utf8')
  assert.ok(pluginSrc.includes('ConnectivityManager.NetworkCallback'))
  assert.ok(pluginSrc.includes('handleOnResume()'))
  assert.ok(pluginSrc.includes('handleRequestPermissionsResult('))
  assert.ok(pluginSrc.includes('permissionsChanged'))
  assert.ok(pluginSrc.includes('notifications_snapshot'))
  assert.ok(pluginSrc.includes('PhoneBridgeService.start('))
  assert.ok(pluginSrc.includes('PhoneBridgeService.stop('))
  assert.ok(pluginSrc.includes('Build.VERSION_CODES.Q'))
  assert.ok(pluginSrc.includes('DATE_TAKEN'))
  assert.ok(pluginSrc.includes('"Downloads"'))
  assert.ok(pluginSrc.includes('filteredTotal'))
  assert.ok(pluginSrc.includes('hasMore'))
  assert.ok(!pluginSrc.includes('scanned < 1500'))
  assert.ok(!pluginSrc.includes('scanned < 150'))
  assert.ok(pluginSrc.includes('"pc_media"'))
  assert.ok(pluginSrc.includes('updatePanelNotification'))
  assert.ok(pluginSrc.includes('dispatchRemoteMediaControl'))
  assert.ok(pluginSrc.includes('consumePendingRoute'))

  const relaySrc = readFileSync(new URL('../android/app/src/main/java/app/amethyst/companion/NotificationRelayService.java', import.meta.url), 'utf8')
  assert.ok(relaySrc.includes('NativePhonePlugin.notifySnapshotNeeded()'))
  assert.ok(relaySrc.includes('onListenerDisconnected()'))
})

test('WS2 JS connectivity, immediate permissions, wireless Apps, and SPEC §3.A photo contracts are wired', () => {
  const nativeJs = readFileSync(new URL('../src/lib/phone/native.js', import.meta.url), 'utf8')
  assert.ok(nativeJs.includes('addPermissionListener'))

  const useSyncJs = readFileSync(new URL('../src/lib/sync/useSync.js', import.meta.url), 'utf8')
  assert.ok(useSyncJs.includes('appStateChange'))
  assert.ok(useSyncJs.includes('visibilitychange'))

  const liveBridgeJs = readFileSync(new URL('../src/mobile/liveBridge.js', import.meta.url), 'utf8')
  assert.ok(liveBridgeJs.includes('fetchLivePhotosMeta(limit = 24, { withThumbnails = false'))
  assert.ok(liveBridgeJs.includes("msg?.type === 'permissions_updated'"))

  const companionJsx = readFileSync(new URL('../src/mobile/Companion.jsx', import.meta.url), 'utf8')
  assert.ok(companionJsx.includes('addPermissionListener'))
  assert.ok(companionJsx.includes("ev === 'permissions_updated'"))
  assert.ok(companionJsx.includes('appStateChange'))
  assert.ok(companionJsx.includes('fetchLivePhotosMeta(24, { withThumbnails: false })'))
  assert.ok(!companionJsx.includes('setTimeout(() => {\n                      fetchLivePhotosMeta(200)'))

  const appsJsx = readFileSync(new URL('../src/views/phonehub/PhoneHubAppsSection.jsx', import.meta.url), 'utf8')
  assert.ok(appsJsx.includes('device_id: nativeId'))
  assert.ok(appsJsx.includes("res?.via === 'bridge'"))
  assert.ok(appsJsx.includes("navigate('screen', { screenTab: 'mirror' })"))
})
