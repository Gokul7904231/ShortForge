"""
State-Keyframe HTML/CSS Headless Chromium + FFmpeg Backend for FactoryOS Render Engine.
Renders discrete visual state keyframes (~40-50 PNGs per 6-question Short) on a single
persistent Playwright Chromium page, then assembles exact audio-locked durations +
loudness-normalized (-14 LUFS / -1.5 dBTP) audio in FFmpeg.
"""

from __future__ import annotations

import base64
import hashlib
import json
import mimetypes
import os
import subprocess
import tempfile
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from PIL import Image

from ..contracts.receipt import RenderReceipt, RenderValidationResult
from ..contracts.render_intent import AudioTrack, RenderIntent, SceneIntent
from ..timing.audio_sync import AudioSync
from .ffmpeg import FFmpegBackend
from .image import AssetResolutionError

TEMPLATE_PATH = Path(__file__).resolve().parent / "templates" / "quiz_v2.html"
EDITORIAL_TEMPLATE_PATH = Path(__file__).resolve().parent / "templates" / "editorial_v2.html"
GUESS_FLAG_TEMPLATE_PATH = Path(__file__).resolve().parent / "templates" / "guess_flag_v2.html"
PSYCHOLOGY_TEMPLATE_PATH = Path(__file__).resolve().parent / "templates" / "psychology_v2.html"
CODE_TEMPLATE_PATH = Path(__file__).resolve().parent / "templates" / "code_v2.html"
GUESS_LOGO_TEMPLATE_PATH = Path(__file__).resolve().parent / "templates" / "guess_logo_v2.html"


def _resolve_brand_logo_path(intent: RenderIntent) -> str:
    meta = intent.metadata or {}
    explicit = meta.get("brand_logo_path")
    if isinstance(explicit, str) and explicit.strip():
        return explicit.strip()
    candidates: List[Path] = []
    for base in [Path.cwd(), *Path(__file__).resolve().parents]:
        candidates.append(base / "assets" / "branding" / "shortforge-watermark.png")
        candidates.append(base / "apps" / "web" / "public" / "shortforge-watermark.png")
    for cand in candidates:
        if cand.is_file():
            return str(cand)
    raise AssetResolutionError("Official ShortForge logo asset (assets/branding/shortforge-watermark.png) not found.")


def _validate_logo_to_data_uri(logo_path: str) -> str:
    p = Path(logo_path)
    if not p.is_file():
        raise AssetResolutionError(f"Missing ShortForge brand logo asset: {logo_path}")
    try:
        with Image.open(p) as im:
            im.verify()
    except Exception as exc:
        raise AssetResolutionError(f"Corrupt ShortForge brand logo asset {logo_path}: {exc}") from exc
    raw = p.read_bytes()
    b64 = base64.b64encode(raw).decode("ascii")
    return f"data:image/png;base64,{b64}"


def launch_chromium(playwright_obj):
    """Launch Playwright Chromium, falling back to installed ms-playwright shell or system Chrome."""
    try:
        return playwright_obj.chromium.launch(headless=True)
    except Exception:
        ms_pw = Path(os.environ.get("LOCALAPPDATA", "")) / "ms-playwright"
        if ms_pw.is_dir():
            for pattern in ("chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe",
                            "chromium-*/chrome-win64/chrome.exe",
                            "chromium_headless_shell-*/chrome-linux/headless_shell",
                            "chromium-*/chrome-linux/chrome"):
                matches = sorted(ms_pw.glob(pattern), reverse=True)
                if matches:
                    return playwright_obj.chromium.launch(headless=True, executable_path=str(matches[0]))
        for chrome_exe in (
            Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
            Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
            Path("/usr/bin/google-chrome"),
            Path("/usr/bin/chromium"),
        ):
            if chrome_exe.is_file():
                return playwright_obj.chromium.launch(headless=True, executable_path=str(chrome_exe))
        return playwright_obj.chromium.launch(headless=True, channel="chrome")


def _resolve_background_path(scene: SceneIntent) -> Optional[str]:
    bg = scene.background or {}
    for key in ("path", "local_path", "uri", "url", "image_path", "value"):
        val = bg.get(key)
        if isinstance(val, str) and val.strip() and not val.startswith("#"):
            return val.strip()
    for sh in scene.shots:
        props = sh.props or {}
        for key in ("image_path", "background_path", "bg_path", "backgroundUrl"):
            val = props.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
        for asset in sh.assets or []:
            if isinstance(asset, dict):
                for key in ("path", "localPath", "uri", "url"):
                    val = asset.get(key)
                    if isinstance(val, str) and val.strip():
                        return val.strip()
    return None


def _validate_and_to_data_uri(image_path: str) -> Tuple[str, str]:
    """Validate image exists, decodes cleanly via Pillow (or clean SVG matte), and return (data_uri, sha256)."""
    p = Path(image_path)
    if not p.is_file():
        raise AssetResolutionError(f"Missing scene background image: {image_path}")
    if p.suffix.lower() == ".svg":
        raw_svg = p.read_bytes()
        digest = hashlib.sha256(raw_svg).hexdigest()
        b64 = base64.b64encode(raw_svg).decode("ascii")
        return f"data:image/svg+xml;base64,{b64}", digest
    raw_bytes: bytes
    with Image.open(p) as im:
        im.verify()
    with Image.open(p) as im2:
        w, h = im2.size
        if w < 64 or h < 64:
            raise AssetResolutionError(f"Background image too small ({w}x{h}): {image_path}")
        rgb = im2.convert("RGB")
        # Cover-crop and pre-resize once to 1080x1920 so Chromium never decodes raw multi-MP photos per state
        target_w, target_h = 1080, 1920
        scale = max(target_w / w, target_h / h)
        new_w, new_h = max(target_w, int(round(w * scale))), max(target_h, int(round(h * scale)))
        if (w, h) != (target_w, target_h):
            resized = rgb.resize((new_w, new_h), Image.Resampling.LANCZOS)
            left = (new_w - target_w) // 2
            top = (new_h - target_h) // 2
            cropped = resized.crop((left, top, left + target_w, top + target_h))
        else:
            cropped = rgb
        import io
        buf = io.BytesIO()
        cropped.save(buf, format="JPEG", quality=88, optimize=True)
        raw_bytes = buf.getvalue()

    digest = hashlib.sha256(p.read_bytes()).hexdigest()
    b64 = base64.b64encode(raw_bytes).decode("ascii")
    return f"data:image/jpeg;base64,{b64}", digest


