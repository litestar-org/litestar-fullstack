"""Unit tests for QueueSettings, AsyncAPIConfig channel contract, and AutowirePlugin task discovery."""

from __future__ import annotations

import json
from typing import Any, cast

import pytest
from litestar import Litestar
from litestar.channels import ChannelsPlugin
from litestar.channels.backends.memory import MemoryChannelsBackend
from litestar_asyncapi import AsyncAPIPlugin
from litestar_autowire import AutowireConfig, AutowirePlugin, clear_autowire_cache
from litestar_queues import (
    EventStreamConfig,
    QueueConfig,
    QueueEventsConfig,
    QueuePlugin,
    WorkerConfig,
    get_task_registry,
)
from litestar_queues.backends.advanced_alchemy import SQLAlchemyBackendConfig

from app import config as app_config
from app.db import models as m
from app.lib.settings import AppSettings, DatabaseSettings, QueueSettings


def test_queue_settings_worker_wakeups_and_backend_models() -> None:
    pg_db = DatabaseSettings(URL="postgresql+asyncpg://user:pass@localhost:5432/app")
    sqlite_db = DatabaseSettings(URL="sqlite+aiosqlite:///:memory:")
    app_settings = AppSettings(SECRET_KEY="queue-test-secret", ENABLE_INSTRUMENTATION=True)

    q_default = QueueSettings()
    assert q_default.resolve_worker_wakeups(pg_db) is True
    assert q_default.resolve_worker_wakeups(sqlite_db) is False

    q_force_true = QueueSettings(WORKER_WAKEUPS=True)
    assert q_force_true.resolve_worker_wakeups(sqlite_db) is False
    assert q_force_true.resolve_worker_wakeups(pg_db) is True

    pg_cfg = q_default.get_config(
        alchemy_config=pg_db.get_config(),
        db_settings=pg_db,
        app_settings=app_settings,
    )
    assert isinstance(pg_cfg.queue_backend, SQLAlchemyBackendConfig)
    assert pg_cfg.queue_backend.model_class is m.QueueTask
    assert pg_cfg.queue_backend.event_history_model_class is m.QueueEventHistory
    assert pg_cfg.queue_backend.maintenance_model_class is m.QueueMaintenance
    assert pg_cfg.queue_backend.task_reservation_model_class is m.QueueTaskReservation
    assert pg_cfg.queue_backend.worker_wakeups is True
    assert pg_cfg.worker.queues == ("default", "emails", "reports", "maintenance")
    assert pg_cfg.worker.cancel_on_claim_loss is True
    assert pg_cfg.events is not None
    assert pg_cfg.events.channels is None
    assert pg_cfg.events.stream is not None
    assert pg_cfg.events.stream.path == "/api/queues/events"
    assert pg_cfg.events.stream.transports == {"sse", "websocket"}
    assert pg_cfg.events.stream.include_in_schema is True
    assert pg_cfg.events.stream.opt is not None
    assert "auth" in pg_cfg.events.stream.opt
    assert pg_cfg.scheduler_canary_task == "system.scheduler_canary"
    assert pg_cfg.error_sanitizer is not None
    sanitized = pg_cfg.error_sanitizer(RuntimeError("secret password leaked"), cast("Any", None))
    assert sanitized == "Task failed: RuntimeError"
    assert "secret" not in sanitized

    q_no_stream = QueueSettings(STREAM_ENABLED=False)
    no_stream_cfg = q_no_stream.get_config(
        alchemy_config=sqlite_db.get_config(),
        db_settings=sqlite_db,
        app_settings=app_settings,
    )
    assert isinstance(no_stream_cfg.queue_backend, SQLAlchemyBackendConfig)
    assert no_stream_cfg.queue_backend.worker_wakeups is False
    assert no_stream_cfg.events is not None
    assert no_stream_cfg.events.stream is None


