import importlib.util
from pathlib import Path

import pytest


MODULE_PATH = Path(__file__).parents[1] / "scripts" / "build_nectarlink.py"
SPEC = importlib.util.spec_from_file_location("build_nectarlink", MODULE_PATH)
builder = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(builder)


def test_rejects_unexpected_archive_hash(tmp_path, monkeypatch):
    archive = tmp_path / "bad.tar.gz"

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
