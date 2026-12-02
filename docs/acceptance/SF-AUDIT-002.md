# SF-AUDIT-002

**STATUS:** VERIFIED  
**WORKTREE:** `C:\dev\SF-audit` · branch `audit/repo-hygiene-2026-12-02`  
**ISOLATION:** No forbidden path touched. Files written (only in `C:\dev\SF-audit`):
- `README.md`
- `docs/RUNBOOK.md`
- `docs/acceptance/SF-TTS-LICENSE-MATRIX.md`
- `docs/acceptance/SF-AUDIT-002.md`

---

## TASK A: True Repo-Wide Unpushed Count = `6`

Measured in `C:\dev\ShortForge` via `git log --branches --not --remotes --oneline | Measure-Object -Line` → **`6`** (not 772; `origin/main..--branches` = 261, `target/main..--branches` = 307).

### Branch Table (No Upstream or Unpushed / Diverged vs Upstream)

| Branch | Upstream | Unpushed vs all remotes | Ahead upstream | Oldest unpushed date | Contains unique work? |
|---|---|---|---|---|---|
| `feat/flagship-999` | `origin/feat/flagship-999` | **4** | 4 | `2026-12-02 09:30:17 +0530` | **Yes** (Agent 1 active soak: `658adc3c`, `ea194621`, `15680b68`, +1) |
| `feat/wave8-adaptive-intelligence-fabric` | *(none)* | **1** | — | `2026-10-31 15:07:04 +0530` | **Yes** (`e36793b6`: Wave 8 adaptive intelligence) |
| `unwanted` | *(none)* | **1** | — | `2026-09-22 09:55:49 +0530` | **Yes** (`9cf6914c`: archive backup of legacy/ghost trees) |
| `feat/editor-feature-lowering-release-20261005` | `origin/feat/editor-feature-lowering-release-20261005` | 0 | 3 | — | On another remote ref; diverged from own upstream |
| `feat/job-targeted-render-claims-20261017` | `shortforge/main` | 0 | 1 | — | On another remote ref; 1 ahead of `shortforge/main` |
| `feat/cloudrun-stateless-persistence` | *(none)* | 0 | — | — | No (reachable from remotes) |
| `feat/intelligent-template-narration-crafters-v2` | *(none)* | 0 | — | — | No (reachable from remotes) |
| `feat/product-acceptance-20261029` | *(none)* | 0 | — | — | No (reachable from remotes) |
| `feat/visual-director-iteration2` | *(none)* | 0 | — | — | No (reachable from remotes) |
| `fix/creator-output-quality-wave7-1-20261031` | *(none)* | 0 | — | — | No (reachable from remotes) |
| `maintenance/repository-hygiene-20261102` | *(none)* | 0 | — | — | No (reachable from remotes) |
| `pr-262` | *(none)* | 0 | — | — | No (reachable from remotes) |
| `test/integration-244-247-249` | *(none)* | 0 | — | — | No (reachable from remotes) |

**Prioritized at-risk work:**
1. `feat/flagship-999` (4 unpushed commits) — owned by Agent 1; push after soak completes.
2. `feat/wave8-adaptive-intelligence-fabric` (1 unpushed commit `e36793b6`, no remote) — push or archive.
3. `unwanted` (1 unpushed commit `9cf6914c`, no remote) — intentional backup; delete or push if retention desired.

### Stashes (8 entries)
- `stash@{0}` (`feat/wave8-adaptive-intelligence-fabric`: `wip-wave8-adaptive-intelligence-fabric-20261031`, 14 files, +428/-232) — **UNIQUE UNCOMMITTED WORK** (`HostedSandboxComputeProvider.ts`, `InstaVMSandboxAdapter.ts`, `ComputeRouter.ts`, `Floor03DurableHandoffStore.ts`).
- `stash@{1}` (`feat/botkeep-release`: `wip-botkeep-release-backup`) — `.okf/`, `Team/`, `apps/web/` cleanup backup.
- `stash@{2}` (`feat/f03-runtime-adapter`: `local-f03-runtime-work-backup`) — `asset_memory.json` (+3186).
- `stash@{3}` (`feat/f06-unified-render-fabric`: `preserve-f06-api-test-and-gsap`) — 3 files (+11/-1).
- `stash@{4}` (`main`: `before-f06-amd-test`) — 3 files (+21/-121, `apps/web/package.json`, `package-lock.json`).
- `stash@{5}` (`chore/rename-shortforge`: `tmp-claude-sync`) — 4 files (+118/-148).
- `stash@{6}` (`chore/rename-shortforge`: `temp rebrand dirty 4 files`) — 26 files (+53/-53).
- `stash@{7}` (`chore/rename-shortforge`: `sqlite fixes - keep separate from ShortForge rebrand`) — 17 files (+56/-83).

