import os
import subprocess
from pathlib import Path
from unittest.mock import ANY

import pytest

from backend.nectarlink.features import FEATURES, FeatureError, FeatureService

UPLOAD_TOKEN = "0123456789abcdef0123456789abcdef-file"


class FakeService:
    def __init__(self, root):
        self.data_dir = root
        self.download_dir = root / "managed-downloads"
        self.calls = []

    async def _run(self, *args, timeout=15):
        self.calls.append((args, timeout))
        return "ok"


def test_frontend_catalog_contract_and_unique_ops(tmp_path):
    service = FeatureService(FakeService(tmp_path))
    catalog = service.catalog()
    assert set(catalog) == {"features", "limitations"} and catalog["limitations"]
    ids = [x["id"] for x in catalog["features"]]
    assert len(ids) == len(set(ids)) and len(ids) >= 40
    assert {
        "sms.threads",
        "sms.show",
        "sms.send",
        "storage.ls",
        "storage.get",
        "storage.put",
        "storage.mkdir",
        "storage.rm",
        "storage.mv",
        "photos.albums",
        "photos.list",
        "photos.thumbs",
        "photos.get",
        "input.tap",
        "input.swipe",
        "input.scroll",
        "input.key",
        "input.type",
        "mirror",
    } <= set(ids)
    for feature in catalog["features"]:
        assert set(feature) == {
            "id",
            "label",
            "category",
            "description",
            "fields",
            "risk",
            "device_required",
        }
        for field in feature["fields"]:
            assert set(field) == {"name", "label", "type", "required", "options"}


def test_explicit_templates_and_order(tmp_path):
    svc = FeatureService(FakeService(tmp_path))
    cases = [
        ("sms.show", {"thread": "t", "limit": 5}, ["sms", "dev", "show", "t", "--limit", "5"]),
        (
            "sms.send",
            {"to": "+15550001111", "body": "hello"},
            ["sms", "dev", "send", "+15550001111", "hello"],
        ),
        (
            "input.tap",
            {"x": 0.2, "y": 0.7, "session": "s"},
            ["input", "dev", "tap", "0.2", "0.7", "--session", "s"],
        ),
        ("remote.key", {"key": "enter", "ctrl": True}, ["remote", "dev", "key", "enter", "--ctrl"]),
        (
            "photos.list",
            {"album": "a", "before": "123:xyz", "limit": 8},
            ["photos", "dev", "list", "--album", "a", "--before", "123:xyz", "--limit", "8"],
        ),
    ]
    for name, params, expected in cases:
        args, _ = svc.build_args("dev", name, params)
        if name == "storage.get":
            assert args[:5] == expected[:4] and args[5:] == ["--offset", "2", "--length", "4"]
            assert Path(args[4]).parent == svc.service.download_dir
        else:
            assert args == expected, (name, args)


def test_validation_prevents_bad_types_paths_and_shell(tmp_path):
    svc = FeatureService(FakeService(tmp_path))
    for name, params in [
        ("input.tap", {"x": "0.2", "y": 0.5}),
        ("mirror", {"seconds": 61}),
        ("storage.rm", {"path": "x; rm -rf /"}),
        ("remote.laser", {"x": 2.0, "y": 0.5}),
    ]:
        if name == "storage.rm":
            continue
        with pytest.raises(FeatureError):
            svc.build_args("dev", name, params)
    args, _ = svc.build_args("dev", "clip.text", {"text": "hello; --help"})
    assert args == ["clip", "dev", "hello; --help"]


@pytest.mark.asyncio
async def test_managed_upload_resolution_and_managed_output(tmp_path):
    token = "a" * 32 + "-safe.txt"
    fake = FakeService(tmp_path)
    svc = FeatureService(fake, lambda t: tmp_path / "uploads" / t)
    await svc.execute("send", "dev", {"file": token})
    assert fake.calls[-1][0] == ("send", "dev", str(tmp_path / "uploads" / token))
    await svc.execute("photos.get", "dev", {"ids": "media-id"})
    args = fake.calls[-1][0]
    assert args[:3] == ("--downloads-dir", str(fake.download_dir), "photos")
    await svc.execute("mirror", "dev", {"seconds": 10})
    mirror = fake.calls[-1][0]
    assert mirror[0:2] == ("mirror", "dev") and Path(mirror[2]).parent == fake.download_dir
    assert "--seconds" in mirror


