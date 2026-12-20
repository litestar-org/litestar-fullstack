"""Background ``litestar-queues`` task for refreshing expiring OAuth access tokens."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Literal, cast

import structlog
from litestar_queues import RetryBackoff, get_current_task_context, task
from litestar_security.providers.oauth import (
    GitHubOAuthProvider,
    OAuthAccountError,
    OAuthProvider,
    SecretStr,
)
from litestar_security.providers.oauth import (
    OAuthAccountService as SecurityOAuthAccountService,
)

from app.domain.accounts.security import OAuthAccountStore, build_oauth_protector
from app.domain.accounts.services import OAuthAccountService
from app.lib.settings import Settings, get_settings

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable, Sequence

    import httpx2
    from advanced_alchemy.extensions.litestar import SQLAlchemyAsyncConfig

    from app.db import models as m

    _DNSResolver = Callable[[str, int], Awaitable[Sequence[str]]]

__all__ = ("refresh_oauth_tokens", "run_refresh_oauth_tokens")

logger = structlog.get_logger(__name__)
REFRESH_WINDOW_MINUTES = 10

_RefreshOutcome = Literal["refreshed", "skipped", "failed"]


async def run_refresh_oauth_tokens(
    alchemy_config: SQLAlchemyAsyncConfig,
    *,
    settings: Settings | None = None,
    transport: httpx2.AsyncBaseTransport | None = None,
    resolver: _DNSResolver | None = None,
) -> dict[str, int]:
    """Refresh AES-GCM-protected OAuth tokens nearing expiration via ``OAuthAccountService.refresh()``.

    Expiring accounts are listed in one short transaction and each token read/update runs in its own
    short-lived session, so no database connection is held open during upstream provider calls.

    Returns:
        Summary counts mapping for ``processed``, ``refreshed``, ``skipped``, and ``failed`` accounts.
    """
    active_settings = settings or get_settings()
    counts = {"processed": 0, "refreshed": 0, "skipped": 0, "failed": 0}
    providers = _configured_providers(active_settings, transport=transport, resolver=resolver)
    if not providers:
        return counts

    context = get_current_task_context()
    store = OAuthAccountStore(alchemy_config, build_oauth_protector(active_settings))
    refresh_service = SecurityOAuthAccountService(store=store)
    now = datetime.now(UTC)
    try:
        async with OAuthAccountService.new(config=alchemy_config) as oauth_accounts:
            expiring_accounts = await oauth_accounts.list_expiring(
                before=now + timedelta(minutes=REFRESH_WINDOW_MINUTES)
            )
        for position, oauth_account in enumerate(expiring_accounts, start=1):
            counts["processed"] += 1
            if context is not None:
                await context.progress(
                    current=position,
                    total=len(expiring_accounts),
                    message=f"Refreshing {oauth_account.oauth_name} token",
                )
            outcome = await _refresh_account(
                oauth_account,
                store=store,
                refresh_service=refresh_service,
                providers=providers,
                now=now,
            )
            counts[outcome] += 1
    finally:
        for provider in providers.values():
            await provider.aclose()

    if context is not None:
        await context.log("OAuth token refresh job completed")
    await logger.ainfo("OAuth refresh job complete", **counts)
    return counts


@task(
    "accounts.refresh_oauth_tokens",
    queue="maintenance",
    cron="*/15 * * * *",
    retries=3,
    retry_backoff=RetryBackoff(initial_delay=5.0, multiplier=2.0, max_delay=300.0),
    unique_by="task",
    resident_only=True,
)
async def refresh_oauth_tokens() -> dict[str, int]:
    """Scheduled task refreshing OAuth access tokens nearing expiration.

    Returns:
        Summary counts mapping for ``processed``, ``refreshed``, ``skipped``, and ``failed`` accounts.
    """
    from app import config

    return await run_refresh_oauth_tokens(config.alchemy)


def _configured_providers(
    settings: Settings,
    *,
    transport: httpx2.AsyncBaseTransport | None,
    resolver: _DNSResolver | None,
) -> dict[str, GitHubOAuthProvider]:
    providers: dict[str, GitHubOAuthProvider] = {}
    if settings.app.github_oauth_enabled:
        providers["github"] = GitHubOAuthProvider(
            client_id=settings.app.GITHUB_OAUTH2_CLIENT_ID,
            client_secret=SecretStr(settings.app.GITHUB_OAUTH2_CLIENT_SECRET),
            transport=transport,
            resolver=resolver,
        )
    return providers


async def _refresh_account(
    oauth_account: m.UserOAuthAccount,
    *,
    store: OAuthAccountStore,
    refresh_service: SecurityOAuthAccountService,
    providers: dict[str, GitHubOAuthProvider],
    now: datetime,
) -> _RefreshOutcome:
    provider = providers.get(oauth_account.oauth_name)
    if provider is None or oauth_account.protected_tokens is None or oauth_account.key_version is None:
        return "skipped"

    provider_account_id = str(oauth_account.id)
    try:
        stored = await store.get_tokens(provider_account_id, now=now)
        if stored is None or stored.tokens.refresh_token is None or not stored.tokens.refresh_token.get_secret_value():
            return "skipped"
        await refresh_service.refresh(provider_account_id, cast("OAuthProvider", provider), now=now)
    except OAuthAccountError as error:
        if error.code == "oauth_refresh_raced":
            return "skipped"
        await logger.awarning(
            "OAuth token refresh failed",
            provider=oauth_account.oauth_name,
            error_type=type(error).__name__,
            error_code=error.code,
        )
        return "failed"
    except Exception as error:  # noqa: BLE001
        await logger.awarning(
            "OAuth token refresh failed",
            provider=oauth_account.oauth_name,
            error_type=type(error).__name__,
        )
        return "failed"
    else:
        return "refreshed"
