## Requirements

### Requirement: Zero-Disk FFmpeg 8.1 Raw Frame Pipe
`crates/sf-compositor/` MUST pipe raw frames directly into FFmpeg 8.1 over `stdin` (no disk PNG churn) with dual encoder-profile tagging (`nvenc_v1` vs `x264_fast_v1`).

#### Scenario: Stdin pipe produces valid 1080x1920 H.264 MP4 without temp PNGs
- **GIVEN** raw frames piped directly to FFmpeg 8.1
- **WHEN** encoding finishes
- **THEN** the output MP4 passes `ffprobe` (`1080x1920`, `30fps`, `h264`) with zero intermediate PNG files written
