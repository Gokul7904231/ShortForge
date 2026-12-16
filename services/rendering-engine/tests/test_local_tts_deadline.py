"""TDD: _local_tts uses the mission-runner-supplied stage deadline verbatim."""

import os
import sys
import uuid

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "scripts"))

import create_short


def _capture_urlopen(monkeypatch):
    captured = {}

    def fake_urlopen(req, timeout=None):
        captured["timeout"] = timeout
        raise RuntimeError("captured before network")

    monkeypatch.setattr("urllib.request.urlopen", fake_urlopen)
    return captured


def test_local_tts_uses_passed_deadline(monkeypatch, tmp_path):
    captured = _capture_urlopen(monkeypatch)
    with pytest.raises(RuntimeError, match="captured"):
        create_short._local_tts(
            "deadline-probe-" + uuid.uuid4().hex,
            tmp_path / "o.wav",
            timeout_seconds=7.5,
        )
    assert captured["timeout"] == 7.5


def test_local_tts_uses_global_deadline_when_no_param(monkeypatch, tmp_path):
    captured = _capture_urlopen(monkeypatch)
    monkeypatch.setattr(create_short, "_TTS_TIMEOUT_SECONDS", 12.0)
    with pytest.raises(RuntimeError, match="captured"):
        create_short._local_tts("deadline-probe-" + uuid.uuid4().hex, tmp_path / "o.wav")
    assert captured["timeout"] == 12.0


def test_local_tts_param_overrides_global(monkeypatch, tmp_path):
    captured = _capture_urlopen(monkeypatch)
    monkeypatch.setattr(create_short, "_TTS_TIMEOUT_SECONDS", 99.0)
    with pytest.raises(RuntimeError, match="captured"):
        create_short._local_tts(
            "deadline-probe-" + uuid.uuid4().hex,
            tmp_path / "o.wav",
            timeout_seconds=6.0,
        )
    assert captured["timeout"] == 6.0


def test_resolve_tts_timeout_reads_job_field():
    assert create_short._resolve_tts_timeout({"ttsTimeoutSeconds": 42.5}) == 42.5
    assert create_short._resolve_tts_timeout({}) is None
    assert create_short._resolve_tts_timeout({"ttsTimeoutSeconds": None}) is None


def test_resolve_tts_timeout_rejects_garbage():
    with pytest.raises(ValueError):
        create_short._resolve_tts_timeout({"ttsTimeoutSeconds": "not-a-number"})


def test_job_supplied_timeout_reaches_local_tts(monkeypatch, tmp_path):
    """The mission runner ships ttsTimeoutSeconds; it reaches _local_tts (not 30)."""
    job = {"ttsTimeoutSeconds": 19.0}
    monkeypatch.setattr(
        create_short, "_TTS_TIMEOUT_SECONDS", create_short._resolve_tts_timeout(job)
    )
    captured = _capture_urlopen(monkeypatch)
    with pytest.raises(RuntimeError, match="captured"):
        create_short._local_tts("deadline-probe-" + uuid.uuid4().hex, tmp_path / "o.wav")
    assert captured["timeout"] == 19.0


def test_effective_timeout_consumes_remaining_stage_deadline(monkeypatch):
    """HOP B: the stage deadline is one shared budget, not handed whole to every call."""
    monkeypatch.setattr(create_short, "_TTS_DEADLINE_MONOTONIC", 1015.0)
    assert create_short._effective_tts_timeout(now=1000.0) == pytest.approx(15.0)


def test_expired_stage_deadline_fails_closed(monkeypatch):
    monkeypatch.setattr(create_short, "_TTS_DEADLINE_MONOTONIC", 900.0)
    with pytest.raises(TimeoutError, match="deadline"):
        create_short._effective_tts_timeout(now=1000.0)


def test_explicit_timeout_wins_over_stage_deadline(monkeypatch):
    monkeypatch.setattr(create_short, "_TTS_DEADLINE_MONOTONIC", 900.0)
    assert create_short._effective_tts_timeout(7.5, now=1000.0) == 7.5


def test_local_tts_draws_from_remaining_deadline(monkeypatch, tmp_path):
    import time as _time

    captured = _capture_urlopen(monkeypatch)
    monkeypatch.setattr(create_short, "_TTS_DEADLINE_MONOTONIC", _time.monotonic() + 14.0)
    with pytest.raises(RuntimeError, match="captured"):
        create_short._local_tts("deadline-probe-" + uuid.uuid4().hex, tmp_path / "o.wav")
    assert 13.0 < captured["timeout"] <= 14.0


def test_expired_deadline_blocks_request_before_network(monkeypatch, tmp_path):
    import time as _time

    captured = _capture_urlopen(monkeypatch)
    monkeypatch.setattr(create_short, "_TTS_DEADLINE_MONOTONIC", _time.monotonic() - 1.0)
    with pytest.raises(TimeoutError, match="deadline"):
        create_short._local_tts("deadline-probe-" + uuid.uuid4().hex, tmp_path / "o.wav")
    assert "timeout" not in captured


def test_edge_fallback_refused_after_deadline(monkeypatch, tmp_path):
    """A spent stage deadline must not be escaped by degrading to unbounded edge-tts."""
    import asyncio
    import time as _time

    def _boom(*_a, **_kw):
        raise RuntimeError("local down")

    monkeypatch.setattr(create_short, "_TTS_DEADLINE_MONOTONIC", _time.monotonic() - 1.0)
    monkeypatch.setattr(create_short, "_local_tts", _boom)
    with pytest.raises(TimeoutError, match="deadline"):
        asyncio.run(
            create_short._async_generate_tts_mp3(
                "x", "en-US-AriaNeural", "+0%", tmp_path / "o.mp3"
            )
        )


def test_written_job_json_is_consumed_end_to_end(monkeypatch, tmp_path):
    """HOP A: the value written into job.json reaches _local_tts, not the 30s fallback."""
    import json as _json

    job = {
        "jobId": "quiz-1",
        "topic": "Science",
        "script": "s",
        "scenes": [],
        "ttsTimeoutSeconds": 21.0,
    }
    job_path = tmp_path / "quiz-1.json"
    job_path.write_text(_json.dumps(job), encoding="utf-8")

    loaded = _json.loads(job_path.read_text(encoding="utf-8"))
    resolved = create_short._resolve_tts_timeout(loaded)
    assert resolved == 21.0

    monkeypatch.setattr(create_short, "_TTS_TIMEOUT_SECONDS", resolved)
    captured = _capture_urlopen(monkeypatch)
    with pytest.raises(RuntimeError, match="captured"):
        create_short._local_tts("deadline-probe-" + uuid.uuid4().hex, tmp_path / "o.wav")
    assert captured["timeout"] == 21.0