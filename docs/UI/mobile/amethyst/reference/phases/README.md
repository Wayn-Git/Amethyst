# Amethyst / Nova implementation phases

This folder turns the exported design canvas into an ordered implementation plan. The 56 exported
screens now live in their phase folders. Each phase has two documents:

- `PHASE.md` - what to build, in what order, with what icons and motion.
- `SPEC.md` - a screen-by-screen specification of what each exported file is communicating.

Read `DESIGN-CONTRACT.md` and `ICON-MAP.md` before any phase. Read
`SCREEN-INVENTORY.md` for the full file-to-phase map. `manifest.json` is the same sort in machine
form: 56 exported screens and 4 missing screens, with routes, viewports, and current file paths.

## How the export is arranged

The flat export was split without changing screen markup, inline styles, or visible copy. Only local
`href` and `src` values changed, so every screen still loads its runtime and reaches its siblings.

- Every `.dc.html` file lives in the phase folder it belongs to.
- Shared demo assets live in `00-foundation/`: `_runtime/`, `motion.css`, `motion.js`, and
  `anime.umd.min.js`.
- Same-phase links use a bare filename, for example `Main.dc.html`.
- Cross-phase links use a relative phase path, for example `../05-settings-toasts-states/Settings.dc.html`.
- Shared assets use `../00-foundation/...` from every screen.
- `canvas.json` stays at the project root and its artboard paths point into the phase folders, so
  the canvas still opens.
- The four missing screens are not fabricated. Their 14 links point to phase 02, where each screen
  will be built. `Confirm` and `EditDeck` are now exported, in phase 02 and phase 04.

If a screen moves again, update its local links, `canvas.json`, and `manifest.json` together. Do not
change the design to make a path work.

## Phase map

| Phase | Folder | Theme | Screens | Depends on |
|---|---|---|---|---|
| 00 | `00-foundation` | Design system, type, icons, motion engine, shared components | system only | none |
| 01 | `01-start-and-setup` | Splash, onboarding, pairing, provider setup, permissions, help | 14 | 00 |
| 02 | `02-four-tabs` | Home dashboard, no-PC home, Library, Ask, Tasks, power confirmation | 6 plus 4 missing screens | 00, 01 |
| 03 | `03-pc-and-sharing` | Disconnected, clipboard, files and PC browser, nearby devices, photos, notifications, messages, calls, recorder, timeline, guide, contacts, dial | 15 | 00, 01, 02 |
| 04 | `04-camera-mirroring-control` | Camera, scanner, mirroring, remote control, air mouse, presenter, PC screen, Deck tabs, gamepad, desk, banking pause, app windows | 16 | 00, 02, 03 |
| 05 | `05-settings-toasts-states` | Settings, connection doctor, toasts, empty/error states, shortcuts | 5 | 00-04 |

Build order is 00, 01, 02, 03, 04, 05. Phases 03 and 04 both depend on the navigation shell
created in phase 02; they can be built in parallel after that shell exists. Phase 05 is the final
system pass and the release gate.

## Source screens that do not exist yet

The export links to four screens that were left out of the export. Each phase spec defines the
required behaviour:

| Missing file | Needed by | Phase |
|---|---|---|
| `Search.dc.html` | Main, MainNoPC, Library, Tasks | 02 |
| `Item.dc.html` | Library | 02 |
| `NewCollection.dc.html` | MainNoPC, Library | 02 |
| `AddTask.dc.html` | MainNoPC, Tasks | 02 |

These are part of the product, not optional extras. Build them from the surrounding screen
language; do not invent a second design system.

## Global rules

1. **Do not edit the exported reference files.** Read them, screenshot them, measure them, but do
   not change them. Implementation code belongs in the new application tree.
2. **One typeface.** Inter Tight, weights 400/500/600/700, is the only family. No second display
   face, no icon font, no serif accent. See `DESIGN-CONTRACT.md` for the fixed scale.
3. **Icons are a system, not decoration.** UI actions use animated icons from AnimateIcons.
   Real products and services use official marks from TheSVG. No emoji, no mixed icon families,
   no hand-traced brand logos. See `ICON-MAP.md`.
4. **Animate transform and opacity only.** No animated width, height, top, left, margin, or
   box-shadow. Use FLIP, clip-path, or transform. See the `60fps-animation` skill.
5. **One motion clock.** GSAP ticker or the Web Animations API, not competing `scroll` and
   `requestAnimationFrame` loops. See the `awwwards` engine rules and `page-transition-animation`.
6. **Reduced motion is a first-class state.** Every phase must render fully with
   `prefers-reduced-motion: reduce`; looping icon motion stops, transitions become short fades,
   no content is hidden.
7. **Touch first.** The design target is 390 x 844. Tap targets are at least 44 x 44 px. Hover is
   an enhancement, never the only affordance. Two screens are landscape 844 x 390.
