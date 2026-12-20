=============================
Queues, AsyncAPI & MCP Server
=============================

PostgreSQL Background Queues
----------------------------

Background jobs use ``litestar-queues`` backed by PostgreSQL (``SQLAlchemyBackendConfig`` with
``worker_wakeups=True`` for ``LISTEN``/``NOTIFY``). Tasks are discovered automatically via
``AutowirePlugin(integrations=["queues"])`` across four queues: ``default``, ``emails``,
``reports``, and ``maintenance``.

Worker and delivery defaults include ``cancel_on_claim_loss=True``, ``resident_only=True`` for
in-process workers, and ``non_retryable(...)`` wrappers for permanent authentication or configuration
failures. Email delivery uses ``create_send_email_task`` on the ``emails`` queue with
``unique_by="arguments"``.

- Run a dedicated worker: ``uv run app queues run``
- Inspect worker status: ``uv run app queues status``
- Execute scheduled maintenance (stale task recovery, retention, schedule assertions):

  .. code-block:: bash

      uv run app queues run-maintenance --json

Realtime Queue Events (AsyncAPI 3.1.0)
--------------------------------------

``ChannelsPlugin`` is registered immediately before ``QueuePlugin`` so ``QueueEventsConfig`` shares
the application's channels backend. ``EventStreamConfig(include_in_schema=True)`` exposes task,
queue, worker, global, and custom streams under ``/api/queues/events`` over WebSocket and SSE, gated
by authentication and per-task/superuser channel authorization.

``AsyncAPIPlugin`` exposes the AsyncAPI 3.1.0 document at ``/asyncapi/asyncapi.json`` with the
Scalar documentation renderer (``DocsConfig(renderer="scalar")``). ``litestar-vite`` generates typed
``QueueEvent`` channel definitions under ``src/js/web/src/lib/generated/channels.ts`` consumed by
``createQueueEventStream`` in both ``/tasks`` (task-scoped) and ``/admin/queues`` (global).

Model Context Protocol (MCP)
----------------------------

``LitestarMCP`` (installed with ``litestar-mcp[queues]``) mounts a Streamable HTTP JSON-RPC server
at ``/mcp`` protected by ``required("api-key")`` with DNS-rebinding ``MCP_ALLOWED_HOSTS`` protection
and redacted audit hooks writing to ``audit_log``. Only curated user-scoped resources
(``system_health``, ``user_profile``, ``teams_list``, ``tags_catalog``, ``app://teams/{team_id}``)
and annotated safe tools (``create_tag``, ``list_my_tasks``, ``enqueue_team_report``) are exposed;
admin and destructive routes are excluded.

Users can issue scoped ``mcp`` API keys and copy ready-to-use client JSON and ``curl`` snippets
directly from ``/settings/api-keys``, and monitor queued reports live at ``/tasks``.

Validate tool description bounds and readiness in CI or locally:

.. code-block:: bash

    uv run app mcp export-tool-spec --strict-bounds
    uv run app mcp validate --require-annotations
    uv run app mcp validate --strict
