from __future__ import annotations

import json
from unittest.mock import MagicMock, patch
import pytest

from backend.mcp.composio_service import ComposioService


def test_composio_service_api_key_lifecycle():
    service = ComposioService()
    service.set_api_key("comp_test_123456789")
    assert service.get_api_key() == "comp_test_123456789"
    assert service.is_configured() is True

    service.delete_api_key()
    assert service.get_api_key() is None
    assert service.is_configured() is False


def test_composio_service_session_creation_and_caching():
    service = ComposioService()
    service.set_api_key("comp_test_key")

    mock_mcp = MagicMock()
    mock_mcp.url = "https://mcp.composio.dev/session_123"
    mock_mcp.headers = {"x-api-key": "comp_test_key"}

    mock_session = MagicMock()
    mock_session.session_id = "session_123"
    mock_session.mcp = mock_mcp

    mock_composio = MagicMock()
    mock_composio.sessions.create.return_value = mock_session
    mock_composio.use.return_value = mock_session

    with patch.object(service, "_get_client", return_value=mock_composio):
        session = service.get_or_create_session(enabled_toolkits=["slack", "github"])
        assert session.session_id == "session_123"
        mock_composio.sessions.create.assert_called_once()
        call_kwargs = mock_composio.sessions.create.call_args.kwargs
        assert call_kwargs.get("mcp") is True
        assert call_kwargs.get("toolkits") == {"enable": ["slack", "github"]}

        # Second call should resume cached session
        mock_composio.sessions.create.reset_mock()
        resumed = service.get_or_create_session()
        assert resumed.session_id == "session_123"
        mock_composio.use.assert_called_once_with("session_123", mcp=True)


def test_composio_service_mcp_config():
    service = ComposioService()
    service.set_api_key("comp_test_key")

    mock_mcp = MagicMock()
    mock_mcp.url = "https://mcp.composio.dev/session_123"
    mock_mcp.headers = {"x-api-key": "comp_test_key"}

    mock_session = MagicMock()
    mock_session.session_id = "session_123"
    mock_session.mcp = mock_mcp

    mock_composio = MagicMock()
    mock_composio.sessions.create.return_value = mock_session

    with patch.object(service, "_get_client", return_value=mock_composio):
        config = service.get_mcp_config()
        assert config is not None
        assert config["transport"] == "streamable-http"
        assert config["url"] == "https://mcp.composio.dev/session_123"
        assert config["headers"] == {"x-api-key": "comp_test_key"}


def test_composio_service_update_toolkits():
    service = ComposioService()
    service.set_api_key("comp_test_key")

    mock_session = MagicMock()
    mock_session.session_id = "session_123"

    mock_composio = MagicMock()
    mock_composio.use.return_value = mock_session

    with patch.object(service, "_get_client", return_value=mock_composio):
        # Seed an existing session
        from backend.db.connection import get_connection
        conn = get_connection()
        conn.execute(
            "INSERT OR REPLACE INTO composio_state (id, session_id, user_id, enabled_toolkits, mcp_url) VALUES (1, ?, ?, ?, ?)",
            ("session_123", "user_abc", json.dumps(["slack"]), "https://mcp.composio.dev/session_123"),
        )
        conn.commit()

        success = service.update_toolkits(["slack", "linear", "notion"])
        assert success is True
        mock_session.update.assert_called_once_with(toolkits={"enable": ["slack", "linear", "notion"]})
        assert service.get_enabled_toolkits() == ["slack", "linear", "notion"]


def test_get_connections_empty_when_unconfigured(monkeypatch):
    service = ComposioService()
    monkeypatch.setattr(service, "is_configured", lambda: False)
    assert service.get_connections() == {}


def test_get_connections_returns_active_accounts(monkeypatch):
    service = ComposioService()
    monkeypatch.setattr(service, "is_configured", lambda: True)

    class DummyItem:
        status = "ACTIVE"
        id = "ca_123"
        created_at = "2026-10-05T00:00:00Z"

        class toolkit:
            slug = "slack"

    class DummyResp:
        items = [DummyItem()]

    class DummyClient:
        class connected_accounts:
            @staticmethod
            def list(*args, **kwargs):
                return DummyResp()

    monkeypatch.setattr(service, "_get_client", lambda: DummyClient())
    conns = service.get_connections()
    assert "slack" in conns
    assert conns["slack"]["id"] == "ca_123"
    assert conns["slack"]["status"] == "ACTIVE"


