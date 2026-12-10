import hashlib
import importlib.util
from pathlib import Path

import pytest

MODULE_PATH = Path(__file__).parents[1] / "scripts" / "build_nectarlink.py"
SPEC = importlib.util.spec_from_file_location("build_nectarlink", MODULE_PATH)
builder = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(builder)


def test_rejects_unexpected_archive_hash(tmp_path, monkeypatch):

    def download(_url, path):
        Path(path).write_bytes(b"not the pinned source")

    monkeypatch.setattr(builder.urllib.request, "urlretrieve", download)
    with pytest.raises(RuntimeError, match="SHA-256 mismatch"):
        builder.build(tmp_path)
    assert not (tmp_path / "resources").exists()


def test_pin_is_full_commit_and_archive_digest():
    assert len(builder.COMMIT) == 40
    assert len(builder.ARCHIVE_SHA256) == 64
    assert all(char in "0123456789abcdef" for char in builder.ARCHIVE_SHA256)


def test_check_reports_missing_binary_and_notices(tmp_path):
    with pytest.raises(RuntimeError, match="Run `python3 scripts/build_nectarlink.py`"):
        builder.check(tmp_path)


def test_check_validates_staged_binary_and_all_notices(tmp_path, monkeypatch):
    binary = tmp_path / "resources" / "bin" / "nectarlink"
    notices = binary.parent / builder.NOTICES
    binary.parent.mkdir(parents=True)
    binary.write_text("binary")
    for name in builder.REQUIRED_NOTICES:
        path = notices / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("source/license")

    source_archive = notices / f"source-{builder.COMMIT}.tar.gz"
    source_archive.write_bytes(b"exact pinned archive test bytes")
    monkeypatch.setattr(
        builder, "ARCHIVE_SHA256", hashlib.sha256(source_archive.read_bytes()).hexdigest()
    )

    class Result:
        stdout = "nectarlink 0.1.6\n"

    monkeypatch.setattr(builder.subprocess, "run", lambda *args, **kwargs: Result())
    builder.check(tmp_path)


def test_build_uses_cargo_reported_target_directory(tmp_path, monkeypatch):
    import hashlib
    import io
    import json
    import tarfile
    from types import SimpleNamespace

    archive = tmp_path / "fixture.tar.gz"
    with tarfile.open(archive, "w:gz") as package:
        for name in ("LICENSE", "TRADEMARKS.md", "LICENSES/notice.txt"):
            content = b"fixture notice"
            entry = tarfile.TarInfo(f"source/{name}")
            entry.size = len(content)
            package.addfile(entry, io.BytesIO(content))
    monkeypatch.setattr(builder, "ARCHIVE_SHA256", hashlib.sha256(archive.read_bytes()).hexdigest())
    monkeypatch.setattr(
        builder.urllib.request,
        "urlretrieve",
        lambda _url, path: Path(path).write_bytes(archive.read_bytes()),
    )
    target = tmp_path / "shared-target"
    binary = target / "release" / builder.EXECUTABLE
    binary.parent.mkdir(parents=True)
    binary.write_bytes(b"native fixture")

    def run(args, **kwargs):
        if args[1] == "metadata":
            return SimpleNamespace(stdout=json.dumps({"target_directory": str(target)}))
        assert args[1:] == ["build", "--locked", "--release", "-p", "nectarlink-cli"]
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(builder.subprocess, "run", run)
    staged = builder.build(tmp_path / "app")
    assert staged.read_bytes() == b"native fixture"
    assert (staged.parent / builder.NOTICES / "PROVENANCE.md").is_file()
