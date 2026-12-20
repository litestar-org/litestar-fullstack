"""Account, session, purpose-token, login-method, and audit-event stores for ``litestar-security``."""

from __future__ import annotations

import json
from base64 import urlsafe_b64decode, urlsafe_b64encode
from collections.abc import Mapping
from datetime import UTC, datetime
from hmac import compare_digest
from typing import TYPE_CHECKING, Any, Literal, cast
from uuid import UUID

import structlog
from advanced_alchemy.exceptions import IntegrityError, RepositoryError
from litestar_security.accounts import (
    CreateSessionCommand,
    LocalAccountState,
    LoginMethod,
    NotificationCommand,
    PasswordChangeOutcome,
    PasswordChangeStatus,
    PasswordCredentialState,
    PasswordResetOutcome,
    PasswordResetStatus,
    PurposeTokenDelivery,
    RegistrationCommand,
    RegistrationOutcome,
    RegistrationStatus,
    ResolvedUserAuthSession,
    RevokeLoginMethodOutcome,
    RevokeLoginMethodStatus,
    SecurityEvent,
    TokenIssue,
    TokenPurpose,
    UserAuthSession,
    VerificationOutcome,
    VerificationStatus,
)
from litestar_security.authentication import InvalidCredentials, VerificationUnavailable
from litestar_security.providers.oauth import UnlinkStatus
from sqlalchemy import case, delete, func, literal, select, true, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import joinedload

from app.db import models as m
from app.domain.accounts.services._statements import (
    ACCOUNT_STATE_LOAD,
    affected_rows,
    burn_once,
    revoke_all_user_sessions,
    sqlalchemy_error_boundary,
)
from app.domain.accounts.services._user import UserService

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable

    from advanced_alchemy.extensions.litestar import SQLAlchemyAsyncConfig
    from sqlalchemy import ColumnElement
    from sqlalchemy.ext.asyncio import AsyncSession

logger = structlog.get_logger(__name__)

_TokenRejection = Literal["invalid", "used", "expired", "conflict"]
_LOGIN_METHODS_NAMESPACE = "login_methods"
_PERMANENT_STORE_EXPIRY = datetime(9999, 12, 31, tzinfo=UTC)
_PASSKEY_METHOD_PREFIX = "pk_"
_SIGN_IN_KINDS = frozenset({"password", "passkey"})
_SESSION_COLLISION = "Session identifier collision"
_ISSUE_COLLISION = "Purpose token identifier collision"

_SENSITIVE_KEY_TOKENS = frozenset(
    {
        "password",
        "secret",
        "token",
        "recovery_code",
        "challenge",
        "api_key",
        "otp",
        "code",
        "digest",
        "verifier",
        "credential",
    }
)
_VERIFICATION_REJECTIONS: dict[_TokenRejection, VerificationStatus] = {
    "invalid": VerificationStatus.INVALID,
    "used": VerificationStatus.USED,
    "expired": VerificationStatus.EXPIRED,
    "conflict": VerificationStatus.INVALID,
}
_PASSWORD_RESET_REJECTIONS: dict[_TokenRejection, PasswordResetStatus] = {
    "invalid": PasswordResetStatus.INVALID,
    "used": PasswordResetStatus.USED,
    "expired": PasswordResetStatus.EXPIRED,
    "conflict": PasswordResetStatus.CONFLICT,
}

__all__ = (
    "AccountStore",
    "AuditLogEventSink",
    "record_login_method",
    "sanitize_event_details",
    "security_audit_record",
    "unlink_oauth_account",
)


def sanitize_event_details(payload: Any) -> Any:
    """Recursively redact sensitive keys from structured audit metadata.

    Returns:
        Copy of ``payload`` with sensitive values and byte sequences redacted.
    """
    if isinstance(payload, Mapping):
        mapping = cast("Mapping[object, object]", payload)
        sanitized: dict[str, Any] = {}
        for raw_key, value in mapping.items():
            key = str(raw_key)
            is_sensitive = any(token in key.lower() for token in _SENSITIVE_KEY_TOKENS)
            sanitized[key] = "[REDACTED]" if is_sensitive else sanitize_event_details(value)
        return sanitized
    if isinstance(payload, list | tuple | set | frozenset):
        values = cast("list[object] | tuple[object, ...] | set[object] | frozenset[object]", payload)
        return [sanitize_event_details(value) for value in values]
    if isinstance(payload, bytes | bytearray):
        return "[REDACTED_BYTES]"
    return payload


