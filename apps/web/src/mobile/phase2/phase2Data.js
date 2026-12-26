import { safeStorage } from '../../lib/storage.js'
import { loadOnboardingState } from '../onboarding/onboardingState.js'

export const PHASE2_STORAGE_KEY = 'amethyst.phase2.state.v1'

export const DEFAULT_PC = {
  id: 'pc-cavelinux',
  name: 'cavelinux',
  kindLabel: 'Desktop PC',
  connected: false,
  latencyMs: null,
  battery: 73,
  sharingScreen: false,
  wifi: false,
  bluetooth: false,
  wifiAvailable: true,
  bluetoothAvailable: true,
  speakerOn: false,
  micOn: false,
  volume: 50,
  muted: false,
  micMuted: false,
  defaultSink: null,
  sinks: [],
  defaultSource: null,
  sources: [],
  sourceOutputs: [],
  playPhoneSoundOnPc: false,
  media: {
    title: 'Nothing playing',
    artist: 'PC audio',
    album: '',
    playing: false,
    playerId: null,
    appName: null,
    artworkUrl: null,
    duration: null,
    position: 0,
    positionTs: 0,
    canSeek: false,
    controls: {},
    players: [],
  },
}

export const INITIAL_TRANSFERS = [
  { id: 'tr-1', name: 'IMG_20261211_155506.jpg', meta: 'Sent to cavelinux', time: 'Now', kind: 'image' },
  { id: 'tr-2', name: 'IMG_20261211_011649.jpg', meta: 'Sent to cavelinux', time: '1h', kind: 'image' },
  { id: 'tr-3', name: 'IMG_20261211_010031.jpg', meta: 'Sent to cavelinux', time: '2h', kind: 'image' },
]

export const INITIAL_COLLECTIONS = [
  { id: 'col-favorites', name: 'Favorites', count: 1, color: '#FF6A3D', icon: 'heart' },
  { id: 'col-unopened', name: 'Not opened yet', count: 36, color: '#0A5FE0', icon: 'inbox' },
  { id: 'col-wishlist', name: 'Wishlist and watch', count: 379, color: '#4F46E5', icon: 'bookmark' },
  { id: 'col-design', name: 'X and Design', count: 3, color: '#111318', icon: 'sparkles' },
]

