import io

import pytest
from starlette.datastructures import UploadFile

from backend.nectarlink.files import PhoneFiles
from backend.nectarlink.service import NectarLinkError


@pytest.mark.asyncio
async def test_upload_only_exposes_managed_file(tmp_path):
    files = PhoneFiles(tmp_path / 'phone')
    result = await files.upload(UploadFile(io.BytesIO(b'hello'), filename='../../secret.txt'))
    assert result['name'] == 'secret.txt'
    assert files.resolve_upload(result['token']).read_bytes() == b'hello'
    with pytest.raises(NectarLinkError):
        files.resolve_upload('../../secret.txt')


@pytest.mark.asyncio
async def test_upload_limit_cleans_partial_file(tmp_path, monkeypatch):
    monkeypatch.setattr('backend.nectarlink.files.MAX_UPLOAD_BYTES', 2)
    files = PhoneFiles(tmp_path)
    with pytest.raises(NectarLinkError) as error:
        await files.upload(UploadFile(io.BytesIO(b'large'), filename='large.txt'))
    assert error.value.status_code == 413
    assert not list(files.uploads.iterdir())


def test_received_ignores_symlinks_and_host_files(tmp_path):
    files = PhoneFiles(tmp_path / 'phone')
    files.prepare()
    secret = tmp_path / 'secret'
    secret.write_text('private')
    (files.downloads / 'escape').symlink_to(secret)
    (files.downloads / 'photo.jpg').write_bytes(b'photo')
    listing = files.list_received()
    assert [item['name'] for item in listing] == ['photo.jpg']
    assert files.received(listing[0]['token']).read_bytes() == b'photo'
    with pytest.raises(NectarLinkError):
        files.received('../secret')
