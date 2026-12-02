# SF-TTS-GERMAN-BENCHMARK-PLAN

## Candidates
1. **Piper `de_DE-thorsten-high`** (CC0) — safe license, proven voice
2. **MOSS-TTS-Nano-100M** (Apache-2.0) — 0.1B params, CPU-friendly, ONNX CPU path (`infer_onnx.py` / `CPUExecutionProvider`), voice-clone architecture (needs pinned built-in preset or vetted reference WAV + `--do-sample 0` / fixed `--seed` for determinism; see `SF-TTS-MOSS-FIT.md`)

## Benchmark protocol (to execute after soak completes)
1. Generate 10 identical German sentences with each engine
2. Measure:
   - Determinism (SHA-256 of WAV across 10 runs)
   - Latency (p50/p95 on box2)
   - Audio quality (subjective MOS score, 1-5)
3. Decision criteria:
   - Determinism: must be identical (greedy/seed mode) or CAS-cacheable
   - Latency: <=15s per segment (current Kokoro baseline)
   - Quality: >=3.5 MOS

## Integration path
- Update `voice_registry.py` to add German voices
- Update `tts_api.py` to support Piper subprocess OR MOSS ONNX
- Add language routing in `create_short.py` (detect `de` -> route to German engine)
