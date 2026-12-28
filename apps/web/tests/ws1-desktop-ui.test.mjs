import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const homeSrc = readFileSync(new URL('../src/views/phonehub/PhoneHubHomeSection.jsx', import.meta.url), 'utf8')
const notifSrc = readFileSync(new URL('../src/views/phonehub/PhoneHubNotificationsSection.jsx', import.meta.url), 'utf8')
const msgsSrc = readFileSync(new URL('../src/views/phonehub/PhoneHubMessagesSection.jsx', import.meta.url), 'utf8')
const callsSrc = readFileSync(new URL('../src/views/phonehub/PhoneHubCallsSection.jsx', import.meta.url), 'utf8')
const shareSrc = readFileSync(new URL('../src/views/phonehub/PhoneHubShareSection.jsx', import.meta.url), 'utf8')
const appsSrc = readFileSync(new URL('../src/views/phonehub/PhoneHubAppsSection.jsx', import.meta.url), 'utf8')
const chromeSrc = readFileSync(new URL('../src/views/phonehub/PhoneHubChrome.jsx', import.meta.url), 'utf8')
const photosSrc = readFileSync(new URL('../src/views/phonehub/PhoneHubPhotosSection.jsx', import.meta.url), 'utf8')
const phoneHubCss = readFileSync(new URL('../src/views/phone-hub.css', import.meta.url), 'utf8')

