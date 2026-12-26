"""Tests for Task 2: Multimodal media extraction, Gemini Files API, and re_extract."""

from __future__ import annotations

import base64
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import httpx
import pytest


def test_gemini_to_contents_serializes_audio_and_video_inline():
    from backend.runtime.providers.google import GeminiClient, _to_contents

    messages = [
        {
            "role": "user",
            "content": [
                {"type": "text", "text": "Transcribe and extract overlays."},
                {"type": "audio", "data": "QUFB", "mime_type": "audio/mp3"},
                {
                    "type": "video",
                    "file_uri": "https://generativelanguage.googleapis.com/v1beta/files/abc",
                    "mime_type": "video/mp4",
                },
            ],
        }
    ]
    _system, contents = _to_contents(messages)
    parts = contents[0]["parts"]
    assert parts[0] == {"text": "Transcribe and extract overlays."}
    assert parts[1]["inlineData"] == {"mimeType": "audio/mp3", "data": "QUFB"}
    assert parts[2]["fileData"] == {
        "mimeType": "video/mp4",
        "fileUri": "https://generativelanguage.googleapis.com/v1beta/files/abc",
    }

    _sys2, contents2 = GeminiClient._to_contents(messages)
    assert contents2 == contents


def test_gemini_to_contents_serializes_video_inline_and_audio_file_uri():
    from backend.runtime.providers.google import _to_contents

    _system, contents = _to_contents(
        [
            {
                "role": "user",
                "content": [
                    {
                        "type": "audio",
                        "file_uri": "https://generativelanguage.googleapis.com/v1beta/files/aud1",
                        "media_type": "audio/ogg",
                    },
                    {"type": "video", "data": "VlZE", "mime_type": "video/mp4"},
                ],
            }
        ]
    )
    parts = contents[0]["parts"]
    assert parts[0]["fileData"] == {
        "mimeType": "audio/ogg",
        "fileUri": "https://generativelanguage.googleapis.com/v1beta/files/aud1",
    }
    assert parts[1]["inlineData"] == {"mimeType": "video/mp4", "data": "VlZE"}


@pytest.mark.asyncio
async def test_gemini_upload_file_polls_active_and_deletes(tmp_path, monkeypatch):
    from backend.runtime.providers.google import GeminiClient

    media = tmp_path / "sample.mp4"
    media.write_bytes(b"fake-video-bytes")

    calls: list[tuple[str, str, dict]] = []
    poll_count = 0

    class FakeResponse:
        def __init__(self, status_code: int, payload: dict | None = None, headers: dict | None = None, text: str = ""):
            self.status_code = status_code
            self._payload = payload or {}
            self.headers = headers or {}
            self.text = text or json.dumps(self._payload)

        def json(self):
            return self._payload

    class FakeHTTPClient:
        async def post(self, url, *, headers=None, json=None, content=None, timeout=None, params=None):
            calls.append(("POST", url, headers or {}))
            if url.endswith("/upload/v1beta/files"):
                return FakeResponse(
                    200,
                    headers={"x-goog-upload-url": "https://upload.example/session-1"},
                )
            if url == "https://upload.example/session-1":
                assert content == b"fake-video-bytes"
                return FakeResponse(
                    200,
                    payload={
                        "file": {
                            "name": "files/vid123",
                            "uri": "https://generativelanguage.googleapis.com/v1beta/files/vid123",
                            "mimeType": "video/mp4",
                            "state": "PROCESSING",
                        }
                    },
                )
            raise AssertionError(f"unexpected POST {url}")

        async def get(self, url, *, headers=None, timeout=None, params=None):
            nonlocal poll_count
            poll_count += 1
            calls.append(("GET", url, headers or {}))
            assert url.endswith("/files/vid123")
            state = "PROCESSING" if poll_count == 1 else "ACTIVE"
            return FakeResponse(
                200,
                payload={
                    "name": "files/vid123",
                    "uri": "https://generativelanguage.googleapis.com/v1beta/files/vid123",
                    "mimeType": "video/mp4",
                    "state": state,
                },
            )

        async def delete(self, url, *, headers=None, timeout=None, params=None):
            calls.append(("DELETE", url, headers or {}))
            assert url.endswith("/files/vid123")
            return FakeResponse(200, payload={})

    monkeypatch.setattr("backend.runtime.providers.google._client", lambda _timeout: FakeHTTPClient())
    client = GeminiClient(
        api_key="test-key",
        model="gemini-2.5-flash",
        base_url="https://generativelanguage.googleapis.com/v1beta",
    )

    uploaded = await client.upload_file(media, "video/mp4", poll_interval=0.0, poll_timeout=5.0)
    assert uploaded["uri"].endswith("/files/vid123")
    assert uploaded["name"] == "files/vid123"
    assert uploaded["state"] == "ACTIVE"
    assert poll_count == 2
    assert calls[0][2].get("x-goog-api-key") == "test-key"

    deleted = await client.delete_file(uploaded["uri"])
    assert deleted is True
    assert calls[-1][0] == "DELETE"
    assert calls[-1][2].get("x-goog-api-key") == "test-key"


