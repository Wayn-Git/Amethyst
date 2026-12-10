#!/usr/bin/env python3
"""Build the pinned NectarLink CLI and stage it with its license notices."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request
import sys

COMMIT = "97e1d32ccbe39814514a5658be7ea4d748fd4c2c"
ARCHIVE_SHA256 = "32c2e95469e00374f96a9a5f7f3af555e4e9322756275eb79c1d524f4d8de42f"
ARCHIVE_URL = f"https://github.com/thtbee/nectarlink/archive/{COMMIT}.tar.gz"
UPSTREAM = "https://github.com/thtbee/nectarlink"
EXECUTABLE = "nectarlink.exe" if os.name == "nt" else "nectarlink"
NOTICES = "nectarlink-notices"
REQUIRED_NOTICES = (
    "LICENSE",
    "LICENSES/GPL-3.0-or-later.txt",
    "LICENSES/APP-STORE-EXCEPTION.md",
    "LICENSES/MPL-2.0.txt",
    "TRADEMARKS.md",
    "PROVENANCE.md",
    f"source-{COMMIT}.tar.gz",
)


def check(root: Path, executable: str = EXECUTABLE) -> None:
    binary = root / "resources" / "bin" / executable
    notices = root / "resources" / "bin" / NOTICES
    missing = [str(path) for path in (binary, *(notices / name for name in REQUIRED_NOTICES)) if not path.is_file()]
    if missing:
        raise RuntimeError(
            "NectarLink package incomplete; missing " + ", ".join(missing)
            + ". Run `python3 scripts/build_nectarlink.py` (or `python` on Windows) first."
        )
    source_archive = notices / f"source-{COMMIT}.tar.gz"
    digest = hashlib.sha256(source_archive.read_bytes()).hexdigest()
    if digest != ARCHIVE_SHA256:
        raise RuntimeError(
            f"NectarLink source archive checksum mismatch at {source_archive}; "
            "rebuild with `python3 scripts/build_nectarlink.py`."
        )
    try:
        result = subprocess.run(
            [str(binary), "--version"], capture_output=True, text=True, timeout=15, check=True
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise RuntimeError(f"NectarLink binary is not runnable ({binary}): {error}") from error
    if "nectarlink 0.1.6" not in result.stdout.lower():
        raise RuntimeError(
            f"Unexpected NectarLink binary at {binary}; expected version 0.1.6, "
            f"got {result.stdout.strip()!r}. Rebuild with `python3 scripts/build_nectarlink.py`."
        )


def build(root: Path, cargo: str = "cargo") -> Path:
    destination = root / "resources"
    with tempfile.TemporaryDirectory(prefix="nectarlink-build-") as temporary:
        work = Path(temporary)
        archive = work / "source.tar.gz"
        urllib.request.urlretrieve(ARCHIVE_URL, archive)
        digest = hashlib.sha256(archive.read_bytes()).hexdigest()
        if digest != ARCHIVE_SHA256:
            raise RuntimeError(f"NectarLink archive SHA-256 mismatch: {digest}")
        source = work / "source"
        source.mkdir()
        with tarfile.open(archive, "r:gz") as package:
            package.extractall(source, filter="data")
        tree = next(source.iterdir())
        subprocess.run(
            [cargo, "build", "--locked", "--release", "-p", "nectarlink-cli"],
            cwd=tree,
            check=True,
        )
        metadata = subprocess.run(
            [cargo, "metadata", "--format-version=1", "--no-deps"],
            cwd=tree, capture_output=True, text=True, check=True,
        )
        binary = Path(json.loads(metadata.stdout)["target_directory"]) / "release" / EXECUTABLE
        if not binary.is_file():
            raise RuntimeError(f"Cargo did not produce {binary}")
        (destination / "bin").mkdir(parents=True, exist_ok=True)
        staged = destination / "bin" / EXECUTABLE
        shutil.copy2(binary, staged)
        licensing = destination / "bin" / NOTICES
        shutil.copytree(tree / "LICENSES", licensing / "LICENSES", dirs_exist_ok=True)
        for rel in ("LICENSE", "TRADEMARKS.md"):
            shutil.copy2(tree / rel, licensing / rel)
        shutil.copy2(archive, licensing / f"source-{COMMIT}.tar.gz")
        (licensing / "PROVENANCE.md").write_text(
            f"""# NectarLink CLI provenance

The bundled CLI was built from [{COMMIT}]({UPSTREAM}/tree/{COMMIT}) in
[{UPSTREAM}]({UPSTREAM}). Source archive: {ARCHIVE_URL}

Archive SHA-256: `{ARCHIVE_SHA256}`. Build: `cargo build --locked --release -p nectarlink-cli`.

The exact source archive used for this build is included as
`source-{COMMIT}.tar.gz` in this folder.

The CLI is GPL-3.0-or-later with the upstream App Store additional permission;
the core library is MPL-2.0. The upstream license and trademark notices are
included here. NectarLink's name and logo are trademarks; this package does
not imply endorsement. See the linked source for corresponding source.
"""
        )
    return destination / "bin" / EXECUTABLE


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--cargo", default="cargo")
    parser.add_argument("--check", action="store_true", help="validate the staged binary and notices without compiling")
    args = parser.parse_args()
    try:
        if args.check:
            check(args.root.resolve())
            print("NectarLink binary and source notices are ready.")
        else:
            print(build(args.root.resolve(), args.cargo))
    except (RuntimeError, subprocess.CalledProcessError) as error:
        print(f"NectarLink build check failed: {error}", file=sys.stderr)
        raise SystemExit(1) from error
