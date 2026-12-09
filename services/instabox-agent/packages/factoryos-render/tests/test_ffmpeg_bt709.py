import importlib.util
import inspect
import sys
import types
from pathlib import Path


def _load_ffmpeg_module():
    src_root = (
        Path(__file__).resolve().parents[1]
        / "src"
        / "factoryos_render"
    )
    if str(src_root.parent) not in sys.path:
        sys.path.insert(0, str(src_root.parent))

    # Avoid triggering factoryos_render/__init__.py (which imports PIL)
    if "factoryos_render" not in sys.modules:
        pkg = types.ModuleType("factoryos_render")
        pkg.__path__ = [str(src_root)]
        sys.modules["factoryos_render"] = pkg
    if "factoryos_render.backends" not in sys.modules:
        backends_pkg = types.ModuleType("factoryos_render.backends")
        backends_pkg.__path__ = [str(src_root / "backends")]
        sys.modules["factoryos_render.backends"] = backends_pkg

    ffmpeg_path = src_root / "backends" / "ffmpeg.py"
    spec = importlib.util.spec_from_file_location(
        "factoryos_render.backends.ffmpeg", ffmpeg_path
    )
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    sys.modules["factoryos_render.backends.ffmpeg"] = mod
    spec.loader.exec_module(mod)
    return mod


def test_libx264_encode_args_include_bt709_color_metadata():
    ffmpeg = _load_ffmpeg_module()
    backend = ffmpeg.FFmpegBackend.__new__(ffmpeg.FFmpegBackend)
    args = backend._video_encode_args("veryfast", 19)
    expected_pairs = [
        ("-colorspace", "bt709"),
        ("-color_primaries", "bt709"),
        ("-color_trc", "bt709"),
        ("-color_range", "tv"),
    ]
    for flag, val in expected_pairs:
        assert flag in args, f"Missing {flag} in {args}"
        idx = args.index(flag)
        assert args[idx + 1] == val, f"Expected {flag} {val}, got {args[idx + 1]}"
    assert "-x264-params" in args
    assert args[args.index("-x264-params") + 1] == "colorprim=bt709:transfer=bt709:colormatrix=bt709"


def test_ffmpeg_concatenate_scenes_uses_faststart():
    ffmpeg = _load_ffmpeg_module()
    src = inspect.getsource(ffmpeg.FFmpegBackend.concatenate_scenes)
    assert '"-movflags", "+faststart"' in src or "'-movflags', '+faststart'" in src


def test_ffmpeg_audio_uses_48khz_and_loudnorm():
    ffmpeg = _load_ffmpeg_module()
    src_audio = inspect.getsource(ffmpeg.FFmpegBackend._append_audio_inputs)
    src_pipe = inspect.getsource(ffmpeg.FFmpegBackend.open_pipe_encoder)
    src_static = inspect.getsource(ffmpeg.FFmpegBackend.encode_static_scene)
    assert "sample_rate=48000" in src_audio
    assert "44100" not in src_audio
    assert "loudnorm=I=-14:TP=-1.0:LRA=7" in src_audio
    assert '"-ar", "48000"' in src_pipe and "44100" not in src_pipe
    assert '"-ar", "48000"' in src_static and "44100" not in src_static