function findChromiumExecutable() {
  const cacheRoot = join(homedir(), '.cache', 'ms-playwright')
  if (!existsSync(cacheRoot)) return ''
  const dirs = readdirSync(cacheRoot)
    .filter((d) => d.startsWith('chromium_headless_shell-') || d.startsWith('chromium-'))
    .sort()
    .reverse()
  for (const dir of dirs) {
    const shellBin = join(cacheRoot, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell')
    if (existsSync(shellBin)) return shellBin
    const chromeBin = join(cacheRoot, dir, 'chrome-linux64', 'chrome')
    if (existsSync(chromeBin)) return chromeBin
  }
  return ''
}

test('Desktop Now Playing aligns control hierarchy with mobile MediaConsoleCard and preserves callbacks', () => {
  // Top chips + session tabs -> middle artwork + track -> scrubber + times -> centered transport -> volume row
  const chipsIdx = homeSrc.indexOf('phx-np-chips-row')
  const tabsIdx = homeSrc.indexOf('phx-tab-strip')
  const trackIdx = homeSrc.indexOf('phx-np-track')
  const progIdx = homeSrc.indexOf('phx-np-prog-wrap')
  const timesIdx = homeSrc.indexOf('phx-np-times')
  const transportIdx = homeSrc.indexOf('phx-np-transport')
  const volIdx = homeSrc.indexOf('phx-np-vol-row')

  assert.ok(chipsIdx > 0 && tabsIdx > chipsIdx, 'App chips must precede session tabs')
  assert.ok(trackIdx > tabsIdx, 'Artwork + track row must follow app/session chips')
  assert.ok(progIdx > trackIdx && timesIdx > progIdx, 'Scrubber and timestamps must follow track row')
  assert.ok(transportIdx > timesIdx, 'Centered transport row must follow scrubber/timestamps')
  assert.ok(volIdx > transportIdx, 'Volume row must anchor bottom of Now Playing card')

  assert.ok(homeSrc.includes('phx-np-play-fab'), 'Primary circular Play/Pause FAB class missing')
  assert.ok(homeSrc.includes('phx-np-pause-all') && homeSrc.includes('handlePauseAll'), 'Pause all control missing')
  assert.ok(homeSrc.includes("mediaAction('previous', primaryPlayer.id)"))
  assert.ok(homeSrc.includes("mediaAction('next', primaryPlayer.id)"))
  assert.ok(homeSrc.includes('mediaSeek(v, primaryPlayer.id)'))
  assert.ok(homeSrc.includes('togglePcMute'))
  assert.ok(chromeSrc.includes('onBlur={() => setDragging(false)}'))
})

test('PC Photos section renders collage preview, sticky sidebar, permission auto-refresh, and Downloads normalization', () => {
  assert.ok(photosSrc.includes('function PhotosCollagePreview('))
  assert.ok(photosSrc.includes('phx-photos-collage-hero'))
  assert.ok(photosSrc.includes('phx-collage-mosaic'))
  assert.ok(photosSrc.includes('phx-photos-sidebar'))
  assert.ok(photosSrc.includes('phx-album-collage'))
  assert.ok(photosSrc.includes('phx-album-thumb'))
  assert.ok(phoneHubCss.includes('.phx-album-collage'))
  assert.ok(photosSrc.includes('phx-photos-view'))
  assert.ok(photosSrc.includes('function normalizeAlbumLabel('))
  assert.ok(photosSrc.includes("if (low === 'download' || low === 'downloads') return 'Downloads'"))
  assert.ok(photosSrc.includes('Always allow all'), 'Required permission copy must remain intact')
  assert.ok(
    photosSrc.includes('phonePerms?.media') && photosSrc.includes('phonePerms?.mediaLimited'),
    'Must watch media & mediaLimited permission transitions to re-query loadPhotos',
  )
  assert.ok(
    homeSrc.includes('phx-home-collage-empty') && homeSrc.includes('phx-home-collage'),
    'Home Recent photos card must render collage preview in empty and populated states',
  )
})

test('phone-hub.css fixes scrubber overlap, defines sticky Photos sidebar, and resets cleanly below 900px', () => {
  const scrubberMatch = phoneHubCss.match(/\.phx-nslider\.is-scrubber\s+\.phx-nslider-stage\s*\{[^}]*\}/)
  assert.ok(scrubberMatch, 'Missing .phx-nslider.is-scrubber .phx-nslider-stage rule')
  assert.ok(!scrubberMatch[0].includes('margin: -7px'), 'Scrubber stage must not use negative vertical margin')

  const sidebarMatch = phoneHubCss.match(/\.phx-photos-sidebar\s*\{[^}]*\}/)
  assert.ok(sidebarMatch, 'Missing .phx-photos-sidebar rule')
  assert.ok(sidebarMatch[0].includes('position: sticky'), 'Photos sidebar must be sticky on desktop')
  assert.ok(sidebarMatch[0].includes('top: 0'), 'Photos sidebar must stick to top: 0')
  assert.ok(sidebarMatch[0].includes('align-self: start'), 'Photos sidebar must use align-self: start')

  const responsiveBlock = phoneHubCss.slice(phoneHubCss.indexOf('@container (max-width: 900px)'))
  assert.ok(responsiveBlock.includes('.phx-photos-sidebar { position: static;'), 'Photos sidebar must reset sticky below 900px')
})

