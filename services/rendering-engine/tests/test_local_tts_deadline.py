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