import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT_WEB = resolve(import.meta.dirname, '..')
const phase4CssPath = resolve(ROOT_WEB, 'src/mobile/phase4/phase4.css')
const phase2CssPath = resolve(ROOT_WEB, 'src/mobile/phase2/phase2.css')
const mobileMotionCssPath = resolve(ROOT_WEB, 'src/mobile/phase5/mobileMotion.css')
const indexCssPath = resolve(ROOT_WEB, 'src/index.css')
const notchSliderPath = resolve(ROOT_WEB, 'src/mobile/components/NotchSlider.jsx')
const mediaCardPath = resolve(ROOT_WEB, 'src/mobile/phase4/MediaConsoleCard.jsx')
const cameraScreenPath = resolve(ROOT_WEB, 'src/mobile/phase4/CameraScreen.jsx')
const mainActivityPath = resolve(
  ROOT_WEB,
  'android/app/src/main/java/app/amethyst/companion/MainActivity.java'
)
const webcamControllerPath = resolve(
  ROOT_WEB,
  'android/app/src/main/java/app/amethyst/companion/NativeWebcamController.java'
)

const CHROMIUM_CANDIDATES = [
  '/home/wayne/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell',
  '/home/wayne/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',
]

function findChromiumExecutable() {
  for (const p of CHROMIUM_CANDIDATES) {
    if (existsSync(p)) return p
  }
  return null
}