test('Headless browser geometry: non-overlapping Now Playing scrubber, sticky Photos sidebar, and responsive collage', async (t) => {
  const executablePath = findChromiumExecutable()
  if (!executablePath) {
    t.skip('No cached Playwright Chromium executable available in ~/.cache/ms-playwright')
    return
  }

  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ executablePath, headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })

    const sampleCells = Array.from({ length: 64 }, (_, i) => (
      `<button type="button" class="phx-photo-cell" aria-label="Photo ${i + 1}"><span>IMG_${i + 1}.jpg</span></button>`
    )).join('')

    await page.setContent(`
      <!doctype html>
      <html data-theme="light">
        <head>
          <style>
            :root {
              --canvas-deep: #f2f4f8;
              --canvas: #ffffff;
              --surface-2: #f5f7fb;
              --surface-3: #eaeef5;
              --inset: #e5e9f2;
              --text: #161b26;
              --text-dim: #556074;
              --text-faint: #7b8498;
              --hairline: rgba(22, 27, 38, 0.1);
              --hairline-strong: rgba(22, 27, 38, 0.2);
              --accent: #0a5fe0;
              --accent-hover: #084ec0;
              --accent-soft: rgba(10, 95, 224, 0.12);
              --accent-wash: rgba(10, 95, 224, 0.06);
              --accent-ink: #0a5fe0;
              --on-accent: #ffffff;
              --live: #16a34a;
              --live-soft: rgba(22, 163, 74, 0.12);
              --stop: #dc2626;
              --stop-soft: rgba(220, 38, 38, 0.12);
              --on-stop: #ffffff;
              --scrim: rgba(0, 0, 0, 0.45);
              --lift: 0 12px 30px rgba(0, 0, 0, 0.12);
              --shadow-sm: 0 1px 3px rgba(0, 0, 0, 0.08);
            }
            html, body { margin: 0; padding: 0; height: 100%; }
            ${phoneHubCss}
          </style>
        </head>
        <body>
          <div class="phx-app" style="height: 640px;">
            <div class="phx-body is-wide">
              <main class="phx-sheet is-card-full" id="photos-sheet">
                <div class="phx-view phx-photos-view">
                  <div class="phx-split-photos">
                    <aside class="phx-col phx-photos-sidebar" id="albums-aside" aria-label="Albums">
                      <div class="phx-hd"><h2>Albums</h2></div>
                      <div class="phx-albums" id="albums-list">
                        <button type="button" class="phx-album-row is-active"><span>All photos</span><span class="phx-mut">64</span></button>
                        <button type="button" class="phx-album-row"><span>Downloads</span><span class="phx-mut">8</span></button>
                        <button type="button" class="phx-album-row"><span>Camera</span><span class="phx-mut">56</span></button>
                      </div>
                    </aside>
                    <section class="phx-sec">
                      <div class="phx-photo-grid">${sampleCells}</div>
                    </section>
                  </div>
                </div>
              </main>
            </div>
          </div>

          <div class="phx-app" style="height: auto; overflow: visible;">
            <div class="phx-body is-wide" style="overflow: visible;">
              <section class="phx-bcard" id="np-card" style="margin-top: 16px; max-width: 720px;">
                <div class="phx-np-surface">
                  <div class="phx-np-chips-row">
                    <div class="phx-appr phx-np-apps">
                      <button type="button" class="phx-app-chip is-on"><span>Spotify</span></button>
                    </div>
                  </div>
                  <div class="phx-np-track">
                    <div class="phx-art is-thumb" id="np-art">
                      <img class="phx-art-img" src="data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='64' height='64'><rect width='64' height='64' fill='%230a5fe0'/></svg>" alt="" />
                      <span class="phx-art-badge" id="np-badge"></span>
                    </div>
                    <div class="phx-np-copy">
                      <div class="phx-np-title-row"><b>Midnight Signal — Extended Mix</b></div>
                      <span class="phx-mut phx-np-sub">Amethyst Ensemble · Playing · PC Speakers</span>
                    </div>
                  </div>
                  <div class="phx-np-prog-wrap">
                    <div class="phx-nslider is-scrubber">
                      <div class="phx-nslider-stage" id="np-scrubber-stage">
                        <div class="phx-nslider-tip" id="np-scrubber-tip" style="left: 10%;">0:42 / 3:18</div>
                        <div class="phx-nslider-track">
                          <div class="phx-nslider-fill" style="transform: scaleX(0.22);"></div>
                          <input type="range" class="phx-nslider-input" min="0" max="198" value="42" />
                        </div>
                      </div>
                    </div>
                    <div class="phx-np-times" id="np-times"><span>0:42</span><span>3:18</span></div>
                  </div>
                  <div class="phx-np-transport" id="np-transport">
                    <button type="button" class="phx-np-tbtn">Prev</button>
                    <button type="button" class="phx-np-play-fab">Pause</button>
                    <button type="button" class="phx-np-tbtn">Next</button>
                  </div>
                </div>
              </section>

              <section id="collage-wrap" style="margin-top: 16px;">
                <div class="phx-photos-collage-hero" id="collage-hero">
                  <div class="phx-collage-mosaic" id="collage-mosaic">
                    <div class="phx-collage-tile is-hero"></div>
                    <div class="phx-collage-tile is-accent"></div>
                    <div class="phx-collage-tile"></div>
                    <div class="phx-collage-tile is-wide"></div>
                    <div class="phx-collage-tile"></div>
                  </div>
                  <div class="phx-collage-copy">
                    <h2>No photos yet</h2>
                    <p class="phx-mut">Connect a paired phone to browse albums.</p>
                  </div>
                </div>
              </section>
            </div>
          </div>
        </body>
      </html>
    `)

    for (const vp of [
      { width: 1440, height: 900 },
      { width: 960, height: 800 },
      { width: 520, height: 800 },
    ]) {
      await page.setViewportSize(vp)
      const geom = await page.evaluate(() => {
        const art = document.getElementById('np-art').getBoundingClientRect()
        const badge = document.getElementById('np-badge').getBoundingClientRect()
        const stage = document.getElementById('np-scrubber-stage').getBoundingClientRect()
        const tip = document.getElementById('np-scrubber-tip').getBoundingClientRect()
        const times = document.getElementById('np-times').getBoundingClientRect()
        const transport = document.getElementById('np-transport').getBoundingClientRect()
        const collage = document.getElementById('collage-hero').getBoundingClientRect()
        const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth
        return { art, badge, stage, tip, times, transport, collage, overflow }
      })

      assert.ok(
        geom.stage.top >= geom.art.bottom + 4,
        `Viewport ${vp.width}px: scrubber stage top (${geom.stage.top}) overlapped art bottom (${geom.art.bottom})`,
      )
      assert.ok(
        geom.stage.top >= geom.badge.bottom + 2,
        `Viewport ${vp.width}px: scrubber stage top (${geom.stage.top}) overlapped art badge bottom (${geom.badge.bottom})`,
      )
      assert.ok(
        geom.tip.top >= geom.art.bottom,
        `Viewport ${vp.width}px: scrubber tooltip top (${geom.tip.top}) overlapped art bottom (${geom.art.bottom})`,
      )
      assert.ok(
        geom.tip.top >= geom.badge.bottom,
        `Viewport ${vp.width}px: scrubber tooltip top (${geom.tip.top}) overlapped art badge bottom (${geom.badge.bottom})`,
      )
      assert.ok(geom.times.top >= geom.stage.bottom - 1, 'Timestamps must sit below scrubber stage')
      assert.ok(geom.transport.top >= geom.times.bottom, 'Transport row must sit below timestamps')
      assert.ok(geom.collage.width > 180 && geom.collage.height > 120, 'Collage hero must have non-zero size')
      assert.equal(geom.overflow, false, `Unexpected horizontal overflow at ${vp.width}px`)
    }

    // Verify sticky Photos sidebar stays pinned inside scrollable .phx-sheet at 1440px
    await page.setViewportSize({ width: 1440, height: 900 })
    const stickyMetrics = await page.evaluate(() => {
      const sheet = document.getElementById('photos-sheet')
      const aside = document.getElementById('albums-aside')
      const sheetRect = sheet.getBoundingClientRect()
      const beforeTop = aside.getBoundingClientRect().top
      const canScroll = sheet.scrollHeight > sheet.clientHeight
      sheet.scrollTop = 360
      const scrolledTop = sheet.scrollTop
      const afterTop = aside.getBoundingClientRect().top
      const pos = getComputedStyle(aside).position
      return { canScroll, scrolledTop, sheetTop: sheetRect.top, beforeTop, afterTop, pos }
    })
    assert.equal(stickyMetrics.canScroll, true, 'Photos sheet must be scrollable for sticky test')
    assert.ok(stickyMetrics.scrolledTop >= 300, 'Photos sheet did not scroll')
    assert.equal(stickyMetrics.pos, 'sticky')
    assert.ok(
      stickyMetrics.afterTop >= stickyMetrics.sheetTop && stickyMetrics.afterTop <= stickyMetrics.sheetTop + 28,
      `Sticky sidebar drifted while scrolling: afterTop=${stickyMetrics.afterTop}, sheetTop=${stickyMetrics.sheetTop}`,
    )

    // Verify responsive reset at <= 900px
    await page.setViewportSize({ width: 780, height: 800 })
    const narrowSidebar = await page.evaluate(() => {
      const aside = document.getElementById('albums-aside')
      const albums = document.getElementById('albums-list')
      return {
        position: getComputedStyle(aside).position,
        flexDirection: getComputedStyle(albums).flexDirection,
      }
    })
    assert.equal(narrowSidebar.position, 'static')
    assert.equal(narrowSidebar.flexDirection, 'row')
  } finally {
    await browser.close()
  }
})

