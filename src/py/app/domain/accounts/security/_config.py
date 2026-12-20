"""Unified ``litestar-security`` configuration factory and session/CSRF middleware builders."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any, cast
from urllib.parse import urlparse

import structlog
from advanced_alchemy.extensions.litestar.store import SQLAlchemyStore
from litestar.config.csrf import CSRFConfig
from litestar.enums import ScopeType
from litestar.middleware.session.server_side import ServerSideSessionConfig
from litestar_queues import get_default_service
from litestar_security import (
    MFAConfig,
    PasskeyConfig,
    SecurityConfig,
    SecurityHeadersConfig,
    WebSocketSecurityConfig,
)
from litestar_security.accounts import (
    LocalAuth,
    LocalAuthConfig,
    LocalAuthSecrets,
    NotificationCommand,
    PurposeTokenCodec,
    RateLimiter,
    RateLimitPolicy,
    RecoveryCodePepper,
    RegistrationMode,
    RegistrationPolicy,
    SessionBindingConfig,
    StepUpService,
    StoreRateLimiter,
    forwarded_client_key,
    trusted_client_key,
)
from litestar_security.accounts._rate_limits import DEFAULT_RATE_LIMIT_POLICIES
from litestar_security.providers.api_key import APIKeyConfig
from litestar_security.providers.oauth import (
    GitHubOAuthProvider,
    OAuthAccountService,
    OAuthConfig,
    OAuthLifecycleService,
    OAuthLocalAuthTransport,
    OAuthProvider,
    OAuthProviderRegistration,
    OAuthRedirectPolicy,
    OAuthStepUpAuthorizer,
    OAuthTransactionService,
    ProtectedResourceConfig,
    SecretStr,
    StepUpOAuthAuthorizer,
)

from app.db import models as m
from app.domain.accounts.security._account import AccountStore, AuditLogEventSink
from app.domain.accounts.security._authorization import RoleResolver
from app.domain.accounts.security._stores import (
    APIKeyIdentityResolver,
    APIKeyStore,
    MFAChallengeStore,
    MFAFactorStore,
    OAuthAccountStore,
    OAuthTransactionStore,
    PasskeyStore,
    StepUpGrantStore,
    build_oauth_protector,
    build_secret_protector,
)
from app.domain.accounts.services import PASSWORD_POLICY
from app.lib.secrets import (
    API_KEY_PEPPER_INFO,
    CSRF_SECRET_INFO,
    OAUTH_TRANSACTION_PEPPER_INFO,
    PURPOSE_TOKEN_PEPPER_INFO,
    RECOVERY_CODE_PEPPER_INFO,
    SESSION_BINDING_PEPPER_INFO,
    derive_subkey,
)

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable, Mapping, Sequence

    from advanced_alchemy.extensions.litestar import SQLAlchemyAsyncConfig
    from litestar import Request
    from litestar.middleware import DefineMiddleware
    from litestar_queues import QueueService

    from app.lib.settings import Settings

logger = structlog.get_logger(__name__)

_GITHUB_ISSUER = "https://github.com"

_ACCESS_ROUTE_PREFIX = "/api/access"
_OAUTH_ROUTE_PREFIX = "/api/auth"
_GITHUB_CALLBACK_PAGE = "/auth/github/callback"
_OAUTH_RETURN_PATHS = frozenset({"/", "/home", "/dashboard", "/settings/security", _GITHUB_CALLBACK_PAGE})
_KNOWN_NOTIFICATION_TEMPLATES = frozenset(
    {
        "local.verify",
        "local.recovery",
        "verification",
        "email_verification",
        "recovery",
        "password_reset",
        "password_reset_confirmation",
    }
)

__all__ = (
    "build_csrf_config",
    "build_notification_handler",
    "build_rate_limiter",
    "build_security_config",
    "build_session_middleware",
    "build_session_store",
)


def build_rate_limiter(
    alchemy_config: SQLAlchemyAsyncConfig,
    *,
    policies: Mapping[str, RateLimitPolicy] | None = None,
    clock: Callable[[], datetime] | None = None,
) -> RateLimiter:
    """Construct a database-backed ``StoreRateLimiter`` over Advanced Alchemy's ``SQLAlchemyStore``.

    Returns:
        Configured ``RateLimiter`` backed by the ``app_store`` table.
    """
    store = SQLAlchemyStore(config=alchemy_config, model=m.AppStore, namespace="rate_limit")
    return StoreRateLimiter(
        policies=policies if policies is not None else DEFAULT_RATE_LIMIT_POLICIES,
        store=store,
        clock=clock if clock is not None else (lambda: datetime.now(UTC)),
    )


def build_session_store(alchemy_config: SQLAlchemyAsyncConfig) -> SQLAlchemyStore[SQLAlchemyAsyncConfig]:
    """Build the SQLAlchemy-backed Litestar server-side session store on ``m.AppStore``.

    Returns:
        Configured ``SQLAlchemyStore`` instance for session storage.
    """
    return SQLAlchemyStore(config=alchemy_config, model=m.AppStore, namespace="sessions")


def build_session_middleware(settings: Settings) -> DefineMiddleware:
    """Build Litestar's native server-side session middleware backed by ``SQLAlchemyStore``.

    Returns:
        Configured server-side session middleware definition.
    """
    cookie_secure = _resolve_cookie_secure(settings)
    return ServerSideSessionConfig(
        key="__Host-app-session" if cookie_secure else "app-session",
        max_age=settings.security.SESSION_MAX_AGE,
        secure=cookie_secure,
        httponly=True,
        samesite="lax",
        scopes={ScopeType.HTTP, ScopeType.WEBSOCKET},
        store="sessions",
    ).middleware


def build_csrf_config(settings: Settings) -> CSRFConfig:
    """Build Litestar's native CSRF configuration using an HKDF-derived secret.

    Returns:
        Configured ``CSRFConfig`` instance.
    """
    cookie_secure = _resolve_cookie_secure(settings)
    secret = derive_subkey(settings.app.SECRET_KEY, CSRF_SECRET_INFO, length=32).hex()
    return CSRFConfig(
        secret=secret,
        cookie_name="XSRF-TOKEN",
        header_name="X-XSRF-TOKEN",
        cookie_secure=cookie_secure,
        cookie_httponly=False,
        cookie_samesite="lax",
    )


def build_notification_handler(
    queue_service: QueueService | None = None,
    *,
    settings: Settings | None = None,
) -> Callable[[NotificationCommand], Awaitable[None]]:
    """Create a ``LocalAuth`` notification callback backed by ``SecurityEmailDispatcher`` and ``email.send``.

    Returns:
        Async notification callback accepting a ``NotificationCommand``.
    """
    from litestar_email.extensions.queues import enqueue_email
    from litestar_email.extensions.security import SecurityEmailDispatcher

    from app.lib.email import build_template_renderer
    from app.lib.settings import get_settings

    resolved_settings = settings or get_settings()
    app_name = resolved_settings.app.NAME
    base_url = resolved_settings.app.URL.rstrip("/")

    def _verify_url(notification: NotificationCommand) -> str:
        return f"{base_url}/verify-email?token={notification.token}"

    def _reset_url(notification: NotificationCommand) -> str:
        return f"{base_url}/reset-password?token={notification.token}"

    async def _enqueue_message(message: Any) -> None:
        from app.domain.accounts.jobs import send_email_task

        queues = queue_service if queue_service is not None else get_default_service()
        if queues is None:
            logger.warning("No QueueService available to enqueue security email", task_name="email.send")
            return
        if queue_service is not None:
            await queues.enqueue(send_email_task, payload=message.to_dict())
            return
        await enqueue_email(send_email_task, message)

    dispatcher = SecurityEmailDispatcher(
        renderer=build_template_renderer(resolved_settings),
        enqueue=_enqueue_message,
        subjects={
            "local.verify": f"Verify your email address for {app_name}",
            "verification": f"Verify your email address for {app_name}",
            "email_verification": f"Verify your email address for {app_name}",
            "local.recovery": f"Reset your password for {app_name}",
            "recovery": f"Reset your password for {app_name}",
            "password_reset": f"Reset your password for {app_name}",
            "password_reset_confirmation": f"Your password has been reset for {app_name}",
        },
        url_builders={
            "local.verify": _verify_url,
            "verification": _verify_url,
            "email_verification": _verify_url,
            "local.recovery": _reset_url,
            "recovery": _reset_url,
            "password_reset": _reset_url,
        },
    )

    async def _dispatch_notification(notification: NotificationCommand) -> None:
        if notification.template not in _KNOWN_NOTIFICATION_TEMPLATES:
            logger.warning("Ignoring unmapped security notification template", template=notification.template)
            return
        await dispatcher.dispatch(notification)

    return _dispatch_notification


def build_security_config(
    settings: Settings,
    alchemy_config: SQLAlchemyAsyncConfig,
    *,
    queue_service: QueueService | None = None,
) -> SecurityConfig[m.User]:
    """Assemble the complete declarative ``SecurityConfig[m.User]`` for the application.

    Returns:
        Fully configured ``SecurityConfig`` instance.
    """
    accounts = AccountStore(
        alchemy_config,
        notification_handler=build_notification_handler(queue_service=queue_service),
    )
    event_sink = AuditLogEventSink(alchemy_config)
    step_up_store = StepUpGrantStore(alchemy_config)
    local_auth = _build_local_auth(settings, alchemy_config, accounts, event_sink)
    passkey_config = _build_passkey_config(settings, alchemy_config, accounts, event_sink, step_up_store)
    return SecurityConfig(
        local_auth=local_auth,
        mfa=_build_mfa_config(settings, alchemy_config, accounts, event_sink, step_up_store),
        passkeys=passkey_config,
        oauth=_build_oauth_config(settings, alchemy_config, local_auth, accounts, step_up_store),
        api_key=_build_api_key_config(settings, alchemy_config),
        protected_resource=ProtectedResourceConfig(
            resource=settings.app.URL.rstrip("/"),
            scopes_supported=("read", "write", "mcp"),
        ),
        websocket=_build_websocket_config(settings, passkey_origins=passkey_config.origins),
        headers=SecurityHeadersConfig.hardened(),
        authorization_resolver=RoleResolver(),
        wire_rename="camel",
        csrf_exempt_header_credentials=True,
        exclude=["^/static"],
    )


def _resolve_cookie_secure(settings: Settings) -> bool:
    return bool(settings.security.COOKIE_SECURE or settings.app.COOKIE_SECURE)


def _build_local_auth(
    settings: Settings,
    alchemy_config: SQLAlchemyAsyncConfig,
    accounts: AccountStore,
    event_sink: AuditLogEventSink,
) -> LocalAuthConfig[m.User]:
    cookie_secure = _resolve_cookie_secure(settings)
    proxy_networks = settings.server.trusted_proxy_networks()
    return LocalAuth.session(
        accounts=accounts,
        session_resolver=accounts,
        secrets=LocalAuthSecrets(
            purpose_tokens=PurposeTokenCodec(pepper=derive_subkey(settings.app.SECRET_KEY, PURPOSE_TOKEN_PEPPER_INFO)),
        ),
        binding=SessionBindingConfig(
            pepper=derive_subkey(settings.app.SECRET_KEY, SESSION_BINDING_PEPPER_INFO),
            cookie_name="__Host-app-binding" if cookie_secure else "app-binding",
            secure=cookie_secure,
            allow_insecure=not cookie_secure,
            max_age=min(86_400 * 7, settings.security.SESSION_MAX_AGE),
        ),
        password_policy=PASSWORD_POLICY,
        registration=RegistrationPolicy(
            mode=RegistrationMode.PUBLIC,
            require_verification=settings.security.REGISTRATION_REQUIRE_VERIFICATION,
        ),
        route_prefix=_ACCESS_ROUTE_PREFIX,
        register_routes=True,
        rate_limiter=build_rate_limiter(alchemy_config),
        events=event_sink,
        client_key=forwarded_client_key(trusted_proxies=proxy_networks) if proxy_networks else trusted_client_key,
    )


def _build_mfa_config(
    settings: Settings,
    alchemy_config: SQLAlchemyAsyncConfig,
    accounts: AccountStore,
    event_sink: AuditLogEventSink,
    step_up_store: StepUpGrantStore,
) -> MFAConfig:
    recovery_code_pepper = derive_subkey(settings.app.SECRET_KEY, RECOVERY_CODE_PEPPER_INFO)
    return MFAConfig(
        store=MFAFactorStore(alchemy_config),
        secret_protector=build_secret_protector(settings),
        recovery_peppers=(RecoveryCodePepper(key_version="v1", key=recovery_code_pepper),),
        login_methods=accounts,
        events=event_sink,
        step_up_store=step_up_store,
        require_at_login="enrolled",
        login_challenge_store=MFAChallengeStore(alchemy_config),
        route_prefix=_ACCESS_ROUTE_PREFIX,
        issuer=settings.app.NAME,
        register_routes=True,
    )


def _build_passkey_config(
    settings: Settings,
    alchemy_config: SQLAlchemyAsyncConfig,
    accounts: AccountStore,
    event_sink: AuditLogEventSink,
    step_up_store: StepUpGrantStore,
) -> PasskeyConfig:
    cookie_secure = _resolve_cookie_secure(settings)
    passkey_store = PasskeyStore(alchemy_config)
    rp_id = _extract_rp_id(settings.app.URL, settings.security.PASSKEY_RP_ID)
    return PasskeyConfig(
        store=passkey_store,
        challenge_store=passkey_store,
        rp_id=rp_id,
        rp_name=settings.security.PASSKEY_RP_NAME or settings.app.NAME,
        origins=_resolve_passkey_origins(settings, rp_id=rp_id, cookie_secure=cookie_secure),
        allow_insecure_localhost=not cookie_secure,
        login_methods=accounts,
        events=event_sink,
        step_up_store=step_up_store,
        discoverable_authentication=True,
        route_prefix=_ACCESS_ROUTE_PREFIX,
        register_routes=True,
    )


def _extract_rp_id(app_url: str, configured_rp_id: str) -> str:
    if configured_rp_id and configured_rp_id != "localhost":
        return configured_rp_id
    origin = _normalize_origin(app_url)
    if origin is not None:
        hostname = urlparse(origin).hostname
        if hostname:
            return hostname
    return configured_rp_id or "localhost"


def _resolve_passkey_origins(settings: Settings, *, rp_id: str, cookie_secure: bool) -> tuple[str, ...]:
    origins: list[str] = []
    for url in (settings.app.URL, *settings.security.PASSKEY_ORIGINS):
        origin = _normalize_origin(url)
        if origin is None:
            continue
        parsed = urlparse(origin)
        if cookie_secure and parsed.scheme != "https":
            continue
        if parsed.hostname != rp_id and not (parsed.hostname or "").endswith(f".{rp_id}"):
            continue
        if origin not in origins:
            origins.append(origin)
    if not origins:
        scheme = "https" if cookie_secure else "http"
        origins.append(f"{scheme}://{rp_id}")
    return tuple(origins)


def _normalize_origin(url: str) -> str | None:
    candidate = url.strip().rstrip("/")
    if not candidate:
        return None
    try:
        parsed = urlparse(candidate)
        _ = parsed.port
    except ValueError:
        return None
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return None
    return f"{parsed.scheme}://{parsed.netloc}"


def _build_oauth_config(
    settings: Settings,
    alchemy_config: SQLAlchemyAsyncConfig,
    local_auth: LocalAuthConfig[m.User],
    accounts: AccountStore,
    step_up_store: StepUpGrantStore,
) -> OAuthConfig | None:
    if not settings.app.github_oauth_enabled:
        return None
    github = _github_registration(settings)
    protector = build_oauth_protector(settings)
    transactions = OAuthTransactionService(
        store=OAuthTransactionStore(alchemy_config, protector),
        pepper=derive_subkey(settings.app.SECRET_KEY, OAUTH_TRANSACTION_PEPPER_INFO),
        redirects=OAuthRedirectPolicy(
            callback_uris={"github": frozenset({github.redirect_uri})},
            return_to=_OAUTH_RETURN_PATHS,
            allow_insecure_localhost=not _resolve_cookie_secure(settings),
        ),
        lifetime=timedelta(minutes=10),
    )
    lifecycle = OAuthLifecycleService(
        registrations=(github,),
        transactions=transactions,
        accounts=OAuthAccountService(
            store=OAuthAccountStore(alchemy_config, protector),
            provision_unknown=True,
        ),
        local=OAuthLocalAuthTransport(
            local_auth_service=local_auth.local_auth_service,  # type: ignore[arg-type]
        ),
        step_up=cast("OAuthStepUpAuthorizer", _build_oauth_step_up_authorizer(local_auth, accounts, step_up_store)),
    )
    return OAuthConfig(
        oauth_service=lifecycle,
        route_prefix=_OAUTH_ROUTE_PREFIX,
        register_routes=True,
        callback_redirect=True,
        failure_redirect=_GITHUB_CALLBACK_PAGE,
    )


def _github_registration(settings: Settings) -> OAuthProviderRegistration:
    provider = GitHubOAuthProvider(
        client_id=settings.app.GITHUB_OAUTH2_CLIENT_ID,
        client_secret=SecretStr(settings.app.GITHUB_OAUTH2_CLIENT_SECRET),
    )
    return OAuthProviderRegistration(
        provider=cast("OAuthProvider", provider),
        redirect_uri=f"{settings.app.URL.rstrip('/')}{_OAUTH_ROUTE_PREFIX}/oauth/github/callback",
        default_scopes=frozenset({"user:email", "read:user"}),
        expected_issuer=_GITHUB_ISSUER,
        retain_tokens=True,
    )


def _build_oauth_step_up_authorizer(
    local_auth: LocalAuthConfig[m.User],
    accounts: AccountStore,
    step_up_store: StepUpGrantStore,
) -> StepUpOAuthAuthorizer:
    session_auth = local_auth.session_auth

    def current_session_id(request: Request[Any, Any, Any]) -> str | None:
        if session_auth is None:
            return None
        authentication = session_auth.current_authentication(request)
        return authentication.session_id if authentication is not None else None

    return StepUpOAuthAuthorizer.from_step_up_service(
        StepUpService(step_up_store),
        epochs=accounts,
        session_binding=current_session_id,
    )


def _build_api_key_config(settings: Settings, alchemy_config: SQLAlchemyAsyncConfig) -> APIKeyConfig:
    api_key_store = APIKeyStore(alchemy_config)
    return APIKeyConfig(
        store=api_key_store,
        pepper=derive_subkey(settings.app.SECRET_KEY, API_KEY_PEPPER_INFO),
        identity_resolver=APIKeyIdentityResolver(alchemy_config),
        usage_sink=api_key_store,
        accept_authorization_bearer=True,
    )


def _build_websocket_config(
    settings: Settings,
    *,
    passkey_origins: Sequence[str],
) -> WebSocketSecurityConfig:
    cors_origins = (_normalize_origin(url) for url in settings.app.ALLOWED_CORS_ORIGINS)
    return WebSocketSecurityConfig(
        allowed_origins=frozenset({*passkey_origins, *(origin for origin in cors_origins if origin is not None)}),
    )
