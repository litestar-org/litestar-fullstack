"""Root pytest configuration, PostgreSQL template fixtures, and test isolation hooks."""

from __future__ import annotations

import asyncio
import os
from pathlib import Path
from typing import TYPE_CHECKING, Any, cast

os.environ.update(
    {
        "SECRET_KEY": "test-secret-key-minimum-32-bytes-long-0123456789",
        "DATABASE_ECHO": "false",
        "DATABASE_ECHO_POOL": "false",
        "COOKIE_SECURE": "false",
        "QUEUES_MAX_CONCURRENCY": "2",
        "QUEUES_POLL_INTERVAL": "0.1",
        "QUEUES_PLACEMENT": "external",
        "VITE_PORT": "3006",
        "VITE_DEV_MODE": "false",
        "EMAIL_BACKEND": "memory",
        "LITESTAR_DEBUG": "false",
        "MCP_ENABLED": "true",
    }
)

import pytest
from advanced_alchemy.base import UUIDv7AuditBase
from advanced_alchemy.extensions.litestar import AsyncSessionConfig, SQLAlchemyAsyncConfig
from advanced_alchemy.types.file_object import storages
from litestar_autowire import clear_autowire_cache
from litestar_email import InMemoryBackend
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.db import models as m  # noqa: F401
from app.lib.storage import STORAGE_BACKEND_KEY

if TYPE_CHECKING:
    from collections.abc import AsyncGenerator, Callable, Generator

    from advanced_alchemy.types.file_object import StorageBackend
    from pytest_databases.docker.postgres import PostgresService
    from pytest_databases.types import PostgresXdistIsolationLevel
    from sqlalchemy.ext.asyncio import AsyncEngine

pytest_plugins = [
    "tests.data_fixtures",
    "pytest_databases.docker",
    "pytest_databases.docker.postgres",
    "pytest_databases.docker.rustfs",
]

pytestmark = pytest.mark.anyio


@pytest.fixture(scope="session")
def anyio_backend() -> str:
    """Select asyncio backend for AnyIO tests."""
    return "asyncio"


@pytest.fixture(scope="session")
def anyio_backend_options() -> dict[str, bool]:
    """Prefer uvloop when available for AnyIO's asyncio backend."""
    try:
        import uvloop  # noqa: F401
    except ImportError:
        return {}
    return {"use_uvloop": True}


@pytest.fixture(autouse=True)
def reset_autowire_cache() -> Generator[None, None, None]:
    """Clear litestar-autowire discovery cache before and after every test."""
    clear_autowire_cache()
    try:
        yield
    finally:
        clear_autowire_cache()


@pytest.fixture(scope="session")
def xdist_postgres_isolation_level() -> PostgresXdistIsolationLevel:
    """Use pytest-databases PostgreSQL template cloning across workers."""
    return "template"


@pytest.fixture(scope="session")
def postgres_template_fingerprint_sources() -> list[Path]:
    """Invalidate the PostgreSQL template database when models or migrations change."""
    db_root = Path(__file__).resolve().parents[1] / "app" / "db"
    return [db_root / "models", db_root / "migrations"]


@pytest.fixture(scope="session")
def postgres_template_setup() -> Callable[[PostgresService], None]:
    """Create all application, security, and queue tables once inside the template database."""

    def _setup_template(service: PostgresService) -> None:
        async def _create_all() -> None:
            template_url = service.url("postgresql+asyncpg")
            template_engine = create_async_engine(template_url, echo=False, poolclass=NullPool)
            try:
                async with template_engine.begin() as conn:
                    await conn.run_sync(UUIDv7AuditBase.registry.metadata.create_all)
            finally:
                await template_engine.dispose()

        asyncio.run(_create_all())

    return _setup_template


@pytest.fixture(scope="session")
def rustfs_image() -> str:
    """Run the RustFS release the local infrastructure compose file pins."""
    return "rustfs/rustfs:1.0.4"


@pytest.fixture(name="engine", scope="session")
def fx_engine(postgres_service: PostgresService) -> Generator[AsyncEngine, None, None]:
    """Create a session-scoped asyncpg engine bound to the cloned PostgreSQL worker database."""
    db_url = postgres_service.url("postgresql+asyncpg")
    os.environ["DATABASE_URL"] = db_url

    engine = create_async_engine(db_url, echo=False, poolclass=NullPool)
    yield engine
    asyncio.run(engine.dispose())


@pytest.fixture(name="sessionmaker", scope="session")
def fx_sessionmaker(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    """Create an async sessionmaker bound to the worker PostgreSQL engine with the application's session listeners.

    Building it through ``SQLAlchemyAsyncConfig`` attaches the same Advanced Alchemy listeners the application
    uses, including the one that writes and deletes stored ``FileObject`` values on commit.
    """
    alchemy_config = SQLAlchemyAsyncConfig(
        engine_instance=engine,
        session_config=AsyncSessionConfig(expire_on_commit=False),
    )
    return cast("async_sessionmaker[AsyncSession]", alchemy_config.create_session_maker())


@pytest.fixture
async def db_cleanup(engine: AsyncEngine) -> AsyncGenerator[None, None]:
    """Truncate all application tables after each test for fast per-test isolation."""
    yield
    table_names = [f'"{table.name}"' for table in UUIDv7AuditBase.registry.metadata.sorted_tables]
    if table_names:
        async with engine.begin() as conn:
            await conn.execute(text(f"TRUNCATE TABLE {', '.join(table_names)} RESTART IDENTITY CASCADE"))


@pytest.fixture
async def session(
    sessionmaker: async_sessionmaker[AsyncSession],
    db_cleanup: None,
) -> AsyncGenerator[AsyncSession, None]:
    """Provide an isolated async SQLAlchemy session backed by the worker PostgreSQL database."""
    _ = db_cleanup
    async with sessionmaker() as db_session:
        yield db_session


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
def email_outbox() -> Generator[list[Any], None, None]:
    """Clear InMemoryBackend before and after every test and yield its outbox."""
    InMemoryBackend.clear()
    try:
        yield InMemoryBackend.outbox
    finally:
        InMemoryBackend.clear()