def test_initiate_connection_returns_redirect_url(monkeypatch):
    service = ComposioService()
    monkeypatch.setattr(service, "is_configured", lambda: True)

    class DummyReq:
        redirect_url = "https://connect.composio.dev/auth/123"

    class DummyClient:
        class toolkits:
            @staticmethod
            def authorize(*args, **kwargs):
                return DummyReq()

    monkeypatch.setattr(service, "_get_client", lambda: DummyClient())
    url = service.initiate_connection("gmail")
    assert url == "https://connect.composio.dev/auth/123"


def test_initiate_connection_via_link_api(monkeypatch):
    service = ComposioService()
    monkeypatch.setattr(service, "is_configured", lambda: True)

    class DummyAuthConfig:
        id = "ac_test_123"

    class DummyAuthConfigsResp:
        items = [DummyAuthConfig()]

    class DummyLinkResp:
        redirect_url = "https://connect.composio.dev/link/abc"

    class DummyClient:
        class auth_configs:
            @staticmethod
            def list(toolkit_slug=""):
                return DummyAuthConfigsResp()

        class link:
            @staticmethod
            def create(user_id="", auth_config_id=""):
                return DummyLinkResp()

    monkeypatch.setattr(service, "_get_client", lambda: DummyClient())
    url = service.initiate_connection("github")
    assert url == "https://connect.composio.dev/link/abc"


def test_api_composio_connections_and_toolkits(monkeypatch):
    from fastapi.testclient import TestClient
    from backend.api.main import app
    from backend.mcp.composio_service import composio_service

    monkeypatch.setattr(composio_service, "is_configured", lambda: True)
    monkeypatch.setattr(
        composio_service,
        "get_connections",
        lambda: {"slack": {"id": "ca_slack", "status": "ACTIVE"}},
    )
    monkeypatch.setattr(
        composio_service,
        "initiate_connection",
        lambda tk: f"https://connect.composio.dev/{tk}",
    )

    client = TestClient(app)
    # Test GET /api/composio/connections
    resp = client.get("/api/composio/connections")
    assert resp.status_code == 200
    assert "slack" in resp.json().get("connections", {})

    # Test GET /api/composio/toolkits
    resp = client.get("/api/composio/toolkits")
    assert resp.status_code == 200
    toolkits = {t["slug"]: t for t in resp.json().get("toolkits", [])}
    assert toolkits["slack"]["connected"] is True
    assert toolkits["gmail"]["connected"] is False

    # Test POST /api/composio/toolkits/{toolkit}/connect
    resp = client.post("/api/composio/toolkits/gmail/connect")
    assert resp.status_code == 200
    assert resp.json()["redirect_url"] == "https://connect.composio.dev/gmail"


def test_sanitize_composio_key():
    from backend.mcp.composio_service import sanitize_composio_key

    assert sanitize_composio_key("  uak_abc123  ") == "uak_abc123"
    assert sanitize_composio_key('"uak_abc123"') == "uak_abc123"
    assert sanitize_composio_key("'uak_abc123'") == "uak_abc123"
    assert sanitize_composio_key('export COMPOSIO_API_KEY="uak_abc123"') == "uak_abc123"
    assert sanitize_composio_key("COMPOSIO_USER_API_KEY=uak_abc123") == "uak_abc123"
    assert sanitize_composio_key("Bearer uak_abc123") == "uak_abc123"
    assert sanitize_composio_key("") == ""
    assert sanitize_composio_key(None) == ""


def test_validate_api_key_user_key_initialization(monkeypatch):
    service = ComposioService()

    recorded_kwargs = []

    class DummyClient:
        class toolkits:
            @staticmethod
            def list():
                return []

    def mock_composio(**kwargs):
        recorded_kwargs.append(kwargs)
        return DummyClient()

    monkeypatch.setattr("composio.Composio", mock_composio)

    valid, err = service.validate_api_key(' "uak_secret_12345" ')
    assert valid is True
    assert err is None
    assert len(recorded_kwargs) == 1
    assert recorded_kwargs[0] == {"disable_api_key": True, "user_api_key": "uak_secret_12345"}


