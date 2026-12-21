# Phase 00 - Foundation

> Depends on: nothing. Unlocks: every other phase.
> Reference files in this folder: `motion.css`, `motion.js`, `anime.umd.min.js`, `_runtime/`.
> Project index: `../../canvas.json` and `../../README.md`.
> Read first: `../DESIGN-CONTRACT.md`, `../ICON-MAP.md`.

## Outcome

A new application shell that reproduces the export's design language before any feature screen is
built. After this phase the team can add a screen that already has the correct type, colour,
spacing, icons, motion tokens, focus states, reduced-motion behaviour, and navigation transitions.

This phase builds no product screen. It builds the system that every screen will use.

## What the reference files are

| File | What it is | What to do |
|---|---|---|
| `motion.css` | Demo motion and layout helpers for the exported artboards | Read as intent, rewrite as production motion. Do not import it wholesale. |
| `motion.js` | Demo click feedback, count-up, and rotating hero | Read as behaviour, rewrite as typed product logic. Do not ship the global click regex. |
| `anime.umd.min.js` | Anime.js v3-style UMD bundle used by the demo | Do not add to the product unless the team standardises on Anime.js. GSAP is the plan's default. |
| `../../canvas.json` | Artboard coordinates, titles, 5 authored sections, launch view, phase paths | Source of truth for screen order and viewport. Do not treat as app data. |
| `../../README.md` | Project entry point, phase layout, viewing instructions | Informational only. |
| `_runtime/` | Design-tool runtime for the `.dc.html` pages | Never ship. Not part of the product. |

The exported HTML is a set of static artboards with inline styles. It is not a component library.
Extract the rules, not the markup.

## Build order

1. **Scaffold the application.** Use the target stack the project already has. If there is no
   project yet, choose Expo/React Native for a real mobile app, or Next.js for a PWA. Record the
   choice in the app README. Keep the design export outside the app source tree.
2. **Type.** Install Inter Tight 400/500/600/700. Set the global family, `font-synthesis: none`,
   tabular numbers for data. Add the type scale from `DESIGN-CONTRACT.md` as tokens.
3. **Tokens.** Add colour, spacing, radius, shadow, and motion custom properties. No hard-coded hex
   values in components.
4. **Icons.** Install AnimateIcons. Add TheSVG for brand marks. Copy the 12 most-used UI icons
   first: chevron-left, chevron-right, check, plus, x, settings, bell, search, monitor, smartphone,
   clipboard, sparkles. Add the rest per phase.
5. **Primitives.** Build `AppHeader`, `Sheet`, `GroupedCard`, `ListRow`, `IconBadge`, `Button`,
   `TextAction`, `SegmentedControl`, `Switch`, `BottomNav`, `Fab`, `Toast`, `FormField`,
   `EmptyState`, `ConfirmSheet`, `Skeleton`.
6. **Mount point.** Build the safe-area-aware phone frame: 390 px reference width, status bar
   inset, home-indicator inset, no horizontal scroll.
7. **Motion engine.** One ticker, one set of eases, one reduced-motion guard, one page-transition
   adapter. Include the freeze/seek test harness in development.
8. **Navigation skeleton.** Routes for phases 01-05 can exist as stubs; the shell, back behaviour,
   tab behaviour, and transition adapter must be real.
9. **QA harness.** Playwright or equivalent, screenshots at 390 x 844, 844 x 390, reduced motion,
   keyboard focus, and a throttled mobile profile. Add axe-core.

## Typography lock

The export is unusually consistent: all 56 screens use Inter Tight 400/500/600/700. Preserve that.

- One family only. No display face, mono face, or icon font.
- Use the exact scale in `DESIGN-CONTRACT.md`.
- Do not let a component choose its own font size without a role token.
- Test the pairing code at 48/700, the hero number at 80/500, and the header at 18/600 against
  the reference.
- Do not use synthetic bold. Load 600 and 700 explicitly.
- If the platform cannot load Inter Tight, use the system sans fallback for the entire app, not a
  mixed fallback. Log the failure; do not silently drift.

## Icon strategy

### UI icons

