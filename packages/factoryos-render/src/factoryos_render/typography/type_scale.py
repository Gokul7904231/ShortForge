"""Type scale with a hard minimum, and non-truncating overflow strategies.

Nothing here ever cuts text. A word too long for the budget raises
``NeedsRewriteError`` so the caller reflows, paginates, splits the beat, or
rewrites to a character budget instead of shipping a truncated word.
"""
from __future__ import annotations

from typing import List, Sequence


class NeedsRewriteError(ValueError):
    """A word cannot fit the budget; rewrite instead of truncating."""


def build_type_scale(
    base_px: int = 16,
    ratio: float = 1.25,
    steps: int = 6,
    min_px: int = 12,
) -> List[int]:
    """Geometric type scale, clamped to ``min_px`` and kept strictly increasing."""
    sizes: List[int] = []
    value = float(base_px)
    for _ in range(max(1, steps)):
        sizes.append(int(round(value)))
        value *= ratio
    out: List[int] = []
    for size in sizes:
        size = max(min_px, size)
        if out and size <= out[-1]:
            size = out[-1] + 1
        out.append(size)
    return out


def paginate_words(words: Sequence[str], max_chars: int) -> List[List[str]]:
    """Split words into pages of at most ``max_chars`` without truncating."""
    if max_chars < 1:
        raise ValueError("max_chars must be >= 1")
    pages: List[List[str]] = []
    current: List[str] = []
    length = 0
    for word in words:
        if len(word) > max_chars:
            raise NeedsRewriteError(
                f"Word {word!r} exceeds {max_chars} chars; rewrite, do not truncate."
            )
        add = len(word) + (1 if current else 0)
        if current and length + add > max_chars:
            pages.append(current)
            current = [word]
            length = len(word)
        else:
            current.append(word)
            length += add
    if current:
        pages.append(current)
    return pages