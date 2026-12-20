"""Team domain integration test fixtures."""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest

from app.db import models as m
from app.domain.teams.services import TeamService

if TYPE_CHECKING:
    from collections.abc import AsyncGenerator

    from sqlalchemy.ext.asyncio import AsyncSession

pytestmark = pytest.mark.anyio


@pytest.fixture
async def team_service(session: AsyncSession) -> AsyncGenerator[TeamService, None]:
    """Create TeamService instance with test session."""
    async with TeamService.new(session, load=[m.Team.tags, m.Team.members]) as service:
        yield service
