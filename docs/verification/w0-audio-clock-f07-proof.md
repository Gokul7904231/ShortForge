# Wave 0 Proof Report: `sf-w0-reentry-audio-clock-truth`

- **Branch / Worktree:** `feat/w0-reentry-audio-clock-truth` @ `C:/dev/SF-w0-audio-clock` (cut from `main` `5babbcda`)
- **Date:** 2026-12-21
- **Status:** PARTIAL — Deterministic Phase 0–3 hardening applied; live unmocked E2E render proof (`T4.2`) blocked pending live TTS/B2/`CRON_SECRET` credentials (zero mocked MP4s generated).

## Phase 0 — Read-Only Verify Gates (`main` `5babbcda`)

| Gate | Target | Result |
| :--- | :--- | :--- |
| **T0.1** | `SchedulerService.ts`, `api/scheduler/route.ts`, `api/generate-video/route.ts` | **PASS (already fixed on `main`):** `resolveTimezone`, IANA wall-clock conversion, `DAILY`/`WEEKLY` + `daysOfWeek`, `401` unauth distinction, `PATCH` handler, and `authenticateSchedulerCall` all present. Not redone. |
| **T0.2** | `e3b0c442` empty-hash occurrences | **PASS (all rejection sentinels):** `F07ReleaseGuardian.ts:128,129,135`, `RenderArtifactVerifier.ts:104,155`, `ContentAddressedStore.ts:15,138,220,225`, `WorkerProtocol.ts:159,162` all reject empty hashes. |
| **T0.3** | `publish/queue/route.ts`, `instabox/callback/route.ts`, `basic_render_api.py`, `basic_render_worker.py` | **FOUND GAP:** `publish/queue` is already fail-closed (`403 NO_VALID_F07_RELEASE_AUTHORIZATION`), `instabox/callback` supports per-worker secret, but `services/rendering-engine/basic_render_worker.py:38` still defaulted to `"factoryos_basic_secret_default"`. **FIXED.** |
| **T0.4** | `VerificationEngine.ts` | **PASS:** Runs real `ffprobe` (`lines 269-284`) and `ffmpeg -v error -i filePath -f null -` decode smoke (`lines 327-335`). |
| **T0.5** | `*_v2.html` template locations | **FOUND GAP:** All 6 exist in `packages/factoryos-render/src/factoryos_render/backends/templates/`, but `services/instabox-agent/packages/factoryos-render/src/factoryos_render/backends/templates/` only had `editorial_v2.html` and `quiz_v2.html`. **SYNCED all 4 missing (`code_v2.html`, `guess_flag_v2.html`, `guess_logo_v2.html`, `psychology_v2.html`).** |

## Changes Applied in Wave 0

1. `services/rendering-engine/basic_render_worker.py:38` — Removed hardcoded `"factoryos_basic_secret_default"` fallback; reads `RENDER_WORKER_SECRET` / `INTERNAL_API_SECRET_KEY` or `""`.
2. `services/rendering-engine/basic_render_api.py:73` — Fail closed when `RENDER_WORKER_SECRET` is empty.
3. `apps/web/factoryos/core/voice/GeminiTTSProvider.ts:319-325` — Removed `wordCount / 2.5` fallback for non-PCM responses; throws `UNMEASURED_DURATION`.
4. `apps/web/lib/voice/providers/edge.ts:109-111` — Removed `createSyntheticWavBuffer(estimatedDuration)` (`wordCount / 2.5 / speed`); throws `LIVE_PROVIDER_REQUIRED`.
5. `services/instabox-agent/packages/factoryos-render/src/factoryos_render/backends/templates/` — Synced `code_v2.html`, `guess_flag_v2.html`, `guess_logo_v2.html`, `psychology_v2.html` for parity with canonical `packages/factoryos-render/`.
6. `infra/systemd/shortforge-scheduler.timer` & `infra/systemd/shortforge-scheduler.service` — Added `box1` 60s loopback cron trigger spec (`apps/web/vercel.json` left untouched).

## Preserved Untouched

