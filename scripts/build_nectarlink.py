#!/usr/bin/env python3
"""Build the pinned NectarLink CLI and stage it with its license notices."""

from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request

COMMIT = "97e1d32ccbe39814514a5658be7ea4d748fd4c2c"
ARCHIVE_SHA256 = "32c2e95469e00374f96a9a5f7f3af555e4e9322756275eb79c1d524f4d8de42f"
ARCHIVE_URL = f"https://github.com/thtbee/nectarlink/archive/{COMMIT}.tar.gz"
UPSTREAM = "https://github.com/thtbee/nectarlink"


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
        exe = "nectarlink.exe" if os.name == "nt" else "nectarlink"
        binary = tree / "target" / "release" / exe
        if not binary.is_file():
            raise RuntimeError(f"Cargo did not produce {binary}")
        (destination / "bin").mkdir(parents=True, exist_ok=True)
        staged = destination / "bin" / exe
        shutil.copy2(binary, staged)
        licensing = destination / "nectarlink"
        (licensing / "LICENSES").mkdir(parents=True, exist_ok=True)
        for rel in ("LICENSE", "LICENSES/GPL-3.0-or-later.txt",
                    "LICENSES/APP-STORE-EXCEPTION.md", "LICENSES/MPL-2.0.txt",
                    "TRADEMARKS.md"):
            shutil.copy2(tree / rel, licensing / rel)
        (licensing / "PROVENANCE.md").write_text(
            f"""# NectarLink CLI provenance

The bundled CLI was built from [{COMMIT}]({UPSTREAM}/tree/{COMMIT}) in
[{UPSTREAM}]({UPSTREAM}). Source archive: {ARCHIVE_URL}

Archive SHA-256: `{ARCHIVE_SHA256}`. Build: `cargo build --locked --release -p nectarlink-cli`.

The CLI is GPL-3.0-or-later with the upstream App Store additional permission;
the core library is MPL-2.0. The upstream license and trademark notices are
included here. NectarLink's name and logo are trademarks; this package does
not imply endorsement. See the linked source for corresponding source.
"""
        )
    return destination / "bin" / ("nectarlink.exe" if os.name == "nt" else "nectarlink")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--cargo", default="cargo")
    args = parser.parse_args()
    print(build(args.root.resolve(), args.cargo))
