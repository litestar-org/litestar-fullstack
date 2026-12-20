"""Statement building blocks and transaction helpers shared across accounts services and security stores."""

from __future__ import annotations

from contextlib import contextmanager
from typing import TYPE_CHECKING, Any, cast

from advanced_alchemy.exceptions import wrap_sqlalchemy_exception
from sqlalchemy import update
from sqlalchemy.orm import joinedload, selectinload

from app.db import models as m

if TYPE_CHECKING:
    from collections.abc import Generator
    from datetime import datetime
    from uuid import UUID

    from sqlalchemy import CursorResult, Delete, Update
    from sqlalchemy.ext.asyncio import AsyncSession
    from sqlalchemy.ext.asyncio.scoping import async_scoped_session
    from sqlalchemy.orm import InstrumentedAttribute

__all__ = (
    "ACCOUNT_STATE_LOAD",
    "affected_rows",
    "burn_once",
    "revoke_all_user_sessions",
    "sqlalchemy_error_boundary",
)

ACCOUNT_STATE_LOAD = (
    selectinload(m.User.roles).options(joinedload(m.UserRole.role, innerjoin=True)),
    selectinload(m.User.teams).options(joinedload(m.TeamMember.team, innerjoin=True)),
    selectinload(m.User.mfa_factors),
)
"""Relationships a user needs loaded before authorization or ``UserService.to_account_state`` reads it."""


@contextmanager
def sqlalchemy_error_boundary(db_session: AsyncSession | async_scoped_session[AsyncSession]) -> Generator[None]:
    """Translate raw SQLAlchemy errors into dialect-aware Advanced Alchemy repository exceptions."""
    bind = db_session.bind
    dialect_name = bind.dialect.name if bind is not None else None
    with wrap_sqlalchemy_exception(dialect_name=dialect_name):
        yield


async def affected_rows(
    db_session: AsyncSession | async_scoped_session[AsyncSession],
    statement: Update | Delete,
) -> int:
    """Execute a conditional ``UPDATE`` or ``DELETE`` inside the caller's transaction.

    Returns:
        Number of rows the statement changed.
    """
    cursor_result = cast("CursorResult[Any]", await db_session.execute(statement))
    return cursor_result.rowcount


async def burn_once(
    db_session: AsyncSession | async_scoped_session[AsyncSession],
    model: type[Any],
    row_id: UUID,
    ts_col: InstrumentedAttribute[datetime | None],
    now: datetime,
) -> bool:
    """Atomically set a single-use timestamp column from ``NULL`` to ``now``.

    Returns:
        ``True`` when this call transitioned the row, ``False`` when already consumed.
    """
    statement = update(model).where(model.id == row_id, ts_col.is_(None)).values({ts_col.key: now})
    return await affected_rows(db_session, statement) == 1


async def revoke_all_user_sessions(
    db_session: AsyncSession | async_scoped_session[AsyncSession],
    user_id: UUID,
    *,
    now: datetime,
    keep_session_id: str | None = None,
) -> int:
    """Revoke every active browser session owned by ``user_id``, optionally preserving one session.

    Returns:
        Number of browser sessions revoked.
    """
    criteria = [m.UserSession.user_id == user_id, m.UserSession.revoked_at.is_(None)]
    if keep_session_id is not None:
        criteria.append(m.UserSession.session_id != keep_session_id)
    statement = update(m.UserSession).where(*criteria).values(revoked_at=now)
    return await affected_rows(db_session, statement)
