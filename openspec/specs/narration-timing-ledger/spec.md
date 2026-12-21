## Requirements

### Requirement: Audio-Clock-First Measured Duration
The pipeline MUST derive every scene and quiz-question timestamp from physical audio duration measured via `ffprobe` (`durationSource: "PHYSICAL_FFPROBE"`) stored in `NarrationTimingLedger`. Deterministic timing invariants MUST NOT fall back to `wordCount / 2.5` or simulated RTF estimates.

#### Scenario: Missing or unmeasured TTS duration fails closed
- **GIVEN** `GeminiTTSProvider`, `edge.ts`, or `supertonic.ts` fails to produce measurable audio or `ffprobe` is unavailable
- **WHEN** `VoiceFabric` attempts to build `NarrationTimingLedger`
- **THEN** synthesis fails closed with `FFPROBE_MISSING` or `FFPROBE_FAILED`
- **AND** no estimated `wordCount / 2.5` duration is emitted to `TemporalCompiler`

#### Scenario: Discrete quiz segment timing and calibration
- **GIVEN** a 6-question quiz script
- **WHEN** `VoiceFabric` synthesizes narration
- **THEN** it produces discrete segments `scene0_hook.wav`, `q{i}_stem_and_options.wav`, `q{i}_reveal.wav`, `q{i}_explanation.wav`, and `scene_final_outro_cta.wav`
- **AND** applies VAD silence trimming (leading `>50ms -> 0ms`, trailing `>100ms -> 100ms`, internal `>350ms -> 140ms`), `-14 LUFS` normalization, and `250ms` tail padding

#### Scenario: Audible TTS provider priority and failover
- **GIVEN** `KOKORO_TTS_URL` is configured and passes health check
- **WHEN** `VoiceFabric` selects a TTS provider
- **THEN** `KOKORO` is attempted before rate-limited Gemini `Chirp3-HD` (non-SSML safe `VoiceCalibrationProfile`) and `EDGE`
- **AND** if all audible providers fail, the job fails explicitly with zero silent WAV fallback
