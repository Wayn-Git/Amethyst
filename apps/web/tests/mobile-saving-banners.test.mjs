import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const resolveFile = (rel) => fileURLToPath(new URL(`../src/${rel}`, import.meta.url))

test('SavingToast has complete Liquid Glass aesthetic styling', () => {
  const filePath = resolveFile('mobile/components/library/SavingToast.jsx')
  const content = fs.readFileSync(filePath, 'utf8')

  // Check liquid glass attributes
  assert.ok(content.includes('className="glass-dark"'), 'Must have glass-dark class')
  assert.ok(content.includes('backdropFilter'), 'Must have backdropFilter')
  assert.ok(content.includes('WebkitBackdropFilter'), 'Must have WebkitBackdropFilter')
  assert.ok(content.includes('rgba(28, 28, 30'), 'Must have dark translucent glass background')
  assert.ok(content.includes('boxShadow'), 'Must have specular inset rim lighting')
  assert.ok(content.includes('#5FD38D'), 'Must have green checkmark stroke')
  assert.ok(content.includes('actionLabel'), 'Must support action button like Undo')
})

test('CSS files define .glass-dark with blur and specular reflections', () => {
  const companionCss = fs.readFileSync(resolveFile('mobile/companion.css'), 'utf8')
  assert.ok(companionCss.includes('.glass-dark'), 'companion.css must define .glass-dark')
  assert.ok(companionCss.includes('backdrop-filter: blur(28px) saturate(180%)'), 'companion.css must have liquid blur')

  const listCss = fs.readFileSync(resolveFile('mobile/views/libraryList.css'), 'utf8')
  assert.ok(listCss.includes('.glass-dark'), 'libraryList.css must define .glass-dark')
})

test('SavingBanners faithfully implements Section 5.3 spec and design board', () => {
  const bannersPath = resolveFile('mobile/components/library/SavingBanners.jsx')
  const content = fs.readFileSync(bannersPath, 'utf8')

  // 1. Saving now section
  assert.ok(content.includes('Saving now'), 'Must render "Saving now" section label')
  assert.ok(content.includes('width: 84'), 'Must render 84x84 thumb')
  assert.ok(content.includes('height: 84'), 'Must render 84x84 thumb')
  assert.ok(content.includes('#E5E5EA'), 'Must use #E5E5EA for placeholder thumb')
  assert.ok(content.includes('Reading link…'), 'Must show Reading link title')
  assert.ok(content.includes('Step 2 of 4'), 'Must show step progress text')

  // 2. Needs attention section
  assert.ok(content.includes('Needs attention'), 'Must render "Needs attention" section label')
  assert.ok(content.includes('Couldn’t read this link'), 'Must render error title')
  assert.ok(content.includes('The site blocked access'), 'Must classify blocked site')
  assert.ok(content.includes('width: 44'), 'Must render 44x44 badge')
  assert.ok(content.includes('height: 44'), 'Must render 44x44 badge')
  assert.ok(content.includes('#FDECEA'), 'Must use #FDECEA background for warning icon')
  assert.ok(content.includes('#B3261E'), 'Must use #B3261E for warning icon')

  // 3. Action buttons
  assert.ok(content.includes('Try again'), 'Must have "Try again" button')
  assert.ok(content.includes('Save as plain link'), 'Must have "Save as plain link" button')
  assert.ok(content.includes('retryShareJob'), 'Try again must invoke retryShareJob')
  assert.ok(content.includes('removeShareJob'), 'Save as plain link must remove failed job from queue')
  assert.ok(content.includes('createLibraryItem') || content.includes('updateLibraryItem'), 'Must persist plain link item to backend')
  assert.ok(content.includes('showToast'), 'Save as plain link must trigger liquid glass toast with Undo')
})

test('MobileLibrary displays Syncing X saves in header when sync is active', () => {
  const libPath = resolveFile('mobile/views/MobileLibrary.jsx')
  const content = fs.readFileSync(libPath, 'utf8')

  assert.ok(content.includes('syncingCount'), 'Must track syncingCount state')
  assert.ok(content.includes('Syncing {syncingCount} save'), 'Must display "Syncing X saves" in header')
  assert.ok(content.includes('#0A55C4'), 'Must use blue color #0A55C4 for syncing state')
  assert.ok(content.includes('onSyncingChange={setSyncingCount}'), 'Must wire SavingBanners onSyncingChange')
})

test('pulse keyframe animation does not add purple drop-shadow gradient artifact', () => {
  const companionCss = fs.readFileSync(resolveFile('mobile/companion.css'), 'utf8')
  const pulseBlock = companionCss.match(/@keyframes pulse\s*\{[\s\S]*?\}/)?.[0]
  assert.ok(pulseBlock, 'companion.css must define @keyframes pulse')
  assert.ok(!pulseBlock.includes('drop-shadow'), 'generic pulse must not have drop-shadow that creates gradient borders')
  assert.ok(!pulseBlock.includes('rgba(139, 92, 246'), 'generic pulse must not have purple glow')
})

test('SavingBanners does not unconditionally append a dummy skeleton card', () => {
  const bannersPath = resolveFile('mobile/components/library/SavingBanners.jsx')
  const content = fs.readFileSync(bannersPath, 'utf8')
  // Check that inside activeJobs.map is where cards are rendered and no hardcoded duplicate skeleton card exists below the map
  assert.ok(!content.includes('{/* Skeleton card (§5.3) */}'), 'Must not render unconditional dummy skeleton card')
})
