# ADR: Piper is the worker-default TTS; Kokoro parallel deferred

Status: Accepted
Date: 2026-12-14

## Decision

Piper (`en_US-lessac-medium`) is the default TTS engine on the worker node.
Kokoro is **not** deployed to the worker. This is decided on measured latency,
RAM, and fit-to-budget — **not** perceptual quality.

## Measured evidence

Same node, same narration script:

| Engine | Cold load | Warm synth (30 s / 60 s audio) | Warm ratio | Peak RSS |
|---|---|---|---|---|
| Piper lessac-medium | 4.52 s | 30 s: 2.15 → 1.91 s; 60 s: 4.20 → 4.24 s | 0.08–0.10 | 381 MB |
| Kokoro af_heart | (service) | 60 s single ≈ 33.8–43.1 s | 0.65–0.83 | 845 MB (peak during synthesis) |

Kokoro parallel chunking (this **laptop**, 12 cores): n=2 1.55×, n=4 1.93×,
n=12 2.25× versus single-call.

## Caveats (explicit)

- The parallel-speedup figures are **laptop-only (12 cores)**. The target worker
  is ~2 vCore; **2-vCore behaviour is UNMEASURED**. The laptop speedup must not
  be transferred to that node.
- Perceptual quality is **UNMEASURED**. Latency/RAM do not establish a quality
  verdict; a human listening A/B of Piper vs Kokoro is required.

## Revisit condition

Revisit Kokoro-on-worker only if the human listening A/B **rejects** Piper, or if
a 2-vCore measurement shows Kokoro parallel (§ above) beats single-call there and
fits the content-phase budget.