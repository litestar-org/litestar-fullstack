===========
Development
===========

Common tasks are exposed through the root ``Makefile``.

Core Commands
-------------

- ``make install`` — sync Python (``uv sync --all-groups``) and Bun dependencies across ``src/js/web`` and ``src/js/templates``.
- ``make upgrade`` — update ``uv.lock``, Bun dependencies, and pre-commit hooks.
- ``make types`` — export OpenAPI and AsyncAPI 3.1.0 schemas via ``litestar-vite`` and regenerate the camelCase TypeScript SDK and ``channels.ts`` (gitignored under ``src/js/web/src/lib/generated``).
- ``make build-emails`` — compile React Email templates into ``src/py/app/server/static/email`` for ``litestar-email`` ``TemplateRenderer`` and ``SecurityEmailDispatcher``.
- ``make lint`` — run Ruff, Mypy, Pyright, Slotscheck, and Codespell.
- ``make frontend-check`` — run Biome lint checks and Vitest tests in ``src/js/web``.
- ``make test`` — execute pytest with ``pytest-databases`` PostgreSQL template database cloning.
- ``make build-wheel`` — compile emails, Vite 8 (Rolldown) frontend SPA assets, and the ``uv_build`` wheel in ``dist/``.
- ``make docs`` — build Sphinx documentation strictly with ``-W --keep-going``.

Frontend Dev-Stack Surfaces
---------------------------

The React 19 SPA exposes every backend domain out of the box:

- **Workspace**: ``/home``, ``/teams``, ``/teams/new``, ``/teams/$teamId``, ``/tags``, and ``/tasks`` (live task-scoped queue tracking).
- **Account & Developer Settings**: ``/profile`` (avatar, profile details, password change, account deletion), ``/settings/security`` (TOTP MFA, passkeys, step-up GitHub linking), and ``/settings/api-keys`` (API keys + interactive MCP Server Connection console).
- **Admin Operations Console** (superusers): ``/admin`` (503-safe system health & stats), ``/admin/users``, ``/admin/roles``, ``/admin/tags``, ``/admin/teams``, ``/admin/queues``, and ``/admin/audit`` (UTC date filtering and detail inspector).

Database Migrations
-------------------

Create or apply migrations via the ``app`` CLI:

.. code-block:: bash

    uv run app database make-migrations
    uv run app database upgrade

Full Makefile
-------------

.. dropdown:: Full Makefile

    .. literalinclude:: ../../Makefile
        :language: make
