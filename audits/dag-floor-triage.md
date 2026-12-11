# DAG floor triage — F01–F07

Date: 2026-12-11
Branch: `feat/flagship-999`
Scope: full Create Video DAG (`/api/generate-video` → F01…F07) on the local stack
(Local Codex control plane `:3000`, floors `:8101–8103`, Kokoro TTS `:8200`).

## Verdict

One end-to-end run is green: **`job_4a61f5b95fffac87` → `status: completed`,
`progress: 100`, `videoUrl: /api/media/video/job_4a61f5b95fffac87`**, delivery
`verified: true` on attempts 1.

Three floor-level defects were blocking it (F06 ×2, quota admission ×1). All three
are root-caused and fixed in the renderer/mission path, not by relaxing F06/F07
gates. The remaining risks are quota and infrastructure resilience, not correctness
of the produced artifact.

## Green run evidence

| Floor | Status | Attempt | Evidence |
|---|---|---|---|
| F01 strategy | complete | 1 | `task_f01_strategy phase=execute-complete` |
| F02 scripting | complete | 1 | `task_f02_scripting phase=execute-complete` |
| F03 asset realization | complete | 1 | `task_f03_asset_realization phase=execute-complete` |
| F04 media synthesis | complete | 1 | `data/audio/voice_kokoro_25b89e76.wav`, 159,788 B, pcm_s16le 24 kHz mono, 3.328 s — local Kokoro, no Gemini call |
| F05 timeline composition | complete | 1 | `task_f05_timeline_composition phase=execute-complete` |
| F06 rendering | complete | 1 | artifact below, verifier PASS |
| F07 verification | complete | 1 | outbox `UPLOADED`, `driveFileId 1SgAWbZa6Qhq4IYNLkd5kMU_fondSVZ8b`, `verified: true` |

F06 artifact:

- path `apps/web/data/cas_storage/58/58e258f29a5f86d50d826205b077065036fc827166b3aaddd07248e769bbca49.mp4`
- SHA-256 `58e258f29a5f86d50d826205b077065036fc827166b3aaddd07248e769bbca49`, 102,865 B
- h264 1080×1920 yuv420p, `bt709`/`bt709`/`bt709`/`tv`, `r_frame_rate 30/1`
- audio aac 48 kHz stereo, 3.333333 s, 100 frames ↔ 160,000 samples
- loudness −14.12 LUFS integrated, −3.51 dBTP true peak

`RenderArtifactVerifier` (`f06_physical_render_verifier_v2`) re-run against those exact
bytes: **PASS, 18/18 checks** — `PHYSICAL_FILE_ON_DISK`, `SHA256_BYTE_DIGEST`,
`BYTE_LENGTH_MATCH`, `FFPROBE_CONTAINER`, `G1_GEOMETRY`, `G2_EXACT_FPS`,
`G3_PIX_FMT`, `G4_COLOR_BT709`, `G5_AUDIO_FORMAT`, `G8_AV_DRIFT`, `G9_FASTSTART`,
`G10_FRAME_COUNT`, `G11_SAMPLE_EXACT`, `G6_LOUDNESS`, `G7_TRUE_PEAK`,
`G12_SAFE_AREA`, `FFPROBE_STREAM_METRIC`, `FFMPEG_DECODE_SMOKE`.

## Root causes fixed this cycle

### F06 / G12 safe-area — watermark inside a restricted band

Old brand layer drew the watermark at `(940, 1800)`. G12 found 563 high-contrast
pixels in the bottom restricted band at `t=0.20s` (`y=1811, x=989`), so every render
failed physical verification:

```
Provider provider_local_render failed physical verification:
G12 safe-area violation at t=0.20s (y=1811, x=989)   (job_20c442b35167ca78, attempts 1+2)
```

Fix: watermark origin `(864, 1500)`, size 88 px (`WATERMARK_ORIGIN`,
`WATERMARK_SIZE` in `image.py`), spec updated in `docs/design/global-brand.md` §4.
`test_safe_area_g12.py` asserts the brand layer writes **zero** pixels into the
top 160 / bottom 320 / right 120 bands across all 15 recipes.

### F06 / G6 loudness — open-loop gain against a non-linear limiter

Single-pass `loudnorm` was replaced earlier, but the replacement gain was open-loop and
the limiter clamps, so the residual error depended on content:

