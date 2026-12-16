"""FastAPI routes for the native Amethyst Link off-LAN QUIC tunnel."""

from __future__ import annotations

import base64
import io
from typing import Any

import segno
from fastapi import APIRouter, HTTPException, Request

from backend.link.service import link_service

router = APIRouter(prefix="/api/link", tags=["link"])


def _is_local_caller(request: Request) -> bool:
    return request.scope.get("device") is None and not request.scope.get("amethyst_tunnel")


@router.get("/status")
def get_link_status() -> dict[str, Any]:
    """Return Amethyst Link status and PC EndpointId (available to local UI & paired devices)."""
    return link_service.status()


@router.post("/pair/start")
def start_off_lan_pairing(request: Request) -> dict[str, Any]:
    """Generate an `amethyst-link://pair?v=0&...` URI & SVG QR for off-LAN pairing."""
    if not _is_local_caller(request):
        raise HTTPException(status_code=403, detail="Only this machine may start off-LAN pairing")
    try:
        info = link_service.start_pair_session()
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    qr_svg = ""
    try:
        buf = io.BytesIO()
        segno.make(info["uri"], error="m").save(
            buf, kind="svg", xmldecl=False, svgns=True, border=2, unit="", omitsize=True
        )
        qr_svg = buf.getvalue().decode("utf-8")
    except Exception:
        pass

    return {
        **info,
        "qr_svg": qr_svg,
        "qr_b64": base64.b64encode(info["uri"].encode("utf-8")).decode("ascii"),
    }


@router.post("/pair/cancel")
def cancel_off_lan_pairing(request: Request) -> dict[str, Any]:
    if not _is_local_caller(request):
        raise HTTPException(status_code=403, detail="Only this machine may cancel off-LAN pairing")
    link_service.clear_pair_session()
    return {"ok": True}

