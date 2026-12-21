/**
 * Single source of truth for the File Converter studio directory,
 * sidebar categories, featured tools, and engine capability requirements.
 */

export const MAX_UPLOAD_MB = 500
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024

export const STUDIO_CATEGORIES = [
  {
    id: 'all',
    label: 'All Tools',
    icon: 'grid',
    description: 'Every local file, media, document, and developer tool in one place.',
  },
  {
    id: 'files',
    label: 'Universal Converter',
    icon: 'convert',
    isWorkbench: true,
    description: 'Drop any file to convert formats, resize, compress, or merge PDFs in batch.',
  },
  {
    id: 'image',
    label: 'Images',
    icon: 'image',
    studioTitle: 'Image Studio',
    studioDescription: 'Resize, compress, rotate, grayscale, and convert images locally.',
    description: 'Resize, compress, and convert JPG, PNG, WebP, AVIF, ICO, and PDF.',
  },
  {
    id: 'pdf',
    label: 'PDF & Docs',
    icon: 'file',
    studioTitle: 'PDF Studio',
    studioDescription: 'Merge, split, compress, render pages, and convert PDFs to Word locally.',
    description: 'Merge, extract pages, compress, PDF to images, images to PDF, and DOCX.',
  },
  {
    id: 'media',
    label: 'Media & Audio',
    icon: 'video',
    studioTitle: 'Media Studio',
    studioDescription: 'FFmpeg-powered video conversion, compression, GIF creation, and audio tools.',
    description: 'Convert video, create animated GIFs, extract audio stems, and compress MP4.',
  },
  {
    id: 'developer',
    label: 'Developer',
    icon: 'code',
    studioTitle: 'Developer Studio',
    studioDescription: 'Format code, transform strings, inspect colors, and check WCAG contrast.',
    description: 'Code formatter, text utilities, and color/contrast lab.',
  },
  {
    id: 'utilities',
    label: 'Utilities',
    icon: 'wrench',
    studioTitle: 'Utilities Studio',
    studioDescription: 'OCR text extraction, vector QR codes, precision units, and world clocks.',
    description: 'OCR scanner, QR generator, unit converter, and time zones.',
  },
]

