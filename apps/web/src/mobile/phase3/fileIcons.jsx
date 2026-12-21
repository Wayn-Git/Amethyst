import {
  Download,
  File,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  FolderUp,
  Home,
  Image as ImageIcon,
  Monitor,
  Music,
} from 'lucide-react'
import {
  siAndroid,
  siApple,
  siC,
  siCplusplus,
  siCss,
  siDocker,
  siGnubash,
  siGo,
  siHtml5,
  siJavascript,
  siJson,
  siKotlin,
  siLinux,
  siMarkdown,
  siPhp,
  siRuby,
  siRust,
  siSqlite,
  siSvelte,
  siSwift,
  siToml,
  siTypescript,
  siVuedotjs,
  siYaml,
} from 'simple-icons'

export const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'ico', 'avif'])
export const VIDEO_EXTS = new Set(['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v'])
export const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus'])
export const ARCHIVE_EXTS = new Set(['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar'])
export const SHEET_EXTS = new Set(['csv', 'xlsx', 'xls', 'ods'])

const BRAND_ICON_MAP = {
  js: { icon: siJavascript, color: '#111318', bg: '#F7DF1E', label: 'JS' },
  mjs: { icon: siJavascript, color: '#111318', bg: '#F7DF1E', label: 'MJS' },
  cjs: { icon: siJavascript, color: '#111318', bg: '#F7DF1E', label: 'CJS' },
  jsx: { icon: null, kind: 'react', bg: '#102A3A', label: 'JSX' },
  tsx: { icon: null, kind: 'react', bg: '#102A3A', label: 'TSX' },
  ts: { icon: siTypescript, color: '#FFFFFF', bg: '#3178C6', label: 'TS' },
  mts: { icon: siTypescript, color: '#FFFFFF', bg: '#3178C6', label: 'MTS' },
  rs: { icon: siRust, color: '#1F2328', bg: '#FCEEE6', label: 'RS' },
  go: { icon: siGo, color: '#00ADD8', bg: '#E6F9FE', label: 'GO' },
  sh: { icon: siGnubash, color: '#34D399', bg: '#111827', label: 'SH' },
  bash: { icon: siGnubash, color: '#34D399', bg: '#111827', label: 'BASH' },
  zsh: { icon: siGnubash, color: '#34D399', bg: '#111827', label: 'ZSH' },
  html: { icon: siHtml5, color: '#E34F26', bg: '#FDF0EC', label: 'HTML' },
  htm: { icon: siHtml5, color: '#E34F26', bg: '#FDF0EC', label: 'HTM' },
  css: { icon: siCss, color: '#1572B6', bg: '#EAF4FC', label: 'CSS' },
  scss: { icon: siCss, color: '#C6538C', bg: '#FCEFF6', label: 'SCSS' },
  json: { icon: siJson, color: '#F59E0B', bg: '#1F2937', label: 'JSON' },
  jsonc: { icon: siJson, color: '#F59E0B', bg: '#1F2937', label: 'JSON' },
  md: { icon: siMarkdown, color: '#111318', bg: '#EEF2F9', label: 'MD' },
  mdx: { icon: siMarkdown, color: '#111318', bg: '#EEF2F9', label: 'MDX' },
  yml: { icon: siYaml, color: '#CB171E', bg: '#FDECEC', label: 'YML' },
  yaml: { icon: siYaml, color: '#CB171E', bg: '#FDECEC', label: 'YAML' },
  toml: { icon: siToml, color: '#9C4121', bg: '#FAEEE9', label: 'TOML' },
  sql: { icon: siSqlite, color: '#0284C7', bg: '#E8F4FA', label: 'SQL' },
  sqlite: { icon: siSqlite, color: '#0284C7', bg: '#E8F4FA', label: 'DB' },
  sqlite3: { icon: siSqlite, color: '#0284C7', bg: '#E8F4FA', label: 'DB' },
  db: { icon: siSqlite, color: '#0284C7', bg: '#E8F4FA', label: 'DB' },
  c: { icon: siC, color: '#3B5998', bg: '#EDF1FA', label: 'C' },
  h: { icon: siC, color: '#3B5998', bg: '#EDF1FA', label: 'H' },
  cpp: { icon: siCplusplus, color: '#00599C', bg: '#E8F2FA', label: 'C++' },
  cc: { icon: siCplusplus, color: '#00599C', bg: '#E8F2FA', label: 'C++' },
  hpp: { icon: siCplusplus, color: '#00599C', bg: '#E8F2FA', label: 'HPP' },
  php: { icon: siPhp, color: '#777BB4', bg: '#F0F1F9', label: 'PHP' },
  rb: { icon: siRuby, color: '#CC342D', bg: '#FCECEB', label: 'RB' },
  kt: { icon: siKotlin, color: '#7F52FF', bg: '#F1ECFF', label: 'KT' },
  kts: { icon: siKotlin, color: '#7F52FF', bg: '#F1ECFF', label: 'KTS' },
  swift: { icon: siSwift, color: '#FFFFFF', bg: '#F05138', label: 'SWIFT' },
  vue: { icon: siVuedotjs, color: '#4FC08D', bg: '#EAF9F2', label: 'VUE' },
  svelte: { icon: siSvelte, color: '#FF3E00', bg: '#FFF0EB', label: 'SVELTE' },
  apk: { icon: siAndroid, color: '#FFFFFF', bg: '#1E9E5A', label: 'APK' },
  aab: { icon: siAndroid, color: '#FFFFFF', bg: '#1E9E5A', label: 'AAB' },
  appimage: { icon: siLinux, color: '#111318', bg: '#F1F3F8', label: 'APP' },
  deb: { icon: siLinux, color: '#A80030', bg: '#FDECF1', label: 'DEB' },
  rpm: { icon: siLinux, color: '#CC0000', bg: '#FDECEC', label: 'RPM' },
  desktop: { icon: siLinux, color: '#0A5FE0', bg: '#EAF2FF', label: 'APP' },
  dmg: { icon: siApple, color: '#111318', bg: '#F1F3F8', label: 'DMG' },
  pkg: { icon: siApple, color: '#111318', bg: '#F1F3F8', label: 'PKG' },
  ipa: { icon: siApple, color: '#111318', bg: '#F1F3F8', label: 'IPA' },
  dockerfile: { icon: siDocker, color: '#2496ED', bg: '#EAF5FE', label: 'DOCKER' },
}

