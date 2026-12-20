# Phase 05 — Settings and release gate

Implement the remaining screens, then run the release gate. The gate is serial and must not be
skipped or split.

## Read first

1. `docs/UI/mobile/amethyst/AGENT-CONTRACT.md`
2. `docs/UI/mobile/amethyst/handoffs/02.md`, `03.md`, `04.md`
3. `docs/UI/mobile/amethyst/reference/phases/05-settings-toasts-states/PHASE.md`
4. The screen `SPEC.md` files in that phase
5. `docs/UI/mobile/amethyst/reference/phases/SCREEN-INVENTORY.md`

## Screens

`Settings`, `Doctor`, `Toasts`, `States`, `Shortcuts`.

## Scope

In:

- Every settings row opens a real panel or sheet. No dead chevrons.
- `Toasts` is a live notification settings surface, not a static sheet.
- `States` is a Help article with live, selectable examples of the app's own states.
- `Shortcuts` reflects the real bindings the app registers.

Out:

- Backend, auth, persistence beyond the existing local storage adapter.

## Release gate

Run in order and record the result of each:

1. Every route in `docs/UI/mobile/amethyst/reference/phases/manifest.json` opens directly and returns to
   a valid parent.
2. Every local link resolves or opens a deliberate sheet.
3. 390 x 844, 844 x 390, and reduced-motion screenshots for every screen, under
   `docs/UI/mobile/amethyst/shots/05/`.
4. Keyboard-only pass through onboarding, tab navigation, a transfer, and a control action.
5. Axe or equivalent scan: no serious or critical issues.
6. Console clean and no failed asset requests on a full crawl.
7. Motion check at 60 fps on a mid-range CPU profile. No layout-property animation.
8. 44 px tap targets, single `<h1>` per screen, no horizontal overflow at 390 px.
9. `cd apps/web && npm run lint && npm run build && npm run test:mobile`.
10. No `fetch` or network access added for a mocked domain. Grep to prove it.

## Report

Write `docs/UI/mobile/amethyst/handoffs/05.md` with a pass/fail row per gate, the evidence path, and a
short list of known gaps. Update `docs/UI/mobile/amethyst/README.md` status table. Then stop. Do not
start backend work in this session.
