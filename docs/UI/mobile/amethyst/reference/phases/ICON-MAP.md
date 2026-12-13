# Icon map

The export draws every icon as an inline 24 x 24 Lucide stroke SVG with `class="i-*"`, stroke
width 1.8, round caps and joins. That is the visual contract. Replace those inline glyphs with
animated AnimateIcons components, and use TheSVG for third-party app and service marks.

Do not ship the raw inline SVGs as the final icon system. They are reference geometry.

## 1. Sources

| Need | Source | Runtime |
|---|---|---|
| Normal UI action icons | AnimateIcons, Lucide library | `@animateicons/react` on web, copied SVG plus Reanimated on native |
| Real apps, services, platforms | TheSVG | official SVG, `@thesvg/react-native` on native |
| Nova / Amethyst mark | exported three-path mark | inline SVG, animated as one system |

AnimateIcons MCP:

```json
{
  "mcpServers": {
    "animateicons": {
      "command": "npx",
      "args": ["-y", "@animateicons/mcp"]
    }
  }
}
```

TheSVG MCP:

```json
{
  "mcpServers": {
    "thesvg": {
      "command": "npx",
      "args": ["-y", "@thesvg/mcp-server"]
    }
  }
}
```

CLI checks:

```bash
npx animateicons search bell
npx animateicons info lu-bell-ring
npx animateicons add lu-chevron-left lu-settings lu-bell-ring
npx animateicons list --library lucide
```

## 2. UI icon mapping

Every `i-*` class in the export maps to the closest AnimateIcons Lucide id. Use the exact id when
it exists. If the table says fallback, use the named static Lucide path and keep it unanimated.

| Export class | Used for | AnimateIcons id | Notes |
|---|---|---|---|
| `i-alert` | Errors, warnings | `lu-triangle-alert` | Shake only on new error, not loop |
| `i-back` | Back / close a flow | `lu-chevron-left` | 44 px target |
| `i-bat` | PC battery | `lu-battery` | Static fill level, no hover animation |
| `i-bell` | Notifications | `lu-bell` | Header; ring on new notification only |
| `i-book` | Library | `lu-book-open` | Tab icon |
| `i-browse` | Browse PC files | `lu-folder-open` | Alternative `lu-folder-search` |
| `i-bt` | Bluetooth | `lu-bluetooth` | Status icon |
| `i-call` | Calls | `lu-phone` | Ring animation only while ringing |
| `i-cam` | Webcam / video | `lu-video` | Camera device, not camera shutter |
| `i-check` | Success, done | `lu-check` | Draw-on for completion |
| `i-clip` | Clipboard | `lu-clipboard` | History and send |
| `i-clipx` | Clear clipboard | `lu-clipboard` | Fallback: static Lucide clipboard-x, no animated twin |
| `i-clock` | Timeline, desk | `lu-clock` | Tab and rows |
| `i-cloud` | Sync, Drive | `lu-cloud` | Use brand mark for Drive rows |
| `i-down` | Expand / collapse | `lu-chevron-down` | Rotate 180 degrees, do not swap glyph |
| `i-file` | Files | `lu-file` | Document type |
| `i-filter` | Filter | `lu-list-filter` | Opens filter sheet |
| `i-flip` | Flip camera | `lu-refresh-cw` | Fallback: static Lucide switch-camera |
| `i-folder` | Folder | `lu-folder` | Send folder |
| `i-gear` | Settings | `lu-settings` | Slow single rotate on entry, never loop |
| `i-grid` | Home, keyboard layout | `lu-layout-grid` | Tab icon; keyboard button uses `lu-keyboard` |
| `i-help` | Help | `lu-circle-question-mark` | Header action |
| `i-img` | Photos, image | `lu-image` | Media rows |
| `i-kb` | Keyboard | `lu-keyboard` | Remote and chat |
| `i-key` | API key | `lu-key-round` | Provider setup |
| `i-list` | List view | `lu-list` | Library view switch |
| `i-lock` | Lock, privacy | `lu-lock` | Security rows |
| `i-mic` | Microphone, recorder | `lu-mic` | Level pulse only while recording |
| `i-moon` | Sleep, dark | `lu-moon` | Power actions |
| `i-msg` | Message, selected text | `lu-message-square` | Chat rows and share targets |
| `i-music` | Now playing | `lu-music` | Bob only if playing |
| `i-off` | Disconnected | `lu-wifi-off` | Check catalog; fallback static wifi-off |
| `i-pad` | Touchpad, tablet | `lu-tablet` | Remote and PC screen |
| `i-pause` | Pause | `lu-pause` | Media and recording |
| `i-pc` | Desktop PC | `lu-monitor` | Use Windows mark only when naming the OS |
| `i-phone` | This phone | `lu-smartphone` | Onboarding and mirror |
| `i-plus` | Add, new | `lu-plus` | Rotate 90 degrees when opening a menu |
| `i-power` | Power actions | `lu-power` | Destructive confirmation required |
| `i-qr` | Pair by QR | `lu-qr-code` | Pairing entry |
| `i-right` | Disclosure | `lu-chevron-right` | Rows |
| `i-ring` | Ring PC | `lu-bell-ring` | Only on press |
| `i-scan` | Scan document / PC | `lu-scan` | Scanner and pairing |
| `i-search` | Search | `lu-search` | Search routes |
| `i-send` | Send | `lu-send` | Composer and transfer |
| `i-shield` | Permissions, security | `lu-shield-check` | Privacy rows |
| `i-spark` | AI, Ask, Gemini | `lu-sparkles` | Use Gemini brand mark where Gemini is named |
| `i-stop` | Stop session | `lu-square` | Stop mirroring / sharing |
| `i-sun` | Appearance, light | `lu-sun` | Theme row |
| `i-sync` | Sync | `lu-refresh-cw` | Rotate only while syncing |
| `i-task` | Tasks | `lu-circle-check` | Tab icon; draw-on completion |
| `i-upload` | Send files | `lu-upload` | Transfer |
| `i-usb` | USB connection | `lu-usb` | Pairing fallback |
| `i-user` | Contact, account | `lu-user` | Contacts |
| `i-vol` | Volume, speaker | `lu-volume-2` | Audio routes |
| `i-wifi` | Wi-Fi | `lu-wifi` | Connection state |
| `i-x` | Close, remove | `lu-x` | Rotate 90 degrees only for dismiss |

