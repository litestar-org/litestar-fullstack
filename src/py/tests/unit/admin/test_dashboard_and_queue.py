"""Unit/HTTP tests for Admin SecureControllers, DashboardQueryService, AuditLogService, and AdminQueueController."""

from __future__ import annotations

from typing import TYPE_CHECKING
from uuid import uuid4

import pytest
from litestar.testing import AsyncTestClient
from litestar_queues import QueueConfig, QueuePlugin, QueueService, WorkerConfig

from app.db import models as m
from app.domain.admin.controllers import (
    AdminQueueController,
    AdminTeamsController,
    AdminUsersController,
    AuditController,
    DashboardController,
)
from app.domain.admin.services import AuditLogService, DashboardQueryService
from app.domain.system.jobs import scheduler_canary
from tests.unit.helpers import build_unit_app, login_csrf_client, seed_test_user

if TYPE_CHECKING:
    from pathlib import Path

    from advanced_alchemy.extensions.litestar import SQLAlchemyAsyncConfig
    from litestar import Litestar

pytestmark = pytest.mark.anyio


async def _build_admin_app(tmp_path: Path, name: str) -> tuple[Litestar, SQLAlchemyAsyncConfig]:
    queue_cfg = QueueConfig(
        queue_backend="memory",
        execution_backend="local",
        worker=WorkerConfig(placement="external"),
    )
    app, db_cfg, _ = await build_unit_app(
        tmp_path,
        name,
        secret_key="admin-test-secret",
        route_handlers=[
            DashboardController,
            AdminUsersController,
            AdminTeamsController,
            AuditController,
            AdminQueueController,
        ],
        extra_plugins=[QueuePlugin(config=queue_cfg)],
    )
    return app, db_cfg


_seed_user = seed_test_user
_login = login_csrf_client


async def test_admin_guards_dashboard_query_service_users_and_queues(tmp_path: Path) -> None:
    app, db_cfg = await _build_admin_app(tmp_path, "admin.sqlite3")
    admin = await _seed_user(db_cfg, email="root@example.com", is_superuser=True)
    member = await _seed_user(db_cfg, email="regular@example.com", is_superuser=False, with_mfa=False)
    mfa_user = await _seed_user(db_cfg, email="mfa-user@example.com", is_superuser=False, with_mfa=True)

    async with db_cfg.get_session() as session:
        session.add(m.Team(name="Ops", slug="ops"))
        await session.commit()

    async with AuditLogService.new(config=db_cfg) as audit_svc:
        await audit_svc.log_action(action="user.login", actor_id=admin.id, actor_email=admin.email)

    async with DashboardQueryService.new(config=db_cfg) as query_svc:
        stats = await query_svc.get_stats()
        assert stats.total_users == 3
        assert stats.active_users == 3
        assert stats.verified_users == 3
        assert stats.total_teams == 1
        assert stats.events_today >= 1

    async with AsyncTestClient(app=app) as user_client:
        await _login(user_client, member.email)
        assert (await user_client.get("/api/admin/dashboard/stats")).status_code == 403
        assert (await user_client.get("/api/admin/users/")).status_code == 403
        assert (await user_client.get("/api/admin/queues/tasks")).status_code == 403
        assert (await user_client.get("/api/admin/audit/")).status_code == 403

    async with AsyncTestClient(app=app) as admin_client:
        csrf = await _login(admin_client, admin.email)

        dash_resp = await admin_client.get("/api/admin/dashboard/stats")
        assert dash_resp.status_code == 200
        assert dash_resp.json()["totalUsers"] == 3
        assert dash_resp.json()["totalTeams"] == 1

        detail_resp = await admin_client.get(f"/api/admin/users/{mfa_user.id}")
        assert detail_resp.status_code == 200
        detail_body = detail_resp.json()
        assert detail_body["hasPassword"] is True
        assert detail_body["isTwoFactorEnabled"] is True

        self_del = await admin_client.delete(
            f"/api/admin/users/{admin.id}",
            headers={"X-XSRF-TOKEN": csrf},
        )
        assert self_del.status_code == 403

        queue_svc: QueueService = app.plugins.get(QueuePlugin).get_service()
        enqueued = await queue_svc.enqueue(scheduler_canary)

        list_resp = await admin_client.get("/api/admin/queues/tasks")
        assert list_resp.status_code == 200
        list_body = list_resp.json()
        assert list_body["total"] >= 1
        assert any(item["taskId"] == str(enqueued.id) for item in list_body["items"])

        cancel_resp = await admin_client.post(
            f"/api/admin/queues/tasks/{enqueued.id}/cancel",
            headers={"X-XSRF-TOKEN": csrf},
        )
        assert cancel_resp.status_code in {200, 201}, cancel_resp.text
        assert cancel_resp.json()["cancelled"] is True

        missing_cancel = await admin_client.post(
            f"/api/admin/queues/tasks/{uuid4()}/cancel",
            headers={"X-XSRF-TOKEN": csrf},
        )
        assert missing_cancel.status_code == 404


