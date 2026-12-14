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