#!/usr/bin/env python3
"""
ShortForge Local Kokoro-ONNX TTS API (SF-VOICE-001 V1)
======================================================
FastAPI microservice serving Kokoro-82M ONNX on 127.0.0.1:8200 with:
- Startup SHA-256 verification against assets/tts/tts_manifest.json (fail-closed boot)
- Pinned ONNX Runtime intra-op threads (ORT_INTRA_OP_THREADS=4)
- Strict voice validation against the loaded voice pack (400 on unknown)
- Deterministic cacheKey = sha256(text|voice|lang|speed|modelHash)
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import numpy as np
import onnxruntime as ort
import soundfile as sf
from fastapi import FastAPI, HTTPException
from kokoro_onnx import Kokoro
from pydantic import BaseModel, Field

DEFAULT_ASSETS_DIR = Path(__file__).resolve().parent / "assets" / "tts"
ENGINE_NAME = "kokoro-onnx"


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _verify_asset(path: Path, expected: dict[str, Any], label: str) -> str:
    if not path.is_file():
        raise RuntimeError(f"Missing TTS asset {label}: {path}")
    expected_hash = expected.get("sha256")
    if not isinstance(expected_hash, str) or not expected_hash:
        raise RuntimeError(f"Manifest missing sha256 for {label}")
    actual_hash = _sha256_file(path)
    if actual_hash != expected_hash:
        raise RuntimeError(
            f"SHA-256 mismatch for {label}: expected {expected_hash}, got {actual_hash}"
        )
    expected_bytes = expected.get("bytes")
    if expected_bytes is not None and path.stat().st_size != int(expected_bytes):
        raise RuntimeError(
            f"Byte size mismatch for {label}: expected {expected_bytes}, got {path.stat().st_size}"
        )
    return actual_hash


class TTSState:
    def __init__(self) -> None:
        self.kokoro: Kokoro | None = None
        self.model_hash: str = ""
        self.voices: list[str] = []
        self.voice_set: set[str] = set()
        self.ort_threads: int = int(os.environ.get("ORT_INTRA_OP_THREADS", "4"))

    def load(self, assets_dir: Path) -> None:
        manifest_path = assets_dir / "tts_manifest.json"
        if not manifest_path.is_file():
            raise RuntimeError(f"Missing tts_manifest.json at {manifest_path}")

        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        model_path = assets_dir / "kokoro-v1.0.onnx"
        voices_path = assets_dir / "voices-v1.0.bin"

        self.model_hash = _verify_asset(
            model_path, manifest.get("kokoro-v1.0.onnx", {}), "kokoro-v1.0.onnx"
        )
        if "voices-v1.0.bin" in manifest:
            _verify_asset(
                voices_path, manifest["voices-v1.0.bin"], "voices-v1.0.bin"
            )
        elif not voices_path.is_file():
            raise RuntimeError(f"Missing voices-v1.0.bin at {voices_path}")

        self.ort_threads = max(1, int(os.environ.get("ORT_INTRA_OP_THREADS", "4")))
        sess_options = ort.SessionOptions()
        sess_options.intra_op_num_threads = self.ort_threads
        sess_options.inter_op_num_threads = 1
        session = ort.InferenceSession(
            str(model_path),
            sess_options=sess_options,
            providers=["CPUExecutionProvider"],
        )
        self.kokoro = Kokoro.from_session(session, str(voices_path))
        self.voices = sorted(self.kokoro.get_voices())
        self.voice_set = set(self.voices)


_state = TTSState()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    assets_dir = Path(os.environ.get("SHORTFORGE_TTS_ASSETS_DIR", str(DEFAULT_ASSETS_DIR)))
    _state.load(assets_dir)
    yield


app = FastAPI(
    title="ShortForge Kokoro TTS API",
    version="1.0.0",
    lifespan=lifespan,
)


class SynthesizeRequest(BaseModel):
    text: str = Field(..., min_length=1)
    voice: str = Field(default="af_heart", min_length=1)
    lang: str = Field(default="en-us", min_length=1)
    speed: float = Field(default=1.0, gt=0.0, le=3.0)


@app.get("/health")
def health() -> dict[str, Any]:
    if _state.kokoro is None:
        raise HTTPException(status_code=503, detail="TTS engine not initialized")
    return {
        "status": "ok",
        "engine": ENGINE_NAME,
        "modelHash": _state.model_hash,
        "voices": _state.voices,
        "ortThreads": _state.ort_threads,
    }


@app.post("/synthesize")
def synthesize(req: SynthesizeRequest) -> dict[str, Any]:
    if _state.kokoro is None:
        raise HTTPException(status_code=503, detail="TTS engine not initialized")

    text = req.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="text must not be empty")

    if req.voice not in _state.voice_set:
        raise HTTPException(
            status_code=400,
            detail=f"Unknown voice {req.voice!r}; not in loaded voice pack",
        )

    audio, sample_rate = _state.kokoro.create(
        text=text,
        voice=req.voice,
        speed=req.speed,
        lang=req.lang,
    )
    pcm = np.asarray(audio, dtype=np.float32)
    buf = io.BytesIO()
    sf.write(buf, pcm, int(sample_rate), format="WAV", subtype="PCM_16")
    wav_b64 = base64.b64encode(buf.getvalue()).decode("ascii")

    cache_input = f"{text}|{req.voice}|{req.lang}|{req.speed}|{_state.model_hash}"
    cache_key = hashlib.sha256(cache_input.encode("utf-8")).hexdigest()

    return {
        "wav_b64": wav_b64,
        "sampleRate": int(sample_rate),
        "samples": len(pcm),
        "modelHash": _state.model_hash,
        "voice": req.voice,
        "cacheKey": cache_key,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8200)
