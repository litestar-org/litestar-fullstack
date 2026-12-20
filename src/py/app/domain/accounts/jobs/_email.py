"""Transactional email dispatch task backed by ``litestar-email`` and ``litestar-queues``."""

from __future__ import annotations

from litestar_email.extensions.queues import create_send_email_task

from app import config

__all__ = ("send_email_task",)

send_email_task = create_send_email_task(
    config.email,
    name="email.send",
    queue="emails",
    unique_by="arguments",
)
