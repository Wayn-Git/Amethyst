# Design contract

Shared system for every phase. If a screen spec and this contract disagree, the screen spec wins
for layout, this contract wins for tokens, type, icons, motion, and accessibility.

## 1. Canvas and surfaces

| Item | Value |
|---|---|
| Phone artboard | 390 x 844 px, 32 px outer artboard radius |
| Landscape artboard | 844 x 390 px, used by PCScreen and Gamepad |
| Page ground | `#F3F5F9` |
| Sheet | `#FFFFFF`, top corners 24 px |
| Card | `#F5F7FB`, radius 20 px |
| Grouped rows card | `#F5F7FB`, radius 20 px, 2 px 14 px padding |
| Segmented track | `#F1F3F8`, radius 16 px, 3 px padding |
| Header | Sky gradient, white text |
| Sheet padding | `14px 16px 20px` |
| Bottom action bar | `10px 16px 20px`, white |
| Header padding | `46px 16px 14px` (status-bar safe area included) |

### Backgrounds

- Inner-page sky: `linear-gradient(180deg, #1766CF 0, #3B86E4 160px)`.
- Main dashboard sky: `linear-gradient(180deg, #1760CC 0, #3B86E4 250px, #BCD6F7 400px, #F7FAFE 470px)`.
- Mirror sky: `linear-gradient(180deg, #1560C8 0, #3F86E4 150px, #B9D6F8 270px, #FFFFFF 360px)`.
- Splash sky: `linear-gradient(180deg, #1766CF, #3F8AE6)`.
- Camera, scanner, pair, desk: `radial-gradient(120% 80% at 50% 35%, #3A4254, #0B0D12)`; desk uses
  flat `#101114`.
- Always test white header text against the actual stop at that position. Do not guess contrast.

## 2. Typography lock

**Family:** Inter Tight. **Weights:** 400, 500, 600, 700. **Fallback:** `sans-serif` only.

```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter+Tight:wght@400;500;600;700&display=swap" rel="stylesheet">
```

Self-host the four weights for production if the platform allows it. Never add a second family,
never use an icon font, never fake a weight with synthetic bold, and never let an OS font change the
screen. Set `font-synthesis: none`.

| Role | Size | Weight | Tracking / leading | Use |
|---|---|---|---|---|
| Splash wordmark | 36 px | 400 | default | Amethyst splash |
| Hero number | 80 px | 500 | -0.05em, 1.05 | Main `0/8` |
| Onboarding display | 32 px | 400 | 1.1 | Welcome heading |
| Section amount | 24 px | 500 | -0.02em | PC name, totals |
| Page title | 18 px | 600 | default, nowrap | Header title |
| Section heading | 16 px | 600 | default | Sheet sections |
| List title / button | 14 px | 600 | default | Rows and actions |
| Body | 14 px | 400 | 1.45-1.6 | Paragraphs |
| Meta | 12 px | 400 | default | Subtitles, timestamps |
| Meta strong | 12 px | 600 | default | Status, tags |
| Code display | 48 px | 700 | 0.1em | Pairing code |
| Giant clock | 80 px | 500 | -0.05em | Desk mode |

Rules:

- Buttons inherit the family. Form controls and inputs must also be explicitly set to Inter Tight.
- Use tabular numbers (`font-variant-numeric: tabular-nums`) for counters, timers, percentages,
  latency, sizes, and times so values do not jitter.
- `white-space: nowrap` is allowed only for header titles, short meta, and counters. Body text
  must wrap.
- Body text never drops below 12 px. Interactive labels never drop below 12 px.
- Do not introduce italic, condensed, expanded, or outlined variants.
- Keep the exported copy's sentence case. Do not title-case labels.

## 3. Colour tokens

| Token | Hex | Role |
|---|---|---|
| `--ground` | `#F3F5F9` | App background |
| `--surface` | `#FFFFFF` | Sheets, cards, floating bars |
| `--surface-2` | `#F5F7FB` | Grouped rows, quiet cards |
| `--surface-3` | `#F1F3F8` | Segmented control track |
| `--line` | `#E9EDF4` | Row dividers |
| `--line-soft` | `#EEF2F9` | Quiet fills |
| `--ink` | `#111318` | Primary text and dark buttons |
| `--ink-alt` | `#0E1116` | Splash/onboarding text |
| `--muted` | `#5B6270` | Secondary text |
| `--muted-2` | `#3D4450` | Secondary text on tinted cards |
| `--accent` | `#0A5FE0` | Primary blue, links, active state |
| `--accent-dark` | `#06429D` | Link hover |
| `--accent-soft` | `#EAF2FF` | Selected tab, soft blue fill |
| `--accent-softer` | `#E6F0FF` | Info cards |
| `--success` | `#0A7A3D` | Confirmed, connected |
| `--success-soft` | `#DFF5E8` | Success banner and receipt |
| `--warning` | `#8A5A00` | Warning text on soft warm fills |
| `--danger` | `#B42318` | Destructive text |
| `--danger-soft` | `#FDECEC` | Destructive background |
| `--warning-soft` | `#FFF4E0` | Warning background |
| `--sky-1` | `#1766CF` | Sky top |
| `--sky-2` | `#3B86E4` | Sky stop |
| `--sky-3` | `#BCD6F7` | Sky fade |
| `--sky-4` | `#F7FAFE` | Sky end |

