import { Button as HouseButton, Input as HouseInput } from '../components/ui/bento/index.jsx'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Blocks } from 'lucide-react'
import Icon from '../components/Icon.jsx'
import BrandMark from '../components/BrandMark.jsx'
import ServiceIcon from '../components/ServiceIcon.jsx'
import SidePanel from '../components/SidePanel.jsx'
import Markdown from '../components/markdown/Markdown.jsx'
import ConfirmModal from '../components/ConfirmModal.jsx'
import ResponseActionBar from '../components/ResponseActionBar.jsx'
import SelectionActionMenu from '../components/SelectionActionMenu.jsx'
import ResponseEditor from '../components/ResponseEditor.jsx'
import ResponseArtifactBox from '../components/ResponseArtifactBox.jsx'
import ResponseMessageActions from '../components/ResponseMessageActions.jsx'
import ArtifactPanel from '../components/ArtifactPanel.jsx'
import SourcesSidePanel, { extractSourcesFromMessage } from '../components/SourcesSidePanel.jsx'
import TurnTrace from '../components/TurnTrace.jsx'
import TurnRail from '../components/TurnRail.jsx'
import { SmoothTextarea, FadeScrollArea } from '../components/ui/skiper/index.js'
import PlusMenu from '../components/PlusMenu.jsx'
import ModelMenu from '../components/ModelMenu.jsx'
import ContextPopover from '../components/ContextPopover.jsx'
import GuardMenu, { resolvePermissionMeta } from '../components/GuardMenu.jsx'
import ComposerStatusStrip from '../components/composer/ComposerStatusStrip.jsx'
import '../components/composer/Composer.css'
import MatrixLoader from '../components/MatrixLoader.jsx'
import { LoaderIcon } from '../components/LoaderIcon.jsx'
import { ModelRateLimitCard } from '../components/ui/apple/ModelRateLimitCard.jsx'
import { BlurredText } from '../components/arc/streaming-text/blurred-text'
import { useApp } from '../store.jsx'
import { api, copyText } from '../api.js'
import { useDismiss } from '../hooks/useDismiss.js'
import WidgetRenderer from '../components/widgets/WidgetRenderer.jsx'
import ComposioConnectCard, { extractComposioAuth } from '../components/ComposioConnectCard.jsx'
import ConnectorWaitCard from '../components/ConnectorWaitCard.jsx'
import { parseWidgetEnvelope, parseContentBlocks } from '../components/widgets/envelope.js'
import DocumentCardsTray from '../components/DocumentCardsTray.jsx'
import AiProviderIcon from '../components/AiProviderIcon.jsx'
import TerminalDrawer from '../components/TerminalDrawer.jsx'
import { safeStorage } from '../lib/storage.js'
import { MOD_LABEL } from '../keys.js'
import { motion, AnimatePresence } from 'framer-motion'
import { Blobatar } from "@blobatar/react"
import "blobatar/motion.css"
import ClaudeActivity from '../components/agents/claude-activity/ClaudeActivity.jsx'
import { TodoList } from '../components/agents/todo-list'
import ToolApprovalCard from '../components/agents/ToolApprovalCard.jsx'
import { ApprovalCard } from '../components/agents/approval-card/index.tsx'
import {
  MessageGroup,
  Message,
  MessageAvatar,
  MessageContent,
  MessageHeader,
  MessageFooter,
} from '../components/agents/message.tsx'
import {
  MessageBubble,
  MessageBubbleContent,
  MessageBubbleCollapsible,
} from '../components/agents/message-bubble.tsx'

/* The composer is the interface. Everything else — which skills are live, which
   connectors it may reach, what it remembers, where it may work — hangs off the
   + menu beside it or the palette above it, so the surface stays one field and
   a sentence. */

/* No provider is special. This used to name one, which made every other
   provider a second-class citizen of the composer's own defaulting. */

/* How long a turn may say nothing at all before this interface stops believing
   in it. Generous on purpose: a single tool call can take minutes and emit
   nothing while it does, and a watchdog that fires on slow work would be worse
   than the hang it replaces. It exists for the case the server can no longer
   report -- a loop wedged on a dead socket, which used to need a page reload. */
const SILENCE_LIMIT_MS = 180_000

// Kept identical to `planning.APPROVAL_MESSAGE` on the server, which is where
// the instruction it answers lives.
const PLAN_APPROVAL = 'Approved. Carry out the plan.'

// Step events belong to the plan being carried out, which is always the most
// recent one on screen -- an older card is a plan that was already finished or
// discarded, and moving its ticks would be a lie about what is running.
function markPlan(items, update) {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (items[i].kind === 'plan') {
      const next = items.slice()
      next[i] = update(items[i])
      return next
    }
  }
  return items
}


const QUICK_STARTS = [
  {
    id: 'todo',
    icon: 'user',
    accent: 'purple',
    title: 'Write a to-do list',
    subtitle: 'for a personal project or task',
    prompt: 'Write a detailed and structured to-do list for a personal project with priority levels and next action steps.',
  },
  {
    id: 'email',
    icon: 'mail',
    accent: 'amber',
    title: 'Generate an email',
    subtitle: 'to reply to a job offer',
    prompt: 'Generate a polished, professional email replying to a job offer, expressing enthusiasm and asking thoughtful questions about the team and timeline.',
  },
  {
    id: 'summarize',
    icon: 'chat',
    accent: 'teal',
    title: 'Summarize this article',
    subtitle: 'or text for me in one paragraph',
    prompt: 'Summarize the following topic or article in one concise, impactful paragraph covering the core insights.',
  },
  {
    id: 'technical',
    icon: 'code',
    accent: 'blue',
    title: 'How does AI work',
    subtitle: 'in a technical capacity',
    prompt: 'Explain how modern AI and large language models work in a technical capacity, explaining tokens, transformers, weights, and inference.',
  },
]

let idSeq = 0
const nextId = () => `item-${++idSeq}`

function buildRendered(items) {
  const out = []
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    if (it.kind !== 'assistant') { out.push(it); continue }
    const toolCalls = (it.callsRaw || []).filter((c) => {
      const n = c.function?.name ?? c.name
      return n !== 'ask_user' && n !== 'ask_question'
    }).map((c) => ({
      name: c.function?.name ?? c.name,
      arguments: c.function?.arguments ?? c.arguments,
      status: 'done',
    }))
    let j = i + 1
    while (j < items.length && items[j].kind === 'tool') {
      const t = items[j]
      if (t.name === 'ask_user' || t.name === 'ask_question') {
        j++
        continue
      }
      const slot = toolCalls.find((c) => c.name === t.name && c.content === undefined)
      if (slot) {
        slot.content = t.content
        slot.status = t.isError ? 'error' : 'done'
      } else {
        toolCalls.push({ name: t.name, arguments: t.arguments, content: t.content, status: t.isError ? 'error' : 'done' })
      }
      j++
    }
    out.push({ ...it, toolCalls })
    i = j - 1
  }
  return out
}

/* One trace per turn, not one per step.

   A turn that searches, reads, thinks, searches again and then answers arrives
   from the server as five assistant rows with reasoning between them. Rendered
   one at a time that was ten pieces of machinery stacked between the question
   and the answer -- `Thought for 1s`, `Worked for 1s`, `Thought for 4s`,
   `Worked for 1s` -- which is the build log this was meant to replace, only
   with nicer words on it.

   So a run of machinery folds into a single item: every tool call the turn made
   in order, and how long it spent thinking along the way. The answer follows
   it, once. */
export function extractXmlQuestions(text) {
  if (!text || typeof text !== 'string') return null
  if (!text.includes('<tool_call') && !text.includes('<function=ask_user') && !text.includes('<function=ask_question')) {
    return null
  }
  const match = text.match(/<tool_call>[\s\S]*?<function=(?:ask_user|ask_question)[\s\S]*?<parameter=questions>([\s\S]*?)<\/parameter>[\s\S]*?<\/function>[\s\S]*?<\/tool_call>/i)
    || text.match(/<function=(?:ask_user|ask_question)[\s\S]*?<parameter=questions>([\s\S]*?)<\/parameter>/i)
  if (!match) return null

  try {
    const questionsRaw = JSON.parse(match[1].trim())
    if (Array.isArray(questionsRaw) && questionsRaw.length > 0) {
      const cleanText = text
        .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, '')
        .replace(/<function=(?:ask_user|ask_question)[\s\S]*?<\/function>/gi, '')
        .trim()
      return {
        questions: questionsRaw,
        cleanText,
      }
    }
  } catch {}
  return null
}

function foldTraces(items) {
  /* `.trim()`, not just falsiness. A turn read back from the database has
     empty text on its tool-calling rows, but the same rows off the live stream
     arrive carrying a newline or two -- whatever the model emitted before it
     called the tool. Testing truthiness split one live turn into a trace per
     step while the identical turn reloaded from history folded into one. */
  /* `tool` as well as an assistant row carrying calls. `buildRendered` folds a
     turn's tool rows onto the assistant row *above* them, which is the shape a
     conversation has when it is read back from the database -- but live, the
     calls arrive with no assistant row between them at all, so they stay
     standalone. Leaving `tool` out of this test is what split one live turn
     into a trace per step while the same turn reloaded folded into one.

     `.trim()` for the same class of reason: a live tool-calling row arrives
     carrying whatever whitespace the model emitted before the call. */
  const isMachinery = (it) => (
    it.kind === 'reasoning'
    || it.kind === 'cost'
    || (it.kind === 'tool' && it.name !== 'ask_user' && it.name !== 'ask_question')
    || (it.kind === 'assistant' && ((it.toolCalls || []).filter((c) => c.name !== 'ask_user' && c.name !== 'ask_question').length > 0))
    || (it.kind === 'assistant' && !it.text?.trim() && (!it.toolCalls || it.toolCalls.length === 0))
  )
  /* A note is not machinery, but it does not end a run of it either. The
     provider-fallback lines -- "groq failed, answering with nvidia instead" --
     land between two tool steps, and treating them as a boundary split one
     turn's trace into four, which is what this fold exists to prevent. They
     come back out above the trace, in order. */
  const isAside = (it) => it.kind === 'note' || it.kind === 'memory'

  let list = items
  const out = []
  for (let i = 0; i < list.length; i += 1) {
    if (!isMachinery(list[i])) { out.push(list[i]); continue }

    /* One ordered list, not a list of thoughts and a list of calls. The turn
       thought, then searched, then thought about what it found, then searched
       again -- and rendering every thought above every call describes a turn
       that planned it all up front, which is not what happened. */
    const events = []
    const asides = []
    /* Asides seen since the last machinery item. They only belong to this run
       once more machinery follows them -- a note *after* the final tool call is
       not inside the run, and emitting it here as well as leaving it for the
       outer loop is what produced two children with the same key. */
    let pending = []
    let ms = 0
    let j = i
    let last = i
    while (j < list.length && (isMachinery(list[j]) || isAside(list[j]))) {
      const it = list[j]
      if (isAside(it)) { pending.push(it); j += 1; continue }
      for (const held of pending) asides.push(held)
      pending = []
      last = j
      if (it.kind === 'reasoning') {
        if (it.text) events.push({ type: 'thought', text: it.text })
        ms += it.ms || 0
      } else if (it.kind === 'cost') {
        // The server's own measurement of the turn, which beats summing the
        // stretches of reasoning we happened to see.
        ms = it.durationMs || ms
      } else if (it.kind === 'tool') {
        if (it.name !== 'ask_user' && it.name !== 'ask_question') {
          events.push({ type: 'tool', call: { name: it.name, arguments: it.arguments, content: it.content, status: it.isError ? 'error' : 'done' } })
        }
      } else {
        if (it.text?.trim()) events.push({ type: 'thought', text: it.text.trim() })
        for (const c of (it.toolCalls || [])) {
          if (c.name !== 'ask_user' && c.name !== 'ask_question') {
            events.push({ type: 'tool', call: c })
          }
        }
      }
      j += 1
    }
    // Trailing asides belong after the trace, not inside the run.
    j = last + 1

    /* The turn's last assistant row usually carries both the final tool calls
       and the text that concludes the turn. Those calls belong to the trace;
       the text does not, so the row stays and only its calls are lifted. */
    const next = list[j]
    if (next && next.kind === 'assistant' && next.text) {
      list = list.slice()
      const extraCalls = []
      for (const c of (next.toolCalls || [])) {
        if (c.name !== 'ask_user' && c.name !== 'ask_question') {
          extraCalls.push({ type: 'tool', call: c })
        }
      }
      const allEvents = [...events, ...(next.traceEvents || []), ...extraCalls]
      const seen = new Set()
      const combinedEvents = []
      for (const ev of allEvents) {
        const callObj = ev.call || ev
        const key = ev.type === 'thought'
          ? `thought:${ev.text}`
          : `tool:${callObj.name}:${JSON.stringify(callObj.arguments || {})}`
        if (!seen.has(key)) {
          seen.add(key)
          combinedEvents.push(ev)
        }
      }
      list[j] = {
        ...next,
        toolCalls: [],
        traceEvents: combinedEvents.length ? combinedEvents : undefined,
        traceMs: ms || next.traceMs || next.ms,
      }
    } else if (events.length) {
      const hasTools = events.some((e) => e.type === 'tool' || e.call)
      if (hasTools) {
        out.push({ kind: 'trace', id: `trace-${list[i].id}`, events, ms })
      } else {
        const thoughtTexts = events.filter((e) => e.type === 'thought').map((e) => e.text).filter(Boolean)
        const uniqueThoughts = []
        for (const t of thoughtTexts) {
          const trimmed = t.trim()
          if (!trimmed) continue
          if (uniqueThoughts.some((u) => u === trimmed || u.includes(trimmed))) continue
          const subIdx = uniqueThoughts.findIndex((u) => trimmed.includes(u))
          if (subIdx !== -1) {
            uniqueThoughts[subIdx] = trimmed
          } else {
            uniqueThoughts.push(trimmed)
          }
        }
        const thoughtText = uniqueThoughts.join('\n\n')
        if (thoughtText) {
          out.push({ kind: 'reasoning', id: `reasoning-${list[i].id}`, text: thoughtText, ms })
        }
      }
    }
    i = j - 1
  }

  // Consolidate any adjacent reasoning blocks so no duplicate thinking appears
  const consolidated = []
  for (let k = 0; k < out.length; k++) {
    const cur = out[k]
    const prev = consolidated[consolidated.length - 1]
    if (prev && prev.kind === 'reasoning' && cur.kind === 'reasoning') {
      const mergedText = prev.text === cur.text || prev.text.includes(cur.text)
        ? prev.text
        : cur.text.includes(prev.text)
          ? cur.text
          : `${prev.text}\n\n${cur.text}`
      consolidated[consolidated.length - 1] = {
        ...prev,
        text: mergedText,
        ms: Math.max(prev.ms || 0, cur.ms || 0),
      }
    } else {
      consolidated.push(cur)
    }
  }
  return consolidated
}

export function stripLeakedToolMarkup(text) {
  if (!text || typeof text !== 'string') return text ?? ''
  if (
    !text.includes('<|tool_call:') &&
    !text.includes('<|tool_arg:') &&
    !text.includes('<tool_call') &&
    !text.includes('<function=')
  ) {
    return text
  }
  return text
    .replace(/<\|tool_call:start\|>[\s\S]*?(?:<\|tool_call:end\|>|$)/g, '')
    .replace(/<\|tool_arg:start\|>[\s\S]*?(?:<\|tool_arg:end\|>|$)/g, '')
    .replace(/<\|(?:tool_call|tool_arg):(?:start|value|end)\|>/g, '')
    .replace(/<tool_call>[\s\S]*?(?:<\/tool_call>|$)/gi, '')
    .replace(/<function=[^>]+>[\s\S]*?(?:<\/function>|$)/gi, '')
    .trim()
}

function historyToItems(rows) {
  return rows.flatMap((m) => {
    // `rowId` is the database id, which is what a pin is written against.
    // Streamed items have none until the transcript is read back, which is why
    // pinning is offered on stored messages and not on one still arriving.
    if (m.role === 'user') {
      return [{ id: nextId(), rowId: m.id, kind: 'user', text: m.content, pinned: Boolean(m.pinned) }]
    }
    if (m.role === 'assistant') {
      // Check if message content contains XML tool calls that leaked as text
      const xmlAsk = extractXmlQuestions(m.content ?? '')
      if (xmlAsk) {
        const outItems = []
        if (xmlAsk.cleanText) {
          outItems.push({
            id: nextId(),
            rowId: m.id,
            kind: 'assistant',
            text: xmlAsk.cleanText,
            pinned: Boolean(m.pinned),
            callsRaw: [],
          })
        }
        outItems.push({
          id: nextId(),
          rowId: m.id,
          kind: 'question',
          askId: `xml-${m.id}`,
          questions: xmlAsk.questions,
          settled: null,
        })
        return outItems
      }

      const cleanContent = stripLeakedToolMarkup(m.content ?? '')

      // A widget was persisted as a fenced block in its own message, because
      // the message table has no column for one. This is what rebuilds it when
      // the conversation is reopened; `null` for every ordinary answer.
      const widget = parseWidgetEnvelope(cleanContent)
      const blocks = parseContentBlocks(cleanContent)
      return [{
        id: nextId(),
        rowId: m.id,
        kind: 'assistant',
        text: widget ? '' : cleanContent,
        widget,
        blocks,
        pinned: Boolean(m.pinned),
        callsRaw: Array.isArray(m.tool_calls) ? m.tool_calls : [],
      }]
    }

    if (m.role === 'tool') {
      if (m.tool_name === 'ask_user' || m.tool_name === 'ask_question') {
        return []
      }
      const toolItem = {
        id: nextId(),
        kind: 'tool',
        name: m.tool_name ?? 'tool',
        arguments: {},
        content: m.content ?? '',
        isError: Boolean(m.is_error),
      }
      const blocks = parseContentBlocks(m.content ?? '')
      const widgetBlock = blocks.find((b) => b.type === 'widget')
      if (widgetBlock) {
        return [
          toolItem,
          {
            id: nextId(),
            rowId: m.id,
            kind: 'assistant',
            text: '',
            widget: widgetBlock.widget,
            blocks: [widgetBlock],
            callsRaw: [],
          },
        ]
      }
      return [toolItem]
    }
    return []
  })
}

function CopyButton({ text, label = 'Copy' }) {
  const [done, setDone] = useState(false)
  if (!text) return null
  return (
    <HouseButton
      type="button"
      className="msg-copy"
      title={label}
      aria-label={label}
      onClick={async () => {
        setDone(await copyText(text) ? 'ok' : 'no')
        setTimeout(() => setDone(false), 1500)
      }}
    >
      <Icon name={done === 'ok' ? 'check' : done === 'no' ? 'x' : 'copy'} size={13} />
    </HouseButton>
  )
}

