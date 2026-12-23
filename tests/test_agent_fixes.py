"""Regression tests for agent reliability, Gemma tool parsing, todos, and bypass guards."""

from __future__ import annotations

import asyncio
import json
import pytest

from backend.agent.agents import GENERAL
from backend.agent.config import AgentConfig
from backend.agent.director import Director, Guards
from backend.agent.permissions import derive_subagent_permissions
from backend.agent.runner import SubagentRunner
from backend.agent.state import AgentState
from backend.db.repositories import ConversationRepository
from backend.runtime.chain import Link
from backend.runtime.failures import FailureKind
from backend.runtime.http import ProviderError
import backend.runtime.providers.openai_compat as openai_compat_mod
from backend.runtime.providers.openai_compat import (
    OpenAICompatClient,
    extract_text_tool_calls,
    has_text_tool_markup,
    strip_leaked_tool_markup,
)
from backend.runtime.types import Capabilities, ModelResponse, ResolvedModel, StreamEvent, ToolCall
from backend.security.confirmation import GuardedConfirmationService
from backend.tools.base import RiskLevel, Tool, ToolContext, ToolResult
from backend.tools.builtin import todos as todos_builtin
from backend.tools.registry import ToolRegistry, is_write_action


def test_gemma_tool_call_extraction_and_markup_stripping():
    raw = (
        "Let me check that file first.\n"
        '<|tool_call:start|>name="run_shell_command"\n'
        '<|tool_arg:start|>name="command" string="true"<|tool_arg:value|>echo hi<|tool_arg:end|>\n'
        '<|tool_arg:start|>name="timeout_seconds" string="false"<|tool_arg:value|>150<|tool_arg:end|>\n'
        "<|tool_call:end|>"
    )
    assert has_text_tool_markup(raw) is True
    clean, calls = extract_text_tool_calls(raw)
    assert clean == "Let me check that file first."
    assert len(calls) == 1
    assert calls[0].name == "run_shell_command"
    assert calls[0].arguments["command"] == "echo hi"
    assert calls[0].arguments["timeout_seconds"] == 150
    assert strip_leaked_tool_markup(raw) == "Let me check that file first."


@pytest.mark.asyncio
async def test_openai_compat_stream_withholds_gemma_tool_markup(monkeypatch):
    client = OpenAICompatClient(base_url="http://localhost:9999/v1", api_key=None, model="gemma-test")
    raw_frames = [
        json.dumps({"choices": [{"delta": {"content": "Working "}}]}),
        json.dumps({"choices": [{"delta": {"content": "now.<|tool_call:"}}]}),
        json.dumps(
            {
                "choices": [
                    {
                        "delta": {
                            "content": 'start|>name="echo"\n<|tool_arg:start|>name="text" string="true"<|tool_arg:value|>hello<|tool_arg:end|><|tool_call:end|>'
                        },
                        "finish_reason": "stop",
                    }
                ]
            }
        ),
    ]

    async def fake_stream_sse(*args, **kwargs):
        for frame in raw_frames:
            yield frame

    monkeypatch.setattr(openai_compat_mod, "stream_sse", fake_stream_sse)
    events = [ev async for ev in client.stream([{"role": "user", "content": "hi"}])]
    streamed_text = "".join(e.text for e in events if e.type == "text")
    assert "<|tool_call" not in streamed_text
    assert "<|tool_arg" not in streamed_text
    done = [e for e in events if e.type == "done"]
    assert len(done) == 1
    resp = done[0].response
    assert resp is not None
    assert resp.tool_calls and resp.tool_calls[0].name == "echo"
    assert resp.tool_calls[0].arguments == {"text": "hello"}


