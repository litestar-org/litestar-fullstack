"""Email module wrapping ``litestar-email`` with template-backed ``AppEmailService``."""

from __future__ import annotations

from app.lib.email.service import AppEmailService, UserProtocol, build_template_renderer

__all__ = (
    "AppEmailService",
    "UserProtocol",
    "build_template_renderer",
)
