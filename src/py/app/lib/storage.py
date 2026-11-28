"""Object storage backend for uploaded files.

Uploaded files are ``advanced_alchemy`` ``FileObject`` values stored through one ``ObstoreBackend`` registered
under ``STORAGE_BACKEND_KEY``. The backend is registered at application start only when ``StorageSettings``
is fully configured, so ``storage_available`` is how request handlers decide whether uploads can be served.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Final
from urllib.parse import urlsplit, urlunsplit

from advanced_alchemy.types.file_object import storages
from advanced_alchemy.types.file_object.backends.obstore import ObstoreBackend
from obstore.store import S3Store

if TYPE_CHECKING:
    from app.lib.settings import StorageSettings

__all__ = ("STORAGE_BACKEND_KEY", "build_s3_store", "register_storage_backend", "storage_available")

STORAGE_BACKEND_KEY: Final = "uploads"
"""Registry key of the upload storage backend, recorded with every stored ``FileObject``."""


def build_s3_store(settings: StorageSettings) -> S3Store:
    """Build the ``obstore`` S3 client for the configured bucket.

    With virtual-hosted-style requests, ``obstore`` expects the bucket in the endpoint's host, so a plain
    service endpoint such as ``https://t3.storageapi.dev`` becomes ``https://<bucket>.t3.storageapi.dev``.

    Returns:
        S3 store bound to ``settings.S3_BUCKET``.
    """
    endpoint = settings.S3_ENDPOINT
    if settings.S3_VIRTUAL_HOSTED_STYLE:
        parts = urlsplit(endpoint)
        if not parts.netloc.startswith(f"{settings.S3_BUCKET}."):
            endpoint = urlunsplit(parts._replace(netloc=f"{settings.S3_BUCKET}.{parts.netloc}"))
    return S3Store(
        settings.S3_BUCKET,
        endpoint=endpoint,
        access_key_id=settings.S3_ACCESS_KEY,
        secret_access_key=settings.S3_SECRET_KEY,
        region=settings.S3_REGION,
        virtual_hosted_style_request=settings.S3_VIRTUAL_HOSTED_STYLE,
        client_options={"allow_http": settings.S3_ALLOW_HTTP},
    )


def register_storage_backend(settings: StorageSettings) -> bool:
    """Register the S3 upload backend unless a backend already holds ``STORAGE_BACKEND_KEY``.

    An existing registration is kept, so a test suite can register its own store first.

    Returns:
        ``True`` when a backend is registered under ``STORAGE_BACKEND_KEY`` after the call.
    """
    if storages.is_registered(STORAGE_BACKEND_KEY):
        return True
    if not settings.is_configured:
        return False
    storages.register_backend(ObstoreBackend(key=STORAGE_BACKEND_KEY, fs=build_s3_store(settings)))
    return True


def storage_available() -> bool:
    """Report whether an upload storage backend is registered.

    Returns:
        ``True`` when uploads can be stored and served.
    """
    return storages.is_registered(STORAGE_BACKEND_KEY)
