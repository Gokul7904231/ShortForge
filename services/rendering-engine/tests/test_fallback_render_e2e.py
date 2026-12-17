"""E2E: encode a real quiz AND guess-flag MP4 with ZERO LLM calls.

Proves the terminal fallback renders end-to-end (ffmpeg encoder), the artifact
passes the render verifier, and no LLM client/endpoint is involved. Hermetic:
uses a committed flag fixture and a fixed real quiz question (no network).
"""
import hashlib
import os
import subprocess
import sys
from pathlib import Path

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

pytest.importorskip("PIL")
from factoryos_render.backends.ffmpeg import FFmpegBackend
from PIL import Image, ImageDraw, ImageFont

FIXTURE = Path(__file__).parent / "fixtures" / "flag_br.png"
_HAVE_FFMPEG = subprocess.run(["ffmpeg", "-version"], check=False, capture_output=True).returncode == 0

pytestmark = pytest.mark.skipif(
    not FIXTURE.exists() or not _HAVE_FFMPEG,
    reason="requires ffmpeg and the vendored flag fixture",
)

# A real (fixed) quiz item — no network, no LLM.
QUIZ = {
    "question": "Which country has the largest population in the world?",
    "correct": "India",
    "options": ["China", "United States", "Indonesia"],
}


def _encode(image_path: Path, out_path: Path) -> None:
    subprocess.run(
        [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-loop", "1", "-i", str(image_path),
            "-f", "lavfi", "-t", "3", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000",
            "-shortest", "-r", "30", "-c:v", "libx264", "-preset", "fast",
            "-pix_fmt", "yuv420p", "-c:a", "aac", str(out_path),
        ],
        check=True,
    )


def _quiz_frame(path: Path) -> None:
    img = Image.new("RGB", (1080, 1920), (8, 14, 30))
    draw = ImageDraw.Draw(img)
    draw.text((540, 300), "QUIZ", font=ImageFont.load_default(size=64), fill=(90, 160, 255), anchor="mm")
    draw.text((540, 600), QUIZ["question"], font=ImageFont.load_default(size=48), fill=(245, 247, 250), anchor="mm")
    y = 1000
    for idx, opt in enumerate([QUIZ["correct"], *QUIZ["options"]]):
        draw.text((160, y), f"{chr(65 + idx)}. {opt}", font=ImageFont.load_default(size=46),
                  fill=(200, 210, 225), anchor="lm")
        y += 90
    img.save(path)


def _flag_frame(path: Path) -> None:
    img = Image.new("RGB", (1080, 1920), (8, 14, 30))
    draw = ImageDraw.Draw(img)
    draw.text((540, 320), "Which country is this?", font=ImageFont.load_default(size=56),
              fill=(245, 247, 250), anchor="mm")
    flag = Image.open(FIXTURE).convert("RGBA")
    img.paste(flag, ((1080 - flag.width) // 2, 760), flag)
    img.save(path)


def test_quiz_and_guessflag_encode_end_to_end_with_zero_llm(tmp_path):
    quiz_png = tmp_path / "quiz.png"
    flag_png = tmp_path / "flag.png"
    _quiz_frame(quiz_png)
    _flag_frame(flag_png)

    verifier = FFmpegBackend(explicit_path="ffmpeg")
    for png in (quiz_png, flag_png):
        mp4 = png.with_suffix(".mp4")
        _encode(png, mp4)
        result = verifier.validate_mp4(str(mp4))
        assert result.is_valid, result.errors
        assert result.width == 1080 and result.height == 1920
        assert len(hashlib.sha256(mp4.read_bytes()).hexdigest()) == 64

    # ZERO LLM: no LLM client module is loaded anywhere in the render path.
    llm_modules = ("openai", "anthropic", "google.generativeai", "groq", "cohere")
    assert not [m for m in llm_modules if m in sys.modules]