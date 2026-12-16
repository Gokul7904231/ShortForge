"""
High-Level Python API for FactoryOS Render Engine.
"""

from typing import Optional, Dict, Any
from .engine.renderer import Renderer
from .backends.html_chromium import HtmlChromiumBackend
from .contracts.render_intent import RenderIntent
from .contracts.receipt import RenderReceipt
from .diagnostics.doctor import SystemDoctor


def _should_use_html_chromium(intent: RenderIntent, backend: Optional[str]) -> bool:
    if backend == "pillow":
        return False
    if backend == "html_chromium":
        return True
    if str(getattr(intent, "render_mode", "")).upper() in ("HTML_CHROMIUM", "HTML_CHROMIUM_V2", "LOCAL_BROWSER"):
        return True
    return any(
        tid in ("facts.editorial.v2", "history.editorial.v2", "quiz.universal.cinematic.v2")
        or "v2" in tid
        or "cinematic" in tid
        for tid in (str(s.template_id or "").lower() for s in intent.scenes)
    )


def render(
    intent: RenderIntent,
    ffmpeg_path: Optional[str] = None,
    backend: Optional[str] = None,
) -> RenderReceipt:
    if _should_use_html_chromium(intent, backend):
        receipt, _timings = HtmlChromiumBackend(ffmpeg_path).render(intent)
        return receipt
    renderer = Renderer(ffmpeg_path)
    return renderer.render(intent)

def doctor(ffmpeg_path: Optional[str] = None) -> Dict[str, Any]:
    doc = SystemDoctor(ffmpeg_path)
    return doc.run_diagnostics()
