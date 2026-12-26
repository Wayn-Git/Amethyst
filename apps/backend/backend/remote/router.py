"""FastAPI router and low-latency multiplexed WebSocket for Amethyst Remote Control."""

from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import logging
import os
from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from backend.phone import sync_hub
from backend.remote import actions
from backend.remote.audio import IntercomRecorder, SpeakerPlayer, get_audio_state, set_mic_active
from backend.remote.camera import (
    capture_camera_frame,
    camera_stream_generator,
    get_phone_camera_snapshot,
    get_phone_camera_status,
    is_camera_active,
    list_cameras,
    phone_camera_h264_frames,
    phone_camera_latest_frames,
    phone_camera_stream_generator,
    stop_camera,
    stop_phone_camera,
    update_phone_camera_frame,
    update_phone_camera_h264,
    update_phone_camera_meta,
)
from backend.remote.clipboard import get_clipboard, set_clipboard
from backend.remote.files import (
    SYNCED_DIR,
    TRANSFER_DIR,
    add_shared_note,
    copy_transfer_to_synced,
    delete_shared_note,
    delete_synced_file,
    delete_transfer_file,
    get_file_icon_path,
    get_file_thumbnail,
    get_pc_file_path,
    get_shared_folder_snapshot,
    get_synced_file_path,
    get_transfer_path,
    list_pc_directory,
    list_transfer_files,
    open_folder_on_host,
    read_file_preview,
    save_synced_file,
    save_transfer_file,
    update_shared_note,
)
from backend.remote.host_hub import host_hub
from backend.remote.input import (
    gamepad_state,
    keyboard_combo,
    keyboard_press,
    keyboard_type,
    mouse_button,
    mouse_click,
    mouse_move,
    mouse_scroll,
    touch_event,
)
from backend.remote.media import (
    get_cached_artwork,
    get_cached_favicon,
    get_media_status,
    get_proxied_stream_entry,
    media_control,
    media_seek,
    resolve_playable_streams,
    set_default_sink,
    set_default_source,
    set_mic_mute,
    set_mute,
    set_volume,
)
from backend.remote.power import (
    get_wake_info,
    lock_screen,
    poweroff_pc,
    reboot_pc,
    suspend_pc,
)
from backend.remote.radios import get_radios_state, set_radios
from backend.remote.screen import capture_screenshot, screen_stream_generator
from backend.remote.system import (
    find_application_icon_path,
    focus_or_launch_app,
    get_system_status,
    kill_process,
    launch_application,
    list_applications,
    list_processes,
    run_terminal_command,
)
from backend.security.remote_access import frame_capability, socket_allowed

log = logging.getLogger("amethyst.remote")

router = APIRouter(prefix="/api/remote", tags=["remote"])

_BINARY_SPEAKER_PCM = 0x01
_BINARY_MIC_PCM = 0x02
_BINARY_WEBCAM_JPEG = 0x03
_BINARY_WEBCAM_H264 = 0x04


@router.get("/capabilities")
def remote_capabilities(request: Request) -> dict[str, Any]:
    import shutil
    from backend.sync.devices import DEFAULT_PERMISSIONS

    device = request.scope.get("device")
    permissions = device.permissions if device else {key: True for key in DEFAULT_PERMISSIONS}
    return {
        "protocol_version": 2,
        "client": "amethyst-link/2",
        "device_id": device.id if device else None,
        "permissions": permissions,
        "screen_available": (
            (os.environ.get("XDG_SESSION_TYPE") != "wayland" and bool(os.environ.get("DISPLAY")))
            or bool(shutil.which("grim"))
        )
        and bool(shutil.which("ffmpeg") or shutil.which("grim")),
        "terminal_persistence": "backend-process",
        "wake_available": True,
        "audio_stream": True,
        "radios_control": True,
    }


@router.get("/credentials/bundle")
def remote_credentials_bundle(request: Request) -> dict[str, Any]:
    """Return complete credentials and configuration bundle for authenticated companion device."""
    device = request.scope.get("device")
    if not device:
        raise HTTPException(403, "Device authentication required")
    if getattr(device, "revoked_at", None):
        raise HTTPException(403, "Device has been revoked")

    from backend.pairing.network import get_candidate_ipv4_addresses
    from backend.pairing.service import build_credentials_bundle

    hosts = get_candidate_ipv4_addresses()
    return build_credentials_bundle(device_id=device.id, hosts=hosts)


class LinkRegisterBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    endpoint_id: str = Field(min_length=16, max_length=128)


@router.post("/link/register")
def remote_link_register(request: Request, body: LinkRegisterBody) -> dict[str, Any]:
    """Authorize an already-paired device's `amethyst-link` EndpointId for off-LAN QUIC."""
    device = request.scope.get("device")
    if not device or getattr(device, "revoked_at", None):
        raise HTTPException(403, "Device authentication required")
    from backend.link.service import link_service

    ok = link_service.authorize_device(device.id, body.endpoint_id)
    if not ok:
        raise HTTPException(400, "Invalid endpoint_id")
    return {"ok": True, **link_service.bundle_metadata()}


@router.get("/reconnect-pending")
async def remote_reconnect_pending(request: Request) -> dict[str, Any]:
    """Check if the PC requested a reconnect for the calling phone."""
    device = request.scope.get("device")
    if not device:
        raise HTTPException(403, "Device authentication required")
    from backend.phone import sync_hub

    req = sync_hub.get_reconnect_request(device.id)
    if not req:
        return {"pending": False}
    return {
        "pending": True,
        "request_id": req["request_id"],
        "pc_name": req["pc_name"],
        "expires_at": req["expires_at"],
    }


class ReconnectResponseBody(BaseModel):
    request_id: str = ""
    approved: bool = False


@router.post("/reconnect-response")
async def remote_reconnect_response(request: Request, body: ReconnectResponseBody) -> dict[str, Any]:
    """Approve or decline a PC-initiated reconnect request."""
    device = request.scope.get("device")
    if not device:
        raise HTTPException(403, "Device authentication required")
    from backend.phone import sync_hub

    resolved = sync_hub.resolve_reconnect_request(device.id, body.request_id or None, bool(body.approved))
    return {"ok": True, "approved": bool(body.approved), "resolved": bool(resolved)}


@router.post("/disconnect")
async def remote_disconnect_self(request: Request) -> dict[str, Any]:
    """Gracefully disconnect the calling companion device without revoking its pairing."""
    device = request.scope.get("device")
    if not device:
        raise HTTPException(403, "Device authentication required")
    from backend.phone import sync_hub

    sync_hub.mark_device_offline(device.id, reason="client_disconnect")
    await close_all_device_sockets(device.id)
    return {"disconnected": device.id}


