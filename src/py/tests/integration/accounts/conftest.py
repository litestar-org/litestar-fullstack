"""Account domain integration test fixtures."""

from __future__ import annotations

from typing import TYPE_CHECKING
from uuid import uuid4

import pytest
from advanced_alchemy.types.file_object import storages
from advanced_alchemy.types.file_object.backends.obstore import ObstoreBackend
from obstore.store import S3Store

from app.db import models as m
from app.domain.accounts.services import (
    RoleService,
    UserRoleService,
    UserService,
)
from app.lib.storage import STORAGE_BACKEND_KEY

if TYPE_CHECKING:
    from collections.abc import AsyncGenerator, Generator

    from advanced_alchemy.types.file_object import StorageBackend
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
async def role_service(session: AsyncSession) -> AsyncGenerator[RoleService, None]:
    """Create RoleService instance."""
    async with RoleService.new(session) as service:
        yield service


@pytest.fixture
async def user_role_service(session: AsyncSession) -> AsyncGenerator[UserRoleService, None]:
    """Create UserRoleService instance."""
    async with UserRoleService.new(session) as service:
        yield service


@pytest.fixture
def no_upload_storage() -> Generator[None, None, None]:
    """Leave no upload storage backend registered for the test, restoring any previous one afterwards."""
    previous: StorageBackend | None = (
        storages.get_backend(STORAGE_BACKEND_KEY) if storages.is_registered(STORAGE_BACKEND_KEY) else None
    )
    storages.unregister_backend(STORAGE_BACKEND_KEY)
    try:
        yield
    finally:
        storages.unregister_backend(STORAGE_BACKEND_KEY)
        if previous is not None:
            storages.register_backend(previous)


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