- `quiz.universal.glass.v1`, `apps/web/vercel.json`, `apps/web/app/page.js`, `apps/web/app/landing/*`, `apps/web/components/landing/*`, `apps/web/app/login/*`.
- All sibling worktrees including `liquid_glass_stage2a` (`4b32ef7f`) and all 9 git stashes.

## Blocked / Pending Operator Environment (`T4.2` Live Proof)

- Two unmocked 6-question Quiz Shorts (Geography + Science) and the live `GET /api/cron/scheduler` run require live runtime env vars on `box1` / local runner:
  - `CRON_SECRET`, `INTERNAL_API_SECRET_KEY`, `RENDER_WORKER_SECRET`
  - Reachable `KOKORO_TTS_URL` (or live `GEMINI_API_KEY`)
  - Live B2 credentials for 6 distinct topic-verified backgrounds
- No fake or synthetic MP4 artifacts were created.

## Deterministic Follow-Up Fixes & Verification (2026-12-21)

- `apps/web/lib/voice/providers/supertonic.ts:64-66` — Removed simulated RTF benchmark (`duration / 2500`); throws `UNMEASURED_DURATION`.
- `packages/factoryos-render/src/factoryos_render/components/registry.py` + synced `services/instabox-agent/packages/factoryos-render/src/factoryos_render/components/registry.py` — Added `STAGE_CARD_EXCLUSIVE_PAIR` and `assert_no_duplicate_stage_card()`, disambiguated `sf.quiz.persistent_glass_stage`.
- `apps/web/factoryos/core/templates/components/ShortForgeComponentRegistry.ts` — Added `STAGE_CARD_EXCLUSIVE_PAIR` and `assertNoDuplicateStageCard()`, disambiguated `sf.quiz.persistent_glass_stage`.
- `apps/web/tests/w0-audio-clock-truth.test.ts` — Added 3 unit tests covering alias disambiguation, `EdgeProvider` fail-closed, and `SupertonicProvider.benchmark()` fail-closed.
- Confirmed `0` active `wordCount / 2.5` or `duration / 2500` fallbacks in `apps/web/factoryos/core/voice` and `apps/web/lib/voice`.
- Confirmed `0` `Object.assign(sharedScope` clobbers in `OverseerControlPlane.ts`.

### Command Results

| Command | Exit Code | Details |
| :--- | :---: | :--- |
| `vitest run tests/w0-audio-clock-truth.test.ts tests/safe-sqlite-fail-closed.test.ts tests/safe-sqlite-call-site-audit.test.ts` | `0` | **3/3 files passed, 23/23 tests passed** (`673ms`) |
| `npm --prefix apps/web run factoryos:typecheck` | `0` | Clean |
| `npm --prefix apps/web run okf:authority` | `0` | **1/1 file passed, 31/31 tests passed** (`520ms`) |
| `npm --prefix apps/web run typecheck` | `2` | Pre-existing sibling `node_modules` delta only (`better-auth` missing from `browser_automation_plan/apps/web/node_modules` for `lib/auth-client.ts:1` and `lib/auth.ts:1`). **0 errors in Wave 0 files.** |
| `npm --prefix apps/web test` / `npm --prefix apps/web run build` | *Skipped* | Skipped due to missing local `apps/web/node_modules` (`better-auth` delta). |

## Wave 0 Close-Out (2026-12-21)

- **Closed `T2.1` (`OverseerControlPlane.ts:1583-1595`):** Added fail-closed guard refusing to advance `F03 -> F05/F06` when `physicalMediaProduced` is false (`F03_PLAN_ONLY_REJECTED`).
- **Deferred honestly (`DEFERRED_TO_W1_W2`):**
  - `T1.2` (`VoiceFabric` multi-provider audible failover / calibration pipeline)
  - `T4.2` (live operator-env unmocked 2×6-question Quiz Shorts + live `GET /api/cron/scheduler` MP4 proof)
- **Final Verification:**
  - `vitest run tests/w0-audio-clock-truth.test.ts`: **exit `0` (`4/4` tests passed)**
  - `npm --prefix apps/web run factoryos:typecheck`: **exit `0`**
- **OpenSpec Archive:** `openspec/changes/archive/2026-12-21-sf-w0-reentry-audio-clock-truth/` (5 delta specs synced to `openspec/specs/`).
