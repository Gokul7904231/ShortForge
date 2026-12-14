"""Optimal (Knuth-Plass style) line breaking.

Rather than greedily filling each line, this minimizes the total squared slack
across all non-final lines via dynamic programming, so a slightly shorter early
line can produce far better later lines. The final line is ragged-right (no
stretch penalty). Whitespace is a single glue of ``space_width`` pixels.
"""
from __future__ import annotations

from typing import List, Sequence

OVERFULL_PENALTY = 1_000_000.0


def _line_penalty(natural_width: float, line_width: float, is_last: bool) -> float:
    if natural_width > line_width:
        overflow = natural_width - line_width
        return overflow * overflow + OVERFULL_PENALTY
    if is_last:
        return 0.0
    slack = line_width - natural_width
    return slack * slack


def break_lines(
    word_widths: Sequence[float],
    line_width: float,
    space_width: float = 8.0,
) -> List[List[int]]:
    """Return word index groups, one per line, minimizing total squared slack."""
    count = len(word_widths)
    if count == 0:
        return []

    # prefix[i] = sum of widths of words[0:i]
    prefix = [0.0] * (count + 1)
    for i, w in enumerate(word_widths):
        prefix[i + 1] = prefix[i] + w

    def natural(i: int, j: int) -> float:
        # words i..j-1
        return prefix[j] - prefix[i] + space_width * (j - i - 1)

    best = [float("inf")] * (count + 1)
    prev = [0] * (count + 1)
    best[0] = 0.0

    for j in range(1, count + 1):
        is_last = j == count
        for i in range(j):
            candidate = best[i] + _line_penalty(natural(i, j), line_width, is_last)
            if candidate < best[j] - 1e-9:
                best[j] = candidate
                prev[j] = i

    lines: List[List[int]] = []
    j = count
    while j > 0:
        i = prev[j]
        lines.append(list(range(i, j)))
        j = i
    lines.reverse()
    return lines


def greedy_lines(
    word_widths: Sequence[float],
    line_width: float,
    space_width: float = 8.0,
) -> List[List[int]]:
    """Greedy wrap, kept for comparison in tests (not used for layout)."""
    lines: List[List[int]] = []
    current: List[int] = []
    width = 0.0
    for idx, w in enumerate(word_widths):
        add = w + (space_width if current else 0.0)
        if current and width + add > line_width:
            lines.append(current)
            current = [idx]
            width = w
        else:
            current.append(idx)
            width += add
    if current:
        lines.append(current)
    return lines


def total_slack(lines: Sequence[Sequence[int]], word_widths: Sequence[float], line_width: float, space_width: float = 8.0) -> float:
    total = 0.0
    for line_no, line in enumerate(lines):
        natural = sum(word_widths[i] for i in line) + space_width * (len(line) - 1)
        if line_no == len(lines) - 1:
            continue
        slack = line_width - natural
        total += slack * slack if slack >= 0 else (slack * slack) + OVERFULL_PENALTY
    return total