If an id above is absent from the installed AnimateIcons version, keep the matching static Lucide
path from the export and do not substitute a different metaphor. Record the fallback in the phase
notes.

## 3. Brand and app marks

Use TheSVG slugs exactly. Icons marked "official" must keep their official colours and proportions.

| Product / app | TheSVG slug | Where it appears | Rule |
|---|---|---|---|
| Gemini | `gemini-google` | Setup, Done, Ask, Models, AI result labels | Official mark; label remains text |
| Google Drive | `google-drive` | Setup, Done, Drive step | Official mark |
| Microsoft To Do | `microsoft-todo` | Setup, Done, Tasks empty state | Official mark |
| Microsoft account | `microsoft` | To Do sign-in | Official mark |
| Composio | `composio` | Drive step | Small mark, not a hero |
| OpenAI | `openai` | Models, Ask model picker | Mono mark is acceptable on white |
| Claude | `claude` | Models | Official mark; label "Anthropic Claude models" |
| Anthropic | `anthropic` | Provider detail if needed | Do not use both Claude and Anthropic in one row |
| OpenRouter | `openrouter` | Models | Official mark |
| Groq | `groq` | Models | Official mark |
| Instagram | `instagram` | Library source badges, Reels | Small 14-16 px badge |
| WhatsApp | `whatsapp` | Alerts, Calls source | Small 14-16 px badge |
| Windows | `microsoft-windows` | Pair instructions, PC identity | Use instead of a generic monitor when the OS is named |
| Android | `android` | Phone identity, shortcuts | Use only when the OS is named |
| Steam | `steam` | Library wishlist / game | Optional source badge |
| YouTube | `youtube` | Library video source | Optional source badge |
| Spotify | `spotify` | Now playing if Spotify is identified | Optional source badge |
| Google Chrome | `google-chrome` | App windows when browser is Chrome | Only if the app is actually Chrome |
| Gmail | `gmail` | Message source if Gmail is identified | Only if the source is Gmail |
| Google Messages | `google-messages` | SMS/RCS messages | Only if the source is Google Messages |
| Google Calendar | `google-calendar` | Focus time / team sync | Optional |
| Notion | `notion` | Library source if a Notion page is saved | Optional |
| Figma | `figma` | Library source if a Figma file is saved | Optional |
| Slack | `slack` | Notifications if Slack is connected | Optional |
| Discord | `discord` | Notifications if Discord is connected | Optional |
| Telegram | `telegram` | Messages if Telegram is connected | Optional |

