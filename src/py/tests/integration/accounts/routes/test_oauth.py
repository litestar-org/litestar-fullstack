"""Integration tests for ``litestar-security`` OAuth2/OIDC routes and transaction security."""

from __future__ import annotations

from functools import partial
from typing import TYPE_CHECKING, Any
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from litestar import Litestar
from litestar.testing import AsyncTestClient
from litestar_email import EmailConfig
from litestar_security.providers.oauth import GitHubOAuthProvider

from app import config
from app.domain.accounts.security import build_security_config
from app.lib.settings import get_settings
from app.server.core import ApplicationCore

if TYPE_CHECKING:
    from collections.abc import Sequence

    from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

pytestmark = [pytest.mark.anyio, pytest.mark.integration, pytest.mark.auth, pytest.mark.endpoints]

_SPA_CALLBACK = "/auth/github/callback"


async def _public_resolver(_host: str, _port: int) -> Sequence[str]:
    return ("140.82.112.3",)


def _github_api(request: httpx.Request) -> httpx.Response:
    if request.url.path == "/login/oauth/access_token":
        return httpx.Response(
            200, json={"access_token": "gho_test", "token_type": "bearer", "scope": "read:user,user:email"}
        )
    if request.url.path == "/user":
        return httpx.Response(200, json={"id": 583231, "login": "octocat", "name": "The Octocat"})
    if request.url.path == "/user/emails":
        return httpx.Response(200, json=[{"email": "octocat@example.com", "verified": True, "primary": True}])
    return httpx.Response(404)


def _fake_github(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        "app.domain.accounts.security._config.GitHubOAuthProvider",
        partial(GitHubOAuthProvider, transport=httpx.MockTransport(_github_api), resolver=_public_resolver),
    )


async def _begin_github_login(client: AsyncTestClient[Litestar]) -> str:
    response = await client.get(
        "/api/auth/oauth/github/login", params={"return_to": _SPA_CALLBACK}, follow_redirects=False
    )
    assert response.status_code in {302, 303, 307}, response.text
    return parse_qs(urlparse(response.headers["location"]).query)["state"][0]


def _build_oauth_app(
    engine: AsyncEngine,
    sessionmaker: async_sessionmaker[AsyncSession],
    monkeypatch: pytest.MonkeyPatch,
) -> Litestar:
    """Create a Litestar app with GitHub OAuth configured."""
    settings = get_settings()
    monkeypatch.setattr(settings.app, "URL", "https://app.example.test")
    monkeypatch.setattr(settings.app, "GITHUB_OAUTH2_CLIENT_ID", "gh-test-client-id")
    monkeypatch.setattr(settings.app, "GITHUB_OAUTH2_CLIENT_SECRET", "gh-test-client-secret")

    queue_config = settings.queues.get_config(
        alchemy_config=config.alchemy,
        db_settings=settings.db,
        app_settings=settings.app,
    )
    security_config = build_security_config(settings, config.alchemy)
    app_instance = Litestar(
        plugins=[
            ApplicationCore(
                security_config=security_config,
                queue_config=queue_config,
                email_config=EmailConfig(backend="memory"),
            )
        ]
    )
    app_instance.state[config.alchemy.engine_app_state_key] = engine
    app_instance.state[config.alchemy.session_maker_app_state_key] = sessionmaker
    return app_instance


