"""Application-specific email service with ``litestar-email`` 0.5.1 ``TemplateRenderer``."""

from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING, Protocol

import structlog
from litestar.di import NamedDependency  # noqa: TC002
from litestar_email import EmailMultiAlternatives, EmailService, TemplateRenderer, html_to_text
from litestar_email.exceptions import (
    EmailAuthenticationError,
    EmailConnectionError,
    EmailDeliveryError,
    EmailRateLimitError,
)

from app.lib.settings import BASE_DIR, get_settings

if TYPE_CHECKING:
    from app.lib.settings import Settings

logger = structlog.get_logger(__name__)

_TEMPLATE_ALIASES: dict[str, str] = {
    "local.verify": "email-verification.html",
    "verification": "email-verification.html",
    "email_verification": "email-verification.html",
    "local.recovery": "password-reset.html",
    "recovery": "password-reset.html",
    "password_reset": "password-reset.html",
    "password_reset_confirmation": "password-reset-confirmation.html",
    "welcome": "welcome.html",
    "team_invitation": "team-invitation.html",
}
_URL_KEYS = frozenset({"VERIFICATION_URL", "RESET_URL", "LOGIN_URL", "INVITATION_URL", "ACTION_URL"})


def build_template_renderer(settings: Settings | None = None) -> TemplateRenderer:
    """Build a strict ``TemplateRenderer`` for compiled React Email templates.

    Returns:
        Configured ``TemplateRenderer`` with security notification aliases and URL validation.
    """
    resolved = settings or get_settings()
    base_url = resolved.app.URL.rstrip("/")
    return TemplateRenderer(
        template_dir=Path(BASE_DIR / "server" / "static" / "email"),
        aliases=_TEMPLATE_ALIASES,
        url_keys=_URL_KEYS,
        defaults={
            "APP_NAME": resolved.app.NAME,
            "USER_NAME": "there",
            "LOGIN_URL": f"{base_url}/login",
        },
        strict=True,
    )


class UserProtocol(Protocol):
    """Protocol for User objects used in email methods."""

    @property
    def email(self) -> str:
        """User email address."""
        ...

    @property
    def name(self) -> str | None:
        """Optional display name."""
        ...


