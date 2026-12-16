"""A permalink to a library item: fetch, transcribe, enrich.

The same shape as `backend/instagram/service.py`, and deliberately so -- the
order in `capture` is the order that file defends. **The item is created as
early as it can be**, from whatever is already known, and everything slow is
added to it afterwards. Each slow step is wrapped so a failure writes a sentence
into `capture_note` and carries on, because a capture that goes wrong still logs
the fact that you saved something.

What is different is where the content comes from: `backend/media/reel.py`
rather than Meta's API, for the reasons written at the top of that file. What is
the same is everything after: `_store_text` still owns the "the text is a real
file" invariant, a reel with no words still says so rather than being given
prose nobody wrote, and enrichment is still the last thing and never the item.

This is reached from `LibraryService.capture_url`, which means every door into
the library gets it at once -- the paste box, the bookmarklet,
`POST /api/share/capture`, and the relay's `/share`. One hook, every entry point.
"""

from __future__ import annotations

import contextlib
import logging
import shutil
import tempfile
from pathlib import Path

from backend.config import InstagramSettings, load_instagram
from backend.library.store import media_path, opt_thumbnail_path, slide_path, thumbnail_path
from backend.media.audio import extract_audio, ffmpeg_missing, probe_duration
from backend.media.download import DownloadError, fetch_to
from backend.media.reel import Reel, ReelError, fetch_reel, is_reel_url, yt_dlp_missing
from backend.runtime.transcribe import (
    resolve_transcriber,
    transcribe,
)

log = logging.getLogger(__name__)

MAX_THUMBNAIL_BYTES = 5 * 1024 * 1024

NO_CAPTION_NOTE = "this reel has no caption, so there was nothing to read but its audio"


def available() -> str | None:
    """Why a permalink cannot be opened, or None. Asked by the status endpoint."""
    return yt_dlp_missing()