export const INITIAL_LIBRARY_ITEMS = [
  {
    id: 'item-hades-ii',
    type: 'game',
    badge: 'GAME, WISHLIST',
    title: 'Hades II',
    subtitle: 'Windows, Supergiant Games, Rs 1,300',
    source: 'store.steampowered.com',
    author: 'Supergiant Games',
    dateLabel: 'Wishlist',
    dayGroup: 'JUMP BACK IN',
    jumpBackIn: true,
    bannerTone: 'blue',
    snippet: 'Battle beyond the Underworld using dark sorcery to take on the Titan of Time.',
    body: [
      'Battle beyond the Underworld using dark sorcery to take on the Titan of Time in this bewitching sequel from Supergiant Games.',
      'Saved to Wishlist and watch on Dec 10 so you can pick it up during the winter sale or stream it from cavelinux.',
    ],
    tags: ['game', 'wishlist'],
    collections: ['col-wishlist'],
    saved: true,
    url: 'https://store.steampowered.com/app/1145350/Hades_II/',
  },
  {
    id: 'item-dir-blue',
    type: 'video',
    badge: 'VIDEO',
    title: 'Continue watching',
    subtitle: 'Dir. Blue, saved video',
    source: 'youtube.com',
    author: 'Dir. Blue',
    dateLabel: 'In progress',
    dayGroup: 'JUMP BACK IN',
    jumpBackIn: true,
    bannerTone: 'slate',
    duration: '14:22',
    progressSeconds: 412,
    snippet: 'Interface craft breakdown, motion timing, and clean surface layering.',
    body: [
      'Chapters saved at 06:52 covering sky gradients, resting surface contrast, and clean sheet transitions without heavy glass stacks.',
    ],
    tags: ['video', 'design'],
    collections: ['col-design', 'col-unopened'],
    saved: true,
    url: 'https://youtube.com/watch?v=dir-blue',
  },
  {
    id: 'item-steam-key',
    type: 'video',
    badge: 'VIDEO',
    title: 'How to Claim the Free Steam Mystery Key',
    subtitle: 'Video, vap.core, Dec 10',
    source: 'instagram.com',
    author: 'vap.core',
    dateLabel: 'Dec 10',
    dayGroup: 'THU, DEC 10',
    duration: '00:54',
    snippet: 'This guide details the exact pre-drop steps before regional stock locks.',
    body: [
      'This guide details the exact pre-drop steps needed to link your distributor account and verify regional eligibility before drops open.',
      'Remember to store redemption keys inside your Wishlist collection instead of leaving screenshots in Downloads.',
    ],
    tags: ['instagram', 'reel'],
    collections: ['col-unopened'],
    saved: true,
    thumbGradient: 'linear-gradient(135deg, #0D2F6E, #236AD8)',
    url: 'https://instagram.com/reel/steam-mystery-key',
  },
  {
    id: 'item-azelaic',
    type: 'video',
    badge: 'VIDEO',
    title: 'How to Use Azelaic Acid and Tretinoin Properly',
    subtitle: 'Video, elumiex, Dec 10',
    source: 'instagram.com',
    author: 'elumiex',
    dateLabel: 'Dec 10',
    dayGroup: 'THU, DEC 10',
    duration: '01:12',
    snippet: 'Combining active ingredients like azelaic acid and tretinoin on alternate nights.',
    body: [
      'Combining active ingredients like azelaic acid in the morning and tretinoin on alternate evenings reduces irritation while keeping barrier hydration steady.',
    ],
    tags: ['instagram', 'reel'],
    collections: ['col-favorites'],
    saved: true,
    thumbGradient: 'linear-gradient(135deg, #1E3A5F, #3B82F6)',
    url: 'https://instagram.com/reel/azelaic-tretinoin',
  },
  {
    id: 'item-minecraft',
    type: 'video',
    badge: 'VIDEO',
    title: 'Build Ideas For Your Minecraft World',
    subtitle: 'Video, instagram.com, Dec 9',
    source: 'instagram.com',
    author: 'Nanocraft',
    dateLabel: 'Dec 9',
    dayGroup: 'WED, DEC 9',
    duration: '02:08',
    snippet: 'by Nanocraft, 1,766 words',
    body: [
      'Modular lantern bridges, terraced greenhouse roofs, and subterranean storage vaults using deepslate and oxidized copper accents.',
    ],
    tags: ['instagram', 'reel'],
    collections: ['col-wishlist'],
    saved: true,
    thumbGradient: 'linear-gradient(135deg, #134E4A, #2563EB)',
    url: 'https://instagram.com/reel/minecraft-builds',
  },
  {
    id: 'item-weather-glass',
    type: 'video',
    badge: 'VIDEO',
    title: 'Weather Glass',
    subtitle: 'Video, instagram.com, Dec 9',
    source: 'instagram.com',
    author: 'MarcTGamer',
    dateLabel: 'Dec 9',
    dayGroup: 'WED, DEC 9',
    duration: '00:46',
    snippet: 'MarcTGamer',
    body: [
      'Refractive gradient shaders for forecast cards and clean condensed tabular temperature readouts.',
    ],
    tags: ['instagram', 'reel'],
    collections: ['col-design'],
    saved: true,
    thumbGradient: 'linear-gradient(135deg, #1E293B, #0A5FE0)',
    url: 'https://instagram.com/reel/weather-glass',
  },
  {
    id: 'item-trip-note',
    type: 'note',
    badge: 'NOTE',
    title: 'Evening Trip Notes',
    subtitle: 'Note, saved locally, Dec 9',
    source: 'Notes',
    author: 'You',
    dateLabel: 'Dec 9',
    dayGroup: 'WED, DEC 9',
    snippet: 'Pack charger, museum tickets, and offline map before 6 PM',
    body: [
      'Checklist for Friday evening:',
      '1. USB-C cable and spare battery pack.',
      '2. Download metro map for offline viewing.',
      '3. Confirm table reservation at 7:30 PM.',
    ],
    tags: ['notes', 'trip'],
    collections: ['col-favorites'],
    saved: true,
    thumbGradient: 'linear-gradient(135deg, #0A5FE0, #60A5FA)',
    url: '',
  },
]