def test_validate_api_key_fallback_on_401(monkeypatch):
    service = ComposioService()

    attempts = []

    class DummyClient:
        class toolkits:
            @staticmethod
            def list():
                return []

    def mock_composio(**kwargs):
        attempts.append(kwargs)
        if "api_key" in kwargs:
            from composio_client import APIStatusError
            import httpx
            req = httpx.Request("GET", "https://backend.composio.dev/api/v3.1/toolkits")
            resp = httpx.Response(401, request=req, json={"error": {"message": "Invalid API key"}})
            raise APIStatusError("401 Unauthorized", response=resp, body={"error": {"message": "Invalid API key"}})
        return DummyClient()

    monkeypatch.setattr("composio.Composio", mock_composio)

    # Key without uak_ prefix: first attempts api_key, gets 401, then falls back to user_api_key
    valid, err = service.validate_api_key("custom_key_without_prefix")
    assert valid is True
    assert err is None
    assert len(attempts) == 2
    assert attempts[0] == {"api_key": "custom_key_without_prefix"}
    assert attempts[1] == {"disable_api_key": True, "user_api_key": "custom_key_without_prefix"}


def test_get_mcp_config_preserves_user_api_key_header():
    service = ComposioService()
    service.set_api_key("uak_test_user_key")

    mock_mcp = MagicMock()
    mock_mcp.url = "https://mcp.composio.dev/session_123"
    mock_mcp.headers = {"x-user-api-key": "uak_test_user_key"}

    mock_session = MagicMock()
    mock_session.session_id = "session_123"
    mock_session.mcp = mock_mcp

    mock_composio = MagicMock()
    mock_composio.sessions.create.return_value = mock_session

    with patch.object(service, "_get_client", return_value=mock_composio):
        config = service.get_mcp_config()
        assert config is not None
        # Does NOT add conflicting x-api-key header
        assert config["headers"] == {"x-user-api-key": "uak_test_user_key"}


def test_composio_browser_login_start_and_poll(monkeypatch):
    from backend.mcp.composio_service import ComposioService

    service = ComposioService()

    # Mock create-session
    class MockCreateResp:
        status_code = 201

        def json(self):
            return {
                "id": "session_test_123",
                "code": "AB12CD",
                "expiresAt": "2026-10-11T12:00:00Z",
                "status": "pending",
            }

    # Mock get-session pending and linked
    class MockPollPendingResp:
        status_code = 200

        def json(self):
            return {"id": "session_test_123", "status": "pending", "api_key": None}

    class MockPollLinkedResp:
        status_code = 200

        def json(self):
            return {"id": "session_test_123", "status": "linked", "api_key": "uak_test_secret"}

    import httpx

    monkeypatch.setattr(httpx, "post", lambda url, **kwargs: MockCreateResp())
    login_info = service.start_browser_login()
    assert login_info["session_id"] == "session_test_123"
    assert login_info["code"] == "AB12CD"
    assert "cliKey=session_test_123" in login_info["login_url"]

    # Poll pending
    monkeypatch.setattr(httpx, "get", lambda url, **kwargs: MockPollPendingResp())
    poll_res = service.poll_browser_login("session_test_123")
    assert poll_res["status"] == "pending"

    # Poll linked
    monkeypatch.setattr(httpx, "get", lambda url, **kwargs: MockPollLinkedResp())
    poll_res = service.poll_browser_login("session_test_123")
    assert poll_res["status"] == "linked"
    assert poll_res["configured"] is True
    assert service.get_api_key() == "uak_test_secret"


