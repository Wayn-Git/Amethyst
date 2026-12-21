# Phase 01 - Start and setup

> Depends on: Phase 00. Unlocks: Phase 02, and the rest of onboarding-dependent routes.
> Screens: 14 portrait screens. See `../SCREEN-INVENTORY.md`.

## Outcome

A first-run flow that takes a new user from launch to a usable app by either pairing a Windows PC
or setting up the phone alone. The flow is resumable, honest about progress, secure with keys, and
never traps the user in a failed pairing.

## Build order

1. Splash and welcome.
2. Pairing entry: QR scan with manual code and USB fallback.
3. Code confirmation, connecting, import progress.
4. Failure recovery.
5. Provider setup: Gemini, Google Drive, Microsoft To Do, chat models.
6. Success summary.
7. Permissions.
8. Help.
9. Resume logic and deep links.

## Flow contract

Two paths enter the app:

```
Splash -> Welcome
Welcome -> Pair (recommended) -> Code -> Connecting -> Permissions -> Home
Welcome -> Setup (phone only) -> Gemini -> Drive -> Todo -> Models -> Done -> Home
Pair -> Pair fail -> retry / USB / Doctor / Setup (skip PC)
```

`Setup` is also a checklist after pairing. Its Continue action goes to Permissions. The four
provider steps are numbered 1 of 4 to 4 of 4. Optional steps may be skipped without blocking.
`Done` opens Home. `Permissions` can be reached again from Settings, and its Done returns to the
screen that opened it, or Home if it was the onboarding pass.

### Pairing state machine

```
idle -> scanning -> code_found -> code_entry -> confirmed -> importing -> connected
                 \-> denied / timeout / cancelled
confirmed -> failed -> retry / usb / skip_pc / doctor
importing -> failed -> retry (idempotent, no duplicate keys)
```

Rules:

- Never claim a connection before it is confirmed by both devices.
- `Pair fail` says "Nothing was changed". A retry must not duplicate imported keys or accounts.
- QR scanning uses a real camera preview. If the camera is denied, show the code entry immediately,
  not a dead scanner.
- The six-digit code is displayed in two groups of three, 48/700, tracking 0.1em. It is read-only
  on the phone; the user matches it with the PC.
- USB fallback is offered when Wi-Fi fails. It is not a dead checkbox.
- Cancel returns to Welcome, not back into a half-written state.
- The flow is resumable after backgrounding. Persist the step, not the secret values.
- A successful pairing can import keys and accounts. Show which items are imported, how many, and
  what is queued. Do not show a fake spinner with no progress.

### Provider setup

- Gemini is required. Google Drive is required in the checklist but may be skipped if Composio is
  not configured. Microsoft To Do and chat models are optional.
- API key fields accept paste, validate on continue, show a masked value, and store in the OS
  keystore. Never log, never sync to a third party, never include the key in analytics.
- Gemini: "Get a free key" opens Google AI Studio. Drive: "Open dashboard" opens the Composio
  dashboard. To Do: "Sign in with Microsoft" uses the system browser and returns to the app.
- To Do requests only task scopes. The screen explicitly promises "Never mail, calendar or files".
  Keep that promise in the OAuth request.
- Models lists Gemini 2.5 Flash as the default. Other providers are add-ons. A custom endpoint
  supports Ollama, LM Studio, or any OpenAI-compatible URL.
- Every step has a back action, and every optional step has a skip action. No step is a dead end.

### Permissions

The screen is a transparent permission ledger, not a wall of OS prompts.

- Show 12 permissions and a derived "7 of 12 allowed" count.
- Each row has an icon, a plain-language reason, and a state: allowed, not asked, denied, or set up
  in system settings.
- Request only on tap. Explain before the OS prompt. If denied, keep the row and open Settings.
- Notifications, SMS/contacts, phone/call log, camera, microphone, photos, files, nearby devices,
  unrestricted battery, accessibility, usage access, wireless debugging.
- "Only allow what you use. Everything can be changed later." is the governing promise.
- The Done action returns to the previous screen. Do not force every permission.

### Help

- Setup and pairing: where the QR code is, Gemini key, Composio key, use without a computer,
  contact support, connection doctor.