@pytest.mark.asyncio
async def test_todowrite_updates_state_and_emits_todos_event():
    reg = ToolRegistry()
    for t in todos_builtin.tools():
        reg.register(t)

    events_q: asyncio.Queue = asyncio.Queue()
    state = AgentState(conversation_id="conv-todo")
    ctx = ToolContext(
        conversation_id="conv-todo",
        events=events_q,
        extra={"state": state},
    )

    assert is_write_action("todowrite") is False
    res = await reg.dispatch(
        "todowrite",
        {
            "title": "Build plan",
            "todos": [
                {"id": "1", "title": "Inspect bug", "status": "completed"},
                {"id": "2", "title": "Apply fix", "status": "in_progress", "detail": "2 files"},
                {"id": "3", "title": "Verify build", "status": "pending"},
            ],
        },
        ctx,
    )
    assert not res.is_error
    assert "1/3 completed" in res.content
    assert "Apply fix" in res.content
    assert state.todos is not None
    assert state.todos["title"] == "Build plan"
    assert [i["status"] for i in state.todos["items"]] == ["completed", "in-progress", "pending"]
    kind, data = events_q.get_nowait()
    assert kind == "todos"
    assert data["items"][1]["status"] == "in-progress"


@pytest.mark.asyncio
async def test_full_access_bypasses_ask_rules_and_propagates_to_subagents(db):
    async def noop(args, ctx):
        return ToolResult.ok("ok")

    db.execute(
        "INSERT INTO dashboard_permission_rules (tool_name, decision) VALUES (?, ?) "
        "ON CONFLICT(tool_name) DO UPDATE SET decision=excluded.decision",
        ("run_shell_command", "ask"),
    )
    prompts = []

    async def fake_cb(req):
        prompts.append(req.tool_name)
        return False

    shell_tool = Tool(name="run_shell_command", description="", parameters={}, handler=noop, risk=RiskLevel.HIGH)
    for raw_guard in ("full-access", "full"):
        service = GuardedConfirmationService(raw_guard, callback=fake_cb)
        outcome = await service.check(shell_tool, {"command": "ls"})
        assert outcome.allowed
    assert prompts == []

    # Explicit deny rule still blocks even under full-access.
    db.execute(
        "INSERT INTO dashboard_permission_rules (tool_name, decision) VALUES (?, ?) "
        "ON CONFLICT(tool_name) DO UPDATE SET decision=excluded.decision",
        ("delete_file", "deny"),
    )
    del_tool = Tool(name="delete_file", description="", parameters={}, handler=noop, risk=RiskLevel.HIGH)
    denied = await GuardedConfirmationService("full-access", callback=fake_cb).check(del_tool, {})
    assert not denied.allowed and denied.decision == "denied_by_rule"

    # Subagent permissions under full-access allow 'ask' tools while preserving 'deny'.
    child_perms = derive_subagent_permissions({"run_shell_command": "ask"}, GENERAL)
    full_child_perms = {
        k: ("allow" if v == "ask" else v)
        for k, v in child_perms.items()
    }
    full_child_perms["__guard__"] = "full-access"

    reg = ToolRegistry(GuardedConfirmationService("full-access", callback=fake_cb))
    reg.register(shell_tool)
    runner = SubagentRunner(reg, stream=False)
    monkey_calls = [
        ModelResponse(tool_calls=[ToolCall(id="c1", name="run_shell_command", arguments={"command": "echo ok"})]),
        ModelResponse(text="Subagent finished"),
    ]

    class FakeClient:
        async def complete(self, messages, tools=None, params=None):
            return monkey_calls.pop(0)

    runner._resolve_model = lambda agent_type, cid: ResolvedModel(  # type: ignore[method-assign]
        provider="fake",
        model="fake-sub",
        client=FakeClient(),
        capabilities=Capabilities(streaming=False, context_window=32_000),
    )

    events = [
        ev
        async for ev in runner.run(
            session_id="sub-full-1",
            agent_type=GENERAL,
            prompt="check workspace",
            permissions=full_child_perms,
        )
    ]
    tool_results = [e for e in events if e["type"] == "tool_result"]
    assert len(tool_results) == 1
    assert tool_results[0]["is_error"] is False
    assert tool_results[0]["output"] == "ok"
    assert prompts == []