export const INITIAL_TASKS = [
  { id: 'task-1', title: 'Review pull requests', note: '2 of 3 passing', dueLabel: 'Today', bucket: 'today', priority: 'high', list: 'Microsoft To Do', done: false, kind: 'code' },
  { id: 'task-2', title: 'Prepare team sync', note: 'Slides and notes', dueLabel: '4:00 PM', bucket: 'today', priority: 'medium', list: 'Microsoft To Do', done: false, kind: 'slides' },
  { id: 'task-3', title: 'Send invoice', note: 'Finance', dueLabel: 'Today', bucket: 'today', priority: 'high', list: 'Microsoft To Do', done: false, kind: 'receipt' },
  { id: 'task-4', title: 'Book flights', note: 'Travel', dueLabel: 'Fri', bucket: 'today', priority: 'medium', list: 'Local', done: false, kind: 'plane' },
  { id: 'task-5', title: 'Review the Library', note: '36 unopened', dueLabel: 'Sat', bucket: 'today', priority: 'low', list: 'Local', done: false, kind: 'library' },
  { id: 'task-6', title: 'Reply to Asha', note: 'Messages', dueLabel: 'Today', bucket: 'today', priority: 'high', list: 'Microsoft To Do', done: false, kind: 'message' },
  { id: 'task-7', title: 'Back up photos', note: 'Files', dueLabel: 'Sun', bucket: 'today', priority: 'low', list: 'Local', done: false, kind: 'photo' },
  { id: 'task-8', title: 'Renew passport', note: 'Personal', dueLabel: 'Next week', bucket: 'today', priority: 'medium', list: 'Local', done: false, kind: 'doc' },
]

export const ASK_SUGGESTIONS = [
  { id: 'sug-evening', title: 'Plan my evening', subtitle: 'Uses tasks and calendar', icon: 'calendar' },
  { id: 'sug-note', title: 'Find a saved note', subtitle: 'Searches the Library', icon: 'note' },
  { id: 'sug-clipboard', title: 'Summarize my clipboard', subtitle: 'Latest copied text', icon: 'clip' },
  { id: 'sug-due', title: 'What’s due today?', subtitle: 'Reads Microsoft To Do', icon: 'check' },
]

export const INITIAL_CHATS = [
  {
    id: 'chat-trip',
    title: 'Trip ideas',
    meta: 'Yesterday, 6 messages',
    model: 'Gemini 2.5 Flash',
    messages: [
      { id: 'm1', role: 'user', text: 'Summarize my saved notes for Friday evening.' },
      {
        id: 'm2',
        role: 'assistant',
        text: 'You have 1 saved note ("Evening Trip Notes") covering your USB-C cable, offline metro map, and 7:30 PM reservation.',
        citations: [{ type: 'library', id: 'item-trip-note', label: 'Evening Trip Notes' }],
      },
    ],
  },
  {
    id: 'chat-library',
    title: 'Library clean-up',
    meta: 'Mon, 3 messages',
    model: 'Gemini 2.5 Flash',
    messages: [
      { id: 'm3', role: 'user', text: 'Which collections still need sorting?' },
      {
        id: 'm4',
        role: 'assistant',
        text: '"Not opened yet" has 36 items waiting, mostly recent video reels from Dec 9 and Dec 10.',
        citations: [{ type: 'library', id: 'item-dir-blue', label: 'Continue watching' }],
      },
    ],
  },
]

