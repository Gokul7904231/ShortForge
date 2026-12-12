"""Bounded retry contract for the Floor 02 narrative adapter.

A burst of concurrent floor calls returns 429 from the provider; that must be
absorbed rather than failing the DAG, while contract errors stay immediate.
"""

import urllib.error

import pytest

from floors.floor02_scripting.app.infrastructure import llm_narrative_adapter as adapter_module
from floors.floor02_scripting.app.infrastructure.llm_narrative_adapter import (
    LLM_MAX_ATTEMPTS,
    ProviderRateLimited,
    LLMNarrativeAdapter,
)


class _FakeResponse:
    def __init__(self, body: bytes):
        self._body = body

    def read(self, _limit: int) -> bytes:
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False


def _http_error(status: int, retry_after: str | None = None) -> urllib.error.HTTPError:
    headers = {"Retry-After": retry_after} if retry_after is not None else {}
    return urllib.error.HTTPError("https://provider.invalid", status, "err", headers, None)


@pytest.fixture
def adapter(monkeypatch):
    monkeypatch.setattr(adapter_module.time, "sleep", lambda _s: None)
    return LLMNarrativeAdapter(provider="openai_compatible", model="m", api_key="k")


def _post(adapter: LLMNarrativeAdapter):
    return adapter._post_json("https://provider.invalid/chat/completions", {}, {})


def test_rate_limit_is_retried_until_success(adapter, monkeypatch):
    calls = []

    def fake_urlopen(_req, timeout=None):
        calls.append(1)
        if len(calls) < LLM_MAX_ATTEMPTS:
            raise _http_error(429)
        return _FakeResponse(b'{"ok": true}')

    monkeypatch.setattr(adapter_module.urllib.request, "urlopen", fake_urlopen)

    assert _post(adapter) == {"ok": True}
    assert len(calls) == LLM_MAX_ATTEMPTS


def test_exhausted_rate_limit_raises_typed_reason(adapter, monkeypatch):
    calls = []

    def always_429(_req, timeout=None):
        calls.append(1)
        raise _http_error(429)

    monkeypatch.setattr(adapter_module.urllib.request, "urlopen", always_429)

    with pytest.raises(ProviderRateLimited) as excinfo:
        _post(adapter)
    assert excinfo.value.code == "PROVIDER_RATE_LIMITED"
    assert len(calls) == LLM_MAX_ATTEMPTS


@pytest.mark.parametrize("status", [400, 401, 404, 422])
def test_contract_errors_are_never_retried(adapter, monkeypatch, status):
    calls = []

    def failing(_req, timeout=None):
        calls.append(1)
        raise _http_error(status)

    monkeypatch.setattr(adapter_module.urllib.request, "urlopen", failing)

    with pytest.raises(urllib.error.HTTPError):
        _post(adapter)
    assert len(calls) == 1


def test_retry_after_beyond_budget_fails_fast(adapter, monkeypatch):
    calls = []

    def slow_retry(_req, timeout=None):
        calls.append(1)
        raise _http_error(429, retry_after="120")

    monkeypatch.setattr(adapter_module.urllib.request, "urlopen", slow_retry)

    with pytest.raises(ProviderRateLimited):
        _post(adapter)
    assert len(calls) == 1
