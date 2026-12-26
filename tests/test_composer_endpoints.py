"""Tests for composer backend endpoints: git-status, transcribe, compact, and goal."""

from __future__ import annotations

from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from backend.api.main import TurnRequest, app
from backend.db.repositories import ConversationRepository, MessageRepository
from backend.runtime.transcribe import Transcript


def test_git_status_includes_branch_and_repo(monkeypatch, tmp_path):
    client = TestClient(app)
    res = client.get("/api/git-status", params={"workspace": "/home/wayne/Documents/GitHub/amethyst"})
    assert res.status_code == 200
    data = res.json()
    assert data["is_git"] is True
    assert data["repo_name"] == "amethyst"
    assert isinstance(data["branch"], str) and len(data["branch"]) > 0
    assert isinstance(data["changed_files"], int)


def test_transcribe_status_and_post():
    client = TestClient(app)
    status_res = client.get("/api/transcribe/status")
    assert status_res.status_code == 200
    assert "available" in status_res.json()

    empty_res = client.post(
        "/api/transcribe",
        files={"file": ("empty.webm", b"", "audio/webm")},
    )
    assert empty_res.status_code == 400

    with patch(
        "backend.runtime.transcribe.transcribe",
        new=AsyncMock(return_value=Transcript("hello world", "groq", "whisper-large-v3-turbo")),
    ) as mock_tx:
        ok_res = client.post(
            "/api/transcribe",
            files={"file": ("voice.webm", b"RIFF0000WAVEfmt ", "audio/webm")},
        )
        assert ok_res.status_code == 200
        body = ok_res.json()
        assert body["text"] == "hello world"
        assert body["provider"] == "groq"
        assert mock_tx.await_args.kwargs.get("min_chars") == 1


def test_compact_conversation_endpoint():
    conv_repo = ConversationRepository()
    msg_repo = MessageRepository()
    cid = conv_repo.create("openai", "gpt-4o", title="Compact test")

    # Short conversation should be reported already compact
    msg_repo.append(cid, "user", "hi")
    msg_repo.append(cid, "assistant", "hello")

    client = TestClient(app)
    res_short = client.post(f"/api/conversations/{cid}/compact")
    assert res_short.status_code == 200
    assert res_short.json()["compacted"] is False

    # Long conversation with big middle turns should compact
    for i in range(10):
        msg_repo.append(cid, "user", f"Turn {i}: " + ("detail " * 80))
        msg_repo.append(cid, "assistant", f"Reply {i}: " + ("response " * 80))

    with patch(
        "backend.agent.context_compressor.ContextCompressor._generate_summary",
        return_value="Summarized earlier technical steps.",
    ):
        res_long = client.post(f"/api/conversations/{cid}/compact")
    assert res_long.status_code == 200
    payload = res_long.json()
    assert payload["ok"] is True
    assert payload["compacted"] is True
    assert payload["saved_tokens"] > 0
    assert payload["after_tokens"] < payload["before_tokens"]


def test_turn_request_accepts_goal():
    req = TurnRequest(message="Refactor bottom bar", goal="Zero mock data")
    assert req.goal == "Zero mock data"
