## Requirements

### Requirement: Overlapped Streaming Critical Path Budget
The media compiler pipeline MUST model overlapped stages (F01/F02 early Scene 1 emit, F04 parallel TTS with native word timestamps, F03 3-tier asset resolver, F05/F06 6–8 parallel shards, lossless concat, F07 Ed25519 receipt) targeting `<10s` end-to-end on warm GPU shards (`nvenc_v1`), with an honest documented CPU tier (`x264_fast_v1`).

#### Scenario: No word-count duration guessing in critical path
- **GIVEN** F04 audio synthesis output
- **WHEN** passed into F05/F06
- **THEN** native measured timestamps are used with zero `word_count / 2.5` estimates
