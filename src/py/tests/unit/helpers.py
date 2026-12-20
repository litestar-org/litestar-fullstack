"""Shared SQLite unit-app harness helpers for controller and guard tests."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from advanced_alchemy.base import orm_registry
from advanced_alchemy.extensions.litestar import SQLAlchemyPlugin
from litestar import Litestar, get
from litestar_security import CSRF_REQUIRED_OPT_KEY, SecurityPlugin, public
from litestar_security.accounts import Argon2PasswordHasher

from app.db import models as m
from app.domain.accounts.security import (
    build_csrf_config,
    build_security_config,
    build_session_middleware,
    build_session_store,
    require_application_access,
)
from app.lib.settings import AppSettings, DatabaseSettings, SecuritySettings, Settings
from tests.factories import grant_application_access

if TYPE_CHECKING:
    from collections.abc import Sequence
    from pathlib import Path

    from advanced_alchemy.extensions.litestar import SQLAlchemyAsyncConfig
    from litestar.plugins import PluginProtocol
    from litestar.testing import AsyncTestClient
    from litestar.types import ControllerRouterHandler

DEFAULT_TEST_PASSWORD = "StrongPassword!123"


async def init_sqlite_db(tmp_path: Path, name: str) -> SQLAlchemyAsyncConfig:
    """Create a fresh SQLite async config and initialize all ORM metadata tables."""
    db_cfg = DatabaseSettings(URL=f"sqlite+aiosqlite:///{tmp_path / name}").get_config()
    async with db_cfg.get_engine().begin() as conn:
        await conn.run_sync(orm_registry.metadata.create_all)
    return db_cfg


async def build_unit_app(
    tmp_path: Path,
    name: str,
    *,
    route_handlers: Sequence[ControllerRouterHandler],
    secret_key: str = "unit-test-secret",
    extra_plugins: Sequence[PluginProtocol] = (),
    include_csrf_bootstrap: bool = True,
    apply_app_guard: bool = True,
    db_cfg: SQLAlchemyAsyncConfig | None = None,
) -> tuple[Litestar, SQLAlchemyAsyncConfig, Settings]:
    """Assemble an isolated SQLite-backed Litestar app with SecurityPlugin and session/CSRF middleware."""
    resolved_db_cfg = db_cfg or await init_sqlite_db(tmp_path, name)
    settings = Settings(
        app=AppSettings(SECRET_KEY=secret_key, COOKIE_SECURE=False),
        security=SecuritySettings(COOKIE_SECURE=False),
    )

    handlers: list[ControllerRouterHandler] = []
    if include_csrf_bootstrap:

        @get("/api/csrf", opt={"auth": public(), CSRF_REQUIRED_OPT_KEY: True})
        async def csrf_bootstrap() -> dict[str, bool]:
            return {"ok": True}

        handlers.append(csrf_bootstrap)
    handlers.extend(route_handlers)

    sec_cfg = build_security_config(settings, resolved_db_cfg)
    app = Litestar(
        route_handlers=handlers,
        plugins=[SQLAlchemyPlugin(config=resolved_db_cfg), *extra_plugins, SecurityPlugin(sec_cfg)],
        middleware=[build_session_middleware(settings)],
        csrf_config=build_csrf_config(settings),
        stores={"sessions": build_session_store(resolved_db_cfg)},
        guards=[require_application_access] if apply_app_guard else [],
    )
    return app, resolved_db_cfg, settings


async def seed_test_user(
    db_cfg: SQLAlchemyAsyncConfig,
    *,
    email: str,
    name: str = "Test User",
    password: str = DEFAULT_TEST_PASSWORD,
    is_active: bool = True,
    is_verified: bool = True,
    is_superuser: bool = False,
    grant_access: bool = True,
    with_mfa: bool = False,
) -> m.User:
    """Persist a test user with an Argon2 password hash and optional access role and MFA factor."""
    hashed = await Argon2PasswordHasher().hash(password)
    async with db_cfg.get_session() as session:
        user = m.User(
            email=email,
            name=name,
            hashed_password=hashed,
            is_active=is_active,
            is_verified=is_verified,
            is_superuser=is_superuser,
        )
        session.add(user)
        await session.flush()
        if with_mfa:
            session.add(
                m.UserMFAFactor(
                    user_id=user.id,
                    method_id=f"totp-{user.id}",
                    secret_ciphertext=b"enc",
                    key_version="v1",
                    is_confirmed=True,
                )
            )
        await session.commit()
        await session.refresh(user)
        if grant_access:
            await grant_application_access(session, user)
        return user


async def login_csrf_client(
    client: AsyncTestClient[Any],
    email: str,
    password: str = DEFAULT_TEST_PASSWORD,
    *,
    csrf_path: str = "/api/csrf",
) -> str:
    """Bootstrap a CSRF cookie, sign in via ``/api/access/login``, and return the active CSRF token."""
    boot = await client.get(csrf_path)
    assert boot.status_code == 200
    csrf = client.cookies.get("XSRF-TOKEN") or ""
    resp = await client.post(
        "/api/access/login",
        json={"identifier": email, "password": password},
        headers={"X-XSRF-TOKEN": csrf},
    )
    assert resp.status_code in {200, 201, 204}, resp.text
    return client.cookies.get("XSRF-TOKEN") or csrf