export const CODE_OR_TEXT_EXTS = new Set([
  'py', 'pyw', 'pyi',
  ...Object.keys(BRAND_ICON_MAP).filter((k) => !['apk', 'aab', 'appimage', 'deb', 'rpm', 'dmg', 'pkg', 'ipa'].includes(k)),
  'txt', 'log', 'ini', 'conf', 'env', 'xml', 'makefile', 'readme', 'license',
])

export function getExtensionFromName(fileName = '', explicitExt = '') {
  if (explicitExt) return String(explicitExt).replace(/^\./, '').toLowerCase()
  const clean = String(fileName || '').trim().toLowerCase()
  if (clean === 'dockerfile' || clean.endsWith('/dockerfile')) return 'dockerfile'
  const dot = clean.lastIndexOf('.')
  return dot > 0 ? clean.slice(dot + 1) : ''
}

export function inferMediaCategory({ fileName = '', mime = '', kind = '', ext = '' }) {
  const lowerExt = getExtensionFromName(fileName, ext)
  const lowerMime = String(mime || '').toLowerCase()
  if (kind === 'image' || lowerMime.startsWith('image/') || IMAGE_EXTS.has(lowerExt)) return 'image'
  if (kind === 'video' || lowerMime.startsWith('video/') || VIDEO_EXTS.has(lowerExt)) return 'video'
  if (kind === 'audio' || lowerMime.startsWith('audio/') || AUDIO_EXTS.has(lowerExt)) return 'audio'
  if (lowerExt === 'pdf' || lowerMime === 'application/pdf') return 'pdf'
  if (kind === 'code' || lowerMime.startsWith('text/') || CODE_OR_TEXT_EXTS.has(lowerExt)) return 'text'
  return 'file'
}

export function renderFolderGlyph(folderName = '', folderId = '', size = 18, strokeWidth = 1.9) {
  const key = String(folderId || folderName || '').toLowerCase()
  if (key === 'home' || key === '/') return <Home size={size} strokeWidth={strokeWidth} />
  if (key.includes('download')) return <Download size={size} strokeWidth={strokeWidth} />
  if (key.includes('shared') || key.includes('transfer')) return <FolderUp size={size} strokeWidth={strokeWidth} />
  if (key.includes('desktop')) return <Monitor size={size} strokeWidth={strokeWidth} />
  if (key.includes('picture') || key.includes('photo') || key.includes('camera')) {
    return <ImageIcon size={size} strokeWidth={strokeWidth} />
  }
  if (key.includes('video')) return <Film size={size} strokeWidth={strokeWidth} />
  if (key.includes('music') || key.includes('audio')) return <Music size={size} strokeWidth={strokeWidth} />
  if (key.includes('document')) return <FileText size={size} strokeWidth={strokeWidth} />
  return <Folder size={size} strokeWidth={strokeWidth} />
}

