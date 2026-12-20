# Amethyst UI — phase sessions

Implementation of the Amethyst mobile UI inside `apps/web`. One session per phase. Backend
comes later; every phase stops at UI plus a fake data boundary.

## Files

| File | Use |
|---|---|
| `AGENT-CONTRACT.md` | Shared rules. Read at the start of every session. |
| `prompts/00-foundation.md` | Audit and token map. Decision point, no shared code yet. |
| `prompts/01-start-and-setup.md` | 14 onboarding and pairing screens. |
| `prompts/02-four-tabs.md` | Navigation shell, then 6 exported and 4 missing tab screens. |
| `prompts/03-pc-and-sharing.md` | 15 PC, transfer, and communication screens. Publishes the transfer contract. |
| `prompts/04-camera-mirroring-control.md` | 16 capture and control screens. Consumes the transfer contract. |
| `prompts/05-settings-toasts-states.md` | 5 screens, then the serial release gate. |
| `handoffs/` | One handoff per finished phase. Each session reads the previous one. |
| `reference/` | Read-only snapshot of the export and its phase documents. |
| `shots/` | Screenshots per phase. |

## Order

```text
00 -> 01 -> 02 shell -> (03 || 04) -> 05
```

- 00 ends with a decision. Nothing else starts until the token map is approved.
- 02 must finish the shell before 03 or 04 begin.
- 03 and 04 may run at the same time, in separate sessions or worktrees, once 02 is merged. 04 reads
  the transfer contract from `handoffs/03.md` before implementing uploads.
- 05 runs alone. Its release gate is not parallel.

## Starting a session

Open a new session in this repo and send:

```text
Read docs/UI/mobile/amethyst/AGENT-CONTRACT.md and docs/UI/mobile/amethyst/prompts/<phase>.md.
Follow them exactly. Reply with the plan before editing.
```

Then keep the session to that one phase. End it by writing the handoff file.

## Status

| Phase | State | Handoff | Notes |
|---|---|---|---|
| 00 Foundation | complete | `handoffs/00.md` | token map + gap list |
| 01 Start and setup | complete | `handoffs/01.md` | 14 onboarding & pairing screens |
| 02 Four tabs | complete | `handoffs/02.md` | 4-tab shell + 10 screens + 60fps accordions/pills |
| 03 PC and sharing | complete | `handoffs/03.md` | 15 PC/transfer/comms screens + transfer contract |
| 04 Camera and control | complete | `handoffs/04.md` | 16 capture & control screens + landscape shell |
| 05 Settings and release | complete | `handoffs/05.md` | Settings, Doctor, Toasts, States, Shortcuts, 60fps motion & release gate |

Update this table at the end of every phase.