def test_api_composio_browser_login(monkeypatch):
    from starlette.testclient import TestClient
    from backend.api.main import app
    from backend.mcp.composio_service import composio_service

    monkeypatch.setattr(
        composio_service,
        "start_browser_login",
        lambda: {
            "session_id": "sess_abc",
            "code": "XYZ123",
            "login_url": "https://dashboard.composio.dev/?cliKey=sess_abc",
        },
    )
    monkeypatch.setattr(
        composio_service,
        "poll_browser_login",
        lambda session_id: {
            "status": "linked",
            "configured": True,
            "session_id": session_id,
        },
    )

    client = TestClient(app)

    # Test POST /api/composio/login/start
    resp = client.post("/api/composio/login/start")
    assert resp.status_code == 200
    data = resp.json()
    assert data["session_id"] == "sess_abc"
    assert data["code"] == "XYZ123"
    assert "https://dashboard.composio.dev/?cliKey=sess_abc" == data["login_url"]

    # Test GET /api/composio/login/poll/{session_id}
    resp = client.get("/api/composio/login/poll/sess_abc")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "linked"
    assert data["configured"] is True


def test_set_api_key_overrides_stale_env_var(monkeypatch):
    monkeypatch.setenv("COMPOSIO_API_KEY", "ak_stale_revoked")
    service = ComposioService()
    assert service.get_api_key() == "ak_stale_revoked"

    assert service.set_api_key("ak_fresh_valid") is True
    assert service.get_api_key() == "ak_fresh_valid"


def test_auth_headers_respect_key_modes():
    service = ComposioService()

    service.set_api_key("ak_project_123")
    assert service._auth_headers() == {"x-api-key": "ak_project_123"}

    service.set_api_key("uak_user_123")
    assert service._auth_headers() == {"x-user-api-key": "uak_user_123"}

    service.set_api_key("oak_org_123")
    assert service._auth_headers() == {"x-user-api-key": "oak_org_123"}

    service.set_api_key("ck_consumer_123")
    assert service._auth_headers() == {}


def test_initiate_connection_consumer_key_uses_connect_mcp(monkeypatch):
    service = ComposioService()
    service.set_api_key("ck_consumer_123")

    captured = {}

    class DummyResponse:
        status_code = 200
        text = 'data: {"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{\\"redirect_url\\":\\"https://connect.composio.dev/link/ln_123\\"}"}]}}'

    def fake_post(url, headers=None, json=None, timeout=None):
        captured["url"] = url
        captured["headers"] = headers
        captured["json"] = json
        return DummyResponse()

    import httpx
    monkeypatch.setattr(httpx, "post", fake_post)

    url = service.initiate_connection("googledrive")
    assert url == "https://connect.composio.dev/link/ln_123"
    assert captured["url"] == "https://connect.composio.dev/mcp"
    assert captured["headers"]["x-consumer-api-key"] == "ck_consumer_123"
    assert captured["json"]["method"] == "tools/call"
    assert captured["json"]["params"]["name"] == "COMPOSIO_MANAGE_CONNECTIONS"
    assert captured["json"]["params"]["arguments"] == {"toolkits": [{"name": "googledrive", "action": "add"}]}


def test_get_connected_services_state_falls_back_to_project_accounts(monkeypatch):
    service = ComposioService()
    service.set_api_key("ak_project_123")

    calls = []

    class DummyResp:
        def __init__(self, items):
            self.status_code = 200
            self._items = items

        def json(self):
            return {"items": self._items}

    def fake_get(url, headers=None, params=None, timeout=None):
        calls.append(dict(params or {}))
        if "user_ids" in (params or {}):
            return DummyResp([])
        return DummyResp([
            {
                "id": "ca_gd_1",
                "status": "ACTIVE",
                "toolkit": {"slug": "googledrive"},
                "alias": "wayne@example.com",
            }
        ])

    import httpx
    monkeypatch.setattr(httpx, "get", fake_get)

    state = service.get_connected_services_state()
    assert len(calls) == 2
    assert "user_ids" in calls[0]
    assert "user_ids" not in calls[1]
    assert state["services"]["googledrive"]["connected"] is True
    assert state["services"]["googledrive"]["accounts"][0]["alias"] == "wayne@example.com"