def test_asyncapi_channel_contract_and_autowire_queue_discovery() -> None:
    clear_autowire_cache()
    asyncapi_plugin = AsyncAPIPlugin(config=app_config.asyncapi)
    app = Litestar(
        plugins=[
            ChannelsPlugin(backend=MemoryChannelsBackend(history=100), arbitrary_channels_allowed=True),
            QueuePlugin(
                config=QueueConfig(
                    queue_backend="memory",
                    worker=WorkerConfig(placement="asgi"),
                    events=QueueEventsConfig(
                        stream=EventStreamConfig(
                            path="/api/queues/events",
                            transports={"sse", "websocket"},
                            unauthenticated_access="allow",
                            include_in_schema=True,
                        )
                    ),
                )
            ),
            asyncapi_plugin,
            AutowirePlugin(
                config=AutowireConfig(
                    domain_packages=["app.domain.accounts", "app.domain.system"],
                    discover_controllers=False,
                    discover_listeners=False,
                )
            ),
        ]
    )
    schema = json.loads(asyncapi_plugin.get_asyncapi_json(app))
    assert schema.get("asyncapi") == "3.1.0"
    channels = schema.get("channels", {})
    assert "/api/queues/events/global" in channels
    assert "/api/queues/events/sse/global" in channels
    assert channels["/api/queues/events/global"]["address"] == "/api/queues/events/global"

    schemas = schema.get("components", {}).get("schemas", {})
    payload_schema = schemas.get("QueueEvent")
    assert payload_schema is not None
    props = set(payload_schema.get("properties", {}).keys())
    assert {"type", "scope", "taskId", "taskName", "queue", "occurredAt"}.issubset(props)

    registry = get_task_registry()
    for expected in (
        "system.cleanup_auth_tokens",
        "system.scheduler_canary",
        "reports.export_team_summary",
        "accounts.refresh_oauth_tokens",
        "email.send",
    ):
        assert expected in registry


@pytest.mark.anyio
async def test_queue_stream_channel_authorizer_enforces_superuser_and_task_owner(tmp_path: Any) -> None:
    from types import SimpleNamespace
    from uuid import uuid4

    from advanced_alchemy.base import orm_registry
    from litestar_queues import QueueService
    from litestar_security.context import AuthorizationSnapshot, Principal, SecurityContext

    from app.domain.system.jobs import export_team_summary

    db_settings = DatabaseSettings(URL=f"sqlite+aiosqlite:///{tmp_path / 'stream_auth.sqlite3'}")
    db_cfg = db_settings.get_config()
    async with db_cfg.get_engine().begin() as conn:
        await conn.run_sync(orm_registry.metadata.create_all)

    owner_id = str(uuid4())
    other_id = str(uuid4())
    q_cfg = QueueSettings(PLACEMENT="external").get_config(
        alchemy_config=db_cfg,
        db_settings=db_settings,
        app_settings=AppSettings(SECRET_KEY="stream-auth-secret"),
    )
    queue_svc = QueueService(
        config=q_cfg,
        event_publisher=q_cfg.get_event_publisher(channels_backend=MemoryChannelsBackend(history=100)),
    )
    await queue_svc.open()
    try:
        enqueued = await queue_svc.enqueue(
            export_team_summary,
            team_id=str(uuid4()),
            requested_by_id=owner_id,
            metadata={"requested_by_id": owner_id},
        )
        task_id = enqueued.id
    finally:
        await queue_svc.close()

    assert q_cfg.events is not None
    assert q_cfg.events.stream is not None
    authorizer = q_cfg.events.stream.channel_authorizer
    assert authorizer is not None

    import inspect

    async def _check(conn: Any, scope: Any, target: str | None) -> bool:
        outcome = authorizer(cast("Any", conn), scope, target)
        return bool(await outcome) if inspect.isawaitable(outcome) else bool(outcome)

    unauth_conn = SimpleNamespace(scope={})
    assert await _check(unauth_conn, "global", None) is False

    regular_conn = SimpleNamespace(scope={"user": Principal(id=owner_id, user=SimpleNamespace(is_superuser=False))})
    other_conn = SimpleNamespace(scope={"user": Principal(id=other_id, user=SimpleNamespace(is_superuser=False))})
    admin_conn = SimpleNamespace(
        scope={
            "user": Principal(id=str(uuid4()), user=SimpleNamespace(is_superuser=False)),
            "auth": SecurityContext(
                session=cast("Any", None),
                authorization=AuthorizationSnapshot(roles=frozenset({"superuser"})),
            ),
        }
    )

    assert await _check(regular_conn, "global", None) is False
    assert await _check(regular_conn, "task", str(task_id)) is True
    assert await _check(other_conn, "task", str(task_id)) is False
    assert await _check(admin_conn, "global", None) is True
    assert await _check(admin_conn, "task", str(task_id)) is True