def security_audit_record(event: SecurityEvent) -> m.AuditLog:
    """Build the sanitized ``AuditLog`` row describing one ``SecurityEvent``.

    Returns:
        Unsaved audit log row ready to be added to a session.
    """
    principal_id = event.principal_id or event.account_id
    actor_id = UserService.to_user_id(principal_id)
    correlation: dict[str, Any] = (
        cast("dict[str, Any]", sanitize_event_details(dict(event.correlation))) if event.correlation else {}
    )
    details: dict[str, Any] = {
        "event_id": event.event_id,
        "occurred_at": event.occurred_at.isoformat(),
        "outcome": event.outcome,
        "mechanism": event.mechanism,
        "session_id": event.session_id,
        "family_id": event.family_id,
        "correlation": correlation,
    }
    if principal_id is not None and actor_id is None:
        details["raw_actor_id"] = principal_id

    ip_address: Any = correlation.get("ip_address")
    user_agent: Any = correlation.get("user_agent")
    return m.AuditLog(
        actor_id=actor_id,
        action=f"security.{event.operation}",
        target_type="user" if event.account_id else "security",
        target_id=event.account_id[:36] if event.account_id else None,
        details=details,
        ip_address=str(ip_address)[:45] if isinstance(ip_address, str) else None,
        user_agent=str(user_agent)[:500] if isinstance(user_agent, str) else None,
    )


class AuditLogEventSink:
    """Writes ``litestar-security`` events to the audit log with sensitive details redacted."""

    __slots__ = ("_alchemy_config", "_strict")

    def __init__(self, alchemy_config: SQLAlchemyAsyncConfig, *, strict: bool = False) -> None:
        """Initialize the audit event sink."""
        self._alchemy_config = alchemy_config
        self._strict = strict

    async def emit(self, event: SecurityEvent) -> None:
        """Persist one sanitized ``SecurityEvent`` record into ``audit_log``.

        Raises:
            SQLAlchemyError: If persistence fails and the sink was initialized with ``strict=True``.
        """
        audit_log = security_audit_record(event)
        try:
            async with self._alchemy_config.get_session() as db_session:
                db_session.add(audit_log)
                await db_session.commit()
        except SQLAlchemyError:
            logger.warning(
                "Failed to persist security audit event",
                operation=event.operation,
                outcome=event.outcome,
                event_id=event.event_id,
            )
            if self._strict:
                raise


def _decode_passkey_method_id(method_id: str) -> str | None:
    if not method_id.startswith(_PASSKEY_METHOD_PREFIX):
        return None
    encoded = method_id.removeprefix(_PASSKEY_METHOD_PREFIX)
    padding = "=" * (-len(encoded) % 4)
    try:
        return urlsafe_b64decode(f"{encoded}{padding}".encode("ascii")).hex()
    except ValueError:
        return None


def _passkey_to_login_method(passkey: m.UserPasskey) -> LoginMethod:
    encoded = urlsafe_b64encode(bytes.fromhex(passkey.credential_id)).rstrip(b"=").decode("ascii")
    return LoginMethod(
        method_id=f"{_PASSKEY_METHOD_PREFIX}{encoded}",
        kind="passkey",
        created_at=passkey.created_at,
        display_name=passkey.display_name,
    )


def _to_auth_session(user_session: m.UserSession) -> UserAuthSession:
    return UserAuthSession(
        session_id=user_session.session_id,
        binding_id=user_session.binding_id,
        binding_digest=bytes.fromhex(user_session.binding_digest),
        account_id=str(user_session.user_id),
        security_epoch=user_session.security_epoch,
        created_at=user_session.created_at,
        authenticated_at=user_session.authenticated_at,
        last_seen_at=user_session.last_seen_at,
        expires_at=user_session.expires_at,
        display_metadata=dict(user_session.display_metadata or {}),
    )


def _to_recorded_login_method(entry: m.AppStore) -> LoginMethod:
    recorded = json.loads(entry.value)
    return LoginMethod(
        method_id=recorded["method_id"],
        kind=recorded["kind"],
        created_at=datetime.fromisoformat(recorded["created_at"]),
        display_name=recorded.get("display_name"),
    )


