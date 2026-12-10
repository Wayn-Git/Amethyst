from ipaddress import ip_address

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel

from .service import NectarLinkError, NectarLinkService


async def require_loopback(request: Request) -> None:
    # Do not inherit a reverse proxy's local address or trust forwarded headers.
    peer = request.client.host if request.client else ""
    try:
        local = ip_address(peer).is_loopback
    except ValueError:
        local = peer == "testclient"
    host = request.url.hostname or ""
    try:
        local_host = host == "localhost" or ip_address(host).is_loopback
    except ValueError:
        local_host = False
    forwarded = any(h in request.headers for h in ("forwarded", "x-forwarded-for", "x-real-ip"))
    if not local or not local_host or forwarded:
        raise HTTPException(
            status_code=403, detail="NectarLink controls are available only from loopback"
        )


router = APIRouter(
    prefix="/api/nectarlink",
    tags=["nectarlink"],
    dependencies=[Depends(require_loopback)],
)
service = NectarLinkService()


class ExplicitConsent(BaseModel):
    confirmed: bool


def require_consent(confirmation: ExplicitConsent) -> None:
    if not confirmation.confirmed:
        raise HTTPException(status_code=428, detail="Explicit confirmation is required")


def _raise(error: NectarLinkError) -> None:
    raise HTTPException(status_code=error.status_code, detail=str(error)) from error


@router.get("/status")
async def status():
    try:
        return await service.status()
    except NectarLinkError as error:
        _raise(error)


@router.post("/devices")
async def devices(confirmation: ExplicitConsent):
    require_consent(confirmation)
    try:
        return {"devices": await service.devices()}
    except NectarLinkError as error:
        _raise(error)


@router.post("/pairing")
async def pairing_start(confirmation: ExplicitConsent):
    require_consent(confirmation)
    try:
        return await service.pair_start()
    except NectarLinkError as error:
        _raise(error)


@router.get("/pairing")
async def pairing_status():
    return await service.pair_status()


@router.delete("/pairing")
async def pairing_cancel():
    return await service.pair_cancel()


@router.post("/ring")
async def ring(
    confirmation: ExplicitConsent,
    device: str = Query(),
    off: bool = Query(default=False),
):
    require_consent(confirmation)
    try:
        return await service.ring(device, off)
    except NectarLinkError as error:
        _raise(error)
