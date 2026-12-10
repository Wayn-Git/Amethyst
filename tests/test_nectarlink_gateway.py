import io

import httpx
import pytest
from fastapi import FastAPI

from backend.nectarlink import gateway
from backend.nectarlink.files import PhoneFiles


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setattr(gateway, 'files', PhoneFiles(tmp_path))
    instance = FastAPI()
    instance.include_router(gateway.router)
    return instance


@pytest.mark.asyncio
async def test_file_routes_require_same_origin_and_consent(app):
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, client=('127.0.0.1', 1234)), base_url='http://localhost') as client:
        response = await client.post('/api/nectarlink/files', data={'confirmed': 'false'}, files={'file': ('test.txt', b'hello')})
        assert response.status_code == 403
        response = await client.post('/api/nectarlink/files', data={'confirmed': 'true'}, files={'file': ('test.txt', b'hello')}, headers={'Origin': 'https://evil.example'})
        assert response.status_code == 403
        response = await client.post('/api/nectarlink/files', data={'confirmed': 'true'}, files={'file': ('test.txt', b'hello')})
        assert response.status_code == 200
        assert gateway.files.resolve_upload(response.json()['token']).read_bytes() == b'hello'


@pytest.mark.asyncio
async def test_download_forces_unsafe_content_attachment(app):
    gateway.files.prepare()
    (gateway.files.downloads / 'page.html').write_text('<script>alert(1)</script>')
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, client=('127.0.0.1', 1234)), base_url='http://localhost') as client:
        response = await client.get('/api/nectarlink/files')
        entry = response.json()['files'][0]
        response = await client.get(entry['url'])
        assert response.status_code == 200
        assert response.headers['content-type'] == 'application/octet-stream'
        assert response.headers['content-disposition'].startswith('attachment;')
        assert response.headers['cache-control'] == 'no-store, private'
