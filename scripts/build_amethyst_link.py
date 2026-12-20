#!/usr/bin/env python3
"""Build and stage the native Amethyst Link QUIC tunnel binary (and Android JNI .so when NDK is set)."""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from pathlib import Path

ANDROID_TARGETS = (
    ("aarch64-linux-android", "arm64-v8a", "aarch64-linux-android24-clang"),
    ("armv7-linux-androideabi", "armeabi-v7a", "armv7a-linux-androideabi24-clang"),
    ("x86_64-linux-android", "x86_64", "x86_64-linux-android24-clang"),
)


def _find_ndk() -> Path:
    for var in ("ANDROID_NDK_HOME", "ANDROID_NDK_ROOT"):
        val = os.environ.get(var, "").strip()
        if val and Path(val).is_dir():
            return Path(val)
    sdk_ndk = Path.home() / "Android" / "Sdk" / "ndk"
    if sdk_ndk.is_dir():
        versions = sorted([p for p in sdk_ndk.iterdir() if p.is_dir()])
        if versions:
            return versions[-1]
    raise RuntimeError("Android NDK not found; set ANDROID_NDK_HOME")


def _atomic_stage(src: Path, dest: Path) -> None:
    """Copy to a sibling temp path and atomically swap into place to avoid ETXTBSY."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(f".{dest.name}.tmp")
    shutil.copy2(src, tmp)
    os.replace(tmp, dest)


def build_desktop(root: Path, cargo: str = "cargo") -> Path:
    crate = root / "apps" / "native" / "amethyst-link"
    subprocess.run(
        [cargo, "build", "--release", "--bin", "amethyst-link"],
        cwd=crate,
        check=True,
    )
    exe = "amethyst-link.exe" if os.name == "nt" else "amethyst-link"
    built = crate / "target" / "release" / exe
    if not built.is_file():
        raise RuntimeError(f"Expected built binary at {built}")
    staged = root / "resources" / "bin" / exe
    _atomic_stage(built, staged)
    return staged


def build_android_jni(root: Path, cargo: str = "cargo", abis: set[str] | None = None) -> list[Path]:
    ndk = _find_ndk()
    llvm_bin = ndk / "toolchains" / "llvm" / "prebuilt" / "linux-x86_64" / "bin"
    if not llvm_bin.is_dir():
        raise RuntimeError(f"NDK LLVM bin directory not found at {llvm_bin}")
    crate = root / "apps" / "native" / "amethyst-link"
    jni_libs = root / "apps" / "web" / "android" / "app" / "src" / "main" / "jniLibs"
    installed_targets: set[str] = set()
    rustup_bin = shutil.which("rustup") or str(Path.home() / ".cargo" / "bin" / "rustup")
    if Path(rustup_bin).is_file():
        out = subprocess.check_output([rustup_bin, "target", "list", "--installed"], text=True)
        installed_targets = {line.strip() for line in out.splitlines() if line.strip()}

    built_paths: list[Path] = []
    for triple, abi, clang_name in ANDROID_TARGETS:
        if abis and abi not in abis:
            continue
        if installed_targets and triple not in installed_targets:
            continue
        cc = llvm_bin / clang_name
        ar = llvm_bin / "llvm-ar"
        env = os.environ.copy()
        triple_env = triple.replace("-", "_")
        env[f"CC_{triple_env}"] = str(cc)
        env[f"AR_{triple_env}"] = str(ar)
        env[f"CARGO_TARGET_{triple_env.upper()}_LINKER"] = str(cc)
        subprocess.run(
            [cargo, "build", "--release", "--lib", "--target", triple],
            cwd=crate,
            env=env,
            check=True,
        )
        src = crate / "target" / triple / "release" / "libamethyst_link.so"
        if not src.is_file():
            raise RuntimeError(f"Expected Android JNI lib at {src}")
        dest = jni_libs / abi / "libamethyst_link.so"
        _atomic_stage(src, dest)
        built_paths.append(dest)
    if not built_paths:
        raise RuntimeError("No matching Android Rust targets installed")
    return built_paths


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--cargo", default="cargo")
    parser.add_argument("--android", action="store_true", help="also build Android JNI .so libraries (requires cargo-ndk + ANDROID_NDK_HOME)")
    args = parser.parse_args()
    root = args.root.resolve()
    try:
        staged = build_desktop(root, args.cargo)
        print(f"Staged Amethyst Link binary: {staged}")
        if args.android:
            libs = build_android_jni(root, args.cargo)
            for lib in libs:
                print(f"Staged Android JNI lib: {lib}")
        return 0
    except (RuntimeError, subprocess.CalledProcessError) as exc:
        print(f"Amethyst Link build failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