@router.post("/revoke")
async def remote_revoke_self(request: Request) -> dict[str, Any]:
    """Revoke the calling companion device from the host and invalidate its token."""
    device = request.scope.get("device")
    if not device:
        raise HTTPException(403, "Device authentication required")
    from backend.db.connection import get_connection, transaction
    from backend.phone import sync_hub
    from backend.sync import devices as sync_devices

    conn = get_connection()
    with transaction(conn):
        sync_devices.revoke(conn, device.id)
    try:
        from backend.link.service import link_service
        link_service.revoke_device(device.id)
    except Exception:
        pass
    sync_hub.mark_device_revoked(device.id)
    await close_all_device_sockets(device.id, reason="revoked")
    return {"revoked": device.id}


@router.get("/audit")
def remote_audit_log(request: Request, limit: int = Query(default=50, ge=1, le=200)) -> dict[str, Any]:
    """Retrieve audit log of remote actions executed on the PC."""
    from backend.db.connection import get_connection

    conn = get_connection()
    rows = conn.execute(
        "SELECT id, arguments, result_summary, error, confirmation_decision, duration_ms, created_at "
        "FROM execution_logs WHERE tool_name = 'remote_pc_action' ORDER BY id DESC LIMIT ?",
        (limit,),
    ).fetchall()

    records = []
    for r in rows:
        args = json.loads(r["arguments"]) if r["arguments"] else {}
        records.append(
            {
                "id": r["id"],
                "device_id": args.get("device_id"),
                "action": args.get("action"),
                "draft_id": args.get("draft_id"),
                "decision": r["confirmation_decision"],
                "error": r["error"],
                "duration_ms": r["duration_ms"],
                "created_at": r["created_at"],
            }
        )
    return {"audit": records}


# -- System telemetry, Radios & Processes --


@router.get("/status")
def remote_status() -> dict[str, Any]:
    if host_hub._running:
        return host_hub.get_status_cached()
    return get_system_status()


@router.get("/system/radios")
def remote_radios_get() -> dict[str, Any]:
    if host_hub._running:
        return host_hub.get_radios_cached()
    return get_radios_state()


class RadiosRequest(BaseModel):
    wifi: bool | None = None
    bluetooth: bool | None = None


@router.post("/system/radios")
async def remote_radios_set(req: RadiosRequest) -> dict[str, Any]:
    res = await asyncio.to_thread(set_radios, wifi=req.wifi, bluetooth=req.bluetooth)
    await host_hub.refresh_radios(force_broadcast=True)
    await broadcast_remote_event("radios_changed", res)
    return res


@router.get("/processes")
def remote_processes(limit: int = Query(30, ge=1, le=100)) -> dict[str, Any]:
    return {"processes": list_processes(limit=limit)}


class KillProcessRequest(BaseModel):
    pid: int
    signal: str = "SIGTERM"


@router.post("/processes/kill")
def remote_kill_process(req: KillProcessRequest, request: Request) -> dict[str, Any]:
    if req.pid <= 1 or req.signal not in {"SIGTERM", "SIGKILL", "SIGINT"}:
        raise HTTPException(422, "Choose a process and a supported signal")
    return actions.prepare(request, "kill", {"pid": req.pid, "signal_type": req.signal}, "terminal")


@router.get("/applications")
def remote_applications() -> dict[str, Any]:
    return {"applications": list_applications()}


@router.get("/applications/icon")
def remote_application_icon(name: str):
    path = find_application_icon_path(name)
    if path and os.path.isfile(path):
        media_type = "image/svg+xml" if path.endswith(".svg") else "image/png"
        return FileResponse(path, media_type=media_type, headers={"Cache-Control": "public, max-age=86400"})
    raise HTTPException(404, "Application icon not found")


class LaunchAppRequest(BaseModel):
    target: str


@router.post("/applications/launch")
def remote_launch_application(req: LaunchAppRequest, request: Request) -> dict[str, Any]:
    return actions.prepare(request, "launch", {"target": req.target}, "terminal")


@router.post("/applications/focus")
def remote_focus_application(req: LaunchAppRequest) -> dict[str, Any]:
    return focus_or_launch_app(req.target)


class RunCommandRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    command: str = Field(min_length=1, max_length=10000)
    elevated: bool = False
    timeout: float = Field(default=30.0, ge=1, le=120)


@router.post("/command")
def remote_command(req: RunCommandRequest, request: Request) -> dict[str, Any]:
    device = request.scope.get("device")
    if req.elevated and device and device.permissions.get("root") is not True:
        raise HTTPException(403, "Device lacks root permission")
    return actions.prepare(request, "command", req.model_dump(), "root" if req.elevated else "terminal")


# -- Media controls & Artwork --


@router.get("/media")
def remote_media_status(player: str | None = Query(default=None)) -> dict[str, Any]:
    if not player and host_hub._running:
        return host_hub.get_media_cached()
    return get_media_status(player=player)


@router.get("/media/artwork")
def remote_media_artwork(key: str = Query(..., min_length=8, max_length=64)) -> Response:
    cached = get_cached_artwork(key)
    if cached is None:
        raise HTTPException(404, "Artwork not cached")
    raw_bytes, mime = cached
    return Response(
        content=raw_bytes,
        media_type=mime,
        headers={"Cache-Control": "private, max-age=3600"},
    )


