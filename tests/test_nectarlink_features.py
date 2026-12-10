import asyncio
import shutil
import subprocess

import pytest

from backend.nectarlink.features import FEATURES, FeatureError, FeatureService


class FakeService:
    def __init__(self):
        self.args = None

    async def _run(self, *args, timeout=15):
        self.args = (args, timeout)
        return "ok"


def test_catalog_has_unique_static_ids_and_safe_bounds():
    ids = [feature.id for feature in FEATURES]
    assert len(ids) == len(set(ids))
    assert all(feature.timeout <= 30 for feature in FEATURES)
    assert not {"demo", "incoming-call", "mcp", "do", "actions"} & set(ids)


def test_build_args_is_positional_and_never_parses_user_flags():
    service = FeatureService(FakeService())
    assert service.build_args("paired-device", "open", {"target": "https://example.test/a --help"}) == ["open", "paired-device", "https://example.test/a --help"]
    with pytest.raises(FeatureError):
        service.build_args("paired-device", "wake", {"--data-dir": "/tmp"})
    with pytest.raises(FeatureError):
        service.build_args("../secret", "wake", {})


def test_typed_validation_select_required_and_managed_upload():
    service = FeatureService(FakeService())
    with pytest.raises(FeatureError):
        service.build_args("device", "media", {"action": "shell"})
    with pytest.raises(FeatureError):
        service.build_args("device", "media", {})
    with pytest.raises(FeatureError):
        service.build_args("device", "send", {"file": "/etc/passwd"})
    assert service.build_args("device", "send", {"file": "upload:token-123"}) == ["send", "device", "upload:token-123"]


@pytest.mark.asyncio
async def test_execution_calls_shared_runner_and_bounds_result():
    fake = FakeService()
    result = await FeatureService(fake).execute("device", "wake")
    assert result == {"feature": "wake", "output": "ok", "truncated": False}
    assert fake.args == (("wake", "device"), 15.0)


@pytest.mark.parametrize("feature", FEATURES, ids=lambda f: f.id)
def test_catalog_commands_are_known_to_native_cli_help(feature):
    binary = shutil.which("nectarlink") or "resources/bin/nectarlink"
    try:
        result = subprocess.run([binary, "help", *feature.command], capture_output=True, text=True, timeout=3)
    except FileNotFoundError:
        pytest.skip("NectarLink CLI binary is not installed")
    assert result.returncode == 0, (feature.id, result.stderr)