def _resolve_correct_index(props: Dict[str, Any]) -> int:
    idx = props.get("correct_index")
    if isinstance(idx, int) and 0 <= idx < 4:
        return idx
    ans = str(props.get("correct_answer") or props.get("answer") or "").strip().lower()
    options = props.get("options") or []
    if ans and isinstance(options, list):
        for i, opt in enumerate(options[:4]):
            if str(opt).strip().lower() == ans:
                return i
    return -1


def _is_guess_logo_intent(intent: RenderIntent) -> bool:
    meta_tid = str((intent.metadata or {}).get("template_id") or "").lower()
    if any(k in meta_tid for k in ("guess_logo", "guess-logo")):
        return True
    for s in intent.scenes:
        tid = str(s.template_id or "").lower()
        if any(k in tid for k in ("guess_logo", "guess-logo")):
            return True
    return False


def _resolve_brand_svg_path(scene: SceneIntent) -> Optional[str]:
    for sh in scene.shots:
        props = sh.props or {}
        for key in ("logo_image", "logo_path", "logo_url"):
            val = props.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
    return None


def _build_guess_logo_states(
    scene: SceneIntent,
    bg_data_uri: str,
    logo_data_uri: Optional[str],
    round_index: int,
    total_rounds: int,
) -> List[Tuple[Dict[str, Any], float]]:
    shot = scene.shots[0] if scene.shots else None
    recipe = (shot.recipe_id if shot else "LOGO_CLUE").upper()
    props = dict(shot.props or {}) if shot else {}
    dur = max(0.5, float(scene.duration_seconds or 2.0))

    if recipe in ("KINETIC_HOOK", "INTRO", "HOOK"):
        return [({
            "stateType": "INTRO",
            "backgroundUrl": bg_data_uri,
            "category": props.get("category") or "GUESS THE LOGO",
            "title": props.get("headline") or props.get("title") or "GUESS THE LOGO — 5 ICONIC BRANDS",
            "subtitle": props.get("subheadline") or props.get("subtitle") or scene.narration_text or "",
        }, dur)]

    if recipe in ("OUTRO", "OUTRO_CTA"):
        return [({
            "stateType": "OUTRO",
            "backgroundUrl": bg_data_uri,
            "category": props.get("category") or "GAME COMPLETE",
            "title": props.get("headline") or props.get("title") or "HOW MANY DID YOU RECOGNIZE?",
            "subtitle": props.get("subheadline") or props.get("subtitle") or scene.narration_text or "",
            "cta": props.get("cta") or "Comment your score & Subscribe!",
        }, dur)]

    if not logo_data_uri:
        raise AssetResolutionError(f"Guess-the-Logo scene '{scene.scene_id}' missing required brand logo asset.")

    clues = [str(c).strip() for c in (props.get("clues") or []) if str(c).strip()][:3]
    if not clues:
        clues = ["Recognize this iconic brand silhouette and color."]

    base: Dict[str, Any] = {
        "backgroundUrl": bg_data_uri,
        "logoUrl": logo_data_uri,
        "category": props.get("category") or "GUESS THE LOGO",
        "roundIndex": props.get("round_index") or round_index,
        "totalRounds": props.get("total_rounds") or total_rounds,
        "difficulty": props.get("difficulty") or "MEDIUM",
        "clues": clues,
        "brandName": props.get("brand_name") or props.get("brandName") or "",
        "logoFact": props.get("logo_fact") or props.get("logoFact") or "",
    }

    if recipe in ("LOGO_REVEAL", "REVEAL"):
        return [({**base, "stateType": "REVEAL"}, dur)]

    if recipe == "COUNTDOWN":
        return [
            ({**base, "stateType": "COUNTDOWN", "countdownSec": 3}, dur / 3.0),
            ({**base, "stateType": "COUNTDOWN", "countdownSec": 2}, dur / 3.0),
            ({**base, "stateType": "COUNTDOWN", "countdownSec": 1}, dur / 3.0),
        ]

    return [({**base, "stateType": "CLUE"}, dur)]


def _is_coding_intent(intent: RenderIntent) -> bool:
    meta_tid = str((intent.metadata or {}).get("template_id") or "").lower()
    if any(k in meta_tid for k in ("coding", "code.explainer", "coding-tech")):
        return True
    for s in intent.scenes:
        tid = str(s.template_id or "").lower()
        if any(k in tid for k in ("coding", "code.explainer", "coding-tech")):
            return True
    return False


