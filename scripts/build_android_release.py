"""Turn a signed Gradle release APK into the stable GitHub release asset.

Gradle writes a versioned filename and an output-metadata.json file. The phone
looks for one stable URL, so this script copies the APK to `Amethyst-Companion.apk`
and writes the manifest the phone validates before downloading.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import tempfile
from datetime import datetime, timezone
from pathlib import Path

PACKAGE = "app.amethyst.companion"
TAG = re.compile(r"^v[0-9A-Za-z.-]+$")


def build_manifest(build: Path, tag: str, output: Path,
                   apk_name: str = "Amethyst-Companion.apk",
                   repo: str = "Wayn-Git/Amethyst",
                   published_at: str | None = None) -> dict:
    if not TAG.fullmatch(tag):
        raise ValueError("Release tag contains unsafe characters")
    metadata = json.loads((build / "output-metadata.json").read_text())
    if metadata.get("applicationId") != PACKAGE:
        raise ValueError("Not an Amethyst companion build")
    elements = metadata.get("elements")
    if not isinstance(elements, list) or len(elements) != 1:
        raise ValueError("Expected exactly one APK in the Gradle output")
    element = elements[0]
    name = element.get("outputFile")
    version = element.get("versionName")
    version_code = element.get("versionCode")
    if not isinstance(name, str) or Path(name).name != name:
        raise ValueError("APK filename must be local to the build directory")
    if not isinstance(version, str) or not version.strip():
        raise ValueError("APK version name is missing")
    if type(version_code) is not int or version_code < 1:
        raise ValueError("APK version code is missing")

    source = build / name
    if not source.is_file():
        raise ValueError("Gradle APK is missing")

    output.mkdir(parents=True, exist_ok=True)
    target = output / apk_name
    with source.open("rb") as src, tempfile.NamedTemporaryFile(
        dir=output, delete=False
    ) as tmp:
        shutil.copyfileobj(src, tmp)
        temporary = Path(tmp.name)
    temporary.replace(target)

    digest = hashlib.sha256()
    with target.open("rb") as apk:
        for chunk in iter(lambda: apk.read(1024 * 1024), b""):
            digest.update(chunk)

    manifest = {
        "schema": 1,
        "version": version.strip(),
        "version_code": version_code,
        "sha256": digest.hexdigest(),
        "size": target.stat().st_size,
        "apk_url": f"https://github.com/{repo}/releases/download/{tag}/{apk_name}",
        "published_at": published_at or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    with tempfile.NamedTemporaryFile("w", dir=output, delete=False) as tmp:
        json.dump(manifest, tmp, indent=2)
        tmp.write("\n")
        temporary = Path(tmp.name)
    temporary.replace(output / "latest-android.json")
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", type=Path,
                        default=Path("apps/web/android/app/build/outputs/apk/release"))
    parser.add_argument("--tag", required=True)
    parser.add_argument("--output", type=Path, default=Path("dist-android"))
    args = parser.parse_args()
    print(json.dumps(build_manifest(args.build, args.tag, args.output)))


if __name__ == "__main__":
    main()
