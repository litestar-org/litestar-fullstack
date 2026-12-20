"""Shared service mixins for Advanced Alchemy domain services."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, Generic, cast

from advanced_alchemy.extensions.litestar import repository, service
from advanced_alchemy.repository.typing import ModelT

if TYPE_CHECKING:
    from advanced_alchemy.service import ModelDictT

__all__ = ("SluggedNameServiceMixin",)


class SluggedNameServiceMixin(service.SQLAlchemyAsyncRepositoryService[ModelT], Generic[ModelT]):
    """Shared unique slug generation and unchanged-name slug preservation for named models."""

    async def _keep_slug_when_name_unchanged(self, data: ModelDictT[ModelT], item_id: Any) -> None:
        if service.is_dict_with_field(data, "name") and service.is_dict_without_field(data, "slug"):
            existing: Any = await self.get(item_id)
            if existing.name == data["name"]:
                data["slug"] = existing.slug

    async def _populate_slug(self, data: ModelDictT[ModelT]) -> ModelDictT[ModelT]:
        if service.is_dict_without_field(data, "slug") and service.is_dict_with_field(data, "name"):
            slug_repo = cast("repository.SQLAlchemyAsyncSlugRepository[ModelT]", self.repository)
            data["slug"] = await slug_repo.get_available_slug(str(data["name"]))
        return data

    async def update(self, data: ModelDictT[ModelT], item_id: Any | None = None, **kwargs: Any) -> ModelT:
        """Preserve the existing slug when updating without changing ``name``.

        Returns:
            The updated model instance.
        """
        if item_id is not None:
            await self._keep_slug_when_name_unchanged(data, item_id)
        return await super().update(data, item_id=item_id, **kwargs)

    async def to_model_on_create(self, data: ModelDictT[ModelT]) -> ModelDictT[ModelT]:
        """Populate a unique slug from ``name`` on create.

        Returns:
            Normalized payload with a unique slug.
        """
        return await self._populate_slug(service.schema_dump(data))

    async def to_model_on_update(self, data: ModelDictT[ModelT]) -> ModelDictT[ModelT]:
        """Populate a unique slug when updating ``name`` without an explicit slug.

        Returns:
            Normalized payload with a unique slug if applicable.
        """
        return await self._populate_slug(service.schema_dump(data))

    async def to_model_on_upsert(self, data: ModelDictT[ModelT]) -> ModelDictT[ModelT]:
        """Populate a unique slug when upserting.

        Returns:
            Normalized payload with a unique slug if applicable.
        """
        return await self._populate_slug(service.schema_dump(data))
