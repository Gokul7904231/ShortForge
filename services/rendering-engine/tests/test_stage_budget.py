"""TDD: per-stage deadlines derived from measured wall/audio ratios."""

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from core.stage_budget import (
    RATIO_KOKORO,
    RATIO_PIPER,
    content_budget_seconds,
    remaining_seconds,
    stage_deadline_seconds,
    tts_request_timeout_seconds,
)


def test_piper_ratio_deadline_for_60s_audio():
    # 2s startup + 0.10 * 60 = 8s
    assert stage_deadline_seconds(60.0, RATIO_PIPER) == pytest.approx(8.0)


def test_kokoro_ratio_deadline_for_60s_audio():
    # 2s startup + 0.85 * 60 = 53s
    assert stage_deadline_seconds(60.0, RATIO_KOKORO) == pytest.approx(53.0)


def test_deadline_is_floored():
    assert stage_deadline_seconds(0.5, RATIO_PIPER) == pytest.approx(5.0)


def test_deadline_is_capped_by_content_phase_budget():
    assert stage_deadline_seconds(10_000.0, 5.0) == pytest.approx(90.0)


def test_custom_cap():
    assert stage_deadline_seconds(1000.0, 5.0, cap_seconds=30.0) == pytest.approx(30.0)


def test_negative_inputs_rejected():
    with pytest.raises(ValueError):
        stage_deadline_seconds(-1.0, RATIO_PIPER)
    with pytest.raises(ValueError):
        stage_deadline_seconds(10.0, -0.1)


def test_content_budget_from_env(monkeypatch):
    monkeypatch.setenv("FACTORYOS_CONTENT_BUDGET_MS", "60000")
    assert content_budget_seconds() == pytest.approx(60.0)


def test_remaining_and_derived_timeout():
    # 100s deadline, 40s elapsed -> 60s remaining.
    assert remaining_seconds(100.0, now=40.0) == pytest.approx(60.0)
    assert tts_request_timeout_seconds(100.0, now=40.0) == pytest.approx(60.0)


def test_timeout_never_below_floor_even_when_expired():
    assert tts_request_timeout_seconds(10.0, now=99.0) == pytest.approx(5.0)