class AppEmailService:
    """Template-rendering transactional email adapter over ``litestar-email`` ``EmailService``."""

    __slots__ = ("_mailer", "_renderer", "_settings")

    def __init__(self, mailer: NamedDependency[EmailService]) -> None:
        """Initialize the email service with a request- or task-scoped ``EmailService``."""
        self._mailer = mailer
        self._settings = get_settings()
        self._renderer = build_template_renderer(self._settings)

    @property
    def app_name(self) -> str:
        """Configured application display name."""
        return self._settings.app.NAME

    @property
    def base_url(self) -> str:
        """Configured application base URL."""
        return self._settings.app.URL

    async def send_email(
        self,
        to_email: str | list[str],
        subject: str,
        html_content: str,
        text_content: str | None = None,
        from_email: str | None = None,
        reply_to: str | None = None,
        *,
        template_name: str | None = None,
    ) -> bool:
        """Send an HTML + plain-text multipart email and log structured delivery failures.

        Returns:
            ``True`` if at least one message was accepted by the email backend.
        """
        recipients = [to_email] if isinstance(to_email, str) else list(to_email)
        message = EmailMultiAlternatives(
            subject=subject,
            body=text_content or html_to_text(html_content),
            html_body=html_content,
            from_email=from_email,
            to=recipients,
            reply_to=[reply_to] if reply_to else [],
        )
        return await self._deliver(message, template_name=template_name)

    async def send_verification_email(self, user: UserProtocol, verification_token: str) -> bool:
        """Send an account email verification message.

        Returns:
            ``True`` if the message was sent.
        """
        verification_url = f"{self.base_url.rstrip('/')}/verify-email?token={verification_token}"
        user_email, user_name = self._resolve_user_details(user)
        message = self._renderer.render_message(
            "email-verification.html",
            to=user_email,
            subject=f"Verify your email address for {self.app_name}",
            context={"USER_NAME": user_name, "VERIFICATION_URL": verification_url, "EXPIRES_HOURS": 24},
        )
        return await self._deliver(message, template_name="email-verification.html")

    async def send_welcome_email(self, user: UserProtocol) -> bool:
        """Send a welcome message to a newly verified user.

        Returns:
            ``True`` if the message was sent.
        """
        user_email, user_name = self._resolve_user_details(user)
        message = self.build_welcome_message(email=user_email, user_name=user_name, settings=self._settings)
        return await self._deliver(message, template_name="welcome.html")

    async def send_password_reset_email(
        self,
        user: UserProtocol,
        reset_token: str,
        expires_in_minutes: int = 60,
    ) -> bool:
        """Send a password reset message.

        Returns:
            ``True`` if the message was sent.
        """
        reset_url = f"{self.base_url.rstrip('/')}/reset-password?token={reset_token}"
        user_email, user_name = self._resolve_user_details(user)
        expires_hours = max(1, (expires_in_minutes + 59) // 60)
        message = self._renderer.render_message(
            "password-reset.html",
            to=user_email,
            subject=f"Reset your password for {self.app_name}",
            context={"USER_NAME": user_name, "RESET_URL": reset_url, "EXPIRES_HOURS": expires_hours},
        )
        return await self._deliver(message, template_name="password-reset.html")

    async def send_password_reset_confirmation_email(self, user: UserProtocol) -> bool:
        """Send a password reset confirmation message.

        Returns:
            ``True`` if the message was sent.
        """
        user_email, user_name = self._resolve_user_details(user)
        message = self._renderer.render_message(
            "password-reset-confirmation.html",
            to=user_email,
            subject=f"Your password has been reset for {self.app_name}",
            context={"USER_NAME": user_name},
        )
        return await self._deliver(message, template_name="password-reset-confirmation.html")

    async def send_team_invitation_email(
        self,
        invitee_email: str,
        inviter_name: str,
        team_name: str,
        invitation_url: str,
    ) -> bool:
        """Send a team invitation message.

        Returns:
            ``True`` if the message was sent.
        """
        message = self.build_team_invitation_message(
            invitee_email=invitee_email,
            inviter_name=inviter_name,
            team_name=team_name,
            invitation_url=invitation_url,
            settings=self._settings,
        )
        return await self._deliver(message, template_name="team-invitation.html")

    @staticmethod
    def build_welcome_message(
        *,
        email: str,
        user_name: str | None = None,
        settings: Settings | None = None,
    ) -> EmailMultiAlternatives:
        """Render a serialized welcome ``EmailMultiAlternatives`` ready for queue delivery.

        Returns:
            Rendered multipart welcome email message.
        """
        resolved = settings or get_settings()
        return build_template_renderer(resolved).render_message(
            "welcome.html",
            to=email,
            subject=f"Welcome to {resolved.app.NAME}!",
            context={"USER_NAME": user_name or "there"},
        )

    @staticmethod
    def build_team_invitation_message(
        *,
        invitee_email: str,
        inviter_name: str,
        team_name: str,
        invitation_url: str,
        settings: Settings | None = None,
    ) -> EmailMultiAlternatives:
        """Render a serialized team invitation ``EmailMultiAlternatives`` ready for queue delivery.

        Returns:
            Rendered multipart team invitation email message.
        """
        resolved = settings or get_settings()
        return build_template_renderer(resolved).render_message(
            "team-invitation.html",
            to=invitee_email,
            subject=f"{inviter_name} invited you to join {team_name} on {resolved.app.NAME}",
            context={
                "INVITER_NAME": inviter_name,
                "TEAM_NAME": team_name,
                "INVITATION_URL": invitation_url,
            },
        )

    async def _deliver(self, message: EmailMultiAlternatives, *, template_name: str | None) -> bool:
        delivery = {"recipient_count": len(message.to), "template": template_name}
        try:
            sent_count = await self._mailer.send_message(message)
        except EmailRateLimitError as exc:
            await logger.awarning("Email delivery rate limited", **delivery, error_type=type(exc).__name__)
            raise
        except EmailAuthenticationError as exc:
            await logger.aerror("Email backend authentication failed", **delivery, error_type=type(exc).__name__)
            raise
        except EmailConnectionError as exc:
            await logger.awarning("Email backend connection failed", **delivery, error_type=type(exc).__name__)
            raise
        except EmailDeliveryError as exc:
            await logger.aerror("Email delivery failed", **delivery, error_type=type(exc).__name__)
            raise
        return sent_count > 0

    @staticmethod
    def _resolve_user_details(user: UserProtocol) -> tuple[str, str]:
        return user.email, user.name or "there"