Do not add gradient text, purple AI gradients, neon glow, or translucent glass panels. White alpha
is allowed only on the sky header: `rgba(255,255,255,.18)` and `rgba(255,255,255,.2)` for header
buttons, `rgba(255,255,255,.14)` for floating controls over media.

## 4. Spacing, shape, elevation

- Spacing scale: 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 30, 32, 44, 46, 55, 64.
- Base rhythm is 4 px. The common card gap is 12 px, row gap 14 px, page inset 16 px.
- Radii: 6 px thumbnails, 12 px small pills, 14 px inputs, 16 px buttons/rows, 18 px info cards,
  20 px cards, 22 px choice cards and circular 44 px buttons, 24 px sheet/header tiles, 28 px nav
  bar and FAB, 32 px artboard.
- Shadows:
  - `0 6px 22px rgba(23,70,140,.12)` - white cards on sky.
  - `0 10px 30px rgba(23,70,140,.10)` - bottom nav.
  - `0 3px 10px rgba(20,40,80,.09)` - selected segment.
  - `0 10px 30px rgba(0,0,0,.25)` - toast.
- Never animate `box-shadow`. If a hover needs a shadow change, use an `::after` pseudo-element
  with the final shadow and animate its opacity.

## 5. Shared component contracts

### App header

`46px 16px 14px` padding, white on sky. Left: 44 x 44 circular button, `rgba(255,255,255,.2)`.
Centre: 18 px / 600 title, optional 12 px subtitle, both nowrap. Right: 44 x 44 action or a 44 px
spacer to keep the title optically centred. On dark camera screens, use 40 x 40 buttons and a
`rgba(0,0,0,.45)` title pill.

### Sheet

White, `border-radius: 24px 24px 0 0`, scrollable body, `14px 16px 20px`, column gap 12 px.
The sheet is the only scrolling region on phone screens; headers, bottom bars, and navigation stay
fixed.

### Grouped rows card

`background: #F5F7FB`, radius 20 px, `padding: 2px 14px`. Rows are at least 58 px tall, 14 px
horizontal gap, 1 px `#E9EDF4` divider between rows, none after the last row. Icon badge is
36 x 36, radius 18, white, accent icon at 18 px. Title 14/600, subtitle 12/400 muted, trailing
12/600 action or chevron.

### Buttons

| Variant | Height | Radius | Fill | Text |
|---|---|---|---|---|
| Primary | 46 px | 16 px | `#111318` | white, 14/600 |
| Secondary | 46 px | 16 px | `#F3F5F9` or `#EEF2F9` | `#111318`, 14/600 |
| Blue | 46 px | 16 px | `#0A5FE0` | white, 14/600 |
| Danger | 46 px | 16 px | white, 1.5 px `#E5C9C6` | `#B42318`, 14/600 |
| Text action | 44 px min | 12 px | transparent | `#0A5FE0`, 12/600 |
| Icon button | 44 x 44 | 22 px | context | current colour |

Pressed state: `scale(.94)` for 100-160 ms with an ease-out curve. Hover, only under
`(hover: hover) and (pointer: fine)`: `scale(1.03)` and/or a surface change, never the only
feedback. Focus-visible: 2 px `#0A5FE0` outline, 2 px offset. Disabled: 0.4 opacity, no scale.

### Segmented control

Track `#F1F3F8`, radius 16 px, 3 px padding, 4 px gap. Each segment is at least 38 px tall, 12/600.
Selected: white, `#111318`, shadow `0 3px 10px rgba(20,40,80,.09)`. Unselected: transparent,
`#5B6270`. Must scroll horizontally without page overflow when there are four or more options.

### Switch

44 x 26 px track, radius 13 px, 3 px padding, 20 px white thumb. Off `#C9D1DE`, on `#0A5FE0`.
The thumb travels by transform, not by layout. Use `role="switch"` and `aria-checked`. Do not rely
on colour alone; the thumb position is the state.

### Bottom navigation

