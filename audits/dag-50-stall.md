# DAG "50 % stall" — reproduction, root cause, and fixes

Date: 2026-12-11
Branch: `feat/flagship-999`
Environment: local `next dev` on `:3000`, Python floors F01/F02/F03 on `:8101`–`:8103`,
Kokoro TTS on `:8200`, in-memory Firestore mock, real Google Drive delivery.

## 1. What was reported

Admin runs a Create Video job; the DAG appears to freeze around 50 % and the
video never arrives.

## 2. Reproduction

Five end-to-end jobs were submitted as the admin session
(`POST /api/generate-video`, then `GET /api/job-status/<id>` every 2 s).

| # | Topic | POST wall time | Outcome | `progress` seen by the UI |
|---|-------|----------------|---------|---------------------------|
| 1 | Krakatoa, 1883 | 166 s | `failed` (F06 G12) | `null` for the whole run |
| 2 | Molasses Flood, 1919 | 146 s | `failed` (F06 G12) | `null` for the whole run |
| 3 | Dancing Plague, 1518 | 154 s | `completed` 100 % | `null` → `100` only at the end |
| 4 | Emu War, 1932 | 298 s (202) | `completed` 100 % | `null` for the whole run |
| 5 | Tanganyika Laughter, 1962 | see §6 | see §6 | see §6 |

Runs 1–3 were made before the async change, runs 4–5 after it.

### The freeze is not a single floor

Per-floor order in run 4 (`run=run_65859feb47c1`, log evidence):

```
F01 strategy      execute-start → execute-complete
F02 scripting     execute-start → execute-complete
F03 assets        execute-start ─┐ (parallel)
F04 media         execute-start ─┴→ F03 complete → F04 complete
F05 timeline      execute-start → execute-complete
F06 rendering     execute-start → [RenderFabric] Routing job … provider "provider_local_render"
                                   [RENDER_PROGRESS] Rendering scene 1/1
                                   [RENDER_PROGRESS] Composing final video stream
                                   execute-complete
F07 verification  execute-start → DriveDeliveryAdapter upload → execute-complete
```

Every floor reached `execute-complete`. Nothing hung on a floor. The observable
freeze is the **whole request**: between `POST` and the final poll the client had
no state to show, because (a) the HTTP response was held until the DAG ended and
(b) the job manifest carried no `progress` field at all.

