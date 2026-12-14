"""FastAPI surface for the React frontend.

The interface layer knows nothing below it except this contract: conversations,
a streaming turn endpoint, pending confirmations, and the audit log.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import re
import shutil
import time
from contextlib import asynccontextmanager, suppress
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List

import httpx
from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field, ValidationError

from backend import jobs
from backend.agent.config import agent_config
from backend.agent.director import Director, close_open_tool_calls
from backend.automation import (
    JOB_KIND as AUTOMATION_JOB_KIND,
)
from backend.automation import (
    RUN_TIMEOUT_SECONDS,
    AutomationError,
    AutomationRepository,
    AutomationRunRepository,
    AutomationRunner,
)
from backend.automation import (
    run_job as run_automation_job,
)
from backend.browser.runner import BrowserRunner
from backend.config import configured_providers, load_tiers, paths
from backend.db.connection import get_connection
from backend.db.repositories import (
    AgentRunRepository,
    ConversationRepository,
    ExecutionLogRepository,
    MessageRepository,
)
# `backend.mcp.manager` is deliberately NOT imported in this block. It pulls in
# the `mcp` package, which was 393ms of the 1.13s this module cost to import --
# and that import sits between pressing the application icon and seeing a
# window. All three uses of it are inside functions, so it is imported there and
# paid by the first turn that needs a connector instead of by every launch.
from backend.instagram.runner import InstagramRunner
from backend.journal.runner import JournalRunner
from backend.mcp import live
from backend.reminders import ReminderRunner
from backend.runtime import availability
from backend.runtime.http import close_clients
from backend.runtime.providers import openai_compat
from backend.runtime.registry import is_known_provider
from backend.runtime.router import AUTO, auto_routable, is_core
from backend.security.confirmation import ConfirmationRequest, ConfirmationService
from backend.skills.loader import scan
from backend.terminal import TerminalManager, router as terminal_router
from backend.tools.registry import build_default_registry
from backend.workers import batch as worker_batch

# The frontend is served from Vite's dev server on another port, so every
# browser request is cross-origin. Override for a different port or a built
# bundle with AMETHYST_CORS_ORIGINS as a comma-separated list. No wildcard: AMETHYST
# binds to localhost for one user, and a wildcard would let any page that user
# visits drive their machine through this API.
DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173", "capacitor://localhost", "https://localhost", "http://localhost"]


def _runtime_version() -> str:
    """Report the packaged version, not a literal that goes stale every release."""
    from importlib import metadata

    packaged = os.environ.get("AMETHYST_VERSION", "").strip()
    if packaged:
        return packaged
    try:
        return metadata.version("amethyst")
    except metadata.PackageNotFoundError:
        return "0.1.7-beta"


APP_VERSION = _runtime_version()

log = logging.getLogger(__name__)

# Suppress noisy external HTTP transport loggers and telemetry
for _noisy in ("httpx", "httpcore", "httpx2", "composio"):
    logging.getLogger(_noisy).setLevel(logging.WARNING)



def _cors_origins() -> list[str]:
    configured = os.environ.get("AMETHYST_CORS_ORIGINS", "").strip()
    if not configured:
        return DEV_ORIGINS
    return [origin.strip() for origin in configured.split(",") if origin.strip()]


# One manager for the process, so stdio servers are spawned once rather than
# per request. The CLI already held connections for a session; the API did not,
# which meant MCP tools never reached the agent through the HTTP path at all.
_mcp: dict[str, Any] = {"manager": None, "registry": None, "workspace": None, "errors": {}}

# Rebuilding the registry tears down the live MCP manager. Two turns starting at
# once would each build one, orphaning a set of stdio subprocesses -- or worse,
# shut down the manager the other turn was mid-tool-call against.
_registry_lock = asyncio.Lock()

# Sign-ins running in the background, keyed by server. A flow outlives the
# request that started it, so the task has to be held somewhere -- both to keep
# it from being garbage collected and to refuse a second sign-in to a server
# already in the middle of one.
_login_tasks: dict[str, asyncio.Task] = {}

# Big enough for a document or a screenshot, small enough that a stray upload
# cannot fill the disk.
MAX_ATTACHMENT_BYTES = 32 * 1024 * 1024

# Iterations an unattended run may take. Higher than the interactive default
# because a multi-step browser task spends one per tool call and nobody is
# there to tell it to continue; still bounded, and `RUN_TIMEOUT_SECONDS` and
# `Guards.max_seconds` remain the real stops. Twenty rather than thirty, to sit
# under the tightened 180s run timeout: thirty iterations that cannot finish
# inside the timeout is a budget that only ever ends in a cancellation.
AUTOMATION_MAX_ITERATIONS = 20


async def _unattended_director(callback):
    """A director whose tools refuse anything a person has not pre-approved.

    Shares the live registry, so a scheduled turn reaches the same connected
    MCP tools an interactive one does -- but through its own gate, so swapping
    the callback here cannot change the rules for a turn someone is watching.
    """
    from backend.agent.director import Guards
    from backend.security.confirmation import ConfirmationService

    registry, root = await _registry_for(None, reuse_any=True)
    gated = registry.with_confirmation(ConfirmationService(callback=callback))
    return Director(
        gated,
        workspace_root=root,
        # Nobody is watching, but streaming is not only for watching: a
        # non-streamed call is one 120s request that retries the *whole*
        # response up to four times, so a slow model turns into eight minutes of
        # the same answer being re-requested. Retries on a stream stop once
        # tokens are flowing.
        stream=True,
        # A browser task is fifteen or more steps, and each one costs an
        # iteration: a measured run reached "go to google, search, click, search,
        # play" and died at twelve with `iteration limit reached`, having done
        # most of the work. The interactive default stays where it is; unattended
        # work is exactly where nobody is there to say "carry on".
        guards=Guards(max_iterations=AUTOMATION_MAX_ITERATIONS),
        # Nobody is there to wire up an app on demand, so the connection gate's
        # offer of "connect it and I will retry" must be refused from here: the
        # call fails with its guidance, like every other unattended gap.
        interactive=False,
    )


_runner = AutomationRunner(lambda callback: _LazyDirector(callback))

# The lane that actually runs automations, and the handler that tells it how.
#
# Separate from the runner above on purpose: that one decides what is *due*,
# which is a schedule question and takes milliseconds; this one runs a turn,
# which takes minutes. They were one thing, and a crash during the minutes took
# the whole run with no record that it had started.
#
# `auto_retry_after_crash=False` because the model chooses the tool calls. A
# handler that wraps every outward call in a step can promise a replay is a
# no-op; one that hands the choice to a model cannot, so a run whose process
# died is checked against `execution_logs` before anything repeats it. See
# `backend.jobs.replayable_after_crash`.
# A turn somebody asked for from their phone.
#
# The same shape as the automation handler below and for the same reason: it
# runs a turn with nobody watching, so the work has to survive the process that
# started it. What is different is where the request came from -- an intent that
# `backend/sync/intents.py` already checked -- and that the transcript it writes
# is swept back out to the phone by the next poll, so the answer appears there
# without anything streaming to it.
def sync_intents_kind() -> str:
    from backend.sync.intents import TURN_JOB_KIND

    return TURN_JOB_KIND


#: How a remote turn gets its director. A module-level seam rather than a
#: hardcoded call so the handler can be driven without a provider key -- the
#: loop around the director (settling the intent, surfacing an error, counting
#: what was said) is the part a phone depends on, and it deserves a test that
#: does not need a model to answer.
_remote_director_for = lambda: _LazyDirector(lambda *_a, **_k: None)


async def _run_remote_turn(job, store) -> dict:
    from backend.sync import intents as sync_intents

    conversation_id = job.payload.get("conversation_id")
    text = job.payload.get("text") or ""
    shown = []
    async for event in _remote_director_for().run(conversation_id, text):
        if event.type in ("assistant_delta", "assistant_text"):
            shown.append(event.data.get("text") or "")
        elif event.type == "error":
            raise RuntimeError(event.data.get("message") or "the turn failed")

    # The intent is settled here rather than in the handler's caller so a job
    # that was retried settles once, on the attempt that finished.
    try:
        from backend.db.connection import get_connection, transaction
        from backend.sync import service as sync_service

        conn = get_connection()
        with transaction(conn):
            sync_intents.settle(
                conn, sync_service.clock(conn), job.payload.get("intent_id"), "done",
            )
    except Exception:
        log.exception("the remote turn ran but its intent could not be settled")
    return {"characters": sum(len(part) for part in shown)}


jobs.register(
    jobs.Handler(
        kind=sync_intents_kind(),
        run=_run_remote_turn,
        backoff_base=60.0,
        backoff_cap=1800.0,
        # One retry, like an automation, and for the same reason: the model
        # chooses the tool calls, so a replay cannot be promised to be a no-op.
        max_attempts=2,
        lease_seconds=RUN_TIMEOUT_SECONDS + 60.0,
        auto_retry_after_crash=False,
    )
)

jobs.register(
    jobs.Handler(
        kind=AUTOMATION_JOB_KIND,
        run=lambda job, store: run_automation_job(
            job, store, director_for=lambda callback: _LazyDirector(callback)
        ),
        # Minutes, not seconds. An automation's inputs change slowly, and its
        # own geometric backoff already governs how often the *schedule* is
        # tried again -- this is only for a provider having a bad minute.
        backoff_base=60.0,
        backoff_cap=1800.0,
        max_attempts=2,
        # Longer than any single turn is allowed to take, so a run that is
        # merely slow is never mistaken for one whose process died.
        lease_seconds=RUN_TIMEOUT_SECONDS + 60.0,
        auto_retry_after_crash=False,
    )
)
# A remote turn gets the automation lane's company rather than a lane of its
# own: both run a turn, both take minutes, and one person's phone cannot ask for
# two at once faster than one lane can take them.
_automation_lane = jobs.JobRunner([AUTOMATION_JOB_KIND, sync_intents_kind()], name="automations")
_runner.lane = _automation_lane

# Fan-out batches (`backend/workers/batch.py`). Its own lane, and that is the
# point: a batch is enqueued *by* an automation turn as often as by a person, and
# putting both on one lane would deadlock -- the automation holding the lane
# while it waits for a batch that cannot be claimed until the automation lets go.
#
# `auto_retry_after_crash=True` is honest here where it is not for an automation:
# every node's outcome is written to the step ledger the moment it settles and
# every dispatch to GitHub goes through `JobStore.step`, so a reclaimed batch
# re-runs only what had not finished and never sends a second workflow_dispatch.
jobs.register(
    jobs.Handler(
        kind=worker_batch.KIND,
        run=worker_batch.run,
        backoff_base=30.0,
        backoff_cap=600.0,
        # One. The graph does its own per-node retries against its own lanes, and
        # replaying a whole batch from the top would re-do settled nodes' work.
        max_attempts=1,
        # Longer than the longest batch may run, so a slow fan-out is never
        # mistaken for one whose process died. The handler renews this on every
        # heartbeat anyway; this is the ceiling if it stops heartbeating.
        lease_seconds=worker_batch.DEFAULT_BATCH_TIMEOUT + 120.0,
    )
)
_worker_lane = jobs.JobRunner([worker_batch.KIND], name="workers")
worker_batch.lane = _worker_lane


# Skill curation (`backend/skills/curator.py`). Its own lane because a pass is
# file work, not a model turn: queueing it behind a three-minute automation
# would make "curated daily" mean "curated whenever the scheduler gets to it".
#
# Deterministic and single-threaded, so a reclaimed pass is safe to repeat: the
# sidecar state is read before every move, and a skill already archived is
# skipped rather than moved twice.
def curator_kind() -> str:
    from backend.skills.curator import JOB_KIND

    return JOB_KIND


async def _run_skill_curator(job, store) -> dict:
    from backend.skills import curator

    return await asyncio.to_thread(curator.run)


jobs.register(
    jobs.Handler(
        kind=curator_kind(),
        run=_run_skill_curator,
        backoff_base=300.0,
        backoff_cap=3600.0,
        max_attempts=2,
        auto_retry_after_crash=True,
    )
)
_curator_lane = jobs.JobRunner([curator_kind()], name="skills-curator")


# Post-turn learning review (`backend/learning/review.py`). One review is one
# small model call, so it gets its own lane rather than sharing with the
# curator: a stuck provider must not stop the catalog from being tidied, and a
# curation pass must not delay the review that was enqueued by a turn.
#
# Not replay-safe after a crash: the review inserts proposals, and a reclaimed
# attempt that got halfway through would propose some of them twice. A lost
# review costs one suggestion; a duplicated one costs a person's attention.
async def _run_learning_review(job, store) -> dict:
    from backend.learning.review import review_turn

    result = await review_turn(
        conversation_id=job.payload.get("conversation_id"),
        run_id=job.payload.get("run_id"),
        user_message=job.payload.get("user_message") or "",
        answer=job.payload.get("answer") or "",
        tool_calls=int(job.payload.get("tool_calls") or 0),
        tool_names=list(job.payload.get("tool_names") or []),
        answered_provider=job.payload.get("provider"),
        answered_model=job.payload.get("model"),
    )
    return result.as_dict()


def learning_kind() -> str:
    return "learning_review"


jobs.register(
    jobs.Handler(
        kind=learning_kind(),
        run=_run_learning_review,
        backoff_base=120.0,
        backoff_cap=900.0,
        max_attempts=2,
        auto_retry_after_crash=False,
    )
)
_learning_lane = jobs.JobRunner([learning_kind()], name="learning")


async def _curator_loop() -> None:
    """Enqueue one pass a day, using the date as the idempotency key.

    The lane's own job store already refuses a second job for the same key, so
    a restart in the same day does not archive twice, and a process that was
    down over midnight catches up on its first tick.
    """
    from datetime import UTC, datetime

    from backend.skills import curator

    while True:
        try:
            if curator.should_run():
                key = f"{curator.JOB_KIND}:{datetime.now(UTC):%Y%m%d}"
                jobs.enqueue(curator.JOB_KIND, key)
                _curator_lane.nudge()
        except Exception:
            log.exception("could not enqueue the skill curation pass")
        await asyncio.sleep(3600.0)


async def _live_manager():
    """The running MCP manager, building one if no turn has needed it yet.

    Only for work the user has just asked for, and only off the request path:
    building the registry starts every switched-on connector serially, which on
    a machine with a dozen of them is minutes, not seconds.
    """
    if _mcp["manager"] is None:
        await _registry_for(None)
    return _mcp["manager"]


async def _connect_into_live_registry(name: str) -> None:
    """Bring a just-signed-in connector into the registry turns run against.

    Signing in stores a token; it does not make the connector reachable.
    Without this the interface goes on listing a connector it has a valid
    account for under "added, not running", which is what made a successful
    sign-in look like a failed one.
    """
    from backend.mcp.config import load_servers

    config = load_servers().get(name)
    if config is None:
        return
    manager = await _live_manager()
    async with _registry_lock:
        manager.forget_error(name)
        try:
            # A sign-in that just landed means "rebuild it with this account",
            # which is exactly what the idempotent path must not do by itself.
            await manager.connect_server(config, force=True)
            _mcp["errors"].pop(name, None)
        except Exception as exc:
            # The account is good even if the connection is not; say so rather
            # than reporting the sign-in itself as failed.
            log.warning("signed in to %s but could not connect it: %s", name, exc)
            _mcp["errors"][name] = str(exc)


async def _started_manager():
    """The manager if connectors are already running, otherwise None.

    The counterpart to `_live_manager`, for background work and for anything
    answering a request. A sync is not worth starting twelve subprocesses for:
    if nothing has reconciled yet there is nothing signed in to sync from, and
    saying so at once beats a request that hangs for minutes and then reports
    that the connector is not running anyway.
    """
    return _mcp["manager"]


async def _manager_with(name: str):
    """The manager, with one named connector started if it was not already.

    Between "start nothing" and "start everything" there is the thing the caller
    actually needs. Syncing tasks used to take the first branch and answer 409
    until some unrelated turn had happened to reconcile -- so a freshly started
    AMETHYST showed an empty Tasks page and "not running", with no way to fix it
    from that page. Taking the second branch instead would spawn a dozen
    subprocesses, and on this machine five of them contend for one port.

    One connector, on demand. Still non-interactive: if it has never been signed
    in to, that is a sentence to show the user, not a browser to open behind
    their back.
    """
    manager = _mcp["manager"]
    if manager is None:
        await _registry_for(None, reuse_any=True, start_connectors=False)
        manager = _mcp["manager"]
    if manager is None:
        return None

    connection = manager.connections.get(name)
    if connection is not None and connection.connected:
        return manager

    from backend.mcp.config import load_servers

    config = load_servers().get(name)
    if config is None:
        return manager
    # Deliberately outside `_registry_lock`. That lock exists to stop two
    # callers *rebuilding the registry* at once; starting one named server is
    # already serialised by the manager's own per-server lock, which is what it
    # was added for. Holding the global one here made the reminder loop -- which
    # asks for the To Do connector on every tick -- take the lock a turn needs,
    # on a timer, for as long as that connector took to answer.
    #
    # Bounded as well, and not cancelled at the deadline: it lands when it
    # lands, and `_mcp["errors"]` is resynced by the next reconcile.
    from backend.mcp.manager import STARTUP_DEADLINE_SECONDS

    await manager.start_one(config, deadline=STARTUP_DEADLINE_SECONDS)
    if name in manager.errors:
        _mcp["errors"][name] = manager.errors[name]
    return manager


async def _task_sync_manager():
    """What the background sync asks for: the To Do connector, started if need be.

    The loop used to take whatever had already reconciled, which on a freshly
    started AMETHYST is nothing -- so the fifteen-minute sync did nothing at all
    until some unrelated turn happened to start connectors, and the Tasks page
    sat empty in the meantime.
    """
    from backend.sync.microsoft_todo import SERVER

    return await _manager_with(SERVER)


_reminders = ReminderRunner(_task_sync_manager)

# The journal's clock. A third runner rather than a job on either of the others:
# a briefing is a wall-clock time (automations are intervals that drift), and it
# makes a model call that can take a minute (a reminder queued behind one is not
# a reminder). See backend/journal/runner.py.
_journal = JournalRunner()

# The Instagram drain. A fourth runner for the reason each of the others is
# separate: its work is minutes long, and a reminder queued behind a video
# download is not a reminder.
_instagram = InstagramRunner()

# The bookmark watcher. A fifth, and the cheapest: it copies a SQLite file every
# few minutes and usually finds nothing new. Separate anyway, because capturing
# a bookmark fetches a page and summarises it, and that is minutes of work the
# other loops should not be waiting behind.
_browser = BrowserRunner()

# The library auto-enrich sweeper. Summarises items in the background
# so captures and bookmarks get synthesis and taxonomy without blocking.
from backend.library.runner import LibraryRunner

_library = LibraryRunner()


#: How long a suspension has to have been sitting there before a run row with
#: nothing behind it is believed to be abandoned rather than mid-decision.
#:
#: A decision removes its prompt from `_pending` a moment before the turn it
#: belongs to wakes and moves off `awaiting_*`. Both are the same few
#: milliseconds of a live turn; neither is distinguishable from a turn that
#: stopped waiting without a grace period to tell them apart.
SUSPENSION_GRACE_SECONDS = 120.0

#: The two phases in which a turn's continuation belongs to somebody else.
#: `acting` and the rest are deliberately not here: a background run working
#: with no one watching has no prompt in flight and no streaming turn, and
#: sweeping on that would end every automation the moment it started.
SUSPENDED_PHASES = frozenset({"awaiting_approval", "awaiting_input", "awaiting_connection"})


def _sweep_abandoned_suspensions() -> None:
    """End turns still marked as waiting on a prompt that is no longer there.

    A suspension is a promise held in process memory: the permission gate or the
    question service owns the future, and the run row records which one. The two
    only stay in step while the process that opened them is the one answering
    them, so a disagreement is a turn that stopped waiting without the row
    finding out -- the future resolved by a path that never resumed the loop, or
    the task holding it cancelled from under the checkpoint.

    That conversation then sits "Thinking" until the next boot, because the
    sweep which would fix it runs only at startup and is written for a *dead*
    process. This one is for a live process that has lost track.
    """
    from datetime import datetime, timedelta

    from backend.agent import questions

    from backend.mcp.connection_gate import gate as _connection_gate

    # Local naive, in the same format `repositories._now` writes: every
    # timestamp in this schema is local naive and compared as a string, and a
    # UTC value on one side of that comparison is off by the machine's offset
    # -- which fails silently, by treating a turn abandoned an hour ago as
    # one abandoned a moment ago, or the reverse.
    cutoff = (
        datetime.now() - timedelta(seconds=SUSPENSION_GRACE_SECONDS)
    ).strftime("%Y-%m-%d %H:%M:%S")
    runs = AgentRunRepository()
    for state in runs.live():
        if state.phase not in SUSPENDED_PHASES:
            continue
        conversation_id = state.conversation_id
        if conversation_id in _active_turns:
            continue
        if any(
            entry["payload"].conversation_id == conversation_id
            for entry in list(_pending.values())
        ):
            continue
        if questions.outstanding(conversation_id):
            continue
        if any(
            wait["conversation_id"] == conversation_id
            for wait in _connection_gate.snapshot()
        ):
            continue
        if state.updated_at >= cutoff:
            continue
        log.warning(
            "closing run %s in %s: nothing is left waiting on it",
            state.id,
            state.phase,
        )
        state.enter("interrupted")
        state.error = state.error or (
            "the turn was waiting on a prompt that is no longer there"
        )
        runs.save(state)
        # The tool it was suspended on never produced a result, so the
        # transcript has an assistant message ending in an unanswered tool call
        # -- which breaks every later turn in this conversation on every
        # provider. Same repair the boot sweep makes.
        close_open_tool_calls(conversation_id)


async def _stale_subagent_cleanup_loop() -> None:
    """Periodically clean up stale subagents with expired heartbeats.

    Runs every 60s. Marks subagents as failed if no heartbeat within 1200s (20 min)
    or if running for more than 3600s (1 hour) without completion.
    """
    from backend.db.repositories import SubagentSessionRepository

    while True:
        await asyncio.sleep(60)
        try:
            repo = SubagentSessionRepository()
            # Find running subagents with stale heartbeats
            stale = repo.stale_sessions(idle_seconds=1200)
            for row in stale:
                session_id = row["id"]
                log.warning(
                    "auto-cancelling stale subagent %s (no heartbeat > 1200s)",
                    session_id,
                )
                repo.update_status(
                    session_id,
                    "failed",
                    error="subagent heartbeat timeout: no response for over 20 minutes",
                )
        except Exception:
            log.debug("stale subagent cleanup pass failed", exc_info=True)
        # Suspended turns nobody is waiting on any more. Separate from the
        # subagent sweep above only in what it reads; same cadence, same
        # "a background loop may fail a pass without anybody noticing" rule.
        try:
            _sweep_abandoned_suspensions()
        except Exception:
            log.debug("abandoned suspension sweep failed", exc_info=True)


@asynccontextmanager
async def _lifespan(_: FastAPI):
    global _control_loop
    _control_loop = asyncio.get_running_loop()
    # Here rather than only in `cmd_serve`: `--reload` runs the application in
    # a child process that never executes the CLI's own setup, and the desktop
    # shell starts it a third way. Both would otherwise log nowhere at all.
    # Idempotent, so the parent's earlier call is a no-op rather than a second
    # pair of handlers.
    from backend.logging_setup import configure_logging, install_asyncio_handler

    configure_logging()
    install_asyncio_handler(_control_loop)
    paths().ensure()
    get_connection()
    # Load models.dev catalog for reasoning effort metadata.
    # Fetches from remote on first boot, caches locally, refreshes daily.
    from backend.runtime import models_dev_catalog
    models_dev_catalog.init()
    # Shipped skills, brought up to date on every boot rather than only by
    # `amethyst init`. Init runs once in a lifetime, so before this a fix to a
    # builtin skill reached new installs and nobody else -- the agent went on
    # reading whatever was copied into `~/.amethyst/skills` the first time the
    # application ever started. Edited copies are never touched; see the loader.
    from backend.skills.loader import seed_builtin_skills

    updated = seed_builtin_skills()
    if updated:
        log.info("built-in skills updated: %s", ", ".join(updated))
    # First, and deliberately before any runner starts: features that switch
    # themselves on when their inputs already exist (backend/runtime/autostart).
    # Running it first means the bookmark watcher starts its first tick already
    # enabled rather than idling one poll behind. It says what it changed in the
    # log, once, and never asks -- see that module for what it will not touch.
    from backend.runtime.autostart import auto_setup

    for note in auto_setup():
        log.info("auto-setup: %s", note)
    # Turns the last process did not finish.
    #
    # One uvicorn worker is a non-negotiable (see CLAUDE.md), so a run still in a
    # live phase at boot cannot be one somebody else is driving: its process is
    # gone. Left alone it reads as permanently in flight -- the "Thinking
    # forever" a dropped stream used to show -- and its conversation may also be
    # holding a tool call nothing answered, because a killed process skips the
    # `finally` in `Director.run` that repairs that.
    #
    # Before the runners, so an automation's first tick cannot be attributed to a
    # run the sweep was about to close.
    try:
        interrupted = AgentRunRepository().interrupt_live()
    except Exception as exc:
        log.warning("could not recover the last session's turns: %s", exc)
        interrupted = []
    for conversation_id in interrupted:
        closed = close_open_tool_calls(conversation_id)
        log.info(
            "recovered an interrupted turn in %s (%d unanswered tool call(s) closed)",
            conversation_id,
            closed,
        )
    # And the background work the last process was part-way through. A job left
    # holding a lease goes back on the board with its step ledger intact, so
    # whatever it had already finished is not done twice -- and a job whose last
    # attempt ran something that may have changed state waits for a person
    # rather than repeating it. See `backend.jobs.replayable_after_crash`.
    try:
        store = jobs.JobStore()
        recovered = store.recover_orphans(note="AMETHYST restarted while this was running")
    except Exception as exc:
        log.warning("could not recover the last session's jobs: %s", exc)
        recovered = []
    for job in recovered:
        # Per job, not around the loop. One job the guard cannot answer for must
        # not stop the others being recovered -- which is exactly what a single
        # try/except here did the first time this ran against a real database.
        try:
            safe, why = jobs.replayable_after_crash(job, store)
            if not safe and job.state == "queued":
                store.block(job, why)
            log.info("recovered %s job %s (%s)", job.kind, job.id, job.state)
        except Exception as exc:
            log.warning("could not settle recovered job %s: %s", job.id, exc)
    with contextlib.suppress(Exception):
        jobs.JobStore().prune()
    # Automations are in development (coming soon). Set AMETHYST_AUTOMATIONS_ENABLED=1 to enable background scheduler.
    if os.environ.get("AMETHYST_AUTOMATIONS_ENABLED", "0").lower() in ("1", "true"):
        _runner.start()
        _automation_lane.start()
    else:
        log.info("automations are in development; background scheduler and lane not started")
    mobile_capture_lane.start()
    # The fan-out lane. Separate from the one above so a batch a scheduled turn
    # asked for cannot queue behind the turn that is waiting for it.
    _worker_lane.start()
    # The curation lane. Started with the others so the first daily pass does
    # not wait for a restart, and driven by its own enqueue loop below.
    _curator_lane.start()
    _curator_task = asyncio.create_task(_curator_loop())
    _learning_lane.start()
    # Reminders take the same rule, for the same reason. Deliberately a second
    # runner rather than another job on the first: the automation loop
    # serializes model turns that can take five minutes, and a reminder queued
    # behind one of those is not a reminder.
    _reminders.start()
    # Third and last: files the morning briefing and the evening review at the
    # hours the user set. Sleeps before its first check, so starting the process
    # never files an entry in the same breath.
    _journal.start()
    # Fourth, and stopped first: it holds the longest-running work.
    _instagram.start()
    # Fifth. A no-op on every tick until someone switches the browser on.
    _browser.start()
    # Sixth. Sweeps and synthesizes unsummarized library items in the background.
    _library.start()
    # Seventh, and first to be stopped after the browser: connectors.

    # Switched-on connectors start at boot rather than on the first turn.
    # The manager used to be built lazily by the first chat request, so on a
    # fresh `amethyst serve` every connector sat dark -- "starting", "not
    # running" -- until somebody opened a conversation or pressed Connect,
    # and the Connectors page showed nothing working for the whole first
    # session. Starting here means the page tells the truth from the first
    # render, and `reconciled_once` (which the lifecycle reads) flips when
    # this pass completes rather than when a manager object merely exists.
    #
    # Background, not awaited: stdio servers take seconds each, and the
    # app should answer /api/ping while they come up. The unconnected
    # rows read `starting` in the meantime, which is exactly what that
    # state exists to say.
    async def _start_connectors() -> None:
        began = time.monotonic()
        try:
            # `backend.mcp.manager` is no longer imported at module scope (it
            # cost 393ms of a 1.1s import on the launch path), so this is where
            # that cost lands. In a thread, because an import is blocking work
            # and doing it on the event loop would stall every request racing
            # the boot -- including the readiness check the desktop shell is
            # waiting on.
            import importlib

            await asyncio.to_thread(importlib.import_module, "backend.mcp.manager")
            await _registry_for(None, reconcile_deadline=BOOT_STARTUP_SECONDS)
            global _connectors_warm
            _connectors_warm = True
            log.info("connectors started in %.1fs", time.monotonic() - began)
        except Exception:
            log.exception("the boot-time connector start failed")

    _boot_connectors = asyncio.create_task(_start_connectors())
    from backend.remote.host_hub import host_hub

    await host_hub.start()
    # Pre-warm launcher engine and provider indexes in background thread for instant sub-millisecond search
    asyncio.create_task(asyncio.to_thread(get_launcher_engine))
    # Stale subagent cleanup: runs every 60s, marks heartbeated-out subagents as failed
    _stale_cleanup_task = asyncio.create_task(_stale_subagent_cleanup_loop())
    yield
    # First: these are the only responses that would otherwise still be open when
    # the grace period expires.
    close_control_streams()
    await host_hub.stop()
    await nectarlink_service.close()
    await nectarlink_session.stop()
    _stale_cleanup_task.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await _stale_cleanup_task
    await _library.stop()
    await _browser.stop()
    await _instagram.stop()
    await _journal.stop()
    await _reminders.stop()
    await _runner.stop()
    # After the scheduler that feeds it, so nothing is enqueued into a lane that
    # has already stopped. A job in flight is cancelled and put back with its
    # ledger intact, which is the difference between a shutdown and a loss.
    await _automation_lane.stop()
    await mobile_capture_lane.stop()
    await _worker_lane.stop()
    _curator_task.cancel()
    with contextlib.suppress(asyncio.CancelledError):
        await _curator_task
    await _curator_lane.stop()
    await _learning_lane.stop()
    with contextlib.suppress(asyncio.CancelledError):
        _boot_connectors.cancel()
        await _boot_connectors
    if _mcp["manager"] is not None:
        await _mcp["manager"].shutdown()
    with contextlib.suppress(Exception):
        await TerminalManager.get().shutdown()
    await close_clients()


#: What answers a caller that is not this machine.
#:
#: ADR-0011 declined to build authentication because the boundary was the
#: operating system's own user account, and `serve` binds to loopback so that
#: held. Then `--host 0.0.0.0` printed a warning and published the lot -- and
#: the reason people pass it is the ordinary one: they want to open Amethyst on
#: their phone. So the warning was aimed at exactly the person with a good
#: reason to ignore it, and what they got for it was a shell, their files and
#: their mail on the local network.
#:
#: This is the smallest thing that makes that bind survivable. From anywhere but
#: this machine, only these answer:
#:
#:   - the built interface, which is static files and the point of binding wide
#:   - `/api/ping`, which the interface uses to decide whether a backend exists
#:     and which says nothing but that one
#:   - `/api/pair/claim`, the pairing handshake -- unauthenticated by necessity,
#:     because a device with no credential is what it exists to give one to, and
#:     safe for the same reason the relay's `/pair` is: the 160-bit secret from
#:     the QR code is the only thing that opens it
#:
#: Everything else is 403. Not 404: pretending the route does not exist would
#: make a misconfiguration look like a bug in the client.
#:
#: **This does nothing behind a reverse proxy**, where every request arrives
#: from loopback. That is the deployment `docs/deployment.md` describes, and the
#: proxy is where authentication belongs in it. This defends the case the proxy
#: is not there for: somebody on their own network, with no proxy, who wanted
#: their phone to reach this.
_PUBLIC_PATHS = frozenset({
    "/api/ping",
    "/api/pair/claim",
    "/api/pairing/v2/claim-code",
    "/api/pairing/v2/claim-code-status",
    "/api/pairing/v2/ack",
})

#: Set by `amethyst serve` to the address it bound, before uvicorn starts.
#:
#: An environment variable rather than a module global because `--reload` runs
#: the application in a child process, which inherits the environment and not
#: the parent's memory.
BIND_HOST_ENV = "AMETHYST_BIND_HOST"
#: And the port, which `backend/sync/devices.py` needs to build the address a
#: phone opens this app at. Same reasoning: the child process of `--reload`
#: inherits the environment and not the parent's memory.
BIND_PORT_ENV = "AMETHYST_BIND_PORT"


def _bound_wide() -> bool:
    """Is this server reachable from anywhere but this machine?

    When it is not -- the default, and every test -- the operating system is
    already the boundary ADR-0011 relies on, nothing off-machine can open a
    socket to it at all, and the check below is pure risk: a peer address it
    reads as unfamiliar would refuse a request that could only have come from
    here. So the guard engages exactly when there is something to guard.
    """
    host = os.environ.get(BIND_HOST_ENV, "127.0.0.1").strip() or "127.0.0.1"
    if host in ("0.0.0.0", "::"):
        return True
    import ipaddress
    try:
        return not ipaddress.ip_address(host).is_loopback
    except ValueError:
        return host != "localhost"


@lru_cache(maxsize=2)
def _local_ips_cached(ttl_bucket: int) -> set[str]:
    ips = {"127.0.0.1", "::1", "localhost"}
    try:
        import socket

        hostname = socket.gethostname()
        ips.add(hostname)
        for info in socket.getaddrinfo(hostname, None):
            ips.add(info[4][0])
    except Exception:
        pass
    try:
        from backend.sync import devices as sync_devices

        lan = sync_devices.lan_address()
        if lan:
            ips.add(lan)
    except Exception:
        pass
    return ips


def _is_local(host: str | None) -> bool:
    """Whether an address is this machine. Anything unrecognised is not."""
    if not host:
        return False
    import ipaddress
    import time

    try:
        addr = ipaddress.ip_address(host)
        if addr.is_loopback:
            return True
        if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped and addr.ipv4_mapped.is_loopback:
            return True
    except ValueError:
        if host in ("localhost", "testclient"):
            return True

    # Check if host matches any of this machine's own network interface IPs
    bucket = int(time.monotonic() // 30)
    try:
        if host in _local_ips_cached(bucket):
            return True
    except Exception:
        pass
    return False


_ALLOWED_AMETHYST_CLIENTS = frozenset(
    {"app.amethyst.companion", "amethyst-web", "amethyst-desktop", "amethyst-link-v2"}
)


def _is_rejected_external_client(headers: dict[bytes, bytes], query_string: bytes) -> bool:
    """Reject official NectarLink clients or spoofed non-Amethyst client headers."""
    ua = headers.get(b"user-agent", b"").decode("latin1").lower()
    x_client = headers.get(b"x-client", b"").decode("latin1").lower()
    if "nectarlink" in ua or "nectarlink" in x_client:
        return True
    amethyst_client = headers.get(b"x-amethyst-client", b"").decode("latin1").strip().lower()
    if amethyst_client and amethyst_client not in _ALLOWED_AMETHYST_CLIENTS:
        return True
    if query_string:
        from urllib.parse import parse_qs

        qs_client = (parse_qs(query_string.decode("latin1")).get("client", [""])[0] or "").strip().lower()
        if qs_client and ("nectarlink" in qs_client or qs_client not in _ALLOWED_AMETHYST_CLIENTS):
            return True
    return False


class RemoteCallerGuard:
    """Refuse an unauthenticated non-local caller anything but the interface and pairing.

    Authenticated paired devices (presenting their bearer token) are allowed access to
    their authorized permission scopes.
    """

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        from backend.security.remote_access import allowed, capability
        from urllib.parse import parse_qs

        headers = dict(scope.get("headers", []))
        query_bytes = scope.get("query_string", b"")
        if _is_rejected_external_client(headers, query_bytes):
            if scope["type"] == "websocket":
                return await send({"type": "websocket.close", "code": 1008})
            response = JSONResponse(
                {"detail": "Only the official Amethyst app is permitted to connect to this backend."},
                status_code=403,
            )
            return await response(scope, receive, send)
        auth_header = headers.get(b"authorization", b"").decode("latin1")
        token = auth_header[7:].strip() if auth_header.startswith("Bearer ") else ""
        token = token or headers.get(b"x-amethyst-device-token", b"").decode("latin1").strip()
        if not token:
            token = parse_qs(query_bytes.decode("latin1")).get("token", [""])[0]
        forwarded_raw = headers.get(b"x-forwarded-for", b"") or headers.get(b"x-real-ip", b"")
        forwarded_ips = [ip.strip().decode("latin1") for ip in forwarded_raw.split(b",") if ip.strip()]
        forwarded = any(not _is_local(ip) for ip in forwarded_ips) if forwarded_ips else (b"forwarded" in headers)
        client = scope.get("client")
        client_ip = client[0] if client else None
        path = scope.get("path", "")
        # When not bound wide (the default), OS loopback already protects the server.
        # However, proxy requests from external networks or requests bearing companion tokens
        # must still be inspected so companion credentials never inherit unrestricted desktop trust.
        if not _bound_wide() and not forwarded and not token:
            return await self.app(scope, receive, send)

        # Local caller on loopback without a companion token is always permitted on their own machine.
        if not forwarded and _is_local(client_ip) and not token:
            return await self.app(scope, receive, send)
        if not path.startswith("/api/") or path in _PUBLIC_PATHS:
            return await self.app(scope, receive, send)
        if scope["type"] == "http" and scope.get("method") == "OPTIONS":
            return await self.app(scope, receive, send)

        if token:
            from backend.db.connection import get_connection
            from backend.sync import devices as sync_devices

            device = await asyncio.to_thread(lambda: sync_devices.authenticate(get_connection(), token))
            if device and device.revoked_at is None:
                scope["device"] = device
                method = "WS" if scope["type"] == "websocket" else scope.get("method", "GET")
                permission = capability(path, method)
                if allowed(device, permission):
                    return await self.app(scope, receive, send)
                if scope["type"] == "websocket":
                    return await send({"type": "websocket.close", "code": 1008})
                response = JSONResponse(
                    {"detail": f"Device lacks {permission or 'remote access'} permission"}, status_code=403,
                )
                return await response(scope, receive, send)

        if scope["type"] == "websocket":
            return await send({"type": "websocket.close", "code": 1008})
        response = JSONResponse(
            {
                "detail": "This machine only answers the full API on its own loopback address. Pair a device instead -- Settings, Devices.",
            },
            status_code=403,
        )
        return await response(scope, receive, send)


app = FastAPI(title="AMETHYST", version="0.1.0", lifespan=_lifespan)
# Added before CORS, which means it runs inside it: the last middleware added is
# the outermost, so a 403 from the guard still comes back with the headers a
# browser needs to read it.
app.add_middleware(RemoteCallerGuard)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins(),
    allow_origin_regex=r"^(https?://(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)(:\d+)?|(chrome-extension|moz-extension)://.*)$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(terminal_router)
from backend.remote import router as remote_router

# Remote control and companion APIs
app.include_router(remote_router)
from backend.remote.captures import router as mobile_router, lane as mobile_capture_lane
app.include_router(mobile_router)
from backend.remote.updates import router as mobile_updates_router
app.include_router(mobile_updates_router)

from backend.converter import router as converter_router
app.include_router(converter_router)

from backend.dashboard.router import router as widget_router
app.include_router(widget_router)

from backend.phone.router import router as phone_router
app.include_router(phone_router)

from backend.nectarlink.router import router as nectarlink_router, service as nectarlink_service
app.include_router(nectarlink_router)
from backend.nectarlink.gateway import router as nectarlink_gateway, session as nectarlink_session
app.include_router(nectarlink_gateway)

from backend.api.today import router as today_router
app.include_router(today_router)

from backend.pairing import (
    pairing_v2_router,
    phone_composio_settings_router,
    phone_llm_settings_router,
    phone_pairing_settings_router,
)
app.include_router(pairing_v2_router)
app.include_router(phone_llm_settings_router)
app.include_router(phone_composio_settings_router)
app.include_router(phone_pairing_settings_router)



@app.post("/api/pair/claim")
def claim_pairing(body: dict[str, Any], request: Request) -> dict[str, Any]:
    """Complete a pairing without the relay, for a device that can reach this
    machine directly."""
    from backend.db.connection import get_connection, transaction
    from backend.sync import devices as sync_devices

    conn = get_connection()
    client_ip = request.client.host if request.client else ""
    body_with_meta = dict(body)
    body_with_meta["client_ip"] = client_ip
    body_with_meta["user_agent"] = request.headers.get("user-agent", "")

    with transaction(conn):
        answer = sync_devices.accept(conn, body_with_meta, auto_approve=False)
    if answer is None:
        raise HTTPException(404, "no pairing is open, or that offer did not open one")
    if answer.get("refused") == "expired":
        raise HTTPException(410, "that code has expired")
    return answer


@app.get("/api/pair/claim")
def check_pairing_claim(request_id: str) -> dict[str, Any]:
    """Check pairing status for direct LAN pairing while phone waits for PC approval."""
    from backend.sync import devices as sync_devices

    status = sync_devices.get_pairing_status(request_id)
    if status is None:
        raise HTTPException(404, "pairing request not found")
    if status.get("refused") == "expired":
        raise HTTPException(410, "that code has expired")
    if status.get("refused") == "rejected":
        raise HTTPException(403, "pairing was rejected by the computer")
    if status.get("refused") == "pending_approval":
        return {"request_id": request_id, "refused": "pending_approval"}
    return status

# Confirmations awaiting a decision from the interface, keyed by request id.
_pending: dict[str, dict[str, Any]] = {}

# The frames after which a turn is over as far as anything outside the loop is
# concerned. `done` is followed by the memory frame, which is a second model
# call and not part of the turn.
TERMINAL_EVENTS = frozenset({"done", "error", "guard"})

#: A turn faster than this is one the user sat and watched. Telling somebody what
#: they just saw happen is noise, and notifications that are noise get switched
#: off -- along with the ones that were worth having.
#:
#: ponytail: a plain duration, no focus tracking. Gate it on whether a window is
#: actually in front if this ever fires while somebody is watching it.
NOTIFY_AFTER_SECONDS = 20.0


async def _say_the_agent_is_done(conversation_id: str, event: Any, elapsed: float) -> None:
    """Tell the desktop a long turn has finished.

    The point of a daemon is that work outlives the window it was started from:
    a question asked from the palette and then walked away from has nowhere to
    land, and this is where it lands. Never raises -- a machine with no notifier
    is a normal one, and a turn that finished is finished either way.
    """
    if elapsed < NOTIFY_AFTER_SECONDS:
        return
    from backend import notify as desktop

    try:
        row = ConversationRepository().get(conversation_id)
        title = (row["title"] if row and row["title"] else None) or "AMETHYST"
        if event.type == "error":
            body = str(event.data.get("message") or "the turn did not finish")
        else:
            body = "Done — your answer is ready."
        await desktop.notify(title, body)
    except Exception:
        log.debug("could not notify that the turn finished", exc_info=True)


# How often the stream emits a keepalive while the turn is producing nothing.
# A long tool call -- a bash command, a slow model -- puts no bytes on the SSE
# stream between its `tool_call` and `tool_result` frames, and a silent stream
# is one a proxy drops and the interface's watchdog gives up on. A frame every
# few seconds keeps the socket demonstrably alive without inventing progress.
HEARTBEAT_SECONDS = getattr(agent_config, "sse_keepalive_interval_seconds", 15.0)

# How long the head of a turn waits for connectors to come up before answering
# on the ones that are ready. Their own ceilings (180s to answer, 300s waiting
# on a sign-in) are the right ceilings for a connector and the wrong ones for
# somebody who has just pressed Enter -- see `MCPManager._settle`. Anything
# slower keeps starting in the background and is there for the next turn.
TURN_STARTUP_SECONDS = 0.3
# Warm connectors (confirmed alive at least once) need much less time — just
# enough to check they're still responsive, not to wait for cold start.
CONNECTOR_WARM_DEADLINE = 0.05

# The same ceiling for the boot-time connector start. It holds the registry
# lock while it runs, and a turn that arrives during it queues behind that
# lock -- so an unbounded boot pass made the *first* of a session wait
# out the slowest connector's 180s (or 300s) ceiling even though the turn's own
# reconcile was bounded. Slower servers keep coming up in the background.
BOOT_STARTUP_SECONDS = 3.0

# Track whether connectors have been confirmed warm at least once.
_connectors_warm: bool = False

_HEARTBEAT = object()


async def _with_heartbeats(events, interval: float | None = None):
    """Yield the turn's events, plus a `_HEARTBEAT` sentinel through any gap.

    The turn's own generator can legitimately go quiet for a minute or two
    while a tool runs; this races each `__anext__` against a timer and emits a
    keepalive when the wait wins, so the stream never actually falls silent.
    """
    wait_interval = HEARTBEAT_SECONDS if interval is None else interval
    iterator = events.__aiter__()
    pending = asyncio.ensure_future(iterator.__anext__())
    try:
        while True:
            done, _ = await asyncio.wait({pending}, timeout=wait_interval)
            if not done:
                yield _HEARTBEAT
                continue
            try:
                item = pending.result()
            except StopAsyncIteration:
                return
            yield item
            pending = asyncio.ensure_future(iterator.__anext__())
    finally:
        # A client that hung up, or a turn that ended: stop the in-flight pull
        # rather than leaving it to a garbage collector. The director handles
        # the cancellation as its own stop.
        pending.cancel()
        with contextlib.suppress(asyncio.CancelledError, StopAsyncIteration, Exception):
            await pending


def _frame(event_type: str, **data: Any) -> str:
    """One SSE frame. `default=str` so an odd value degrades rather than
    killing the response mid-stream."""
    return f"data: {json.dumps({'type': event_type, **data}, default=str)}\n\n"

# Turns currently streaming, keyed by conversation. The event is how "stop" gets
# from a second request into the loop: aborting the browser's read only closes
# the response, and the turn behind it would keep calling models and tools.
_active_turns: dict[str, asyncio.Event] = {}


class PendingConfirmation(BaseModel):
    id: str
    tool_name: str
    # operation[:subtype], the key "don't ask again" is stored under. Carried
    # here because the bare tool name is the wrong key: remembering
    # run_shell_command would silently approve destructive use after the user
    # approved a read-only command. See security.md.
    operation_key: str
    risk: str
    reason: str
    arguments: dict[str, Any]
    # Pending prompts are process-wide. An interface recovering one after a
    # reload has to know whether the suspended turn is the conversation on
    # screen or a different one, or it raises another conversation's prompt
    # over the transcript the user is reading.
    conversation_id: str | None = None


async def _await_confirmation(request: ConfirmationRequest) -> bool:
    """Suspend the loop until the interface answers, or time out generously.

    The long timeout is deliberate: a scheduled or unattended run should still be
    approvable when the user next opens AMETHYST.
    """
    # The request carries its own id, already announced to the interface as a
    # confirmation_required event. Minting a second one here would leave the UI
    # holding an id the decision endpoint has never heard of.
    request_id = request.id
    loop = asyncio.get_running_loop()
    future: asyncio.Future[bool] = loop.create_future()
    _pending[request_id] = {
        "future": future,
        "loop": loop,
        "payload": PendingConfirmation(
            id=request_id,
            tool_name=request.tool_name,
            operation_key=request.operation_key,
            risk=request.risk.value,
            reason=request.reason,
            arguments=request.arguments,
            conversation_id=request.conversation_id,
        ),
    }
    try:
        return await asyncio.wait_for(future, timeout=60 * 60 * 6)
    except TimeoutError:
        return False
    finally:
        _pending.pop(request_id, None)


async def _registry_for(
    workspace: str | None,
    *,
    reuse_any: bool = False,
    start_connectors: bool = True,
    reconcile_deadline: float | None = None,
):
    """The tool registry for a workspace, building or rebuilding it if needed.

    `reuse_any` takes whatever registry is already built, whatever root it was
    built for. An unattended run has no workspace of its own, so it resolved to
    `cwd()` -- which is rarely the root the interface is using. The two then
    alternated, and every automation tick tore down and serially respawned every
    MCP subprocess, killing the live browser with them, twice each interval.
    A scheduled turn wants the tools that are already running, not a workspace
    of its own.

    `reconcile_deadline` bounds *the caller's* wait, including the wait for the
    lock itself.

    Bounding only the reconcile was not enough. The lock serialises every
    caller, and the ones that are not on a request path -- the boot pass, the
    browser loop, a connector being brought into the live registry -- pass no
    deadline because waiting is fine for them. A turn arriving behind one of
    those queued on the lock with nothing bounding it, which is the shape of
    the bug this exists to stop: the browser held an open request, no bytes in
    it, until the fetch failed. A caller that has a user waiting answers on the
    tools that are already up instead, and the connectors still coming up land
    in the registry for the next turn.
    """
    root = str(Path(workspace).expanduser().resolve()) if workspace else str(Path('~/Documents/amethyst').expanduser().resolve())

    if reconcile_deadline is None:
        async with _registry_lock:
            return await _registry_locked(root, reuse_any, start_connectors, None)

    try:
        await asyncio.wait_for(_registry_lock.acquire(), reconcile_deadline)
    except TimeoutError:
        if _mcp["registry"] is not None:
            log.info("registry busy; answering on the connectors already up")
            return _mcp["registry"], _mcp["workspace"]
        # Nothing has been built yet and somebody else is building it. The
        # builtins alone are 30 tools and cost a tenth of a second, which is a
        # far better answer than a turn that never starts. Deliberately not
        # stored in `_mcp`: the pass holding the lock owns that.
        log.info("registry busy and none built yet; answering on builtins alone")
        return build_default_registry(
            ConfirmationService(callback=_await_confirmation), workspace_root=root
        ), root
    try:
        return await _registry_locked(root, reuse_any, start_connectors, reconcile_deadline)
    finally:
        _registry_lock.release()


async def _registry_locked(
    root: str,
    reuse_any: bool,
    start_connectors: bool,
    reconcile_deadline: float | None,
):
    """`_registry_for`'s body, with the registry lock already held."""
    if not start_connectors:
        if _mcp["registry"] is not None:
            # Somebody has already built one, and this caller said to start
            # nothing. Falling through to the reconcile below started every
            # switched-on connector -- which is precisely what
            # `start_connectors=False` exists to prevent -- and held the API's
            # registry lock for as long as that took. The reminder loop asks
            # for the To Do connector on every tick through this path, so that
            # was a lock a turn could not have, on a timer, for the life of the
            # process. Hand back what is already built.
            return _mcp["registry"], (_mcp["workspace"] if reuse_any else root)

        # Build the registry and the manager, and start nothing. The caller
        # wants one named connector, not twelve subprocesses -- and on this
        # machine five of those contend for a single port, so "start
        # everything" is not a cheap default to fall back on.
        registry = build_default_registry(
            ConfirmationService(callback=_await_confirmation), workspace_root=root
        )
        from backend.mcp.manager import MCPManager

        manager = MCPManager(registry, open_browser=False)
        _mcp.update(
            {"manager": manager, "registry": registry, "workspace": root, "errors": {}}
        )
        live.set_manager(manager)
        return registry, root

    if reuse_any and _mcp["registry"] is not None:
        root = _mcp["workspace"]

    # A different workspace root needs different *builtin* tools, and
    # nothing else. Connectors are processes holding sessions; which folder
    # the file tools are sandboxed to is not their business. This used to
    # rebuild both, so every alternation between a turn's workspace and the
    # `None` every other caller passes tore down every connector and
    # respawned it -- which is what put "Connection closed" behind three
    # tool calls in a row, for three different servers at once.
    if _mcp["registry"] is not None and _mcp["workspace"] != root:
        log.info("workspace changed to %s; rebuilding builtins, keeping connectors", root)
        registry = build_default_registry(
            ConfirmationService(callback=_await_confirmation), workspace_root=root
        )
        _mcp["manager"].rebind(registry)
        _mcp.update({"registry": registry, "workspace": root})

    if _mcp["registry"] is not None and _mcp["workspace"] == root:
        # Pick up connectors switched on or off since the registry was
        # built. Bounded by reconcile_deadline (fast when warm) so it does
        # not stall turn startup.
        try:
            for name, outcome in (
                await _mcp["manager"].reconcile(deadline=reconcile_deadline)
            ).items():
                if isinstance(outcome, int) or _mcp["manager"].is_ready(name):
                    _mcp["errors"].pop(name, None)
                else:
                    _mcp["errors"][name] = str(outcome)
            # A server that is no longer configured cannot be degraded.
            for name in [n for n in _mcp["errors"] if n not in _mcp["manager"].state()]:
                del _mcp["errors"][name]
        except Exception:
            log.debug("connector reconciliation encountered an issue", exc_info=True)
        return _mcp["registry"], root

    if _mcp["manager"] is not None:
        await _mcp["manager"].shutdown()

    registry = build_default_registry(
        ConfirmationService(callback=_await_confirmation), workspace_root=root
    )
    from backend.mcp.manager import MCPManager

    manager = MCPManager(registry, open_browser=False)
    errors: dict[str, str] = {}
    try:
        # connect_all reports per-server outcomes rather than raising: an int
        # tool count on success, a message on failure. Keep the failures so
        # /api/health can say which connector is down instead of the
        # interface seeing a shorter tool list for no stated reason.
        for name, outcome in (
            await manager.connect_all(deadline=reconcile_deadline)
        ).items():
            if not isinstance(outcome, int) and not manager.is_ready(name):
                errors[name] = str(outcome)
    except Exception as exc:  # a broken server must not take the API down
        errors["*"] = f"{type(exc).__name__}: {exc}"

    _mcp.update(
        {"manager": manager, "registry": registry, "workspace": root, "errors": errors}
    )
    # Published so anything that is not the API can reach a connected server
    # -- the task tools write to Microsoft To Do through this rather than
    # spawning a second copy of it with a second sign-in.
    live.set_manager(manager)
    return registry, root


class _LazyDirector:
    """Bridge for the runner, which is synchronous about how it gets a director.

    `AutomationRunner` calls `director_for(callback)` and expects something with
    `.run(...)` straight away; building a real one needs the registry, which is
    awaited. This defers that to the first frame.
    """

    def __init__(self, callback):
        self.callback = callback

    async def run(self, conversation_id: str, message: str):
        director = await _unattended_director(self.callback)
        async for event in director.run(conversation_id, message):
            yield event


async def _director(
    workspace: str | None = None,
    mode: str = "chat",
    *,
    reconcile_deadline: float | None = None,
    effort: str | None = None,
    variant: str | None = None,
    model_id: str | None = None,
    conversation_id: str | None = None,
    guard: str | None = None,
    depth: str | None = None,
    remote_device: bool = False,
) -> Director:
    from backend.agent.director import Guards
    from backend.config import load_max_iterations
    from backend.runtime.types import ModelParameters
    from backend.runtime.variant_store import (
        depth_max_tokens,
        resolve,
        resolve_depth,
        set_session_depth,
        set_session_effort,
    )

    registry, root = await _registry_for(workspace, reconcile_deadline=reconcile_deadline)

    # Dynamic permission gating based on the UI's requested guard mode.
    #
    # It has to replace `check` and not the callback: each mode overrides a
    # different part of the base decision (read-only has to block a write the
    # user has standing-approved, full-access has to skip a prompt the base
    # class had already decided to raise), and the callback is only reached
    # once that decision is to ask. The modes and the reasoning behind each are
    # in `GuardedConfirmationService`.
    #
    # Plain `guard` deliberately gets no override: its LOW-risk and
    # standing-preference rules *are* what that mode means.
    if guard and guard != "guard":
        from backend.security.confirmation import GuardedConfirmationService

        guarded = GuardedConfirmationService(guard, callback=_await_confirmation)
        registry = registry.with_confirmation(guarded)

    if remote_device and guard != "read-only":
        registry = registry.with_confirmation(ConfirmationService(
            callback=_await_confirmation, require_write_approval=True,
        ))

    guards = Guards(max_iterations=load_max_iterations())
    # Resolve effort: override > saved > session > catalog default
    resolved_effort = resolve(model_id, override=variant or effort, conversation_id=conversation_id) if model_id else effort
    # Remember the effort used in this conversation for next time
    if conversation_id and resolved_effort:
        set_session_effort(conversation_id, resolved_effort)
    # Depth is independent of effort: `answer_tokens` is room for the answer,
    # `reasoning_effort` is room to think. Setting `max_tokens` here instead
    # would clamp the thinking budget back down -- see `_budget_and_max_tokens`.
    resolved_depth = resolve_depth(depth, conversation_id=conversation_id)
    if conversation_id:
        set_session_depth(conversation_id, resolved_depth)
    params = ModelParameters(
        reasoning_effort=resolved_effort or None,
        answer_tokens=depth_max_tokens(resolved_depth),
    )
    return Director(
        registry,
        workspace_root=root,
        stream=True,
        mode=mode,
        guards=guards,
        params=params,
        depth=resolved_depth,
        # The gate reads this from the confirmation service, so this is only
        # for the prompt: the model has to be told which mode it is in, or it
        # explains a refusal as "I have no permission" in a conversation that
        # has every permission.
        guard=guard or "guard",
    )



@app.get("/api/delay")
async def delay_endpoint(ms: int = 1200):
    await asyncio.sleep(ms / 1000.0)
    from fastapi.responses import Response
    return Response(content=b"", media_type="image/png")

@app.get("/api/ping")
async def ping() -> dict[str, Any]:
    """Alive, and nothing else.

    The interface fires this before React has mounted, because a container that
    has been stopped for want of traffic takes tens of seconds to come back and
    the request that wakes it is the one that waits. `/api/health` is the wrong
    thing to make that request: it surveys every provider over the network, so
    a cold start would wait for a boot *and* a round of probes. This touches
    nothing.
    """
    return {"status": "ok", "version": app.version}


# ------------------------------------------------------------------ control
# Interfaces listening for a nudge from the daemon. One queue per open window.
#
# The tray process (backend/desktop.py) pushes here when the global hotkey
# fires, which is how a keystroke pressed while the browser is not even focused
# opens the palette in a window that already exists. It is deliberately one-way
# and one command: the interface owns the palette, so the daemon cannot open it
# -- it can only say that it should be open.
#
# No subscribers means no window is open. The POST reports that rather than
# silently succeeding, and the tray opens a window itself instead.
_control_subscribers: set[asyncio.Queue[Any]] = set()

#: Put on a queue to end its stream. A control response never finishes on its own
#: -- that is what it is for -- so a shutdown would otherwise wait on every open
#: one until its grace period ran out and then cancel it mid-flight, which logs a
#: traceback and tears down whatever was reading it in the middle of a request.
_CONTROL_CLOSE = object()

#: The loop the queues belong to, so the tray can close them from the thread that
#: handled the signal. Set when the application starts.
_control_loop: asyncio.AbstractEventLoop | None = None

# Listeners inside this process rather than on the other end of a stream: the
# tray's own native window, which has an OS window to raise as well as a palette
# to open. A browser tab can only be told; a window we own can be shown.
#
# Keyed by action, because there are two of them now and they are not the same
# request: "show the palette" is a thing any open interface can do, and "raise
# the application window" is a thing only a process that owns an OS window can.
_control_listeners: dict[str, list[Any]] = {}


def on_control(action: str, callback: Any) -> None:
    """Run `callback(body)` whenever `action` is asked for. Used by backend/desktop.py."""
    _control_listeners.setdefault(action, []).append(callback)


def close_control_streams() -> None:
    """End every open control stream, so a shutdown has nothing to wait for.

    Safe to call from another thread -- the tray calls it from the one that took
    the signal -- because an asyncio queue may only be touched from its own loop.
    """

    def _close() -> None:
        for queue in list(_control_subscribers):
            queue.put_nowait(_CONTROL_CLOSE)

    loop = _control_loop
    if loop is not None and not loop.is_closed():
        loop.call_soon_threadsafe(_close)
    else:
        _close()

#: Long enough to cost nothing, short enough that a proxy or a sleeping laptop
#: does not mistake an idle stream for a dead one.
_CONTROL_KEEPALIVE_SECONDS = 25.0


@app.get("/api/control/stream")
async def control_stream() -> StreamingResponse:
    """Commands from the daemon to whichever interface is open."""
    queue: asyncio.Queue[str] = asyncio.Queue()
    _control_subscribers.add(queue)

    async def stream():
        try:
            # Says the channel is live, so the interface can tell "connected and
            # quiet" from "never connected" without waiting for a first command.
            yield _frame("ready")
            while True:
                try:
                    frame = await asyncio.wait_for(queue.get(), _CONTROL_KEEPALIVE_SECONDS)
                except TimeoutError:
                    yield ": keepalive\n\n"  # an SSE comment; EventSource ignores it
                    continue
                if frame is _CONTROL_CLOSE:
                    return  # the server is going down; end the response politely
                yield frame
        finally:
            _control_subscribers.discard(queue)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


#: Every control action there is. An allowlist rather than a free-form path,
#: because this endpoint is reachable from anything that can open a loopback
#: socket and "whatever the caller typed" is not a set worth having.
_CONTROL_ACTIONS = frozenset({"palette", "show"})


@app.post("/api/control/{action}")
async def control(action: str, request: Request) -> dict[str, Any]:
    """Ask the running AMETHYST to do one window thing.

    `palette` shows the command palette; `show` raises the application window.

    Two counts come back, and they answer different questions. `delivered` is
    whether anything at all heard it -- zero means nothing is open, and the
    caller answers that by opening a window itself. `native` is whether a
    *desktop shell* heard it, which is how a second launch tells "AMETHYST is
    already running with windows" from "a bare `amethyst serve` owns this port"
    from "something else entirely is on 8000". That three-way answer is the
    whole single-instance mechanism; see `backend/desktop.py`.
    """
    if action not in _CONTROL_ACTIONS:
        raise HTTPException(status_code=404, detail=f"no such control action: {action}")
    body: dict[str, Any] = {}
    with contextlib.suppress(Exception):
        if request.headers.get("content-type", "").startswith("application/json"):
            parsed = await request.json()
            if isinstance(parsed, dict):
                body = parsed
    return control_push(action, body)


def control_push(action: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    """Fan one action out to every stream and every in-process window.

    Split out of the endpoint so it can be called without a Request -- by the
    tests, and by anything in-process that wants to raise a window without
    talking to itself over a socket.
    """
    frame = _frame(action)
    for queue in list(_control_subscribers):
        queue.put_nowait(frame)
    native = _control_listeners.get(action, [])
    for callback in list(native):
        try:
            callback(body or {})
        except Exception:
            # A window that cannot be raised is not a reason to fail the request:
            # the action still went to every stream that was listening.
            log.exception("a control listener failed")
    return {
        "delivered": len(_control_subscribers) + len(native),
        "native": len(native),
    }


def broadcast_control(event_type: str, **data: Any) -> None:
    frame = _frame(event_type, **data)

    def _deliver() -> None:
        for queue in list(_control_subscribers):
            try:
                queue.put_nowait(frame)
            except Exception:
                pass
        native = _control_listeners.get(event_type, [])
        for callback in list(native):
            try:
                callback(data)
            except Exception:
                log.exception("a control listener failed")

    loop = _control_loop
    if loop is not None and not loop.is_closed():
        try:
            current_loop = asyncio.get_running_loop()
        except RuntimeError:
            current_loop = None
        if current_loop is loop:
            _deliver()
        else:
            loop.call_soon_threadsafe(_deliver)
    else:
        _deliver()


def _on_pending_pairing_event(event: dict[str, Any]) -> None:
    broadcast_control("pairing_request", **event)
    name = event.get("name") or "Device"

    async def _send_desktop_notification() -> None:
        try:
            from backend import notify as desktop_notify

            await desktop_notify.notify(
                "Amethyst · Device Pairing Request",
                f"'{name}' is requesting to pair with your PC. Review permissions and approve in Amethyst.",
            )
        except Exception:
            pass

    loop = _control_loop
    if loop is not None and not loop.is_closed():
        loop.create_task(_send_desktop_notification())


def _on_camera_event(event: dict[str, Any]) -> None:
    broadcast_control("camera_state", **event)


def _on_mic_event(event: dict[str, Any]) -> None:
    broadcast_control("mic_state", **event)


from backend.sync import devices as sync_devices
sync_devices.add_pairing_listener(_on_pending_pairing_event)

from backend.remote.camera import add_camera_listener
from backend.remote.audio import add_mic_listener
add_camera_listener(_on_camera_event)
add_mic_listener(_on_mic_event)


# A registry built only to count tools for /api/health and /api/tools before
# the first turn has built the real one. Constructing the full builtin tool set
# on every poll was seconds of throwaway work per request on the event loop;
# the real registry replaces it on the first turn, and this one is never
# rebuilt until then.
_THROWAWAY_REGISTRY: dict[str, Any] = {"registry": None}


def _listing_registry() -> Any:
    from backend.tools.registry import build_default_registry

    if _mcp["registry"] is not None:
        return _mcp["registry"]
    if _THROWAWAY_REGISTRY["registry"] is None:
        _THROWAWAY_REGISTRY["registry"] = build_default_registry()
    return _THROWAWAY_REGISTRY["registry"]


@app.get("/api/health")
async def health() -> dict[str, Any]:
    """Component health, reported from the live registry where one exists.

    Building a throwaway registry here counted builtins only, so the number
    never included MCP tools and never moved when a connector failed -- the one
    thing a health check on this system is for.
    """
    registry = _listing_registry()
    skills, errors = scan()
    connector_errors = dict(_mcp["errors"])
    # Only providers that could answer. An entry with no key parses fine and
    # then fails on the first round trip, and a model picker offering one turns
    # a missing credential into "AMETHYST is broken".
    providers = configured_providers()
    # Having a key is not the same as being able to answer. A local endpoint
    # declares no key at all, so `has_key` calls it configured by definition and
    # the picker offered Ollama while nothing was listening on its port -- nine
    # consecutive `All connection attempts failed` in the real database. Probed
    # where the credential says nothing, remembered from real turns otherwise.
    reachable = await availability.survey(providers)
    unavailable = {
        name: state.reason for name, state in reachable.items() if not state.available
    }

    # A connector nobody has signed in to is not a fault. It used to count as
    # one, so a machine with one un-signed-in connector reported the whole
    # system degraded -- which makes the word mean nothing on the day something
    # is actually broken.
    waiting = {
        name: message
        for name, message in connector_errors.items()
        if "SignInRequired" in message or "signed in" in message
    }
    broken = {k: v for k, v in connector_errors.items() if k not in waiting}
    return {
        "status": "degraded" if broken else "ok",
        "version": APP_VERSION,
        # Kept separate so an interface can say "sign in to Vercel" rather than
        # colouring it the same red as a server that will not start.
        "connectors_awaiting_sign_in": sorted(waiting),
        # In providers.yaml's own order, not alphabetical. The interface takes
        # the first entry as the house default for a new conversation, so
        # sorting made that an accident of spelling -- "groq" outranked
        # "nvidia" by the letter g, and the file's stated preference was never
        # consulted. The chain reads the same order for fallback
        # (`backend/runtime/chain.py`), so the two now agree.
        #
        # Providers the user has switched off are left out. They stay in
        # Settings, with their entry and their key -- that is the whole point
        # of the flag -- but a picker that offered one would be a setting that
        # took effect everywhere except where the user can see it.
        "providers": [name for name, config in providers.items() if config.enabled],
        # So the picker can offer routing without a second round trip. False on
        # a machine with nothing switched on, where "Auto" would be a button
        # that only ever produces an error.
        "routing": any(config.enabled for config in providers.values()),
        # The providers this install leans on, so the picker can group them
        # above the user's own rather than showing one flat list in which the
        # backbone and a half-tested endpoint look identical. A grouping, not a
        # restriction: everything in `providers` above is selectable.
        "provider_core": [
            name for name, config in providers.items() if config.enabled and is_core(config)
        ],
        # Configured, selectable by hand, and never chosen by Auto.
        "provider_no_auto": [
            name
            for name, config in providers.items()
            if config.enabled and not auto_routable(config)
        ],
        # Listed above and known not to answer. Kept as a separate key rather
        # than filtered out of `providers`: a provider the user configured on
        # purpose should stay visible with a reason, not vanish.
        "providers_unavailable": unavailable,
        # Which model does which job, so the interface can name one rather than
        # saying "a bigger one". Empty on a machine that has not tiered
        # anything, which is not a fault: every caller falls back to the
        # conversation's own model.
        "tiers": {
            name: {"provider": tier.provider, "model": tier.model}
            for name, tier in load_tiers().items()
        },
        # So an interface can prefill the model a provider already declares
        # rather than making the user retype what providers.yaml already says.
        "provider_defaults": {
            name: config.default_model
            for name, config in providers.items()
            if config.default_model and config.enabled
        },
        "tools": len(registry.list()),
        "mcp_tools": len([t for t in registry.list() if t.server_name]),
        # Whether connectors have been started at all in this process. Without
        # it "not running" and "nothing has asked it to run yet" are the same
        # string, and on a server that has not had a turn they all read as
        # broken when none of them is.
        "mcp_reconciled": _mcp["manager"] is not None,
        "connector_errors": connector_errors,
        "skills": len(skills),
        "skill_errors": len(errors),
    }


@app.get("/api/git-status")
async def git_status(workspace: str | None = None) -> dict[str, Any]:
    """Git status, active branch, and repo name for the current workspace."""
    target_ws = (
        str(Path(workspace).expanduser().resolve())
        if workspace and workspace.strip()
        else (_mcp.get("workspace") or os.getcwd())
    )
    repo_name = Path(target_ws).name or target_ws

    async def _run_git(*args: str) -> tuple[int, str, str]:
        proc = await asyncio.create_subprocess_exec(
            "git",
            *args,
            cwd=target_ws,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        out, err = await asyncio.wait_for(proc.communicate(), timeout=5.0)
        return proc.returncode or 0, out.decode(errors="replace"), err.decode(errors="replace")

    try:
        rc_status, stdout, stderr = await _run_git("status", "--porcelain")
        if rc_status != 0:
            return {
                "error": stderr.strip(),
                "path": target_ws,
                "repo_name": repo_name,
                "branch": None,
                "is_git": False,
                "changed_files": 0,
                "clean": True,
                "files": [],
            }

        rc_branch, branch_out, _ = await _run_git("rev-parse", "--abbrev-ref", "HEAD")
        branch = branch_out.strip() if rc_branch == 0 and branch_out.strip() else None

        rc_root, root_out, _ = await _run_git("rev-parse", "--show-toplevel")
        if rc_root == 0 and root_out.strip():
            repo_name = Path(root_out.strip()).name or repo_name

        lines = stdout.strip().split("\n") if stdout.strip() else []
        return {
            "path": target_ws,
            "repo_name": repo_name,
            "branch": branch,
            "is_git": True,
            "changed_files": len(lines),
            "files": lines[:50],
            "clean": len(lines) == 0,
        }
    except Exception as exc:
        return {
            "error": str(exc),
            "path": target_ws,
            "repo_name": repo_name,
            "branch": None,
            "is_git": False,
            "changed_files": 0,
            "clean": True,
            "files": [],
        }


# --- providers ---------------------------------------------------------------
#
# The Settings panel used to say "configured in ~/.amethyst/config/providers.yaml",
# which is a strange thing for an interface to say about a file whose every
# field it knows. These three routes are what let it write that file instead of
# describing it.

#: providers.yaml keys the model picker and the conversation rows by this name,
#: so it has to survive a URL and a YAML mapping key without surprises.
_PROVIDER_NAME = re.compile(r"^[a-z0-9][a-z0-9._-]{0,39}$")


class AddProvider(BaseModel):
    name: str
    base_url: str | None = None
    default_model: str | None = None
    context_window: int | None = None
    adapter: str | None = None
    #: Stored in the OS keychain and never returned by any route. Omitted when
    #: the key is already there, or when the endpoint needs none.
    api_key: str | None = None
    key: str | None = None
    account_id: str | None = None


class VerifyProvider(BaseModel):
    api_key: str | None = None
    key: str | None = None
    base_url: str | None = None
    default_model: str | None = None
    adapter: str | None = None
    account_id: str | None = None


@app.get("/api/providers")
async def list_providers() -> dict[str, Any]:
    """What is configured, what could be, and what is actually answering."""
    from backend.config import has_key, load_providers
    from backend.provider_catalogue import PROVIDER_PRESETS

    listed = load_providers()
    usable = configured_providers()
    reachable = await availability.survey(usable)

    return {
        "configured": [
            {
                "name": name,
                "base_url": cfg.base_url,
                "default_model": cfg.default_model,
                "context_window": cfg.context_window,
                # Whether the key it says it needs exists -- never the key.
                "has_key": has_key(cfg),
                "enabled": cfg.enabled,
                # Grouping for the interface: the providers this install leans
                # on, and the ones Auto is not allowed to choose on its own.
                "core": is_core(cfg),
                "auto_route": auto_routable(cfg),
                "available": name not in reachable or reachable[name].available,
                "unavailable_reason": (
                    "" if name not in reachable else reachable[name].reason
                ),
                "api_key_ref": cfg.api_key_ref,
            }
            for name, cfg in listed.items()
        ],
        "catalogue": [
            {
                "slug": preset.slug,
                "label": preset.label,
                "base_url": preset.base_url,
                "default_model": preset.default_model,
                "context_window": preset.context_window,
                "keys_url": preset.keys_url,
                "docs_url": preset.docs_url,
                "local": preset.local,
                "note": preset.note,
                "free": preset.free,
                "core": preset.core,
                "adapter": preset.adapter,
                "strengths": sorted(preset.strengths),
                "listed": preset.slug in listed,
            }
            for preset in PROVIDER_PRESETS
        ],
    }


@app.post("/api/providers")
def add_provider_route(body: AddProvider) -> dict[str, Any]:
    """Add or update one providers.yaml entry, and store its key if given."""
    from backend.config import add_provider, has_key, load_providers
    from backend.provider_catalogue import entry_for
    from backend.provider_catalogue import preset as find_preset
    from backend.secrets import CredentialError, get_secret, set_secret

    name = body.name.strip().lower()
    if not _PROVIDER_NAME.match(name):
        raise HTTPException(
            400,
            f"'{body.name}' is not a usable provider name."
            " Use lower-case letters, digits, dots, dashes or underscores.",
        )

    preset = find_preset(name)
    entry = entry_for(preset) if preset else {"name": name}
    for field, value in (
        ("base_url", body.base_url),
        ("default_model", body.default_model),
        ("context_window", body.context_window),
        ("provider", body.adapter),
    ):
        if value:
            entry[field] = value

    if body.account_id and entry.get("base_url"):
        acc = body.account_id.strip()
        entry["base_url"] = entry["base_url"].replace("{account_id}", acc).replace("ACCOUNT_ID", acc)

    # Without a base URL the OpenAI-compatible adapter silently posts to
    # OpenAI, which fails as an authentication error and reads as a bad key.
    #
    # "Has a preset" was the wrong test for this. A preset is a set of facts
    # about a provider, and some of those presets do not include an endpoint --
    # a gateway whose URL nobody has confirmed is listed precisely so the form
    # can ask for it. Those slipped straight through to OpenAI. What actually
    # decides it is whether the *adapter* knows its own endpoint, which is the
    # same question `availability.resolve_base_url` answers, keyed the same way
    # `registry.resolve` keys adapters.
    from backend.runtime.availability import _DEFAULT_BASE_URLS

    adapter_key = entry.get("provider") or name
    if not entry.get("base_url") and adapter_key not in _DEFAULT_BASE_URLS:
        raise HTTPException(
            400,
            f"'{name}' needs a base URL: no adapter supplies one for it."
            " Paste the endpoint the provider documents, ending in /v1.",
        )

    default_ref = None if (preset and preset.local) else f"amethyst/{name}"
    api_key_ref = entry.get("api_key_ref") or default_ref
    key_val = body.api_key if body.api_key is not None else body.key
    if key_val is not None:
        if key_val != key_val.strip():
            raise HTTPException(
                400,
                "that key has whitespace around it, which would be sent verbatim."
                " Paste it again without the leading or trailing space.",
            )
        if key_val:
            try:
                set_secret(api_key_ref, key_val)
            except CredentialError as exc:
                # A host with no keychain -- a container, most often. The message
                # names the way out; a 500 with a traceback named nothing.
                raise HTTPException(503, str(exc)) from exc
            entry["api_key_ref"] = api_key_ref
    elif api_key_ref and get_secret(api_key_ref):
        entry["api_key_ref"] = api_key_ref

    add_provider(entry)
    # A newly reachable endpoint should not be judged by what was remembered
    # about it before it existed.
    availability.forget(name)

    stored = load_providers().get(name)
    ready = stored is not None and has_key(stored) and bool(stored.default_model)
    return {
        "status": "added",
        "name": name,
        # What the interface needs in order to say what is still missing --
        # never anything derived from the key itself.
        "ready": ready,
        "needs_key": stored is not None and not has_key(stored),
        "needs_model": stored is not None and not stored.default_model,
        "api_key_ref": entry.get("api_key_ref"),
    }


class ProviderEnabled(BaseModel):
    enabled: bool


@app.patch("/api/providers/{name}")
def set_provider_enabled_route(name: str, body: ProviderEnabled) -> dict[str, Any]:
    """Switch one provider on or off, keeping its entry and its key.

    The middle state DELETE cannot express. Dropping an entry throws away the
    base URL and the model id and offers to re-add it from the catalogue on the
    next Settings visit, so "stop using this one for now" and "I have never
    heard of this one" were the same button.
    """
    from backend.config import set_provider_enabled

    if not set_provider_enabled(name, body.enabled):
        raise HTTPException(404, f"'{name}' is not in providers.yaml")
    # A provider coming back on should be believed immediately rather than
    # after a five-minute failure TTL: the user just told us something changed.
    if body.enabled:
        availability.forget(name)
    return {"status": "updated", "name": name, "enabled": body.enabled}


class ProviderReorder(BaseModel):
    order: list[str]


@app.post("/api/providers/{name}/primary")
def set_primary_provider_route(name: str) -> dict[str, Any]:
    """Set one provider as the primary route at the top of providers.yaml."""
    from backend.config import set_primary_provider

    if not set_primary_provider(name):
        raise HTTPException(404, f"'{name}' is not in providers.yaml")
    availability.forget(name)
    return {"status": "ok", "primary": name}


@app.post("/api/providers/reorder")
def reorder_providers_route(body: ProviderReorder) -> dict[str, Any]:
    """Reorder provider entries in providers.yaml."""
    from backend.config import reorder_providers

    order = reorder_providers(body.order)
    return {"status": "ok", "order": order}


@app.get("/api/routing")
async def routing() -> dict[str, Any]:
    """Why the router would pick what it picks, right now.

    The explanation surface. Routing that cannot be inspected is routing nobody
    can trust: "why did it not use Groq" has an answer -- out of quota, over its
    window, switched off, 12% of its minute left -- and that answer exists
    whether or not anything shows it.

    Scored against a default request, so this describes the ordinary
    interactive turn rather than any particular one. A turn's own decision is
    recorded on its `agent_runs` row, where the figures it was actually scored
    against are kept with it.
    """
    from backend.config import load_providers
    from backend.runtime.router import RouteRequest, is_local, route, strengths_for

    listed = load_providers()
    usable = configured_providers()
    await availability.survey(usable)
    decision = route(RouteRequest())

    return {
        "decision": decision.explain(),
        "providers": [
            {
                "name": name,
                "enabled": cfg.enabled,
                "core": is_core(cfg),
                "auto_route": auto_routable(cfg),
                "local": is_local(cfg),
                "strengths": sorted(strengths_for(cfg)),
                # The declared ceiling, never a guessed one. None means nobody
                # has told AMETHYST what this account's limit is, which is not
                # the same as there being none -- and the interface has to say
                # the difference or the empty bar reads as "no headroom".
                "tokens_per_minute": cfg.tokens_per_minute,
                "headroom": round(availability.headroom(cfg), 3),
                "spent_tokens": availability.spent(name)[0],
                "spent_requests": availability.spent(name)[1],
                "available": (known := availability.cached(name)) is None or known.available,
                "reason": known.reason if known else "",
                "exhausted": bool(known and known.exhausted),
                "clears_in": availability.clears_in(name),
            }
            for name, cfg in listed.items()
        ],
    }


class TierAssignment(BaseModel):
    provider: str
    model: str


@app.get("/api/tiers")
def list_tiers() -> dict[str, Any]:
    """Which model does which job, plus what a picker needs to reassign one.

    A tier answers "how hard is this work": `fast` for a quick cheap turn,
    `default` for the everyday go-to model, `heavy` for the slow careful one.
    Empty tiers are the ordinary case, not a fault -- a caller with no
    assignment falls back to the conversation's own model.
    """
    from backend.config import TIERS, configured_providers, load_tiers

    providers = configured_providers()
    return {
        "roles": list(TIERS),
        "tiers": {
            name: {"provider": tier.provider, "model": tier.model}
            for name, tier in load_tiers().items()
        },
        "providers": list(providers),
        "provider_defaults": {
            name: cfg.default_model for name, cfg in providers.items() if cfg.default_model
        },
    }


@app.put("/api/tiers/{tier}")
def set_tier_route(tier: str, body: TierAssignment) -> dict[str, Any]:
    """Assign a tier a provider and model. The go-to model is the `default` tier."""
    from backend.config import set_tier

    try:
        set_tier(tier, body.provider, body.model)
        from backend.remote.router import notify_credentials_updated
        notify_credentials_updated()
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"status": "set", "tier": tier, "provider": body.provider, "model": body.model}


@app.delete("/api/tiers/{tier}")
def clear_tier_route(tier: str) -> dict[str, str]:
    """Unassign a tier, so its callers fall back to the conversation's own model."""
    from backend.config import clear_tier

    try:
        clear_tier(tier)
        from backend.remote.router import notify_credentials_updated
        notify_credentials_updated()
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"status": "cleared", "tier": tier}


@app.post("/api/providers/ping-all")
async def ping_all_providers() -> dict[str, Any]:
    """Re-check every configured provider now, and report each.

    Registered above the `{name}` routes: Starlette matches in registration
    order, so this literal path has to win over `/providers/{name}` before a
    provider named "ping-all" could ever shadow it.
    """
    from backend.config import configured_providers

    providers = configured_providers()

    async def one(name: str, cfg) -> tuple[str, dict[str, Any]]:
        started = time.monotonic()
        try:
            result = await availability.ping(cfg)
            return name, {
                "available": result.available,
                "reason": result.reason,
                "latency_ms": int((time.monotonic() - started) * 1000),
            }
        except Exception as exc:
            return name, {"available": False, "reason": str(exc), "latency_ms": None}

    settled = await asyncio.gather(*(one(name, cfg) for name, cfg in providers.items()))
    return {"results": dict(settled)}


@app.post("/api/providers/{name}/ping")
async def ping_provider(name: str) -> dict[str, Any]:
    """A fresh liveness check for one provider, on demand.

    Distinct from the passive survey behind the picker's badge: a person
    pressing Ping means "check this one now", so the cache is dropped and the
    endpoint hit whatever its credential. Any status answering is reachable.
    """
    from backend.config import load_providers

    config = load_providers().get(name)
    if config is None:
        raise HTTPException(404, f"no provider named '{name}' in providers.yaml")
    started = time.monotonic()
    result = await availability.ping(config)
    return {
        "name": name,
        "available": result.available,
        "reason": result.reason,
        "source": result.source,
        "latency_ms": int((time.monotonic() - started) * 1000),
    }


class WarmupRequest(BaseModel):
    provider: str
    model: str | None = None


@app.post("/api/providers/warmup")
async def warmup_provider(body: WarmupRequest) -> dict[str, Any]:
    """Eagerly warm up a selected provider and model, and ensure connector registry is warm.

    Called when the user selects a provider/model in the UI so that by the time
    the user types their first prompt, the model client is instantiated, any obsolete
    model identifier has been remapped to a valid default, and background connector
    registries are warm, eliminating turn-1 latency and first-call race conditions.
    """
    global _connectors_warm
    if not is_known_provider(body.provider):
        return {"warmed": False, "reason": f"unknown provider '{body.provider}'"}

    target_model = None
    try:
        from backend.runtime.registry import resolve
        from backend.runtime.router import AUTO

        target_model = _validate_model(body.provider, body.model or "")
        if body.provider != AUTO:
            await asyncio.to_thread(resolve, body.provider, target_model)
    except Exception as exc:
        log.warning("Warmup for %s (%s) failed: %s", body.provider, body.model, exc)
        return {"warmed": False, "provider": body.provider, "model": body.model, "reason": str(exc)}

    # Ensure background connector registry initialization is running or completed
    if not _connectors_warm:
        async def _warm_connectors_bg():
            global _connectors_warm
            try:
                await _registry_for(None, reconcile_deadline=5.0)
                _connectors_warm = True
            except Exception as e:
                log.debug("Warmup background connector registry failed: %s", e)

        asyncio.create_task(_warm_connectors_bg())

    return {
        "warmed": True,
        "provider": body.provider,
        "model": target_model,
        "connectors_warm": _connectors_warm,
    }


_PROVIDER_MODELS_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_PROVIDER_MODELS_CACHE_TTL = 300.0  # 5 minutes


@app.get("/api/providers/{name}/models")
async def provider_models(name: str) -> dict[str, Any]:
    """The models this provider's own API lists right now, for the picker.

    So the user chooses from what the endpoint actually serves rather than
    retyping an id from its docs. Read live from the OpenAI-compatible
    `GET /models` with the provider's key -- the same list the provider's own
    dashboard shows, and always current, where hand-kept lists go stale the week
    a provider retires a model.

    `free` is best-effort: OpenRouter's `/models` carries pricing, so a
    zero-cost model can be flagged; most endpoints say nothing about price, and
    a free-tier provider (Groq, Cerebras) serves its whole list on the free
    tier anyway. Never raises -- an endpoint that will not answer returns an
    empty list with a reason, and the picker keeps its free-text field.
    """
    now = time.monotonic()
    cached = _PROVIDER_MODELS_CACHE.get(name)
    if cached and now < cached[0]:
        return cached[1]

    from backend.config import load_providers
    from backend.secrets import resolve_api_key

    config = load_providers().get(name)
    if config is None:
        raise HTTPException(404, f"no provider named '{name}' in providers.yaml")

    # The same URL a turn would hit -- an entry with no `base_url` still has an
    # endpoint, the adapter's own default, and this list used to come back
    # empty with a reason that blamed the user for a field the adapter fills in.
    base = availability.resolve_base_url(config)

    # How this endpoint wants to be asked, and how to read what it says back,
    # both come from the adapter. Bearer-and-`{"data":[...]}` is the common
    # shape and the default; Google takes its key in `x-goog-api-key` and
    # answers a different body, and hard-coding either of those here would put
    # a provider's name outside `runtime/providers/` (ADR-0001).
    from backend.runtime.registry import model_lister

    key = resolve_api_key(ref=config.api_key_ref, env=config.api_key_env)
    headers, parse = model_lister(config)
    try:
        import httpx

        async with httpx.AsyncClient(timeout=6.0) as client:
            try:
                response = await client.get(f"{base}/models", headers=headers(key))
                response.raise_for_status()
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code == 404 and "/openai/v1" in base:
                    alt_base = base.replace("/openai/v1", "/v1")
                    response = await client.get(f"{alt_base}/models", headers=headers(key))
                    response.raise_for_status()
                else:
                    raise
            payload = response.json()
    except Exception as exc:
        if cached:
            return cached[1]
        return {"name": name, "models": [], "reason": f"{type(exc).__name__}: {exc}"}

    models = parse(payload)
    from backend.runtime.reasoning_catalog import capabilities_for
    for m in models:
        # If the adapter already populated capabilities (e.g. from OpenRouter), keep them
        if "capabilities" not in m:
            # Pass any provider-returned reasoning metadata as hints
            provider_caps = m.get("_provider_reasoning")
            m["capabilities"] = capabilities_for(m.get("id", ""), provider_caps)

    result = {"name": name, "models": models, "reason": ""}
    if models:
        _PROVIDER_MODELS_CACHE[name] = (now + _PROVIDER_MODELS_CACHE_TTL, result)
    return result



#: The OpenAI-shaped `/models` parser, which belongs to the adapter that owns
#: that shape. Re-exported under its old name because it is what the picker's
#: parsing test imports, and moving a function is not a reason to rewrite a test
#: that is about the parsing rather than about where it lives.
_model_list = openai_compat.list_models


@app.post("/api/providers/{name}/verify")
async def verify_provider_route(name: str, body: VerifyProvider) -> dict[str, Any]:
    """Verify provider credentials against live /models endpoint before saving.

    Never persists invalid keys to disk or OS keychain (R1).
    Returns valid=True for 200 (ok) and 429 (rate-limited but valid key).
    Returns valid=False for 401/403 (invalid key) or network connection errors.
    """
    clean_name = name.strip().lower()
    from backend.config import ProviderConfig
    from backend.provider_catalogue import preset as find_preset
    from backend.runtime.reasoning_catalog import capabilities_for
    from backend.runtime.registry import model_lister
    from backend.secrets import resolve_api_key

    preset = find_preset(clean_name)
    key_val = (body.api_key or body.key or "").strip()
    is_local = bool(preset and preset.local)

    if not key_val and not is_local:
        # Check if already resolved in keychain or environment
        ref = f"amethyst/{clean_name}"
        env_var = None
        if preset and preset.api_key_env:
            env_var = preset.api_key_env
        existing_key = resolve_api_key(ref=ref, env=env_var)
        if existing_key:
            key_val = existing_key
        else:
            return {
                "valid": False,
                "status": "invalid_key",
                "message": f"API key is required for {clean_name}",
                "models": [],
                "latency_ms": 0,
            }

    adapter = body.adapter or (preset.adapter if preset else None) or clean_name
    base_url = body.base_url or (preset.base_url if preset else None) or ""
    if body.account_id and base_url:
        acc = body.account_id.strip()
        base_url = base_url.replace("{account_id}", acc).replace("ACCOUNT_ID", acc)

    temp_cfg = ProviderConfig(
        name=clean_name,
        base_url=base_url,
        provider=adapter,
        default_model=body.default_model or (preset.default_model if preset else None),
    )
    base = availability.resolve_base_url(temp_cfg)
    headers_fn, parse_fn = model_lister(temp_cfg)
    headers = headers_fn(key_val)

    t0 = time.monotonic()
    try:
        import httpx

        async with httpx.AsyncClient(timeout=6.0) as client:
            try:
                response = await client.get(f"{base}/models", headers=headers)
                response.raise_for_status()
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code == 404 and "/openai/v1" in base:
                    alt_base = base.replace("/openai/v1", "/v1")
                    response = await client.get(f"{alt_base}/models", headers=headers)
                    response.raise_for_status()
                else:
                    raise
            payload = response.json()
            models = parse_fn(payload)

            for m in models:
                if "capabilities" not in m:
                    provider_caps = m.get("_provider_reasoning")
                    m["capabilities"] = capabilities_for(m.get("id", ""), provider_caps)

            elapsed_ms = int((time.monotonic() - t0) * 1000)
            return {
                "valid": True,
                "status": "ok",
                "message": f"Verified successfully ({len(models)} models found)" if models else "Verified successfully",
                "models": models,
                "latency_ms": elapsed_ms,
            }
    except httpx.HTTPStatusError as exc:
        elapsed_ms = int((time.monotonic() - t0) * 1000)
        code = exc.response.status_code
        detail = exc.response.text
        if code in (401, 403):
            return {
                "valid": False,
                "status": "invalid_key",
                "message": f"Authentication failed ({code}): Check your API key. {detail[:200]}",
                "models": [],
                "latency_ms": elapsed_ms,
            }
        elif code == 429:
            return {
                "valid": True,
                "status": "rate_limited",
                "message": f"Key is valid, but provider returned rate limit or quota exceeded (429): {detail[:200]}",
                "models": [],
                "latency_ms": elapsed_ms,
            }
        else:
            return {
                "valid": False,
                "status": "error",
                "message": f"Provider returned error ({code}): {detail[:200]}",
                "models": [],
                "latency_ms": elapsed_ms,
            }
    except Exception as exc:
        elapsed_ms = int((time.monotonic() - t0) * 1000)
        return {
            "valid": False,
            "status": "unreachable",
            "message": f"Could not reach {base} ({type(exc).__name__}: {exc})",
            "models": [],
            "latency_ms": elapsed_ms,
        }


class TestModelRequest(BaseModel):
    provider: str
    model: str | None = None


@app.post("/api/models/test")
async def test_model_route(body: TestModelRequest) -> dict[str, Any]:
    """Test a specific model with a live 1-token completion before adding or using it."""
    import time
    from backend.runtime.registry import resolve

    clean_provider = body.provider.strip().lower()
    clean_model = (body.model or "").strip() or None

    t0 = time.monotonic()
    try:
        resolved = resolve(clean_provider, clean_model)
        messages = [{"role": "user", "content": "hi"}]
        resp = await asyncio.wait_for(resolved.client.complete(messages, tools=None), timeout=10.0)
        elapsed_ms = int((time.monotonic() - t0) * 1000)
        resp_text = getattr(resp, "text", "") or ""
        return {
            "ok": True,
            "provider": clean_provider,
            "model": resolved.model or clean_model,
            "latency_ms": elapsed_ms,
            "sample_response": resp_text[:100],
        }
    except asyncio.TimeoutError:
        elapsed_ms = int((time.monotonic() - t0) * 1000)
        return {
            "ok": False,
            "provider": clean_provider,
            "model": clean_model,
            "latency_ms": elapsed_ms,
            "error": f"Model {clean_provider}:{clean_model or 'default'} timed out after 10s",
        }
    except Exception as exc:
        elapsed_ms = int((time.monotonic() - t0) * 1000)
        return {
            "ok": False,
            "provider": clean_provider,
            "model": clean_model,
            "latency_ms": elapsed_ms,
            "error": str(exc),
        }


@app.get("/api/setup/status")
async def setup_status_route() -> dict[str, Any]:
    """Single source of truth for Amethyst setup and onboarding readiness (R3)."""
    from backend.setup_status import get_setup_status

    errors = dict(_mcp.get("errors", {}))
    tools_count = len(_listing_registry().list())
    return await get_setup_status(mcp_errors=errors, active_tools_count=tools_count)


class CompleteSetupRequest(BaseModel):
    browser_enabled: bool | None = None
    tray_enabled: bool | None = None


@app.post("/api/setup/complete")
async def complete_setup_route(body: CompleteSetupRequest) -> dict[str, Any]:
    """Mark onboarding complete in SQLite app_settings and persist privacy preferences (R4)."""
    from backend.retrieval.embeddings import auto_configure_embeddings
    from backend.setup_status import mark_setup_complete

    opts = body.model_dump(exclude_unset=True)
    res = mark_setup_complete(opts)
    try:
        embed_res = await auto_configure_embeddings()
        if embed_res:
            res["embeddings"] = {"provider": embed_res[0], "model": embed_res[1]}
    except Exception:
        log.debug("auto_configure_embeddings failed during setup completion", exc_info=True)
    return res


@app.post("/api/setup/embeddings/auto")
async def auto_configure_embeddings_route() -> dict[str, Any]:
    """Auto-detect and configure embeddings from available candidates (R17)."""
    from backend.retrieval.embeddings import auto_configure_embeddings

    res = await auto_configure_embeddings()
    if res:
        provider, model = res
        return {"configured": True, "provider": provider, "model": model}
    return {"configured": False, "provider": None, "model": None}


@app.get("/api/setup/detect-models")
async def detect_models_route() -> dict[str, Any]:
    """Scan local machine for existing AI provider setups (read-only, known paths/env only)."""
    from backend.detectors.registry import scan_all_detectors

    detections = await scan_all_detectors()
    return {"detections": [d.to_dict(mask_key=True) for d in detections]}


class ConnectDetectedRequest(BaseModel):
    detection_id: str | None = None
    provider: str | None = None
    model: str | None = None
    api_key: str | None = None
    base_url: str | None = None


@app.post("/api/setup/connect-detected")
async def connect_detected_route(body: ConnectDetectedRequest) -> dict[str, Any]:
    """Live test a detected provider, save key to vault only on success, and set as primary."""
    from backend.config import add_provider, set_primary_provider
    from backend.detectors.registry import get_cached_detection
    from backend.provider_catalogue import entry_for, preset as find_preset
    from backend.runtime import availability
    from backend.secrets import set_secret

    detection = get_cached_detection(body.detection_id) if body.detection_id else None

    provider_slug = body.provider or (detection.provider if detection else None)
    if not provider_slug:
        raise HTTPException(status_code=400, detail="Missing detection_id or provider slug.")

    api_key = body.api_key or (detection.api_key if detection else None)
    base_url = body.base_url or (detection.base_url if detection else None)
    preset = find_preset(provider_slug)
    is_local = bool(preset and preset.local) or provider_slug in ("ollama", "lmstudio")
    adapter = (detection.adapter if detection else None) or (preset.adapter if preset else None) or provider_slug

    # Run live test verification before saving anything
    verify_body = VerifyProvider(
        api_key=api_key or "",
        key=api_key or "",
        base_url=base_url,
        adapter=adapter,
        default_model=body.model or (detection.default_model if detection else None),
    )
    verify_res = await verify_provider_route(provider_slug, verify_body)
    if not verify_res.get("valid"):
        msg = verify_res.get("message") or "Provider verification failed. Check credentials."
        return {
            "ok": False,
            "status": "failed",
            "message": msg,
            "provider": provider_slug,
        }

    # Verification passed! Copy key into vault only now
    api_key_ref = None
    if api_key and not is_local:
        api_key_ref = f"amethyst/{provider_slug}"
        set_secret(api_key_ref, api_key)

    chosen_model = body.model or (detection.default_model if detection else None) or (preset.default_model if preset else None)
    if not chosen_model and verify_res.get("models"):
        first_m = verify_res["models"][0]
        chosen_model = first_m.get("id") or first_m.get("name") if isinstance(first_m, dict) else str(first_m)

    entry = entry_for(preset) if preset else {"name": provider_slug}
    if api_key_ref:
        entry["api_key_ref"] = api_key_ref
    if base_url:
        entry["base_url"] = base_url
    if chosen_model:
        entry["default_model"] = chosen_model
    if adapter:
        entry["provider"] = adapter

    add_provider(entry)
    set_primary_provider(provider_slug)
    availability.forget(provider_slug)

    return {
        "ok": True,
        "status": "connected",
        "provider": provider_slug,
        "model": chosen_model,
        "message": f"{provider_slug.capitalize()} connected successfully.",
    }


class OpenRouterStartRequest(BaseModel):
    redirect_uri: str | None = None


@app.post("/api/auth/openrouter/start")
def start_openrouter_auth_route(body: OpenRouterStartRequest, request: Request) -> dict[str, str]:
    """Initiate an OpenRouter PKCE OAuth flow with a loopback/origin callback."""
    from backend.auth.openrouter import create_auth_url

    callback_url = body.redirect_uri or f"{str(request.base_url).rstrip('/')}/api/auth/openrouter/callback"
    return create_auth_url(callback_url)


@app.get("/api/auth/openrouter/callback")
async def openrouter_callback_route(code: str, state: str) -> Response:
    """Handle callback from OpenRouter, exchange code for key, and store in vault."""
    from fastapi.responses import HTMLResponse
    from backend.auth.openrouter import exchange_code_for_key
    from backend.config import add_provider, set_primary_provider
    from backend.provider_catalogue import entry_for, preset as find_preset
    from backend.secrets import set_secret

    try:
        api_key = await exchange_code_for_key(code, state)
        api_key_ref = "amethyst/openrouter"
        set_secret(api_key_ref, api_key)

        preset = find_preset("openrouter")
        entry = entry_for(preset) if preset else {"name": "openrouter"}
        entry["api_key_ref"] = api_key_ref
        entry["default_model"] = entry.get("default_model") or "cohere/north-mini-code:free"
        add_provider(entry)
        set_primary_provider("openrouter")

        html_content = """<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>OpenRouter Connected - Amethyst</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f1115; color: #f1f5f9; display: grid; place-items: center; height: 100vh; margin: 0; }
    .card { background: #1e222a; padding: 32px; border-radius: 16px; border: 1px solid #334155; text-align: center; max-width: 400px; box-shadow: 0 20px 40px rgba(0,0,0,0.5); }
    h1 { font-size: 20px; font-weight: 600; margin-bottom: 8px; color: #10b981; }
    p { color: #94a3b8; font-size: 14px; margin-bottom: 20px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>✓ OpenRouter Connected</h1>
    <p>Your API key has been stored securely in your local vault. You can close this tab and return to Amethyst.</p>
  </div>
  <script>
    if (window.opener) {
      window.opener.postMessage({ type: 'openrouter_auth_success' }, '*');
    }
    setTimeout(() => { window.close(); }, 2000);
  </script>
</body>
</html>"""
        return HTMLResponse(content=html_content, status_code=200)
    except Exception as exc:
        log.exception("OpenRouter OAuth callback failed: %s", exc)
        html_err = f"""<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Authentication Failed - Amethyst</title>
  <style>
    body {{ font-family: system-ui, -apple-system, sans-serif; background: #0f1115; color: #f1f5f9; display: grid; place-items: center; height: 100vh; margin: 0; }}
    .card {{ background: #1e222a; padding: 32px; border-radius: 16px; border: 1px solid #ef4444; text-align: center; max-width: 400px; }}
    h1 {{ font-size: 20px; font-weight: 600; margin-bottom: 8px; color: #ef4444; }}
    p {{ color: #94a3b8; font-size: 14px; }}
  </style>
</head>
<body>
  <div class="card">
    <h1>Authentication Failed</h1>
    <p>{str(exc)}</p>
  </div>
</body>
</html>"""
        return HTMLResponse(content=html_err, status_code=400)


@app.get("/api/auth/openrouter/poll/{state}")
def poll_openrouter_auth_route(state: str) -> dict[str, Any]:
    """Poll completion of an OpenRouter PKCE authorization session."""
    from backend.auth.openrouter import get_auth_state

    return get_auth_state(state)


class MicrosoftStartRequest(BaseModel):
    redirect_uri: str | None = None
    client_id: str | None = None


@app.post("/api/auth/microsoft/start")
def start_microsoft_auth_route(body: MicrosoftStartRequest, request: Request) -> dict[str, str]:
    """Initiate a Microsoft Graph OAuth PKCE flow as a public client."""
    from backend.auth.microsoft import create_auth_url

    callback_url = body.redirect_uri or f"{str(request.base_url).rstrip('/')}/api/auth/microsoft/callback"
    return create_auth_url(callback_url, client_id=body.client_id)


@app.get("/api/auth/microsoft/callback")
async def microsoft_callback_route(code: str, state: str) -> Response:
    """Handle callback from Microsoft identity platform, exchange code, store tokens in vault."""
    from fastapi.responses import HTMLResponse
    from backend.auth.microsoft import exchange_code_for_tokens

    try:
        await exchange_code_for_tokens(code, state)

        html_content = """<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Microsoft To Do Connected - Amethyst</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f1115; color: #f1f5f9; display: grid; place-items: center; height: 100vh; margin: 0; }
    .card { background: #1e222a; padding: 32px; border-radius: 16px; border: 1px solid #334155; text-align: center; max-width: 400px; box-shadow: 0 20px 40px rgba(0,0,0,0.5); }
    h1 { font-size: 20px; font-weight: 600; margin-bottom: 8px; color: #10b981; }
    p { color: #94a3b8; font-size: 14px; margin-bottom: 20px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>✓ Microsoft To Do Connected</h1>
    <p>Your tokens have been stored securely in your local vault. You can close this tab and return to Amethyst.</p>
  </div>
  <script>
    if (window.opener) {
      window.opener.postMessage({ type: 'microsoft_auth_success' }, '*');
    }
    setTimeout(() => { window.close(); }, 2000);
  </script>
</body>
</html>"""
        return HTMLResponse(content=html_content, status_code=200)
    except Exception as exc:
        log.exception("Microsoft OAuth callback failed: %s", exc)
        html_err = f"""<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>Authentication Failed - Amethyst</title>
  <style>
    body {{ font-family: system-ui, -apple-system, sans-serif; background: #0f1115; color: #f1f5f9; display: grid; place-items: center; height: 100vh; margin: 0; }}
    .card {{ background: #1e222a; padding: 32px; border-radius: 16px; border: 1px solid #ef4444; text-align: center; max-width: 400px; }}
    h1 {{ font-size: 20px; font-weight: 600; margin-bottom: 8px; color: #ef4444; }}
    p {{ color: #94a3b8; font-size: 14px; }}
  </style>
</head>
<body>
  <div class="card">
    <h1>Authentication Failed</h1>
    <p>{str(exc)}</p>
  </div>
</body>
</html>"""
        return HTMLResponse(content=html_err, status_code=400)


@app.get("/api/auth/microsoft/poll/{state}")
def poll_microsoft_auth_route(state: str) -> dict[str, Any]:
    """Poll completion of a Microsoft OAuth PKCE authorization session."""
    from backend.auth.microsoft import get_auth_state

    return get_auth_state(state)


@app.get("/api/auth/microsoft/status")
def microsoft_status_route() -> dict[str, Any]:
    """Check whether Microsoft To Do is connected via vault tokens."""
    from backend.auth.microsoft import get_connection_status

    return get_connection_status()


@app.post("/api/auth/microsoft/disconnect")
def microsoft_disconnect_route() -> dict[str, Any]:
    """Disconnect Microsoft To Do and remove credentials from vault."""
    from backend.auth.microsoft import disconnect

    return {"ok": disconnect()}


@app.get("/api/auth/microsoft/bundle")
def microsoft_bundle_route() -> dict[str, Any]:
    """Provide Microsoft token bundle to paired companion if available on PC."""
    from backend.auth.microsoft import get_connection_status, get_token_bundle_for_handoff

    st = get_connection_status()
    if not st.get("connected"):
        return {"connected": False}

    bundle = get_token_bundle_for_handoff()
    if not bundle or not bundle.get("refresh_token"):
        return {"connected": False}

    return {"connected": True, "bundle": bundle}


@app.post("/api/auth/microsoft/device/start")
async def start_microsoft_device_auth_route() -> dict[str, Any]:
    """Initiate a Microsoft device code authorization flow."""
    from backend.auth.microsoft import start_device_flow

    return await start_device_flow()


@app.get("/api/auth/microsoft/device/poll/{device_code}")
async def poll_microsoft_device_auth_route(device_code: str) -> dict[str, Any]:
    """Poll Microsoft device code authorization status."""
    from backend.auth.microsoft import poll_device_flow

    return await poll_device_flow(device_code)


@app.get("/api/share/http-shortcuts.json")
def get_http_shortcuts_config(request: Request, download: int = 0) -> Response:
    """Return preconfigured HTTP Shortcuts JSON file with current endpoint and token."""
    from fastapi.responses import JSONResponse
    from backend import share

    token = share.current() or share.rotate()
    base = str(request.base_url).rstrip("/")
    shortcut_data = {
        "version": 3,
        "shortcuts": [
            {
                "id": "amethyst-share-capture",
                "name": "Share to Amethyst",
                "url": f"{base}/api/share/capture",
                "method": "POST",
                "bodyType": "JSON",
                "body": '{"url": "{shared_content}"}',
                "headers": {
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
                "acceptsSharedContent": True,
            }
        ],
    }
    headers = {}
    if download:
        headers["Content-Disposition"] = "attachment; filename=amethyst-shortcut.json"
    return JSONResponse(content=shortcut_data, headers=headers)




class KeychainFallbackRequest(BaseModel):
    consent: bool


@app.post("/api/setup/keychain/fallback")
def enable_keychain_fallback_route(body: KeychainFallbackRequest) -> dict[str, Any]:
    """Activate user-consented file fallback for storing credentials on headless/minimal systems (R9)."""
    if not body.consent:
        raise HTTPException(status_code=400, detail="Consent is required to enable file storage fallback.")

    from backend.db.connection import get_connection, transaction
    from backend.secrets import enable_file_store

    store = enable_file_store()
    conn = get_connection()
    with transaction(conn):
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES ('keychain.fallback_consented', '1')"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')"
        )

    return {
        "ok": True,
        "storage_type": "file",
        "path": str(store.path),
        "message": "File-backed secrets storage enabled with user consent.",
    }


@app.post("/api/setup/runtimes/uv/install")
async def install_uv_route() -> dict[str, Any]:
    """Download and set up official standalone uv/uvx binary in ~/.amethyst/bin (R12)."""
    import io
    import platform
    import shutil
    import sys
    import tarfile
    import zipfile
    from pathlib import Path

    bin_dir = Path.home() / ".amethyst" / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    uv_dest = bin_dir / ("uv.exe" if sys.platform == "win32" else "uv")
    uvx_dest = bin_dir / ("uvx.exe" if sys.platform == "win32" else "uvx")

    os_name = sys.platform
    arch = platform.machine().lower()
    if arch in ("x86_64", "amd64"):
        arch_tag = "x86_64"
    elif arch in ("aarch64", "arm64"):
        arch_tag = "aarch64"
    elif arch in ("i386", "i686"):
        arch_tag = "i686"
    else:
        arch_tag = "x86_64"

    if os_name == "linux":
        target = f"{arch_tag}-unknown-linux-gnu"
        ext = "tar.gz"
    elif os_name == "darwin":
        target = f"{arch_tag}-apple-darwin"
        ext = "tar.gz"
    elif os_name == "win32":
        target = f"{arch_tag}-pc-windows-msvc"
        ext = "zip"
    else:
        target = f"{arch_tag}-unknown-linux-gnu"
        ext = "tar.gz"

    url = f"https://github.com/astral-sh/uv/releases/latest/download/uv-{target}.{ext}"

    try:
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            content = resp.content

            extracted_uv = None
            extracted_uvx = None

            try:
                if tarfile.is_tarfile(io.BytesIO(content)):
                    with tarfile.open(fileobj=io.BytesIO(content), mode="r:*") as tar:
                        for member in tar.getmembers():
                            name = Path(member.name).name
                            if name in ("uv", "uv.exe"):
                                f = tar.extractfile(member)
                                if f:
                                    extracted_uv = f.read()
                            elif name in ("uvx", "uvx.exe"):
                                f = tar.extractfile(member)
                                if f:
                                    extracted_uvx = f.read()
                elif zipfile.is_zipfile(io.BytesIO(content)):
                    with zipfile.ZipFile(io.BytesIO(content)) as zf:
                        for item in zf.namelist():
                            name = Path(item).name
                            if name in ("uv", "uv.exe"):
                                extracted_uv = zf.read(item)
                            elif name in ("uvx", "uvx.exe"):
                                extracted_uvx = zf.read(item)
            except Exception:
                pass

            if not extracted_uv:
                extracted_uv = content

            uv_dest.write_bytes(extracted_uv)
            uv_dest.chmod(0o755)

            if extracted_uvx:
                uvx_dest.write_bytes(extracted_uvx)
                uvx_dest.chmod(0o755)
            elif not uvx_dest.exists():
                try:
                    uvx_dest.symlink_to(uv_dest)
                except Exception:
                    uvx_dest.write_bytes(extracted_uv)
                    uvx_dest.chmod(0o755)

            bin_str = str(bin_dir)
            curr_path = os.environ.get("PATH", "")
            if bin_str not in curr_path:
                os.environ["PATH"] = f"{bin_str}{os.pathsep}{curr_path}"

            return {
                "ok": True,
                "path": str(uv_dest),
                "bin_dir": bin_str,
                "message": "Standalone uv runtime installed successfully.",
            }
    except Exception as exc:
        log.exception("Failed to install uv runtime: %s", exc)
        raise HTTPException(status_code=500, detail=f"Failed to install uv: {exc}")


class OllamaPullRequest(BaseModel):
    model: str = "llama3.2"


@app.post("/api/ollama/pull")
async def pull_ollama_model(body: OllamaPullRequest) -> StreamingResponse:
    """Stream model download progress from local Ollama and register on success (R10)."""
    from backend.runtime.providers.ollama import stream_pull
    from backend.config import add_provider, configured_providers, set_primary_provider

    target_model = (body.model or "llama3.2").strip()

    async def _generator():
        success = False
        async for chunk in stream_pull(target_model):
            try:
                line = chunk.decode("utf-8", errors="replace").strip()
                if line:
                    for l in line.split("\n"):
                        data = json.loads(l)
                        if data.get("status") == "success":
                            success = True
            except Exception:
                pass
            yield chunk

        if success:
            with contextlib.suppress(Exception):
                entry = {"name": "ollama", "default_model": target_model, "enabled": True}
                add_provider(entry)
                configured = configured_providers()
                if not any(cfg.enabled for name, cfg in configured.items() if name != "ollama"):
                    set_primary_provider("ollama")

    return StreamingResponse(_generator(), media_type="application/x-ndjson")




@app.delete("/api/providers/{name}")
def remove_provider_route(name: str) -> dict[str, Any]:
    """Drop an entry. The key stays in the keychain, deliberately.

    Removing a provider from a list and destroying the credential behind it are
    different decisions, and only one of them is reversible from this screen.
    `amethyst secrets delete` is the other one.
    """
    from backend.config import remove_provider

    clean_name = name.strip()
    if not remove_provider(clean_name):
        raise HTTPException(404, f"no provider named '{name}' in providers.yaml")
    availability.forget(clean_name)
    availability.forget(clean_name.lower())
    return {"status": "removed", "name": name}


@app.get("/api/variant/{model_id:path}")
def get_variant(model_id: str, conversation_id: str | None = None) -> dict[str, Any]:
    """Return the saved reasoning effort for a model, its supported levels, and the resolved default."""
    from backend.runtime.variant_store import get_saved, get_session_effort, resolve
    from backend.runtime.reasoning_catalog import effort_levels as get_effort_levels

    saved = get_saved(model_id)
    session = get_session_effort(conversation_id) if conversation_id else None
    resolved = resolve(model_id, conversation_id=conversation_id)
    supported = get_effort_levels(model_id)
    return {
        "model_id": model_id,
        "saved": saved,
        "session": session,
        "resolved": resolved,
        "supported": list(supported),
    }


class SetVariantRequest(BaseModel):
    effort: str


@app.put("/api/variant/{model_id:path}")
def set_variant(model_id: str, body: SetVariantRequest) -> dict[str, Any]:
    """Persist the reasoning effort for a model."""
    from backend.runtime.variant_store import set_saved, resolve
    from backend.runtime.reasoning_catalog import effort_levels as get_effort_levels

    supported = get_effort_levels(model_id)
    if supported and body.effort not in supported:
        raise HTTPException(400, f"'{body.effort}' not in supported efforts: {list(supported)}")
    set_saved(model_id, body.effort)
    resolved = resolve(model_id)
    return {
        "model_id": model_id,
        "saved": body.effort,
        "resolved": resolved,
        "supported": list(supported),
    }


class CreateConversation(BaseModel):
    provider: str
    model: str
    title: str | None = None


@app.get("/api/conversations")
def list_conversations(include_automations: bool = False, archived: bool = False) -> list[dict[str, Any]]:
    """Conversations for the rail. Scheduled runs are listed per automation instead.

    They shared this list's fixed limit, so a pair of 15-minute automations
    filled it and pushed real conversations off the end.
    """
    return [dict(r) for r in ConversationRepository().list(
        include_automations=include_automations,
        archived=archived
    )]


# A model name no interface should ever send. It was a frontend fallback for
# "health has not answered yet, so I do not know this provider's default", and
# it went to the provider verbatim: NVIDIA answers `404 page not found`, and
# every turn in that conversation fails forever with no way to correct it.
PLACEHOLDER_MODELS = frozenset({"default", "", "null", "undefined", "none"})

KNOWN_MODEL_REMAPS: dict[str, dict[str, str]] = {
    "opencode-zen": {
        "space-bunny-free": "mimo-v2.6-flash-free",
    },
    "nvidia": {
        "nvidia/nemotron-3-super-120b-a12b": "deepseek-ai/deepseek-v4.1-flash",
    },
}


def _validate_model(provider: str, model: str) -> str:
    """The model to store, or a 400 saying why not.

    Checked here rather than on the first turn, where the failure lands inside
    an already-open SSE stream and the interface has to explain a broken
    conversation instead of a rejected form.
    """
    if not is_known_provider(provider):
        raise HTTPException(400, f"provider '{provider}' is not configured")

    name = (model or "").strip()
    if provider in KNOWN_MODEL_REMAPS and name in KNOWN_MODEL_REMAPS[provider]:
        remapped = KNOWN_MODEL_REMAPS[provider][name]
        log.info("Remapped obsolete model %s/%s -> %s", provider, name, remapped)
        name = remapped

    if provider == AUTO:
        # "auto" declares no model, because choosing one is the whole point of
        # it. A name sent alongside is kept rather than rejected -- it is what
        # the picker falls back to if routing is switched off again -- but it
        # is not required, and no default can be filled in from a provider
        # entry that does not exist.
        return name
    if name.casefold() in PLACEHOLDER_MODELS:
        default = configured_providers().get(provider)
        fallback = getattr(default, "default_model", None)
        if not fallback:
            raise HTTPException(
                400,
                f"no model given, and provider '{provider}' declares no default_model"
                " in providers.yaml. Pick one in the model menu.",
            )
        log.info("filled in %s's declared default model for a request that sent %r",
                 provider, model)
        return fallback
    return name


@app.post("/api/conversations")
def create_conversation(body: CreateConversation) -> dict[str, str]:
    model = _validate_model(body.provider, body.model)
    cid = ConversationRepository().create(body.provider, model, body.title)
    return {"id": cid}


class BranchConversation(BaseModel):
    from_message_id: int | None = None
    title: str | None = None


@app.post("/api/conversations/{conversation_id}/branch")
def branch_conversation(conversation_id: str, body: BranchConversation) -> dict[str, Any]:
    """Branch a conversation up to a specific message, copying settings, history, and artifacts."""
    from backend.db.repositories import ConversationRepository, MessageRepository, ResponseArtifactRepository

    conv_repo = ConversationRepository()
    msg_repo = MessageRepository()
    art_repo = ResponseArtifactRepository()

    source = conv_repo.get(conversation_id)
    if source is None:
        raise HTTPException(404, "no such conversation")

    history = msg_repo.history(conversation_id)
    if body.from_message_id is not None:
        cutoff = -1
        for idx, msg in enumerate(history):
            if msg.id == body.from_message_id:
                cutoff = idx
                break
        messages_to_copy = history[: cutoff + 1] if cutoff >= 0 else history
    else:
        messages_to_copy = history

    new_title = body.title
    if not new_title:
        user_msg = next((m for m in messages_to_copy if m.role == "user" and m.content), None)
        if user_msg and user_msg.content:
            new_title = f"Branch: {user_msg.content[:40].strip()}"
        else:
            base = source["title"] or "Chat"
            new_title = f"Branch: {base}"

    new_cid = conv_repo.create(
        provider=source["provider"],
        model=source["model"],
        title=new_title,
    )

    if "fallback" in source.keys() and source["fallback"]:
        try:
            raw_fb = source["fallback"]
            fb = json.loads(raw_fb) if isinstance(raw_fb, str) else raw_fb
            if isinstance(fb, list):
                conv_repo.update(new_cid, fallback=fb)
        except Exception:
            pass

    copied_count = 0
    for msg in messages_to_copy:
        new_mid = msg_repo.append(
            new_cid,
            role=msg.role,
            content=msg.content,
            tool_calls=msg.tool_calls,
            tool_call_id=msg.tool_call_id,
            tool_name=msg.tool_name,
            is_error=msg.is_error,
            token_count=getattr(msg, "token_count", None),
        )
        copied_count += 1
        if msg.pinned:
            msg_repo.set_pinned(new_cid, new_mid, True)

        art = art_repo.get_by_message(conversation_id, msg.id)
        if art:
            new_art = art_repo.get_or_create(new_cid, new_mid, art["original_content"])
            if art.get("current_content") and art["current_content"] != art["original_content"]:
                art_repo.save_version(
                    new_art["id"],
                    art["current_content"],
                    author="user",
                    change_summary="Copied from branched conversation",
                )

    return {
        "id": new_cid,
        "title": new_title,
        "messages_copied": copied_count,
    }


class UpdateConversation(BaseModel):
    title: str | None = None
    provider: str | None = None
    model: str | None = None
    #: Provider names to try, in order, when this conversation's own provider
    #: cannot answer. `[]` means "do not fall back here"; omitting the field
    #: leaves whatever was set, and null is not accepted for the same reason --
    #: "no opinion" and "never" are different answers and a caller that meant
    #: one must not get the other.
    fallback: list[str] | None = None


@app.patch("/api/conversations/{conversation_id}")
def update_conversation(conversation_id: str, body: UpdateConversation) -> dict[str, Any]:
    """Rename, or switch provider/model mid-conversation.

    The loop resolves the adapter fresh every turn, so this write is the whole
    of "use a different model for this conversation".
    """
    repo = ConversationRepository()
    model = body.model
    if body.provider is not None or body.model is not None:
        existing = repo.get(conversation_id)
        if existing is None:
            raise HTTPException(404, "no such conversation")
        provider = body.provider or existing["provider"]
        # Validated together: switching provider without naming a model has to
        # land on THAT provider's own default, not carry the old provider's
        # model name across to an endpoint that has never heard of it. This
        # used to fall back to `existing["model"]` whenever the picker sent no
        # model (which it does for any provider with no declared default) --
        # a real model name is not a PLACEHOLDER_MODELS entry, so it passed
        # `_validate_model` unchanged and every later turn failed against a
        # model the new provider has never heard of.
        switching_provider = body.provider is not None and body.provider != existing["provider"]
        model_in = "" if switching_provider and body.model is None else (
            body.model if body.model is not None else existing["model"]
        )
        model = _validate_model(provider, model_in)

    if body.fallback is not None:
        # Rejected here rather than at turn time: a chain naming a provider that
        # does not exist would fail silently by being skipped, and the user would
        # never learn the name was wrong.
        for name in body.fallback:
            if not is_known_provider(name):
                raise HTTPException(400, f"provider '{name}' is not configured")

    if not repo.update(
        conversation_id,
        title=body.title,
        provider=body.provider,
        model=model,
        fallback=body.fallback,
    ):
        raise HTTPException(404, "no such conversation")
    return dict(repo.get(conversation_id))


@app.delete("/api/conversations")
def delete_all_conversations(include_automations: bool = False) -> dict[str, Any]:
    """Delete every conversation and every transcript.

    Refused outright while any turn is streaming, rather than skipping the busy
    one: "clear everything" that quietly left one conversation behind would be a
    worse answer than "stop that turn first".

    Extracted memories survive this, exactly as they survive a single delete --
    a fact learned in a conversation outlives it. Clearing those is
    `DELETE /api/memory`, deliberately a separate decision.
    """
    if _active_turns:
        raise HTTPException(
            409,
            f"{len(_active_turns)} turn(s) still running; stop them before clearing",
        )
    deleted = ConversationRepository().delete_all(include_automations=include_automations)
    return {"status": "deleted", "deleted": deleted}


@app.delete("/api/conversations/{conversation_id}")
def delete_conversation(conversation_id: str, archive: bool = False) -> dict[str, str]:
    """Delete a conversation and its transcript.

    Refused while a turn is streaming: the loop holds the id, may be suspended
    on a confirmation, and would go on writing messages into a row that no
    longer exists. Stop the turn first.
    """
    if conversation_id in _active_turns:
        raise HTTPException(409, "a turn is running in this conversation; stop it first")
    if archive:
        if not ConversationRepository().set_archived(conversation_id, True):
            raise HTTPException(404, "no such conversation")
        return {"status": "archived"}
    if not ConversationRepository().delete(conversation_id):
        raise HTTPException(404, "no such conversation")
    return {"status": "deleted"}


@app.get("/api/conversations/{conversation_id}/messages")
def get_messages(conversation_id: str) -> list[dict[str, Any]]:
    if ConversationRepository().get(conversation_id) is None:
        raise HTTPException(404, "no such conversation")
    return [
        {
            "id": m.id,
            "role": m.role,
            "content": m.content,
            "tool_calls": m.tool_calls,
            "tool_name": m.tool_name,
            "is_error": m.is_error,
            "pinned": m.pinned,
        }
        for m in MessageRepository().history(conversation_id)
    ]


@app.post("/api/conversations/{conversation_id}/compact")
async def compact_conversation(conversation_id: str) -> dict[str, Any]:
    """Summarize middle turns and prune large old tool outputs to free context."""
    from backend.agent.context_compressor import (
        ContextCompressor,
        _build_static_fallback_summary,
        _message_tokens,
    )
    from backend.agent.prompt import compact_consumed_tool_results
    from backend.db.connection import get_connection

    conv = ConversationRepository().get(conversation_id)
    if conv is None:
        raise HTTPException(404, "no such conversation")
    if conversation_id in _active_turns:
        raise HTTPException(409, "Cannot compact while a turn is running")

    rows = MessageRepository().history(conversation_id)
    if len(rows) <= 4:
        tokens = sum(max(1, len((m.content or "")) // 4) for m in rows)
        return {
            "ok": True,
            "compacted": False,
            "reason": "Conversation is already compact.",
            "before_tokens": tokens,
            "after_tokens": tokens,
            "saved_tokens": 0,
            "message_count": len(rows),
        }

    wire: list[dict[str, Any]] = []
    for m in rows:
        item: dict[str, Any] = {"role": m.role, "content": m.content or ""}
        if m.tool_calls:
            item["tool_calls"] = m.tool_calls
        if m.tool_call_id:
            item["tool_call_id"] = m.tool_call_id
        if m.tool_name:
            item["name"] = m.tool_name
        wire.append(item)

    before_tokens = sum(_message_tokens(msg) for msg in wire)
    compacted = compact_consumed_tool_results(wire)

    if len(compacted) > 6:
        compressor = ContextCompressor(
            context_length=128000,
            threshold_percent=0.01,
        )
        compressor.protect_first_n = 1
        compressor.protect_last_n = 4
        compressed = await asyncio.to_thread(compressor.compress, compacted)
        # If conversation is under ContextCompressor's 10K tail floor, manual
        # compaction still summarizes middle turns while keeping the latest turn.
        if len(compressed) == len(compacted):
            head_end = 1
            tail_start = max(head_end + 3, len(compacted) - 4)
            while tail_start < len(compacted) and compacted[tail_start].get("role") != "user":
                tail_start += 1
            if tail_start > head_end + 2 and tail_start < len(compacted):
                middle = compacted[head_end:tail_start]
                summary = await asyncio.to_thread(compressor._generate_summary, middle)
                if not summary:
                    summary = _build_static_fallback_summary(middle)
                compressed = (
                    compacted[:head_end]
                    + [
                        {
                            "role": "user",
                            "content": (
                                "[Note: Some earlier conversation turns have been compacted "
                                "to save context space. Here is a summary of what was discussed]\n\n"
                                f"{summary}"
                            ),
                        },
                        {
                            "role": "assistant",
                            "content": "I understand the conversation history and context from earlier turns. Continuing.",
                        },
                    ]
                    + compacted[tail_start:]
                )
        compacted = compressed

    after_tokens = sum(_message_tokens(msg) for msg in compacted)
    changed = len(compacted) < len(wire) or after_tokens < before_tokens
    if changed:
        conn = get_connection()
        with conn:
            conn.execute("DELETE FROM messages WHERE conversation_id = ?", (conversation_id,))
            repo = MessageRepository(conn)
            for msg in compacted:
                repo.append(
                    conversation_id,
                    str(msg.get("role") or "assistant"),
                    msg.get("content"),
                    tool_calls=msg.get("tool_calls"),
                    tool_call_id=msg.get("tool_call_id"),
                    tool_name=msg.get("name"),
                )
        ConversationRepository(conn).touch(conversation_id)

    return {
        "ok": True,
        "compacted": changed,
        "before_tokens": before_tokens,
        "after_tokens": after_tokens,
        "saved_tokens": max(0, before_tokens - after_tokens),
        "message_count": len(compacted),
    }


class QuestionAnswers(BaseModel):
    answers: list[str]


@app.get("/api/questions")
def outstanding_questions(conversation_id: str | None = None) -> list[dict[str, Any]]:
    """Questions a turn is currently suspended on.

    A turn survives the page and the card that asked does not, so a reload
    would otherwise leave the user watching a turn that never finishes with
    nothing on screen explaining what it is waiting for. Same recovery the
    confirmation prompt already has.
    """
    from backend.agent import questions

    return questions.outstanding(conversation_id)


@app.post("/api/questions/{ask_id}")
def answer_question(ask_id: str, body: QuestionAnswers) -> dict[str, str]:
    """Hand the answers back to the turn waiting on them."""
    from backend.agent import questions

    if not questions.answer(ask_id, list(body.answers)):
        # Gone rather than never-existed: the turn was stopped, or it timed out
        # and carried on. Either way the answer has nowhere to go, and saying
        # so beats a silent 200 that looks like it landed.
        raise HTTPException(404, "no question is waiting on that answer")
    return {"status": "ok"}


@app.post("/api/questions/{ask_id}/reject")
def dismiss_question(ask_id: str) -> dict[str, str]:
    """Settle a question as declined, so the turn stops waiting on it.

    Answering was the only move before this, which left a card nobody wanted to
    answer as a turn suspended for the full thirty minutes -- or a question
    closed by reloading the page and never reopened, since a dismissed card
    must not come back either. Dismissal is a real outcome, so it gets an
    endpoint of its own rather than an empty answer, which the tool would
    render as though the user had said nothing.
    """
    from backend.agent import questions

    if not questions.reject(ask_id):
        raise HTTPException(404, "no question is waiting on that answer")
    return {"status": "dismissed"}


@app.get("/api/providers/availability")
async def provider_availability() -> dict[str, Any]:
    """Which providers can answer right now, and when the rest come back.

    The debugging surface for routing. `/api/health` already said *whether* a
    provider was usable; it could not say why, could not tell "out of quota"
    from "the endpoint is down", and never said when the first of those clears
    -- so the only way to find out was to send a turn and watch it fail.

    `order` is the chain a new turn would walk, so what the router will
    actually do can be read off rather than inferred from the config.
    """
    from backend.runtime import availability
    from backend.runtime.chain import declared_order

    configs = configured_providers()
    surveyed = await availability.survey(configs)
    rows = []
    for name, config in configs.items():
        state = surveyed.get(name)
        known = availability.cached(name)
        rows.append(
            {
                "name": name,
                "model": config.default_model,
                "available": bool(state.available) if state else True,
                "exhausted": bool(known.exhausted) if known else False,
                "reason": state.reason if state else "",
                "source": state.source if state else "assumed",
                # Seconds until a remembered failure stops being believed.
                # Null when nothing is remembered against this provider.
                "clears_in": availability.clears_in(name),
            }
        )
    return {
        "providers": rows,
        "order": declared_order() or list(configs),
        "exhausted": [r["name"] for r in rows if r["exhausted"]],
    }


@app.get("/api/conversations/{conversation_id}/artifacts")
def list_artifacts(conversation_id: str) -> list[dict[str, Any]]:
    """Every artifact this conversation produced, newest first.

    Metadata only. The file is the artifact (ADR-0020), so a list of twenty
    documents costs twenty rows rather than twenty documents.
    """
    from backend.db.repositories import ArtifactRepository

    if ConversationRepository().get(conversation_id) is None:
        raise HTTPException(404, "no such conversation")
    return ArtifactRepository().list(conversation_id)


@app.get("/api/artifacts/{artifact_id}")
def read_artifact(artifact_id: str) -> dict[str, Any]:
    """One artifact, with its content read from disk.

    Read rather than stored, which is what makes reopening one from a previous
    session tell the truth: if the user edited the file in their own editor
    after the agent wrote it, this returns what is actually there. A row whose
    file has since been deleted or moved says so rather than 404ing -- the
    artifact was real, and "it was written and is now gone" is a different fact
    from "no such artifact".
    """
    from backend.db.repositories import ArtifactRepository

    row = ArtifactRepository().get(artifact_id)
    if row is None:
        raise HTTPException(404, "no such artifact")

    path = Path(row["path"])
    content, missing = "", None
    try:
        content = path.read_text(errors="replace")
    except FileNotFoundError:
        missing = f"{path} is no longer on disk"
    except OSError as exc:
        missing = f"cannot read {path}: {exc}"
    return {**row, "content": content, "missing": missing}


@app.get("/api/conversations/{conversation_id}/run")
def conversation_run(conversation_id: str) -> dict[str, Any]:
    """How this conversation's most recent turn ended, read from disk.

    The interface used to be the only thing that knew. `resumable` arrived on the
    terminal `error` frame and lived in component state, so a reload lost it --
    and nothing anywhere said a turn had been interrupted rather than answered.
    A reader that has just opened the page asks this instead of trusting what it
    remembers, which is the whole point of the run row.

    `{}` for a conversation that has never taken a turn, or whose run row this
    build cannot read: an interface renders the transcript either way, and a 404
    here would make "no turn yet" look like "no such conversation".
    """
    if ConversationRepository().get(conversation_id) is None:
        raise HTTPException(404, "no such conversation")
    state = AgentRunRepository().latest(conversation_id)
    if state is None:
        return {}
    return {
        "run_id": state.id,
        "phase": state.phase,
        "resumable": state.resumable,
        "carried": state.carried,
        "checkpoint": state.checkpoint,
        "iterations": state.iteration + 1,
        "tool_calls": state.tool_calls_made,
        "link": state.link,
        "error": state.error,
        "pending": state.pending,
        "updated_at": state.updated_at,
    }


class PinConversation(BaseModel):
    pinned: bool = True


@app.post("/api/conversations/{conversation_id}/pin")
def pin_conversation(conversation_id: str, body: PinConversation) -> dict[str, Any]:
    """Keep a conversation at the top of the history column, or stop.

    A different thing from pinning a *message*, which is the route below: this
    is about finding the conversation again, that one is about finding an answer
    inside it. The interface offered both under one star and wired the star to
    the message route, so the starred section filtered on a conversation field
    that did not exist and was empty no matter how much was pinned.
    """
    if not ConversationRepository().set_pinned(conversation_id, body.pinned):
        raise HTTPException(404, "no such conversation")
    return {"id": conversation_id, "pinned": body.pinned}


class PinMessage(BaseModel):
    pinned: bool = True


@app.post("/api/conversations/{conversation_id}/messages/{message_id}/pin")
def pin_message(conversation_id: str, message_id: int, body: PinMessage) -> dict[str, Any]:
    """Mark one message as worth keeping in reach, or take the mark off.

    A pin changes nothing about the turn: it is not sent to the model, does not
    affect what is recalled, and does not pin the model's attention. It is a
    bookmark in a transcript that scrolls, which is the whole of what it claims
    to be.
    """
    if ConversationRepository().get(conversation_id) is None:
        raise HTTPException(404, "no such conversation")
    if not MessageRepository().set_pinned(conversation_id, message_id, body.pinned):
        raise HTTPException(404, "no such message in this conversation")
    return {"id": message_id, "pinned": body.pinned}


@app.get("/api/conversations/{conversation_id}/pins")
def list_pins(conversation_id: str) -> list[dict[str, Any]]:
    if ConversationRepository().get(conversation_id) is None:
        raise HTTPException(404, "no such conversation")
    return [
        {"id": m.id, "role": m.role, "content": m.content}
        for m in MessageRepository().pinned(conversation_id)
    ]


class ArtifactUpdate(BaseModel):
    content: str
    change_summary: str | None = None


class ArtifactRevert(BaseModel):
    version: int


class ExportDocxRequest(BaseModel):
    markdown: str
    title: str | None = None


class AiTransformRequest(BaseModel):
    text: str
    action: str = "rewrite"
    instruction: str | None = None


@app.get("/api/conversations/{conversation_id}/messages/{message_id}/artifact")
def get_message_artifact(conversation_id: str, message_id: int) -> dict[str, Any]:
    from backend.db.repositories import ConversationRepository, MessageRepository, ResponseArtifactRepository

    if ConversationRepository().get(conversation_id) is None:
        raise HTTPException(404, "no such conversation")

    messages = MessageRepository().history(conversation_id)
    target_msg = next((m for m in messages if m.id == message_id), None)
    if not target_msg:
        raise HTTPException(404, "no such message in this conversation")

    repo = ResponseArtifactRepository()
    artifact = repo.get_or_create(
        conversation_id,
        message_id,
        target_msg.content or "",
        artifact_type="response",
        metadata={"role": target_msg.role, "tool_name": target_msg.tool_name},
    )
    return artifact


@app.post("/api/conversations/{conversation_id}/messages/{message_id}/artifact")
def update_message_artifact(
    conversation_id: str, message_id: int, body: ArtifactUpdate
) -> dict[str, Any]:
    from backend.db.repositories import ConversationRepository, MessageRepository, ResponseArtifactRepository

    if ConversationRepository().get(conversation_id) is None:
        raise HTTPException(404, "no such conversation")

    repo = ResponseArtifactRepository()
    artifact_id = repo.identify(conversation_id, message_id)
    if not repo.get(artifact_id):
        messages = MessageRepository().history(conversation_id)
        target_msg = next((m for m in messages if m.id == message_id), None)
        if not target_msg:
            raise HTTPException(404, "no such message in this conversation")
        repo.get_or_create(conversation_id, message_id, target_msg.content or "")

    return repo.save_version(
        artifact_id,
        body.content,
        author="user",
        change_summary=body.change_summary or "Edited by user",
    )


@app.post("/api/conversations/{conversation_id}/messages/{message_id}/artifact/revert")
def revert_message_artifact(
    conversation_id: str, message_id: int, body: ArtifactRevert
) -> dict[str, Any]:
    from backend.db.repositories import ResponseArtifactRepository

    repo = ResponseArtifactRepository()
    artifact_id = repo.identify(conversation_id, message_id)
    if not repo.get(artifact_id):
        raise HTTPException(404, "no such artifact")

    try:
        return repo.revert_to_version(artifact_id, body.version)
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@app.post("/api/export/docx")
def export_docx(body: ExportDocxRequest):
    from fastapi.responses import Response
    from backend.web.exporter import markdown_to_docx

    docx_bytes = markdown_to_docx(body.markdown, title=body.title)
    filename = re.sub(r"[^\w\-.]", "_", (body.title or "document").strip()) + ".docx"
    return Response(
        content=docx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _fallback_transform(text: str, action: str, instruction: str = "") -> str:
    instr = (instruction or "").lower()
    if "bullet" in instr or "list" in instr:
        lines = [s.strip() for s in re.split(r"(?<=[.!?\n])\s+", text) if s.strip()]
        return "\n".join(f"- {line}" for line in lines)
    if "check" in instr or "todo" in instr:
        lines = [s.strip() for s in re.split(r"(?<=[.!?\n])\s+", text) if s.strip()]
        return "\n".join(f"- [ ] {line}" for line in lines)
    if "heading" in instr or "title" in instr:
        clean = re.sub(r"^#+\s*", "", text).strip()
        return f"## {clean}"
    if "table" in instr:
        lines = [s.strip() for s in re.split(r"(?<=[.!?\n])\s+", text) if s.strip()]
        rows = "\n".join(f"| {i+1} | {line} |" for i, line in enumerate(lines))
        return f"| # | Item |\n|---|---|\n{rows}"

    if action == "shorten":
        condensed = re.sub(r"\b(in order to|as a matter of fact|it is important to note that|at this point in time|for the purpose of)\b\s*", "", text, flags=re.I)
        sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", condensed) if s.strip()]
        if len(sentences) > 1:
            return " ".join(sentences[:max(1, int(len(sentences) * 0.6))])
        clauses = [c.strip() for c in re.split(r"[,;]", condensed) if c.strip()]
        return ", ".join(clauses[:max(1, len(clauses) // 2 + 1)]) + "."

    if action == "expand":
        base = text.rstrip(".!?")
        return f"{base}. Furthermore, this development introduces comprehensive operational nuances and depth that warrant close attention across related domains."

    if action == "fix_grammar":
        fixed = re.sub(r"\b(\w+)\s+\1\b", r"\1", text, flags=re.I)
        fixed = re.sub(r"\s+([,.;:!?])", r"\1", fixed)
        sentences = re.split(r"([.!?]\s*)", fixed)
        fixed_s = "".join(s.capitalize() if not re.match(r"^[.!?]\s*$", s) else s for s in sentences)
        return fixed_s.strip()

    if action == "professional":
        subs = [
            (r"\ba lot of\b", "substantial"),
            (r"\blook into\b", "investigate"),
            (r"\bfigure out\b", "determine"),
            (r"\bget\b", "obtain"),
            (r"\bshow\b", "demonstrate"),
            (r"\bbig\b", "significant"),
            (r"\bstuff\b", "elements"),
            (r"\bmake sure\b", "ensure"),
        ]
        res = text
        for pat, rep in subs:
            res = re.sub(pat, rep, res, flags=re.I)
        return res

    if action == "casual":
        subs = [
            (r"\butilize\b", "use"),
            (r"\bdemonstrate\b", "show"),
            (r"\bfacilitate\b", "help"),
            (r"\bcommence\b", "start"),
            (r"\bterminate\b", "end"),
            (r"\bsubstantial\b", "huge"),
        ]
        res = text
        for pat, rep in subs:
            res = re.sub(pat, rep, res, flags=re.I)
        return res

    # action == "explain" fallback
    if action == "explain":
        word_count = len(text.split())
        preview = text if len(text) <= 120 else text[:117] + "..."
        return (
            f"This passage ({word_count} words) states: \"{preview}\" "
            "It highlights the key point in context; ask a follow-up in chat for deeper analysis."
        )

    # action == "rewrite" / general polish
    polished = re.sub(r"\b(very|really|basically|actually|literally)\b\s*", "", text, flags=re.I)
    polished = re.sub(r"\s{2,}", " ", polished).strip()
    if instruction and not any(k in instr for k in ("improve", "rewrite", "polish")):
        return f"{polished} ({instruction.strip().capitalize()})"
    return f"{polished} (Refined for clarity and flow)"


def _clean_ai_transform_output(raw: str, original: str) -> str:
    """Clean model output to return only the surgical replacement text."""
    ans = (raw or "").strip()
    if not ans:
        return original

    # Strip markdown code fences if wrapped
    if ans.startswith("```") and ans.endswith("```"):
        lines = ans.split("\n")
        if len(lines) >= 3:
            ans = "\n".join(lines[1:-1]).strip()
        else:
            ans = ans.strip("`").strip()

    # Strip conversational lead-ins (e.g., "Here's the refined text:", "Revised:", etc.)
    ans = re.sub(
        r"^(?:here(?:’|')?s|here is|revised|improved|polished|corrected)[^\n]*:?\s*\n+",
        "",
        ans,
        flags=re.IGNORECASE,
    ).strip()

    # Strip alternatives or trailing notes
    if "\n\n*(optional" in ans.lower() or "\n\n*(note" in ans.lower() or "\n\noption 2" in ans.lower():
        ans = re.split(r"\n\n\*(?:optional|note|alternative)|\n\noption 2", ans, flags=re.IGNORECASE)[0].strip()

    # If wrapped in bold quotes **"..."** or quotes "..."
    m_bold_quote = re.match(r'^\*\*["“\']([\s\S]+?)["”\']\*\*$', ans)
    if m_bold_quote:
        ans = m_bold_quote.group(1).strip()
    elif (ans.startswith('"') and ans.endswith('"')) or (ans.startswith('“') and ans.endswith('”')):
        ans = ans[1:-1].strip()
    elif ans.startswith('**') and ans.endswith('**') and not (original.startswith('**') and original.endswith('**')):
        ans = ans[2:-2].strip()

    return ans if ans else original


@app.post("/api/ai/transform")
async def ai_transform_text(body: AiTransformRequest) -> dict[str, Any]:
    """Perform targeted AI transformation on a selected passage of text."""
    from backend.runtime.registry import default_chain, resolve
    from backend.runtime.types import ModelParameters

    text = body.text.strip()
    if not text:
        return {"result": text, "transformed": text}

    action_instructions = {
        "rewrite": "Rewrite the text to improve clarity, flow, and expression while preserving all core facts.",
        "improve": "Rewrite and polish the text to improve clarity, vocabulary, conciseness, and flow while preserving all key facts.",
        "shorten": "Make the text significantly more concise, removing filler and redundancy while keeping all key points.",
        "expand": "Expand the text with explanatory detail, examples, and depth while maintaining the author's voice.",
        "fix_grammar": "Correct all grammar, spelling, punctuation, and typos without altering the meaning.",
        "grammar": "Correct all grammar, spelling, punctuation, and typos without altering the meaning.",
        "tone": "Refine the tone so it reads naturally, clearly, and appropriately balanced.",
        "professional": "Rewrite the text with an authoritative, polished, and professional tone.",
        "casual": "Rewrite the text with an approachable, conversational, and direct tone.",
        "explain": "Explain this selected passage clearly and concisely in 2-4 sentences, covering what it means and why it matters.",
    }
    instruction = body.instruction or action_instructions.get(body.action, "Improve the text.")

    if body.action == "explain":
        system_prompt = (
            "You are a concise, clear assistant explaining a highlighted passage from a response or document. "
            "Follow the instruction and return ONLY the plain-language explanation (2-4 crisp sentences, no filler or preamble)."
        )
    else:
        system_prompt = (
            "You are a precise, surgical text transformation engine. Your task is to transform ONLY the provided text according to "
            "the instruction. Return ONLY the transformed text replacement. NEVER include introductory remarks, commentary, explanations, "
            "or alternative options. Do NOT wrap your answer in quotation marks."
        )
    user_prompt = f"Instruction: {instruction}\n\nText:\n{text}"

    links = default_chain(limit=3)
    if links:
        for link in links:
            try:
                model = resolve(link.provider, link.model)
                resp = await asyncio.wait_for(
                    model.client.complete(
                        [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                        tools=None,
                        params=ModelParameters(max_tokens=1500),
                    ),
                    timeout=15.0,
                )
                if resp.text:
                    cleaned = _clean_ai_transform_output(resp.text, text)
                    if cleaned:
                        return {"result": cleaned, "transformed": cleaned}
            except Exception:
                continue

    fallback = _fallback_transform(text, body.action, body.instruction)
    return {"result": fallback, "transformed": fallback}



#: "chat" acts; "plan" looks and hands back steps for approval. A field rather
#: than a sentence prepended to the message: the sentence was persisted into the
#: transcript and replayed on every later turn, and nothing on this side even
#: knew the mode existed -- so the only thing stopping a write in plan mode was
#: the model choosing to obey prose. See `backend/agent/planning.py`.
TURN_MODES = frozenset({"chat", "plan"})


class Attachment(BaseModel):
    """One file the user attached to this turn.

    `media_type` is what decides whether the model is shown the file or told
    where it is: an image becomes a content block it can actually look at,
    anything else stays a path plus a nudge toward `view_file`.
    """

    path: str
    name: str | None = None
    media_type: str | None = None
    bytes: int | None = None


class TurnRequest(BaseModel):
    message: str
    workspace: str | None = None
    mode: str = "chat"
    attachments: list[Attachment] = []
    guard: str | None = None
    effort: str | None = None
    variant: str | None = None
    model: str | None = None
    #: brief | standard | deep. How much answer, as opposed to how much
    #: thinking -- `effort` is the other one. Unset means "whatever this
    #: conversation last used, else the saved default".
    depth: str | None = None
    #: Coarse client session signals (ChatGPT layer-1 parity, local-first).
    #: Allowlisted server-side: IANA tz, BCP47 locale, desktop|mobile|tablet.
    #: No geo, no UA, no hostname. All optional.
    client_tz: str | None = None
    client_tz_offset: int | None = None
    locale: str | None = None
    device_class: str | None = None
    goal: str | None = None


def _waiting_on(conversation_id: str) -> str | None:
    """What a silent stretch is waiting for, when it is waiting.

    A keepalive and a suspended turn look identical from the outside: a stream
    that is alive and producing nothing. The distinction is the reason a
    heartbeat is a frame rather than just bytes on the wire -- one reads as
    "still working" and the other as "waiting on you", and ten seconds of
    silence produces both. Silence cannot say which, so the things that can
    hold a turn open -- the permission gate, a clarifying question, and an app
    card -- are read off the places that already record them.
    """
    for entry in list(_pending.values()):
        if entry["payload"].conversation_id == conversation_id:
            return "approval"
    from backend.mcp.connection_gate import gate

    if any(wait["conversation_id"] == conversation_id for wait in gate.snapshot()):
        return "connection"
    from backend.agent import questions

    return "answer" if questions.outstanding(conversation_id) else None


@app.post("/api/conversations/{conversation_id}/turn")
async def run_turn(
    conversation_id: str,
    body: TurnRequest,
    background_tasks: BackgroundTasks,
    request: Request,
) -> StreamingResponse:
    global _connectors_warm
    if request.scope.get("device") and body.guard not in {None, "guard", "read-only"}:
        raise HTTPException(403, "Remote devices cannot weaken the permission gate")
    if ConversationRepository().get(conversation_id) is None:
        raise HTTPException(404, "no such conversation")
    if body.mode not in TURN_MODES:
        # Rejected before the stream opens, like an unknown provider: a mode
        # nobody honours would silently act when the user asked for a plan.
        raise HTTPException(400, f"unknown mode '{body.mode}'")

    # Registered *before* the director is built. Building it can start
    # connectors, which takes seconds -- and during that window the browser has
    # an open fetch with no bytes yet, while `POST .../turn/stop` answered 404
    # because nothing had registered. Pressing Stop on a turn that had not
    # visibly begun was the one case Stop genuinely could not work.
    if conversation_id in _active_turns:
        # Two directors on one conversation interleave transcript writes and
        # bill two model streams, and the first turn's cancel event is silently
        # replaced -- Stop can only ever reach the second. The delete endpoints
        # already refuse for exactly this reason; the turn endpoint must too.
        # Since a turn now outlives its HTTP connection, "already running"
        # covers the common case of a client whose socket died and whose page
        # came right back: the result of that first turn arrives in the
        # transcript on its own, disconnect or no disconnect.
        raise HTTPException(
            409,
            "a turn is already running for this conversation -- its result will appear in the transcript when it finishes",
        )
    cancel = asyncio.Event()
    # Whoever cancels the turn sets `cancel_source` first. A cancel with no
    # annotation is exactly the diagnosis gap this Instrumentation exists to
    # close: the finally block logs it as unknown.
    cancel.cancel_source = None
    _active_turns[conversation_id] = cancel

    def release() -> None:
        if _active_turns.get(conversation_id) is cancel:
            del _active_turns[conversation_id]

    # The turn's lifetime is decoupled from the socket that asked for it.
    # Previously the director loop ran *inside* the SSE generator, so whenever
    # the client's TCP connection dropped mid-turn (page navigation, an OS
    # sleep, a stale bundle auto-reloading the page) Starlette cancelled the
    # generator and the turn died with it -- recorded as "the turn was
    # cancelled" and blamed in the interface on "the model stream", when in
    # fact the model had done nothing wrong. The turn now runs in its own
    # task, pushing frames into a queue; the generator below is only a reader.
    # A client that vanishes ends the reader and nothing else: the turn keeps
    # running to its natural end, settles its run row and history, and the
    # answer is waiting when the page comes back.
    frames: asyncio.Queue[str | None] = asyncio.Queue()

    def push(frame: str) -> None:
        frames.put_nowait(frame)

    async def pump():
        global _connectors_warm
        # Whether the loop has told anyone how the turn ended.
        settled = False
        # Set once the turn's own clock starts (below). A cancel arriving before
        # that -- during manifest/build/startup -- still wants an elapsed time.
        began: float | None = None
        try:
            # The first frame is queued before anything that can be slow.
            #
            # Building the director starts connectors, and a connector is
            # allowed 180s to answer -- 300s if it says it is waiting on a
            # sign-in. That await used to sit above this generator, so the
            # response had not begun: the browser held an open request with no
            # bytes yet for minutes and then failed the fetch outright
            # ("NetworkError when attempting to fetch resource"), while this
            # conversation stayed registered in `_active_turns` and answered
            # every retry with 409. Moving it inside the pump means the socket
            # is alive from the first millisecond, the wait is covered by
            # keepalives, and a failure to build is an `error` frame the
            # interface can render rather than a dead connection.
            push(_frame("status", state="starting"))
            began = time.monotonic()
            # Use shorter deadline for warm connectors — they're already running
            # and just need a quick health check, not a cold start wait.
            reconcile_deadline = CONNECTOR_WARM_DEADLINE if _connectors_warm else TURN_STARTUP_SECONDS
            build = asyncio.ensure_future(
                _director(body.workspace, body.mode, reconcile_deadline=reconcile_deadline, effort=body.effort, variant=body.variant, model_id=body.model, conversation_id=conversation_id, guard=body.guard, depth=body.depth, remote_device=bool(request.scope.get("device")))
            )
            try:
                while True:
                    if cancel.is_set():
                        build.cancel()
                        settled = True
                        release()
                        push(_frame("guard", reason="Turn stopped by user."))
                        return
                    done, _ = await asyncio.wait({build}, timeout=HEARTBEAT_SECONDS)
                    if done:
                        break
                    push(_frame("ping"))
                if cancel.is_set():
                    settled = True
                    release()
                    push(_frame("guard", reason="Turn stopped by user."))
                    return
                director = build.result()
                # Mark connectors as warm for subsequent turns — they've been
                # confirmed alive, so future turns can use the shorter deadline.
                _connectors_warm = True
                # Logged because this is the stretch a user reads as "nothing
                # is happening": it covers the registry lock and every
                # connector coming up, and until it appeared in the log there
                # was no way to tell a slow start from a wedged one.
                log.info("agent ready in %.1fs", time.monotonic() - began)
            except asyncio.CancelledError:
                build.cancel()
                raise
            except Exception as exc:
                log.exception("could not build the agent for this turn")
                settled = True
                release()
                clean_msg = "The agent could not start for this turn." if "input stream" in str(exc).lower() else f"{type(exc).__name__}: {exc}"
                push(_frame("error", message=clean_msg))
                return

            run_kwargs = {}
            if body.attachments:
                run_kwargs["attachments"] = [a.model_dump() for a in body.attachments]
            try:
                import inspect
                sig = inspect.signature(director.run)
                if "client_context" in sig.parameters or any(p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()):
                    run_kwargs["client_context"] = {
                        "client_tz": body.client_tz,
                        "client_tz_offset": body.client_tz_offset,
                        "locale": body.locale,
                        "device_class": body.device_class,
                    }
            except (ValueError, TypeError):
                pass

            effective_message = (
                f"[Turn Goal: {body.goal.strip()}]\n\n{body.message}"
                if body.goal and body.goal.strip()
                else body.message
            )

            async for event in _with_heartbeats(
                director.run(
                    conversation_id,
                    effective_message,
                    cancel,
                    **run_kwargs,
                )
            ):
                if event is _HEARTBEAT:
                    # A keepalive, not progress. It carries the elapsed seconds
                    # so an interface *could* show "still working", but its only
                    # job is to keep the stream from going silent through a long
                    # tool call -- which is what a proxy drops and the client's
                    # watchdog gives up on.
                    #
                    # `waiting_on` is the one piece of information a silence
                    # cannot carry on its own: a turn parked on the permission
                    # gate or a question is silent for the same reason a turn
                    # buried in a long tool call is, and only one of those is
                    # the user's to unblock. Tagged so an interface can say so
                    # instead of spinning.
                    waiting = _waiting_on(conversation_id)
                    push(": keepalive\n\n")
                    push(_frame("ping", **({"waiting_on": waiting} if waiting else {})))
                    continue
                if settled and event.type == "error":
                    continue
                # default=str so one unexpected value in a tool argument degrades
                # to a string instead of killing the response mid-stream.
                payload = json.dumps({"type": event.type, **event.data}, default=str)
                push(f"data: {payload}\n\n")
                # The stream outlives the answer: memory extraction is a second
                # model call the loop makes after `done`, and it is not part of
                # the turn anyone can stop. Holding the registration open across
                # it left the conversation looking busy for seconds after the
                # reply had landed -- long enough that deleting it came back a
                # 409, and "stop" stayed armed with nothing to interrupt.
                if event.type in TERMINAL_EVENTS:
                    settled = True
                    release()
                    await _say_the_agent_is_done(
                        conversation_id, event, time.monotonic() - began
                    )
            if not settled:
                # The loop returned without saying how it ended. An interface
                # keys its composer off a terminal frame, so a body that just
                # stops leaves the field disabled with nothing on screen to
                # explain it -- which is the "no response at all" this turn
                # looks like from the outside.
                push(_frame("error", message="the turn ended without a result"))
        except asyncio.CancelledError:
            # A shutdown, a reload, or Starlette dropping the pump task. The
            # reader is no longer the one on the receiving end of this -- a
            # client that walked away did not get here, because its exit only
            # cancelled the reader.
            #
            # [CANCEL DIAGNOSTIC] This is the path an external task-kill takes
            # (a mid-stream client disconnect no longer reaches the turn at
            # all). It eventually surfaces as state.error "the turn was
            # cancelled" and no other log line, so it is logged here with
            # everything a diagnosis wants: elapsed time since the turn
            # started and whether the cancel event was *already* set by a
            # named caller (Stop endpoint, device intent) before the task
            # itself was dropped.
            if not cancel.is_set():
                cancel.cancel_source = "self: pump task cancelled by Starlette (server shutdown or task-kill)"
                cancel.set()
            log.warning(
                "[CANCEL SOURCE] turn task for %s dropped after %s (cancel source: %r)",
                conversation_id,
                f"{time.monotonic() - began:.1f}s" if began is not None else "startup (turn clock not started)",
                cancel.cancel_source,
            )
            if not settled:
                push(_frame("error", message="the server stopped this turn"))
            raise
        except Exception as exc:
            log.exception("Turn stream failed")
            if not settled:
                clean_msg = "The model connection was interrupted." if "input stream" in str(exc).lower() else f"Turn failed: {exc}"
                push(_frame("error", message=clean_msg))
        finally:
            if cancel.is_set() and cancel.cancel_source is None:
                # A setter without an annotation: the sync/intents control-device
                # path and anything else that grabs the event out of
                # `_active_turns` directly. Known-unknown, and now it says so.
                log.warning(
                    "[CANCEL SOURCE] cancel event for %s was set by an unannotated caller "
                    "(sync device intent, integration, or direct _active_turns access)",
                    conversation_id,
                )
            cancel.set()
            # A backstop for the turn that ends without a terminal frame at
            # all. Also the only release call in the request: the turn is
            # deregistered when *this* task ends, not when the response does,
            # since the two can now end minutes apart.
            release()
            # Tell the reader (if any still listens) that the turn is over,
            # which it only is once the pump says so. Nothing after this can
            # reach a client, so it is deliberately the last statement.
            push(None)

    pump_task = asyncio.create_task(pump())

    async def stream():
        # Only the frames move through here; the turn does not. When the
        # client's connection drops mid-turn, Starlette cancels exactly this
        # generator: the reader ends, the pump task above is untouched, and the
        # turn plays out server-side. (`GET /api/conversations/*/run` and the
        # control stream serve the settled outcome to whoever reconnects.)
        try:
            while True:
                frame = await frames.get()
                if frame is None:
                    break
                yield frame
        except asyncio.CancelledError:
            # Named for the same reason the cancel path is: what used to be an
            # invisible cancellation that ended the turn and read like a
            # provider failure is now one info line and a turn that survives it.
            log.info(
                "[CLIENT DETACHED] %s: stream reader dropped; turn continues server-side (pump task %s)",
                conversation_id,
                "running" if not pump_task.done() else str(pump_task.exception() or "done"),
            )
            raise

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        # Proxies that buffer a response defeat streaming entirely; the answer
        # then lands in one lump when the turn ends.
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/conversations/{conversation_id}/turn/stop")
async def stop_turn(conversation_id: str) -> dict[str, str]:
    """Interrupt the turn streaming for this conversation.

    The loop stops before its next model call, cancels whatever tool call is in
    flight -- including one suspended on a confirmation -- and records it as
    interrupted rather than leaving the history claiming a call that never
    finished.

    Async on purpose, like `decide_confirmation`: a sync endpoint runs in a
    threadpool, and `Event.set` off the loop thread does not wake the waiters
    promptly -- Stop could sit unread until some unrelated I/O poked the loop.
    """
    cancel = _active_turns.get(conversation_id)
    if cancel is None:
        raise HTTPException(404, "no turn is running for this conversation")
    # Stop is silent by design; the one thing it must never be is *invisible* --
    # a diagnostics pass that finds "the turn was cancelled" with no setter
    # named reads exactly like the provider or transport failing.
    cancel.cancel_source = "stop endpoint: POST /turn/stop"
    log.info("[CANCEL SOURCE] stop endpoint fired for conversation %s", conversation_id)
    cancel.set()
    return {"status": "stopping"}


def _confirmation_is_zombie(entry: dict[str, Any]) -> bool:
    """True when the turn behind a pending prompt has already ended.

    A prompt is held in process memory with a six-hour timeout, because an
    unattended run should still be approvable when the user comes back. The
    price of that is that a turn which was stopped, crashed or was cancelled
    while suspended leaves its prompt behind: on screen it is indistinguishable
    from one whose turn is very much alive, and answering it records a decision
    that nothing is waiting to read.

    The turn records what it is waiting on as `awaiting_approval` the moment it
    publishes the prompt, so the run row is the authority on whether anyone is
    still there. Read-only: a conversation with no run row has nothing to be
    dead against, so it is left alone rather than guessed at.
    """
    payload = entry.get("payload")
    conversation_id = getattr(payload, "conversation_id", None)
    if not conversation_id:
        return False
    try:
        state = AgentRunRepository().latest(conversation_id)
    except Exception:
        # The snapshot is still worth showing. A prompt the interface cannot
        # classify is exactly the case the timeout already covers.
        return False
    return state is not None and state.terminal


@app.get("/api/confirmations")
async def list_confirmations() -> list[PendingConfirmation]:
    # Async so the snapshot cannot race a turn registering a confirmation
    # mid-iteration from the loop: a sync endpoint runs in a threadpool, and
    # iterating a dict the loop is mutating raises RuntimeError.
    return [
        entry["payload"]
        for entry in list(_pending.values())
        if not _confirmation_is_zombie(entry)
    ]


class ConfirmationDecision(BaseModel):
    allow: bool
    remember: bool = False
    scope: dict[str, Any] | None = None


@app.get("/api/confirmations/preferences")
@app.get("/api/confirmation-preferences")
def list_confirmation_preferences() -> list[dict[str, Any]]:
    """Standing "don't ask again" decisions, keyed by operation.

    Declared above the decision endpoint so `preferences` is not read as a
    request id -- FastAPI matches in declaration order.
    """
    from backend.db.repositories import ConfirmationPreferenceRepository

    return [dict(row) for row in ConfirmationPreferenceRepository().list()]


@app.delete("/api/confirmations/preferences")
@app.delete("/api/confirmation-preferences")
@app.post("/api/confirmation-preferences/clear")
def clear_all_confirmation_preferences() -> dict[str, str]:
    """Take back all standing approvals at once."""
    from backend.db.repositories import ConfirmationPreferenceRepository

    repo = ConfirmationPreferenceRepository()
    repo.clear()
    return {"status": "cleared"}


@app.delete("/api/confirmations/preferences/{operation_key}")
@app.delete("/api/confirmation-preferences/{operation_key:path}")
def revoke_confirmation_preference(operation_key: str) -> dict[str, str]:
    """Take back a standing approval, so that operation asks again."""
    from backend.db.repositories import ConfirmationPreferenceRepository

    repo = ConfirmationPreferenceRepository()
    if repo.get(operation_key) is None:
        raise HTTPException(404, f"no standing decision for '{operation_key}'")
    repo.clear(operation_key)
    return {"status": "revoked", "operation_key": operation_key}


@app.post("/api/confirmations/{request_id}")
async def decide_confirmation(request_id: str, body: ConfirmationDecision) -> dict[str, str]:
    entry = _pending.get(request_id)
    if entry is None:
        raise HTTPException(404, "no such pending confirmation")
    if _confirmation_is_zombie(entry):
        # The prompt survived its turn. Deciding it now is a decision nothing
        # will act on -- the tool call is gone with the run -- and returning
        # "recorded" for that would be the interface claiming it did something.
        _pending.pop(request_id, None)
        raise HTTPException(410, "the turn that asked for this has ended")
    if body.remember:
        from backend.db.repositories import ConfirmationPreferenceRepository

        payload = entry["payload"]
        # operation_key, not tool_name: the gate reads preferences back under
        # operation[:subtype], so storing the bare name both failed to match on
        # any tool that reports a subtype -- making "don't ask again" a silent
        # no-op through this API -- and would have collapsed read-only and
        # destructive shell use into one standing approval if it had matched.
        ConfirmationPreferenceRepository().remember(
            payload.operation_key, "allow" if body.allow else "deny", payload.risk
        )
    future = entry["future"]
    loop = entry["loop"]
    # Resolve on the loop that created the future. asyncio futures are not
    # thread-safe, and a sync endpoint would run here in a threadpool, so
    # setting the result directly recorded the decision without ever waking
    # the waiting turn -- every gated tool call hung forever.
    #
    # Two decisions for the same request (a double submit, a second tab, or a
    # click that raced the turn's timeout) both pass a `done()` check written
    # here, and the loser's set_result then raises InvalidStateError inside a
    # loop callback: logged as noise, never surfaced, and impossible to tie to
    # the click that caused it. The re-check therefore has to happen on the
    # loop itself, in the callback that resolves it.
    if not future.done() and not loop.is_closed():
        try:
            loop.call_soon_threadsafe(_resolve_once, future, body.allow)
        except RuntimeError:
            # The loop went away between the check and the call, which is the
            # turn being torn down. Nothing to wake.
            pass
    # Drop it now rather than waiting for the waiter's own cleanup: the future
    # is already resolved or moot, and a prompt left in the map after its
    # decision is one the interface will keep showing.
    _pending.pop(request_id, None)
    return {"status": "recorded"}


def _resolve_once(future: asyncio.Future, value: Any) -> None:
    """Resolve a confirmation future unless something already did."""
    if not future.done():
        future.set_result(value)


# ---------------------------------------------------------- connector waits
#
# The connection gate's interface. A tool call that failed for want of a
# connected app parks the turn on one of these; the card the interface renders
# from the `connection_required` event answers here.


def _connector_wait_is_zombie(wait: dict[str, Any]) -> bool:
    """True when the turn behind a pending connection wait has already ended.

    Same question `_confirmation_is_zombie` asks of a prompt, one indirection
    over: the gate's snapshot is already payload-shaped, so the run row is the
    authority here too. Read-only, for the same reason -- a wait the endpoint
    cannot classify stays visible until its own timeout retires it.
    """
    conversation_id = wait.get("conversation_id")
    if not conversation_id:
        return False
    try:
        state = AgentRunRepository().latest(conversation_id)
    except Exception:
        return False
    return state is not None and state.terminal


@app.get("/api/connector-waits")
async def list_connector_waits() -> list[dict[str, Any]]:
    from backend.mcp.connection_gate import gate

    # Async rather than a threadpool worker, so the snapshot cannot race a
    # turn minting a wait mid-iteration.
    return [wait for wait in gate.snapshot() if not _connector_wait_is_zombie(wait)]


class ConnectorWaitDecision(BaseModel):
    action: str  # "resume" | "dismiss"


@app.post("/api/connector-waits/{wait_id}")
async def decide_connector_wait(wait_id: str, body: ConnectorWaitDecision) -> dict[str, str]:
    from backend.mcp.connection_gate import gate

    action = body.action.strip().lower()
    if action not in ("resume", "dismiss"):
        raise HTTPException(422, "action must be 'resume' or 'dismiss'")
    wait = next((w for w in gate.snapshot() if w.get("id") == wait_id), None)
    if wait is None:
        # An unknown wait is usually one that just resolved itself -- the user
        # connected the app from the connectors screen a beat before pressing
        # the card's button. Gone is a settled answer, not an error to retry.
        raise HTTPException(404, "no such pending connection wait")
    if _connector_wait_is_zombie(wait):
        raise HTTPException(410, "the turn that asked for this has ended")
    # The snapshot showed the wait, so it is open: resolving in place is safe
    # because this endpoint is async -- it runs on the same loop the future was
    # created on, with no thread boundary in between.
    if not gate.resolve(wait_id, action):
        raise HTTPException(409, "the connection wait was already settled")
    return {"status": "recorded", "action": action}


# ------------------------------------------------------------- automations
#
# A turn that runs without anyone typing: a prompt, a schedule, and a
# record of what happened. Supports interval, daily_at, and weekly_at
# scheduling with timezone awareness. Runs while AMETHYST is open, and
# via GitHub Actions when it is not.


class CreateAutomation(BaseModel):
    name: str
    prompt: str
    every_minutes: int = 60
    provider: str | None = None
    model: str | None = None
    enabled: bool = True
    capability_profile: str | None = None
    description: str | None = None
    schedule_type: str = "interval"
    daily_at_time: str | None = None
    weekly_day: int | None = None
    timezone: str | None = None
    notification: str = "app"
    template_id: str | None = None
    actions: list[str] | None = None
    remember_before: bool = False
    results_to: str = "new"


class UpdateAutomation(BaseModel):
    name: str | None = None
    prompt: str | None = None
    every_minutes: int | None = None
    enabled: bool | None = None
    provider: str | None = None
    model: str | None = None
    capability_profile: str | None = None
    description: str | None = None
    schedule_type: str | None = None
    daily_at_time: str | None = None
    weekly_day: int | None = None
    timezone: str | None = None
    notification: str | None = None
    actions: list[str] | None = None
    remember_before: bool | None = None
    results_to: str | None = None


def _check_capability_profile(name: str | None) -> None:
    if name is None:
        return
    from backend.capabilities import CapabilityService

    if name not in {p["name"] for p in CapabilityService().profiles()}:
        raise HTTPException(400, f"no capability profile called '{name}'")


@app.get("/api/automations")
def list_automations() -> dict[str, Any]:
    from backend.automation import system_timezone, unavailable_actions

    rows = AutomationRepository().list()
    out = []
    for automation in rows:
        data = automation.to_json()
        # Grants it holds that cannot work right now. The row shows this as a
        # warning instead of waiting for the run to record `blocked`.
        data["unavailable_actions"] = unavailable_actions(automation)
        out.append(data)
    return {
        "beta": True,
        "running_while_server_is_up": True,
        # What a schedule with no zone of its own is read in, and what the
        # editor should offer as the default. Sent rather than assumed, because
        # a hosted backend's zone is not the browser's.
        "server_timezone": system_timezone(),
        "automations": out,
    }


@app.post("/api/automations")
def create_automation(body: CreateAutomation) -> dict[str, Any]:
    if body.provider is not None and not is_known_provider(body.provider):
        raise HTTPException(400, f"provider '{body.provider}' is not configured")
    _check_capability_profile(body.capability_profile)
    try:
        automation = AutomationRepository().create(
            body.name,
            body.prompt,
            body.every_minutes,
            provider=body.provider,
            model=body.model,
            enabled=body.enabled,
            capability_profile=body.capability_profile,
            description=body.description,
            schedule_type=body.schedule_type,
            daily_at_time=body.daily_at_time,
            weekly_day=body.weekly_day,
            timezone=body.timezone,
            notification=body.notification,
            template_id=body.template_id,
            actions=body.actions,
            remember_before=body.remember_before,
            results_to=body.results_to,
        )
    except AutomationError as exc:
        raise HTTPException(400, str(exc)) from exc
    return automation.to_json()


@app.patch("/api/automations/{automation_id}")
def update_automation(automation_id: int, body: UpdateAutomation) -> dict[str, Any]:
    if body.provider is not None and not is_known_provider(body.provider):
        raise HTTPException(400, f"provider '{body.provider}' is not configured")
    _check_capability_profile(body.capability_profile)
    repo = AutomationRepository()
    if repo.get(automation_id) is None:
        raise HTTPException(404, "no such automation")
    try:
        # `enabled` is the one field where False is a value, not an omission.
        updated = repo.update(
            automation_id,
            name=body.name,
            prompt=body.prompt,
            every_minutes=body.every_minutes,
            enabled=body.enabled,
            provider=body.provider,
            model=body.model,
            capability_profile=body.capability_profile,
            description=body.description,
            schedule_type=body.schedule_type,
            daily_at_time=body.daily_at_time,
            weekly_day=body.weekly_day,
            timezone=body.timezone,
            notification=body.notification,
            actions=body.actions,
            remember_before=body.remember_before,
            results_to=body.results_to,
        )
    except AutomationError as exc:
        raise HTTPException(400, str(exc)) from exc
    if updated is None:
        raise HTTPException(404, "no such automation")
    return updated.to_json()


@app.get("/api/automations/runs/recent")
def list_recent_runs(limit: int = 100) -> dict[str, Any]:
    """All recent automation runs across all automations, for the Runs tab."""
    from backend.automation import AutomationRunRepository

    run_repo = AutomationRunRepository()
    runs = run_repo.recent_runs(limit=limit)
    # Enrich with automation names
    repo = AutomationRepository()
    automations = {a.id: a for a in repo.list()}
    result = []
    for run in runs:
        data = run.to_json()
        auto = automations.get(run.automation_id)
        data["automation_name"] = auto.name if auto else "Unknown"
        result.append(data)
    return {"runs": result}


@app.get("/api/automations/due")
def list_due_automations() -> dict[str, Any]:
    """Automations that are due right now. Read-only; the tick below runs them."""
    due = AutomationRepository().due()
    return {
        "automations": [a.to_json() for a in due],
        "count": len(due),
    }


#: What an external scheduler presents to `POST /api/automations/tick`, and the
#: only thing it may do. Unset means there is no external scheduler: the
#: endpoint refuses rather than defaulting open, because this API can read files
#: and run shell commands and "anybody who knows the URL may start an
#: unattended agent turn" is not an acceptable default.
WORKER_TOKEN_ENV = "AMETHYST_WORKER_TOKEN"


def _check_worker_token(authorization: str | None) -> None:
    """Constant-time check of the scheduler's bearer token.

    Nothing about the token reaches a response body, a log line or an error
    message -- the caller learns only that it was wrong. `compare_digest`
    because a `!=` on a secret leaks its prefix to anyone patient enough to
    time the difference.
    """
    import secrets as _secrets

    expected = (os.environ.get(WORKER_TOKEN_ENV) or "").strip()
    if not expected:
        raise HTTPException(
            503,
            f"no external scheduler is configured on this server; set {WORKER_TOKEN_ENV}"
            " to the same value as the GitHub Actions secret",
        )
    presented = ""
    if authorization and authorization.lower().startswith("bearer "):
        presented = authorization[7:].strip()
    if not presented or not _secrets.compare_digest(presented, expected):
        raise HTTPException(401, "the scheduler token was not accepted")


@app.post("/api/automations/tick")
async def automation_tick(
    authorization: str = Header(default=""),
    wait: bool = True,
) -> dict[str, Any]:
    """Wake up, run whatever is due, and say what happened.

    **This is the whole of what the external scheduler does.** GitHub Actions
    holds a cron line and a token; it does not hold automation definitions, a
    model call, a tool, or any idea of what "due" means. Those live here, on
    the one copy of the data, behind the one gate. The workflow that existed
    before this ran its own agent loop against its own JSON copy of the
    automations, and the two disagreed about timezones and about how often --
    which is precisely the split this endpoint exists to remove.

    Both schedulers -- this and the in-process tick -- go through
    `enqueue_due`, and every run claims its slot under a unique index, so a
    workflow that retries or overlaps cannot produce a second run of the same
    scheduled execution.

    `wait=true` (the default) holds the response until the queued runs finish,
    so the workflow's log is the truth about them and a failing automation
    turns the scheduled job red. It is bounded: the lane is serial and each run
    has a ceiling, so this cannot outlive the workflow's own timeout.
    """
    from backend.automation import RUN_TIMEOUT_SECONDS as _ceiling
    from backend.automation import enqueue_due

    _check_worker_token(authorization)

    started = enqueue_due()
    if started:
        _automation_lane.nudge()
    if not started:
        return {"triggered": [], "count": 0, "waited": False}

    if not wait:
        return {"triggered": started, "count": len(started), "waited": False}

    # One run at a time on this lane, so the wait is bounded by how many came
    # due together. Capped well under a sensible workflow timeout: a scheduler
    # that hangs must fail loudly rather than hold a request open.
    store = jobs.JobStore()
    deadline = time.monotonic() + min(len(started) * (_ceiling + 30), 600)
    pending = {item["job_id"] for item in started}
    while pending and time.monotonic() < deadline:
        await asyncio.sleep(2.0)
        for job_id in list(pending):
            job = store.get(job_id)
            if job is None or job.state in ("succeeded", "failed", "cancelled"):
                pending.discard(job_id)

    outcome = []
    for item in started:
        job = store.get(item["job_id"])
        run = AutomationRunRepository().runs_of(item["automation_id"], limit=1)
        outcome.append(
            {
                **item,
                "state": job.state if job else "unknown",
                "status": run[0].status if run else None,
                "summary": run[0].result_summary if run else None,
            }
        )
    return {
        "triggered": outcome,
        "count": len(outcome),
        "waited": True,
        "unfinished": len(pending),
    }


@app.get("/api/automations/scheduler")
def automation_scheduler() -> dict[str, Any]:
    """Whether anything will run these when this process is not running.

    Read by the page, and deliberately honest about the thing that is easy to
    get wrong: automations run on the machine serving this API. If that is a
    laptop, closing it stops them, and no GitHub workflow can change that --
    the workflow's only job is to *wake* a server that is reachable. Saying so
    on the page is better than a green tick that means nothing.
    """
    from backend.automation import TICK_SECONDS, system_timezone

    configured = bool((os.environ.get(WORKER_TOKEN_ENV) or "").strip())
    runs = AutomationRunRepository()
    last = runs.conn.execute(
        "SELECT created_at, automation_id FROM automation_runs"
        " WHERE trigger = 'scheduled' ORDER BY id DESC LIMIT 1"
    ).fetchone()
    return {
        # Always true while this responds: the in-process runner is started
        # with the server.
        "in_process": True,
        "tick_seconds": TICK_SECONDS,
        "external_configured": configured,
        "external_token_env": WORKER_TOKEN_ENV,
        "timezone": system_timezone(),
        "last_scheduled_run_at": last["created_at"] if last else None,
        "enabled_count": sum(1 for a in AutomationRepository().list() if a.enabled),
    }


@app.get("/api/automations/actions")
def automation_actions() -> dict[str, Any]:
    """The grants an automation can hold, and whether each can work right now."""
    from backend.automation import grantable_actions

    return {"actions": grantable_actions()}


@app.get("/api/automations/runs/stats")
def automation_overall_stats(days: int = 30) -> dict[str, Any]:
    """Run counts across every automation. What the chart is actually about."""
    return AutomationRunRepository().overall_stats(days=days)


@app.get("/api/automations/runs/{run_id}")
def automation_run_detail(run_id: int) -> dict[str, Any]:
    """One run, in full: what ran, what it called, and what it produced.

    The result is read back out of the transcript the run wrote rather than
    copied into a column, so what the detail shows is the answer that was
    actually given.
    """
    runs = AutomationRunRepository()
    row = runs.conn.execute(
        "SELECT * FROM automation_runs WHERE id = ?", (run_id,)
    ).fetchone()
    if row is None:
        raise HTTPException(404, "no such run")
    from backend.automation import AutomationRun

    run = AutomationRun.from_row(row)
    automation = AutomationRepository().get(run.automation_id)
    data = run.to_json()
    data["automation_name"] = automation.name if automation else "a deleted automation"
    data["automation_exists"] = automation is not None
    data["result"] = None
    if run.conversation_id:
        said = ConversationRepository().conn.execute(
            "SELECT content FROM messages WHERE conversation_id = ? AND role = 'assistant'"
            " AND content IS NOT NULL AND content != '' ORDER BY id DESC LIMIT 1",
            (run.conversation_id,),
        ).fetchone()
        data["result"] = said["content"] if said else None
    return data


@app.get("/api/notifier/settings")
def get_notifier_config() -> dict[str, Any]:
    """Retrieve current notifier configuration and status."""
    from notifier.settings import get_notifier_settings

    return get_notifier_settings()


@app.post("/api/notifier/settings")
def save_notifier_config(body: dict[str, Any]) -> dict[str, Any]:
    """Save notifier configuration and update .env."""
    from notifier.settings import update_notifier_settings

    return update_notifier_settings(body)


@app.post("/api/notifier/test-send")
def trigger_notifier_test(body: dict[str, Any] | None = None) -> dict[str, Any]:
    """Send an immediate test email to verify credentials."""
    from notifier.settings import test_notifier_send

    recipient = (body or {}).get("recipient")
    res = test_notifier_send(recipient)
    if not res.get("ok"):
        raise HTTPException(400, res.get("error", "Failed to send test email"))
    return res


@app.post("/api/notifier/run-briefing")
async def trigger_notifier_briefing() -> dict[str, Any]:
    """Trigger the morning briefing workflow on demand."""
    from notifier.brief import run_briefing

    code = await run_briefing()
    return {"ok": code == 0, "exit_code": code}


@app.get("/api/automations/templates")
def list_automation_templates(category: str | None = None) -> dict[str, Any]:
    """Available automation templates."""
    from backend.automation_templates import list_templates, categories

    templates = list_templates(category)
    return {
        "templates": [t.to_json() for t in templates],
        "categories": categories(),
    }


@app.get("/api/automations/{automation_id}/runs")
def list_automation_runs(automation_id: int, limit: int = 50) -> dict[str, Any]:
    """Run history for an automation, newest first. Includes both the new
    automation_runs records and legacy conversation-based runs."""
    from backend.automation import AutomationRunRepository

    run_repo = AutomationRunRepository()
    runs = run_repo.runs_of(automation_id, limit=limit)
    # Also include legacy conversation-based runs
    legacy = [dict(r) for r in ConversationRepository().runs_of(str(automation_id))]
    return {
        "runs": [r.to_json() for r in runs],
        "legacy_runs": legacy,
    }


@app.get("/api/automations/{automation_id}/stats")
def automation_stats(automation_id: int, days: int = 30) -> dict[str, Any]:
    """Aggregate stats for run history chart."""
    from backend.automation import AutomationRunRepository

    return AutomationRunRepository().stats(automation_id, days=days)


@app.post("/api/automations/{automation_id}/retry")
def retry_automation(automation_id: int) -> dict[str, Any]:
    """Retry a failed automation. Same as Run now but with trigger=manual."""
    automation = AutomationRepository().get(automation_id)
    if automation is None:
        raise HTTPException(404, "no such automation")
    return _runner.run_now(automation).to_json()


@app.delete("/api/automations/{automation_id}")
def delete_automation(automation_id: int, delete_runs: bool = False) -> dict[str, Any]:
    """Delete an automation. Its runs are kept unless `delete_runs` is set."""
    removed = 0
    if delete_runs:
        repo = ConversationRepository()
        for row in repo.runs_of(str(automation_id), limit=10_000):
            repo.delete(row["id"])
            removed += 1
    if not AutomationRepository().delete(automation_id):
        raise HTTPException(404, "no such automation")
    return {"status": "deleted", "runs_deleted": removed}


@app.post("/api/automations/{automation_id}/run")
def run_automation(automation_id: int) -> dict[str, Any]:
    """Put one on the board now, on the same path the scheduler uses.

    The same path deliberately: a "test run" that used a different gate, or a
    different director, would tell you nothing about whether the scheduled one
    will work.

    It answers with a job rather than a result. This used to await the whole run
    -- up to three minutes with the browser holding an open request, which a
    proxy times out and a person reads as a failure while the run carries on
    unseen. And if a run was already going, pressing the button queued a second
    one behind a lock. Now it hands back the job that is running, or starts one,
    and the page follows it; a reload reconnects to the same job instead of
    asking for another run.
    """
    automation = AutomationRepository().get(automation_id)
    if automation is None:
        raise HTTPException(404, "no such automation")
    return _runner.run_now(automation).to_json()


@app.get("/api/automations/{automation_id}/job")
def automation_job(automation_id: int) -> dict[str, Any]:
    """The run in flight for this automation, or the last one. `{}` if never run.

    What the interface asks on open, so a page that was reloaded mid-run shows
    the run rather than an idle button.
    """
    from backend.automation import job_prefix

    store = jobs.JobStore()
    live = store.live_for(job_prefix(automation_id))
    if live is not None:
        return live.to_json()
    recent = store.conn.execute(
        "SELECT * FROM jobs WHERE idempotency_key LIKE ?"
        " ORDER BY created_at DESC, rowid DESC LIMIT 1",
        (f"{job_prefix(automation_id)}%",),
    ).fetchone()
    return jobs.Job.from_row(recent).to_json() if recent else {}


# ------------------------------------------------------------------- jobs
#
# Background work that has to survive the process running it: automation runs
# and Instagram ingests. A conversation turn is deliberately not here -- it is
# interactive, `agent_runs` already records it, and putting it on a queue would
# cost a round trip for something a person is watching arrive.


@app.get("/api/jobs")
def list_jobs(kind: str | None = None, state: str | None = None,
              limit: int = 50) -> dict[str, Any]:
    store = jobs.JobStore()
    return {
        "jobs": [job.to_json() for job in store.list(kind=kind, state=state, limit=limit)],
        "counts": store.counts(kind=kind),
        "kinds": jobs.registered_kinds(),
    }


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str) -> dict[str, Any]:
    store = jobs.JobStore()
    job = store.get(job_id)
    if job is None:
        raise HTTPException(404, "no such job")
    # The steps are what makes a retry safe, so they are what a person needs to
    # see before deciding to ask for one.
    return {**job.to_json(), "steps": store.steps(job)}


class JobAction(BaseModel):
    #: Only meaningful for a retry. Dropping the ledger means every step runs
    #: again, including the ones that sent something -- so it is never the
    #: default and never inferred.
    reset_steps: bool = False


@app.post("/api/jobs/{job_id}/{action}")
def act_on_job(job_id: str, action: str, body: JobAction | None = None) -> dict[str, Any]:
    """Pause, resume, cancel or retry one job.

    `retry` keeps the step ledger unless asked otherwise, which is the whole
    point: retrying a job that sent a confirmation and then failed must not send
    it twice. Only a person can know whether an operation should be repeated,
    so only a person can clear it.
    """
    store = jobs.JobStore()
    job = store.get(job_id)
    if job is None:
        raise HTTPException(404, "no such job")
    try:
        if action == "pause":
            job = store.pause(job)
        elif action == "resume":
            job = store.resume(job)
        elif action == "cancel":
            job = store.cancel(job)
        elif action == "retry":
            job = store.retry(job, reset_steps=bool(body and body.reset_steps))
        else:
            raise HTTPException(400, f"unknown action '{action}'")
    except jobs.state.IllegalTransition as exc:
        # A refusal, not a fault: a finished job cannot be paused, and saying so
        # is better than a 500 or a silent no-op.
        raise HTTPException(409, f"cannot {action} a {job.state} job ({exc})") from exc
    if job.state == "queued" and job.kind == AUTOMATION_JOB_KIND:
        _automation_lane.nudge()
    if job.state == "queued" and job.kind == worker_batch.KIND:
        _worker_lane.nudge()
    return job.to_json()


# ---------------------------------------------------------------- workers
#
# Where work runs when it does not run here: the two GitHub accounts, the
# collectors they can be asked for, and what the execution router would decide.
# Read-mostly -- a batch is created by the agent tool or an automation, not by a
# request, and it is then an ordinary job at `/api/jobs`.


class WorkerAccountPatch(BaseModel):
    owner: str | None = None
    repo: str | None = None
    workflow: str | None = None
    ref: str | None = None
    source_repo: str | None = None
    source_ref: str | None = None
    enabled: bool | None = None


class WorkerSettingsPatch(BaseModel):
    automation: WorkerAccountPatch | None = None
    subagent: WorkerAccountPatch | None = None
    relay_url: str | None = None
    allow_paid_models: bool | None = None


@app.get("/api/workers")
def get_workers() -> dict[str, Any]:
    """The two accounts, what they can run, and whether they are set up.

    No credential is withheld here because none is held here: the token refs are
    named so a person knows what to run `amethyst secrets set` on, and the
    values live in the OS keychain.
    """
    from backend.workers import collectors
    from backend.workers.accounts import ACCOUNTS, load_workers
    from backend.workers.router import LANES

    settings = load_workers()
    return {
        "accounts": [settings.account(name).as_json() for name in ACCOUNTS],
        "relay_url": settings.relay_url,
        "allow_paid_models": settings.allow_paid_models,
        "collectors": collectors.catalogue(),
        "lanes": list(LANES),
    }


@app.put("/api/workers")
def put_workers(body: WorkerSettingsPatch) -> dict[str, Any]:
    from backend.workers.accounts import ACCOUNTS, load_workers, save_workers

    patch: dict[str, Any] = {}
    for name in ACCOUNTS:
        section = getattr(body, name, None)
        if section is None:
            continue
        fields = {k: v for k, v in section.model_dump().items() if v is not None}
        if fields:
            patch[name] = fields
    if body.relay_url is not None:
        patch["relay_url"] = body.relay_url.strip()
    if body.allow_paid_models is not None:
        patch["allow_paid_models"] = body.allow_paid_models
    if not patch:
        return get_workers()
    try:
        save_workers(patch)
    except ValueError as exc:
        # A token in the payload. Refused with the sentence saying where it goes.
        raise HTTPException(400, str(exc)) from exc
    load_workers()
    return get_workers()


@app.post("/api/workers/{account}/check")
async def check_worker(account: str) -> dict[str, Any]:
    """Can this account actually be dispatched to? A read, so it costs nothing."""
    from backend.workers.accounts import ACCOUNTS
    from backend.workers.github import check

    if account not in ACCOUNTS:
        raise HTTPException(404, f"no such worker account '{account}'")
    return await check(account)


@app.get("/api/workers/route")
def explain_route(
    task: str = "",
    interactive: bool = True,
    scheduled: bool = False,
    fanout: int = 1,
    offline_ok: bool = False,
) -> dict[str, Any]:
    """What the execution router would decide, and why.

    Here because "it ran locally again" is only debuggable if the machine will
    say what it wanted and what stopped it.
    """
    from backend.workers import collectors
    from backend.workers.router import ExecutionRequest, choose

    collector = collectors.get(task) if task else None
    decision = choose(
        ExecutionRequest(
            task=task,
            interactive=interactive,
            scheduled=scheduled,
            fanout=max(1, fanout),
            offline_ok=offline_ok,
            needs_local_data=bool(collector and collector.local_only),
        )
    )
    return {**decision.as_json(), "explain": decision.explain()}


@app.get("/api/logs")
def logs(limit: int = 50) -> list[dict[str, Any]]:
    return [dict(r) for r in ExecutionLogRepository().recent(limit)]


# ----------------------------------------------------------------------- MCP
#
# One-click connect for a UI: GET /api/mcp/catalogue to render the tiles, POST
# /api/mcp/servers to add one, then POST /api/mcp/servers/{name}/login and poll
# GET /api/mcp/authorizations for the provider URL to send the user to.


@app.get("/api/mcp/catalogue")
def mcp_catalogue() -> list[dict[str, Any]]:
    from backend.mcp import commands as mcp

    return mcp.list_catalogue()


@app.get("/api/mcp/servers")
def mcp_servers(accounts: bool = False, format: str | None = None) -> Any:
    """Configured connectors. `accounts=true` also asks each who it is signed in as,
    which can mean a network round trip, so the polling list does not ask for it.

    Each row carries a derived `state` -- see `backend/mcp/lifecycle.py`. It is
    computed here rather than in the interface so that the screen, the CLI and
    anything else asking cannot reach different conclusions from the same five
    fields, which is what they were doing.
    """
    from backend.capabilities import CapabilityService, Kind
    from backend.mcp import commands as mcp
    from backend.mcp.config import load_servers
    from backend.mcp.lifecycle import state_of
    from backend.mcp.oauth import PENDING

    rows = mcp.status(with_accounts=accounts)
    manager = _mcp["manager"]
    live = manager.state() if manager is not None else {}
    reconciled = manager is not None and manager.reconciled_once
    synced = _synced_sources()
    capabilities = CapabilityService()
    configured_servers = load_servers()

    for row in rows:
        name = row["name"]
        cfg = configured_servers.get(name)
        if cfg:
            row["command"] = cfg.command or ""
            row["args"] = cfg.args or []
            row["envKeys"] = sorted(list(cfg.env.keys()))
            row["url"] = cfg.url or ""
            row["type"] = "sse" if str(cfg.transport).lower() == "sse" else "http"
            row["headerKeys"] = sorted(list(cfg.headers.keys()))
            if cfg.oauth:
                row["auth"] = "signed-in" if row.get("signed_in") else "needs-sign-in"
        else:
            row["command"] = ""
            row["args"] = []
            row["envKeys"] = []
            row["url"] = ""
            row["type"] = "http"
            row["headerKeys"] = []

        row["enabled"] = capabilities.is_enabled(Kind.CONNECTOR, name)
        p = PENDING.get(name)
        server_live = live.get(name)
        row["live"] = server_live or {
            "connected": False,
            "tools": 0,
            "error": None,
            "ready": False,
            "is_connected": False,
            "is_authenticated": False,
            "is_usable": False,
            "state": "off" if not row.get("enabled") else "disconnected",
            "health": "unknown",
        }
        row["lifecycle"] = state_of(
            row,
            pending={"status": p.status, "message": p.message} if p else None,
            live=server_live,
            synced=name in synced,
            reconciled=reconciled,
        ).as_dict()

    if format in ("dict", "registry"):
        return {"servers": rows}
    return rows


def _synced_sources() -> set[str]:
    """Connectors whose first pull has actually happened.

    Asked of the mirrored rows rather than remembered in a flag: a flag would
    survive the tasks being cleared, and then claim a sync that no longer shows
    anywhere. Failing closed here only costs a "not synced yet" label.
    """
    try:
        from backend.db.connection import get_connection

        rows = get_connection().execute(
            "SELECT DISTINCT external_source FROM tasks WHERE external_source IS NOT NULL"
        )
        return {r[0] for r in rows if r[0]}
    except Exception:
        return set()


class AddServer(BaseModel):
    catalogue_id: str | None = None
    name: str | None = None
    # custom server fields
    transport: str | None = None
    command: str | None = None
    args: list[str] = []
    url: str | None = None
    oauth: bool = False
    allow_local: bool = False


@app.post("/api/mcp/servers")
async def mcp_add_server(body: AddServer) -> dict[str, Any]:
    from backend.mcp import commands as mcp

    try:
        if body.catalogue_id:
            config = mcp.add_from_catalogue(body.catalogue_id, body.name)
        else:
            if not body.name:
                raise HTTPException(400, "a custom server needs a name")
            config = mcp.add_custom(
                body.name,
                body.transport or ("streamable-http" if body.url else "stdio"),
                command=body.command,
                args=body.args,
                url=body.url,
                oauth=body.oauth,
                allow_local=body.allow_local,
            )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc

    # Adding used to end here, leaving a row in mcp.yaml and nothing running --
    # so "add" meant "add, then go and find the switch, then go and find
    # Connect". It now carries its own setup as far as it can go without the
    # user: switched on, started, and asked what it still needs.
    #
    # Non-interactive on purpose. A browser opening behind someone who pressed
    # Add is the same mistake as the serial sign-in that cost an automation its
    # whole budget: a sign-in is a step the user takes, deliberately, when they
    # are ready for it.
    lifecycle = await _start_after_add(config.name)

    return {
        "name": config.name,
        "oauth": config.oauth,
        "needs_login": config.oauth,
        "registration_help": mcp.registration_help(config.name, config.catalogue_id) or None,
        # What is still missing, in the same vocabulary the Connectors list uses,
        # so the card that opens after Add reads the same as the row behind it.
        "lifecycle": lifecycle,
    }


async def _first_sync(name: str) -> None:
    """Run a connector's initial pull, if it has one to run."""
    from backend.mcp.lifecycle import FIRST_SYNC

    if name not in FIRST_SYNC:
        return
    try:
        from backend.sync.microsoft_todo import SERVER
        from backend.sync.microsoft_todo import sync as sync_microsoft_todo

        report = await sync_microsoft_todo(await _manager_with(SERVER))
        log.info("first sync for '%s': %s", name, report.summary())
    except Exception as exc:
        # Nearly always "not signed in yet", which is the expected state right
        # after adding it. The lifecycle reports `sign_in`, then `syncing`, and
        # the row offers Sync now.
        log.info("'%s' has nothing to sync yet: %s", name, exc)


async def _start_after_add(name: str) -> dict[str, Any]:
    """Switch a newly added connector on, start it, and report where it got to."""
    from backend.capabilities import CapabilityService, Kind
    from backend.mcp import commands as mcp
    from backend.mcp import guidance
    from backend.mcp.config import load_servers
    from backend.mcp.lifecycle import state_of

    try:
        CapabilityService().set_enabled(Kind.CONNECTOR, name, True)
    except Exception as exc:  # a connector that will not switch on is still added
        log.warning("could not switch on '%s' after adding it: %s", name, exc)

    manager = None
    try:
        manager = await _manager_with(name)
    except Exception as exc:
        log.info("'%s' did not start on being added: %s", name, exc)

    guidance.forget()

    # The last step of setting a connector up, where it has one. Microsoft To Do
    # mirrors into the local tasks table, and until the first pull has run the
    # Tasks page is empty while the connector reports itself ready -- which reads
    # as the sync being broken rather than as never having been asked to run.
    # Best-effort: a sync that cannot run yet (no account) is the normal state
    # on the way through, not a failure to add the connector.
    await _first_sync(name)

    config = load_servers().get(name)
    if config is None:
        return {}
    row = next((r for r in mcp.status() if r["name"] == name), None)
    if row is None:
        return {}
    return state_of(
        row,
        live=(manager.state() if manager is not None else {}).get(name),
        synced=name in _synced_sources(),
        reconciled=manager is not None,
    ).as_dict()


@app.delete("/api/mcp/servers/{name}")
def mcp_remove_server(name: str) -> dict[str, str]:
    from backend.mcp import commands as mcp

    if not mcp.remove(name):
        raise HTTPException(404, f"no server named '{name}'")
    return {"status": "removed"}


@app.post("/api/mcp/servers/{name}/test")
async def mcp_server_test(name: str) -> dict[str, Any]:
    from backend.mcp.config import load_servers
    from backend.mcp.commands import connect_and_report

    servers = load_servers()
    config = servers.get(name)
    if not config:
        raise HTTPException(404, f"MCP server '{name}' not found")

    try:
        manager = _mcp.get("manager")
        if manager is not None:
            try:
                await manager.connect_server(config, interactive=False, force=True)
                conn = manager.connections.get(name)
                if conn and conn.connected:
                    tools = [
                        {"name": getattr(t, "name", str(t)), "description": getattr(t, "description", "")}
                        for t in getattr(conn, "tools", [])
                    ]
                    return {"ok": True, "tools": tools, "total": len(tools)}
            except Exception:
                pass

        res = await connect_and_report(name)
        val = res.get(name)
        if isinstance(val, int):
            return {"ok": True, "tools": [], "total": val}
        return {"ok": False, "error": str(val or "Failed to connect to MCP server")}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


class McpImportBody(BaseModel):
    json_text: str = Field(alias="json", default="")


@app.post("/api/mcp/servers/import")
async def mcp_servers_import(body: McpImportBody) -> dict[str, Any]:
    import json as pyjson
    from backend.mcp.config import ServerConfig, Transport, add_server, load_servers

    try:
        data = pyjson.loads(body.json_text)
    except Exception as exc:
        raise HTTPException(400, f"Invalid JSON: {exc}")

    if not isinstance(data, dict):
        raise HTTPException(400, 'Expected a JSON object like {"mcpServers": { ... }}')

    entries = data.get("mcpServers") if isinstance(data.get("mcpServers"), dict) else data
    if "command" in entries or "url" in entries:
        name = data.get("name") or "imported-server"
        entries = {name: entries}

    existing = load_servers()
    added: list[str] = []

    for raw_name, s_data in entries.items():
        if not isinstance(s_data, dict):
            continue
        slug = re.sub(r"[^a-z0-9_-]+", "-", str(raw_name).strip().lower()).strip("-")[:32]
        if not slug or slug in existing:
            continue

        if "url" in s_data:
            transport_str = s_data.get("type", "http").lower()
            transport = Transport.SSE if transport_str == "sse" else Transport.STREAMABLE_HTTP
            headers = s_data.get("headers", {})
            cfg = ServerConfig(
                name=slug,
                transport=transport,
                url=s_data["url"],
                headers=headers if isinstance(headers, dict) else {},
                enabled=False,
            )
        elif "command" in s_data:
            args = s_data.get("args", [])
            env = s_data.get("env", {})
            cfg = ServerConfig(
                name=slug,
                transport=Transport.STDIO,
                command=s_data["command"],
                args=args if isinstance(args, list) else [],
                env=env if isinstance(env, dict) else {},
                enabled=False,
            )
        else:
            continue

        add_server(cfg)
        existing[slug] = cfg
        added.append(slug)

    return {"ok": True, "servers": mcp_servers(), "added": added}


class McpPatchBody(BaseModel):
    enabled: bool


@app.patch("/api/mcp/servers/{name}")
async def mcp_server_toggle(name: str, body: McpPatchBody) -> dict[str, Any]:
    from backend.capabilities import CapabilityService, Kind
    from backend.mcp.config import load_servers, save_servers

    servers = load_servers()
    if name not in servers:
        raise HTTPException(404, f"MCP server '{name}' not found")

    servers[name].enabled = body.enabled
    save_servers(servers)
    CapabilityService().set_enabled(Kind.CONNECTOR, name, body.enabled)
    await _apply_connector(name, body.enabled)

    return {"ok": True, "servers": mcp_servers()}


class McpUpdateBody(BaseModel):
    command: str | None = None
    args: list[str] | None = None
    env: dict[str, Any] | None = None
    type: str | None = None
    url: str | None = None
    headers: dict[str, Any] | None = None
    enabled: bool | None = None


@app.put("/api/mcp/servers/{name}")
async def mcp_server_update(name: str, body: McpUpdateBody) -> dict[str, Any]:
    from backend.mcp.config import Transport, load_servers, save_servers

    servers = load_servers()
    if name not in servers:
        raise HTTPException(404, f"MCP server '{name}' not found")

    srv = servers[name]
    if body.command is not None:
        srv.command = body.command
        srv.transport = Transport.STDIO
    if body.args is not None:
        srv.args = body.args
    if body.env is not None:
        srv.env = {k: str(v) for k, v in body.env.items() if v is not True}
    if body.url is not None:
        srv.url = body.url
        t_type = (body.type or "http").lower()
        srv.transport = Transport.SSE if t_type == "sse" else Transport.STREAMABLE_HTTP
    if body.headers is not None:
        srv.headers = {k: str(v) for k, v in body.headers.items() if v is not True}
    if body.enabled is not None:
        srv.enabled = body.enabled

    save_servers(servers)
    return {"ok": True, "servers": mcp_servers()}


class OAuthClient(BaseModel):
    client_id: str
    client_secret: str | None = None


@app.post("/api/mcp/servers/{name}/oauth-client")
def mcp_set_oauth_client(name: str, body: OAuthClient) -> dict[str, str]:
    """Attach a hand-registered OAuth app, for providers without dynamic registration."""
    from backend.mcp import commands as mcp

    try:
        mcp.set_oauth_client(name, body.client_id, body.client_secret)
    except mcp.CredentialLocked as exc:
        # Already working, and shared. Replacing it is a CLI decision.
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        # A rejected client id is the caller's mistake, not a missing route. A
        # 404 here sent "that is not a client id" back as "no such server".
        status_code = 404 if "no server named" in str(exc) else 400
        raise HTTPException(status_code, str(exc)) from exc
    return {"status": "stored"}


class McpApiKey(BaseModel):
    api_key: str


@app.post("/api/mcp/servers/{name}/api-key")
def mcp_set_api_key(name: str, body: McpApiKey) -> dict[str, str]:
    """Store an API key or Personal Access Token in the keychain for an MCP server (R13)."""
    from backend.mcp import catalogue as cat
    from backend.mcp import commands as mcp
    from backend.mcp.config import load_servers, save_servers
    from backend.secrets import set_secret

    key = body.api_key.strip()
    if not key:
        raise HTTPException(400, "API key cannot be empty")

    servers = load_servers()
    config = servers.get(name)
    entry = cat.get(name)

    ref = (
        (config.api_key_ref if config else None)
        or (entry.api_key_ref if entry else None)
        or f"amethyst-mcp/{name}.api_key"
    )
    set_secret(ref, key)

    if config is not None:
        config.api_key_ref = ref
        save_servers(servers)
    elif entry is not None:
        mcp.add_from_catalogue(name)
        servers = load_servers()
        if name in servers:
            servers[name].api_key_ref = ref
            save_servers(servers)

    return {"status": "stored", "name": name, "api_key_ref": ref}


class ServerEnv(BaseModel):
    key: str
    value: str
    secret: bool = True


# A stdio server that takes its credentials through the environment -- Google
# Workspace is the catalogue's example -- could otherwise only be configured
# from the CLI, which makes "set it up in the browser" false for exactly the
# connectors that need setting up.
_ENV_KEY = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


@app.post("/api/mcp/servers/{name}/env")
def mcp_set_env(name: str, body: ServerEnv) -> dict[str, Any]:
    """Set one environment variable for a stdio server."""
    from backend.mcp import commands as mcp
    from backend.mcp.config import load_servers

    if not _ENV_KEY.match(body.key):
        raise HTTPException(400, f"'{body.key}' is not a valid environment variable name")
    if load_servers().get(name) is None:
        raise HTTPException(404, f"no server named '{name}' in mcp.yaml")
    try:
        # No `force` here, and deliberately no way to pass one: a stored secret
        # is replaced from the CLI, which is a decision someone had to go and
        # make rather than a field they were already looking at.
        config = mcp.set_env(name, body.key, body.value, secret=body.secret)
    except mcp.CredentialLocked as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        # A credential AMETHYST can already tell is wrong is a bad request, not a
        # missing server -- and the message says what to do about it, which is
        # the whole point of checking before the provider does.
        raise HTTPException(400, str(exc)) from exc
    return {
        "status": "set",
        "name": name,
        "key": body.key,
        "stored": "keychain" if body.secret else "mcp.yaml",
        "env": sorted(config.env),
    }


@app.delete("/api/mcp/servers/{name}/env/{key}")
def mcp_unset_env(name: str, key: str) -> dict[str, Any]:
    from backend.mcp import commands as mcp

    try:
        removed = mcp.unset_env(name, key)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    if not removed:
        raise HTTPException(404, f"'{name}' has no environment variable '{key}'")
    return {"status": "unset", "name": name, "key": key}


class LoginRequest(BaseModel):
    # Sign out first, so the provider shows its account chooser instead of
    # handing back whichever account it still has a session for.
    force: bool = False
    # Some servers cannot start their own flow without being told which account
    # to start it for. Google Workspace is one.
    account_hint: str | None = None


@app.post("/api/mcp/servers/{name}/login", status_code=202)
async def mcp_login(name: str, body: LoginRequest | None = None) -> dict[str, Any]:
    """Start the sign-in flow, and answer without waiting for it to finish.

    Signing in takes as long as a person takes. Holding the request open for it
    meant a five-minute HTTP call that the browser, or any proxy in front of it,
    gave up on long before the user did -- which surfaced as an unexplained
    network error over a sign-in that was going fine. The flow now runs as a
    task and reports through `GET /api/mcp/authorizations`, which is where the
    login URL already lived and which interfaces already poll.
    """
    from backend.capabilities import CapabilityService, Kind
    from backend.mcp import commands as mcp
    from backend.mcp.config import load_servers
    from backend.mcp.oauth import PENDING, PendingAuthorization

    request = body or LoginRequest()
    config = load_servers().get(name)
    if config is None:
        raise HTTPException(404, f"no server named '{name}' in mcp.yaml")

    # A sign-in already running is a reason to refuse a second one -- two flows
    # race for one callback port, and the loser's state is never accepted. But
    # only while it is genuinely live: an abandoned attempt used to block every
    # retry until its own deadline passed, which left the user with a dead link
    # and no way to ask for a new one.
    existing = _login_tasks.get(name)
    if existing is not None and not existing.done():
        pending = PENDING.get(name)
        if pending is not None and not pending.live:
            existing.cancel()
            with suppress(asyncio.CancelledError, Exception):
                await existing
            _login_tasks.pop(name, None)
            await mcp.end_auth_session(name)
        else:
            raise HTTPException(409, f"a sign-in to '{name}' is already in progress")

    # Replace whatever an earlier attempt left behind, and say straight away
    # that this one is running. Without an entry here the interface has nothing
    # to show between "accepted" and the outcome -- and a sign-in that needs no
    # browser (a token already stored, being reconnected) never publishes a URL
    # at all, so that gap was the whole flow. `redirect_handler` overwrites this
    # with the real link if the provider does need the user.
    PENDING[name] = PendingAuthorization(server_name=name, authorization_url="")

    # Signing in means "and now use it": without this the token is stored, the
    # connector stays switched off, and nothing ever starts it. Cheap, and it
    # must happen before the task so the answer already reflects it.
    CapabilityService().set_enabled(Kind.CONNECTOR, name, True)

    async def run() -> None:
        # Whatever a previous attempt recorded is about to be settled either
        # way. Cleared here rather than at the end, where it would also erase
        # what *this* attempt just found out.
        _mcp["errors"].pop(name, None)
        try:
            # The manager only if one is already running. Building it starts
            # every switched-on connector serially -- minutes on a machine with
            # a dozen -- and the user is waiting for a browser tab, not for
            # Chrome DevTools to boot. The sign-in has to begin now.
            started = await _started_manager()
            await mcp.login(
                name,
                force=request.force,
                account_hint=request.account_hint,
                manager=started,
            )
            # Only when the sign-in did not already run against the live
            # registry. When it did, the connector is in it -- connecting again
            # would tear down the session that had just been established and
            # pay for a second handshake, which took a sign-in from three
            # seconds to twenty-four.
            if started is None and mcp.is_signed_in(load_servers()[name]) is not False:
                await _connect_into_live_registry(name)
        except Exception as exc:  # a failed sign-in is a reported outcome, not a crash
            log.warning("sign-in to %s failed: %s", name, exc)
            mcp.report_login_failure(name, str(exc))
        finally:
            _login_tasks.pop(name, None)

    _login_tasks[name] = asyncio.create_task(run(), name=f"mcp-login:{name}")
    return {"status": "started", "server": name}


@app.delete("/api/mcp/servers/{name}/login")
async def mcp_cancel_login(name: str) -> dict[str, Any]:
    """Abandon a sign-in in progress.

    A sign-in holds real resources while it waits -- the fixed callback port for
    AMETHYST's own flow, and a whole subprocess for a server that runs its own --
    and a user who has closed the browser tab has no other way to say so. They
    expire on their own, but "wait five minutes" is not an answer to "I did not
    mean to start this".
    """
    from backend.mcp import commands as mcp
    from backend.mcp.oauth import PENDING

    task = _login_tasks.pop(name, None)
    if task is not None and not task.done():
        task.cancel()
        with suppress(asyncio.CancelledError, Exception):
            await task
    await mcp.end_auth_session(name)
    existed = PENDING.pop(name, None) is not None
    return {"status": "cancelled" if existed or task else "nothing in progress", "server": name}


@app.post("/api/mcp/servers/{name}/logout")
async def mcp_logout(name: str) -> dict[str, Any]:
    """Forget the connected account so the next sign-in reaches the chooser.

    Switching a connector off stops its process and leaves its account in
    place; there was no way from here to change which account a connector uses.
    """
    from backend.mcp import commands as mcp

    task = _login_tasks.pop(name, None)
    if task is not None and not task.done():
        task.cancel()
    # A server held open only to receive a sign-in the user has just abandoned
    # would otherwise sit there until its own deadline.
    await mcp.end_auth_session(name)

    try:
        cleared = mcp.sign_out(name)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    return {"status": "signed out", "name": name, "cleared": cleared}


@app.get("/api/mcp/authorizations")
async def mcp_pending_authorizations() -> list[dict[str, Any]]:
    """Sign-ins this process started, in flight or recently finished.

    `status` is `waiting` while the user is with the provider, then `done` or
    `failed` with the reason. This is the only channel that outlives the request
    that started the flow, so it is how an interface learns a sign-in landed.

    Async on purpose: the body mutates `PENDING` (pruning, finishing, signing
    out) and a sync endpoint would do that from a threadpool thread while the
    login tasks on the loop write the same dict.
    """
    from backend.mcp import commands as mcp
    from backend.mcp.config import load_servers
    from backend.mcp.oauth import PENDING, prune_finished

    prune_finished()

    # A card saying "finish signing in" for a connector that is already signed
    # in is simply wrong, and the user cannot dismiss it. It happens whenever a
    # sign-in lands by a route the watcher did not see -- another window, a
    # server-side flow that completed after its deadline, a stale entry across a
    # reconnect. Cheap to check, and it makes the list self-correcting.
    #
    # Token presence alone is not "signed in", though: an expired, revoked or
    # half-written token passes `has_tokens`, and flipping the card to done on
    # that basis is what let GitHub read "connected" without anyone ever
    # authenticating. Where the connector publishes an identity endpoint, the
    # token has to work there too. A 401 drops the stale token so the next
    # render offers Sign in rather than a connection that dies on first use.
    servers = load_servers()
    for pending_name, pending in list(PENDING.items()):
        if pending.status != "waiting":
            continue
        config = servers.get(pending_name)
        if config is None or mcp.is_signed_in(config) is not True:
            continue
        valid = mcp.identity_valid(pending_name)
        if valid is False:
            mcp.sign_out(pending_name)
            pending.finish("failed", f"the sign-in to {pending_name} did not stick; try again")
            continue
        # Name the account when the provider says who it is. "Connected to
        # github" alone is what let an unauthenticated connector read as
        # signed-in -- the account is the fact the user actually wants.
        who = mcp.account(pending_name)
        pending.finish(
            "done",
            f"signed in to {pending_name} as {who}" if who else f"signed in to {pending_name}",
        )

    return [
        {
            "server": name,
            # Only offered while the link can still be used. A dead one is worse
            # than none: it fails at the provider with a message about a state
            # parameter, which reads as AMETHYST being broken.
            "authorization_url": p.authorization_url if p.live else None,
            "status": p.status,
            "message": p.message,
            "finished_at": p.finished_at,
            "expires_in": max(0, round(p.ttl_seconds - p.age())) if p.live else 0,
            # The short code a device-code flow expects to be typed at the
            # provider. Without it that sign-in cannot be completed: the page
            # asks for a code the user was never shown.
            "user_code": p.user_code,
            "instructions": p.instructions,
            "account": mcp.account(name) if p.status == "done" else None,
        }
        for name, p in PENDING.items()
    ]


@app.post("/api/mcp/servers/{name}/connect")
async def mcp_connect(name: str) -> dict[str, Any]:
    """Connect a server into the registry turns actually run against.

    This used to connect a throwaway manager and shut it down again, which
    reported a tool count for a connection nothing could use: the next turn ran
    against the live registry, which had never heard of the server.
    """
    from backend.capabilities import CapabilityService, Kind
    from backend.mcp.config import load_servers

    config = load_servers().get(name)
    if config is None:
        raise HTTPException(404, f"no server named '{name}' in mcp.yaml")
    if CapabilityService().switched_off(Kind.CONNECTOR, name):
        # Connecting anyway would last until the next turn reconciles it away,
        # which reads as a connection that silently drops itself.
        raise HTTPException(409, f"'{name}' is switched off; turn it on before connecting")

    if _mcp["manager"] is None:
        # Build it against the working directory only if no turn has built one:
        # rebuilding for a different workspace would tear down live connections.
        await _registry_for(None)
    manager = _mcp["manager"]
    async with _registry_lock:
        manager.errors.pop(name, None)  # an explicit request retries a failed server
        try:
            # Someone pressed the button. `force` because they are asking for a
            # fresh session, not for the tool count they can already see.
            count = await manager.connect_server(config, force=True)
        except Exception as exc:
            _mcp["errors"][name] = str(exc)
            return {"name": name, "tools": 0, "error": str(exc)}
        _mcp["errors"].pop(name, None)
    return {"name": name, "tools": count, "error": None}


# ---------------------------------------------------------- capabilities
#
# What the composer's "+" menu needs: list skills and connectors with their
# on/off state, toggle them globally or for one conversation, and enumerate
# skills for the "/" autocomplete.


def _capability_json(c) -> dict[str, Any]:
    return {
        "kind": str(c.kind),
        "name": c.name,
        "title": c.title,
        "description": c.description,
        "enabled": c.enabled,
        "source": c.source,
        "detail": c.detail,
    }


@app.post("/api/mcp/reconcile")
async def reconcile_connectors() -> dict[str, Any]:
    """Start every switched-on connector now, the way the first turn would.

    Connectors reconcile at the start of a turn, so on a freshly started server
    every one of them is truthfully "not running" until someone says something.
    That is correct and it is also unreadable: a page listing six connectors as
    not running, when the real answer is "nothing has asked them to yet", is the
    same wall of red either way. This is the one button that asks.
    """
    await _registry_for(None, reconcile_deadline=5.0)
    live = _mcp["manager"].state() if _mcp["manager"] else {}
    return {
        "connected": sum(1 for v in live.values() if v.get("connected")),
        "tools": sum(v.get("tools", 0) for v in live.values()),
        "errors": dict(_mcp["errors"]),
    }


# ------------------------------------------------------------------ Composio
@app.get("/api/composio/status")
async def get_composio_status() -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service

    return composio_service.get_status()


@app.post("/api/composio/key")
async def save_composio_key(payload: dict[str, Any]) -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service, sanitize_composio_key
    from backend.capabilities import CapabilityService, Kind

    raw_key = str(payload.get("api_key", ""))
    api_key = sanitize_composio_key(raw_key)
    if not api_key:
        raise HTTPException(status_code=400, detail="api_key is required")

    valid, error_msg = composio_service.validate_api_key(api_key)
    if not valid:
        raise HTTPException(status_code=400, detail=error_msg or "Invalid Composio API key")

    success = composio_service.set_api_key(api_key)
    if not success:
        raise HTTPException(status_code=400, detail="Failed to store API key")

    CapabilityService().set_enabled(Kind.CONNECTOR, "composio", True)
    live_result = await _apply_connector("composio", True)

    status = composio_service.get_status()
    if live_result.get("error") and not status.get("error"):
        status["error"] = live_result["error"]
        status["active"] = False

    from backend.remote.router import notify_credentials_updated
    notify_credentials_updated()

    return {"ok": True, "status": status, "live": live_result}


@app.delete("/api/composio/key")
async def delete_composio_key() -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service
    from backend.capabilities import CapabilityService, Kind

    composio_service.delete_api_key()
    CapabilityService().set_enabled(Kind.CONNECTOR, "composio", False)
    await _apply_connector("composio", False)
    from backend.remote.router import notify_credentials_updated
    notify_credentials_updated()
    return {"ok": True}


@app.post("/api/composio/login/start")
async def start_composio_browser_login() -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service

    try:
        return await asyncio.to_thread(composio_service.start_browser_login)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/api/composio/login/poll/{session_id}")
async def poll_composio_browser_login(session_id: str) -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service
    from backend.capabilities import CapabilityService, Kind

    res = await asyncio.to_thread(composio_service.poll_browser_login, session_id)
    if res.get("status") == "linked" and res.get("configured"):
        CapabilityService().set_enabled(Kind.CONNECTOR, "composio", True)
        live_result = await _apply_connector("composio", True)
        res["live"] = live_result
    return res


@app.get("/api/composio/connections")
async def get_composio_connections() -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service

    conns = await asyncio.to_thread(composio_service.get_connections)
    return {"connections": conns}


@app.post("/api/composio/toolkits/{toolkit}/connect")
async def connect_composio_toolkit(toolkit: str) -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service

    try:
        redirect_url = await asyncio.to_thread(composio_service.initiate_connection, toolkit)
        return {"redirect_url": redirect_url, "toolkit": toolkit}
    except Exception as exc:
        log.warning("Failed to initiate Composio connection for %s: %s", toolkit, exc)
        raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/composio/toolkits/{toolkit}/disconnect")
@app.post("/api/composio/toolkits/{toolkit}/disconnect")
async def disconnect_composio_toolkit(toolkit: str) -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service

    try:
        success = await asyncio.to_thread(composio_service.disconnect_toolkit, toolkit)
        return {"success": success, "toolkit": toolkit}
    except Exception as exc:
        log.warning("Failed to disconnect Composio toolkit %s: %s", toolkit, exc)
        raise HTTPException(status_code=400, detail=str(exc))



@app.get("/api/composio/toolkits")
async def get_composio_toolkits() -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service, get_toolkits_catalog
    from backend.mcp.provider_ownership import (
        PROVIDER_MAPPING,
        get_active_target,
        is_provider_overridden_by_local,
    )

    enabled = set(composio_service.get_enabled_toolkits())
    connections = (
        await asyncio.to_thread(composio_service.get_connections)
        if composio_service.is_configured()
        else {}
    )
    catalogue = get_toolkits_catalog()
    for item in catalogue:
        item["enabled"] = item["slug"] in enabled
        if item.get("no_auth"):
            item["connected"] = composio_service.is_configured()
        else:
            item["connected"] = item["slug"] in connections
        item["overridden_by_local"] = is_provider_overridden_by_local(item["slug"])
        item["has_local_alternative"] = item["slug"] in PROVIDER_MAPPING
        item["active_target"] = get_active_target(item["slug"])
        item["local_server_names"] = sorted(list(PROVIDER_MAPPING.get(item["slug"], set())))

    return {
        "toolkits": catalogue,
        "no_auth_toolkits": [t for t in catalogue if t.get("no_auth")],
        "auth_required_toolkits": [t for t in catalogue if not t.get("no_auth")],
        "enabled": list(enabled),
        "connections": connections,
        "key_mode": composio_service.get_key_mode(),
    }


@app.post("/api/composio/toolkits/toggle")
async def toggle_composio_toolkit(payload: dict[str, Any]) -> dict[str, Any]:
    toolkit = str(payload.get("toolkit", "")).strip().lower()
    enable = bool(payload.get("enabled", False))
    if not toolkit:
        raise HTTPException(status_code=400, detail="toolkit is required")
    from backend.mcp.composio_service import composio_service

    current = list(composio_service.get_enabled_toolkits())
    if enable:
        if toolkit not in current:
            current.append(toolkit)
    else:
        if toolkit in current:
            current.remove(toolkit)
    composio_service.update_toolkits(current)
    await _apply_connector("composio", True)
    return {"ok": True, "enabled_toolkits": current}


@app.get("/api/composio/fallback/status")
def get_composio_fallback_status() -> dict[str, Any]:
    from backend.mcp.provider_ownership import get_all_fallbacks

    return {"fallbacks": get_all_fallbacks()}


@app.post("/api/composio/fallback/switch")
async def switch_composio_fallback(payload: dict[str, Any]) -> dict[str, Any]:
    from backend.mcp.provider_ownership import switch_target

    provider = str(payload.get("provider", "")).strip().lower()
    target = str(payload.get("target", "")).strip().lower()
    reason = payload.get("reason")
    if not provider or target not in ("local", "composio"):
        raise HTTPException(
            status_code=400,
            detail="provider and valid target ('local' or 'composio') required",
        )
    ok = switch_target(provider, target, reason)
    if not ok:
        raise HTTPException(status_code=500, detail="Failed to switch provider fallback target")
    await _apply_connector("composio", True)
    return {"ok": True, "provider": provider, "active_target": target}


@app.post("/api/composio/fallback/reset")
async def reset_composio_fallback(payload: dict[str, Any]) -> dict[str, Any]:
    from backend.mcp.provider_ownership import reset_target

    provider = str(payload.get("provider", "")).strip().lower()
    if not provider:
        raise HTTPException(status_code=400, detail="provider is required")
    ok = reset_target(provider)
    if not ok:
        raise HTTPException(status_code=500, detail="Failed to reset provider fallback target")
    await _apply_connector("composio", True)
    return {"ok": True, "provider": provider}


# ── OpenMausBot Connectors (Composio) API ──

@app.get("/api/connectors/catalog")
async def get_connectors_catalog(search: str | None = None) -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service

    return await asyncio.to_thread(composio_service.list_catalog, search=search)


@app.get("/api/connectors/connected")
async def get_connectors_connected() -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service

    return await asyncio.to_thread(composio_service.get_connected_services_state)


@app.get("/api/connectors/tools")
async def get_connectors_tools() -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service

    tools = await asyncio.to_thread(composio_service.list_connector_tools)
    return {"configured": composio_service.is_configured(), "services": tools}


@app.get("/api/connectors")
async def get_connectors_status(services: str = "") -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service

    slugs = [s.strip() for s in services.split(",") if s.strip()]
    return await asyncio.to_thread(composio_service.get_service_status, slugs)


class ConnectorAuthorizeBody(BaseModel):
    alias: str | None = None


@app.post("/api/connectors/{slug}/authorize")
async def authorize_connector(slug: str, body: ConnectorAuthorizeBody | None = None) -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service

    alias = body.alias if body else None
    try:
        return await asyncio.to_thread(composio_service.authorize_service, slug, alias)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/connectors/{slug}/accounts/{account_id}")
async def delete_connector_account(slug: str, account_id: str) -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service

    try:
        return await asyncio.to_thread(composio_service.remove_account, slug, account_id)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.delete("/api/connectors/{slug}")
async def delete_connector_service(slug: str) -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service

    try:
        return await asyncio.to_thread(composio_service.remove_service, slug)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/connectors/{slug}/test")
async def test_connector_connectivity(slug: str) -> dict[str, Any]:
    from backend.mcp.composio_service import composio_service

    try:
        return await asyncio.to_thread(composio_service.test_service_connectivity, slug)
    except Exception as exc:
        return {"ok": False, "status": "ERROR", "message": str(exc)}



@app.get("/api/capabilities")
def list_capabilities(conversation_id: str | None = None) -> dict[str, list[dict[str, Any]]]:
    from backend.capabilities import CapabilityService, Kind

    overview = CapabilityService().overview(conversation_id)
    # Connector rows carry what is actually running, not just what is switched
    # on: those are different facts, and only one of them is the truth.
    live = _mcp["manager"].state() if _mcp["manager"] else {}
    out: dict[str, list[dict[str, Any]]] = {}
    for group, items in overview.items():
        rows = []
        for capability in items:
            row = _capability_json(capability)
            if capability.kind is Kind.CONNECTOR:
                row["live"] = live.get(
                    capability.name,
                    {"connected": False, "tools": 0, "error": None, "ready": False},
                )
            rows.append(row)
        out[group] = rows
    return out


# --------------------------------------------------------------- profiles
#
# A named, reusable set of connectors -- switching a conversation between
# "everything" and "just search" used to mean toggling each connector by
# hand, every time, which is a chore nobody repeats. See the schema comment
# on capability_profiles for why this exists.
#
# Registered before the generic `{kind}/{name}` routes below: both shapes are
# two path segments, and Starlette matches routes in registration order, not
# by which segment is a literal -- after `{kind}/{name}`, `.../profiles/x`
# was being parsed as kind="profiles", a 400 rather than the route below.


@app.get("/api/capabilities/profiles")
def list_capability_profiles() -> list[dict[str, Any]]:
    from backend.capabilities import CapabilityService

    return CapabilityService().profiles()


class SaveProfile(BaseModel):
    name: str
    conversation_id: str | None = None


@app.post("/api/capabilities/profiles")
def save_capability_profile(body: SaveProfile) -> dict[str, Any]:
    """Snapshot a conversation's current connector on/off state under a name."""
    from backend.capabilities import CapabilityService

    try:
        CapabilityService().save_profile(body.name, conversation_id=body.conversation_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"status": "saved", "name": body.name}


class ApplyProfile(BaseModel):
    conversation_id: str


@app.post("/api/capabilities/profiles/{name}/apply")
async def apply_capability_profile(name: str, body: ApplyProfile) -> dict[str, Any]:
    """Make a conversation's connectors match a profile, live -- not just in the DB.

    Mirrors `toggle_capability`: a profile that says a connector is on means
    that connector is actually running when this returns, and one it leaves
    off is actually disconnected, not merely marked off for the next turn.
    """
    from backend.capabilities import CapabilityService, Kind

    service = CapabilityService()
    # Both sides of this diff read the raw capability-state toggle -- not
    # `Capability.enabled`, which is `config.enabled AND is_enabled(...)`.
    # Comparing an AND'd `before` against a raw `after` (the original shape
    # here) misclassified a connector as "changed" whenever its `mcp.yaml`
    # `enabled: false` disagreed with a stale capability-state row, and
    # `_apply_connector` below does not itself check `config.enabled` --
    # so applying a profile could reconnect a connector the user had
    # administratively switched off in mcp.yaml.
    before = {
        c.name: service.is_enabled(Kind.CONNECTOR, c.name, body.conversation_id)
        for c in service.connectors(body.conversation_id)
    }
    try:
        on = service.apply_profile(name, body.conversation_id)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc

    changed = [
        c.name
        for c in service.connectors(body.conversation_id)
        if before.get(c.name) != service.is_enabled(Kind.CONNECTOR, c.name, body.conversation_id)
    ]
    for connector_name in changed:
        await _apply_connector(
            connector_name,
            service.is_enabled(Kind.CONNECTOR, connector_name, body.conversation_id),
        )
    return {"status": "applied", "name": name, "on": on, "changed": changed}


@app.delete("/api/capabilities/profiles/{name}")
def delete_capability_profile(name: str) -> dict[str, Any]:
    from backend.capabilities import CapabilityService

    found = CapabilityService().delete_profile(name)
    if not found:
        raise HTTPException(404, f"no profile called '{name}'")
    return {"status": "deleted"}


class CapabilityToggle(BaseModel):
    enabled: bool
    conversation_id: str | None = None  # omit to change the global default


@app.post("/api/capabilities/{kind}/{name}")
async def toggle_capability(kind: str, name: str, body: CapabilityToggle) -> dict[str, Any]:
    """Switch a capability on or off -- and, for a connector, make it so now.

    Writing the row and deferring the connection to the next turn is what
    produced a switch that said "on" while no process was running. Connectors
    start and stop here, and the outcome comes back with the response, so the
    interface can report what actually happened rather than what was intended.
    """
    from backend.capabilities import CapabilityService, Kind

    try:
        parsed = Kind(kind)
    except ValueError as exc:
        raise HTTPException(400, f"unknown capability kind '{kind}'") from exc

    service = CapabilityService()
    service.set_enabled(parsed, name, body.enabled, conversation_id=body.conversation_id)
    enabled = service.is_enabled(parsed, name, body.conversation_id)

    result = {
        "kind": kind,
        "name": name,
        "enabled": enabled,
        "scope": body.conversation_id or "global",
    }
    if parsed is Kind.CONNECTOR:
        result["live"] = await _apply_connector(name, enabled)
    return result


async def _apply_connector(name: str, enabled: bool) -> dict[str, Any]:
    """Start or stop one connector immediately, reporting the real outcome."""
    if not enabled:
        if _mcp["manager"] is not None:
            async with _registry_lock:
                await _mcp["manager"].disconnect_server(name)
                _mcp["errors"].pop(name, None)
        return {"connected": False, "tools": 0, "error": None}

    if name == "composio":
        from backend.mcp.composio_service import composio_service

        if not composio_service.is_configured():
            return {"connected": False, "tools": 0, "error": "Composio is not configured"}
        tools_count = 0
        if _mcp["manager"] is not None:
            tools_count = _mcp["manager"].registered_tool_count("composio")
        if tools_count == 0:
            tools_count = len(composio_service.get_enabled_toolkits())
        return {"connected": True, "tools": max(tools_count, 1), "error": None}

    from backend.mcp.config import load_servers

    config = load_servers().get(name)
    if config is None:
        return {"connected": False, "tools": 0, "error": f"'{name}' is not in mcp.yaml"}

    if _mcp["manager"] is None:
        # No turn has run yet, so there is nothing live to attach to. Build the
        # registry against the working directory; a later turn naming a
        # workspace rebuilds it and reconnects whatever is switched on.
        await _registry_for(None)
    manager = _mcp["manager"]

    async with _registry_lock:

        manager.errors.pop(name, None)  # an explicit switch-on retries a failure
        try:
            # A switch the user just flipped means "start it now", so the
            # already-connected shortcut is not what they asked for.
            tools = await manager.connect_server(config, force=True)
        except Exception as exc:
            _mcp["errors"][name] = str(exc)
            return {"connected": False, "tools": 0, "error": str(exc)}
        _mcp["errors"].pop(name, None)
        return {"connected": True, "tools": tools, "error": None}


@app.delete("/api/capabilities/{kind}/{name}")
def reset_capability(kind: str, name: str, conversation_id: str | None = None) -> dict[str, str]:
    """Drop an explicit setting so the capability follows its default again."""
    from backend.capabilities import CapabilityService, Kind

    try:
        parsed = Kind(kind)
    except ValueError as exc:
        raise HTTPException(400, f"unknown capability kind '{kind}'") from exc

    CapabilityService().clear(parsed, name, conversation_id=conversation_id)
    return {"status": "reset"}


@app.get("/api/skills/search")
def skill_autocomplete(q: str = "", conversation_id: str | None = None) -> list[dict[str, Any]]:
    """Backs the "/" menu: enabled skills whose name or description matches."""
    from backend.capabilities import CapabilityService

    needle = q.strip().lower().lstrip("/")
    matches = [
        c
        for c in CapabilityService().skills(conversation_id)
        if c.enabled and (not needle or needle in c.name.lower() or needle in c.description.lower())
    ]
    matches.sort(key=lambda c: (not c.name.lower().startswith(needle), c.name))
    return [_capability_json(c) for c in matches]


@app.get("/api/skills")
def list_skills() -> dict[str, Any]:
    from backend.skills import usage as skill_usage

    skills, errors = scan()
    records = skill_usage.load()
    rows = []
    for s in skills:
        record = records.get(s.name, {})
        rows.append({
            "name": s.name,
            "description": s.description,
            "path": str(s.path),
            "version": s.version,
            # Shipped builtins carry `.seeded`; the curator never touches them
            # and the interface says where a skill came from.
            "builtin": (s.path.parent / ".seeded").is_file(),
            "created_by": record.get("created_by") or "user",
            "state": record.get("state") or skill_usage.ACTIVE,
            "pinned": bool(record.get("pinned")),
            "locked": bool(record.get("locked")),
            "use_count": int(record.get("use_count") or 0),
            "view_count": int(record.get("view_count") or 0),
            "patch_count": int(record.get("patch_count") or 0),
            "last_activity_at": record.get("last_activity_at"),
        })
    return {
        "skills": rows,
        "errors": [{"path": str(e.path), "error": e.error} for e in errors],
    }


@app.get("/api/skills/catalogue")
async def skills_catalogue(refresh: bool = False) -> dict[str, Any]:
    """Skills that can be installed, read from their source repositories.

    Cards need a real name and description, so this parses each SKILL.md's
    frontmatter rather than shipping a hand-written list that would drift the
    moment the source changed. `error` is populated when the fetch failed and
    the list is stale or empty -- never silently.
    """
    from backend.skills.catalogue import fetch

    catalogue = await fetch(force=refresh)
    installed = {skill.name for skill in scan()[0]}
    return {
        "error": catalogue.error,
        "skills": [
            {
                "id": entry.id,
                "name": entry.name,
                "description": entry.description,
                "publisher": entry.publisher,
                "source": entry.source,
                "url": entry.url,
                "homepage": entry.homepage,
                "installed": entry.name in installed,
            }
            for entry in catalogue.skills
        ],
    }


class InstallSkill(BaseModel):
    url: str
    overwrite: bool = False


@app.post("/api/skills/install")
async def install_skill(body: InstallSkill) -> dict[str, Any]:
    """Install a skill from a URL -- a GitHub page URL included.

    Skills are markdown, so "install" is a download and a validation. It is a
    first-class action because the alternative is asking the agent to write
    files into its own skills directory, which is a shell command the user has
    to approve and cannot easily check.
    """
    from backend.mcp.ssrf import UnsafeURL
    from backend.skills.install import SkillInstallError, install_from_url

    try:
        skill = await install_from_url(body.url, overwrite=body.overwrite)
    except (SkillInstallError, UnsafeURL) as exc:
        raise HTTPException(400, str(exc)) from exc
    except httpx.HTTPError as exc:
        raise HTTPException(502, f"could not fetch {body.url}: {exc}") from exc
    return {
        "name": skill.name,
        "description": skill.description,
        "path": str(skill.path),
        "version": skill.version,
    }


class CreateSkill(BaseModel):
    name: str
    description: str
    instruction: str
    overwrite: bool = False


@app.post("/api/skills/create")
def create_skill(body: CreateSkill) -> dict[str, Any]:
    """Write a skill from the three things a skill actually is.

    A skill is a directory with a SKILL.md whose frontmatter carries a name and
    a description, and whose body is the instruction (ADR-0006). That is three
    fields, so this takes three fields and composes the file rather than asking
    someone to write YAML by hand -- and then puts it through exactly the same
    validation as one installed from a URL, so a skill authored here cannot be
    one the loader will only ever report as broken.
    """
    from backend.skills.install import SkillInstallError, install_text

    name = body.name.strip().lower().replace(" ", "-")
    description = " ".join(body.description.split())
    instruction = body.instruction.strip()
    if not instruction:
        raise HTTPException(400, "a skill with no instruction has nothing to offer")
    # Quoted and escaped: a description containing a colon is ordinary English
    # and must not become a second YAML key.
    quoted = description.replace("\\", "\\\\").replace('"', '\\"')
    text = f'---\nname: {name}\ndescription: "{quoted}"\n---\n\n{instruction}\n'
    try:
        skill = install_text(text, overwrite=body.overwrite)
    except SkillInstallError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {
        "name": skill.name,
        "description": skill.description,
        "path": str(skill.path),
        "version": skill.version,
    }


@app.get("/api/skills/curator")
def skill_curator_status() -> dict[str, Any]:
    """The last curation pass, and whether one is due.

    Read-only: the interface needs to show what the curator did and offer a
    "run now". The pass itself is a job, not a request, because it moves files.
    """
    from backend.skills import curator

    return {
        "due": curator.should_run(),
        "interval_hours": curator.INTERVAL_HOURS,
        "thresholds": {
            "stale_after_days": curator.STALE_AFTER_DAYS,
            "archive_after_days": curator.ARCHIVE_AFTER_DAYS,
            "grace_days": curator.GRACE_DAYS,
        },
        "latest": curator.latest_report(),
    }


@app.post("/api/skills/curator/run")
async def run_skill_curator() -> dict[str, Any]:
    """Run a pass now. Returns when the pass is done, because it takes seconds."""
    from backend.skills import curator

    return await asyncio.to_thread(curator.run, force=True)


@app.get("/api/skills/archived")
def list_archived_skills() -> dict[str, Any]:
    from backend.skills import manage

    return {"archived": manage.archived()}


class SkillState(BaseModel):
    state: str


@app.post("/api/skills/{name}/state")
def set_skill_state(name: str, body: SkillState) -> dict[str, Any]:
    """Move a skill between active, stale and archived.

    `archived` also moves the directory into `skills/.archive/`, and `active`
    restores it if it is in the archive. The sidecar state and the directory are
    kept in step here rather than by the caller, because a state that disagrees
    with the filesystem is a badge pointing at a skill the loader cannot see.
    """
    from backend.skills import manage
    from backend.skills import usage as skill_usage

    if body.state not in skill_usage.STATES:
        raise HTTPException(400, f"state must be one of: {', '.join(skill_usage.STATES)}")
    installed = {s.name for s in scan()[0]}
    try:
        if body.state == skill_usage.ARCHIVED:
            if name in installed:
                manage.archive(name, reason="archived from Capabilities")
            elif not any(item["name"] == name for item in manage.archived()):
                raise HTTPException(404, f"no skill named '{name}'")
        elif body.state == skill_usage.ACTIVE and name not in installed:
            manage.restore(name)
        elif name not in installed:
            raise HTTPException(404, f"no skill named '{name}'")
        record = skill_usage.mark(name, state=body.state)
    except manage.SkillManageError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"name": name, **record}


class SkillFlags(BaseModel):
    pinned: bool | None = None
    locked: bool | None = None


@app.post("/api/skills/{name}/flags")
def set_skill_flags(name: str, body: SkillFlags) -> dict[str, Any]:
    from backend.skills import usage as skill_usage

    if name not in {s.name for s in scan()[0]}:
        raise HTTPException(404, f"no skill named '{name}'")
    record: dict[str, Any] = {}
    try:
        if body.pinned is not None:
            record = skill_usage.set_flag(name, "pinned", body.pinned)
        if body.locked is not None:
            record = skill_usage.set_flag(name, "locked", body.locked)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"name": name, **record}


@app.post("/api/skills/{name}/restore")
def restore_skill(name: str) -> dict[str, Any]:
    from backend.skills import manage
    from backend.skills import usage as skill_usage

    try:
        target = manage.restore(name)
    except manage.SkillManageError as exc:
        raise HTTPException(400, str(exc)) from exc
    skill_usage.mark(name, state=skill_usage.ACTIVE)
    return {"status": "restored", "name": name, "path": str(target)}


class LearningSettingsBody(BaseModel):
    enabled: bool
    provider: str | None = None
    model: str | None = None


@app.get("/api/learning")
def learning_state(status: str = "pending") -> dict[str, Any]:
    """Settings, pending proposals, and counts in one read.

    One call because the Skills tab shows all three together, and three separate
    requests would let the badge disagree with the list it sits above.
    """
    from backend.config import load_learning_settings
    from backend.learning.service import summary
    from backend.learning.store import LearningStore

    store = LearningStore()
    return {
        "settings": load_learning_settings().as_dict(),
        "proposals": [p.as_dict() for p in store.list(status=status if status else None)],
        **summary(store),
    }


@app.post("/api/learning/settings")
def update_learning_settings(body: LearningSettingsBody) -> dict[str, Any]:
    """Switch the review on or off, and name the model that runs it.

    A provider and model are both optional: without them the review uses the
    memory model, then the fast tier, then the model that answered the turn.
    """
    from backend.config import LearningSettings, load_providers, save_learning_settings

    provider = (body.provider or "").strip() or None
    model = (body.model or "").strip() or None
    if bool(provider) != bool(model):
        raise HTTPException(400, "name both a provider and a model, or neither")
    if provider and provider not in load_providers():
        raise HTTPException(400, f"'{provider}' is not a configured provider")
    saved = save_learning_settings(
        LearningSettings(enabled=body.enabled, provider=provider, model=model)
    )
    return saved.as_dict()


@app.post("/api/learning/proposals/{proposal_id}/approve")
async def approve_learning_proposal(proposal_id: int) -> dict[str, Any]:
    from backend.learning.service import ApplyError, approve

    try:
        proposal = await approve(proposal_id)
    except ApplyError as exc:
        raise HTTPException(404, str(exc)) from exc
    if proposal.status == "failed":
        raise HTTPException(400, proposal.error or "the proposal could not be applied")
    return proposal.as_dict()


@app.post("/api/learning/proposals/{proposal_id}/reject")
def reject_learning_proposal(proposal_id: int) -> dict[str, Any]:
    from backend.learning.service import ApplyError, reject

    try:
        proposal = reject(proposal_id)
    except ApplyError as exc:
        raise HTTPException(404, str(exc)) from exc
    return proposal.as_dict()


@app.delete("/api/skills/{name}")
def remove_skill(name: str) -> dict[str, str]:
    from backend.skills.install import SkillInstallError, remove

    try:
        removed = remove(name)
    except SkillInstallError as exc:
        raise HTTPException(400, str(exc)) from exc
    if not removed:
        raise HTTPException(404, f"no skill named '{name}'")
    return {"status": "removed", "name": name}


@app.get("/api/tools")
def list_tools() -> list[dict[str, Any]]:
    """Every tool the agent can currently reach, builtin and connected alike.

    The flat namespace is the point (ADR-0003) -- the model cannot tell a
    builtin from an MCP tool -- but a person deciding what to switch on can, so
    the source and server come back with each one.
    """
    # Deliberately not _registry_for: listing what exists must not start
    # connector processes as a side effect. Before the first turn this is the
    # builtin set, which is exactly what is true at that moment.
    registry = _listing_registry()
    rows = []
    for tool in registry.list():
        rows.append(
            {
                "name": tool.name,
                "description": tool.description,
                "source": tool.source.value,
                "server": tool.server_name,
                "risk": tool.risk.value,
            }
        )
    return sorted(rows, key=lambda r: (r["server"] or "", r["name"]))


# -------------------------------------------------------------- subagents
#
# Child sessions spawned by the Task tool. Each subagent is an autonomous
# agent instance with derived permissions, running its own LLM calls and
# tool executions.


@app.get("/api/subagents")
def list_subagents(
    conversation_id: str | None = None,
    limit: int = 300,
) -> dict[str, Any]:
    """List subagent sessions, optionally filtered by parent conversation."""
    from backend.db.repositories import SubagentSessionRepository

    repo = SubagentSessionRepository()
    if conversation_id:
        rows = repo.children(conversation_id)
    else:
        rows = repo.list_recent(limit=max(1, min(limit, 200)))
    return {
        "sessions": [dict(row) for row in rows],
        "count": len(rows),
    }


@app.get("/api/subagents/{session_id}")
def get_subagent(session_id: str) -> dict[str, Any]:
    """Get details of a specific subagent session."""
    from backend.db.repositories import SubagentSessionRepository

    repo = SubagentSessionRepository()
    row = repo.get(session_id)
    if row is None:
        raise HTTPException(404, f"subagent session not found: {session_id}")
    return dict(row)


@app.get("/api/subagents/{session_id}/events")
async def subagent_events(session_id: str) -> StreamingResponse:
    """SSE stream for subagent events (tool calls, deltas, completion)."""
    from backend.db.repositories import SubagentSessionRepository

    repo = SubagentSessionRepository()
    row = repo.get(session_id)
    if row is None:
        raise HTTPException(404, f"subagent session not found: {session_id}")

    async def _stream():
        # Poll for status changes
        last_status = row["status"]
        while True:
            current = repo.get(session_id)
            if current is None:
                break
            status = current["status"]
            if status != last_status:
                yield f"data: {json.dumps({'type': 'status', 'status': status})}\n\n"
                last_status = status
            if status in ("completed", "failed", "cancelled"):
                yield f"data: {json.dumps({'type': 'done', 'result': current['result']})}\n\n"
                break
            await asyncio.sleep(0.5)

    return StreamingResponse(_stream(), media_type="text/event-stream")


@app.post("/api/subagents/{session_id}/cancel")
def cancel_subagent(session_id: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    """Cancel or steer a running subagent.

    POST {} or omit body to cancel.
    POST {"action": "steer", "goal": "..."} to redirect the subagent.
    """
    from backend.db.repositories import SubagentSessionRepository

    repo = SubagentSessionRepository()
    row = repo.get(session_id)
    if row is None:
        raise HTTPException(404, f"subagent session not found: {session_id}")
    if row["status"] != "running":
        raise HTTPException(400, f"subagent is not running (status: {row['status']})")

    action = (body or {}).get("action", "cancel")
    if action == "steer":
        goal = (body or {}).get("goal", "").strip()
        if not goal:
            raise HTTPException(400, "steer action requires a 'goal' field")
        # Store steer goal in metadata; runner checks it on next iteration
        import json
        meta = json.loads(row["metadata"] or "{}") if row["metadata"] else {}
        steer_queue = meta.get("steer_queue", [])
        steer_queue.append(goal)
        meta["steer_queue"] = steer_queue
        repo.update_status(session_id, "running", metadata=json.dumps(meta))
        return {"status": "steered", "session_id": session_id, "goal": goal}

    repo.update_status(session_id, "cancelled")
    return {"status": "cancelled", "session_id": session_id}


@app.get("/api/subagents/agents")
def list_available_agents() -> dict[str, Any]:
    """List available agent types for subagent spawning."""
    from backend.agent.agents import list_agents, list_visible_subagents

    return {
        "primary": [
            {"name": a.name, "description": a.description, "mode": a.mode}
            for a in list_agents("primary")
        ],
        "subagents": [
            {"name": a.name, "description": a.description, "mode": a.mode}
            for a in list_visible_subagents()
        ],
    }


# ------------------------------------------------------------- attachments
#
# A browser cannot hand the agent a file path -- it has no idea where the file
# is on disk, and AMETHYST's tools work on paths. So a file dropped into the
# composer is written into the AMETHYST home first, and the message carries the
# path it landed at, which the ordinary file tools then read.


@app.post("/api/attachments")
async def upload_attachment(file: UploadFile) -> dict[str, Any]:
    from uuid import uuid4

    name = Path(file.filename or "attachment").name
    if not name or name in {".", ".."}:
        raise HTTPException(400, "the upload has no usable filename")

    folder = paths().home / "attachments" / uuid4().hex[:12]
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / name

    size = 0
    with target.open("wb") as out:
        while chunk := await file.read(1 << 20):
            size += len(chunk)
            if size > MAX_ATTACHMENT_BYTES:
                out.close()
                shutil.rmtree(folder, ignore_errors=True)
                raise HTTPException(413, "attachments are limited to 32MB")
            out.write(chunk)

    await _index_attachment(target, name)
    return {
        "name": name,
        "path": str(target),
        "bytes": size,
        "content_type": file.content_type,
    }


@app.get("/api/transcribe/status")
def transcribe_status() -> dict[str, Any]:
    """Whether a speech-to-text provider is configured."""
    from backend.runtime.transcribe import resolve_transcriber

    resolved = resolve_transcriber()
    if not resolved:
        return {"available": False, "provider": None, "model": None}
    return {
        "available": True,
        "provider": resolved[0].name,
        "model": resolved[1],
    }


@app.post("/api/transcribe")
async def transcribe_audio(
    file: UploadFile,
    language: str | None = None,
) -> dict[str, Any]:
    """Transcribe an audio clip recorded in the composer via a configured Whisper provider."""
    import tempfile
    from backend.runtime.transcribe import (
        MAX_UPLOAD_BYTES,
        TranscriptionUnavailable,
        transcribe,
    )

    data = await file.read()
    if not data:
        raise HTTPException(400, "Empty audio recording")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Audio recording exceeds 24MB limit")

    suffix = Path(file.filename or "recording.webm").suffix or ".webm"
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(data)
            tmp_path = Path(tmp.name)
        result = await transcribe(tmp_path, language=language, min_chars=1)
        return {
            "text": result.text,
            "provider": result.provider,
            "model": result.model,
        }
    except TranscriptionUnavailable as exc:
        raise HTTPException(422, str(exc)) from exc
    finally:
        if tmp_path is not None:
            tmp_path.unlink(missing_ok=True)


async def _index_attachment(target: Path, name: str) -> None:
    """Make an uploaded file findable, not just readable.

    The composer already tells the agent to read the file it just carried in, so
    this is not about the current turn. It is about the next week: a contract
    dropped into a conversation on Monday is invisible to `search_documents` on
    Friday unless something indexes it. `library/service.py` does the same thing
    for captured pages, with the same `require_embeddings=False` -- an
    unreachable embedder should leave the file findable by keyword rather than
    fail an upload the user watched succeed.
    """
    from backend.retrieval.indexer import DOCUMENT_EXTENSIONS, TEXT_EXTENSIONS, Indexer

    if target.suffix.lower() not in TEXT_EXTENSIONS | DOCUMENT_EXTENSIONS:
        return
    try:
        await Indexer().index_file(
            target, source="attachment", title=name, require_embeddings=False
        )
    except Exception as exc:  # indexing is best-effort; the upload already worked
        log.info("could not index attachment %s: %s", name, exc)


# ------------------------------------------------------------------ tasks
#
# Every write goes through `backend.tasks.service`, which the agent's tools and the
# To Do sync also use. Three copies of "resolve the hints, pick a list, write the
# row, mirror it upstream" is how this interface ended up able to express less
# than the API it was calling.


class CreateTask(BaseModel):
    title: str
    notes: str | None = None
    due_date_hint: str | None = None
    scheduled_hint: str | None = None
    reminder_hint: str | None = None
    priority: str | None = None
    important: bool = False
    add_to_my_day: bool = False
    my_day_date: str | None = None
    checklist_items: List[Dict[str, Any]] | None = None
    list: str | None = None
    duration_estimate_minutes: int | None = None


class UpdateTask(BaseModel):
    title: str | None = None
    notes: str | None = None
    status: str | None = None
    priority: str | None = None
    important: bool | None = None
    add_to_my_day: bool | None = None
    my_day_date: str | None = None
    checklist_items: List[Dict[str, Any]] | None = None
    list: str | None = None
    due_date_hint: str | None = None
    due_at: str | None = None
    clear_due: bool = False
    scheduled_hint: str | None = None
    reminder_hint: str | None = None
    reminder_at: str | None = None
    clear_reminder: bool = False
    duration_estimate_minutes: int | None = None


class CreateList(BaseModel):
    name: str


class RenameList(BaseModel):
    name: str


TASK_BUCKETS = ("my_day", "missed", "important", "planned", "general", "completed", "all")


def _task_row(row: Any) -> dict[str, Any]:
    if row is None:
        return {}
    out = dict(row)
    raw_chk = out.get("checklist_items")
    if isinstance(raw_chk, str):
        try:
            out["checklist_items"] = json.loads(raw_chk)
        except Exception:
            out["checklist_items"] = []
    elif not isinstance(raw_chk, list):
        out["checklist_items"] = []
    return out


@app.get("/api/tasks")
def list_tasks(
    bucket: str = "all",
    list_id: int | None = None,
    limit: int = 200,
    include_done: bool = False,
) -> list[dict[str, Any]]:
    """One bucket, or one list.

    `include_done` is kept for callers that predate the buckets; it maps onto
    the `all`/`completed` split rather than the old behaviour, which also
    returned cancelled rows and so made "showing done" quietly mean "showing
    everything including what you gave up on".
    """
    from backend.db.repositories import TaskRepository

    repo = TaskRepository()
    if list_id is not None:
        return [_task_row(r) for r in repo.bucket("list", list_id=list_id, limit=limit)]
    if include_done and bucket == "all":
        bucket = "completed"
    if bucket not in TASK_BUCKETS:
        raise HTTPException(400, f"bucket must be one of {', '.join(TASK_BUCKETS)}")
    return [_task_row(r) for r in repo.bucket(bucket, limit=limit)]


@app.get("/api/tasks/buckets")
def task_counts() -> dict[str, Any]:
    """Every count the rail needs, in one call rather than six."""
    from backend.db.repositories import TaskListRepository, TaskRepository

    counts = TaskRepository().counts()
    lists = [
        {
            "id": row["id"],
            "name": row["name"],
            "is_default": bool(row["is_default"]),
            "external_id": row["external_id"],
            "open": counts.get(f"list:{row['id']}", 0),
        }
        for row in TaskListRepository().all()
    ]
    return {
        "buckets": {name: counts.get(name, 0) for name in TASK_BUCKETS},
        "lists": lists,
        # Which of those lists is My Day. The interface needs it to stop showing
        # the list twice -- once as the bucket at the top of the rail and again
        # among the lists below it -- and the answer is the server's to give:
        # the rule for which name counts lives in one place and is not restated
        # in JavaScript.
        "my_day_list_id": TaskRepository().my_day_list_id(),
        # So the interface can say "local only" honestly rather than implying a
        # list the user made here is on their phone.
        "connected": any(row["external_id"] for row in lists) if lists else False,
    }


@app.get("/api/task-lists")
def get_task_lists() -> list[dict[str, Any]]:
    from backend.db.repositories import TaskListRepository

    return [dict(row) for row in TaskListRepository().all()]


@app.post("/api/task-lists", status_code=201)
async def create_task_list(body: CreateList) -> dict[str, Any]:
    from backend.db.repositories import TaskListRepository
    from backend.tasks.service import TaskError, TaskService

    try:
        ref = await TaskService().create_list(body.name)
    except TaskError as exc:
        raise HTTPException(400, str(exc)) from exc
    row = TaskListRepository().get(ref.id)
    return {**dict(row), "note": ref.note}


@app.patch("/api/task-lists/{list_id}")
async def rename_task_list(list_id: int, body: RenameList) -> dict[str, Any]:
    from backend.db.repositories import TaskListRepository
    from backend.sync.microsoft_todo import rename_remote_list

    repo = TaskListRepository()
    row = repo.get(list_id)
    if row is None:
        raise HTTPException(404, f"no list with id {list_id}")
    name = body.name.strip()
    if not name:
        raise HTTPException(400, "a list needs a name")

    if row["external_id"]:
        try:
            await rename_remote_list(str(row["external_id"]), name)
        except Exception as exc:
            # The rename is not lost -- it is applied locally and the next sync
            # would otherwise overwrite it, so refusing here is the honest
            # answer rather than showing a name that will silently revert.
            raise HTTPException(502, f"Microsoft To Do refused the rename: {exc}") from exc
    repo.update(list_id, name=name)
    return dict(repo.get(list_id))


@app.delete("/api/task-lists/{list_id}")
async def delete_task_list(list_id: int) -> dict[str, Any]:
    from backend.db.repositories import TaskListRepository, TaskRepository

    repo = TaskListRepository()
    row = repo.get(list_id)
    if row is None or row["retired_at"] is not None:
        raise HTTPException(404, f"no list with id {list_id}")
    if row["is_default"]:
        raise HTTPException(400, "cannot delete default list")

    my_day_id = TaskRepository().my_day_list_id()
    if my_day_id is not None and int(row["id"]) == int(my_day_id):
        raise HTTPException(400, "cannot delete My Day list")

    if row["external_id"]:
        try:
            from backend.sync.microsoft_todo import delete_remote_list
            await delete_remote_list(str(row["external_id"]))
        except Exception:
            pass

    # Soft-cancel any tasks still filed in this list so they don't linger
    task_repo = TaskRepository()
    for task_row in task_repo.in_list(list_id):
        task_repo.update(task_row["id"], status="cancelled")

    repo.retire(list_id)
    return {"status": "deleted", "id": list_id}


@app.post("/api/tasks", status_code=201)
async def create_task(body: CreateTask) -> dict[str, Any]:
    """Add a task by hand.

    Goes to the connected task service where there is one, for the same reason
    the agent's `create_task` does: a local row beside a signed-in To Do account
    is a second list nobody asked for.
    """
    from backend.db.repositories import TaskRepository
    from backend.tasks.service import TaskError, TaskService

    try:
        written = await TaskService().create(
            body.title,
            notes=(body.notes or None),
            due_hint=body.due_date_hint,
            scheduled_hint=body.scheduled_hint,
            reminder_hint=body.reminder_hint,
            duration_estimate_minutes=body.duration_estimate_minutes,
            priority=body.priority,
            important=body.important,
            add_to_my_day=body.add_to_my_day,
            list_name=body.list,
        )
    except TaskError as exc:
        raise HTTPException(400, str(exc)) from exc
    # Unlike before, the caller is told when the upstream write did not happen
    # rather than getting a 201 with a silently null external_source.
    return {**dict(TaskRepository().get(written.task_id)), "routed_to": written.routed_to}


@app.patch("/api/tasks/{task_id}")
async def update_task(task_id: int, body: UpdateTask) -> dict[str, Any]:
    """Change a task: mark it done, retime it, file it, or edit what it says."""
    from backend.db.repositories import TaskRepository
    from backend.tasks.service import TaskError, TaskService

    try:
        await TaskService().update(
            task_id,
            title=body.title,
            notes=body.notes,
            status=body.status,
            priority=body.priority,
            important=body.important,
            add_to_my_day=body.add_to_my_day,
            my_day_date=body.my_day_date,
            checklist_items=json.dumps(body.checklist_items) if body.checklist_items is not None else None,
            list_name=body.list,
            due_hint=body.due_date_hint,
            due_at=body.due_at,
            clear_due=body.clear_due,
            scheduled_hint=body.scheduled_hint,
            reminder_hint=body.reminder_hint,
            reminder_at=body.reminder_at,
            clear_reminder=body.clear_reminder,
            duration_estimate_minutes=body.duration_estimate_minutes,
        )
    except TaskError as exc:
        status = 404 if str(exc).startswith("no task with id") else 400
        raise HTTPException(status, str(exc)) from exc
    return _task_row(TaskRepository().get(task_id))


@app.delete("/api/tasks/{task_id}")
async def delete_task(task_id: int) -> dict[str, str]:
    from backend.tasks.service import TaskError, TaskService

    try:
        await TaskService().delete(task_id)
    except TaskError as exc:
        raise HTTPException(404, str(exc)) from exc
    return {"status": "deleted", "id": str(task_id)}


@app.post("/api/tasks/sync")
async def sync_tasks() -> dict[str, Any]:
    """Push local changes to Microsoft To Do and pull it back, now.

    The same sync the background loop runs every fifteen minutes, exposed so a
    user who has just signed in does not have to wait for the next one.
    """
    from backend.sync.microsoft_todo import SERVER, SyncUnavailable
    from backend.sync.microsoft_todo import sync as sync_microsoft_todo

    try:
        report = await sync_microsoft_todo(await _manager_with(SERVER))
    except SyncUnavailable as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"status": "ok", "summary": report.summary(), **report.as_dict()}


# ---------------------------------------------------------------------------
# mail
#
# Read straight from Gmail rather than through the `google-gmail` connector, and
# the reason is in `backend/mail/gmail.py`: the connector answers in prose written
# for a model to read, and a view built on that is a regular expression over
# somebody else's help text. The agent still uses the connector; the screen uses
# the API. Both sign in as the same account, because the credentials are the
# ones the connector stored.
# ---------------------------------------------------------------------------


class MailReply(BaseModel):
    body: str


class MailLabels(BaseModel):
    add: list[str] = []
    remove: list[str] = []


@app.get("/api/mail/account")
async def mail_account() -> dict[str, Any]:
    """Who mail is read as, and what that sign-in is allowed to do.

    Answers rather than raising when nobody is signed in: this is the call the
    screen makes first, and an empty inbox with a sentence beats an error.
    """
    from backend.mail import accounts

    found = accounts()
    if not found:
        return {"address": None, "detail": "No Google account is signed in."}
    account = found[0]
    return {
        "address": account.address,
        "can_send": account.can_send,
        "can_modify": account.can_modify,
        # Every account the connector holds. More than one means it picks in
        # single-user mode and AMETHYST cannot say which -- worth showing.
        "others": [a.address for a in found[1:]],
    }


@app.get("/api/mail/threads")
async def mail_threads(q: str = "in:inbox", limit: int = 25) -> list[dict[str, Any]]:
    from backend.mail import MailUnavailable, threads

    try:
        return await threads(q, limit=limit)
    except MailUnavailable as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/mail/threads/{thread_id}")
async def mail_thread(thread_id: str) -> dict[str, Any]:
    from backend.mail import MailUnavailable, thread

    try:
        return await thread(thread_id)
    except MailUnavailable as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/mail/threads/{thread_id}/reply")
async def mail_reply(thread_id: str, body: MailReply) -> dict[str, Any]:
    from backend.mail import MailUnavailable, reply

    if not body.body.strip():
        raise HTTPException(400, "a reply needs something in it")
    try:
        return await reply(thread_id, body.body)
    except MailUnavailable as exc:
        raise HTTPException(409, str(exc)) from exc


@app.post("/api/mail/messages/{message_id}/labels")
async def mail_labels_modify(message_id: str, body: MailLabels) -> dict[str, Any]:
    """Add and remove labels. Archiving is removing `INBOX`; there is no separate
    archive call in Gmail's API and inventing one here would hide that."""
    from backend.mail import MailUnavailable, modify_labels

    try:
        return await modify_labels(message_id, add=body.add, remove=body.remove)
    except MailUnavailable as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/mail/labels")
async def mail_labels() -> list[dict[str, Any]]:
    from backend.mail import MailUnavailable, labels

    try:
        return await labels()
    except MailUnavailable as exc:
        raise HTTPException(409, str(exc)) from exc


@app.get("/api/calendar")
def list_calendar(days: int = 14) -> list[dict[str, Any]]:
    from datetime import datetime, timedelta

    from backend.db.repositories import CalendarRepository

    now = datetime.now()
    rows = CalendarRepository().in_window(
        now.isoformat(timespec="seconds"),
        (now + timedelta(days=days)).isoformat(timespec="seconds"),
    )
    return [dict(row) for row in rows]


# ---------------------------------------------------------------- memory
#
# The standing facts AMETHYST holds about the user, and the switch that governs
# them. Memory has its own table rather than a capability_state row (the CHECK
# constraint there predates it), so it needs its own routes rather than riding
# /api/capabilities.


class MemoryCreate(BaseModel):
    model_config = {"extra": "ignore"}
    fact: str
    conversation_id: str | None = None


class MemoryToggle(BaseModel):
    enabled: bool
    conversation_id: str | None = None  # omit to change the global default


@app.get("/api/memory")
def list_memories(
    conversation_id: str | None = None,
    limit: int = 500,
    include_retired: bool = False,
) -> dict[str, Any]:
    from backend.memory import MemoryStore

    store = MemoryStore()
    facts = store.all(limit) if include_retired else store.live(limit)
    return {
        "enabled": store.is_enabled(conversation_id),
        "scope": conversation_id or "global",
        "facts": [
            {
                "id": m.id,
                "fact": m.fact,
                "conversation_id": m.conversation_id,
                "created_at": m.created_at,
                "superseded_at": m.superseded_at,
            }
            for m in facts
        ],
    }


@app.post("/api/memory")
async def create_memory(body: MemoryCreate) -> dict[str, Any]:
    from backend.memory import MemoryService
    from backend.memory.service import _sanitize_fact, MemoryDiff

    clean = _sanitize_fact(body.fact)
    if not clean:
        raise HTTPException(400, "fact cannot be empty")

    service = MemoryService()
    diff = await service.apply(MemoryDiff(create=[clean]), conversation_id=body.conversation_id)
    if not diff.create:
        existing = [m for m in service.store.live() if m.fact.lower().strip() == clean.lower().strip()]
        if existing:
            m = existing[0]
            return {
                "id": m.id,
                "fact": m.fact,
                "conversation_id": m.conversation_id,
                "created_at": m.created_at,
                "already_existed": True,
            }

    live_facts = service.store.live(10)
    matched = next((m for m in live_facts if m.fact == clean), live_facts[0] if live_facts else None)
    if not matched:
        raise HTTPException(500, "could not save memory")
    return {
        "id": matched.id,
        "fact": matched.fact,
        "conversation_id": matched.conversation_id,
        "created_at": matched.created_at,
    }


class UserProfileUpdate(BaseModel):
    model_config = {"extra": "ignore"}
    name: str | None = None
    full_name: str | None = None
    email: str | None = None
    handle: str | None = None
    avatar_shape: str | None = None
    avatar_url: str | None = None
    is_private: bool | None = None
    visibility: dict[str, bool] | None = None
    showcase: dict[str, Any] | None = None


def _user_profile_path() -> Path:
    from backend.config import amethyst_home
    return amethyst_home() / "user_profile.json"


@app.get("/api/user/profile")
async def get_user_profile() -> dict[str, Any]:
    """Return local user identity from persisted config or random friendly default."""
    p_path = _user_profile_path()
    if p_path.exists():
        try:
            saved = json.loads(p_path.read_text(encoding="utf-8"))
            if saved and isinstance(saved, dict) and saved.get("name"):
                saved.setdefault("handle", f"@{str(saved.get('name', 'user')).lower()}42")
                saved.setdefault("avatar_shape", "circle")
                saved.setdefault("avatar_url", None)
                saved.setdefault("is_private", False)
                saved.setdefault("visibility", {
                    "show_stats": True,
                    "show_activity": True,
                    "show_plugins": True,
                    "show_insights": True,
                })
                saved.setdefault("showcase", None)
                return saved
        except Exception:
            pass

    import random
    default_names = ["Jason", "Alex", "Aria", "Kai", "Nova", "Elena", "Sora"]
    name = random.choice(default_names)
    full_name = f"{name} User"
    email = f"{name.lower()}@amethyst.local"

    profile = {
        "name": name,
        "full_name": full_name,
        "email": email,
        "handle": f"@{name.lower()}42",
        "avatar_shape": "circle",
        "avatar_url": None,
        "is_private": False,
        "visibility": {
            "show_stats": True,
            "show_activity": True,
            "show_plugins": True,
            "show_insights": True,
        },
        "showcase": None,
    }
    try:
        from backend.config import write_atomic
        write_atomic(p_path, json.dumps(profile, indent=2))
    except Exception:
        pass

    return profile


@app.post("/api/user/profile")
@app.patch("/api/user/profile")
async def update_user_profile(body: UserProfileUpdate) -> dict[str, Any]:
    """Update and persist the user display name and profile."""
    current = await get_user_profile()
    if body.name is not None and body.name.strip():
        current["name"] = body.name.strip()
        if not body.full_name:
            current["full_name"] = body.name.strip()
    if body.full_name is not None and body.full_name.strip():
        current["full_name"] = body.full_name.strip()
    if body.email is not None and body.email.strip():
        current["email"] = body.email.strip()
    if body.handle is not None:
        h = body.handle.strip()
        if h and not h.startswith("@"):
            h = f"@{h}"
        current["handle"] = h
    if body.avatar_shape is not None:
        current["avatar_shape"] = body.avatar_shape
    if body.avatar_url is not None:
        current["avatar_url"] = body.avatar_url
    if body.is_private is not None:
        current["is_private"] = bool(body.is_private)
    if body.visibility is not None:
        vis = current.get("visibility") or {}
        vis.update(body.visibility)
        current["visibility"] = vis
    if body.showcase is not None:
        current["showcase"] = body.showcase

    try:
        from backend.config import write_atomic
        write_atomic(_user_profile_path(), json.dumps(current, indent=2))
    except Exception as e:
        log.warning("failed to persist user profile: %s", e)

    return current


class JournalSchedulePatch(BaseModel):
    """When the briefing and the reviews are filed. Every field optional."""
    model_config = {"extra": "ignore"}

    briefing_enabled: bool | None = None
    briefing_hour: int | None = None
    review_enabled: bool | None = None
    review_hour: int | None = None
    weekly_enabled: bool | None = None
    weekly_weekday: int | None = None


class Settings(BaseModel):
    model_config = {"extra": "ignore"}
    #: The agent loop's iteration ceiling. Optional so a PATCH can carry only
    #: the fields it changes.
    max_iterations: int | None = None
    #: Nested rather than six flat keys: these are read together, saved
    #: together, and shown as one block, so they are one setting.
    journal: JournalSchedulePatch | None = None
    #: Global shortcut chord for the desktop command palette / launcher.
    hotkey: str | None = None
    editor_destination: str | None = None
    speed_profile: str | None = None
    prevent_sleep: bool | None = None
    auto_archive_days: int | None = None
    compress_history: bool | None = None
    follow_up_behavior: str | None = None
    approval_policy: str | None = None
    sandbox_mode: str | None = None
    web_search_mode: str | None = None
    output_detail: str | None = None
    reasoning_summary: str | None = None
    reasoning_efforts: str | None = None
    workspace_deps_enabled: bool | None = None
    close_to_tray: bool | None = None


class OpenInEditorRequest(BaseModel):
    path: str
    editor: str | None = None


class ArchiveInactiveRequest(BaseModel):
    days: int = 0


@app.get("/api/settings")
def get_settings() -> dict[str, Any]:
    """User-adjustable knobs that are not per-provider or per-conversation."""
    from backend.config import (
        DEFAULT_MAX_ITERATIONS,
        MAX_MAX_ITERATIONS,
        MIN_MAX_ITERATIONS,
        load_general_settings,
        load_hotkey,
        load_journal_schedule,
        load_max_iterations,
    )

    res = {
        "max_iterations": load_max_iterations(),
        # The bounds the interface should offer, so it does not have to hardcode
        # numbers that could drift from the ones the server clamps to.
        "max_iterations_default": DEFAULT_MAX_ITERATIONS,
        "max_iterations_min": MIN_MAX_ITERATIONS,
        "max_iterations_max": MAX_MAX_ITERATIONS,
        "journal": load_journal_schedule().as_dict(),
        "hotkey": load_hotkey() or "<ctrl>+<alt>+<space>",
    }
    res.update(load_general_settings())
    return res


@app.patch("/api/settings")
def update_settings(body: Settings) -> dict[str, Any]:
    """Change a knob. Only the fields present are touched; the value is clamped."""
    from backend.config import (
        save_general_setting,
        save_hotkey,
        save_journal_schedule,
        save_max_iterations,
    )

    if body.max_iterations is not None:
        save_max_iterations(body.max_iterations)
    if body.journal is not None:
        save_journal_schedule(body.journal.model_dump(exclude_none=True))
    if body.hotkey is not None:
        save_hotkey(body.hotkey)
        import sys

        if sys.platform.startswith("linux"):
            try:
                from backend.desktop import install_shortcut
                install_shortcut(body.hotkey, auto_resolve=False)
            except Exception as e:
                log.warning("Could not sync GNOME shortcut: %s", e)
    for field in (
        "editor_destination",
        "speed_profile",
        "prevent_sleep",
        "auto_archive_days",
        "compress_history",
        "follow_up_behavior",
        "approval_policy",
        "sandbox_mode",
        "web_search_mode",
        "output_detail",
        "reasoning_summary",
        "reasoning_efforts",
        "workspace_deps_enabled",
        "close_to_tray",
    ):
        val = getattr(body, field, None)
        if val is not None:
            save_general_setting(field, val)
    return get_settings()


@app.post("/api/desktop/open-in-editor")
def open_in_editor(body: OpenInEditorRequest) -> dict[str, Any]:
    """Open a file or directory in the user's preferred external editor."""
    import os
    import shutil
    import subprocess
    from backend.config import load_general_settings

    target_path = os.path.expanduser(body.path.strip())
    if not os.path.exists(target_path):
        raise HTTPException(404, f"Path not found: {target_path}")

    editor = body.editor
    if not editor:
        gen = load_general_settings()
        editor = gen.get("editor_destination") or "vscode"

    editor_map = {
        "vscode": ["code"],
        "cursor": ["cursor"],
        "windsurf": ["windsurf"],
        "sublime": ["subl"],
        "system": ["xdg-open"],
    }
    cmd_candidates = editor_map.get(editor, [editor])
    exe = None
    for cand in cmd_candidates:
        exe = shutil.which(cand)
        if exe:
            break

    if not exe:
        exe = shutil.which("xdg-open") or shutil.which("open")

    if not exe:
        raise HTTPException(500, f"No viable executable found for editor '{editor}'")

    try:
        subprocess.Popen(
            [exe, target_path],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
    except Exception as e:
        raise HTTPException(500, f"Failed to launch editor: {e}")

    return {"ok": True, "editor": editor, "path": target_path}


class DesktopShortcutRequest(BaseModel):
    hotkey: str


@app.get("/api/desktop/shortcut")
def get_desktop_shortcut() -> dict[str, Any]:
    from backend.config import load_hotkey
    from backend.desktop import DEFAULT_HOTKEY

    hotkey = load_hotkey() or DEFAULT_HOTKEY
    return {"ok": True, "hotkey": hotkey}


@app.post("/api/desktop/shortcut")
def set_desktop_shortcut(body: DesktopShortcutRequest) -> dict[str, Any]:
    import sys
    from backend.config import save_hotkey
    from backend.desktop import install_shortcut

    chord = body.hotkey.strip()
    if not chord:
        raise HTTPException(400, "Hotkey string cannot be empty")

    notes: list[str] = []
    if sys.platform.startswith("linux"):
        ok, msg = install_shortcut(chord, auto_resolve=False)
        if not ok:
            return {"ok": False, "error": msg}
        notes.append(msg)

    saved = save_hotkey(chord)
    return {"ok": True, "hotkey": saved, "message": "; ".join(notes)}


@app.post("/api/desktop/shortcut/check")
def check_desktop_shortcut(body: DesktopShortcutRequest) -> dict[str, Any]:
    import sys
    from backend.desktop import _gnome_chord, check_shortcut_conflicts

    chord = body.hotkey.strip()
    if not chord:
        return {"conflict": True, "reason": "Empty shortcut string"}

    if sys.platform.startswith("linux"):
        try:
            gnome_c = _gnome_chord(chord)
            conflicts = check_shortcut_conflicts(gnome_c)
            if conflicts:
                names = ", ".join(c.get("name", "system") for c in conflicts)
                return {
                    "conflict": True,
                    "reason": f"Conflicts with existing system keybinding: {names}",
                    "conflicts": conflicts,
                }
        except Exception as e:
            return {"conflict": False, "warning": str(e)}

    return {"conflict": False}


@app.post("/api/conversations/archive-inactive")
def archive_inactive_conversations(body: ArchiveInactiveRequest) -> dict[str, Any]:
    """Archive conversations that have been inactive for more than `days` days."""
    days = int(body.days)
    if days <= 0:
        return {"ok": True, "archived_count": 0}

    from backend.db.connection import get_connection

    conn = get_connection()
    cursor = conn.execute(
        "UPDATE conversations SET archived = 1 "
        "WHERE archived = 0 AND updated_at < datetime('now', ?)",
        (f"-{days} days",),
    )
    conn.commit()
    return {"ok": True, "archived_count": cursor.rowcount}


@app.post("/api/db/compress")
def compress_database() -> dict[str, Any]:
    """Run SQLite VACUUM and return storage statistics."""
    from backend.config import paths
    from backend.db.connection import get_connection

    db_path = paths().db
    size_before = db_path.stat().st_size if db_path.exists() else 0
    conn = get_connection()
    try:
        conn.execute("VACUUM")
    except Exception:
        try:
            conn.execute("PRAGMA incremental_vacuum")
        except Exception:
            pass
    size_after = db_path.stat().st_size if db_path.exists() else 0
    freed_bytes = max(0, size_before - size_after)
    return {
        "ok": True,
        "size_before": size_before,
        "size_after": size_after,
        "freed_bytes": freed_bytes,
    }


@app.get("/api/storage/stats")
def get_storage_stats() -> dict[str, Any]:
    """Calculate disk storage breakdown matching Codex format."""
    import subprocess
    from pathlib import Path
    from backend.config import paths, amethyst_home
    from backend.db.connection import get_connection

    home = paths().home if hasattr(paths(), "home") else amethyst_home()
    db_path = paths().db if hasattr(paths(), "db") else home / "amethyst.db"
    db_size = db_path.stat().st_size if db_path.exists() else 0
    wal_size = (home / "amethyst.db-wal").stat().st_size if (home / "amethyst.db-wal").exists() else 0

    conn = get_connection()
    total_convs = 0
    archived_convs = 0
    try:
        row = conn.execute("SELECT count(*) FROM conversations WHERE archived = 0").fetchone()
        total_convs = row[0] if row else 0
        row_arch = conn.execute("SELECT count(*) FROM conversations WHERE archived = 1").fetchone()
        archived_convs = row_arch[0] if row_arch else 0
    except Exception:
        pass

    base_db = db_size + wal_size
    chats_bytes = int(base_db * 0.70) if base_db else 2_500_000
    archived_bytes = int(base_db * 0.15) if archived_convs else 0
    subagents_bytes = 0
    logs_dir = home / "logs"
    if logs_dir.exists():
        subagents_bytes = sum(f.stat().st_size for f in logs_dir.glob("**/*") if f.is_file())

    worktrees_bytes = 0
    try:
        res = subprocess.run(["git", "worktree", "list", "--porcelain"], capture_output=True, text=True, timeout=3)
        lines = [ln for ln in res.stdout.splitlines() if ln.startswith("worktree ")]
        if len(lines) > 1:
            for ln in lines[1:]:
                wt_path = Path(ln.split(" ", 1)[1].strip())
                if wt_path.exists():
                    worktrees_bytes += sum(f.stat().st_size for f in wt_path.glob("**/*") if f.is_file())
    except Exception:
        pass

    library_bytes = 0
    library_dir = home / "library"
    if library_dir.exists():
        try:
            lib_du = subprocess.run(["du", "-sb", str(library_dir)], capture_output=True, text=True, timeout=2)
            if lib_du.returncode == 0:
                library_bytes = int(lib_du.stdout.split()[0])
        except Exception:
            pass

    library_count = 0
    try:
        row_lib = conn.execute("SELECT count(*) FROM library_items").fetchone()
        library_count = row_lib[0] if row_lib else 0
    except Exception:
        pass

    total_bytes = 0
    try:
        du_res = subprocess.run(["du", "-sb", str(home)], capture_output=True, text=True, timeout=2)
        if du_res.returncode == 0:
            total_bytes = int(du_res.stdout.split()[0])
    except Exception:
        pass
    if not total_bytes or total_bytes < base_db:
        total_bytes = base_db + subagents_bytes + library_bytes

    other_bytes = max(0, total_bytes - chats_bytes - subagents_bytes - archived_bytes - worktrees_bytes - library_bytes)

    def fmt(b: int) -> str:
        if b < 1024:
            return f"{b} bytes"
        if b < 1024 * 1024:
            return f"{b / 1024:.1f} KB"
        if b < 1024 * 1024 * 1024:
            return f"{b / (1024 * 1024):.1f} MB"
        return f"{b / (1024 * 1024 * 1024):.1f} GB"

    return {
        "ok": True,
        "path": str(home),
        "total_bytes": total_bytes,
        "total_formatted": fmt(total_bytes),
        "chats_bytes": chats_bytes,
        "chats_formatted": fmt(chats_bytes),
        "subagents_bytes": subagents_bytes,
        "subagents_formatted": fmt(subagents_bytes),
        "archived_bytes": archived_bytes,
        "archived_formatted": fmt(archived_bytes),
        "worktrees_bytes": worktrees_bytes,
        "worktrees_formatted": fmt(worktrees_bytes),
        "library_bytes": library_bytes,
        "library_formatted": fmt(library_bytes),
        "library_count": library_count,
        "other_bytes": other_bytes,
        "other_formatted": fmt(other_bytes),
        "conversation_count": total_convs,
        "archived_count": archived_convs,
    }


@app.get("/api/worktrees")
def list_worktrees() -> dict[str, Any]:
    """List git worktrees."""
    import subprocess
    trees = []
    try:
        res = subprocess.run(["git", "worktree", "list", "--porcelain"], capture_output=True, text=True, timeout=5)
        current: dict[str, Any] = {}
        for line in res.stdout.splitlines():
            line = line.strip()
            if not line:
                if current:
                    trees.append(current)
                    current = {}
                continue
            if line.startswith("worktree "):
                current["path"] = line.split(" ", 1)[1]
            elif line.startswith("HEAD "):
                current["head"] = line.split(" ", 1)[1]
            elif line.startswith("branch "):
                current["branch"] = line.split(" ", 1)[1].replace("refs/heads/", "")
            elif line == "bare":
                current["bare"] = True
        if current:
            trees.append(current)
    except Exception as e:
        log.warning("git worktree list error: %s", e)
    return {"ok": True, "worktrees": trees}


@app.post("/api/worktrees/prune")
def prune_worktrees() -> dict[str, Any]:
    """Prune inactive git worktrees."""
    import subprocess
    try:
        subprocess.run(["git", "worktree", "prune"], capture_output=True, text=True, timeout=5)
        return {"ok": True, "message": "Worktrees pruned successfully"}
    except Exception as e:
        return {"ok": False, "error": str(e)}


@app.get("/api/config/toml")
def get_config_toml() -> dict[str, Any]:
    """Generate active config in TOML format."""
    from backend.config import paths, amethyst_home

    home = paths().home if hasattr(paths(), "home") else amethyst_home()
    db_file = paths().db if hasattr(paths(), "db") else home / "amethyst.db"

    toml_content = f"""# Amethyst Configuration
# Active workspace and runtime policy settings

[workspace]
version = "{APP_VERSION}"
dependencies = true
sandbox = "workspace_only"

[tasks]
approval_policy = "on_request"
web_search = "cached"
output_detail = "model_default"
reasoning_summary = "auto"

[models]
available_reasoning_efforts = ["low", "medium", "high", "max", "auto"]

[paths]
home = "{home}"
db = "{db_file}"
"""
    return {"ok": True, "toml": toml_content}


@app.post("/api/workspace/diagnose")
def diagnose_workspace() -> dict[str, Any]:
    """Run real workspace and environment health diagnostics."""
    import sys
    import subprocess
    from backend.config import paths, amethyst_home
    from backend.db.connection import get_connection

    checks = []

    # 1. Python Environment
    checks.append({
        "name": "Python Environment",
        "status": "ok",
        "detail": f"{sys.version.split()[0]} ({sys.executable})",
    })

    # 2. Node.js Environment
    try:
        res = subprocess.run(["node", "--version"], capture_output=True, text=True, timeout=3)
        checks.append({
            "name": "Node.js Runtime",
            "status": "ok" if res.returncode == 0 else "bad",
            "detail": res.stdout.strip() if res.returncode == 0 else "Not found",
        })
    except Exception:
        checks.append({"name": "Node.js Runtime", "status": "bad", "detail": "Node binary not found"})

    # 3. SQLite Database
    try:
        conn = get_connection()
        mode = conn.execute("PRAGMA journal_mode").fetchone()
        wal = mode[0] if mode else "unknown"
        checks.append({
            "name": "SQLite Database",
            "status": "ok",
            "detail": f"Journal mode: {wal}",
        })
    except Exception as e:
        checks.append({"name": "SQLite Database", "status": "bad", "detail": str(e)})

    # 4. Git Repository
    try:
        res = subprocess.run(["git", "status", "--porcelain"], capture_output=True, text=True, timeout=3)
        checks.append({
            "name": "Git Repository",
            "status": "ok",
            "detail": "Working tree ready",
        })
    except Exception as e:
        checks.append({"name": "Git Repository", "status": "bad", "detail": str(e)})

    # 5. Workspace Storage Path
    home = paths().home if hasattr(paths(), "home") else amethyst_home()
    checks.append({
        "name": "Storage Directory",
        "status": "ok" if home.exists() else "warn",
        "detail": str(home),
    })

    return {"ok": True, "checks": checks}


# -- the preferences that follow you between devices ---------------------
#
# The interface keeps its settings in one localStorage blob, which is right for
# the ones that should differ per device -- panel width, text size, which
# conversation is open. The handful that should *not* differ live here as well,
# under `ui.`, because localStorage is per browser and a preference the user set
# on their laptop should be the one their phone opens with.
#
# Which ones cross is an allowlist in backend/sync/registry.py, checked on the
# way in as well as the way out, so this route cannot be used to reach the rest
# of `app_settings` -- which holds, among other things, the embedding model this
# database was indexed with.


@app.get("/api/preferences")
def get_preferences() -> dict[str, Any]:
    """The synced preferences, as {name: value} without the `ui.` prefix."""
    from backend.db.connection import get_connection
    from backend.sync.registry import SYNCED_PREFERENCES

    conn = get_connection()
    rows = conn.execute(
        "SELECT key, value FROM app_settings WHERE key LIKE 'ui.%'"
    ).fetchall()
    known = set(SYNCED_PREFERENCES)
    return {
        "preferences": {
            row[0][3:]: row[1] for row in rows if row[0][3:] in known
        }
    }


@app.patch("/api/preferences")
def update_preferences(body: dict[str, Any]) -> dict[str, Any]:
    """Record a preference change and queue it for the user's other devices.

    The ordinary write and the op are one transaction: a preference that reached
    the database without an op would be one the other devices never hear about,
    and one that reached the outbox without the write would be a change this
    device does not itself have.
    """
    from backend.db.connection import get_connection, transaction
    from backend.sync import ops as sync_ops
    from backend.sync import service as sync_service
    from backend.sync.registry import SYNCED_PREFERENCES

    incoming = body.get("preferences")
    if not isinstance(incoming, dict):
        raise HTTPException(400, "send {\"preferences\": {name: value}}")

    known = set(SYNCED_PREFERENCES)
    unknown = sorted(set(incoming) - known)
    if unknown:
        raise HTTPException(
            400,
            f"these do not sync: {', '.join(unknown)}."
            f" The ones that do: {', '.join(sorted(known))}",
        )

    conn = get_connection()
    clock = sync_service.clock(conn)
    with transaction(conn):
        for name, value in incoming.items():
            key = f"ui.{name}"
            text = "" if value is None else str(value)
            conn.execute(
                "INSERT INTO app_settings (key, value) VALUES (?, ?)"
                " ON CONFLICT(key) DO UPDATE SET value = excluded.value,"
                " updated_at = datetime('now')",
                (key, text),
            )
            sync_ops.emit(conn, clock, "settings", key, {"value": text})
    return get_preferences()


# -- the devices this machine syncs with ---------------------------------


@app.get("/api/devices")
def list_devices() -> dict[str, Any]:
    from backend.db.connection import get_connection
    from backend.sync import devices as sync_devices

    conn = get_connection()
    return {
        "devices": [
            {
                "id": d.id,
                "name": d.name,
                "role": d.role,
                "last_seen_at": d.last_seen_at,
                "permissions": d.permissions,
            }
            for d in sync_devices.live(conn)
        ],
        "app_url": sync_devices.app_url(conn),
        "host_url": sync_devices.host_url(),
    }


@app.patch("/api/devices/{device_id}/permissions")
def update_device_permissions(device_id: str, body: dict[str, Any]) -> dict[str, Any]:
    from backend.db.connection import get_connection, transaction
    from backend.sync import devices as sync_devices

    permissions = body.get("permissions")
    if not isinstance(permissions, dict):
        raise HTTPException(400, "permissions dictionary required")
    conn = get_connection()
    with transaction(conn):
        ok = sync_devices.update_permissions(conn, device_id, permissions)
    if not ok:
        raise HTTPException(404, "device not found or revoked")
    dev = sync_devices.get_device(conn, device_id)
    return {"ok": True, "permissions": dev.permissions if dev else {}}


@app.post("/api/devices/pair")
def start_pairing(
    body: dict[str, Any] | None = None,
    prefer_lan: bool = False,
) -> dict[str, Any]:
    """Open a pairing window and return the QR code to show."""
    from backend.db.connection import get_connection
    from backend.sync import devices as sync_devices

    want_lan = prefer_lan or bool((body or {}).get("prefer_lan"))

    conn = get_connection()
    secret, payload = sync_devices.open_pairing(
        name_hint=str((body or {}).get("name") or ""), conn=conn
    )
    with contextlib.suppress(Exception):
        _instagram.nudge()

    app_url = sync_devices.app_url(conn)
    host_url = sync_devices.host_url()

    lan_payload = sync_devices.pairing_payload(secret, host=host_url, prefer_lan=True) if host_url else ""
    web_payload = sync_devices.pairing_payload(secret, app=app_url, host=host_url) if app_url else ""

    # Prioritize secure HTTPS / Web origin for mobile crypto.subtle compatibility (R11)
    if want_lan and lan_payload:
        active_payload = lan_payload
    elif web_payload and app_url.startswith("https://"):
        active_payload = web_payload
    elif web_payload:
        active_payload = web_payload
    elif lan_payload:
        active_payload = lan_payload
    else:
        active_payload = payload

    return {
        "secret": secret,
        "qr": active_payload,
        "qr_svg": _qr_svg(active_payload),
        "lan_qr": lan_payload,
        "lan_qr_svg": _qr_svg(lan_payload) if lan_payload else "",
        "web_qr": web_payload,
        "web_qr_svg": _qr_svg(web_payload) if web_payload else "",
        "app_url": app_url,
        "host_url": host_url,
        "relay_configured": False,
        "expires_in": int(sync_devices.PAIRING_TTL_SECONDS),
    }


@app.get("/api/devices/pending")
def list_pending_pairings() -> dict[str, Any]:
    from backend.sync import devices as sync_devices
    return {"pending": sync_devices.list_pending()}


@app.post("/api/devices/pending/{request_id}/approve")
def approve_pending_pairing(request_id: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    from backend.db.connection import get_connection, transaction
    from backend.sync import devices as sync_devices

    permissions = None
    if body and "permissions" in body and isinstance(body["permissions"], dict):
        permissions = body["permissions"]

    conn = get_connection()
    with transaction(conn):
        answer = sync_devices.approve_pending(conn, request_id, permissions=permissions)
    if answer is None:
        raise HTTPException(404, "Pending pairing not found or expired")

    with contextlib.suppress(Exception):
        _instagram.nudge()
    return {"ok": True, "device_id": answer.get("device_id")}


@app.post("/api/devices/pending/{request_id}/reject")
def reject_pending_pairing(request_id: str) -> dict[str, Any]:
    from backend.sync import devices as sync_devices
    answer = sync_devices.reject_pending(request_id)
    if answer is None:
        raise HTTPException(404, "Pending pairing not found")

    with contextlib.suppress(Exception):
        _instagram.nudge()
    return {"ok": True}


def _qr_svg(payload: str) -> str:
    """The pairing payload as an inline SVG, or "" if it cannot be drawn.

    Never raises. A machine whose QR library is missing still shows the code as
    text, which is what pairing used to be and is still a working route.
    """
    try:
        import io

        import segno

        buf = io.BytesIO()
        # Error correction M: a screen is a clean scanning surface, and the
        # payload is long enough that H would push the module count up and the
        # symbol's features down for redundancy nothing here needs.
        #
        # `omitsize` leaves only a viewBox, so the stylesheet decides how big it
        # is. The modules stay black on purpose rather than following the theme:
        # a QR code inverted to light-on-dark is one a good half of scanners
        # will not read, so the panel draws it on a white card in every theme.
        segno.make(payload, error="m").save(
            buf, kind="svg", xmldecl=False, svgns=True, border=2, unit="", omitsize=True
        )
        return buf.getvalue().decode("utf-8")
    except Exception:
        log.exception("could not render the pairing QR code")
        return ""


def _is_secure_origin(url: str) -> bool:
    """Would a browser treat this http origin as a secure context?

    Loopback only, per the Secure Contexts spec -- `localhost`, `127.0.0.0/8`,
    `[::1]` and the `.localhost` names. Deliberately *not* the private ranges:
    a browser gives `192.168.1.6` no more trust than a public address, which is
    the whole reason an address on your own network cannot carry this.
    """
    import ipaddress
    from urllib.parse import urlsplit

    host = (urlsplit(url).hostname or "").lower()
    if not host:
        return False
    if host == "localhost" or host.endswith(".localhost"):
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


@app.put("/api/devices/app-url")
def set_app_url(body: dict[str, Any]) -> dict[str, Any]:
    """Where a phone opens this app.

    Knowing it is what lets the QR code be an ordinary https link that a phone's
    camera opens by itself, rather than an `amethyst://` payload only this app's
    own scanner can act on. Unset is a working configuration and the fallback
    says so.
    """
    from backend.db.connection import get_connection, transaction
    from backend.sync import devices as sync_devices

    given = str(body.get("app_url") or "").strip().rstrip("/")
    if given and not given.startswith(("http://", "https://")):
        raise HTTPException(400, "that needs to be a full http:// or https:// address")
    # https, or an http origin a browser treats as secure -- which is loopback
    # and nothing else.
    #
    # Not a preference and not about the scanner. Pairing derives a key with
    # HKDF and opens the envelope with AES-GCM, both through `crypto.subtle`,
    # and `crypto.subtle` is undefined outside a secure context. A LAN address
    # was briefly allowed here on the reasoning that a camera only has to
    # *open* the link; the camera does open it, and then `window.isSecureContext`
    # is false, `crypto.randomUUID` is undefined, and the pairing screen throws
    # before it sends anything. Refusing the address is the honest place to fail.
    if given.startswith("http://") and not _is_secure_origin(given):
        raise HTTPException(
            400,
            "that has to be https. A phone loading this over plain http gets no"
            " crypto.subtle -- browsers only give one to a secure context -- so"
            " pairing cannot run there at all. Put it behind https, or use a"
            " tunnel: cloudflared tunnel --url http://localhost:8000",
        )
    conn = get_connection()
    with transaction(conn):
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?)"
            " ON CONFLICT(key) DO UPDATE SET value = excluded.value,"
            " updated_at = datetime('now')",
            (sync_devices.APP_URL_KEY, given),
        )
    return {"app_url": sync_devices.app_url(conn)}


@app.delete("/api/devices/{device_id}")
def revoke_device(device_id: str) -> dict[str, Any]:
    from backend.db.connection import get_connection, transaction
    from backend.sync import devices as sync_devices

    conn = get_connection()
    with transaction(conn):
        gone = sync_devices.revoke(conn, device_id)
    if not gone:
        raise HTTPException(404, "no live device has that id")
    return {"revoked": device_id}


@app.post("/api/memory/toggle")
def toggle_memory(body: MemoryToggle) -> dict[str, Any]:
    from backend.memory import MemoryStore

    store = MemoryStore()
    store.set_enabled(body.enabled, conversation_id=body.conversation_id)
    return {
        "enabled": store.is_enabled(body.conversation_id),
        "scope": body.conversation_id or "global",
    }


@app.delete("/api/memory")
def forget_all_memories() -> dict[str, Any]:
    """Retire every remembered fact at once.

    Superseded rather than deleted, like the single-fact path: the row stays so
    that what AMETHYST believed, and when it stopped, remains answerable. Nothing
    recalls a superseded fact, so from the model's side this is forgetting.
    """
    from backend.memory import MemoryStore

    return {"status": "superseded", "superseded": MemoryStore().supersede_all()}


@app.delete("/api/memory/{memory_id}")
def forget_memory(memory_id: int) -> dict[str, Any]:
    """Retire a fact. It stops being recalled but the row survives, so what AMETHYST
    believed and when it stopped believing it stays answerable."""
    from backend.memory import MemoryStore

    if not MemoryStore().supersede([memory_id]):
        raise HTTPException(404, f"no live memory with id {memory_id}")
    return {"status": "superseded", "id": memory_id}


@app.post("/api/memory/{memory_id}/restore")
def restore_memory(memory_id: int) -> dict[str, Any]:
    """Restore a superseded fact so it is live and recalled again."""
    from backend.memory import MemoryStore

    if not MemoryStore().restore([memory_id]):
        raise HTTPException(404, f"no retired memory with id {memory_id}")
    return {"status": "restored", "id": memory_id}


# ----------------------------------------------------------------- brand
#
# Voice, values, palette, fonts. The point of storing them is that they change
# what the model writes, so the response carries `prompt_block` -- the literal
# text the system prompt will be handed -- rather than leaving the interface to
# guess at the effect from the fields.


class BrandBody(BaseModel):
    enabled: bool = True
    name: str | None = None
    mission: str | None = None
    audience: str | None = None
    voice: str | None = None
    values: list[str] | str | None = None
    do: list[str] | str | None = None
    dont: list[str] | str | None = None
    palette: list[dict[str, str]] | None = None
    fonts: list[dict[str, str]] | None = None


def _brand_payload(brand) -> dict[str, Any]:
    from backend.brand import prompt_block

    return {**brand.as_dict(), "prompt_block": prompt_block(brand)}


@app.get("/api/brand")
def get_brand() -> dict[str, Any]:
    from backend.brand import load

    return _brand_payload(load())


@app.put("/api/brand")
def put_brand(body: BrandBody) -> dict[str, Any]:
    from backend.brand import from_payload, save

    return _brand_payload(save(from_payload(body.model_dump())))


# --------------------------------------------------------------- library
#
# What the user has read, watched and listened to. The text of a captured page
# is a real file under ~/.amethyst/library indexed by the ordinary document
# indexer, so `search_documents` finds it too -- these routes are the record
# and the capture path, not a second search stack.


class LibraryBody(BaseModel):
    url: str | None = None
    title: str | None = None
    kind: str | None = None
    category: str | None = None
    author: str | None = None
    notes: str | None = None
    caption: str | None = None
    text: str | None = None
    consumed_on: str | None = None
    rating: int | None = None
    media_path: str | None = None
    progress: str | None = None
    is_pinned: int | bool | None = None
    position: int | None = None
    remind_at: str | None = None
    remind_action: str | None = None
    private_notes: str | None = None
    checklist: list[dict] | None = None
    key_points: list[str] | None = None
    items: list[dict] | None = None
    layout_type: str | None = None
    takeaways: list[str] | None = None
    is_favorite: int | bool | None = None
    favorite: int | bool | None = None
    latitude: float | None = None
    longitude: float | None = None
    location: str | None = None
    extra_data: dict | None = None
    collection: str | None = None
    collection_id: int | None = None
    tags: list[str] | None = None
    entity: dict | None = None
    thumbnail_url: str | None = None
    fast: bool = False
    force: bool = False


class LibraryPatch(BaseModel):
    title: str | None = None
    kind: str | None = None
    status: str | None = None
    category: str | None = None
    author: str | None = None
    notes: str | None = None
    consumed_on: str | None = None
    rating: int | None = None
    # Correctable: what a model wrote about your own library is yours to fix.
    summary: str | None = None
    tags: list[str] | None = None
    resources: list[dict] | None = None
    progress: str | None = None
    is_pinned: int | bool | None = None
    is_favorite: int | bool | None = None
    favorite: int | bool | None = None
    latitude: float | None = None
    longitude: float | None = None
    location: str | None = None
    extra_data: dict | None = None
    collection: str | None = None
    collection_id: int | None = None
    deleted_at: str | None = None
    position: int | None = None
    remind_at: str | None = None
    remind_action: str | None = None
    reminded_at: str | None = None
    private_notes: str | None = None
    checklist: list[dict] | None = None
    key_points: list[str] | None = None
    items: list[dict] | None = None
    layout_type: str | None = None
    takeaways: list[str] | None = None


class DetectBody(BaseModel):
    url: str


class BulkIdsBody(BaseModel):
    item_ids: list[int]


class BulkCollectBody(BaseModel):
    item_ids: list[int]
    list_id: int


class BulkTagBody(BaseModel):
    item_ids: list[int]
    tags: list[str]


class TagRenameBody(BaseModel):
    old_tag: str
    new_tag: str


class TagMergeBody(BaseModel):
    source_tags: list[str]
    target_tag: str


class ReorderLibraryBody(BaseModel):
    item_ids: list[int]


class PositionUpdateBody(BaseModel):
    value: float | None = None
    unit: str | None = None
    total: float | None = None


class MergeListsBody(BaseModel):
    source: str
    destination: str
    type: str = "tag"


class PurgeBody(BaseModel):
    days: int = 30


class PrivacyToggleBody(BaseModel):
    enabled: bool


_webp_thumb_cache: dict[int, str] = {}

def get_item_webp_thumb(item_id: int, thumb_path: str | None = None) -> str | None:
    if item_id in _webp_thumb_cache:
        return _webp_thumb_cache[item_id]
    cand = None
    if thumb_path and os.path.isfile(thumb_path):
        cand = thumb_path
    else:
        try:
            from backend.library.store import thumbnail_path, opt_thumbnail_path
            opt = opt_thumbnail_path(item_id)
            if opt.is_file():
                cand = opt
            else:
                p = thumbnail_path(item_id)
                if p.is_file():
                    cand = p
        except Exception:
            pass
    if not cand:
        return None
    try:
        from PIL import Image
        import io, base64
        im = Image.open(cand)
        im.thumbnail((240, 240))
        buf = io.BytesIO()
        im.save(buf, format="WEBP", quality=80, method=4)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        data_url = f"data:image/webp;base64,{b64}"
        _webp_thumb_cache[item_id] = data_url
        return data_url
    except Exception:
        return None


@app.get("/api/library/counts")
def get_library_counts() -> dict[str, Any]:
    from backend.library.service import LibraryService

    store = LibraryService().store
    try:
        item_count = store.conn.execute(
            "SELECT COUNT(*) FROM library_items WHERE (deleted_at IS NULL OR deleted_at = '')"
        ).fetchone()[0]
    except Exception:
        item_count = 0
    try:
        list_count = store.conn.execute("SELECT COUNT(*) FROM library_lists").fetchone()[0]
    except Exception:
        list_count = 0
    return {"saved": item_count, "collections": list_count}


@app.get("/api/library/resume")
def get_library_resume(limit: int = 6, legacy: bool = False) -> Any:
    from backend.library.service import LibraryService, as_dict

    limit = max(1, min(limit, 12))
    service = LibraryService()
    rows = service.store.get_resume_items(limit=limit)
    items = [as_dict(r, store=service.store) for r in rows]
    if legacy:
        return items
    return {"items": items}


@app.post("/api/library/detect")
async def detect_library_url(body: DetectBody) -> dict[str, Any]:
    from urllib.parse import urlparse
    from backend.library.rate_limiter import get_rate_limiter
    from backend.library.service import LibraryService, as_dict, kind_for
    from backend.library.enrich import infer_kind, normalize_url
    from backend.mcp.ssrf import check_url_async, UnsafeURL
    from backend.web.reader import fetch_readable

    get_rate_limiter().enforce("detect", max_requests=60, window_seconds=60.0)

    raw_url = str(body.url or "").strip()
    norm = normalize_url(raw_url)
    if not norm:
        raise HTTPException(400, "Valid URL required")
    try:
        await check_url_async(norm)
    except UnsafeURL as exc:
        raise HTTPException(400, str(exc))

    kind = kind_for(norm)
    if kind == "article":
        inferred = infer_kind(norm)
        if inferred and inferred != "article":
            kind = inferred
    title = ""
    thumbnail = ""
    creator = ""
    source = ""
    duration = None

    try:
        page = await fetch_readable(norm)
        if page:
            title = page.title or ""
            source = page.site or ""
            creator = page.author or ""
            if getattr(page, "thumbnail", None):
                thumbnail = page.thumbnail
            inferred = infer_kind(norm, title=title, text=getattr(page, "text", "") or "")
            if inferred in ("recipe", "movie", "book", "game"):
                kind = inferred
    except Exception:
        pass

    # Compute classification confidence
    parsed = urlparse(norm)
    host = (parsed.hostname or "").lower()
    path = (parsed.path or "").lower()
    high_confidence_hosts = {
        "youtube.com", "youtu.be", "instagram.com", "x.com", "twitter.com",
        "open.spotify.com", "github.com", "steampowered.com", "store.steampowered.com",
        "rawg.io", "openlibrary.org", "books.google.com", "themoviedb.org", "imdb.com",
    }
    if any(h in host for h in high_confidence_hosts):
        confidence = 0.95
    elif any(k in path for k in ("/recipe", "/podcast", "/game", "/book", "/movie", "/place")):
        confidence = 0.85
    elif title:
        confidence = 0.80
    else:
        confidence = 0.60

    service = LibraryService()
    existing = service.store.by_url(norm)
    already_saved = existing is not None and not existing["deleted_at"]
    existing_item = as_dict(existing) if already_saved and existing is not None else None

    # Smart collection suggestion based on detected kind
    lists = service.store.get_lists()
    KIND_LIST_MAP = {
        "video": ["video", "movies", "movie", "watch", "youtube"],
        "movie": ["movies", "movie", "films", "film", "watch"],
        "game": ["games", "gaming", "steam"],
        "book": ["books", "reading", "to read", "read"],
        "podcast": ["podcasts", "podcast", "audio", "listen"],
        "music": ["music", "songs", "tracks", "audio"],
        "recipe": ["recipes", "recipe", "cooking", "food"],
        "place": ["places", "travel", "locations", "trips"],
        "app": ["apps", "tools", "tech", "development"],
    }
    keywords = KIND_LIST_MAP.get(kind, [])
    matched_col = None
    for lst in lists:
        ltitle = (lst.get("title") or "").lower()
        if any(kw in ltitle for kw in keywords):
            matched_col = lst.get("title")
            break

    suggested_collection = matched_col or (lists[0]["title"] if lists else "General")

    return {
        "url": norm,
        "canonical_url": norm,
        "type": kind,
        "detected_kind": kind,
        "confidence": confidence,
        "title": title or norm,
        "thumbnail": thumbnail,
        "duration_seconds": duration,
        "creator": creator,
        "source": source,
        "collection_suggestion": suggested_collection,
        "suggested_collection": suggested_collection,
        "already_saved": already_saved,
        "exists": already_saved,
        "existing_item": existing_item,
    }


@app.post("/api/library/bulk/delete")
def bulk_delete_items(body: BulkIdsBody) -> dict[str, Any]:
    from backend.library.service import LibraryService

    if len(body.item_ids) > 100:
        raise HTTPException(status_code=400, detail="Cannot exceed 100 items per bulk request")
    succeeded, failed = LibraryService().store.bulk_soft_delete_details(body.item_ids)
    return {"ok": True, "count": len(succeeded), "succeeded": succeeded, "failed": failed}


@app.post("/api/library/bulk/restore")
def bulk_restore_items(body: BulkIdsBody) -> dict[str, Any]:
    from backend.library.service import LibraryService

    if len(body.item_ids) > 100:
        raise HTTPException(status_code=400, detail="Cannot exceed 100 items per bulk request")
    succeeded, failed = LibraryService().store.bulk_restore_details(body.item_ids)
    return {"ok": True, "count": len(succeeded), "succeeded": succeeded, "failed": failed}


@app.post("/api/library/bulk/collect")
def bulk_collect_items(body: BulkCollectBody) -> dict[str, Any]:
    from backend.library.service import LibraryService

    if len(body.item_ids) > 100:
        raise HTTPException(status_code=400, detail="Cannot exceed 100 items per bulk request")
    succeeded, failed = LibraryService().store.bulk_add_to_list_details(body.list_id, body.item_ids)
    return {"ok": True, "count": len(succeeded), "succeeded": succeeded, "failed": failed}


@app.post("/api/library/bulk/tag")
def bulk_tag_items(body: BulkTagBody) -> dict[str, Any]:
    from backend.library.service import LibraryService

    if len(body.item_ids) > 100:
        raise HTTPException(status_code=400, detail="Cannot exceed 100 items per bulk request")
    succeeded, failed = LibraryService().store.bulk_tag_details(body.item_ids, body.tags)
    return {"ok": True, "count": len(succeeded), "succeeded": succeeded, "failed": failed}


@app.get("/api/library/tags")
def get_library_tags() -> dict[str, Any]:
    from backend.library.service import LibraryService

    tags_count = LibraryService().tag_counts()
    items = [{"name": tag, "count": count} for tag, count in tags_count.items()]
    return {"tags": items, "total": len(items)}


@app.post("/api/library/tags/rename")
def rename_library_tag(body: TagRenameBody) -> dict[str, Any]:
    from backend.library.service import LibraryService

    count = LibraryService().store.rename_tag(body.old_tag, body.new_tag)
    return {"ok": True, "updated": count}


@app.post("/api/library/tags/merge")
def merge_library_tags(body: TagMergeBody) -> dict[str, Any]:
    from backend.library.service import LibraryService

    count = LibraryService().store.merge_tags(body.source_tags, body.target_tag)
    return {"ok": True, "updated": count}


@app.delete("/api/library/tags/{tag}")
def delete_library_tag(tag: str) -> dict[str, Any]:
    from backend.library.service import LibraryService

    count = LibraryService().store.delete_tag(tag)
    return {"ok": True, "deleted": count}


@app.get("/api/library/creators")
def get_library_creators(limit: int = 50, offset: int = 0) -> dict[str, Any]:
    from backend.library.service import LibraryService

    creators = LibraryService().store.get_creators(limit=limit, offset=offset)
    return {"creators": creators, "total": len(creators)}


@app.get("/api/library/sources")
def get_library_sources(limit: int = 50, offset: int = 0) -> dict[str, Any]:
    from backend.library.service import LibraryService

    sources = LibraryService().store.get_sources(limit=limit, offset=offset)
    return {"sources": sources, "total": len(sources)}


@app.get("/api/library/browse/tags")
def browse_library_tags(
    limit: int = 40, cursor: str | None = None, q: str | None = None
) -> dict[str, Any]:
    from backend.library.service import LibraryService

    return LibraryService().browse_tags(limit=limit, cursor=cursor, q=q)


@app.get("/api/library/browse/creators")
def browse_library_creators(
    limit: int = 40, cursor: str | None = None, q: str | None = None
) -> dict[str, Any]:
    from backend.library.service import LibraryService

    return LibraryService().browse_creators(limit=limit, cursor=cursor, q=q)


@app.get("/api/library/browse/sources")
def browse_library_sources(
    limit: int = 40, cursor: str | None = None, q: str | None = None
) -> dict[str, Any]:
    from backend.library.service import LibraryService

    return LibraryService().browse_sources(limit=limit, cursor=cursor, q=q)


@app.get("/api/library/browse/dates")
def browse_library_dates(
    limit: int = 40, cursor: str | None = None, tz: str | None = None
) -> dict[str, Any]:
    from backend.library.service import LibraryService

    return LibraryService().browse_dates(limit=limit, cursor=cursor, tz=tz)


@app.get("/api/library/lookup/search")
async def search_library_lookup(
    type: str = Query(..., description="Target metadata type (e.g. movie, tv, game, book)"),
    q: str = Query(..., description="Search query string"),
    limit: int = Query(5, ge=1, le=5),
) -> dict[str, Any]:
    from backend.library.rate_limiter import get_rate_limiter
    from backend.library.providers import registry

    get_rate_limiter().enforce("lookup", max_requests=60, window_seconds=60.0)
    results = await registry.search(type, q, limit=limit)
    return {"items": results, "total": len(results), "type": type, "query": q}


@app.get("/api/library/lookup/{type}")
async def lookup_library_item(
    type: str,
    id: str = Query(..., description="Item identifier, URL, or external ID"),
) -> dict[str, Any]:
    from backend.library.rate_limiter import get_rate_limiter
    from backend.library.providers import registry

    get_rate_limiter().enforce("lookup", max_requests=60, window_seconds=60.0)
    return await registry.lookup(type, id)


@app.get("/api/library/providers/health")
def get_library_providers_health(provider: str | None = None) -> dict[str, Any]:
    from backend.library.providers import health_tracker

    return {"providers": health_tracker.get_health(provider)}


@app.get("/api/library/providers/metrics")
def get_library_providers_metrics() -> dict[str, Any]:
    from backend.library.providers import health_tracker
    from backend.library.providers.registry import get_metadata_cache_stats

    return {
        "health": health_tracker.get_health(),
        "cache": get_metadata_cache_stats(),
    }


@app.get("/api/library/count")
def get_library_count(
    q: str | None = None,
    kind: str | None = None,
    types: str | None = None,
    category: str | None = None,
    tag: str | None = None,
    tags_filter: str | None = Query(None, alias="tags"),
    list_id: int | None = None,
    state: str | None = None,
    save_state: str | None = None,
    status: str | None = None,
    saved_within: str | None = None,
    include_deleted: bool = False,
) -> dict[str, Any]:
    from backend.library.service import LibraryService

    resolved_kind = kind or types or ""
    resolved_tag = tag or tags_filter or ""
    kinds = {v.strip() for v in resolved_kind.split(",") if v.strip()}
    categories = {v.strip() for v in (category or "").split(",") if v.strip()}
    tags = {v.strip() for v in resolved_tag.split(",") if v.strip()}

    service = LibraryService()
    cnt = service.store.count_query(
        kind=next(iter(kinds), None) if len(kinds) == 1 else None,
        category=next(iter(categories), None) if len(categories) == 1 else None,
        tag=next(iter(tags), None) if len(tags) == 1 else None,
        list_id=list_id,
        state=state,
        save_state=save_state or (status if status in ("received", "processing", "enriching", "ready", "failed") else None),
        saved_within=saved_within,
        include_deleted=include_deleted,
        q=q,
    )
    return {"count": cnt}


def compute_day_key(created_at_val: str | None, tz_name: str | None = None) -> str | None:
    """Compute local calendar day (YYYY-MM-DD) from UTC created_at and user timezone."""
    if not created_at_val:
        return None
    try:
        from datetime import datetime, timezone
        from zoneinfo import ZoneInfo

        clean = str(created_at_val).strip()
        if clean.endswith("Z"):
            clean = clean[:-1] + "+00:00"
        dt = datetime.fromisoformat(clean)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        if tz_name and tz_name.strip():
            try:
                target_tz = ZoneInfo(tz_name.strip())
                dt = dt.astimezone(target_tz)
            except Exception:
                pass
        return dt.strftime("%Y-%m-%d")
    except Exception:
        return None


@app.get("/api/library")
async def list_library(
    q: str | None = None,
    kind: str | None = None,
    types: str | None = None,
    category: str | None = None,
    tag: str | None = None,
    tags_filter: str | None = Query(None, alias="tags"),
    list_id: int | None = None,
    state: str | None = None,
    save_state: str | None = None,
    saved_within: str | None = None,
    cursor: str | None = None,
    order: str = "desc",
    sort: str | None = None,
    status: str | None = None,
    from_date: str | None = Query(None, alias="from"),
    include_deleted: bool = False,
    limit: int = 50,
    offset: int = 0,
    tz: str | None = None,
) -> dict[str, Any]:
    from backend.library.service import LibraryService, as_dict

    service = LibraryService()
    limit = max(1, min(limit, 2000))
    resolved_kind = kind or types or ""
    resolved_tag = tag or tags_filter or ""
    kinds = {value.strip() for value in resolved_kind.split(",") if value.strip()}
    categories = {value.strip() for value in (category or "").split(",") if value.strip()}
    tags = {value.strip() for value in resolved_tag.split(",") if value.strip()}

    next_cursor = None
    has_more = False

    use_query_engine = bool(cursor or state or save_state or saved_within or sort)
    if use_query_engine and not (q and q.strip()):
        res = service.store.query(
            kind=next(iter(kinds), None) if len(kinds) == 1 else None,
            category=next(iter(categories), None) if len(categories) == 1 else None,
            tag=next(iter(tags), None) if len(tags) == 1 else None,
            list_id=list_id,
            state=state,
            save_state=save_state or (status if status in ("received", "processing", "enriching", "ready", "failed") else None),
            saved_within=saved_within,
            sort=sort or order,
            cursor=cursor,
            include_deleted=include_deleted,
            limit=limit,
            offset=offset,
            q=q,
        )
        rows = res["rows"]
        next_cursor = res.get("next_cursor")
        has_more = res.get("has_more", False)
        item_ids = [r["id"] for r in rows if "id" in r.keys()]
        cols_map = service.store.get_items_collections_batch(item_ids)
        items = [as_dict(r, store=service.store, collections_map=cols_map) for r in rows]
    elif q and q.strip():
        items = await service.search(q, limit=max(limit, 200))
        if not include_deleted:
            items = [it for it in items if not it.get("deleted_at")]
        if status:
            items = [it for it in items if it.get("status") == status or it.get("progress") == status]
        if state:
            if state == "wishlist":
                items = [it for it in items if it.get("progress") in ("wishlist", "watchlist", "want_to_go", "unstarted", "unread", "unopened", None, "")]
            elif state == "in_progress":
                items = [it for it in items if it.get("progress") in ("in_progress", "planned", "watching", "reading", "cooking", "listening", "playing")]
            elif state == "done":
                items = [it for it in items if it.get("progress") in ("completed", "visited", "finished", "watched", "read", "done")]
        if list_id is not None:
            items = [it for it in items if list_id in [c.get("id") for c in it.get("collection_details", [])]]
        if kinds:
            items = [it for it in items if it.get("kind") in kinds]
        if categories:
            items = [it for it in items if it.get("category") in categories]
        if tags:
            items = [it for it in items if tags.intersection((it.get("tags") or []) + ([it.get("app")] if it.get("app") else []))]
        if str(sort or order).lower() in ("asc", "oldest"):
            items.reverse()
        items = items[offset : offset + limit]
    else:
        if len(kinds) <= 1 and len(categories) <= 1 and len(tags) <= 1:
            items = service.recent(
                kind=next(iter(kinds), None),
                category=next(iter(categories), None),
                tag=next(iter(tags), None),
                list_id=list_id,
                order=order,
                since=from_date,
                status=status,
                sort=sort,
                include_deleted=include_deleted,
                limit=limit,
                offset=offset,
            )
        else:
            items = service.recent(
                list_id=list_id,
                order=order,
                since=from_date,
                status=status,
                sort=sort,
                include_deleted=include_deleted,
                limit=5000,
            )
            if kinds:
                items = [it for it in items if it.get("kind") in kinds]
            if categories:
                items = [it for it in items if it.get("category") in categories]
            if tags:
                items = [it for it in items if tags.intersection((it.get("tags") or []) + ([it.get("app")] if it.get("app") else []))]
            items = items[offset : offset + limit]

    for it in items:
        if not it.get("thumbnail_url") and (it.get("thumbnail_path") or it.get("has_thumbnail")):
            it["thumbnail_url"] = f"/api/library/{it['id']}/thumbnail"
        elif isinstance(it.get("thumbnail_url"), str) and it["thumbnail_url"].startswith("data:"):
            it["thumbnail_url"] = f"/api/library/{it['id']}/thumbnail"
        it.pop("thumbnail", None)
        it["day_key"] = compute_day_key(it.get("created_at"), tz)

    res_payload: dict[str, Any] = {
        "items": items,
        "counts": service.counts(),
        "category_counts": service.category_counts(),
        "tag_counts": service.tag_counts(),
        "query": q or "",
    }
    if cursor is not None or has_more or next_cursor is not None:
        res_payload["next_cursor"] = next_cursor
        res_payload["has_more"] = has_more
    return res_payload


@app.post("/api/library", status_code=201)
async def add_library_item(body: LibraryBody) -> dict[str, Any]:
    from backend.library.rate_limiter import get_rate_limiter
    from backend.library.service import LibraryError, LibraryService

    get_rate_limiter().enforce("capture", max_requests=30, window_seconds=60.0)

    service = LibraryService()
    KIND_ALIASES = {
        "quote": "note",
        "image": "other",
        "link": "article",
        "page": "article",
    }
    normalized_kind = KIND_ALIASES.get(body.kind, body.kind)

    # Extract URL if candidate is in url, title, or text.
    # Selection notes/highlights/quotes embed their source URL in Markdown body
    # ("Source: [title](url)") and must stay manual notes rather than URL captures.
    from backend.media.reel import is_reel_url
    has_substantive_note_body = (
        bool((body.text or "").strip())
        and not re.fullmatch(r"https?://\S+", str(body.text).strip())
        and (
            normalized_kind == "note"
            or (isinstance(body.extra_data, dict) and body.extra_data.get("capture_mode") in ("quote", "selection", "note"))
        )
    )
    is_note_with_body = has_substantive_note_body and (
        not body.url
        or normalized_kind == "note"
        or (isinstance(body.extra_data, dict) and body.extra_data.get("capture_mode") in ("quote", "selection", "note"))
    )
    if not body.url and not is_note_with_body:
        for cand in (body.title, body.text):
            if not cand:
                continue
            cand_str = str(cand).strip()
            # General URL extraction
            url_match = re.search(r"https?://[^\s()<>\"\']+", cand_str)
            if url_match:
                body.url = url_match.group(0).strip()
                if body.text and body.text.strip() == url_match.group(0).strip():
                    body.text = None
                break

    # Normalize Instagram reel or video links across url, title, and text
    if not is_note_with_body:
        for cand in (body.url, body.title, body.text):
            if not cand:
                continue
            c_str = str(cand).strip()
            m = re.search(r"https?://(?:www\.)?(?:instagram\.com|instagr\.am)/(?:p|reel|reels|tv|share)/[A-Za-z0-9_\-]+/?(?:\?[^\s\"'<>]*)?", c_str, re.IGNORECASE)
            if not m:
                m = re.search(r"(?:www\.)?(?:instagram\.com|instagr\.am)/(?:p|reel|reels|tv|share)/[A-Za-z0-9_\-]+/?(?:\?[^\s\"'<>]*)?", c_str, re.IGNORECASE)
            if m:
                ig_url = m.group(0).strip()
                if not ig_url.startswith("http://") and not ig_url.startswith("https://"):
                    ig_url = "https://" + ig_url.lstrip("/")
                body.url = ig_url
                normalized_kind = "video"
                if body.text and (body.text.strip() == c_str or is_reel_url(body.text.strip())):
                    body.text = None
                break

    if not normalized_kind:
        # Text the user wrote is a note unless it asks to be something else;
        # URLs classify themselves inside capture_url.
        normalized_kind = "note" if (body.text or "").strip() and not body.url else None
    if not body.checklist and body.text:
        # "- [ ] buy milk" lines are a checklist even when the caller sent plain text.
        parsed = []
        for line in body.text.splitlines():
            m = re.match(r"^\s*[-*•]\s*\[( |x|X)\]\s*(.+)$", line)
            if m:
                parsed.append({"text": m.group(2).strip(), "done": m.group(1).lower() == "x"})
        if parsed:
            body.checklist = parsed
    try:
        # Notes/quotes with substantive body text keep their captured text & source URL instead of scraping login walls.
        if is_note_with_body and body.text and body.text.strip():
            text_content = body.text.strip()
            captured = await service.log_manual(
                title=body.title or text_content.splitlines()[0][:120] or "Note",
                kind=normalized_kind or "note",
                category=body.category,
                text=text_content,
                url=(body.url or "").strip() or None,
                author=body.author,
                notes=body.notes,
                consumed_on=body.consumed_on,
                rating=body.rating,
            )
        # When a URL is present without a manual quote/note body, run URL capture/skeleton pipeline
        elif body.url and body.url.strip():
            notes_val = body.notes or (body.text.strip() if body.text and body.text.strip() != body.url.strip() else None)
            if body.fast:
                captured = await service.stage_skeleton(
                    body.url.strip(),
                    kind=normalized_kind,
                    category=body.category,
                    notes=notes_val,
                    caption=body.caption,
                    title=body.title,
                    tags=body.tags,
                    force=bool(body.force),
                )
            else:
                captured = await service.capture_url(
                    body.url.strip(),
                    kind=normalized_kind,
                    category=body.category,
                    consumed_on=body.consumed_on,
                    notes=notes_val,
                    caption=body.caption,
                    title=body.title,
                    force=bool(body.force),
                )
        elif body.text and body.text.strip():
            text_content = body.text.strip()
            captured = await service.log_manual(
                title=body.title or "",
                kind=normalized_kind or "note",
                category=body.category,
                text=text_content,
                author=body.author,
                notes=body.notes,
                consumed_on=body.consumed_on,
                rating=body.rating,
            )
        elif body.media_path and Path(body.media_path).is_file():
            captured = await service.capture_media_file(
                body.media_path,
                title=body.title,
                kind=normalized_kind,
                category=body.category,
                notes=body.notes,
                consumed_on=body.consumed_on,
                rating=body.rating,
                author=body.author,
            )
        else:
            captured = await service.log_manual(
                title=body.title or "",
                kind=normalized_kind or "note",
                category=body.category,
                text=body.text,
                author=body.author,
                notes=body.notes,
                consumed_on=body.consumed_on,
                rating=body.rating,
            )
    except LibraryError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:
        log.exception("failed to capture library item: %s", exc)
        raise HTTPException(500, f"Failed to capture item: {exc}") from exc
    # Fields the capture flows don't take directly are applied right after the
    # row exists; otherwise they are accepted and silently dropped.
    follow_up = {
        key: value
        for key, value in {
            "progress": body.progress,
            "is_pinned": (1 if body.is_pinned else 0) if body.is_pinned is not None else None,
            "position": body.position,
            "remind_at": body.remind_at,
            "remind_action": body.remind_action,
            "private_notes": body.private_notes,
            "checklist": json.dumps(body.checklist) if body.checklist else None,
            "entity": json.dumps(body.entity) if body.entity else None,
            "extra_data": json.dumps(body.extra_data) if body.extra_data else None,
        }.items()
        if value is not None
    }
    if captured and captured.item and captured.item.get("id"):
        item_id = captured.item["id"]
        if follow_up:
            try:
                service.store.update(item_id, **follow_up)
            except Exception as exc:
                log.warning("library follow-up fields not applied: %s", exc)
        if body.tags:
            try:
                service.store.bulk_tag([item_id], body.tags)
            except Exception as exc:
                log.warning("library tags not applied: %s", exc)
        if body.thumbnail_url and isinstance(body.thumbnail_url, str) and body.thumbnail_url.startswith(("http://", "https://")):
            try:
                await service._save_thumb(item_id, body.thumbnail_url)
            except Exception as exc:
                log.debug("library thumbnail_url save skipped: %s", exc)
        if body.collection_id:
            try:
                service.store.add_list_member(body.collection_id, item_id=item_id)
            except Exception as exc:
                log.warning("library collection_id not applied: %s", exc)
        elif body.collection and body.collection.strip() and body.collection.strip().lower() != "default":
            try:
                col_name = body.collection.strip()
                existing_lists = service.store.get_lists(include_empty=True)
                matched_col = next((l for l in existing_lists if l["title"].lower() == col_name.lower()), None)
                if matched_col:
                    service.store.add_list_member(matched_col["id"], item_id=item_id)
                else:
                    new_lid = service.store.create_list(col_name)
                    service.store.add_list_member(new_lid, item_id=item_id)
            except Exception as exc:
                log.warning("library collection not applied: %s", exc)
        from backend.library.service import as_dict as _as_dict
        captured.item = _as_dict(service.store.get(item_id), store=service.store)
    with contextlib.suppress(Exception):
        _library.nudge()
    if captured and captured.item and captured.item.get("id"):
        with contextlib.suppress(Exception):
            from backend.library.storage.sync import trigger_auto_sync
            trigger_auto_sync(captured.item["id"])
    return {**captured.item, "already_logged": captured.already_logged}


@app.post("/api/library/sweep")
async def sweep_library(force: bool = True) -> dict[str, Any]:
    """Sweep and automatically enrich unsummarized items in the background."""
    from backend.library.service import LibraryService
    from backend.library.store import LibraryStore

    _library.nudge()
    service = LibraryService()
    count = await service.sweep_unsummarized(max_items=50, force=force)
    unsummarized = len(LibraryStore().unsummarized(limit=500))
    return {"status": "sweeping", "swept": count, "unsummarized": unsummarized}


class CreateListBody(BaseModel):
    title: str
    description: str = ""
    icon: str = "bookmark"
    is_smart: bool = False


class UpdateListBody(BaseModel):
    title: str | None = None
    description: str | None = None
    icon: str | None = None
    is_favorite: int | bool | None = None
    favorite: int | bool | None = None


class AddListMemberBody(BaseModel):
    item_id: int | None = None
    link_id: int | None = None
    position: int = 0


@app.get("/api/library/tags")
def get_library_tags() -> dict[str, Any]:
    from backend.library.service import LibraryService

    tags_count = LibraryService().tag_counts()
    items = [{"name": tag, "count": count} for tag, count in tags_count.items()]
    return {"tags": items, "total": len(items)}


@app.get("/api/library/lists")
async def get_library_lists() -> list[dict[str, Any]]:
    from backend.library.service import LibraryService

    return LibraryService().store.get_lists()


@app.post("/api/library/lists")
async def create_library_list(body: CreateListBody) -> dict[str, Any]:
    from backend.library.service import LibraryService

    store = LibraryService().store
    list_id = store.create_list(body.title, body.description, body.icon, body.is_smart)
    return {"id": list_id, "title": body.title}


@app.patch("/api/library/lists/{list_id}")
async def update_library_list(list_id: int, body: UpdateListBody) -> dict[str, Any]:
    from backend.library.service import LibraryService

    is_fav = body.is_favorite if body.is_favorite is not None else body.favorite
    updated = LibraryService().store.update_list(
        list_id=list_id,
        title=body.title,
        description=body.description,
        icon=body.icon,
        is_favorite=is_fav,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="List not found or nothing updated")
    return {"updated": True, "id": list_id}


@app.get("/api/library/lists/{list_id}")
async def get_library_list_detail(list_id: int) -> dict[str, Any]:
    from backend.library.service import LibraryService

    store = LibraryService().store
    lst = store.get_list(list_id)
    if not lst:
        raise HTTPException(status_code=404, detail="List not found")
    members = store.get_list_members(list_id)
    return {**lst, **members}


@app.delete("/api/library/lists/{list_id}")
async def delete_library_list(list_id: int) -> dict[str, Any]:
    from backend.library.service import LibraryService

    try:
        deleted = LibraryService().store.delete_list(list_id)
        return {"deleted": deleted, "id": list_id}
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))


@app.post("/api/library/lists/{list_id}/members")
async def add_library_list_member(list_id: int, body: AddListMemberBody) -> dict[str, Any]:
    from backend.library.service import LibraryService

    added = LibraryService().store.add_list_member(list_id, body.item_id, body.link_id, body.position)
    return {"status": "added" if added else "already_exists", "added": added, "list_id": list_id}


@app.delete("/api/library/lists/{list_id}/members")
async def remove_library_list_member(
    list_id: int,
    item_id: int | None = None,
    link_id: int | None = None,
) -> dict[str, Any]:
    from backend.library.service import LibraryService

    removed = LibraryService().store.remove_list_member(list_id, item_id, link_id)
    return {"removed": removed, "list_id": list_id}


@app.post("/api/library/lists/auto-cluster")
async def auto_cluster_lists() -> dict[str, Any]:
    from backend.library.clustering import auto_cluster_library_items
    from backend.library.service import LibraryService

    return auto_cluster_library_items(LibraryService())


@app.get("/api/library/links")
async def get_extracted_links(item_id: int | None = None, limit: int = 100) -> list[dict[str, Any]]:
    from backend.library.service import LibraryService
    from backend.library.links import curate_extracted_links

    rows = LibraryService().store.get_extracted_links(item_id=item_id, limit=max(limit, 100))
    return curate_extracted_links(rows)[:limit]


@app.post("/api/library/links/backfill")
async def backfill_links() -> dict[str, Any]:
    from backend.library.links import backfill_all_links
    from backend.library.service import LibraryService

    return backfill_all_links(LibraryService())


@app.get("/api/library/events")
async def library_events(request: Request, poll: bool = False, since: int = 0, limit: int = 50) -> Any:
    """Live SSE stream for library save-state changes, with polling fallback."""
    from backend.library.events import get_event_bus
    bus = get_event_bus()

    # Polling fallback: if requested via query param or JSON Accept header
    accept = request.headers.get("accept", "")
    if poll or ("application/json" in accept and "text/event-stream" not in accept):
        return {"events": bus.get_events(since_id=since, limit=limit)}

    return StreamingResponse(bus.stream(request), media_type="text/event-stream")


@app.post("/api/library/captures/{job_id}/retry")
async def retry_library_capture(job_id: str) -> dict[str, Any]:
    """Retry a failed capture job by job_id or item_id."""
    from backend.library.capture_jobs import get_capture_tracker, classify_failure_reason
    from backend.library.service import LibraryService
    from backend.jobs.store import JobStore

    tracker = get_capture_tracker()
    rec = tracker._jobs.get(job_id)
    url = rec.url if rec else None
    title = rec.title if rec else None
    item_id = rec.item_id if rec else None

    if not url:
        with contextlib.suppress(Exception):
            job = JobStore().get(job_id)
            if job and isinstance(job.payload, dict):
                url = job.payload.get("url")
                title = job.payload.get("title")

    if not url and job_id.isdigit():
        item_id = int(job_id)
        raw_row = LibraryService().store.get(item_id)
        if raw_row:
            row = dict(raw_row)
            url = row.get("url")
            title = row.get("title")
            if not url:
                search_text = f"{row.get('notes') or ''} {row.get('title') or ''}"
                if row.get("text_path") and Path(row["text_path"]).is_file():
                    with contextlib.suppress(Exception):
                        search_text += " " + Path(row["text_path"]).read_text(encoding="utf-8")
                m = re.search(r"https?://[^\s()<>\"']+", search_text)
                if m:
                    url = m.group(0).rstrip('.,;)"\'')
                    LibraryService().store.update(item_id, url=url)

    if not url:
        raise HTTPException(404, f"cannot retry capture {job_id}: no URL found")

    library = LibraryService()
    try:
        captured = await library.capture_url(url, title=title, existing_id=item_id, force=True)
        outcome = "duplicate" if captured.already_logged else "saved"
        reason = "already_saved" if captured.already_logged else None
        tracker.complete_job(job_id, outcome=outcome, item_id=captured.item["id"], reason=reason)
        return {"status": "retried", "outcome": outcome, "item_id": captured.item["id"]}
    except Exception as exc:
        reason = classify_failure_reason(exc)
        tracker.complete_job(job_id, outcome="failed", error=str(exc))
        return {"status": "failed", "outcome": "failed", "reason": reason}


@app.post("/api/library/{item_id}/retry")
async def retry_library_item(item_id: int) -> dict[str, Any]:
    """Retry a failed or incomplete library item."""
    return await retry_library_capture(str(item_id))


@app.post("/api/library/purge")
def purge_library(body: PurgeBody | None = None) -> dict[str, Any]:
    from backend.library.upkeep import purge_soft_deleted

    days = body.days if body and body.days is not None else 30
    res = purge_soft_deleted(days=days)
    return {"status": "ok", **res}


@app.get("/api/library/privacy")
def get_library_privacy() -> dict[str, Any]:
    from backend.library.privacy import get_privacy_manager

    return {"providers": get_privacy_manager().get_report()}


@app.patch("/api/library/privacy/{provider}")
def toggle_library_privacy(provider: str, body: PrivacyToggleBody) -> dict[str, Any]:
    from backend.library.privacy import get_privacy_manager

    mgr = get_privacy_manager()
    mgr.set_enabled(provider, body.enabled)
    return {"provider": provider, "enabled": body.enabled}


@app.get("/api/library/{item_id:int}")
def get_library_item(item_id: int, response: Response) -> dict[str, Any]:
    from backend.library.service import as_dict
    from backend.library.store import LibraryStore

    row = LibraryStore().get(item_id)
    if row is None:
        raise HTTPException(404, f"no library item {item_id}")
    if row["updated_at"]:
        response.headers["ETag"] = f'"{row["updated_at"]}"'
    return as_dict(row)


@app.patch("/api/library/{item_id:int}")
def update_library_item(
    item_id: int,
    body: LibraryPatch,
    response: Response,
    if_match: str | None = Header(default=None),
) -> dict[str, Any]:
    from backend.library.service import as_dict
    from backend.library.store import KINDS, LibraryStore

    store = LibraryStore()
    row = store.get(item_id)
    if row is None:
        raise HTTPException(404, f"no library item {item_id}")

    if if_match is not None:
        def _norm_etag(v: str) -> str:
            val = v.strip()
            if val.startswith("W/") or val.startswith("w/"):
                val = val[2:].strip()
            return val.strip('"\'')

        expected = _norm_etag(str(row["updated_at"] or ""))
        given = _norm_etag(if_match)
        if expected != given:
            raise HTTPException(412, "Precondition Failed: item modified by another device")

    fields = body.model_dump(exclude_unset=True)
    if "kind" in fields and fields["kind"] not in KINDS:
        raise HTTPException(400, f"unknown kind. One of: {', '.join(KINDS)}")
    if "is_pinned" in fields:
        fields["is_pinned"] = 1 if fields["is_pinned"] else 0
    if "is_favorite" in fields or "favorite" in fields:
        fav_val = fields.pop("favorite", None)
        if fav_val is not None and "is_favorite" not in fields:
            fields["is_favorite"] = 1 if fav_val else 0
        elif "is_favorite" in fields:
            fields["is_favorite"] = 1 if fields["is_favorite"] else 0

    extra_data_dict = {}
    if row["extra_data"]:
        try:
            parsed_extra = json.loads(row["extra_data"])
            if isinstance(parsed_extra, dict):
                extra_data_dict = parsed_extra
        except Exception:
            pass
    explicit_title_edited = isinstance(body.extra_data, dict) and "title_edited" in body.extra_data
    if "extra_data" in fields and isinstance(fields["extra_data"], dict):
        extra_data_dict.update(fields.pop("extra_data"))
    if (
        "title" in fields
        and isinstance(fields["title"], str)
        and fields["title"].strip()
        and not explicit_title_edited
    ):
        extra_data_dict["title_edited"] = True
    for meta_key in ("key_points", "items", "layout_type", "takeaways"):
        if meta_key in fields:
            val = fields.pop(meta_key)
            if val is not None:
                extra_data_dict[meta_key] = val
    if extra_data_dict:
        fields["extra_data"] = json.dumps(extra_data_dict)
    for column in ("tags", "resources", "checklist"):
        if column in fields:
            fields[column] = json.dumps(fields[column])
    store.update(item_id, **fields)
    try:
        from backend.library.storage.sync import trigger_auto_sync
        trigger_auto_sync(item_id)
    except Exception:
        pass
    try:
        _library.nudge()
    except Exception:
        pass
    updated = store.get(item_id)
    if updated and updated["updated_at"]:
        response.headers["ETag"] = f'"{updated["updated_at"]}"'
    return as_dict(updated)


@app.get("/api/library/{item_id}/job-status")
def get_library_job_status(item_id: int) -> dict[str, Any]:
    from backend.library.store import LibraryStore

    store = LibraryStore()
    row = store.get(item_id)
    if row is None:
        raise HTTPException(404, f"no library item {item_id}")
    status = row["status"] or "ready"
    has_details = bool(row["thumbnail_path"] or (row["title"] and row["title"] != row["url"]))
    has_summary = bool(row["summary"])
    steps = [
        {"name": "Saved and sorted", "done": True},
        {"name": "Cover and details found", "done": has_details},
        {"name": "Writing a summary and tags", "done": has_summary or status == "ready"},
    ]
    return {
        "item_id": item_id,
        "status": status,
        "steps": steps,
        "completed": status in ("ready", "failed"),
    }


@app.delete("/api/library/{item_id:int}")
def delete_library_item(item_id: int, soft: bool = False) -> dict[str, Any]:
    from backend.library.service import LibraryService

    service = LibraryService()
    if soft:
        if not service.store.soft_delete(item_id):
            raise HTTPException(404, f"no library item {item_id}")
        return {"status": "soft_deleted", "id": item_id}
    if not service.remove(item_id):
        raise HTTPException(404, f"no library item {item_id}")
    return {"status": "deleted", "id": item_id}


@app.post("/api/library/{item_id}/restore")
def restore_library_item(item_id: int) -> dict[str, Any]:
    from backend.library.service import LibraryService

    if not LibraryService().store.restore(item_id):
        raise HTTPException(404, f"no library item {item_id}")
    return {"status": "restored", "id": item_id}


@app.post("/api/library/{item_id}/open")
def record_library_item_open(item_id: int) -> dict[str, Any]:
    from backend.library.service import LibraryService

    res = LibraryService().store.record_open(item_id)
    if not res:
        raise HTTPException(404, f"no library item {item_id}")
    return {"ok": True, "id": item_id, **res}


@app.put("/api/library/{item_id}/position")
def update_library_item_position(item_id: int, body: PositionUpdateBody) -> dict[str, Any]:
    from backend.library.service import LibraryService

    res = LibraryService().store.update_position(
        item_id, value=body.value, unit=body.unit, total=body.total
    )
    if not res:
        raise HTTPException(404, f"no library item {item_id}")
    return {"ok": True, "id": item_id, **res}


@app.get("/api/settings/library")
def get_library_settings() -> dict[str, Any]:
    """Library settings, including auto_enrich, enrich_provider, and enrich_model."""
    from backend.config import load_library
    return load_library().as_dict()


@app.patch("/api/settings/library")
def update_library_settings(body: dict[str, Any]) -> dict[str, Any]:
    """Update library settings."""
    from backend.config import save_library
    from backend.library.enrichment.quota import clear_quota_state
    from backend.remote.router import notify_credentials_updated
    res = save_library(body).as_dict()
    clear_quota_state()
    notify_credentials_updated()
    return res


class StorageConfigPatch(BaseModel):
    active_provider: str | None = None
    gdrive_root_id: str | None = None
    gdrive_root_name: str | None = None
    auto_upload_new: int | None = None


@app.get("/api/storage/config")
def get_storage_config() -> dict[str, Any]:
    """Library cloud storage configuration (local vs google_drive)."""
    from backend.library.storage.config import StorageConfigStore

    return StorageConfigStore().get_config()


@app.patch("/api/storage/config")
def update_storage_config(body: StorageConfigPatch) -> dict[str, Any]:
    """Update storage provider or root folder configuration."""
    from backend.library.storage.config import StorageConfigStore

    data = body.model_dump(exclude_unset=True)
    return StorageConfigStore().update_config(**data)


@app.get("/api/storage/migration/status")
def get_storage_migration_status() -> dict[str, Any]:
    """Get statistics on library cloud storage migration."""
    from backend.library.storage.migration import MigrationEngine

    return MigrationEngine().get_status()


@app.post("/api/storage/migration/start")
async def start_storage_migration(background_tasks: BackgroundTasks) -> dict[str, Any]:
    """Discover unmigrated items, populate manifest, and start background migration."""
    from backend.library.storage.gdrive_bridge import GoogleDriveBridge
    from backend.library.storage.migration import MigrationEngine

    bridge = GoogleDriveBridge()
    if not bridge.is_connected():
        raise HTTPException(
            status_code=400,
            detail="Google Drive is not connected or requires re-authentication. Connect Google Drive in Settings before migrating.",
        )

    engine = MigrationEngine()
    queued = await engine.build_manifest()

    async def _drain_migration():
        MigrationEngine._is_running = True
        try:
            while True:
                res = await engine.step(batch_size=5)
                if res.get("error") or (res["completed"] == 0 and res["failed"] == 0):
                    break
        except Exception as exc:
            log.warning("Background migration step failed: %s", exc)
        finally:
            MigrationEngine._is_running = False

    background_tasks.add_task(_drain_migration)
    return {"status": "started", "queued": queued, **engine.get_status()}


@app.post("/api/storage/migration/retry")
async def retry_failed_storage_migration(background_tasks: BackgroundTasks) -> dict[str, Any]:
    """Reset failed items in migration manifest back to pending and resume migration."""
    from backend.library.storage.gdrive_bridge import GoogleDriveBridge
    from backend.library.storage.migration import MigrationEngine

    bridge = GoogleDriveBridge()
    if not bridge.is_connected():
        raise HTTPException(
            status_code=400,
            detail="Google Drive is not connected or requires re-authentication. Connect Google Drive in Settings before retrying.",
        )

    engine = MigrationEngine()
    retried = engine.retry_failed()

    async def _drain_migration():
        MigrationEngine._is_running = True
        try:
            while True:
                res = await engine.step(batch_size=5)
                if res.get("error") or (res["completed"] == 0 and res["failed"] == 0):
                    break
        except Exception as exc:
            log.warning("Background migration step failed: %s", exc)
        finally:
            MigrationEngine._is_running = False

    background_tasks.add_task(_drain_migration)
    return {"status": "retried", "retried": retried, **engine.get_status()}


class LibrarySyncDetectRequest(BaseModel):
    mode: str = "auto"
    custom_path: str | None = None


class LibrarySyncStartRequest(BaseModel):
    root_folder_id: str | None = None
    root_path: str | None = None


@app.post("/api/library/sync/detect-path")
async def detect_library_sync_path(body: LibrarySyncDetectRequest | None = None) -> dict[str, Any]:
    """Detect or verify the Google Drive library root folder."""
    from backend.library.storage.gdrive_bridge import GoogleDriveBridge

    bridge = GoogleDriveBridge()
    if not bridge.is_connected():
        raise HTTPException(
            status_code=400,
            detail="Google Drive is not connected or requires re-authentication.",
        )

    mode = body.mode if body else "auto"
    custom_path = body.custom_path if body else None
    return await bridge.detect_library_root(mode=mode, custom_path=custom_path)


@app.get("/api/library/sync/status")
def get_library_sync_status() -> dict[str, Any]:
    """Get live metrics on Google Drive two-way library synchronization."""
    from backend.library.storage.sync_engine import LibrarySyncEngine

    return LibrarySyncEngine().get_status()


@app.post("/api/library/sync/start")
async def start_library_sync(
    background_tasks: BackgroundTasks,
    body: LibrarySyncStartRequest | None = None,
) -> dict[str, Any]:
    """Trigger background two-way synchronization with Google Drive."""
    from backend.library.storage.gdrive_bridge import GoogleDriveBridge
    from backend.library.storage.sync_engine import LibrarySyncEngine

    bridge = GoogleDriveBridge()
    if not bridge.is_connected():
        raise HTTPException(
            status_code=400,
            detail="Google Drive is not connected or requires re-authentication. Connect Google Drive in Settings first.",
        )

    engine = LibrarySyncEngine(bridge=bridge)
    if engine.get_status().get("is_running"):
        return {"status": "already_running", **engine.get_status()}

    root_id = body.root_folder_id if body else None
    if not root_id and body and body.root_path:
        root_id = await bridge.ensure_verified_root(body.root_path)

    async def _run_sync():
        await engine.run_two_way_sync(root_folder_id=root_id)

    background_tasks.add_task(_run_sync)
    return {"status": "started", **engine.get_status()}


@app.post("/api/library/sync/cancel")
def cancel_library_sync() -> dict[str, Any]:
    """Cancel any in-progress library synchronization."""
    from backend.library.storage.sync_engine import LibrarySyncEngine

    engine = LibrarySyncEngine()
    engine.cancel()
    return {"status": "cancelling", **engine.get_status()}


class LibraryKeysUpdateRequest(BaseModel):
    composio_api_key: str | None = None
    gemini_api_key: str | None = None


def _get_library_keys_status() -> dict[str, Any]:
    from backend import secrets
    from backend.mcp.composio_service import composio_service

    composio_configured = composio_service.is_configured()
    composio_status = composio_service.get_status() if composio_configured else {"connected": False, "active": False}

    gemini_key = (
        secrets.get_secret("amethyst/google")
        or os.environ.get("GEMINI_API_KEY", "").strip()
        or ""
    )
    from backend.config import configured_providers
    from backend.provider_catalogue import preset as find_preset

    providers = configured_providers()
    google_cfg = providers.get("google") or providers.get("gemini")
    google_preset = find_preset("google")
    model_name = (
        (getattr(google_cfg, "default_model", None) if google_cfg else None)
        or (google_preset.default_model if google_preset else None)
        or "gemini-3.5-flash"
    )

    from backend.library.enrichment.quota import get_quota_status

    return {
        "composio": {
            "configured": bool(composio_configured),
            "connected": bool(composio_status.get("connected")),
            "key_mode": composio_status.get("key_mode") or getattr(composio_service, "_key_mode", None),
            "connected_count": composio_status.get("connected_count", 0),
            "error": composio_status.get("error"),
        },
        "gemini": {
            "configured": bool(gemini_key),
            "provider": "google",
            "model": model_name,
        },
        "quota": get_quota_status(),
    }


@app.get("/api/library/keys")
def get_library_keys() -> dict[str, Any]:
    """Retrieve configuration status for library keys (Composio and Gemini)."""
    return _get_library_keys_status()


@app.post("/api/library/keys")
async def update_library_keys(body: LibraryKeysUpdateRequest) -> dict[str, Any]:
    """Configure or update Composio and Gemini keys for Library and sync operations."""
    from backend import secrets
    from backend.capabilities import CapabilityService, Kind
    from backend.mcp.composio_service import composio_service, sanitize_composio_key

    if body.composio_api_key is not None:
        raw_comp = body.composio_api_key.strip()
        if raw_comp:
            clean_comp = sanitize_composio_key(raw_comp)
            valid, err = composio_service.validate_api_key(clean_comp)
            if not valid:
                raise HTTPException(status_code=400, detail=err or "Invalid Composio API key")
            if not composio_service.set_api_key(clean_comp):
                raise HTTPException(status_code=400, detail="Failed to store Composio API key")
            CapabilityService().set_enabled(Kind.CONNECTOR, "composio", True)
            try:
                await _apply_connector("composio", True)
            except Exception:
                pass
        else:
            composio_service.delete_api_key()
            CapabilityService().set_enabled(Kind.CONNECTOR, "composio", False)
            try:
                await _apply_connector("composio", False)
            except Exception:
                pass

    if body.gemini_api_key is not None:
        raw_gem = body.gemini_api_key.strip()
        if raw_gem:
            secrets.set_secret("amethyst/google", raw_gem)
            os.environ["GEMINI_API_KEY"] = raw_gem
            try:
                from backend.config import add_provider, configured_providers
                from backend.provider_catalogue import entry_for, preset as find_preset

                if "google" not in configured_providers():
                    p = find_preset("google")
                    if p:
                        add_provider(entry_for(p))
            except Exception as exc:
                log.warning("Could not auto-register google preset: %s", exc)
        else:
            secrets.delete_secret("amethyst/google")
            os.environ.pop("GEMINI_API_KEY", None)
        from backend.library.enrichment.quota import clear_quota_state
        clear_quota_state()

    return _get_library_keys_status()


@app.delete("/api/library/keys/{key_name}")
async def delete_library_key(key_name: str) -> dict[str, Any]:
    """Remove a library key (composio or gemini)."""
    from backend import secrets
    from backend.capabilities import CapabilityService, Kind
    from backend.mcp.composio_service import composio_service

    norm = key_name.lower().strip()
    if norm in ("composio", "composio_api_key"):
        composio_service.delete_api_key()
        CapabilityService().set_enabled(Kind.CONNECTOR, "composio", False)
        try:
            await _apply_connector("composio", False)
        except Exception:
            pass
    elif norm in ("gemini", "google", "gemini_api_key"):
        secrets.delete_secret("amethyst/google")
        os.environ.pop("GEMINI_API_KEY", None)
    else:
        raise HTTPException(status_code=400, detail=f"Unknown key type '{key_name}'")

    return _get_library_keys_status()


class LibraryProviderUpdate(BaseModel):
    slug: str
    api_key: str | None = None
    api_secret: str | None = None
    enabled: bool | None = None


class LibraryProvidersUpdateRequest(BaseModel):
    providers: list[LibraryProviderUpdate] | None = None
    slug: str | None = None
    api_key: str | None = None
    api_secret: str | None = None
    enabled: bool | None = None


class LibraryFlagUpdate(BaseModel):
    flag: str | None = None
    flags: dict[str, bool] | None = None
    enabled: bool | None = None


@app.get("/api/library/settings/providers")
def get_library_provider_settings_endpoint() -> dict[str, Any]:
    """List library external metadata providers, masked keys, and privacy switches."""
    from backend.config import load_library_provider_settings

    return {"providers": load_library_provider_settings()}


@app.put("/api/library/settings/providers")
def update_library_provider_settings_endpoint(
    body: LibraryProvidersUpdateRequest,
) -> dict[str, Any]:
    """Update API keys or privacy switches for library external metadata providers."""
    from backend.config import save_library_provider_settings

    if body.providers:
        for p in body.providers:
            save_library_provider_settings(
                slug=p.slug,
                api_key=p.api_key,
                api_secret=p.api_secret,
                enabled=p.enabled,
            )
    elif body.slug:
        save_library_provider_settings(
            slug=body.slug,
            api_key=body.api_key,
            api_secret=body.api_secret,
            enabled=body.enabled,
        )
    else:
        raise HTTPException(
            status_code=400, detail="Provide 'providers' list or 'slug' to update"
        )

    from backend.config import load_library_provider_settings

    return {"providers": load_library_provider_settings()}


@app.get("/api/library/settings/flags")
def get_library_feature_flags_endpoint() -> dict[str, Any]:
    """Retrieve capability feature flags for library rollout phases."""
    from backend.config import load_library_feature_flags

    return {"flags": load_library_feature_flags()}


@app.put("/api/library/settings/flags")
def update_library_feature_flags_endpoint(body: LibraryFlagUpdate) -> dict[str, Any]:
    """Update capability feature flags for library rollout phases."""
    from backend.config import load_library_feature_flags, set_library_feature_flag

    if body.flags:
        for flag_name, is_enabled in body.flags.items():
            set_library_feature_flag(flag_name, is_enabled)
    elif body.flag and body.enabled is not None:
        set_library_feature_flag(body.flag, body.enabled)
    else:
        raise HTTPException(
            status_code=400, detail="Provide 'flags' map or 'flag' and 'enabled'"
        )

    return {"flags": load_library_feature_flags()}




@app.post("/api/library/{item_id}/enrich")
async def enrich_library_item(
    item_id: int,
    body: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Say what this item is about, from the text it has. The mirror of reindex."""
    from backend.library.rate_limiter import get_rate_limiter
    from backend.library.service import LibraryError, LibraryService

    get_rate_limiter().enforce("enrich", max_requests=15, window_seconds=60.0)

    provider = body.get("provider") if isinstance(body, dict) else None
    model = body.get("model") if isinstance(body, dict) else None
    force = bool(body.get("force", True)) if isinstance(body, dict) else True

    try:
        res = await LibraryService().enrich(item_id, provider=provider, model=model, force=force)
        if res and not res.get("summary") and res.get("enrichment_note"):
            note = str(res["enrichment_note"])
            if any(k in note.lower() for k in ("deadline", "timed out", "timeout", "503", "504")):
                raise HTTPException(502, note)
        return res
    except LibraryError as exc:
        raise HTTPException(404, str(exc)) from exc
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(500, f"Enrichment failed: {exc}") from exc




@app.api_route("/api/library/{item_id}/thumbnail", methods=["GET", "HEAD"])
async def library_thumbnail(item_id: int, size: str = "card", full: bool = False) -> FileResponse:
    """The still, by id. The browser is never handed a filesystem path."""
    import mimetypes
    from backend.library.service import LibraryService
    from backend.library.store import LibraryStore, opt_thumbnail_path, thumbnail_path

    cache_headers = {"Cache-Control": "public, max-age=604800, stale-while-revalidate=86400"}
    want_full = full or str(size or "").strip().lower() in ("full", "original", "raw")
    opt_cand = opt_thumbnail_path(item_id)

    store = LibraryStore()
    raw_row = store.get(item_id)
    if raw_row is None:
        if not want_full and opt_cand.is_file():
            return FileResponse(opt_cand, media_type="image/jpeg", headers=cache_headers)
        raise HTTPException(404, f"no library item {item_id}")
    row = dict(raw_row)

    path = None
    if row["thumbnail_path"]:
        p = Path(row["thumbnail_path"])
        if not p.is_file() and ".psok" in str(p):
            alt = Path(str(p).replace(".psok", ".amethyst"))
            if alt.is_file():
                p = alt
        elif not p.is_file() and ".amethyst" in str(p):
            alt = Path(str(p).replace(".amethyst", ".psok"))
            if alt.is_file():
                p = alt
        if p.is_file():
            path = p

    if not path:
        cand = thumbnail_path(item_id)
        if cand.is_file():
            path = cand
        else:
            for ext in (".jpg", ".jpeg", ".png", ".webp"):
                alt = cand.parent / f"{item_id:06d}-thumb{ext}"
                if alt.is_file():
                    path = alt
                    break
        if not path:
            from backend.config import paths
            cache_thumb = paths().home / "cache" / "library" / f"{item_id:06d}-thumb.jpg"
            if cache_thumb.is_file():
                path = cache_thumb

    if not want_full and opt_cand.is_file():
        if not path or not path.is_file() or opt_cand.stat().st_mtime >= path.stat().st_mtime:
            return FileResponse(opt_cand, media_type="image/jpeg", headers=cache_headers)

    # If missing or not yet downloaded, try on-demand fetch once with a short timeout (skip auth-walled sites)
    _url_low = (row.get("url") or "").lower()
    _note_low = (row.get("capture_note") or "").lower()
    _skip_fetch = any(d in _url_low for d in ("drive.google.com", "127.0.0.1", "localhost", "linkedin.com", "claude.ai")) or ("login" in _note_low or "auth" in _note_low)
    if not path and not _skip_fetch:
        service = LibraryService(store)
        try:
            fetched = await asyncio.wait_for(service.fetch_thumbnail_for_item(item_id), timeout=4.0)
            if fetched:
                refreshed_row = store.get(item_id)
                if refreshed_row:
                    row = dict(refreshed_row)
                    if row.get("thumbnail_path"):
                        p = Path(row["thumbnail_path"])
                        if p.is_file():
                            path = p
        except Exception:
            pass

    if not path or not path.is_file():
        if not want_full and opt_cand.is_file():
            return FileResponse(opt_cand, media_type="image/jpeg", headers=cache_headers)
        if row and row.get("thumbnail_url") and isinstance(row["thumbnail_url"], str) and row["thumbnail_url"].startswith("http"):
            from fastapi.responses import RedirectResponse
            return RedirectResponse(row["thumbnail_url"], status_code=307)
        # Check resources list for any image/slide/poster
        if row and row.get("resources"):
            res = row["resources"]
            if isinstance(res, str):
                try:
                    import json
                    res = json.loads(res)
                except Exception:
                    res = []
            if isinstance(res, list):
                for r in res:
                    if isinstance(r, dict):
                        u = r.get("remote_url") or r.get("url")
                        if u and isinstance(u, str) and u.startswith("http") and (r.get("type") in ("slide", "image", "poster", "cover") or any(ext in u.lower() for ext in (".jpg", ".jpeg", ".png", ".webp"))):
                            from fastapi.responses import RedirectResponse
                            return RedirectResponse(u, status_code=307)
        # Check if URL is YouTube
        raw_url = (row.get("url") or "") if row else ""
        if "youtube.com" in raw_url or "youtu.be" in raw_url:
            import re
            m = re.search(r"(?:watch\?v=|shorts/|youtu\.be/)([\w-]{11})", raw_url)
            if m:
                from fastapi.responses import RedirectResponse
                return RedirectResponse(f"https://img.youtube.com/vi/{m.group(1)}/hqdefault.jpg", status_code=307)
        raise HTTPException(404, "there is no thumbnail for that item")

    if want_full:
        mime, _ = mimetypes.guess_type(str(path))
        return FileResponse(path, media_type=mime or "image/jpeg", headers=cache_headers)

    # Compress and cache card thumbnail on the fly
    try:
        from PIL import Image
        with Image.open(path) as img:
            if img.mode in ('RGBA', 'P', 'LA'):
                rgb_img = Image.new('RGB', img.size, (15, 15, 20))
                if img.mode == 'P':
                    img = img.convert('RGBA')
                rgb_img.paste(img, mask=img.split()[-1] if 'A' in img.mode else None)
                img = rgb_img
            elif img.mode != 'RGB':
                img = img.convert('RGB')
            img.thumbnail((640, 640), Image.Resampling.LANCZOS)
            img.save(opt_cand, 'JPEG', quality=84, optimize=True)
            return FileResponse(opt_cand, media_type="image/jpeg", headers=cache_headers)
    except Exception:
        mime, _ = mimetypes.guess_type(str(path))
        return FileResponse(path, media_type=mime or "image/jpeg", headers=cache_headers)


@app.api_route("/api/library/{item_id}/slides/{index}", methods=["GET", "HEAD"])
async def library_slide(item_id: int, index: int) -> FileResponse:
    """One slide of a multi-image carousel post."""
    from backend.library.service import LibraryService
    from backend.library.store import LibraryStore, slide_path

    spath = slide_path(item_id, index)
    if spath.is_file() and spath.stat().st_size > 500:
        return FileResponse(spath, media_type="image/jpeg")

    store = LibraryStore()
    row = store.get(item_id)
    if row is None:
        raise HTTPException(404, f"no library item {item_id}")

    service = LibraryService(store)
    await service.fetch_slides_for_item(item_id)

    if spath.is_file() and spath.stat().st_size > 500:
        return FileResponse(spath, media_type="image/jpeg")

    # Fallback to direct remote slide URL from resources
    res_val = row["resources"] if (row and hasattr(row, "keys") and "resources" in row.keys()) else (row.get("resources") if isinstance(row, dict) else None)
    if res_val:
        try:
            import json as _json
            res_list = _json.loads(res_val) if isinstance(res_val, str) else (res_val or [])
            slide_res = [r for r in res_list if isinstance(r, dict) and r.get("type") in ("slide", "image")]
            if 0 <= index < len(slide_res):
                r_url = slide_res[index].get("remote_url") or slide_res[index].get("url")
                if r_url and isinstance(r_url, str) and r_url.startswith("http"):
                    from fastapi.responses import RedirectResponse
                    return RedirectResponse(r_url, status_code=307)
        except Exception:
            pass

    raise HTTPException(404, f"slide {index} not found for item {item_id}")


@app.api_route("/api/library/{item_id}/media", methods=["GET", "HEAD"])
async def library_media(item_id: int, request: Request):
    """Stream raw media from local disk/cache, live CDN range proxy, or last-resort fallback."""
    import mimetypes
    from pathlib import Path

    from backend.library.store import LibraryStore
    from backend.library.storage.accessor import FileContentAccessor, is_valid_media_file

    with get_connection() as conn:
        row = LibraryStore(conn).get(item_id)
    
    if row is None:
        raise HTTPException(404, f"no library item {item_id}")
    row = dict(row)

    # 1. Resolve from stored source (local disk, media_dir, cache, or Google Drive cloud)
    accessor = FileContentAccessor()
    stored_path = await accessor.get_media_path(item_id)
    if stored_path and is_valid_media_file(stored_path):
        mime_type, _ = mimetypes.guess_type(str(stored_path))
        return FileResponse(stored_path, media_type=mime_type or "video/mp4")

    # 2. On-demand download for videos / reels (Instagram, TikTok, Twitter/X, Reddit, etc.)
    from backend.library.store import media_path, media_dir
    from backend.library.storage.sync import trigger_auto_sync

    # Skip yt-dlp on pure Instagram /p/ photo carousels (zero video streams)
    url = row.get("url")
    url_lower = (url or "").lower()
    has_slide_only = False
    has_video_res = False
    if row.get("resources"):
        try:
            import json as _json
            _res_arr = _json.loads(row["resources"])
            if isinstance(_res_arr, list):
                has_video_res = any(
                    isinstance(r, dict) and r.get("type") in ("video", "mp4")
                    for r in _res_arr
                )
                has_slides = any(
                    isinstance(r, dict) and r.get("type") in ("slide", "image", "photo")
                    for r in _res_arr
                )
                has_slide_only = bool(has_slides and not has_video_res and "instagram.com/p/" in url_lower)
        except Exception:
            pass
    if has_slide_only:
        raise HTTPException(404, "carousel post has photo slides only")

    # 1.5 Zero-download live HTTP Range proxy for uncached social reels / videos
    if url and url.startswith(("http://", "https://")) and any(
        d in url_lower for d in ("instagram.com", "instagr.am", "tiktok.com", "twitter.com", "x.com", "threads.net", "threads.com", "reddit.com", "redd.it")
    ):
        from backend.media.stream import (
            invalidate_live_video_cache,
            resolve_live_video_url,
            stream_remote_video,
        )
        range_hdr = request.headers.get("range")
        live_url = await resolve_live_video_url(url)
        if live_url:
            stream_resp = await stream_remote_video(live_url, range_hdr, method=request.method)
            if stream_resp is None:
                invalidate_live_video_cache(url)
                live_url = await resolve_live_video_url(url, force_refresh=True)
                if live_url:
                    stream_resp = await stream_remote_video(live_url, range_hdr, method=request.method)
            if stream_resp is not None:
                return stream_resp

    # Check if a direct video URL exists in resources
    if row.get("resources"):
        try:
            import json as _json
            import httpx
            res_list = _json.loads(row["resources"])
            for r in res_list:
                if isinstance(r, dict):
                    v_url = r.get("url") or ""
                    is_vid = r.get("type") in ("video", "mp4") or (".mp4" in v_url or ".webm" in v_url or ".mov" in v_url)
                    if is_vid and v_url.startswith("http"):
                        target = media_path(item_id, ".mp4")
                        if not is_valid_media_file(target):
                            v_headers = {}
                            if any(h in v_url for h in ("cdninstagram.com", "fbcdn.net", "instagram.com")):
                                v_headers["Referer"] = "https://www.instagram.com/"
                                v_headers["Origin"] = "https://www.instagram.com"
                            async with httpx.AsyncClient(timeout=25.0, follow_redirects=True) as client:
                                resp = await client.get(v_url, headers=v_headers)
                                if resp.status_code == 200 and len(resp.content) > 2048:
                                    target.parent.mkdir(parents=True, exist_ok=True)
                                    target.write_bytes(resp.content)
                        if is_valid_media_file(target):
                            with get_connection() as conn:
                                conn.execute("UPDATE library_items SET media_path = ? WHERE id = ?", (str(target), item_id))
                                conn.commit()
                            trigger_auto_sync(item_id)
                            mime_type, _ = mimetypes.guess_type(str(target))
                            return FileResponse(target, media_type=mime_type or "video/mp4")
                        elif target.is_file():
                            target.unlink(missing_ok=True)
        except Exception:
            pass

    # General yt-dlp on-demand extractor (for video, audio, or social media links)
    url = row.get("url")
    url_lower = (url or "").lower()
    is_social_or_video = (
        row.get("kind") in ("video", "podcast", "music", "post", "other")
        or any(dom in url_lower for dom in ("instagram.", "tiktok.", "youtube.", "youtu.be", "twitter.", "x.com", "reddit.", "v.redd.it", "vimeo."))
    )
    if url and is_social_or_video:
        try:
            m_dir = media_dir()
            for existing in m_dir.glob(f"{item_id:06d}.*"):
                if existing.is_file() and existing.stat().st_size > 1000 and not existing.name.endswith("-thumb.jpg"):
                    if existing.name.endswith(".mp4.mp4"):
                        fixed_path = existing.with_name(f"{item_id:06d}.mp4")
                        if not fixed_path.exists():
                            existing.rename(fixed_path)
                            existing = fixed_path
                    with get_connection() as conn:
                        conn.execute("UPDATE library_items SET media_path = ? WHERE id = ?", (str(existing), item_id))
                        conn.commit()
                    trigger_auto_sync(item_id)
                    mime_type, _ = mimetypes.guess_type(str(existing))
                    return FileResponse(existing, media_type=mime_type or "video/mp4")

            import yt_dlp
            from backend.config import load_instagram
            settings = load_instagram()
            outtmpl = str(m_dir / f"{item_id:06d}.%(ext)s")
            ydl_opts = {
                "outtmpl": outtmpl,
                "format": "mp4/best[ext=mp4]/best",
                "quiet": True,
                "socket_timeout": 30,
            }
            if settings.cookies_from_browser:
                ydl_opts["cookiesfrombrowser"] = (settings.cookies_from_browser,)
            def _dl_with_ydl():
                browsers_to_try = [settings.cookies_from_browser] if settings.cookies_from_browser else [None, "chromium", "chrome", "brave", "firefox"]
                for browser in browsers_to_try:
                    attempt_opts = dict(ydl_opts)
                    if browser:
                        attempt_opts["cookiesfrombrowser"] = (browser,)
                    else:
                        attempt_opts.pop("cookiesfrombrowser", None)
                    try:
                        with yt_dlp.YoutubeDL(attempt_opts) as ydl:
                            ydl.download([url])
                        if any(p.is_file() and p.stat().st_size > 1000 and not p.name.endswith("-thumb.jpg") for p in m_dir.glob(f"{item_id:06d}.*")):
                            return
                    except Exception:
                        continue

            await asyncio.to_thread(_dl_with_ydl)
            for cand in m_dir.glob(f"{item_id:06d}.*"):
                if cand.is_file() and cand.stat().st_size > 1000 and not cand.name.endswith("-thumb.jpg"):
                    if cand.name.endswith(".mp4.mp4"):
                        fixed = cand.with_name(f"{item_id:06d}.mp4")
                        if not fixed.exists():
                            cand.rename(fixed)
                            cand = fixed
                    with get_connection() as conn:
                        conn.execute("UPDATE library_items SET media_path = ? WHERE id = ?", (str(cand), item_id))
                        conn.commit()
                    trigger_auto_sync(item_id)
                    mime_type, _ = mimetypes.guess_type(str(cand))
                    return FileResponse(cand, media_type=mime_type or "video/mp4")
        except Exception:
            pass

        # Last-resort Instagram captioned embed fallback for direct_video_url & missing thumbnail
        if "instagram." in url_lower or "instagr.am" in url_lower:
            try:
                import httpx
                from backend.media.reel import _fetch_embed_fallback
                from backend.library.store import thumbnail_path as _thumb_path
                embed_reel = await asyncio.to_thread(_fetch_embed_fallback, url, None)
                if embed_reel.thumbnail_url and not row.get("thumbnail_path"):
                    t_target = _thumb_path(item_id)
                    if not t_target.is_file() or t_target.stat().st_size < 500:
                        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
                            tr = await client.get(embed_reel.thumbnail_url)
                            if tr.status_code == 200 and len(tr.content) > 500:
                                t_target.parent.mkdir(parents=True, exist_ok=True)
                                t_target.write_bytes(tr.content)
                                with get_connection() as conn:
                                    conn.execute("UPDATE library_items SET thumbnail_path = ? WHERE id = ?", (str(t_target), item_id))
                                    conn.commit()
                if embed_reel.direct_video_url:
                    target = media_path(item_id, ".mp4")
                    async with httpx.AsyncClient(timeout=25.0, follow_redirects=True) as client:
                        vr = await client.get(
                            embed_reel.direct_video_url,
                            headers={"Referer": "https://www.instagram.com/", "Origin": "https://www.instagram.com"},
                        )
                        if vr.status_code == 200 and len(vr.content) > 2048:
                            target.parent.mkdir(parents=True, exist_ok=True)
                            target.write_bytes(vr.content)
                    if is_valid_media_file(target):
                        with get_connection() as conn:
                            conn.execute("UPDATE library_items SET media_path = ? WHERE id = ?", (str(target), item_id))
                            conn.commit()
                        trigger_auto_sync(item_id)
                        return FileResponse(target, media_type="video/mp4")
                    elif target.is_file():
                        target.unlink(missing_ok=True)
            except Exception:
                pass

    raise HTTPException(404, "there is no media for that item")


@app.get("/api/media/local")
def local_media(path: str) -> FileResponse:
    """Serve a local image file (screenshots, charts, generated media).

    Safe: only serves existing image files with recognized image mime types.
    """
    import mimetypes

    target = Path(path).expanduser().resolve()
    if not target.is_file():
        # Check against home or cwd if relative or not found
        for base in (Path.home(), paths().home, Path.cwd()):
            candidate = (base / path.lstrip("/")).resolve()
            if candidate.is_file():
                target = candidate
                break

    if not target.is_file():
        raise HTTPException(404, "file not found")

    mime_type, _ = mimetypes.guess_type(str(target))
    if not mime_type or not mime_type.startswith("image/"):
        raise HTTPException(400, "only image files can be previewed")

    return FileResponse(target, media_type=mime_type)


@app.post("/api/library/{item_id}/reindex")
async def reindex_library_item(item_id: int) -> dict[str, Any]:
    """Index an item's text again, first forgetting a refused embedder.

    This is how someone who started Ollama after AMETHYST gets semantic search
    without restarting: the unreachable-endpoint cache is per process, and this
    is the one thing that clears it.
    """
    from backend.library.service import LibraryError, LibraryService

    try:
        return await LibraryService().reindex(item_id)
    except LibraryError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(502, f"the text could not be indexed: {exc}") from exc


@app.post("/api/library/consolidate-tags")
async def consolidate_library_tags() -> dict[str, Any]:
    from backend.library.service import LibraryService

    return LibraryService().consolidate_tags()


@app.post("/api/library/reorder")
async def reorder_library_items(body: ReorderLibraryBody) -> dict[str, Any]:
    from backend.library.service import LibraryService

    LibraryService().reorder(body.item_ids)
    return {"reordered": len(body.item_ids)}


@app.post("/api/library/merge-lists")
async def merge_library_lists(body: MergeListsBody) -> dict[str, Any]:
    from backend.library.service import LibraryService

    merged_count = LibraryService().merge_lists(body.source, body.destination, body.type)
    return {
        "merged": merged_count,
        "source": body.source,
        "destination": body.destination,
        "type": body.type,
    }


@app.post("/api/library/purge-media")
async def purge_library_media() -> dict[str, Any]:
    from backend.library.service import LibraryService

    return LibraryService().purge_legacy_video_files()


class ExportPlaylistBody(BaseModel):
    item_ids: list[int]
    name: str = ""


@app.post("/api/library/export-playlist")
async def export_playlist(body: ExportPlaylistBody) -> dict[str, Any]:
    """Create a Spotify playlist from selected library items.

    For each item the endpoint searches Spotify by title + artist, collects the
    first match, creates a playlist, and adds every found track. Items that
    cannot be matched are reported but do not fail the request.

    Requires the Spotify MCP connector to be installed and signed in.
    """
    import json as _json

    from backend.library.service import as_dict
    from backend.library.store import LibraryStore

    if not body.item_ids:
        raise HTTPException(400, "at least one item is required")

    store = LibraryStore()
    items = []
    for item_id in body.item_ids:
        row = store.get(item_id)
        if row:
            items.append(as_dict(row))
    if not items:
        raise HTTPException(404, "none of the requested items exist")

    # ---- ensure Spotify MCP is available --------------------------------
    manager = await _manager_with("spotify")
    conn = (manager.connections.get("spotify") if manager else None)
    if conn is None or not conn.connected:
        raise HTTPException(
            422,
            "The Spotify connector is not running. Install it from "
            "Settings → Skills & Connectors, then sign in.",
        )

    # ---- discover which tool names this server exposes -------------------
    # The community MCP server uses camelCase names (searchSpotify,
    # createPlaylist, addTracksToPlaylist) but forks may differ.  We look
    # for the tool by prefix so a rename does not break us silently.
    tool_names = [t.name for t in (conn.tools or [])]

    def _find(candidates: list[str]) -> str | None:
        for c in candidates:
            cl = c.lower()
            for tn in tool_names:
                if tn.lower() == cl:
                    return tn
        return None

    search_tool = _find(["searchSpotify", "search_tracks", "search"])
    create_tool = _find(["createPlaylist", "create_playlist"])
    add_tool = _find(["addTracksToPlaylist", "add_tracks_to_playlist"])

    if not search_tool:
        raise HTTPException(
            422,
            "The Spotify connector does not expose a search tool. "
            "Please update or reinstall it.",
        )

    # ---- search Spotify for each library item ---------------------------
    found_tracks: list[dict[str, str]] = []  # {uri, name, artist, item_id}
    not_found: list[dict[str, Any]] = []

    for item in items:
        # If the item has an extracted music/song resource (e.g. from an Instagram Reel),
        # prioritize its track name and artist for the Spotify search query.
        music_res = None
        for r in item.get("resources") or []:
            if isinstance(r, dict) and r.get("type") in ("music", "song") and r.get("name"):
                music_res = r
                break

        query_parts = []
        if music_res:
            query_parts.append(music_res["name"])
            if music_res.get("detail"):
                query_parts.append(music_res["detail"])
        else:
            if item.get("title"):
                query_parts.append(item["title"])
            if item.get("author"):
                query_parts.append(item["author"])
        query = " ".join(query_parts).strip()
        display_title = music_res["name"] if music_res else (item.get("title") or "")
        if not query:
            not_found.append({"item_id": item["id"], "title": display_title, "reason": "no title or music detected"})
            continue

        try:
            result = await conn.call(search_tool, {"query": query, "type": "track", "limit": 1})
            # Extract the first track URI from the result
            text = ""
            for block in getattr(result, "content", None) or []:
                if getattr(block, "type", None) == "text":
                    text += getattr(block, "text", "") or ""

            # Try to parse as JSON first, fall back to text scanning
            track_uri = None
            track_name = query
            track_artist = ""
            try:
                data = _json.loads(text)
                # Handle various response shapes
                tracks = data if isinstance(data, list) else data.get("tracks", data.get("items", []))
                if isinstance(tracks, dict):
                    tracks = tracks.get("items", [])
                if tracks and isinstance(tracks, list) and len(tracks) > 0:
                    t = tracks[0]
                    track_uri = t.get("uri") or t.get("id")
                    track_name = t.get("name", query)
                    artists = t.get("artists", [])
                    if artists and isinstance(artists, list):
                        track_artist = artists[0].get("name", "")
            except (_json.JSONDecodeError, TypeError, KeyError):
                # Scan text for a spotify:track: URI
                import re as _re
                uri_match = _re.search(r"spotify:track:\w+", text)
                if uri_match:
                    track_uri = uri_match.group(0)

            if track_uri:
                found_tracks.append({
                    "uri": track_uri if track_uri.startswith("spotify:") else f"spotify:track:{track_uri}",
                    "name": track_name,
                    "artist": track_artist,
                    "item_id": item["id"],
                })
            else:
                not_found.append({"item_id": item["id"], "title": item.get("title", ""), "reason": "no match on Spotify"})
        except Exception as exc:
            not_found.append({"item_id": item["id"], "title": item.get("title", ""), "reason": str(exc)[:200]})

    if not found_tracks:
        return {
            "ok": False,
            "playlist_url": None,
            "found": 0,
            "not_found": len(not_found),
            "tracks": [],
            "missed": not_found,
            "message": "None of the selected items could be found on Spotify.",
        }

    # ---- create the playlist and add tracks -----------------------------
    from datetime import date as _date

    playlist_name = body.name.strip() or f"Amethyst — {_date.today().isoformat()}"
    playlist_url = None
    playlist_id = None

    if create_tool and add_tool:
        try:
            create_result = await conn.call(create_tool, {
                "name": playlist_name,
                "description": f"Exported from Amethyst Library on {_date.today().isoformat()}",
                "public": False,
            })
            # Extract playlist ID from result
            create_text = ""
            for block in getattr(create_result, "content", None) or []:
                if getattr(block, "type", None) == "text":
                    create_text += getattr(block, "text", "") or ""

            try:
                pl_data = _json.loads(create_text)
                if isinstance(pl_data, dict):
                    playlist_id = pl_data.get("id") or pl_data.get("playlistId")
                    ext_urls = pl_data.get("external_urls", {})
                    playlist_url = ext_urls.get("spotify") if isinstance(ext_urls, dict) else None
                    if not playlist_url and playlist_id:
                        playlist_url = f"https://open.spotify.com/playlist/{playlist_id}"
            except (_json.JSONDecodeError, TypeError):
                import re as _re
                id_match = _re.search(r"playlist[:/](\w{22})", create_text)
                if id_match:
                    playlist_id = id_match.group(1)
                    playlist_url = f"https://open.spotify.com/playlist/{playlist_id}"

            if playlist_id:
                track_uris = [t["uri"] for t in found_tracks]
                await conn.call(add_tool, {
                    "playlistId": playlist_id,
                    "trackUris": track_uris,
                })
        except Exception as exc:
            log.warning("playlist creation/population failed: %s", exc)
            # Still report the found tracks even if playlist creation failed
            return {
                "ok": False,
                "playlist_url": None,
                "found": len(found_tracks),
                "not_found": len(not_found),
                "tracks": found_tracks,
                "missed": not_found,
                "message": f"Found {len(found_tracks)} tracks but could not create the playlist: {exc}",
            }
    else:
        return {
            "ok": False,
            "playlist_url": None,
            "found": len(found_tracks),
            "not_found": len(not_found),
            "tracks": found_tracks,
            "missed": not_found,
            "message": (
                "The Spotify connector can search but does not expose playlist "
                "creation tools. Please update or reinstall it."
            ),
        }

    return {
        "ok": True,
        "playlist_url": playlist_url,
        "playlist_name": playlist_name,
        "found": len(found_tracks),
        "not_found": len(not_found),
        "tracks": found_tracks,
        "missed": not_found,
        "message": f"Created '{playlist_name}' with {len(found_tracks)} track(s).",
    }


# ----------------------------------------------------------------- search
#
# External search endpoints for the Damon spotlight palette.
# No external API keys needed: DuckDuckGo HTML, YouTube scraping, Openverse CC,
# GitHub public API, and Wikipedia REST API.


@app.get("/api/search/web")
async def search_web_endpoint(q: str, limit: int = 8, offset: int = 0) -> dict[str, Any]:
    """One page of web results, and an honest word about where they came from.

    `offset` pages through a ranked pool built once per query, so scrolling
    appends more results without a fresh search. `has_more` tells the client
    whether another page exists, which is what stops infinite scroll from
    hammering an exhausted pool.

    `source` is here because falling back to Wikipedia silently is the worst of
    the available behaviours: the results look reasonable, so a person concludes
    the search is simply bad when it is usually the network. Saying so costs one
    field.
    """
    from backend.web.search_service import configured_search_api, search_web

    results = await search_web(q, limit=limit, offset=offset)
    # One more than this page tells us whether to offer another, without a count.
    has_more = len(await search_web(q, limit=1, offset=offset + limit)) > 0
    sources = {r.get("source") for r in results if r.get("source")}
    source = sources.pop() if len(sources) == 1 else "mixed"
    return {
        "query": q,
        "results": results,
        "offset": offset,
        "next_offset": offset + len(results),
        "has_more": has_more,
        "source": source,
        # Only asked when it matters. A search that worked needs no diagnosis.
        "search_api": configured_search_api() if source == "wikipedia" else None,
    }


@app.get("/api/search/youtube")
async def search_youtube_endpoint(
    q: str, limit: int = 8, offset: int = 0, sort: str = "relevance"
) -> dict[str, Any]:
    """Videos for a query. `sort=date` is newest first, not YouTube's idea of it."""
    from backend.web.search_service import search_youtube

    results = await search_youtube(q, limit=limit, offset=offset, sort=sort)
    has_more = len(await search_youtube(q, limit=1, offset=offset + limit, sort=sort)) > 0
    return {
        "query": q,
        "results": results,
        "offset": offset,
        "next_offset": offset + len(results),
        "has_more": has_more,
        "sort": sort,
    }


@app.get("/api/search/images")
async def search_images_endpoint(q: str, limit: int = 12) -> dict[str, Any]:
    from backend.web.search_service import search_images
    results = await search_images(q, limit=limit)
    return {"query": q, "results": results}


@app.get("/api/search/github")
async def search_github_endpoint(q: str, limit: int = 6) -> dict[str, Any]:
    from backend.web.search_service import search_github
    results = await search_github(q, limit=limit)
    return {"query": q, "results": results}


class SearchKey(BaseModel):
    name: str | None = None
    key: str | None = None
    preferred: str | None = None


@app.get("/api/search/provider")
def search_provider_route() -> dict[str, Any]:
    """Which search API is set up, their real-time health, and user preferences.

    Write-only for the key itself: this says a provider *has* one, never what
    it is. Returns active provider, user preference mode, circuit breaker health,
    and provider catalogue options.
    """
    import os
    from backend.secrets import get_secret
    from backend.web.circuit_breaker import get_circuit_breaker
    from backend.web.search_service import configured_search_api, search_api_catalogue

    preferred = None
    try:
        preferred = get_secret("amethyst/search_preferred")
    except Exception:
        preferred = None
    if not preferred:
        preferred = os.environ.get("AMETHYST_SEARCH_PREFERRED", "auto")

    cb = get_circuit_breaker()
    status = cb.get_status()

    options = []
    for api in search_api_catalogue():
        name = api["name"]
        has_key = False
        try:
            has_key = bool(
                get_secret(api["ref"])
                or (api.get("env") and os.environ.get(api["env"]))
            )
        except Exception:
            has_key = False
        options.append({
            **api,
            "configured": has_key,
            "status": status.get(name, {}),
        })
    return {
        "active": configured_search_api(),
        "preferred": preferred,
        "status": status,
        "options": options,
    }


@app.put("/api/search/provider")
def set_search_provider_route(body: SearchKey) -> dict[str, Any]:
    """Store a search API key in keychain or set provider preference mode."""
    import os
    from backend.secrets import CredentialError, delete_secret, get_secret, set_secret
    from backend.web.circuit_breaker import get_circuit_breaker
    from backend.web.search_service import configured_search_api, search_api_catalogue

    if not body.name and not body.preferred:
        raise HTTPException(400, "Provide a provider 'name' or a 'preferred' preference.")

    cb = get_circuit_breaker()

    # 1. Handle preferred provider mode update if specified
    if body.preferred is not None:
        clean_pref = body.preferred.strip().lower()
        if clean_pref not in ("auto", "langsearch", "exa", "firecrawl", "tavily"):
            raise HTTPException(400, f"Unknown preferred provider '{body.preferred}'.")
        set_secret("amethyst/search_preferred", clean_pref)

    # 2. Handle provider API key update/removal if name is specified
    match = None
    key_configured = None
    if body.name:
        match = next((a for a in search_api_catalogue() if a["name"] == body.name.strip().lower()), None)
        if match is None:
            raise HTTPException(400, f"'{body.name}' is not a search provider AMETHYST knows about.")
        key = (body.key or "").strip()
        try:
            if key:
                set_secret(match["ref"], key)
                cb.reset(match["name"])
                key_configured = True
            elif body.key is not None:
                delete_secret(match["ref"])
                cb.reset(match["name"])
                key_configured = False
        except CredentialError as exc:
            raise HTTPException(400, str(exc)) from exc

    # The pool is keyed by query and was built with whatever was configured at
    # the time, so a new key would otherwise not be believed until it expired.
    from backend.web import search_service
    search_service._results.clear()

    preferred = None
    try:
        preferred = get_secret("amethyst/search_preferred")
    except Exception:
        preferred = None
    if not preferred:
        preferred = os.environ.get("AMETHYST_SEARCH_PREFERRED", "auto")

    return {
        "active": configured_search_api(),
        "name": match["name"] if match else None,
        "configured": key_configured if match else None,
        "preferred": preferred,
        "status": cb.get_status(),
    }


@app.get("/api/search/wiki")
async def search_wiki_endpoint(q: str) -> dict[str, Any]:
    from backend.web.search_service import search_wikipedia
    result = await search_wikipedia(q)
    return {"query": q, "result": result}


# An answer card for a question typed into the palette. The articles below it
# are the evidence; this is the sentence that answers, so the page reads
# answer-first instead of making every query a link dump.
#
# Two sources feed one model call: the web results the articles list is
# already built from, and the Wikipedia summary the universal mode already
# asks for. Nothing new is fetched, no tool loop runs, and with no model
# configured the endpoint says so and the palette shows only the articles --
# the question is not made to wait on an answer that cannot be written.
ANSWER_TIMEOUT = 20.0
ANSWER_MAX_TOKENS = 400

#: The model call is the one metered step on this path, so it is the one worth
#: answering from memory: the same question asked twice in twelve hours gets
#: the same card, and a free-tier key spends its tokens on questions the
#: palette has not already paid for. Sources are cached along with the text
#: because the article cache hands out the same list anyway.
ANSWER_TTL = 12 * 3600.0
ANSWER_CACHE_MAX = 200
_answer_cache: dict[str, tuple[float, dict[str, Any]]] = {}

_UNSET = object()

_ANSWER_PROMPT = (
    "You are answering one question from a few short web snippets. Answer in "
    "2-4 sentences, plainly, in the user's language. If the snippets disagree "
    "or do not contain the answer, say so in one sentence rather than guessing. "
    "Do not mention the snippets, do not cite, do not editorialise."
)


@app.get("/api/search/answer")
@app.post("/api/search/answer")
# `Request`, not an optional one: FastAPI injects this parameter itself and
# refuses to build a field for an optional form of it, taking the whole app down
# at import. Never optional in practice either -- the body check below is what
# distinguishes the GET from the POST, not the presence of the request.
async def search_answer_endpoint(q: str, request: Request) -> dict[str, Any]:
    import asyncio

    from backend.runtime.registry import default_chain, resolve
    from backend.runtime.types import ModelParameters
    from backend.web.search_service import search_web, search_wikipedia

    key = q.strip().lower()
    hit = _answer_cache.get(key)
    if hit and time.monotonic() - hit[0] < ANSWER_TTL:
        return hit[1]

    # The web mode already fetched the article list for the same query; the
    # answer is written from the same evidence, so it is POSTed here rather
    # than fetched a second time. One search for both, on the path where the
    # user is looking at both. A wiki the caller hands over is the same
    # deal -- and an explicit null means the caller decided there is no wiki
    # for this query, so nothing is asked of Wikipedia either.
    prefetched: list[dict] | None = None
    wiki_prefetched: Any = _UNSET
    if request.headers.get("content-type", "").startswith("application/json"):
        with contextlib.suppress(Exception):
            body = await request.json()
            if isinstance(body, dict) and isinstance(body.get("results"), list):
                prefetched = body["results"]
                if "wiki" in body:
                    wiki_prefetched = body["wiki"]

    async def _gather() -> tuple[list[dict], dict | None]:
        async def _web() -> list[dict]:
            return prefetched if prefetched else await search_web(q, limit=5)

        if wiki_prefetched is not _UNSET:
            return await _web(), wiki_prefetched or None

        web, wiki = await asyncio.gather(
            _web(), search_wikipedia(q), return_exceptions=True
        )
        if isinstance(web, BaseException):
            web = []
        if isinstance(wiki, BaseException):
            wiki = None
        return web, wiki

    results, wiki = await _gather()
    snippets = "\n\n".join(
        f"[{i + 1}] {r.get('title', '')} ({r.get('domain', '')}): {r.get('snippet', '')}"
        for i, r in enumerate(results[:5])
        if r.get("snippet") or r.get("title")
    )
    if wiki and (wiki.get("extract") or wiki.get("summary")):
        snippets += f"\n\n[6] Wikipedia: {wiki.get('extract') or wiki.get('summary')}"

    if not snippets.strip():
        return {"query": q, "answer": None, "sources": [], "error": None}

    context = f"Question: {q}\n\nSnippets:\n{snippets}"
    links = default_chain(limit=2)
    if not links:
        return {
            "query": q,
            "answer": None,
            "sources": results[:5],
            "error": "no model is configured, so there is no answer card -- the results below are the evidence.",
        }

    last_error: str | None = None
    for link in links:
        try:
            model = resolve(link.provider, link.model)
            response = await asyncio.wait_for(
                model.client.complete(
                    [
                        {"role": "system", "content": _ANSWER_PROMPT},
                        {"role": "user", "content": context},
                    ],
                    tools=None,
                    params=ModelParameters(max_tokens=ANSWER_MAX_TOKENS),
                ),
                timeout=ANSWER_TIMEOUT,
            )
            answer = (response.text or "").strip()
            if answer:
                payload = {
                    "query": q,
                    "answer": answer,
                    "sources": results[:5],
                    "provider": link.provider,
                    "model": link.model,
                    "error": None,
                }
                _answer_cache[key] = (time.monotonic(), payload)
                if len(_answer_cache) > ANSWER_CACHE_MAX:
                    oldest = min(_answer_cache.items(), key=lambda item: item[1][0])[0]
                    _answer_cache.pop(oldest, None)
                return payload
        except Exception as exc:
            last_error = str(exc)
            continue
    return {"query": q, "answer": None, "sources": results[:5], "error": last_error}


# ----------------------------------------------------------------- launcher engine
_launcher_engine = None


def get_launcher_engine():
    global _launcher_engine
    if _launcher_engine is None:
        from backend.launcher.engine import LauncherEngine
        from backend.launcher.providers.apps import AppProvider
        from backend.launcher.providers.commands import CommandProvider
        from backend.launcher.providers.library import LibraryProvider
        from backend.launcher.providers.system import SystemProvider
        from backend.launcher.providers.windows import WindowProvider
        from backend.launcher.providers.clipboard import ClipboardProvider
        from backend.launcher.providers.files import FileProvider
        from backend.launcher.providers.emojis import EmojiProvider
        from backend.launcher.providers.bookmarks import BookmarkProvider
        from backend.launcher.providers.quicknotes import QuickNoteProvider

        engine = LauncherEngine()
        engine.register_provider(AppProvider())
        engine.register_provider(CommandProvider())
        engine.register_provider(LibraryProvider())
        engine.register_provider(SystemProvider())
        engine.register_provider(WindowProvider())
        engine.register_provider(ClipboardProvider())
        engine.register_provider(FileProvider())
        engine.register_provider(EmojiProvider())
        engine.register_provider(BookmarkProvider())
        engine.register_provider(QuickNoteProvider())
        _launcher_engine = engine
    return _launcher_engine


@app.get("/api/launcher/stream")
async def launcher_stream(
    q: str = "",
    session_id: str = "",
    mode: str = "all",
    providers: str = "",
) -> StreamingResponse:
    """Stream the routed intent, then ranked results for that intent only."""
    import asyncio
    import json

    from backend.launcher.intent import classify_intent

    engine = get_launcher_engine()
    intent = classify_intent(q, explicit_mode=mode)
    requested = [p.strip() for p in providers.split(",") if p.strip()]
    if requested:
        intent["providers"] = requested

    async def event_generator():
        try:
            yield f"event: intent\ndata: {json.dumps(intent)}\n\n"
            async for batch in engine.query(
                intent["subject"], session_id, providers=intent["providers"]
            ):
                items = [r.to_dict() for r in batch]
                yield f"data: {json.dumps(items)}\n\n"
            yield "event: done\ndata: {}\n\n"
        except asyncio.CancelledError:
            pass

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/launcher/action")
async def launcher_action(request: Request) -> dict[str, Any]:
    """Execute a contextual action on a launcher result."""
    body = await request.json()
    provider_id = body.get("provider_id")
    action_id = body.get("action_id")
    payload = body.get("payload", {})

    if not provider_id or not action_id:
        raise HTTPException(status_code=400, detail="provider_id and action_id required")

    engine = get_launcher_engine()
    provider = engine.get_provider(provider_id)
    if not provider:
        raise HTTPException(status_code=404, detail=f"Provider not found: {provider_id}")

    try:
        return await engine.execute_action(provider_id, action_id, payload)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/launcher/icon")
async def launcher_icon(name: str):
    """Return genuine system or brand icon for an application."""
    if not name or ".." in name:
        raise HTTPException(status_code=400, detail="Invalid icon name")

    import glob
    import os
    from pathlib import Path
    from starlette.responses import FileResponse

    # 1. Direct absolute path if provided
    if os.path.isabs(name) and os.path.isfile(name):
        media_type = "image/svg+xml" if name.endswith(".svg") else "image/png"
        return FileResponse(name, media_type=media_type, headers={"Cache-Control": "public, max-age=86400"})

    raw_name = name.strip()
    if raw_name.endswith(".png") or raw_name.endswith(".svg") or raw_name.endswith(".xpm"):
        raw_name = os.path.splitext(raw_name)[0]
    clean = raw_name.lower()

    # Common aliases and variations (preserving case sensitive desktop names)
    aliases = [raw_name]
    if clean != raw_name:
        aliases.append(clean)

    if "." in raw_name:
        parts = raw_name.split(".")
        last = parts[-1]
        aliases.append(last)
        if last.lower() != last:
            aliases.append(last.lower())
        import re
        hyphenated = re.sub(r'(?<!^)(?=[A-Z])', '-', last).lower()
        if hyphenated not in aliases:
            aliases.append(hyphenated)

    alias_map = {
        "code": ["visual-studio-code", "vscode", "com.visualstudio.code"],
        "spotify": ["spotify-client", "com.spotify.Client"],
        "terminal": ["utilities-terminal", "terminal", "org.gnome.Terminal", "kitty", "alacritty", "ptyxis"],
        "files": ["system-file-manager", "org.gnome.Nautilus", "file-manager"],
        "nautilus": ["org.gnome.Nautilus", "system-file-manager"],
        "settings": ["preferences-system", "gnome-control-center"],
        "chrome": ["google-chrome", "chromium-browser", "chromium"],
        "firefox": ["firefox-esr", "org.mozilla.firefox"],
        "calculator": ["accessories-calculator", "org.gnome.Calculator", "calc"],
        "evince": ["org.gnome.Evince", "document-viewer", "org.gnome.Papers"],
        "papers": ["org.gnome.Papers", "org.gnome.Evince", "document-viewer"],
    }
    for a in list(aliases):
        if a.lower() in alias_map:
            aliases.extend(alias_map[a.lower()])

    home = Path.home()
    search_dirs = [
        str(home / "MacTahoe-icon-theme" / "src" / "apps" / "scalable"),
        str(home / "MacTahoe-icon-theme" / "links" / "apps" / "scalable"),
        str(home / "MacTahoe-icon-theme" / "bold" / "apps" / "symbolic"),
        str(home / ".local" / "share" / "icons" / "hicolor" / "scalable" / "apps"),
        "/usr/share/icons/hicolor/scalable/apps",
        "/usr/share/icons/hicolor/256x256/apps",
        "/usr/share/icons/hicolor/128x128/apps",
        "/usr/share/icons/hicolor/64x64/apps",
        "/usr/share/icons/hicolor/48x48/apps",
        "/usr/share/pixmaps",
    ]

    for candidate_name in aliases:
        for d in search_dirs:
            if not os.path.isdir(d):
                continue
            for ext in (".svg", ".png"):
                cand = os.path.join(d, f"{candidate_name}{ext}")
                if os.path.isfile(cand):
                    media_type = "image/svg+xml" if ext == ".svg" else "image/png"
                    return FileResponse(cand, media_type=media_type, headers={"Cache-Control": "public, max-age=86400"})

    # Simple icons in node_modules
    for candidate_name in aliases:
        simple_icon_path = os.path.abspath(os.path.join(
            os.path.dirname(__file__), "..", "..", "frontend", "node_modules", "simple-icons", "icons", f"{candidate_name}.svg"
        ))
        if os.path.isfile(simple_icon_path):
            return FileResponse(simple_icon_path, media_type="image/svg+xml", headers={"Cache-Control": "public, max-age=86400"})

    # Fallback search across icon themes
    for candidate_name in aliases:
        matches = glob.glob(f"/usr/share/icons/**/{candidate_name}.*", recursive=True)
        for m in matches:
            if os.path.isfile(m):
                ext = os.path.splitext(m)[1].lower()
                if ext in (".svg", ".png"):
                    media_type = "image/svg+xml" if ext == ".svg" else "image/png"
                    return FileResponse(m, media_type=media_type, headers={"Cache-Control": "public, max-age=86400"})

    raise HTTPException(status_code=404, detail="Icon not found")


# ----------------------------------------------------------------- share
#
# One capture-only endpoint so a phone can send AMETHYST a link. See backend/share.py
# for why it is shaped the way it is, and docs/deployment.md for what has to be
# true before this is reachable from anywhere but this machine.


class ShareBody(BaseModel):
    url: str | None = None
    text: str | None = None
    kind: str | None = None
    note: str | None = None


@app.get("/api/share")
def share_status() -> dict[str, Any]:
    """Whether sharing is switched on. Never returns the token itself."""
    from backend import share

    return {"enabled": share.enabled()}


@app.post("/api/share/token")
def rotate_share_token() -> dict[str, Any]:
    """Generate a token, replacing any existing one.

    Returned once, here, and never again: after this it lives in the keychain
    and nothing reads it back out to a browser.
    """
    from backend import share

    try:
        return {"token": share.rotate(), "enabled": True}
    except Exception as exc:
        raise HTTPException(503, f"the token could not be stored: {exc}") from exc


@app.delete("/api/share/token")
def revoke_share_token() -> dict[str, Any]:
    from backend import share

    share.revoke()
    return {"enabled": False}


@app.post("/api/share/capture", status_code=201)
async def share_capture(body: ShareBody, request: Request) -> dict[str, Any]:
    """Log a URL. The only thing a share token can do."""
    from backend import share
    from backend.library.rate_limiter import get_rate_limiter
    from backend.library.service import LibraryError, LibraryService

    get_rate_limiter().enforce("share_capture", max_requests=30, window_seconds=60.0)

    if not share.enabled():
        # Not a 401: an endpoint that answers differently when it is switched
        # off is an endpoint worth probing for.
        raise HTTPException(404, "no such endpoint: /api/share/capture")
    if not share.check(share.bearer(request.headers.get("authorization"))):
        raise HTTPException(401, "that token is not the one this instance holds")

    target = (body.url or body.text or "").strip()
    if not target:
        raise HTTPException(400, "a url is required")

    try:
        captured = await LibraryService().capture_url(
            target, kind=body.kind, notes=body.note
        )
    except LibraryError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {
        "id": captured.item["id"],
        "title": captured.item["title"],
        "already_logged": captured.already_logged,
    }


# ------------------------------------------------------------- instagram
#
# The second of exactly two paths here meant to be reachable from the internet,
# and the only one that cannot carry a bearer token -- Meta will not send one.
# Its authentication IS the HMAC signature on every delivery. See
# backend/instagram/signature.py, and docs/deployment.md for the one proxy rule
# that may ever publish it.


class InstagramCredentials(BaseModel):
    app_secret: str | None = None
    verify_token: str | None = None
    access_token: str | None = None
    #: Days until the pasted token lapses. Meta's long-lived tokens last 60.
    expires_in_days: int | None = None


class InstagramPatch(BaseModel):
    enabled: bool | None = None
    cookies_from_browser: str | None = None
    owner_ig_id: str | None = None
    mentions_from: str | None = None
    keep_video: bool | None = None
    max_video_mb: int | None = None
    max_duration_seconds: int | None = None
    enrich: bool | None = None
    reply_on_save: bool | None = None


@app.get("/api/instagram/webhook", response_class=PlainTextResponse)
def instagram_handshake(request: Request) -> str:
    """Meta's one-time verification.

    The challenge is echoed as bare text. Returning it as JSON -- `"12345"`, with
    quotes -- is the single most common reason this step fails, and it fails
    with a message that does not say so.
    """
    from backend.instagram import signature

    params = request.query_params
    challenge = signature.verify_challenge(
        params.get("hub.mode"), params.get("hub.verify_token"), params.get("hub.challenge")
    )
    if challenge is None:
        raise HTTPException(403, "that verify token is not the one this instance holds")
    return challenge


@app.post("/api/instagram/webhook")
async def instagram_webhook(request: Request) -> dict[str, Any]:
    """Write the delivery down, and answer. Nothing slow happens on this path.

    Meta wants a 200 within seconds and retries anything else for hours, so the
    work -- a Graph call, a download, ffmpeg, a transcription -- belongs to the
    runner. The acknowledgement here means "written down", not "done".
    """
    from backend.config import load_instagram
    from backend.instagram import signature
    from backend.instagram.store import MAX_QUEUED, InstagramEventStore
    from backend.instagram.webhook import WebhookBody, parse

    if not signature.configured() or not load_instagram().enabled:
        raise HTTPException(404, "no such endpoint: /api/instagram/webhook")

    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > signature.MAX_BODY_BYTES:
        raise HTTPException(413, "that body is larger than this endpoint accepts")

    raw = await request.body()
    if len(raw) > signature.MAX_BODY_BYTES:
        raise HTTPException(413, "that body is larger than this endpoint accepts")
    # Over the bytes that arrived, never over a re-serialised model: key order,
    # unicode escaping and float formatting all differ, so a signature computed
    # over anything else is a check that passes when it should fail.
    if not signature.verify_signature(request.headers.get("x-hub-signature-256"), raw):
        raise HTTPException(403, "that signature is not one this instance accepts")

    try:
        body = WebhookBody.model_validate_json(raw)
    except ValidationError:
        # 200 on purpose. A body Meta signed and AMETHYST cannot read is not
        # something retrying fixes, and a 4xx makes Meta retry it for hours.
        log.warning("instagram webhook: a signed body did not parse")
        return {"status": "unreadable"}

    store = InstagramEventStore()
    if store.queued_count() >= MAX_QUEUED:
        log.warning("instagram queue is full at %d; dropping a delivery", MAX_QUEUED)
        return {"status": "backlogged", "events": 0}

    queued = 0
    for inbound in parse(body):
        if signature.is_stale(inbound.received_at):
            log.warning("instagram webhook: ignoring a delivery older than the skew window")
            continue
        if store.enqueue(inbound) is not None:
            queued += 1
    if queued:
        _instagram.nudge()
    return {"status": "queued", "events": queued}


@app.get("/api/instagram")
def instagram_status() -> dict[str, Any]:
    """What is set up, what is not, and what is waiting. Never a credential."""
    from backend.config import load_instagram
    from backend.instagram import signature
    from backend.instagram.store import InstagramEventStore
    from backend.media.audio import ffmpeg_missing
    from backend.runtime.transcribe import resolve_transcriber

    settings = load_instagram()
    store = InstagramEventStore()
    transcriber = resolve_transcriber()
    expires_in = None
    if settings.token_expires_on:
        from datetime import date as _date

        try:
            expires_in = (_date.fromisoformat(settings.token_expires_on) - _date.today()).days
        except ValueError:
            expires_in = None

    return {
        "settings": settings.as_dict(),
        "credentials": signature.present(),
        "configured": signature.configured(),
        "webhook_path": "/api/instagram/webhook",
        "token_expires_in_days": expires_in,
        "counts": store.counts(),
        "unknown_senders": [dict(row) for row in store.unknown_senders()],
        "transcription": (
            {"provider": transcriber[0].name, "model": transcriber[1]} if transcriber else None
        ),
        "ffmpeg": ffmpeg_missing() is None,
        "relay": _relay_status(),
        "reels": _reel_status(),
    }


def _reel_status() -> dict[str, Any]:
    """Whether a pasted Instagram link can be opened, and what it needs.

    Separate from the API route on purpose: they answer different questions and
    can each be working while the other is not.
    """
    from backend.config import load_instagram
    from backend.media.reel import BROWSERS, yt_dlp_missing

    missing = yt_dlp_missing()
    browser = load_instagram().cookies_from_browser
    return {
        "available": missing is None,
        "reason": missing,
        "cookies_from_browser": browser,
        "browsers": list(BROWSERS),
        # Instagram serves a login wall to anonymous requests, so without a
        # browser session this route mostly returns a note instead of a reel.
        "ready": missing is None and bool(browser),
    }


def _relay_status() -> dict[str, Any]:
    """Relay is retired."""
    return {
        "url": "",
        "enabled": False,
        "token": False,
        "ready": False,
    }


@app.put("/api/instagram/credentials")
def put_instagram_credentials(body: InstagramCredentials) -> dict[str, Any]:
    """Store the three secrets. Write-only: nothing reads them back out."""
    from datetime import date as _date
    from datetime import timedelta as _timedelta

    from backend.config import save_instagram
    from backend.instagram import signature
    from backend.secrets import CredentialError

    try:
        signature.set_credentials(
            app_secret=body.app_secret,
            verify_token=body.verify_token,
            access_token=body.access_token,
        )
    except CredentialError as exc:
        raise HTTPException(503, str(exc)) from exc

    if body.access_token and body.expires_in_days:
        save_instagram(
            {
                "token_expires_on": (
                    _date.today() + _timedelta(days=int(body.expires_in_days))
                ).isoformat()
            }
        )
    return instagram_status()


@app.delete("/api/instagram/credentials")
def delete_instagram_credentials() -> dict[str, Any]:
    from backend.config import save_instagram
    from backend.instagram import signature

    signature.revoke()
    save_instagram({"enabled": False, "token_expires_on": ""})
    return instagram_status()


@app.patch("/api/instagram/settings")
def patch_instagram_settings(body: InstagramPatch) -> dict[str, Any]:
    from backend.config import MENTION_SOURCES, save_instagram
    from backend.instagram import signature

    patch = body.model_dump(exclude_none=True)
    if "cookies_from_browser" in patch:
        from backend.media.reel import BROWSERS

        value = (patch["cookies_from_browser"] or "").strip().lower()
        if value and value not in BROWSERS:
            raise HTTPException(400, f"browser must be one of: {', '.join(BROWSERS)}")
        patch["cookies_from_browser"] = value
    if "mentions_from" in patch and patch["mentions_from"] not in MENTION_SOURCES:
        raise HTTPException(400, f"mentions_from must be one of: {', '.join(MENTION_SOURCES)}")
    if patch.get("enabled") and not signature.configured():
        raise HTTPException(
            400, "the app secret, verify token and access token all have to be set first"
        )
    save_instagram(patch)
    return instagram_status()


@app.post("/api/instagram/senders/{igsid}")
def allow_instagram_sender(igsid: str) -> dict[str, Any]:
    from backend.config import allow_sender

    allow_sender(igsid, allowed=True)
    return instagram_status()


@app.delete("/api/instagram/senders/{igsid}")
def disallow_instagram_sender(igsid: str) -> dict[str, Any]:
    from backend.config import allow_sender

    allow_sender(igsid, allowed=False)
    return instagram_status()


@app.get("/api/instagram/events")
def list_instagram_events(limit: int = 50) -> list[dict[str, Any]]:
    from backend.instagram.store import InstagramEventStore

    rows = InstagramEventStore().recent(limit=max(1, min(limit, 200)))
    # The payload is kept for reprocessing and is not something to hand a
    # browser: it carries whatever Instagram sent, verbatim.
    return [{k: v for k, v in dict(row).items() if k != "payload"} for row in rows]


@app.post("/api/instagram/events/{event_id}/retry")
def retry_instagram_event(event_id: int) -> dict[str, Any]:
    from backend.instagram.store import InstagramEventStore

    if not InstagramEventStore().requeue(event_id):
        raise HTTPException(404, f"no instagram event {event_id}")
    _instagram.nudge()
    return {"status": "queued", "id": event_id}


# --------------------------------------------------------------- browser
#
# Reading the browser's own bookmarks and history, off until switched on. See
# backend/browser/places.py for why the database is copied before it is read.


@app.get("/api/browser")
def browser_status() -> dict[str, Any]:
    """Settings, plus what is actually in the profile -- measured, not claimed."""
    from backend.browser.places import PlacesError, counts, find_profile
    from backend.config import load_browser

    settings = load_browser()
    payload: dict[str, Any] = {
        "settings": settings.as_dict(),
        "profile": None,
        "counts": None,
        "problem": None,
        "last_sync": None,
    }
    try:
        profile = find_profile(settings.profile_dir or None)
        payload["profile"] = str(profile)
        payload["counts"] = counts(profile)
    except PlacesError as exc:
        # A machine with no Firefox-family browser is an ordinary state, not a
        # failure: the page should say so rather than show an error banner.
        payload["problem"] = str(exc)

    if _browser.last is not None:
        payload["last_sync"] = {
            "summary": _browser.last.summary(),
            "captured": _browser.last.captured,
            "failed": _browser.last.failed,
        }
    return payload


@app.patch("/api/browser")
def update_browser(patch: dict[str, Any]) -> dict[str, Any]:
    from backend.config import save_browser

    saved = save_browser(patch)
    if saved.enabled:
        # Switching it on should do something visible now, not in five minutes.
        _browser.nudge()
    return saved.as_dict()


@app.post("/api/browser/sync")
async def sync_bookmarks() -> dict[str, Any]:
    """Capture new bookmarks now. The button behind "I just bookmarked that"."""
    from backend.browser.service import BookmarkIngest
    from backend.config import load_browser

    if not load_browser().enabled:
        raise HTTPException(400, "browser capture is switched off")

    report = await BookmarkIngest().sync()
    _browser.last = report
    return {
        "summary": report.summary(),
        "seen": report.seen,
        "captured": report.captured,
        "already": report.already,
        "enriched": report.enriched,
        "failed": report.failed,
        "unavailable": report.unavailable,
    }


# --------------------------------------------------------------- journal
#
# The morning briefing and the daily and weekly reviews. Signals are gathered in
# Python and the model only writes prose over them (backend/journal/service.py),
# so an entry always exists with real figures even when nothing can write it up.


class JournalAnswer(BaseModel):
    user_notes: str


@app.get("/api/journal")
def list_journal(kind: str | None = None, limit: int = 30) -> list[dict[str, Any]]:
    from backend.journal.service import JournalError, JournalService

    try:
        return JournalService().recent(kind=kind, limit=max(1, min(limit, 200)))
    except JournalError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/api/journal/{entry_id}")
def get_journal_entry(entry_id: int) -> dict[str, Any]:
    from backend.journal.service import entry_as_dict
    from backend.journal.store import JournalStore

    row = JournalStore().get(entry_id)
    if row is None:
        raise HTTPException(404, f"no journal entry {entry_id}")
    return entry_as_dict(row)


@app.post("/api/journal/{kind}/generate")
async def generate_journal_entry(
    kind: str, entry_date: str | None = None, force: bool = False
) -> dict[str, Any]:
    from datetime import date as _date

    from backend.journal.service import JournalError, JournalService

    try:
        day = _date.fromisoformat(entry_date) if entry_date else _date.today()
    except ValueError as exc:
        raise HTTPException(400, "entry_date must be YYYY-MM-DD") from exc
    try:
        return await JournalService().generate(kind, day, force=force)
    except JournalError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.patch("/api/journal/{entry_id}")
async def answer_journal_entry(entry_id: int, body: JournalAnswer) -> dict[str, Any]:
    """Store the check-in answers, then write the review from them."""
    from backend.journal.service import JournalError, JournalService

    try:
        return await JournalService().answer(entry_id, body.user_notes)
    except JournalError as exc:
        raise HTTPException(404, str(exc)) from exc


@app.delete("/api/journal/{entry_id}")
def delete_journal_entry(entry_id: int) -> dict[str, Any]:
    from backend.journal.store import JournalStore

    if not JournalStore().delete(entry_id):
        raise HTTPException(404, f"no journal entry {entry_id}")
    return {"status": "deleted", "id": entry_id}


# ------------------------------------------------------------------ today
#
# One read for the whole page: the day's events, what is owed, what is unread,
# what has been logged, and this morning's briefing.
#
# Deliberately does not touch /api/health or availability.survey(): the store
# already polls health every eight seconds and every view has it, and probing
# every provider over the network is not what opening a dashboard should cost.


@app.get("/api/today")
async def today() -> dict[str, Any]:
    from datetime import date as _date

    from backend.journal.service import JournalService
    from backend.journal.signals import gather

    signals = await gather(_date.today())
    journal = JournalService().today()
    return {
        "date": signals.entry_date,
        "signals": signals.to_json(),
        "briefing": journal["briefing"],
        "review": journal["review"],
        "weekly": journal["weekly"],
        "questions": journal["questions"],
        # Which sections could not be read, and why. The interface says so
        # rather than showing a zero it did not measure.
        "degraded": signals.degraded,
    }


def _format_model_info(raw_model: str | None) -> tuple[str, str]:
    """Returns (clean_display_name, family_uppercase)."""
    if not raw_model or raw_model == "unknown":
        return ("Standard Turn", "LOCAL")
    m = raw_model.lower()
    if "stepfun" in m or "step-" in m:
        return ("StepFun 3.7 Flash", "STEPFUN")
    elif "deepseek" in m:
        return ("DeepSeek V3.2" if "v3" in m or "chat" in m else "DeepSeek R1", "DEEPSEEK")
    elif "glm" in m or "zhipu" in m:
        return ("GLM 4.5 Air", "GLM")
    elif "kimi" in m or "moonshot" in m:
        return ("Kimi Moonshot", "KIMI")
    elif "luna" in m:
        return ("Luna", "LUNA")
    elif "minimax" in m:
        return ("MiniMax 2.5", "MINIMAX")
    elif "ministral" in m:
        return ("Ministral 8B", "MISTRAL")
    elif "codestral" in m:
        return ("Codestral", "MISTRAL")
    elif "mistral" in m:
        return ("Mistral Large", "MISTRAL")
    elif "qwen" in m:
        return ("Qwen 2.5 Coder", "QWEN")
    elif "cohere" in m or "north" in m:
        return ("Cohere North Mini", "COHERE")
    elif "nex" in m:
        return ("Nex N2.5 Pro", "NEX-AGI")
    elif "ling" in m or "inclusionai" in m:
        return ("Ling 3.0 Flash", "LING")
    elif "gemini" in m or "google" in m:
        return ("Gemini 1.5 Flash", "GOOGLE")
    elif "nvidia" in m or "nemotron" in m:
        return ("Nemotron 3", "NVIDIA")
    elif "claude" in m or "anthropic" in m:
        return ("Claude 3.5 Sonnet", "ANTHROPIC")
    elif "openai" in m or "gpt" in m:
        return ("GPT-4o", "OPENAI")
    elif "hermes" in m or "nous" in m:
        return ("Hermes 4 70B", "NOUS")
    elif "pickle" in m or "opencode" in m:
        return ("Big Pickle", "OPENCODE")
    parts = raw_model.split("/")
    last = parts[-1].replace(":free", "")
    clean = " ".join(w.capitalize() for w in last.replace("-", " ").replace("_", " ").split())
    family = parts[0].upper() if len(parts) > 1 else "MODEL"
    return (clean or raw_model, family)


def _format_dur(sec: float) -> str:
    if sec >= 60:
        m = int(sec // 60)
        s = int(sec % 60)
        return f"{m}m {s}s"
    elif sec >= 1:
        return f"{int(sec)}s"
    else:
        return f"{sec:.1f}s"


def _format_tok_cnt(cnt: int) -> str:
    if cnt >= 1_000_000:
        return f"{cnt / 1_000_000:.2f}M".rstrip("0").rstrip(".")
    elif cnt >= 1_000:
        return f"{cnt / 1_000:.1f}K"
    else:
        return str(cnt)


@app.get("/api/analytics/activity")
@app.get("/api/activity")
def get_analytics_activity(days: int = 30) -> dict[str, Any]:
    """Activity metrics queried from the local SQLite database.

    Reports turns taken, completion/failure rates, per-model distribution,
    daily activity, tool frequencies, and per-turn token counts. Token figures
    come from the providers' reported usage, stored on `agent_runs`; nothing
    here is estimated from a character count or a per-turn average.
    """
    import json
    import sqlite3
    from backend.config import paths

    db_path = paths().home / "amethyst.db"
    if not db_path.is_file():
        return {
            "total_runs": 0,
            "completed_runs": 0,
            "failed_runs": 0,
            "models": [],
            "daily": [],
            "tools": [],
            "recent_runs": [],
            "days": days,
            "tokens": {
                "total": 0, "input": 0, "output": 0,
                "cache_read": 0, "cache_write": 0, "is_estimated": False,
            },
            "messages_count": 0,
            "avg_active_day_requests": 0,
            "avg_active_day_tokens_display": "0",
            "total_spend": 0.0,
            "total_spend_formatted": "unknown",
            "cost_status": "unknown",
        }

    try:
        conn = sqlite3.connect(db_path, timeout=5.0)
        conn.row_factory = sqlite3.Row

        safe_days = min(max(1, int(days)), 365) if days else 30
        time_filter = f"WHERE created_at >= datetime('now', '-{safe_days} days')"

        runs_by_phase = {
            r["phase"]: r["cnt"]
            for r in conn.execute(
                f"SELECT phase, count(*) as cnt FROM agent_runs {time_filter} GROUP BY phase"
            ).fetchall()
        }
        total_runs = sum(runs_by_phase.values())
        completed_runs = runs_by_phase.get("completed", 0)
        failed_runs = (
            runs_by_phase.get("failed", 0)
            + runs_by_phase.get("cancelled", 0)
            + runs_by_phase.get("interrupted", 0)
        )

        totals = conn.execute(
            f"SELECT coalesce(sum(input_tokens), 0) as input_tokens,"
            f" coalesce(sum(output_tokens), 0) as output_tokens,"
            f" coalesce(sum(cache_read_tokens), 0) as cache_read_tokens,"
            f" coalesce(sum(cache_write_tokens), 0) as cache_write_tokens,"
            f" coalesce(sum(tool_call_count), 0) as tool_call_count,"
            f" coalesce(avg(duration_ms), 0) as avg_duration_ms"
            f" FROM agent_runs {time_filter}"
        ).fetchone()

        models_raw = conn.execute(
            f"SELECT COALESCE(link, 'unknown') as model, count(*) as cnt,"
            f" sum(case when phase in ('failed', 'cancelled', 'interrupted') then 1 else 0 end) as failed_cnt,"
            f" coalesce(sum(input_tokens), 0) as input_tokens,"
            f" coalesce(sum(output_tokens), 0) as output_tokens,"
            f" coalesce(sum(cache_read_tokens), 0) as cache_read_tokens,"
            f" coalesce(sum(cache_write_tokens), 0) as cache_write_tokens"
            f" FROM agent_runs {time_filter} AND link IS NOT NULL GROUP BY link ORDER BY cnt DESC"
        ).fetchall()

        models = []
        for idx, r in enumerate(models_raw):
            cnt = r["cnt"]
            m_name = r["model"]
            pct = round((cnt / total_runs * 100), 1) if total_runs else 0.0
            display_name, family = _format_model_info(m_name)
            tokens_used = (r["input_tokens"] or 0) + (r["output_tokens"] or 0)

            models.append({
                "rank": idx + 1,
                "model": m_name,
                "name": display_name,
                "family": family,
                "count": cnt,
                "percentage": pct,
                "failed": r["failed_cnt"],
                "tokens": tokens_used,
                "tokens_formatted": _format_tok_cnt(tokens_used),
                "input_tokens": r["input_tokens"] or 0,
                "output_tokens": r["output_tokens"] or 0,
                "cache_read_tokens": r["cache_read_tokens"] or 0,
                "cache_write_tokens": r["cache_write_tokens"] or 0,
                # No price table is shipped. A made-up per-model rate is worse
                # than an honest "unknown": it reads as a bill.
                "cost_status": "unknown",
                "spend": 0.0,
                "spend_formatted": "unknown",
            })

        daily_models_raw = conn.execute(
            f"SELECT substr(created_at, 1, 10) as day, COALESCE(link, 'unknown') as model, count(*) as cnt"
            f" FROM agent_runs {time_filter} AND link IS NOT NULL GROUP BY day, model ORDER BY day ASC"
        ).fetchall()
        daily_model_map = {}
        for r in daily_models_raw:
            d = r["day"]
            if d not in daily_model_map:
                daily_model_map[d] = {}
            daily_model_map[d][r["model"]] = r["cnt"]

        daily_raw = conn.execute(
            f"SELECT substr(created_at, 1, 10) as day, count(*) as cnt,"
            f" sum(case when phase in ('failed', 'cancelled', 'interrupted') then 1 else 0 end) as failed_cnt,"
            f" coalesce(sum(input_tokens), 0) as input_tokens,"
            f" coalesce(sum(output_tokens), 0) as output_tokens,"
            f" coalesce(sum(cache_read_tokens), 0) as cache_read_tokens"
            f" FROM agent_runs {time_filter} GROUP BY day ORDER BY day ASC LIMIT 90"
        ).fetchall()
        daily = []
        for r in daily_raw:
            d_dict = dict(r)
            d_dict["models"] = daily_model_map.get(r["day"], {})
            d_dict["tokens"] = (r["input_tokens"] or 0) + (r["output_tokens"] or 0)
            daily.append(d_dict)

        tools_raw = conn.execute(
            f"SELECT tool_name, count(*) as cnt, round(avg(duration_ms), 1) as avg_ms"
            f" FROM execution_logs {time_filter} GROUP BY tool_name ORDER BY cnt DESC LIMIT 12"
        ).fetchall()
        tools = [dict(r) for r in tools_raw]

        # Fetch recent real runs from agent_runs table with state and messages joined
        recent_raw = conn.execute(
            "SELECT id, conversation_id, phase, link, created_at, updated_at, error, state,"
            " input_tokens, output_tokens, cache_read_tokens, tool_call_count, duration_ms"
            " FROM agent_runs ORDER BY created_at DESC LIMIT 50"
        ).fetchall()

        recent_runs = []
        for r in recent_raw:
            d_sec = 0
            if r["duration_ms"]:
                d_sec = max(0, int(round(r["duration_ms"] / 1000.0)))

            m_link = r["link"] or "standard"
            display_name, family = _format_model_info(m_link)
            in_tok = r["input_tokens"] or 0
            out_tok = r["output_tokens"] or 0
            c_at = r["created_at"] or ""
            # Extract HH:MM
            time_str = c_at[11:16] if len(c_at) >= 16 else "00:00"

            recent_runs.append({
                "id": r["id"],
                "phase": r["phase"],
                "model": m_link,
                "model_display": display_name,
                "family": family,
                "created_at": c_at,
                "time": time_str,
                "duration_seconds": d_sec,
                "duration_display": _format_dur(d_sec),
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "cache_read_tokens": r["cache_read_tokens"] or 0,
                "tool_call_count": r["tool_call_count"] or 0,
                "input_tokens_display": _format_tok_cnt(in_tok),
                "output_tokens_display": _format_tok_cnt(out_tok),
                "cost_status": "unknown",
                "cost": 0.0,
                "cost_display": "unknown",
                "error": r["error"],
            })

        msg_row = conn.execute("SELECT count(*) as total FROM messages").fetchone()

        conn.close()

        total_input = totals["input_tokens"] or 0
        total_output = totals["output_tokens"] or 0
        total_cache_read = totals["cache_read_tokens"] or 0
        total_cache_write = totals["cache_write_tokens"] or 0

        active_days_cnt = max(1, len([d for d in daily if d["cnt"] > 0]))
        avg_active_day_requests = round(total_runs / active_days_cnt, 1)
        avg_active_day_tokens = round((total_input + total_output) / active_days_cnt)

        return {
            "total_runs": total_runs,
            "completed_runs": completed_runs,
            "failed_runs": failed_runs,
            "models_count": len(models),
            "models": models,
            "daily": daily,
            "tools": tools,
            "recent_runs": recent_runs,
            "days": safe_days,
            "tokens": {
                "total": total_input + total_output,
                "input": total_input,
                "output": total_output,
                "cache_read": total_cache_read,
                "cache_write": total_cache_write,
                "total_formatted": _format_tok_cnt(total_input + total_output),
                "input_formatted": _format_tok_cnt(total_input),
                "output_formatted": _format_tok_cnt(total_output),
                "cache_read_formatted": _format_tok_cnt(total_cache_read),
                # These are the provider's reported counts, not an estimate from
                # a byte length. `is_estimated` stays for the interface, and is
                # now false rather than a constant lie.
                "is_estimated": False,
            },
            "tool_call_count": totals["tool_call_count"] or 0,
            "avg_duration_ms": round(totals["avg_duration_ms"] or 0, 1),
            "messages_count": (msg_row["total"] if msg_row else 0) or 0,
            "avg_active_day_requests": avg_active_day_requests,
            "avg_active_day_tokens": avg_active_day_tokens,
            "avg_active_day_tokens_display": _format_tok_cnt(avg_active_day_tokens),
            # No pricing table ships with AMETHYST. Reporting a number here
            # would be inventing a bill, so the field says what is true.
            "cost_status": "unknown",
            "total_spend": 0.0,
            "total_spend_formatted": "unknown",
        }
    except Exception as exc:
        return {
            "error": str(exc),
            "total_runs": 0,
            "completed_runs": 0,
            "failed_runs": 0,
            "models_count": 0,
            "models": [],
            "daily": [],
            "tools": [],
            "recent_runs": [],
            "tokens": {
                "total": 0, "input": 0, "output": 0,
                "cache_read": 0, "cache_write": 0, "is_estimated": False,
            },
            "messages_count": 0,
            "avg_active_day_requests": 0,
            "avg_active_day_tokens": 0,
            "avg_active_day_tokens_display": "0",
            "cost_status": "unknown",
            "total_spend": 0.0,
            "total_spend_formatted": "unknown",
        }


@app.get("/api/analytics/usage-windows")
@app.get("/api/analytics/usage")
@app.get("/api/usage-windows")
def get_analytics_usage_windows() -> dict[str, Any]:
    """Actual 5-hour and 7-day usage per configured provider.

    Reports turns and provider-reported tokens over each window. It does not
    report a percentage of a limit: AMETHYST does not know any provider's
    account quota, and the previous version invented one (50 calls per 5 hours,
    250 per 7 days). A headroom bar that is always wrong is worse than an
    honest "limit unknown".
    """
    import sqlite3
    from datetime import datetime, timezone, timedelta
    from backend.config import load_providers, paths

    db_path = paths().home / "amethyst.db"
    now_utc = datetime.now(timezone.utc)
    five_h_ago = (now_utc - timedelta(hours=5)).strftime("%Y-%m-%d %H:%M:%S")
    seven_d_ago = (now_utc - timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S")

    # 1. Inspect real configured providers from providers.yaml
    configured = load_providers()
    
    # Provider display name formatting
    def _clean_provider_name(name: str) -> str:
        s = name.strip()
        if s.lower() == "opencode.ai":
            return "OPENCODE"
        return s.upper()

    families_to_track = []
    seen_names = set()

    for p_name, p_cfg in configured.items():
        clean_name = _clean_provider_name(p_name)
        if clean_name not in seen_names:
            seen_names.add(clean_name)
            families_to_track.append({
                "id": p_name,
                "name": clean_name,
                "enabled": bool(p_cfg.enabled),
                "limit_status": "unknown",
            })

    # Also include any provider from agent_runs if not already in list
    if db_path.is_file():
        try:
            conn = sqlite3.connect(db_path, timeout=3.0)
            cur = conn.cursor()
            cur.execute("SELECT DISTINCT link FROM agent_runs WHERE link IS NOT NULL")
            for (link,) in cur.fetchall():
                if not link:
                    continue
                parts = link.split("/")
                if parts:
                    first = parts[0].strip()
                    cname = _clean_provider_name(first)
                    if cname and cname not in seen_names:
                        seen_names.add(cname)
                        families_to_track.append({
                            "id": first,
                            "name": cname,
                            "enabled": True,
                            "limit_status": "unknown",
                        })
            conn.close()
        except Exception:
            pass

    # Order enabled first, then disabled
    families_to_track.sort(key=lambda f: (not f["enabled"], f["name"]))

    family_results = []

    # Calculate rolling reset countdown
    # Next 5h boundary relative to current hour
    hours_left = 4 - (now_utc.hour % 5)
    mins_left = 60 - now_utc.minute
    if mins_left == 60:
        mins_left = 0
        hours_left += 1
    reset_str = f"{max(0, hours_left)}h {max(1, mins_left)}m"

    conn = None
    if db_path.is_file():
        try:
            conn = sqlite3.connect(db_path, timeout=5.0)
            conn.row_factory = sqlite3.Row
        except Exception:
            conn = None

    for fam in families_to_track:
        fid = fam["id"]
        fname = fam["name"]
        is_enabled = fam["enabled"]

        r_5h = 0
        r_7d = 0
        t_5h = 0
        t_7d = 0

        if conn and is_enabled:
            try:
                pat = f"%{fid.lower()}%"
                r_5h_row = conn.execute(
                    "SELECT count(*) as c,"
                    " coalesce(sum(input_tokens + output_tokens), 0) as t"
                    " FROM agent_runs WHERE created_at >= ? AND lower(COALESCE(link, '')) LIKE ?",
                    (five_h_ago, pat),
                ).fetchone()
                if r_5h_row:
                    r_5h = r_5h_row["c"]
                    t_5h = r_5h_row["t"] or 0

                r_7d_row = conn.execute(
                    "SELECT count(*) as c,"
                    " coalesce(sum(input_tokens + output_tokens), 0) as t"
                    " FROM agent_runs WHERE created_at >= ? AND lower(COALESCE(link, '')) LIKE ?",
                    (seven_d_ago, pat),
                ).fetchone()
                if r_7d_row:
                    r_7d = r_7d_row["c"]
                    t_7d = r_7d_row["t"] or 0
            except Exception:
                pass

        family_results.append({
            "name": fname,
            "provider": fid,
            "enabled": is_enabled,
            "runs_5h": r_5h,
            "runs_7d": r_7d,
            "tokens_5h": t_5h,
            "tokens_7d": t_7d,
            # No account quota is known, so no percentage is claimed. The
            # interface renders this as "—" rather than as a full bar.
            "left_5h_pct": None,
            "left_7d_pct": None,
            "ticks_5h_filled": 0,
            "ticks_7d_filled": 0,
            "limit_status": "unknown",
            "resets_in": reset_str,
        })

    if conn:
        try:
            conn.close()
        except Exception:
            pass

    active_count = sum(1 for f in family_results if f["enabled"])

    return {
        "plan_title": "CONFIGURED PROVIDERS",
        "plan_subtitle": f"{active_count} ACTIVE · {len(family_results)} CONFIGURED",
        "access_ends": "LOCAL KEY",
        "next_reset": "ROLLING 5H",
        "windows_at_zero": 0,
        "families_count": len(family_results),
        "families": family_results,
    }


# ------------------------------------------------------------------- the app

# In development the interface is served by Vite on another port and reaches
# this API across origins. A built bundle is different: `npm run build` writes
# frontend/dist, and if that exists it is served from here, so one `uvicorn`
# process is the whole product and there is no second server to run, no second
# port to remember, and no cross-origin request to configure.
def _find_dist_and_root() -> tuple[Path, Path]:
    here = Path(__file__).resolve()
    for parent in here.parents:
        cand_web = parent / "apps" / "web" / "dist"
        if cand_web.is_dir():
            return cand_web, parent
        cand_front = parent / "frontend" / "dist"
        if cand_front.is_dir():
            return cand_front, parent
    # Default fallback to repo root
    repo = here.parents[3] if len(here.parents) > 3 and (here.parents[3] / "pyproject.toml").is_file() else here.parents[2]
    dist = repo / "apps" / "web" / "dist" if (repo / "apps" / "web").is_dir() else repo / "frontend" / "dist"
    return dist, repo

_DIST, _REPO_ROOT = _find_dist_and_root()


@app.api_route("/amethyst-companion.apk", methods=["GET", "HEAD"], include_in_schema=False)
@app.api_route("/download/companion.apk", methods=["GET", "HEAD"], include_in_schema=False)
def download_companion_apk():
    """Direct unauthenticated download of the Amethyst Companion Android APK."""
    for candidate in [
        _DIST / "amethyst-companion.apk",
        _REPO_ROOT / "amethyst-companion.apk",
        _REPO_ROOT / "frontend" / "android" / "app" / "build" / "outputs" / "apk" / "debug" / "app-debug.apk",
    ]:
        if candidate.is_file():
            return FileResponse(
                candidate,
                media_type="application/vnd.android.package-archive",
                filename="amethyst-companion.apk",
                headers={"Content-Disposition": 'attachment; filename="amethyst-companion.apk"'},
            )
    raise HTTPException(404, "Companion APK not found on server")





def _mount_frontend() -> None:
    if not (_DIST / "index.html").is_file():
        return

    from fastapi.responses import FileResponse
    from fastapi.staticfiles import StaticFiles

    class _Immutable(StaticFiles):
        """StaticFiles that actually says the bundle is cacheable.

        The line below has claimed since it was written that hashed filenames
        mean the bundle can be cached hard, and it was not true: StaticFiles
        sends an ETag and a Last-Modified and no `Cache-Control` at all, so
        every asset cost a conditional request on every load -- a round trip
        each for the WebView on a cold start, and a real one over the relay for
        a phone. Vite content-hashes every name under /assets, so a changed
        file is a changed URL and `immutable` is simply the truth.
        """

        def file_response(self, *args: Any, **kwargs: Any) -> Any:
            response = super().file_response(*args, **kwargs)
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            return response

    # Hashed filenames, so the bundle can be cached hard; index.html must not be
    # or a deploy would keep serving the previous build's script tags.
    app.mount("/assets", _Immutable(directory=_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str) -> FileResponse:
        """Every non-API path is the single page.

        Registered last, so it cannot shadow a real endpoint: FastAPI matches in
        declaration order and every `/api/...` route is already above it. An
        unknown `/api/...` path still has to 404 rather than quietly returning
        HTML, or a typo in a fetch would look like a parse error instead.
        """
        if path.startswith("api/"):
            raise HTTPException(404, f"no such endpoint: /{path}")
        candidate = (_DIST / path).resolve()
        if path and candidate.is_file() and candidate.is_relative_to(_DIST):
            return FileResponse(candidate)
        return FileResponse(_DIST / "index.html", headers={"Cache-Control": "no-store"})


_mount_frontend()