async def test_recent_activity_reports_the_recorded_ip_address(tmp_path: Path) -> None:
    app, db_cfg = await _build_admin_app(tmp_path, "admin_activity.sqlite3")
    admin = await _seed_user(db_cfg, email="root@example.com", is_superuser=True)
    async with AuditLogService.new(config=db_cfg) as audit_svc:
        await audit_svc.log_action(
            action="user.login",
            actor_id=admin.id,
            actor_email=admin.email,
            ip_address="203.0.113.7",
        )

    async with AsyncTestClient(app=app) as admin_client:
        await _login(admin_client, admin.email)
        activity_resp = await admin_client.get("/api/admin/dashboard/activity")

    assert activity_resp.status_code == 200
    logins = [entry for entry in activity_resp.json()["activities"] if entry["action"] == "user.login"]
    assert [entry["ipAddress"] for entry in logins] == ["203.0.113.7"]


async def test_admin_team_update_audits_only_the_fields_sent(tmp_path: Path) -> None:
    app, db_cfg = await _build_admin_app(tmp_path, "admin_team_audit.sqlite3")
    admin = await _seed_user(db_cfg, email="root@example.com", is_superuser=True)
    async with db_cfg.get_session() as session:
        team = m.Team(name="Ops", slug="ops")
        session.add(team)
        await session.commit()
        team_id = team.id

    async with AsyncTestClient(app=app) as admin_client:
        csrf = await _login(admin_client, admin.email)
        update_resp = await admin_client.patch(
            f"/api/admin/teams/{team_id}",
            json={"name": "Operations"},
            headers={"X-XSRF-TOKEN": csrf},
        )
        assert update_resp.status_code == 200, update_resp.text
        assert update_resp.json()["slug"] == "operations"
        audit_resp = await admin_client.get(f"/api/admin/audit/target/team/{team_id}")

    assert audit_resp.status_code == 200
    assert [entry["details"] for entry in audit_resp.json()["items"]] == [{"changes": ["name"]}]

    # Verify AuditFilterSet custom hooks preserve exact action and end_date wire parameters
    openapi_params = {
        param["name"]
        for param in app.openapi_schema.to_schema()["paths"]["/api/admin/audit"]["get"].get("parameters", [])
    }
    assert "action" in openapi_params
    assert "end_date" in openapi_params
    assert "endDate" not in openapi_params

    async with AsyncTestClient(app=app) as admin_client:
        await _login(admin_client, admin.email)
        filtered = await admin_client.get(
            "/api/admin/audit/",
            params={"action": "admin.team.update", "end_date": "2099-01-01T00:00:00Z"},
        )
        assert filtered.status_code == 200, filtered.text
        assert len(filtered.json()["items"]) == 1
        assert filtered.json()["items"][0]["action"] == "admin.team.update"

        past_filtered = await admin_client.get(
            "/api/admin/audit/",
            params={"action": "admin.team.update", "end_date": "2000-01-01T00:00:00Z"},
        )
        assert past_filtered.status_code == 200, past_filtered.text
        assert past_filtered.json()["items"] == []


async def test_admin_queue_status_filter_validates_task_status(tmp_path: Path) -> None:
    app, db_cfg = await _build_admin_app(tmp_path, "admin_queue_status.sqlite3")
    admin = await _seed_user(db_cfg, email="root@example.com", is_superuser=True)
    async with AsyncTestClient(app=app) as admin_client:
        await _login(admin_client, admin.email)
        queue_svc: QueueService = app.plugins.get(QueuePlugin).get_service()
        enqueued = await queue_svc.enqueue(scheduler_canary)

        filtered = await admin_client.get("/api/admin/queues/tasks", params={"status": "pending"})
        assert filtered.status_code == 200
        assert any(item["taskId"] == str(enqueued.id) for item in filtered.json()["items"])

        invalid = await admin_client.get("/api/admin/queues/tasks", params={"status": "bogus"})
        assert invalid.status_code == 400