Rules:

- A brand mark identifies the source. It does not decorate a generic action.
- Do not use a brand mark for an unnamed app. "Chat app", "Gallery", "Music", "Notes", and
  "Browser" stay generic AnimateIcons glyphs unless the product is named.
- Do not imply partnership or endorsement. Keep the official mark unmodified and readable.
- Verify the licence on each TheSVG icon page. Brand-use marks require care.
- Keep third-party marks out of the app's own logo lockup.
- Never draw Google Drive, Gemini, Windows, or WhatsApp by hand.

## 4. React usage

Web and PWA:

```bash
npm install @animateicons/react
```

```tsx
import { BellRingIcon } from "@animateicons/react/lucide/bell-ring-icon"

export function AlertsButton() {
  return (
    <button aria-label="Notifications">
      <BellRingIcon size={20} color="currentColor" />
    </button>
  )
}
```

Next.js App Router: import from the per-icon file path, not the package barrel.

Controlled animation:

```tsx
"use client"

import { useRef } from "react"
import { BellIcon, type BellIconHandle } from "@animateicons/react/lucide/bell-icon"

export function RingRow() {
  const bell = useRef<BellIconHandle>(null)

  return (
    <button
      onMouseEnter={() => bell.current?.startAnimation()}
      onMouseLeave={() => bell.current?.stopAnimation()}
      onFocus={() => bell.current?.startAnimation()}
      onBlur={() => bell.current?.stopAnimation()}
    >
      <BellIcon ref={bell} size={18} />
      Ring PC
    </button>
  )
}
```

Props: `size`, `color`, `className`, `duration`, `isAnimated`, `onMouseEnter`, `onMouseLeave`,
`style`. Passing a ref disables self-hover and gives you control. The component respects
`prefers-reduced-motion`.

Copied icon:

```bash
npx animateicons add lu-bell-ring --dir src/components/icons --with-utils
```

Copied icons import `cn` from `@/lib/utils` unless you pass `--with-utils`. They need `motion` at
runtime. Keep the copied file as the source of truth; do not regenerate it per phase.

## 5. Native usage

React Native and Expo do not use `@animateicons/react`. Choose one:

1. Static SVG paths with `react-native-svg`, plus Reanimated press and state feedback.
2. A copied AnimateIcons component translated from DOM SVG to `react-native-svg`, with the motion
   values mapped to Reanimated.

Brand marks:

```bash
npm install @thesvg/react-native react-native-svg
```

```tsx
import { Github, Figma } from "@thesvg/react-native"

<Github size={24} />
<Figma size={32} color="#3b82f6" />
```

Do not put DOM-only `motion` into a native bundle. Do not use `<img>` for an icon that needs to
change colour; use the SVG component.

## 6. Sizing and optical rules

| Context | Box | Icon |
|---|---|---|
| Grouped row badge | 36 x 36, radius 18 | 18 px |
| Header action | 44 x 44, radius 22 | 20 px |
| Bottom tab | 44 x 44 | 22 px |
| Choice tile | 52 x 52, radius 16 | 26 px |
| Nav FAB | 56 x 56, radius 28 | 26 px |
| Landscape control | 48 x 48, radius 24 | 22 px |
| Inline source badge | 14-16 px | 14-16 px |

- Keep 1.8 px stroke. If a copied icon uses 2 px, adjust it to 1.8 for consistency.
- Align icons optically to the text baseline, not to the box centre, in mixed rows.
- A 1 px difference in icon size is visible. Use the table.
- Do not animate icon size on every hover. Press scale belongs to the button, not the glyph.
- Only one animated icon per row at rest. Hover can trigger the row's icon.
