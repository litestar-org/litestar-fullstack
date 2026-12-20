"""Tag database service with unique slug generation."""

from __future__ import annotations

from advanced_alchemy.extensions.litestar import repository

from app.db import models as m
from app.lib.service import SluggedNameServiceMixin


class TagService(SluggedNameServiceMixin[m.Tag]):
    """Handles CRUD and unique slug generation for workspace tags."""

    class Repo(repository.SQLAlchemyAsyncSlugRepository[m.Tag]):
        """Tag SQLAlchemy slug repository."""

        model_type = m.Tag

    repository_type = Repo
    match_fields = ["name"]