@pytest.mark.asyncio
async def test_extract_frames_combines_uniform_and_scene_aware(tmp_path):
    from backend.media import vision as media_vision

    video = tmp_path / "clip.mp4"
    video.write_bytes(b"video")
    dest = tmp_path / "frames"

    seek_timestamps: list[float] = []

    async def fake_run(argv, *, timeout, workspace):
        if "showinfo" in " ".join(argv):
            return 0, "pts_time:2.10\npts_time:7.50\npts_time:15.20\n"
        if "-ss" in argv:
            ss_idx = argv.index("-ss")
            seek_timestamps.append(float(argv[ss_idx + 1]))
            out = Path(argv[-1])
            out.write_bytes(b"\xff\xd8\xff" + b"0" * 32)
            return 0, ""
        return 0, ""

    with (
        patch("backend.media.vision.ffmpeg_missing", return_value=None),
        patch("backend.media.audio.probe_duration", new=AsyncMock(return_value=20.0)),
        patch("backend.media.vision._run", side_effect=fake_run),
    ):
        frames = await media_vision.extract_frames(video, dest, max_frames=6, scene_aware=True)

    assert 1 <= len(frames) <= 6
    assert seek_timestamps == sorted(seek_timestamps)
    assert any(abs(t - 2.10) < 0.05 for t in seek_timestamps)
    assert any(abs(t - 7.50) < 0.05 for t in seek_timestamps)
    assert any(abs(t - 15.20) < 0.05 for t in seek_timestamps)


@pytest.mark.asyncio
async def test_extract_reel_text_falls_back_to_multimodal_audio_inline(tmp_path):
    from backend.library import reels

    video = tmp_path / "reel.mp4"
    video.write_bytes(b"video-data")
    audio = tmp_path / "audio.ogg"
    audio.write_bytes(b"opus-bytes")

    seen_messages = []

    class FakeMultimodalClient:
        async def complete(self, messages, **kwargs):
            seen_messages.append(messages)
            return SimpleNamespace(
                text=(
                    "## Transcript\n"
                    "Use uv pip install ruff version 0.8 and check example.com.\n\n"
                    "## Visual Content\n"
                    "Command: uv pip install ruff==0.8.0\n"
                    "Link: https://example.com\n"
                )
            )

    with (
        patch("backend.library.reels.resolve_transcription_chain", return_value=[]),
        patch("backend.runtime.vision.extract_visual_text", new=AsyncMock(return_value=None)),
        patch("backend.media.vision.extract_frames", new=AsyncMock(return_value=[])),
    ):
        result = await reels.extract_reel_text(
            video_path=video,
            extractor=AsyncMock(return_value=audio),
            prober=AsyncMock(return_value=12.0),
            multimodal_client=FakeMultimodalClient(),
            scratch=tmp_path,
        )

    assert result.used_multimodal_fallback is True
    assert "uv pip install ruff version 0.8" in (result.speech_text or "")
    assert "https://example.com" in (result.visual_text or "")
    blocks = seen_messages[0][0]["content"]
    audio_blocks = [b for b in blocks if b.get("type") == "audio"]
    assert len(audio_blocks) == 1
    assert audio_blocks[0]["data"] == base64.b64encode(b"opus-bytes").decode("ascii")