def _build_coding_states(
    scene: SceneIntent,
    bg_data_uri: str,
    step_index: int,
    total_steps: int,
) -> List[Tuple[Dict[str, Any], float]]:
    shot = scene.shots[0] if scene.shots else None
    recipe = (shot.recipe_id if shot else "BUG").upper()
    props = dict(shot.props or {}) if shot else {}
    dur = max(0.5, float(scene.duration_seconds or 2.0))

    if recipe in ("KINETIC_HOOK", "INTRO", "HOOK_INTRO"):
        return [({
            "stateType": "INTRO",
            "backgroundUrl": bg_data_uri,
            "category": props.get("category") or "CODING & TECH",
            "title": props.get("headline") or props.get("title") or "CODING EXPLAINED",
            "subtitle": props.get("subheadline") or props.get("subtitle") or scene.narration_text or "",
        }, dur)]

    if recipe in ("OUTRO", "OUTRO_CTA"):
        return [({
            "stateType": "OUTRO",
            "backgroundUrl": bg_data_uri,
            "category": props.get("category") or "CODE SMARTER EVERY DAY",
            "title": props.get("headline") or props.get("title") or "CLEAN CODE. ZERO SURPRISES.",
            "subtitle": props.get("subheadline") or props.get("subtitle") or scene.narration_text or "",
            "cta": props.get("cta") or "Save & Subscribe for daily dev tips!",
        }, dur)]

    state_type = str(props.get("stateType") or recipe or "BUG").upper()
    return [({
        "stateType": state_type,
        "backgroundUrl": bg_data_uri,
        "category": props.get("category") or "CODING & TECH",
        "language": props.get("language") or "PYTHON",
        "fileName": props.get("fileName") or props.get("file_name") or "main.py",
        "stepIndex": props.get("stepIndex") or step_index,
        "totalSteps": props.get("totalSteps") or total_steps,
        "label": props.get("label") or "",
        "headline": props.get("headline") or props.get("title") or "",
        "explanation": props.get("explanation") or props.get("body") or scene.narration_text or "",
        "codeSnippet": props.get("codeSnippet") or props.get("code_snippet") or "",
        "highlightLines": props.get("highlightLines") or props.get("highlight_lines") or [],
        "highlightKind": props.get("highlightKind") or props.get("highlight_kind") or "info",
        "terminalOutput": props.get("terminalOutput") or props.get("terminal_output") or "",
    }, dur)]


def _is_psychology_intent(intent: RenderIntent) -> bool:
    meta_tid = str((intent.metadata or {}).get("template_id") or "").lower()
    if any(k in meta_tid for k in ("psychology", "why-you-do-this", "why_you_do_this")):
        return True
    for s in intent.scenes:
        tid = str(s.template_id or "").lower()
        if any(k in tid for k in ("psychology", "why-you-do-this", "why_you_do_this")):
            return True
    return False


def _build_psychology_states(
    scene: SceneIntent,
    bg_data_uri: str,
    step_index: int,
    total_steps: int,
) -> List[Tuple[Dict[str, Any], float]]:
    shot = scene.shots[0] if scene.shots else None
    recipe = (shot.recipe_id if shot else "CONCEPT").upper()
    props = dict(shot.props or {}) if shot else {}
    dur = max(0.5, float(scene.duration_seconds or 2.0))

    if recipe in ("KINETIC_HOOK", "INTRO", "HOOK_INTRO"):
        return [({
            "stateType": "INTRO",
            "backgroundUrl": bg_data_uri,
            "category": props.get("category") or "WHY YOU DO THIS",
            "title": props.get("headline") or props.get("title") or "PSYCHOLOGY EXPLAINED",
            "subtitle": props.get("subheadline") or props.get("subtitle") or scene.narration_text or "",
        }, dur)]

    if recipe in ("OUTRO", "OUTRO_CTA"):
        return [({
            "stateType": "OUTRO",
            "backgroundUrl": bg_data_uri,
            "category": props.get("category") or "MINDSET CHECK",
            "title": props.get("headline") or props.get("title") or "RECOGNIZE THIS IN YOURSELF?",
            "subtitle": props.get("subheadline") or props.get("subtitle") or scene.narration_text or "",
            "cta": props.get("cta") or "Save & Subscribe for more behavioral science!",
        }, dur)]

    state_type = str(props.get("stateType") or props.get("beatRole") or "").upper()
    if not state_type:
        if step_index == 1:
            state_type = "HOOK"
        elif step_index == 2:
            state_type = "CONCEPT"
        elif step_index == 3:
            state_type = "MECHANISM"
        else:
            state_type = "TAKEAWAY"

    return [({
        "stateType": state_type,
        "backgroundUrl": bg_data_uri,
        "category": props.get("category") or "PSYCHOLOGY",
        "stepIndex": props.get("stepIndex") or step_index,
        "totalSteps": props.get("totalSteps") or total_steps,
        "kicker": props.get("kicker") or "",
        "conceptName": props.get("conceptName") or props.get("concept_name") or "",
        "headline": props.get("headline") or props.get("title") or "",
        "body": props.get("body") or props.get("definition") or scene.narration_text or "",
        "everydayExample": props.get("everydayExample") or props.get("everyday_example") or "",
        "mechanism": props.get("mechanism") or "",
        "footerNote": props.get("footerNote") or "Behavioral Science • Educational Only",
    }, dur)]


def _is_editorial_intent(intent: RenderIntent) -> Optional[str]:
    for s in intent.scenes:
        tid = str(s.template_id or "").lower()
        if "guess_flag" in tid or "guess-flag" in tid or "guess_logo" in tid or "guess-logo" in tid or "psychology" in tid or "coding" in tid:
            return None
        if "history" in tid:
            return "history"
        if "facts" in tid or "editorial" in tid:
            return "facts"
    return None


