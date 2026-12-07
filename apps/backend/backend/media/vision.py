"""ffmpeg utilities for extracting frames from video for vision models."""

import logging
from pathlib import Path

from backend.media.audio import MediaError, _run, ffmpeg_missing

log = logging.getLogger(__name__)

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


async def extract_frames(
    source: Path, destination_dir: Path, count: int = 3, *, timeout: float = 60.0
) -> list[Path]:
    """Extract a specified number of frames from a video file.
    
    Frames are evenly spaced across the video duration.
    Returns the paths to the extracted JPEG files.
    """
    import asyncio

    destination_dir.mkdir(parents=True, exist_ok=True)
    missing = ffmpeg_missing()
    if missing:
        try:
            return await asyncio.to_thread(_extract_frames_cv2, source, destination_dir, count)
        except Exception:
            raise MediaError(missing)
    
    from backend.media.audio import probe_duration
    duration = await probe_duration(source, timeout=timeout)

    # Use fast seeking for videos with known duration to avoid decoding whole video
    if duration and duration > 0 and count <= 10:
        frames = []
        for i in range(count):
            t = (i + 1) * duration / (count + 1)
            out_file = destination_dir / f"frame_{i+1:03d}.jpg"
            code, output = await _run(
                [
                    "ffmpeg",
                    "-y",
                    "-ss", f"{t:.2f}",
                    "-i", str(source),
                    "-vf", "scale=720:-1",
                    "-vframes", "1",
                    "-q:v", "5",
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
        # fallback: 1 frame every 3 seconds
        fps = "1/3"
    else:
        # We want `count` frames.
        fps = f"{count}/{duration}"

    # Extract frames as frame_001.jpg, frame_002.jpg, etc.
    output_pattern = destination_dir / "frame_%03d.jpg"
    
    # Scale width to 720 or 512, maintain aspect ratio. -1 in height maintains AR.
    code, output = await _run(
        [
            "ffmpeg",
            "-y",
            "-i", str(source),
            "-vf", f"fps={fps},scale=720:-1",
            "-vframes", str(count),
            "-q:v", "5",
            str(output_pattern)
        ],
        timeout=timeout,
        workspace=str(destination_dir),
    )
    
    if code != 0:
        log.debug("ffmpeg failed to extract frames: %s", output)
        try:
            return await asyncio.to_thread(_extract_frames_cv2, source, destination_dir, count)
        except Exception:
            raise MediaError(f"ffmpeg could not extract frames: {output.strip()[-300:]}")
        
    frames = sorted(destination_dir.glob("frame_*.jpg"))
    if not frames:
        raise MediaError("ffmpeg succeeded but no frames were found")
        
    return frames