async def test_public_auth_config_reflects_enabled_oauth_providers(
    engine: AsyncEngine,
    sessionmaker: async_sessionmaker[AsyncSession],
    db_schema: None,
    _patch_db: None,
    db_cleanup: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """``GET /api/config/auth`` reports configured OAuth providers, passkeys, and MFA flags."""
    _ = (db_schema, _patch_db, db_cleanup)
    oauth_app = _build_oauth_app(engine, sessionmaker, monkeypatch)
    async with AsyncTestClient(app=oauth_app) as client:
        response = await client.get("/api/config/auth")
        assert response.status_code == 200
        payload = response.json()
        assert payload["githubEnabled"] is True
        assert payload["passkeysEnabled"] is True
        assert payload["mfaEnabled"] is True


async def test_github_oauth_login_redirect_and_tampered_state_rejection(
    engine: AsyncEngine,
    sessionmaker: async_sessionmaker[AsyncSession],
    db_schema: None,
    _patch_db: None,
    db_cleanup: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """GitHub login issues a signed redirect with state and rejects tampered callback state."""
    _ = (db_schema, _patch_db, db_cleanup)
    oauth_app = _build_oauth_app(engine, sessionmaker, monkeypatch)
    async with AsyncTestClient(app=oauth_app) as client:
        response = await client.get(
            "/api/auth/oauth/github/login",
            params={"return_to": "/home"},
            follow_redirects=False,
        )
        assert response.status_code in {302, 303, 307}, response.text
        location = response.headers.get("location", "")
        parsed = urlparse(location)
        assert parsed.scheme == "https"
        assert parsed.hostname == "github.com"
        query = parse_qs(parsed.query)
        assert query.get("client_id") == ["gh-test-client-id"]
        assert "state" in query
        assert len(query["state"][0]) > 10

        tampered = await client.get(
            "/api/auth/oauth/github/callback",
            params={"code": "fake-auth-code", "state": "tampered-invalid-state"},
            follow_redirects=False,
        )
        assert tampered.status_code == 303, tampered.text
        assert tampered.headers["location"] == f"{_SPA_CALLBACK}?error=invalid_callback"

        missing_state = await client.get(
            "/api/auth/oauth/github/callback",
            params={"code": "fake-auth-code"},
            follow_redirects=False,
        )
        assert missing_state.status_code == 303, missing_state.text
        assert missing_state.headers["location"] == f"{_SPA_CALLBACK}?error=invalid_callback"


async def test_github_callback_signs_in_and_returns_to_the_spa(
    engine: AsyncEngine,
    sessionmaker: async_sessionmaker[AsyncSession],
    db_schema: None,
    _patch_db: None,
    db_cleanup: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A completed GitHub sign-in redirects the browser to the SPA with a live session."""
    _ = (db_schema, _patch_db, db_cleanup)
    _fake_github(monkeypatch)
    oauth_app = _build_oauth_app(engine, sessionmaker, monkeypatch)
    async with AsyncTestClient(app=oauth_app, base_url="https://app.example.test") as client:
        state = await _begin_github_login(client)

        callback = await client.get(
            "/api/auth/oauth/github/callback", params={"code": "github-code", "state": state}, follow_redirects=False
        )
        assert callback.status_code == 303, callback.text
        assert callback.headers["location"] == _SPA_CALLBACK

        me = await client.get("/api/me")
        assert me.status_code == 200, me.text
        assert me.json()["email"] == "octocat@example.com"


async def test_github_cancellation_returns_to_the_spa_with_the_reason(
    engine: AsyncEngine,
    sessionmaker: async_sessionmaker[AsyncSession],
    db_schema: None,
    _patch_db: None,
    db_cleanup: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Declining on GitHub's consent screen lands on the SPA callback page with ``access_denied``."""
    _ = (db_schema, _patch_db, db_cleanup)
    _fake_github(monkeypatch)
    oauth_app = _build_oauth_app(engine, sessionmaker, monkeypatch)
    async with AsyncTestClient(app=oauth_app, base_url="https://app.example.test") as client:
        state = await _begin_github_login(client)

        callback = await client.get(
            "/api/auth/oauth/github/callback",
            params={"error": "access_denied", "state": state},
            follow_redirects=False,
        )
        assert callback.status_code == 303, callback.text
        assert callback.headers["location"] == f"{_SPA_CALLBACK}?error=access_denied"

        me = await client.get("/api/me")
        assert me.status_code == 401


async def test_oauth_disallowed_return_to_rejected(
    engine: AsyncEngine,
    sessionmaker: async_sessionmaker[AsyncSession],
    db_schema: None,
    _patch_db: None,
    db_cleanup: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Disallowed external ``return_to`` URLs are rejected by ``OAuthRedirectPolicy``."""
    _ = (db_schema, _patch_db, db_cleanup)
    oauth_app = _build_oauth_app(engine, sessionmaker, monkeypatch)
    async with AsyncTestClient(app=oauth_app) as client:
        response = await client.get(
            "/api/auth/oauth/github/login",
            params={"return_to": "https://evil.example/phish"},
            follow_redirects=False,
        )
        assert response.status_code in {400, 401, 403, 422}, response.text


async def test_oauth_accounts_list_requires_authentication(
    engine: AsyncEngine,
    sessionmaker: async_sessionmaker[AsyncSession],
    db_schema: None,
    _patch_db: None,
    db_cleanup: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Linking an OAuth account fails closed for unauthenticated callers."""
    _ = (db_schema, _patch_db, db_cleanup)
    oauth_app = _build_oauth_app(engine, sessionmaker, monkeypatch)
    async with AsyncTestClient(app=oauth_app) as client:
        await client.get("/api/config/auth")
        csrf = client.cookies.get("XSRF-TOKEN") or ""
        unauth: Any = await client.post(
            "/api/auth/oauth/github/link",
            headers={"X-XSRF-TOKEN": csrf},
        )
        assert unauth.status_code == 401
