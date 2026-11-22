import { Button as HouseButton, Input as HouseInput } from '../components/ui/bento/index.jsx'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
import EffortMenu from '../components/EffortMenu.jsx'
import ContextPopover from '../components/ContextPopover.jsx'
import GuardMenu from '../components/GuardMenu.jsx'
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
import { motion } from 'framer-motion'
import { Blobatar } from "@blobatar/react"
import "blobatar/motion.css"
import ClaudeActivity from '../components/agents/claude-activity/ClaudeActivity.jsx'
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

      // A widget was persisted as a fenced block in its own message, because
      // the message table has no column for one. This is what rebuilds it when
      // the conversation is reopened; `null` for every ordinary answer.
      const widget = parseWidgetEnvelope(m.content ?? '')
      const blocks = parseContentBlocks(m.content ?? '')
      return [{
        id: nextId(),
        rowId: m.id,
        kind: 'assistant',
        text: widget ? '' : (m.content ?? ''),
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
    conversations, refreshConvs, updateConversationOptimistic, activeId, setActiveId, setRenaming,
    caps, setCapEnabled, refreshCaps, setCapabilitiesTab,
    workspace, setWorkspace, notify,
    panel, setPanel, compact, view,
    panelExpanded, setPanelExpanded, togglePanelExpanded,
    pendingPrompt, setPendingPrompt,
    defaultGuard, defaultEffort, agentLoader,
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
  const [uploadingCount, setUploadingCount] = useState(0)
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
  const [guard, setGuard] = useState(defaultGuard || 'guard')
  const [effort, setEffort] = useState(defaultEffort || 'high')
  const [variantInfo, setVariantInfo] = useState(null)
  const [modelCaps, setModelCaps] = useState(null)
  const [guardOpen, setGuardOpen] = useState(false)
  const [effortOpen, setEffortOpen] = useState(false)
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

  const abortRef = useRef(null)
  const scrollRef = useRef(null)
  const textareaRef = useRef(null)
  const fileRef = useRef(null)
  const acTimerRef = useRef(null)
  const liveRef = useRef({ buffer: '', reasoning: '', reasoningStart: 0, tool: null, status: null, turnEvents: [], completedReasoning: '', completedReasoningMs: 0 })
  // One counter per turn. The stream outlives the answer -- memory extraction
  // runs after `done` -- so a turn that has already been superseded must not be
  // allowed to reset the composer when its stream finally closes.
  const turnTokenRef = useRef(0)
  const runningRef = useRef(null)
  const settledRef = useRef(true)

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

  /* Loading a transcript has three outcomes, and two of them used to render
     identically. A conversation with no rows and a conversation whose rows
     could not be fetched both ended as `items = []`, which draws the landing
     hero -- so opening either one from the history column looked like the
     click had bounced back to the front page. The error is kept so the
     transcript can say which of the three happened. */
  const loadMessages = useCallback(async (cid) => {
    setLoadError(null)
    if (!cid) { setItems([]); return }
    try {
      const rows = historyToItems(await api.messages(cid))
      /* How the last turn ended, asked of the server rather than remembered.
         A turn whose process was killed wrote nothing here before -- it just
         stopped -- and one that failed with half an answer lost its "Continue
         the answer" button on reload, because the flag only ever existed on the
         terminal frame. The run row is the source of truth for both. */
      const run = await api.runState(cid).catch(() => null)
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
      setItems(rows)
    } catch (err) {
      toast(err.message, 'bad')
      setItems([])
      setLoadError(err.message)
    }
  }, [toast])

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

  // A reload lands here with a conversation id from the last session, so the
  // transcript has to be fetched before anything is typed.
  //
  // Never underneath a running turn, though. Sending the first message of a new
  // conversation sets the id, which fires this, which used to race the stream
  // and replace the message that had just been typed with whatever the database
  // had a moment ago -- the "sometimes the prompt does nothing" case.
  useEffect(() => {
    // Only the running turn's *own* conversation is protected from the
    // refetch. Skipping it for any id at all meant that leaving a conversation
    // mid-turn moved the highlight in the sidebar and left the transcript
    // showing the conversation you had just left.
    if (runningRef.current && runningRef.current === activeId) return
    loadMessages(activeId)
    loadArtifacts(activeId)
    refreshCaps(activeId)
  }, [activeId, loadMessages, loadArtifacts, refreshCaps])

  /* Leaving a conversation stops the turn it was running, rather than being
     refused because of it.

     Refusing is what these did, and a refusal that surfaces only as a toast is
     indistinguishable from a dead row in the sidebar -- which is exactly how it
     was reported: "the sidebar doesn't take you to the conversation". A turn
     that has gone quiet holds the refusal for the full three minutes of the
     silence watchdog, so the window for it is not small. Clicking another
     conversation is not an ambiguous gesture: it says stop showing me this one.

     `stop` is defined further down and captured through a ref rather than
     moved, because `notifyDone` lists `selectConversation` in its dependencies
     above where `stop` exists. */
  const stopRef = useRef(null)

  const leaveTurn = useCallback(() => {
    if (turnState === 'idle') return
    const cid = runningRef.current || activeId
    if (cid) {
      api.stopTurn(cid).catch(() => {})
    }
    abortRef.current?.abort()
    runningRef.current = null
    settledRef.current = true
    setTurnState('idle')
    setStopping(false)
    setTool(null)
    setStatus(null)
  }, [turnState, activeId, setTool, setStatus])

  const selectConversation = useCallback((cid) => {
    if (cid === activeId) return
    leaveTurn()
    setActiveId(cid)
  }, [activeId, leaveTurn, setActiveId])

  const startFresh = useCallback(() => {
    leaveTurn()
    setActiveId(null)
    setItems([])
    setInput('')
    setTimeout(() => textareaRef.current?.focus(), 0)
  }, [leaveTurn, setActiveId])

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

  const pushAssistant = useCallback(() => {
    const { buffer, reasoning, reasoningStart, turnEvents = [], completedReasoning, completedReasoningMs } = liveRef.current
    const r = reasoning || completedReasoning || ''
    const rMs = reasoningStart ? (Date.now() - reasoningStart) : (completedReasoningMs || 0)

    const events = turnEvents && turnEvents.length ? [...turnEvents] : []
    if (r && !events.some((e) => e.type === 'thought' && e.text === r)) {
      events.unshift({ type: 'thought', text: r, ms: rMs })
    }

    if (buffer) {
      setItems((prev) => [...prev, {
        id: nextId(),
        kind: 'assistant',
        text: buffer,
        callsRaw: [],
        traceEvents: events.length ? events : undefined,
        traceReasoning: r || undefined,
        traceMs: rMs || undefined,
      }])
      liveRef.current.buffer = ''
      setBuffer('')
    } else if (events.length) {
      const hasTools = events.some((e) => e.type === 'tool' || e.call)
      if (hasTools) {
        setItems((prev) => [...prev, { id: nextId(), kind: 'trace', events, ms: rMs }])
      } else if (r) {
        setItems((prev) => [...prev, { id: nextId(), kind: 'reasoning', text: r, ms: rMs }])
      }
    }

    liveRef.current.reasoning = ''
    liveRef.current.reasoningStart = 0
    liveRef.current.turnEvents = []
    liveRef.current.completedReasoning = ''
    liveRef.current.completedReasoningMs = 0
    setReasoning('')
  }, [setBuffer, setReasoning])

  const pushNote = useCallback((tone, text, extras) => {
    pushAssistant()
    setItems((prev) => [...prev, { id: nextId(), kind: 'note', tone, text: text ?? '', ...extras }])
  }, [pushAssistant])

  /* The stream is closed. Everything it said is already on screen.

     This deliberately does not refetch the transcript. It used to, and the
     refetch is what made every finished turn flicker and then lose its own
     thinking: reasoning, warnings and the memory note are stream-only events
     that were never written to the database, so replacing the local transcript
     with the stored one silently deleted them a second after they appeared. */
  const finish = useCallback(() => {
    settledRef.current = true
    pushAssistant()
    setTurnState('idle')
    setStopping(false)
    setTool(null)
    // `settle` clears this and `done` always goes through `settle` -- but a
    // stream that closes with no terminal frame lands here instead, and used
    // to leave the last status ("Running view_file") behind a finished turn.
    setStatus(null)
    setPending([])
    setElsewhere([])
    refreshConvs()
    // A turn is when connectors reconcile, so the tool count and any connector
    // failure only become knowable once one has run.
    refreshHealth()
    refreshCaps()
  }, [pushAssistant, refreshConvs, refreshHealth, refreshCaps, setTool, setStatus])

  /* `done`, `guard` and `error` end the turn as far as anyone typing is
     concerned, even though the stream stays open behind them: memory extraction
     is a second model call that runs after `done`. Waiting for the stream to
     close before releasing the composer is what put a second "thinking" line
     under a finished answer and left the field disabled for seconds after the
     reply had arrived. */
  const settle = useCallback(() => {
    settledRef.current = true
    pushAssistant()
    setTool(null)
    setStatus(null)
    setTurnState('idle')
    setStopping(false)
    refreshConvs()
  }, [pushAssistant, setTool, setStatus, refreshConvs])

  /* One desktop notification for a finished turn, titled by the conversation it
     belongs to. The store decides whether to actually show it (opted in,
     permission granted, tab in the background) -- here we only say what it says
     and what clicking it does: come back to this conversation. */
  const notifyDone = useCallback((title, body) => {
    const cid = runningRef.current
    const conv = conversations.find((c) => c.id === cid)
    const heading = conv?.title ? `${title} — ${conv.title}` : title
    notify(heading, body || '', () => { if (cid) selectConversation(cid) })
  }, [notify, conversations, selectConversation])

  const onEvent = useCallback((evt) => {
    liveRef.current.lastEventAt = Date.now()
    switch (evt.type) {
      case 'assistant_delta':
        if (liveRef.current.reasoning) {
          const r = liveRef.current.reasoning
          const rMs = liveRef.current.reasoningStart ? Date.now() - liveRef.current.reasoningStart : 0
          liveRef.current.completedReasoning = r
          liveRef.current.completedReasoningMs = rMs
          if (!liveRef.current.turnEvents) liveRef.current.turnEvents = []
          if (!liveRef.current.turnEvents.some((e) => e.type === 'thought' && e.text === r)) {
            liveRef.current.turnEvents.unshift({ type: 'thought', text: r, ms: rMs })
          }
          liveRef.current.reasoning = ''
          liveRef.current.reasoningStart = 0
          setReasoning('')
        }
        liveRef.current.buffer += evt.text ?? ''
        setBuffer(liveRef.current.buffer)
        break
      case 'reasoning_delta':
        if (!liveRef.current.reasoningStart) liveRef.current.reasoningStart = Date.now()
        liveRef.current.reasoning += evt.text ?? ''
        setReasoning(liveRef.current.reasoning)
        break
      case 'assistant_text':
        setBuffer(evt.text ?? '')
        break
      // The turn answered with UI instead of prose. It streamed no deltas, so
      // there is nothing in the buffer to flush into -- the item is pushed
      // whole, the way a tool result is.
      case 'widget': {
        pushAssistant()
        const textContent = evt.text || ''
        const blocks = textContent ? parseContentBlocks(textContent) : []
        setItems((prev) => [...prev, {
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
        if (liveRef.current.buffer) {
          pushAssistant()
        }
        if (evt.name !== 'ask_user' && evt.name !== 'ask_question') {
          setTool({ name: evt.name, arguments: evt.arguments ?? {}, status: 'running' })
        }
        break
      case 'tool_result': {
        const t = liveRef.current.tool
        if (evt.name !== 'ask_user' && evt.name !== 'ask_question' && t?.name !== 'ask_user' && t?.name !== 'ask_question') {
          const toolName = t?.name ?? evt.name
          const toolArgs = t?.arguments ?? {}
          const isError = Boolean(evt.is_error)
          const toolContent = evt.content ?? ''

          if (!liveRef.current.turnEvents) liveRef.current.turnEvents = []
          liveRef.current.turnEvents.push({
            type: 'tool',
            call: {
              name: toolName,
              arguments: toolArgs,
              content: toolContent,
              status: isError ? 'error' : 'done',
            },
            status: isError ? 'error' : 'done',
          })

          const auth = extractComposioAuth(toolContent, toolName)
          if (auth) {
            setItems((prev) => [...prev, {
              id: nextId(),
              kind: 'tool',
              name: toolName,
              arguments: toolArgs,
              content: toolContent,
              isError,
            }])
          }
        }
        setTool(null)
        break
      }
      // The model asking before it builds the wrong thing. The turn is
      // suspended on the other end of this, so the card is the only thing that
      // can resume it.
      case 'question_required':
        pushAssistant()
        // The turn is now parked on this card. Say so in the status line from
        // the first moment rather than at the next heartbeat: everything that
        // follows is silence, and silence alone reads as a turn still working.
        setStatus({ state: 'awaiting_input' })
        setItems((prev) => (prev.some((it) => it.askId === evt.id) ? prev : [...prev, {
          id: nextId(),
          kind: 'question',
          askId: evt.id,
          questions: evt.questions ?? [],
          settled: null,
        }]))
        break
      // It stopped waiting -- answered here, answered elsewhere, or timed out.
      // Marked settled either way so a stale card cannot be submitted into a
      // future nothing is holding.
      case 'question_settled':
        setItems((prev) => prev.map((it) => (
          it.askId === evt.id && !it.settled ? { ...it, settled: (evt.answers && evt.answers.length > 0) ? evt.answers : (it.settled || []) } : it
        )))
        // Suspended no more. The loop's own `status` frame overwrites this as
        // soon as it has one; until then the line should not still be claiming
        // an answer is owed.
        setStatus(null)
        break
      case 'confirmation_required':
        // The turn is suspended until this is answered. The frame carries the
        // request id, which polling cannot supply unambiguously when two calls
        // to the same tool are pending.
        setStatus({ state: 'awaiting_approval' })
        setPending((p) => (p.some((x) => x.id === evt.request_id) ? p : [...p, {
          id: evt.request_id,
          tool_name: evt.tool_name,
          operation_key: evt.operation_key,
          risk: evt.risk,
          reason: evt.reason,
          arguments: evt.arguments ?? {},
        }]))
        break
      case 'connection_required':
        // A call failed for want of a connected app and the turn parked on it.
        // The card is the resume; the status line says so from the first
        // moment, for the same reason the question card does.
        setStatus({ state: 'awaiting_connection' })
        setItems((prev) => (prev.some((it) => it.waitId === evt.wait_id) ? prev : [...prev, {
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
        setItems((prev) => [...prev, { id: nextId(), kind: 'memory', text: parts.join(' — ') }])
        break
      }
      // The plan itself, as data. Rendered as steps with Approve and Discard
      // rather than as prose, which is the whole reason it is a tool call.
      case 'plan':
        pushAssistant()
        setItems((prev) => [...prev, {
          id: nextId(),
          kind: 'plan',
          summary: evt.summary ?? '',
          steps: evt.steps ?? [],
          settled: false,
        }])
        break
      // What the turn is doing right now. Every one of these already happened
      // inside the loop and none of it was visible: the composer said
      // "Thinking" from the moment a turn opened until the first token, whether
      // the wait was retrieval, a cold connector or a provider retry.
      case 'status':
        setStatus(evt.state ? { state: evt.state, tool: evt.tool, server: evt.server, provider: evt.provider, message: evt.message } : null)
        break
      // Progress through an approved plan, as the model reported it. Applied to
      // the last plan card, which is the one that was approved.
      case 'step_started':
        setItems((prev) => markPlan(prev, (plan) => ({ ...plan, runningStep: evt.number })))
        break
      case 'step_done':
        setItems((prev) => markPlan(prev, (plan) => ({
          ...plan,
          runningStep: plan.runningStep === evt.number ? null : plan.runningStep,
          doneSteps: [...(plan.doneSteps ?? []), evt.number],
        })))
        break
      case 'done':
        if (evt.text) {
          setItems((prev) => {
            const last = prev[prev.length - 1]
            if (last && last.kind === 'assistant' && (!last.text || !last.blocks?.length)) {
              const blocks = parseContentBlocks(evt.text)
              return [
                ...prev.slice(0, -1),
                {
                  ...last,
                  text: evt.text,
                  blocks: blocks.length > 0 ? blocks : last.blocks,
                  widget: last.widget || parseWidgetEnvelope(evt.text),
                },
              ]
            }
            return prev
          })
        }
        // `execution_logs.duration_ms` has held this since logging shipped and
        // nothing ever read it. Asked immediately or not at all.
        if (evt.duration_ms != null) {
          setItems((prev) => [...prev, {
            id: nextId(),
            kind: 'cost',
            steps: evt.steps ?? evt.iterations ?? 0,
            tools: evt.tools ?? 0,
            durationMs: evt.duration_ms,
          }])
        }
        // If the provider/model changed (fallback), refresh the conversation list
        // so the model picker shows the model that actually answered.
        if (evt.provider && evt.model) {
          refreshConvs()
        }
        // A widget turn's text is the fenced payload it was persisted as, which
        // is not something to read out in a desktop notification.
        notifyDone('Reply ready', parseWidgetEnvelope(evt.text) ? 'An interactive answer is ready.' : evt.text)
        settle()
        break
      case 'guard': pushNote('guard', evt.reason); notifyDone('Turn stopped', evt.reason); settle(); break
      case 'error': {
        const errMessage = evt.message || 'The model connection was interrupted. Please try again.'
        pushNote('error', errMessage, {
          resumable: Boolean(evt.resumable),
          hasPartial: Boolean(evt.has_partial),
          statusCode: evt.status_code,
          provider: evt.provider,
          providerMessage: evt.provider_message,
        })
        notifyDone('Turn failed', errMessage)
        settle()
        break
      }
      // Not terminal: the loop is continuing a turn that came back empty or
      // truncated, and the composer stays disabled while it does.
      case 'warning': pushNote('warning', evt.message); break
      // A keepalive during a long tool call. Nothing to render -- its whole job
      // is done by having arrived: the `beat()` wrapping onEvent has already
      // reset the silence watchdog, and the byte kept the socket alive.
      //
      // Except when it says what the silence is for. A turn parked on the gate
      // or on a question goes quiet for exactly the reason a turn buried in a
      // long tool call does, and only one of those is the reader's to unblock,
      // so the tag is what turns a spinner into an ask. The reverse matters as
      // much: a heartbeat with no tag after an answer means the turn moved on,
      // and leaving "Waiting for your answer" up would be the interface asking
      // again for something it already has.
      case 'ping': {
        const held = evt.waiting_on
          ? {
              state:
                evt.waiting_on === 'approval' ? 'awaiting_approval'
                  : evt.waiting_on === 'connection' ? 'awaiting_connection'
                    : 'awaiting_input',
            }
          : null
        const now = liveRef.current.status
        if (held) setStatus(held)
        else if (now && (now.state === 'awaiting_approval' || now.state === 'awaiting_input' || now.state === 'awaiting_connection')) setStatus(null)
        break
      }

      /* The document, as it is written. `artifact_open` arrives before the
         tool runs, so the panel shows a file that may still be refused at the
         permission gate; `artifact_done` is what says whether it reached the
         disk, and carries the version the row ended up with. */
      case 'artifact_open': {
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
        setArtifacts((prev) => {
          const at = prev.findIndex((a) => a.id === evt.id)
          // Rewriting the same path is a new version of one artifact, not a
          // second one -- the server decides ids on exactly that basis.
          if (at === -1) return [...prev, opened]
          const next = [...prev]
          /* Metadata is refreshed; text is not thrown away. An open for a
             document that already has content means the same file is being
             announced twice, and `opened.text` is empty -- taking it would
             blank a document mid-read and then refill it from the next delta. */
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
        setArtifacts((prev) => prev.map((a) => (
          a.id === evt.id ? { ...a, text: (a.text ?? '') + (evt.text ?? '') } : a
        )))
        break
      case 'artifact_done':
        setArtifacts((prev) => prev.map((a) => (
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
        /* A frame added on the server used to vanish here without trace, which
           is how you spend an afternoon wondering why the backend's new event
           "does not arrive". It arrives. */
        console.warn('[amethyst] unhandled turn frame', evt.type, evt) // eslint-disable-line no-console
        break
    }
  }, [pushAssistant, pushNote, settle, setBuffer, setReasoning, setTool, setStatus, notifyDone, setPanel])

  const openTurn = useCallback(async (cid, message, mode = 'chat', files = [], opts = {}) => {
    const token = ++turnTokenRef.current
    /* The one signal the rest of the interface needs before it is allowed to
       throw the page away: view chunk loads fail in rebuild windows, and the
       auto-reload that recovers them would kill this turn's own SSE fetch
       with it -- logged server-side as a client disconnect and then blamed on
       a provider that never failed. Set while a turn owns the page; the
       chunk-retry reload in views/registry.js defers until it clears. */
    window.__AMETHYST_TURN_ACTIVE = true
    runningRef.current = cid
    settledRef.current = false
    liveRef.current.turnEvents = []
    liveRef.current.completedReasoning = ''
    liveRef.current.completedReasoningMs = 0
    liveRef.current.reasoning = ''
    liveRef.current.reasoningStart = 0
    liveRef.current.buffer = ''
    liveRef.current.tool = null
    setBuffer('')
    setReasoning('')
    setTool(null)
    setItems((prev) => [...prev, { id: nextId(), kind: 'user', text: message }])
    setTurnState('running')
    setAtBottom(true)
    const controller = new AbortController()
    abortRef.current = controller

    /* A wedged stream used to be unrecoverable without reloading the page.
       `reader.read()` has no timeout, so a server-side loop stuck on a dead
       socket left turnState 'running' forever: the composer disabled,
       conversation switching refused, and Stop disabled too once pressed.

       The watchdog is deliberately generous and reset by *every* frame, not
       just text -- a tool call can legitimately take minutes and say nothing
       while it does. It fires only when the connection has gone quiet
       entirely, which is the one case the server can no longer report. */
    let watchdog = null
    const beat = (evt) => {
      clearTimeout(watchdog)
      const now = liveRef.current.status
      if (now?.state === 'awaiting_approval' || now?.state === 'awaiting_input' || now?.state === 'awaiting_connection' || evt?.waiting_on) {
        return
      }
      watchdog = setTimeout(() => {
        if (turnTokenRef.current !== token || settledRef.current) return
        pushNote('error', `No response from the server for ${SILENCE_LIMIT_MS / 1000}s. The connection is closed and the turn stops with it; reload to see where it got.`)
        settledRef.current = true
        setTurnState('idle')
        setStopping(false)
        controller.abort()
      }, SILENCE_LIMIT_MS)
    }
    beat()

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
        onEvent: (evt) => { beat(evt); onEvent(evt) },
        signal: controller.signal,
      })
    } catch (err) {
      if (turnTokenRef.current !== token) return
      // An abort after the answer landed is this interface letting go of a
      // stream it no longer needs, not a turn someone interrupted.
      if (err.name === 'AbortError') {
        if (!settledRef.current) pushNote('warning', 'Stopped.')
      } else {
        let errMsg = err.message || ''
        const low = typeof errMsg === 'string' ? errMsg.toLowerCase() : ''
        if (low.includes('input stream')) {
          // Words the backend only ever reports for a provider transport
          // failure -- the model stream itself died mid-chunk.
          errMsg = 'The model stream was interrupted by the provider. Please try again.'
          pushNote('error', errMsg, {
            resumable: true,
            hasPartial: Boolean(liveRef.current.buffer || (liveRef.current.turnEvents && liveRef.current.turnEvents.length > 0)),
          })
        } else if (low.includes('network error') || low.includes('networkerror')) {
          // The fetch died, not the model. Since the turn now runs detached
          // from the socket (backend/api/main.py), this is almost always this
          // page's own connection dropping -- and the turn finishes server-side
          // either way, so "the provider failed" would be a lie, and "try
          // again" would restart a turn that never stopped.
          errMsg = 'The connection to the server was lost. The turn keeps running — reopen this conversation in a moment to see how it ended.'
          pushNote('warning', errMsg, {
            hasPartial: Boolean(liveRef.current.buffer || (liveRef.current.turnEvents && liveRef.current.turnEvents.length > 0)),
          })
        } else {
          pushNote('error', errMsg || 'Something went wrong with this turn.')
        }
      }
      /* Whatever went wrong has now been said once. Without this the `finally`
         below added "The turn ended without a result" underneath it, so a
         single dropped connection printed two red rows that described the same
         event -- and the second one implied a turn that had run and returned
         nothing, which is not what happened. */
      settledRef.current = true
    } finally {
      clearTimeout(watchdog)
      window.__AMETHYST_TURN_ACTIVE = false
      // The chunk-retry reload parked on this exact signal reads the turn as
      // over only when the page itself has ownership clear -- otherwise a
      // fast follow-up turn races the pending reload into the same trap.
      window.dispatchEvent(new Event('amethyst:turn-settled'))
      if (turnTokenRef.current === token) {
        /* A clean close with no terminal frame used to push nothing at all:
           the composer re-enabled, the thinking indicator vanished, and if
           nothing had streamed the turn simply evaporated. Silence is not an
           answer, so say so. */
        if (!settledRef.current) {
          pushNote('error', 'The turn ended without a result. Nothing was returned.')
        }
        runningRef.current = null
        finish()
      }
    }
  }, [workspace, onEvent, finish, pushNote])

  // A browser cannot hand the agent a path, so the file is uploaded and the
  // message carries where it landed -- which the ordinary file tools can read.
  const uploadFiles = useCallback(async (files) => {
    setUploadingCount((c) => c + files.length)
    for (const file of files) {
      try {
        const stored = await api.upload(file)
        setAttachments((list) => [...list, stored])
      } catch (err) {
        toast(`${file.name}: ${err.message}`, 'bad')
      } finally {
        setUploadingCount((c) => Math.max(0, c - 1))
      }
    }
  }, [toast])

  /* Approve runs the plan as an ordinary chat turn.

     The plan is already in the transcript -- the director persisted it as the
     assistant's own words -- so the executing turn reads it as history rather
     than being handed it again. That is also why approving is a normal turn and
     not a special endpoint: there is nothing special about it except that the
     model has already agreed what it is going to do. */
  const approvePlan = useCallback(async (itemId) => {
    if (turnState !== 'idle' || !activeId) return
    let message = PLAN_APPROVAL
    setItems((prev) => prev.map((it) => {
      if (it.id !== itemId) return it
      if (it.edited) {
        // An edited plan travels with the approval. The model's original is
        // already in the transcript, so approving without sending the edit
        // would approve the plan the user just changed.
        const steps = it.steps.map((st, i) => `${i + 1}. ${st.title}`).join('\n')
        message = `Approved, with this as the plan. Carry it out, and call \`begin_step\` before each step.\n\n${steps}`
      }
      return { ...it, settled: 'approved' }
    }))
    try {
      abortRef.current?.abort()
      await openTurn(activeId, message, 'chat')
    } catch (err) {
      toast(err.message, 'bad')
      setTurnState('idle')
    }
  }, [turnState, activeId, openTurn, toast])

  /* Finish an answer the provider cut in half.

     The transcript already holds the partial and the `[model error]` line
     under it, so this needs nothing the model cannot already read -- it is the
     same ordinary turn the user was typing by hand, minus the typing. */
  const resumeAnswer = useCallback(async () => {
    if (turnState !== 'idle' || !activeId) return
    try {
      abortRef.current?.abort()
      await openTurn(activeId, 'continue', mode)
    } catch (err) {
      toast(err.message, 'bad')
      setTurnState('idle')
    }
  }, [turnState, activeId, openTurn, toast, mode])

  const editPlanStep = useCallback((itemId, index, title) => {
    setItems((prev) => prev.map((it) => (
      it.id === itemId
        ? { ...it, steps: it.steps.map((st, i) => (i === index ? { ...st, title } : st)), edited: true }
        : it
    )))
  }, [])

  const send = useCallback(async (overrideText, overrideFiles) => {
    const raw = overrideText !== undefined ? overrideText : input
    let typed = (raw || '').trim()
    if (activeTag && activeTag.name && !typed.toLowerCase().includes(`@${activeTag.name.toLowerCase()}`)) {
      typed = `@${activeTag.name} ${typed}`.trim()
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
    try {
      if (!cid) {
        if (!draftProvider) { toast('No provider is configured in providers.yaml', 'bad'); return }
        const { id } = await api.createConversation(
          draftProvider,
          draftModel || '',
          (typed || sending[0]?.name || 'untitled').slice(0, 56),
        )
        cid = id
        setActiveId(id)
        refreshConvs()
      }
      abortRef.current?.abort()
      await openTurn(cid, message, mode, sending, { guard, effort, variant: effort, model: draftModel })
    } catch (err) {
      toast(err.message, 'bad')
      setTurnState('idle')
    }
  }, [
    input, attachments, mode, turnState, activeId, draftProvider, draftModel,
    guard, effort, refreshConvs, openTurn, toast, setActiveId, caps.connectors, setCapEnabled, activeTag, quotedReference,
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
      setItems((prev) => prev.map((it) => (
        it.askId === askId ? { ...it, settled: answers } : it
      )))
      if (answersText) {
        setTimeout(() => send(answersText), 50)
      }
      return
    }
    try {
      await api.answerQuestion(askId, answers)
      setItems((prev) => prev.map((it) => (
        it.askId === askId ? { ...it, settled: answers } : it
      )))
    } catch (err) {
      // The commonest failure is a turn that stopped waiting -- it timed out
      // and carried on, or the user pressed Stop. Say so and settle the card,
      // rather than leaving a button that will never work.
      toast(err.message, 'bad')
      setItems((prev) => prev.map((it) => (
        it.askId === askId ? { ...it, settled: answers } : it
      )))
    }
  }, [toast, send])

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
    setItems((prev) => prev.map((it) => (
      it.askId === askId ? { ...it, settled: [] } : it
    )))
  }, [toast])

  /* What the connection card reports back. `settled` alone clears the status
     line -- the turn resumes the moment the resolve lands, and its own next
     status frame overwrites whatever the card's resolution left behind. The
     card stays in the transcript as the record of what unblocked the answer;
     a re-render turns the live card into its settled row. */
  const settleConnection = useCallback((waitId, settled = 'connected') => {
    setItems((prev) => prev.map((it) => (
      it.waitId === waitId ? { ...it, settled } : it
    )))
    setStatus(null)
  }, [])

  const discardPlan = useCallback((itemId) => {
    // Local only. Nothing ran, so there is nothing to undo on the server, and
    // the plan stays in the transcript because the model said it.
    setItems((prev) => prev.map((it) => (it.id === itemId ? { ...it, settled: 'discarded' } : it)))
  }, [])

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
    if (!activeId) {
      abortRef.current?.abort()
      finish()
      return
    }
    if (stopping) {
      abortRef.current?.abort()
      finish()
      return
    }
    setStopping(true)
    const fallbackTimer = setTimeout(() => {
      abortRef.current?.abort()
      finish()
    }, 1500)
    try {
      await api.stopTurn(activeId)
    } catch (err) {
      clearTimeout(fallbackTimer)
      toast(err.message, 'bad')
      abortRef.current?.abort()
      finish()
    }
  }, [activeId, stopping, finish, toast])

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

  const composer = (
    <div className={`composer-wrap${isEmpty ? ' composer-wrap--hero' : ''}`}>
      {plusOpen && (
        <PlusMenu
          placement={isEmpty ? 'down' : 'up'}
          isHero={isEmpty}
          conversationId={activeId}
          workspace={workspace}
          onWorkspace={setWorkspace}
          onNavigate={setView}
          onAttach={(file) => setAttachments((list) => [...list, file])}
          onSelectSkill={(skillName) => {
            setInput((prev) => (prev ? prev.trim() + ' ' : '') + '/' + skillName + ' ')
            textareaRef.current?.focus()
          }}
          onClose={() => { setPlusOpen(false); refreshCaps() }}
        />
      )}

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

      {/* Floating Status Bar & Inspect Card (Screenshots 1, 2, 3) */}
      {turnState === 'running' && (
        <div className="chat-thinking-bar-wrap">
          {/* Elevated Inspect Card (Screenshot 3: anchored above status bar) */}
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

              {/* Live reasoning stream */}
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

          {/* Active Status Bar (Screenshots 1, 2, 3) */}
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

      {/* Clean Composer Card (Image 1 & 2) */}
      {isGeminiChat && (
        <div
          className="composer-gemini-warning"
          style={{
            margin: '0 auto 8px',
            maxWidth: isEmpty ? 680 : '100%',
            padding: '7px 12px',
            borderRadius: '8px',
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
            <Icon name="info" size={13} style={{ color: 'var(--warn, #eab308)', flexShrink: 0 }} />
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
      <div className={`composer-card${isEmpty ? ' composer-card--hero' : ''}`}>
        <DocumentCardsTray
          attachments={attachments}
          uploadingCount={uploadingCount}
          onRemove={(file) => setAttachments((list) => list.filter((f) => f.path !== file.path))}
        />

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

        {isEmpty ? (
          <div className="hero-composer-single-row">
            {/* Left + Button */}
            <HouseButton
              type="button"
              data-plus-trigger="true"
              className={`hero-plus-btn${plusOpen ? ' is-active' : ''}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => { setPlusOpen((o) => !o); setModelOpen(false); setGuardOpen(false); setEffortOpen(false); setContextOpen(false) }}
              title={`Files, skills, connectors — ${MOD_LABEL}+/`}
              aria-label="Add attachments or context"
            >
              <Icon name="plus" size={18} />
              {attachments.length > 0 && <span className="composer-tool-count">{attachments.length}</span>}
            </HouseButton>

            {/* Input Wrap */}
            <div className="hero-composer-input-wrap">
              {activeTag && (
                <span className="composer-active-tag">
                  {activeTag.type === 'connector' ? (
                    <ServiceIcon name={activeTag.name} size={12} />
                  ) : (
                    <Icon name="grid" size={12} />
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
                    : 'Type / for quick access'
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

            {/* Right Tools & Actions: Compact Model Pill & Inspiration-Matching Action Button */}
            <div className="hero-composer-actions">
              {/* Model selector pill */}
              <div className="composer-model-pill-wrap">
                <HouseButton
                  type="button"
                  data-model-trigger="true"
                  className="composer-model-pill hero-composer-model-pill"
                  onClick={() => { setModelOpen((o) => !o); setPlusOpen(false); setGuardOpen(false); setEffortOpen(false); setContextOpen(false) }}
                  title="Provider and model"
                >
                  <AiProviderIcon
                    provider={active?.provider ?? draftProvider}
                    model={active?.model ?? draftModel}
                    size={13}
                    className="composer-model-provider-icon"
                  />
                  <span className="composer-model-name">{shownModel}</span>
                  <Icon name="chevron" size={8} className="composer-model-chevron" />
                </HouseButton>
                {modelOpen && (
                  <ModelMenu
                    placement="down"
                    provider={active?.provider ?? draftProvider}
                    model={active?.model ?? draftModel}
                    scoped={Boolean(activeId)}
                    onChange={applyModel}
                    onClose={() => setModelOpen(false)}
                  />
                )}
              </div>

              {/* Action Button */}
              {turnState === 'running' ? (
                <>
                  <HouseButton
                    type="button"
                    className="hero-composer-send-btn is-stop"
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
                  className={`hero-composer-send-btn${input.trim() || attachments.length > 0 || quotedReference ? ' is-active' : ' is-idle'}`}
                  onClick={() => send()}
                  disabled={!input.trim() && attachments.length === 0 && !quotedReference}
                  title="Send — Enter"
                  aria-label="Send"
                >
                  <Icon name="arrow-up" size={17} weight="bold" />
                </HouseButton>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Top Input Row */}
            <div className="composer-card-input-wrap">
              {activeTag && (
                <span className="composer-active-tag">
                  {activeTag.type === 'connector' ? (
                    <ServiceIcon name={activeTag.name} size={12} />
                  ) : (
                    <Icon name="grid" size={12} />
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
                    : 'Ask for follow-up changes'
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

            {/* Bottom Tools & Actions Row (Matching Image 1) */}
            <div className="composer-card-bottom-bar">
              <div className="composer-card-tools-left">
                <HouseButton
                  type="button"
                  data-plus-trigger="true"
                  className={`composer-tool-btn${plusOpen ? ' is-active' : ''}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => { setPlusOpen((o) => !o); setModelOpen(false); setGuardOpen(false); setEffortOpen(false); setContextOpen(false) }}
                  title={`Files, skills, connectors — ${MOD_LABEL}+/`}
                  aria-label="Add attachments or context"
                >
                  <Icon name="plus" size={16} />
                  {attachments.length > 0 && <span className="composer-tool-count">{attachments.length}</span>}
                </HouseButton>

                <HouseButton
                  type="button"
                  className="composer-tool-btn"
                  onClick={() => fileRef.current?.click()}
                  title="Attach documents or data"
                  aria-label="Attach documents"
                >
                  <Icon name="paperclip" size={16} />
                </HouseButton>

                <HouseButton
                  type="button"
                  className="composer-tool-btn"
                  onClick={() => {
                    setInput((prev) => (prev ? `${prev} /search ` : '/search '))
                    textareaRef.current?.focus()
                  }}
                  title="Web search & live internet research"
                  aria-label="Web search"
                >
                  <Icon name="globe" size={16} />
                </HouseButton>

                <HouseButton
                  type="button"
                  className={`composer-tool-btn${terminalOpen ? ' is-active' : ''}`}
                  onClick={toggleTerminal}
                  title="Interactive Terminal"
                  aria-label="Toggle terminal"
                >
                  <Icon name="term" size={16} />
                </HouseButton>
              </div>

              <div className="composer-card-tools-right">
                {/* Model selector pill (Image 4) with real model/provider logo */}
                <div className="composer-model-pill-wrap">
                  <HouseButton
                    type="button"
                    data-model-trigger="true"
                    className="composer-model-pill"
                    onClick={() => { setModelOpen((o) => !o); setPlusOpen(false); setGuardOpen(false); setEffortOpen(false); setContextOpen(false) }}
                    title="Provider and model"
                  >
                    <AiProviderIcon
                      provider={active?.provider ?? draftProvider}
                      model={active?.model ?? draftModel}
                      size={14}
                      className="composer-model-provider-icon"
                    />
                    <span className="composer-model-name">{shownModel}</span>
                    <Icon name="chevron" size={9} className="composer-model-chevron" />
                  </HouseButton>
                  {modelOpen && (
                    <ModelMenu
                      placement={isEmpty ? 'down' : 'up'}
                      provider={active?.provider ?? draftProvider}
                      model={active?.model ?? draftModel}
                      scoped={Boolean(activeId)}
                      onChange={applyModel}
                      onClose={() => setModelOpen(false)}
                    />
                  )}
                </div>

                {/* Send / Stop button */}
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
                    <Icon name="arrow-up" size={14} />
                  </HouseButton>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Bottom Controls Bar (Only in active conversations) */}
      {!isEmpty && (
        <div className="composer-footer-bar">
          {/* Left Cluster */}
          <div className="composer-footer-left">
            {/* Workspace chip */}
            <HouseButton
              type="button"
              className="composer-footer-chip composer-footer-chip--workspace"
              onPointerDown={(e) => e.stopPropagation()} onClick={() => { setPlusOpen(true); setGuardOpen(false); setEffortOpen(false); setModelOpen(false); setContextOpen(false) }}
              title="Workspace folder"
            >
              <Icon name="folder" size={13} />
              <span>{workspace ? (workspace.charAt(0).toUpperCase() + workspace.slice(1)) : 'Amethyst'}</span>
            </HouseButton>

            {/* Guard mode chip */}
            <div className="composer-footer-chip-wrap">
              <HouseButton
                type="button"
                className={`composer-footer-chip composer-footer-chip--guard${guard === 'full-access' || guard === 'full' ? ' is-full-access' : ''}${guardOpen ? ' is-active' : ''}`}
                onPointerDown={(e) => e.stopPropagation()} onClick={() => { setGuardOpen((o) => !o); setEffortOpen(false); setModelOpen(false); setPlusOpen(false); setContextOpen(false) }}
                title="Guard mode"
              >
                <Icon name={guard === 'full-access' || guard === 'full' ? 'shield-check' : 'shield'} size={13} className="guard-status-icon" />
                <span>{guard === 'guard' ? 'Guard' : guardLabel}</span>
                <Icon name="chevron" size={10} className="composer-footer-chevron" />
              </HouseButton>
              {guardOpen && (
                <GuardMenu
                  guard={guard}
                  onChange={setGuard}
                  onClose={() => setGuardOpen(false)}
                  placement="up"
                />
              )}
            </div>

            {/* Reasoning effort chip */}
            <div className="composer-footer-chip-wrap">
              <HouseButton
                type="button"
                className={`composer-footer-chip composer-footer-chip--effort${effortOpen ? ' is-active' : ''}`}
                style={{ opacity: (modelCaps && modelCaps.supports_effort === false) ? 0.5 : 1, cursor: (modelCaps && modelCaps.supports_effort === false) ? 'not-allowed' : 'pointer' }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (modelCaps && modelCaps.supports_effort === false) return;
                }}
                onClick={(e) => {
                  if (modelCaps && modelCaps.supports_effort === false) {
                    e.preventDefault();
                    return;
                  }
                  setEffortOpen((o) => !o); setGuardOpen(false); setModelOpen(false); setPlusOpen(false); setContextOpen(false) 
                }}
                title={(modelCaps && modelCaps.supports_effort === false) ? "This model does not support reasoning effort" : "Reasoning effort (mod+shift+m to cycle)"}
              >
                <Icon name="lightning" size={13} className="effort-lightning-icon" />
                <span>{(modelCaps && modelCaps.supports_effort === false) ? "None" : effortLabel}</span>
                {(!modelCaps || modelCaps.supports_effort !== false) && <Icon name="chevron" size={10} className="composer-footer-chevron" />}
              </HouseButton>
              {effortOpen && (!modelCaps || modelCaps.supports_effort !== false) && (
                <EffortMenu
                  effort={effort}
                  levels={variantInfo?.supported || modelCaps?.effort_levels}
                  onChange={(e) => {
                    setEffort(e)
                    const modelId = draftModel || ''
                    if (modelId) api.setVariant(modelId, e).catch(() => {})
                  }}
                  onClose={() => setEffortOpen(false)}
                  placement="up"
                />
              )}
            </div>
          </div>

          {/* Right Cluster */}
          <div className="composer-footer-right">
            {/* Context ring meter */}
            <div className="composer-footer-chip-wrap">
              <HouseButton
                type="button"
                className={`composer-footer-context${contextOpen ? ' is-active' : ''}`}
                title={`Context memory usage: ${contextStats.displayPct} (${contextStats.usedTokens.toLocaleString()} / ${contextStats.maxTokens.toLocaleString()} tokens)`}
                onPointerDown={(e) => e.stopPropagation()} onClick={() => { setContextOpen((o) => !o); setGuardOpen(false); setEffortOpen(false); setModelOpen(false); setPlusOpen(false) }}
              >
                <svg className="context-donut-svg" width="13" height="13" viewBox="0 0 36 36">
                  <path
                    className="context-donut-track"
                    d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="4"
                  />
                  <path
                    className="context-donut-fill"
                    d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="4"
                    strokeDasharray={`${Math.max(contextStats.pct > 0 ? contextStats.pct : (contextStats.usedTokens > 0 ? 2 : 0), 0)}, 100`}
                    strokeLinecap="round"
                  />
                </svg>
                <span>Context {contextStats.displayPct}</span>
              </HouseButton>
              {contextOpen && (
                <ContextPopover
                  pct={contextStats.pct}
                  displayPct={contextStats.displayPct}
                  usedTokens={contextStats.usedTokens}
                  maxTokens={contextStats.maxTokens}
                  compactionTokens={contextStats.compactionTokens}
                  onClose={() => setContextOpen(false)}
                  placement="up"
                />
              )}
            </div>
          </div>
        </div>
      )}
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
                {turnState === 'running' && (liveTool || liveBuffer || liveReasoning || (liveRef.current.turnEvents && liveRef.current.turnEvents.length > 0)) && (
                  <div className="msg msg-assistant is-live">
                    {(liveTool || liveReasoning || (liveRef.current.turnEvents && liveRef.current.turnEvents.length > 0) || liveRef.current.completedReasoning) && (
                      <TurnTrace
                        events={liveRef.current.turnEvents || []}
                        live={liveTool}
                        liveBuffer={liveBuffer}
                        reasoning={liveReasoning || liveRef.current.completedReasoning}
                        running={Boolean(liveTool || liveReasoning || !liveBuffer)}
                        status={liveStatus}
                        lastEventAt={liveRef.current.lastEventAt || Date.now()}
                        ms={liveRef.current.reasoningStart ? Date.now() - liveRef.current.reasoningStart : (liveRef.current.completedReasoningMs || 0)}
                        onOpenArtifact={openArtifacts}
                      />
                    )}
                    {liveBuffer && (
                      <div className="msg-body">
                        <Markdown text={liveBuffer} />
                        <span className="tele-cursor" />
                      </div>
                    )}
                  </div>
                )}
                {pending.length > 0 && (
                  <div className="w-full my-3 flex flex-col gap-2 justify-start">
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
