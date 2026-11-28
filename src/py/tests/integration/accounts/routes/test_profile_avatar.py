"""Profile avatar endpoints against RustFS object storage."""

from __future__ import annotations

import re
from typing import TYPE_CHECKING

import pytest

from tests.integration.conftest import CSRF_HEADER_NAME, fetch_csrf_headers

if TYPE_CHECKING:
    from httpx import AsyncClient, Response
    from obstore.store import S3Store

pytestmark = [pytest.mark.anyio, pytest.mark.integration]

PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4"
    "890000000d49444154789c6300010000000500010d0a2db40000000049454e44ae426082"
)
GIF = b"GIF89a\x01\x00\x01\x00\x00\x00\x00;"
MAX_AVATAR_BYTES = 5 * 1024 * 1024
AVATAR_URL = re.compile(r"^/api/me/avatar\?v=[0-9a-f]{32}$")


def _stored_keys(store: S3Store) -> set[str]:
    return {meta["path"] for meta in store.list().collect()}


async def _upload(
    client: AsyncClient, data: bytes, filename: str = "avatar.png", content_type: str = "image/png"
) -> Response:
    return await client.post("/api/me/avatar", files={"file": (filename, data, content_type)})


async def test_avatar_routes_require_a_session(client: AsyncClient) -> None:
    csrf_headers = await fetch_csrf_headers(client)

    upload = await client.post("/api/me/avatar", files={"file": ("a.png", PNG, "image/png")}, headers=csrf_headers)
    fetch = await client.get("/api/me/avatar")
    remove = await client.delete("/api/me/avatar", headers=csrf_headers)

    assert (upload.status_code, fetch.status_code, remove.status_code) == (401, 401, 401)


@pytest.mark.usefixtures("upload_store")
async def test_multipart_upload_requires_the_csrf_header(authenticated_client: AsyncClient) -> None:
    token = authenticated_client.headers.pop(CSRF_HEADER_NAME)
    try:
        response = await _upload(authenticated_client, PNG)
    finally:
        authenticated_client.headers[CSRF_HEADER_NAME] = token

    assert response.status_code == 403


async def test_uploaded_avatar_is_served_back_with_safe_headers(
    authenticated_client: AsyncClient, upload_store: S3Store
) -> None:
    before = await authenticated_client.get("/api/me")
    assert before.json()["avatarUrl"] is None

    uploaded = await _upload(authenticated_client, PNG, filename="../../etc/passwd.png")
    assert uploaded.status_code == 201, uploaded.text
    avatar_url = uploaded.json()["avatarUrl"]
    assert AVATAR_URL.match(avatar_url)

    (stored_key,) = _stored_keys(upload_store)
    assert re.fullmatch(r"avatars/[0-9a-f-]{36}/[0-9a-f]{32}\.png", stored_key)

    profile = await authenticated_client.get("/api/me")
    assert profile.json()["avatarUrl"] == avatar_url

    served = await authenticated_client.get(avatar_url)
    assert served.status_code == 200
    assert served.content == PNG
    assert served.headers["content-type"] == "image/png"
    assert served.headers["cache-control"] == "private, no-cache"
    assert served.headers["x-content-type-options"] == "nosniff"
    assert served.headers["content-disposition"] == "inline"


async def test_replacing_an_avatar_deletes_the_previous_object(
    authenticated_client: AsyncClient, upload_store: S3Store
) -> None:
    first = await _upload(authenticated_client, PNG)
    assert first.status_code == 201
    first_keys = _stored_keys(upload_store)
    assert len(first_keys) == 1

    second = await _upload(authenticated_client, GIF, filename="avatar.gif", content_type="image/gif")
    assert second.status_code == 201
    assert second.json()["avatarUrl"] != first.json()["avatarUrl"]

    second_keys = _stored_keys(upload_store)
    assert len(second_keys) == 1
    assert second_keys.isdisjoint(first_keys)
    served = await authenticated_client.get("/api/me/avatar")
    assert served.content == GIF
    assert served.headers["content-type"] == "image/gif"


