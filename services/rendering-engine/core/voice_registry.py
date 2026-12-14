#!/usr/bin/env python3
"""Canonical Voice Registry for ShortForge Rendering Engine (SF-VOICE-001)."""

from __future__ import annotations

from typing import Any

DEFAULT_VOICE = "af_heart"

VOICES: dict[str, dict[str, Any]] = {
    "af_heart": {
        "id": "af_heart",
        "license": "Apache-2.0",
        "enabled": True,
    },
    "af_bella": {
        "id": "af_bella",
        "license": "Apache-2.0",
        "enabled": True,
    },
    "am_michael": {
        "id": "am_michael",
        "license": "Apache-2.0",
        "enabled": True,
    },
    "bf_emma": {
        "id": "bf_emma",
        "license": "Apache-2.0",
        "enabled": True,
    },
    "bm_fable": {
        "id": "bm_fable",
        "license": "Apache-2.0",
        "enabled": True,
    },
}


class UnknownVoiceError(ValueError):
    """Raised when a requested voice ID is unknown or disabled (fail closed)."""


def resolve(voice_id: str | None) -> dict[str, Any]:
    """Resolve a voice ID to its registry metadata, failing closed on unknown voices."""
    target = DEFAULT_VOICE if voice_id is None else voice_id
    if not isinstance(target, str) or not target.strip():
        raise UnknownVoiceError(f"Unknown voice: {voice_id!r}")
    entry = VOICES.get(target)
    if entry is None or not entry.get("enabled", False):
        raise UnknownVoiceError(f"Unknown or disabled voice: {target!r}")
    return dict(entry)
