# Phase 02 — Four tabs and navigation shell

Own the shell first, then the tab screens. Do not start phases 03 or 04.

## Read first

1. `docs/UI/mobile/amethyst/AGENT-CONTRACT.md`
2. `docs/UI/mobile/amethyst/handoffs/01.md`
3. `docs/UI/mobile/amethyst/reference/phases/02-four-tabs/PHASE.md`
4. `docs/UI/mobile/amethyst/reference/phases/02-four-tabs/SPEC.md`
5. The screen `SPEC.md` files in that phase
6. `apps/web/src/nav.js`, `apps/web/src/mobile/tabNav.js`, `apps/web/src/App.jsx`

## Order inside this phase

1. **Shell.** Tab bar, FAB, back stack, route transitions, page frame, safe areas. Nothing else
   starts until the shell is stable and the four tab routes open directly by URL.
2. **Exported screens.** `Main`, `MainNoPC`, `Library`, `Ask`, `Tasks`, `Confirm`.
3. **Missing screens.** `Search`, `Item`, `NewCollection`, `AddTask`. These have no export. Build
   them in the app tree following the surrounding screen language. Do not create reference files.

## Scope

In:

- Shared data contracts for PC state, library, tasks, collections, search, chats, notifications.
- Home shortcuts that resolve to a real route or a mock action. No dead controls.
- `Confirm` opens with the named device and action, and every power action routes through it.
- Library filters, selection, and item detail. Tasks completion and creation. Search with empty,
  loading, and no-result states.

Out:

- Transfers, calls, camera, mirroring, Deck, settings panels. Those belong to later phases.
- Any backend call.

## Data

Define the domain shapes once, in the module the app already uses for that domain, and export
typed fixtures. If the shape does not exist yet, add it beside the existing client rather than in a
new folder tree.

## Gates

```bash
cd apps/web && npm run lint && npm run build && npm run test:mobile
```

Add tests for: direct entry to each tab route, back behaviour from an item detail, FAB action,
`Confirm` cancel and confirm, search with no results.

## Done

Write `docs/UI/mobile/amethyst/handoffs/02.md`. Include the shell contract other phases must reuse:
route names, transition behaviour, tab and FAB rules, shared screen frame. Then stop.
