"""Word-level caption timing and ASS karaoke rendering."""

from .ass_karaoke import Cue, build_ass, group_words_into_cues
from .burn import (
    LibassUnavailableError,
    ass_filter,
    ensure_libass,
    escape_filter_path,
    ffmpeg_has_libass,
    subtitle_filter_args,
)
from .word_timing import (
    AlignmentError,
    WordTiming,
    assert_words_cover_text,
    words_from_alignment,
    words_from_edge_tts_boundaries,
)

__all__ = [
    "AlignmentError",
    "Cue",
    "LibassUnavailableError",
    "WordTiming",
    "assert_words_cover_text",
    "ass_filter",
    "build_ass",
    "ensure_libass",
    "escape_filter_path",
    "ffmpeg_has_libass",
    "group_words_into_cues",
    "subtitle_filter_args",
    "words_from_alignment",
    "words_from_edge_tts_boundaries",
]