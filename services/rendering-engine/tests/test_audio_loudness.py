"""TDD: loudness normalization brings true peak under the ceiling and hits target."""

import os
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from core.audio_loudness import measure_loudness, normalize_to_target

_HAVE_FFMPEG = subprocess.run(["ffmpeg", "-version"], check=False, capture_output=True).returncode == 0
pytestmark = pytest.mark.skipif(not _HAVE_FFMPEG, reason="requires ffmpeg")


def _loud_pink_noise(path: Path) -> None:
    subprocess.run(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
         "-f", "lavfi", "-i", "anoisesrc=color=pink:sample_rate=48000:duration=3",
         "-af", "volume=8dB", str(path)],
        check=True,
    )


def test_measure_returns_numbers(tmp_path):
    src = tmp_path / "src.wav"
    _loud_pink_noise(src)
    m = measure_loudness(src)
    assert m["integrated_lufs"] is not None
    assert m["true_peak_dbfs"] is not None


def test_normalize_brings_true_peak_under_minus_one(tmp_path):
    src = tmp_path / "loud.wav"
    dst = tmp_path / "norm.wav"
    _loud_pink_noise(src)
    before = measure_loudness(src)
    assert before["true_peak_dbfs"] > -1.0  # the input is deliberately hot

    after = normalize_to_target(src, dst, target_lufs=-16.0, true_peak_dbfs=-1.0)
    assert dst.exists()
    assert after["true_peak_dbfs"] <= -0.9, after
    assert abs(after["integrated_lufs"] - (-16.0)) <= 2.0, after