export const ASK_MODELS = [
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', subtitle: 'Fast default on phone', provider: 'Google', requiresGemini: true },
  { id: 'gemini-3.5-flash', name: 'Gemini 3.5 Flash', subtitle: 'Deep reasoning and research', provider: 'Google', requiresGemini: true },
  { id: 'claude-sonnet', name: 'Claude Sonnet', subtitle: 'Writing and code review', provider: 'Anthropic', requiresGemini: false },
  { id: 'gpt-4o', name: 'GPT-4o', subtitle: 'Multimodal assistant', provider: 'OpenAI', requiresGemini: false },
  { id: 'local-ollama', name: 'Local on cavelinux', subtitle: 'Private when PC is online', provider: 'Local', requiresGemini: false },
]

export const DAY_STRIP = [
  { day: 'Wed', date: 9, padTop: 0, active: false },
  { day: 'Thu', date: 10, padTop: 16, active: false },
  { day: 'Fri', date: 11, padTop: 26, active: true },
  { day: 'Sat', date: 12, padTop: 16, active: false },
  { day: 'Sun', date: 13, padTop: 0, active: false },
]

export const SYSTEM_COMMANDS = [
  { id: 'cmd-control', title: 'Control PC screen', subtitle: 'Touchpad, keyboard, and full screen', route: 'remote' },
  { id: 'cmd-air-mouse', title: 'Air mouse', subtitle: 'Gyro and touch pointer control', route: 'air-mouse' },
  { id: 'cmd-present', title: 'Present slides', subtitle: 'Slide control, notes, and laser', route: 'present' },
  { id: 'cmd-pc-screen', title: 'Full screen PC view', subtitle: 'Landscape stream of desktop', route: 'pc-screen' },
  { id: 'cmd-deck', title: 'Macro Deck', subtitle: 'Shortcuts, apps, stream, and system', route: 'deck' },
  { id: 'cmd-gamepad', title: 'Gamepad', subtitle: 'Virtual landscape controller', route: 'gamepad' },
  { id: 'cmd-camera', title: 'Phone webcam', subtitle: 'Use camera as PC webcam', route: 'camera' },
  { id: 'cmd-scanner', title: 'Scan document to PC', subtitle: 'Capture pages and send PDF', route: 'scanner' },
  { id: 'cmd-mirror', title: 'Mirror phone screen', subtitle: 'View phone on PC and capture', route: 'mirror' },
  { id: 'cmd-apps', title: 'App windows on PC', subtitle: 'Open phone apps in windows', route: 'apps' },
  { id: 'cmd-desk', title: 'Desk clock', subtitle: 'Ambient clock and quick actions', route: 'desk' },
  { id: 'cmd-banking', title: 'Banking pause', subtitle: 'Pause sync in sensitive apps', route: 'banking' },
  { id: 'cmd-files', title: 'Send files to PC', subtitle: 'Transfer queue and shared folders', route: 'files' },
  { id: 'cmd-files-pc', title: 'Browse PC files', subtitle: 'Folders and downloads on cavelinux', route: 'files-pc' },
  { id: 'cmd-nearby', title: 'Nearby devices', subtitle: 'LocalSend without pairing', route: 'nearby' },
  { id: 'cmd-clipboard', title: 'Clipboard history', subtitle: 'Last 50 clips, encrypted on this phone', route: 'clipboard' },
  { id: 'cmd-photos', title: 'Photos', subtitle: 'Send photos and videos to PC', route: 'photos' },
  { id: 'cmd-alerts', title: 'Notifications', subtitle: 'Mirrored alerts and OTP codes', route: 'alerts' },
  { id: 'cmd-messages', title: 'Messages', subtitle: 'Threads, SMS, and replies', route: 'messages' },
  { id: 'cmd-calls', title: 'Calls', subtitle: 'Active call audio route and recents', route: 'calls' },
  { id: 'cmd-contacts', title: 'Contacts', subtitle: 'Search synced contacts', route: 'contacts' },
  { id: 'cmd-dial', title: 'Dial pad', subtitle: 'Call any number', route: 'dial' },
  { id: 'cmd-recorder', title: 'Voice recorder', subtitle: 'Record voice notes and markers', route: 'recorder' },
  { id: 'cmd-timeline', title: 'Timeline', subtitle: 'Searchable phone and PC activity', route: 'timeline' },
  { id: 'cmd-guide', title: 'Features guide', subtitle: 'Capabilities and live permissions', route: 'guide' },
  { id: 'cmd-disconnected', title: 'Desktop PC recovery', subtitle: 'Wake PC and reconnect', route: 'disconnected' },
  { id: 'cmd-settings', title: 'Settings', subtitle: 'App, PC, and general preferences', route: 'settings' },
  { id: 'cmd-doctor', title: 'Connection doctor', subtitle: 'Diagnose local Wi-Fi, TLS, USB, relay', route: 'doctor' },
  { id: 'cmd-notifications', title: 'Toasts and notifications', subtitle: 'Notification channels and live previews', route: 'settings-notifications' },
  { id: 'cmd-shortcuts', title: 'Widgets and quick tiles', subtitle: 'Quick Settings tiles, widgets, share sheet', route: 'settings-shortcuts' },
  { id: 'cmd-account', title: 'Account and keys', subtitle: 'Gemini, Composio, OpenAI, Claude keys', route: 'settings-account' },
  { id: 'cmd-lib-settings', title: 'Library settings', subtitle: 'Sync, collections, default view, cache', route: 'settings-library' },
  { id: 'cmd-tasks-settings', title: 'Tasks settings', subtitle: 'Microsoft To Do connection and list', route: 'settings-tasks' },
  { id: 'cmd-pc-settings', title: 'Paired PC', subtitle: 'Capabilities, wake, rename, unpair', route: 'settings-pc' },
  { id: 'cmd-appearance', title: 'Appearance', subtitle: 'Theme, text size, reduced motion', route: 'settings-appearance' },
  { id: 'cmd-help', title: 'Help and states', subtitle: 'Waiting, empty, offline, errors', route: 'help-hub' },
  { id: 'cmd-states', title: 'Waiting and empty states', subtitle: 'Reference article of app states', route: 'help-states' },
  { id: 'cmd-add-task', title: 'New task', subtitle: 'Create a task in Tasks', action: 'add_task' },
  { id: 'cmd-new-col', title: 'New collection', subtitle: 'Organize saved Library items', action: 'new_collection' },
]

