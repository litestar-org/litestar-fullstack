"""Test data factories using Polyfactory aligned with UUIDv7AuditBase models."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import TYPE_CHECKING
from uuid import UUID, uuid4

from advanced_alchemy.utils.text import slugify
from polyfactory import Ignore, Use
from polyfactory.factories.sqlalchemy_factory import SQLAlchemyFactory
from sqlalchemy import select

from app.db import models as m
from app.lib.constants import DEFAULT_ACCESS_ROLE

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession


class UserFactory(SQLAlchemyFactory[m.User]):
    """Factory for User model."""

    __model__ = m.User
    __set_relationships__ = True

    id = Use(uuid4)
    email = Use(lambda: f"user{uuid4().hex[:8]}@example.com")
    name = Use(lambda: f"Test User {uuid4().hex[:8]}")
    username = Use(lambda: f"user{uuid4().hex[:8]}")
    hashed_password = "hashed_test_password_123"
    is_active = True
    is_verified = True
    is_superuser = False
    security_epoch = 1
    verified_at = Use(date.today)
    joined_at = Use(date.today)
    login_count = 0
    password_reset_at: datetime | None = None
    failed_reset_attempts = 0
    reset_locked_until: datetime | None = None
    avatar = None

    roles = Ignore()
    teams = Ignore()
    oauth_accounts = Ignore()
    sessions = Ignore()
    mfa_factors = Ignore()
    passkeys = Ignore()
    api_keys = Ignore()


class TeamFactory(SQLAlchemyFactory[m.Team]):
    """Factory for Team model."""

    __model__ = m.Team
    __set_relationships__ = True

    id = Use(uuid4)
    name = Use(lambda: f"Test Team {uuid4().hex[:8]}")
    slug = Use(lambda: f"test-team-{uuid4().hex[:8]}")
    description = Use(lambda: f"Test team description {uuid4().hex[:8]}")
    is_active = True

    members = Ignore()
    invitations = Ignore()
    pending_invitations = Ignore()
    tags = Ignore()


class TeamMemberFactory(SQLAlchemyFactory[m.TeamMember]):
    """Factory for TeamMember model."""

    __model__ = m.TeamMember
    __set_relationships__ = True
    __check_model__ = False

    id = Use(uuid4)
    role = m.TeamRoles.MEMBER
    is_owner = False
    team_id: UUID | None = None
    user_id: UUID | None = None

    team = Ignore()
    user = Ignore()
    name = Ignore()
    email = Ignore()
    team_name = Ignore()


class RoleFactory(SQLAlchemyFactory[m.Role]):
    """Factory for Role model."""

    __model__ = m.Role
    __set_relationships__ = True

    id = Use(uuid4)
    name = Use(lambda: f"test_role_{uuid4().hex[:8]}")
    slug = Use(lambda: f"test-role-{uuid4().hex[:8]}")
    description = Use(lambda: f"Test role description {uuid4().hex[:8]}")

    users = Ignore()


class UserRoleFactory(SQLAlchemyFactory[m.UserRole]):
    """Factory for UserRole model."""

    __model__ = m.UserRole
    __set_relationships__ = True
    __check_model__ = False

    id = Use(uuid4)
    assigned_at = Use(lambda: datetime.now(UTC))
    user_id: UUID | None = None
    role_id: UUID | None = None

    user = Ignore()
    role = Ignore()
    user_name = Ignore()
    user_email = Ignore()
    role_name = Ignore()
    role_slug = Ignore()


class TagFactory(SQLAlchemyFactory[m.Tag]):
    """Factory for Tag model."""

    __model__ = m.Tag
    __set_relationships__ = True

    id = Use(uuid4)
    name = Use(lambda: f"test_tag_{uuid4().hex[:8]}")
    slug = Use(lambda: f"test-tag-{uuid4().hex[:8]}")
    description = Use(lambda: f"Test tag description {uuid4().hex[:8]}")

    teams = Ignore()


async def grant_application_access(db_session: AsyncSession, *users: m.User) -> None:
    """Give persisted users the default access role every account needs, creating the role on first use."""
    access_role = await db_session.scalar(select(m.Role).where(m.Role.name == DEFAULT_ACCESS_ROLE))
    if access_role is None:
        access_role = m.Role(name=DEFAULT_ACCESS_ROLE, slug=slugify(DEFAULT_ACCESS_ROLE))
        db_session.add(access_role)
        await db_session.flush()
    db_session.add_all(
        m.UserRole(user_id=user.id, role_id=access_role.id, assigned_at=datetime.now(UTC)) for user in users
    )
    await db_session.commit()
