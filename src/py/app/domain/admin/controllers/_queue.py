"""Admin Queue inspection and cancellation SecureController."""

from typing import ClassVar
from uuid import UUID

from litestar import get, post
from litestar.di import NamedDependency
from litestar.exceptions import NotFoundException
from litestar_queues import QueueService, TaskStatus
from litestar_security import AuthenticationPolicy, SecureController, required, requires_role

from app.domain.admin.schemas import (
    QueueTaskCancelResponse,
    QueueTaskListResponse,
    QueueTaskSummary,
)


class AdminQueueController(SecureController):
    """Superuser queue monitoring and task cancellation endpoints."""

    path = "/api/admin/queues"
    tags = ["Admin"]
    auth: ClassVar[AuthenticationPolicy] = required("session")
    guards = [requires_role("superuser")]

    @get(operation_id="AdminListQueueTasks", path="/tasks")
    async def list_tasks(
        self,
        queue_service: NamedDependency[QueueService],
        status: TaskStatus | None = None,
        queue: str | None = None,
        task_name: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> QueueTaskListResponse:
        """List queued, running, and completed background tasks.

        Returns:
            Paginated list of queue task summaries.
        """
        page = await queue_service.list_tasks(
            status=status,
            queue=queue,
            task_name=task_name,
            limit=limit,
            offset=offset,
        )
        return QueueTaskListResponse(
            items=[QueueTaskSummary.from_record(task) for task in page.items],
            total=page.total,
            limit=page.limit,
            offset=page.offset,
        )

    @post(operation_id="AdminCancelQueueTask", path="/tasks/{task_id:str}/cancel")
    async def cancel_task(
        self,
        queue_service: NamedDependency[QueueService],
        task_id: str,
        include_running: bool = True,
    ) -> QueueTaskCancelResponse:
        """Cancel a queued or running background task by ID.

        Returns:
            Cancellation outcome for the requested task.

        Raises:
            NotFoundException: If ``task_id`` is invalid or the task does not exist.
        """
        try:
            requested_task_id = UUID(task_id)
        except ValueError as exc:
            raise NotFoundException(detail="Queue task not found") from exc
        if await queue_service.get_task(requested_task_id) is None:
            raise NotFoundException(detail="Queue task not found")
        cancelled = await queue_service.cancel_task(requested_task_id, include_running=include_running)
        return QueueTaskCancelResponse(task_id=str(requested_task_id), cancelled=cancelled)