@pytest.mark.asyncio
async def test_extract_reel_text_whisper_failure_uses_files_api_over_14mb_and_cleans_up(tmp_path):
    from backend.library import reels

    big_audio = tmp_path / "big.ogg"
    big_audio.write_bytes(b"x" * (14 * 1024 * 1024 + 1024))

    uploaded: list[tuple[Path, str]] = []
    deleted: list[str] = []
    seen_blocks = []

    class FakeMultimodalClient:
        async def upload_file(self, path: Path, mime_type: str):
            uploaded.append((path, mime_type))
            return {
                "name": "files/big1",
                "uri": "https://generativelanguage.googleapis.com/v1beta/files/big1",
                "mime_type": mime_type,
                "state": "ACTIVE",
            }

        async def delete_file(self, file_uri_or_name: str):
            deleted.append(file_uri_or_name)
            return True

        async def complete(self, messages, **kwargs):
            seen_blocks.extend(messages[0]["content"])
            return SimpleNamespace(text="## Transcript\nFallback verbatim transcript from large audio.")

    async def failing_whisper(_audio):
        raise RuntimeError("whisper HTTP 429 rate limit")

    with patch("backend.library.reels.resolve_transcription_chain", return_value=[(object(), "whisper-1")]):
        result = await reels.extract_reel_text(
            audio_path=big_audio,
            prober=AsyncMock(return_value=60.0),
            transcriber=failing_whisper,
            multimodal_client=FakeMultimodalClient(),
            scratch=tmp_path,
        )

    assert result.used_multimodal_fallback is True
    assert "Fallback verbatim transcript" in (result.speech_text or "")
    assert len(uploaded) == 1
    assert any(b.get("type") == "audio" and b.get("file_uri", "").endswith("/files/big1") for b in seen_blocks)
    assert deleted == ["files/big1"]


@pytest.mark.asyncio
async def test_extract_reel_text_whisper_success_skips_multimodal_speech(tmp_path):
    from backend.library import reels
    from backend.runtime.transcribe import Transcript

    audio = tmp_path / "good.ogg"
    audio.write_bytes(b"small-audio")

    mm_client = SimpleNamespace(complete=AsyncMock(return_value=SimpleNamespace(text="should not run")))

    with patch("backend.library.reels.resolve_transcription_chain", return_value=[(object(), "whisper-1")]):
        result = await reels.extract_reel_text(
            audio_path=audio,
            prober=AsyncMock(return_value=10.0),
            transcriber=AsyncMock(return_value=Transcript("Whisper captured every single spoken word clearly.", "groq", "whisper")),
            multimodal_client=mm_client,
            scratch=tmp_path,
        )

    assert result.used_multimodal_fallback is False
    assert result.speech_text == "Whisper captured every single spoken word clearly."
    mm_client.complete.assert_not_awaited()


@pytest.mark.asyncio
async def test_extract_reel_text_uses_video_block_when_audio_extraction_fails(tmp_path):
    from backend.library import reels

    video = tmp_path / "silent_or_raw.mp4"
    video.write_bytes(b"mp4-bytes")

    seen_blocks = []

    class FakeMultimodalClient:
        async def complete(self, messages, **kwargs):
            seen_blocks.extend(messages[0]["content"])
            return SimpleNamespace(text="## Visual Content\nSpec: 120Hz OLED, $299, 500g flour.")

    with (
        patch("backend.library.reels.resolve_transcription_chain", return_value=[]),
        patch("backend.media.vision.extract_frames", new=AsyncMock(return_value=[])),
    ):
        result = await reels.extract_reel_text(
            video_path=video,
            extractor=AsyncMock(side_effect=RuntimeError("no audio track")),
            prober=AsyncMock(return_value=8.0),
            multimodal_client=FakeMultimodalClient(),
            scratch=tmp_path,
        )

    assert result.used_multimodal_fallback is True
    assert "120Hz OLED" in (result.visual_text or "")
    assert any(b.get("type") == "video" and b.get("mime_type") == "video/mp4" for b in seen_blocks)