async def test_deleting_an_avatar_removes_the_object(authenticated_client: AsyncClient, upload_store: S3Store) -> None:
    assert (await _upload(authenticated_client, PNG)).status_code == 201

    response = await authenticated_client.delete("/api/me/avatar")

    assert response.status_code == 204
    assert _stored_keys(upload_store) == set()
    assert (await authenticated_client.get("/api/me/avatar")).status_code == 404
    assert (await authenticated_client.get("/api/me")).json()["avatarUrl"] is None


async def test_deleting_the_account_removes_its_avatar(
    authenticated_client: AsyncClient, upload_store: S3Store
) -> None:
    assert (await _upload(authenticated_client, PNG)).status_code == 201

    response = await authenticated_client.request("DELETE", "/api/me", json={"currentPassword": "TestPassword123!"})

    assert response.status_code == 204, response.text
    assert _stored_keys(upload_store) == set()


@pytest.mark.parametrize(
    ("data", "filename", "content_type"),
    [
        (b"not an image", "avatar.png", "image/png"),
        (b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', "avatar.svg", "image/svg+xml"),
    ],
)
async def test_non_image_uploads_are_rejected(
    authenticated_client: AsyncClient, upload_store: S3Store, data: bytes, filename: str, content_type: str
) -> None:
    response = await _upload(authenticated_client, data, filename=filename, content_type=content_type)

    assert response.status_code == 400
    assert _stored_keys(upload_store) == set()


async def test_an_image_at_the_size_limit_is_accepted(authenticated_client: AsyncClient, upload_store: S3Store) -> None:
    response = await _upload(authenticated_client, PNG + b"\x00" * (MAX_AVATAR_BYTES - len(PNG)))

    assert response.status_code == 201
    assert len(_stored_keys(upload_store)) == 1


@pytest.mark.parametrize("size", [MAX_AVATAR_BYTES + 1, 6 * MAX_AVATAR_BYTES // 5, 8 * 1024 * 1024])
async def test_oversize_uploads_are_rejected(
    authenticated_client: AsyncClient, upload_store: S3Store, size: int
) -> None:
    response = await _upload(authenticated_client, PNG + b"\x00" * (size - len(PNG)))

    assert response.status_code == 413
    assert _stored_keys(upload_store) == set()


@pytest.mark.usefixtures("upload_store")
async def test_reading_or_deleting_a_missing_avatar_is_not_found(authenticated_client: AsyncClient) -> None:
    assert (await authenticated_client.get("/api/me/avatar")).status_code == 404
    assert (await authenticated_client.delete("/api/me/avatar")).status_code == 404


async def test_avatar_whose_object_vanished_is_not_found(
    authenticated_client: AsyncClient, upload_store: S3Store
) -> None:
    assert (await _upload(authenticated_client, PNG)).status_code == 201
    upload_store.delete(list(_stored_keys(upload_store)))

    assert (await authenticated_client.get("/api/me/avatar")).status_code == 404


@pytest.mark.usefixtures("upload_store")
async def test_auth_config_advertises_avatar_uploads_when_storage_is_registered(client: AsyncClient) -> None:
    response = await client.get("/api/config/auth")

    assert response.json()["avatarUploadsEnabled"] is True


@pytest.mark.usefixtures("no_upload_storage")
async def test_avatar_routes_are_unavailable_without_object_storage(authenticated_client: AsyncClient) -> None:
    config = await authenticated_client.get("/api/config/auth")
    assert config.json()["avatarUploadsEnabled"] is False

    upload = await _upload(authenticated_client, PNG)
    fetch = await authenticated_client.get("/api/me/avatar")
    remove = await authenticated_client.delete("/api/me/avatar")

    assert (upload.status_code, fetch.status_code, remove.status_code) == (503, 503, 503)
    assert "object storage is not configured" in upload.json()["detail"]
    assert (await authenticated_client.get("/api/me")).json()["avatarUrl"] is None
