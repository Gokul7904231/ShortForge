## Requirements

### Requirement: GOP-Aligned Scene Sharding and Lossless Concat
`services/sf-go/internal/sharding/` MUST encode scene shards with an identical deterministic profile (`yuv420p`, closed GOP aligned to scene cuts, identical SPS/PPS, CFR `30fps`, `48kHz` stereo AAC) so `ffmpeg -f concat -c copy -movflags +faststart` merges 6–8 shards with zero video re-encoding and `<30ms` A/V sync drift.

#### Scenario: 6-shard lossless concat preserves sync
- **GIVEN** 6 GOP-aligned scene shards encoded with identical SPS/PPS
- **WHEN** `Concat` merges them via `-f concat -c copy -movflags +faststart`
- **THEN** output passes `ffprobe` with A/V sync drift `<30ms` and falls back to single-pass PCM/AAC remux only if boundary clicks are detected