@pytest.mark.asyncio
async def test_service_enrich_auto_re_extracts_yaml_polluted_body_and_preserves_sections(db, amethyst_home):
    from backend.library.enrich import Enrichment
    from backend.library.reels import ReelExtractionResult
    from backend.library.service import LibraryService
    from backend.library.store import LibraryStore
    from backend.retrieval.indexer import Indexer

    class FakeEmbedder:
        provider, model = "ollama", "nomic-embed-text"

        async def embed(self, texts):
            return [[0.1, 0.2] for _ in texts]

        async def embed_one(self, text):
            return [0.1, 0.2]

    store = LibraryStore(db)
    svc = LibraryService(store=store, indexer=Indexer(embedder=FakeEmbedder()))

    media = amethyst_home / "library" / "clip.mp4"
    media.parent.mkdir(parents=True, exist_ok=True)
    media.write_bytes(b"mp4-content")

    item_id = store.create(kind="video", title="Demo Clip", url="https://example.com/clip", consumed_on="2026-12-26")
    md_path = amethyst_home / "library" / f"{item_id:06d}-demo-clip.md"
    # Frontmatter-only polluted markdown (no body after YAML)
    md_path.write_text(
        '---\nid: 1\ntitle: "Demo Clip"\nkind: "video"\ntags: ["demo"]\n---\n',
        encoding="utf-8",
    )
    store.update(item_id, media_path=str(media), text_path=str(md_path), text_source="transcript")

    fake_extract = AsyncMock(
        return_value=ReelExtractionResult(
            speech_text="Fresh verbatim transcript mentioning widget v2.1.",
            visual_text="Overlay: Widget v2.1 — $49",
            duration=15.0,
            used_multimodal_fallback=True,
        )
    )
    mock_enrichment = Enrichment(
        category="tool",
        summary="Overview of Widget v2.1.",
        tags=("tools",),
    )

    with (
        patch("backend.library.reels.extract_reel_text", new=fake_extract),
        patch("backend.library.enrich.enrich_text", new=AsyncMock(return_value=mock_enrichment)),
        patch(
            "backend.library.enrichment.summarizer.LibrarySummarizer.summarize_item",
            new=AsyncMock(return_value={"summary": "Overview of Widget v2.1.", "entities": [], "tags": ["tools"]}),
        ),
    ):
        await svc.enrich(item_id, re_extract=False)

    fake_extract.assert_awaited_once()
    final_md = Path(store.get(item_id)["text_path"]).read_text(encoding="utf-8")
    assert "## Transcript" in final_md
    assert "Fresh verbatim transcript mentioning widget v2.1." in final_md
    assert "## Visual Content" in final_md
    assert "Overlay: Widget v2.1 — $49" in final_md


@pytest.mark.asyncio
async def test_service_enrich_preserves_existing_raw_sections_on_re_enrich(db, amethyst_home):
    from backend.library.enrich import Enrichment
    from backend.library.service import LibraryService
    from backend.library.store import LibraryStore
    from backend.retrieval.indexer import Indexer

    class FakeEmbedder:
        provider, model = "ollama", "nomic-embed-text"

        async def embed(self, texts):
            return [[0.1, 0.2] for _ in texts]

        async def embed_one(self, text):
            return [0.1, 0.2]

    store = LibraryStore(db)
    svc = LibraryService(store=store, indexer=Indexer(embedder=FakeEmbedder()))
    item_id = store.create(kind="video", title="Preserved Post", consumed_on="2026-12-26")
    md_path = amethyst_home / "library" / f"{item_id:06d}-preserved.md"
    md_path.parent.mkdir(parents=True, exist_ok=True)
    md_path.write_text(
        '---\nid: 9\ntitle: "Preserved Post"\ntags: ["alpha"]\n---\n\n'
        "## Caption\n\nOriginal caption text.\n\n"
        "## Pinned Comment\n\nAuthor pinned note.\n\n"
        "## Transcript\n\nSpoken words stay intact.\n\n"
        "## Visual Content\n\nOn-screen specs stay intact.\n\n"
        "## Slide Analysis\n\nSlide 1: Keep me.\n\n"
        "## Content\n\nExtra raw body stays intact.\n",
        encoding="utf-8",
    )
    store.update(item_id, text_path=str(md_path), text_source="caption and transcript and visual content", summary="Old summary")

    mock_enrichment = Enrichment(category="general", summary="Updated summary.", tags=("alpha",))
    with (
        patch("backend.library.enrich.enrich_text", new=AsyncMock(return_value=mock_enrichment)),
        patch(
            "backend.library.enrichment.summarizer.LibrarySummarizer.summarize_item",
            new=AsyncMock(return_value={"summary": "Updated summary.", "entities": [], "tags": ["alpha"]}),
        ),
    ):
        await svc.enrich(item_id, force=True)

    final_md = Path(store.get(item_id)["text_path"]).read_text(encoding="utf-8")
    for heading in (
        "## Caption",
        "Original caption text.",
        "## Pinned Comment",
        "Author pinned note.",
        "## Transcript",
        "Spoken words stay intact.",
        "## Visual Content",
        "On-screen specs stay intact.",
        "## Slide Analysis",
        "Slide 1: Keep me.",
        "## Content",
        "Extra raw body stays intact.",
    ):
        assert heading in final_md, f"missing preserved text: {heading}"


