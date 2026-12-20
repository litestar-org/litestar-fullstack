"""Admin Users SecureController."""

from typing import Any, ClassVar
from uuid import UUID

from advanced_alchemy.filters import FilterTypes
from advanced_alchemy.service.pagination import OffsetPagination
from litestar import Request, delete, get, patch
from litestar.di import NamedDependency, Provide
from litestar.exceptions import PermissionDeniedException
from litestar.params import SkipValidation
from litestar_security import AuthenticationPolicy, CurrentUser, SecureController, required, requires_role
from sqlalchemy.orm import selectinload, undefer_group

from app.db import models as m
from app.domain.accounts.deps import UserFilterSet, create_filter_dependencies, provide_users_service
from app.domain.accounts.services import UserService
from app.domain.admin.deps import provide_audit_log_service
from app.domain.admin.schemas import AdminUserDetail, AdminUserSummary, AdminUserUpdate
from app.domain.admin.services import AuditLogService
from app.lib.schema import Message


class AdminUsersController(SecureController):
    """Superuser user account administration endpoints."""

    path = "/api/admin/users"
    tags = ["Admin"]
    auth: ClassVar[AuthenticationPolicy] = required("session")
    guards = [requires_role("superuser")]
    dependencies = {
        "users_service": Provide(provide_users_service),
        "audit_service": Provide(provide_audit_log_service),
    } | create_filter_dependencies(UserFilterSet)

    @get(operation_id="AdminListUsers", name="admin:users:list", path="/")
    async def list_users(
        self,
        users_service: UserService,
        filters: NamedDependency[SkipValidation[list[FilterTypes]]],
    ) -> OffsetPagination[AdminUserSummary]:
        """List all users with filtering and pagination.

        Returns:
            Paginated user summaries.
        """
        users, total = await users_service.get_many_and_count(*filters)
        return users_service.to_schema(users, total, filters, schema_type=AdminUserSummary)

    @get(operation_id="AdminGetUser", name="admin:users:get", path="/{user_id:uuid}")
    async def get_user(
        self,
        users_service: UserService,
        user_id: UUID,
    ) -> AdminUserDetail:
        """Get detailed user information including password and MFA status.

        Returns:
            Detailed user account record.
        """
        user = await users_service.get(
            user_id,
            load=[undefer_group("security_sensitive"), selectinload(m.User.mfa_factors)],
        )
        return users_service.to_schema(user, schema_type=AdminUserDetail)

    @patch(operation_id="AdminUpdateUser", name="admin:users:update", path="/{user_id:uuid}")
    async def update_user(
        self,
        request: Request[Any, Any, Any],
        current_user: CurrentUser[m.User],
        users_service: UserService,
        audit_service: AuditLogService,
        user_id: UUID,
        data: AdminUserUpdate,
    ) -> AdminUserDetail:
        """Update user flags or profile fields as an administrator.

        Returns:
            Updated user account details.
        """
        changes = data.to_dict()
        changed_fields = list(changes)
        user = await users_service.update(item_id=user_id, data=changes, auto_commit=True)
        await audit_service.log_action(
            action="admin.user.update",
            actor_id=current_user.id,
            actor_email=current_user.email,
            target_type="user",
            target_id=str(user_id),
            target_label=user.email,
            details={"changes": changed_fields},
            request=request,
        )
        detailed_user = await users_service.get(
            user_id,
            load=[undefer_group("security_sensitive"), selectinload(m.User.mfa_factors)],
        )
        return users_service.to_schema(detailed_user, schema_type=AdminUserDetail)

    @delete(operation_id="AdminDeleteUser", name="admin:users:delete", path="/{user_id:uuid}", status_code=200)
    async def delete_user(
        self,
        request: Request[Any, Any, Any],
        current_user: CurrentUser[m.User],
        users_service: UserService,
        audit_service: AuditLogService,
        user_id: UUID,
    ) -> Message:
        """Delete a user account while preventing administrator self-deletion.

        Returns:
            Confirmation message for the deleted user.

        Raises:
            PermissionDeniedException: If the target user is the current administrator.
        """
        user = await users_service.get(user_id)
        if user.id == current_user.id:
            raise PermissionDeniedException(detail="Cannot delete your own account")
        user_email = user.email
        await users_service.delete(user_id, auto_commit=True)
        await audit_service.log_action(
            action="admin.user.delete",
            actor_id=current_user.id,
            actor_email=current_user.email,
            target_type="user",
            target_id=str(user_id),
            target_label=user_email,
            request=request,
        )
        return Message(message=f"User {user_email} deleted successfully")