@pytest.mark.asyncio
async def test_fallback_resolve_failure_does_not_crash_turn(db, monkeypatch):
    import backend.agent.director as director_module

    class InterruptingClient:
        def __init__(self):
            self.calls = 0

        async def stream(self, messages, tools=None, params=None):
            self.calls += 1
            if self.calls == 1:
                raise ProviderError(
                    "Connection dropped mid-stream",
                    kind=FailureKind.RETRYABLE,
                )
            yield StreamEvent(type="text", text="Recovered answer")
            yield StreamEvent(type="done", response=ModelResponse(text="Recovered answer"))

    class HealthyClient:
        async def stream(self, messages, tools=None, params=None):
            yield StreamEvent(type="text", text="Fallback healthy answer")
            yield StreamEvent(type="done", response=ModelResponse(text="Fallback healthy answer"))

    primary = ResolvedModel(
        provider="broken_primary",
        model="m1",
        client=InterruptingClient(),
        capabilities=Capabilities(streaming=True, context_window=32_000),
    )
    healthy = ResolvedModel(
        provider="healthy_fb",
        model="m3",
        client=HealthyClient(),
        capabilities=Capabilities(streaming=True, context_window=32_000),
    )

    def fake_resolve(provider, model, **kwargs):
        if provider == "broken_primary":
            return primary
        if provider == "healthy_fb":
            return healthy
        raise ProviderError(f"Unknown fallback {provider}", kind=FailureKind.NON_RETRYABLE)

    monkeypatch.setattr(director_module, "resolve", fake_resolve)
    monkeypatch.setattr(
        director_module,
        "build_chain",
        lambda *a, **k: [
            Link(provider="broken_primary", model="m1"),
            Link(provider="missing_fb", model="m2"),
            Link(provider="healthy_fb", model="m3"),
        ],
    )
    monkeypatch.setattr("backend.runtime.http.evict_client", lambda *a, **k: None)

    cid = ConversationRepository().create("broken_primary", "m1")
    director = Director(ToolRegistry(), stream=True, memory=False, retrieval=False, guards=Guards(max_seconds=10.0))
    events = [ev async for ev in director.run(cid, "hello")]
    done = [e for e in events if e.type == "done"]
    assert len(done) == 1
    assert done[0].data["text"] in ("Recovered answer", "Fallback healthy answer")


def test_agent_config_default_budgets():
    cfg = AgentConfig()
    assert cfg.wall_clock_cap >= 480.0
    assert cfg.hard_timeout >= 600.0
    assert cfg.default_step_budget >= 24
    assert cfg.tool_timeout_seconds >= 90.0


@pytest.mark.asyncio
async def test_turn_stream_hub_replays_and_tails_without_duplicates():
    from backend.api.main import _TurnStreamHub

    hub = _TurnStreamHub()
    hub.publish('data: {"type":"status","state":"thinking"}\n\n', replayable=True)
    hub.publish(': keepalive\n\n', replayable=False)
    hub.publish('data: {"type":"assistant_delta","text":"hi "}\n\n', replayable=True)

    # Reconnecting after receiving 1 replayable frame gets index 1 onward, excluding keepalive.
    q_resume = hub.subscribe(after=1)
    assert q_resume.get_nowait() == 'data: {"type":"assistant_delta","text":"hi "}\n\n'
    assert q_resume.empty()

    # Tailing live (after=-1) skips already-sent replayable frames and only gets new ones.
    q_tail = hub.subscribe(after=-1)
    assert q_tail.empty()

    hub.publish('data: {"type":"done","text":"hi there"}\n\n', replayable=True)
    hub.close()

    assert q_resume.get_nowait() == 'data: {"type":"done","text":"hi there"}\n\n'
    assert q_resume.get_nowait() is None
    assert q_tail.get_nowait() == 'data: {"type":"done","text":"hi there"}\n\n'
    assert q_tail.get_nowait() is None


@pytest.mark.asyncio
async def test_tool_registry_honors_explicit_timeout_seconds(monkeypatch):
    captured: list[float] = []
    real_wait_for = asyncio.wait_for

    async def spy_wait_for(coro, timeout):
        captured.append(timeout)
        return await real_wait_for(coro, timeout=timeout)

    monkeypatch.setattr("backend.tools.registry.asyncio.wait_for", spy_wait_for)

    async def quick_shell(args, ctx):
        return ToolResult.ok("ok")

    reg = ToolRegistry()
    reg.register(
        Tool(
            name="run_shell_command",
            description="shell",
            parameters={"type": "object", "properties": {"timeout_seconds": {"type": "integer"}}},
            handler=quick_shell,
            risk=RiskLevel.LOW,
        )
    )
    res = await reg.dispatch("run_shell_command", {"timeout_seconds": 150}, ToolContext())
    assert not res.is_error
    assert captured and captured[0] >= 155.0
