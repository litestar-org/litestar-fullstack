"""Consolidated stores for MFA, step-up grants, passkeys, OAuth transactions/accounts, and API keys."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from hmac import compare_digest
from typing import TYPE_CHECKING, Any, Literal, cast
from uuid import UUID

import structlog
from advanced_alchemy.exceptions import DuplicateKeyError, ForeignKeyError, IntegrityError, RepositoryError
from litestar_security.accounts import (
    AESGCMSecretProtector,
    LoginMethod,
    MFALoginChallenge,
    PasskeyAssertionStatus,
    PasskeyCredential,
    PendingTOTPEnrollment,
    ProtectedSecret,
    RecoveryCodeDigest,
    SecretProtectorKey,
    SecurityEvent,
    StepUpGrantState,
    TOTPMethod,
    TOTPPolicy,
    UserVerification,
    WebAuthnChallenge,
)
from litestar_security.authentication import InvalidCredentials, VerificationUnavailable
from litestar_security.context import CredentialRestrictions, Principal, ResourcePermission
from litestar_security.providers.api_key import (
    APIKeyClaims,
    APIKeyCodec,
    APIKeyConfig,
    APIKeyService,
    APIKeyState,
)
from litestar_security.providers.oauth import (
    AccountLinkError,
    AESGCMOAuthTransactionProtector,
    LinkedProviderAccount,
    OAuthAccountError,
    OAuthLoginOutcome,
    OAuthOperation,
    OAuthRevocationFailure,
    OAuthTransaction,
    OAuthTransactionProtector,
    OAuthTransactionProtectorKey,
    ProtectedOAuthSecret,
    ProviderGrant,
    ProviderIdentity,
    ProviderTokenReference,
    ProviderTokenSet,
    SecretStr,
    StoredProviderTokens,
    UnlinkOutcome,
    UnlinkStatus,
    decode_provider_tokens,
    encode_provider_tokens,
    oauth_transaction_associated_data,
)
from sqlalchemy import delete, false, or_, select, true, update
from sqlalchemy.exc import SQLAlchemyError

from app.db import models as m
from app.domain.accounts.schemas import APIKeyItem
from app.domain.accounts.security._account import (
    record_login_method,
    security_audit_record,
    unlink_oauth_account,
)
from app.domain.accounts.services._statements import affected_rows, burn_once, sqlalchemy_error_boundary
from app.domain.accounts.services._user import UserService
from app.lib.secrets import OAUTH_PROTECTOR_INFO, TOTP_PROTECTOR_INFO, derive_subkey

if TYPE_CHECKING:
    from collections.abc import Sequence

    from advanced_alchemy.extensions.litestar import SQLAlchemyAsyncConfig
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.lib.settings import Settings

logger = structlog.get_logger(__name__)

_TOTP_LONG_DIGITS = 8
_DEFAULT_API_KEY_NAME = "API Key"
_DISPLAY_PREFIX_LENGTH = 8
_DUPLICATE_KEY = "API-key ID already exists"
_ROTATION_CONFLICT = "API-key rotation conflict"
_UNKNOWN_KEY = "API-key does not exist"
_UNKNOWN_SUBJECT = "API-key subject does not exist"

__all__ = (
    "APIKeyIdentityResolver",
    "APIKeyStore",
    "MFAChallengeStore",
    "MFAFactorStore",
    "OAuthAccountStore",
    "OAuthTransactionStore",
    "PasskeyStore",
    "StepUpGrantStore",
    "build_api_key_service",
    "build_oauth_protector",
    "build_secret_protector",
    "oauth_account_aad",
)


def build_secret_protector(
    settings: Settings,
    *,
    key_version: str = "v1",
    retained_keys: Sequence[SecretProtectorKey] = (),
) -> AESGCMSecretProtector:
    """Build an ``AESGCMSecretProtector`` backed by an HKDF-derived 32-byte key.

    Returns:
        Configured ``AESGCMSecretProtector`` instance.
    """
    active = SecretProtectorKey(
        key_version=key_version,
        key=derive_subkey(settings.app.SECRET_KEY, TOTP_PROTECTOR_INFO),
    )
    return AESGCMSecretProtector(active_key=active, retained_keys=tuple(retained_keys))


def oauth_account_aad(provider: str, subject: str) -> bytes:
    """Build canonical AEAD associated data for persisted ``UserOAuthAccount`` tokens.

    Returns:
        UTF-8 encoded associated data bytes binding ``provider`` and ``subject``.
    """
    return f"oauth_account|{provider}|{subject}".encode()


def build_oauth_protector(
    settings: Settings,
    *,
    key_version: str = "v1",
    retained_keys: Sequence[OAuthTransactionProtectorKey] = (),
) -> AESGCMOAuthTransactionProtector:
    """Build an ``AESGCMOAuthTransactionProtector`` using an HKDF-derived 32-byte key.

    Returns:
        Configured ``AESGCMOAuthTransactionProtector`` instance.
    """
    active = OAuthTransactionProtectorKey(
        key_version=key_version,
        key=derive_subkey(settings.app.SECRET_KEY, OAUTH_PROTECTOR_INFO),
    )
    return AESGCMOAuthTransactionProtector(active_key=active, retained_keys=tuple(retained_keys))


def build_api_key_service(
    store: APIKeyStore,
    pepper: bytes,
    *,
    prefix: str = "lsk",
) -> APIKeyService:
    """Construct an ``APIKeyService`` backed by ``APIKeyStore``.

    Returns:
        Configured ``APIKeyService`` instance.
    """
    return APIKeyService(
        config=APIKeyConfig(store=store, pepper=pepper, prefix=prefix),
        codec=APIKeyCodec(pepper=pepper, prefix=prefix),
        clock=lambda: datetime.now(UTC),
    )


def _to_uuid(value: str) -> UUID | None:
    try:
        return UUID(value)
    except ValueError:
        return None


def _totp_policy(factor: m.UserMFAFactor) -> TOTPPolicy:
    digits: Literal[6, 8] = 8 if factor.digits == _TOTP_LONG_DIGITS else 6
    return TOTPPolicy(
        digits=digits,
        period_seconds=factor.period_seconds,
        algorithm=cast("Literal['SHA1', 'SHA256', 'SHA512']", factor.algorithm),
        allowed_drift_steps=factor.allowed_drift_steps,
    )


def _to_totp_method(factor: m.UserMFAFactor) -> TOTPMethod:
    return TOTPMethod(
        method_id=factor.method_id,
        account_id=str(factor.user_id),
        protected_secret=ProtectedSecret(ciphertext=factor.secret_ciphertext, key_version=factor.key_version),
        policy=_totp_policy(factor),
        last_accepted_counter=factor.last_accepted_counter if factor.last_accepted_counter is not None else -1,
        created_at=factor.created_at,
        last_used_at=factor.last_used_at,
    )


def _to_passkey_credential(passkey: m.UserPasskey) -> PasskeyCredential:
    return PasskeyCredential(
        credential_id=bytes.fromhex(passkey.credential_id),
        account_id=str(passkey.user_id),
        public_key=passkey.public_key,
        sign_count=passkey.sign_count,
        backup_eligible=passkey.backup_eligible,
        backup_state=passkey.backup_state,
        user_verified=passkey.user_verified,
        aaguid=passkey.aaguid or "",
        attestation_format=passkey.attestation_format or "none",
        created_at=passkey.created_at,
        version=passkey.version,
        display_name=passkey.display_name,
        suspect=passkey.suspect,
        last_used_at=passkey.last_used_at,
        hardware_backed=passkey.hardware_backed,
    )


def _to_linked_account(oauth_account: m.UserOAuthAccount) -> LinkedProviderAccount:
    return LinkedProviderAccount(
        provider_account_id=str(oauth_account.id),
        account_id=str(oauth_account.user_id),
        provider=oauth_account.oauth_name,
        issuer=oauth_account.issuer or "",
        subject=oauth_account.account_id,
        grant=ProviderGrant(
            scopes=frozenset(oauth_account.scopes or ()),
            expires_at=oauth_account.token_expires_at,
        ),
        linked_at=oauth_account.created_at,
    )


def _to_account_email(identity: ProviderIdentity) -> str:
    return identity.email or f"{identity.provider}-{identity.subject.encode().hex()}@oauth.local"


class MFAFactorStore:
    """Stores MFA factors: encrypted TOTP secrets and peppered recovery code digests."""

    __slots__ = ("_alchemy_config",)

    def __init__(self, alchemy_config: SQLAlchemyAsyncConfig) -> None:
        """Initialize the MFA store."""
        self._alchemy_config = alchemy_config

    async def create_totp_enrollment(self, enrollment: PendingTOTPEnrollment) -> None:
        """Persist a pending encrypted TOTP enrollment, rejecting a non-UUID ``account_id`` with ``ValueError``."""
        factor = m.UserMFAFactor(
            method_id=enrollment.method_id,
            enrollment_id=enrollment.enrollment_id,
            user_id=UUID(enrollment.account_id),
            kind="totp",
            secret_ciphertext=enrollment.protected_secret.ciphertext,
            key_version=enrollment.protected_secret.key_version,
            digits=enrollment.policy.digits,
            period_seconds=enrollment.policy.period_seconds,
            algorithm=enrollment.policy.algorithm,
            allowed_drift_steps=enrollment.policy.allowed_drift_steps,
            is_confirmed=False,
            created_at=enrollment.created_at,
            updated_at=enrollment.created_at,
            expires_at=enrollment.expires_at,
        )
        async with self._alchemy_config.get_session() as db_session:
            with sqlalchemy_error_boundary(db_session):
                db_session.add(factor)
                await db_session.commit()

    async def get_totp_enrollment(self, enrollment_id: str) -> PendingTOTPEnrollment | None:
        """Load a pending TOTP enrollment by identifier.

        Returns:
            Matching pending enrollment, or ``None`` if not found.
        """
        async with self._alchemy_config.get_session() as db_session:
            factor = await db_session.scalar(
                select(m.UserMFAFactor).where(
                    m.UserMFAFactor.enrollment_id == enrollment_id,
                    m.UserMFAFactor.is_confirmed.is_(false()),
                )
            )
            if factor is None or factor.enrollment_id is None or factor.expires_at is None:
                return None
            return PendingTOTPEnrollment(
                enrollment_id=factor.enrollment_id,
                method_id=factor.method_id,
                account_id=str(factor.user_id),
                protected_secret=ProtectedSecret(ciphertext=factor.secret_ciphertext, key_version=factor.key_version),
                policy=_totp_policy(factor),
                created_at=factor.created_at,
                expires_at=factor.expires_at,
            )

    async def activate_totp(
        self,
        account_id: str,
        enrollment_id: str,
        *,
        accepted_counter: int,
        login_method: LoginMethod,
        event: SecurityEvent,
        now: datetime,
    ) -> TOTPMethod | None:
        """Confirm a pending TOTP enrollment, its login method, and its audit event in one transaction.

        Returns:
            Activated ``TOTPMethod``, or ``None`` if missing, expired, or already confirmed.
        """
        return await self._activate(
            account_id,
            enrollment_id,
            accepted_counter=accepted_counter,
            login_method=login_method,
            event=event,
            now=now,
            codes=None,
        )

    async def activate_totp_with_recovery_codes(
        self,
        account_id: str,
        enrollment_id: str,
        *,
        accepted_counter: int,
        codes: tuple[RecoveryCodeDigest, ...],
        login_method: LoginMethod,
        event: SecurityEvent,
        now: datetime,
    ) -> TOTPMethod | None:
        """Confirm a pending TOTP enrollment and replace the account's recovery codes in one transaction.

        Returns:
            Activated ``TOTPMethod``, or ``None`` if missing, expired, or already confirmed.
        """
        return await self._activate(
            account_id,
            enrollment_id,
            accepted_counter=accepted_counter,
            login_method=login_method,
            event=event,
            now=now,
            codes=codes,
        )

    async def get_totp_method(self, account_id: str, method_id: str) -> TOTPMethod | None:
        """Load an active TOTP method owned by the specified account.

        Returns:
            Confirmed ``TOTPMethod``, or ``None`` if not found.
        """
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return None
        async with self._alchemy_config.get_session() as db_session:
            factor = await db_session.scalar(
                select(m.UserMFAFactor).where(
                    m.UserMFAFactor.user_id == user_id,
                    m.UserMFAFactor.method_id == method_id,
                    m.UserMFAFactor.is_confirmed.is_(true()),
                )
            )
            return _to_totp_method(factor) if factor is not None else None

    async def advance_totp_counter(self, method_id: str, *, accepted_counter: int, now: datetime) -> bool:
        """Advance a TOTP method's counter only when strictly greater than the previous value.

        Returns:
            ``True`` if the counter advanced, ``False`` otherwise.
        """
        async with self._alchemy_config.get_session() as db_session:
            statement = (
                update(m.UserMFAFactor)
                .where(
                    m.UserMFAFactor.method_id == method_id,
                    m.UserMFAFactor.is_confirmed.is_(true()),
                    or_(
                        m.UserMFAFactor.last_accepted_counter.is_(None),
                        m.UserMFAFactor.last_accepted_counter < accepted_counter,
                    ),
                )
                .values(last_accepted_counter=accepted_counter, last_used_at=now)
            )
            advanced = await affected_rows(db_session, statement) == 1
            await db_session.commit()
            return advanced

    async def replace_recovery_codes(
        self,
        account_id: str,
        codes: tuple[RecoveryCodeDigest, ...],
        *,
        now: datetime,
    ) -> None:
        """Replace all recovery code digests for an account in one transaction under row lock."""
        del now
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return
        async with self._alchemy_config.get_session() as db_session:
            await self._replace_recovery_codes_in_tx(db_session, user_id, codes)
            await db_session.commit()

    async def consume_recovery_code(self, account_id: str, digest: bytes, *, now: datetime) -> bool:
        """Consume one matching unused recovery code digest.

        Returns:
            ``True`` if a matching unused recovery code was consumed, ``False`` otherwise.
        """
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return False
        async with self._alchemy_config.get_session() as db_session:
            statement = (
                update(m.UserMFARecoveryCode)
                .where(
                    m.UserMFARecoveryCode.user_id == user_id,
                    m.UserMFARecoveryCode.digest == digest.hex(),
                    m.UserMFARecoveryCode.consumed_at.is_(None),
                )
                .values(consumed_at=now)
            )
            burned = await affected_rows(db_session, statement) == 1
            await db_session.commit()
            return burned

    async def _activate(
        self,
        account_id: str,
        enrollment_id: str,
        *,
        accepted_counter: int,
        login_method: LoginMethod,
        event: SecurityEvent,
        now: datetime,
        codes: tuple[RecoveryCodeDigest, ...] | None,
    ) -> TOTPMethod | None:
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return None
        async with self._alchemy_config.get_session() as db_session:
            factor = await db_session.scalar(
                select(m.UserMFAFactor).where(
                    m.UserMFAFactor.enrollment_id == enrollment_id,
                    m.UserMFAFactor.is_confirmed.is_(false()),
                )
            )
            if factor is None or factor.user_id != user_id:
                return None
            confirmed = (
                await affected_rows(
                    db_session,
                    update(m.UserMFAFactor)
                    .where(
                        m.UserMFAFactor.id == factor.id,
                        m.UserMFAFactor.is_confirmed.is_(false()),
                        or_(m.UserMFAFactor.expires_at.is_(None), m.UserMFAFactor.expires_at > now),
                    )
                    .values(
                        is_confirmed=True,
                        enrollment_id=None,
                        expires_at=None,
                        last_accepted_counter=accepted_counter,
                        last_used_at=now,
                    ),
                )
                == 1
            )
            if not confirmed:
                return None
            await record_login_method(db_session, str(user_id), login_method)
            if codes is not None:
                await self._replace_recovery_codes_in_tx(db_session, user_id, codes)
            db_session.add(security_audit_record(event))
            await db_session.commit()
            factor.is_confirmed = True
            factor.enrollment_id = None
            factor.expires_at = None
            factor.last_accepted_counter = accepted_counter
            factor.last_used_at = now
            return _to_totp_method(factor)

    @staticmethod
    async def _replace_recovery_codes_in_tx(
        db_session: AsyncSession,
        user_id: UUID,
        codes: Sequence[RecoveryCodeDigest],
    ) -> None:
        await UserService(session=db_session).find_for_update(user_id)
        await db_session.execute(delete(m.UserMFARecoveryCode).where(m.UserMFARecoveryCode.user_id == user_id))
        db_session.add_all(
            [
                m.UserMFARecoveryCode(user_id=user_id, pepper_version=code.pepper_version, digest=code.digest.hex())
                for code in codes
                if UserService.to_user_id(code.account_id) == user_id
            ]
        )


class StepUpGrantStore:
    """Stores single-use step-up grants without burning on binding or expiry mismatches."""

    __slots__ = ("_alchemy_config",)

    def __init__(self, alchemy_config: SQLAlchemyAsyncConfig) -> None:
        """Initialize the step-up grant store."""
        self._alchemy_config = alchemy_config

    async def put(self, record: StepUpGrantState) -> None:
        """Persist a short-lived step-up grant."""
        row = m.StepUpGrant(
            grant_digest=record.grant_digest.hex(),
            transport_digest=record.transport_digest.hex(),
            principal_id=record.principal_id,
            security_epoch=record.security_epoch,
            purpose=record.purpose,
            methods=sorted(record.methods),
            traits=sorted(record.traits),
            authenticated_at=record.authenticated_at,
            expires_at=record.expires_at,
        )
        async with self._alchemy_config.get_session() as db_session:
            with sqlalchemy_error_boundary(db_session):
                db_session.add(row)
                await db_session.commit()

    async def consume(
        self,
        grant_digest: bytes,
        *,
        principal_id: str,
        security_epoch: int,
        purpose: str,
        transport_digest: bytes,
        now: datetime,
    ) -> StepUpGrantState | None:
        """Spend a step-up grant matching every binding and expiry check.

        Returns:
            Consumed ``StepUpGrantState`` when valid, otherwise ``None``.
        """
        async with self._alchemy_config.get_session() as db_session:
            row = await db_session.scalar(
                select(m.StepUpGrant).where(
                    m.StepUpGrant.grant_digest == grant_digest.hex(),
                    m.StepUpGrant.revoked_at.is_(None),
                )
            )
            if row is None:
                return None
            valid = (
                row.principal_id == principal_id
                and row.security_epoch == security_epoch
                and row.purpose == purpose
                and compare_digest(bytes.fromhex(row.transport_digest), transport_digest)
                and row.expires_at > now
            )
            if not valid or not await burn_once(db_session, m.StepUpGrant, row.id, m.StepUpGrant.revoked_at, now):
                return None
            await db_session.commit()
            return StepUpGrantState(
                grant_digest=bytes.fromhex(row.grant_digest),
                transport_digest=bytes.fromhex(row.transport_digest),
                principal_id=row.principal_id,
                security_epoch=row.security_epoch,
                purpose=row.purpose,
                methods=frozenset(row.methods),
                traits=frozenset(row.traits),
                authenticated_at=row.authenticated_at,
                expires_at=row.expires_at,
            )


class MFAChallengeStore:
    """Stores single-use MFA login challenges, burning each one on use or on any mismatch."""

    __slots__ = ("_alchemy_config",)

    def __init__(self, alchemy_config: SQLAlchemyAsyncConfig) -> None:
        """Initialize the MFA login challenge store."""
        self._alchemy_config = alchemy_config

    async def put(self, challenge: MFALoginChallenge) -> None:
        """Persist a single-use MFA login challenge, rejecting a non-UUID ``account_id`` with ``ValueError``."""
        row = m.MFALoginChallenge(
            challenge_hash=challenge.challenge_digest.hex(),
            user_id=UUID(challenge.account_id),
            security_epoch=challenge.security_epoch,
            client_key=challenge.client_key,
            issued_at=challenge.issued_at,
            expires_at=challenge.expires_at,
        )
        async with self._alchemy_config.get_session() as db_session:
            with sqlalchemy_error_boundary(db_session):
                db_session.add(row)
                await db_session.commit()

    async def consume(
        self,
        challenge_digest: bytes,
        *,
        account_id: str,
        security_epoch: int,
        now: datetime,
    ) -> MFALoginChallenge | None:
        """Burn the challenge and return it only if account, epoch, and expiry match.

        Returns:
            Consumed ``MFALoginChallenge`` when all checks pass, otherwise ``None``.
        """
        async with self._alchemy_config.get_session() as db_session:
            row = await db_session.scalar(
                select(m.MFALoginChallenge).where(
                    m.MFALoginChallenge.challenge_hash == challenge_digest.hex(),
                    m.MFALoginChallenge.consumed_at.is_(None),
                )
            )
            if row is None or not await burn_once(
                db_session, m.MFALoginChallenge, row.id, m.MFALoginChallenge.consumed_at, now
            ):
                return None
            await db_session.commit()
            if str(row.user_id) != account_id or row.security_epoch != security_epoch or row.expires_at <= now:
                return None
            return MFALoginChallenge(
                challenge_digest=bytes.fromhex(row.challenge_hash),
                account_id=str(row.user_id),
                security_epoch=row.security_epoch,
                client_key=row.client_key,
                issued_at=row.issued_at,
                expires_at=row.expires_at,
            )


class PasskeyStore:
    """Stores passkey credentials and single-use WebAuthn ceremony challenges."""

    __slots__ = ("_alchemy_config",)

    def __init__(self, alchemy_config: SQLAlchemyAsyncConfig) -> None:
        """Initialize the passkey and WebAuthn challenge store."""
        self._alchemy_config = alchemy_config

    async def add_credential(
        self,
        credential: PasskeyCredential,
        *,
        login_method: LoginMethod,
        event: SecurityEvent,
    ) -> bool:
        """Persist a new passkey credential, its login method, and its audit event in one transaction.

        Returns:
            ``True`` if stored, ``False`` if ``account_id`` is invalid or the credential already exists.
        """
        user_id = UserService.to_user_id(credential.account_id)
        if user_id is None:
            return False
        passkey = m.UserPasskey(
            credential_id=credential.credential_id.hex(),
            user_id=user_id,
            public_key=credential.public_key,
            sign_count=credential.sign_count,
            backup_eligible=credential.backup_eligible,
            backup_state=credential.backup_state,
            user_verified=credential.user_verified,
            aaguid=credential.aaguid,
            attestation_format=credential.attestation_format,
            version=credential.version,
            display_name=credential.display_name,
            suspect=credential.suspect,
            hardware_backed=credential.hardware_backed,
            created_at=credential.created_at,
            updated_at=credential.created_at,
            last_used_at=credential.last_used_at,
        )
        async with self._alchemy_config.get_session() as db_session:
            try:
                with sqlalchemy_error_boundary(db_session):
                    db_session.add(passkey)
                    await db_session.flush()
                    await record_login_method(db_session, credential.account_id, login_method)
                    db_session.add(security_audit_record(event))
                    await db_session.commit()
            except IntegrityError:
                return False
        return True

    async def get_credential(self, credential_id: bytes) -> PasskeyCredential | None:
        """Load one passkey credential by raw credential identifier bytes.

        Returns:
            Matching passkey credential, or ``None`` if not found.
        """
        async with self._alchemy_config.get_session() as db_session:
            passkey = await db_session.scalar(
                select(m.UserPasskey).where(m.UserPasskey.credential_id == credential_id.hex())
            )
            return _to_passkey_credential(passkey) if passkey is not None else None

    async def list_credentials(self, account_id: str) -> tuple[PasskeyCredential, ...]:
        """List all passkey credentials owned by an account.

        Returns:
            Tuple of passkey credentials registered to ``account_id``.
        """
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return ()
        async with self._alchemy_config.get_session() as db_session:
            rows = (await db_session.scalars(select(m.UserPasskey).where(m.UserPasskey.user_id == user_id))).all()
            return tuple(_to_passkey_credential(row) for row in rows)

    async def record_assertion(
        self,
        credential_id: bytes,
        *,
        expected_version: int,
        sign_count: int,
        backup_eligible: bool,
        backup_state: bool,
        clone_risk: bool,
        now: datetime,
    ) -> PasskeyAssertionStatus:
        """Optimistically update credential sign count, version, and clone-risk flag.

        Returns:
            Assertion recording status (``RECORDED``, ``CLONE_RISK``, or ``CONFLICT``).
        """
        async with self._alchemy_config.get_session() as db_session:
            passkey = await db_session.scalar(
                select(m.UserPasskey).where(m.UserPasskey.credential_id == credential_id.hex())
            )
            if passkey is None:
                return PasskeyAssertionStatus.CONFLICT
            recorded = (
                await affected_rows(
                    db_session,
                    update(m.UserPasskey)
                    .where(m.UserPasskey.id == passkey.id, m.UserPasskey.version == expected_version)
                    .values(
                        version=expected_version + 1,
                        sign_count=max(passkey.sign_count, sign_count),
                        backup_eligible=backup_eligible,
                        backup_state=backup_state,
                        suspect=passkey.suspect or clone_risk,
                        last_used_at=now,
                    ),
                )
                == 1
            )
            await db_session.commit()
        if not recorded:
            return PasskeyAssertionStatus.CONFLICT
        return PasskeyAssertionStatus.CLONE_RISK if clone_risk else PasskeyAssertionStatus.RECORDED

    async def rename_credential(
        self,
        account_id: str,
        credential_id: bytes,
        display_name: str,
    ) -> PasskeyCredential | None:
        """Rename a passkey credential owned by the specified account.

        Returns:
            Updated passkey credential, or ``None`` if not found.
        """
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return None
        async with self._alchemy_config.get_session() as db_session:
            passkey = await db_session.scalar(
                select(m.UserPasskey).where(
                    m.UserPasskey.user_id == user_id,
                    m.UserPasskey.credential_id == credential_id.hex(),
                )
            )
            if passkey is None:
                return None
            passkey.display_name = display_name
            await db_session.commit()
            return _to_passkey_credential(passkey)

    async def put(self, challenge: WebAuthnChallenge) -> None:
        """Persist a single-use WebAuthn ceremony challenge."""
        row = m.PasskeyChallenge(
            challenge_id=challenge.challenge_digest.hex(),
            binding_digest=challenge.binding_digest.hex(),
            purpose=challenge.purpose,
            user_id=UserService.to_user_id(challenge.account_id),
            rp_id=challenge.rp_id,
            origins=list(challenge.origins),
            user_verification=challenge.user_verification.value,
            algorithms=list(challenge.algorithms),
            expires_at=challenge.expires_at,
        )
        async with self._alchemy_config.get_session() as db_session:
            with sqlalchemy_error_boundary(db_session):
                db_session.add(row)
                await db_session.commit()

    async def consume(
        self,
        challenge_digest: bytes,
        *,
        binding_digest: bytes,
        purpose: str,
        now: datetime,
    ) -> WebAuthnChallenge | None:
        """Atomically burn the WebAuthn challenge and return it only if binding, purpose, and expiry match.

        Returns:
            Consumed ``WebAuthnChallenge`` when all checks pass, otherwise ``None``.
        """
        async with self._alchemy_config.get_session() as db_session:
            row = await db_session.scalar(
                select(m.PasskeyChallenge).where(
                    m.PasskeyChallenge.challenge_id == challenge_digest.hex(),
                    m.PasskeyChallenge.consumed_at.is_(None),
                )
            )
            if row is None or not await burn_once(
                db_session, m.PasskeyChallenge, row.id, m.PasskeyChallenge.consumed_at, now
            ):
                return None
            await db_session.commit()
            valid = (
                row.binding_digest is not None
                and compare_digest(bytes.fromhex(row.binding_digest), binding_digest)
                and row.purpose == purpose
                and row.expires_at > now
            )
            if not valid:
                return None
            return WebAuthnChallenge(
                challenge_digest=bytes.fromhex(row.challenge_id),
                binding_digest=binding_digest,
                purpose=row.purpose,
                account_id=str(row.user_id) if row.user_id is not None else None,
                rp_id=row.rp_id,
                origins=tuple(row.origins),
                user_verification=UserVerification(row.user_verification),
                algorithms=tuple(row.algorithms),
                expires_at=row.expires_at,
            )


class OAuthTransactionStore:
    """Stores in-flight OAuth sign-ins with AES-GCM encrypted PKCE verifiers and nonces."""

    __slots__ = ("_alchemy_config", "_protector")

    def __init__(self, alchemy_config: SQLAlchemyAsyncConfig, protector: OAuthTransactionProtector) -> None:
        """Initialize the OAuth transaction store with an AEAD protector."""
        self._alchemy_config = alchemy_config
        self._protector = protector

    async def create(self, transaction: OAuthTransaction) -> None:
        """Encrypt PKCE/nonce secrets and persist a single-use OAuth transaction."""
        secrets = {
            "pkce_verifier": transaction.pkce_verifier.get_secret_value(),
            "nonce": transaction.nonce.get_secret_value() if transaction.nonce is not None else None,
        }
        protected = await self._protector.protect(
            json.dumps(secrets).encode("utf-8"),
            associated_data=oauth_transaction_associated_data(
                transaction.state_digest,
                transaction.binding_digest,
                transaction.provider,
            ),
        )
        row = m.OAuthTransaction(
            state_hash=transaction.state_digest.hex(),
            binding_digest=transaction.binding_digest.hex(),
            operation=transaction.operation.value,
            provider=transaction.provider,
            expected_issuer=transaction.expected_issuer,
            redirect_uri=transaction.redirect_uri,
            return_to=transaction.return_to,
            requested_scopes=sorted(transaction.requested_scopes),
            protected_payload=protected.ciphertext,
            key_version=protected.key_version,
            user_id=UserService.to_user_id(transaction.account_id),
            session_binding=transaction.session_binding,
            security_epoch=transaction.security_epoch,
            provider_account_id=transaction.provider_account_id,
            step_up_purpose=transaction.step_up_purpose,
            maximum_authentication_age=transaction.maximum_authentication_age,
            expires_at=transaction.expires_at,
        )
        async with self._alchemy_config.get_session() as db_session:
            with sqlalchemy_error_boundary(db_session):
                db_session.add(row)
                await db_session.commit()

    async def consume(
        self,
        *,
        state_digest: bytes,
        binding_digest: bytes,
        provider: str,
        now: datetime,
    ) -> OAuthTransaction | None:
        """Consume a matching unexpired OAuth transaction atomically without burning mismatched callbacks.

        Returns:
            Consumed ``OAuthTransaction`` with decrypted secrets, or ``None`` if unmatched or expired.
        """
        async with self._alchemy_config.get_session() as db_session:
            row = await db_session.scalar(
                select(m.OAuthTransaction).where(
                    m.OAuthTransaction.consumed_at.is_(None),
                    m.OAuthTransaction.state_hash == state_digest.hex(),
                )
            )
            if row is None:
                return None
            valid = (
                row.provider == provider
                and compare_digest(bytes.fromhex(row.binding_digest), binding_digest)
                and row.expires_at > now
            )
            if not valid or not await burn_once(
                db_session, m.OAuthTransaction, row.id, m.OAuthTransaction.consumed_at, now
            ):
                return None
            await db_session.commit()
            serialized = await self._protector.unprotect(
                ProtectedOAuthSecret(ciphertext=row.protected_payload, key_version=row.key_version),
                associated_data=oauth_transaction_associated_data(
                    bytes.fromhex(row.state_hash),
                    bytes.fromhex(row.binding_digest),
                    row.provider,
                ),
            )
            secrets = json.loads(serialized.decode("utf-8"))
            nonce = secrets.get("nonce")
            return OAuthTransaction(
                state_digest=bytes.fromhex(row.state_hash),
                binding_digest=bytes.fromhex(row.binding_digest),
                operation=OAuthOperation(row.operation),
                provider=row.provider,
                expected_issuer=row.expected_issuer,
                redirect_uri=row.redirect_uri,
                return_to=row.return_to or "/",
                requested_scopes=frozenset(row.requested_scopes),
                pkce_verifier=SecretStr(secrets["pkce_verifier"]),
                nonce=SecretStr(nonce) if nonce else None,
                account_id=str(row.user_id) if row.user_id is not None else None,
                session_binding=row.session_binding,
                security_epoch=row.security_epoch,
                provider_account_id=row.provider_account_id,
                step_up_purpose=row.step_up_purpose,
                maximum_authentication_age=row.maximum_authentication_age,
                expires_at=row.expires_at,
            )


class OAuthAccountStore:
    """Stores OAuth provider accounts linked to users with encrypted provider tokens."""

    __slots__ = ("_alchemy_config", "_protector")

    def __init__(self, alchemy_config: SQLAlchemyAsyncConfig, protector: OAuthTransactionProtector) -> None:
        """Initialize the OAuth account store with an AEAD protector."""
        self._alchemy_config = alchemy_config
        self._protector = protector

    async def list_expiring(self, *, before: datetime) -> list[m.UserOAuthAccount]:
        """List linked accounts whose retained tokens expire at or before ``before``.

        Returns:
            Linked accounts holding tokens due for refresh.
        """
        async with self._alchemy_config.get_session() as db_session:
            rows = (
                await db_session.scalars(
                    select(m.UserOAuthAccount).where(
                        m.UserOAuthAccount.protected_tokens.is_not(None),
                        m.UserOAuthAccount.token_expires_at.is_not(None),
                        m.UserOAuthAccount.token_expires_at <= before,
                    )
                )
            ).all()
            return list(rows)

    async def link(
        self,
        account_id: str,
        identity: ProviderIdentity,
        grant: ProviderGrant,
        tokens: ProviderTokenSet,
        *,
        retain_tokens: bool = False,
        now: datetime,
    ) -> LinkedProviderAccount:
        """Link an external OAuth identity to an existing user account.

        Returns:
            Persisted ``LinkedProviderAccount`` record.

        Raises:
            OAuthAccountError: If ``account_id`` is not a valid UUID.
            AccountLinkError: If the identity belongs to another user or conflicts with an existing link.
        """
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            raise OAuthAccountError
        protected_tokens = await self._protect_retained_tokens(identity, tokens, retain_tokens=retain_tokens)
        async with self._alchemy_config.get_session() as db_session:
            existing = await db_session.scalar(
                select(m.UserOAuthAccount).where(
                    m.UserOAuthAccount.oauth_name == identity.provider,
                    m.UserOAuthAccount.account_id == identity.subject,
                )
            )
            if existing is None:
                oauth_account = await self._create_link(
                    db_session,
                    user_id,
                    identity,
                    email=identity.email or "",
                    grant=grant,
                    protected_tokens=protected_tokens,
                    now=now,
                )
            elif existing.user_id != user_id:
                raise AccountLinkError
            else:
                await self._replace_grant(
                    db_session,
                    existing,
                    grant=grant,
                    protected_tokens=protected_tokens,
                    now=now,
                    issuer=identity.issuer,
                )
                oauth_account = existing
            await db_session.commit()
            return _to_linked_account(oauth_account)

    async def login(
        self,
        identity: ProviderIdentity,
        grant: ProviderGrant,
        tokens: ProviderTokenSet,
        *,
        provision_unknown: bool,
        retain_tokens: bool,
        now: datetime,
    ) -> OAuthLoginOutcome:
        """Authenticate or optionally provision a user via an external OAuth identity.

        Returns:
            ``OAuthLoginOutcome`` containing the linked account and provisioning flag.

        Raises:
            AccountLinkError: If unknown and provisioning is disallowed, or if email/link collides.
        """
        protected_tokens = await self._protect_retained_tokens(identity, tokens, retain_tokens=retain_tokens)
        async with self._alchemy_config.get_session() as db_session:
            existing = await db_session.scalar(
                select(m.UserOAuthAccount).where(
                    m.UserOAuthAccount.oauth_name == identity.provider,
                    m.UserOAuthAccount.account_id == identity.subject,
                )
            )
            if existing is not None:
                await self._replace_grant(
                    db_session,
                    existing,
                    grant=grant,
                    protected_tokens=protected_tokens,
                    now=now,
                )
                await db_session.commit()
                return OAuthLoginOutcome(linked=_to_linked_account(existing), provisioned=False)
            if not provision_unknown:
                raise AccountLinkError
            try:
                user = await UserService(session=db_session).provision(
                    email=_to_account_email(identity),
                    name=identity.display_name,
                    verified=identity.email_verified,
                    now=now,
                )
            except IntegrityError as error:
                raise AccountLinkError from error
            oauth_account = await self._create_link(
                db_session,
                user.id,
                identity,
                email=user.email,
                grant=grant,
                protected_tokens=protected_tokens,
                now=now,
            )
            await db_session.commit()
            return OAuthLoginOutcome(linked=_to_linked_account(oauth_account), provisioned=True)

    async def resolve_provider_account(self, account_id: str, provider: str) -> LinkedProviderAccount | None:
        """Resolve an account's linked OAuth identity for the named provider.

        Returns:
            Matching ``LinkedProviderAccount``, or ``None`` if not linked.
        """
        user_id = UserService.to_user_id(account_id)
        if user_id is None:
            return None
        async with self._alchemy_config.get_session() as db_session:
            oauth_account = await db_session.scalar(
                select(m.UserOAuthAccount).where(
                    m.UserOAuthAccount.user_id == user_id,
                    m.UserOAuthAccount.oauth_name == provider,
                )
            )
            return _to_linked_account(oauth_account) if oauth_account is not None else None

    async def upgrade(
        self,
        account_id: str,
        provider_account_id: str,
        identity: ProviderIdentity,
        grant: ProviderGrant,
        tokens: ProviderTokenSet,
        *,
        retain_tokens: bool,
        now: datetime,
    ) -> LinkedProviderAccount:
        """Upgrade scopes and optionally replace retained tokens on an existing OAuth link.

        Returns:
            Updated ``LinkedProviderAccount`` record.

        Raises:
            AccountLinkError: If identifiers are invalid or no matching linked account exists.
        """
        user_id = UserService.to_user_id(account_id)
        oauth_account_id = _to_uuid(provider_account_id)
        if user_id is None or oauth_account_id is None:
            raise AccountLinkError
        protected_tokens = await self._protect_retained_tokens(identity, tokens, retain_tokens=retain_tokens)
        async with self._alchemy_config.get_session() as db_session:
            oauth_account = await db_session.scalar(
                select(m.UserOAuthAccount).where(
                    m.UserOAuthAccount.id == oauth_account_id,
                    m.UserOAuthAccount.user_id == user_id,
                    m.UserOAuthAccount.oauth_name == identity.provider,
                )
            )
            if oauth_account is None:
                raise AccountLinkError
            await self._replace_grant(
                db_session,
                oauth_account,
                grant=grant,
                protected_tokens=protected_tokens,
                now=now,
            )
            await db_session.commit()
            return _to_linked_account(oauth_account)

    async def unlink(
        self,
        account_id: str,
        provider: str,
        provider_account_id: str,
        *,
        require_remaining: bool,
        now: datetime,
    ) -> UnlinkOutcome:
        """Atomically unlink an owned OAuth identity while protecting the user's final login method.

        Returns:
            ``UnlinkOutcome`` describing whether the link was removed, missing, or blocked as the final method.
        """
        del now
        user_id = UserService.to_user_id(account_id)
        oauth_account_id = _to_uuid(provider_account_id)
        if user_id is None or oauth_account_id is None:
            return UnlinkOutcome(UnlinkStatus.NOT_FOUND)
        async with self._alchemy_config.get_session() as db_session:
            status = await unlink_oauth_account(
                db_session,
                user_id,
                oauth_account_id,
                provider,
                require_remaining=require_remaining,
            )
            await db_session.commit()
        return UnlinkOutcome(status, provider_account_id if status is UnlinkStatus.UNLINKED else None)

    async def get_tokens(self, provider_account_id: str, *, now: datetime) -> StoredProviderTokens | None:
        """Decrypt and return retained OAuth tokens for a linked account.

        Returns:
            ``StoredProviderTokens`` with version metadata, or ``None`` if unavailable.
        """
        del now
        oauth_account_id = _to_uuid(provider_account_id)
        if oauth_account_id is None:
            return None
        async with self._alchemy_config.get_session() as db_session:
            oauth_account = await db_session.scalar(
                select(m.UserOAuthAccount).where(m.UserOAuthAccount.id == oauth_account_id)
            )
            if oauth_account is None or oauth_account.protected_tokens is None or oauth_account.key_version is None:
                return None
            serialized = await self._protector.unprotect(
                ProtectedOAuthSecret(ciphertext=oauth_account.protected_tokens, key_version=oauth_account.key_version),
                associated_data=oauth_account_aad(oauth_account.oauth_name, oauth_account.account_id),
            )
            tokens = decode_provider_tokens(serialized)
            reference = ProviderTokenReference(
                provider_account_id=str(oauth_account.id),
                version=oauth_account.token_version,
                scopes=frozenset(oauth_account.scopes or ()),
                expires_at=oauth_account.token_expires_at,
            )
            return StoredProviderTokens(reference=reference, tokens=tokens)

    async def replace_tokens(
        self,
        provider_account_id: str,
        *,
        expected_version: int,
        tokens: ProviderTokenSet,
        now: datetime,
    ) -> bool:
        """Optimistically replace encrypted provider tokens when version matches.

        Returns:
            ``True`` if tokens were replaced, ``False`` on missing row or version mismatch.
        """
        del now
        oauth_account_id = _to_uuid(provider_account_id)
        if oauth_account_id is None:
            return False
        async with self._alchemy_config.get_session() as db_session:
            oauth_account = await db_session.scalar(
                select(m.UserOAuthAccount).where(m.UserOAuthAccount.id == oauth_account_id)
            )
            if oauth_account is None:
                return False
            protected = await self._protect_tokens(oauth_account.oauth_name, oauth_account.account_id, tokens)
            replaced = (
                await affected_rows(
                    db_session,
                    update(m.UserOAuthAccount)
                    .where(
                        m.UserOAuthAccount.id == oauth_account.id,
                        m.UserOAuthAccount.token_version == expected_version,
                    )
                    .values(
                        protected_tokens=protected.ciphertext,
                        key_version=protected.key_version,
                        token_version=expected_version + 1,
                        scopes=sorted(tokens.scopes),
                        token_expires_at=tokens.expires_at,
                    ),
                )
                == 1
            )
            await db_session.commit()
            return replaced

    async def discard_tokens(self, provider_account_id: str, *, expected_version: int | None = None) -> bool:
        """Remove retained encrypted tokens for a linked OAuth account.

        Returns:
            ``True`` if tokens were cleared, ``False`` on missing row or version mismatch.
        """
        oauth_account_id = _to_uuid(provider_account_id)
        if oauth_account_id is None:
            return False
        async with self._alchemy_config.get_session() as db_session:
            statement = (
                update(m.UserOAuthAccount)
                .where(m.UserOAuthAccount.id == oauth_account_id)
                .values(protected_tokens=None, key_version=None, token_version=m.UserOAuthAccount.token_version + 1)
            )
            if expected_version is not None:
                statement = statement.where(m.UserOAuthAccount.token_version == expected_version)
            discarded = await affected_rows(db_session, statement) == 1
            await db_session.commit()
            return discarded

    async def stage_revocation_retry(
        self,
        failure: OAuthRevocationFailure,
        tokens: ProviderTokenSet,
        *,
        expected_version: int,
    ) -> bool:
        """Persist encrypted tokens for retry after an upstream revocation error.

        Returns:
            ``True`` if staged tokens were persisted, ``False`` on missing row or version mismatch.
        """
        return await self.replace_tokens(
            failure.provider_account_id,
            expected_version=expected_version,
            tokens=tokens,
            now=failure.occurred_at,
        )

    async def _protect_retained_tokens(
        self,
        identity: ProviderIdentity,
        tokens: ProviderTokenSet,
        *,
        retain_tokens: bool,
    ) -> ProtectedOAuthSecret | None:
        if not retain_tokens:
            return None
        return await self._protect_tokens(identity.provider, identity.subject, tokens)

    async def _protect_tokens(self, provider: str, subject: str, tokens: ProviderTokenSet) -> ProtectedOAuthSecret:
        return await self._protector.protect(
            encode_provider_tokens(tokens),
            associated_data=oauth_account_aad(provider, subject),
        )

    @staticmethod
    async def _create_link(
        db_session: AsyncSession,
        user_id: UUID,
        identity: ProviderIdentity,
        *,
        email: str,
        grant: ProviderGrant,
        protected_tokens: ProtectedOAuthSecret | None,
        now: datetime,
    ) -> m.UserOAuthAccount:
        row = m.UserOAuthAccount(
            user_id=user_id,
            oauth_name=identity.provider,
            issuer=identity.issuer,
            account_id=identity.subject,
            account_email=email,
            protected_tokens=protected_tokens.ciphertext if protected_tokens is not None else None,
            key_version=protected_tokens.key_version if protected_tokens is not None else None,
            token_version=1,
            scopes=sorted(grant.scopes),
            token_expires_at=grant.expires_at,
            provider_user_data=dict(identity.raw_claims) if identity.raw_claims else None,
            last_login_at=now,
            created_at=now,
            updated_at=now,
        )
        try:
            with sqlalchemy_error_boundary(db_session):
                db_session.add(row)
                await db_session.flush()
        except IntegrityError as error:
            raise AccountLinkError from error
        return row

    @staticmethod
    async def _replace_grant(
        db_session: AsyncSession,
        oauth_account: m.UserOAuthAccount,
        *,
        grant: ProviderGrant,
        protected_tokens: ProtectedOAuthSecret | None,
        now: datetime,
        issuer: str | None = None,
    ) -> None:
        statement = (
            update(m.UserOAuthAccount)
            .where(m.UserOAuthAccount.id == oauth_account.id)
            .values(
                scopes=sorted(grant.scopes),
                token_expires_at=grant.expires_at,
                protected_tokens=protected_tokens.ciphertext if protected_tokens is not None else None,
                key_version=protected_tokens.key_version if protected_tokens is not None else None,
                token_version=m.UserOAuthAccount.token_version + 1,
                last_login_at=now,
                updated_at=now,
            )
        )
        if issuer is not None:
            statement = statement.values(issuer=issuer)
        if await affected_rows(db_session, statement) != 1:
            raise AccountLinkError
        oauth_account.scopes = sorted(grant.scopes)
        oauth_account.token_expires_at = grant.expires_at
        if issuer is not None:
            oauth_account.issuer = issuer


class APIKeyStore:
    """Stores API keys as peppered digests with prefixes, rotation lineage, and last-used times."""

    __slots__ = ("_alchemy_config",)

    def __init__(self, alchemy_config: SQLAlchemyAsyncConfig) -> None:
        """Initialize the API key store."""
        self._alchemy_config = alchemy_config

    @staticmethod
    def to_item(api_key: m.APIKey) -> APIKeyItem:
        """Translate a stored API key into the secret-free ``APIKeyItem`` shown to its owner.

        Returns:
            The key's name, display prefix, scopes, and lifecycle timestamps.
        """
        return APIKeyItem(
            id=api_key.key_id,
            name=api_key.name,
            prefix=api_key.key_prefix,
            scopes=list(api_key.scopes or []),
            created_at=api_key.created_at,
            expires_at=api_key.expires_at,
            last_used_at=api_key.last_used_at,
            revoked_at=api_key.revoked_at,
        )

    async def get(self, key_id: str) -> APIKeyState | None:
        """Load one API key state record by opaque ``key_id``.

        Returns:
            Matching key state, or ``None`` if not found.
        """
        async with self._alchemy_config.get_session() as db_session:
            api_key = await db_session.scalar(select(m.APIKey).where(m.APIKey.key_id == key_id))
            return self._to_state(api_key) if api_key is not None else None

    async def create(self, record: APIKeyState) -> None:
        """Persist a new digest-only API key record.

        Raises:
            ValueError: If ``key_id`` already exists, or ``subject_id`` is not a valid UUID or names no account.
        """
        row = self._to_api_key(record)
        async with self._alchemy_config.get_session() as db_session:
            try:
                with sqlalchemy_error_boundary(db_session):
                    db_session.add(row)
                    await db_session.commit()
            except DuplicateKeyError as error:
                raise ValueError(_DUPLICATE_KEY) from error
            except ForeignKeyError as error:
                raise ValueError(_UNKNOWN_SUBJECT) from error

    async def rotate(
        self,
        *,
        current_key_id: str,
        replacement: APIKeyState,
        overlap_until: datetime | None,
        now: datetime,
    ) -> None:
        """Atomically mark the current key rotated with bounded overlap and persist its successor.

        Raises:
            ValueError: If ``replacement.subject_id`` is invalid or rotation conflicts with current state.
        """
        async with self._alchemy_config.get_session() as db_session:
            try:
                with sqlalchemy_error_boundary(db_session):
                    api_key = await db_session.scalar(select(m.APIKey).where(m.APIKey.key_id == current_key_id))
                    if api_key is None:
                        raise ValueError(_ROTATION_CONFLICT)
                    bounded_overlap = self._bound_overlap(overlap_until, api_key.expires_at, now)
                    updated = (
                        await affected_rows(
                            db_session,
                            update(m.APIKey)
                            .where(m.APIKey.id == api_key.id, m.APIKey.revoked_at.is_(None))
                            .values(revoked_at=now, overlap_until=bounded_overlap),
                        )
                        == 1
                    )
                    if not updated:
                        raise ValueError(_ROTATION_CONFLICT)
                    db_session.add(self._to_api_key(replacement, name=api_key.name, rotated_from_id=api_key.id))
                    await db_session.commit()
            except IntegrityError as error:
                raise ValueError(_ROTATION_CONFLICT) from error

    async def revoke(self, *, key_id: str, now: datetime) -> None:
        """Stop an existing API key from working now, ending any rotation overlap it still has.

        Raises:
            ValueError: If no API key matches ``key_id``.
        """
        async with self._alchemy_config.get_session() as db_session:
            api_key = await db_session.scalar(select(m.APIKey).where(m.APIKey.key_id == key_id))
            if api_key is None:
                raise ValueError(_UNKNOWN_KEY)
            still_working = or_(m.APIKey.revoked_at.is_(None), m.APIKey.overlap_until > now)
            await db_session.execute(
                update(m.APIKey)
                .where(m.APIKey.id == api_key.id, still_working)
                .values(revoked_at=now, overlap_until=None)
            )
            await db_session.commit()

    async def list_for_user(self, user_id: UUID) -> list[m.APIKey]:
        """List all API keys owned by a user ordered newest first.

        Returns:
            API keys belonging to ``user_id``.
        """
        async with self._alchemy_config.get_session() as db_session:
            rows = (
                await db_session.scalars(
                    select(m.APIKey).where(m.APIKey.user_id == user_id).order_by(m.APIKey.created_at.desc())
                )
            ).all()
            return list(rows)

    async def get_for_user(self, user_id: UUID, key_id: str) -> m.APIKey | None:
        """Fetch one API key owned by ``user_id``.

        Returns:
            Matching API key, or ``None`` if not found.
        """
        async with self._alchemy_config.get_session() as db_session:
            return await db_session.scalar(
                select(m.APIKey).where(m.APIKey.user_id == user_id, m.APIKey.key_id == key_id)
            )

    async def update_metadata(
        self,
        key_id: str,
        *,
        name: str,
        key_prefix: str,
    ) -> m.APIKey | None:
        """Update human-readable name and display prefix on an existing key.

        Returns:
            Updated API key, or ``None`` if ``key_id`` does not exist.
        """
        async with self._alchemy_config.get_session() as db_session:
            api_key = await db_session.scalar(select(m.APIKey).where(m.APIKey.key_id == key_id))
            if api_key is None:
                return None
            api_key.name = name
            api_key.key_prefix = key_prefix
            await db_session.commit()
            return api_key

    async def record(self, *, key_id: str, used_at: datetime) -> None:
        """Persist one coalesced API-key usage timestamp."""
        await self.record_usage({key_id: used_at})

    async def record_usage(self, updates: dict[str, datetime]) -> None:
        """Batch-update ``last_used_at`` timestamps for verified API keys."""
        if not updates:
            return
        async with self._alchemy_config.get_session() as db_session:
            for key_id, used_at in updates.items():
                await db_session.execute(
                    update(m.APIKey).where(m.APIKey.key_id == key_id).values(last_used_at=used_at)
                )
            await db_session.commit()

    @classmethod
    def _to_api_key(
        cls,
        state: APIKeyState,
        *,
        name: str = _DEFAULT_API_KEY_NAME,
        rotated_from_id: UUID | None = None,
    ) -> m.APIKey:
        restrictions = state.restrictions
        stored_restrictions: dict[str, Any] = {
            "scopes": sorted(restrictions.scopes) if restrictions.scopes is not None else None,
            "roles": sorted(restrictions.roles) if restrictions.roles is not None else None,
            "capabilities": sorted(restrictions.capabilities) if restrictions.capabilities is not None else None,
            "tenant_ids": sorted(restrictions.tenant_ids) if restrictions.tenant_ids is not None else None,
            "resources": (
                [
                    {"resource": permission.resource, "scopes": sorted(permission.scopes)}
                    for permission in restrictions.resources
                ]
                if restrictions.resources is not None
                else None
            ),
        }
        return m.APIKey(
            key_id=state.key_id,
            user_id=UUID(state.subject_id),
            name=name,
            key_prefix=state.key_id[:_DISPLAY_PREFIX_LENGTH],
            key_hash=state.digest.hex(),
            scopes=sorted(restrictions.scopes or ()),
            restrictions=stored_restrictions,
            rotated_from_id=rotated_from_id,
            expires_at=state.expires_at,
            revoked_at=state.revoked_at,
            overlap_until=state.overlap_until,
        )

    @staticmethod
    def _to_state(api_key: m.APIKey) -> APIKeyState:
        stored = api_key.restrictions
        if not stored:
            restrictions = CredentialRestrictions()
        else:
            permissions = stored.get("resources")
            restrictions = CredentialRestrictions(
                scopes=frozenset(stored["scopes"]) if stored.get("scopes") is not None else None,
                roles=frozenset(stored["roles"]) if stored.get("roles") is not None else None,
                capabilities=frozenset(stored["capabilities"]) if stored.get("capabilities") is not None else None,
                tenant_ids=frozenset(stored["tenant_ids"]) if stored.get("tenant_ids") is not None else None,
                resources=(
                    frozenset(
                        ResourcePermission(
                            resource=permission["resource"],
                            scopes=frozenset(permission.get("scopes") or ()),
                        )
                        for permission in permissions
                    )
                    if permissions is not None
                    else None
                ),
            )
        return APIKeyState(
            key_id=api_key.key_id,
            subject_id=str(api_key.user_id),
            digest=bytes.fromhex(api_key.key_hash),
            restrictions=restrictions,
            expires_at=api_key.expires_at,
            revoked_at=api_key.revoked_at,
            overlap_until=api_key.overlap_until,
        )

    @staticmethod
    def _bound_overlap(
        overlap_until: datetime | None,
        key_expires_at: datetime | None,
        now: datetime,
    ) -> datetime | None:
        if overlap_until is None:
            return None
        bounded = min(overlap_until, key_expires_at) if key_expires_at is not None else overlap_until
        return bounded if bounded >= now else None


class APIKeyIdentityResolver:
    """Resolves verified ``APIKeyClaims`` to an eager-loaded ``Principal[m.User]``."""

    __slots__ = ("_alchemy_config",)

    def __init__(self, alchemy_config: SQLAlchemyAsyncConfig) -> None:
        """Initialize the API key identity resolver."""
        self._alchemy_config = alchemy_config

    async def resolve(
        self,
        claims: APIKeyClaims | APIKeyState,
    ) -> Principal[m.User] | InvalidCredentials | VerificationUnavailable:
        """Load the active user for the key's ``subject_id`` or fail closed on storage errors.

        Returns:
            Resolved user principal, ``InvalidCredentials`` if missing/inactive, or ``VerificationUnavailable``.
        """
        user_id = UserService.to_user_id(claims.subject_id)
        if user_id is None:
            return InvalidCredentials()
        try:
            async with UserService.new(config=self._alchemy_config) as users:
                user = await users.find_for_authorization(m.User.id == user_id)
        except (RepositoryError, SQLAlchemyError):
            logger.warning("Database error during API key identity resolution", key_id=claims.key_id)
            return VerificationUnavailable()
        if user is None or not user.is_active:
            return InvalidCredentials()
        return Principal(
            id=str(user.id),
            display_name=user.name or user.email,
            user=user,
        )