class ReelCapture:
    """One permalink, start to finish."""

    def __init__(
        self,
        library,
        *,
        settings: InstagramSettings | None = None,
        fetcher=None,
        downloader=None,
        extractor=None,
        prober=None,
        transcriber=None,
    ):
        # Everything injected, so a test never reaches Instagram, ffmpeg or a
        # transcription API.
        self.library = library
        self._settings = settings
        self._fetch = fetcher or fetch_reel
        self._download = downloader or fetch_to
        self._extract_audio = extractor or extract_audio
        self._probe = prober or probe_duration
        self._transcribe = transcriber or transcribe
        self._can_transcribe = (
            (lambda: True) if transcriber else (lambda: resolve_transcriber() is not None)
        )

    @property
    def settings(self) -> InstagramSettings:
        return self._settings if self._settings is not None else load_instagram()

    async def capture(
        self,
        url: str,
        *,
        notes: str | None = None,
        requested_kind: str | None = None,
        existing_id: int | None = None,
        caption: str | None = None,
    ):
        """Log the reel. Raises ReelError only when there is no item to make."""
        settings = self.settings
        scratch = Path(tempfile.mkdtemp(prefix="amethyst-reel-"))
        try:
            reel = await self._open(url, scratch, settings)
            return await self._store(
                reel,
                notes=notes,
                requested_kind=requested_kind,
                settings=settings,
                scratch=scratch,
                existing_id=existing_id,
                caption=caption,
            )
        except Exception:
            shutil.rmtree(scratch, ignore_errors=True)
            raise

    async def _open(self, url: str, scratch: Path, settings: InstagramSettings) -> Reel:
        """Metadata fast (dest=None) so the item row and card appear immediately.

        Video download and speech transcription are handled in the background task.
        """
        return await self._fetch(
            url,
            None,
            cookies_from_browser=settings.cookies_from_browser or None,
        )

    async def _store(
        self,
        reel: Reel,
        *,
        notes: str | None,
        requested_kind: str | None = None,
        settings: InstagramSettings,
        scratch: Path | None = None,
        existing_id: int | None = None,
        caption: str | None = None,
    ):
        clean_caption = caption.strip() if isinstance(caption, str) and caption.strip() else ""
        text = reel.caption
        source = "caption" if reel.has_text else "none"
        note = "" if reel.has_text else NO_CAPTION_NOTE
        if not reel.has_text and clean_caption:
            text = clean_caption
            source = "caption"
            note = ""

        is_music_intent = requested_kind == "music" or (
            bool(notes and notes.strip().lower() in ("music", "song", "#music", "audio"))
        )
        is_reel_or_video = (
            bool(reel.video_path or reel.direct_video_url)
            or bool(reel.duration and reel.duration > 0)
            or ("/reel/" in (reel.url or "") or "/reels/" in (reel.url or ""))
        )
        has_slides = bool(reel.slide_urls and len(reel.slide_urls) > 1)
        kind = "music" if is_music_intent else ("post" if (has_slides and not is_reel_or_video) else "video")

        captured = await self.library.capture_media(
            title=reel.title,
            kind=kind,
            url=reel.url,
            author=reel.author or None,
            site="instagram.com",
            notes=notes,
            category="music" if is_music_intent else None,
            # The permalink is the identity. Sending the same reel twice, by any
            # door, is one item.
            source_ref=reel.url,
            text=text,
            text_source=source,
            capture_note=note,
            duration_seconds=int(reel.duration) if reel.duration else None,
            existing_id=existing_id,
        )
        if captured.already_logged:
            if scratch:
                shutil.rmtree(scratch, ignore_errors=True)
            return captured

        item_id = captured.item["id"]

        extra_reel: dict[str, Any] = {}
        if getattr(reel, "hashtags", None):
            extra_reel["hashtags"] = reel.hashtags
            t_list = [h.lower() for h in reel.hashtags[:5]]
            import json as _json
            self.library.store.update(item_id, tags=_json.dumps(t_list))
        if getattr(reel, "tagged_location", None):
            extra_reel["tagged_location"] = reel.tagged_location
        if getattr(reel, "pinned_comment", None):
            extra_reel["pinned_comment"] = reel.pinned_comment
        if extra_reel:
            import json as _json
            self.library.store.update(item_id, extra_data=_json.dumps(extra_reel))

        # 1. Download thumbnail immediately so the card has an image on first paint
        thumb_url = reel.thumbnail_url or (reel.slide_urls[0] if reel.slide_urls else None)
        thumb_note = await self._add_thumbnail(
            item_id, thumb_url, reel.video_path, fallback_urls=reel.slide_urls
        )

        # 2. Populate initial resources including video streaming / direct fallback and slides
        initial_res = []
        if kind == "video" or reel.direct_video_url:
            shortcode = ""
            if "/reel/" in (reel.url or ""):
                parts = reel.url.split("/reel/")[1].split("/")
                shortcode = parts[0].split("?")[0]
            elif "/p/" in (reel.url or ""):
                parts = reel.url.split("/p/")[1].split("/")
                shortcode = parts[0].split("?")[0]
            embed_url = f"https://www.instagram.com/reel/{shortcode}/embed/" if shortcode else ""
            initial_res.append({
                "type": "video",
                "name": "Video",
                "url": reel.direct_video_url or reel.url,
                "remote_url": reel.direct_video_url,
                "embed_url": embed_url,
                "platform": "instagram",
            })
        if reel.slide_urls:
            initial_res.extend([
                {
                    "type": "slide",
                    "name": f"Slide {i + 1}",
                    "url": f"/api/library/{item_id}/slides/{i}",
                    "remote_url": reel.slide_urls[i],
                    "index": i,
                }
                for i in range(len(reel.slide_urls))
            ])
        if initial_res:
            import json as _json
            self.library.store.update(item_id, resources=_json.dumps(initial_res))

        initial_status = "enriching" if settings.enrich else "ready"
        self.library.store.update(item_id, status=initial_status)

        async def process_models():
            try:
                notes_out = [captured.item.get("capture_note") or "", thumb_note]

                notes_out.append(
                    await self._process_content(
                        item_id,
                        reel,
                        settings,
                        is_music_intent=is_music_intent,
                        scratch=scratch,
                        fallback_caption=clean_caption,
                    )
                )

                if settings.enrich:
                    try:
                        await self.library.enrich(item_id)
                    except Exception as exc:  # enrichment is the last thing, never the item
                        log.warning("enrichment failed for library item %s: %s", item_id, exc)

                combined = " · ".join(n for n in notes_out if n) or None
                self.library.store.update(item_id, capture_note=combined, status="ready")
            finally:
                if scratch:
                    shutil.rmtree(scratch, ignore_errors=True)

        import asyncio
        from backend.library.service import _BACKGROUND_TASKS
        try:
            task = asyncio.get_running_loop().create_task(process_models())
            _BACKGROUND_TASKS.add(task)
            task.add_done_callback(_BACKGROUND_TASKS.discard)
        except RuntimeError:
            if scratch:
                shutil.rmtree(scratch, ignore_errors=True)

        from backend.library.service import as_dict
        return type(captured)(as_dict(self.library.store.get(item_id)))

    async def _add_thumbnail(
        self,
        item_id: int,
        url: str | None,
        video_path: Path | None = None,
        fallback_urls: list[str] | None = None,
    ) -> str:
        target = thumbnail_path(item_id)
        candidate_urls = [u for u in [url, *(fallback_urls or [])] if u]
        for candidate in candidate_urls:
            try:
                await self._download(candidate, target, max_bytes=MAX_THUMBNAIL_BYTES)
                if target.is_file() and target.stat().st_size > 500:
                    with contextlib.suppress(Exception):
                        opt_thumbnail_path(item_id).unlink(missing_ok=True)
                    self.library.store.update(item_id, thumbnail_path=str(target))
                    return ""
            except Exception as exc:
                log.debug("thumbnail download failed for %s: %s", item_id, exc)

        # Fallback: extract frame from downloaded video with ffmpeg
        vp = video_path or media_path(item_id, ".mp4")
        if vp and Path(vp).is_file():
            from backend.media.audio import _run, ffmpeg_missing
            if not ffmpeg_missing():
                try:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    code, _ = await _run(
                        ["ffmpeg", "-y", "-ss", "00:00:01", "-i", str(vp), "-vframes", "1", "-q:v", "3", str(target)],
                        timeout=30.0,
                        workspace=str(target.parent),
                    )
                    if code == 0 and target.is_file() and target.stat().st_size > 500:
                        with contextlib.suppress(Exception):
                            opt_thumbnail_path(item_id).unlink(missing_ok=True)
                        self.library.store.update(item_id, thumbnail_path=str(target))
                        return ""
                except Exception as exc:
                    log.debug("video frame thumbnail extraction failed for %s: %s", item_id, exc)

        return "the thumbnail could not be fetched"

    async def _process_content(
        self,
        item_id: int,
        reel: Reel,
        settings: InstagramSettings,
        *,
        is_music_intent: bool = False,
        scratch: Path | None = None,
        fallback_caption: str = "",
    ) -> str:
        if reel.video_path is not None or ("/reel/" in (reel.url or "") or "/reels/" in (reel.url or "")):
            return await self._process_video(
                item_id,
                reel,
                settings,
                is_music_intent=is_music_intent,
                scratch=scratch,
                fallback_caption=fallback_caption,
            )
        if reel.slide_urls:
            return await self._process_slides(item_id, reel, fallback_caption=fallback_caption)
        return ""

    async def _process_video(
        self,
        item_id: int,
        reel: Reel,
        settings: InstagramSettings,
        *,
        is_music_intent: bool = False,
        scratch: Path | None = None,
        fallback_caption: str = "",
    ) -> str:
        """The spoken words from ephemeral audio transcription without saving video."""
        audio: Path | None = None
        duration: float | None = float(reel.duration) if reel.duration else None
        speech_text: str | None = None
        detected_music: dict | None = None
        visual_text: str | None = None

        scratch_audio = (scratch or Path(tempfile.mkdtemp(prefix="amethyst-audio-"))) / "audio.opus"

        try:
            if self._can_transcribe() or is_music_intent:
                source = reel.video_path or reel.direct_video_url or reel.url
                if source:
                    try:
                        audio = await self._extract_audio(source, scratch_audio)
                    except Exception as exc:
                        log.debug("audio extraction failed for item %s: %s", item_id, exc)

            if audio and Path(audio).is_file():
                if duration is None:
                    with contextlib.suppress(Exception):
                        duration = await self._probe(audio)

                if duration and duration > settings.max_duration_seconds:
                    return (
                        f"this is {int(duration // 60)} minutes long, past the"
                        f" {settings.max_duration_seconds // 60}-minute limit for transcription"
                    )

                if self._can_transcribe():
                    try:
                        result = await self._transcribe(audio)
                        if result and result.text and result.text.strip():
                            speech_text = result.text.strip()
                    except Exception as exc:
                        log.info(
                            "audio transcription not possible for item %s (silent video?): %s",
                            item_id,
                            exc,
                        )

                try:
                    from backend.media.music import detect_music
                    detected_music = await detect_music(audio, text=(reel.caption or fallback_caption))
                except Exception as exc:
                    log.debug("music detection failed for item %s: %s", item_id, exc)

        except Exception as exc:
            log.warning("video audio processing failed for library item %s: %s", item_id, exc)
            return f"the video processing did not finish: {exc}"
        finally:
            if audio is not None and Path(audio).is_file():
                audio.unlink(missing_ok=True)
            if scratch_audio.is_file():
                scratch_audio.unlink(missing_ok=True)
            if duration is not None:
                self.library.store.update(item_id, duration_seconds=int(duration))

        video_source: Path | None = (
            Path(reel.video_path) if reel.video_path and Path(reel.video_path).is_file() else None
        )
        ephemeral_video: Path | None = None
        ephemeral_dir: Path | None = None
        if video_source is None and reel.direct_video_url and self._download is not None:
            try:
                base_dir = scratch or Path(tempfile.mkdtemp(prefix="amethyst-vprobe-"))
                if scratch is None:
                    ephemeral_dir = base_dir
                ephemeral_video = base_dir / "probe_video.mp4"
                await self._download(
                    reel.direct_video_url,
                    ephemeral_video,
                    max_bytes=35 * 1024 * 1024,
                    timeout=45.0,
                )
                if ephemeral_video.is_file() and ephemeral_video.stat().st_size > 1024:
                    video_source = ephemeral_video
            except Exception as exc:
                log.debug("ephemeral video frame download skipped for item %s: %s", item_id, exc)

        if video_source is not None and video_source.is_file():
            frames_dir = (scratch or Path(tempfile.mkdtemp(prefix="amethyst-frames-"))) / "frames"
            try:
                from backend.media.vision import extract_frames
                from backend.runtime.vision import extract_visual_text

                frame_count = 8 if (duration and duration < 15) else 12
                frames = await extract_frames(video_source, frames_dir, count=frame_count)
                if frames:
                    frame_prompt = (
                        "Read EVERY frame carefully in order. Extract ALL visible on-screen text, titles, headings, "
                        "numbered items (e.g. 1 through 20), laws, tips, UI/animation libraries, tools, websites, "
                        "and URLs/domains shown across EVERY frame (never summarize only a subset). "
                        "ALWAYS respond in English unless the on-screen text is clearly in another language."
                    )
                    visual_text = await extract_visual_text(
                        [f.read_bytes() for f in frames],
                        prompt=frame_prompt,
                    )
            except Exception as exc:
                log.debug("video frame visual extraction failed for item %s: %s", item_id, exc)
            finally:
                shutil.rmtree(frames_dir, ignore_errors=True)
                if ephemeral_video is not None:
                    ephemeral_video.unlink(missing_ok=True)
                if ephemeral_dir is not None:
                    shutil.rmtree(ephemeral_dir, ignore_errors=True)
        elif ephemeral_video is not None or ephemeral_dir is not None:
            if ephemeral_video is not None:
                ephemeral_video.unlink(missing_ok=True)
            if ephemeral_dir is not None:
                shutil.rmtree(ephemeral_dir, ignore_errors=True)

        music_note = ""
        if detected_music:
            try:
                import json as _json
                row = self.library.store.get(item_id)
                r_list = []
                if row and row["resources"]:
                    try:
                        r_list = _json.loads(row["resources"])
                    except Exception:
                        r_list = []
                r_item = {
                    "type": "music",
                    "name": detected_music["name"],
                    "detail": detected_music.get("detail", ""),
                    "url": detected_music.get("url", ""),
                }
                if not any(r.get("name") == r_item["name"] for r in r_list):
                    r_list.append(r_item)

                update_fields = {"resources": _json.dumps(r_list)}

                # ONLY tag as music and promote to music item if the user sent this with music intent!
                if is_music_intent:
                    t_list = []
                    if row and row["tags"]:
                        try:
                            t_list = _json.loads(row["tags"])
                        except Exception:
                            t_list = []
                    if "music" not in t_list:
                        t_list.append("music")
                    update_fields["tags"] = _json.dumps(t_list)
                    update_fields["category"] = "music"
                    update_fields["title"] = detected_music["name"]
                    if detected_music.get("detail"):
                        update_fields["author"] = detected_music["detail"]

                music_note = f"🎵 Music: \"{detected_music['name']}\""
                if detected_music.get("detail"):
                    music_note += f" by {detected_music['detail']}"

                self.library.store.update(item_id, **update_fields)
            except Exception as exc:
                log.warning("failed saving music metadata for item %s: %s", item_id, exc)

        music_line = ""
        if detected_music and is_music_intent:
            music_line = f"Music: {detected_music['name']}"
            if detected_music.get("detail"):
                music_line += f" by {detected_music['detail']}"

        effective_caption = reel.caption if reel.has_text else (fallback_caption or "").strip()
        has_caption = bool(effective_caption)
        pinned = getattr(reel, "pinned_comment", None)
        if speech_text or visual_text or music_line or pinned:
            source_parts = []
            if has_caption:
                source_parts.append("caption")
            if speech_text:
                source_parts.append("transcript")
            if visual_text:
                source_parts.append("visual content")
            if music_line:
                source_parts.append("detected music")
            if pinned:
                source_parts.append("pinned comment")
            source = " and ".join(source_parts)

            text_pieces = []
            if has_caption:
                has_extra = bool(speech_text or visual_text or music_line or pinned)
                text_pieces.append(f"## Caption\n\n{effective_caption}" if has_extra else effective_caption)
            if speech_text:
                text_pieces.append(f"## Transcript\n\n{speech_text}")
            if visual_text:
                text_pieces.append(f"## Visual Content\n\n{visual_text}")
            if pinned:
                text_pieces.append(f"## Pinned Comment\n\n{pinned}")
            if music_line:
                text_pieces.append(music_line)

            new_text = "\n\n".join(text_pieces)
            await self.library.replace_text(item_id, new_text, text_source=source)
            return music_note if (not speech_text and not visual_text and not has_caption and detected_music and is_music_intent and not pinned) else ""

        if not has_caption:
            return (
                "the audio carried no speech and visual extraction found no"
                " text, so there is no content"
            )
        return ""

    async def _process_slides(self, item_id: int, reel: Reel, *, fallback_caption: str = "") -> str:
        """Download slides to disk, extract readable text, and summarize carousel slide images."""
        if not reel.slide_urls:
            return ""

        import httpx

        from backend.runtime.vision import extract_visual_text

        slide_images: list[bytes] = []
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            for i, s_url in enumerate(reel.slide_urls[:20]):
                try:
                    resp = await client.get(
                        s_url,
                        headers={
                            "User-Agent": (
                                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
                            )
                        },
                    )
                    if resp.status_code == 200 and resp.content:
                        slide_images.append(resp.content)
                        target = slide_path(item_id, i)
                        target.parent.mkdir(parents=True, exist_ok=True)
                        target.write_bytes(resp.content)
                        if i == 0:
                            t_target = thumbnail_path(item_id)
                            if (
                                not t_target.is_file()
                                or t_target.stat().st_size < 500
                                or len(resp.content) > t_target.stat().st_size
                            ):
                                t_target.parent.mkdir(parents=True, exist_ok=True)
                                t_target.write_bytes(resp.content)
                                opt_thumbnail_path(item_id).unlink(missing_ok=True)
                                self.library.store.update(item_id, thumbnail_path=str(t_target))
                except Exception as exc:
                    log.debug("could not download slide %s: %s", s_url[:60], exc)

        if slide_images:
            import json as _json
            row = self.library.store.get(item_id)
            existing_res = []
            if row and row["resources"]:
                try:
                    existing_res = _json.loads(row["resources"])
                except Exception:
                    existing_res = []
            non_slides = [r for r in existing_res if isinstance(r, dict) and r.get("type") not in ("slide", "image")]
            slide_items = [
                {"type": "slide", "name": f"Slide {idx + 1}", "url": f"/api/library/{item_id}/slides/{idx}", "index": idx}
                for idx in range(len(slide_images))
            ]
            self.library.store.update(item_id, resources=_json.dumps(non_slides + slide_items))

        if not slide_images:
            return ""

        try:
            slide_prompt = (
                f"You are analyzing a {len(slide_images)}-slide carousel post. "
                "Go through EVERY slide from Slide 1 to Slide "
                f"{len(slide_images)} in order. For each slide, transcribe all readable text, headings, "
                "list items, creator handles, named mods/tools/products/movies/games/books/recipes, URLs, "
                "and briefly describe what is shown visually. Format clearly as `Slide 1: ...`, `Slide 2: ...`, etc. "
                "Do not skip slides or collapse them into one sentence."
            )
            visual_text = await extract_visual_text(slide_images, prompt=slide_prompt)
            if visual_text:
                effective_caption = reel.caption if reel.has_text else (fallback_caption or "").strip()
                has_caption = bool(effective_caption)
                source = "caption and slide analysis" if has_caption else "slide analysis"
                new_text = (
                    f"## Caption\n\n{effective_caption}\n\n## Slide Analysis\n\n{visual_text}"
                    if has_caption
                    else f"## Slide Analysis\n\n{visual_text}"
                )
                await self.library.replace_text(item_id, new_text, text_source=source)
        except Exception as exc:
            log.warning("slide visual extraction failed for library item %s: %s", item_id, exc)

        return ""


__all__ = ["ReelCapture", "ReelError", "available", "is_reel_url"]
