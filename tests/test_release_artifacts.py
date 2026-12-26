import hashlib
import json

import pytest

from scripts.build_android_release import build_manifest
from scripts.release_version import derive


def test_version_increases_on_every_run_and_attempt():
    first = derive('0.1.7-beta', 12, 1)
    second = derive('0.1.7-beta', 12, 2)
    third = derive('0.1.7-beta', 13, 1)
    assert first['version'] == '0.1.7-beta.12.1'
    assert first['tag'] == 'v0.1.7-beta.12.1'
    assert first['version_code'] < second['version_code'] < third['version_code']


def test_stable_base_moves_to_next_patch():
    release = derive('0.2.0', 1, 1)
    assert release['version'] == '0.2.1-beta.1.1'


def test_invalid_version_inputs_are_refused():
    with pytest.raises(ValueError):
        derive('not-a-version', 1, 1)
    with pytest.raises(ValueError):
        derive('0.1.7-beta', 0, 1)
    with pytest.raises(ValueError):
        derive('0.1.7-beta', 1, 100)


def build_folder(tmp_path, package='app.amethyst.companion'):
    build = tmp_path / 'build'
    build.mkdir(parents=True)
    (build / 'app-release.apk').write_bytes(b'signed apk fixture')
    (build / 'output-metadata.json').write_text(json.dumps({
        'applicationId': package,
        'elements': [{
            'versionCode': 1001201,
            'versionName': '0.1.7-beta.12.1',
            'outputFile': 'app-release.apk',
        }],
    }))
    return build


def test_android_manifest_uses_stable_asset_and_checksum(tmp_path):
    build = build_folder(tmp_path)
    manifest = build_manifest(
        build, 'v0.1.7-beta.12.1', tmp_path / 'out',
        published_at='2026-12-10T00:00:00Z',
    )
    apk = tmp_path / 'out' / 'Amethyst-Companion.apk'
    assert apk.read_bytes() == b'signed apk fixture'
    assert manifest['sha256'] == hashlib.sha256(apk.read_bytes()).hexdigest()
    assert manifest['size'] == apk.stat().st_size
    assert manifest['apk_url'] == (
        'https://github.com/Wayn-Git/Amethyst/releases/download/'
        'v0.1.7-beta.12.1/Amethyst-Companion.apk'
    )


def test_android_manifest_refuses_other_packages_and_bad_tags(tmp_path):
    build = build_folder(tmp_path, 'other.package')
    with pytest.raises(ValueError, match='Not an Amethyst'):
        build_manifest(build, 'v1.2.3', tmp_path / 'out')
    build = build_folder(tmp_path / 'second')
    with pytest.raises(ValueError, match='unsafe'):
        build_manifest(build, 'v1/../../escape', tmp_path / 'out')
