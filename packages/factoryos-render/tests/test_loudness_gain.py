"""The loudness solver must stay closed-loop: the alimiter is non-linear, so an
open-loop gain derived from the un-gained mix undershoots (real render landed at
-15.11 LUFS, outside the G6 -14 +-1 window).

These tests drive `_loudness_gain` against a synthetic limiter that only delivers
half of the requested gain, which is what the real limiter does on loud scenes.
"""

import json
import re
import types

import factoryos_render.backends.ffmpeg as ffmpeg_mod
from factoryos_render.backends.ffmpeg import FFmpegBackend

BASE_LUFS = -20.0
LIMITER_EFFICIENCY = 0.5


def _fake_run(argv, **kwargs):
    graph = argv[argv.index("-filter_complex") + 1]
    requested = float(re.search(r"volume=(-?\d+\.\d+)dB", graph).group(1))
    measured = BASE_LUFS + LIMITER_EFFICIENCY * requested
    payload = json.dumps({"input_i": f"{measured:.2f}"})
    return types.SimpleNamespace(stderr=f"[Parsed_loudnorm_0 @ 0x0] loudnorm\n{payload}")


def test_gain_compensates_for_limiter_undershoot(monkeypatch):
    monkeypatch.setattr(ffmpeg_mod.subprocess, "run", _fake_run)

    gain = FFmpegBackend()._loudness_gain([], "anull")

    assert gain is not None
    open_loop = -14.0 - BASE_LUFS
    assert gain > open_loop
    achieved = BASE_LUFS + LIMITER_EFFICIENCY * gain
    assert abs(achieved - -14.0) <= 1.0, f"closed-loop gain {gain:.2f} lands at {achieved:.2f} LUFS"


def test_gain_is_none_when_measurement_fails(monkeypatch):
    monkeypatch.setattr(
        ffmpeg_mod.subprocess,
        "run",
        lambda *a, **k: types.SimpleNamespace(stderr="no loudness json here"),
    )

    assert FFmpegBackend()._loudness_gain([], "anull") is None
