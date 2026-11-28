from __future__ import annotations

from dataclasses import replace

import pytest
from advanced_alchemy.types.file_object import storages
from advanced_alchemy.types.file_object.backends.obstore import ObstoreBackend
from obstore.store import MemoryStore, S3Store

from app.lib.settings import StorageSettings
from app.lib.storage import STORAGE_BACKEND_KEY, build_s3_store, register_storage_backend, storage_available

_CONFIGURED = StorageSettings(
    S3_ENDPOINT="https://t3.storageapi.dev",
    S3_ACCESS_KEY="access",
    S3_SECRET_KEY="secret",
    S3_BUCKET="uploads",
)


def test_s3_store_uses_path_style_requests_over_https_by_default() -> None:
    store = build_s3_store(_CONFIGURED)

    assert store.config.get("bucket") == "uploads"
    assert store.config.get("endpoint") == "https://t3.storageapi.dev"
    assert store.config.get("region") == "auto"
    assert str(store.config.get("virtual_hosted_style_request")).lower() == "false"
    assert str((store.client_options or {}).get("allow_http")).lower() == "false"


def test_s3_store_uses_virtual_hosted_style_requests_when_enabled() -> None:
    store = build_s3_store(replace(_CONFIGURED, S3_VIRTUAL_HOSTED_STYLE=True))

    assert str(store.config.get("virtual_hosted_style_request")).lower() == "true"
    assert store.config.get("endpoint") == "https://uploads.t3.storageapi.dev"


def test_s3_store_keeps_an_endpoint_that_already_names_the_bucket() -> None:
    settings = replace(_CONFIGURED, S3_ENDPOINT="https://uploads.t3.storageapi.dev", S3_VIRTUAL_HOSTED_STYLE=True)

    assert build_s3_store(settings).config.get("endpoint") == "https://uploads.t3.storageapi.dev"


def test_s3_store_allows_plain_http_when_enabled() -> None:
    store = build_s3_store(replace(_CONFIGURED, S3_ENDPOINT="http://localhost:19000", S3_ALLOW_HTTP=True))

    assert str((store.client_options or {}).get("allow_http")).lower() == "true"


@pytest.mark.usefixtures("no_upload_storage")
def test_unconfigured_storage_registers_no_backend() -> None:
    assert register_storage_backend(StorageSettings()) is False
    assert not storage_available()


@pytest.mark.usefixtures("no_upload_storage")
def test_configured_storage_registers_an_s3_backend() -> None:
    assert register_storage_backend(_CONFIGURED) is True

    assert storage_available()
    backend = storages.get_backend(STORAGE_BACKEND_KEY)
    assert isinstance(backend, ObstoreBackend)
    assert isinstance(backend.fs, S3Store)


def test_registration_keeps_a_backend_registered_first(memory_upload_storage: MemoryStore) -> None:
    assert register_storage_backend(_CONFIGURED) is True

    backend = storages.get_backend(STORAGE_BACKEND_KEY)
    assert isinstance(backend, ObstoreBackend)
    assert backend.fs is memory_upload_storage
