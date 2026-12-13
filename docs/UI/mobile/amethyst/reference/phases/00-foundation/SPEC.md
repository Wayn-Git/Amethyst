# Phase 00 spec - system understanding

## What this phase is really about

The export is a visual reference for a phone companion for a Windows PC. It is not a set of
independent screens. The same header, sheet, row, status language, and motion grammar repeat
across all 56 files. Phase 00 extracts that grammar. If the system is right, the later phases are
composition, not invention.

## 1. `canvas.json`

- Lives at the project root: `../../canvas.json`.
- 56 artboards, 390 x 844 except `PCScreen` and `Gamepad`, which are 844 x 390.
- Every artboard `file` value is a root-relative path into a phase folder, for example
  `phases/01-start-and-setup/SkySplash.dc.html`.
- Five authored sections:
  1. Start and setup (14 screens, y = 0)
  2. The four tabs (5 screens, y = 1100)
  3. PC and sharing (15 screens at y = 2200)
  4. Camera, mirroring and control (17 screens at y = 3300)
  5. Settings, toasts and states (5 screens, y = 4400)
- Canvas section 4 contains 17 artboards. `Confirm` is assigned to phase 02 because the Home
  power actions use it, so phase 04 has 16 screens.
- `launch.view = "canvas"`, artboard radius 32.
- Two artboards (`Contacts`, `Dial`) lack titles in the JSON but are real screens. Treat them as
  first-class.
- The canvas is a design map. Do not import it at runtime.

## 2. `motion.css`

This file is a single global stylesheet shared by every artboard. It contains:

- keyframes for sheet, row, tile, hero focus, progress fill, meter bars, nav, FAB, switch knob,
  bell swing, gear spin, call swing, music bob, check draw, logo bloom, equaliser, arc, splash loop,
  corner lock, cell pop, toast, and flash;
- scroll-driven `.reveal` behind `@supports (animation-timeline: view())`;
- a reduced-motion kill switch that removes every animation and transition;
- layout helpers for sheets, rows, tiles, sliders, details chevrons, and focus rings;
- hover and press rules using individual `scale` and `translate` properties.

It is a demo, not a production sheet. Issues to fix in the rewrite:

- `@keyframes rise` animates `height`, a layout property. Replace with transform or clip-path.
- `@keyframes up` animates `background-size`, a paint-heavy property. Use a fixed gradient or a
  transform of a gradient layer.
- `.big` animates `filter: blur`, which is paint-heavy. Use once or replace.
- `.toast` sets `translate: -50% 0` and its keyframes also animate `translate`, including a
  `-50%` x value. The stacking is fragile. The production toast should separate centring from
  travel with a wrapper.
- The file declares `.sky`, `.sheet` helpers twice. Deduplicate.
- The global reduced-motion rule is good intent, but production must still preserve readable
  final states, not just kill everything.
- The global `button,a` transition and hover rules are useful defaults, but a design system should
  own them per component.

Keep the timing and easing character. Do not copy the file as-is.

## 3. `motion.js`

Two demo behaviours:

1. Count-up and vertical rotator:
   - `[data-count]` animates from 0 to the target over 1.4 s after 300 ms with `outExpo`.
   - `[data-rot]` advances a vertical list every 2.2 s with `inOutQuart` and resets after four
     items.
   - A `MutationObserver` re-runs the setup for dynamically added nodes.
2. Global click feedback:
   - Any button that is not a switch and not inside a link gets a toast.
   - The toast text is chosen by a regex table: copy, send/share, unlock, lock, retry, clear,
     delete, pin, mute, paste, stop, ring, record, screenshot, disconnect, pause, start/play/etc.
   - A segment control resets sibling styles and marks the clicked one.
   - A flash class and a temporary toast are added.

This is prototype behaviour. Production must not use a document-level click regex. Each action
gets a typed handler with a real result. Keep the copy tone and the 2.2 s reference; production
toast default is 3 s.

## 4. `anime.umd.min.js`

A vendored animation library used by the demo for count-up and the rotator. It is not part of the
design language. If the implementation uses GSAP, do not ship both. If the team keeps Anime.js,
wrap it behind the same motion engine and reduced-motion guard.

## 5. `.dc.html` anatomy

Every artboard in a phase folder loads its five shared assets from `../00-foundation/` and links to
same-phase screens by bare filename. Cross-phase links use `../<phase>/<file>`. Only those path
attributes differ from the flat export; markup, inline styles, and visible copy are unchanged.

