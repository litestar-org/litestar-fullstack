"""Unit tests for build_security_config, HKDF isolation, notification callbacks, and SecurityPlugin boot."""

from __future__ import annotations

import warnings
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any, cast

import pytest
from litestar import Litestar
from litestar.openapi.config import OpenAPIConfig
from litestar_queues import QueueConfig, QueueService, WorkerConfig
from litestar_security import SecurityPlugin
from litestar_security.accounts import NotificationCommand, PasswordPolicyViolation
from litestar_security.providers.oauth import OAuthLifecycleService, StepUpOAuthAuthorizer

from app import config as app_config_module
from app.domain.accounts.security import (
    build_csrf_config,
    build_notification_handler,
    build_security_config,
    build_session_middleware,
    build_session_store,
)
from app.domain.accounts.services import PASSWORD_POLICY
from app.lib.settings import AppSettings, DatabaseSettings, SecuritySettings, ServerSettings, Settings

if TYPE_CHECKING:
    from pathlib import Path

pytestmark = pytest.mark.anyio


@pytest.mark.parametrize(
    ("password", "violations"),
    [
        ("correct horse battery staple", set()),
        ("x" * 12, set()),
        ("x" * 128, set()),
        ("x" * 11, {PasswordPolicyViolation.TOO_SHORT}),
        ("x" * 129, {PasswordPolicyViolation.TOO_LONG}),
        ("Password12345", {PasswordPolicyViolation.COMPROMISED}),
        (" Alice@Example.com ", {PasswordPolicyViolation.MATCHES_IDENTIFIER}),
    ],
)
def test_password_policy_checks_length_the_email_address_and_common_passwords(
    password: str,
    violations: set[PasswordPolicyViolation],
) -> None:
    decision = PASSWORD_POLICY.check(password, normalized_identifier="alice@example.com")

    assert decision.violations == violations


def test_security_config_cookie_flags_and_exclusions(tmp_path: Path) -> None:
    db_cfg = DatabaseSettings(URL=f"sqlite+aiosqlite:///{tmp_path / 'sec_cfg.sqlite3'}").get_config()

    dev_settings = Settings(
        app=AppSettings(SECRET_KEY="test-secret-dev", COOKIE_SECURE=False),
        security=SecuritySettings(COOKIE_SECURE=False),
    )
    dev_cfg = build_security_config(dev_settings, db_cfg)
    assert dev_cfg.wire_rename == "camel"
    assert dev_cfg.csrf_exempt_header_credentials is True
    assert dev_cfg.exclude == ("^/static",)
    assert dev_cfg.headers is not None
    assert dev_cfg.websocket is not None
    assert dev_cfg.websocket.current_security_epoch is not None
    assert dev_cfg.local_auth is not None
    assert dev_cfg.local_auth.binding is not None
    assert dev_cfg.local_auth.binding.cookie_name == "app-binding"
    assert dev_cfg.local_auth.binding.allow_insecure is True
    assert dev_cfg.local_auth.route_prefix == "/api/access"
    assert dev_cfg.mfa is not None
    assert dev_cfg.mfa.require_at_login == "enrolled"
    assert dev_cfg.mfa.route_prefix == "/api/access"
    assert dev_cfg.passkeys is not None
    assert dev_cfg.passkeys.discoverable_authentication is True
    assert dev_cfg.passkeys.route_prefix == "/api/access"
    assert dev_cfg.oauth is None
    assert dev_cfg.api_key is not None
    assert dev_cfg.protected_resource is not None

    prod_settings = Settings(
        app=AppSettings(
            SECRET_KEY="test-secret-prod",
            URL="https://app.example.com",
            COOKIE_SECURE=True,
            GITHUB_OAUTH2_CLIENT_ID="gh-client-id",
            GITHUB_OAUTH2_CLIENT_SECRET="gh-client-secret",
        ),
        security=SecuritySettings(
            COOKIE_SECURE=True,
            PASSKEY_RP_ID="app.example.com",
            PASSKEY_ORIGINS=["https://app.example.com"],
        ),
    )
    prod_cfg = build_security_config(prod_settings, db_cfg)
    assert prod_cfg.local_auth is not None
    assert prod_cfg.local_auth.binding is not None
    assert prod_cfg.local_auth.binding.cookie_name == "__Host-app-binding"
    assert prod_cfg.local_auth.binding.allow_insecure is False
    assert prod_cfg.oauth is not None
    assert prod_cfg.oauth.route_prefix == "/api/auth"
    assert prod_cfg.oauth.callback_redirect is True
    assert prod_cfg.oauth.failure_redirect == "/auth/github/callback"
    oauth_service = prod_cfg.oauth.oauth_service
    assert isinstance(oauth_service, OAuthLifecycleService)
    assert set(oauth_service.provider_names) == {"github"}
    assert oauth_service._registration("github").expected_issuer == "https://github.com"
    assert isinstance(oauth_service.step_up, StepUpOAuthAuthorizer)

    assert app_config_module.security.api_key is not None
    assert app_config_module.mcp.auth is not None