export function getInitialPhase2State() {
  const onboarding = loadOnboardingState()
  const noPcFromOnboarding = onboarding.path === 'phone'
  return {
    pc: {
      ...DEFAULT_PC,
      name: onboarding.pcName && onboarding.pcName !== 'Desktop PC' ? onboarding.pcName : 'cavelinux',
      connected: false,
    },
    savedCountTotal: 384,
    syncedLabel: 'Synced 11h ago',
    transfers: INITIAL_TRANSFERS,
    collections: INITIAL_COLLECTIONS,
    libraryItems: INITIAL_LIBRARY_ITEMS,
    tasks: INITIAL_TASKS,
    chats: INITIAL_CHATS,
    selectedModelId: 'gemini-3.5-flash-lite',
    recentSearches: ['Hades II', 'invoice', 'clipboard'],
    collapsedGroups: {
      screen: false,
      transfer: true,
      sound: true,
      system: true,
    },
  }
}

export function loadPhase2State() {
  const seed = getInitialPhase2State()
  try {
    const raw = safeStorage.getItem(PHASE2_STORAGE_KEY)
    if (!raw) return seed
    const parsed = JSON.parse(raw)
    return {
      ...seed,
      pc: {
        ...seed.pc,
        ...(parsed?.pc || {}),
        media: { ...seed.pc.media, ...(parsed?.pc?.media || {}) },
      },
      savedCountTotal: typeof parsed?.savedCountTotal === 'number' ? parsed.savedCountTotal : seed.savedCountTotal,
      syncedLabel: typeof parsed?.syncedLabel === 'string' ? parsed.syncedLabel : seed.syncedLabel,
      transfers: Array.isArray(parsed?.transfers) ? parsed.transfers : seed.transfers,
      collections: Array.isArray(parsed?.collections) ? parsed.collections : seed.collections,
      libraryItems: Array.isArray(parsed?.libraryItems) ? parsed.libraryItems : seed.libraryItems,
      tasks: Array.isArray(parsed?.tasks) ? parsed.tasks : seed.tasks,
      chats: Array.isArray(parsed?.chats) ? parsed.chats : seed.chats,
      selectedModelId: typeof parsed?.selectedModelId === 'string' ? parsed.selectedModelId : seed.selectedModelId,
      recentSearches: Array.isArray(parsed?.recentSearches) ? parsed.recentSearches : seed.recentSearches,
      collapsedGroups: {
        ...seed.collapsedGroups,
        ...(parsed?.collapsedGroups || {}),
      },
    }
  } catch {
    return seed
  }
}

