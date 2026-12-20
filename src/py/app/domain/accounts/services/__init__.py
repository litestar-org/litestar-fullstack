"""Accounts domain services."""

from __future__ import annotations

from app.domain.accounts.services._group import AccountServices
from app.domain.accounts.services._role import RoleService
from app.domain.accounts.services._user import (
    AVATAR_MAX_BYTES,
    AVATAR_UNAVAILABLE_DETAIL,
    PASSWORD_POLICY,
    UserService,
    detect_image_type,
    validate_avatar,
)

__all__ = (
    "AVATAR_MAX_BYTES",
    "AVATAR_UNAVAILABLE_DETAIL",
    "PASSWORD_POLICY",
    "AccountServices",
    "RoleService",
    "UserService",
    "detect_image_type",
    "validate_avatar",
)
