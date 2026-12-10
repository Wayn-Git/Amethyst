import httpx
import pytest
from fastapi import FastAPI

from backend.nectarlink import gateway
from backend.nectarlink.files import PhoneFiles


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setattr(gateway, "files", PhoneFiles(tmp_path))
    instance = FastAPI()
    instance.include_router(gateway.router)
    return instance


@pytest.mark.asyncio
async def test_file_routes_require_same_origin_and_consent(app):
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, client=("127.0.0.1", 1234)),
        base_url="http://localhost",
    ) as client:
        response = await client.post(
            "/api/nectarlink/files",
            data={"confirmed": "false"},
            files={"file": ("test.txt", b"hello")},
        )
        assert response.status_code == 403
        response = await client.post(
            "/api/nectarlink/files",
            data={"confirmed": "true"},
            files={"file": ("test.txt", b"hello")},
            headers={"Origin": "https://evil.example"},
        )
        assert response.status_code == 403
        response = await client.post(
            "/api/nectarlink/files",
            data={"confirmed": "true"},
            files={"file": ("test.txt", b"hello")},
        )
        assert response.status_code == 200
        assert gateway.files.resolve_upload(response.json()["token"]).read_bytes() == b"hello"


@pytest.mark.asyncio
async def test_download_forces_unsafe_content_attachment(app):
    gateway.files.prepare()
    (gateway.files.downloads / "page.html").write_text("<script>alert(1)</script>")
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, client=("127.0.0.1", 1234)),
        base_url="http://localhost",
    ) as client:
        response = await client.get("/api/nectarlink/files")
        entry = response.json()["files"][0]
        response = await client.get(entry["url"])
        assert response.status_code == 200
        assert response.headers["content-type"] == "application/octet-stream"
        assert response.headers["content-disposition"].startswith("attachment;")
        assert response.headers["cache-control"] == "no-store, private"


@pytest.mark.asyncio
async def test_feature_gateway_consent_and_explicit_execution(app, monkeypatch):
    calls = []

    async def execute(feature, device, params):
        calls.append((feature, device, params))
        return "native result"

    monkeypatch.setattr(gateway.features, "execute", execute)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, client=("127.0.0.1", 1234)),
        base_url="http://localhost",
    ) as client:
        body = {
            "feature": "sms.send",
            "device": "device-12345678",
            "params": {"number": "+15550100", "text": "test"},
        }
        denied = await client.post(
            "/api/nectarlink/features/execute", json={**body, "confirmed": False}
        )
        assert denied.status_code == 403
        assert not calls
        accepted = await client.post(
            "/api/nectarlink/features/execute", json={**body, "confirmed": True}
        )
        assert accepted.status_code == 200
        assert accepted.json()["output"] == "native result"
        assert len(calls) == 1


@pytest.mark.asyncio
async def test_session_route_does_not_start_on_read(app, monkeypatch):
    async def status():
        return {"state": "stopped", "events": [{"timestamp": "now", "message": "sample"}]}

    monkeypatch.setattr(gateway.session, "status", status)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, client=("127.0.0.1", 1234)),
        base_url="http://localhost",
    ) as client:
        result = (await client.get("/api/nectarlink/session")).json()
        assert result["running"] is False
        assert result["events"][0]["text"] == "sample"
        denied = await client.post("/api/nectarlink/session/start", json={"confirmed": False})
        assert denied.status_code == 403


@pytest.mark.asyncio
async def test_feature_service_preserves_native_error_status(tmp_path):
    from backend.nectarlink.features import FeatureService
    from backend.nectarlink.service import NectarLinkError

    class UnavailableService:
        data_dir = tmp_path

        async def _run(self, *args, timeout):
            raise NectarLinkError("NectarLink command timed out", 504)

    with pytest.raises(NectarLinkError) as caught:
        await FeatureService(UnavailableService()).execute("caps", "device")
    assert caught.value.status_code == 504