@router.get("/media/favicon")
async def remote_media_favicon(domain: str = Query(..., min_length=3, max_length=253)) -> Response:
    cached = await asyncio.to_thread(get_cached_favicon, domain)
    if cached is None:
        raise HTTPException(404, "Favicon not found")
    raw_bytes, mime = cached
    return Response(
        content=raw_bytes,
        media_type=mime,
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.get("/media/playable")
async def remote_media_playable(
    url: str | None = Query(default=None, max_length=2048),
    title: str | None = Query(default=None, max_length=512),
) -> dict[str, Any]:
    return await asyncio.to_thread(resolve_playable_streams, url, title)


@router.get("/media/video-proxy")
async def remote_media_video_proxy(
    request: Request,
    id: str = Query(..., min_length=8, max_length=64),
) -> StreamingResponse:
    entry = get_proxied_stream_entry(id)
    if entry is None:
        raise HTTPException(404, "Stream expired or not found")

    import httpx

    req_headers: dict[str, str] = {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
        **{k: v for k, v in (entry.get("headers") or {}).items() if isinstance(v, str)},
    }
    range_header = request.headers.get("range")
    if range_header:
        req_headers["Range"] = range_header

    client = httpx.AsyncClient(follow_redirects=True, timeout=httpx.Timeout(30.0, connect=10.0))
    try:
        upstream_req = client.build_request("GET", entry["url"], headers=req_headers)
        upstream_resp = await client.send(upstream_req, stream=True)
    except Exception as exc:
        await client.aclose()
        raise HTTPException(502, f"Stream connection failed: {exc}") from exc

    if upstream_resp.status_code >= 400:
        status = upstream_resp.status_code
        await upstream_resp.aclose()
        await client.aclose()
        raise HTTPException(502, f"Upstream returned {status}")

    out_headers: dict[str, str] = {"Accept-Ranges": "bytes"}
    for h_name in ("content-length", "content-range"):
        val = upstream_resp.headers.get(h_name)
        if val:
            out_headers[h_name.title()] = val
    media_type = (upstream_resp.headers.get("content-type") or entry.get("mime") or "video/mp4").split(";")[0].strip()

    async def _stream_body():
        try:
            async for chunk in upstream_resp.aiter_bytes(chunk_size=65536):
                if chunk:
                    yield chunk
        finally:
            await upstream_resp.aclose()
            await client.aclose()

    return StreamingResponse(
        _stream_body(),
        status_code=upstream_resp.status_code,
        media_type=media_type,
        headers=out_headers,
    )


class VolumeRequest(BaseModel):
    volume: int


@router.post("/media/volume")
async def remote_volume(req: VolumeRequest) -> dict[str, Any]:
    res = await asyncio.to_thread(set_volume, req.volume)
    media_state = await host_hub.refresh_media(force_broadcast=True)
    await broadcast_remote_event("media_changed", {"volume": media_state.get("volume", req.volume), "result": media_state})
    sync_hub.publish("pc_media", media_state)
    return res


class MuteRequest(BaseModel):
    muted: bool | None = None


@router.post("/media/mute")
async def remote_mute(req: MuteRequest) -> dict[str, Any]:
    res = await asyncio.to_thread(set_mute, req.muted)
    media_state = await host_hub.refresh_media(force_broadcast=True)
    await broadcast_remote_event("media_changed", {"result": media_state})
    sync_hub.publish("pc_media", media_state)
    return res


@router.post("/media/mic")
async def remote_mic_mute(req: MuteRequest) -> dict[str, Any]:
    res = await asyncio.to_thread(set_mic_mute, req.muted)
    if res.get("ok") and isinstance(res.get("muted"), bool):
        set_mic_active(not res["muted"])
    media_state = await host_hub.refresh_media(force_broadcast=True)
    await broadcast_remote_event("media_changed", {"result": media_state})
    sync_hub.publish("pc_media", media_state)
    return res


class MediaActionRequest(BaseModel):
    action: str
    player: str | None = None


@router.post("/media/action")
async def remote_media_action(req: MediaActionRequest) -> dict[str, Any]:
    res = await asyncio.to_thread(media_control, req.action, req.player)
    media_state = await host_hub.refresh_media(force_broadcast=True)
    await broadcast_remote_event("media_changed", {"action": req.action, "result": media_state})
    sync_hub.publish("pc_media", media_state)
    return res


class MediaSeekRequest(BaseModel):
    position: int = Field(ge=0)
    player: str | None = None


@router.post("/media/seek")
async def remote_media_seek(req: MediaSeekRequest) -> dict[str, Any]:
    res = await asyncio.to_thread(media_seek, req.position, req.player)
    media_state = await host_hub.refresh_media(force_broadcast=True)
    await broadcast_remote_event("media_changed", {"action": "seek", "result": media_state})
    return res


class SetSinkRequest(BaseModel):
    sink: str


@router.post("/media/sink")
async def remote_sink(req: SetSinkRequest) -> dict[str, Any]:
    res = await asyncio.to_thread(set_default_sink, req.sink)
    media_state = await host_hub.refresh_media(force_broadcast=True)
    await broadcast_remote_event("media_changed", {"result": media_state})
    return res


class SetSourceRequest(BaseModel):
    source: str


@router.post("/media/source")
async def remote_source(req: SetSourceRequest) -> dict[str, Any]:
    res = await asyncio.to_thread(set_default_source, req.source)
    media_state = await host_hub.refresh_media(force_broadcast=True)
    await broadcast_remote_event("media_changed", {"result": media_state})
    return res


# -- Power & Wake --


@router.post("/power/{action}")
def remote_power(action: str, request: Request) -> dict[str, Any]:
    normalized = {"suspend": "sleep", "poweroff": "shutdown"}.get(action.lower(), action.lower())
    if normalized not in {"lock", "sleep", "reboot", "shutdown"}:
        raise HTTPException(400, "Unknown power action")
    return actions.prepare(request, normalized, {}, "power")


class ActionDecision(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    approved: bool


@router.post("/actions/{draft_id}/decision")
async def remote_action_decision(draft_id: str, body: ActionDecision, request: Request):
    return await actions.decide(request, draft_id, body.approved)


@router.get("/power/wake")
def remote_wake_info() -> dict[str, Any]:
    return get_wake_info()


# -- Input controls --


class MouseInputRequest(BaseModel):
    action: str  # "move", "click", "scroll"
    dx: float = 0.0
    dy: float = 0.0
    x: float | None = None
    y: float | None = None
    absolute: bool = False
    button: str = "left"
    double: bool = False
    screen_width: int = 1920
    screen_height: int = 1080


@router.post("/input/mouse")
def remote_mouse(req: MouseInputRequest) -> dict[str, Any]:
    if req.action == "move":
        return mouse_move(
            dx=req.dx,
            dy=req.dy,
            absolute=req.absolute,
            x=req.x,
            y=req.y,
            screen_width=req.screen_width,
            screen_height=req.screen_height,
        )
    elif req.action == "click":
        return mouse_click(button=req.button, double=req.double)
    elif req.action in ("down", "up"):
        return mouse_button(button=req.button, pressed=(req.action == "down"))
    elif req.action == "scroll":
        return mouse_scroll(dx=int(req.dx), dy=int(req.dy))
    raise HTTPException(400, f"Unknown mouse action: {req.action}")


class KeyboardInputRequest(BaseModel):
    action: str  # "type", "press", "combo"
    text: str = ""
    key: str = ""
    keys: list[str] = []


@router.post("/input/keyboard")
def remote_keyboard(req: KeyboardInputRequest) -> dict[str, Any]:
    if req.action == "type":
        return keyboard_type(req.text)
    elif req.action == "press":
        return keyboard_press(req.key)
    elif req.action == "combo":
        return keyboard_combo(req.keys)
    raise HTTPException(400, f"Unknown keyboard action: {req.action}")


class TouchInputRequest(BaseModel):
    action: str  # "down", "move", "up"
    x: float
    y: float
    monitor: int = 0


@router.post("/input/touch")
def remote_touch(req: TouchInputRequest) -> dict[str, Any]:
    return touch_event(action=req.action, x=req.x, y=req.y, monitor=req.monitor)
    raise HTTPException(400, f"Unknown keyboard action: {req.action}")


@router.post("/present/overlay")
def remote_present_overlay(body: dict[str, Any]) -> dict[str, Any]:
    from backend.remote.present_overlay import set_black_screen, set_laser_overlay, set_white_screen
    if "black" in body:
        return set_black_screen(bool(body["black"]))
    if "white" in body:
        return set_white_screen(bool(body["white"]))
    if "laser" in body:
        return set_laser_overlay(bool(body["laser"]))
    raise HTTPException(400, "Specify black, white, or laser")


class GamepadInputRequest(BaseModel):
    pressed: list[str] = []
    left: dict[str, float] = {}
    right: dict[str, float] = {}
    lt: float = 0.0
    rt: float = 0.0


@router.post("/input/gamepad")
def remote_gamepad(req: GamepadInputRequest) -> dict[str, Any]:
    return gamepad_state(req.model_dump())


# -- Clipboard --


@router.get("/clipboard")
def remote_clipboard_get() -> dict[str, Any]:
    return get_clipboard()


class ClipboardSetRequest(BaseModel):
    text: str


@router.post("/clipboard")
async def remote_clipboard_set(req: ClipboardSetRequest) -> dict[str, Any]:
    res = await asyncio.to_thread(set_clipboard, req.text)
    sync_hub.publish("clipboard", {"text": req.text, "source": "pc"})
    await broadcast_remote_event("clipboard_changed", {"text": req.text})
    return res


# -- Screen capture & Live Stream --


@router.get("/screenshot")
def remote_screenshot(
    quality: int = Query(4, ge=1, le=31),
    format: str = Query("json"),  # "json" or "binary"
) -> Any:
    data = capture_screenshot(quality=quality)
    if not data:
        raise HTTPException(500, "Screenshot capture failed")
    if format == "binary":
        return Response(content=data, media_type="image/jpeg")
    b64 = base64.b64encode(data).decode("utf-8")
    return {"image": f"data:image/jpeg;base64,{b64}", "size_bytes": len(data)}


@router.get("/screen/stream")
def remote_screen_stream(
    fps: int = Query(15, ge=1, le=30),
    size: str = Query("1280x720"),
    quality: int = Query(5, ge=1, le=31),
) -> StreamingResponse:
    return StreamingResponse(
        screen_stream_generator(fps=fps, video_size=size, quality=quality),
        media_type="multipart/x-mixed-replace; boundary=frame",
    )


@router.get("/monitors")
def remote_monitors() -> dict[str, Any]:
    """List connected PC displays for monitor switching."""
    from backend.remote.screen import get_monitors
    return {"monitors": get_monitors()}


@router.websocket("/screen/ws")
async def remote_screen_ws(
    websocket: WebSocket,
    fps: int = Query(30, ge=1, le=60),
    size: str = Query("1280x720"),
    monitor: int = Query(0, ge=0, le=16),
):
    """Low-latency H.264 Annex B WebSocket stream of the PC display."""
    from backend.remote.screen import pc_screen_broadcaster
    from backend.security.remote_access import socket_allowed

    if not socket_allowed(websocket.scope, "screen"):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    q = await pc_screen_broadcaster.subscribe(fps=fps, size=size, monitor=monitor)

    async def _sender() -> None:
        while True:
            pkt = await q.get()
            await websocket.send_bytes(pkt)

    async def _receiver() -> None:
        while True:
            msg = await websocket.receive()
            if msg.get("type") == "websocket.disconnect":
                break
            if not socket_allowed(websocket.scope, "screen"):
                await websocket.close(code=1008)
                break

    send_task = asyncio.create_task(_sender())
    recv_task = asyncio.create_task(_receiver())
    try:
        done, pending = await asyncio.wait(
            {send_task, recv_task},
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
    except (WebSocketDisconnect, asyncio.CancelledError):
        pass
    finally:
        pc_screen_broadcaster.unsubscribe(q)


# -- Webcam --


@router.get("/camera/list")
def remote_camera_list() -> dict[str, Any]:
    return {"cameras": list_cameras(), "active": is_camera_active()}


@router.get("/camera/snapshot")
@router.get("/camera/frame")
def remote_camera_frame(
    device: str = Query("/dev/video0"),
    quality: int = Query(4, ge=1, le=31),
    format: str = Query("json"),
) -> Any:
    data = capture_camera_frame(device=device, quality=quality)
    if not data:
        raise HTTPException(500, "Camera frame capture failed")
    if format == "binary":
        return Response(content=data, media_type="image/jpeg")
    b64 = base64.b64encode(data).decode("utf-8")
    return {"image": f"data:image/jpeg;base64,{b64}", "size_bytes": len(data)}


@router.get("/camera/stream")
def remote_camera_stream(
    device: str = Query("/dev/video0"),
    fps: int = Query(15, ge=1, le=30),
    quality: int = Query(5, ge=1, le=31),
) -> StreamingResponse:
    return StreamingResponse(
        camera_stream_generator(device=device, fps=fps, quality=quality),
        media_type="multipart/x-mixed-replace; boundary=frame",
    )


@router.post("/camera/stop")
def remote_camera_stop() -> dict[str, Any]:
    return stop_camera()


class PhoneCameraFrameRequest(BaseModel):
    image: str
    facing: str = "back"
    width: int | None = None
    height: int | None = None
    fps: int | None = None
    zoom: float | None = None


@router.post("/phone-camera/frame")
def remote_phone_camera_frame(req: PhoneCameraFrameRequest) -> dict[str, Any]:
    raw = req.image.split(",", 1)[-1].strip()
    try:
        data = base64.b64decode(raw, validate=False)
    except Exception as exc:
        raise HTTPException(400, "Invalid camera frame encoding") from exc
    return update_phone_camera_frame(
        data,
        facing=req.facing,
        width=req.width,
        height=req.height,
        fps=req.fps,
        zoom=req.zoom,
    )


@router.post("/phone-camera/stop")
def remote_phone_camera_stop() -> dict[str, Any]:
    return stop_phone_camera()


@router.get("/phone-camera/status")
def remote_phone_camera_status() -> dict[str, Any]:
    return get_phone_camera_status()


@router.get("/phone-camera/snapshot")
def remote_phone_camera_snapshot(format: str = Query("json")) -> Any:
    data = get_phone_camera_snapshot()
    if not data:
        raise HTTPException(404, "Phone camera stream is not active")
    if format == "binary":
        return Response(content=data, media_type="image/jpeg")
    b64 = base64.b64encode(data).decode("utf-8")
    return {"image": f"data:image/jpeg;base64,{b64}", "size_bytes": len(data)}


@router.get("/phone-camera/stream")
def remote_phone_camera_stream() -> StreamingResponse:
    return StreamingResponse(
        phone_camera_stream_generator(),
        media_type="multipart/x-mixed-replace; boundary=frame",
    )


@router.websocket("/phone-camera/ws")
async def remote_phone_camera_ws(websocket: WebSocket, mode: str = Query("jpeg")) -> None:
    if not socket_allowed(websocket.scope, "webcam"):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    try:
        if mode == "h264":
            async for is_key, chunk in phone_camera_h264_frames():
                header = bytes([_BINARY_WEBCAM_H264, 1 if is_key else 0])
                await websocket.send_bytes(header + chunk)
        else:
            async for frame in phone_camera_latest_frames():
                await websocket.send_bytes(frame)
    except (WebSocketDisconnect, asyncio.CancelledError):
        pass
    except Exception:
        pass


# -- Files Transfer --


_MAX_UPLOAD_BYTES = 64 * 1024 * 1024


@router.get("/files")
def remote_files_list() -> dict[str, Any]:
    return {"files": list_transfer_files()}


@router.post("/files/upload")
async def remote_files_upload(file: UploadFile = File(...)) -> dict[str, Any]:
    content = await file.read(_MAX_UPLOAD_BYTES + 1)
    if len(content) > _MAX_UPLOAD_BYTES:
        raise HTTPException(413, "File exceeds 64 MB transfer limit")
    saved = await asyncio.to_thread(save_transfer_file, file.filename or "upload.bin", content)
    sync_hub.publish("file_received", saved)
    sync_hub.publish("files_changed", {"file": saved})
    await broadcast_remote_event("files_changed", {"file": saved})
    await broadcast_remote_event("shared_changed", {"file": saved})
    return saved


@router.post("/files/open")
async def remote_files_open_folder(request: Request) -> dict[str, Any]:
    if request.scope.get("device") is not None:
        raise HTTPException(403, "Only this machine can open local folders")
    opened = await asyncio.to_thread(open_folder_on_host, TRANSFER_DIR)
    return {"ok": opened, "path": str(TRANSFER_DIR)}


@router.post("/files/{filename}/to-shared")
async def remote_file_copy_to_shared(filename: str) -> dict[str, Any]:
    saved = await asyncio.to_thread(copy_transfer_to_synced, filename)
    if not saved:
        raise HTTPException(404, "File not found in Transfers")
    sync_hub.publish("shared_changed", {"file": saved})
    await broadcast_remote_event("shared_changed", {"file": saved})
    return saved


@router.get("/files/download/{filename}")
def remote_files_download(filename: str, inline: bool = Query(default=False)) -> FileResponse:
    path = get_transfer_path(filename)
    if not path or not path.is_file():
        raise HTTPException(404, "File not found")
    return FileResponse(path, filename=path.name, content_disposition_type="inline" if inline else "attachment")


@router.get("/files/thumbnail/{filename}")
async def remote_files_thumbnail(filename: str, size: int = Query(default=192, ge=64, le=512)) -> Response:
    path = get_transfer_path(filename)
    if not path or not path.is_file():
        raise HTTPException(404, "File not found")
    rendered = await asyncio.to_thread(get_file_thumbnail, path, size)
    if not rendered:
        raise HTTPException(404, "Thumbnail unavailable")
    body, media_type = rendered
    return Response(content=body, media_type=media_type, headers={"Cache-Control": "private, max-age=300"})


@router.get("/files/preview/{filename}")
async def remote_files_preview(filename: str) -> dict[str, Any]:
    path = get_transfer_path(filename)
    if not path or not path.is_file():
        raise HTTPException(404, "File not found")
    return await asyncio.to_thread(read_file_preview, path)


@router.delete("/files/{filename}")
async def remote_files_delete(filename: str) -> dict[str, Any]:
    ok = delete_transfer_file(filename)
    if not ok:
        raise HTTPException(404, "File not found")
    sync_hub.publish("files_changed", {"deleted": filename})
    await broadcast_remote_event("files_changed", {"deleted": filename})
    await broadcast_remote_event("shared_changed", {"deleted_file": filename})
    return {"ok": True, "deleted": filename}


class SharedNoteCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(..., min_length=1, max_length=32768)
    title: str = Field(default="", max_length=200)
    kind: str = Field(default="auto")
    pinned: bool = Field(default=False)
    source: str = Field(default="phone")


class SharedNotePatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pinned: bool | None = None
    title: str | None = Field(default=None, max_length=200)
    text: str | None = Field(default=None, max_length=32768)


@router.get("/shared")
async def remote_shared_snapshot() -> dict[str, Any]:
    return await asyncio.to_thread(get_shared_folder_snapshot)


@router.post("/shared/upload")
async def remote_shared_upload(
    file: UploadFile = File(...),
    replace: bool = Form(default=False),
) -> dict[str, Any]:
    content = await file.read(_MAX_UPLOAD_BYTES + 1)
    if len(content) > _MAX_UPLOAD_BYTES:
        raise HTTPException(413, "File exceeds 64 MB sync limit")
    saved = await asyncio.to_thread(save_synced_file, file.filename or "synced.bin", content, replace=replace)
    sync_hub.publish("shared_changed", {"file": saved})
    await broadcast_remote_event("shared_changed", {"file": saved})
    return saved


@router.post("/shared/open")
async def remote_shared_open_folder(request: Request) -> dict[str, Any]:
    if request.scope.get("device") is not None:
        raise HTTPException(403, "Only this machine can open local folders")
    opened = await asyncio.to_thread(open_folder_on_host, SYNCED_DIR)
    return {"ok": opened, "path": str(SYNCED_DIR)}


@router.get("/shared/download/{filename}")
def remote_shared_download(filename: str, inline: bool = Query(default=False)) -> FileResponse:
    path = get_synced_file_path(filename)
    if not path or not path.is_file():
        raise HTTPException(404, "File not found")
    return FileResponse(path, filename=path.name, content_disposition_type="inline" if inline else "attachment")


@router.get("/shared/thumbnail/{filename}")
async def remote_shared_thumbnail(filename: str, size: int = Query(default=192, ge=64, le=512)) -> Response:
    path = get_synced_file_path(filename)
    if not path or not path.is_file():
        raise HTTPException(404, "File not found")
    rendered = await asyncio.to_thread(get_file_thumbnail, path, size)
    if not rendered:
        raise HTTPException(404, "Thumbnail unavailable")
    body, media_type = rendered
    return Response(content=body, media_type=media_type, headers={"Cache-Control": "private, max-age=300"})


@router.get("/shared/preview/{filename}")
async def remote_shared_preview(filename: str) -> dict[str, Any]:
    path = get_synced_file_path(filename)
    if not path or not path.is_file():
        raise HTTPException(404, "File not found")
    return await asyncio.to_thread(read_file_preview, path)


@router.delete("/shared/files/{filename}")
async def remote_shared_delete_file(filename: str) -> dict[str, Any]:
    ok = delete_synced_file(filename)
    if not ok:
        raise HTTPException(404, "File not found")
    sync_hub.publish("shared_changed", {"deleted_file": filename})
    await broadcast_remote_event("shared_changed", {"deleted_file": filename})
    return {"ok": True, "deleted": filename}


@router.post("/shared/notes")
async def remote_shared_add_note(req: SharedNoteCreateRequest) -> dict[str, Any]:
    try:
        note = await asyncio.to_thread(
            add_shared_note,
            req.text,
            title=req.title,
            kind=req.kind,
            pinned=req.pinned,
            source=req.source,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    sync_hub.publish("shared_note", note)
    await broadcast_remote_event("shared_changed", {"note": note})
    return {"ok": True, "note": note}


@router.patch("/shared/notes/{note_id}")
async def remote_shared_update_note(note_id: str, req: SharedNotePatchRequest) -> dict[str, Any]:
    try:
        note = await asyncio.to_thread(
            update_shared_note,
            note_id,
            pinned=req.pinned,
            title=req.title,
            text=req.text,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    if not note:
        raise HTTPException(404, "Shared note not found")
    sync_hub.publish("shared_changed", {"note": note})
    await broadcast_remote_event("shared_changed", {"note": note})
    return {"ok": True, "note": note}


@router.delete("/shared/notes/{note_id}")
async def remote_shared_delete_note(note_id: str) -> dict[str, Any]:
    ok = await asyncio.to_thread(delete_shared_note, note_id)
    if not ok:
        raise HTTPException(404, "Shared note not found")
    sync_hub.publish("shared_changed", {"deleted_note": note_id})
    await broadcast_remote_event("shared_changed", {"deleted_note": note_id})
    return {"ok": True, "deleted": note_id}


@router.get("/fs/list")
def remote_fs_list(path: str = Query(default="/")) -> dict[str, Any]:
    try:
        return list_pc_directory(path)
    except ValueError as exc:
        raise HTTPException(403, str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc


@router.get("/fs/download")
def remote_fs_download(path: str = Query(...), inline: bool = Query(default=False)) -> FileResponse:
    resolved = get_pc_file_path(path)
    if not resolved:
        raise HTTPException(404, "File not found")
    return FileResponse(resolved, filename=resolved.name, content_disposition_type="inline" if inline else "attachment")


@router.get("/fs/thumbnail")
async def remote_fs_thumbnail(path: str = Query(...), size: int = Query(default=192, ge=64, le=512)) -> Response:
    resolved = get_pc_file_path(path)
    if not resolved:
        raise HTTPException(404, "File not found")
    rendered = await asyncio.to_thread(get_file_thumbnail, resolved, size)
    if not rendered:
        raise HTTPException(404, "Thumbnail unavailable")
    body, media_type = rendered
    return Response(content=body, media_type=media_type, headers={"Cache-Control": "private, max-age=300"})


@router.get("/fs/preview")
async def remote_fs_preview(path: str = Query(...)) -> dict[str, Any]:
    resolved = get_pc_file_path(path)
    if not resolved:
        raise HTTPException(404, "File not found")
    return await asyncio.to_thread(read_file_preview, resolved)


@router.get("/fs/icon")
async def remote_fs_icon(
    path: str = Query(default=""),
    ext: str = Query(default=""),
    name: str = Query(default=""),
) -> FileResponse:
    icon_path = await asyncio.to_thread(get_file_icon_path, path, ext, name)
    if not icon_path or not os.path.isfile(icon_path):
        raise HTTPException(404, "Icon not found")
    return FileResponse(icon_path, headers={"Cache-Control": "private, max-age=600"})


# -- WebSocket for Real-Time Multiplexing --

_connected_remote_websockets: set[WebSocket] = set()
_remote_device_sockets: dict[str, set[WebSocket]] = {}


async def disconnect_remote_sockets(device_id: str, reason: str = "host_disconnect") -> None:
    """Close all active /api/remote/ws sockets belonging to a paired device."""
    sockets = list(_remote_device_sockets.pop(device_id, ()))
    notice = json.dumps({"type": "host_revoked" if reason == "revoked" else "host_disconnect", "reason": reason}, separators=(",", ":"))
    for ws in sockets:
        _connected_remote_websockets.discard(ws)
        try:
            await ws.send_text(notice)
        except Exception:
            pass
        try:
            await ws.close(code=1000)
        except Exception:
            pass


async def close_all_device_sockets(device_id: str, reason: str = "host_disconnect") -> None:
    """Close remote WS, phone WS, and screen-mirror session for a paired device."""
    await disconnect_remote_sockets(device_id, reason=reason)
    try:
        from backend.phone.router import disconnect_phone_socket

        await disconnect_phone_socket(device_id, reason=reason)
    except Exception:
        pass


async def broadcast_remote_event(event_type: str, data: dict[str, Any] | None = None) -> None:
    """Broadcast an event to all connected companion devices instantly over LAN."""
    if not _connected_remote_websockets:
        return
    msg = json.dumps({"type": "sync_event", "event": event_type, "data": data or {}}, separators=(",", ":"))
    dead = []
    for ws in list(_connected_remote_websockets):
        try:
            await ws.send_text(msg)
        except Exception:
            dead.append(ws)
    for ws in dead:
        _connected_remote_websockets.discard(ws)


async def push_device_message(device_id: str, payload: dict[str, Any]) -> int:
    """Push a direct JSON frame to active /api/remote/ws sockets for `device_id`."""
    sockets = list(_remote_device_sockets.get(device_id, ()))
    if not sockets:
        return 0
    raw = json.dumps(payload, separators=(",", ":"))
    sent = 0
    dead: list[WebSocket] = []
    for ws in sockets:
        try:
            await ws.send_text(raw)
            sent += 1
        except Exception:
            dead.append(ws)
    for ws in dead:
        _connected_remote_websockets.discard(ws)
        bucket = _remote_device_sockets.get(device_id)
        if bucket is not None:
            bucket.discard(ws)
            if not bucket:
                _remote_device_sockets.pop(device_id, None)
    return sent


async def broadcast_credentials_updated() -> None:
    """Notify all connected companion devices that credentials were updated."""
    await broadcast_remote_event("credentials_updated", {})


def notify_credentials_updated() -> None:
    """Best-effort trigger for credentials_updated broadcast from sync or async contexts."""
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(broadcast_credentials_updated())
    except RuntimeError:
        pass


@router.websocket("/ws")
async def remote_websocket(websocket: WebSocket, token: str | None = None, client: str | None = None):
    """Multiplexed <20ms real-time WebSocket for state sync, RPC controls, audio, and input."""
    if client and "nectarlink" in client.lower():
        await websocket.close(code=1008)
        return
    if not socket_allowed(websocket.scope, "paired"):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    _connected_remote_websockets.add(websocket)
    from backend.phone import sync_hub as _phone_sync_hub

    _ws_device = websocket.scope.get("device")
    _ws_device_id = _ws_device.id if _ws_device is not None else None
    if _ws_device_id:
        _remote_device_sockets.setdefault(_ws_device_id, set()).add(websocket)
        _phone_sync_hub.mark_channel_connected(_ws_device_id, "remote_ws")

    speaker = SpeakerPlayer()
    speaker_started = False
    intercom: IntercomRecorder | None = None
    intercom_task: asyncio.Task[None] | None = None

    hub_queue = host_hub.subscribe()

    async def _forward_hub_events() -> None:
        try:
            while True:
                ev = await hub_queue.get()
                await websocket.send_text(
                    json.dumps(
                        {"type": "sync_event", "event": ev["type"], "data": ev["data"], "ts": ev["ts"]},
                        separators=(",", ":"),
                    )
                )
        except (asyncio.CancelledError, WebSocketDisconnect, Exception):
            pass

    async def _stream_pc_audio_loop(rec: IntercomRecorder) -> None:
        try:
            while True:
                pcm = await rec.read(960)
                if not pcm:
                    await asyncio.sleep(0.005)
                    continue
                await websocket.send_bytes(bytes([_BINARY_SPEAKER_PCM]) + pcm)
        except (asyncio.CancelledError, WebSocketDisconnect, Exception):
            pass

    forward_task = asyncio.create_task(_forward_hub_events())

    # Send instant initial snapshot (<2ms from in-memory cache).
    try:
        snapshot_payload = {
            "type": "sync_event",
            "event": "snapshot",
            "data": {
                "status": host_hub.get_status_cached() if host_hub._running else get_system_status(),
                "media": host_hub.get_media_cached() if host_hub._running else get_media_status(),
                "radios": host_hub.get_radios_cached() if host_hub._running else get_radios_state(),
                "audio": get_audio_state(),
            },
        }
        await websocket.send_text(json.dumps(snapshot_payload, separators=(",", ":")))
    except Exception:
        pass

    try:
        while True:
            msg = await websocket.receive()
            if msg.get("type") == "websocket.disconnect":
                break

            # Handle binary audio (mic) or binary webcam frames (JPEG or H.264)
            if "bytes" in msg and msg["bytes"]:
                raw_bytes = msg["bytes"]
                if len(raw_bytes) > 2 and raw_bytes[0] == _BINARY_WEBCAM_H264:
                    if not socket_allowed(websocket.scope, "webcam"):
                        await websocket.close(code=1008)
                        break
                    is_key = (raw_bytes[1] & 0x01) != 0
                    update_phone_camera_h264(raw_bytes[2:], is_key=is_key)
                    continue
                if len(raw_bytes) > 1 and raw_bytes[0] == _BINARY_WEBCAM_JPEG:
                    if not socket_allowed(websocket.scope, "webcam"):
                        await websocket.close(code=1008)
                        break
                    update_phone_camera_frame(raw_bytes[1:])
                    continue
                if not socket_allowed(websocket.scope, "mic"):
                    await websocket.close(code=1008)
                    break
                pcm_bytes = raw_bytes[1:] if len(raw_bytes) > 1 and raw_bytes[0] == _BINARY_MIC_PCM else raw_bytes
                if not speaker_started:
                    await speaker.start()
                    speaker_started = True
                await speaker.write(pcm_bytes)
                continue

            if "text" in msg and msg["text"]:
                try:
                    payload = json.loads(msg["text"])
                    permission = frame_capability(payload)
                    if permission is None:
                        await websocket.send_text(
                            json.dumps(
                                {"type": "error", "code": "unsupported", "command": payload.get("type")},
                                separators=(",", ":"),
                            )
                        )
                        continue
                    if not socket_allowed(websocket.scope, permission):
                        await websocket.send_text(
                            json.dumps(
                                {
                                    "type": "error",
                                    "code": "forbidden",
                                    "command": payload.get("type"),
                                    "permission": permission,
                                },
                                separators=(",", ":"),
                            )
                        )
                        continue
                    cmd_type = payload.get("type")

                    if cmd_type == "ping":
                        await websocket.send_text(
                            json.dumps({"type": "pong", "time": payload.get("time")}, separators=(",", ":"))
                        )
                    elif cmd_type == "auth_hello":
                        client_id = str(payload.get("client") or "").lower()
                        if "nectarlink" in client_id:
                            await websocket.close(code=1008)
                            break
                        if _ws_device_id and payload.get("device_name"):
                            raw_name = str(payload.get("device_name") or "").strip()
                            if raw_name:
                                from backend.db.connection import get_connection
                                from backend.sync import devices as sync_devices

                                def _maybe_rename_ws() -> str | None:
                                    return sync_devices.rename_if_generic(get_connection(), _ws_device_id, raw_name)

                                renamed = await asyncio.to_thread(_maybe_rename_ws)
                                if renamed:
                                    _phone_sync_hub.mark_device_renamed(_ws_device_id, renamed)
                        await websocket.send_text(
                            json.dumps({"type": "auth_ok", "protocol": "amethyst-link/2"}, separators=(",", ":"))
                        )
                    elif cmd_type == "client_disconnect":
                        if _ws_device_id:
                            _phone_sync_hub.mark_device_offline(_ws_device_id, reason="client_disconnect")
                        await websocket.close(code=1000)
                        break
                    elif cmd_type == "set_volume":
                        vol = int(payload.get("volume", 50))
                        await asyncio.to_thread(set_volume, vol)
                        host_hub.patch_media_fields(volume=max(0, min(100, vol)), muted=False)
                        host_hub.schedule_media_refresh(0.12)
                    elif cmd_type == "set_mute":
                        muted = payload.get("muted")
                        res = await asyncio.to_thread(set_mute, muted if isinstance(muted, bool) else None)
                        host_hub.patch_media_fields(muted=res.get("muted"), volume=res.get("volume"))
                        host_hub.schedule_media_refresh(0.08)
                    elif cmd_type == "set_mic_mute":
                        muted = payload.get("muted")
                        res = await asyncio.to_thread(set_mic_mute, muted if isinstance(muted, bool) else None)
                        if res.get("ok") and isinstance(res.get("muted"), bool):
                            set_mic_active(not res["muted"])
                        host_hub.patch_media_fields(mic_muted=res.get("muted"))
                        host_hub.schedule_media_refresh(0.08)
                    elif cmd_type == "set_sink":
                        sink = str(payload.get("sink") or "").strip()
                        if sink:
                            await asyncio.to_thread(set_default_sink, sink)
                            await host_hub.refresh_media(force_broadcast=True)
                    elif cmd_type == "set_source":
                        source = str(payload.get("source") or "").strip()
                        if source:
                            await asyncio.to_thread(set_default_source, source)
                            await host_hub.refresh_media(force_broadcast=True)
                    elif cmd_type == "media_action":
                        action = str(payload.get("action") or "")
                        player = payload.get("player")
                        await asyncio.to_thread(media_control, action, player)
                        await host_hub.refresh_media(force_broadcast=True)
                    elif cmd_type == "media_seek":
                        pos = int(payload.get("position", 0))
                        player = payload.get("player")
                        await asyncio.to_thread(media_seek, pos, player)
                        host_hub.schedule_media_refresh(0.08)
                    elif cmd_type == "set_radio":
                        wifi = payload.get("wifi")
                        bt = payload.get("bluetooth")
                        res = await asyncio.to_thread(
                            set_radios,
                            wifi=wifi if isinstance(wifi, bool) else None,
                            bluetooth=bt if isinstance(bt, bool) else None,
                        )
                        await host_hub.refresh_radios(force_broadcast=True)
                        await websocket.send_text(
                            json.dumps(
                                {"type": "sync_event", "event": "radios_state", "data": res},
                                separators=(",", ":"),
                            )
                        )
                    elif cmd_type == "app_focus":
                        target = str(payload.get("target") or "").strip()
                        if target:
                            await asyncio.to_thread(focus_or_launch_app, target)
                            await host_hub.refresh_status(force_broadcast=True)
                    elif cmd_type == "speaker_start":
                        if intercom is None:
                            intercom = IntercomRecorder()
                            await intercom.start()
                            intercom_task = asyncio.create_task(_stream_pc_audio_loop(intercom))
                        await websocket.send_text(
                            json.dumps(
                                {"type": "sync_event", "event": "audio_state", "data": get_audio_state()},
                                separators=(",", ":"),
                            )
                        )
                    elif cmd_type == "speaker_stop":
                        if intercom_task is not None:
                            intercom_task.cancel()
                            with contextlib.suppress(asyncio.CancelledError):
                                await intercom_task
                            intercom_task = None
                        if intercom is not None:
                            await intercom.close()
                            intercom = None
                        await websocket.send_text(
                            json.dumps(
                                {"type": "sync_event", "event": "audio_state", "data": get_audio_state()},
                                separators=(",", ":"),
                            )
                        )
                    elif cmd_type == "mic_start":
                        if not speaker_started:
                            await speaker.start()
                            speaker_started = True
                        await websocket.send_text(
                            json.dumps(
                                {"type": "sync_event", "event": "audio_state", "data": get_audio_state()},
                                separators=(",", ":"),
                            )
                        )
                    elif cmd_type == "mic_stop":
                        if speaker_started:
                            await speaker.close()
                            speaker_started = False
                        await websocket.send_text(
                            json.dumps(
                                {"type": "sync_event", "event": "audio_state", "data": get_audio_state()},
                                separators=(",", ":"),
                            )
                        )
                    elif cmd_type == "mouse_move":
                        mouse_move(
                            dx=payload.get("dx", 0),
                            dy=payload.get("dy", 0),
                            absolute=payload.get("absolute", False),
                            x=payload.get("x"),
                            y=payload.get("y"),
                        )
                    elif cmd_type == "mouse_click":
                        mouse_click(button=payload.get("button", "left"), double=payload.get("double", False))
                    elif cmd_type == "mouse_down":
                        mouse_button(button=payload.get("button", "left"), pressed=True)
                    elif cmd_type == "mouse_up":
                        mouse_button(button=payload.get("button", "left"), pressed=False)
                    elif cmd_type == "touch_event":
                        touch_event(
                            action=str(payload.get("action", "move")),
                            x=float(payload.get("x", 0.5)),
                            y=float(payload.get("y", 0.5)),
                            monitor=int(payload.get("monitor", 0)),
                        )
                    elif cmd_type == "mouse_scroll":
                        mouse_scroll(dx=payload.get("dx", 0), dy=payload.get("dy", 0))
                    elif cmd_type == "keyboard_type":
                        keyboard_type(payload.get("text", ""))
                    elif cmd_type == "keyboard_press":
                        keyboard_press(payload.get("key", ""))
                    elif cmd_type == "keyboard_combo":
                        keyboard_combo(payload.get("keys", []))
                    elif cmd_type == "present_black":
                        from backend.remote.present_overlay import set_black_screen
                        set_black_screen(bool(payload.get("active", False)))
                    elif cmd_type == "present_white":
                        from backend.remote.present_overlay import set_white_screen
                        set_white_screen(bool(payload.get("active", False)))
                    elif cmd_type == "present_laser":
                        from backend.remote.present_overlay import set_laser_overlay
                        set_laser_overlay(bool(payload.get("active", False)))
                    elif cmd_type == "gamepad_state":
                        gamepad_state(payload)
                    elif cmd_type == "webcam_meta":
                        update_phone_camera_meta(
                            facing=str(payload["facing"]) if payload.get("facing") is not None else None,
                            width=int(payload["width"]) if payload.get("width") is not None else None,
                            height=int(payload["height"]) if payload.get("height") is not None else None,
                            fps=int(payload["fps"]) if payload.get("fps") is not None else None,
                            zoom=float(payload["zoom"]) if payload.get("zoom") is not None else None,
                            codec=str(payload["codec"]) if payload.get("codec") is not None else None,
                            rotation=int(payload["rotation"]) if payload.get("rotation") is not None else None,
                        )
                    elif cmd_type == "webcam_frame":
                        raw = str(payload.get("image") or "").split(",", 1)[-1].strip()
                        if raw:
                            update_phone_camera_frame(
                                base64.b64decode(raw, validate=False),
                                facing=str(payload.get("facing") or "back"),
                                width=int(payload["width"]) if payload.get("width") is not None else None,
                                height=int(payload["height"]) if payload.get("height") is not None else None,
                                fps=int(payload["fps"]) if payload.get("fps") is not None else None,
                                zoom=float(payload["zoom"]) if payload.get("zoom") is not None else None,
                            )
                    elif cmd_type == "webcam_stop":
                        stop_phone_camera()
                    elif cmd_type == "get_status":
                        status = host_hub.get_status_cached() if host_hub._running else get_system_status()
                        await websocket.send_text(
                            json.dumps({"type": "status", "data": status}, separators=(",", ":"))
                        )
                except Exception as e:
                    await websocket.send_text(
                        json.dumps({"type": "error", "message": str(e)}, separators=(",", ":"))
                    )
    except (WebSocketDisconnect, asyncio.CancelledError):
        pass
    finally:
        _connected_remote_websockets.discard(websocket)
        if _ws_device_id:
            bucket = _remote_device_sockets.get(_ws_device_id)
            if bucket is not None:
                bucket.discard(websocket)
                if not bucket:
                    _remote_device_sockets.pop(_ws_device_id, None)
                    _phone_sync_hub.mark_channel_disconnected(_ws_device_id, "remote_ws")
        host_hub.unsubscribe(hub_queue)
        forward_task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await forward_task
        if intercom_task is not None:
            intercom_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await intercom_task
        if intercom is not None:
            await intercom.close()
        if speaker_started:
            await speaker.close()
        from backend.remote.present_overlay import close_present_overlays
        close_present_overlays()