### Worktrees (14 total: 12 pre-existing + `C:/dev/ShortForge` + `C:/dev/SF-audit`)
- **6 stale OneDrive rollback-risk worktrees** (all exist on disk under `C:/Users/ASUS/OneDrive/Desktop/123/`): `pr242-qualify`, `ShortForge-agent1-sdlc`, `ShortForge-production-acceptance`, `ShortForge-quality-remediation`, `ShortForge-verification-fabric`, `ShortForge-visual-director-iteration2`.
- **1 prunable (missing on disk):** `C:/Users/ASUS/AppData/Local/Temp/opencode/agent3-coord`.
- **4 detached-HEAD tool worktrees:** `coord-wt` (`23a28f58`), `chemical-daemonosaurus` (`fa7e554f`), `ember-ferret` (`fa7e554f`), `dazzling-feast` (`1a3aed86`).
- **1 Desktop worktree:** `C:/Users/ASUS/Desktop/ShortForge-notebook-live` (`9fe141eb`).

---

## TASK B: README Claims Corrected

- Replaced Remotion (`React/Canvas/WebGL`) primary-engine claims at lines 67, 163, 210 with **Pillow + FFmpeg** (`services/rendering-engine/scripts/create_short.py`) and moved Remotion to a clearly-labelled `Roadmap / not implemented` note.
- Added fleet status (`Fleet verified 2026-11-21; currently offline. Cross-node determinism: UNPROVEN.`), soak status (`Single-host soak (n=200): pending — see docs/acceptance/SF-FLAGSHIP-soak-1000.md. 99.9% is NOT established.`), and Kokoro voice/language truth (54 voices, 9 languages, German not supported per `VOICES.md`).
- **After-state `Select-String -Path README.md -Pattern 'Remotion|WebGL|Canvas|production.ready|99\.9|11.node'`**: 0 false claims remaining (only the explicit `Roadmap / not implemented: Remotion` note and `99.9% is NOT established`).

---

## TASK C: TTS License Matrix

- **MOSS-TTS-Nano (`OpenMOSS-Team/MOSS-TTS-Nano-100M`):** Weights & code both **Apache-2.0** (commercial OK, 20 languages including `de` and `pt`, 0.1B params, 4-core CPU 48 kHz).
- **Piper (`OHF-Voice/piper1-gpl`):** Engine is **GPL-3.0-or-later**; isolated subprocess invocation avoids copyleft propagation into ShortForge's MIT codebase. Commercially-safe CC0 voices verified: `de_DE-thorsten-high` and `pt_BR-faber-medium`.
- **Supertonic (`Supertone/supertonic`):** Sample code **MIT**; weights **BigScience Open RAIL-M** (Section 4.d requires retaining copyright/attribution notices; Attachment A requires expressly disclaiming machine-generated content and bars unlawful use, harassment, and non-consensual impersonation).
- **Kokoro-82M (`hexgrad/Kokoro-82M`):** Confirmed 9 languages in `VOICES.md` with no German, and `pf_dora`, `pm_alex`, `pm_santa` present for `pt-BR`.
- **German-gap recommendation:** Benchmark **MOSS-TTS-Nano-100M** (Apache-2.0) as the primary German (`de`) candidate and keep **Piper (`de_DE-thorsten-high`, CC0 dataset)** via **isolated subprocess** as the immediate CPU fallback — avoiding GPL-3.0 linking, OpenRAIL-M disclosure/flow-down friction, and CC-BY-NC/research-only rejections.

---

## TASK D: RUNBOOK

Created `docs/RUNBOOK.md` from verified code (`scripts/soak/run_1000.py`, `scripts/instabox/check_fleet_health.py`, `services/rendering-engine/tts_api.py`, `services/rendering-engine/core/recovery.py`, `docs/acceptance/SF-FLAGSHIP-soak-1000.md`). Untested RPO/RTO and restore procedures are explicitly marked `TODO — untested`.

---

## PUSH & NEXT

- **PUSH:** Branch `audit/repo-hygiene-2026-12-02` committed & pushed to `origin` (verified via `git ls-remote`).
- **NEXT:** Human decision required on: (1) whether to push/archive `feat/wave8-adaptive-intelligence-fabric` and `stash@{0}`, (2) pruning the 6 stale OneDrive worktrees + 1 prunable worktree, and (3) approving MOSS-TTS-Nano vs Piper subprocess for German TTS.
