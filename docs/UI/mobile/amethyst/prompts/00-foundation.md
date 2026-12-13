# Phase 00 — Foundation audit

You are continuing the Amethyst UI work in this repo. This session is audit and gap-closing
only. Do not rebuild the design system, do not pick a new architecture, do not add dependencies.

## Read first

1. `docs/UI/mobile/amethyst/AGENT-CONTRACT.md`
2. `docs/UI/mobile/amethyst/reference/phases/README.md`
3. `docs/UI/mobile/amethyst/reference/phases/DESIGN-CONTRACT.md`
4. `docs/UI/mobile/amethyst/reference/phases/ICON-MAP.md`
5. `docs/UI/mobile/amethyst/reference/phases/00-foundation/SPEC.md` and its screen specs
6. `docs/ui-design-system.md`
7. `docs/agent-context/FRONTEND.md`
8. `apps/web/src` — the existing primitives, tokens, `dev/UI.jsx`, `motion.js`

## Task

Compare the export foundation against what `apps/web` already has. Produce evidence, not code,
until the mapping is approved.

Deliver, in `docs/UI/mobile/amethyst/handoffs/00.md`:

1. **Token map** — every export token, its export value, the closest existing app token or CSS
   variable, match or mismatch, and the value you propose to adopt. Use a table; one row per token.
2. **Type scale** — export font, sizes, weights, line heights, and what the app uses now.
3. **Primitives** — export list (`AppHeader`, `Sheet`, `GroupedCard`, `ListRow`, `IconBadge`,
   `Button`, `SegmentedControl`, `Switch`, `Field`, `Toast`, `EmptyState`, `Skeleton`, and any
   screen-specific ones). For each: exists, close-but-different, or missing. Name the existing
   component when it exists.
4. **Icons** — AnimateIcons and TheSVG set from `ICON-MAP.md`, mapped to what the app imports now.
   List missing icons and where the icon package already lives.
5. **Motion** — export durations, easings, and patterns against `apps/web/src/motion.js` and the
   GSAP usage. Flag any animation that would need layout properties.
6. **Data seams** — the domains the export needs (PC state, library, tasks, chats, transfers, calls,
   settings), and which existing client or store module in `apps/web/src` already owns each one.
7. **Gaps and risks** — anything that forces a decision from the owner: conflicting tokens, missing
   primitives, unsupported icons, screens whose spec contradicts the export.

Do not create shared components in this session. If a primitive is missing, add it to the gap list
with the smallest implementation that would unblock phase 01.

## Also allowed

- Add a `/dev/ui` style route or extend the existing one with a foundation gallery, but only if it
  needs no new dependency.
- Record findings that belong in `docs/UI/mobile/amethyst/` only.

## Gates

```bash
cd apps/web && npm run lint && npm run build
```

## Stop condition

Stop after the handoff. This phase is a decision point: the next session will not start until the
owner approves the token map and the gap list.
