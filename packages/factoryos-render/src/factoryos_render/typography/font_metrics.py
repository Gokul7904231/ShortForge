"""Real font metrics for typography layout.

Metrics are supplied as a ``measure(text) -> px`` callable so the layout code is
independent of the font backend. ``pillow_font_metrics`` adapts a Pillow
FreeType font (``ImageFont.truetype``), whose ``getlength`` returns width in
pixels — real glyph advances, not a character-count heuristic.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, List, Sequence


@dataclass(frozen=True)
class FontMetrics:
    measure: Callable[[str], float]

    def text_width(self, text: str) -> float:
        return float(self.measure(text))

    def word_widths(self, words: Sequence[str]) -> List[float]:
        return [self.text_width(w) for w in words]


def pillow_font_metrics(font) -> FontMetrics:
    """Adapt a Pillow FreeTypeFont (``font.getlength``) to FontMetrics."""
    if not hasattr(font, "getlength"):
        raise TypeError("Font object must provide getlength(text) for real metrics.")
    return FontMetrics(measure=lambda text: float(font.getlength(text)))