`GET /api/job-status/<id>` reads `job.progress ?? (completed ? 100 : null)`
(`app/api/job-status/[id]/route.ts:49`). In all five runs it returned
`"progress":null` for the entire DAG, then `100`. There is no code path in the
UI that synthesises 50 %: `QuickGenerateOverlay.tsx:1714` deliberately renders an
indeterminate bar when `progress` is `null` ("Real progress only … never fake
45s"), and the legacy `RenderQueueProcessor.ts:88` `?? 50.0` map is disabled at
boot (`ServiceRegistryInit: FactoryOS is authoritative; legacy RenderQueueProcessor
disabled`). So the operator-visible "stuck at 50 %" is the *absence of progress*,
not a wrong number: the bar can never advance between 0 and 100.

## 3. Root causes

| # | Root cause | Evidence | Status |
|---|------------|----------|--------|
| R1 | `POST /api/generate-video` awaited `controller.startMission`, i.e. the entire F01–F07 DAG inside the request. Nothing is observable until the DAG ends; on a serverless runtime the request is capped well below the DAG duration. | `route.ts:682` `await controller.startMission(...)`; POST measured 146–298 s, DAG 119 s. | **fixed** |
| R2 | Mission progress was persisted on the mission only. The job manifest (what `/api/job-status` returns) never received a percent, so the UI had nothing to display. A first fix wrote the mission's own counter, which only ever reached 5/7 (F06/F07 do not increment it) and reported 71 % on a finished job. | `MissionManager.updateProgress` wrote `m.progress`; `job-status` reads the manifest doc; observed ladder `0 → 29 → 43 → 71 → completed`. | **fixed** (progress now comes from the DAG node count) |
| R3 | F06 G12 safe-area rejection of *real* content: card/panel outlines were drawn to `width - 80`, inside the 120 px right platform band, so attempt 1 and 2 both failed and the job ended `failed` — the user sees a stall followed by a silent failure. | `G12 safe-area violation at t=0.20s (y=720, x=980)`; `image.py` `right_margin = self.width - 80`. | **fixed** |
| R4 | The Gemini fallback used a retired model id, so every failover from Groq was a guaranteed 404 and the only working provider was Groq, throttled to 1000 OTPM. This alone accounted for ~5 min of the POST latency in run 4. | `[BaseProviderPlugin] [google] Attempt 1 failed: models/gemini-1.5-flash is not found for API version v1beta`; hundreds of `groq … OTPM: Limit 1000` retries. | **fixed** (model ids) |
| R5 | Vercel has a read-only filesystem and a per-invocation time limit; the render/CAS/state path still assumes a writable host. | No `.vercel/project.json`, no linked deployment, no deploy URL in the repo — **could not be reproduced or observed**. | **blocked** |
| R6 | InstaBox control plane (`INSTABOX_CONTROL_PLANE_URL`) was unreachable, so wake-on-dispatch and box1 hand-off could not be exercised. | `GET https://3000-agq3mvsv7rj7orgrsuc3v2zwea.instabox.tech/...` → health `000`. | **blocked** |

## 4. Fixes

### R1 + R2 — async dispatch with real progress

- `apps/web/app/api/generate-video/route.ts`: the mission is dispatched without
  blocking the response; the endpoint answers **202** with `jobId`/`missionId`.
  A rejected dispatch writes `status:"failed"` + reason and releases the
  generation slot (no quota leak).
- `apps/web/factoryos/core/overseer/TaskDAGPlanner.ts`: `executeDAG` takes an
  `onProgress(completed, total)` callback and fires it on every settled node.
- `apps/web/factoryos/core/overseer/OverseerControlPlane.ts`: wires that
  callback to the job manifest, so `/api/job-status` serves a real percent.
  The mission's own counter is not used: it only ever reported 5/7 because
  F06 and F07 do not increment it, and it made a finished job read `71`.
- `apps/web/app/api/job-status/[id]/route.ts`: `completed ⇒ 100`, so a stale
  percent can never outrank a finished job.
- `apps/web/lib/jobs-history.ts`: `VideoJob.progress?: number`.
- Test: `factoryos/tests/dag-progress-callback.test.ts` (0/3 → 3/3, monotonic).

### R3 — G12 content safe area

- `packages/factoryos-render/src/factoryos_render/backends/image.py`: content
  margins now honour `SAFE_RIGHT_PX = 120`; card bottoms clamp to
  `1920 - 320 - 40`; captions auto-fit (48→28 px) and stop above the brand layer.
- `engine/scene_engine.py`: `FRAME_LAYOUT_VERSION` in the scene hash so cached
  clips rendered with the old layout are not replayed.
- `tests/test_safe_area_g12.py`: parametrised over all 15 shot recipes × 3
  progress points, mirroring `RenderArtifactVerifier.verifySafeArea`
  (luma edge ≥ 80 in the top 160 / bottom 320 / right 120 bands).

### R4 — LLM fallback

- `apps/web/ai/providers/google.ts` and `apps/web/ai/providers/gemini.ts`:
  default model `gemini-1.5-flash` → `gemini-2.5-flash` (the id the router already
  benchmarks successfully). The retired id made the cross-provider fallback a
  no-op.

## 5. Gates

| Gate | Result |
|------|--------|
| `python -m pytest packages/factoryos-render/tests -q` | 84 passed |
| `npx vitest run factoryos/tests/mission-progress-manifest.test.ts` | 2 passed |
| `npx tsc --noEmit` (apps/web) | clean |
| `npm run okf:authority` | 31/31 |

Pre-existing unrelated failures (budget/watchdog suites, treasury, staging
runtime; tracked in `backlog/tasks/task-17`) were not touched. The suites in the
touched area (`mission-hardened-lifecycle`, `phase11-mission-replanning`) fail on
budget-policy assertions whose code paths contain no job scope, so the new
manifest write is not executed there.

## 6. Verification run

`job_712a485f90478ae2` — The Great Stink of London, admin session, `FAST_QUIZ`.

| Signal | Value |
|--------|-------|
| `POST /api/generate-video` | 327 s → **202** + `jobId` (the wait is the synchronous content pipeline, see §7) |
| DAG wall time | 80 s (t=327 s → t=407 s), `run=run_fe6853b7a46d` |
| Progress ladder seen by the client | `0 → 14 → 43 → 71 → 100` (0/7, 1/7, 3/7, 5/7, 7/7) |
| Final state | `status:"completed"`, `progress:100`, `videoUrl:/api/media/video/job_712a485f90478ae2` |
| Floors | F01 → F02 → (F03 ∥ F04) → F05 → F06 → F07, all `execute-complete` at attempt 1 |
| Artifact | `dd28b7037ef43eb0647d50110ef1a22eb51cbd3d57ebe7985066d48ccb09f1a0.mp4`, 1 299 293 B |
| Media | h264 1080×1920 yuv420p bt709, 30 fps, 817 frames, 27.23 s; AAC 48 kHz stereo, 1278 packets |
| Loudness (G6) | −14.20 LUFS integrated, −3.34 dBTP |
| Delivery | Drive `UPLOADED`, `verified:true`, file `1JodeQbxQBvyK4Pztmif2h2Iq3OOtoa9j` |
| F06/F07 gates | The render was accepted at attempt 1 (no G12 repair, no F06 retry) |

Previous full-length run for comparison (same gates, before the progress work):
`job_22c8abb0658db020`, 47.17 s / 1415 frames, `b5d63ee6…`, −14.21 LUFS / −3.28 dBTP,
Drive upload verified.

Before / after for the reported symptom:

| | Before | After |
|---|---|---|
| `POST` response | 146–327 s, no id until the DAG ended | 202 + id as soon as admission is reserved |
| Observed `progress` | `null` for the whole DAG | `0 → 14 → 43 → 71 → 100`, monotonic |
| Final `progress` | `100` (synthesised) or `71` (mission counter) | `100` |
| F06 G12 | rejected real content in the right band → job failed | accepted at attempt 1 |

## 7. Still open

- **Pre-dispatch latency** — the 202 is honest about the DAG but the content
  pipeline that runs before it (`scriptAgent` → `validateContent` →
  `autoRefinePipeline`) is still synchronous and took **327 s** on this run,
  almost all of it Groq OTPM backoff. The Gemini fallback is now healthy
  (`c0a2e281`), which removes the 404 half of the problem, but a bounded LLM
  budget per request is still missing.
- **R5 Vercel write path** — needs a deployment to observe; static audit shows
  the stateful writes still target the local FS. Requires the box1/B2/Firestore
  routing decision.
- **R6 InstaBox wake-on-dispatch** — no sanctioned wake endpoint exists in the
  repo (`grep -i wake` → only a hand-off note) and the control plane does not
  answer, so a bounded wake + reachability probe cannot be validated.
- **Multi-scene** — every local job renders `1/1` scenes: the F02 runtime
  (`FLOOR02_RUNTIME_URL`) collapses `history.timeline.v1` to a single scene. Scene
  count is therefore not yet under test; the 47 s / 1415-frame render is.
