from __future__ import annotations

import mimetypes

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse

from .files import PhoneFiles
from .router import ExplicitConsent, _raise, require_consent, require_loopback, service
from .service import NectarLinkError

router = APIRouter(prefix='/api/nectarlink', tags=['nectarlink'], dependencies=[Depends(require_loopback)])
files = PhoneFiles(service.data_dir / 'files')
service.download_dir = files.downloads


@router.post('/files')
async def upload_file(file: UploadFile = File(...), confirmed: str = Form(...)):
    await require_consent(ExplicitConsent(confirmed=confirmed == 'true'), 'upload_file')
    try:
        return await files.upload(file)
    except NectarLinkError as error:
        _raise(error)


@router.get('/files')
async def received_files():
    return {'files': files.list_received()}


@router.get('/files/{token}')
async def received_file(token: str):
    try:
        path = files.received(token)
    except NectarLinkError as error:
        _raise(error)
    mime = mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
    safe_inline = mime in {'image/png', 'image/jpeg', 'image/webp', 'image/gif',
                          'video/mp4', 'video/webm', 'audio/wav', 'audio/mpeg', 'audio/ogg'}
    return FileResponse(path, media_type=mime if safe_inline else 'application/octet-stream',
                        filename=path.name, content_disposition_type='inline' if safe_inline else 'attachment',
                        headers={'Cache-Control': 'no-store, private', 'X-Content-Type-Options': 'nosniff',
                                 'Content-Security-Policy': "default-src 'none'; sandbox"})