export function savePhase2State(state) {
  try {
    safeStorage.setItem(PHASE2_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore storage quota errors
  }
}

export const PHASE2_LIVE_STORAGE_KEY = 'amethyst.mobile.phase2.live.v2'

export function getEmptyPhase2State() {
  const onboarding = loadOnboardingState()
  return {
    pc: {
      id: '',
      name: onboarding.pcName && onboarding.pcName !== 'Desktop PC' ? onboarding.pcName : '',
      kindLabel: 'Desktop PC',
      connected: false,
      latencyMs: null,
      battery: null,
      sharingScreen: false,
      wifi: false,
      bluetooth: false,
      speakerOn: false,
      micOn: false,
      volume: 0,
      playPhoneSoundOnPc: false,
      media: {
        title: 'Nothing playing',
        artist: 'No active media',
        playing: false,
      },
    },
    savedCountTotal: 0,
    syncedLabel: 'Not synced',
    transfers: [],
    collections: [],
    libraryItems: [],
    tasks: [],
    chats: [],
    selectedModelId: 'gemini-3.5-flash-lite',
    recentSearches: [],
    collapsedGroups: {
      screen: false,
      transfer: true,
      sound: true,
      system: true,
    },
  }
}

export function loadLivePhase2State() {
  const empty = getEmptyPhase2State()
  try {
    const raw = safeStorage.getItem(PHASE2_LIVE_STORAGE_KEY)
    if (!raw) return empty
    const parsed = JSON.parse(raw)
    return {
      ...empty,
      pc: {
        ...empty.pc,
        ...(parsed?.pc || {}),
        media: { ...empty.pc.media, ...(parsed?.pc?.media || {}) },
      },
      savedCountTotal: typeof parsed?.savedCountTotal === 'number' ? parsed.savedCountTotal : 0,
      syncedLabel: typeof parsed?.syncedLabel === 'string' ? parsed.syncedLabel : empty.syncedLabel,
      transfers: Array.isArray(parsed?.transfers) ? parsed.transfers : [],
      collections: Array.isArray(parsed?.collections) ? parsed.collections : [],
      libraryItems: Array.isArray(parsed?.libraryItems) ? parsed.libraryItems : [],
      tasks: Array.isArray(parsed?.tasks) ? parsed.tasks : [],
      chats: Array.isArray(parsed?.chats) ? parsed.chats : [],
      selectedModelId: typeof parsed?.selectedModelId === 'string' ? parsed.selectedModelId : empty.selectedModelId,
      recentSearches: Array.isArray(parsed?.recentSearches) ? parsed.recentSearches : [],
      collapsedGroups: {
        ...empty.collapsedGroups,
        ...(parsed?.collapsedGroups || {}),
      },
    }
  } catch {
    return empty
  }
}

export function saveLivePhase2State(state) {
  try {
    safeStorage.setItem(PHASE2_LIVE_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore storage quota errors
  }
}

export function getPermissionsSummary() {
  const onboarding = loadOnboardingState()
  const perms = Array.isArray(onboarding.permissions) ? onboarding.permissions : []
  const remaining = perms.filter((p) => p.state !== 'allowed').length
  return {
    remaining,
    permissions: perms,
    todoConnected: Boolean(onboarding.todoConnected),
    geminiConfigured: Boolean(onboarding.geminiConfigured),
  }
}

export function getTaskMetrics(tasks) {
  const list = Array.isArray(tasks) ? tasks : []
  const done = list.filter((t) => t.done).length
  const total = Math.max(list.length, 1)
  return { done, total }
}

export function buildSimulatedAnswer(prompt, state) {
  const q = String(prompt || '').trim().toLowerCase()
  const openTasks = (state.tasks || []).filter((t) => !t.done)
  if (q.includes('due') || q.includes('today') || q.includes('task')) {
    const top = openTasks.slice(0, 3).map((t) => `${t.title} (${t.dueLabel})`).join(', ')
    return {
      text: openTasks.length
        ? `You have ${openTasks.length} tasks remaining today. Priority items: ${top}.`
        : 'All tasks for today are completed.',
      citations: openTasks.slice(0, 2).map((t) => ({ type: 'task', id: t.id, label: t.title })),
    }
  }
  if (q.includes('evening') || q.includes('plan')) {
    return {
      text: 'Wrap up "Prepare team sync" before 4:00 PM, send the finance invoice, and check your saved "Evening Trip Notes" before heading out.',
      citations: [
        { type: 'task', id: 'task-2', label: 'Prepare team sync' },
        { type: 'library', id: 'item-trip-note', label: 'Evening Trip Notes' },
      ],
    }
  }
  if (q.includes('note') || q.includes('saved') || q.includes('library')) {
    const hits = (state.libraryItems || []).slice(0, 2)
    return {
      text: `Found ${state.libraryItems.length} recent saves including "${hits[0]?.title}" and "${hits[1]?.title}" ready in your Library.`,
      citations: hits.map((item) => ({ type: 'library', id: item.id, label: item.title })),
    }
  }
  if (q.includes('clipboard') || q.includes('copied')) {
    return {
      text: `Latest clipboard snippet synced with ${state.pc?.name || 'cavelinux'}: build verification URL and Friday evening checklist.`,
      citations: [{ type: 'library', id: 'item-trip-note', label: 'Evening Trip Notes' }],
    }
  }
  return {
    text: `Checked your Library (${state.savedCountTotal} saved) and ${openTasks.length} open tasks. Ask about a saved item, collection, or today’s schedule to jump straight to it.`,
    citations: state.libraryItems.slice(0, 1).map((item) => ({ type: 'library', id: item.id, label: item.title })),
  }
}

export function searchPhase2Content(query, state, permsSummary) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return { library: [], tasks: [], messages: [], settings: [], commands: [] }

  const library = (state.libraryItems || []).filter((item) =>
    `${item.title} ${item.subtitle} ${item.snippet} ${(item.tags || []).join(' ')}`.toLowerCase().includes(q)
  )
  const tasks = (state.tasks || []).filter((t) =>
    `${t.title} ${t.note} ${t.dueLabel}`.toLowerCase().includes(q)
  )
  const messages = (state.chats || []).filter((c) =>
    `${c.title} ${c.meta} ${(c.messages || []).map((m) => m.text).join(' ')}`.toLowerCase().includes(q)
  )
  const settings = (permsSummary?.permissions || []).filter((p) =>
    `${p.label} ${p.reason}`.toLowerCase().includes(q)
  )
  const commands = SYSTEM_COMMANDS.filter((cmd) =>
    `${cmd.title} ${cmd.subtitle}`.toLowerCase().includes(q)
  )

  return { library, tasks, messages, settings, commands }
}