/* The chain of thought is not the answer, and rendering it as one would be a
   lie about what the model committed to.

   It streams in its own panel while it is happening, because watching it arrive
   is the whole value of having it -- a collapsed block that says "thinking" for
   forty seconds tells you nothing about whether the model is on the right track
   -- and it folds itself away the moment the answer starts, where it stays one
   click from being read again. Opening or closing it by hand wins from then on:
   someone reading the thinking does not want it shutting on them. */
function Reasoning({ text, live, ms }) {
  if (!text) return null
  return (
    <ClaudeActivity
      events={[{ type: 'thought', text }]}
      running={Boolean(live)}
      ms={ms}
    />
  )
}

function PinButton({ item, onPin }) {
  if (!item.rowId) return null
  return (
    <HouseButton
      type="button"
      className={`msg-pin${item.pinned ? ' is-pinned' : ''}`}
      title={item.pinned ? 'Unpin' : 'Pin this message'}
      aria-label={item.pinned ? `Unpin ${item.kind} message` : `Pin ${item.kind} message`}
      aria-pressed={item.pinned}
      onClick={() => onPin(item, !item.pinned)}
    >
      <Icon name="pin" size={13} weight={item.pinned ? 'fill' : 'regular'} />
    </HouseButton>
  )
}

/* What each named state is called on screen. The set is closed on the server
   (`director.STATUSES`), so a label missing here means a state was added
   without deciding what to call it -- which is why the fallback is the raw
   name rather than a shrug. */
const STATUS_LABELS = {
  starting: 'Starting up',
  retrieving: 'Searching your notes',
  recalling: 'Recalling',
  thinking: 'Thinking',
  planning: 'Planning',
  generating: 'Writing',
  tool: 'Running',
  connector: 'Using',
  retrying: 'Continuing',
  reconnecting: 'Reconnecting...',
  // The stream carrying an answer died and the same provider is being asked to
  // finish the sentence. Named for what the reader sees -- the answer they are
  // already reading, picking up again -- not for the failure behind it.
  resuming: 'Picking up where it stopped',
  switching: 'Switching provider',
  completed: 'Finishing',
  cancelled: 'Stopping',
  failed: 'Failed',
  // Suspended, not stalled. These are what the turn reports while it holds a
  // future on the far end of a gate or a question -- the one kind of silence
  // the reader can actually shorten, and so the one kind worth naming rather
  // than letting play as "Thinking".
  awaiting_approval: 'Waiting for your approval',
  awaiting_input: 'Waiting for your answer',
  awaiting_connection: 'Waiting on a connection',
}

function statusLabel(status) {
  if (!status) return 'Thinking'
  if (status.state === 'retrying') {
    if (status.provider) return `Retrying ${status.provider}...`
    if (status.message) return status.message
    return 'Retrying...'
  }
  if (status.state === 'switching') {
    return status.provider ? `Switching to ${status.provider}...` : 'Switching provider'
  }
  const base = STATUS_LABELS[status.state] || status.state
  if (status.state === 'connector' && status.server) return `${base} ${status.server}`
  if (status.state === 'tool' && status.tool) return `${base} ${status.tool}`
  return base
}