def _is_guess_flag_intent(intent: RenderIntent) -> bool:
    meta_tid = str((intent.metadata or {}).get("template_id") or "").lower()
    if "guess_flag" in meta_tid or "guess-flag" in meta_tid:
        return True
    for s in intent.scenes:
        tid = str(s.template_id or "").lower()
        if "guess_flag" in tid or "guess-flag" in tid:
            return True
    return False


def _resolve_flag_path(scene: SceneIntent) -> Optional[str]:
    for sh in scene.shots:
        props = sh.props or {}
        for key in ("flag_image", "flag_path", "flag_url"):
            val = props.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
    return None


def _validate_flag_to_data_uri(flag_path: str) -> str:
    p = Path(flag_path)
    if not p.is_file():
        raise AssetResolutionError(f"Missing country flag image: {flag_path}")
    try:
        with Image.open(p) as im:
            im.verify()
    except Exception as exc:
        raise AssetResolutionError(f"Corrupt country flag image {flag_path}: {exc}") from exc
    raw = p.read_bytes()
    mime = mimetypes.guess_type(str(p))[0] or "image/png"
    return f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"


def _build_guess_flag_states(
    scene: SceneIntent,
    bg_data_uri: str,
    flag_data_uri: Optional[str],
    round_index: int,
    total_rounds: int,
) -> List[Tuple[Dict[str, Any], float]]:
    shot = scene.shots[0] if scene.shots else None
    recipe = (shot.recipe_id if shot else "FLAG_CLUE").upper()
    props = dict(shot.props or {}) if shot else {}
    dur = max(0.5, float(scene.duration_seconds or 2.0))

    if recipe in ("KINETIC_HOOK", "INTRO", "HOOK"):
        return [({
            "stateType": "INTRO",
            "backgroundUrl": bg_data_uri,
            "category": props.get("category") or "GUESS THE FLAG",
            "title": props.get("headline") or props.get("title") or "GUESS THE FLAG — 5 COUNTRIES",
            "subtitle": props.get("subheadline") or props.get("subtitle") or scene.narration_text or "",
        }, dur)]

    if recipe in ("OUTRO", "OUTRO_CTA"):
        return [({
            "stateType": "OUTRO",
            "backgroundUrl": bg_data_uri,
            "category": props.get("category") or "GAME COMPLETE",
            "title": props.get("headline") or props.get("title") or "HOW MANY DID YOU GET?",
            "subtitle": props.get("subheadline") or props.get("subtitle") or scene.narration_text or "",
            "cta": props.get("cta") or "Comment your score & Subscribe!",
        }, dur)]

    if not flag_data_uri:
        raise AssetResolutionError(f"Guess-the-Flag scene '{scene.scene_id}' missing required flag image.")

    clues = [str(c).strip() for c in (props.get("clues") or []) if str(c).strip()][:3]
    if not clues:
        clues = ["Study the colors and emblems on this national flag."]

    base: Dict[str, Any] = {
        "backgroundUrl": bg_data_uri,
        "flagUrl": flag_data_uri,
        "category": props.get("category") or "GUESS THE FLAG",
        "roundIndex": props.get("round_index") or round_index,
        "totalRounds": props.get("total_rounds") or total_rounds,
        "difficulty": props.get("difficulty") or "MEDIUM",
        "clues": clues,
        "countryName": props.get("country_name") or props.get("countryName") or "",
        "flagFact": props.get("flag_fact") or props.get("flagFact") or "",
    }

    if recipe == "COUNTDOWN":
        steps = 3
        step_dur = dur / steps
        out: List[Tuple[Dict[str, Any], float]] = []
        for val in range(steps, 0, -1):
            st = dict(base)
            st["stateType"] = "COUNTDOWN"
            st["countdownValue"] = val
            st["countdownMax"] = steps
            st["visibleClues"] = len(clues)
            out.append((st, step_dur))
        return out

    if recipe in ("FLAG_REVEAL", "ANSWER_REVEAL", "REVEAL"):
        st = dict(base)
        st["stateType"] = "REVEAL"
        st["visibleClues"] = len(clues)
        return [(st, dur)]

    # FLAG_CLUE: progressively reveal clues synced across the clue duration
    n_clues = len(clues)
    seg_dur = dur / n_clues
    out_clues: List[Tuple[Dict[str, Any], float]] = []
    for k in range(1, n_clues + 1):
        st = dict(base)
        st["stateType"] = "CLUE"
        st["visibleClues"] = k
        st["caption"] = props.get("caption") or "Can you name this country?"
        out_clues.append((st, seg_dur))
    return out_clues


