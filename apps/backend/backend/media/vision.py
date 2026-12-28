"""ffmpeg utilities for extracting frames from video for vision models."""

import logging
import re
from pathlib import Path

from backend.media.audio import MediaError, _run, ffmpeg_missing

log = logging.getLogger(__name__)

_PTS_TIME_RE = re.compile(r"pts_time:([0-9]+(?:\.[0-9]+)?)")
_SCENE_THRESHOLD = 0.28

def _extract_frames_cv2(source: Path, destination_dir: Path, count: int) -> list[Path]:
    """OpenCV fallback when ffmpeg binary is missing or broken on host."""
    import cv2  # type: ignore

    cap = cv2.VideoCapture(str(source))
    if not cap.isOpened():
        raise MediaError(f"could not open video {source.name}")
    try:
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if total <= 0:
            raise MediaError(f"video {source.name} has zero frames")
        step = max(1, count)
        indices = [
            min(total - 1, max(0, int((i + 1) * total / (step + 1))))
            for i in range(step)
        ]
        frames: list[Path] = []
        for idx_num, frame_idx in enumerate(dict.fromkeys(indices), 1):
            cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
            ok, frame = cap.read()
            if not ok or frame is None:
                continue
            h, w = frame.shape[:2]
            if w > 720:
                new_h = max(1, int(h * (720.0 / w)))
                frame = cv2.resize(frame, (720, new_h), interpolation=cv2.INTER_AREA)
            out_file = destination_dir / f"frame_{idx_num:03d}.jpg"
            if cv2.imwrite(str(out_file), frame, [int(cv2.IMWRITE_JPEG_QUALITY), 85]):
                frames.append(out_file)
        if not frames:
            raise MediaError(f"could not decode frames from {source.name}")
        return frames
    finally:
        cap.release()


async def _detect_scene_timestamps(
    source: Path, destination_dir: Path, *, timeout: float
) -> list[float]:
    """Return sorted scene-change timestamps reported by ffmpeg's scene detector."""
    try:
        code, output = await _run(
            [
                "ffmpeg",
                "-i",
                str(source),
                "-vf",
                f"select='gt(scene,{_SCENE_THRESHOLD})',showinfo",
                "-vsync",
                "vfr",
                "-f",
                "null",
                "-",
            ],
            timeout=min(timeout, 30.0),
            workspace=str(destination_dir),
        )
    except Exception as exc:
        log.debug("scene detection failed for %s: %s", source.name, exc)
        return []
    if code != 0:
        return []
    return sorted(float(m) for m in _PTS_TIME_RE.findall(output or ""))


def _merge_timestamps(duration: float, scene_times: list[float], max_frames: int) -> list[float]:
    """Combine uniform timeline anchors with deduplicated scene-change timestamps."""
    cap = max(1, max_frames)
    valid_scenes = [t for t in sorted(scene_times) if 0.0 < t < duration]
    if not valid_scenes:
        return [(i + 1) * duration / (cap + 1) for i in range(cap)]

    min_gap = max(0.35, duration / (cap * 2.5))
    deduped_scenes: list[float] = []
    for t in valid_scenes:
        if not deduped_scenes or (t - deduped_scenes[-1]) >= min_gap:
            deduped_scenes.append(t)

    uniform_count = max(1, min(cap, cap // 2))
    scene_budget = max(0, cap - uniform_count)
    if len(deduped_scenes) > scene_budget and scene_budget > 0:
        if scene_budget == 1:
            chosen_scenes = [deduped_scenes[0]]
        else:
            chosen_scenes = [
                deduped_scenes[int(round(i * (len(deduped_scenes) - 1) / (scene_budget - 1)))]
                for i in range(scene_budget)
            ]
    else:
        chosen_scenes = deduped_scenes

    uniform = [(i + 1) * duration / (uniform_count + 1) for i in range(uniform_count)]
    merged = list(chosen_scenes)
    for u in uniform:
        if all(abs(u - s) >= min_gap for s in merged):
            merged.append(u)
    merged.sort()
    if len(merged) > cap:
        if cap == 1:
            return [merged[0]]
        merged = [
            merged[int(round(i * (len(merged) - 1) / (cap - 1)))]
            for i in range(cap)
        ]
    return merged


async def extract_frames(
    source: Path,
    destination_dir: Path,
    count: int | None = None,
    *,
    max_frames: int = 16,
    scene_aware: bool = True,
    timeout: float = 60.0,
) -> list[Path]:
    """Extract evenly spaced and scene-change keyframes from a video file.

    Returns the paths to the extracted JPEG files. Passing ``count`` keeps
    backward compatibility with older callers.
    """
    import asyncio

    target_max = max(1, count if count is not None else max_frames)
    destination_dir.mkdir(parents=True, exist_ok=True)
    missing = ffmpeg_missing()
    if missing:
        try:
            return await asyncio.to_thread(_extract_frames_cv2, source, destination_dir, target_max)
        except Exception:
            raise MediaError(missing)

    from backend.media.audio import probe_duration

    duration = await probe_duration(source, timeout=timeout)

    if duration and duration > 0:
        scene_times = (
            await _detect_scene_timestamps(source, destination_dir, timeout=timeout)
            if scene_aware
            else []
        )
        timestamps = _merge_timestamps(duration, scene_times, target_max)
        frames: list[Path] = []
        for idx, t in enumerate(timestamps, 1):
            out_file = destination_dir / f"frame_{idx:03d}.jpg"
            await _run(
                [
                    "ffmpeg",
                    "-y",
                    "-ss",
                    f"{t:.2f}",
                    "-i",
                    str(source),
                    "-vf",
                    "scale=720:-1",
                    "-vframes",
                    "1",
                    "-q:v",
                    "5",
                    str(out_file),
                ],
                timeout=timeout,
                workspace=str(destination_dir),
            )
            if out_file.is_file():
                frames.append(out_file)
        if frames:
            return frames

    if not duration or duration <= 0:
        fps = "1/3"
    else:
        fps = f"{target_max}/{duration}"

    output_pattern = destination_dir / "frame_%03d.jpg"
    code, output = await _run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(source),
            "-vf",
            f"fps={fps},scale=720:-1",
            "-vframes",
            str(target_max),
            "-q:v",
            "5",
            str(output_pattern),
        ],
        timeout=timeout,
        workspace=str(destination_dir),
    )

    if code != 0:
        log.debug("ffmpeg failed to extract frames: %s", output)
        try:
            return await asyncio.to_thread(_extract_frames_cv2, source, destination_dir, target_max)
        except Exception:
            raise MediaError(f"ffmpeg could not extract frames: {output.strip()[-300:]}")

    frames = sorted(destination_dir.glob("frame_*.jpg"))
    if not frames:
        raise MediaError("ffmpeg succeeded but no frames were found")

    return frames
