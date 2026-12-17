# ADR: Render cost — keep static-layers + ffmpeg, do not adopt per-frame browser rendering

Status: Accepted
Date: 2026-12-14

## Decision

Keep the static-layers + ffmpeg render path (zoompan / xfade / overlay / ass).
Do **not** install a browser renderer or adopt HyperFrames while render is not
the bottleneck.

## Measured evidence (this worker node)

- Static-layers ffmpeg render, 1080×1920 @ 30 fps, 30 s (900 frames), with
  `zoompan + overlay + ass`:
  **7,748 ms wall → 116.16 fps**, valid 30.000 s output
  (`bench_static30.mp4`, sha256 `5BA6F5E9825037C9E0D060629DB456BE4618C2598CB6355007E8C97E6D1BD420`).
- Kokoro TTS at ~60 s narration: **33.78 s wall** (51.81 s audio) — the TTS stage
  dominates the 30 s short's wall-clock far more than the ~7.7 s render.

## Rationale

Render (≈7.7 s) is an order of magnitude cheaper than the TTS stage (≈33.8 s at
60 s narration). Replacing the fast ffmpeg compositor with per-frame browser
rendering cannot move end-to-end latency while TTS dominates; it only adds a new
heavy runtime and per-frame cost.

## Revisit condition

Revisit only when a specific, named visual effect is required that ffmpeg
filters and Lottie cannot produce. At that point, measure the browser path
(frames/sec and 30 s wall-clock) on the worker node first, and compare against
the 116.16 fps static-layers baseline above.