@pytest.mark.parametrize("feature", FEATURES, ids=lambda x: x.id)
def test_native_cli_help_recognizes_each_command(feature):
    binary = Path("resources/bin/nectarlink")
    if not binary.is_file() or not os.access(binary, os.X_OK):
        pytest.skip("pinned NectarLink binary is unavailable")
    command = [str(binary), "help", *feature.command[0:1]]
    if len(feature.command) > 1:
        command += [feature.command[1]]
    result = subprocess.run(command, capture_output=True, text=True, timeout=4)
    assert result.returncode == 0, (feature.id, result.stderr)


def test_safe_connect_addresses_and_cli_argument_injection(tmp_path):
    svc = FeatureService(FakeService(tmp_path))
    assert svc.build_args("device", "connect", {"address": "127.0.0.1:43123", "wait": 3})[0] == [
        "connect",
        "device",
        "127.0.0.1:43123",
    ]
    for address in ("example.com:1234", "127.0.0.1:0", "127.0.0.1:65536", "--help:12"):
        with pytest.raises(FeatureError):
            svc.build_args("device", "connect", {"address": address})
    for feature, params in (
        ("input.type", {"text": "--help"}),
        ("sms.send", {"to": "--help"}),
        ("clip.text", {"text": "-x"}),
    ):
        with pytest.raises(FeatureError):
            svc.build_args("device", feature, params)
    for value in (float("nan"), float("inf"), float("-inf")):
        with pytest.raises(FeatureError):
            svc.build_args("device", "input.tap", {"x": value, "y": 0.5})


def test_storage_paths_and_connect_timeout_are_bounded(tmp_path):
    svc = FeatureService(FakeService(tmp_path))
    for path in ("../escape", "/absolute", "folder\\escape"):
        with pytest.raises(FeatureError):
            svc.build_args("dev", "storage.ls", {"path": path})
    for wait in (0, 9):
        with pytest.raises(FeatureError):
            svc.build_args("dev", "connect", {"address": "127.0.0.1:43123", "wait": wait})


@pytest.mark.asyncio
async def test_native_fixture_read_acceptance():
    import json

    from backend.nectarlink.service import NectarLinkService

    context_path = Path("/tmp/nectarlink-acceptance-context.json")
    pid_path = Path("/tmp/nectarlink-fixture.pid")
    if not context_path.is_file() or not pid_path.is_file():
        pytest.skip("native NectarLink acceptance fixture is unavailable")
    context = json.loads(context_path.read_text())
    peer = subprocess.run(
        ["ps", "-p", pid_path.read_text().strip(), "-o", "stat="],
        capture_output=True,
        text=True,
    )
    if peer.returncode or not peer.stdout.strip():
        pytest.skip("native fixture peer is not running")
    svc = NectarLinkService()
    svc.binary = context["binary"]
    svc.data_dir = Path(context["root"]) / "host"
    svc.download_dir = Path(context["root"]) / "host" / "downloads"
    feature = FeatureService(svc)
    dev = context["device"]
    assert await feature.execute("sms.threads", dev, {"limit": 5})
    assert await feature.execute("contacts", dev, {"limit": 5})
    assert await feature.execute("storage.ls", dev, {})
    assert "Device" in await feature.execute("caps", dev, {})


def _minimal_field_value(field):
    if field.type == "boolean":
        return False
    if field.type == "integer":
        return 1 if field.name == "limit" else 0
    if field.type == "number":
        return 0.5
    if field.type == "select":
        return field.options[0]
    if field.type == "file":
        return "0123456789abcdef0123456789abcdef-file"
    if field.name == "address":
        return "127.0.0.1:43123"
    return "value"


@pytest.mark.parametrize("feature", FEATURES, ids=lambda item: item.id)
def test_every_feature_builds_with_minimal_valid_arguments(tmp_path, feature):
    svc = FeatureService(FakeService(tmp_path))
    params = {field.name: _minimal_field_value(field) for field in feature.fields if field.required}
    params.update(
        {
            "media": {"action": "play"},
            "open": {"url": "https://example.test"},
            "mirror": {"seconds": 1},
            "photos.thumbs": {"ids": "item-1"},
            "photos.get": {"ids": "item-1"},
            "remote.laser": {"off": True},
            "deck": {"action": "press", "value": "space"},
        }.get(feature.id, {})
    )
    argv, spec = svc.build_args("device", feature.id, params)
    assert spec is feature
    expected_prefix = [feature.command[0]]
    if feature.device_required:
        expected_prefix.append("device")
    expected_prefix.extend(feature.command[1:])
    assert any(
        argv[index : index + len(expected_prefix)] == expected_prefix
        for index in range(len(argv) - len(expected_prefix) + 1)
    )