- Links go to Pair, Welcome, MainNoPC, Doctor.
- Support is a real contact path. If there is no support backend, use a mail link, not a fake form.

## Icons

UI icons: `lu-qr-code`, `lu-smartphone`, `lu-chevron-right`, `lu-chevron-left`, `lu-x`,
`lu-circle-question-mark`, `lu-flashlight`, `lu-camera`, `lu-scan-line`, `lu-check`,
`lu-key-round`, `lu-cloud`, `lu-circle-check`, `lu-sparkles`, `lu-plus`, `lu-usb`, `lu-wifi`,
`lu-triangle-alert`, `lu-monitor`, `lu-shield-check`.

Brand marks (TheSVG): `gemini-google`, `google-drive`, `composio`, `microsoft-todo`, `microsoft`,
`openai`, `claude`, `openrouter`, `groq`, `microsoft-windows`.

Rules:

- Provider rows use the brand mark in the 36 px badge. Do not use a generic spark or cloud when the
  product is named.
- The Nova mark is the only brand mark in the header or splash.
- The QR, camera, and USB icons are UI actions. Windows is a platform mark and appears only where
  the PC platform is named.
- Do not animate provider marks. Animate the row's chevron or the Continue button only.

## Motion

- Splash: Nova bloom on entry, then the 4.5 s loop. Cap the splash at 2.2 s; tap continues; reduced
  motion shows a static mark and goes straight on.
- Welcome: 60 ms stagger for the two choice cards, 400-500 ms, opacity + 12 px rise.
- Pair: corner brackets lock once (scale 1.6 to 1, 1.6 s), scan line moves only if the camera is
  live. Reduced motion: static frame.
- Code: digits fade in, then a single subtle pulse when the PC is found. No looping pulse.
- Connecting: progress rows stagger in; the active row's icon rotates only while working. The
  Continue action becomes available when the required import is done.
- Setup steps: forward slide 24 px + fade, 280 ms; back reverses. Use the page-transition adapter,
  not a hard cut.
- Done: check draw-on, then 60 ms stagger for the summary rows. No confetti.
- Permissions: rows stagger once; switches use spring knobs; denied rows use a quiet warning tint.
- Help: standard list entrance. No decorative motion.

## Font and layout lock

- Inter Tight only. The pairing code is the only place with 0.1em tracking.
- Header 18/600, subtitle 12/400. Sheet title 16/600. Row 14/600 + 12/400.
- Keep the 390 px composition. No horizontal scroll. Buttons 46 px high.
- Camera, pair, and splash screens are full-bleed; they do not use the sheet grammar.

## Accessibility

- Camera preview needs an accessible name and a manual-code alternative.
- Code digits are announced as one code, not six separate characters.
- Progress uses `role="status"`; failures use `role="alert"`.
- API key fields are password-type with a show/hide control and a paste action.
- OAuth buttons name the provider and the scopes requested.
- Permission rows state the current status in text, not colour alone.
- Focus returns to the triggering row after returning from system Settings.
- Reduced motion never hides the scan frame, the code, or the Continue action.

## Acceptance

- [ ] Splash reaches Welcome in under 2.2 s and can be skipped.
- [ ] Welcome offers both paths and remembers the choice.
- [ ] Pair scans a real QR, handles denial, torch, manual code, USB, and cancel.
- [ ] Code screen matches the PC code and has both success and no-match outcomes.
- [ ] Connecting shows real import progress and can be cancelled safely.
- [ ] Pair fail preserves state and offers retry, USB, doctor, and skip-PC.
- [ ] Setup shows required and optional items and reaches Permissions.
- [ ] Gemini, Drive, To Do, and Models validate input, store secrets securely, and can be skipped
      where the screen says so.
- [ ] To Do requests only the scopes the screen promises.
- [ ] Done confirms the configured state and opens Home.
- [ ] Permissions reflects real OS state; 7 of 12 is derived, not hard-coded.
- [ ] Help topics link to real destinations.
- [ ] All provider marks come from TheSVG; all UI icons from AnimateIcons.
- [ ] Reduced-motion pass is complete and no screen dead-ends.
- [ ] Every screen in this phase is in the phase folder and all local links resolve.
