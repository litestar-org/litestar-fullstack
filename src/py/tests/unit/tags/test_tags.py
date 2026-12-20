"""Unit/HTTP tests for TagService slug generation and TagController auth/guards."""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
from litestar.testing import AsyncTestClient
from litestar_security.context import CredentialRestrictions

from app.domain.accounts.security import APIKeyStore, build_api_key_service
from app.domain.tags.controllers import TagController
from app.domain.tags.services import TagService
from app.lib.secrets import API_KEY_PEPPER_INFO, derive_subkey
from tests.unit.helpers import build_unit_app, login_csrf_client, seed_test_user

if TYPE_CHECKING:
    from pathlib import Path

    from advanced_alchemy.extensions.litestar import SQLAlchemyAsyncConfig
    from litestar import Litestar

    from app.lib.settings import Settings

pytestmark = pytest.mark.anyio


async def _build_tags_app(tmp_path: Path, name: str) -> tuple[Litestar, SQLAlchemyAsyncConfig, Settings]:
    return await build_unit_app(tmp_path, name, secret_key="tags-test-secret", route_handlers=[TagController])


_seed_user = seed_test_user
_login = login_csrf_client


async def test_tag_service_slugs_and_controller_auth_matrix(tmp_path: Path) -> None:
    app, db_cfg, settings = await _build_tags_app(tmp_path, "tags.sqlite3")
    regular = await _seed_user(db_cfg, email="user@example.com", is_superuser=False)
    superuser = await _seed_user(db_cfg, email="admin@example.com", is_superuser=True)

    async with TagService.new(config=db_cfg) as tag_svc:
        t1 = await tag_svc.create({"name": "Python API"}, auto_commit=True)
        t2 = await tag_svc.create({"name": "Python API"}, auto_commit=True)
        assert t1.slug == "python-api"
        assert t2.slug != t1.slug
        t1_unchanged = await tag_svc.update(
            {"name": "Python API", "description": "Updated"}, item_id=t1.id, auto_commit=True
        )
        assert t1_unchanged.slug == "python-api"

    key_svc = build_api_key_service(
        APIKeyStore(db_cfg),
        derive_subkey(settings.app.SECRET_KEY, API_KEY_PEPPER_INFO),
    )
    issued = await key_svc.issue(
        subject_id=str(regular.id),
        restrictions=CredentialRestrictions(scopes=frozenset({"read", "write", "mcp"})),
    )

    async with AsyncTestClient(app=app) as api_client:
        await api_client.get("/api/csrf")
        api_csrf = api_client.cookies.get("XSRF-TOKEN") or ""
        headers = {"Authorization": f"Bearer {issued.value}", "X-XSRF-TOKEN": api_csrf}
        listed = await api_client.get("/api/tags", headers=headers)
        assert listed.status_code == 200
        assert listed.json()["total"] == 2

        created = await api_client.post("/api/tags", json={"name": "Litestar"}, headers=headers)
        assert created.status_code == 201, created.text
        created_id = created.json()["id"]

        assert (await api_client.get(f"/api/tags/{created_id}", headers=headers)).status_code == 401
        assert (
            await api_client.patch(f"/api/tags/{created_id}", json={"name": "Denied"}, headers=headers)
        ).status_code == 401

    async with AsyncTestClient(app=app) as user_client:
        csrf = await _login(user_client, regular.email)
        assert (await user_client.get(f"/api/tags/{created_id}")).status_code == 200
        assert (
            await user_client.patch(
                f"/api/tags/{created_id}",
                json={"name": "Nope"},
                headers={"X-XSRF-TOKEN": csrf},
            )
        ).status_code == 403
        assert (await user_client.delete(f"/api/tags/{created_id}", headers={"X-XSRF-TOKEN": csrf})).status_code == 403

    async with AsyncTestClient(app=app) as admin_client:
        csrf = await _login(admin_client, superuser.email)
        updated = await admin_client.patch(
            f"/api/tags/{created_id}",
            json={"name": "Litestar Updated"},
            headers={"X-XSRF-TOKEN": csrf},
        )
        assert updated.status_code == 200
        deleted = await admin_client.delete(f"/api/tags/{created_id}", headers={"X-XSRF-TOKEN": csrf})
        assert deleted.status_code in {200, 204}


async def test_api_key_header_credentials_exempt_from_csrf_while_session_enforces_csrf(tmp_path: Path) -> None:
    app, db_cfg, settings = await _build_tags_app(tmp_path, "tags_csrf.sqlite3")
    regular = await _seed_user(db_cfg, email="csrf-user@example.com", is_superuser=False)

    key_svc = build_api_key_service(
        APIKeyStore(db_cfg),
        derive_subkey(settings.app.SECRET_KEY, API_KEY_PEPPER_INFO),
    )
    issued = await key_svc.issue(
        subject_id=str(regular.id),
        restrictions=CredentialRestrictions(scopes=frozenset({"read", "write", "mcp"})),
    )

    async with AsyncTestClient(app=app) as header_only_client:
        created = await header_only_client.post(
            "/api/tags",
            json={"name": "Header Exempt"},
            headers={"Authorization": f"Bearer {issued.value}"},
        )
        assert created.status_code == 201, created.text
        assert created.json()["slug"] == "header-exempt"

    async with AsyncTestClient(app=app) as session_client:
        await _login(session_client, regular.email)
        blocked = await session_client.post(
            "/api/tags",
            json={"name": "Missing CSRF"},
        )
        assert blocked.status_code == 403
