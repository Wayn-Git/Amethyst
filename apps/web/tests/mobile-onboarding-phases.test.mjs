import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

import { fileURLToPath } from 'node:url'

const SRC_DIR = fileURLToPath(new URL('../src', import.meta.url))
const BASE_DIR = path.join(SRC_DIR, 'mobile')
const ONB_DIR = path.join(BASE_DIR, 'onboarding')

test('Mobile onboarding design system and components exist', () => {
  const expectedFiles = [
    'onboarding.css',
    'OnbWelcome.jsx',
    'OnbHub.jsx',
    'OnbScan.jsx',
    'OnbCamera.jsx',
    'OnbScanError.jsx',
    'OnbEnterCode.jsx',
    'OnbImported.jsx',
    'OnbDrive.jsx',
    'OnbDriveConsent.jsx',
    'OnbMicrosoft.jsx',
    'OnbMsConsent.jsx',
    'OnbGemini.jsx',
    'OnbModels.jsx',
    'OnbAddModel.jsx',
    'OnbModelResult.jsx',
    'OnbHelp.jsx',
    'OnbAllSet.jsx',
  ]

  for (const file of expectedFiles) {
    const fullPath = path.join(ONB_DIR, file)
    assert.ok(fs.existsSync(fullPath), `Missing file: ${file}`)
  }
})

test('onboarding.css defines required glassmorphic styles and animations', () => {
  const css = fs.readFileSync(path.join(ONB_DIR, 'onboarding.css'), 'utf8')
  assert.match(css, /\.onb-glass\b/)
  assert.match(css, /\.onb-glass-dark\b/)
  assert.match(css, /\.onb-bg\b/)
  assert.match(css, /\.scanline\b/)
  assert.match(css, /@keyframes onb-scan/)
  assert.match(css, /@keyframes onb-rise/)
})

test('QrScanner implements accelerated detection, ROI crop, torch toggle, and haptics', () => {
  const qrScanner = fs.readFileSync(path.join(SRC_DIR, 'components/QrScanner.jsx'), 'utf8')
  assert.match(qrScanner, /BarcodeDetector/)
  assert.match(qrScanner, /attemptBoth/)
  assert.match(qrScanner, /0\.65/) // 65% ROI crop
  assert.match(qrScanner, /torch/)
  assert.match(qrScanner, /vibrate/)
  assert.match(qrScanner, /Point at the code on your PC/)
})

test('MobileOnboarding controller orchestrates flows and wires live credentials', () => {
  const controller = fs.readFileSync(path.join(BASE_DIR, 'views/MobileOnboarding.jsx'), 'utf8')
  assert.match(controller, /decodeAndValidateQr/)
  assert.match(controller, /pairDevice/)
  assert.match(controller, /getSecureKey/)
  assert.match(controller, /setSecureKey/)
  assert.match(controller, /handleFinish/)
  assert.match(controller, /onComplete/)
  assert.match(controller, /onPaired/)
  assert.match(controller, /OnbWelcome/)
  assert.match(controller, /OnbScan/)
  assert.match(controller, /OnbHub/)
  assert.match(controller, /OnbEnterCode/)
  assert.match(controller, /OnbImported/)
  assert.match(controller, /OnbAllSet/)
})

test('App.jsx wires MobileOnboarding to handlePaired', () => {
  const app = fs.readFileSync(path.join(SRC_DIR, 'App.jsx'), 'utf8')
  assert.match(app, /<MobileOnboarding[\s\S]*?onComplete=\{handlePaired\}[\s\S]*?onPaired=\{handlePaired\}/)
})

test('OnbEnterCode claims pairing code and polls status via live API', () => {
  const enterCode = fs.readFileSync(path.join(ONB_DIR, 'OnbEnterCode.jsx'), 'utf8')
  assert.match(enterCode, /api\.claimPairingCode/)
  assert.match(enterCode, /api\.getPairingCodeStatus/)
  assert.match(enterCode, /saveBundle/)
  assert.match(enterCode, /saveIdentity/)
})