@pytest.mark.asyncio
async def test_enrich_endpoint_passes_force_and_re_extract(monkeypatch):
    from backend.api.main import app

    seen = {}

    async def fake_enrich(self, item_id, *, provider=None, model=None, force=False, re_extract=False):
        seen.update({"item_id": item_id, "provider": provider, "model": model, "force": force, "re_extract": re_extract})
        return {"id": item_id, "summary": "Ok", "enrichment_note": None}

    monkeypatch.setattr("backend.library.service.LibraryService.enrich", fake_enrich)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.post("/api/library/42/enrich", json={"force": True, "re_extract": True})
        assert resp.status_code == 200
        assert seen == {"item_id": 42, "provider": None, "model": None, "force": True, "re_extract": True}

        resp_default = await client.post("/api/library/43/enrich", json={})
        assert resp_default.status_code == 200
        assert seen["item_id"] == 43
        assert seen["force"] is True
        assert seen["re_extract"] is False


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "note",
    [
        "Gemini quota exceeded",
        "Upstream returned HTTP 429",
        "RESOURCE_EXHAUSTED: try again later",
    ],
)
async def test_enrich_endpoint_returns_502_on_quota_errors(monkeypatch, note):
    from backend.api.main import app

    async def fake_enrich(self, item_id, *, provider=None, model=None, force=False, re_extract=False):
        return {"id": item_id, "summary": None, "enrichment_note": note}

    monkeypatch.setattr("backend.library.service.LibraryService.enrich", fake_enrich)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.post("/api/library/77/enrich", json={})
    assert resp.status_code == 502
    assert note in resp.text


@pytest.mark.asyncio
@pytest.mark.parametrize("mode", ["failed_state", "http_500", "timeout"])
async def test_gemini_upload_file_cleans_up_remote_file_on_poll_failure(tmp_path, monkeypatch, mode):
    from backend.runtime.http import ProviderHTTPError
    from backend.runtime.providers.google import GeminiClient

    media = tmp_path / "broken.mp4"
    media.write_bytes(b"fake-video-bytes")
    deleted: list[str] = []

    class FakeResponse:
        def __init__(self, status_code: int, payload: dict | None = None, headers: dict | None = None, text: str = ""):
            self.status_code = status_code
            self._payload = payload or {}
            self.headers = headers or {}
            self.text = text or json.dumps(self._payload)

        def json(self):
            return self._payload

    class FakeHTTPClient:
        async def post(self, url, *, headers=None, json=None, content=None, timeout=None, params=None):
            if url.endswith("/upload/v1beta/files"):
                return FakeResponse(200, headers={"x-goog-upload-url": "https://upload.example/s2"})
            return FakeResponse(
                200,
                payload={
                    "file": {
                        "name": "files/leakcheck",
                        "uri": "https://generativelanguage.googleapis.com/v1beta/files/leakcheck",
                        "mimeType": "video/mp4",
                        "state": "PROCESSING",
                    }
                },
            )

        async def get(self, url, *, headers=None, timeout=None, params=None):
            if mode == "http_500":
                return FakeResponse(500, text="server boom")
            return FakeResponse(
                200,
                payload={"name": "files/leakcheck", "state": "FAILED"},
            )

        async def delete(self, url, *, headers=None, timeout=None, params=None):
            deleted.append(url)
            return FakeResponse(200, payload={})

    monkeypatch.setattr("backend.runtime.providers.google._client", lambda _timeout: FakeHTTPClient())
    client = GeminiClient(
        api_key="test-key",
        model="gemini-2.5-flash",
        base_url="https://generativelanguage.googleapis.com/v1beta",
    )

    poll_timeout = 0.0 if mode == "timeout" else 5.0
    with pytest.raises(ProviderHTTPError):
        await client.upload_file(media, "video/mp4", poll_interval=0.0, poll_timeout=poll_timeout)

    assert len(deleted) == 1
    assert deleted[0].endswith("/files/leakcheck")