test('phase4.css eliminates desktop html.dark/data-theme="dark" leakage and enforces mobile dark-container scoping', () => {
  const css = readFileSync(phase4CssPath, 'utf8')

  assert.equal(
    /:root\[data-theme=["']dark["']\]/.test(css),
    false,
    'phase4.css must not match global :root[data-theme="dark"]'
  )
  assert.equal(
    /(?:^|\n|,|\s)\.dark\s+\./.test(css),
    false,
    'phase4.css must not match global .dark set by desktop store.jsx'
  )

  for (const selector of [
    '.m4-dark-screen .m-nslider',
    '.m4-dark-panel .m-nslider',
    '.m4-sheet-card--dark .m-nslider',
    '.m4-landscape-screen .m-nslider',
    '[data-mobile-theme="dark"] .m-nslider',
    '.m4-dark-screen .m-nslider-vtrack',
    '[data-mobile-theme="dark"] .m-nslider-vtrack',
    '[data-mobile-theme="dark"] .m4-range-card',
    '[data-mobile-theme="dark"] .m4-deck-media-card',
    '[data-mobile-theme="dark"] .m4-full-media',
    '[data-mobile-theme="dark"] .m4-deck-app-chip',
    '[data-mobile-theme="dark"] .m4-deck-tab-pill',
    '[data-mobile-theme="dark"] .m4-handoff-panel',
  ]) {
    assert.ok(css.includes(selector), `phase4.css missing explicit dark-container rule: ${selector}`)
  }

  // Preserved safe-area contract
  assert.ok(css.includes('padding: max(46px, calc(env(safe-area-inset-top, 16px) + 12px))'))
})

test('MainActivity.java keeps DecorView black and WebView hardware-layered/transparent when webcamOverlayActive is true', () => {
  const java = readFileSync(mainActivityPath, 'utf8')
  assert.ok(java.includes('Color.BLACK'), 'MainActivity must set DecorView background to Color.BLACK during webcam overlay')
  assert.ok(java.includes('View.LAYER_TYPE_HARDWARE'), 'MainActivity must enable LAYER_TYPE_HARDWARE for transparent webcam WebView')
  assert.ok(java.includes('View.LAYER_TYPE_NONE'), 'MainActivity must restore LAYER_TYPE_NONE when webcam overlay stops')
  assert.ok(java.includes('setupEdgeToEdgeAndSystemBars'), 'setWebcamOverlayActive should reconcile via setupEdgeToEdgeAndSystemBars')
  assert.ok(java.includes('!isSplashVisible && !webcamOverlayActive'), 'System bar appearance must stay light-icons-on-dark during webcam overlay')
  assert.ok(java.includes('#F2F2F7'), 'MainActivity must restore #F2F2F7 when webcamOverlayActive is false')
})

test('NativeWebcamController.java configures black backing, SurfaceView z-order, post-layout sizing, and amethyst:webcamState events', () => {
  const java = readFileSync(webcamControllerPath, 'utf8')
  assert.ok(java.includes('setZOrderMediaOverlay(false)'), 'SurfaceView must setZOrderMediaOverlay(false) behind WebView')
  assert.ok(java.includes('backingView'), 'NativeWebcamController must attach black backingView behind SurfaceView')
  assert.ok(java.includes('Color.BLACK'), 'backingView must use Color.BLACK')
  assert.ok(java.includes('parent.post(this::layoutPreviewSurface)'), 'layoutPreviewSurface must post after parent layout')
  assert.ok(java.includes('triggerWindowJSEvent("amethyst:webcamState"'), 'NativeWebcamController must trigger amethyst:webcamState window events')
  for (const state of ['"starting"', '"started"', '"stopped"', '"error"']) {
    assert.ok(java.includes(`emitWebcamState(${state}`), `NativeWebcamController missing emitWebcamState(${state})`)
  }
  assert.ok(java.includes('onConfigureFailed'), 'CameraCaptureSession.onConfigureFailed must be handled')
})

test('CameraScreen.jsx listens to amethyst:webcamState and renders non-blocking loading/error pill + retry action', () => {
  const src = readFileSync(cameraScreenPath, 'utf8')
  assert.ok(src.includes("addEventListener('amethyst:webcamState'"), 'CameraScreen must listen for amethyst:webcamState')
  assert.ok(src.includes('m4-camera-native-status'), 'CameraScreen must render native webcam status overlay')
  assert.ok(src.includes('Retry camera'), 'CameraScreen must provide Retry camera action on native camera error')
  assert.ok(src.includes('m4-dark-screen--native'), 'CameraScreen must apply m4-dark-screen--native when native camera active')
})

test('NotchSlider.jsx and MediaConsoleCard.jsx preserve contracts and honor reduced motion', () => {
  const sliderSrc = readFileSync(notchSliderPath, 'utf8')
  const mediaSrc = readFileSync(mediaCardPath, 'utf8')

  assert.ok(sliderSrc.includes('m-nslider-rail'), 'NotchSlider must wrap visual rail separately so 44px touch input is not clipped')
  assert.ok(sliderSrc.includes('m-nslider-input'), 'NotchSlider must preserve accessible range input')

  // Preserved mobile-phase4-control.test.mjs contracts
  assert.ok(mediaSrc.includes('const tabThumbUrl = sess.siteIconUrl || activeAppIconUrl || sess.artworkUrl'))
  assert.ok(mediaSrc.includes('Play on this phone'))
  assert.ok(mediaSrc.includes('Play audio on phone'))
  assert.ok(mediaSrc.includes('m4-phone-player-shell'))
  assert.ok(mediaSrc.includes('fetchPlayableMediaStream'))
  assert.ok(mediaSrc.includes('useReducedMotion'), 'MediaConsoleCard must honor reduced motion')
})

test('Headless browser CSS cascade: sliders stay light despite html.dark[data-theme="dark"], switch dark inside dark containers, and webcam overlay stays transparent over #root & mobileMotion.css', async (t) => {
  const executablePath = findChromiumExecutable()
  if (!executablePath) {
    t.skip('Playwright Chromium binary not found')
    return
  }

  const { chromium } = await import('playwright-core')
  const indexCss = readFileSync(indexCssPath, 'utf8')
  const phase2Css = readFileSync(phase2CssPath, 'utf8')
  const phase4Css = readFileSync(phase4CssPath, 'utf8')
  const mobileMotionCss = readFileSync(mobileMotionCssPath, 'utf8')

  const browser = await chromium.launch({ headless: true, executablePath })
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const page = await context.newPage()

    // 1. Light mode mobile companion inside desktop-stamped <html class="dark dark-mode" data-theme="dark">
    await page.setContent(`<!doctype html>
      <html class="dark dark-mode" data-theme="dark" data-theme-mode="dark">
        <head>
          <style>${indexCss}</style>
          <style>${phase2Css}</style>
          <style>${phase4Css}</style>
          <style>${mobileMotionCss}</style>
        </head>
        <body>
          <div id="root">
            <div class="m2-shell">
              <div class="m4-deck-media-card" id="light-media-card">
                <div class="m4-deck-app-chip" id="light-app-chip"><span>Spotify</span><span class="m4-deck-chip-count">2</span></div>
                <div class="m4-deck-tab-pill" id="light-tab-pill"><button class="m4-deck-tab-select">Track</button><button class="m4-deck-tab-toggle"></button></div>
                <button class="m4-deck-media-icon-btn" id="light-expand-btn">E</button>
                <div class="m-nslider is-scrubber" id="light-scrubber">
                  <div class="m-nslider-track" id="light-scrubber-track">
                    <div class="m-nslider-rail"><div class="m-nslider-fill"></div></div>
                    <input type="range" class="m-nslider-input" id="light-slider-input" />
                  </div>
                </div>
                <div class="m-nslider is-inline is-compact" id="light-vol">
                  <div class="m-nslider-track" id="light-vol-track">
                    <div class="m-nslider-rail"><div class="m-nslider-fill"></div></div>
                    <input type="range" class="m-nslider-input" />
                  </div>
                </div>
              </div>

              <div class="m4-range-card" id="light-range-card">
                <div class="m4-range-head" id="light-range-head"><span>Touchpad speed</span></div>
              </div>
              <div class="m-nslider-vtrack" id="light-vtrack"></div>
              <img class="m4-app-pick-icon" id="light-app-icon" alt="" />

              <div class="m4-full-media" id="light-full-media">
                <button class="m4-full-media-back" id="light-full-back">B</button>
                <div class="m4-handoff-panel" id="light-handoff"></div>
              </div>

              <div class="m4-dark-panel" id="dark-panel-scope">
                <div class="m-nslider is-compact" id="dark-panel-slider">
                  <div class="m-nslider-track" id="dark-panel-track"></div>
                </div>
                <button class="m4-circle-btn" id="dark-circle-btn">X</button>
                <button class="m4-res-chip" id="dark-res-chip">1080p</button>
                <button class="m4-zoom-btn" id="dark-zoom-btn">1x</button>
              </div>

              <div data-mobile-theme="dark" id="explicit-dark-scope">
                <div class="m4-deck-media-card" id="dark-media-card">
                  <div class="m-nslider is-compact" id="dark-theme-slider">
                    <div class="m-nslider-track" id="dark-theme-track"></div>
                  </div>
                </div>
                <div class="m4-range-card" id="dark-range-card">
                  <div class="m4-range-head" id="dark-range-head">Speed</div>
                </div>
                <div class="m-nslider-vtrack" id="dark-vtrack"></div>
                <div class="m4-full-media" id="dark-full-media">
                  <div class="m4-handoff-panel" id="dark-handoff"></div>
                </div>
              </div>
            </div>
          </div>
        </body>
      </html>`)

    const themeReport = await page.evaluate(() => {
      const cs = (id) => getComputedStyle(document.getElementById(id))
      const rect = (id) => document.getElementById(id).getBoundingClientRect()
      return {
        lightVolTrackBg: cs('light-vol-track').backgroundColor,
        lightMediaCardBg: cs('light-media-card').backgroundColor,
        lightRangeCardBg: cs('light-range-card').backgroundColor,
        lightRangeHeadColor: cs('light-range-head').color,
        lightVTrackBg: cs('light-vtrack').backgroundColor,
        lightAppIconBg: cs('light-app-icon').backgroundColor,
        lightFullMediaBg: cs('light-full-media').backgroundColor,
        lightHandoffBg: cs('light-handoff').backgroundColor,
        darkPanelTrackBg: cs('dark-panel-track').backgroundColor,
        darkThemeTrackBg: cs('dark-theme-track').backgroundColor,
        darkMediaCardBg: cs('dark-media-card').backgroundColor,
        darkRangeCardBg: cs('dark-range-card').backgroundColor,
        darkRangeHeadColor: cs('dark-range-head').color,
        darkVTrackBg: cs('dark-vtrack').backgroundColor,
        darkFullMediaBg: cs('dark-full-media').backgroundColor,
        darkHandoffBg: cs('dark-handoff').backgroundColor,
        sliderInputHeight: rect('light-slider-input').height,
        circleBtnW: rect('dark-circle-btn').width,
        circleBtnH: rect('dark-circle-btn').height,
        resChipH: rect('dark-res-chip').height,
        zoomBtnW: rect('dark-zoom-btn').width,
        zoomBtnH: rect('dark-zoom-btn').height,
        expandBtnW: rect('light-expand-btn').width,
        expandBtnH: rect('light-expand-btn').height,
        fullBackW: rect('light-full-back').width,
        fullBackH: rect('light-full-back').height,
        appChipH: rect('light-app-chip').height,
      }
    })

    // Light surfaces stay light even with html.dark[data-theme="dark"]
    assert.equal(themeReport.lightVolTrackBg, 'rgb(255, 255, 255)')
    assert.equal(themeReport.lightMediaCardBg, 'rgb(255, 255, 255)')
    assert.equal(themeReport.lightRangeCardBg, 'rgb(255, 255, 255)')
    assert.equal(themeReport.lightRangeHeadColor, 'rgb(25, 27, 35)')
    assert.equal(themeReport.lightVTrackBg, 'rgb(255, 255, 255)')
    assert.equal(themeReport.lightAppIconBg, 'rgb(244, 246, 250)')
    assert.equal(themeReport.lightFullMediaBg, 'rgb(244, 246, 251)')
    assert.equal(themeReport.lightHandoffBg, 'rgb(255, 255, 255)')

    // Explicit dark containers switch to dark tokens
    assert.equal(themeReport.darkPanelTrackBg, 'rgb(40, 42, 50)')
    assert.equal(themeReport.darkThemeTrackBg, 'rgb(40, 42, 50)')
    assert.equal(themeReport.darkMediaCardBg, 'rgb(27, 29, 36)')
    assert.equal(themeReport.darkRangeCardBg, 'rgb(27, 29, 36)')
    assert.equal(themeReport.darkRangeHeadColor, 'rgb(225, 226, 237)')
    assert.equal(themeReport.darkVTrackBg, 'rgb(40, 42, 50)')
    assert.equal(themeReport.darkFullMediaBg, 'rgb(16, 18, 24)')
    assert.equal(themeReport.darkHandoffBg, 'rgb(27, 29, 36)')

    // Fitts's Law >= 44px touch targets
    assert.ok(themeReport.sliderInputHeight >= 44, `Expected >=44px slider input, got ${themeReport.sliderInputHeight}`)
    assert.ok(themeReport.circleBtnW >= 44 && themeReport.circleBtnH >= 44)
    assert.ok(themeReport.resChipH >= 44)
    assert.ok(themeReport.zoomBtnW >= 44 && themeReport.zoomBtnH >= 44)
    assert.ok(themeReport.expandBtnW >= 44 && themeReport.expandBtnH >= 44)
    assert.ok(themeReport.fullBackW >= 44 && themeReport.fullBackH >= 44)
    assert.ok(themeReport.appChipH >= 44)

    // 2. Native webcam screen must make html, body, #root, .m2-shell, .m-push-sheet, .m4-camera-fullscreen transparent
    await page.setContent(`<!doctype html>
      <html>
        <head>
          <style>${indexCss}</style>
          <style>${phase2Css}</style>
          <style>${phase4Css}</style>
          <style>${mobileMotionCss}</style>
        </head>
        <body>
          <div id="root">
            <div class="phone-flow" id="phone-flow" style="background: #F3F5F9;">
              <div class="m2-shell" id="shell">
                <div class="m-tab-stage" id="tab-stage"></div>
                <div class="m-push-sheet" id="push-sheet">
                  <div class="m4-dark-screen m4-camera-screen m4-dark-screen--native" id="native-screen">
                    <div class="m4-camera-fullscreen" id="cam-full">
                      <div class="m4-camera-viewport m4-camera-viewport--full m4-camera-viewport--native" id="cam-vp"></div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </body>
      </html>`)

    const webcamBgReport = await page.evaluate(() => ({
      htmlBg: getComputedStyle(document.documentElement).backgroundColor,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      rootBg: getComputedStyle(document.getElementById('root')).backgroundColor,
      phoneFlowBg: getComputedStyle(document.getElementById('phone-flow')).backgroundColor,
      shellBg: getComputedStyle(document.getElementById('shell')).backgroundColor,
      pushSheetBg: getComputedStyle(document.getElementById('push-sheet')).backgroundColor,
      pushSheetBeforeDisplay: getComputedStyle(document.getElementById('push-sheet'), '::before').display,
      tabStageOpacity: getComputedStyle(document.getElementById('tab-stage')).opacity,
      nativeScreenBg: getComputedStyle(document.getElementById('native-screen')).backgroundColor,
      camFullBg: getComputedStyle(document.getElementById('cam-full')).backgroundColor,
      camVpBg: getComputedStyle(document.getElementById('cam-vp')).backgroundColor,
    }))

    assert.equal(webcamBgReport.htmlBg, 'rgba(0, 0, 0, 0)')
    assert.equal(webcamBgReport.bodyBg, 'rgba(0, 0, 0, 0)')
    assert.equal(webcamBgReport.rootBg, 'rgba(0, 0, 0, 0)')
    assert.equal(webcamBgReport.phoneFlowBg, 'rgba(0, 0, 0, 0)')
    assert.equal(webcamBgReport.shellBg, 'rgba(0, 0, 0, 0)')
    assert.equal(webcamBgReport.pushSheetBg, 'rgba(0, 0, 0, 0)')
    assert.equal(webcamBgReport.pushSheetBeforeDisplay, 'none')
    assert.equal(webcamBgReport.tabStageOpacity, '0')
    assert.equal(webcamBgReport.nativeScreenBg, 'rgba(0, 0, 0, 0)')
    assert.equal(webcamBgReport.camFullBg, 'rgba(0, 0, 0, 0)')
    assert.equal(webcamBgReport.camVpBg, 'rgba(0, 0, 0, 0)')
  } finally {
    await browser.close()
  }
})