Use AnimateIcons Lucide. Default 1.8 px stroke, round caps and joins, `currentColor`. The full
class-to-id map is in `../ICON-MAP.md`.

Do not animate every icon. Pick three roles:

1. **Primary action** - hover/focus plays the icon once.
2. **Status** - the icon animates only while the status is changing (sync rotates, recording
   pulses, incoming call rings).
3. **Static** - navigation, metadata, and dense rows stay still unless the row is hovered.

### Brand icons

Use TheSVG for Gemini, Google Drive, Microsoft To Do, OpenAI, Claude, OpenRouter, Groq, Instagram,
WhatsApp, Windows, Android, Steam, YouTube, Spotify. Official colours, unmodified. A brand mark is
not a button.

### Nova mark

The mark is three paths in a 434 x 494 viewBox:

```
M295 80L405 183 310 515H283L185 183z
M100 230l80 18 75 239-97-99-78-20zM490 230l-80 18-73 239 98-99 75-20z
M82 402h76l125 113h27l125-113h73L295 570z
```

The three petals should move as one object. The export's `bloom` animation scales and rotates each
path with a stagger, and the splash loop drops them from below. Keep the bloom for first load; use
a single 1.1 s reveal, not an infinite loop, in the app header. The splash loop is allowed only on
the splash screen and must be interrupted by tap or reduced motion.

## Motion system

### Port these behaviours, not this CSS

| Behaviour | Reference | Production version |
|---|---|---|
| Sheet entrance | `@keyframes sheet` | translateY 100% to 0, 650 ms, `ease-sheet`, once per screen |
| Row stagger | `.row` + delays | opacity + 8 px translate, 60 ms stagger, first paint only |
| Tile pop | `.tile` | opacity + scale .96 to 1, spring, 60 ms stagger |
| Hero focus | `.big` | opacity + blur 14 px to 0 + scale 1.15 to 1, 800 ms, once |
| Progress fill | `.fill` | scaleX from 0 to value, 1.1 s, no height animation |
| Meter bars | `.bar` | scaleX from 0, 1.2 s, transform-origin left |
| Nav rise | `nav` | translateY 90 px to 0, 600 ms, once |
| FAB spin-in | `[aria-label="Quick add"]` | rotate -180 + scale 0 to 1, 700 ms, once |
| Switch knob | `[role=switch]` | translateX + spring, 250-450 ms |
| Check draw | `.i-check` | stroke-dashoffset, 1 s, once |
| Bell swing | `.i-bell` | 3 s loop only on unread notification; pause off screen |
| Gear spin | `.i-gear` | one 1 s rotate on entry, never loop |
| Equaliser | `.eq` | scaleY loop only while audio is live |
| Splash loop | `.splash` | 4.5 s loop on splash only; stop on continue |
| Toast | `.toast` | enter/exit from bottom, 3 s, pause on hover/focus |

### Production rules

- Animate transform, opacity, clip-path. The reference `@keyframes rise { from { height: 0 } }` is
  a layout animation; replace it with scaleX or a mask.
- The reference `focus` animation animates `filter: blur`; use it once on a single hero, or replace
  it with opacity plus scale. Never run it on a scrolling list.
- Do not copy the reference's duplicate `@keyframes up` and `.sky` blocks.
- Use one clock. If GSAP is chosen, all page effects live in `onPage()` and revert on navigation.
- Do not set CSS `transform` on GSAP targets.
- `will-change` only during the animation.
- Reduced motion: no sheet travel, no stagger, no splash loop, no icon loops. Keep an instant or
  80 ms fade and all content visible.

### Freeze and verify

Add a development-only `?t=` seek to any motion demo: pause the timeline and seek to seconds.
Screenshot at 0, mid, and end. For CSS keyframes, set a negative `animation-delay` and pause. For
WAAPI, hold the `Animation` object and set `currentTime`.

## Shared component acceptance