async def record_login_method(db_session: AsyncSession, account_id: str, login_method: LoginMethod) -> None:
    """Insert or replace one recorded login method inside the caller's transaction."""
    serialized = json.dumps(
        {
            "method_id": login_method.method_id,
            "kind": login_method.kind,
            "created_at": login_method.created_at.isoformat(),
            "display_name": login_method.display_name,
        }
    ).encode("utf-8")
    existing = await db_session.scalar(
        select(m.AppStore).where(
            m.AppStore.namespace == _LOGIN_METHODS_NAMESPACE,
            m.AppStore.key == f"{account_id}:{login_method.method_id}",
        )
    )
    if existing is not None:
        existing.value = serialized
        return
    db_session.add(
        m.AppStore(
            namespace=_LOGIN_METHODS_NAMESPACE,
            key=f"{account_id}:{login_method.method_id}",
            value=serialized,
            expires_at=_PERMANENT_STORE_EXPIRY,
        )
    )


async def _collect_login_methods(
    db_session: AsyncSession,
    account_id: str,
    user: m.User | None,
) -> dict[str, LoginMethod]:
    recorded_rows = (
        await db_session.scalars(
            select(m.AppStore).where(
                m.AppStore.namespace == _LOGIN_METHODS_NAMESPACE,
                m.AppStore.key.startswith(f"{account_id}:"),
            )
        )
    ).all()
    recorded_methods = [_to_recorded_login_method(row) for row in recorded_rows]
    methods = {method.method_id: method for method in recorded_methods}
    if user is None:
        return methods
    if user.hashed_password is not None and not any(method.kind == "password" for method in recorded_methods):
        methods["password"] = UserService.to_login_method(user)
    active_factors = (
        await db_session.scalars(
            select(m.UserMFAFactor).where(
                m.UserMFAFactor.user_id == user.id,
                m.UserMFAFactor.is_confirmed.is_(true()),
            )
        )
    ).all()
    for factor in active_factors:
        methods.setdefault(
            factor.method_id,
            LoginMethod(method_id=factor.method_id, kind=factor.kind, created_at=factor.created_at),
        )
    passkeys = (await db_session.scalars(select(m.UserPasskey).where(m.UserPasskey.user_id == user.id))).all()
    for passkey in passkeys:
        passkey_method = _passkey_to_login_method(passkey)
        methods.setdefault(passkey_method.method_id, passkey_method)
    return methods


async def _count_login_methods(
    db_session: AsyncSession,
    account_id: str,
    user: m.User | None,
    *,
    second_factors: bool,
) -> int:
    methods = (await _collect_login_methods(db_session, account_id, user)).values()
    counted = sum(second_factors or method.kind in _SIGN_IN_KINDS for method in methods)
    if user is None:
        return counted
    oauth_count = (
        await db_session.scalar(
            select(func.count()).select_from(m.UserOAuthAccount).where(m.UserOAuthAccount.user_id == user.id)
        )
        or 0
    )
    return counted + int(oauth_count)


async def unlink_oauth_account(
    db_session: AsyncSession,
    user_id: UUID,
    oauth_account_id: UUID,
    provider: str,
    *,
    require_remaining: bool,
) -> UnlinkStatus:
    """Remove an owned OAuth link under row lock while protecting the account's last sign-in method.

    Returns:
        ``UNLINKED``, ``NOT_FOUND``, or ``FINAL_METHOD``.
    """
    user = await UserService(session=db_session).find_for_update(user_id)
    if user is None:
        return UnlinkStatus.NOT_FOUND
    login_method_count = await _count_login_methods(db_session, str(user.id), user, second_factors=False)
    oauth_account = await db_session.scalar(
        select(m.UserOAuthAccount).where(
            m.UserOAuthAccount.id == oauth_account_id,
            m.UserOAuthAccount.user_id == user.id,
            m.UserOAuthAccount.oauth_name == provider,
        )
    )
    if oauth_account is None:
        return UnlinkStatus.NOT_FOUND
    if require_remaining and login_method_count <= 1:
        return UnlinkStatus.FINAL_METHOD
    unlinked = await affected_rows(
        db_session, delete(m.UserOAuthAccount).where(m.UserOAuthAccount.id == oauth_account.id)
    )
    return UnlinkStatus.UNLINKED if unlinked == 1 else UnlinkStatus.NOT_FOUND