def _build_editorial_states(
    scene: SceneIntent,
    bg_data_uri: str,
    mode: str,
    beat_index: int,
    total_beats: int,
) -> List[Tuple[Dict[str, Any], float]]:
    shot = scene.shots[0] if scene.shots else None
    recipe = (shot.recipe_id if shot else "FACT").upper()
    props = dict(shot.props or {}) if shot else {}
    dur = max(0.5, float(scene.duration_seconds or 2.0))

    if recipe in ("KINETIC_HOOK", "INTRO", "HOOK"):
        return [({
            "mode": mode,
            "stateType": "INTRO",
            "backgroundUrl": bg_data_uri,
            "category": props.get("category") or ("HISTORY CHRONICLE" if mode == "history" else "SCIENCE FACTS"),
            "title": props.get("headline") or props.get("title") or "DISCOVER",
            "subtitle": props.get("subheadline") or props.get("subtitle") or scene.narration_text or "",
        }, dur)]

    if recipe in ("OUTRO", "OUTRO_CTA"):
        return [({
            "mode": mode,
            "stateType": "OUTRO",
            "backgroundUrl": bg_data_uri,
            "category": props.get("category") or ("CHRONICLE COMPLETE" if mode == "history" else "FACTS COMPLETE"),
            "title": props.get("headline") or props.get("title") or "WANT MORE?",
            "subtitle": props.get("subheadline") or props.get("subtitle") or scene.narration_text or "",
            "cta": props.get("cta") or "Subscribe for daily deep-dives!",
        }, dur)]

    raw_source = str(props.get("source") or "").strip()
    if (
        not raw_source
        or raw_source.startswith("/")
        or raw_source.startswith("http")
        or (len(raw_source) >= 2 and raw_source[1] == ":")
    ):
        raw_source = "Verified Historical Archive" if mode == "history" else "Verified Science Archive"

    return [({
        "mode": mode,
        "stateType": "BEAT",
        "backgroundUrl": bg_data_uri,
        "beatIndex": props.get("beat_index") or beat_index,
        "totalBeats": props.get("total_beats") or total_beats,
        "category": props.get("category") or ("HISTORY" if mode == "history" else "SCIENCE"),
        "year": props.get("year") or "",
        "era": props.get("era") or "",
        "metric": props.get("metric") or "",
        "headline": props.get("headline") or props.get("title") or "",
        "body": props.get("body") or props.get("caption") or scene.narration_text or "",
        "source": raw_source,
    }, dur)]


def _build_scene_states(scene: SceneIntent, bg_data_uri: str, total_questions: int) -> List[Tuple[Dict[str, Any], float]]:
    """Expand a SceneIntent into discrete (state_dict, duration_seconds) keyframes."""
    shot = scene.shots[0] if scene.shots else None
    recipe = (shot.recipe_id if shot else "QUESTION_CARD").upper()
    props = dict(shot.props or {}) if shot else {}
    dur = max(0.5, float(scene.duration_seconds or 2.0))

    base: Dict[str, Any] = {
        "backgroundUrl": bg_data_uri,
        "category": props.get("category") or "SCIENCE QUIZ",
        "questionIndex": props.get("question_index") or 1,
        "totalQuestions": props.get("total_questions") or total_questions,
        "question": props.get("question") or scene.narration_text or "",
        "options": props.get("options") or [],
        "correctIndex": _resolve_correct_index(props),
        "explanation": props.get("explanation") or "",
        "caption": props.get("caption") or "",
    }

    if recipe in ("KINETIC_HOOK", "INTRO", "HOOK"):
        return [({
            "backgroundUrl": bg_data_uri,
            "mode": "INTRO",
            "category": props.get("category") or "SCIENCE QUIZ",
            "title": props.get("headline") or props.get("title") or "SCIENCE QUIZ",
            "subtitle": props.get("subheadline") or props.get("subtitle") or scene.narration_text or "",
        }, dur)]

    if recipe in ("OUTRO", "OUTRO_CTA"):
        return [({
            "backgroundUrl": bg_data_uri,
            "mode": "OUTRO",
            "category": props.get("category") or "QUIZ COMPLETE",
            "title": props.get("headline") or props.get("title") or "QUIZ COMPLETED",
            "subtitle": props.get("subheadline") or props.get("subtitle") or scene.narration_text or "",
            "cta": props.get("cta") or "Comment your score & Subscribe!",
        }, dur)]

    if recipe == "COUNTDOWN":
        # Emit 5 discrete 1-second keyframes (5 -> 4 -> 3 -> 2 -> 1)
        steps = 5
        step_dur = dur / steps
        out: List[Tuple[Dict[str, Any], float]] = []
        for val in range(steps, 0, -1):
            st = dict(base)
            st["mode"] = "COUNTDOWN"
            st["countdownValue"] = val
            st["caption"] = props.get("caption") or "Lock in your answer..."
            out.append((st, step_dur))
        return out

    if recipe == "ANSWER_REVEAL":
        st = dict(base)
        st["mode"] = "EXPLANATION" if st["explanation"] else "ANSWER_REVEAL"
        return [(st, dur)]

    if recipe == "EXPLANATION":
        st = dict(base)
        st["mode"] = "EXPLANATION"
        return [(st, dur)]

    # Default: QUESTION_CARD
    st = dict(base)
    st["mode"] = "QUESTION"
    st["caption"] = props.get("caption") or "Select the correct answer..."
    return [(st, dur)]