Every artboard follows this shape:

```
helmet: Inter Tight Google Fonts + base CSS reset
root: 390 x 844 (or 844 x 390), fixed, overflow hidden, Inter Tight, one background
header: 46 16 14 padding, 44 px round back/help actions, centred 18/600 title + 12/400 subtitle
main.sheet: white, 24 px top radius, 14 16 20 padding, 12 px gap, internal scroll
bottom bar: 10 16 20, 46 px actions
bottom nav: 56 px pill, active tab, FAB
x-dc script: design-tool component stub
```

The root frame is fixed. Real app screens should use safe-area insets and allow the content to
grow, but preserve the optical proportions at 390 px.

## 6. Design decisions visible in the system

- **Sky + sheet:** the blue gradient is the brand and the header; the white sheet is the work area.
  This is the primary composition. Do not replace it with a flat white app bar.
- **One blue:** `#0A5FE0` carries action, selection, links, and status. Dark `#111318` is the
  primary button and ink. Green is confirmation, red is destructive. No secondary accent.
- **Dense but calm:** rows are 58 px, cards are 20 px radius, gaps are 12 px. The density comes from
  consistent spacing, not tiny type.
- **Round controls:** 44 px circular header actions, 28 px pill nav, 16 px buttons. Keep the radius
  family.
- **Photography is content:** the export's colour blocks are placeholders. The system must accept
  real imagery with a 6 px thumbnail radius and a scrim when text sits over it.
- **State is a first-class screen:** disconnected, failed pairing, denied permission, empty
  library, and all-done tasks are designed, not error text.

## 7. Component understanding

### App header

The left action is back or close. The centre title is the h1. The right action is help, settings,
or a spacer. On the home screen the header is left-aligned and larger: 18/600 greeting plus 12/400
date, with three 44 px actions on the right. On camera screens the header floats over the preview
with 40 px buttons.

### Sheet

The sheet is the scroll container. It starts under the header, has 24 px top corners, and fills the
remaining height. Bottom action bars are separate, white, and fixed. The sheet never scrolls the
header away.

### Grouped rows

Rows in a `#F5F7FB` card with 2 px 14 px padding and 1 px dividers. Each row has an icon badge,
a two-line text block, and a trailing action. The trailing action can be text, chevron, switch,
status, or nothing. The row is the tap target unless a nested button exists.

### Choice cards

Onboarding uses 52 px blue icon tiles, 16/600 title, 12/400 subtitle, and a chevron. The whole card
is a link. The primary choice is first, not styled with a second accent.

### Bottom navigation

Four tabs plus a separate FAB. The active tab gets `#EAF2FF` and `#0A5FE0`; it may expand to show a
label. The FAB is the only dark circular element and always opens quick add. The nav floats above
the content with a white pill and a soft shadow.

## 8. Motion understanding

The export's motion is demonstrative and slightly theatrical:

- sheets rise;
- rows and tiles cascade;
- the hero number focuses from blur;
- progress fills and bars grow;
- the nav and FAB arrive late;
- the logo blooms;
- status icons swing, spin, or pulse;
- the splash loops.

Production should keep the choreography but reduce repetition. A real app does not replay the full
entrance every time a tab is revisited. Use the entrance on first mount, then a short crossfade on
return. Keep the signature moments: Nova bloom, check draw, sheet rise, nav arrival. Remove
decorative loops that do not carry status.

## 9. What "font consistency" means here

The export is consistent because every screen declares the same family and uses a small set of
sizes. The risk in implementation is drift: a component library default, a native text component,
or an icon package that injects its own font. Guard with:

- a single `Text` primitive with role variants;
- no raw `font-size` in feature code;
- a lint rule or review check for `font-family` outside the token file;
- a visual test of the header, row, button, and hero number at 390 px;
- a screenshot comparison against the export for the splash, onboarding, and a grouped list.

## 10. Acceptance evidence

- Token sheet with every colour, size, radius, shadow, and duration.
- Component gallery rendered at 390 x 844 and 844 x 390.
- Icon gallery: three roles, hover/focus, reduced motion.
- Motion reel: sheet, stagger, switch, check, splash, page transition.
- Performance trace: no Layout/Paint bands during the reel.
- Layout check: 56 screens under `phases/`, every local link resolves or points to a planned missing
  screen, and only `href`/`src` values differ from the flat export.
