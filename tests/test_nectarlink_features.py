import asyncio
import shutil
import subprocess

import pytest

from backend.nectarlink.features import FEATURES, FeatureError, FeatureService


class FakeService:
    async def _run(self, *args, timeout=15):
        self.call = (args, timeout)
        return "ok"


def test_catalog_matches_frontend_contract_and_states_limits():
    catalog = FeatureService(FakeService()).catalog()
    assert set(catalog) == {"features", "limitations"}
    assert catalog["limitations"]
    assert len(catalog["features"]) == len(FEATURES)
    assert len({f["id"] for f in catalog["features"]}) == len(FEATURES)
    for feature in catalog["features"]:
        assert set(feature) == {"id", "label", "category", "description", "fields", "risk", "device_required"}
        assert feature["risk"] in {"read", "write"}
        assert all(field["type"] in {"text", "textarea", "select", "integer", "boolean", "file"} for field in feature["fields"])
        assert all(set(field) == {"name", "label", "type", "required", "options"} for field in feature["fields"])


def test_argument_validation_rejects_shell_flags_and_bad_values():
    service = FeatureService(FakeService())
    args, _ = service.build_args("paired-device", "open", {"url": "https://example.test/a --help"})
    assert args == ["open", "paired-device", "https://example.test/a --help"]
    with pytest.raises(FeatureError):
        service.build_args("paired-device", "caps", {"unexpected": "value"})
    with pytest.raises(FeatureError):
        service.build_args("../secret", "open", {"url": "https://example.test"})
    with pytest.raises(FeatureError):
        service.build_args("device", "deck", {"action": "press"})


@pytest.mark.asyncio
async def test_execute_uses_shared_runner_and_returns_bounded_string():
    fake = FakeService()
    service = FeatureService(fake)
    assert await service.execute("caps", "device") == "ok"
    assert fake.call == (("caps", "device"), 15)


@pytest.mark.parametrize("feature", FEATURES, ids=lambda f: f.id)
def test_catalog_commands_are_supported_by_native_cli(feature):
    binary = shutil.which("nectarlink") or "resources/bin/nectarlink"
    try:
        result = subprocess.run([binary, "help", feature.id], capture_output=True, text=True, timeout=3)
    except FileNotFoundError:
        pytest.skip("NectarLink CLI binary is not installed")
    assert result.returncode == 0, (feature.id, result.stderr)


def test_positional_templates_match_native_examples():
    service = FeatureService(FakeService())
    cases = {
        ("toggle", {"name": "files", "value": "off"}): ["toggle", "dev", "files", "off"],
        ("toggles", {"setting": "wifi", "value": "off"}): ["toggles", "dev", "set", "wifi", "off"],
        ("deck", {"action": "press", "value": "tile"}): ["deck", "dev", "press", "tile"],
        ("send", {"file": "0" * 32 + "-report.txt", "open": True}):
            ["send", "dev", "0" * 32 + "-report.txt", "--open"],
    }
    for (feature, params), expected in cases.items():
        assert service.build_args("dev", feature, params)[0] == expected


@pytest.mark.asyncio
async def test_send_resolves_phonefiles_token_before_execution():
    fake = FakeService()
    service = FeatureService(fake, resolve_upload=lambda token: "/managed/uploads/" + token)
    token = "0" * 32 + "-report.txt"
    assert await service.execute("send", "dev", {"file": token}) == "ok"
    assert fake.call[0] == ("send", "dev", "/managed/uploads/" + token)
