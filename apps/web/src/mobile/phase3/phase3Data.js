import { safeStorage } from '../../lib/storage.js'
import { getSecureKey, setSecureKey } from '../secureStorage.js'

export const PHASE3_STORAGE_KEY = 'amethyst.phase3.state.v1'
export const CLIPS_SECURE_KEY = 'phase3_encrypted_clips_v1'
export const CLIPBOARD_UNPINNED_CAP = 50
export const TIMELINE_RETENTION_DAYS = 30

export const EMERGENCY_NUMBERS = new Set(['911', '112', '999', '100', '101', '102', '108', '000'])

export function isEmergencyNumber(raw) {
  const digits = String(raw || '').replace(/\D/g, '')
  return EMERGENCY_NUMBERS.has(digits)
}

export function normalizePhoneNumber(raw) {
  const text = String(raw || '').trim()
  const hasPlus = text.startsWith('+')
  const digits = text.replace(/\D/g, '')
  return hasPlus ? `+${digits}` : digits
}

export function formatPhoneDisplay(raw) {
  const cleaned = String(raw || '').replace(/[^\d+*#]/g, '')
  if (!cleaned) return ''
  if (cleaned.startsWith('+91') && cleaned.length > 3) {
    const rest = cleaned.slice(3)
    if (rest.length <= 5) return `+91 ${rest}`
    return `+91 ${rest.slice(0, 5)} ${rest.slice(5, 10)}`
  }
  if (cleaned.startsWith('+1') && cleaned.length > 2) {
    const rest = cleaned.slice(2)
    if (rest.length <= 3) return `+1 ${rest}`
    if (rest.length <= 6) return `+1 (${rest.slice(0, 3)}) ${rest.slice(3)}`
    return `+1 (${rest.slice(0, 3)}) ${rest.slice(3, 6)}-${rest.slice(6, 10)}`
  }
  return cleaned
}

export function isValidDialNumber(raw) {
  const digits = String(raw || '').replace(/\D/g, '')
  return isEmergencyNumber(digits) || (digits.length >= 3 && digits.length <= 15)
}

export function formatTimer(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export const INITIAL_SHARED_FOLDERS = [
  { id: 'sf-shared', name: 'Synced folder', path: '/Amethyst Synced', phonePath: 'Downloads/Amethyst', visibleOnPc: true },
]

export const INITIAL_PINNED_FOLDERS = [
  { id: 'shared', name: 'Synced folder', path: '/Amethyst Synced', overlayType: 'shared' },
]

export function togglePinnedFolder(pinnedFolders, folder) {
  const list = Array.isArray(pinnedFolders) ? pinnedFolders : []
  const cleanPath = String(folder?.path || '').trim() || '/'
  const isShared = folder?.id === 'shared' || folder?.overlayType === 'shared' || cleanPath === '/Downloads/Amethyst Transfers'
  const matchIdx = list.findIndex((item) =>
    isShared ? item.id === 'shared' || item.overlayType === 'shared' : item.path === cleanPath
  )
  if (matchIdx >= 0) {
    return list.filter((_, idx) => idx !== matchIdx)
  }
  const nextEntry = {
    id: isShared ? 'shared' : `pin-${cleanPath.replace(/[^a-zA-Z0-9]+/g, '-') || 'home'}`,
    name: isShared ? 'Shared folder' : (folder?.name || cleanPath.split('/').filter(Boolean).pop() || 'Home'),
    path: cleanPath,
    overlayType: isShared ? 'shared' : 'files-pc',
  }
  return isShared ? [nextEntry, ...list] : [...list, nextEntry]
}

export const PC_QUICK_LOCATIONS = [
  { id: 'home', name: 'Home', path: '/' },
  { id: 'downloads', name: 'Downloads', path: '/Downloads' },
  { id: 'documents', name: 'Documents', path: '/Documents' },
  { id: 'desktop', name: 'Desktop', path: '/Desktop' },
  { id: 'pictures', name: 'Pictures', path: '/Pictures' },
  { id: 'videos', name: 'Videos', path: '/Videos' },
  { id: 'music', name: 'Music', path: '/Music' },
  { id: 'shared', name: 'Synced folder', path: '/Amethyst Synced' },
]

export const PC_DIRECTORY_TREE = {
  '/': [
    { id: 'pc-dl', path: '/Downloads', name: 'Downloads', type: 'folder', meta: 'Folder', bytes: 0, modifiedAt: 1765450000000, selectable: false },
    { id: 'pc-doc', path: '/Documents', name: 'Documents', type: 'folder', meta: 'Folder', bytes: 0, modifiedAt: 1765460000000, selectable: false },
    { id: 'pc-desk', path: '/Desktop', name: 'Desktop', type: 'folder', meta: 'Folder', bytes: 0, modifiedAt: 1765455000000, selectable: false },
    { id: 'pc-pic', path: '/Pictures', name: 'Pictures', type: 'folder', meta: 'Folder', bytes: 0, modifiedAt: 1765452000000, selectable: false },
    { id: 'pc-vid', path: '/Videos', name: 'Videos', type: 'folder', meta: 'Folder', bytes: 0, modifiedAt: 1765448000000, selectable: false },
    { id: 'pc-mus', path: '/Music', name: 'Music', type: 'folder', meta: 'Folder', bytes: 0, modifiedAt: 1765446000000, selectable: false },
    { id: 'pc-proj', path: '/Projects', name: 'Projects', type: 'folder', meta: 'Folder', bytes: 0, modifiedAt: 1765440000000, selectable: false },
    { id: 'pc-readme', path: '/readme.md', name: 'readme.md', type: 'file', kind: 'doc', ext: 'md', meta: '4 KB, today', bytes: 4096, modifiedAt: 1765462000000, selectable: true },
  ],
  '/Documents': [
    { id: 'pc-brief', path: '/Documents/project-brief.pdf', name: 'project-brief.pdf', type: 'file', kind: 'doc', ext: 'pdf', meta: '2.4 MB, today', bytes: 2400 * 1024, modifiedAt: 1765465000000, selectable: true },
    { id: 'pc-notes', path: '/Documents/notes.txt', name: 'notes.txt', type: 'file', kind: 'doc', ext: 'txt', meta: '8 KB, yesterday', bytes: 8192, modifiedAt: 1765380000000, selectable: true },
    { id: 'pc-shot', path: '/Documents/screenshot.png', name: 'screenshot.png', type: 'file', kind: 'image', ext: 'png', meta: '1.1 MB, yesterday', bytes: 1100 * 1024, modifiedAt: 1765375000000, selectable: true },
  ],
  '/Desktop': [
    { id: 'pc-dk-1', path: '/Desktop/script.py', name: 'script.py', type: 'file', kind: 'code', ext: 'py', meta: '2 KB, today', bytes: 2048, modifiedAt: 1765463000000, selectable: true },
  ],
  '/Pictures': [
    { id: 'pc-pic-1', path: '/Pictures/cover.png', name: 'cover.png', type: 'file', kind: 'image', ext: 'png', meta: '1.8 MB, yesterday', bytes: 1800 * 1024, modifiedAt: 1765395000000, selectable: true },
  ],
  '/Videos': [],
  '/Music': [],
  '/Documents/Archive': [],
  '/Downloads': [
    { id: 'pc-dl-1', path: '/Downloads/amethyst-setup.exe', name: 'amethyst-setup.exe', type: 'file', kind: 'app', ext: 'exe', meta: '42.1 MB, today', bytes: 42100000, modifiedAt: 1765461000000, selectable: true },
    { id: 'pc-dl-2', path: '/Downloads/invoice-dec.pdf', name: 'invoice-dec.pdf', type: 'file', kind: 'doc', ext: 'pdf', meta: '640 KB, yesterday', bytes: 640 * 1024, modifiedAt: 1765390000000, selectable: true },
    { id: 'pc-dl-3', path: '/Downloads/cover-draft.png', name: 'cover-draft.png', type: 'file', kind: 'image', ext: 'png', meta: '3.2 MB, Mon', bytes: 3200 * 1024, modifiedAt: 1765290000000, selectable: true },
  ],
  '/Projects': [
    { id: 'pc-pr-1', path: '/Projects/roadmap-q1.md', name: 'roadmap-q1.md', type: 'file', kind: 'doc', ext: 'md', meta: '18 KB, today', bytes: 18432, modifiedAt: 1765458000000, selectable: true },
    { id: 'pc-pr-2', path: '/Projects/wireframe.fig', name: 'wireframe.fig', type: 'file', kind: 'file', ext: 'fig', meta: '14.6 MB, yesterday', bytes: 14600000, modifiedAt: 1765385000000, selectable: true },
    { id: 'pc-pr-3', path: '/Projects/demo-clip.mp4', name: 'demo-clip.mp4', type: 'file', kind: 'video', ext: 'mp4', meta: '22.4 MB, Tue', bytes: 22400000, modifiedAt: 1765300000000, selectable: true },
  ],
}

export const INITIAL_NEARBY_DEVICES = [
  { id: 'nb-living', name: 'Living room PC', kind: 'pc', transport: 'Same Wi-Fi', addressHash: 'local-192-168-1-14', encrypted: true, lastSeen: 'Just now', state: 'ready' },
  { id: 'nb-asha', name: 'Asha’s phone', kind: 'phone', transport: 'Same Wi-Fi', addressHash: 'local-192-168-1-27', encrypted: true, lastSeen: 'Just now', state: 'ready' },
  { id: 'nb-work', name: 'Work laptop', kind: 'pc', transport: 'Same Wi-Fi', addressHash: 'local-192-168-1-42', encrypted: true, lastSeen: '1 min ago', state: 'ready' },
]

export const INITIAL_CLIPS = [
  {
    id: 'clip-img-1',
    type: 'image',
    fileName: 'cavelinux-desktop-chart.png',
    preview: 'Desktop chart capture',
    fullValue: 'Desktop chart capture (1280x720)',
    sourceDevice: 'cavelinux',
    direction: 'pc-to-phone',
    timeLabel: 'From cavelinux, yesterday',
    height: 120,
    pinned: false,
    sensitive: false,
    tint: 'linear-gradient(135deg, #D9E7FB 0%, #EDF4FF 100%)',
    createdAt: 1765450000000,
  },
  {
    id: 'clip-img-2',
    type: 'image',
    fileName: 'cavelinux-terminal-log.png',
    preview: 'Terminal diff snippet',
    fullValue: 'Terminal diff snippet (960x540)',
    sourceDevice: 'cavelinux',
    direction: 'pc-to-phone',
    timeLabel: 'From cavelinux, yesterday',
    height: 90,
    pinned: false,
    sensitive: false,
    tint: 'linear-gradient(135deg, #DCE8FA 0%, #F1F6FE 100%)',
    createdAt: 1765445000000,
  },
  {
    id: 'clip-txt-1',
    type: 'text',
    preview: 'Team sync moved to 4:00 PM',
    fullValue: 'Team sync moved to 4:00 PM',
    sourceDevice: 'phone',
    direction: 'phone-to-pc',
    timeLabel: 'Text, from phone, 1 h',
    pinned: false,
    sensitive: false,
    createdAt: 1765461000000,
  },
  {
    id: 'clip-lnk-1',
    type: 'link',
    preview: 'https://amethyst.local/docs/release-notes',
    displayLabel: 'https link',
    fullValue: 'https://amethyst.local/docs/release-notes',
    sourceDevice: 'cavelinux',
    direction: 'pc-to-phone',
    timeLabel: 'Link, from PC, 12 min',
    pinned: false,
    sensitive: false,
    createdAt: 1765464000000,
  },
]

const PHOTO_HUES = [
  212, 219, 226, 233, 240, 217, 224, 231,
  238, 215, 222, 229, 236, 213, 220, 227,
  234, 241, 218, 225, 232, 239, 216, 223,
]

export const INITIAL_PHOTOS = PHOTO_HUES.map((hue, idx) => {
  const num = idx + 1
  const isVideo = idx === 3 || idx === 11 || idx === 19
  const isScreenshot = idx % 5 === 2 && !isVideo
  const category = isVideo ? 'videos' : isScreenshot ? 'screenshots' : 'camera'
  return {
    id: `photo-${num}`,
    fileName: isVideo
      ? `VID_20261211_14${String(num).padStart(2, '0')}.mp4`
      : isScreenshot
        ? `Screenshot_20261211_${String(num).padStart(2, '0')}.png`
        : `IMG_20261211_15${String(num).padStart(2, '0')}.jpg`,
    category,
    type: isVideo ? 'video' : 'image',
    durationLabel: isVideo ? (idx === 3 ? '0:18' : idx === 11 ? '0:42' : '1:06') : '',
    dateLabel: idx < 8 ? 'Today' : idx < 16 ? 'Yesterday' : 'Wed, Dec 9',
    bytes: isVideo ? 14200000 : 2800000 + idx * 120000,
    mime: isVideo ? 'video/mp4' : 'image/jpeg',
    bg: `linear-gradient(145deg, hsl(${hue}, 38%, 74%), hsl(${hue + 8}, 42%, 84%))`,
    hasLocationMetadata: !isScreenshot,
  }
})

export const INITIAL_NOTIFICATIONS = [
  {
    id: 'notif-asha',
    app: 'Chat app',
    packageName: 'com.phone.chat',
    title: 'Asha, chat app',
    body: 'Are we still on for 4?',
    timeLabel: 'Now',
    group: 'now',
    category: 'chats',
    icon: 'msg',
    actionLabel: 'Reply',
    actionType: 'chat',
    conversationId: 'conv-asha',
    read: false,
    sensitive: false,
  },
  {
    id: 'notif-bank',
    app: 'Bank',
    packageName: 'com.bank.mobile',
    title: 'Bank, code 4821',
    body: 'Ready to paste on PC',
    otpCode: '4821',
    timeLabel: 'Now',
    group: 'now',
    category: 'codes',
    icon: 'shield',
    actionLabel: 'Copy',
    actionType: 'copy-code',
    read: false,
    sensitive: true,
  },
  {
    id: 'notif-delivery',
    app: 'Delivery',
    packageName: 'com.courier.track',
    title: 'Delivery',
    body: 'Arriving in 8 minutes',
    detail: 'Courier is two blocks away from Main Gate.',
    timeLabel: 'Now',
    group: 'now',
    category: 'system',
    icon: 'bell',
    actionLabel: 'Track',
    actionType: 'detail',
    read: false,
    sensitive: false,
  },
  {
    id: 'notif-pc-bat',
    app: 'Desktop PC',
    packageName: 'com.amethyst.pc',
    title: 'Desktop PC',
    body: 'Battery limit reached',
    detail: 'Charge paused at 80% on cavelinux to protect battery health.',
    timeLabel: '4m',
    group: 'now',
    category: 'system',
    icon: 'bat',
    actionLabel: 'Clear',
    actionType: 'clear',
    read: true,
    sensitive: false,
  },
  {
    id: 'notif-cmd',
    app: 'Desktop PC',
    packageName: 'com.amethyst.pc',
    title: 'Command finished',
    body: 'Build passed on PC',
    detail: 'vite build completed in 3.2 s on cavelinux with 0 errors.',
    timeLabel: '11m',
    group: 'now',
    category: 'system',
    icon: 'check',
    actionLabel: 'View',
    actionType: 'detail',
    read: true,
    sensitive: false,
  },
  {
    id: 'notif-gallery',
    app: 'Gallery',
    packageName: 'com.phone.gallery',
    title: 'Gallery',
    body: '3 photos backed up',
    timeLabel: '1h',
    group: 'earlier',
    category: 'system',
    icon: 'img',
    actionLabel: 'Open',
    actionType: 'photos',
    read: true,
    sensitive: false,
  },
  {
    id: 'notif-ravi',
    app: 'WhatsApp',
    packageName: 'com.whatsapp',
    title: 'Missed call, Ravi',
    body: 'WhatsApp, 2:14 PM',
    timeLabel: '2:14 PM',
    group: 'earlier',
    category: 'chats',
    icon: 'whatsapp',
    brand: 'whatsapp',
    actionLabel: 'Call',
    actionType: 'calls',
    read: true,
    sensitive: false,
  },
]

export const INITIAL_CONTACTS = [
  { id: 'c-asha', name: 'Asha', label: 'Mobile', number: '+91 98765 43210', conversationId: 'conv-asha' },
  { id: 'c-dad', name: 'Dad', label: 'Mobile', number: '+91 98111 20450', conversationId: 'conv-dad' },
  { id: 'c-meera', name: 'Meera', label: 'Work', number: '+91 98200 77812', conversationId: 'conv-meera' },
  { id: 'c-ravi', name: 'Ravi', label: 'Mobile', number: '+91 98450 61904', conversationId: 'conv-ravi' },
  { id: 'c-courier', name: 'Courier', label: 'Mobile', number: '+91 99001 33418', conversationId: 'conv-courier' },
]

export const INITIAL_CONVERSATIONS = [
  {
    id: 'conv-asha',
    contactId: 'c-asha',
    contact: 'Asha',
    number: '+91 98765 43210',
    channel: 'RCS',
    unreadCount: 1,
    lastMessage: 'See you at four',
    timeLabel: '2m',
    icon: 'msg',
    pinned: false,
    muted: false,
    messages: [
      { id: 'cm-1', direction: 'in', body: 'Here is the brief', attachments: [], state: 'read', timeLabel: '3:41 PM', dateGroup: 'Today' },
      { id: 'cm-2', direction: 'in', body: 'project-brief.pdf', attachments: [{ id: 'att-1', name: 'project-brief.pdf', kind: 'file', sizeLabel: '2.4 MB' }], state: 'read', timeLabel: '3:41 PM', dateGroup: 'Today' },
      { id: 'cm-3', direction: 'out', body: 'Got it, sending photos now', attachments: [], state: 'delivered', timeLabel: '3:43 PM', dateGroup: 'Today' },
      { id: 'cm-4', direction: 'in', body: 'Are we still on for 4?', attachments: [], state: 'read', timeLabel: '3:48 PM', dateGroup: 'Today' },
    ],
    queuedAttachmentsCount: 3,
    draft: 'Yes, see you',
  },
  {
    id: 'conv-ravi',
    contactId: 'c-ravi',
    contact: 'Ravi',
    number: '+91 98450 61904',
    channel: 'SMS',
    unreadCount: 1,
    lastMessage: 'Photo attached',
    timeLabel: '18m',
    icon: 'img',
    pinned: false,
    muted: false,
    messages: [
      { id: 'cm-r1', direction: 'in', body: 'Photo attached', attachments: [{ id: 'att-r1', name: 'desk-setup.jpg', kind: 'image', sizeLabel: '1.8 MB' }], state: 'read', timeLabel: '3:30 PM', dateGroup: 'Today' },
    ],
    queuedAttachmentsCount: 0,
    draft: '',
  },
  {
    id: 'conv-meera',
    contactId: 'c-meera',
    contact: 'Meera',
    number: '+91 98200 77812',
    channel: 'RCS',
    unreadCount: 0,
    lastMessage: 'Can you send the brief?',
    timeLabel: '1h',
    icon: 'msg',
    pinned: false,
    muted: false,
    messages: [
      { id: 'cm-m1', direction: 'in', body: 'Can you send the brief?', attachments: [], state: 'read', timeLabel: '2:50 PM', dateGroup: 'Today' },
    ],
    queuedAttachmentsCount: 0,
    draft: '',
  },
  {
    id: 'conv-bank',
    contactId: null,
    contact: 'Bank',
    number: 'AX-BANK',
    channel: 'SMS',
    unreadCount: 0,
    lastMessage: 'Statement is ready',
    timeLabel: '3h',
    icon: 'shield',
    pinned: false,
    muted: false,
    sensitive: true,
    messages: [
      { id: 'cm-b1', direction: 'in', body: 'Statement is ready', attachments: [], state: 'read', timeLabel: '12:40 PM', dateGroup: 'Today' },
    ],
    queuedAttachmentsCount: 0,
    draft: '',
  },
  {
    id: 'conv-dad',
    contactId: 'c-dad',
    contact: 'Dad',
    number: '+91 98111 20450',
    channel: 'SMS',
    unreadCount: 0,
    lastMessage: 'Call me when free',
    timeLabel: 'Tue',
    icon: 'msg',
    pinned: false,
    muted: false,
    messages: [
      { id: 'cm-d1', direction: 'in', body: 'Call me when free', attachments: [], state: 'read', timeLabel: 'Tue, 6:15 PM', dateGroup: 'Tue' },
    ],
    queuedAttachmentsCount: 0,
    draft: '',
  },
  {
    id: 'conv-courier',
    contactId: 'c-courier',
    contact: 'Courier',
    number: '+91 99001 33418',
    channel: 'SMS',
    unreadCount: 0,
    lastMessage: 'Parcel at the gate',
    timeLabel: 'Mon',
    icon: 'msg',
    pinned: false,
    muted: false,
    messages: [
      { id: 'cm-c1', direction: 'in', body: 'Parcel at the gate', attachments: [], state: 'read', timeLabel: 'Mon, 11:20 AM', dateGroup: 'Mon' },
    ],
    queuedAttachmentsCount: 0,
    draft: '',
  },
]

export const INITIAL_CALL_RECENTS = [
  { id: 'call-r1', contact: 'Ravi', number: '+91 98450 61904', meta: 'Missed, WhatsApp, 2:14 PM', direction: 'missed', app: 'whatsapp', missed: true },
  { id: 'call-r2', contact: 'Meera', number: '+91 98200 77812', meta: 'Outgoing, 4 min', direction: 'outgoing', app: 'phone', missed: false },
  { id: 'call-r3', contact: 'Dad', number: '+91 98111 20450', meta: 'Incoming, 12 min', direction: 'incoming', app: 'phone', missed: false },
]

export const INITIAL_RECORDINGS = [
  { id: 'rec-1', title: 'Meeting recap', durationSec: 190, durationLabel: '3:10', state: 'on-pc', createdAt: 1765450000000, markers: [] },
  { id: 'rec-2', title: 'Idea', durationSec: 48, durationLabel: '0:48', state: 'queued', createdAt: 1765440000000, markers: [] },
]

export const INITIAL_TIMELINE_EVENTS = [
  { id: 'tl-1', type: 'files', icon: 'cam', title: 'Screen mirroring', detail: 'Sent to cavelinux', device: 'cavelinux', timeLabel: 'Now', dateGroup: 'Today', refId: null, createdAt: 1765465000000 },
  { id: 'tl-2', type: 'files', icon: 'file', title: 'IMG_20261211_155506.jpg', detail: 'Sent to cavelinux', device: 'cavelinux', timeLabel: '1h', dateGroup: 'Today', refId: 'tx-holiday-jpg', createdAt: 1765461400000 },
  { id: 'tl-3', type: 'clipboard', icon: 'clip', title: 'Copied link', detail: 'From cavelinux', device: 'cavelinux', timeLabel: '2h', dateGroup: 'Today', refId: 'clip-lnk-1', createdAt: 1765457800000 },
  { id: 'tl-4', type: 'calls', icon: 'call', title: 'Call with Asha', detail: 'Audio routed to PC', device: 'cavelinux', timeLabel: '3h', dateGroup: 'Today', refId: 'calls', createdAt: 1765454200000 },
  { id: 'tl-5', type: 'files', icon: 'img', title: 'Screenshot.png', detail: 'Received from PC', device: 'cavelinux', timeLabel: 'Yesterday', dateGroup: 'Yesterday', refId: 'tx-brief-pdf', createdAt: 1765380000000 },
  { id: 'tl-6', type: 'files', icon: 'msg', title: 'Note', detail: 'Typed on PC, saved here', device: 'cavelinux', timeLabel: 'Yesterday', dateGroup: 'Yesterday', refId: null, createdAt: 1765370000000 },
]

export function getInitialPhase3State(pcName = 'cavelinux') {
  return {
    connection: {
      status: 'connected', // 'connected' | 'degraded' | 'reconnecting' | 'disconnected' | 'asleep'
      lastSeenLabel: '12 min ago',
      wakeOnLanSupported: true,
      attempt: 0,
      lastError: '',
      lastAttemptLabel: '',
    },
    sharedFolders: INITIAL_SHARED_FOLDERS,
    pinnedFolders: INITIAL_PINNED_FOLDERS,
    sharedNotes: [],
    pcBrowserSort: 'name', // 'name' | 'date' | 'size'
    nearby: {
      discoveryEnabled: true,
      permissionState: 'allowed', // 'allowed' | 'denied' | 'unasked'
      visibleToOthers: true,
      scanning: false,
      devices: INITIAL_NEARBY_DEVICES,
    },
    clips: INITIAL_CLIPS,
    clipsLocked: false,
    clipboardCapturePaused: false,
    bankingPause: false,
    photos: INITIAL_PHOTOS,
    photosAccess: 'allowed', // 'allowed' | 'limited' | 'denied' | 'unasked'
    stripPhotoLocation: true,
    notifications: INITIAL_NOTIFICATIONS,
    mirroringPaused: false,
    optedInNotificationApps: ['Chat app', 'Bank', 'Delivery', 'Desktop PC', 'Gallery', 'WhatsApp'],
    mutedNotificationApps: [],
    lockScreenUnlocked: true,
    contacts: INITIAL_CONTACTS,
    conversations: INITIAL_CONVERSATIONS,
    activeCall: {
      id: 'call-active-1',
      contact: 'Asha',
      number: '+91 98765 43210',
      direction: 'outgoing',
      state: 'ongoing', // 'ongoing' | 'ringing' | 'held' | 'ended' | 'none'
      route: 'pc', // 'pc' | 'phone'
      elapsedSec: 134, // 02:14
      muted: false,
      held: false,
    },
    callRecents: INITIAL_CALL_RECENTS,
    simAvailable: true,
    whatsappInstalled: true,
    dtmfEnabled: true,
    recorder: {
      status: 'recording', // 'idle' | 'recording' | 'paused' | 'interrupted'
      elapsedSec: 42,
      markers: [
        { id: 'mk-1', label: 'Marker 1', timeSec: 12, timeLabel: '00:12' },
        { id: 'mk-2', label: 'Marker 2', timeSec: 31, timeLabel: '00:31' },
      ],
      earlier: INITIAL_RECORDINGS,
    },
    timeline: INITIAL_TIMELINE_EVENTS.map((ev) => ({
      ...ev,
      detail: ev.detail.replace('cavelinux', pcName),
    })),
    pcUnlockEnabled: true,
  }
}

export function loadPhase3State(pcName = 'cavelinux') {
  const seed = getInitialPhase3State(pcName)
  try {
    const raw = safeStorage.getItem(PHASE3_STORAGE_KEY)
    if (!raw) return seed
    const parsed = JSON.parse(raw)
    return {
      ...seed,
      ...parsed,
      connection: { ...seed.connection, ...(parsed?.connection || {}) },
      nearby: {
        ...seed.nearby,
        ...(parsed?.nearby || {}),
        devices: Array.isArray(parsed?.nearby?.devices) ? parsed.nearby.devices : seed.nearby.devices,
      },
      sharedFolders: Array.isArray(parsed?.sharedFolders) ? parsed.sharedFolders : seed.sharedFolders,
      pinnedFolders: Array.isArray(parsed?.pinnedFolders) ? parsed.pinnedFolders : seed.pinnedFolders,
      sharedNotes: Array.isArray(parsed?.sharedNotes) ? parsed.sharedNotes : [],
      clips: Array.isArray(parsed?.clips) ? parsed.clips : seed.clips,
      photos: Array.isArray(parsed?.photos) ? parsed.photos : seed.photos,
      notifications: Array.isArray(parsed?.notifications) ? parsed.notifications : seed.notifications,
      optedInNotificationApps: Array.isArray(parsed?.optedInNotificationApps)
        ? parsed.optedInNotificationApps
        : seed.optedInNotificationApps,
      mutedNotificationApps: Array.isArray(parsed?.mutedNotificationApps)
        ? parsed.mutedNotificationApps
        : [],
      contacts: Array.isArray(parsed?.contacts) ? parsed.contacts : seed.contacts,
      conversations: Array.isArray(parsed?.conversations) ? parsed.conversations : seed.conversations,
      activeCall: parsed?.activeCall === null ? null : { ...seed.activeCall, ...(parsed?.activeCall || {}) },
      callRecents: Array.isArray(parsed?.callRecents) ? parsed.callRecents : seed.callRecents,
      recorder: {
        ...seed.recorder,
        ...(parsed?.recorder || {}),
        markers: Array.isArray(parsed?.recorder?.markers) ? parsed.recorder.markers : seed.recorder.markers,
        earlier: Array.isArray(parsed?.recorder?.earlier) ? parsed.recorder.earlier : seed.recorder.earlier,
      },
      timeline: Array.isArray(parsed?.timeline) ? parsed.timeline : seed.timeline,
    }
  } catch {
    return seed
  }
}

export function savePhase3State(state) {
  try {
    // Store non-sensitive metadata cleanly; clipboard store also persists encrypted via secureStorage.
    safeStorage.setItem(PHASE3_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore storage quota errors
  }
}

export const PHASE3_LIVE_STORAGE_KEY = 'amethyst.mobile.phase3.live.v2'

export function getEmptyPhase3State(pcName = 'Desktop PC') {
  return {
    connection: {
      status: 'disconnected',
      attempt: 0,
      lastError: '',
      lastSeenLabel: 'Not paired',
      lastAttemptLabel: '',
      wakeOnLanSupported: false,
    },
    nearby: {
      discoveryEnabled: true,
      visibleToOthers: true,
      scanning: false,
      permissionState: 'allowed',
      devices: [],
    },
    sharedFolders: INITIAL_SHARED_FOLDERS,
    pinnedFolders: INITIAL_PINNED_FOLDERS,
    sharedNotes: [],
    pcBrowserSort: 'name',
    clips: [],
    clipsLocked: false,
    photos: [],
    stripPhotoLocation: true,
    notifications: [],
    mirroringPaused: false,
    bankingPause: false,
    lockScreenUnlocked: true,
    optedInNotificationApps: ['Messages', 'WhatsApp', 'Phone', 'Desktop PC', 'System'],
    mutedNotificationApps: [],
    contacts: [],
    conversations: [],
    activeCall: null,
    callRecents: [],
    simAvailable: true,
    recorder: {
      status: 'idle',
      elapsedSec: 0,
      markers: [],
      earlier: [],
    },
    timeline: [],
    pcUnlockEnabled: false,
    pcName,
  }
}

export function loadLivePhase3State(pcName = 'Desktop PC') {
  const empty = getEmptyPhase3State(pcName)
  try {
    const raw = safeStorage.getItem(PHASE3_LIVE_STORAGE_KEY)
    if (!raw) return empty
    const parsed = JSON.parse(raw)
    return {
      ...empty,
      ...parsed,
      connection: { ...empty.connection, ...(parsed?.connection || {}) },
      nearby: {
        ...empty.nearby,
        ...(parsed?.nearby || {}),
        devices: Array.isArray(parsed?.nearby?.devices) ? parsed.nearby.devices : [],
      },
      sharedFolders: Array.isArray(parsed?.sharedFolders) ? parsed.sharedFolders : empty.sharedFolders,
      pinnedFolders: Array.isArray(parsed?.pinnedFolders) ? parsed.pinnedFolders : empty.pinnedFolders,
      sharedNotes: Array.isArray(parsed?.sharedNotes) ? parsed.sharedNotes : [],
      clips: Array.isArray(parsed?.clips) ? parsed.clips : [],
      photos: Array.isArray(parsed?.photos) ? parsed.photos : [],
      notifications: Array.isArray(parsed?.notifications) ? parsed.notifications : [],
      optedInNotificationApps: Array.isArray(parsed?.optedInNotificationApps)
        ? parsed.optedInNotificationApps
        : empty.optedInNotificationApps,
      mutedNotificationApps: Array.isArray(parsed?.mutedNotificationApps)
        ? parsed.mutedNotificationApps
        : [],
      contacts: Array.isArray(parsed?.contacts) ? parsed.contacts : [],
      conversations: Array.isArray(parsed?.conversations) ? parsed.conversations : [],
      activeCall: parsed?.activeCall || null,
      callRecents: Array.isArray(parsed?.callRecents) ? parsed.callRecents : [],
      recorder: {
        ...empty.recorder,
        ...(parsed?.recorder || {}),
        markers: Array.isArray(parsed?.recorder?.markers) ? parsed.recorder.markers : [],
        earlier: Array.isArray(parsed?.recorder?.earlier) ? parsed.recorder.earlier : [],
      },
      timeline: Array.isArray(parsed?.timeline) ? parsed.timeline : [],
    }
  } catch {
    return empty
  }
}

export function saveLivePhase3State(state) {
  try {
    safeStorage.setItem(PHASE3_LIVE_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore storage quota errors
  }
}

export async function persistEncryptedClips(clips) {
  try {
    await setSecureKey(CLIPS_SECURE_KEY, clips)
    return true
  } catch {
    return false
  }
}

export async function loadEncryptedClips() {
  try {
    const val = await getSecureKey(CLIPS_SECURE_KEY)
    return Array.isArray(val) ? val : null
  } catch {
    return null
  }
}

/**
 * Enforce 50 unpinned cap while keeping pinned clips exempt and sorted first.
 */
export function enforceClipRetention(clips) {
  const pinned = clips.filter((c) => c.pinned)
  const unpinned = clips.filter((c) => !c.pinned).slice(0, CLIPBOARD_UNPINNED_CAP)
  return [...pinned, ...unpinned]
}

export function appendClip(clips, newClip) {
  const next = [newClip, ...clips.filter((c) => c.id !== newClip.id)]
  return enforceClipRetention(next)
}

export function deduplicateContacts(contacts) {
  const seen = new Set()
  const out = []
  for (const c of contacts) {
    const norm = normalizePhoneNumber(c.number)
    if (norm && seen.has(norm)) continue
    if (norm) seen.add(norm)
    out.push(c)
  }
  return out
}

export function createTimelineEvent({ type, icon, title, detail, device = 'cavelinux', refId = null, sensitive = false }) {
  if (sensitive) return null
  return {
    id: `tl-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    type,
    icon,
    title,
    detail,
    device,
    timeLabel: 'Now',
    dateGroup: 'Today',
    refId,
    createdAt: Date.now(),
  }
}

/**
 * Shared connection-aware action wrapper per Phase 03 SPEC.md.
 */
export function runConnectionAction({
  pcConnected,
  requiresPc = false,
  replayableOffline = false,
  permissionState = 'allowed',
  destructive = false,
  onRun,
  onQueueOffline,
  onOpenDisconnected,
  onOpenPermission,
  onOpenConfirm,
}) {
  if (destructive && onOpenConfirm) {
    onOpenConfirm()
    return 'confirm'
  }
  if (permissionState !== 'allowed') {
    onOpenPermission?.(permissionState)
    return 'permission'
  }
  if (requiresPc && !pcConnected) {
    if (replayableOffline && onQueueOffline) {
      onQueueOffline()
      return 'queued-offline'
    }
    onOpenDisconnected?.()
    return 'offline'
  }
  onRun?.()
  return 'ran'
}