| Component | Must prove |
|---|---|
| `AppHeader` | Title stays optically centred with 0, 1, or 2 right actions; white contrast on sky |
| `Sheet` | Scrolls internally; header and bottom bar fixed; 24 px top radius; safe-area padding |
| `ListRow` | 58 px min height, 36 px badge, 14/600 title, 12/400 meta, trailing action aligned |
| `Button` | 46 px height, 16 px radius, hover/focus/active/disabled, press scale .94 |
| `SegmentedControl` | Correct selected style, horizontal scroll, keyboard arrows, no page overflow |
| `Switch` | 44 x 26, thumb transform, `role="switch"`, `aria-checked`, reduced motion |
| `BottomNav` | 56 px pill, active tab indicator, 44 px targets, no overlap with content |
| `Toast` | One at a time, live region, 3 s, pause on hover/focus, reduced motion fade |
| `EmptyState` | Icon, title, body, one action; no dead end |
| `ConfirmSheet` | Names the action and device; cancel is the default focus; destructive style |

## Data and platform setup

- Define the shared types from `DESIGN-CONTRACT.md` section 12 before screens need them.
- Secure storage for Gemini, Composio, and provider keys. Never log a key. Never sync it to a
  third-party server.
- Runtime permission adapter: a single `usePermission(key)` that reports unknown, allowed, denied,
  restricted, and opens the correct OS settings page.
- Connection adapter: one `usePcConnection()` state machine. Every screen reads it; no screen
  invents its own connection state.
- Toast service: one queue, one visible toast, typed tones and actions.
- Analytics: do not add tracking in this phase unless the product already has a policy. If added,
  never send clipboard content, messages, keys, or file names.

## Links and routes

Suggested route map:

```
/                     splash
/onboarding           welcome
/pair                 QR scan
/pair/code            six-digit code
/pair/connecting      import progress
/pair/error           failed pairing
/setup                provider checklist
/setup/gemini         step 1
/setup/drive          step 2
/setup/todo           step 3
/setup/models         step 4
/setup/done           success
/permissions          phone permissions
/help                 help
/home                 connected home
/home/no-pc           no-PC home
/library              library
/library/search       search
/library/item/:id     saved item
/library/collection/new
/ask                  AI chat
/tasks                tasks
/tasks/new            add task
/connection/lost      disconnected
/clipboard            clipboard
/files                files
/photos               photos
/alerts               notifications
/messages             messages
/messages/:id         chat
/calls                calls
/calls/dial           dial pad
/contacts             contacts
/recorder             recorder
/timeline             timeline
/guide                feature guide
/camera               webcam
/scanner              document scanner
/mirror               screen mirroring
/remote               remote control
/screen               landscape PC screen
/deck                 deck
/deck/edit            edit deck
/gamepad              landscape gamepad
/desk                 desk clock
/banking              banking pause
/apps                 app windows
/settings             settings
/settings/doctor      connection doctor
/settings/shortcuts   widgets and tiles
/toasts               toast reference
/states               state reference
/confirm/:action      shared confirmation sheet
```

Route names may change with the router. The screen relationships may not.

## QA harness

Set up before feature work:

- 390 x 844 and 844 x 390 viewports.
- iPhone-class safe areas and Android gesture bar.
- `prefers-reduced-motion: reduce`.
- Keyboard-only pass.
- Throttled mobile CPU and network.
- Screenshot diff against the exported artboard for the first screen of each phase.
- Axe scan for contrast, names, roles, and heading order.
- Console and failed-request capture.
- Frame trace for the splash, sheet entrance, and bottom nav: no Layout or Paint bands per frame.

## Acceptance

- [ ] App runs with one typeface and the approved scale.
- [ ] Colour, radius, shadow, and spacing tokens exist and are used by all primitives.
- [ ] The Nova mark renders from the three exported paths and respects reduced motion.
- [ ] The 12 core UI icons are AnimateIcons components; brand marks are TheSVG assets.
- [ ] Header, sheet, row, button, segmented control, switch, nav, FAB, toast, empty state, and
      confirmation sheet match the contract.
- [ ] Page transition adapter works for push, back, and tab change with no outgoing-content flash.
- [ ] Reduced-motion build is complete and readable.
- [ ] QA harness captures screenshots, axe, console, and frame traces.
- [ ] Shared reference assets are present in `phases/00-foundation/`, and every screen's local
      links resolve after the phase split.