test('PhoneHub Home 3-column bento, inline topbar search, and UX states layout cleanly at desktop and mobile widths', async (t) => {
  const hubSrc = readFileSync(new URL('../src/views/PhoneHub.jsx', import.meta.url), 'utf8')
  assert.ok(hubSrc.includes('phx-skip-link'), 'Skip link missing in PhoneHub.jsx')
  assert.ok(hubSrc.includes('aria-live="polite"'), 'Screen reader announcer missing in PhoneHub.jsx')
  assert.ok(chromeSrc.includes('phx-top-search-wrap'), 'Inline top bar search missing in PhoneHubChrome.jsx')
  assert.ok(homeSrc.includes('phx-bento-home-3col'), '3-column bento grid missing in PhoneHubHomeSection.jsx')
  assert.ok(homeSrc.includes('phx-qt-grid'), '4x2 quick toggles grid missing')
  assert.ok(homeSrc.includes('phx-clip-carousel'), '2-row clipboard carousel missing')
  assert.ok(homeSrc.includes('phx-photo-hero') && homeSrc.includes('phx-photos-strip'), 'Featured photo hero + strip missing')
  assert.ok(homeSrc.includes('phx-call-card') && homeSrc.includes("calls.dial"), 'Calls & quick dial card missing')
  assert.ok(homeSrc.includes('callVolumePercent') && homeSrc.includes('ringtonePercent'), 'Distinct callVolume and ringtone sliders missing')
  assert.ok(homeSrc.includes('phx-np-session-carousel'), 'Multi-stream session switcher missing')
  assert.ok(homeSrc.includes('phx-tab-strip-row') && homeSrc.includes('useHorizontalWheel') && homeSrc.includes('passive: false'), 'Horizontal multi-session scroll missing')
  assert.ok(homeSrc.includes('expandedNotifId') && homeSrc.includes('phx-notif-end-note'), 'In-place notification expansion and bottom note missing')
  assert.ok(homeSrc.includes("photos.thumbnail"), 'Home photo thumbnail loader missing')
  assert.ok(homeSrc.includes('HomeSkeleton'), 'Skeleton loading state missing')
  assert.ok(homeSrc.includes('phx-search-empty'), 'Search empty state missing')

  const executablePath = findChromiumExecutable()
  if (!executablePath) {
    t.skip('No cached Playwright Chromium executable available in ~/.cache/ms-playwright')
    return
  }

  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ executablePath, headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.setContent(`
      <!doctype html>
      <html data-theme="dark">
        <head>
          <style>
            :root {
              --canvas-deep: #0b0b0d;
              --canvas: #131315;
              --surface-2: #1a1a1d;
              --surface-3: #202024;
              --inset: #27272b;
              --text: #f4f4f5;
              --text-dim: #9a9aa0;
              --text-faint: #6e6e74;
              --hairline: #242428;
              --hairline-strong: #313136;
              --accent: #f4f4f5;
              --accent-hover: #ffffff;
              --accent-soft: #212125;
              --accent-wash: #1a1a1d;
              --accent-ink: #f4f4f5;
              --on-accent: #0b0b0d;
              --live: #127a48;
              --stop: #dc2626;
              --stop-soft: rgba(220, 38, 38, 0.14);
            }
            html, body { margin: 0; padding: 0; height: 100%; }
            ${phoneHubCss}
          </style>
        </head>
        <body>
          <div class="phx-app" style="height: 900px;">
            <header class="phx-top">
              <nav class="phx-ttabs"><button type="button" class="phx-ttab is-on">Home</button></nav>
              <span class="phx-top-spacer"></span>
              <div class="phx-top-right">
                <div class="phx-top-search-wrap"><input type="search" class="phx-top-search-input" placeholder="Search" /></div>
              </div>
            </header>
            <div class="phx-body is-wide">
              <main class="phx-sheet is-canvas">
                <div class="phx-home-wrap">
                  <div class="phx-bento-home-3col" id="grid-3col">
                    <aside class="phx-col" id="col-left"><section class="phx-bcard phx-dev-card">Left</section></aside>
                    <section class="phx-col" id="col-center"><div class="phx-bcard">Center</div></section>
                    <aside class="phx-col" id="col-right"><section class="phx-bcard">Right</section></aside>
                  </div>
                </div>
              </main>
            </div>
          </div>
        </body>
      </html>
    `)

    const desktop = await page.evaluate(() => {
      const left = document.getElementById('col-left').getBoundingClientRect()
      const center = document.getElementById('col-center').getBoundingClientRect()
      const right = document.getElementById('col-right').getBoundingClientRect()
      const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth
      return { left, center, right, overflow }
    })
    assert.equal(desktop.overflow, false, 'Unexpected horizontal overflow at 1440px')
    assert.ok(desktop.center.left > desktop.left.right, 'Center column must sit to the right of left column at 1440px')
    assert.ok(desktop.right.left > desktop.center.right, 'Right column must sit to the right of center column at 1440px')

    await page.setViewportSize({ width: 390, height: 844 })
    const mobile = await page.evaluate(() => {
      const left = document.getElementById('col-left').getBoundingClientRect()
      const center = document.getElementById('col-center').getBoundingClientRect()
      const right = document.getElementById('col-right').getBoundingClientRect()
      const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth
      return { left, center, right, overflow }
    })
    assert.equal(mobile.overflow, false, 'Unexpected horizontal overflow at 390px')
    assert.ok(mobile.center.top >= mobile.left.bottom, 'Center column must stack below left column at 390px')
    assert.ok(mobile.right.top >= mobile.center.bottom, 'Right column must stack below center column at 390px')
  } finally {
    await browser.close()
  }
})