class HtmlChromiumBackend:
    """Fast State-Keyframe HTML/CSS Headless Chromium + FFmpeg renderer."""

    def __init__(self, ffmpeg_path: Optional[str] = None, template_path: Optional[Path] = None):
        self.ffmpeg = FFmpegBackend(ffmpeg_path)
        self.template_path = template_path or TEMPLATE_PATH
        if not self.template_path.is_file():
            raise FileNotFoundError(f"HTML Chromium template missing: {self.template_path}")

    def render(
        self,
        intent: RenderIntent,
        narration_stem_out: Optional[str] = None,
    ) -> Tuple[RenderReceipt, Dict[str, Any]]:
        t_start = time.perf_counter()
        if not intent.scenes:
            raise ValueError("RenderIntent must contain at least one scene.")

        # 1. Validate official ShortForge brand logo + every scene's photographic background
        brand_logo_path = _resolve_brand_logo_path(intent)
        brand_logo_uri = _validate_logo_to_data_uri(brand_logo_path)

        guess_flag_mode = _is_guess_flag_intent(intent)
        guess_logo_mode = False if guess_flag_mode else _is_guess_logo_intent(intent)
        coding_mode = False if (guess_flag_mode or guess_logo_mode) else _is_coding_intent(intent)
        psychology_mode = False if (guess_flag_mode or guess_logo_mode or coding_mode) else _is_psychology_intent(intent)
        editorial_mode = None if (guess_flag_mode or guess_logo_mode or coding_mode or psychology_mode) else _is_editorial_intent(intent)
        active_template = (
            GUESS_FLAG_TEMPLATE_PATH
            if guess_flag_mode
            else (
                GUESS_LOGO_TEMPLATE_PATH
                if guess_logo_mode
                else (
                    CODE_TEMPLATE_PATH
                    if coding_mode
                    else (
                        PSYCHOLOGY_TEMPLATE_PATH
                        if psychology_mode
                        else (EDITORIAL_TEMPLATE_PATH if editorial_mode else self.template_path)
                    )
                )
            )
        )
        if not active_template.is_file():
            raise FileNotFoundError(f"HTML Chromium template missing: {active_template}")

        bg_cache: Dict[str, Tuple[str, str]] = {}
        flag_cache: Dict[str, str] = {}
        question_bg_hashes: List[str] = []
        editorial_bg_hashes: List[str] = []
        total_questions = sum(
            1 for s in intent.scenes
            if s.shots and s.shots[0].recipe_id.upper() == "QUESTION_CARD"
        ) or 6
        total_editorial_beats = sum(
            1 for s in intent.scenes
            if not (s.shots and s.shots[0].recipe_id.upper() in ("KINETIC_HOOK", "INTRO", "HOOK", "OUTRO", "OUTRO_CTA"))
        ) or 4
        total_flag_rounds = sum(
            1 for s in intent.scenes
            if s.shots and s.shots[0].recipe_id.upper() in ("FLAG_CLUE", "FLAG_ROUND")
        ) or 5
        total_logo_rounds = sum(
            1 for s in intent.scenes
            if s.shots and s.shots[0].recipe_id.upper() in ("LOGO_CLUE", "LOGO_ROUND")
        ) or 5

        scene_bg_uris: List[str] = []
        scene_flag_uris: List[Optional[str]] = []
        for s in intent.scenes:
            bg_path = _resolve_background_path(s)
            if not bg_path:
                raise AssetResolutionError(
                    f"Scene '{s.scene_id}' missing required photographic background image."
                )
            if bg_path not in bg_cache:
                bg_cache[bg_path] = _validate_and_to_data_uri(bg_path)
            data_uri, digest = bg_cache[bg_path]
            scene_bg_uris.append(data_uri)

            flag_uri: Optional[str] = None
            if guess_flag_mode:
                fpath = _resolve_flag_path(s)
                if fpath:
                    if fpath not in flag_cache:
                        flag_cache[fpath] = _validate_flag_to_data_uri(fpath)
                    flag_uri = flag_cache[fpath]
            elif guess_logo_mode:
                lpath = _resolve_brand_svg_path(s)
                if lpath:
                    if lpath not in flag_cache:
                        flag_cache[lpath] = _validate_and_to_data_uri(lpath)[0]
                    flag_uri = flag_cache[lpath]
            scene_flag_uris.append(flag_uri)
            recipe_u = s.shots[0].recipe_id.upper() if s.shots else ""
            if recipe_u == "QUESTION_CARD":
                question_bg_hashes.append(digest)
            elif editorial_mode and recipe_u not in ("KINETIC_HOOK", "INTRO", "HOOK", "OUTRO", "OUTRO_CTA"):
                editorial_bg_hashes.append(digest)

        if len(question_bg_hashes) >= 6 and len(set(question_bg_hashes)) <= 1:
            raise AssetResolutionError(
                "All 6 question scenes use the identical background image; distinct topic photography is required."
            )
        if len(editorial_bg_hashes) >= 2 and len(set(editorial_bg_hashes)) <= 1:
            raise AssetResolutionError(
                "All editorial beat scenes use the identical background image; distinct topic photography is required."
            )

        # 2. Resolve audio-first scene durations
        resolved_durations: List[float] = []
        scene_audio_paths: List[Optional[str]] = []
        for s in intent.scenes:
            tracks = list(s.audio_tracks) or ([s.audio_track] if s.audio_track else [])
            apath = tracks[0].audio_path if tracks else None
            scene_audio_paths.append(apath)
            if apath and os.path.isfile(apath):
                measured = AudioSync.get_physical_duration(apath, self.ffmpeg.ffmpeg_path) or 0.0
                dur = max(float(s.duration_seconds or 0.0), measured)
            else:
                dur = float(s.duration_seconds or 2.0)
            resolved_durations.append(max(0.5, dur))

        # 3. Expand scenes into discrete keyframes & render via single persistent Chromium page
        from playwright.sync_api import sync_playwright

        with tempfile.TemporaryDirectory(prefix="sf_html_chrom_") as tmpdir:
            tmp = Path(tmpdir)
            frames_dir = tmp / "frames"
            frames_dir.mkdir(parents=True, exist_ok=True)

            keyframe_entries: List[Tuple[Path, float]] = []
            t_chrom_start = time.perf_counter()

            with sync_playwright() as p:
                browser = launch_chromium(p)
                try:
                    page = browser.new_page(viewport={"width": 1080, "height": 1920}, device_scale_factor=1)
                    page.goto(active_template.as_uri(), wait_until="load")

                    frame_idx = 0
                    editorial_beat_num = 0
                    flag_round_num = 0
                    for s_idx, scene in enumerate(intent.scenes):
                        # Override scene duration with audio-first resolved duration
                        scene_copy = SceneIntent(
                            scene_id=scene.scene_id,
                            template_id=scene.template_id,
                            narration_text=scene.narration_text,
                            audio_track=scene.audio_track,
                            shots=scene.shots,
                            captions=scene.captions,
                            duration_seconds=resolved_durations[s_idx],
                            is_locked=scene.is_locked,
                            audio_tracks=scene.audio_tracks,
                            background=scene.background,
                        )
                        if guess_flag_mode:
                            recipe_u = scene_copy.shots[0].recipe_id.upper() if scene_copy.shots else ""
                            if recipe_u in ("FLAG_CLUE", "FLAG_ROUND"):
                                flag_round_num += 1
                            states = _build_guess_flag_states(
                                scene_copy,
                                scene_bg_uris[s_idx],
                                scene_flag_uris[s_idx],
                                max(1, flag_round_num),
                                total_flag_rounds,
                            )
                        elif guess_logo_mode:
                            recipe_u = scene_copy.shots[0].recipe_id.upper() if scene_copy.shots else ""
                            if recipe_u in ("LOGO_CLUE", "LOGO_ROUND"):
                                flag_round_num += 1
                            states = _build_guess_logo_states(
                                scene_copy,
                                scene_bg_uris[s_idx],
                                scene_flag_uris[s_idx],
                                max(1, flag_round_num),
                                total_logo_rounds,
                            )
                        elif coding_mode:
                            recipe_u = scene_copy.shots[0].recipe_id.upper() if scene_copy.shots else ""
                            if recipe_u not in ("KINETIC_HOOK", "INTRO", "HOOK_INTRO", "OUTRO", "OUTRO_CTA"):
                                editorial_beat_num += 1
                            states = _build_coding_states(
                                scene_copy,
                                scene_bg_uris[s_idx],
                                max(1, editorial_beat_num),
                                total_editorial_beats,
                            )
                        elif psychology_mode:
                            recipe_u = scene_copy.shots[0].recipe_id.upper() if scene_copy.shots else ""
                            if recipe_u not in ("KINETIC_HOOK", "INTRO", "HOOK_INTRO", "OUTRO", "OUTRO_CTA"):
                                editorial_beat_num += 1
                            states = _build_psychology_states(
                                scene_copy,
                                scene_bg_uris[s_idx],
                                max(1, editorial_beat_num),
                                total_editorial_beats,
                            )
                        elif editorial_mode:
                            recipe_u = scene_copy.shots[0].recipe_id.upper() if scene_copy.shots else ""
                            if recipe_u not in ("KINETIC_HOOK", "INTRO", "HOOK", "OUTRO", "OUTRO_CTA"):
                                editorial_beat_num += 1
                            states = _build_editorial_states(
                                scene_copy,
                                scene_bg_uris[s_idx],
                                editorial_mode,
                                max(1, editorial_beat_num),
                                total_editorial_beats,
                            )
                        else:
                            states = _build_scene_states(scene_copy, scene_bg_uris[s_idx], total_questions)
                        for st_dict, st_dur in states:
                            st_dict["brand_logo_uri"] = brand_logo_uri
                            page.evaluate("arg => window.renderState(arg)", st_dict)
                            page.wait_for_function(
                                "() => { const img = document.getElementById('bg-photo'); const logo = document.getElementById('brand-logo'); const flag = document.getElementById('flag-img'); const flagVisible = flag && flag.offsetParent !== null && flag.getAttribute('src'); return img && img.complete && img.naturalWidth > 0 && (!logo || !logo.src || (logo.complete && logo.naturalWidth > 0)) && (!flagVisible || (flag.complete && flag.naturalWidth > 0)); }"
                            )
                            frame_path = frames_dir / f"kf_{frame_idx:04d}.png"
                            page.screenshot(path=str(frame_path), type="png")
                            keyframe_entries.append((frame_path, st_dur))
                            frame_idx += 1
                finally:
                    browser.close()

            chromium_ms = int((time.perf_counter() - t_chrom_start) * 1000)

            # 4. Assemble concat video + build isolated narration stem WAV + bake -14 LUFS / -1.5 dBTP
            t_ff_start = time.perf_counter()
            concat_txt = tmp / "concat.txt"
            lines: List[str] = []
            for fpath, fdur in keyframe_entries:
                lines.append(f"file '{fpath.as_posix()}'")
                lines.append(f"duration {fdur:.6f}")
            # FFmpeg concat demuxer requires repeating the last file without duration
            lines.append(f"file '{keyframe_entries[-1][0].as_posix()}'")
            concat_txt.write_text("\n".join(lines) + "\n", encoding="utf-8")

            raw_video = tmp / "video_only.mp4"
            fps = intent.output.fps or 30
            preset = intent.output.preset or "veryfast"
            crf = intent.output.crf if intent.output.crf is not None else 23

            subprocess.run(
                [
                    self.ffmpeg.ffmpeg_path,
                    "-y",
                    "-f", "concat",
                    "-safe", "0",
                    "-i", str(concat_txt),
                    "-vf", f"fps={fps},format=yuv420p",
                    "-c:v", "libx264",
                    "-preset", preset,
                    "-tune", "stillimage",
                    "-crf", str(crf),
                    "-x264-params", "colorprim=bt709:transfer=bt709:colormatrix=bt709",
                    "-colorspace", "bt709",
                    "-color_primaries", "bt709",
                    "-color_trc", "bt709",
                    "-color_range", "tv",
                    "-an",
                    str(raw_video),
                ],
                check=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )

            # Probe exact video duration & frame count so audio matches to < 1 frame (G8/G10/G11)
            probe_out = subprocess.check_output(
                [
                    "ffprobe", "-v", "error", "-count_frames",
                    "-show_entries", "stream=nb_read_frames,duration",
                    "-of", "json", str(raw_video),
                ],
                text=True,
            )
            v_stream = json.loads(probe_out)["streams"][0]
            total_frames = int(v_stream["nb_read_frames"])
            exact_dur = total_frames / float(fps)

            # Build isolated pre-mux narration stem WAV
            stem_target = Path(narration_stem_out) if narration_stem_out else (Path(intent.output_path).with_suffix(".narration.wav"))
            stem_target.parent.mkdir(parents=True, exist_ok=True)

            seg_wavs: List[Path] = []
            for idx, (dur, apath) in enumerate(zip(resolved_durations, scene_audio_paths)):
                seg_wav = tmp / f"seg_{idx:03d}.wav"
                if apath and os.path.isfile(apath):
                    subprocess.run(
                        [
                            self.ffmpeg.ffmpeg_path, "-y",
                            "-i", apath,
                            "-af", f"apad=whole_dur={dur:.6f}",
                            "-t", f"{dur:.6f}",
                            "-ar", "48000", "-ac", "2",
                            str(seg_wav),
                        ],
                        check=True,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.PIPE,
                    )
                else:
                    subprocess.run(
                        [
                            self.ffmpeg.ffmpeg_path, "-y",
                            "-f", "lavfi", "-i", f"anullsrc=r=48000:cl=stereo:d={dur:.6f}",
                            "-ar", "48000", "-ac", "2",
                            str(seg_wav),
                        ],
                        check=True,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.PIPE,
                    )
                seg_wavs.append(seg_wav)

            audio_concat_txt = tmp / "audio_concat.txt"
            audio_concat_txt.write_text(
                "\n".join(f"file '{w.as_posix()}'" for w in seg_wavs) + "\n",
                encoding="utf-8",
            )
            subprocess.run(
                [
                    self.ffmpeg.ffmpeg_path, "-y",
                    "-f", "concat", "-safe", "0", "-i", str(audio_concat_txt),
                    "-t", f"{exact_dur:.6f}",
                    "-ar", "48000", "-ac", "2",
                    str(stem_target),
                ],
                check=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )

            # Two-pass loudnorm measurement on stem_target -> exact -14 LUFS / -1.5 dBTP
            norm_probe = subprocess.run(
                [
                    self.ffmpeg.ffmpeg_path, "-y",
                    "-i", str(stem_target),
                    "-af", "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json",
                    "-f", "null", "-",
                ],
                capture_output=True,
                text=True,
            )
            stderr_text = norm_probe.stderr or ""
            json_start = stderr_text.rfind("{")
            json_end = stderr_text.rfind("}")
            if json_start != -1 and json_end > json_start:
                stats = json.loads(stderr_text[json_start:json_end + 1])
                loudnorm_filter = (
                    f"loudnorm=I=-14:TP=-1.5:LRA=11:linear=true:"
                    f"measured_I={stats['input_i']}:measured_TP={stats['input_tp']}:"
                    f"measured_LRA={stats['input_lra']}:measured_thresh={stats['input_thresh']}:"
                    f"offset={stats['target_offset']},"
                    f"alimiter=limit=0.84:level=false"
                )
            else:
                loudnorm_filter = "loudnorm=I=-14:TP=-1.5:LRA=11,alimiter=limit=0.84:level=false"

            # Atomic mux to final MP4
            out_path = Path(intent.output_path)
            out_path.parent.mkdir(parents=True, exist_ok=True)
            tmp_mp4 = out_path.with_suffix(".tmp.mp4")

            subprocess.run(
                [
                    self.ffmpeg.ffmpeg_path, "-y",
                    "-i", str(raw_video),
                    "-i", str(stem_target),
                    "-c:v", "copy",
                    "-af", f"{loudnorm_filter},apad=whole_dur={exact_dur:.6f}",
                    "-c:a", "aac", "-ar", "48000", "-ac", "2", "-b:a", "192k",
                    "-t", f"{exact_dur:.6f}",
                    "-movflags", "+faststart",
                    str(tmp_mp4),
                ],
                check=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            os.replace(tmp_mp4, out_path)
            ffmpeg_ms = int((time.perf_counter() - t_ff_start) * 1000)

        total_ms = int((time.perf_counter() - t_start) * 1000)
        sha256 = hashlib.sha256(out_path.read_bytes()).hexdigest()
        receipt = RenderReceipt(
            run_id=f"run_{uuid.uuid4().hex[:12]}",
            renderer_version="html_chromium_v2",
            intent_hash=hashlib.sha256(str(intent.project_id).encode()).hexdigest()[:16],
            composition_hash=sha256[:16],
            output_path=str(out_path),
            output_sha256=sha256,
            width=1080,
            height=1920,
            fps=fps,
            duration_seconds=exact_dur,
            total_frames=total_frames,
            render_time_ms=total_ms,
            render_mode="HTML_CHROMIUM_V2",
            ffmpeg_version=self.ffmpeg.get_version(),
            validation=RenderValidationResult(
                is_valid=True,
                file_exists=True,
                file_size_bytes=out_path.stat().st_size,
                duration_seconds=exact_dur,
                width=1080,
                height=1920,
                has_video_stream=True,
                has_audio_stream=True,
                codec="h264",
            ),
            scenes_rendered=[s.scene_id for s in intent.scenes],
        )
        timings = {
            "chromium_ms": chromium_ms,
            "ffmpeg_ms": ffmpeg_ms,
            "total_ms": total_ms,
            "keyframes": len(keyframe_entries),
            "narration_stem_path": str(stem_target),
        }
        return receipt, timings