class AccountStore:
    """Stores local user accounts: passwords, login methods, registration, verification/reset tokens, and sessions."""

    __slots__ = ("_alchemy_config", "_clock", "_notification_handler")

    def __init__(
        self,
        alchemy_config: SQLAlchemyAsyncConfig,
        *,
        clock: Callable[[], datetime] | None = None,
        notification_handler: Callable[[NotificationCommand], Awaitable[None]] | None = None,
    ) -> None:
        """Initialize the backend with an Advanced Alchemy config and optional notification callback."""
        self._alchemy_config = alchemy_config
        self._clock = clock if clock is not None else (lambda: datetime.now(UTC))
        self._notification_handler = notification_handler

    async def find_for_login(self, normalized_identifier: str) -> LocalAccountState[m.User] | None:
        """Locate an account by normalized email address with authorization relationships eager-loaded.

        Returns:
            Matching ``LocalAccountState``, or ``None`` if not found.
        """
        return await self._find_account(m.User.email == normalized_identifier)

    async def get_by_id(self, account_id: str) -> LocalAccountState[m.User] | None:
        """Load an account by UUID string with authorization relationships eager-loaded.

        Returns:
            Matching ``LocalAccountState``, or ``None`` if not found or invalid UUID.
        """
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return None
        return await self._find_account(m.User.id == user_id)

    async def current_epoch(self, account_id: str) -> int | None:
        """Return the current security epoch for the given user account."""
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return None
        async with UserService.new(config=self._alchemy_config) as users:
            return await users.get_security_epoch(user_id)

    async def get_password_state(self, account_id: str) -> PasswordCredentialState | None:
        """Return the password credential snapshot, undeferring ``security_sensitive`` columns."""
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return None
        async with UserService.new(config=self._alchemy_config) as users:
            user = await users.find_with_password(user_id)
            return users.to_password_state(user) if user is not None else None

    async def compare_and_replace_password(
        self,
        account_id: str,
        expected_hash: str,
        password_hash: str,
        *,
        event: SecurityEvent,
    ) -> bool:
        """Atomically compare-and-swap a stored password hash and record its audit event.

        Returns:
            ``True`` if the password hash was updated, ``False`` otherwise.
        """
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return False
        async with self._alchemy_config.get_session() as db_session:
            swapped = await UserService(session=db_session).swap_password_hash(
                user_id,
                expected_hash=expected_hash,
                password_hash=password_hash,
            )
            if swapped:
                db_session.add(security_audit_record(event))
                await db_session.commit()
            return swapped

    async def replace_password_and_bump_epoch(
        self,
        account_id: str,
        password_hash: str,
        *,
        expected_epoch: int,
        event: SecurityEvent,
    ) -> PasswordChangeOutcome:
        """Atomically replace a password hash, advance ``security_epoch``, and record the audit event.

        Returns:
            ``PasswordChangeOutcome`` indicating ``CHANGED``, ``CONFLICT``, or ``NOT_FOUND``.
        """
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return PasswordChangeOutcome(PasswordChangeStatus.NOT_FOUND)
        async with self._alchemy_config.get_session() as db_session:
            users = UserService(session=db_session)
            if await users.replace_password_hash_and_bump_epoch(
                user_id,
                password_hash,
                expected_epoch=expected_epoch,
            ):
                db_session.add(security_audit_record(event))
                await db_session.commit()
                return PasswordChangeOutcome(PasswordChangeStatus.CHANGED, expected_epoch + 1)
            if await users.exists(id=user_id):
                return PasswordChangeOutcome(PasswordChangeStatus.CONFLICT)
            return PasswordChangeOutcome(PasswordChangeStatus.NOT_FOUND)

    async def list_methods(self, account_id: str) -> tuple[LoginMethod, ...]:
        """List an account's login methods: recorded ones, its password, confirmed MFA factors, and passkeys.

        Returns:
            Tuple of viable ``LoginMethod`` entries for ``account_id``.
        """
        user_id = UserService.to_user_id(account_id)
        async with self._alchemy_config.get_session() as db_session:
            user = await UserService(session=db_session).find_with_password(user_id) if user_id is not None else None
            return tuple((await _collect_login_methods(db_session, account_id, user)).values())

    async def register_login_method(
        self,
        account_id: str,
        method: LoginMethod,
        *,
        event: SecurityEvent,
    ) -> None:
        """Persist a login method record for an account together with its audit event."""
        async with self._alchemy_config.get_session() as db_session:
            await record_login_method(db_session, account_id, method)
            db_session.add(security_audit_record(event))
            await db_session.commit()

    async def revoke_login_method(
        self,
        account_id: str,
        method_id: str,
        *,
        require_remaining: bool = True,
        event: SecurityEvent,
    ) -> RevokeLoginMethodOutcome:
        """Revoke one login method with its MFA factor or passkey and record the audit event atomically.

        Returns:
            ``RevokeLoginMethodOutcome`` indicating ``REVOKED``, ``NOT_FOUND``, or ``FINAL_METHOD``.
        """
        user_id = UserService.to_user_id(account_id)
        async with self._alchemy_config.get_session() as db_session:
            user = await UserService(session=db_session).find_for_update(user_id) if user_id is not None else None
            recorded = await db_session.scalar(
                select(m.AppStore).where(
                    m.AppStore.namespace == _LOGIN_METHODS_NAMESPACE,
                    m.AppStore.key == f"{account_id}:{method_id}",
                )
            )
            mfa_factor: m.UserMFAFactor | None = None
            passkey: m.UserPasskey | None = None
            if user is not None:
                mfa_factor = await db_session.scalar(
                    select(m.UserMFAFactor).where(
                        m.UserMFAFactor.user_id == user.id,
                        m.UserMFAFactor.method_id == method_id,
                        m.UserMFAFactor.is_confirmed.is_(true()),
                    )
                )
                cred_hex = _decode_passkey_method_id(method_id)
                if cred_hex is not None:
                    passkey = await db_session.scalar(
                        select(m.UserPasskey).where(
                            m.UserPasskey.user_id == user.id,
                            m.UserPasskey.credential_id == cred_hex,
                        )
                    )
            if recorded is None and mfa_factor is None and passkey is None:
                return RevokeLoginMethodOutcome(RevokeLoginMethodStatus.NOT_FOUND)
            if require_remaining and await _count_login_methods(db_session, account_id, user, second_factors=True) <= 1:
                return RevokeLoginMethodOutcome(RevokeLoginMethodStatus.FINAL_METHOD)
            for row in (recorded, mfa_factor, passkey):
                if row is not None:
                    await db_session.delete(row)
            db_session.add(security_audit_record(event))
            await db_session.commit()
            return RevokeLoginMethodOutcome(RevokeLoginMethodStatus.REVOKED)

    async def register(
        self,
        command: RegistrationCommand,
        password_hash: str,
        *,
        invitation_digest: bytes | None,
        verification: PurposeTokenDelivery | None,
        now: datetime,
        event: SecurityEvent,
    ) -> RegistrationOutcome[m.User]:
        """Provision an account, consume its invitation, store its verification token, and record the audit event.

        Returns:
            ``RegistrationOutcome`` with status and created account state when successful.
        """
        notification: NotificationCommand | None = None
        async with self._alchemy_config.get_session() as db_session:
            users = UserService(session=db_session)
            if await users.exists(email=command.normalized_identifier):
                return RegistrationOutcome(RegistrationStatus.DUPLICATE)
            if invitation_digest is not None and not await self._redeem_invitation(
                db_session, invitation_digest, now=now
            ):
                return RegistrationOutcome(RegistrationStatus.INVALID_INVITATION)
            try:
                user = await users.provision(
                    email=command.normalized_identifier,
                    name=command.display_name,
                    verified=verification is None,
                    now=now,
                    hashed_password=password_hash,
                )
            except IntegrityError:
                return RegistrationOutcome(RegistrationStatus.DUPLICATE)
            if verification is not None:
                token_issue, notification = verification.bind(str(user.id))
                await self._issue_purpose_token(db_session, token_issue, user_id=user.id)
            db_session.add(security_audit_record(event))
            await db_session.commit()
            account = users.to_account_state(await users.reload_for_authorization(user))

        if notification is not None:
            await self._notify(notification)
        return RegistrationOutcome(RegistrationStatus.CREATED, account)

    async def issue(
        self,
        issue: TokenIssue,
        notification: NotificationCommand,
        *,
        event: SecurityEvent,
    ) -> None:
        """Persist a single-use purpose token digest with its audit event, then dispatch its notification."""
        async with self._alchemy_config.get_session() as db_session:
            await self._issue_purpose_token(db_session, issue, user_id=UserService.to_user_id(issue.account_id))
            db_session.add(security_audit_record(event))
            await db_session.commit()
        await self._notify(notification)

    async def issue_absent(self) -> None:
        """Perform a constant-interface no-op when issuing for a non-existent account."""

    async def consume_and_verify(
        self,
        token_id: str,
        digest: bytes,
        *,
        now: datetime,
        event: SecurityEvent,
    ) -> VerificationOutcome:
        """Atomically consume a verification token, mark its account verified, and record the audit event.

        Returns:
            ``VerificationOutcome`` with consumption status and updated account metadata.
        """
        async with self._alchemy_config.get_session() as db_session:
            user_or_rejection = await self._redeem_purpose_token(
                db_session,
                token_id,
                digest,
                purpose=TokenPurpose.VERIFICATION,
                now=now,
            )
            if isinstance(user_or_rejection, str):
                return VerificationOutcome(_VERIFICATION_REJECTIONS[user_or_rejection])
            user = await UserService(session=db_session).update(
                {"is_verified": True, "verified_at": now.date()},
                item_id=user_or_rejection.id,
            )
            db_session.add(security_audit_record(event))
            await db_session.commit()
            return VerificationOutcome(VerificationStatus.CONSUMED, str(user.id), user.security_epoch)

    async def consume_and_reset(
        self,
        token_id: str,
        digest: bytes,
        new_password_hash: str,
        *,
        now: datetime,
        event: SecurityEvent,
    ) -> PasswordResetOutcome:
        """Atomically consume a recovery token, replace the password, bump the epoch, and record the audit event.

        Returns:
            ``PasswordResetOutcome`` with reset status and next security epoch.
        """
        async with self._alchemy_config.get_session() as db_session:
            user_or_rejection = await self._redeem_purpose_token(
                db_session,
                token_id,
                digest,
                purpose=TokenPurpose.RECOVERY,
                now=now,
            )
            if isinstance(user_or_rejection, str):
                return PasswordResetOutcome(_PASSWORD_RESET_REJECTIONS[user_or_rejection])
            user = user_or_rejection
            issued_epoch = user.security_epoch
            password_replaced = await UserService(session=db_session).replace_password_hash_and_bump_epoch(
                user.id,
                new_password_hash,
                expected_epoch=issued_epoch,
                reset_at=now,
            )
            if not password_replaced:
                return PasswordResetOutcome(PasswordResetStatus.CONFLICT)
            db_session.add(security_audit_record(event))
            await db_session.commit()
            return PasswordResetOutcome(PasswordResetStatus.RESET, str(user.id), issued_epoch + 1)

    async def create(
        self,
        command: CreateSessionCommand,
        *,
        event: SecurityEvent,
    ) -> UserAuthSession:
        """Persist a new authenticated browser session together with its audit event.

        Returns:
            Persisted ``UserAuthSession`` record.
        """
        async with self._alchemy_config.get_session() as db_session:
            user_session = await self._start_session(db_session, command)
            db_session.add(security_audit_record(event))
            await db_session.commit()
            return _to_auth_session(user_session)

    async def get(self, session_id: str) -> UserAuthSession | None:
        """Return an active, unexpired session record or ``None``."""
        now = self._clock()
        async with self._alchemy_config.get_session() as db_session:
            user_session = await db_session.scalar(
                select(m.UserSession).where(
                    m.UserSession.session_id == session_id,
                    m.UserSession.revoked_at.is_(None),
                )
            )
            if user_session is None or user_session.expires_at <= now:
                return None
            return _to_auth_session(user_session)

    async def list_for_account(self, account_id: str) -> tuple[UserAuthSession, ...]:
        """List active, unexpired sessions for one user account.

        Returns:
            Tuple of active ``UserAuthSession`` records for ``account_id``.
        """
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return ()
        now = self._clock()
        async with self._alchemy_config.get_session() as db_session:
            rows = (
                await db_session.scalars(
                    select(m.UserSession).where(
                        m.UserSession.user_id == user_id,
                        m.UserSession.revoked_at.is_(None),
                    )
                )
            ).all()
            return tuple(_to_auth_session(row) for row in rows if row.expires_at > now)

    async def touch(self, session_id: str, *, now: datetime) -> UserAuthSession | None:
        """Advance ``last_seen_at`` on a session that is active both at ``now`` and on the backend's clock.

        Returns:
            Updated ``UserAuthSession``, or ``None`` if the session is missing, revoked, or expired.
        """
        latest_instant = max(now, self._clock())
        async with self._alchemy_config.get_session() as db_session:
            user_session = await db_session.scalar(
                select(m.UserSession).where(
                    m.UserSession.session_id == session_id,
                    m.UserSession.revoked_at.is_(None),
                )
            )
            if user_session is None or user_session.expires_at <= latest_instant:
                return None
            updated = await affected_rows(
                db_session,
                update(m.UserSession)
                .where(m.UserSession.id == user_session.id, m.UserSession.revoked_at.is_(None))
                .values(last_seen_at=now),
            )
            if updated != 1:
                return None
            user_session.last_seen_at = now
            await db_session.commit()
            return _to_auth_session(user_session)

    async def revoke_session_for_account(
        self,
        account_id: str,
        session_id: str,
        *,
        event: SecurityEvent,
    ) -> bool:
        """Revoke one session owned by the given account and record the audit event.

        Returns:
            ``True`` if an active session was revoked, ``False`` otherwise.
        """
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return False
        async with self._alchemy_config.get_session() as db_session:
            revoked = (
                await affected_rows(
                    db_session,
                    update(m.UserSession)
                    .where(
                        m.UserSession.user_id == user_id,
                        m.UserSession.session_id == session_id,
                        m.UserSession.revoked_at.is_(None),
                    )
                    .values(revoked_at=self._clock()),
                )
                == 1
            )
            if revoked:
                db_session.add(security_audit_record(event))
                await db_session.commit()
            return revoked

    async def revoke_sessions_for_account(self, account_id: str, *, event: SecurityEvent) -> int:
        """Revoke all active sessions owned by the given account and record the audit event.

        Returns:
            Number of sessions revoked.
        """
        return await self._revoke_all_sessions(account_id, keep_session_id=None, event=event)

    async def revoke_other_sessions(self, account_id: str, session_id: str, *, event: SecurityEvent) -> int:
        """Revoke all active sessions for an account except the specified current session.

        Returns:
            Number of sessions revoked.
        """
        return await self._revoke_all_sessions(account_id, keep_session_id=session_id, event=event)

    async def rebind(
        self,
        prior_session_id: str,
        command: CreateSessionCommand,
        *,
        event: SecurityEvent,
    ) -> UserAuthSession | None:
        """Atomically replace a prior active session with a successor session and record the audit event.

        Returns:
            Persisted successor ``UserAuthSession``, or ``None`` if the prior session is inactive or invalid.
        """
        if UserService.to_user_id(command.account_id) is None:
            return None
        async with self._alchemy_config.get_session() as db_session:
            revoked = (
                await affected_rows(
                    db_session,
                    update(m.UserSession)
                    .where(m.UserSession.session_id == prior_session_id, m.UserSession.revoked_at.is_(None))
                    .values(revoked_at=self._clock()),
                )
                == 1
            )
            if not revoked:
                return None
            user_session = await self._start_session(db_session, command)
            db_session.add(security_audit_record(event))
            await db_session.commit()
            return _to_auth_session(user_session)

    async def resolve_user_auth_session(
        self,
        session_id: str,
        account_id: str,
        *,
        now: datetime,
    ) -> ResolvedUserAuthSession[m.User] | None:
        """Resolve an active session and its eager-loaded user in one query.

        Returns:
            ``ResolvedUserAuthSession`` if session and user are active, otherwise ``None``.
        """
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return None
        async with self._alchemy_config.get_session() as db_session:
            user_session = await db_session.scalar(
                select(m.UserSession)
                .where(
                    m.UserSession.session_id == session_id,
                    m.UserSession.user_id == user_id,
                    m.UserSession.revoked_at.is_(None),
                )
                .options(joinedload(m.UserSession.user, innerjoin=True).options(*ACCOUNT_STATE_LOAD))
            )
            if user_session is None or user_session.expires_at <= now:
                return None
            return ResolvedUserAuthSession(
                session=_to_auth_session(user_session),
                account=UserService.to_account_state(user_session.user),
            )

    async def resolve_session(
        self,
        session_id: str,
        account_id: str,
        *,
        now: datetime | None = None,
    ) -> ResolvedUserAuthSession[m.User] | InvalidCredentials | VerificationUnavailable:
        """Fail-closed session lookup converting storage errors to ``VerificationUnavailable``.

        Returns:
            Resolved session, ``InvalidCredentials`` if not found/expired, or ``VerificationUnavailable``.
        """
        try:
            resolved = await self.resolve_user_auth_session(
                session_id,
                account_id,
                now=now if now is not None else self._clock(),
            )
        except (SQLAlchemyError, RepositoryError):
            logger.warning("Database error during session resolution", session_id=session_id)
            return VerificationUnavailable()
        if resolved is None:
            return InvalidCredentials()
        return resolved

    async def _find_account(self, criterion: ColumnElement[bool]) -> LocalAccountState[m.User] | None:
        async with UserService.new(config=self._alchemy_config) as users:
            user = await users.find_for_authorization(criterion)
            return users.to_account_state(user) if user is not None else None

    async def _notify(self, notification: NotificationCommand) -> None:
        if self._notification_handler is not None:
            await self._notification_handler(notification)

    async def _revoke_all_sessions(self, account_id: str, *, keep_session_id: str | None, event: SecurityEvent) -> int:
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return 0
        async with self._alchemy_config.get_session() as db_session:
            revoked_count = await revoke_all_user_sessions(
                db_session,
                user_id,
                now=self._clock(),
                keep_session_id=keep_session_id,
            )
            if revoked_count:
                db_session.add(security_audit_record(event))
                await db_session.commit()
            return revoked_count

    @staticmethod
    async def _start_session(db_session: AsyncSession, command: CreateSessionCommand) -> m.UserSession:
        user_session = m.UserSession(
            session_id=command.session_id,
            binding_id=command.binding_id,
            binding_digest=command.binding_digest.hex(),
            user_id=UUID(command.account_id),
            security_epoch=command.security_epoch,
            created_at=command.created_at,
            updated_at=command.created_at,
            authenticated_at=command.authenticated_at,
            last_seen_at=command.created_at,
            expires_at=command.expires_at,
            display_metadata=dict(command.display_metadata),
        )
        try:
            with sqlalchemy_error_boundary(db_session):
                db_session.add(user_session)
                await db_session.flush()
        except IntegrityError as error:
            raise ValueError(_SESSION_COLLISION) from error
        return user_session

    @staticmethod
    async def _issue_purpose_token(
        db_session: AsyncSession,
        token_issue: TokenIssue,
        *,
        user_id: UUID | None,
    ) -> m.PurposeToken:
        existing = await db_session.scalar(
            select(m.PurposeToken.id).where(m.PurposeToken.token_id == token_issue.token_id)
        )
        if existing is not None:
            raise ValueError(_ISSUE_COLLISION)
        token = m.PurposeToken(
            token_id=token_issue.token_id,
            token_hash=token_issue.digest.hex(),
            purpose=token_issue.purpose.value,
            user_id=user_id,
            account_ref=token_issue.account_id,
            issued_security_epoch=token_issue.issued_security_epoch,
            attempts=0,
            maximum_attempts=token_issue.maximum_attempts,
            expires_at=token_issue.expires_at,
        )
        with sqlalchemy_error_boundary(db_session):
            db_session.add(token)
            await db_session.flush()
        return token

    @staticmethod
    async def _redeem_invitation(db_session: AsyncSession, digest: bytes, *, now: datetime) -> bool:
        invitation = await db_session.scalar(
            select(m.PurposeToken).where(
                m.PurposeToken.purpose == TokenPurpose.INVITATION.value,
                m.PurposeToken.token_hash == digest.hex(),
                m.PurposeToken.consumed_at.is_(None),
                m.PurposeToken.revoked_at.is_(None),
            )
        )
        if invitation is None or invitation.expires_at <= now:
            return False
        return await burn_once(db_session, m.PurposeToken, invitation.id, m.PurposeToken.consumed_at, now)

    @staticmethod
    async def _redeem_purpose_token(
        db_session: AsyncSession,
        token_id: str,
        digest: bytes,
        *,
        purpose: TokenPurpose,
        now: datetime,
    ) -> m.User | _TokenRejection:
        purpose_token = await db_session.scalar(select(m.PurposeToken).where(m.PurposeToken.token_id == token_id))
        if purpose_token is None or purpose_token.purpose != purpose.value:
            return "invalid"
        if purpose_token.consumed_at is not None or purpose_token.revoked_at is not None:
            return "used"
        if not compare_digest(bytes.fromhex(purpose_token.token_hash), digest):
            attempts = m.PurposeToken.attempts + 1
            is_last_attempt = m.PurposeToken.consumed_at.is_(None) & (attempts >= m.PurposeToken.maximum_attempts)
            consumed_at = case(
                (is_last_attempt, literal(now, m.PurposeToken.consumed_at.type)),
                else_=m.PurposeToken.consumed_at,
            )
            await affected_rows(
                db_session,
                update(m.PurposeToken)
                .where(m.PurposeToken.id == purpose_token.id)
                .values(attempts=attempts, consumed_at=consumed_at),
            )
            await db_session.commit()
            return "invalid"
        if purpose_token.expires_at <= now:
            return "expired"

        user = (
            await db_session.scalar(select(m.User).where(m.User.id == purpose_token.user_id))
            if purpose_token.user_id is not None
            else None
        )
        issued_before_epoch_bump = (
            purpose is TokenPurpose.RECOVERY
            and user is not None
            and user.security_epoch != purpose_token.issued_security_epoch
        )
        if user is None or issued_before_epoch_bump:
            return "conflict"
        burned = await burn_once(db_session, m.PurposeToken, purpose_token.id, m.PurposeToken.consumed_at, now)
        return user if burned else "used"
