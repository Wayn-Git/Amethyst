from ipaddress import ip_address

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, StrictBool

from backend.security.confirmation import ConfirmationService
from backend.tools.base import RiskLevel, Tool, ToolContext

from .service import NectarLinkError, NectarLinkService


async def require_loopback(request: Request, response: Response) -> None:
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
    origin = request.headers.get("origin")
    same_origin = origin is None or origin.rstrip("/") == str(request.base_url).rstrip("/")
    fetch_site = request.headers.get("sec-fetch-site")
    response.headers["Cache-Control"] = "no-store, private"
    response.headers["Pragma"] = "no-cache"
    if (
        not local
        or not local_host
        or forwarded
        or not same_origin
        or fetch_site not in (None, "same-origin")
    ):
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
    confirmed: StrictBool


class PairingConfirmation(ExplicitConsent):
    sas_code: str = Field(pattern=r"^\d{6}$")


class NearbyPairingRequest(ExplicitConsent):
    device: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$")


async def require_consent(confirmation: ExplicitConsent, action: str) -> None:
    if not confirmation.confirmed:
        raise HTTPException(status_code=403, detail="NectarLink action was not confirmed")

    async def explicit_decision(_request):
        return confirmation.confirmed

    gate = ConfirmationService(callback=explicit_decision, require_write_approval=True)
    operation = Tool(
        name=f"nectarlink_{action}",
        description=f"Explicitly confirmed NectarLink {action}",
        parameters={"type": "object", "properties": {}},
        handler=lambda _args, _context: None,
        risk=RiskLevel.MEDIUM,
    )
    outcome = await gate.check(operation, {"operation_type": action}, ToolContext())
    if not outcome.allowed:
        raise HTTPException(status_code=403, detail="NectarLink action was not confirmed")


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
    await require_consent(confirmation, "discover_devices")
    try:
        from .gateway import session

        async with session.paused():
            return {"devices": await service.devices()}
    except NectarLinkError as error:
        _raise(error)


@router.post("/nearby")
async def nearby(confirmation: ExplicitConsent):
    await require_consent(confirmation, "discover_nearby_devices")
    try:
        from .gateway import session

        async with session.paused():
            return {"devices": await service.nearby_devices()}
    except NectarLinkError as error:
        _raise(error)


@router.post("/pair/nearby")
async def pair_nearby(confirmation: NearbyPairingRequest):
    await require_consent(confirmation, "pair_nearby_device")
    try:
        from .gateway import session

        await session.stop()
        return await service.pair_start(confirmation.device)
    except NectarLinkError as error:
        _raise(error)


@router.post("/pairing")
async def pairing_start(confirmation: ExplicitConsent):
    await require_consent(confirmation, "pair_device")
    try:
        from .gateway import session

        await session.stop()
        return await service.pair_start()
    except NectarLinkError as error:
        _raise(error)


@router.get("/pairing")
async def pairing_status():
    return await service.pair_status()


@router.post("/pairing/confirm")
async def pairing_confirm(confirmation: PairingConfirmation):
    try:
        await require_consent(confirmation, "confirm_pairing")
    except HTTPException:
        if not confirmation.confirmed:
            await service.pair_cancel()
        raise
    try:
        return await service.pair_confirm(confirmation.confirmed, confirmation.sas_code)
    except NectarLinkError as error:
        _raise(error)


@router.delete("/pairing")
async def pairing_cancel():
    return await service.pair_cancel()


@router.post("/ring")
async def ring(
    confirmation: ExplicitConsent,
    device: str = Query(),
    off: bool = Query(default=False),
):
    await require_consent(confirmation, "ring_device")
    try:
        from .gateway import session

        async with session.paused():
            return await service.ring(device, off)
    except NectarLinkError as error:
        _raise(error)
