"""Burn an ASS subtitle file with FFmpeg via libass.

The renderer's encoder accepts an optional ``captions_ass_path``; when present it
adds ``-vf ass=...`` so libass renders the \\k karaoke directly into the frame
stream. A host whose FFmpeg lacks libass fails closed rather than dropping
captions silently.
"""
from __future__ import annotations

import subprocess
from typing import Callable, Sequence

Runner = Callable[..., "subprocess.CompletedProcess"]


class LibassUnavailableError(RuntimeError):
    """Raised when FFmpeg was not built with libass."""


_FILTER_ESCAPE_CHARS = ("\\", ":", "'", "[", "]", ",", ";")


def escape_filter_path(path: str) -> str:
    """Escape a filesystem path for use as an FFmpeg filtergraph option value.

    FFmpeg unescapes the filtergraph string and then the filter option value, so
    a Windows drive colon must be doubled (``C\\\\:``); a single ``\\:`` is eaten
    by the first pass and the remainder is mis-parsed as another option.
    """
    normalized = path.replace("\\", "/")
    return "".join(
        ("\\\\" + ch) if ch in _FILTER_ESCAPE_CHARS else ch for ch in normalized
    )


def ass_filter(ass_path: str) -> str:
    """Return the ``ass=...`` filter snippet for ``ass_path``."""
    return f"ass={escape_filter_path(ass_path)}"


def ffmpeg_has_libass(ffmpeg_path: str = "ffmpeg", *, runner: Runner = subprocess.run) -> bool:
    """True if the FFmpeg build advertises libass, False otherwise."""
    try:
        res = runner(
            [ffmpeg_path, "-hide_banner", "-buildconf"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
    except Exception:
        return False
    configuration = (getattr(res, "stdout", "") or "") + (getattr(res, "stderr", "") or "")
    return "--enable-libass" in configuration


def ensure_libass(ffmpeg_path: str = "ffmpeg", *, runner: Runner = subprocess.run) -> None:
    if not ffmpeg_has_libass(ffmpeg_path, runner=runner):
        raise LibassUnavailableError(
            f"FFmpeg at {ffmpeg_path!r} was not built with libass; cannot burn ASS captions."
        )


def subtitle_filter_args(ass_path: str | None) -> Sequence[str]:
    """Return the ``["-vf", "ass=..."]`` pair, or an empty list for no captions."""
    if not ass_path:
        return []
    return ["-vf", ass_filter(ass_path)]