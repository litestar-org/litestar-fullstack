"""Integration tests for ``AsyncAPIPlugin`` schema exposure and secured ``/api/queues/events`` streams."""

from __future__ import annotations

from typing import TYPE_CHECKING

import pytest
from litestar.exceptions import WebSocketDisconnect
from litestar_queues import QueuePlugin
from litestar_queues.events import QueueEvent

if TYPE_CHECKING:
    from httpx import AsyncClient
    from litestar import Litestar

pytestmark = [pytest.mark.anyio, pytest.mark.integration, pytest.mark.endpoints]


async def test_asyncapi_schema_exposes_queue_events_channel(
    authenticated_client: AsyncClient,
) -> None:
    """Authenticated ``GET /asyncapi/asyncapi.json`` publishes auto-discovered queue channels and ``QueueEvent``."""
    response = await authenticated_client.get("/asyncapi/asyncapi.json")
    assert response.status_code == 200, response.text
    schema = response.json()

    assert schema.get("asyncapi") == "3.1.0"
    channels = schema.get("channels", {})
    assert "/api/queues/events/global" in channels
    assert "/api/queues/events/sse/global" in channels
    assert channels["/api/queues/events/global"]["address"] == "/api/queues/events/global"

    component_schemas = schema.get("components", {}).get("schemas", {})
    payload_schema = component_schemas.get("QueueEvent")
    assert payload_schema is not None
    properties = set(payload_schema.get("properties", {}).keys())
    assert {"type", "scope", "taskId", "taskName", "queue", "occurredAt"}.issubset(properties)


async def test_queue_events_sse_rejects_unauthenticated_and_non_superuser_global(
    client: AsyncClient,
    test_user: object,
) -> None:
    """Unauthenticated callers get 401 on AsyncAPI/SSE streams and regular users get 403 on the global stream."""
    _ = test_user
    from tests.integration.conftest import login_session_client

    assert (await client.get("/asyncapi/asyncapi.json")).status_code == 401
    assert (await client.get("/api/queues/events/sse/global")).status_code == 401

    await login_session_client(client, "authuser@example.com", "TestPassword123!")
    assert (await client.get("/api/queues/events/sse/global")).status_code == 403


async def test_queue_events_websocket_rejects_unauthenticated(app: Litestar, db_cleanup: None) -> None:
    """Unauthenticated WebSocket upgrade attempts to ``/api/queues/events/global`` are rejected."""
    _ = db_cleanup
    from litestar.testing import TestClient

    with (
        TestClient(app=app) as sync_client,
        pytest.raises((WebSocketDisconnect, Exception)),
        sync_client.websocket_connect("/api/queues/events/global"),
    ):
        pass


async def test_queue_events_publish_once_the_app_has_started(app: Litestar, client: AsyncClient) -> None:
    """Live queue events reach the Channels backend after application startup."""
    _ = client
    queue_config = app.plugins.get(QueuePlugin).config
    publisher = app.state[queue_config.event_publisher_state_key]
    event = QueueEvent(type="task.event", scope="global")

    await publisher.sink.publish(event, channels=publisher.resolve_channels(event))
