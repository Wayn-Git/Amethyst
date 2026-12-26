"""Google Gemini adapter.

The notable quirk absorbed here: Gemini's function-calling rejects JSON Schema
unions and non-string enums that OpenAI and Anthropic accept. Tool schemas are
sanitized on the way out, so the tool registry keeps exactly one representation.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import time
import uuid
from pathlib import Path
from typing import Any

from backend.agent.trace import record_llm_call
from backend.config import ProviderConfig
from backend.runtime.failures import FailureKind
from backend.runtime.http import MAX_RETRIES, ProviderHTTPError, _client, post_json
from backend.runtime.types import (
    Capabilities,
    ModelParameters,
    ModelResponse,
    ResolvedModel,
    ToolCall,
    ToolSchema,
)
from backend.secrets import resolve_api_key

BASE = "https://generativelanguage.googleapis.com/v1beta"
INLINE_MAX_BYTES = 14 * 1024 * 1024
#: Alias for the probe's sake, which reads `DEFAULT_BASE_URL` from every
#: adapter rather than knowing each one's private name for it.
DEFAULT_BASE_URL = BASE
_ALLOWED_KEYS = {"type", "description", "properties", "items", "required", "enum", "nullable"}


def auth_headers(key: str) -> dict[str, str]:
    """How this endpoint wants to be told who is asking.

    Not `Authorization: Bearer`. The Generative Language API takes the key in
    `x-goog-api-key`, and answers a Bearer header with a flat 401 -- which read
    as a bad key in the model picker while the very same key was answering
    chat completions two functions away.
    """
    return {"x-goog-api-key": key} if key else {}


def list_models(payload: Any) -> list[dict[str, Any]]:
    """Model ids out of Google's `/models` body.

    A different shape from everyone else's: `{"models": [{"name":
    "models/gemini-flash-latest", ...}]}` rather than `{"data": [{"id": ...}]}`,
    and the id carries a `models/` prefix the API does not accept back.

    Both quirks stay here rather than in the route that renders the list --
    a provider name outside `runtime/providers/` is the abstraction leaking
    (ADR-0001), and this is the second place Google's auth style would have
    had to be special-cased.
    """
    if not isinstance(payload, dict):
        return []
    rows = payload.get("models")
    if not isinstance(rows, list):
        return []
    out: list[dict[str, Any]] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        name = row.get("name") or row.get("baseModelId")
        if not isinstance(name, str) or not name:
            continue
        # Only the models that can actually take a chat turn. The same list
        # carries embedding and token-counting models, and offering one of
        # those in a model picker produces a 400 on the first message.
        methods = row.get("supportedGenerationMethods")
        if isinstance(methods, list) and not any(
            m in ("generateContent", "streamGenerateContent") for m in methods
        ):
            continue
        out.append({"id": name.removeprefix("models/"), "free": False})
    return out


def sanitize_schema(schema: Any) -> Any:
    """Flatten what Gemini cannot parse: anyOf/oneOf unions, non-string enums, $ref."""
    if not isinstance(schema, dict):
        return schema
    for union_key in ("anyOf", "oneOf", "allOf"):
        if union_key in schema:
            branches = [b for b in schema[union_key] if isinstance(b, dict)]
            non_null = [b for b in branches if b.get("type") != "null"] or branches
            merged = dict(non_null[0]) if non_null else {"type": "string"}
            for key in ("description", "title"):
                if key in schema:
                    merged.setdefault(key, schema[key])
            return sanitize_schema(merged)
    if "$ref" in schema:
        return {"type": "string", "description": schema.get("description", "")}

    out: dict[str, Any] = {}
    for key, value in schema.items():
        if key not in _ALLOWED_KEYS:
            continue
        if key == "properties" and isinstance(value, dict):
            out[key] = {k: sanitize_schema(v) for k, v in value.items()}
        elif key == "items":
            out[key] = sanitize_schema(value)
        elif key == "enum" and isinstance(value, list):
            out[key] = [str(v) for v in value]
        else:
            out[key] = value
    out.setdefault("type", "object" if "properties" in out else "string")
    return out


def _to_contents(messages: list[dict[str, Any]]) -> tuple[str | None, list[dict]]:
    from backend.runtime.history_sanitizer import sanitize_conversation_history

    system_parts = [
        str(m["content"]).strip()
        for m in (messages or [])
        if isinstance(m, dict) and m.get("role") == "system" and m.get("content")
    ]
    system: str | None = "\n\n".join(system_parts) if system_parts else None

    sanitized = sanitize_conversation_history(messages, provider="google")
    contents: list[dict] = []
    for m in sanitized:
        role = m.get("role")
        if role == "system":
            continue
        if role == "tool":
            contents.append(
                {
                    "role": "user",
                    "parts": [
                        {
                            "functionResponse": {
                                "name": m.get("tool_name") or "tool",
                                "response": {"result": m.get("content") or ""},
                            }
                        }
                    ],
                }
            )
            continue
        if role == "assistant" and m.get("tool_calls"):
            parts: list[dict] = []
            if m.get("content"):
                parts.append({"text": m["content"]})
            for tc in m["tool_calls"]:
                fn = tc.get("function", tc)
                raw_args = fn.get("arguments") or {}
                if isinstance(raw_args, str):
                    try:
                        raw_args = json.loads(raw_args)
                    except Exception:
                        raw_args = {"raw": raw_args}
                parts.append(
                    {"functionCall": {"name": fn.get("name"), "args": raw_args}}
                )
            contents.append({"role": "model", "parts": parts})
            continue
        content = m.get("content") or ""
        if isinstance(content, list):
            parts = []
            for b in content:
                if b.get("type") == "text":
                    parts.append({"text": b.get("text", "")})
                elif b.get("type") == "image":
                    mime = b.get("media_type") or b.get("mime_type") or "image/jpeg"
                    if b.get("file_uri"):
                        parts.append({
                            "fileData": {
                                "mimeType": mime,
                                "fileUri": b["file_uri"],
                            }
                        })
                    elif b.get("data"):
                        parts.append({
                            "inlineData": {
                                "mimeType": mime,
                                "data": b.get("data"),
                            }
                        })
                elif b.get("type") in ("audio", "video"):
                    default_mime = "audio/mpeg" if b.get("type") == "audio" else "video/mp4"
                    mime = b.get("mime_type") or b.get("media_type") or default_mime
                    if b.get("file_uri"):
                        parts.append({
                            "fileData": {
                                "mimeType": mime,
                                "fileUri": b["file_uri"],
                            }
                        })
                    elif b.get("data"):
                        parts.append({
                            "inlineData": {
                                "mimeType": mime,
                                "data": b["data"],
                            }
                        })
            contents.append({
                "role": "model" if role == "assistant" else "user",
                "parts": parts
            })
        else:
            contents.append(
                {
                    "role": "model" if role == "assistant" else "user",
                    "parts": [{"text": content}],
                }
            )
    return system, contents


class GeminiClient:
    _to_contents = staticmethod(_to_contents)

    def __init__(
        self,
        *,
        api_key: str | None,
        model: str,
        base_url: str,
        timeout: float = 300.0,
        max_retries: int = MAX_RETRIES,
    ):
        self.api_key = api_key
        self.model = model
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        #: Attempts this client may make, counting the first. The fallback chain
        #: owns one budget for the whole turn and hands each link its share, so
        #: a three-provider chain costs the same order of wall clock as one
        #: provider rather than three times it.
        self.max_retries = max_retries

    def _upload_base_url(self) -> str:
        if "/v1beta" in self.base_url:
            origin, _, _ = self.base_url.partition("/v1beta")
            return f"{origin}/upload/v1beta/files"
        return f"{self.base_url}/upload/files"

    @staticmethod
    def _extract_file_name(file_uri_or_name: str) -> str:
        raw = (file_uri_or_name or "").strip()
        if "/files/" in raw:
            tail = raw.split("/files/", 1)[1].split("?", 1)[0].strip("/")
            return f"files/{tail}"
        if raw.startswith("files/"):
            return raw.split("?", 1)[0].strip("/")
        return f"files/{raw.strip('/')}"

    async def upload_file(
        self,
        path: Path,
        mime_type: str,
        *,
        display_name: str | None = None,
        poll_timeout: float = 120.0,
        poll_interval: float = 1.5,
    ) -> dict[str, Any]:
        """Upload a local media file via Gemini resumable Files API and wait until ACTIVE."""
        file_path = Path(path)
        data = await asyncio.to_thread(file_path.read_bytes)
        num_bytes = len(data)
        client = _client(self.timeout)
        headers = auth_headers(self.api_key or "")

        start_url = self._upload_base_url()
        start_headers = {
            **headers,
            "X-Goog-Upload-Protocol": "resumable",
            "X-Goog-Upload-Command": "start",
            "X-Goog-Upload-Header-Content-Length": str(num_bytes),
            "X-Goog-Upload-Header-Content-Type": mime_type,
            "Content-Type": "application/json",
        }
        start_resp = await client.post(
            start_url,
            headers=start_headers,
            json={"file": {"display_name": display_name or file_path.name}},
            timeout=self.timeout,
        )
        if start_resp.status_code >= 400:
            raise ProviderHTTPError(
                f"Gemini upload start failed ({start_resp.status_code}): {start_resp.text[:300]}",
                kind=FailureKind.UPSTREAM_UNHEALTHY,
                status=start_resp.status_code,
                body=start_resp.text[:300],
            )
        session_url = (
            start_resp.headers.get("x-goog-upload-url")
            or start_resp.headers.get("X-Goog-Upload-URL")
        )
        if not session_url:
            raise ProviderHTTPError(
                "Gemini upload start response missing x-goog-upload-url header",
                kind=FailureKind.UPSTREAM_UNHEALTHY,
            )

        fin_headers = {
            "Content-Length": str(num_bytes),
            "X-Goog-Upload-Offset": "0",
            "X-Goog-Upload-Command": "upload, finalize",
        }
        fin_resp = await client.post(
            session_url,
            headers=fin_headers,
            content=data,
            timeout=self.timeout,
        )
        if fin_resp.status_code >= 400:
            raise ProviderHTTPError(
                f"Gemini file upload failed ({fin_resp.status_code}): {fin_resp.text[:300]}",
                kind=FailureKind.UPSTREAM_UNHEALTHY,
                status=fin_resp.status_code,
                body=fin_resp.text[:300],
            )
        raw = fin_resp.json()
        info = raw.get("file") if isinstance(raw, dict) and isinstance(raw.get("file"), dict) else raw
        name = str(info.get("name") or "")
        uri = str(info.get("uri") or "")
        state = str(info.get("state") or "ACTIVE").upper()

        deadline = time.monotonic() + poll_timeout
        try:
            while state == "PROCESSING":
                if time.monotonic() >= deadline:
                    raise ProviderHTTPError(
                        f"Gemini file {name} stayed PROCESSING past {poll_timeout:.0f}s",
                        kind=FailureKind.UPSTREAM_UNHEALTHY,
                    )
                if poll_interval > 0:
                    await asyncio.sleep(poll_interval)
                poll_resp = await client.get(
                    f"{self.base_url}/{name}",
                    headers=headers,
                    timeout=self.timeout,
                )
                if poll_resp.status_code >= 400:
                    raise ProviderHTTPError(
                        f"Gemini file status check failed ({poll_resp.status_code}): {poll_resp.text[:300]}",
                        kind=FailureKind.UPSTREAM_UNHEALTHY,
                        status=poll_resp.status_code,
                        body=poll_resp.text[:300],
                    )
                poll_raw = poll_resp.json()
                info = (
                    poll_raw.get("file")
                    if isinstance(poll_raw, dict) and isinstance(poll_raw.get("file"), dict)
                    else poll_raw
                )
                uri = str(info.get("uri") or uri)
                state = str(info.get("state") or "ACTIVE").upper()

            if state != "ACTIVE":
                raise ProviderHTTPError(
                    f"Gemini file {name} failed processing with state={state}",
                    kind=FailureKind.UPSTREAM_UNHEALTHY,
                )
        except Exception:
            if name:
                with contextlib.suppress(Exception):
                    await self.delete_file(name)
            raise
        return {
            "name": name,
            "uri": uri,
            "mime_type": str(info.get("mimeType") or mime_type),
            "state": state,
        }

    async def delete_file(self, file_uri_or_name: str) -> bool:
        """Delete an uploaded Gemini Files API object; returns True if deleted or absent."""
        if not file_uri_or_name:
            return False
        file_name = self._extract_file_name(file_uri_or_name)
        resp = await _client(self.timeout).delete(
            f"{self.base_url}/{file_name}",
            headers=auth_headers(self.api_key or ""),
            timeout=self.timeout,
        )
        return resp.status_code < 400 or resp.status_code == 404

    async def complete(
        self,
        messages: list[dict[str, Any]],
        tools: list[ToolSchema] | None = None,
        params: ModelParameters | None = None,
    ) -> ModelResponse:
        p = params or ModelParameters()
        system, contents = _to_contents(messages)
        payload: dict[str, Any] = {"contents": contents}
        if system:
            payload["systemInstruction"] = {"parts": [{"text": system}]}
        if tools:
            payload["tools"] = [
                {
                    "functionDeclarations": [
                        {
                            "name": t.name,
                            "description": t.description,
                            "parameters": sanitize_schema(t.parameters),
                        }
                        for t in tools
                    ]
                }
            ]
        gen: dict[str, Any] = {}
        if p.temperature is not None:
            gen["temperature"] = p.temperature
        if p.max_tokens is not None:
            gen["maxOutputTokens"] = p.max_tokens
        if p.stop:
            gen["stopSequences"] = p.stop
        if gen:
            payload["generationConfig"] = gen

        _t0 = time.perf_counter()
        data = await post_json(
            f"{self.base_url}/models/{self.model}:generateContent",
            headers={"Content-Type": "application/json"},
            payload=payload,
            timeout=self.timeout,
            params={"key": self.api_key},
            max_retries=self.max_retries,
            provider="google",
            client_instance=self,
        )
        _total_ms = (time.perf_counter() - _t0) * 1000.0

        candidate = (data.get("candidates") or [{}])[0]
        text_parts: list[str] = []
        calls: list[ToolCall] = []
        for part in (candidate.get("content") or {}).get("parts") or []:
            if "text" in part:
                text_parts.append(part["text"])
            elif "functionCall" in part:
                fc = part["functionCall"]
                calls.append(
                    ToolCall(
                        id=str(uuid.uuid4()),
                        name=fc.get("name", ""),
                        arguments=fc.get("args") or {},
                    )
                )
        combined_text = "\n".join(t for t in text_parts if t) or None
        if not calls and combined_text:
            from backend.runtime.providers.openai_compat import extract_text_tool_calls

            cleaned_text, extracted = extract_text_tool_calls(combined_text)
            if extracted:
                combined_text = cleaned_text or None
                calls = extracted

        usage = data.get("usageMetadata") or {}
        resp = ModelResponse(
            text=combined_text,
            tool_calls=calls,
            stop_reason=candidate.get("finishReason"),
            input_tokens=usage.get("promptTokenCount"),
            output_tokens=usage.get("candidatesTokenCount"),
            raw=data,
        )
        record_llm_call(
            provider="google",
            model=self.model,
            ttft_ms=_total_ms,
            total_ms=_total_ms,
            input_tokens=resp.input_tokens,
            output_tokens=resp.output_tokens,
        )
        return resp


def initialize(
    config: ProviderConfig, model: str | None = None, *, max_retries: int = MAX_RETRIES
) -> ResolvedModel:
    resolved_model = model or config.default_model
    if not resolved_model:
        raise ValueError(f"no model specified for provider '{config.name}'")
    api_key = resolve_api_key(ref=config.api_key_ref, env=config.api_key_env or "GEMINI_API_KEY")
    if not api_key and (config.api_key_ref or config.api_key_env):
        from backend.runtime.registry import ProviderNotConfigured
        raise ProviderNotConfigured(f"No API key configured for provider '{config.name}'. Set {config.api_key_env or 'GEMINI_API_KEY'} or add a key in Settings.")
    client = GeminiClient(
        api_key=api_key,
        model=resolved_model,
        base_url=config.base_url or BASE,
        timeout=config.timeout or 300.0,
        max_retries=max_retries,
    )
    return ResolvedModel(
        provider=config.name,
        model=resolved_model,
        client=client,
        capabilities=Capabilities(
            # No stream() implementation yet, so the capability says so rather
            # than claiming something the adapter cannot do.
            tools=True,
            streaming=False,
            vision=True,
            reasoning=False,
            context_window=config.context_window or 1_000_000,
            max_tools=config.max_tools,
            tokens_per_minute=config.tokens_per_minute,
        ),
    )