/** Multi-tone, crisp Tahoe-inspired file and app icon SVGs for common file extensions. */
export function renderRichAppOrFileIcon({ ext, kind, mime, size }) {
  const lowerExt = String(ext || '').toLowerCase()
  const glyphSize = Math.round(size * 0.56)

  // Real two-tone Python logo (blue + gold snakes on soft light card)
  if (lowerExt === 'py' || lowerExt === 'pyw' || lowerExt === 'pyi') {
    return (
      <span
        style={{
          width: '100%',
          height: '100%',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(155deg, #F8FAFC 0%, #E8F0FA 100%)',
        }}
        title="Python"
      >
        <svg width={glyphSize} height={glyphSize} viewBox="0 0 24 24" aria-hidden="true">
          <path
            fill="#3776AB"
            d="M11.9 2C7.1 2 7.4 4.1 7.4 4.1v2.2h4.6v.7H5.5S2.5 6.6 2.5 11.4s2.6 4.7 2.6 4.7h1.6v-2.3s-.1-2.6 2.5-2.6h4.4s2.4 0 2.4-2.3V4.6S16.4 2 11.9 2zM9.4 3.5a.85.85 0 1 1 0 1.7.85.85 0 0 1 0-1.7z"
          />
          <path
            fill="#FFD43B"
            d="M12.1 22c4.8 0 4.5-2.1 4.5-2.1v-2.2H12v-.7h6.5s3 .4 3-4.4-2.6-4.7-2.6-4.7h-1.6v2.3s.1 2.6-2.5 2.6h-4.4s-2.4 0-2.4 2.3v4.3S7.6 22 12.1 22zm2.5-1.5a.85.85 0 1 1 0-1.7.85.85 0 0 1 0 1.7z"
          />
        </svg>
      </span>
    )
  }

  // Real React atom
  if (lowerExt === 'jsx' || lowerExt === 'tsx') {
    return (
      <span
        style={{
          width: '100%',
          height: '100%',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#0F172A',
        }}
        title={lowerExt.toUpperCase()}
      >
        <svg width={glyphSize} height={glyphSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="2.1" fill="#61DAFB" />
          <ellipse cx="12" cy="12" rx="9" ry="3.5" stroke="#61DAFB" strokeWidth="1.4" />
          <ellipse cx="12" cy="12" rx="9" ry="3.5" stroke="#61DAFB" strokeWidth="1.4" transform="rotate(60 12 12)" />
          <ellipse cx="12" cy="12" rx="9" ry="3.5" stroke="#61DAFB" strokeWidth="1.4" transform="rotate(120 12 12)" />
        </svg>
      </span>
    )
  }

  // Real PDF folded crimson badge
  if (lowerExt === 'pdf' || String(mime || '').toLowerCase() === 'application/pdf') {
    return (
      <span
        style={{
          width: '100%',
          height: '100%',
          display: 'inline-flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(155deg, #EF4444 0%, #B91C1C 100%)',
          color: '#FFFFFF',
        }}
        title="PDF"
      >
        <svg width={Math.round(size * 0.42)} height={Math.round(size * 0.42)} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z" fill="rgba(255,255,255,0.22)" stroke="#FFFFFF" strokeWidth="1.6" />
          <path d="M14 2v5h5" stroke="#FFFFFF" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
        <span style={{ fontSize: Math.max(8, Math.round(size * 0.2)), fontWeight: 800, letterSpacing: '0.04em', marginTop: 1 }}>
          PDF
        </span>
      </span>
    )
  }

  const brand = BRAND_ICON_MAP[lowerExt]
  if (brand && brand.icon) {
    return (
      <span
        style={{
          width: '100%',
          height: '100%',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: brand.bg,
          color: brand.color,
        }}
        title={brand.label}
      >
        <svg width={Math.round(size * 0.5)} height={Math.round(size * 0.5)} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={brand.icon.path} />
        </svg>
      </span>
    )
  }

  if (ARCHIVE_EXTS.has(lowerExt) || kind === 'archive') {
    return (
      <span style={{ width: '100%', height: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#FEF3C7', color: '#B45309' }}>
        <FileArchive size={Math.round(size * 0.48)} strokeWidth={1.9} />
      </span>
    )
  }

  if (SHEET_EXTS.has(lowerExt)) {
    return (
      <span style={{ width: '100%', height: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#E7F8EE', color: '#15803D' }}>
        <FileSpreadsheet size={Math.round(size * 0.48)} strokeWidth={1.9} />
      </span>
    )
  }

  const cat = inferMediaCategory({ mime, kind, ext: lowerExt })
  if (cat === 'image') {
    return (
      <span style={{ width: '100%', height: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#EAF2FF', color: '#0A5FE0' }}>
        <ImageIcon size={Math.round(size * 0.48)} strokeWidth={1.9} />
      </span>
    )
  }
  if (cat === 'video') {
    return (
      <span style={{ width: '100%', height: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#F3EEFF', color: '#6D28D9' }}>
        <Film size={Math.round(size * 0.48)} strokeWidth={1.9} />
      </span>
    )
  }
  if (cat === 'audio') {
    return (
      <span style={{ width: '100%', height: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#FCEEF5', color: '#BE185D' }}>
        <Music size={Math.round(size * 0.48)} strokeWidth={1.9} />
      </span>
    )
  }
  if (lowerExt === 'exe' || lowerExt === 'msi' || kind === 'app') {
    return (
      <span style={{ width: '100%', height: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#EBF3FD', color: '#1D4ED8' }}>
        <Monitor size={Math.round(size * 0.48)} strokeWidth={1.9} />
      </span>
    )
  }
  if (cat === 'text') {
    return (
      <span style={{ width: '100%', height: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#EEF2F9', color: '#0A5FE0' }}>
        <FileText size={Math.round(size * 0.48)} strokeWidth={1.9} />
      </span>
    )
  }
  return (
    <span style={{ width: '100%', height: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: '#F1F3F8', color: '#5B6270' }}>
      <File size={Math.round(size * 0.48)} strokeWidth={1.9} />
    </span>
  )
}

