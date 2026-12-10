"""Visual extraction through a Vision-capable chat provider."""

from __future__ import annotations

import asyncio
import base64
import logging
from typing import Any

from backend.config import configured_providers
from backend.runtime.providers.openai_compat import is_vision_model
from backend.runtime.registry import default_chain, resolve

log = logging.getLogger(__name__)

KNOWN_VISION_MODELS: dict[str, list[str]] = {
    "nvidia": [
        "meta/llama-3.2-11b-vision-instruct",
        "meta/llama-3.2-90b-vision-instruct",
        "microsoft/phi-3-vision-128k-instruct",
    ],
    "google": [
        "gemini-3.5-flash",
        "gemini-3-flash-preview",
        "gemini-3.8-flash",
        "gemini-3.5-flash-lite",
        "gemini-flash-latest",
    ],
    "mistral": [
        "mistral-ocr-latest",
        "pixtral-12b-2409",
        "pixtral-large-latest",
    ],
    "opencode-zen": [
        "gemini-3.5-flash",
        "gemini-3.8-flash",
        "gemini-3.5-flash-lite",
        "gpt-5.4-mini",
    ],
    "groq": [
        "llama-3.2-11b-vision-preview",
        "llama-3.2-90b-vision-preview",
    ],
}


def get_vision_candidates() -> list[tuple[str, str | None]]:
    """Build candidate list of (provider, model) pairs that support vision."""
    candidates: list[tuple[str, str | None]] = []
    seen: set[tuple[str, str | None]] = set()

    def add(p: str, m: str | None):
        pair = (p, m)
        if pair not in seen:
            candidates.append(pair)
            seen.add(pair)

    # 1. Default chain links if vision-capable
    try:
        for link in default_chain():
            if is_vision_model(link.model or ""):
                add(link.provider, link.model)
    except Exception:
        pass

    # 2. Configured providers
    cfg_providers = configured_providers()

    # Prioritize providers known to be fast and verified for vision
    priority_order = ["nvidia", "google", "mistral", "opencode-zen", "groq", "kilocode"]
    ordered_names = [p for p in priority_order if p in cfg_providers] + [
        p for p in cfg_providers if p not in priority_order
    ]

    for name in ordered_names:
        p_cfg = cfg_providers[name]
        # Known vision models for this provider
        for km in KNOWN_VISION_MODELS.get(name, []):
            add(name, km)

        # Default model if vision capable
        if p_cfg.default_model and is_vision_model(p_cfg.default_model):
            add(name, p_cfg.default_model)

        # Other models in provider's configured model list
        for m in getattr(p_cfg, "models", []) or []:
            if isinstance(m, str) and is_vision_model(m):
                add(name, m)

    return candidates


def _detect_media_type(img_bytes: bytes) -> str:
    if img_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(img_bytes) >= 12 and img_bytes[:4] == b"RIFF" and img_bytes[8:12] == b"WEBP":
        return "image/webp"
    if img_bytes.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    return "image/jpeg"


async def _extract_single_image(resolved: Any, img_bytes: bytes, prompt: str) -> str | None:
    content = [
        {"type": "text", "text": prompt},
        {
            "type": "image",
            "media_type": _detect_media_type(img_bytes),
            "data": base64.b64encode(img_bytes).decode("utf-8"),
        },
    ]
    messages = [{"role": "user", "content": content}]
    res = await resolved.client.complete(messages)
    return res.text.strip() if res.text and res.text.strip() else None


async def _extract_batch(resolved: Any, indexed_images: list[tuple[int, bytes]], prompt: str) -> str | None:
    content: list[dict[str, Any]] = [
        {
            "type": "text",
            "text": (
                f"{prompt}\n\n"
                "Below are multiple slides/frames in order. Output a clearly labeled section "
                "for EACH slide/frame (`Slide/Frame N:`) preserving every readable title, item name, author, and detail."
            ),
        }
    ]
    for idx, img_bytes in indexed_images:
        content.append({"type": "text", "text": f"Slide/Frame {idx + 1}:"})
        content.append(
            {
                "type": "image",
                "media_type": _detect_media_type(img_bytes),
                "data": base64.b64encode(img_bytes).decode("utf-8"),
            }
        )
    res = await resolved.client.complete([{"role": "user", "content": content}])
    return res.text.strip() if res.text and res.text.strip() else None


