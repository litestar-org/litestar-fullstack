"""Account domain integration test fixtures."""

from __future__ import annotations

from typing import TYPE_CHECKING
from uuid import uuid4

import pytest
from advanced_alchemy.types.file_object import storages
from advanced_alchemy.types.file_object.backends.obstore import ObstoreBackend
from obstore.store import S3Store

from app.db import models as m
from app.domain.accounts.services import UserService
from app.lib.storage import STORAGE_BACKEND_KEY

if TYPE_CHECKING:
    from collections.abc import AsyncGenerator

    from pytest_databases.docker.rustfs import RustfsService
    from sqlalchemy.ext.asyncio import AsyncSession

pytestmark = pytest.mark.anyio


@pytest.fixture
async def user_service(session: AsyncSession) -> AsyncGenerator[UserService, None]:
    """Create UserService instance with test session."""
    async with UserService.new(
        session,
        load=[m.User.roles, m.User.oauth_accounts, m.User.teams, m.User.mfa_factors],
    ) as service:
        yield service


@pytest.fixture
def upload_store(rustfs_service: RustfsService, rustfs_default_bucket_name: str, no_upload_storage: None) -> S3Store:
    """Register a RustFS-backed upload storage backend scoped to a fresh key prefix for this test.

    Returns:
        The registered S3 store, for inspecting what the test left in the bucket.
    """
    _ = no_upload_storage
    store = S3Store(
        rustfs_default_bucket_name,
        prefix=f"test-{uuid4().hex}",
        endpoint=rustfs_service.endpoint_url,
        access_key_id=rustfs_service.access_key,
        secret_access_key=rustfs_service.secret_key,
        region="us-east-1",
        client_options={"allow_http": not rustfs_service.secure},
    )
    storages.register_backend(ObstoreBackend(key=STORAGE_BACKEND_KEY, fs=store))
    return store
