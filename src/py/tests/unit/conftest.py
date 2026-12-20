"""Offline unit test ASGI fixtures."""

from __future__ import annotations

import pytest
from advanced_alchemy.types.file_object import storages
from advanced_alchemy.types.file_object.backends.obstore import ObstoreBackend
from obstore.store import MemoryStore

from app.lib.storage import STORAGE_BACKEND_KEY

pytestmark = pytest.mark.anyio


@pytest.fixture
def memory_upload_storage(no_upload_storage: None) -> MemoryStore:
    """Register an in-memory upload storage backend for the test."""
    _ = no_upload_storage
    store = MemoryStore()
    storages.register_backend(ObstoreBackend(key=STORAGE_BACKEND_KEY, fs=store))
    return store