async def extract_visual_text(
    images: list[bytes],
    prompt: str = (
        "Extract all readable text, titles, headings, tool/product names, component libraries, "
        "UI kits, website names, URLs/domains, taglines, and visual scene details shown on this slide or frame. "
        "ALWAYS respond in English unless the visible on-screen text is clearly written in another language. "
        "Be concise, factual, and include all named tools and links."
    ),
) -> str | None:
    """Pass image bytes (video frames or carousel slides) to a Vision-capable LLM."""
    if not images:
        return None

    candidates = get_vision_candidates()
    if not candidates:
        log.warning("no vision-capable models configured")
        return None

    # Cap to max 20 images to preserve full Instagram carousels while bounding size
    sampled_images = (
        images[:20]
        if len(images) <= 20
        else [images[int(i * (len(images) - 1) / 19)] for i in range(20)]
    )

    from backend.library.enrichment.quota import (
        is_model_quota_exhausted,
        is_quota_error,
        pause_sweep,
        record_quota_exhausted,
    )

    saw_quota_error = False
    last_quota_exc: Exception | None = None
    last_quota_model: str | None = None

    for provider, model in candidates:
        if is_model_quota_exhausted(model):
            saw_quota_error = True
            last_quota_model = model
            continue
        try:
            resolved = resolve(provider, model)
        except Exception:
            continue

        if not resolved.capabilities.vision:
            continue

        # If only 1 image:
        if len(sampled_images) == 1:
            try:
                text = await _extract_single_image(resolved, sampled_images[0], prompt)
                if text:
                    return text
            except Exception as exc:
                if is_quota_error(exc):
                    saw_quota_error = True
                    last_quota_exc = exc
                    last_quota_model = model
                    record_quota_exhausted(model=model, message=exc, provider=provider)
                    log.warning("vision quota exhausted for %s/%s; skipping model", provider, model)
                else:
                    log.debug("single image vision failed for %s/%s: %s", provider, model, exc)
                continue

        # If multiple images: send in small multi-image batches first to conserve RPM,
        # falling back to paced per-image extraction only if needed (NEVER on 429 quota error).
        batch_hit_quota = False
        try:
            batch_chunks: list[str] = []
            batch_size = 6
            for start in range(0, len(sampled_images), batch_size):
                chunk = [(i, sampled_images[i]) for i in range(start, min(start + batch_size, len(sampled_images)))]
                if start > 0:
                    await asyncio.sleep(1.5)
                out = await _extract_batch(resolved, chunk, prompt)
                if out:
                    batch_chunks.append(out)
            if batch_chunks:
                return "\n\n".join(batch_chunks)
        except Exception as exc:
            if is_quota_error(exc):
                batch_hit_quota = True
                saw_quota_error = True
                last_quota_exc = exc
                last_quota_model = model
                record_quota_exhausted(model=model, message=exc, provider=provider)
                log.warning("batched multi-image vision quota exhausted for %s/%s; skipping per-slide fallback", provider, model)
            else:
                log.debug("batched multi-image vision failed for %s/%s: %s", provider, model, exc)

        if batch_hit_quota:
            continue

        try:
            sem = asyncio.Semaphore(2)
            slide_quota_flag = False

            async def sem_extract(img, idx):
                nonlocal slide_quota_flag, last_quota_exc, last_quota_model, saw_quota_error
                if slide_quota_flag:
                    return None
                async with sem:
                    if slide_quota_flag:
                        return None
                    try:
                        return await _extract_single_image(
                            resolved,
                            img,
                            f"Slide/Frame {idx + 1}:\n{prompt}",
                        )
                    except Exception as exc:
                        if is_quota_error(exc):
                            slide_quota_flag = True
                            saw_quota_error = True
                            last_quota_exc = exc
                            last_quota_model = model
                            record_quota_exhausted(model=model, message=exc, provider=provider)
                            return None
                        await asyncio.sleep(2.5)
                        return await _extract_single_image(
                            resolved,
                            img,
                            f"Slide/Frame {idx + 1}:\n{prompt}",
                        )

            tasks = [sem_extract(img, i) for i, img in enumerate(sampled_images)]
            results = await asyncio.gather(*tasks, return_exceptions=True)
            valid_results = [
                f"Slide/Frame {i + 1}:\n{r}"
                for i, r in enumerate(results)
                if isinstance(r, str) and r.strip()
            ]
            if valid_results:
                return "\n\n".join(valid_results)
        except Exception as exc:
            if is_quota_error(exc):
                saw_quota_error = True
                last_quota_exc = exc
                last_quota_model = model
                record_quota_exhausted(model=model, message=exc, provider=provider)
            else:
                log.debug("multi-image vision failed for %s/%s: %s", provider, model, exc)
            continue

    if saw_quota_error:
        pause_sweep(
            last_quota_exc or "Gemini vision quota exhausted",
            model=last_quota_model,
            provider="google",
        )
    return None
