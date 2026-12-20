=========
Changelog
=========

Notable changes to the Litestar Fullstack reference application.

Unreleased
----------

Upgrades & Platform Modernization
^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^

- Upgraded the full Litestar first-party stack: ``advanced-alchemy``, ``litestar-security``,
  ``litestar-queues``, ``litestar-mcp[queues]``, ``litestar-vite`` / ``litestar-vite-plugin``,
  ``litestar-email``, ``litestar-autowire``, ``litestar-asyncapi``, ``litestar-granian``, and
  ``pytest-databases``, along with Vite 8 (Rolldown), Biome 2.6, and Framer Motion 15.
- Adopted ``SecurityConfig(wire_rename="camel", csrf_exempt_header_credentials=True)``,
  ``PasskeyConfig(discoverable_authentication=True)``, ``public(issue_csrf_cookie=True)``, and
  ``OAuthAccountService.refresh()`` over ``httpx2``.
- Adopted ``litestar-email`` ``TemplateRenderer``, ``html_to_text``, native ``mailer`` DI,
  ``SecurityEmailDispatcher``, and ``create_send_email_task``.
- Registered ``ChannelsPlugin`` before ``QueuePlugin`` with ``AsyncAPI 3.1.0`` Scalar docs,
  ``cancel_on_claim_loss=True``, ``resident_only=True``, and ``createQueueEventStream`` in the SPA.
- Adopted ``MCPSettings.ALLOWED_HOSTS`` and strict MCP tool annotations (``app mcp validate --require-annotations``).
- Consolidated security stores, shared database error boundaries, settings, and test harnesses while
  removing unused frontend modules, static assets, and ``@tanstack/react-table``.

Frontend Developer Stack & Accessibility
^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^

- Overhauled design tokens for WCAG dark-mode contrast, ``color-scheme`` / ``system`` theme mode,
  ``MotionConfig reducedMotion="user"``, unique SVG IDs, single ``<main>`` landmarks, skip links,
  route-aware breadcrumbs, and a dedicated 404 page.
- Completed full workspace and developer surfaces: ``/profile`` CRUD + password change + account
  deletion, step-up GitHub linking on ``/settings/security``, ``/tasks`` live job tracker,
  ``/settings/api-keys`` interactive MCP console, full ``/teams/$teamId`` lifecycle, and ``/tags``.
- Completed the Admin Operations Console with 503-safe System Health, ``/admin/roles``,
  ``/admin/tags``, user/team CRUD + audit trails, queue cancellation confirmation, and an audit
  log detail inspector.
