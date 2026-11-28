"""Application security: ``build_security_config`` plus the stores, resolvers, and guards it wires together."""

from app.domain.accounts.security._account import AccountStore
from app.domain.accounts.security._api_key import (
    APIKeyIdentityResolver,
    APIKeyStore,
    build_api_key_service,
)
from app.domain.accounts.security._audit import AuditLogEventSink, sanitize_event_details
from app.domain.accounts.security._authorization import (
    APPLICATION_ACCESS_REQUIRED,
    TEAM_ROLE_EXPANSION,
    ApplicationAccessRouter,
    RoleResolver,
    SelfSubjectPredicate,
    require_application_access,
    requires_self_or_superuser,
    requires_team_role,
)
from app.domain.accounts.security._config import (
    build_csrf_config,
    build_notification_handler,
    build_security_config,
    build_session_middleware,
    build_session_store,
)
from app.domain.accounts.security._mfa import (
    MFAChallengeStore,
    MFAFactorStore,
    StepUpGrantStore,
    build_secret_protector,
)
from app.domain.accounts.security._oauth import (
    OAuthAccountStore,
    OAuthTransactionStore,
    build_oauth_protector,
    deserialize_oauth_tokens,
    oauth_account_aad,
    serialize_oauth_tokens,
)
from app.domain.accounts.security._passkey import PasskeyStore
from app.domain.accounts.security._rate_limit import build_rate_limiter
from app.domain.accounts.security._reauth import REAUTHENTICATION_REQUIRED, confirm_authentication

__all__ = (
    "APPLICATION_ACCESS_REQUIRED",
    "REAUTHENTICATION_REQUIRED",
    "TEAM_ROLE_EXPANSION",
    "APIKeyIdentityResolver",
    "APIKeyStore",
    "AccountStore",
    "ApplicationAccessRouter",
    "AuditLogEventSink",
    "MFAChallengeStore",
    "MFAFactorStore",
    "OAuthAccountStore",
    "OAuthTransactionStore",
    "PasskeyStore",
    "RoleResolver",
    "SelfSubjectPredicate",
    "StepUpGrantStore",
    "build_api_key_service",
    "build_csrf_config",
    "build_notification_handler",
    "build_oauth_protector",
    "build_rate_limiter",
    "build_secret_protector",
    "build_security_config",
    "build_session_middleware",
    "build_session_store",
    "confirm_authentication",
    "deserialize_oauth_tokens",
    "oauth_account_aad",
    "require_application_access",
    "requires_self_or_superuser",
    "requires_team_role",
    "sanitize_event_details",
    "serialize_oauth_tokens",
)
