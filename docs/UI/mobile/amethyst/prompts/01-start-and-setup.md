# Phase 01 — Start and setup

Implement the onboarding and pairing UI. UI only: no real QR scan, camera, OAuth, or key checks.

## Read first

1. `docs/UI/mobile/amethyst/AGENT-CONTRACT.md`
2. `docs/UI/mobile/amethyst/handoffs/00.md`
3. `docs/UI/mobile/amethyst/reference/phases/01-start-and-setup/PHASE.md`
4. Each screen `SPEC.md` in that phase
5. `docs/UI/mobile/amethyst/reference/phases/DESIGN-CONTRACT.md`, `ICON-MAP.md`

## Screens

`SkySplash`, `SkyOnboarding`, `Pair`, `Code`, `Connecting`, `PairFail`, `Setup`, `Gemini`, `Drive`,
`Todo`, `Models`, `Done`, `Permissions`, `Help`.

Reference exports: `docs/UI/mobile/amethyst/reference/phases/01-start-and-setup/`.

## Scope

In:

- The full flow from launch to `Done`, with a resumable step state.
- Simulated pairing: enter code, connecting, failure, retry. No camera, no QR decode.
- Provider setup screens: Gemini, Drive, Todo, Models. Fake connect and fake validation. Denied
  states for every permission explainer.
- Permission explainers with allow and deny branches that both move forward.
- Help entry point reachable from the flow.

Out:

- Real OAuth, API keys, network calls, device permissions, camera.
- Phase 02 tab shell. Onboarding ends at a route the shell will own; leave a clear TODO if that
  route does not exist yet.

## Data

Fake at the existing client boundary where one exists (check `apps/web/src/mobile/pairingClient.js`,
`onboarding/`, `secureStorage.js`) rather than adding a parallel mock layer. Keep the fake state in
one module so the backend swap is one file.

Persist onboarding progress only in the existing local storage adapter. No tokens, no secrets.

## Gates

```bash
cd apps/web && npm run lint && npm run build && npm run test:mobile
```

Add a test file under `apps/web/tests/` covering: resume after reload, pair failure and retry,
permission deny path, and that no network request fires during the flow.

## Done

Write `docs/UI/mobile/amethyst/handoffs/01.md`, capture the screenshots listed in the contract, then stop.