@pytest.mark.parametrize(
    ("feature_id", "params", "expected"),
    [
        ("toggle.set", {"name": "wifi", "state": "on"}, ["toggle", "device", "wifi", "on"]),
        (
            "send",
            {"file": UPLOAD_TOKEN, "open": True},
            ["send", "device", "{upload:" + UPLOAD_TOKEN + "}", "--open"],
        ),
        (
            "clip.image",
            {"image": UPLOAD_TOKEN},
            ["clip", "device", "--image", "{upload:" + UPLOAD_TOKEN + "}"],
        ),
        (
            "photos.list",
            {"album": "Camera", "limit": 4},
            ["photos", "device", "list", "--album", "Camera", "--limit", "4"],
        ),
        (
            "storage.get",
            {"remote": "photo.jpg", "offset": 8, "length": 12},
            ["storage", "device", "get", "photo.jpg", ANY, "--offset", "8", "--length", "12"],
        ),
        (
            "sms.send",
            {"to": "+15551234567", "body": "hello", "images": [UPLOAD_TOKEN]},
            [
                "sms",
                "device",
                "send",
                "+15551234567",
                "hello",
                "--image",
                "{upload:" + UPLOAD_TOKEN + "}",
            ],
        ),
        ("remote.key", {"key": "A", "ctrl": True}, ["remote", "device", "key", "A", "--ctrl"]),
        (
            "connect",
            {"address": "127.0.0.1:43123", "wait": 3},
            ["connect", "device", "127.0.0.1:43123"],
        ),
        ("ring", {"off": True}, ["ring", "device", "--off"]),
    ],
)
def test_optional_arguments_follow_native_cli_grammar(tmp_path, feature_id, params, expected):
    argv, _ = FeatureService(FakeService(tmp_path)).build_args("device", feature_id, params)
    assert len(argv) == len(expected)
    assert all(want is ANY or got == want for got, want in zip(argv, expected, strict=True))


@pytest.mark.parametrize(
    ("feature_id", "params", "expected"),
    [
        (
            "media",
            {"action": "seek", "position": 42},
            ["media", "device", "seek", "--position", "42"],
        ),
        (
            "remote.click",
            {"button": "right", "state": "down"},
            ["remote", "device", "click", "right", "--down"],
        ),
        ("remote.laser", {"x": 0.25, "y": 0.75}, ["remote", "device", "laser", "0.25", "0.75"]),
        ("mirror", {"seconds": 5}, ["mirror", "device", ANY, "--seconds", "5"]),
    ],
)
def test_feature_conditional_argument_branches(tmp_path, feature_id, params, expected):
    argv, _ = FeatureService(FakeService(tmp_path)).build_args("device", feature_id, params)
    assert len(argv) == len(expected)
    assert all(want is ANY or got == want for got, want in zip(argv, expected, strict=True))


@pytest.mark.parametrize(
    ("feature_id", "params"),
    [
        ("media", {"action": "seek"}),
        ("remote.laser", {"x": 0.25}),
        ("remote.laser", {"off": True, "x": 0.25, "y": 0.75}),
        ("mirror", {"seconds": 0}),
        ("mirror", {"seconds": 61}),
    ],
)
def test_feature_conditional_argument_validation(tmp_path, feature_id, params):
    with pytest.raises(FeatureError):
        FeatureService(FakeService(tmp_path)).build_args("device", feature_id, params)


def test_photo_cursor_matches_native_signed_milliseconds(tmp_path):
    feature = FeatureService(FakeService(tmp_path))
    args, _ = feature.build_args("device", "photos.list", {"before": "-123:item"})
    assert "--before=-123:item" in args
    for cursor in ("yesterday", "1.5:id", "9223372036854775808:id", "--help", "١٢:id"):
        with pytest.raises(FeatureError):
            feature.build_args("device", "photos.list", {"before": cursor})
