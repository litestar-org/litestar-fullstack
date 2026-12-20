"""Unit/HTTP authorization tests for Teams SecureControllers and least-privilege MCP auth."""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
from litestar.testing import AsyncTestClient
from litestar_queues import QueueConfig, QueuePlugin, WorkerConfig
from litestar_security.context import CredentialRestrictions

from app.db import models as m
from app.domain.accounts.security import APIKeyStore, build_api_key_service
from app.domain.teams.controllers import TeamController, TeamInvitationController, TeamMemberController
from app.lib.secrets import API_KEY_PEPPER_INFO, derive_subkey
from tests.unit.helpers import build_unit_app, login_csrf_client, seed_test_user

if TYPE_CHECKING:
    from pathlib import Path

    from advanced_alchemy.extensions.litestar import SQLAlchemyAsyncConfig
    from litestar import Litestar

    from app.lib.settings import Settings

pytestmark = pytest.mark.anyio


async def _build_teams_app(tmp_path: Path, name: str) -> tuple[Litestar, SQLAlchemyAsyncConfig, Settings]:
    queue_cfg = QueueConfig(
        queue_backend="memory",
        execution_backend="immediate",
        worker=WorkerConfig(placement="external"),
    )
    return await build_unit_app(
        tmp_path,
        name,
        secret_key="teams-guards-secret",
        route_handlers=[TeamController, TeamMemberController, TeamInvitationController],
        extra_plugins=[QueuePlugin(config=queue_cfg)],
    )


_seed_user = seed_test_user
_login = login_csrf_client


async def _seed_team_roles(
    db_cfg: SQLAlchemyAsyncConfig,
) -> tuple[str, m.User, m.User, m.User, m.User, m.User]:
    owner = await _seed_user(db_cfg, email="owner@example.com", name="Owner")
    admin = await _seed_user(db_cfg, email="admin@example.com", name="Admin")
    member = await _seed_user(db_cfg, email="member@example.com", name="Member")
    outsider = await _seed_user(db_cfg, email="outsider@example.com", name="Outsider")
    invitee = await _seed_user(db_cfg, email="invitee@example.com", name="Invitee")

    async with db_cfg.get_session() as session:
        team = m.Team(name="Alpha", slug="alpha")
        session.add(team)
        await session.flush()
        session.add_all(
            [
                m.TeamMember(team_id=team.id, user_id=owner.id, role=m.TeamRoles.ADMIN, is_owner=True),
                m.TeamMember(team_id=team.id, user_id=admin.id, role=m.TeamRoles.ADMIN, is_owner=False),
                m.TeamMember(team_id=team.id, user_id=member.id, role=m.TeamRoles.MEMBER, is_owner=False),
            ]
        )
        await session.commit()
        return str(team.id), owner, admin, member, outsider, invitee


async def test_team_role_guards_and_least_privilege_api_key_matrix(tmp_path: Path) -> None:
    app, db_cfg, settings = await _build_teams_app(tmp_path, "team_guards.sqlite3")
    team_id, owner, admin, member, outsider, invitee = await _seed_team_roles(db_cfg)

    key_svc = build_api_key_service(
        APIKeyStore(db_cfg),
        derive_subkey(settings.app.SECRET_KEY, API_KEY_PEPPER_INFO),
    )
    issued = await key_svc.issue(
        subject_id=str(owner.id),
        restrictions=CredentialRestrictions(scopes=frozenset({"read", "write", "mcp"})),
    )

    async with AsyncTestClient(app=app) as api_client:
        headers = {"Authorization": f"Bearer {issued.value}"}
        assert (await api_client.get("/api/teams", headers=headers)).status_code == 200
        assert (await api_client.get(f"/api/teams/{team_id}", headers=headers)).status_code == 200
        assert (await api_client.post("/api/teams", json={"name": "Nope"}, headers=headers)).status_code == 401
        assert (
            await api_client.patch(f"/api/teams/{team_id}", json={"name": "Renamed"}, headers=headers)
        ).status_code == 401
        assert (await api_client.delete(f"/api/teams/{team_id}", headers=headers)).status_code == 401

    async with AsyncTestClient(app=app) as outsider_client:
        csrf = await _login(outsider_client, outsider.email)
        assert (await outsider_client.get(f"/api/teams/{team_id}")).status_code == 403
        assert (await outsider_client.get(f"/api/teams/{team_id}/invitations")).status_code == 403
        assert (
            await outsider_client.post(
                f"/api/teams/{team_id}/members",
                json={"userName": outsider.email},
                headers={"X-XSRF-TOKEN": csrf},
            )
        ).status_code == 403

    async with AsyncTestClient(app=app) as member_client:
        csrf = await _login(member_client, member.email)
        assert (await member_client.get(f"/api/teams/{team_id}")).status_code == 200
        assert (await member_client.get(f"/api/teams/{team_id}/invitations")).status_code == 200
        assert (
            await member_client.patch(
                f"/api/teams/{team_id}",
                json={"name": "MemberEdit"},
                headers={"X-XSRF-TOKEN": csrf},
            )
        ).status_code == 403
        assert (
            await member_client.post(
                f"/api/teams/{team_id}/invitations",
                json={"email": invitee.email, "role": "MEMBER"},
                headers={"X-XSRF-TOKEN": csrf},
            )
        ).status_code == 403

    async with AsyncTestClient(app=app) as admin_client:
        csrf = await _login(admin_client, admin.email)
        assert (
            await admin_client.patch(
                f"/api/teams/{team_id}",
                json={"description": "Updated by admin"},
                headers={"X-XSRF-TOKEN": csrf},
            )
        ).status_code == 200
        assert (await admin_client.delete(f"/api/teams/{team_id}", headers={"X-XSRF-TOKEN": csrf})).status_code == 403
        remove_owner = await admin_client.request(
            "DELETE",
            f"/api/teams/{team_id}/members",
            json={"userName": owner.email},
            headers={"X-XSRF-TOKEN": csrf},
        )
        assert remove_owner.status_code == 400
        inv_resp = await admin_client.post(
            f"/api/teams/{team_id}/invitations",
            json={"email": invitee.email, "role": "MEMBER"},
            headers={"X-XSRF-TOKEN": csrf},
        )
        assert inv_resp.status_code == 201, inv_resp.text
        invitation_id = inv_resp.json()["id"]

    async with AsyncTestClient(app=app) as outsider_accept_client:
        csrf = await _login(outsider_accept_client, outsider.email)
        wrong_user = await outsider_accept_client.post(
            f"/api/teams/{team_id}/invitations/{invitation_id}/accept",
            headers={"X-XSRF-TOKEN": csrf},
        )
        assert wrong_user.status_code == 403

    async with AsyncTestClient(app=app) as invitee_client:
        csrf = await _login(invitee_client, invitee.email)
        accepted = await invitee_client.post(
            f"/api/teams/{team_id}/invitations/{invitation_id}/accept",
            headers={"X-XSRF-TOKEN": csrf},
        )
        assert accepted.status_code in {200, 201}, accepted.text

    async with AsyncTestClient(app=app) as owner_client:
        csrf = await _login(owner_client, owner.email)
        deleted = await owner_client.delete(f"/api/teams/{team_id}", headers={"X-XSRF-TOKEN": csrf})
        assert deleted.status_code in {200, 204}
