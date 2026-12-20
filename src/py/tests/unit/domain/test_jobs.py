"""Unit tests for background and scheduled @task jobs."""

from __future__ import annotations

from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any
from uuid import uuid4

import httpx2
import pytest
from advanced_alchemy.base import orm_registry
from litestar_email import InMemoryBackend
from litestar_email.exceptions import EmailAuthenticationError
from litestar_queues import NonRetryableError, QueueConfig, QueueService, WorkerConfig
from litestar_security.providers.oauth import ProviderGrant, ProviderIdentity, ProviderTokenSet, SecretStr
from sqlalchemy import event, select

from app import config as app_config
from app.db import models as m
from app.domain.accounts.jobs import run_refresh_oauth_tokens, send_email_task
from app.domain.accounts.security import OAuthAccountStore, build_oauth_protector
from app.domain.system.jobs import (
    export_team_summary,
    run_cleanup_auth_tokens,
    run_export_team_summary,
    scheduler_canary,
)
from app.lib.email import AppEmailService
from app.lib.settings import AppSettings, DatabaseSettings, Settings

if TYPE_CHECKING:
    from pathlib import Path

    from advanced_alchemy.extensions.litestar import SQLAlchemyAsyncConfig
    from litestar_security.providers.oauth import LinkedProviderAccount

pytestmark = pytest.mark.anyio

GITHUB_SETTINGS = Settings(
    app=AppSettings(
        SECRET_KEY="refresh-roundtrip-secret",
        GITHUB_OAUTH2_CLIENT_ID="gh-client-id",
        GITHUB_OAUTH2_CLIENT_SECRET="gh-client-secret",
    )
)
GITHUB_IDENTITY = ProviderIdentity(
    provider="github",
    issuer="https://github.com",
    subject="sub-123",
    email="oauth-user@example.com",
    email_verified=True,
    display_name="OAuth User",
    raw_claims={},
)
GITHUB_SCOPES = frozenset({"read:user", "user:email"})


async def _public_dns(_host: str, _port: int) -> list[str]:
    return ["140.82.121.4"]


async def _make_db(tmp_path: Path, name: str) -> SQLAlchemyAsyncConfig:
    db_cfg = DatabaseSettings(URL=f"sqlite+aiosqlite:///{tmp_path / name}").get_config()
    async with db_cfg.get_engine().begin() as conn:
        await conn.run_sync(orm_registry.metadata.create_all)
    return db_cfg


async def test_email_queue_tasks_deliver_to_inmemory_outbox(monkeypatch: pytest.MonkeyPatch) -> None:
    InMemoryBackend.clear()
    monkeypatch.setattr(app_config.email, "backend", "memory")

    welcome_msg = AppEmailService.build_welcome_message(email="alice@example.com", user_name="Alice")
    invite_msg = AppEmailService.build_team_invitation_message(
        invitee_email="bob@example.com",
        inviter_name="Alice",
        team_name="Core Team",
        invitation_url="https://app.example.com/invite/abc",
    )

    sent_welcome = await send_email_task(payload=welcome_msg.to_dict())
    sent_invite = await send_email_task(payload=invite_msg.to_dict())

    assert sent_welcome == 1
    assert sent_invite == 1
    assert len(InMemoryBackend.outbox) == 2
    assert InMemoryBackend.outbox[0].to == ["alice@example.com"]
    assert InMemoryBackend.outbox[1].to == ["bob@example.com"]

    async def _fail_send_messages(self: Any, messages: Any) -> int:
        _ = (self, messages)
        msg = "invalid smtp credentials"
        raise EmailAuthenticationError(msg)

    monkeypatch.setattr(InMemoryBackend, "send_messages", _fail_send_messages)
    with pytest.raises(NonRetryableError):
        await send_email_task(payload=welcome_msg.to_dict())


async def test_cleanup_auth_tokens_prunes_expired_tokens_and_rate_limit_store(tmp_path: Path) -> None:
    db_cfg = await _make_db(tmp_path, "cleanup_jobs.sqlite3")
    now = datetime.now(UTC)
    expired = now - timedelta(hours=2)
    future = now + timedelta(hours=2)

    async with db_cfg.get_session() as session:
        session.add_all(
            [
                m.PurposeToken(
                    token_id="tok-expired",
                    token_hash="a" * 64,
                    purpose="verify",
                    expires_at=expired,
                ),
                m.PurposeToken(
                    token_id="tok-live",
                    token_hash="b" * 64,
                    purpose="verify",
                    expires_at=future,
                ),
                m.AppStore(
                    namespace="rate_limit",
                    key="rl:expired",
                    value=b"1",
                    expires_at=expired,
                ),
                m.AppStore(
                    namespace="rate_limit",
                    key="rl:live",
                    value=b"1",
                    expires_at=future,
                ),
            ]
        )
        await session.commit()

    counts = await run_cleanup_auth_tokens(db_cfg)
    assert counts["purpose_tokens"] == 1
    assert counts["rate_limit_entries"] == 1

    async with db_cfg.get_session() as session:
        remaining_tokens = (await session.scalars(select(m.PurposeToken.token_id))).all()
        assert list(remaining_tokens) == ["tok-live"]
        remaining_rl = (await session.scalars(select(m.AppStore.key).where(m.AppStore.namespace == "rate_limit"))).all()
        assert list(remaining_rl) == ["rl:live"]

    canary = await scheduler_canary()
    assert canary["status"] == "ok"