async def test_notification_handler_enqueues_canonical_email_tasks() -> None:
    import app.domain.accounts.jobs

    _ = app.domain.accounts.jobs
    queue_service = QueueService(
        config=QueueConfig(
            queue_backend="memory",
            worker=WorkerConfig(placement="asgi"),
        )
    )
    await queue_service.open()
    try:
        handler = build_notification_handler(queue_service=queue_service)
        now = datetime.now(UTC)
        expected_snippets = {
            "local.verify": "/verify-email?token=opaque-token-value",
            "local.recovery": "/reset-password?token=opaque-token-value",
            "password_reset_confirmation": "/login",
        }
        for template in expected_snippets:
            await handler(
                NotificationCommand(
                    template=template,
                    destination="user@example.com",
                    token="opaque-token-value",
                    expires_at=now + timedelta(hours=1),
                    return_url="https://app.example.com/auth/verify",
                )
            )

        page = await queue_service.list_tasks(task_name="email.send")
        assert len(page.items) == 3
        rendered_bodies: list[str] = []
        for task in page.items:
            assert task.queue == "emails"
            payload = (task.kwargs or {}).get("payload")
            assert isinstance(payload, dict)
            assert payload["to"] == ["user@example.com"]
            rendered_bodies.append(str(payload.get("html_body") or payload.get("body") or ""))

        for snippet in expected_snippets.values():
            assert any(snippet in body for body in rendered_bodies)
    finally:
        await queue_service.close()


def test_wildcard_trusted_proxies_resolve_forwarded_client_from_private_peers(tmp_path: Path) -> None:
    db_cfg = DatabaseSettings(URL=f"sqlite+aiosqlite:///{tmp_path / 'sec_proxies.sqlite3'}").get_config()
    settings = Settings(
        app=AppSettings(SECRET_KEY="proxy-test-secret", COOKIE_SECURE=False),
        security=SecuritySettings(COOKIE_SECURE=False),
        server=ServerSettings(LITESTAR_TRUSTED_PROXIES=["*"]),
    )
    sec_cfg = build_security_config(settings, db_cfg)
    assert sec_cfg.local_auth is not None
    client_key = sec_cfg.local_auth.client_key
    forwarded = {"x-forwarded-for": "203.0.113.9"}

    behind_proxy = SimpleNamespace(client=SimpleNamespace(host="10.0.0.5"), headers=forwarded)
    direct_peer = SimpleNamespace(client=SimpleNamespace(host="198.51.100.7"), headers=forwarded)

    assert client_key(cast("Any", behind_proxy)) == "203.0.113.9"
    assert client_key(cast("Any", direct_peer)) == "198.51.100.7"


@pytest.mark.parametrize("required", [True, False])
def test_registration_verification_follows_setting(tmp_path: Path, required: bool) -> None:
    db_cfg = DatabaseSettings(URL=f"sqlite+aiosqlite:///{tmp_path / 'sec_verify.sqlite3'}").get_config()
    settings = Settings(
        app=AppSettings(SECRET_KEY="verify-test-secret", COOKIE_SECURE=False),
        security=SecuritySettings(COOKIE_SECURE=False, REGISTRATION_REQUIRE_VERIFICATION=required),
    )
    sec_cfg = build_security_config(settings, db_cfg)
    assert sec_cfg.local_auth is not None
    assert sec_cfg.local_auth.registration.require_verification is required


def test_security_plugin_boots_with_zero_litestar_warnings(tmp_path: Path) -> None:
    db_cfg = DatabaseSettings(URL=f"sqlite+aiosqlite:///{tmp_path / 'sec_boot.sqlite3'}").get_config()
    settings = Settings(
        app=AppSettings(SECRET_KEY="boot-test-secret", COOKIE_SECURE=False),
        security=SecuritySettings(COOKIE_SECURE=False),
    )
    sec_cfg = build_security_config(settings, db_cfg)
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        app = Litestar(
            plugins=[SecurityPlugin(sec_cfg)],
            middleware=[build_session_middleware(settings)],
            csrf_config=build_csrf_config(settings),
            stores={"sessions": build_session_store(db_cfg)},
            openapi_config=OpenAPIConfig(title="Test", version="0.1.0"),
        )
    assert app is not None
    security_warnings = [w for w in caught if "exclude" in str(w.message).lower() or "csrf" in str(w.message).lower()]
    assert security_warnings == []