test('Notifications, Messages, and Calls implement full-width page headers, 2-col splits, real controls, and responsive geometry', async (t) => {
  assert.ok(notifSrc.includes('phx-page-head') && notifSrc.includes('phx-notif-layout') && notifSrc.includes('phx-options-card') && notifSrc.includes('phx-rules-card'), 'Notifications layout classes missing')
  assert.ok(notifSrc.includes('snoozeNotif') && notifSrc.includes('handleCopyLatestCode'), 'Notifications snooze or code copy helper missing')
  assert.ok(msgsSrc.includes('phx-page-head') && msgsSrc.includes('phx-msg-split') && msgsSrc.includes('phx-msg-date-divider') && msgsSrc.includes('phx-new-sms-modal') && msgsSrc.includes('extractOtpCode'), 'Messages layout, OTP, or New SMS modal missing')
  assert.ok(callsSrc.includes('phx-page-head') && callsSrc.includes('phx-calls-split') && callsSrc.includes('phx-calls-tools-grid') && callsSrc.includes('phx-dialer-grid') && callsSrc.includes('phx-bt-audio-card'), 'Calls split/dialer/BT audio layout missing')
  assert.ok(!callsSrc.includes('SIM 1 · airtel'), 'Fake SIM carrier label must not exist in Calls')

  const executablePath = findChromiumExecutable()
  if (!executablePath) {
    t.skip('No cached Playwright Chromium executable available in ~/.cache/ms-playwright')
    return
  }

  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ executablePath, headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.setContent(`
      <!doctype html>
      <html data-theme="dark">
        <head>
          <style>
            html, body { margin: 0; padding: 0; height: 100%; }
            ${phoneHubCss}
          </style>
        </head>
        <body>
          <div class="phx-app" data-theme="dark" style="height: 900px;">
            <div class="phx-body is-wide is-fill">
              <main class="phx-sheet is-canvas is-fill">
                <div class="phx-view phx-subview is-fill">
                  <header class="phx-page-head">
                    <div class="phx-page-head-title"><h1>Calls</h1></div>
                    <div class="phx-page-head-actions">
                      <button type="button" id="danger-btn" class="phx-p is-danger">End call</button>
                    </div>
                  </header>
                  <div class="phx-calls-split">
                    <section class="phx-calls-list-col" id="calls-left">Left list</section>
                    <aside class="phx-calls-right-col" id="calls-right">
                      <div class="phx-calls-tools-grid">
                        <div class="phx-bcard phx-dialer-card" id="dial-card">Dial</div>
                        <div class="phx-bcard phx-bt-audio-card" id="bt-card">BT</div>
                      </div>
                    </aside>
                  </div>
                </div>
              </main>
            </div>
          </div>
        </body>
      </html>
    `)

    const desktop = await page.evaluate(() => {
      const left = document.getElementById('calls-left').getBoundingClientRect()
      const right = document.getElementById('calls-right').getBoundingClientRect()
      const dial = document.getElementById('dial-card').getBoundingClientRect()
      const bt = document.getElementById('bt-card').getBoundingClientRect()
      const dangerBg = getComputedStyle(document.getElementById('danger-btn')).backgroundColor
      const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth
      return { left, right, dial, bt, dangerBg, overflow }
    })
    assert.equal(desktop.overflow, false, 'Calls view must not overflow at 1440px')
    assert.ok(desktop.right.left > desktop.left.right, 'Calls right column must sit next to left column at 1440px')
    assert.ok(desktop.bt.left > desktop.dial.right, 'BT card must sit beside Dialpad at 1440px')
    assert.equal(desktop.dangerBg, 'rgb(220, 38, 38)', 'End call danger button must use semantic red (#dc2626)')

    await page.setViewportSize({ width: 390, height: 844 })
    const mobile = await page.evaluate(() => {
      const left = document.getElementById('calls-left').getBoundingClientRect()
      const right = document.getElementById('calls-right').getBoundingClientRect()
      const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth
      return { left, right, overflow }
    })
    assert.equal(mobile.overflow, false, 'Calls view must not overflow at 390px')
    assert.ok(mobile.right.top >= mobile.left.bottom, 'Calls right column must stack below left column at 390px')
  } finally {
    await browser.close()
  }
})

