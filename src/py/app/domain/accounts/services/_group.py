"""Coordinated account and audit service group sharing one SQLAlchemy AsyncSession."""

from __future__ import annotations

from datetime import UTC, datetime

from advanced_alchemy.service import ServiceGroup
from litestar.exceptions import HTTPException
from sqlalchemy import select

from app.db import models as m
from app.domain.accounts.services._role import RoleService  # noqa: TC001
from app.domain.accounts.services._user import UserService  # noqa: TC001
from app.domain.admin.services import AuditLogService  # noqa: TC001

__all__ = ("AccountServices",)


class AccountServices(ServiceGroup):
    """Coordinated accounts and audit services sharing one ``AsyncSession``."""

    users: UserService
    roles: RoleService
    audit_logs: AuditLogService

    async def assign_role(self, role_slug: str, *, email: str, actor: m.User) -> None:
        """Give a user a role and record who assigned it, in one transaction.

        Raises:
            HTTPException: If the role or user does not exist, or the user already holds the role.
        """
        role, user = await self._find_role_and_user(role_slug, email)
        existing = await self.session.scalar(
            select(m.UserRole.id).where(m.UserRole.user_id == user.id, m.UserRole.role_id == role.id)
        )
        if existing is not None:
            raise HTTPException(status_code=409, detail=f"User '{email}' already has role '{role_slug}'")
        self.session.add(m.UserRole(user_id=user.id, role_id=role.id, assigned_at=datetime.now(UTC)))
        await self.session.flush()
        await self._record_role_change("role.assigned", role_slug, user=user, actor=actor)

    async def revoke_role(self, role_slug: str, *, email: str, actor: m.User) -> None:
        """Take a role away from a user and record who revoked it, in one transaction.

        Raises:
            HTTPException: If the role or user does not exist, or the user does not hold the role.
        """
        role, user = await self._find_role_and_user(role_slug, email)
        user_role = await self.session.scalar(
            select(m.UserRole).where(m.UserRole.user_id == user.id, m.UserRole.role_id == role.id)
        )
        if user_role is None:
            raise HTTPException(status_code=404, detail=f"User '{email}' does not have role '{role_slug}'")
        await self.session.delete(user_role)
        await self.session.flush()
        await self._record_role_change("role.revoked", role_slug, user=user, actor=actor)

    async def _find_role_and_user(self, role_slug: str, email: str) -> tuple[m.Role, m.User]:
        role = await self.roles.get_one_or_none(slug=role_slug)
        if role is None:
            raise HTTPException(status_code=404, detail=f"Role '{role_slug}' not found")
        user = await self.users.find_by_email(email)
        if user is None:
            raise HTTPException(status_code=404, detail=f"User '{email}' not found")
        return role, user

    async def _record_role_change(self, action: str, role_slug: str, *, user: m.User, actor: m.User) -> None:
        await self.audit_logs.log_action(
            action=action,
            actor_id=actor.id,
            actor_email=actor.email,
            target_type="user",
            target_id=str(user.id),
            target_label=user.email,
            details={"role_slug": role_slug},
        )
        await self.session.commit()
