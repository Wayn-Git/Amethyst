"""Derive the release version for one CI run without editing package.json.

The desktop semver and the Android version code both increase on every push and
on every workflow re-run. A re-run must produce a newer build, because clients
that already installed the first attempt would otherwise ignore the replacement.
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

SEMVER = re.compile(r"^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$")
MAX_VERSION_CODE = 2_100_000_000
VERSION_CODE_BASE = 100_000


def derive(base: str, run_number: int, run_attempt: int) -> dict:
    match = SEMVER.fullmatch(base.strip())
    if not match:
        raise ValueError(f"Invalid base version: {base!r}")
    if run_number < 1:
        raise ValueError("run_number must be at least 1")
    if not 1 <= run_attempt <= 99:
        raise ValueError("run_attempt must be between 1 and 99")

    major, minor, patch, prerelease = match.groups()
    if prerelease:
        version = f"{major}.{minor}.{patch}-{prerelease}.{run_number}.{run_attempt}"
    else:
        # A stable installed version outranks any prerelease of itself, so the
        # next CI build must move the patch forward before adding the label.
        version = f"{major}.{minor}.{int(patch) + 1}-beta.{run_number}.{run_attempt}"

    version_code = VERSION_CODE_BASE + run_number * 100 + run_attempt
    if version_code > MAX_VERSION_CODE:
        raise ValueError("version_code exceeds the Android maximum")
    return {
        "base": base.strip(),
        "version": version,
        "tag": f"v{version}",
        "version_code": version_code,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="Override the version from package.json")
    parser.add_argument("--run-number", type=int, required=True)
    parser.add_argument("--run-attempt", type=int, required=True)
    parser.add_argument("--github-output", type=Path)
    args = parser.parse_args()

    base = args.base
    if not base:
        package = Path(__file__).resolve().parents[1] / "package.json"
        base = json.loads(package.read_text())["version"]

    release = derive(base, args.run_number, args.run_attempt)
    if args.github_output:
        with args.github_output.open("a") as output:
            for key, value in release.items():
                output.write(f"{key}={value}\n")
    print(json.dumps(release))


if __name__ == "__main__":
    main()