async def test_export_team_summary_and_missing_team_non_retryable(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db_cfg = await _make_db(tmp_path, "reports_jobs.sqlite3")
    monkeypatch.setattr(app_config, "alchemy", db_cfg)

    async with db_cfg.get_session() as session:
        user = m.User(email="owner@example.com", name="Owner", is_active=True, is_verified=True)
        team = m.Team(name="Platform", slug="platform")
        tag = m.Tag(name="backend", slug="backend")
        team.tags.append(tag)
        session.add_all([user, team, tag])
        await session.flush()
        session.add(m.TeamMember(user_id=user.id, team_id=team.id, role=m.TeamRoles.ADMIN, is_owner=True))
        await session.commit()
        team_id = str(team.id)
        user_id = str(user.id)

    queue_service = QueueService(
        config=QueueConfig(
            queue_backend="memory",
            execution_backend="immediate",
            worker=WorkerConfig(placement="external"),
        )
    )
    await queue_service.open()
    try:
        record = await queue_service.enqueue(
            export_team_summary,
            team_id=team_id,
            requested_by_id=user_id,
        )
        assert record.status == "completed"
        assert record.result is not None
        assert record.result["team_name"] == "Platform"
        assert record.result["member_count"] == 1
        assert record.result["tag_count"] == 1
    finally:
        await queue_service.close()

    with pytest.raises(NonRetryableError):
        await run_export_team_summary(db_cfg, team_id=str(uuid4()), requested_by_id=user_id)


async def test_refresh_oauth_tokens_with_no_configured_providers(tmp_path: Path) -> None:
    db_cfg = await _make_db(tmp_path, "oauth_refresh.sqlite3")
    settings = Settings(app=AppSettings(SECRET_KEY="refresh-test-secret"))
    result = await run_refresh_oauth_tokens(db_cfg, settings=settings)
    assert result == {"processed": 0, "refreshed": 0, "skipped": 0, "failed": 0}


def _expiring_tokens(access_token: str, *, now: datetime) -> ProviderTokenSet:
    return ProviderTokenSet(
        access_token=SecretStr(access_token),
        token_type="Bearer",
        scopes=GITHUB_SCOPES,
        expires_at=now + timedelta(minutes=2),
        refresh_token=SecretStr("old-refresh"),
        id_token=SecretStr("old-id-token"),
    )


async def _link_expiring_github_account(
    alchemy_config: SQLAlchemyAsyncConfig,
    *,
    now: datetime,
) -> tuple[OAuthAccountStore, LinkedProviderAccount]:
    async with alchemy_config.get_session() as db_session:
        user = m.User(email="oauth-user@example.com", name="OAuth User", is_active=True, is_verified=True)
        db_session.add(user)
        await db_session.commit()
    store = OAuthAccountStore(alchemy_config, build_oauth_protector(GITHUB_SETTINGS))
    linked = await store.link(
        account_id=str(user.id),
        identity=GITHUB_IDENTITY,
        grant=ProviderGrant(scopes=GITHUB_SCOPES, expires_at=now + timedelta(minutes=2)),
        tokens=_expiring_tokens("old-access", now=now),
        retain_tokens=True,
        now=now,
    )
    return store, linked


async def test_refresh_oauth_tokens_round_trips_store_aead_and_preserves_tokens(tmp_path: Path) -> None:
    db_cfg = await _make_db(tmp_path, "oauth_refresh_roundtrip.sqlite3")
    now = datetime.now(UTC)
    store, linked = await _link_expiring_github_account(db_cfg, now=now)

    def _mock_handler(request: httpx2.Request) -> httpx2.Response:
        assert request.url.path == "/login/oauth/access_token"
        assert request.headers.get("host") == "github.com"
        return httpx2.Response(
            200,
            json={
                "access_token": "new-access-token",
                "token_type": "Bearer",
                "refresh_token": "new-refresh-token",
                "id_token": "old-id-token",
                "expires_in": 3600,
                "scope": "read:user,user:email",
            },
        )

    counts = await run_refresh_oauth_tokens(
        db_cfg,
        settings=GITHUB_SETTINGS,
        transport=httpx2.MockTransport(_mock_handler),
        resolver=_public_dns,
    )
    assert counts == {"processed": 1, "refreshed": 1, "skipped": 0, "failed": 0}

    refreshed = await store.get_tokens(provider_account_id=linked.provider_account_id, now=now)
    assert refreshed is not None
    assert refreshed.tokens.access_token.get_secret_value() == "new-access-token"
    assert refreshed.tokens.refresh_token is not None
    assert refreshed.tokens.refresh_token.get_secret_value() == "new-refresh-token"
    assert refreshed.tokens.id_token is not None
    assert refreshed.tokens.id_token.get_secret_value() == "old-id-token"
    assert refreshed.tokens.scopes == GITHUB_SCOPES


async def test_refresh_oauth_tokens_discards_tokens_on_invalid_grant(tmp_path: Path) -> None:
    db_cfg = await _make_db(tmp_path, "oauth_refresh_invalid_grant.sqlite3")
    now = datetime.now(UTC)
    store, linked = await _link_expiring_github_account(db_cfg, now=now)

    def _invalid_grant(request: httpx2.Request) -> httpx2.Response:
        _ = request
        return httpx2.Response(400, json={"error": "invalid_grant", "error_description": "expired"})

    counts = await run_refresh_oauth_tokens(
        db_cfg,
        settings=GITHUB_SETTINGS,
        transport=httpx2.MockTransport(_invalid_grant),
        resolver=_public_dns,
    )
    assert counts == {"processed": 1, "refreshed": 0, "skipped": 0, "failed": 1}
    assert await store.get_tokens(provider_account_id=linked.provider_account_id, now=now) is None


async def test_refresh_oauth_tokens_holds_no_database_connection_while_calling_the_provider(tmp_path: Path) -> None:
    alchemy_config = await _make_db(tmp_path, "oauth_refresh_connections.sqlite3")
    await _link_expiring_github_account(alchemy_config, now=datetime.now(UTC))
    connections: Counter[str] = Counter()
    sync_engine = alchemy_config.get_engine().sync_engine
    event.listen(sync_engine, "connect", lambda *_: connections.update(["open"]))
    event.listen(sync_engine, "close", lambda *_: connections.subtract(["open"]))
    open_during_provider_calls: list[int] = []

    def _provider(request: httpx2.Request) -> httpx2.Response:
        _ = request
        open_during_provider_calls.append(connections["open"])
        return httpx2.Response(
            200,
            json={
                "access_token": "new-access-token",
                "token_type": "Bearer",
                "expires_in": 3600,
                "scope": "read:user,user:email",
            },
        )

    counts = await run_refresh_oauth_tokens(
        alchemy_config,
        settings=GITHUB_SETTINGS,
        transport=httpx2.MockTransport(_provider),
        resolver=_public_dns,
    )

    assert counts == {"processed": 1, "refreshed": 1, "skipped": 0, "failed": 0}
    assert open_during_provider_calls == [0]


async def test_refresh_oauth_tokens_keeps_the_tokens_of_a_sign_in_made_during_the_provider_call(tmp_path: Path) -> None:
    alchemy_config = await _make_db(tmp_path, "oauth_refresh_sign_in.sqlite3")
    now = datetime.now(UTC)
    store, linked = await _link_expiring_github_account(alchemy_config, now=now)

    async def _provider(request: httpx2.Request) -> httpx2.Response:
        _ = request
        await store.login(
            GITHUB_IDENTITY,
            ProviderGrant(scopes=GITHUB_SCOPES, expires_at=now + timedelta(minutes=2)),
            _expiring_tokens("signed-in-access", now=now),
            provision_unknown=False,
            retain_tokens=True,
            now=now,
        )
        return httpx2.Response(
            200,
            json={
                "access_token": "refreshed-access",
                "token_type": "Bearer",
                "expires_in": 3600,
                "scope": "read:user,user:email",
            },
        )

    counts = await run_refresh_oauth_tokens(
        alchemy_config,
        settings=GITHUB_SETTINGS,
        transport=httpx2.MockTransport(_provider),
        resolver=_public_dns,
    )

    assert counts == {"processed": 1, "refreshed": 0, "skipped": 1, "failed": 0}
    stored = await store.get_tokens(provider_account_id=linked.provider_account_id, now=now)
    assert stored is not None
    assert stored.tokens.access_token.get_secret_value() == "signed-in-access"
