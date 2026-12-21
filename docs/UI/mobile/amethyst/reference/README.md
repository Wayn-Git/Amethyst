# Nova Mobile App — Sky update — entire project

This export is organised into the implementation plan described in
[`phases/README.md`](phases/README.md): a foundation folder plus five build phases. The 56 exported
screens now live in their phase folders. Shared demo assets live in `phases/00-foundation/`.

## What is here

- `canvas.json` — the canvas index. Artboard paths point into the phase folders.
- `phases/` — the implementation plan:
  - `00-foundation/` — shared runtime and motion assets, design system notes.
  - `01-start-and-setup/` — 14 screens.
  - `02-four-tabs/` — 6 exported screens plus 4 missing screens.
  - `03-pc-and-sharing/` — 15 screens.
  - `04-camera-mirroring-control/` — 16 screens.
  - `05-settings-toasts-states/` — 5 screens.
- `phases/manifest.json` — machine-readable file-to-phase map with routes and viewports.
- `phases/SCREEN-INVENTORY.md` — screen-by-screen inventory and link map.
- `phases/DESIGN-CONTRACT.md` — type, colour, spacing, component, motion, and accessibility rules.
- `phases/ICON-MAP.md` — AnimateIcons and TheSVG mapping.

The four missing screens are `Search`, `Item`, `NewCollection`, and `AddTask`, all assigned to
phase 02. They are specified but not fabricated.

## Viewing

Start a local web server in this folder:

```bash
python3 -I -m http.server
```

Then open a screen through its phase path, for example:

```text
http://localhost:8000/phases/01-start-and-setup/SkySplash.dc.html
```

Opening a `.dc.html` file directly may not work, because some browsers block its scripts.

## Source integrity

Screen markup, inline styles, and visible copy are unchanged from the flat export. Only local
`href` and `src` values were rebased for the phase layout. Do not edit the exported reference files
to make implementation work easier.
