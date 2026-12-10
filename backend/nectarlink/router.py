from fastapi import APIRouter, HTTPException, Query

from .service import NectarLinkError, NectarLinkService

router = APIRouter(prefix="/api/nectarlink", tags=["nectarlink"])
service = NectarLinkService()


def _raise(error: NectarLinkError) -> None:
    raise HTTPException(status_code=error.status_code, detail=str(error)) from error


@router.get("/status")
async def status():
    try:
        return await service.status()
    except NectarLinkError as error:
        _raise(error)


@router.get("/devices")
async def devices():
    try:
        return {"devices": await service.devices()}
    except NectarLinkError as error:
        _raise(error)


@router.post("/pairing")
async def pairing_start():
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
async def ring(device: str | None = Query(default=None), off: bool = Query(default=False)):
    try:
        return await service.ring(device, off)
    except NectarLinkError as error:
        _raise(error)