export const TOOLS_CATALOG = [
  // Featured Universal Workbench
  {
    id: 'files',
    view: 'files',
    category: 'files',
    group: 'Core Workflow',
    title: 'Universal Converter',
    shortDesc: 'Batch-convert images, docs, PDFs, audio, video, and archives locally.',
    icon: 'convert',
    tag: 'BATCH',
    featured: true,
    popular: true,
    engines: [],
  },

  // Image Studio
  {
    id: 'image-resize',
    view: 'image-resizer',
    category: 'image',
    group: 'Optimize & Convert',
    title: 'Resize Images',
    shortDesc: 'Scale by exact pixels, percentage, or social presets with aspect lock.',
    icon: 'expand',
    tag: 'IMAGE',
    featured: true,
    popular: true,
    engines: ['pillow'],
  },
  {
    id: 'image-compress',
    view: 'image-resizer',
    category: 'image',
    group: 'Optimize & Convert',
    title: 'Image Compressor & Convert',
    shortDesc: 'Tune quality and convert between PNG, JPG, WebP, AVIF, ICO, and PDF.',
    icon: 'image',
    tag: 'IMAGE',
    popular: false,
    engines: ['pillow'],
  },

  // PDF Studio
  {
    id: 'pdf-merge',
    view: 'pdf-tools',
    tab: 'merge',
    category: 'pdf',
    group: 'Organize & Edit',
    title: 'Merge PDFs',
    shortDesc: 'Combine multiple PDF documents into one ordered file.',
    icon: 'layers',
    tag: 'PDF',
    featured: true,
    popular: true,
    engines: ['pymupdf'],
  },
  {
    id: 'pdf-split',
    view: 'pdf-tools',
    tab: 'split',
    category: 'pdf',
    group: 'Organize & Edit',
    title: 'Split & Extract Pages',
    shortDesc: 'Extract specific pages or ranges (e.g. 1, 3-5) into a new PDF.',
    icon: 'file',
    tag: 'PDF',
    engines: ['pymupdf'],
  },
  {
    id: 'pdf-compress',
    view: 'pdf-tools',
    tab: 'compress',
    category: 'pdf',
    group: 'Optimize & Convert',
    title: 'Compress PDF',
    shortDesc: 'Shrink PDF file size by optimizing internal streams and objects.',
    icon: 'arrow-down',
    tag: 'PDF',
    engines: ['pymupdf'],
  },
  {
    id: 'pdf-to-images',
    view: 'pdf-tools',
    tab: 'to-images',
    category: 'pdf',
    group: 'Optimize & Convert',
    title: 'PDF to Images',
    shortDesc: 'Render every page to PNG or JPG bundled inside a ZIP archive.',
    icon: 'image',
    tag: 'PDF',
    popular: true,
    engines: ['pymupdf'],
  },
  {
    id: 'images-to-pdf',
    view: 'pdf-tools',
    tab: 'from-images',
    category: 'pdf',
    group: 'Optimize & Convert',
    title: 'Images to PDF',
    shortDesc: 'Combine PNG, JPG, and WebP images into a single PDF document.',
    icon: 'image',
    tag: 'PDF',
    popular: true,
    engines: ['pillow'],
  },
  {
    id: 'pdf-to-word',
    view: 'pdf-tools',
    tab: 'to-word',
    category: 'pdf',
    group: 'Optimize & Convert',
    title: 'PDF to Word (DOCX)',
    shortDesc: 'Convert PDF documents into editable Microsoft Word files.',
    icon: 'book',
    tag: 'DOCX',
    engines: ['pymupdf', 'docx'],
  },

  // Media Studio
  {
    id: 'video-convert',
    view: 'video-tools',
    tab: 'convert-video',
    category: 'media',
    group: 'Video',
    title: 'Video Converter',
    shortDesc: 'Transcode between MP4, WebM, MKV, MOV, and AVI with FFmpeg.',
    icon: 'video',
    tag: 'VIDEO',
    popular: true,
    engines: ['ffmpeg'],
  },
  {
    id: 'video-to-gif',
    view: 'video-tools',
    tab: 'to-gif',
    category: 'media',
    group: 'Video',
    title: 'Video to GIF',
    shortDesc: 'Generate animated GIFs with selectable frame rate (10/15/24 FPS).',
    icon: 'image',
    tag: 'GIF',
    engines: ['ffmpeg'],
  },
  {
    id: 'video-compress',
    view: 'video-tools',
    tab: 'compress-video',
    category: 'media',
    group: 'Video',
    title: 'Compress Video',
    shortDesc: 'Reduce MP4 size using H.264 CRF quality presets.',
    icon: 'arrow-down',
    tag: 'VIDEO',
    engines: ['ffmpeg'],
  },
  {
    id: 'extract-audio',
    view: 'video-tools',
    tab: 'extract-audio',
    category: 'media',
    group: 'Audio',
    title: 'Extract Audio',
    shortDesc: 'Strip video tracks to MP3, AAC, WAV, FLAC, or OGG.',
    icon: 'music',
    tag: 'AUDIO',
    engines: ['ffmpeg'],
  },
  {
    id: 'audio-convert',
    view: 'video-tools',
    tab: 'audio-converter',
    category: 'media',
    group: 'Audio',
    title: 'Audio Converter',
    shortDesc: 'Convert between MP3, WAV, AAC, FLAC, and OGG formats.',
    icon: 'speaker',
    tag: 'AUDIO',
    engines: ['ffmpeg'],
  },

  // Developer Studio
  {
    id: 'code-formatter',
    view: 'code-formatter',
    category: 'developer',
    group: 'Code & Text',
    title: 'Code Formatter',
    shortDesc: 'Format & minify JSON (strict), plus quick cleanup for HTML, CSS, JS, SQL, XML.',
    icon: 'code',
    tag: 'DEV',
    engines: [],
  },
  {
    id: 'text-tools',
    view: 'text-tools',
    category: 'developer',
    group: 'Code & Text',
    title: 'Text & String Tools',
    shortDesc: 'Live word stats, case transforms, find/replace, dedupe, and sort.',
    icon: 'type',
    tag: 'TEXT',
    engines: [],
  },
  {
    id: 'color-converter',
    view: 'color-converter',
    category: 'developer',
    group: 'Color & Design',
    title: 'Color & Contrast Lab',
    shortDesc: 'HEX/RGB/HSL/CMYK converter with live WCAG AA/AAA contrast ratios.',
    icon: 'palette',
    tag: 'COLOR',
    engines: [],
  },

  // Utilities Studio
  {
    id: 'ocr',
    view: 'ocr',
    category: 'utilities',
    group: 'Capture & Extract',
    title: 'OCR & Text Extractor',
    shortDesc: 'Extract readable text from images, PDFs, DOCX, and XLSX locally.',
    icon: 'type',
    tag: 'OCR',
    engines: ['ocr'],
  },
  {
    id: 'qr-code',
    view: 'qr-code',
    category: 'utilities',
    group: 'Generators',
    title: 'QR Code Generator',
    shortDesc: 'Generate PNG or vector SVG QR codes for URLs, Wi-Fi, text, email, phone.',
    icon: 'grid',
    tag: 'QR',
    engines: [],
  },
  {
    id: 'unit-converter',
    view: 'unit-converter',
    category: 'utilities',
    group: 'Calculators',
    title: 'Unit Converter',
    shortDesc: 'Convert across 12 physical & digital dimensions with live equivalents.',
    icon: 'arrows-left-right',
    tag: 'UNITS',
    engines: [],
  },
  {
    id: 'timezone',
    view: 'timezone',
    category: 'utilities',
    group: 'Calculators',
    title: 'World Clock & Time Zones',
    shortDesc: 'Compare 12 global cities with date/time shifting and day/night indicators.',
    icon: 'clock',
    tag: 'TIME',
    engines: [],
  },
]

export const CATEGORY_TOOL_COUNTS = STUDIO_CATEGORIES.reduce((acc, cat) => {
  if (cat.id === 'all') {
    acc[cat.id] = TOOLS_CATALOG.length
  } else {
    acc[cat.id] = TOOLS_CATALOG.filter((t) => t.category === cat.id).length
  }
  return acc
}, {})

export function getMissingEngines(tool, capabilities) {
  if (!capabilities?.engines || !tool?.engines?.length) return []
  return tool.engines.filter((eng) => capabilities.engines[eng] === false)
}

export function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`
}