56 px pill, radius 28, white at 88-100%, shadow `0 10px 30px rgba(23,70,140,.10)`. Active tab:
`#EAF2FF` fill, `#0A5FE0` icon and label. Inactive: `#5B6270`. The active tab may expand to show
its label; the other tabs stay 44 x 44. FAB: 56 x 56, radius 28, `#111318`, white 26 px icon.
The nav and FAB must not overlap content: reserve bottom padding equal to nav height plus the
action bar.

### Form field

Surface white or `#F5F7FB`, radius 14-16 px, min height 46 px, 14 px text, 12/600 label or meta.
Paste button sits inside the field as a text action. Errors use `#B42318` text and a 1 px danger
border. Never use placeholder text as the only label.

### Toast

Fixed 104 px from the bottom, centred, `#111318`, white 14/600, radius 16 px, 12 x 18 px padding,
gap 8 px. Centre with `inset-inline: 0; margin-inline: auto; width: fit-content`, not with a
`translate` that the entrance animation overwrites. Enter and exit from the bottom edge, 2.2 s total
in the export; production default 3 s with pause on hover/focus. `role="status"` for neutral,
`role="alert"` for errors. Only one toast at a time; a new toast replaces the old one. Reduced
motion: simple fade, no travel.

### Empty and error state

Centred or sheet-anchored block: 20-28 px icon in a soft badge, 16/600 title, 12-14/400 body,
one primary action, optional secondary text action. Never leave a blank screen. Never use an
illustration that is more prominent than the action.

## 6. Icon contract

- UI icons: AnimateIcons Lucide set. Default size 18 px in 36 px badges, 20 px in 44 px buttons,
  22 px in 56 px targets, 26 px in 52 px tiles.
- Stroke: 1.8 px, round cap, round join, `currentColor`, `fill="none"` unless the icon is a filled
  brand mark.
- AnimateIcons components animate on hover by default. In rows and tiles, drive them from the row
  with a ref, or set `isAnimated={false}` and animate only the primary action. Never let 20 icons
  animate at once.
- Brand marks: TheSVG, official colours, unmodified. Use the mono variant only when the mark sits
  on a coloured surface and the official colour would clash.
- Do not use emoji as icons. Do not mix Lucide, Material, Font Awesome, and custom line icons.
- Every icon-only button needs an `aria-label`. Decorative icons use `aria-hidden="true"`.
- Motion respects reduced motion automatically in AnimateIcons. For custom SVG motion, stop
  looping, keep a static final frame, and never hide meaning.

## 7. Motion contract

### Tokens

| Token | Value | Use |
|---|---|---|
| `ease-out` | `cubic-bezier(.23, 1, .32, 1)` | Default entrance, sheet, rows |
| `ease-in-out` | `cubic-bezier(.77, 0, .175, 1)` | State swaps, reorder |
| `ease-spring` | `cubic-bezier(.34, 1.56, .64, 1)` | Pop, FAB, switch knob |
| `ease-sheet` | `cubic-bezier(.32, .72, 0, 1)` | Bottom sheet |
| `ease-page` | `cubic-bezier(.2, 0, 0, 1)` | Page transitions |
| `dur-press` | 100-160 ms | Press feedback |
| `dur-ui` | 200-300 ms | Hover, toggles, small state |
| `dur-sheet` | 500-650 ms | Sheet and nav entrance |
| `dur-page` | 250-400 ms | Route transition |
| `stagger` | 60 ms | Row and tile entrance, max 5 steps |

Reference durations from the export: sheet 650 ms, rows 500 ms, tiles 500 ms, heading focus 800 ms,
progress fill 1100 ms, bars 1200 ms, nav 600 ms, FAB 700 ms, switch knob 450 ms, toast 2200 ms,
splash loop 4500 ms, success check draw 1000 ms.

### Hard rules

- Animate `transform`, `opacity`, `clip-path`, and shader uniforms only. No layout properties.
- Use one clock: GSAP ticker, or WAAPI for a single element. Do not add a second scroll listener or
  an independent `requestAnimationFrame` loop.
- Do not set a CSS `transform` on an element GSAP animates. Use individual `translate`, `rotate`,
  `scale` properties or `gsap.set`.
- `will-change` only while an element is about to animate; remove it when idle.
- Batch `getBoundingClientRect()` reads before mutations. Use FLIP for reorders and layout moves.
- Stagger 20-80 ms. Bigger surfaces move slower than small ones.
- Idle motion is allowed only for the Nova mark, the active call/recorder equaliser, and the live
  connection pulse. It must pause off screen and stop under reduced motion.
- Page transitions: enter 250-400 ms, exit 150-250 ms, no flash of the outgoing route's new content.
  Use the FrozenRouter pattern or the View Transitions API; guard the API.
- Reduced motion: no smooth scroll, no GL, no scrubbed timelines, no looping icons, no splash
  theatrics. Content appears fully visible.

### Motion roles