```
G6 loudness out of range: expected -14 +-1 LUFS, observed -15.11 → -16.01 → -16.38 → -17.26
(job_22505c80f14fa7f3, job_7e4ba9e5232ce4c8, job_a6950b89291b468d, job_4f56999e1896c9aa)
```

Two independent causes:

1. `apad`-padded tail was inside the loudness probe, inflating the reading by >2 dB
   (probe-with-tail −14.12 vs file −16.35 on the same master).
2. Gain was applied once, before a non-linear `alimiter`, so the correction was lost.

Fix: measure gain **and** limiter together, probe excludes the pad/trim tail,
closed-loop correction (max 2 iterations), `LOUDNESS_LIMIT = 0.631`.
`test_loudness_gain.py` proves closed-loop beats open-loop against a synthetic
50 %-efficiency limiter and returns `None` on unparsable JSON.

### Quota admission — failed missions leaked the lifetime slot

`TreasuryQuotaAdmission` reserved a slot per job and only F07 or user cancellation
released it. Every F06 failure therefore burned one of 5 lifetime slots
(`reserved: 5, completed: 0, isExceeded: true`), and the next request died before F01
with `QUOTA_EXCEEDED`; the follow-up request returned HTTP 429.

Fix: `OverseerControlPlane` releases the generation slot whenever
`completedDag.status !== "COMPLETED"`, next to the existing failure-manifest write.

### Renderer hang — no subprocess timeout

`LocalRenderAdapter.executeCommand` waited on the Python child process with no timer,
so a stuck render occupied the DAG node until the 300 s node timeout, and `healthCheck`
could block the same way.

Fix: per-command timeout (default 300 s, `healthCheck` 15 s), `SIGKILL` on expiry, and
single-settlement guards so `close`/`error` callbacks cannot settle twice.

### Treasury per-attempt retry key

`treasury_render_<jobId>:<attempt>` was already in place and is exercised: the runs
above entered F06 attempt 2 and executed a fresh render instead of being rejected by a
finalized idempotency key. Without the suffix, attempt 1's released reservation closed
the key and attempt 2 could never reserve.

## Open findings (priority order)

### P1 — Compute dispatch has no wake-on-dispatch

Evidence: InstaBox control plane health `000` (unreachable) during this cycle, and the
fleet provider is only usable when boxes are already awake. Dispatch currently fails
over to local render, which works but serialises throughput.

Fix: wake-on-dispatch (issue start, poll readiness with a bounded deadline), or make
dispatch asynchronous so the DAG node does not block on fleet wake-up.

### P2 — Publish floor is Drive-only, with a tenancy footgun

Evidence: this run uploaded through the **admin SYSTEM** Drive connection because the
user's Drive is not connected:

```
[DriveDeliveryAdapter] User Drive unavailable (DRIVE_NOT_CONNECTED) - falling back to admin SYSTEM connection
```

Delivery reports `verified: true`, but the artifact lands in the admin tenant's Drive,
not the user's. Silent cross-tenant delivery is worse than a visible deferral.

Fix: treat a missing user Drive as `DEFERRED` (retry when the connection exists) rather
than falling back to the admin account by default; keep the admin fallback behind an
explicit operator flag.

### P3 — LLM quota pressure, fallback already present

Evidence: Gemini TTS returned HTTP 429 and one `/api/generate-video` request answered
`429` (that one was quota admission, already fixed above). Cross-provider fallback is
**not** missing: `IntelligentRouter.routeExecute` already iterates the sorted candidate
list and releases the failed reservation, and the logs show it walk
`gemini-2.5-flash` → `llama-3.3-70b-versatile` → `llama-3.3-70b-instruct` on the same
capability.

Remaining gap: there is no proactive per-provider rate limit, so a burst spends
attempts and latency discovering the 429 instead of avoiding it, and provider health
back-off is in-memory per process.

Fix when it bites: a small per-provider token bucket (requests/min) consulted before
candidate execution, plus persisting `health.errorRate` state. Not implemented now —
no evidence this cycle that it, rather than quota admission, caused the failures.

## Not part of this triage

198 failing tests across 103 files (treasury, policy-snapshot, YouTube publish policy,
staging runtime, e2e timeouts) are pre-existing and independent of these fixes; they are
tracked in `backlog/tasks/task-17 - Pre-existing-Test-Failure-Triage.md`. Kokoro was not
blocked on them.

## Verification commands

```
python -m pytest packages/factoryos-render/tests -q          # 39 passed
npx tsc --noEmit                                             # clean
npm run okf:authority                                        # 31/31 passed
```