@pytest.mark.asyncio
async def test_service_enrich_re_extract_updates_sections_without_flattening_or_double_summary(db, amethyst_home):
    from backend.library.enrich import Enrichment
    from backend.library.reels import ReelExtractionResult
    from backend.library.service import LibraryService
    from backend.library.store import LibraryStore
    from backend.retrieval.indexer import Indexer

    class FakeEmbedder:
        provider, model = "ollama", "nomic-embed-text"

        async def embed(self, texts):
            return [[0.1, 0.2] for _ in texts]

        async def embed_one(self, text):
            return [0.1, 0.2]

    store = LibraryStore(db)
    svc = LibraryService(store=store, indexer=Indexer(embedder=FakeEmbedder()))
    media = amethyst_home / "library" / "multi.mp4"
    media.parent.mkdir(parents=True, exist_ok=True)
    media.write_bytes(b"mp4-content")

    item_id = store.create(kind="video", title="Multi Section", url="https://example.com/multi", consumed_on="2026-12-26")
    md_path = amethyst_home / "library" / f"{item_id:06d}-multi.md"
    md_path.write_text(
        '---\nid: 12\ntitle: "Multi Section"\ntags: ["alpha"]\n---\n\n'
        "## Summary\n\nStale summary text.\n\n"
        "## Caption\n\nKeep original caption.\n\n"
        "## Pinned Comment\n\nKeep pinned comment.\n\n"
        "## Transcript\n\nOld transcript.\n\n"
        "## Visual Content\n\nOld visual overlay.\n\n"
        "## Slide Analysis\n\nSlide 1: Keep slide analysis.\n\n"
        "## Content\n\nKeep extra content.\n",
        encoding="utf-8",
    )
    store.update(
        item_id,
        media_path=str(media),
        text_path=str(md_path),
        text_source="caption and transcript and visual content",
        summary="Stale summary text.",
    )

    fake_extract = AsyncMock(
        return_value=ReelExtractionResult(
            speech_text="New fresh transcript v2.0.",
            visual_text="New overlay: command `uv sync` $0.",
            duration=20.0,
        )
    )
    mock_enrichment = Enrichment(category="tool", summary="Fresh updated summary.", tags=("alpha",))
    with (
        patch("backend.library.reels.extract_reel_text", new=fake_extract),
        patch("backend.library.enrich.enrich_text", new=AsyncMock(return_value=mock_enrichment)),
        patch(
            "backend.library.enrichment.summarizer.LibrarySummarizer.summarize_item",
            new=AsyncMock(return_value={"summary": "Fresh updated summary.", "entities": [], "tags": ["alpha"]}),
        ),
    ):
        await svc.enrich(item_id, re_extract=True)

    assert fake_extract.await_count == 1
    final_md = Path(store.get(item_id)["text_path"]).read_text(encoding="utf-8")
    assert final_md.count("## Caption") == 1
    assert final_md.count("## Pinned Comment") == 1
    assert final_md.count("## Transcript") == 1
    assert final_md.count("## Visual Content") == 1
    assert final_md.count("## Slide Analysis") == 1
    assert final_md.count("## Content") == 1
    assert final_md.count("## Summary") == 1
    assert "Keep original caption." in final_md
    assert "Keep pinned comment." in final_md
    assert "Slide 1: Keep slide analysis." in final_md
    assert "Keep extra content." in final_md
    assert "Old transcript." not in final_md
    assert "New fresh transcript v2.0." in final_md
    assert "Old visual overlay." not in final_md
    assert "New overlay: command `uv sync` $0." in final_md
    assert "Stale summary text." not in final_md
    assert "Fresh updated summary." in final_md