| Role | Treatment |
|---|---|
| Navigation | Sheet slide or crossfade; tab content fades and lifts 8 px |
| List entrance | 60 ms stagger, opacity + 8 px translate, only first paint |
| Press | scale .94, 120 ms |
| Toggle | thumb translate + colour, spring, 250-450 ms |
| Success | check draw-on, no bounce |
| Error | short shake or fade, never a full-screen flash |
| Progress | width is a transform scaleX on a track, not animated width |
| Live meter | scaleY or clip-path, 60 fps, no layout |

## 8. Navigation contract

- Bottom tabs: Home, Library, Ask, Tasks. Quick add is a separate FAB to Search.
- Detail screens keep a visible back target and do not rely on edge-swipe alone.
- The current tab is indicated by fill and icon, not colour alone.
- Deep links: `amethyst://` (or the app's real scheme) must open the same route. Provide web
  fallbacks when applicable.
- Destructive actions use a confirmation sheet with the action named, not a generic "Are you sure?".
- A loading route keeps the previous screen's frame and shows a skeleton in the sheet; no white
  flash.
- The onboarding flow must be resumable; closing the app mid-pair returns to the last completed
  step, not the splash.

## 9. Accessibility

- One `<h1>` per screen. Header title is the h1; section headings are h2/h3 in order.
- Landmarks: header, main, nav. `lang` on the root.
- Visible focus on every interactive element. No `outline: none` without a replacement.
- Tap targets at least 44 x 44; 24 px is the absolute minimum for a secondary inline target.
- Contrast: 4.5:1 for body, 3:1 for large text and UI boundaries. Check muted text on `#F5F7FB`
  and white text on the sky gradient at the actual stop.
- Switches, tabs, and segmented controls use the correct roles and keyboard behaviour.
- Toasts and async status use live regions; errors identify the field and the fix.
- Camera, microphone, notification, contacts, and photo permissions explain why before the OS
  prompt. Denied states always show a path to Settings.
- Do not autoplay sound. Do not trap focus. Return focus to the trigger when a sheet closes.

## 10. Content rules

- Keep the exported copy. It is specific and product-shaped: "Sharing your screen", "Connected, 36
  ms", "Last 50 clips, encrypted on this phone", "Nothing was changed".
- Sentence case. No exclamation marks. No em or en dashes in visible copy.
- No filler verbs: elevate, seamless, unleash, cutting-edge, revolutionise.
- Numbers must be true or clearly marked as sample data. Never invent awards, clients, or metrics.
- Every empty state says what happened and what to do next.
- Every error says what was not changed and how to recover.
- Icon-only controls have accessible names in the user's language.

## 11. Performance budgets

| Metric | Budget |
|---|---|
| First contentful paint | under 1.5 s on mid-range mobile |
| LCP | under 2.5 s |
| CLS | under 0.05 |
| Interaction latency | under 100 ms for press feedback |
| Animation | 60 fps, no per-frame layout or paint |
| JS per route | under 200 KB gzipped for the initial route; icons imported per file |
| Images | responsive, lazy below the fold, no layout shift |

The 60fps rule is non-negotiable on the mirror, Deck meters, gamepad, splash, and live call screens.

## 12. Data and state conventions

- `PC`: id, name, platform, connection state, latency, battery, last seen, capabilities.
- `Session`: paired, code, step, import progress, errors.
- `Permission`: key, label, reason, state (unknown, allowed, denied, restricted), settings deep link.
- `Provider`: id, name, brand icon, auth state, key storage, models, default model.
- `LibraryItem`: id, type, title, source, author, tags, thumbnail, savedAt, progress, collectionIds.
- `Task`: id, title, detail, list, due, done, source (local or Microsoft To Do).
- `Transfer`: id, file, direction, bytes, rate, state, resumeToken, error.
- `Notification`: id, source app, title, body, time, actions, read.
- `TimelineEvent`: id, type, title, detail, time, device.
- `Toast`: id, message, tone, action, duration.
- `ConnectionState`: connected, degraded, disconnected, reconnecting, asleep.
- Store secrets in the OS keystore, never in plain storage or logs. Do not upload keys to a
  third-party server. This is a product promise on the Gemini, Drive, and security screens.

## 13. Phase gates

Every phase review checks:

1. Type lock: one family, approved weights, no drift.
2. Icon lock: AnimateIcons for UI, TheSVG for brands, correct optical size.
3. Motion lock: transform/opacity, one clock, reduced-motion path.
4. State lock: loading, empty, error, denied, offline, success.
5. Touch lock: 44 px targets, no hover-only action, no overflow.
6. Copy lock: exported language preserved, no lorem ipsum.
7. Performance lock: no per-frame layout/paint, 60 fps target.
8. Reference lock: exported screen content is unchanged; only local `href`/`src` paths were rebased
   for the phase layout.
