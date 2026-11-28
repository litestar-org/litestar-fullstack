"""Unit tests for accounts services, AccountServices ServiceGroup, FilterSet, deps, and schemas."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import PurePosixPath
from typing import TYPE_CHECKING
from uuid import UUID

import msgspec
import pytest
from advanced_alchemy.base import UUIDv7AuditBase
from advanced_alchemy.filters import FilterGroup, LimitOffsetFilter, OrderByFilter, SearchFilter
from litestar.exceptions import ClientException, PermissionDeniedException, ServiceUnavailableException
from litestar_security.accounts import Argon2PasswordHasher
from sqlalchemy.orm import undefer_group

from app.db import models as m
from app.domain.accounts.deps import USER_LOAD_OPTIONS, RoleFilterSet, UserFilterSet
from app.domain.accounts.schemas import APIKeyCreate, APIKeyIssued, APIKeyItem, User
from app.domain.accounts.services import (
    AVATAR_MAX_BYTES,
    AccountServices,
    RoleService,
    UserService,
    detect_image_type,
    validate_avatar,
)
from app.lib.settings import DatabaseSettings

if TYPE_CHECKING:
    from pathlib import Path

    from advanced_alchemy.extensions.litestar import SQLAlchemyAsyncConfig
    from obstore.store import MemoryStore

pytestmark = pytest.mark.anyio

_HASHER = Argon2PasswordHasher()
_PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4"
    "890000000d49444154789c6300010000000500010d0a2db40000000049454e44ae426082"
)
_JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00"
_GIF = b"GIF89a\x01\x00\x01\x00\x00\x00\x00;"
_WEBP = b"RIFF\x1a\x00\x00\x00WEBPVP8 "


async def _init_db(tmp_path: Path, name: str) -> SQLAlchemyAsyncConfig:
    db_cfg = DatabaseSettings(URL=f"sqlite+aiosqlite:///{tmp_path / name}").get_config()
    engine = db_cfg.get_engine()
    async with engine.begin() as conn:
        await conn.run_sync(UUIDv7AuditBase.metadata.create_all)
    return db_cfg


async def test_user_service_argon2_create_and_update_password(tmp_path: Path) -> None:
    db_cfg = await _init_db(tmp_path, "users_service.sqlite3")
    async with db_cfg.get_session() as session:
        service = UserService(session=session)
        created = await service.create(
            {"email": "alice@example.com", "name": "Alice", "password": "StrongPassword!123"},
            auto_commit=True,
        )
        loaded = await service.get(created.id, load=[undefer_group("security_sensitive")])
        assert loaded.hashed_password is not None
        assert loaded.hashed_password.startswith("$argon2")
        assert loaded.has_password is True

        with pytest.raises(PermissionDeniedException):
            await service.update_password(
                created,
                current_password="WrongPassword!999",
                new_password="NewStrongPassword!456",
            )

        initial_epoch = created.security_epoch
        now = datetime.now(UTC)
        signed_in = m.UserSession(
            session_id="alice-session",
            binding_id="alice-binding",
            binding_digest="00" * 32,
            user_id=created.id,
            security_epoch=initial_epoch,
            authenticated_at=now,
            last_seen_at=now,
            expires_at=now + timedelta(hours=1),
        )
        session.add(signed_in)
        await session.commit()
        await service.update_password(
            created,
            current_password="StrongPassword!123",
            new_password="NewStrongPassword!456",
        )
        updated = await service.get(created.id, load=[undefer_group("security_sensitive")])
        assert (await _HASHER.verify(updated.hashed_password, "NewStrongPassword!456")).verified
        assert updated.security_epoch == initial_epoch + 1
        await session.refresh(signed_in)
        assert signed_in.revoked_at is not None

        await service.update({"is_active": False}, item_id=created.id, auto_commit=True)
        with pytest.raises(PermissionDeniedException):
            await service.update_password(
                created,
                current_password="NewStrongPassword!456",
                new_password="AnotherStrongPass!789",
            )


async def test_user_service_applies_the_password_policy_wherever_a_password_is_set(tmp_path: Path) -> None:
    alchemy_config = await _init_db(tmp_path, "users_password_policy.sqlite3")
    async with alchemy_config.get_session() as db_session:
        users = UserService(session=db_session)

        with pytest.raises(ClientException, match="at least 12 characters") as too_short:
            await users.create({"email": "alice@example.com", "password": "Short1!"})
        assert too_short.value.status_code == 400
        with pytest.raises(ClientException, match="same as the email address"):
            await users.create({"email": "Alice@Example.com", "password": "alice@example.com"})

        alice = await users.create(
            {"email": "alice@example.com", "password": "correct horse battery staple"},
            auto_commit=True,
        )
        with pytest.raises(ClientException, match="same as the email address"):
            await users.set_password(alice, "ALICE@example.com")
        with pytest.raises(ClientException, match="too common"):
            await users.set_password(alice, "Password12345")
        with pytest.raises(ClientException, match="must not exceed 128 characters"):
            await users.update_password(
                alice,
                current_password="correct horse battery staple",
                new_password="x" * 129,
            )


async def test_setting_a_password_advances_the_security_epoch_and_signs_the_user_out(tmp_path: Path) -> None:
    alchemy_config = await _init_db(tmp_path, "users_set_password.sqlite3")
    async with alchemy_config.get_session() as db_session:
        users = UserService(session=db_session)
        bob = await users.provision(email="bob@example.com", name="Bob", verified=True, now=datetime.now(UTC))
        now = datetime.now(UTC)
        signed_in = m.UserSession(
            session_id="bob-session",
            binding_id="bob-binding",
            binding_digest="00" * 32,
            user_id=bob.id,
            security_epoch=bob.security_epoch,
            authenticated_at=now,
            last_seen_at=now,
            expires_at=now + timedelta(hours=1),
        )
        db_session.add(signed_in)
        await db_session.commit()
        initial_epoch = bob.security_epoch

        await users.set_password(bob, "correct horse battery staple")
        await db_session.commit()

        await db_session.refresh(signed_in)
        assert signed_in.revoked_at is not None
        assert bob.security_epoch == initial_epoch + 1
        assert bob.has_password
        assert (await _HASHER.verify(bob.hashed_password, "correct horse battery staple")).verified


async def test_user_service_normalizes_emails_it_stores_and_looks_up(tmp_path: Path) -> None:
    alchemy_config = await _init_db(tmp_path, "users_email.sqlite3")
    async with alchemy_config.get_session() as db_session:
        users = UserService(session=db_session)

        created = await users.create({"email": " Alice@Example.COM ", "password": "StrongPassword!123"})
        assert created.email == "alice@example.com"

        provisioned = await users.provision(email="Bob@Example.com", name="Bob", verified=True, now=datetime.now(UTC))
        assert provisioned.email == "bob@example.com"

        renamed = await users.update({"email": "Carol@Example.com"}, item_id=provisioned.id)
        assert renamed.email == "carol@example.com"

        assert await users.find_by_email("ALICE@example.com ") is created
        assert await users.get_by_email(" CAROL@example.com") is renamed
        assert await users.find_by_email("nobody@example.com") is None


def test_account_ids_map_to_user_ids_and_back() -> None:
    user_id = UUID("01890a5d-ac96-774b-bcce-b302099a8057")

    assert UserService.to_user_id(str(user_id)) == user_id
    assert UserService.to_user_id("not-a-uuid") is None
    assert UserService.to_user_id("") is None
    assert UserService.to_user_id(None) is None


async def test_role_service_generates_unique_slugs(tmp_path: Path) -> None:
    db_cfg = await _init_db(tmp_path, "roles_service.sqlite3")
    async with db_cfg.get_session() as session:
        roles = RoleService(session=session)
        r1 = await roles.create({"name": "Billing Admin"}, auto_commit=True)
        r2 = await roles.create({"name": "Billing Admin "}, auto_commit=True)
        assert r1.slug == "billing-admin"
        assert r2.slug.startswith("billing-admin")
        assert r2.slug != r1.slug


async def test_account_services_group_atomic_transaction_and_rollback(tmp_path: Path) -> None:
    db_cfg = await _init_db(tmp_path, "account_group.sqlite3")
    async with AccountServices.new(config=db_cfg) as accounts:
        user = await accounts.users.create({"email": "group@example.com", "password": "StrongPassword!123"})
        role = await accounts.roles.create({"name": "Operator"})
        await accounts.user_roles.create({"user_id": user.id, "role_id": role.id, "assigned_at": datetime.now(UTC)})
        await accounts.audit_logs.log_action(action="role.assigned", actor_id=user.id, target_id=str(role.id))
        await accounts.session.commit()

    async with AccountServices.new(config=db_cfg) as accounts:
        found_user = await accounts.users.get_one_or_none(email="group@example.com")
        assert found_user is not None
        logs, total = await accounts.audit_logs.get_many_and_count()
        assert total == 1
        assert logs[0].action == "role.assigned"

    async with AccountServices.new(config=db_cfg) as accounts:
        await accounts.users.create({"email": "rolledback@example.com", "password": "StrongPassword!123"})
        await accounts.session.rollback()

    async with AccountServices.new(config=db_cfg) as accounts:
        assert await accounts.users.get_one_or_none(email="rolledback@example.com") is None


async def test_users_service_eager_loads_mfa_factors_and_serializes_schema(tmp_path: Path) -> None:
    db_cfg = await _init_db(tmp_path, "users_eager.sqlite3")
    async with db_cfg.get_session() as session:
        service = UserService(session=session)
        user = await service.create(
            {"email": "mfa-user@example.com", "name": "MFA User", "password": "StrongPassword!123"},
            auto_commit=True,
        )
        session.add(
            m.UserMFAFactor(
                method_id="totp-1",
                user_id=user.id,
                kind="totp",
                secret_ciphertext=b"ciphertext",
                key_version="v1",
                is_confirmed=True,
            )
        )
        await session.commit()

    async with db_cfg.get_session() as session:
        service = UserService(session=session, load=USER_LOAD_OPTIONS, uniquify=True)
        loaded = await service.get(user.id)
        schema = service.to_schema(loaded, schema_type=User)
        assert schema.is_two_factor_enabled is True
        assert schema.has_password is True
        assert schema.email == "mfa-user@example.com"


def test_filter_sets_and_api_key_schemas_camel_case() -> None:
    user_filters = UserFilterSet(
        searchString="alice", page=2, pageSize=10, orderBy="email", sortOrder="asc"
    ).to_statement_filters()
    search_groups = [item for item in user_filters if isinstance(item, FilterGroup)]
    assert len(search_groups) == 1
    assert any(isinstance(sub, SearchFilter) for sub in search_groups[0].filters)
    assert any(isinstance(item, OrderByFilter) for item in user_filters)
    assert any(isinstance(item, LimitOffsetFilter) for item in user_filters)

    role_filters = RoleFilterSet(
        searchString="admin", page=1, pageSize=20, orderBy="name", sortOrder="asc"
    ).to_statement_filters()
    role_groups = [item for item in role_filters if isinstance(item, FilterGroup)]
    assert len(role_groups) == 1
    assert any(isinstance(sub, SearchFilter) for sub in role_groups[0].filters)

    now = datetime.now(UTC)
    create_json = msgspec.json.encode(APIKeyCreate(name="CI Token", scopes=["mcp"], expires_in_days=30)).decode()
    assert '"expiresInDays":30' in create_json

    issued_json = msgspec.json.encode(
        APIKeyIssued(id="k1", name="CI Token", prefix="lsk_ab12", secret="lsk_full", scopes=["mcp"], created_at=now)
    ).decode()
    assert '"createdAt":' in issued_json
    assert '"expiresAt":null' in issued_json

    item_json = msgspec.json.encode(
        APIKeyItem(id="k1", name="CI Token", prefix="lsk_ab12", scopes=["mcp"], created_at=now)
    ).decode()
    assert '"lastUsedAt":null' in item_json
    assert '"revokedAt":null' in item_json


@pytest.mark.parametrize(
    ("data", "expected"),
    [
        (_PNG, "image/png"),
        (_JPEG, "image/jpeg"),
        (_GIF, "image/gif"),
        (b"GIF87a\x01\x00", "image/gif"),
        (_WEBP, "image/webp"),
        (b'<svg xmlns="http://www.w3.org/2000/svg"/>', None),
        (b"RIFF\x1a\x00\x00\x00WAVEfmt ", None),
        (b"%PDF-1.7", None),
        (b"", None),
    ],
)
def test_avatar_images_are_identified_by_magic_bytes(data: bytes, expected: str | None) -> None:
    assert detect_image_type(data) == expected


def test_avatar_validation_rejects_oversize_and_non_image_uploads() -> None:
    assert validate_avatar(_PNG + b"\x00" * (AVATAR_MAX_BYTES - len(_PNG))) == "image/png"

    with pytest.raises(ClientException) as too_large:
        validate_avatar(_PNG + b"\x00" * (AVATAR_MAX_BYTES + 1 - len(_PNG)))
    assert too_large.value.status_code == 413

    with pytest.raises(ClientException) as not_an_image:
        validate_avatar(b"not an image")
    assert not_an_image.value.status_code == 400


def _stored_keys(store: MemoryStore) -> set[str]:
    return {meta["path"] for meta in store.list().collect()}


async def test_avatar_upload_replace_and_removal_keep_exactly_the_current_image(
    tmp_path: Path, memory_upload_storage: MemoryStore
) -> None:
    alchemy_config = await _init_db(tmp_path, "users_avatar.sqlite3")
    async with alchemy_config.get_session() as db_session:
        users = UserService(session=db_session)
        user = await users.create({"email": "ada@example.com", "name": "Ada"}, auto_commit=True)
        assert user.avatar_url is None

        user = await users.upload_avatar(user, _PNG)
        assert user.avatar is not None
        first_key = user.avatar.path
        assert first_key.startswith(f"avatars/{user.id}/")
        assert first_key.endswith(".png")
        assert user.avatar.content_type == "image/png"
        assert user.avatar_url == f"/api/me/avatar?v={PurePosixPath(first_key).stem}"
        assert _stored_keys(memory_upload_storage) == {first_key}
        assert bytes(memory_upload_storage.get(first_key).bytes()) == _PNG

        user = await users.upload_avatar(user, _GIF)
        assert user.avatar is not None
        second_key = user.avatar.path
        assert second_key != first_key
        assert second_key.endswith(".gif")
        assert _stored_keys(memory_upload_storage) == {second_key}

        user = await users.remove_avatar(user)
        assert user.avatar is None
        assert user.avatar_url is None
        assert _stored_keys(memory_upload_storage) == set()


async def test_deleting_a_user_deletes_their_stored_avatar(tmp_path: Path, memory_upload_storage: MemoryStore) -> None:
    alchemy_config = await _init_db(tmp_path, "users_avatar_delete.sqlite3")
    async with alchemy_config.get_session() as db_session:
        users = UserService(session=db_session)
        user = await users.create({"email": "grace@example.com", "name": "Grace"}, auto_commit=True)
        user = await users.upload_avatar(user, _JPEG)
        assert len(_stored_keys(memory_upload_storage)) == 1

        await users.delete(user.id, auto_commit=True)

        assert _stored_keys(memory_upload_storage) == set()


@pytest.mark.usefixtures("no_upload_storage")
async def test_avatar_upload_without_storage_is_unavailable_after_validation(tmp_path: Path) -> None:
    alchemy_config = await _init_db(tmp_path, "users_avatar_unconfigured.sqlite3")
    async with alchemy_config.get_session() as db_session:
        users = UserService(session=db_session)
        user = await users.create({"email": "linus@example.com", "name": "Linus"}, auto_commit=True)

        with pytest.raises(ClientException) as invalid:
            await users.upload_avatar(user, b"<svg/>")
        assert invalid.value.status_code == 400

        with pytest.raises(ServiceUnavailableException):
            await users.upload_avatar(user, _PNG)
        assert user.avatar is None
