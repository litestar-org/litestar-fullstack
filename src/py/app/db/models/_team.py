from __future__ import annotations

from typing import TYPE_CHECKING

from advanced_alchemy.base import UUIDv7AuditBase
from advanced_alchemy.mixins import SlugKey
from advanced_alchemy.types import Bool
from sqlalchemy import String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.models._team_tag import team_tag

if TYPE_CHECKING:
    from app.db.models._tag import Tag
    from app.db.models._team_invitation import TeamInvitation
    from app.db.models._team_member import TeamMember


class Team(UUIDv7AuditBase, SlugKey):
    """A collaborative team with scoped member roles and invitations."""

    __tablename__ = "team"
    __pii_columns__ = {"name", "description"}

    name: Mapped[str] = mapped_column(nullable=False, index=True)
    description: Mapped[str | None] = mapped_column(String(length=500), nullable=True, default=None)
    is_active: Mapped[bool] = mapped_column(Bool, default=True, nullable=False)
    members: Mapped[list[TeamMember]] = relationship(
        back_populates="team",
        cascade="all, delete",
        passive_deletes=True,
        lazy="selectin",
    )
    invitations: Mapped[list[TeamInvitation]] = relationship(
        back_populates="team",
        cascade="all, delete",
    )
    pending_invitations: Mapped[list[TeamInvitation]] = relationship(
        primaryjoin="and_(TeamInvitation.team_id == Team.id, TeamInvitation.is_accepted.is_(false()))",
        viewonly=True,
    )
    tags: Mapped[list[Tag]] = relationship(
        secondary=lambda: team_tag,
        back_populates="teams",
        cascade="all, delete",
        passive_deletes=True,
        lazy="selectin",
    )
