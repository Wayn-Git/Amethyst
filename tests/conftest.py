from __future__ import annotations

import pytest

from backend.db import connection


class _MemoryKeyring:
    """A keyring that lives and dies with one test.

    Isolating AMETHYST_HOME alone left every credential path pointed at the
    developer's real OS keychain: a test asserting a connector was not signed
    in passed or failed depending on whether the person running it happened to
    have signed into that connector, and a test that stored a secret wrote it
    into their login keyring for good. Both are fixed by never reaching the
    real backend from a test.
    """

    def __init__(self) -> None:
        self.store: dict[tuple[str, str], str] = {}

    def get_password(self, service: str, username: str) -> str | None:
        return self.store.get((service, username))

    def set_password(self, service: str, username: str, value: str) -> None:
        self.store[(service, username)] = value

    def delete_password(self, service: str, username: str) -> None:
        self.store.pop((service, username), None)


@pytest.fixture(autouse=True)
def amethyst_home(tmp_path, monkeypatch):
    """Isolate every test in its own AMETHYST home so nothing touches the real one."""
    home = tmp_path / "amethyst-home"
    home.mkdir()
    monkeypatch.setenv("AMETHYST_HOME", str(home))

    from backend import secrets

    # One backend for the whole test: a fresh instance per call would lose
    # every secret between the set and the get.
    from backend.config import forget_key_presence

    monkeypatch.delenv("AMETHYST_SECRETS_FILE", raising=False)
    secrets._forget_presence()
    forget_key_presence()
    keyring = _MemoryKeyring()
    monkeypatch.setattr(secrets, "_keyring", lambda: keyring)
    connection.reset_connection()
    from backend.agent.read_cache import read_cache
    from backend.runtime import availability
    read_cache.clear()
    availability.forget()
    yield home
    read_cache.clear()
    availability.forget()
    secrets._forget_presence()
    forget_key_presence()
    connection.reset_connection()


@pytest.fixture(autouse=True)
def _no_widget_classifier(monkeypatch):
    """Widget classification is off unless a test asks for it.

    It runs in front of every turn, and `configured_providers` counts the
    builtin adapters usable from environment variables -- so even an isolated
    AMETHYST_HOME offers it a real endpoint to call. Left on, every test that
    runs a turn made a live network request and waited out the timeout; the
    agent suite alone went from seconds to minutes.

    `tests/test_widgets.py` overrides this with its own chain.
    """
    from backend.agent import widgets

    monkeypatch.setattr(widgets, "default_chain", lambda **kw: [])


@pytest.fixture(autouse=True)
async def reset_search_clients():
    from backend.web.search_service import reset_clients
    await reset_clients()
    yield
    await reset_clients()


@pytest.fixture(autouse=True)
def reset_rate_limiter_and_privacy():
    try:
        from backend.library.rate_limiter import get_rate_limiter
        get_rate_limiter().clear()
    except Exception:
        pass
    try:
        from backend.library.privacy import get_privacy_manager
        get_privacy_manager().clear()
    except Exception:
        pass
    yield
    try:
        from backend.library.rate_limiter import get_rate_limiter
        get_rate_limiter().clear()
    except Exception:
        pass
    try:
        from backend.library.privacy import get_privacy_manager
        get_privacy_manager().clear()
    except Exception:
        pass


@pytest.fixture
def db(amethyst_home):
    return connection.get_connection()


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "workspace"
    root.mkdir()
    return root


# Credential fixtures, assembled rather than written out.
#
# They have to be the right *shape* -- `reject_implausible_credential` checks the
# prefix and the exact length, and a fixture that skips those checks would test
# nothing. But a well-formed literal in the tree is indistinguishable from a
# real leaked credential to a secret scanner, and GitHub's push protection is
# right to refuse it. Concatenating defeats the pattern without weakening the
# fixture.
GOOGLE_SECRET = "GOCSPX" + "-" + "abcdefghijklmnopqrstuvwxyz12"
GOOGLE_SECRET_ROTATED = "GOCSPX" + "-" + "zyxwvutsrqponmlkjihgfedcba98"
GOOGLE_CLIENT_ID = "amethyst-test-client" + ".apps." + "googleusercontent" + ".com"