function formatDuration(ms) {
  const total = Math.round(ms / 1000)
  if (total < 60) return `${total}s`
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, '0')}s`
}

/* The plan, as steps you can act on.

   Plan mode used to prepend a sentence to the message and hope. The steps now
   arrive as a `plan` frame from a `submit_plan` tool call, and nothing that
   changes anything was even offered to the model during the turn that produced
   them -- the registry withheld it. So Approve is the first moment any of this
   could touch the machine. */
/* Where the executing turn has got to. `running` is the step the model said it
   was starting; `done` are the ones it said it finished. Both come from
   `begin_step` calls, never from guessing which tool belongs to which step. */
function stepClass(item, index) {
  const n = index + 1
  if (item.doneSteps?.includes(n)) return 'plan-step--done'
  if (item.runningStep === n) return 'plan-step--running'
  return ''
}

/* What a turn is for. Two modes, not a setting for how hard the model should
   think: wanting a better answer is a reason to pick a better model, which the
   model picker beside this already does. */
const MODES = [
  { id: 'chat', label: 'Chat', hint: 'Answer and act in one turn' },
  { id: 'plan', label: 'Plan', hint: 'Ask for the plan before anything is run' },
]

/* The sentinel for "none of your options". A label rather than a flag because
   it travels through the same pick/cursor machinery as a real option, and a
   second code path for one row is a second code path to keep in step. Chosen to
   be something no model would emit as an option label. */
const OTHER = '\u0000other'

/* The model asking, mid-turn, before it builds the wrong thing.

   One question on screen at a time with "1 of 2" beside it, rather than the
   whole set at once: a wall of questions is a form, and a form gets answered
   carelessly. The free-text row is always last and always present -- the
   options are the model's guesses at what was meant, and being unable to say
   "none of those" would make a wrong guess binding.

   Keyboard-first, because the composer has focus when this appears and making
   someone reach for the mouse to answer one question is the slowest possible
   version of a feature whose whole point is speed. Number keys pick, arrows
   move, Enter advances.

   The turn is suspended while this is open. Answering resumes it with
   everything it had already read still in context, which is why this is a card
   in the transcript and not a new message the user has to compose. */
const Msg = memo(function Msg({
  item, onPin, onApprovePlan, onDiscardPlan, onEditPlanStep, onAnswerQuestion, onDismissQuestion, onSettleConnection, busy, onOpenArtifact,
  onResume, setInput, textareaRef, minimalToolbar = false,
  conversationId, isEditing, onStartEdit, onCancelEdit, onSaveEdit, onOpenFullScreen, onRegenerate, onExportDocx, onBranchInNewChat, onViewSources,
  onRefer, onAskQuote,
}) {
  const msgRef = useRef(null)
  const role = item.kind

  if (role === 'question') {
    const questionInputs = (item.questions ?? []).map((q, idx) => ({
      id: q.id || `q-${idx}`,
      type: q.multi_select ? 'multiple' : 'single',
      prompt: q.question,
      header: q.header,
      required: q.required ?? true,
      options: (q.options || []).map((o, oIdx) => ({
        value: o.value || o.label || `opt-${oIdx}`,
        label: o.label,
        description: o.description,
      })),
    }))

    return (
      <div className="w-full my-2 flex justify-start">
        <ApprovalCard
          mode="questions"
          questions={questionInputs}
          settledAnswers={item.settled}
          disabled={busy && !item.askId}
          onSubmitQuestions={async (answersList) => {
            await onAnswerQuestion(item.askId, answersList)
          }}
          onDismissQuestions={() => onDismissQuestion?.(item.askId)}
        />
      </div>
    )
  }
  if (role === 'connection') {
    return (
      <div className="w-full my-2 flex justify-start">
        <ConnectorWaitCard
          waitId={item.waitId}
          toolkit={item.toolkit}
          service={item.service}
          settled={item.settled}
          /* The card owns the resolve POST; these callbacks are the transcript
             learning the outcome, so the live card can become its settled row. */
          onResolve={() => onSettleConnection?.(item.waitId, 'connected')}
          onDismiss={() => onSettleConnection?.(item.waitId, 'skipped')}
        />
      </div>
    )
  }
  if (role === 'plan') {
    return (
      <div className="w-full my-2 flex justify-start">
        <ApprovalCard
          mode="plan"
          planId={item.id}
          title="Plan"
          summary={item.summary}
          steps={item.steps}
          settledStatus={item.settled}
          disabled={busy}
          onApprovePlan={() => onApprovePlan?.(item.id)}
          onDiscardPlan={() => onDiscardPlan?.(item.id)}
          onEditPlanStep={(stepIdx, val) => onEditPlanStep?.(item.id, stepIdx, val)}
        />
      </div>
    )
  }
  if (role === 'cost') {
    return (
      <div className="msg-cost">
        {item.steps} step{item.steps === 1 ? '' : 's'} · {item.tools} tool{item.tools === 1 ? '' : 's'} · {formatDuration(item.durationMs)}
      </div>
    )
  }

  if (role === 'note') {
    const isRateLimit = item.tone === 'error' && (
      item.rateLimit ||
      item.text?.includes('429') ||
      item.text?.toLowerCase().includes('rate limit') ||
      item.text?.toLowerCase().includes('overloaded')
    )
    if (isRateLimit) {
      return (
        <ModelRateLimitCard
          model={item.model || ''}
          error={item.text}
          retryAfter={item.retryAfter || 24}
          fallbackModel="groq/llama-3.3-70b-versatile"
          onRetry={() => onRegenerate?.(item)}
          onSwitchFallback={(fallback) => onRegenerate?.(item, fallback)}
        />
      )
    }

    const cls = item.tone === 'guard'
      ? 'msg-note--guard'
      : item.tone === 'error' ? 'msg-note--error' : 'msg-note--warning'
    return (
      <div className={`msg-note ${cls}`}>
        <Icon name={item.tone === 'error' ? 'x' : 'info'} size={14} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1, minWidth: 0 }}>
          <span>{item.text}</span>
          {item.providerMessage && item.providerMessage !== item.text && (
            <span style={{ fontSize: 'var(--text-caption, 12.5px)', color: 'var(--text-dim)', fontFamily: 'var(--font-mono)', wordBreak: 'break-word' }}>
              {item.statusCode ? `[${item.statusCode}] ` : ''}{item.providerMessage}
            </span>
          )}
        </div>
        {/* Half an answer is already above this card, and the model can finish
            it from the transcript -- which is exactly what typing "continue"
            did. One button, in the place the failure is being read. */}
        {item.resumable && (
          <HouseButton
            type="button"
            className="btn btn--small msg-note-action"
            disabled={busy}
            onClick={() => onResume?.()}
          >
            {item.hasPartial ? 'Continue the answer' : 'Retry'}
          </HouseButton>
        )}
      </div>
    )
  }
  if (role === 'memory') {
    return (
      <div className="msg-note msg-note--warning">
        <Icon name="brain" size={14} />
        <span><strong style={{ fontWeight: 500 }}>remembered</strong> — {item.text}</span>
      </div>
    )
  }
  if (role === 'reasoning') return <Reasoning text={item.text} ms={item.ms} />
  if (role === 'trace') return <TurnTrace events={item.events} ms={item.ms} onOpenArtifact={onOpenArtifact} />
  // A tool call that never got folded into an assistant turn -- a turn that was
  // stopped, or history whose assistant row is missing. Still a line, not a card.
  if (role === 'tool') {
    const auth = extractComposioAuth(item.content, item.name)
    return (
      <div className="msg-tool-wrap">
        {auth && <ComposioConnectCard url={auth.url} app={auth.app} />}
        <TurnTrace events={[{ type: 'tool', call: { name: item.name, arguments: item.arguments, content: item.content, status: item.isError ? 'error' : 'done' } }]} />
      </div>
    )
  }
  if (role === 'assistant') {
    let auth = null
    if (item.toolCalls?.length) {
      for (const tc of item.toolCalls) {
        const found = extractComposioAuth(tc.content || tc.output || tc.result, tc.name)
        if (found) { auth = found; break }
      }
    }
    if (!auth && item.text) {
      auth = extractComposioAuth(item.text)
    }

    if (!item.text && item.toolCalls?.length) {
      return (
        <Message from="assistant" className={`msg msg-assistant${item.pinned ? ' is-pinned' : ''}`}>
          <MessageContent className="w-full max-w-full">
            {auth && <ComposioConnectCard url={auth.url} app={auth.app} />}
            <TurnTrace events={item.toolCalls.map((call) => ({ type: 'tool', call }))} onOpenArtifact={onOpenArtifact} />
          </MessageContent>
        </Message>
      )
    }

    const xmlAsk = extractXmlQuestions(item.text)
    if (xmlAsk) {
      const questionInputs = (xmlAsk.questions || []).map((q, idx) => ({
        id: q.id || `q-${idx}`,
        type: q.multi_select ? 'multiple' : 'single',
        prompt: q.question,
        header: q.header,
        required: q.required ?? true,
        options: (q.options || []).map((o, oIdx) => ({
          value: o.value || o.label || `opt-${oIdx}`,
          label: o.label,
          description: o.description,
        })),
      }))

      return (
        <Message from="assistant" className={`msg msg-assistant${item.pinned ? ' is-pinned' : ''}`}>
          <MessageContent className="w-full max-w-full">
            {auth && <ComposioConnectCard url={auth.url} app={auth.app} />}
            {xmlAsk.cleanText && (
              <div className="msg-body mb-3">
                <Markdown text={xmlAsk.cleanText} />
              </div>
            )}
            <div className="w-full my-2 flex justify-start">
              <ApprovalCard
                mode="questions"
                questions={questionInputs}
                disabled={busy}
                onSubmitQuestions={async (answersList) => {
                  onAnswerQuestion?.(`xml-${item.id || item.rowId || 'direct'}`, answersList)
                }}
              />
            </div>
          </MessageContent>
        </Message>
      )
    }

    const blocks = item.blocks || (item.text ? parseContentBlocks(item.text) : [])
    const hasWidgetBlock = blocks.some((b) => b.type === 'widget')

    return (
      <Message from="assistant" className={`msg msg-assistant${item.pinned ? ' is-pinned' : ''}`}>
        <MessageContent className="w-full max-w-full">
          {auth && <ComposioConnectCard url={auth.url} app={auth.app} />}
          {(() => {
            const traceEvents = item.traceEvents || (item.toolCalls?.length ? item.toolCalls.map((call) => ({ type: 'tool', call })) : [])
            const hasTrace = traceEvents.length > 0 || Boolean(item.reasoning) || Boolean(item.traceReasoning)
            return hasTrace ? (
              <TurnTrace
                events={traceEvents}
                reasoning={item.reasoning || item.traceReasoning}
                ms={item.traceMs || item.ms}
                onOpenArtifact={onOpenArtifact}
              />
            ) : null
          })()}
          <MessageBubble variant="ghost" className="w-full">
            <ResponseArtifactBox
              text={item.text}
              widget={item.widget}
              blocks={hasWidgetBlock ? blocks : null}
              item={item}
              minimalToolbar={minimalToolbar}
              conversationId={conversationId}
              isEditing={isEditing}
              onStartEdit={onStartEdit}
              onCancelEdit={onCancelEdit}
              onSaveEdit={onSaveEdit}
              onOpenFullScreen={onOpenFullScreen}
              onRegenerate={onRegenerate}
              onPin={onPin}
              onExportDocx={onExportDocx}
              onViewSources={() => onViewSources?.(item)}
              onBranchInNewChat={onBranchInNewChat}
              onFollowUp={(followUpText) => {
                setInput(followUpText)
                textareaRef.current?.focus()
              }}
              onRefer={onRefer}
              onAskQuote={onAskQuote}
            />
          </MessageBubble>
        </MessageContent>
      </Message>
    )

  }
  const timeStr = item.created_at || item.timestamp
    ? new Date(item.created_at || item.timestamp).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : null

  return (
    <Message from="user" className={`msg msg-user${item.pinned ? ' is-pinned' : ''}`}>
      <div className="msg-user-row">
        <MessageContent className="msg-user-content">
          <MessageBubble variant="solid" animateIn={true}>
            <MessageBubbleContent className="msg-body--plain">
              {item.text}
            </MessageBubbleContent>
          </MessageBubble>
          <div className="msg-user-meta">
            {timeStr && <span className="msg-time">{timeStr}</span>}
            <CopyButton text={item.text} label="Copy" />
            <HouseButton
              type="button"
              className="msg-action-btn"
              title="Edit message"
              aria-label="Edit message"
              onClick={() => { setInput(item.text); textareaRef.current?.focus() }}
            >
              <Icon name="edit" size={12} />
            </HouseButton>
            <PinButton item={item} onPin={onPin} />
          </div>
        </MessageContent>
        <MessageAvatar className="msg-user-avatar" title="That's you!">
          <Blobatar name="alain00" animate="hover" />
        </MessageAvatar>
      </div>
    </Message>
  )
})

/* What the answer cost to produce.

   Every tool call, every stretch of reasoning and the totals at the end. It
   used to run down the middle of the page between the question and the answer,
   which meant reading a conversation back meant scrolling past the build log
   of one. Here it sits beside the answer instead: still complete, still
   expandable, no longer in the way.

   Rendered through the shared SidePanel into the shell's slot, so the panel
   belongs to the workbench while its contents belong to whichever view is open. */
/* The panel holds documents, and nothing else.

   It used to hold the run: every tool call and stretch of reasoning, moved out
   of the transcript whenever there was room for them. Two things killed that.
   The trace is a folded line in the conversation now, so there is nothing left
   to get out of the way of -- and moving the machinery meant a turn whose whole
   output was a document showed an empty answer and no sign it had done
   anything, because the only record of the write had been filtered out of the
   chat and parked behind a tab. */
function ArtifactSide({
  artifacts, activeArtifact, onSelectArtifact, streamingArtifact, freshArtifact, onClose,
  expanded, onToggleExpand,
}) {
  const active = artifacts.find((a) => a.id === activeArtifact) || artifacts[artifacts.length - 1] || null
  return (
    <SidePanel
      title="Artifacts"
      eyebrow="Chat"
      count={artifacts.length}
      onClose={onClose}
      closeLabel="Hide the artifacts panel"
      footer={
        active && (
          <>
            <span className="mono">{active.language || active.media_type || 'text'}</span>
            {active.version > 1 && <span className="mono">v{active.version}</span>}
          </>
        )
      }
    >
      <ArtifactPanel
        artifacts={artifacts}
        activeId={activeArtifact}
        onSelect={onSelectArtifact}
        streamingId={streamingArtifact}
        freshId={freshArtifact}
        expanded={expanded}
        onToggleExpand={onToggleExpand}
      />
    </SidePanel>
  )
}

export function resolveModelContextWindow(modelId = '', provider = '') {
  const m = (modelId || '').toLowerCase()
  const p = (provider || '').toLowerCase()

  if (p === 'google' || m.includes('gemini')) {
    if (m.includes('1.5-pro') || m.includes('2.0-pro') || m.includes('2.5-pro')) {
      return 2097152 // 2M
    }
    return 1048576 // 1M tokens
  }

  if (p === 'anthropic' || m.includes('claude')) {
    return 200000 // 200K tokens
  }

  if (m.startsWith('o1') || m.startsWith('o3') || m.includes('-o1') || m.includes('-o3')) {
    return 200000 // 200K tokens
  }

  if (p === 'openai' || m.includes('gpt-4o')) {
    return 128000 // 128K tokens
  }

  if (m.includes('mistral-large') || m.includes('codestral') || m.includes('kimi') || m.includes('minimax-m2.5')) {
    return 262144 // 256K tokens
  }
  if (m.includes('minimax-text') || m.includes('text-01')) {
    return 1048576 // 1M tokens
  }

  if (p === 'deepseek' || m.includes('deepseek')) {
    return 65536 // 64K tokens
  }

  if (m.includes('32768') || m.includes('32k') || m.includes('qwen2.5-coder')) {
    return 32768
  }

  return 131072 // 128K default
}

export default function Chat() {
  const {
    health, refreshHealth, setView, setOverlay, toast, registerChat,
    conversations, refreshConvs, updateConversationOptimistic,
    setConversationTurnRunning,
    activeId, setActiveId, setRenaming,
    caps, setCapEnabled, refreshCaps, setCapabilitiesTab,
    workspace, setWorkspace, notify,
    panel, setPanel, compact, view,
    panelExpanded, setPanelExpanded, togglePanelExpanded,
    pendingPrompt, setPendingPrompt,
    defaultGuard, setDefaultGuard, defaultEffort, agentLoader,
    userProfile,
    terminalOpen, toggleTerminal,
  } = useApp()

  const [items, setItems] = useState([])
  // Why the transcript is empty, when it is empty because the fetch failed.
  const [loadError, setLoadError] = useState(null)
  const [turnState, setTurnState] = useState('idle')
  const [stopping, setStopping] = useState(false)
  const [liveTool, setLiveTool] = useState(null)
  const [liveStatus, setLiveStatus] = useState(null)
  const [liveBuffer, setLiveBuffer] = useState('')
  const [liveReasoning, setLiveReasoning] = useState('')
  const [pending, setPending] = useState([])
  const [elsewhere, setElsewhere] = useState([])
  const [activeTag, setActiveTag] = useState(null)
  const [activeGoal, setActiveGoal] = useState('')
  const [goalOpen, setGoalOpen] = useState(false)
  const [uploadingCount, setUploadingCount] = useState(0)
  const [uploadingFiles, setUploadingFiles] = useState([])
  const [composerDragOver, setComposerDragOver] = useState(false)
  const [micState, setMicState] = useState('idle') // 'idle' | 'recording' | 'transcribing'
  const mediaRecorderRef = useRef(null)
  const mediaChunksRef = useRef([])
  const goalInputRef = useRef(null)
  const [input, setInput] = useState('')
  const [quotedReference, setQuotedReference] = useState(null)

  const greeting = useMemo(() => {
    const hour = new Date().getHours()
    const timeOfDay = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
    const name = userProfile?.name
    return name ? `${timeOfDay}, ${name}` : timeOfDay
  }, [userProfile?.name])

  const heroGreeting = useMemo(() => {
    const hour = new Date().getHours()
    const period = hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening'
    const name = userProfile?.name?.trim()
    return name ? `${period} ${name}, ready to start a task?` : `${period}, ready to start a task?`
  }, [userProfile?.name])

  const suggestedActions = useMemo(() => [
    {
      id: 'whats-new',
      icon: 'sparkle',
      label: "What's new in Amethyst",
      action: () => {
        setInput('What are the latest features, capabilities, and updates in Amethyst?')
        textareaRef.current?.focus()
      },
    },
    {
      id: 'automate',
      icon: 'zap',
      label: 'How to automate with AI',
      action: () => {
        setInput('How can I automate tasks, scheduled workflows, and background agents in Amethyst?')
        textareaRef.current?.focus()
      },
    },
    {
      id: 'connect',
      icon: 'plug',
      label: 'Connect your apps for better answers',
      action: () => {
        setView('capabilities')
      },
    },
    {
      id: 'discover',
      icon: 'dots',
      label: 'Discover more',
      action: () => {
        setOverlay('palette')
      },
    },
  ], [setView, setOverlay])

  // A question handed in from the palette or the tray hotkey, waiting for the
  // composer to hold it. See `ask` below for why it cannot just call `send`.
  const [pendingAsk, setPendingAsk] = useState(null)
  /* Documents the agent wrote, keyed by id and in the order they opened. The
     stream has always carried these; nothing was listening. `streamingArtifact`
     is the one currently being written, which is what tells the panel to tail
     the end of the file instead of leaving the scroll where the reader put it. */
  const [artifacts, setArtifacts] = useState([])
  const [activeArtifact, setActiveArtifact] = useState(null)
  const [streamingArtifact, setStreamingArtifact] = useState(null)
  /* Which document this turn produced. Distinct from `streamingArtifact`, which
     is only true between `artifact_open` and `artifact_done` -- today the
     server knows the whole file before it dispatches the tool, so those two
     events land in the same React batch and the flag is false again by the time
     anything is painted. This one stays set until the next turn starts, and it
     is what tells the panel a document is new rather than being browsed. */
  const [freshArtifact, setFreshArtifact] = useState(null)

  useEffect(() => {
    if (pendingPrompt) {
      setInput(pendingPrompt)
      setPendingPrompt(null)
      setTimeout(() => {
        if (textareaRef.current) {
          textareaRef.current.focus()
          textareaRef.current.selectionStart = textareaRef.current.value.length
          textareaRef.current.selectionEnd = textareaRef.current.value.length
        }
      }, 50)
    }
  }, [pendingPrompt, setPendingPrompt])
  const [plusOpen, setPlusOpen] = useState(false)
  const [modelOpen, setModelOpen] = useState(false)
  const [draft, setDraft] = useState({ provider: '', model: '' })
  const [acItems, setAcItems] = useState([])
  const [acIndex, setAcIndex] = useState(0)
  const [attachments, setAttachments] = useState([])
  // Plan mode is a real instruction, not a mode flag: it is prepended to the
  // message so the model outlines the work before touching anything.
  /* `chat` answers and acts; `plan` hands back an approvable plan with
     mutating tools withheld. A boolean would do, but the field is what the
     backend takes and a third mode has been added before. */
  const [mode, setMode] = useState('chat')
  const guard = defaultGuard === 'full' ? 'full-access' : (defaultGuard || 'guard')
  const setGuard = useCallback((next) => {
    setDefaultGuard(next === 'full' ? 'full-access' : (next || 'guard'))
  }, [setDefaultGuard])
  const [effort, setEffort] = useState(defaultEffort || 'high')
  const [todosByCid, setTodosByCid] = useState({})
  const todos = activeId ? (todosByCid[activeId] ?? null) : null
  const updateTodosForCid = useCallback((cid, nextTodos) => {
    if (!cid) return
    setTodosByCid((prev) => {
      const hasItems = Boolean(nextTodos && Array.isArray(nextTodos.items) && nextTodos.items.length > 0)
      if (!hasItems) {
        if (!(cid in prev)) return prev
        const copy = { ...prev }
        delete copy[cid]
        return copy
      }
      return {
        ...prev,
        [cid]: {
          title: nextTodos.title || 'To-dos',
          items: nextTodos.items,
        },
      }
    })
  }, [])
  const [variantInfo, setVariantInfo] = useState(null)
  const [modelCaps, setModelCaps] = useState(null)
  const [guardOpen, setGuardOpen] = useState(false)
  const [contextOpen, setContextOpen] = useState(false)
  const [atBottom, setAtBottom] = useState(true)
  const [lastSent, setLastSent] = useState('')
  const [pinsOpen, setPinsOpen] = useState(true)
  const [queuedMessages, setQueuedMessages] = useState([])
  const [editingMessageId, setEditingMessageId] = useState(null)
  const [fullScreenMessage, setFullScreenMessage] = useState(null)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [inspectOpen, setInspectOpen] = useState(false)
  const inspectCardRef = useRef(null)
  const thoughtsStreamRef = useRef(null)

  useDismiss(inspectCardRef, inspectOpen, {
    onAway: () => setInspectOpen(false),
    onEscape: () => setInspectOpen(false),
  })

  useEffect(() => {
    if (turnState !== 'running') setInspectOpen(false)
  }, [turnState])

  useEffect(() => {
    if (inspectOpen && thoughtsStreamRef.current) {
      thoughtsStreamRef.current.scrollTop = thoughtsStreamRef.current.scrollHeight
    }
  }, [inspectOpen, liveReasoning])

  // Live stopwatch timer for running turn
  useEffect(() => {
    if (turnState !== 'running') {
      setElapsedMs(0)
      return
    }
    const start = Date.now()
    setElapsedMs(0)
    const timer = setInterval(() => {
      setElapsedMs(Date.now() - start)
    }, 100)
    return () => clearInterval(timer)
  }, [turnState])
  /* Health banners the user has waved away. Keyed by a signature of what the
     banner says, not just "hidden": a connector that starts failing for a new
     reason, or a different connector going down, is a new fact worth showing
     again. Persisted so a reload does not resurrect one the user already
     dismissed for a condition that has not changed. */
  const [dismissedBanners, setDismissedBanners] = useState(() => {
    try {
      const raw = safeStorage.getItem('amethyst.dismissed.v1')
      return new Set(JSON.parse(raw || '[]'))
    } catch {
      return new Set()
    }
  })
  const dismissBanner = useCallback((sig) => {
    setDismissedBanners((prev) => {
      const next = new Set(prev)
      next.add(sig)
      safeStorage.setItem('amethyst.dismissed.v1', JSON.stringify([...next]))
      return next
    })
  }, [])

  const scrollRef = useRef(null)
  const textareaRef = useRef(null)
  const fileRef = useRef(null)
  const acTimerRef = useRef(null)
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const itemsRef = useRef(items)
  itemsRef.current = items
  const liveRef = useRef({ buffer: '', reasoning: '', reasoningStart: 0, tool: null, status: null, turnEvents: [], completedReasoning: '', completedReasoningMs: 0, lastEventAt: 0 })
  // Per-conversation active & background turn sessions so switching conversations
  // or toggling between Chat and Home mode never cancels an active response.
  const turnsRef = useRef(new Map())
  const pendingAnchorRef = useRef(null)
  const prevPendingIdsRef = useRef('')
  const prevPromptItemIdsRef = useRef('')
  const runPollTimerRef = useRef(null)

  const providers = health?.providers ?? []
  const defaults = health?.provider_defaults ?? {}
  const active = conversations.find((c) => c.id === activeId)

  // Fetch variant info when the active conversation's model changes (or on initial load).
  useEffect(() => {
    const modelId = active?.model || ''
    if (!modelId) { setVariantInfo(null); return }
    let cancelled = false
    api.getVariant(modelId, activeId).then((info) => {
      if (cancelled) return
      setVariantInfo(info)
      // Set effort to the resolved default (includes session memory)
      setEffort(info.resolved || 'high')
    }).catch(() => { if (!cancelled) setVariantInfo(null) })
    return () => { cancelled = true }
  }, [active?.model, activeId])

  // What to use when nothing has been chosen: the house default if this machine
  // has it configured, otherwise whatever it does have.
  const fallbackProvider = providers[0]
  const draftProvider = draft.provider || fallbackProvider || ''
  const draftModel =
    draft.model || defaults[draftProvider] || ''

  const isGeminiChat = useMemo(() => {
    const p = (active?.provider ?? draftProvider ?? '').toLowerCase()
    const m = (active?.model ?? draftModel ?? '').toLowerCase()
    return p === 'google' || p === 'gemini' || m.includes('gemini')
  }, [active?.provider, active?.model, draftProvider, draftModel])

  const setBuffer = useCallback((t) => { liveRef.current.buffer = t; setLiveBuffer(t) }, [])
  const setTool = useCallback((t) => { liveRef.current.tool = t; setLiveTool(t) }, [])
  const setStatus = useCallback((next) => { liveRef.current.status = next; setLiveStatus(next) }, [])
  const setReasoning = useCallback((t) => { liveRef.current.reasoning = t; setLiveReasoning(t) }, [])

  const syncGlobalTurnFlag = useCallback(() => {
    let anyRunning = false
    for (const s of turnsRef.current.values()) {
      if (s.status === 'running') {
        anyRunning = true
        break
      }
    }
    window.__AMETHYST_TURN_ACTIVE = anyRunning
    return anyRunning
  }, [])

  const applySessionToVisible = useCallback((session) => {
    if (!session) return
    liveRef.current = {
      buffer: session.buffer,
      reasoning: session.reasoning,
      reasoningStart: session.reasoningStart,
      tool: session.tool,
      status: session.liveStatus,
      turnEvents: [...session.turnEvents],
      completedReasoning: session.completedReasoning,
      completedReasoningMs: session.completedReasoningMs,
      lastEventAt: session.lastEventAt,
    }
    itemsRef.current = session.items
    setItems(session.items)
    setTurnState(session.status)
    setStopping(session.stopping)
    setLiveTool(session.tool)
    setLiveStatus(session.liveStatus)
    setLiveBuffer(session.buffer)
    setLiveReasoning(session.reasoning)
    setPending(session.pending)
    setElsewhere(session.elsewhere)
  }, [])

  const mutateActiveItems = useCallback((updater) => {
    const cid = activeIdRef.current
    setItems((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      itemsRef.current = next
      if (cid) {
        const s = turnsRef.current.get(cid)
        if (s) s.items = next
      }
      return next
    })
  }, [])

  const stopBackgroundRunPoll = useCallback(() => {
    if (runPollTimerRef.current) {
      clearTimeout(runPollTimerRef.current)
      runPollTimerRef.current = null
    }
  }, [])

  /* Loading a transcript has three outcomes, and two of them used to render
     identically. A conversation with no rows and a conversation whose rows
     could not be fetched both ended as `items = []`, which draws the landing
     hero -- so opening either one from the history column looked like the
     click had bounced back to the front page. The error is kept so the
     transcript can say which of the three happened. */
  const loadMessages = useCallback(async (cid) => {
    stopBackgroundRunPoll()
    setLoadError(null)
    if (!cid) { itemsRef.current = []; setItems([]); return }
    try {
      const [rawMsgs, run] = await Promise.all([
        api.messages(cid),
        api.runState(cid).catch(() => null),
      ])
      if (activeIdRef.current !== cid || turnsRef.current.has(cid)) return
      updateTodosForCid(cid, run?.todos || null)
      const rows = historyToItems(rawMsgs)
      /* How the last turn ended, asked of the server rather than remembered.
         A turn whose process was killed wrote nothing here before -- it just
         stopped -- and one that failed with half an answer lost its "Continue
         the answer" button on reload, because the flag only ever existed on the
         terminal frame. The run row is the source of truth for both. */
      if (run?.resumable) {
        let errText = run.phase === 'interrupted'
          ? 'This turn stopped when AMETHYST did. The answer above is unfinished.'
          : run.error || 'This turn ended before it finished answering.'
        if (typeof errText === 'string' && errText.toLowerCase().includes('input stream')) {
          errText = 'The model stream was interrupted by the provider. Please try again.'
        }
        rows.push({
          id: nextId(),
          kind: 'note',
          tone: 'error',
          text: errText,
          resumable: true,
        })
      }
      itemsRef.current = rows
      setItems(rows)

      const activePhases = new Set([
        'preparing', 'reasoning', 'acting',
        'awaiting_approval', 'awaiting_input', 'awaiting_connection',
      ])
      if (run?.phase && activePhases.has(run.phase) && activeIdRef.current === cid && !turnsRef.current.has(cid)) {
        setStatus({ state: run.phase, tool: run.tool || undefined })
        setConversationTurnRunning(cid, true)
        const pollRun = async () => {
          if (activeIdRef.current !== cid || turnsRef.current.has(cid)) return
          const nextRun = await api.runState(cid).catch(() => null)
          if (activeIdRef.current !== cid || turnsRef.current.has(cid)) return
          if (nextRun?.todos) updateTodosForCid(cid, nextRun.todos)
          if (!nextRun || !activePhases.has(nextRun.phase)) {
            setStatus(null)
            setConversationTurnRunning(cid, false)
            await loadMessages(cid)
            refreshConvs()
            return
          }
          setStatus({ state: nextRun.phase, tool: nextRun.tool || undefined })
          const freshMsgs = await api.messages(cid).catch(() => null)
          if (freshMsgs && activeIdRef.current === cid && !turnsRef.current.has(cid)) {
            const nextRows = historyToItems(freshMsgs)
            itemsRef.current = nextRows
            setItems(nextRows)
          }
          runPollTimerRef.current = setTimeout(pollRun, 1500)
        }
        runPollTimerRef.current = setTimeout(pollRun, 1500)
      }
    } catch (err) {
      toast(err.message, 'bad')
      itemsRef.current = []
      setItems([])
      setLoadError(err.message)
    }
  }, [toast, stopBackgroundRunPoll, updateTodosForCid, setStatus, setConversationTurnRunning, refreshConvs])

  /* Artifacts from an earlier session. The stream fills these in as they are
     written, but a conversation reopened tomorrow has to fetch its own -- the
     list is metadata, so the content is read lazily, one document at a time, by
     the effect below. */
  const loadArtifacts = useCallback(async (cid) => {
    if (!cid) { setArtifacts([]); setActiveArtifact(null); return }
    try {
      const rows = await api.artifacts(cid)
      // Newest first from the server; oldest first here, so the panel's order
      // matches the order the conversation produced them in.
      const ordered = [...rows].reverse()
      setArtifacts(ordered)
      setActiveArtifact((id) => (ordered.some((a) => a.id === id) ? id : ordered[ordered.length - 1]?.id ?? null))
    } catch {
      // A conversation with no artifacts and a server that cannot say so look
      // the same from here, and neither is worth a toast over the transcript.
      setArtifacts([])
      setActiveArtifact(null)
    }
  }, [])

  // Content for whichever artifact is on screen, fetched once. `text` is
  // undefined for a row that came from the list and present for one that came
  // off the stream, which is exactly the test for "does this need reading".
  useEffect(() => {
    const row = artifacts.find((a) => a.id === activeArtifact)
    // Fetch if text is undefined (from list) or empty string (from artifact_open
    // before deltas arrived). Skip only if content is already loaded.
    if (!row || (row.text !== undefined && row.text !== '')) return undefined
    let live = true
    api.artifact(row.id)
      .then((full) => {
        if (!live) return
        setArtifacts((prev) => prev.map((a) => (
          a.id === full.id ? { ...a, text: full.content ?? '', missing: full.missing } : a
        )))
      })
      .catch((err) => {
        if (!live) return
        setArtifacts((prev) => prev.map((a) => (
          a.id === row.id ? { ...a, text: '', missing: err.message } : a
        )))
      })
    return () => { live = false }
  }, [activeArtifact, artifacts])

  const conversationsRef = useRef(conversations)
  conversationsRef.current = conversations
  const selectConversation = useCallback((cid) => {
    if (cid === activeIdRef.current) return
    setActiveId(cid)
  }, [setActiveId])

  const startFresh = useCallback(() => {
    setActiveId(null)
    itemsRef.current = []
    setItems([])
    setInput('')
    setTimeout(() => textareaRef.current?.focus(), 0)
  }, [setActiveId])

  // Switch between conversations freely without cancelling running turns.
  useEffect(() => {
    stopBackgroundRunPoll()
    if (!activeId) {
      liveRef.current = {
        buffer: '', reasoning: '', reasoningStart: 0, tool: null, status: null,
        turnEvents: [], completedReasoning: '', completedReasoningMs: 0, lastEventAt: 0,
      }
      itemsRef.current = []
      setItems([])
      setTurnState('idle')
      setStopping(false)
      setLiveTool(null)
      setLiveStatus(null)
      setLiveBuffer('')
      setLiveReasoning('')
      setPending([])
      setElsewhere([])
      loadArtifacts(null)
      return
    }
    const session = turnsRef.current.get(activeId)
    if (session) {
      applySessionToVisible(session)
      if (session.status === 'idle') {
        turnsRef.current.delete(activeId)
      }
      loadArtifacts(activeId)
      refreshCaps(activeId)
      return
    }
    liveRef.current = {
      buffer: '', reasoning: '', reasoningStart: 0, tool: null, status: null,
      turnEvents: [], completedReasoning: '', completedReasoningMs: 0, lastEventAt: 0,
    }
    setTurnState('idle')
    setStopping(false)
    setLiveTool(null)
    setLiveStatus(null)
    setLiveBuffer('')
    setLiveReasoning('')
    setPending([])
    setElsewhere([])
    loadMessages(activeId)
    loadArtifacts(activeId)
    refreshCaps(activeId)
  }, [activeId, applySessionToVisible, loadMessages, loadArtifacts, refreshCaps, stopBackgroundRunPoll])

  useEffect(() => () => stopBackgroundRunPoll(), [stopBackgroundRunPoll])

  const stopRef = useRef(null)

  const cycleEffort = useCallback(() => {
    if (!variantInfo?.supported?.length) return
    const levels = variantInfo.supported
    const current = effort || 'high'
    const idx = levels.indexOf(current)
    const next = levels[(idx + 1) % levels.length]
    setEffort(next)
    const mid = active?.model || ''
    if (activeId && mid) {
      api.setVariant(mid, next).catch(() => {})
    }
  }, [variantInfo, effort, activeId, active?.model])

  const notifyTurnDone = useCallback((cid, title, body) => {
    const conv = conversationsRef.current.find((c) => c.id === cid)
    const heading = conv?.title ? `${title} — ${conv.title}` : title
    notify(heading, body || '', () => { if (cid) selectConversation(cid) })
  }, [notify, selectConversation])

  const openTurn = useCallback(async (cid, message, mode = 'chat', files = [], opts = {}) => {
    const prev = turnsRef.current.get(cid)
    if (prev) {
      prev.superseded = true
      clearTimeout(prev.watchdog)
      clearTimeout(prev.fallbackTimer)
      prev.controller?.abort()
    }

    const controller = new AbortController()
    const baseItems = Array.isArray(opts.baseItems)
      ? opts.baseItems
      : (cid === activeIdRef.current ? itemsRef.current : [])

    const session = {
      cid,
      token: Date.now() + Math.random(),
      controller,
      superseded: false,
      status: 'running',
      stopping: false,
      settled: false,
      items: [...baseItems, { id: (opts.userItemId || nextId()), kind: 'user', text: message }],
      tool: null,
      liveStatus: null,
      buffer: '',
      reasoning: '',
      reasoningStart: 0,
      turnEvents: [],
      completedReasoning: '',
      completedReasoningMs: 0,
      lastEventAt: Date.now(),
      pending: [],
      elsewhere: [],
      watchdog: null,
      fallbackTimer: null,
    }
    turnsRef.current.set(cid, session)
    setConversationTurnRunning(cid, true)
    syncGlobalTurnFlag()

    const isCurrent = () => activeIdRef.current === cid && turnsRef.current.get(cid) === session

    const setSessionItems = (updater) => {
      const next = typeof updater === 'function' ? updater(session.items) : updater
      session.items = next
      if (isCurrent()) {
        itemsRef.current = next
        setItems(next)
      }
    }

    const setSessionTool = (t) => {
      session.tool = t
      if (isCurrent()) setTool(t)
    }

    const setSessionStatus = (st) => {
      session.liveStatus = st
      if (isCurrent()) setStatus(st)
    }

    const setSessionBuffer = (b) => {
      session.buffer = b
      if (isCurrent()) setBuffer(b)
    }

    const setSessionReasoning = (r) => {
      session.reasoning = r
      if (isCurrent()) setReasoning(r)
    }

    const pushSessionAssistant = () => {
      const r = session.reasoning || session.completedReasoning || ''
      const rMs = session.reasoningStart ? (Date.now() - session.reasoningStart) : (session.completedReasoningMs || 0)
      const events = session.turnEvents.length ? [...session.turnEvents] : []
      if (r && !events.some((e) => e.type === 'thought' && e.text === r)) {
        events.unshift({ type: 'thought', text: r, ms: rMs })
      }
      const cleanBuf = stripLeakedToolMarkup(session.buffer)
      if (cleanBuf) {
        setSessionItems((curr) => [...curr, {
          id: nextId(),
          kind: 'assistant',
          text: cleanBuf,
          callsRaw: [],
          traceEvents: events.length ? events : undefined,
          traceReasoning: r || undefined,
          traceMs: rMs || undefined,
        }])
        setSessionBuffer('')
      } else {
        if (session.buffer) setSessionBuffer('')
        if (events.length) {
          const hasTools = events.some((e) => e.type === 'tool' || e.call)
          if (hasTools) {
            setSessionItems((curr) => [...curr, { id: nextId(), kind: 'trace', events, ms: rMs }])
          } else if (r) {
            setSessionItems((curr) => [...curr, { id: nextId(), kind: 'reasoning', text: r, ms: rMs }])
          }
        }
      }
      session.reasoning = ''
      session.reasoningStart = 0
      session.turnEvents = []
      session.completedReasoning = ''
      session.completedReasoningMs = 0
      if (isCurrent()) {
        liveRef.current.turnEvents = []
        liveRef.current.completedReasoning = ''
        liveRef.current.completedReasoningMs = 0
        liveRef.current.reasoningStart = 0
        setReasoning('')
      }
    }

    const pushSessionNote = (tone, text, extras) => {
      pushSessionAssistant()
      setSessionItems((curr) => [...curr, { id: nextId(), kind: 'note', tone, text: text ?? '', ...extras }])
    }

    const settleSession = () => {
      session.settled = true
      pushSessionAssistant()
      setSessionTool(null)
      setSessionStatus(null)
      session.status = 'idle'
      session.stopping = false
      setConversationTurnRunning(cid, false)
      syncGlobalTurnFlag()
      if (isCurrent()) {
        setTurnState('idle')
        setStopping(false)
      }
      refreshConvs()
    }

    const finishSession = () => {
      clearTimeout(session.watchdog)
      clearTimeout(session.fallbackTimer)
      session.settled = true
      pushSessionAssistant()
      session.status = 'idle'
      session.stopping = false
      session.tool = null
      session.liveStatus = null
      session.pending = []
      session.elsewhere = []
      setConversationTurnRunning(cid, false)
      syncGlobalTurnFlag()
      if (isCurrent()) {
        setTurnState('idle')
        setStopping(false)
        setTool(null)
        setStatus(null)
        setPending([])
        setElsewhere([])
        turnsRef.current.delete(cid)
      }
      refreshConvs()
      refreshHealth()
      refreshCaps()
    }

    const handleSessionEvent = (evt) => {
      if (session.superseded) return
      session.lastEventAt = Date.now()
      if (isCurrent()) liveRef.current.lastEventAt = session.lastEventAt
      switch (evt.type) {
        case 'assistant_delta':
          if (session.reasoning) {
            const r = session.reasoning
            const rMs = session.reasoningStart ? Date.now() - session.reasoningStart : 0
            session.completedReasoning = r
            session.completedReasoningMs = rMs
            if (!session.turnEvents.some((e) => e.type === 'thought' && e.text === r)) {
              session.turnEvents.unshift({ type: 'thought', text: r, ms: rMs })
            }
            session.reasoning = ''
            session.reasoningStart = 0
            if (isCurrent()) {
              liveRef.current.completedReasoning = r
              liveRef.current.completedReasoningMs = rMs
              liveRef.current.turnEvents = [...session.turnEvents]
              liveRef.current.reasoning = ''
              liveRef.current.reasoningStart = 0
              setReasoning('')
            }
          }
          setSessionBuffer(session.buffer + (evt.text ?? ''))
          break
        case 'reasoning_delta':
          if (!session.reasoningStart) session.reasoningStart = Date.now()
          if (isCurrent() && !liveRef.current.reasoningStart) liveRef.current.reasoningStart = session.reasoningStart
          setSessionReasoning(session.reasoning + (evt.text ?? ''))
          break
        case 'assistant_text':
          setSessionBuffer(stripLeakedToolMarkup(evt.text ?? ''))
          break
        case 'todos':
          updateTodosForCid(cid, {
            title: evt.title || 'To-dos',
            items: Array.isArray(evt.items) ? evt.items : [],
          })
          break
        case 'widget': {
          pushSessionAssistant()
          const textContent = evt.text || ''
          const blocks = textContent ? parseContentBlocks(textContent) : []
          setSessionItems((curr) => [...curr, {
            id: nextId(),
            kind: 'assistant',
            text: textContent,
            widget: evt.widget,
            blocks: blocks.length > 0 ? blocks : undefined,
            callsRaw: [],
          }])
          break
        }
        case 'tool_call':
          if (session.buffer) {
            pushSessionAssistant()
          }
          if (evt.name !== 'ask_user' && evt.name !== 'ask_question') {
            setSessionTool({ name: evt.name, arguments: evt.arguments ?? {}, status: 'running' })
          }
          break
        case 'tool_result': {
          const t = session.tool
          if (evt.name !== 'ask_user' && evt.name !== 'ask_question' && t?.name !== 'ask_user' && t?.name !== 'ask_question') {
            const toolName = t?.name ?? evt.name
            const toolArgs = t?.arguments ?? {}
            const isError = Boolean(evt.is_error)
            const toolContent = evt.content ?? ''

            session.turnEvents.push({
              type: 'tool',
              call: {
                name: toolName,
                arguments: toolArgs,
                content: toolContent,
                status: isError ? 'error' : 'done',
              },
              status: isError ? 'error' : 'done',
            })
            if (isCurrent()) {
              liveRef.current.turnEvents = [...session.turnEvents]
            }

            const auth = extractComposioAuth(toolContent, toolName)
            if (auth) {
              setSessionItems((curr) => [...curr, {
                id: nextId(),
                kind: 'tool',
                name: toolName,
                arguments: toolArgs,
                content: toolContent,
                isError,
              }])
            }
          }
          setSessionTool(null)
          break
        }
        case 'question_required':
          pushSessionAssistant()
          setSessionStatus({ state: 'awaiting_input' })
          setSessionItems((curr) => (curr.some((it) => it.askId === evt.id) ? curr : [...curr, {
            id: nextId(),
            kind: 'question',
            askId: evt.id,
            questions: evt.questions ?? [],
            settled: null,
          }]))
          break
        case 'question_settled':
          setSessionItems((curr) => curr.map((it) => (
            it.askId === evt.id && !it.settled ? { ...it, settled: (evt.answers && evt.answers.length > 0) ? evt.answers : (it.settled || []) } : it
          )))
          setSessionStatus(null)
          break
        case 'confirmation_required': {
          setSessionStatus({ state: 'awaiting_approval' })
          const req = {
            id: evt.request_id,
            tool_name: evt.tool_name,
            operation_key: evt.operation_key,
            risk: evt.risk,
            reason: evt.reason,
            arguments: evt.arguments ?? {},
          }
          if (!session.pending.some((x) => x.id === evt.request_id)) {
            session.pending = [...session.pending, req]
          }
          if (isCurrent()) {
            setPending(session.pending)
          }
          break
        }
        case 'connection_required':
          setSessionStatus({ state: 'awaiting_connection' })
          setSessionItems((curr) => (curr.some((it) => it.waitId === evt.wait_id) ? curr : [...curr, {
            id: nextId(),
            kind: 'connection',
            waitId: evt.wait_id,
            toolkit: evt.toolkit,
            service: evt.service,
            settled: null,
          }]))
          break
        case 'memory': {
          const created = evt.created ?? []
          const superseded = evt.superseded ?? []
          const parts = []
          if (created.length) parts.push(created.join(' · '))
          if (superseded.length) parts.push(`${superseded.length} retired`)
          setSessionItems((curr) => [...curr, { id: nextId(), kind: 'memory', text: parts.join(' — ') }])
          break
        }
        case 'plan':
          pushSessionAssistant()
          setSessionItems((curr) => [...curr, {
            id: nextId(),
            kind: 'plan',
            summary: evt.summary ?? '',
            steps: evt.steps ?? [],
            settled: false,
          }])
          break
        case 'status':
          setSessionStatus(evt.state ? { state: evt.state, tool: evt.tool, server: evt.server, provider: evt.provider, message: evt.message } : null)
          break
        case 'step_started':
          setSessionItems((curr) => markPlan(curr, (plan) => ({ ...plan, runningStep: evt.number })))
          break
        case 'step_done':
          setSessionItems((curr) => markPlan(curr, (plan) => ({
            ...plan,
            runningStep: plan.runningStep === evt.number ? null : plan.runningStep,
            doneSteps: [...(plan.doneSteps ?? []), evt.number],
          })))
          break
        case 'done': {
          const cleanDone = stripLeakedToolMarkup(evt.text ?? '')
          if (cleanDone) {
            setSessionItems((curr) => {
              const last = curr[curr.length - 1]
              if (last && last.kind === 'assistant' && (!last.text || !last.blocks?.length)) {
                const blocks = parseContentBlocks(cleanDone)
                return [
                  ...curr.slice(0, -1),
                  {
                    ...last,
                    text: cleanDone,
                    blocks: blocks.length > 0 ? blocks : last.blocks,
                    widget: last.widget || parseWidgetEnvelope(cleanDone),
                  },
                ]
              }
              return curr
            })
          }
          if (evt.duration_ms != null) {
            setSessionItems((curr) => [...curr, {
              id: nextId(),
              kind: 'cost',
              steps: evt.steps ?? evt.iterations ?? 0,
              tools: evt.tools ?? 0,
              durationMs: evt.duration_ms,
            }])
          }
          if (evt.provider && evt.model) {
            refreshConvs()
          }
          notifyTurnDone(cid, 'Reply ready', parseWidgetEnvelope(cleanDone) ? 'An interactive answer is ready.' : cleanDone)
          settleSession()
          break
        }
        case 'guard':
          pushSessionNote('guard', evt.reason)
          notifyTurnDone(cid, 'Turn stopped', evt.reason)
          settleSession()
          break
        case 'error': {
          const errMessage = evt.message || 'The model connection was interrupted. Please try again.'
          pushSessionNote('error', errMessage, {
            resumable: Boolean(evt.resumable),
            hasPartial: Boolean(evt.has_partial),
            statusCode: evt.status_code,
            provider: evt.provider,
            providerMessage: evt.provider_message,
          })
          notifyTurnDone(cid, 'Turn failed', errMessage)
          settleSession()
          break
        }
        case 'warning':
          pushSessionNote('warning', evt.message)
          break
        case 'ping': {
          const held = evt.waiting_on
            ? {
                state:
                  evt.waiting_on === 'approval' ? 'awaiting_approval'
                    : evt.waiting_on === 'connection' ? 'awaiting_connection'
                      : 'awaiting_input',
              }
            : null
          const now = session.liveStatus
          if (held) setSessionStatus(held)
          else if (now && (now.state === 'awaiting_approval' || now.state === 'awaiting_input' || now.state === 'awaiting_connection')) setSessionStatus(null)
          break
        }
        case 'artifact_open': {
          if (!isCurrent()) break
          const opened = {
            id: evt.id,
            path: evt.path,
            title: evt.title,
            media_type: evt.media_type,
            language: evt.language,
            text: '',
            version: 1,
            bytes: 0,
          }
          setArtifacts((curr) => {
            const at = curr.findIndex((a) => a.id === evt.id)
            if (at === -1) return [...curr, opened]
            const next = [...curr]
            next[at] = {
              ...next[at],
              ...opened,
              text: next[at].text ?? opened.text,
              version: next[at].version,
            }
            return next
          })
          setActiveArtifact(evt.id)
          setStreamingArtifact(evt.id)
          setFreshArtifact(evt.id)
          setPanel(true)
          break
        }
        case 'artifact_delta':
          if (!isCurrent()) break
          setArtifacts((curr) => curr.map((a) => (
            a.id === evt.id ? { ...a, text: (a.text ?? '') + (evt.text ?? '') } : a
          )))
          break
        case 'artifact_done':
          if (!isCurrent()) break
          setArtifacts((curr) => curr.map((a) => (
            a.id === evt.id
              ? {
                  ...a,
                  bytes: evt.bytes ?? (a.text ?? '').length,
                  version: evt.version || a.version,
                  error: evt.is_error ? (evt.message || 'The file was not written') : null,
                  is_error: Boolean(evt.is_error),
                }
              : a
          )))
          setStreamingArtifact((id) => (id === evt.id ? null : id))
          if (evt.is_error) {
            setFreshArtifact((id) => (id === evt.id ? null : id))
          }
          break
        default:
          console.warn('[amethyst] unhandled turn frame', evt.type, evt) // eslint-disable-line no-console
          break
      }
    }

    if (isCurrent()) {
      applySessionToVisible(session)
      setAtBottom(true)
    }

    const beat = (evt) => {
      clearTimeout(session.watchdog)
      const now = session.liveStatus
      if (now?.state === 'awaiting_approval' || now?.state === 'awaiting_input' || now?.state === 'awaiting_connection' || evt?.waiting_on) {
        return
      }
      session.watchdog = setTimeout(() => {
        if (session.superseded || session.settled) return
        pushSessionNote('error', `No response from the server for ${SILENCE_LIMIT_MS / 1000}s. The connection is closed and the turn stops with it; reload to see where it got.`)
        session.settled = true
        session.status = 'idle'
        session.stopping = false
        setConversationTurnRunning(cid, false)
        syncGlobalTurnFlag()
        if (isCurrent()) {
          setTurnState('idle')
          setStopping(false)
        }
        controller.abort()
      }, SILENCE_LIMIT_MS)
    }
    beat()

    const activeTurnPhases = new Set([
      'preparing', 'reasoning', 'acting',
      'awaiting_approval', 'awaiting_input', 'awaiting_connection',
    ])
    const userItemId = session.items[session.items.length - 1]?.id
    let seenNonPingFrames = 0
    const trackedOnEvent = (evt) => {
      if (evt && evt.type !== 'ping') seenNonPingFrames += 1
      beat(evt)
      handleSessionEvent(evt)
    }

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

    const syncCompletedFromServer = async (run) => {
      try {
        const freshMsgs = await api.messages(cid)
        if (session.superseded) return
        if (run?.todos) updateTodosForCid(cid, run.todos)
        const rows = historyToItems(freshMsgs)
        if (run?.resumable) {
          let errText = run.phase === 'interrupted'
            ? 'This turn stopped when AMETHYST did. The answer above is unfinished.'
            : run.error || 'This turn ended before it finished answering.'
          if (typeof errText === 'string' && errText.toLowerCase().includes('input stream')) {
            errText = 'The model stream was interrupted by the provider. Please try again.'
          }
          rows.push({ id: nextId(), kind: 'note', tone: 'error', text: errText, resumable: true })
        }
        setSessionItems(rows)
      } catch {
        /* ignore reload error */
      }
    }

    const reconcileServerTurn = async ({ initial409 = false, origError }) => {
      let afterCursor = seenNonPingFrames
      if (initial409) {
        // Server rejected duplicate start because turn is already running:
        // remove optimistic duplicate message, sync persisted items, and tail live events.
        setSessionItems((curr) => curr.filter((it) => it.id !== userItemId).map((it) => (it.resumable ? { ...it, resumable: false } : it)))
        const run0 = await api.runState(cid).catch(() => null)
        await syncCompletedFromServer(run0)
        afterCursor = -1
      }

      for (let attempt = 0; attempt < 6; attempt += 1) {
        if (session.superseded || session.settled || controller.signal.aborted) return
        try {
          if (attempt > 0) await sleep(Math.min(400 * attempt, 1600))
          await api.attachTurnStream({
            conversationId: cid,
            after: attempt === 0 ? afterCursor : seenNonPingFrames,
            onEvent: (evt) => {
              if (afterCursor < 0 && evt && evt.type !== 'ping') {
                afterCursor = 0
              }
              trackedOnEvent(evt)
            },
            signal: controller.signal,
          })
          if (session.settled) return
          const runAfter = await api.runState(cid).catch(() => null)
          if (runAfter?.phase === 'completed') {
            await syncCompletedFromServer(runAfter)
            session.settled = true
            return
          }
          if (!runAfter || !activeTurnPhases.has(runAfter.phase)) break
        } catch (reErr) {
          if (reErr.name === 'AbortError' || controller.signal.aborted || session.superseded) return
          if (reErr.status === 404) break
        }
      }

      // If SSE attach ended without a terminal frame (e.g. finished in between or tunnel still dropping),
      // keep syncing via runState until the server-side turn genuinely settles.
      while (!session.superseded && !session.settled && !controller.signal.aborted) {
        const latestRun = await api.runState(cid).catch(() => null)
        if (!latestRun) break
        if (latestRun.todos) updateTodosForCid(cid, latestRun.todos)
        if (activeTurnPhases.has(latestRun.phase)) {
          setSessionStatus({ state: latestRun.phase, tool: latestRun.tool || undefined })
          try {
            const freshMsgs = await api.messages(cid)
            if (!session.superseded && Array.isArray(freshMsgs)) {
              setSessionItems(historyToItems(freshMsgs))
            }
          } catch { /* ignore transient poll read error */ }
          await sleep(1400)
          continue
        }
        if (latestRun.phase === 'completed') {
          await syncCompletedFromServer(latestRun)
          session.settled = true
          return
        }
        await syncCompletedFromServer(latestRun)
        if (!latestRun.resumable) {
          pushSessionNote('error', latestRun.error || origError?.message || 'This turn ended before finishing.')
        }
        session.settled = true
        return
      }

      if (!session.settled && !session.superseded && !controller.signal.aborted) {
        let errMsg = origError?.message || ''
        const low = typeof errMsg === 'string' ? errMsg.toLowerCase() : ''
        if (low.includes('input stream')) {
          pushSessionNote('error', 'The model stream was interrupted by the provider. Please try again.', {
            resumable: true,
            hasPartial: Boolean(session.buffer || session.turnEvents.length > 0),
          })
        } else if (low.includes('network error') || low.includes('networkerror')) {
          pushSessionNote('warning', 'The connection to the server was lost. Reopen this conversation in a moment to see the finished response.', {
            hasPartial: Boolean(session.buffer || session.turnEvents.length > 0),
          })
        } else {
          pushSessionNote('error', errMsg || 'Something went wrong with this turn.')
        }
        session.settled = true
      }
    }

    try {
      await api.turn({
        conversationId: cid,
        message,
        workspace: workspace.trim() || null,
        mode,
        attachments: files,
        guard: opts.guard,
        effort: opts.effort,
        variant: opts.variant,
        model: opts.model,
        goal: opts.goal || null,
        onEvent: trackedOnEvent,
        signal: controller.signal,
      })
    } catch (err) {
      if (session.superseded) return
      if (err.name === 'AbortError') {
        if (!session.settled) pushSessionNote('warning', 'Stopped.')
        session.settled = true
      } else if (err.status === 409 || String(err.message || '').startsWith('409:')) {
        await reconcileServerTurn({ initial409: true, origError: err })
      } else if (err.status && err.status >= 400 && err.status < 500) {
        pushSessionNote('error', err.message || 'Could not start turn.')
        session.settled = true
      } else {
        await reconcileServerTurn({ initial409: false, origError: err })
      }
      session.settled = true
    } finally {
      clearTimeout(session.watchdog)
      if (!session.superseded) {
        if (!session.settled) {
          pushSessionNote('error', 'The turn ended without a result. Nothing was returned.')
        }
        finishSession()
        window.dispatchEvent(new Event('amethyst:turn-settled'))
      }
    }
  }, [
    workspace, applySessionToVisible, setConversationTurnRunning, syncGlobalTurnFlag,
    setTool, setStatus, setBuffer, setReasoning, updateTodosForCid, refreshConvs,
    notifyTurnDone, setPanel, refreshHealth, refreshCaps,
  ])

  // A browser cannot hand the agent a path, so the file is uploaded and the
  // message carries where it landed -- which the ordinary file tools can read.
  // Queued files upload sequentially with real XHR progress for the 56px tile ring.
  const uploadFiles = useCallback(async (files) => {
    const incoming = Array.from(files || [])
    if (!incoming.length) return

    const queue = incoming.map((file) => ({
      id: `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      name: file.name,
      size: file.size,
      content_type: file.type || '',
      previewUrl: file.type?.startsWith('image/') ? URL.createObjectURL(file) : null,
      progress: 0,
      status: 'uploading',
    }))

    setUploadingFiles((prev) => [...prev, ...queue])
    setUploadingCount((c) => c + queue.length)

    for (const entry of queue) {
      try {
        const stored = await api.upload(entry.file, (pct) => {
          setUploadingFiles((prev) =>
            prev.map((item) => (item.id === entry.id ? { ...item, progress: pct } : item))
          )
        })
        setUploadingFiles((prev) =>
          prev.map((item) => (item.id === entry.id ? { ...item, progress: 100 } : item))
        )
        await new Promise((r) => setTimeout(r, 180))
        setUploadingFiles((prev) => prev.filter((item) => item.id !== entry.id))
        setAttachments((list) => [
          ...list,
          {
            ...stored,
            clientId: entry.id,
            previewUrl: entry.previewUrl,
          },
        ])
      } catch (err) {
        if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl)
        setUploadingFiles((prev) => prev.filter((item) => item.id !== entry.id))
        toast(`${entry.name}: ${err.message}`, 'bad')
      } finally {
        setUploadingCount((c) => Math.max(0, c - 1))
      }
    }
  }, [toast])

  const removeAttachment = useCallback((file) => {
    if (!file) return
    if (file.previewUrl) URL.revokeObjectURL(file.previewUrl)
    setAttachments((list) =>
      list.filter((f) => (file.clientId ? f.clientId !== file.clientId : f.path !== file.path))
    )
    setUploadingFiles((list) => list.filter((f) => f.id !== file.id))
  }, [])

  const toggleDictation = useCallback(async () => {
    if (micState === 'transcribing') return
    if (micState === 'recording') {
      try {
        mediaRecorderRef.current?.stop()
      } catch {
        setMicState('idle')
      }
      return
    }

    if (!navigator?.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast('Microphone recording is not supported in this browser.', 'bad')
      return
    }

    try {
      const status = await api.transcribeStatus().catch(() => null)
      if (status && status.available === false) {
        toast('Add a Groq or OpenAI key in Settings to enable voice transcription.', 'warn')
        return
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : ''
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      mediaChunksRef.current = []
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) mediaChunksRef.current.push(e.data)
      }
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop())
        const blob = new Blob(mediaChunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        mediaChunksRef.current = []
        if (blob.size < 256) {
          setMicState('idle')
          return
        }
        setMicState('transcribing')
        try {
          const ext = (recorder.mimeType || '').includes('mp4') ? 'm4a' : 'webm'
          const res = await api.transcribe(blob, `voice.${ext}`)
          const spoken = (res?.text || '').trim()
          if (spoken) {
            setInput((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken))
            requestAnimationFrame(() => textareaRef.current?.focus())
          } else {
            toast('No speech detected.', 'info')
          }
        } catch (err) {
          toast(err.message || 'Voice transcription failed', 'bad')
        } finally {
          setMicState('idle')
        }
      }
      mediaRecorderRef.current = recorder
      recorder.start()
      setMicState('recording')
    } catch (err) {
      toast(err?.message || 'Microphone permission denied', 'bad')
      setMicState('idle')
    }
  }, [micState, toast])

  /* Approve runs the plan as an ordinary chat turn.

     The plan is already in the transcript -- the director persisted it as the
     assistant's own words -- so the executing turn reads it as history rather
     than being handed it again. That is also why approving is a normal turn and
     not a special endpoint: there is nothing special about it except that the
     model has already agreed what it is going to do. */
  const approvePlan = useCallback(async (itemId) => {
    if (turnState !== 'idle' || !activeId) return
    let message = PLAN_APPROVAL
    const updatedItems = itemsRef.current.map((it) => {
      if (it.id !== itemId) return it
      if (it.edited) {
        const steps = it.steps.map((st, i) => `${i + 1}. ${st.title}`).join('\n')
        message = `Approved, with this as the plan. Carry it out, and call \`begin_step\` before each step.\n\n${steps}`
      }
      return { ...it, settled: 'approved' }
    })
    mutateActiveItems(updatedItems)
    try {
      await openTurn(activeId, message, 'chat', [], {
        baseItems: updatedItems,
        guard,
        effort,
        variant: effort,
        model: draftModel,
        goal: activeGoal.trim() || null,
      })
    } catch (err) {
      toast(err.message, 'bad')
      setTurnState('idle')
    }
  }, [turnState, activeId, mutateActiveItems, openTurn, guard, effort, draftModel, activeGoal, toast])

  /* Finish an answer the provider cut in half.

     The transcript already holds the partial and the `[model error]` line
     under it, so this needs nothing the model cannot already read -- it is the
     same ordinary turn the user was typing by hand, minus the typing. */
  const resumeAnswer = useCallback(async () => {
    if (turnState !== 'idle' || !activeId) return
    const clearedItems = itemsRef.current.map((it) => (it.resumable ? { ...it, resumable: false } : it))
    mutateActiveItems(clearedItems)
    try {
      await openTurn(activeId, 'continue', mode, [], {
        baseItems: clearedItems,
        guard,
        effort,
        variant: effort,
        model: draftModel,
        goal: activeGoal.trim() || null,
      })
    } catch (err) {
      toast(err.message, 'bad')
      setTurnState('idle')
    }
  }, [turnState, activeId, mutateActiveItems, openTurn, mode, guard, effort, draftModel, activeGoal, toast])

  const editPlanStep = useCallback((itemId, index, title) => {
    mutateActiveItems((prev) => prev.map((it) => (
      it.id === itemId
        ? { ...it, steps: it.steps.map((st, i) => (i === index ? { ...st, title } : st)), edited: true }
        : it
    )))
  }, [mutateActiveItems])

  const send = useCallback(async (overrideText, overrideFiles) => {
    const raw = overrideText !== undefined ? overrideText : input
    let typed = (raw || '').trim()
    if (activeTag) {
      if (activeTag.type === 'workflow') {
        typed = `[Focus: ${activeTag.label}${activeTag.desc ? ` — ${activeTag.desc}` : ''}] ${typed}`.trim()
      } else if (activeTag.name && !typed.toLowerCase().includes(`@${activeTag.name.toLowerCase()}`)) {
        typed = `@${activeTag.name} ${typed}`.trim()
      }
    }
    const sending = overrideFiles !== undefined ? overrideFiles : attachments
    const hasQuote = Boolean(quotedReference?.text)
    if ((!typed && sending.length === 0 && !hasQuote) || turnState !== 'idle') return
    // A new turn: whatever the last one wrote is no longer new.
    setFreshArtifact(null)
    /* Only the files the model cannot be shown. An image now travels as a
       content block it can actually look at (see `_with_images` in the
       director), so naming its path here as well would invite it to write the
       path down instead of describing the picture -- which is exactly what put
       `/home/wayne/.amethyst/attachments/…/Screenshot.png` into a GitHub issue
       where the screenshot belonged. */
    const unviewable = sending.filter((f) => !String(f.content_type || '').startsWith('image/'))
    const attached = unviewable.length
      ? `\n\nAttached files (read them with view_file):\n${unviewable.map((f) => `- ${f.path}`).join('\n')}`
      : ''

    let promptWithQuote = typed
    if (quotedReference?.text) {
      const qBlock = `> ${quotedReference.text.trim().split('\n').join('\n> ')}`
      if (quotedReference.isQuestion) {
        promptWithQuote = `Regarding this excerpt:\n${qBlock}\n\n${typed || 'Can you explain this in detail?'}`
      } else {
        promptWithQuote = `${qBlock}\n\n${typed}`
      }
    }

    // Auto-enable mentioned plugins
    if (caps.connectors) {
      const lower = typed.toLowerCase()
      const words = typed.split(/\s+/)
      const mentions = words.filter(w => w.startsWith('@')).map(w => w.slice(1).toLowerCase())
      for (const cap of caps.connectors) {
        const titleClean = (cap.title || cap.name).replace(/\s+/g, '').toLowerCase()
        const nameClean = (cap.name || '').replace(/\s+/g, '').toLowerCase()
        const titleRaw = (cap.title || '').toLowerCase()
        const isMentioned =
          mentions.includes(titleClean) ||
          mentions.includes(nameClean) ||
          (titleClean && lower.includes(`@${titleClean}`)) ||
          (nameClean && lower.includes(`@${nameClean}`)) ||
          (titleRaw && lower.includes(`@${titleRaw}`))
        if (isMentioned && !cap.enabled) {
          try {
            await setCapEnabled(cap, true)
            toast(`Auto-enabled ${cap.title || cap.name}`, 'ok')
          } catch (e) {
            console.error('Failed to auto-enable', cap.name, e)
          }
        }
      }
    }

    const message = `${promptWithQuote}${attached}`
    if (!message.trim()) return
    if (overrideText === undefined) {
      setInput('')
      setActiveTag(null)
      setAttachments([])
      setQuotedReference(null)
      if (textareaRef.current) textareaRef.current.style.height = 'auto'
    }
    setLastSent(typed || promptWithQuote)
    setAcItems([])
    let cid = activeId
    let baseItems
    try {
      if (!cid) {
        if (!draftProvider) { toast('No provider is configured in providers.yaml', 'bad'); return }
        const { id } = await api.createConversation(
          draftProvider,
          draftModel || '',
          (typed || sending[0]?.name || 'untitled').slice(0, 56),
        )
        cid = id
        baseItems = []
        activeIdRef.current = id
        setActiveId(id)
        refreshConvs()
      }
      await openTurn(cid, message, mode, sending, {
        baseItems,
        guard,
        effort,
        variant: effort,
        model: draftModel,
        goal: activeGoal.trim() || null,
      })
    } catch (err) {
      toast(err.message, 'bad')
      setTurnState('idle')
    }
  }, [
    input, attachments, mode, turnState, activeId, draftProvider, draftModel,
    guard, effort, activeGoal, refreshConvs, openTurn, toast, setActiveId, caps.connectors, setCapEnabled, activeTag, quotedReference,
  ])

  /* Resume a turn that is suspended on a question.

     Nothing is re-sent: the turn is still open, holding a future, with
     everything it had already read still in its context. That is the whole
     reason this is a card rather than a new message -- answering in the
     composer would end one turn and start another, and the model would have to
     reconstruct what it already knew. */
  const answerQuestion = useCallback(async (askId, answers) => {
    if (String(askId).startsWith('xml-')) {
      const answersText = (answers || []).map((a, i) => {
        const val = Array.isArray(a.selectedValues) ? a.selectedValues.join(', ') : a.selectedValue || a.customText || ''
        return val ? `Question ${i + 1}: ${val}` : ''
      }).filter(Boolean).join('\n')
      mutateActiveItems((prev) => prev.map((it) => (
        it.askId === askId ? { ...it, settled: answers } : it
      )))
      if (answersText) {
        setTimeout(() => send(answersText), 50)
      }
      return
    }
    try {
      await api.answerQuestion(askId, answers)
      mutateActiveItems((prev) => prev.map((it) => (
        it.askId === askId ? { ...it, settled: answers } : it
      )))
    } catch (err) {
      // The commonest failure is a turn that stopped waiting -- it timed out
      // and carried on, or the user pressed Stop. Say so and settle the card,
      // rather than leaving a button that will never work.
      toast(err.message, 'bad')
      mutateActiveItems((prev) => prev.map((it) => (
        it.askId === askId ? { ...it, settled: answers } : it
      )))
    }
  }, [toast, send, mutateActiveItems])

  /* Declining a question. The turn is still holding the future, so the card is
     settled here exactly as an answer would be -- what differs is what the
     model is told, which is that the question was dismissed and it should pick
     an assumption and name it. The failure path settles for the same reason the
     answer's does: a card whose turn has stopped waiting will never work, and
     leaving it live is how a question gets "answered" into nothing. */
  const dismissQuestion = useCallback(async (askId) => {
    try {
      await api.dismissQuestion(askId)
    } catch (err) {
      toast(err.message, 'bad')
    }
    mutateActiveItems((prev) => prev.map((it) => (
      it.askId === askId ? { ...it, settled: [] } : it
    )))
  }, [toast, mutateActiveItems])

  /* What the connection card reports back. `settled` alone clears the status
     line -- the turn resumes the moment the resolve lands, and its own next
     status frame overwrites whatever the card's resolution left behind. The
     card stays in the transcript as the record of what unblocked the answer;
     a re-render turns the live card into its settled row. */
  const settleConnection = useCallback((waitId, settled = 'connected') => {
    mutateActiveItems((prev) => prev.map((it) => (
      it.waitId === waitId ? { ...it, settled } : it
    )))
    const cid = activeIdRef.current
    const s = cid ? turnsRef.current.get(cid) : null
    if (s) s.liveStatus = null
    setStatus(null)
  }, [mutateActiveItems, setStatus])

  const discardPlan = useCallback((itemId) => {
    // Local only. Nothing ran, so there is nothing to undo on the server, and
    // the plan stays in the transcript because the model said it.
    mutateActiveItems((prev) => prev.map((it) => (it.id === itemId ? { ...it, settled: 'discarded' } : it)))
  }, [mutateActiveItems])

  const handleSaveMessageEdit = useCallback(async (msgItem, newText) => {
    if (!activeId || !newText || newText === msgItem.text) {
      setEditingMessageId(null)
      return
    }
    try {
      let rowId = msgItem.rowId
      if (!rowId) {
        const freshMsgs = await api.messages(activeId).catch(() => [])
        const found = freshMsgs.find((m) => m.content === msgItem.text || m.id === msgItem.rowId)
        if (found) rowId = found.id
      }
      if (rowId) {
        await api.updateMessageArtifact(activeId, rowId, newText, 'User edited response')
      }
      setItems((prev) => prev.map((it) => {
        if (it.id === msgItem.id || (it.rowId && it.rowId === rowId)) {
          return { ...it, text: newText }
        }
        return it
      }))
      setEditingMessageId(null)
      toast('Response updated and version saved', 'good')
    } catch (err) {
      toast(`Failed to save edit: ${err.message}`, 'bad')
    }
  }, [activeId, toast])

  const handleExportDocx = useCallback(async (text, baseName = 'amethyst-response') => {
    try {
      const blob = await api.exportDocx(text, baseName)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${baseName}.docx`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast('Word document exported', 'good')
    } catch (err) {
      toast(`Export error: ${err.message}`, 'bad')
    }
  }, [toast])

  const handleQuoteRefer = useCallback((text) => {
    if (!text) return
    setQuotedReference({ text: text.trim(), isQuestion: false })
    textareaRef.current?.focus()
  }, [])

  const handleAskQuote = useCallback((text) => {
    if (!text) return
    setQuotedReference({ text: text.trim(), isQuestion: true })
    textareaRef.current?.focus()
  }, [])

  useEffect(() => {
    const handleReferQuoteEvent = (e) => {
      const text = e.detail?.text
      if (!text) return
      if (e.detail?.isQuestion) {
        handleAskQuote(text)
      } else {
        handleQuoteRefer(text)
      }
    }
    window.addEventListener('amethyst-refer-quote', handleReferQuoteEvent)
    return () => window.removeEventListener('amethyst-refer-quote', handleReferQuoteEvent)
  }, [handleQuoteRefer, handleAskQuote])

  useEffect(() => {
    const handleSendPromptEvent = (e) => {
      const text = e.detail?.text
      if (!text) return
      if (e.detail?.submit) {
        send(text)
      } else {
        setInput(text)
        if (textareaRef.current) {
          textareaRef.current.focus()
          textareaRef.current.style.height = 'auto'
        }
      }
    }
    window.addEventListener('amethyst-send-prompt', handleSendPromptEvent)
    return () => window.removeEventListener('amethyst-send-prompt', handleSendPromptEvent)
  }, [send])

  // Queue context/messages while a turn is actively executing (matches Queue ↵ in screenshot)
  const handleQueue = useCallback(() => {
    const typed = input.trim()
    if (!typed && attachments.length === 0) return
    setQueuedMessages((prev) => [...prev, { id: nextId(), text: typed, files: [...attachments] }])
    setInput('')
    setAttachments([])
    if (textareaRef.current) textareaRef.current.style.height = 'auto'
  }, [input, attachments])

  // Automatically dispatch queued message when the current turn finishes
  useEffect(() => {
    if (turnState === 'idle' && queuedMessages.length > 0) {
      const [next, ...rest] = queuedMessages
      setQueuedMessages(rest)
      const timer = setTimeout(() => {
        send(next.text, next.files)
      }, 80)
      return () => clearTimeout(timer)
    }
  }, [turnState, queuedMessages, send])

  const stop = useCallback(async () => {
    const targetCid = activeIdRef.current
    const session = targetCid ? turnsRef.current.get(targetCid) : null
    if (!targetCid || !session || session.status !== 'running') {
      setTurnState('idle')
      setStopping(false)
      return
    }
    const isCurrent = () => activeIdRef.current === targetCid && turnsRef.current.get(targetCid) === session
    const forceAbort = () => {
      clearTimeout(session.fallbackTimer)
      clearTimeout(session.watchdog)
      session.controller?.abort()
      session.settled = true
      session.status = 'idle'
      session.stopping = false
      session.tool = null
      session.liveStatus = null
      setConversationTurnRunning(targetCid, false)
      syncGlobalTurnFlag()
      if (isCurrent()) {
        setTurnState('idle')
        setStopping(false)
        setTool(null)
        setStatus(null)
        setPending([])
        setElsewhere([])
        turnsRef.current.delete(targetCid)
      }
    }
    if (session.stopping) {
      forceAbort()
      return
    }
    session.stopping = true
    if (isCurrent()) setStopping(true)
    session.fallbackTimer = setTimeout(forceAbort, 1500)
    try {
      await api.stopTurn(targetCid)
    } catch (err) {
      toast(err.message, 'bad')
      forceAbort()
    }
  }, [setConversationTurnRunning, syncGlobalTurnFlag, setTool, setStatus, toast])

  useEffect(() => { stopRef.current = stop }, [stop])

  const applyModel = useCallback((patch) => {
    const isGemini =
      (patch.provider || '').toLowerCase() === 'google' ||
      (patch.provider || '').toLowerCase() === 'gemini' ||
      (patch.model || '').toLowerCase().includes('gemini')
    if (isGemini) {
      toast('Notice: Google Gemini is designated for Library synthesis. Kilo Code (Free) or OpenRouter recommended for chat.', 'warn')
    }

    const caps = patch.capabilities || {}
    if (patch.context_length) caps.context_length = patch.context_length
    setModelCaps(caps)
    
    // Clear old variant info immediately to prevent stale levels showing
    setVariantInfo(null)
    
    // Create db_patch by picking out only provider and model
    const db_patch = { provider: patch.provider, model: patch.model }
    
    // Instant optimistic update: update local draft and active conversation synchronously
    setDraft((d) => ({ ...d, ...db_patch }))
    if (activeId) {
      updateConversationOptimistic?.(activeId, db_patch)
      api.updateConversation(activeId, db_patch).catch((err) => {
        toast(err.message, 'bad')
      })
    }
    
    // Fetch per-model variant info in background (saved effort, supported levels, default)
    const modelId = patch.model || ''
    if (modelId && caps.supports_effort !== false) {
      api.getVariant(modelId, activeId).then((info) => {
        setVariantInfo(info)
        if (info?.resolved) setEffort(info.resolved)
      }).catch(() => {
        setVariantInfo(null)
      })
    }

    // Eagerly warm up the selected provider/model so the first user message is instant
    if (patch.provider) {
      api.warmupProvider(patch.provider, patch.model).catch(() => {})
    }
  }, [activeId, toast, updateConversationOptimistic])

  /* Ask something without typing it here.

     The palette and the tray's global hotkey both end up here: a question is
     put in the composer and sent as though it had been typed, so there is one
     send path and the turn, the attachments and the plugin mentions all behave
     identically.

     Two steps rather than one because `send` reads `input` from this render --
     calling it in the same tick as `setInput` would send the previous contents.
     Marking it pending instead lets the next render, which has the text, do it. */
  const ask = useCallback((text) => {
    const question = String(text || '').trim()
    if (!question) return
    setInput(question)
    setPendingAsk(question)
  }, [])

  useEffect(() => {
    if (pendingAsk === null) return
    if (turnState !== 'idle') return  // a turn is running; the composer keeps it
    setPendingAsk(null)
    send()
  }, [pendingAsk, turnState, send])

  const focusComposer = useCallback((seed) => {
    const el = textareaRef.current
    if (!el) return
    el.focus()
    if (seed) setInput((v) => (v.endsWith(seed) ? v : v + seed))
  }, [])

  /* A pin is a bookmark in a transcript that scrolls. It changes nothing about
     the turn — not what is sent, not what is recalled — which is why it is
     written straight through rather than folded into the turn's state. */
  const onPin = useCallback(async (item, pinned) => {
    if (!activeId || !item.rowId) return
    // Optimistic: the write is one boolean and the row is on screen, so waiting
    // for the round trip only makes the button feel broken.
    setItems((prev) => prev.map((i) => (i.rowId === item.rowId ? { ...i, pinned } : i)))
    try {
      await api.pinMessage(activeId, item.rowId, pinned)
    } catch (err) {
      setItems((prev) => prev.map((i) => (i.rowId === item.rowId ? { ...i, pinned: !pinned } : i)))
      toast(err.message, 'bad')
    }
  }, [activeId, toast])

  const jumpToItem = useCallback((id) => {
    const el = scrollRef.current?.querySelector(`[data-item="${id}"]`)
    if (!el) return
    setAtBottom(false)
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.classList.add('is-flash')
    setTimeout(() => el.classList.remove('is-flash'), 1200)
  }, [])

  // `⌘P` acts on the newest answer, which is what "pin that" almost always
  // means the moment after reading one.
  const togglePin = useCallback(() => {
    const last = [...items].reverse().find((i) => i.rowId && (i.kind === 'assistant' || i.kind === 'user'))
    if (!last) { toast('Nothing to pin yet', 'info'); return }
    onPin(last, !last.pinned)
    toast(last.pinned ? 'Unpinned' : 'Pinned', 'info')
  }, [items, onPin, toast])
  // What the keyboard layer and the palette drive. Registered as callbacks so
  // neither needs a copy of the turn's state to act on it.
  useEffect(() => {
    registerChat({
      stop,
      startFresh,
      selectConversation,
      focusComposer,
      ask,
      togglePin,
      cycleEffort,
      openPlus: () => setPlusOpen(true),
      attach: () => fileRef.current?.click(),
      beginRename: (cid) => setRenaming(cid),
      turnRunning: turnState === 'running',
    })
  }, [registerChat, stop, startFresh, selectConversation, focusComposer, ask, togglePin, cycleEffort, turnState, setRenaming])

  // Prompts arrive on the stream; this fetch recovers anything a reload left
  // suspended, since the turn survives the page and the stream does not.
  //
  // Pending prompts are process-wide, so they are split by conversation. One
  // belonging to a different conversation must not be raised over the
  // transcript being read here -- answering it would approve a tool call the
  // user cannot see the context for, and it blocks the page until they do.
  const refreshPending = useCallback(async () => {
    try {
      const rows = await api.confirmations()
      setPending(rows.filter((r) => !r.conversation_id || r.conversation_id === activeId))
      setElsewhere(rows.filter((r) => r.conversation_id && r.conversation_id !== activeId))
    } catch {
      /* the prompt still arrives on the stream; this is only the recovery path */
    }
    if (!activeId) return
    // The same recovery for questions, which was never built: the card asking
    // was state in this component, so a reload took it and left the turn
    // suspended against a card nobody could see -- waiting out the full
    // timeout with no way to answer. The prompt itself lives on the server for
    // exactly this.
    //
    // Merged rather than appended, because the stream may already have put this
    // card back while the fetch was in flight, and a second one for the same
    // question would be a second thing to answer for the one turn waiting.
    try {
      const asks = await api.questions(activeId)
      if (!asks.length) return
      setItems((prev) => {
        const known = new Set(prev.map((it) => it.askId).filter(Boolean))
        const missing = asks.filter((a) => !known.has(a.id))
        if (!missing.length) return prev
        return [...prev, ...missing.map((a) => ({
          id: nextId(),
          kind: 'question',
          askId: a.id,
          questions: a.questions ?? [],
          settled: null,
        }))]
      })
      // Every row here is one the turn is still holding a future on -- the
      // endpoint returns nothing else -- so any of them is a turn to say so for.
      setStatus({ state: 'awaiting_input' })
    } catch {
      /* as with the prompts: this is recovery, not the delivery path */
    }
    // The same recovery for connection cards. A reload during one leaves a turn
    // parked on a card that existed only as an event frame, which the stream
    // took with it -- exactly the hole the question recovery closed.
    try {
      const waits = (await api.connectorWaits()).filter((w) => !w.conversation_id || w.conversation_id === activeId)
      if (!waits.length) return
      setItems((prev) => {
        const known = new Set(prev.map((it) => it.waitId).filter(Boolean))
        const missing = waits.filter((w) => !known.has(w.id))
        if (!missing.length) return prev
        return [...prev, ...missing.map((w) => ({
          id: nextId(),
          kind: 'connection',
          waitId: w.id,
          toolkit: w.toolkit,
          service: w.service,
          settled: null,
        }))]
      })
      setStatus({ state: 'awaiting_connection' })
    } catch {
      /* the card still arrives on the stream; this is only the recovery path */
    }
  }, [activeId, setStatus])

  useEffect(() => {
    // Only between turns: mid-turn the stream is the authority, and a fetch
    // would race it.
    if (turnState === 'idle') refreshPending()
  }, [refreshPending, turnState])

  const runAc = useCallback((value, cid) => {
    const m = value.match(/([/@])([\w-]*)$/)
    if (!m || (m[1] === '/' && m[2].length === 0)) { setAcItems([]); return }
    const prefix = m[1]
    const query = m[2].toLowerCase()

    clearTimeout(acTimerRef.current)
    if (prefix === '/') {
      acTimerRef.current = setTimeout(async () => {
        try {
          const items = await api.skillSearch(query, cid)
          setAcItems(items.slice(0, 6).map(it => ({ ...it, acType: 'skill' })))
          setAcIndex(0)
        } catch { setAcItems([]) }
      }, 160)
    } else if (prefix === '@') {
      const available = caps.connectors || []
      const pluginMatches = available.filter((c) => 
        (c.name.toLowerCase().includes(query) || (c.title && c.title.toLowerCase().includes(query)))
      ).map(it => ({ ...it, acType: 'plugin' }))
      const toolMatches = [
        {
          name: 'images',
          title: 'images',
          description: 'Search & display inline image gallery',
          acType: 'tool',
          icon: 'image',
        },
      ].filter(t => t.name.toLowerCase().includes(query) || t.title.toLowerCase().includes(query))
      const allMatches = [...toolMatches, ...pluginMatches]
      setAcItems(allMatches.slice(0, 6))
      setAcIndex(0)
    }
  }, [caps.connectors])

  const acceptAc = useCallback((item) => {
    if (!item) return
    const m = input.match(/([/@])[\w-]*$/)
    const start = m ? m.index : input.length
    if (item.acType === 'skill') {
      setInput(input.slice(0, start) + '/' + item.name + ' ')
    } else {
      setInput(input.slice(0, start) + '@' + (item.title || item.name).replace(/\s+/g, '') + ' ')
    }
    setAcItems([])
    textareaRef.current?.focus()
  }, [input])

  const onDecide = useCallback(async (id, decision) => {
    if (decision && typeof decision === 'object') {
      try {
        await api.decideConfirmation(id, decision)
      } catch (err) {
        console.error('Failed to decide confirmation:', err)
      }
    }
    const cid = activeIdRef.current
    if (cid) {
      const s = turnsRef.current.get(cid)
      if (s) s.pending = s.pending.filter((x) => x.id !== id)
    }
    setPending((p) => p.filter((x) => x.id !== id))
  }, [])

  /* Turns animate in as they arrive, but a conversation opened from the rail is
     forty of them arriving at once -- which is a page that shudders rather than
     a message that lands. So a freshly loaded transcript is marked settled for
     one frame's worth of paint, and only what comes after it animates. */
  const [settledStream, setSettledStream] = useState(true)
  useEffect(() => {
    setSettledStream(true)
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setSettledStream(false)))
    return () => cancelAnimationFrame(id)
  }, [activeId])

  const openArtifacts = useCallback((path, fallbackObj) => {
    setPanelMode('artifacts')
    setPanel(true)
    if (path) {
      setArtifacts((prev) => {
        const match = prev.find((a) => a.path === path || a.title === path)
        if (match) {
          setActiveArtifact(match.id)
          return prev
        }
        if (fallbackObj) {
          const fallbackItem = {
            id: fallbackObj.id || `art-${Date.now()}`,
            path,
            title: fallbackObj.title || String(path).split('/').pop(),
            text: fallbackObj.content || '',
            media_type: fallbackObj.media_type || 'text/markdown',
            language: fallbackObj.language || 'markdown',
            error: fallbackObj.error,
            is_error: Boolean(fallbackObj.is_error),
            bytes: (fallbackObj.content || '').length,
            version: 0,
          }
          setActiveArtifact(fallbackItem.id)
          return [...prev, fallbackItem]
        }
        return prev
      })
    }
  }, [setPanel])

  const rendered = useMemo(() => buildRendered(items), [items])

  /* What the agent did belongs next to what it said, always.

     Tool calls used to move into the side panel whenever it was open, which
     made sense while they were bordered cards taller than the answer. They are
     a folded line now, so there is nothing to get out of the way of -- and
     moving them had a cost that was never worth it: a turn whose entire output
     was a document got its `create_artifact` call filtered out of the
     transcript and its text left empty, so the conversation showed nothing at
     all. The panel is for the documents themselves now, and only those. */
  const transcript = useMemo(() => foldTraces(rendered), [rendered])

  // Identify the terminal assistant message per turn so intermediate tool steps
  // do not clutter the chat with duplicate full action toolbars.
  const lastAssistantIndices = useMemo(() => {
    const lastSet = new Set()
    let lastAssistantIdx = -1
    for (let i = 0; i < transcript.length; i += 1) {
      const it = transcript[i]
      if (it.kind === 'user') {
        if (lastAssistantIdx !== -1) {
          lastSet.add(lastAssistantIdx)
          lastAssistantIdx = -1
        }
      } else if (it.kind === 'assistant' && it.text?.trim()) {
        lastAssistantIdx = i
      }
    }
    if (lastAssistantIdx !== -1) {
      lastSet.add(lastAssistantIdx)
    }
    return lastSet
  }, [transcript])

  const handleRegenerateAnswer = useCallback((msgItem, overrideModel) => {
    if (overrideModel && typeof setDraft === 'function') {
      setDraft((d) => ({ ...d, model: overrideModel }))
    }
    const idx = transcript.findIndex((it) => it.id === msgItem.id || (it.rowId && it.rowId === msgItem.rowId))
    if (idx < 0) return
    const prevUser = transcript.slice(0, idx).reverse().find((it) => it.kind === 'user')
    if (prevUser && prevUser.text) {
      send(prevUser.text)
    } else {
      send('Please regenerate your previous response with more detail.')
    }
  }, [transcript, send, setDraft])

  const handleBranchInNewChat = useCallback(async (msgItem) => {
    const idx = transcript.findIndex((it) => it.id === msgItem.id || (it.rowId && it.rowId === msgItem.rowId))
    const prevUser = idx >= 0 ? transcript.slice(0, idx).reverse().find((it) => it.kind === 'user') : null
    const title = prevUser?.text ? `Branch: ${prevUser.text.slice(0, 36)}` : 'New Branch'
    try {
      if (activeId) {
        const rowId = msgItem.rowId || null
        const { id } = await api.branchConversation(activeId, rowId, title)
        setActiveId(id)
        refreshConvs()
        toast('Branched conversation created', 'good')
      } else {
        const { id } = await api.createConversation(
          active?.provider || draftProvider,
          active?.model || draftModel || '',
          title,
        )
        setActiveId(id)
        refreshConvs()
        toast('Branched into new conversation', 'good')
      }
    } catch (err) {
      toast(`Branch failed: ${err.message}`, 'bad')
    }
  }, [transcript, active, activeId, draftProvider, draftModel, setActiveId, refreshConvs, toast])

  const [panelMode, setPanelMode] = useState('artifacts') // 'artifacts' | 'sources'
  const [activeSourceUrl, setActiveSourceUrl] = useState(null)
  const [activeSources, setActiveSources] = useState([])

  const handleViewSources = useCallback((msgItem) => {
    let found = []
    if (msgItem) {
      found = extractSourcesFromMessage(msgItem)
    }
    if (!found.length) {
      const map = new Map()
      for (const it of transcript) {
        for (const s of extractSourcesFromMessage(it)) {
          if (!map.has(s.url)) map.set(s.url, s)
        }
      }
      found = Array.from(map.values())
    }
    setActiveSources(found)
    setActiveSourceUrl(found[0]?.url || null)
    setPanelMode('sources')
    setPanel(true)
  }, [transcript, setPanel])

  useEffect(() => {
    const handleOpenSourcesEvent = (e) => {
      const { url, host, title } = e.detail || {}
      const map = new Map()
      for (const it of transcript) {
        for (const s of extractSourcesFromMessage(it)) {
          if (!map.has(s.url)) map.set(s.url, s)
        }
      }
      const list = Array.from(map.values())
      if (url && !map.has(url)) {
        list.unshift({ url, domain: host || 'source', title: title || host })
      }
      setActiveSources(list)
      setActiveSourceUrl(url)
      setPanelMode('sources')
      setPanel(true)
    }
    window.addEventListener('amethyst-open-sources', handleOpenSourcesEvent)
    return () => window.removeEventListener('amethyst-open-sources', handleOpenSourcesEvent)
  }, [transcript, setPanel])

  const pins = useMemo(() => rendered.filter((i) => i.pinned && i.text), [rendered])

  /* Nothing on screen, for one of three reasons.
     The hero -- "What needs doing?" and the openers -- belongs to exactly one
     of them: no conversation is open. An *open* conversation that happens to
     hold no messages is a different fact and has to look different, because
     the two rendered the same before and clicking a row in the history column
     landed on the front page. That is the whole bug: a turn that fails before
     its first write leaves a titled conversation with no rows behind it, and
     opening one of those was indistinguishable from opening nothing. */
  const isBlank = rendered.length === 0 && turnState === 'idle'
  const isEmpty = isBlank && !activeId
  const openedEmpty = isBlank && Boolean(activeId) && !loadError
  /* "Nobody has signed in yet" is not a failure, and the server has said so
     since connectors shipped -- `connectors_awaiting_sign_in` exists for
     exactly this. The banner showed both in the same red sentence, which made
     an ordinary un-signed-in Gmail look like a crash and made a real crash
     look ordinary. Split, and each gets the sentence it deserves. */
  const awaitingSignIn = useMemo(
    () => health?.connectors_awaiting_sign_in ?? [],
    [health?.connectors_awaiting_sign_in],
  )
  const connectorErrors = useMemo(
    () => Object.entries(health?.connector_errors ?? {}).filter(([name]) => !awaitingSignIn.includes(name)),
    [health?.connector_errors, awaitingSignIn],
  )

  const rawActiveModel = active?.model ?? draftModel ?? ''
  const safeModelStr = typeof rawActiveModel === 'object' && rawActiveModel !== null
    ? (rawActiveModel.model || rawActiveModel.provider || JSON.stringify(rawActiveModel))
    : String(rawActiveModel)
  const shownModel = safeModelStr.split('/').pop() || 'Auto'
    // How many connectors are actually switched on for the next message. Rides on
  // the + chip in place of the dock that used to spell the same fact out.
  const liveTools = useMemo(
    () => (caps.connectors ?? []).filter((c) => c.enabled).length,
    [caps.connectors],
  )

  const activeContextCount = useMemo(() => {
    const connCount = (caps.connectors ?? []).filter((c) => c.enabled).length
    const skillCount = (caps.skills ?? []).length
    const attachCount = attachments.length
    return connCount + skillCount + attachCount
  }, [caps.connectors, caps.skills, attachments.length])

  const turnPhase = useMemo(() => {
    if (liveBuffer) return 'writing'
    if (liveTool) return 'executing'
    return 'thinking'
  }, [liveBuffer, liveTool])

  const guardLabel = useMemo(() => {
    if (guard === 'read-only') return 'Read only'
    if (guard === 'guard') return 'Guard'
    if (guard === 'guard-auto-edit') return 'Guard · auto-edit'
    return 'Full access'
  }, [guard])

  const effortLabel = useMemo(() => {
    if (!effort || effort === 'default' || effort === 'high') return 'High'
    if (effort === 'none') return 'None'
    return effort.charAt(0).toUpperCase() + effort.slice(1)
  }, [effort])

  const contextStats = useMemo(() => {
    let charCount = 0
    for (const it of items || []) {
      if (it.text) charCount += it.text.length
      if (it.arguments) charCount += JSON.stringify(it.arguments).length
      if (it.content) charCount += (typeof it.content === 'string' ? it.content.length : JSON.stringify(it.content).length)
      if (it.callsRaw) charCount += JSON.stringify(it.callsRaw).length
    }
    const messageTokens = charCount > 0 ? Math.round(charCount / 3.7) : 0
    const baseTokens = items.length > 0 ? 1800 : 0
    const usedTokens = items.length > 0 ? messageTokens + baseTokens : 0

    const activeModelId = active?.model ?? draftModel ?? ''
    const activeProvider = active?.provider ?? draftProvider ?? ''
    const maxTokens = modelCaps?.context_length || resolveModelContextWindow(activeModelId, activeProvider)
    const compactionTokens = Math.round(maxTokens * 0.78)

    const rawPct = maxTokens > 0 ? (usedTokens / maxTokens) * 100 : 0
    const pct = Math.min(100, Math.max(0, Math.round(rawPct)))
    const displayPct = (usedTokens > 0 && pct === 0) ? '<1%' : `${pct}%`

    return {
      usedTokens,
      maxTokens,
      compactionTokens,
      pct,
      displayPct,
    }
  }, [items, modelCaps, active?.model, active?.provider, draftModel, draftProvider])
  const contextPct = contextStats.pct

  const liveThinkingSnippet = useMemo(() => {
    if (liveReasoning) {
      const lines = liveReasoning.trim().split('\n').filter(Boolean)
      const latest = lines[lines.length - 1] || lines[0]
      return latest.length > 65 ? `${latest.slice(0, 65)}…` : latest
    }
    if (liveStatus) return statusLabel(liveStatus)
    return 'Working through the next step'
  }, [liveReasoning, liveStatus])

  const elapsedSec = (elapsedMs / 1000).toFixed(1)

  // Follow the stream, but never yank the view away from someone reading back.
  const onScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 90)
  }, [])

  useEffect(() => {
    const el = scrollRef.current
    if (!el || !atBottom) return
    el.scrollTo({ top: el.scrollHeight, behavior: turnState === 'running' ? 'auto' : 'smooth' })
  }, [rendered.length, turnState, liveTool, liveBuffer, liveReasoning, atBottom])

  // Always bring permission approval / question / connection / plan cards into view,
  // even when the user had scrolled up earlier during the turn.
  useEffect(() => {
    const pendingKey = pending.map((p) => p.id).join(',')
    const hadNewPending = Boolean(pendingKey && pendingKey !== prevPendingIdsRef.current)
    prevPendingIdsRef.current = pendingKey

    const promptKey = items
      .filter((it) => (it.kind === 'question' || it.kind === 'connection' || it.kind === 'plan') && !it.settled)
      .map((it) => it.id)
      .join(',')
    const hadNewPrompt = Boolean(promptKey && promptKey !== prevPromptItemIdsRef.current)
    prevPromptItemIdsRef.current = promptKey

    if (hadNewPending || hadNewPrompt) {
      setAtBottom(true)
      requestAnimationFrame(() => {
        if (pendingAnchorRef.current) {
          pendingAnchorRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' })
        } else if (scrollRef.current) {
          scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })
        }
      })
    }
  }, [pending, items])

  const cleanLiveBuffer = useMemo(() => stripLeakedToolMarkup(liveBuffer), [liveBuffer])

  const permMeta = useMemo(() => resolvePermissionMeta(guard, mode), [guard, mode])

  const handleCompactContext = useCallback(async () => {
    if (!activeId) return null
    const res = await api.compactConversation(activeId)
    await loadMessages(activeId)
    return res
  }, [activeId, loadMessages])

  const composer = (
    <div className={`composer-wrap${isEmpty ? ' composer-wrap--hero' : ''}`}>
      <AnimatePresence>
        {plusOpen && (
          <PlusMenu
            placement={isEmpty ? 'down' : 'up'}
            isHero={isEmpty}
            conversationId={activeId}
            mode={mode}
            activeGoal={activeGoal}
            activeTag={activeTag}
            terminalOpen={terminalOpen}
            onModeChange={setMode}
            onOpenGoal={() => {
              setGoalOpen(true)
              requestAnimationFrame(() => goalInputRef.current?.focus())
            }}
            onSelectWorkflow={(wf) => {
              setActiveTag((prev) => (prev?.name === wf.name ? null : { type: 'workflow', ...wf }))
              requestAnimationFrame(() => textareaRef.current?.focus())
            }}
            onToggleTerminal={toggleTerminal}
            onNavigate={setView}
            onAttach={(file) => uploadFiles([file])}
            onSelectSkill={(skillName) => {
              setInput((prev) => (prev ? prev.trim() + ' ' : '') + '/' + skillName + ' ')
              textareaRef.current?.focus()
            }}
            onClose={() => { setPlusOpen(false); refreshCaps() }}
          />
        )}
      </AnimatePresence>

      {acItems.length > 0 && (
        <div className="ac-menu">
          {acItems.map((item, i) => (
            <HouseButton
              key={item.name}
              type="button"
              className={`ac-item${i === acIndex ? ' active' : ''}`}
              onMouseEnter={() => setAcIndex(i)}
              onClick={() => acceptAc(item)}
            >
              {item.acType === 'plugin' || item.acType === 'tool' ? (
                 <>
                   <span className="ac-name">
                     {item.acType === 'tool' ? (
                       <Icon name={item.icon || 'image'} size={14} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                     ) : (
                       <ServiceIcon name={item.name} size={14} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                     )}
                     @{item.title || item.name}
                   </span>
                   <span className="ac-desc">{item.description}</span>
                 </>
              ) : (
                 <>
                   <span className="ac-name">/{item.name}</span>
                   <span className="ac-desc">{item.description}</span>
                 </>
              )}
            </HouseButton>
          ))}
        </div>
      )}

      {/* Floating Status Bar & Inspect Card */}
      {turnState === 'running' && (
        <div className="chat-thinking-bar-wrap">
          {inspectOpen && (
            <div className="turn-inspect-card" ref={inspectCardRef}>
              <div className="inspect-card-header">
                <div className="inspect-model-badge">
                  <Icon name="globe" size={14} />
                  <span className="inspect-model-name">{shownModel}</span>
                  <span className="inspect-effort-pill">{effortLabel.toLowerCase()}</span>
                </div>
              </div>

              <div className="inspect-dashed-divider" />

              <div className="inspect-metrics-table">
                <div className="inspect-metric-row">
                  <span className="inspect-metric-label">Context</span>
                  <span className="inspect-metric-val">{contextPct > 0 ? `${contextPct}%` : 'Not measured yet'}</span>
                </div>
                <div className="inspect-metric-row">
                  <span className="inspect-metric-label">Reasoning</span>
                  <span className="inspect-metric-val">Turn {transcript.filter((t) => t.kind === 'user').length || 1}</span>
                </div>
                <div className="inspect-metric-row">
                  <span className="inspect-metric-label">Tools</span>
                  <span className="inspect-metric-val">{liveTools > 0 ? `${liveTools} active` : 'None yet'}</span>
                </div>
                <div className="inspect-metric-row">
                  <span className="inspect-metric-label">
                    {agentLoader && agentLoader !== 'matrix' ? (
                      <LoaderIcon type={agentLoader} />
                    ) : (
                      <MatrixLoader phase="thinking" />
                    )}
                    Completion
                  </span>
                  <span className="inspect-metric-val">{elapsedSec}s</span>
                </div>
              </div>

              {liveReasoning && (
                <>
                  <div className="inspect-dashed-divider" />
                  <div className="inspect-thoughts-stream" ref={thoughtsStreamRef}>
                    <div className="inspect-thoughts-label">
                      <Icon name="brain" size={12} />
                      <span>Live reasoning</span>
                    </div>
                    <div className="inspect-thoughts-text">{liveReasoning}</div>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="chat-thinking-bar">
            <div className="thinking-bar-left">
              <span className="thinking-grid-icon">
                {agentLoader && agentLoader !== 'matrix' ? (
                  <LoaderIcon type={agentLoader} />
                ) : (
                  <MatrixLoader phase={turnPhase} />
                )}
              </span>
              <HouseButton
                type="button"
                className={`thinking-trigger-btn thinking-trigger-btn--${turnPhase}${inspectOpen ? ' is-open' : ''}`}
                onClick={() => setInspectOpen((o) => !o)}
                title="Toggle thoughts and telemetry"
                aria-expanded={inspectOpen}
              >
                <span>{turnPhase === 'writing' ? 'Writing...' : turnPhase === 'executing' ? 'Executing' : 'Thinking'}</span>
                {turnPhase !== 'writing' && (
                  <Icon name="chevron" size={10} className={`thinking-chevron${inspectOpen ? ' is-open' : ''}`} />
                )}
              </HouseButton>
              <span className="thinking-status-text">
                {turnPhase === 'writing' ? (
                  ''
                ) : turnPhase === 'executing' ? (
                  liveTool?.name ? `Running ${liveTool.name}...` : 'Executing tool...'
                ) : (
                  liveStatus ? statusLabel(liveStatus) : ''
                )}
              </span>
            </div>
            <div className="thinking-bar-right">
              <span className="thinking-timer">{elapsedSec}s</span>
              <HouseButton
                type="button"
                className="thinking-pause-btn"
                onClick={stop}
                disabled={stopping}
                title="Pause or stop turn"
                aria-label="Pause or stop"
              >
                <span className="thinking-pause-bars">
                  <span />
                  <span />
                </span>
              </HouseButton>
            </div>
          </div>
        </div>
      )}

      {/* Queued message indicator if any message was queued while running */}
      {queuedMessages.length > 0 && (
        <div className="composer-queue-preview">
          <span className="queue-badge">{queuedMessages.length} queued</span>
          <span className="queue-text">"{queuedMessages[0].text}"</span>
          <HouseButton
            type="button"
            className="queue-cancel-btn"
            onClick={() => setQueuedMessages([])}
            title="Cancel queue"
          >
            <Icon name="x" size={12} />
          </HouseButton>
        </div>
      )}

      {isGeminiChat && (
        <div
          className="composer-gemini-warning"
          style={{
            margin: '0 auto 8px',
            maxWidth: isEmpty ? 680 : '100%',
            padding: '7px 12px',
            borderRadius: '10px',
            background: 'var(--raised)',
            border: '1px solid var(--hairline)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            fontSize: '11.5px',
            color: 'var(--text-dim)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <Icon name="info" size={13} style={{ color: 'var(--warn)', flexShrink: 0 }} />
            <span>
              <strong style={{ color: 'var(--text)' }}>Google Gemini</strong> is reserved for Library synthesis. Chat turns work best on Kilo Code or OpenRouter.
            </span>
          </div>
          <HouseButton
            type="button"
            className="set-btn-sm"
            style={{
              padding: '2px 8px',
              fontSize: '11px',
              fontWeight: 500,
              background: 'var(--surface-2, var(--canvas-deep))',
              flexShrink: 0,
            }}
            onClick={() => applyModel({ provider: 'kilocode', model: 'kilo-auto/free' })}
          >
            Switch to Kilo Code (Free)
          </HouseButton>
        </div>
      )}

      {!isEmpty && Array.isArray(todos?.items) && todos.items.length > 0 && (
        <div className="mb-2">
          <TodoList
            key={activeId || 'todos'}
            items={todos.items}
            title={todos.title || 'To-dos'}
            edge="top"
            collapseOnComplete={true}
            maxHeight={220}
          />
        </div>
      )}

      {/* Tucked Top Status Strip (Branch · Workspace · Context %) */}
      {!isEmpty && (
        <ComposerStatusStrip
          workspace={workspace}
          onWorkspace={setWorkspace}
          contextStats={contextStats}
          contextOpen={contextOpen}
          onToggleContext={() => {
            setContextOpen((o) => !o)
            setPlusOpen(false)
            setGuardOpen(false)
            setModelOpen(false)
          }}
          onCloseContext={() => setContextOpen(false)}
          onCompact={handleCompactContext}
        />
      )}

      {/* Unified Composer Card (1:1 Design Language across Hero & Active Bottom Bar) */}
      <div
        className={`composer-card${isEmpty ? ' composer-card--hero' : ''}${composerDragOver ? ' is-drag-over' : ''}`}
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault()
            setComposerDragOver(true)
          }
        }}
        onDragLeave={() => setComposerDragOver(false)}
        onDrop={(e) => {
          setComposerDragOver(false)
          const files = [...(e.dataTransfer?.files || [])]
          if (files.length) {
            e.preventDefault()
            uploadFiles(files)
          }
        }}
      >
        <DocumentCardsTray
          attachments={attachments}
          uploadingFiles={uploadingFiles}
          uploadingCount={uploadingCount}
          onRemove={removeAttachment}
        />

        <AnimatePresence initial={false}>
          {(goalOpen || activeGoal) && (
            <motion.div
              initial={{ opacity: 0, y: -4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.98 }}
              transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
              className="composer-goal-banner"
            >
              <Icon name="target" size={14} className="composer-goal-icon" />
              <HouseInput
                ref={goalInputRef}
                type="text"
                className="composer-goal-input"
                value={activeGoal}
                onChange={(e) => setActiveGoal(e.target.value)}
                placeholder="Set a concise goal for this turn…"
                aria-label="Turn goal"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    textareaRef.current?.focus()
                  } else if (e.key === 'Escape') {
                    setGoalOpen(false)
                    setActiveGoal('')
                  }
                }}
              />
              <HouseButton
                type="button"
                className="composer-goal-clear"
                onClick={() => {
                  setGoalOpen(false)
                  setActiveGoal('')
                }}
                aria-label="Clear goal"
                title="Clear goal"
              >
                <Icon name="x" size={12} />
              </HouseButton>
            </motion.div>
          )}
        </AnimatePresence>

        {quotedReference && (
          <div className="composer-quote-banner" role="region" aria-label="Quoted text">
            <div className="composer-quote-main">
              <div className="composer-quote-header">
                <Icon name={quotedReference.isQuestion ? 'info' : 'quote'} size={12} className="composer-quote-icon" />
                <span>{quotedReference.isQuestion ? 'Explain snippet' : 'Quoted selection'}</span>
              </div>
              <div className="composer-quote-snippet">
                &ldquo;{quotedReference.text}&rdquo;
              </div>
            </div>
            <HouseButton
              type="button"
              className="composer-quote-remove"
              onClick={() => setQuotedReference(null)}
              title="Remove quote"
              aria-label="Remove quote"
            >
              <Icon name="x" size={13} />
            </HouseButton>
          </div>
        )}

        {/* Prompt Row */}
        <div className="composer-card-input-wrap">
          {activeTag && (
            <span className="composer-active-tag">
              {activeTag.type === 'connector' ? (
                <ServiceIcon name={activeTag.name} size={12} />
              ) : (
                <Icon name={activeTag.icon || 'grid'} size={12} />
              )}
              <span className="composer-active-tag-label">{activeTag.label}</span>
              <HouseButton
                type="button"
                className="composer-active-tag-remove"
                onClick={() => setActiveTag(null)}
                aria-label={`Remove ${activeTag.label}`}
              >
                <Icon name="x" size={10} />
              </HouseButton>
            </span>
          )}
          <SmoothTextarea
            textareaRef={textareaRef}
            rows={1}
            value={input}
            placeholder={
              turnState === 'running'
                ? 'Add context while this runs'
                : 'Hi, what do you need today?'
            }
            aria-label="Message"
            onChange={(e) => {
              setInput(e.target.value)
              runAc(e.target.value, activeId)
              e.target.style.height = 'auto'
              e.target.style.height = `${Math.min(e.target.scrollHeight, 260)}px`
            }}
            onPaste={(e) => {
              const files = [...(e.clipboardData?.files || [])]
              if (files.length) { e.preventDefault(); uploadFiles(files) }
            }}
            onKeyDown={(e) => {
              if (acItems.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault()
                setAcIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : acItems.length - 1)) % acItems.length)
                return
              }
              if (acItems.length && (e.key === 'Enter' || e.key === 'Tab')) {
                e.preventDefault()
                acceptAc(acItems[acIndex])
                return
              }
              if (acItems.length && e.key === 'Escape') {
                e.stopPropagation()
                setAcItems([])
                if (turnState === 'running') stop()
                return
              }
              if (e.key === 'ArrowUp' && !input && lastSent) {
                e.preventDefault()
                setInput(lastSent)
                return
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (turnState === 'running') {
                  handleQueue()
                } else {
                  send()
                }
              }
            }}
          />
        </div>

        {/* Bottom Bar Controls (1:1 Video Layout) */}
        <div className="composer-card-bottom-bar">
          <div className="composer-card-tools-left">
            <HouseButton
              type="button"
              data-plus-trigger="true"
              className={`composer-plus-circle${plusOpen ? ' is-active' : ''}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                setPlusOpen((o) => !o)
                setModelOpen(false)
                setGuardOpen(false)
                setContextOpen(false)
              }}
              title={`Add files, goal, plugins — ${MOD_LABEL}+/`}
              aria-label={plusOpen ? 'Close add menu' : 'Add attachments or context'}
              aria-expanded={plusOpen}
            >
              <span className="composer-plus-icon">
                <Icon name="plus" size={16} weight="bold" />
              </span>
            </HouseButton>

            <div className="composer-anchor-wrap">
              <HouseButton
                type="button"
                data-guard-trigger="true"
                className={`composer-perm-pill${guardOpen ? ' is-active' : ''}${mode === 'plan' ? ' is-plan' : ''}${guard === 'full-access' || guard === 'full' ? ' is-bypass' : ''}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  setGuardOpen((o) => !o)
                  setPlusOpen(false)
                  setModelOpen(false)
                  setContextOpen(false)
                }}
                title={`Permissions: ${permMeta.label} — ${permMeta.desc}`}
                aria-expanded={guardOpen}
              >
                <Icon name={permMeta.icon} size={15} />
                <span>{permMeta.label}</span>
              </HouseButton>

              <AnimatePresence>
                {guardOpen && (
                  <GuardMenu
                    guard={guard}
                    mode={mode}
                    placement={isEmpty ? 'down' : 'up'}
                    onSelect={({ guard: nextGuard, mode: nextMode }) => {
                      if (nextMode) setMode(nextMode)
                      if (nextGuard) setGuard(nextGuard)
                    }}
                    onClose={() => setGuardOpen(false)}
                  />
                )}
              </AnimatePresence>
            </div>

            <HouseButton
              type="button"
              className={`composer-perm-pill composer-skills-pill${plusOpen ? ' is-open' : ''}`}
              onClick={() => setView('capabilities')}
              title={`Skills & connectors — ${MOD_LABEL}+4`}
            >
              <Blocks size={14} strokeWidth={1.8} />
              <span>Skills &amp; connectors</span>
            </HouseButton>

            {!isEmpty && (
              <HouseButton
                type="button"
                className={`composer-subtle-icon-btn${terminalOpen ? ' is-active' : ''}`}
                onClick={toggleTerminal}
                title="Toggle Interactive Terminal"
                aria-label="Toggle terminal"
              >
                <Icon name="term" size={15} />
              </HouseButton>
            )}
          </div>

          <div className="composer-card-tools-right">
            <div className="composer-model-pill-wrap">
              <HouseButton
                type="button"
                data-model-trigger="true"
                className={`composer-model-pill${modelOpen ? ' is-open' : ''}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  setModelOpen((o) => !o)
                  setPlusOpen(false)
                  setGuardOpen(false)
                  setContextOpen(false)
                }}
                title="Model & reasoning effort"
                aria-expanded={modelOpen}
              >
                <span className="composer-model-name">{shownModel}</span>
                <Icon name="chevron-down" size={11} className="composer-model-chevron" />
              </HouseButton>

              <AnimatePresence>
                {modelOpen && (
                  <ModelMenu
                    placement={isEmpty ? 'down' : 'up'}
                    provider={active?.provider ?? draftProvider}
                    model={active?.model ?? draftModel}
                    effort={effort}
                    effortLevels={variantInfo?.supported || modelCaps?.effort_levels}
                    supportsEffort={!modelCaps || modelCaps.supports_effort !== false}
                    onEffortChange={(nextEffort) => {
                      setEffort(nextEffort)
                      const modelId = active?.model || draftModel || ''
                      if (modelId) api.setVariant(modelId, nextEffort).catch(() => {})
                    }}
                    onChange={applyModel}
                    onClose={() => setModelOpen(false)}
                  />
                )}
              </AnimatePresence>
            </div>

            {/* Real Voice Dictation Mic Button */}
            <HouseButton
              type="button"
              className={`composer-mic-btn${micState === 'recording' ? ' is-recording' : ''}${micState === 'transcribing' ? ' is-transcribing' : ''}`}
              onClick={toggleDictation}
              disabled={micState === 'transcribing'}
              title={
                micState === 'recording'
                  ? 'Stop recording and transcribe'
                  : micState === 'transcribing'
                    ? 'Transcribing audio…'
                    : 'Voice dictation'
              }
              aria-label={micState === 'recording' ? 'Stop recording' : 'Voice dictation'}
            >
              {micState === 'recording' ? (
                <span className="composer-mic-bars" aria-hidden="true">
                  <span className="composer-mic-bar" />
                  <span className="composer-mic-bar" />
                  <span className="composer-mic-bar" />
                </span>
              ) : (
                <Icon name="mic" size={16} />
              )}
            </HouseButton>

            {/* Circular Accent Send / Stop Button */}
            {turnState === 'running' ? (
              <>
                <HouseButton
                  type="button"
                  className="composer-send-circle is-stop"
                  onClick={stop}
                  disabled={stopping}
                  title="Stop turn — Esc"
                  aria-label="Stop"
                >
                  <span className="composer-stop-square" />
                </HouseButton>
                <HouseButton
                  type="button"
                  className="composer-queue-btn"
                  onClick={handleQueue}
                  title="Queue message to run after current turn — Enter"
                  aria-label="Queue"
                >
                  <span>Queue</span>
                  <span className="composer-queue-symbol">↵</span>
                </HouseButton>
              </>
            ) : (
              <HouseButton
                type="button"
                className="composer-send-circle"
                onClick={() => send()}
                disabled={!input.trim() && attachments.length === 0 && !quotedReference}
                title="Send — Enter"
                aria-label="Send"
              >
                <Icon name="arrow-up" size={16} weight="bold" />
              </HouseButton>
            )}
          </div>
        </div>
      </div>
    </div>
  )

  return (
    <div className="view view--flush">
      <HouseInput
        ref={fileRef}
        type="file"
        multiple
        hidden
        onChange={(e) => { uploadFiles([...e.target.files]); e.target.value = '' }}
      />

      <div className="chat-main">

        {isEmpty ? (
          <motion.div
            className="hero-stack"
            initial="hidden"
            animate="show"
            variants={{
              hidden: { opacity: 0 },
              show: {
                opacity: 1,
                transition: { staggerChildren: 0.07, delayChildren: 0.03 },
              },
            }}
          >
            <div className="hero-stack-inner">
              {/* Brand Logo Mark */}
              <motion.div
                className="hero-brand-mark"
                variants={{
                  hidden: { opacity: 0, y: 8 },
                  show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1] } },
                }}
              >
                <BrandMark size={52} glow />
              </motion.div>

              {/* Dynamic Greeting */}
              <motion.div
                className="hero-greeting-wrap"
                variants={{
                  hidden: { opacity: 0, y: 8 },
                  show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1] } },
                }}
              >
                <h1 className="hero-headline">{heroGreeting}</h1>
              </motion.div>

              {/* Composer Input Bar */}
              <motion.div
                className="hero-composer-wrap"
                variants={{
                  hidden: { opacity: 0, y: 10 },
                  show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1] } },
                }}
              >
                {composer}
              </motion.div>

              {/* Suggested Actions List */}
              <motion.div
                className="hero-suggestions-list"
                variants={{
                  hidden: { opacity: 0, y: 8 },
                  show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1] } },
                }}
              >
                {suggestedActions.map((item) => (
                  <HouseButton
                    key={item.id}
                    type="button"
                    className="hero-suggestion-row"
                    onClick={item.action}
                  >
                    <span className="hero-suggestion-icon">
                      <Icon name={item.icon} size={18} />
                    </span>
                    <span className="hero-suggestion-label">{item.label}</span>
                  </HouseButton>
                ))}
              </motion.div>
            </div>
          </motion.div>
        ) : (
          <>
            {pins.length > 0 && (
              <div className={`pin-strip${pinsOpen ? ' open' : ''}`}>
                <HouseButton
                  type="button"
                  className="pin-strip-head"
                  onClick={() => setPinsOpen((o) => !o)}
                  aria-expanded={pinsOpen}
                >
                  <Icon name="pin" size={12} weight="fill" />
                  <span>{pins.length} pinned</span>
                  <Icon name="chevron" size={11} className="pin-strip-caret" />
                </HouseButton>
                {pinsOpen && (
                  <div className="pin-strip-list">
                    {pins.map((item) => (
                      <HouseButton
                        key={item.id}
                        type="button"
                        className="pin-chip"
                        onClick={() => jumpToItem(item.id)}
                        title={item.text}
                      >
                        <span className="pin-chip-who">{item.kind === 'user' ? 'you' : 'amethyst'}</span>
                        <span className="pin-chip-text">{item.text.replace(/\s+/g, ' ').slice(0, 90)}</span>
                        <span
                          role="button"
                          tabIndex={0}
                          className="pin-chip-off"
                          aria-label="Unpin"
                          onClick={(e) => { e.stopPropagation(); onPin(item, false) }}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); onPin(item, false) } }}
                        >
                          <Icon name="x" size={11} />
                        </span>
                      </HouseButton>
                    ))}
                  </div>
                )}
              </div>
            )}
            {/* The transcript fades at whichever edge it actually runs past,
                so a reply that continues above the fold says so without a rule
                across the page. */}
            <FadeScrollArea className="chat-scroll" scrollRef={scrollRef} onScroll={onScroll} fadeHeight={28}>
              <div className={`chat-stream${settledStream ? ' is-settled' : ''}`}>
                {loadError && (
                  <div className="chat-note chat-note--bad" role="status">
                    <Icon name="alert" size={14} />
                    <span>This conversation&rsquo;s messages could not be loaded. {loadError}</span>
                    <HouseButton
                      type="button"
                      className="btn btn--small"
                      onClick={() => loadMessages(activeId)}
                    >
                      Try again
                    </HouseButton>
                  </div>
                )}
                {openedEmpty && (
                  <div className="chat-note" role="status">
                    <Icon name="chat" size={14} />
                    <span>
                      <strong>{active?.title || 'This conversation'}</strong> has no messages yet.
                      {' '}Its first turn never reached the transcript — ask again below.
                    </span>
                  </div>
                )}
                <MessageGroup spacing="default" className="chat-message-group">
                  {transcript.map((item, idx) => (
                    <div key={item.id} data-item={item.id} className="stream-item">
                      <Msg
                        item={item}
                        minimalToolbar={item.kind === 'assistant' && !lastAssistantIndices.has(idx)}
                        onOpenArtifact={openArtifacts}
                        onPin={onPin}
                        busy={turnState !== 'idle'}
                        onApprovePlan={approvePlan}
                        onAnswerQuestion={answerQuestion}
                        onDismissQuestion={dismissQuestion}
                        onSettleConnection={settleConnection}
                        onDiscardPlan={discardPlan}
                        onEditPlanStep={editPlanStep}
                        onResume={resumeAnswer}
                        setInput={setInput}
                        textareaRef={textareaRef}
                        conversationId={activeId}
                        isEditing={editingMessageId === item.rowId || (item.id && editingMessageId === item.id)}
                        onStartEdit={() => setEditingMessageId(item.rowId || item.id)}
                        onCancelEdit={() => setEditingMessageId(null)}
                        onSaveEdit={handleSaveMessageEdit}
                        onOpenFullScreen={() => setFullScreenMessage(item)}
                        onRegenerate={(targetItem, fallback) => handleRegenerateAnswer(targetItem || item, fallback)}
                        onExportDocx={handleExportDocx}
                        onBranchInNewChat={handleBranchInNewChat}
                        onViewSources={handleViewSources}
                        onRefer={handleQuoteRefer}
                        onAskQuote={handleAskQuote}
                      />
                    </div>
                  ))}
                </MessageGroup>
                {turnState === 'running' && (liveTool || cleanLiveBuffer || liveReasoning || (liveRef.current.turnEvents && liveRef.current.turnEvents.length > 0)) && (
                  <div className="msg msg-assistant is-live">
                    {(liveTool || liveReasoning || (liveRef.current.turnEvents && liveRef.current.turnEvents.length > 0) || liveRef.current.completedReasoning) && (
                      <TurnTrace
                        events={liveRef.current.turnEvents || []}
                        live={liveTool}
                        liveBuffer={cleanLiveBuffer}
                        reasoning={liveReasoning || liveRef.current.completedReasoning}
                        running={Boolean(liveTool || liveReasoning || !cleanLiveBuffer)}
                        status={liveStatus}
                        lastEventAt={liveRef.current.lastEventAt || Date.now()}
                        ms={liveRef.current.reasoningStart ? Date.now() - liveRef.current.reasoningStart : (liveRef.current.completedReasoningMs || 0)}
                        todos={todos}
                        onOpenArtifact={openArtifacts}
                      />
                    )}
                    {cleanLiveBuffer && (
                      <div className="msg-body">
                        <Markdown
                          text={cleanLiveBuffer}
                          streaming={true}
                          sources={extractSourcesFromMessage({
                            text: cleanLiveBuffer,
                            toolCalls: (liveRef.current.turnEvents || [])
                              .filter((e) => e.type === 'tool' && e.call)
                              .map((e) => e.call),
                          })}
                        />
                      </div>
                    )}
                  </div>
                )}
                {pending.length > 0 && (
                  <div ref={pendingAnchorRef} className="w-full my-3 flex flex-col gap-2 justify-start">
                    {pending.map((p) => (
                      <ToolApprovalCard
                        key={p.id}
                        item={p}
                        onDecide={onDecide}
                      />
                    ))}
                  </div>
                )}
              </div>
            </FadeScrollArea>
            {/* The map of the conversation, down the right edge. */}
            <TurnRail
              items={transcript}
              scrollRef={scrollRef}
              onJump={(id) => {
                const el = scrollRef.current?.querySelector(`[data-item="${id}"]`)
                // The rail is a deliberate move away from the bottom, so it also
                // switches the stream off follow -- otherwise the next token
                // yanks the view straight back.
                setAtBottom(false)
                el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }}
            />

            {!atBottom && (
              <HouseButton
                type="button"
                className="jump-latest"
                onClick={() => { setAtBottom(true); const el = scrollRef.current; el?.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }) }}
              >
                <Icon name="down" size={13} /> latest
              </HouseButton>
            )}
            {composer}
          </>
        )}
        <TerminalDrawer />
      </div>

      {panel && !compact && view === 'chat' && (
        panelMode === 'sources' ? (
          <SourcesSidePanel
            sources={activeSources}
            activeUrl={activeSourceUrl}
            duration="3s"
            onClose={() => { setPanel(false); setPanelMode('artifacts') }}
          />
        ) : (
          <ArtifactSide
            artifacts={artifacts}
            activeArtifact={activeArtifact}
            onSelectArtifact={setActiveArtifact}
            streamingArtifact={streamingArtifact}
            freshArtifact={freshArtifact}
            expanded={panelExpanded}
            onToggleExpand={togglePanelExpanded}
            onClose={() => { setPanelExpanded(false); setPanel(false) }}
          />
        )
      )}

      {/* Inline ToolApprovalCard renders inside the stream per Craftwork / beUI spec */}
      {fullScreenMessage && (
        <div className="modal-overlay response-editor-modal-overlay" onClick={() => setFullScreenMessage(null)}>
          <div className="response-editor-modal-window" onClick={(e) => e.stopPropagation()}>
            <ResponseEditor
              initialText={fullScreenMessage.text}
              conversationId={activeId}
              messageId={fullScreenMessage.rowId}
              isFullScreen
              onSave={async (newText) => {
                await handleSaveMessageEdit(fullScreenMessage, newText)
                setFullScreenMessage(null)
              }}
              onCancel={() => setFullScreenMessage(null)}
              onCloseFullScreen={() => setFullScreenMessage(null)}
            />
          </div>
        </div>
      )}
    </div>
  )
}
