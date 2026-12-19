"""Bounded retry contract for the Floor 02 narrative adapter.

A burst of concurrent floor calls returns 429 from the provider; that must be
absorbed rather than failing the DAG, while contract errors stay immediate.
"""

import io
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


def _http_error(status: int, retry_after: str | None = None, body: bytes | None = None) -> urllib.error.HTTPError:
    headers = {"Retry-After": retry_after} if retry_after is not None else {}
    return urllib.error.HTTPError("https://provider.invalid", status, "err", headers, io.BytesIO(body or b""))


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


def test_body_retry_delay_is_honoured(adapter, monkeypatch):
    calls, waits = [], []
    monkeypatch.setattr(adapter_module.time, "sleep", lambda s: waits.append(s))

    def reset_window(_req, timeout=None):
        calls.append(1)
        if len(calls) == 1:
            raise _http_error(
                429,
                body=(
                    '{"error":{"status":"RESOURCE_EXHAUSTED","details":[{"@type":'
                    '"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"13s"}]}}'
                ).encode(),
            )
        return _FakeResponse(b'{"ok": true}')

    monkeypatch.setattr(adapter_module.urllib.request, "urlopen", reset_window)

    assert _post(adapter) == {"ok": True}
    assert waits == [13.0]


def test_body_retry_delay_beyond_budget_fails_fast(adapter, monkeypatch):
    calls = []

    def too_long(_req, timeout=None):
        calls.append(1)
        raise _http_error(429, body=b'{"error":{"details":[{"retryDelay":"90s"}]}}')

    monkeypatch.setattr(adapter_module.urllib.request, "urlopen", too_long)

    with pytest.raises(ProviderRateLimited):
        _post(adapter)
    assert len(calls) == 1


def test_extract_json_object_handles_fenced_and_prose_wrapped_json(adapter):
    fenced = 'Here is the JSON:\n```json\n{"candidates": [{"title": "Ocean"}]}\n```\nHope that helps!'
    assert adapter._extract_json_object(fenced) == {"candidates": [{"title": "Ocean"}]}

    prose = 'Sure! {"candidates": [{"title": "Mars"}]} End of output.'
    assert adapter._extract_json_object(prose) == {"candidates": [{"title": "Mars"}]}

    unquoted = '{ title: "Cosmic Facts", logline: "Four verified wonders", scenes: [], }'
    assert adapter._extract_json_object(unquoted) == {
        "title": "Cosmic Facts",
        "logline": "Four verified wonders",
        "scenes": [],
    }


def test_timeout_error_is_retried_until_success(adapter, monkeypatch):
    calls = []
    waits = []
    monkeypatch.setattr(adapter_module.time, "sleep", lambda s: waits.append(s))

    def flaky_timeout(_req, timeout=None):
        calls.append(1)
        if len(calls) < 3:
            raise TimeoutError("timed out")
        return _FakeResponse(b'{"recovered": true}')

    monkeypatch.setattr(adapter_module.urllib.request, "urlopen", flaky_timeout)

    assert _post(adapter) == {"recovered": True}
    assert len(calls) == 3
    assert len(waits) == 2
    assert waits[0] >= 1.5
    assert waits[1] >= 3.0


def test_semaphore_bounds_11_concurrent_llm_calls(adapter, monkeypatch):
    import asyncio
    import threading
    import time as real_time

    active = 0
    peak = 0
    lock = threading.Lock()
    monkeypatch.setattr(adapter_module, "FLOOR02_MAX_CONCURRENT_LLM", 3)
    monkeypatch.setattr(adapter_module, "_LLM_SEMAPHORE", threading.BoundedSemaphore(3))

    def slow_ok(_req, timeout=None):
        nonlocal active, peak
        with lock:
            active += 1
            peak = max(peak, active)
        real_time.sleep(0.05)
        with lock:
            active -= 1
        return _FakeResponse(b'{"ok": true}')

    monkeypatch.setattr(adapter_module.urllib.request, "urlopen", slow_ok)

    async def burst():
        return await asyncio.gather(*[asyncio.to_thread(_post, adapter) for _ in range(11)])

    results = asyncio.run(burst())
    assert len(results) == 11
    assert all(r == {"ok": True} for r in results)
    assert peak <= 3


def test_http_400_strips_response_format_and_retries(adapter, monkeypatch):
    import json

    seen_payloads = []

    def fake_urlopen(req, timeout=None):
        payload = json.loads(req.data.decode("utf-8"))
        seen_payloads.append(payload)
        if "response_format" in payload:
            raise _http_error(400, body=b'{"error":"response_format not supported"}')
        return _FakeResponse(b'{"ok": true}')

    monkeypatch.setattr(adapter_module.urllib.request, "urlopen", fake_urlopen)

    out = adapter._post_json(
        "https://provider.invalid/chat/completions",
        {"model": "m", "response_format": {"type": "json_object"}, "messages": []},
        {},
    )
    assert out == {"ok": True}
    assert len(seen_payloads) == 2
    assert "response_format" in seen_payloads[0]
    assert "response_format" not in seen_payloads[1]


def test_http_400_falls_over_to_fallback_model(adapter, monkeypatch):
    import json

    seen_models = []

    def fake_urlopen(req, timeout=None):
        payload = json.loads(req.data.decode("utf-8"))
        seen_models.append(payload.get("model"))
        if payload.get("model") == "cc-fast":
            raise _http_error(400, body=b'{"error":"bad upstream model"}')
        return _FakeResponse(b'{"ok": true}')

    monkeypatch.setattr(adapter_module.urllib.request, "urlopen", fake_urlopen)

    out = adapter._post_json(
        "https://provider.invalid/chat/completions",
        {"model": "cc-fast", "messages": []},
        {},
    )
    assert out == {"ok": True}
    assert seen_models == ["cc-fast", "gemini/gemini-2.5-flash"]



