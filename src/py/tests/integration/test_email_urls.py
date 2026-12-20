"""Integration tests verifying email URLs emitted by queued team and auth email tasks."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any

import pytest
from litestar.channels.backends.memory import MemoryChannelsBackend
from litestar_email import EmailMultiAlternatives
from litestar_queues import QueuePlugin, QueueService, Worker, WorkerConfig
from litestar_security.accounts import NotificationCommand

from app import config
from app.db import models as m
from app.domain.accounts.security import build_notification_handler
from app.lib.settings import get_settings

if TYPE_CHECKING:
    from httpx import AsyncClient
    from litestar import Litestar

pytestmark = [pytest.mark.anyio, pytest.mark.integration, pytest.mark.teams, pytest.mark.email]


async def test_team_invitation_queued_email_contains_app_url(
    app: Litestar,
    authenticated_client: AsyncClient,
    test_team: m.Team,
    email_outbox: list[Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Creating a team invitation enqueues a task whose worker execution renders the configured app URL."""
    monkeypatch.setattr(config.email, "backend", "memory")
    app_url = get_settings().app.URL.rstrip("/")

    response = await authenticated_client.post(
        f"/api/teams/{test_team.id}/invitations",
        json={"email": "newmember@example.com", "role": m.TeamRoles.MEMBER.value},
    )
    assert response.status_code == 201, response.text
    invitation_id = response.json()["id"]

    queue_cfg = app.plugins.get(QueuePlugin).config
    queue_service = QueueService(
        config=queue_cfg,
        event_publisher=queue_cfg.get_event_publisher(channels_backend=MemoryChannelsBackend(history=100)),
    )
    await queue_service.open()
    try:
        worker = Worker(
            queue_service,
            config=WorkerConfig(queues=("emails",), max_concurrency=1, poll_interval=0.05),
        )
        processed = await worker.run_once()
        await worker.stop()
        assert processed >= 1
    finally:
        await queue_service.close()

    assert len(email_outbox) == 1
    message = email_outbox[0]
    assert isinstance(message, EmailMultiAlternatives)
    assert message.html_body is not None
    expected_path = f"{app_url}/teams/{test_team.id}/invitations/{invitation_id}/accept"
    assert expected_path in message.html_body
    assert "example.com" not in message.html_body


async def test_auth_email_tasks_render_configured_app_urls(
    app: Litestar,
    email_outbox: list[Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Queued verification and password-reset tasks render links rooted at ``settings.app.URL``."""
    monkeypatch.setattr(config.email, "backend", "memory")
    app_url = get_settings().app.URL.rstrip("/")

    queue_cfg = app.plugins.get(QueuePlugin).config
    queue_service = QueueService(
        config=queue_cfg,
        event_publisher=queue_cfg.get_event_publisher(channels_backend=MemoryChannelsBackend(history=100)),
    )
    await queue_service.open()
    try:
        handler = build_notification_handler(queue_service=queue_service)
        expires_at = datetime.now(UTC) + timedelta(hours=1)
        await handler(
            NotificationCommand(
                template="local.verify",
                destination="verify-url@example.com",
                token="verify-token-123",
                expires_at=expires_at,
                return_url=None,
            )
        )
        await handler(
            NotificationCommand(
                template="local.recovery",
                destination="reset-url@example.com",
                token="reset-token-456",
                expires_at=expires_at,
                return_url=None,
            )
        )

        worker = Worker(
            queue_service,
            config=WorkerConfig(queues=("emails",), max_concurrency=2, poll_interval=0.05),
        )
        processed = 0
        for _ in range(4):
            ran = await worker.run_once()
            await worker.stop()
            processed += ran
            if len(email_outbox) >= 2:
                break
    finally:
        await queue_service.close()

    assert processed >= 2
    assert len(email_outbox) == 2
    bodies = [msg.html_body or "" for msg in email_outbox]
    assert any(f"{app_url}/verify-email" in body and "verify-token-123" in body for body in bodies)
    assert any(f"{app_url}/reset-password" in body and "reset-token-456" in body for body in bodies)