test('Photos, Share, and Apps implement full-width page headers, sticky albums sidebar, 8-col app grid, and zero fake data', async (t) => {
  assert.ok(photosSrc.includes('phx-page-head') && photosSrc.includes('phx-photos-split') && photosSrc.includes('phx-featured-photo-card') && photosSrc.includes('StorageSummaryCard'), 'Photos header/featured preview/storage missing')
  assert.ok(!photosSrc.includes('118 GB of 256 GB'), 'Fake storage string must not exist in Photos/Files')
  assert.ok(shareSrc.includes('phx-page-head') && shareSrc.includes('phx-share-split') && shareSrc.includes('phx-retention-grid') && shareSrc.includes('phx-notes-wrap'), 'Share subviews/timeline/notes classes missing')
  assert.ok(appsSrc.includes('phx-page-head') && appsSrc.includes('phx-apps-toolbar') && appsSrc.includes('phx-app-inspector') && appsSrc.includes('phx-apps-grid'), 'Apps header/inspector/grid classes missing')

  const executablePath = findChromiumExecutable()
  if (!executablePath) {
    t.skip('No cached Playwright Chromium executable available in ~/.cache/ms-playwright')
    return
  }

  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ executablePath, headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.setContent(`
      <!doctype html>
      <html data-theme="dark">
        <head>
          <style>
            html, body { margin: 0; padding: 0; height: 100%; }
            ${phoneHubCss}
          </style>
        </head>
        <body>
          <div class="phx-app" data-theme="dark" style="height: 900px;">
            <div class="phx-body is-wide">
              <main class="phx-sheet is-canvas">
                <div class="phx-view phx-subview phx-photos-view">
                  <header class="phx-page-head"><div class="phx-page-head-title"><h1>Photos and files</h1></div></header>
                  <div class="phx-photos-split">
                    <aside class="phx-col phx-photos-sidebar" id="p-sb">Sidebar</aside>
                    <div class="phx-photos-stage" id="p-stage">
                      <div class="phx-photo-grid" id="p-grid">
                        <button type="button" class="phx-photo-cell" id="p-1">1</button>
                        <button type="button" class="phx-photo-cell" id="p-2">2</button>
                        <button type="button" class="phx-photo-cell" id="p-3">3</button>
                        <button type="button" class="phx-photo-cell" id="p-4">4</button>
                      </div>
                    </div>
                  </div>
                </div>
                <div class="phx-view phx-subview phx-apps-shell">
                  <div class="phx-apps-grid" id="a-grid">
                    ${Array.from({ length: 8 }, (_, i) => `<button type="button" class="phx-app-card" id="a-${i}">App ${i}</button>`).join('')}
                  </div>
                </div>
              </main>
            </div>
          </div>
        </body>
      </html>
    `)

    const desktop = await page.evaluate(() => {
      const sb = document.getElementById('p-sb').getBoundingClientRect()
      const stage = document.getElementById('p-stage').getBoundingClientRect()
      const p4 = document.getElementById('p-4').getBoundingClientRect()
      const p1 = document.getElementById('p-1').getBoundingClientRect()
      const a0 = document.getElementById('a-0').getBoundingClientRect()
      const a7 = document.getElementById('a-7').getBoundingClientRect()
      const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth
      return { sb, stage, p1, p4, a0, a7, overflow }
    })
    assert.equal(desktop.overflow, false, 'Photos/Apps must not overflow at 1440px')
    assert.ok(desktop.stage.left > desktop.sb.right, 'Photos stage must sit beside albums sidebar at 1440px')
    assert.equal(Math.round(desktop.p4.top), Math.round(desktop.p1.top), '4 photo tiles must fit on row 1 at 1440px')
    assert.equal(Math.round(desktop.a7.top), Math.round(desktop.a0.top), '8 app tiles must fit on row 1 at 1440px')

    await page.setViewportSize({ width: 390, height: 844 })
    const mobile = await page.evaluate(() => {
      const sb = document.getElementById('p-sb').getBoundingClientRect()
      const stage = document.getElementById('p-stage').getBoundingClientRect()
      const overflow = document.documentElement.scrollWidth > document.documentElement.clientWidth
      return { sb, stage, overflow }
    })
    assert.equal(mobile.overflow, false, 'Photos/Apps must not overflow at 390px')
    assert.ok(mobile.stage.top >= mobile.sb.bottom, 'Photos stage must stack below sidebar at 390px')
  } finally {
    await browser.close()
  }
})
