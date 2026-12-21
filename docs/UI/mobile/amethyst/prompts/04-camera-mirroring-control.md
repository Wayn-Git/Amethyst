# Phase 04 — Camera, mirroring and control

Implement the capture and remote-control surfaces. Read the transfer contract from phase 03 before
touching Scanner upload or recording upload. The rest of this phase does not depend on phase 03.

## Read first

1. `docs/UI/mobile/amethyst/AGENT-CONTRACT.md`
2. `docs/UI/mobile/amethyst/handoffs/02.md` — shell contract
3. `docs/UI/mobile/amethyst/handoffs/03.md` — transfer contract section only
4. `docs/UI/mobile/amethyst/reference/phases/04-camera-mirroring-control/PHASE.md`
5. The screen `SPEC.md` files in that phase

## Screens

`Camera`, `Scanner`, `Mirror`, `Remote`, `AirMouse`, `Present`, `PCScreen`, `Deck`, `DeckApps`,
`DeckStream`, `DeckSystem`, `EditDeck`, `Gamepad`, `Desk`, `Banking`, `Apps`.

`PCScreen` and `Gamepad` are landscape-first at 844 x 390. Everything else is 390 x 844.

## Scope

In:

- Camera, mirror, and PC screen as clearly marked placeholder surfaces with the correct frame,
  controls, and states. No capture request, no fake "live" claim.
- `Remote`, `AirMouse`, `Present`, `Deck` tabs, and `EditDeck` as separate routes with real UI state
  and simulated command results.
- Deck metrics and stream state from the fake data layer.
- Sleep, Restart, and Shut down route through `Confirm` from phase 02.
- Scanner upload and recording upload enqueue through the phase 03 transfer contract.

Out:

- Real camera, microphone, screen capture, WebRTC, device control, or network discovery.
- Rebuilding the tab shell or the transfer queue.

## Data

Check `apps/web/src/mobile/capturePipeline.js`, `geminiPipeline.js`, `nativeHttp.js` and any remote
view before adding a parallel layer. Fake at the client boundary, one module per domain.

## Gates

```bash
cd apps/web && npm run lint && npm run build && npm run test:mobile
```

Add tests for: landscape layout of `PCScreen` and `Gamepad`, Deck tab switching, `EditDeck` save and
cancel, command result states, `Confirm` routing for shutdown actions, scanner upload enqueuing.

## Done

Write `docs/UI/mobile/amethyst/handoffs/04.md`, capture both orientations for the two landscape screens,
then stop.