def test_get_connected_services_state_merges_when_user_has_only_initiated(monkeypatch):
    service = ComposioService()
    service.set_api_key("ak_project_123")

    class DummyResp:
        def __init__(self, items):
            self.status_code = 200
            self._items = items

        def json(self):
            return {"items": self._items}

    def fake_get(url, headers=None, params=None, timeout=None):
        if "user_ids" in (params or {}):
            return DummyResp([
                {
                    "id": "ca_init",
                    "status": "INITIATED",
                    "toolkit": {"slug": "googledrive"},
                }
            ])
        return DummyResp([
            {
                "id": "ca_active",
                "status": "ACTIVE",
                "toolkit": {"slug": "googledrive"},
                "alias": "drive@example.com",
            }
        ])

    import httpx
    monkeypatch.setattr(httpx, "get", fake_get)

    state = service.get_connected_services_state()
    assert state["services"]["googledrive"]["connected"] is True
    assert state["services"]["googledrive"]["status"] == "ACTIVE"


def test_consumer_key_authorize_and_status_probe(monkeypatch):
    service = ComposioService()
    service.set_api_key("ck_consumer_123")

    class DummyResponse:
        def __init__(self, text):
            self.status_code = 200
            self.text = text

        def json(self):
            return {}

    def fake_post(url, headers=None, json=None, timeout=None):
        name = (json or {}).get("params", {}).get("name")
        args = (json or {}).get("params", {}).get("arguments", {})
        if name == "COMPOSIO_MANAGE_CONNECTIONS":
            toolkits = args.get("toolkits") or []
            if toolkits and isinstance(toolkits[0], dict) and toolkits[0].get("action") == "list":
                return DummyResponse(
                    'data: {"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{\\"successful\\":true,\\"data\\":{\\"results\\":{\\"googledrive\\":{\\"toolkit\\":\\"googledrive\\",\\"status\\":\\"active\\",\\"accounts\\":[{\\"id\\":\\"googledrive_acc1\\",\\"status\\":\\"active\\",\\"is_default\\":true,\\"user_info\\":{\\"user\\":{\\"emailAddress\\":\\"user@example.com\\"}}}]}}}}"}]}}'
                )
            return DummyResponse(
                'data: {"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{\\"redirect_url\\":\\"https://connect.composio.dev/link/ln_ck\\"}"}]}}'
            )
        return DummyResponse("{}")

    import httpx
    monkeypatch.setattr(httpx, "post", fake_post)

    auth = service.authorize_service("googledrive")
    assert auth == {"url": "https://connect.composio.dev/link/ln_ck"}

    state = service.get_connected_services_state()
    assert state["services"]["googledrive"]["connected"] is True
    assert state["services"]["googledrive"]["status"] == "ACTIVE"
    assert state["services"]["googledrive"]["accounts"][0]["email"] == "user@example.com"


@pytest.mark.asyncio
async def test_consumer_execute_tool_selects_account_on_multi_account(monkeypatch):
    service = ComposioService()
    service.set_api_key("ck_consumer_123")

    calls = []

    async def fake_mcp_async(key, method, params, timeout=20.0):
        calls.append(params)
        tool_item = params["arguments"]["tools"][0]
        if "account" not in tool_item:
            return {
                "result": {
                    "content": [
                        {
                            "type": "text",
                            "text": json.dumps(
                                {
                                    "successful": False,
                                    "data": {
                                        "results": [
                                            {
                                                "error": 'Multiple googledrive accounts connected. Specify which account to use via the \'account\' field:\n- "googledrive_acc1"\n- "googledrive_acc2"'
                                            }
                                        ]
                                    },
                                }
                            ),
                        }
                    ]
                }
            }
        return {
            "result": {
                "content": [
                    {
                        "type": "text",
                        "text": json.dumps(
                            {
                                "successful": True,
                                "data": {
                                    "results": [
                                        {
                                            "response": {
                                                "successful": True,
                                                "data": {"files": [{"id": "folder_1"}]},
                                            }
                                        }
                                    ]
                                },
                            }
                        ),
                    }
                ]
            }
        }

    monkeypatch.setattr(service, "_fetch_consumer_connections", lambda *a, **kw: {})
    monkeypatch.setattr(service, "_mcp_call_consumer_async", fake_mcp_async)

    out = await service.execute_tool("GOOGLEDRIVE_FIND_FILE", {"q": "trashed = false"})
    assert out == {"files": [{"id": "folder_1"}]}
    assert len(calls) == 2
    assert calls[1]["arguments"]["tools"][0]["account"] == "googledrive_acc1"