@pytest.mark.asyncio
async def test_service_enrich_re_extract_reel_with_media_path_runs_extract_once(db, amethyst_home):
    from backend.library.enrich import Enrichment
    from backend.library.reels import ReelExtractionResult
    from backend.library.service import LibraryService
    from backend.library.store import LibraryStore
    from backend.media.reel import Reel
    from backend.retrieval.indexer import Indexer

    class FakeEmbedder:
        provider, model = "ollama", "nomic-embed-text"

        async def embed(self, texts):
            return [[0.1, 0.2] for _ in texts]

        async def embed_one(self, text):
            return [0.1, 0.2]

    store = LibraryStore(db)
    svc = LibraryService(store=store, indexer=Indexer(embedder=FakeEmbedder()))
    media = amethyst_home / "library" / "reel.mp4"
    media.parent.mkdir(parents=True, exist_ok=True)
    media.write_bytes(b"mp4-content")

    item_id = store.create(
        kind="video",
        title="IG Reel",
        url="https://www.instagram.com/reel/XYZ123/",
        consumed_on="2026-12-26",
    )
    md_path = amethyst_home / "library" / f"{item_id:06d}-reel.md"
    md_path.write_text("## Caption\n\nReel caption.\n\n## Transcript\n\nOld.\n", encoding="utf-8")
    store.update(item_id, media_path=str(media), text_path=str(md_path), text_source="caption and transcript")

    fake_reel = Reel(
        url="https://www.instagram.com/reel/XYZ123/",
        title="IG Reel",
        caption="Reel caption.",
        author="creator",
        duration=12.0,
        thumbnail_url=None,
        video_path=media,
    )
    fake_extract = AsyncMock(
        return_value=ReelExtractionResult(
            speech_text="Single pass transcript.",
            visual_text="Single pass visual.",
            duration=12.0,
        )
    )
    mock_enrichment = Enrichment(category="general", summary="Single pass summary.", tags=("video",))
    with (
        patch("backend.media.reel.fetch_reel", new=AsyncMock(return_value=fake_reel)),
        patch("backend.library.reels.extract_reel_text", new=fake_extract),
        patch("backend.library.enrich.enrich_text", new=AsyncMock(return_value=mock_enrichment)),
        patch(
            "backend.library.enrichment.summarizer.LibrarySummarizer.summarize_item",
            new=AsyncMock(return_value={"summary": "Single pass summary.", "entities": [], "tags": ["video"]}),
        ),
    ):
        await svc.enrich(item_id, re_extract=True)

    assert fake_extract.await_count == 1


@pytest.mark.asyncio
async def test_service_enrich_upsert_section_preserves_backslashes_and_regex_refs(db, amethyst_home):
    from backend.library.enrich import Enrichment
    from backend.library.reels import ReelExtractionResult
    from backend.library.service import LibraryService
    from backend.library.store import LibraryStore
    from backend.retrieval.indexer import Indexer

    class FakeEmbedder:
        provider, model = "ollama", "nomic-embed-text"

        async def embed(self, texts):
            return [[0.1, 0.2] for _ in texts]

        async def embed_one(self, text):
            return [0.1, 0.2]

    store = LibraryStore(db)
    svc = LibraryService(store=store, indexer=Indexer(embedder=FakeEmbedder()))
    media = amethyst_home / "library" / "paths.mp4"
    media.parent.mkdir(parents=True, exist_ok=True)
    media.write_bytes(b"mp4-content")

    item_id = store.create(kind="video", title="Backslash Test", url="https://example.com/paths", consumed_on="2026-12-26")
    md_path = amethyst_home / "library" / f"{item_id:06d}-paths.md"
    md_path.write_text(
        '---\nid: 15\ntitle: "Backslash Test"\n---\n\n'
        "## Caption\n\nOriginal.\n\n"
        "## Transcript\n\nOld.\n\n"
        "## Visual Content\n\nOld visual.\n",
        encoding="utf-8",
    )
    store.update(item_id, media_path=str(media), text_path=str(md_path), text_source="caption and transcript and visual content")

    tricky_speech = r"Run C:\Users\1\mods\test with \1 and \g<0> and \alpha"
    tricky_visual = r"Path: C:\Program Files\App\v1.2 \1 \g<0>"
    fake_extract = AsyncMock(
        return_value=ReelExtractionResult(
            speech_text=tricky_speech,
            visual_text=tricky_visual,
            duration=10.0,
        )
    )
    mock_enrichment = Enrichment(category="tool", summary="Windows path notes.", tags=("tools",))
    with (
        patch("backend.library.reels.extract_reel_text", new=fake_extract),
        patch("backend.library.enrich.enrich_text", new=AsyncMock(return_value=mock_enrichment)),
        patch(
            "backend.library.enrichment.summarizer.LibrarySummarizer.summarize_item",
            new=AsyncMock(return_value={"summary": "Windows path notes.", "entities": [], "tags": ["tools"]}),
        ),
    ):
        await svc.enrich(item_id, re_extract=True)

    final_md = Path(store.get(item_id)["text_path"]).read_text(encoding="utf-8")
    assert tricky_speech in final_md
    assert tricky_visual in final_md

