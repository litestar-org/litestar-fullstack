from dataclasses import replace

import pytest

from app.lib.settings import StorageSettings, get_settings

pytestmark = pytest.mark.anyio

_STORAGE_ENV = (
    "STORAGE_S3_ENDPOINT",
    "STORAGE_S3_ACCESS_KEY",
    "STORAGE_S3_SECRET_KEY",
    "STORAGE_S3_BUCKET",
    "STORAGE_S3_REGION",
    "STORAGE_S3_ALLOW_HTTP",
    "STORAGE_S3_VIRTUAL_HOSTED_STYLE",
)
_CONFIGURED_STORAGE = StorageSettings(
    S3_ENDPOINT="https://t3.storageapi.dev",
    S3_ACCESS_KEY="access",
    S3_SECRET_KEY="secret",
    S3_BUCKET="uploads",
)


def test_app_slug() -> None:
    """Test app name conversion to slug."""
    settings = get_settings()
    settings.app.NAME = "My Application!"
    assert settings.app.slug == "my-application"


def test_storage_defaults_leave_storage_unconfigured(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in _STORAGE_ENV:
        monkeypatch.delenv(name, raising=False)

    defaults = StorageSettings()

    assert not defaults.is_configured
    assert (defaults.S3_ENDPOINT, defaults.S3_ACCESS_KEY, defaults.S3_SECRET_KEY, defaults.S3_BUCKET) == (
        "",
        "",
        "",
        "",
    )
    assert defaults.S3_REGION == "auto"
    assert defaults.S3_ALLOW_HTTP is False
    assert defaults.S3_VIRTUAL_HOSTED_STYLE is False


@pytest.mark.parametrize("missing", ["S3_ENDPOINT", "S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_BUCKET"])
def test_storage_is_configured_only_with_bucket_endpoint_and_both_keys(missing: str) -> None:
    assert _CONFIGURED_STORAGE.is_configured
    assert not replace(_CONFIGURED_STORAGE, **{missing: ""}).is_configured


def test_storage_secret_key_is_kept_out_of_repr() -> None:
    assert "secret" not in repr(_CONFIGURED_STORAGE)


def test_storage_flags_are_read_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("STORAGE_S3_VIRTUAL_HOSTED_STYLE", "true")
    monkeypatch.setenv("STORAGE_S3_ALLOW_HTTP", "true")

    storage = StorageSettings()

    assert storage.S3_VIRTUAL_HOSTED_STYLE is True
    assert storage.S3_ALLOW_HTTP is True
