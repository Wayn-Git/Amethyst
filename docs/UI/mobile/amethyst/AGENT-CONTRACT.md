# Amethyst UI — Agent Contract

Shared rules for every Amethyst UI implementation session. Read this file at the start of each
session, then read only the phase prompt you were given.

## Where things are

| Item | Path |
|---|---|
| App | `apps/web` — React, Vite, Tailwind v4, Capacitor (`android/`, `ios/`) |
| Repo agent rules | `AGENTS.md`, `docs/agent-context/INDEX.md`, `apps/web/GEMINI.md` |
| Existing design notes | `docs/ui-design-system.md`, `docs/UI/mobile/MOBILE_IMPLEMENTATION.md` |
| Amethyst reference (read-only snapshot) | `docs/UI/mobile/amethyst/reference/` |
| Phase prompts | `docs/UI/mobile/amethyst/prompts/` |
| Session handoffs | `docs/UI/mobile/amethyst/handoffs/` |

The reference snapshot is a copy of the source export. Treat it as read-only. If a session
needs the newest export, re-copy it from the export folder instead of editing the snapshot.

## Scope

- UI only. No backend work, no `backend/`, no `apps/backend/`, no API routes, no database, no auth.
- No new dependencies, build tools, state library, or design system without explicit approval.
- Follow the patterns already in `apps/web`: existing components, hooks, store, `api.js` client,
  Tailwind tokens, GSAP/Framer Motion usage, oxlint rules. Do not restructure the app.
- No real camera, microphone, screen capture, notification, contact, telephony, clipboard, or
  local-network access. Simulate capability and permission states in the UI.
- No real AI, Drive, To-Do, messaging, calling, streaming, or transfer integrations.
- Never edit a reference file, `canvas.json`, or a phase document.

## What "implemented" means

A screen is done when:

- It renders the exported composition: layout, spacing, copy, hierarchy, states.
- Every control does something: navigate, open a sheet, change local state, or show a toast.
- Loading, empty, error, offline, denied, and success states exist where the spec names them.
- It survives 390 x 844 and 844 x 390 without horizontal overflow.
- It has one `<h1>`, landmarks, accessible names, visible focus, and 44 px minimum tap targets.
- It respects `prefers-reduced-motion: reduce` with content still visible.
- No console errors and no failed asset requests.

Keep exported copy exact. Do not invent new marketing text. No lorem ipsum.

## Data

Backend arrives later. Until then:

- Route every async action through a small typed adapter in the app, one module per domain,
  returning `idle | working | success | error | offline | denied`.
- Keep fixtures deterministic. No random failures, no random latency.
- Screens must not import the mock module directly; they use the adapter or the existing store.
- Note every mocked call in the phase handoff so the backend swap touches one layer.

If the app already has a client for that domain, fake at the client boundary rather than inside
the screen.

## Quality gates

Run from `apps/web`:

```bash
npm run lint
npm run build
npm run test:mobile
```

Plus any test file the phase prompt names. If a gate cannot run, say why in the handoff. Do not
skip a gate silently and do not report success without running it.

Also capture, for each touched screen: 390 x 844 and 844 x 390 screenshots, plus one reduced-motion
frame. Store them under `docs/UI/mobile/amethyst/shots/<phase>/`.

## Session protocol

One phase per session. A session that starts phase 02 does not start phase 03.

1. Read this contract, the phase prompt, the previous phase handoff, and the phase documents the
   prompt lists.
2. Reply with a short plan first: screens, files, shared components touched, data adapters, gates.
   Wait for approval before editing when the prompt says the phase needs sign-off.
3. Implement only that phase.
4. Run the gates, capture screenshots, write the handoff, then stop.

Handoff template, at `docs/UI/mobile/amethyst/handoffs/<phase>.md`:

```markdown
# Phase <NN> handoff

## Done
- route -> status

## Screens
| Screen | Route | States | Reused components | Gaps |

## Shared changes
- file: what changed and why

## Mocked calls
- adapter.method(input) -> result

## Gates
- lint: pass/fail
- build: pass/fail
- tests: pass/fail, names
- screenshots: path

## Open questions
- question, with the options you considered
```

## Conflict rule

When documents disagree: screen layout and behaviour come from the screen `SPEC.md`; tokens, type,
icons and motion come from `DESIGN-CONTRACT.md`; visible copy comes from the exported `.dc.html`.
When a spec conflicts with the existing app and the fix is not obvious, stop and report it. Do not
guess, and do not rewrite the design contract to match the code.
