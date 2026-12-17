"""Loudness normalization to a target integrated loudness + true-peak ceiling.

Synthesized narration (especially Piper) commonly peaks near 0 dBFS, which clips
on encode. We normalize with FFmpeg's ``loudnorm`` in two passes (measure, then
apply linearly) so the output hits a consistent target with a true-peak ceiling.
"""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

DEFAULT_TARGET_LUFS = -16.0
DEFAULT_TRUE_PEAK_DBFS = -1.0


def measure_loudness(path: Path | str, *, ffmpeg: str = "ffmpeg") -> dict:
    """Return {integrated_lufs, true_peak_dbfs} via FFmpeg ebur128."""
    proc = subprocess.run(
        [ffmpeg, "-hide_banner", "-nostats", "-i", str(path),
         "-af", "ebur128=peak=true", "-f", "null", "-"],
        capture_output=True, text=True, check=False,
    )
    integrated = re.findall(r"I:\s*(-?\d+\.\d+)\s+LUFS", proc.stderr)
    peak = re.findall(r"Peak:\s*(-?\d+\.\d+)\s+dBFS", proc.stderr)
    return {
        "integrated_lufs": float(integrated[-1]) if integrated else None,
        "true_peak_dbfs": float(peak[-1]) if peak else None,
    }


def normalize_to_target(
    src: Path | str,
    dst: Path | str,
    *,
    target_lufs: float = DEFAULT_TARGET_LUFS,
    true_peak_dbfs: float = DEFAULT_TRUE_PEAK_DBFS,
    lra: float = 11.0,
    sample_rate: int = 24000,
    ffmpeg: str = "ffmpeg",
) -> dict:
    """Two-pass loudnorm; returns the measured loudness of the written file."""
    pass1 = subprocess.run(
        [ffmpeg, "-hide_banner", "-nostats", "-i", str(src),
         "-af", f"loudnorm=I={target_lufs}:TP={true_peak_dbfs}:LRA={lra}:print_format=json",
         "-f", "null", "-"],
        capture_output=True, text=True, check=False,
    )
    match = re.search(r"(\{[^{}]*\"input_i\"[^{}]*\})", pass1.stderr)
    if not match:
        raise RuntimeError("loudnorm pass 1 did not emit measurements")
    m = json.loads(match.group(1))
    filter2 = (
        f"loudnorm=I={target_lufs}:TP={true_peak_dbfs}:LRA={lra}"
        f":measured_I={m['input_i']}:measured_TP={m['input_tp']}"
        f":measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}"
        f":offset={m.get('target_offset', 0)}:linear=true:print_format=summary"
    )
    subprocess.run(
        [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-i", str(src),
         "-af", filter2, "-ar", str(sample_rate), str(dst)],
        check=True,
    )
    return measure_loudness(dst, ffmpeg=ffmpeg)