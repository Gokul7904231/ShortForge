"""TDD: FFmpeg ASS burn-in wiring and libass capability reporting."""

import os
import subprocess
import sys
import types

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from factoryos_render.captions.burn import (  # noqa: E402
    LibassUnavailableError,
    ass_filter,
    ensure_libass,
    escape_filter_path,
    ffmpeg_has_libass,
    subtitle_filter_args,
)


def test_escape_filter_path_handles_windows_drive():
    escaped = escape_filter_path(r"C:\tmp\a.ass")
    # Drive colon is double-escaped for FFmpeg's two unescape passes.
    assert escaped == "C\\\\:/tmp/a.ass"


def test_ass_filter_contains_ass_option():
    assert ass_filter("/tmp/a.ass") == "ass=/tmp/a.ass"


def _runner(buildconf: str):
    def run(cmd, **kwargs):
        return types.SimpleNamespace(returncode=0, stdout=buildconf, stderr="")
    return run


def test_ffmpeg_has_libass_true():
    assert ffmpeg_has_libass("ffmpeg", runner=_runner("--enable-libass --enable-libx264")) is True


def test_ffmpeg_has_libass_false():
    assert ffmpeg_has_libass("ffmpeg", runner=_runner("--enable-libx264")) is False


def test_ensure_libass_raises_when_missing():
    with pytest.raises(LibassUnavailableError):
        ensure_libass("ffmpeg", runner=_runner("--enable-libx264"))


def test_subtitle_filter_args_empty_without_path():
    assert list(subtitle_filter_args(None)) == []
    assert list(subtitle_filter_args("")) == []


def test_subtitle_filter_args_emits_vf():
    args = list(subtitle_filter_args("/tmp/caps.ass"))
    assert args[0] == "-vf" and args[1].startswith("ass=")


def test_video_encode_args_includes_ass_filter_for_libx264(monkeypatch):
    from factoryos_render.backends.ffmpeg import FFmpegBackend

    monkeypatch.delenv("FACTORYOS_VIDEO_ENCODER", raising=False)
    backend = FFmpegBackend(explicit_path="ffmpeg")
    args = backend._video_encode_args(preset="fast", crf=20, ass_path="/tmp/caps.ass")
    assert "-vf" in args
    assert any(a.startswith("ass=") for a in args)


def test_video_encode_args_fails_closed_for_vaapi_with_ass(monkeypatch):
    from factoryos_render.backends.ffmpeg import FFmpegBackend

    monkeypatch.setenv("FACTORYOS_VIDEO_ENCODER", "h264_vaapi")
    backend = FFmpegBackend(explicit_path="ffmpeg")
    with pytest.raises(ValueError):
        backend._video_encode_args(ass_path="/tmp/caps.ass")


@pytest.mark.skipif(subprocess.run(["ffmpeg", "-version"], capture_output=True).returncode != 0,
                    reason="ffmpeg not installed")
def test_real_ffmpeg_has_libass():
    assert ffmpeg_has_libass("ffmpeg") is True