8. **Real content, honest placeholders.** Keep the exported copy. Replace coloured photo blocks
   and CSS-drawn thumbnails with real or clearly marked placeholder assets. Never draw fake
   screenshots out of divs.
9. **No dead ends.** A missing dependency screen gets a stub route that matches the design
   language, then the real screen in its assigned phase.

## Icon toolchain

### AnimateIcons for normal UI icons

MCP server, for an agent that can run MCP tools:

```json
{
  "mcpServers": {
    "animateicons": {
      "command": "npx",
      "args": ["-y", "@animateicons/mcp"]
    },
    "thesvg": {
      "command": "npx",
      "args": ["-y", "@thesvg/mcp-server"]
    }
  }
}
```

CLI equivalents:

```bash
npx animateicons search bell
npx animateicons info eye
npx animateicons add bell-ring chevron-left settings
npx animateicons list --library lucide
```

Copied icons write to `components/icons/<name>.tsx` and import `cn` from `@/lib/utils`. Pass
`--with-utils` when the project is not shadcn-based. Runtime dependency is `motion`.

React package, for web or PWA:

```bash
npm install @animateicons/react
```

```tsx
import { BellRingIcon } from "@animateicons/react/lucide/bell-ring-icon"
```

In the Next.js App Router, import each icon from its own file so a page does not ship the whole
catalogue.

### TheSVG for real product and app marks

Use TheSVG for Google Drive, Gemini, Microsoft To Do, OpenAI, Claude, OpenRouter, Groq, Instagram,
WhatsApp, Windows, Android, Steam, and similar third-party marks. Use the MCP server or copy the
official SVG from the site. Preserve the viewBox. Do not recolour a multi-colour brand mark.

React Native and Expo can render these with:

```bash
npm install @thesvg/react-native react-native-svg
```

```tsx
import { Github, Figma } from "@thesvg/react-native"
```

For a web build, use the raw SVGs or the framework-appropriate package. The brand mark is not a
button; the surrounding row or tile owns the interaction.

### Icons in a native app

`@animateicons/react` is DOM React. In React Native, use the icon geometry as a source and animate
the SVG paths with Reanimated or Moti, or use static icons plus native press feedback. Do not add
`motion` and DOM SVG into a native bundle.

## Skills used in this plan

| Skill | Where it applies | Required outcome |
|---|---|---|
| `60fps-animation` | Phase 00 motion tokens; phase 04 live mirror, Deck meters, gamepad; phase 05 QA | Only transform/opacity animate; no per-frame layout or paint; 60 fps on a mid-range phone |
| `svg-animation` | Phase 00 Nova mark and icon motion; phase 01 check/sync states; phase 05 success and empty states | Draw-on, morph, and path motion stay crisp; no stale dash offsets; reduced-motion static state |
| `awwwards` | Phase 00 art direction and system; every phase acceptance; phase 05 final QA | Static frames look composed; hierarchy, type, spacing, states, and content meet the quality bar |
| `page-transition-animation` | Phase 02 navigation shell and tab transitions; phase 01 pairing step transitions | No hard cuts, no flashed outgoing content, no skipped exit; 200-400 ms |
| `find-animation-opportunities` | Phase 00 audit before adding motion; phase 05 final audit | Motion is purposeful, frequency-aware, and restrained; no decorative noise |

## Definition of done for every phase

- [ ] Every screen in the phase exists at its route and is reachable.
- [ ] Every link in the phase's source files has a destination or a deliberate stub.
- [ ] Inter Tight is still the only typeface; no size, weight, or tracking drift outside the
      contract.
- [ ] All UI icons come from AnimateIcons; all third-party marks come from TheSVG.
- [ ] Hover, focus-visible, active, disabled, loading, empty, and error states exist.
- [ ] Reduced-motion variant is complete and readable.
- [ ] Every tap target is at least 44 x 44 px; no horizontal overflow at 390 px.
- [ ] No console errors; no failed asset requests.
- [ ] Motion is transform/opacity only and holds 60 fps.
- [ ] Phase acceptance list in `PHASE.md` passes.
- [ ] Every screen in this phase is in its phase folder and every local link resolves or points to a
      planned missing screen.

## Verification

Run a production build, not the dev server:

```bash
npm run build
npx serve dist
```

Then check the phase's primary flow at 390 x 844, one landscape screen where relevant, keyboard
focus, reduced motion, and a throttled mobile profile. Use screenshots at first frame, mid-state,
and settled state. If Playwright is available, capture console errors and axe results as well.

## File policy summary

- Reference screens: phase folders, read-only content. Only local link paths may be rebased.
- Shared reference assets: `00-foundation/`.
- Project index: root `canvas.json` and root `README.md`.
- New implementation: separate app tree, never overwrite the export.
- Phase documentation: this folder.
- To inspect a source page, serve the project root with `python3 -I -m http.server`, then open the
  screen through its phase path.
