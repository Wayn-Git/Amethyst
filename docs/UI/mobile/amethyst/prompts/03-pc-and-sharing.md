# Phase 03 — PC and sharing

Implement the PC, transfer, and communication surfaces. This phase can run beside phase 04, but it
owns the transfer contract that phase 04 will consume.

## Read first

1. `docs/UI/mobile/amethyst/AGENT-CONTRACT.md`
2. `docs/UI/mobile/amethyst/handoffs/02.md` — shell contract
3. `docs/UI/mobile/amethyst/reference/phases/03-pc-and-sharing/PHASE.md`
4. The screen `SPEC.md` files in that phase

## Screens

`Disconnected`, `Clipboard`, `Files`, `FilesPC`, `Nearby`, `Photos`, `Alerts`, `Messages`, `Chat`,
`Calls`, `Contacts`, `Dial`, `Recorder`, `Timeline`, `Guide`.

## Publish first

Before the communication screens, write the transfer contract and put it in
`docs/UI/mobile/amethyst/handoffs/03.md` under "Transfer contract":

- job shape: id, direction, source, target, size, progress, status, error, retry count
- states: queued, working, paused, complete, failed, offline
- operations: enqueue, pause, resume, retry, cancel, clear
- one queue, shared by file, photo, clipboard, and recording uploads

Phase 04 reads this section. Keep the names stable once written.

## Scope

In:

- `Files` and `FilesPC` as real routes with real content, not empty tabs.
- `Nearby` discovery with a simulated device list, connecting, and failure states.
- Transfer queue UI: progress, pause, resume, retry, complete, fail, offline queue.
- Clipboard history, notification list, message threads, chat composer, call log, contacts, dialer,
  recorder, timeline, guide. All simulated, all deterministic.
- Permission denied and device-unavailable states where the spec names them.

Out:

- Real file system, clipboard, local network, telephony, messaging, notifications, recording.
- Camera or Deck screens. Those belong to phase 04.

## Data

Fake at the existing client boundary. Check `apps/web/src/mobile/shareQueue.js`, `shareJob.js`,
`shareTarget.js`, `capturePipeline.js` before adding anything: extend what is there.

## Gates

```bash
cd apps/web && npm run lint && npm run build && npm run test:mobile
```

Add tests for: queue pause and resume, retry after failure, offline queue then drain, `FilesPC`
direct entry, `Nearby` empty and connecting states, chat send with a fake reply.

## Done

Write `docs/UI/mobile/amethyst/handoffs/03.md`, including the transfer contract section that phase 04
depends on. Then stop.
