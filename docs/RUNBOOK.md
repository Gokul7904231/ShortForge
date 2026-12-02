# ShortForge Operations Runbook

**Status:** Verified skeleton from codebase (`scripts/soak/run_1000.py`, `scripts/instabox/check_fleet_health.py`, `services/rendering-engine/tts_api.py`, `services/rendering-engine/core/recovery.py`).  
**Standard:** `CLAIM <= EVIDENCE` — untested recovery targets and restore procedures are marked `TODO — untested`.

---

## 1. Starting the Control Plane + Render Workers

Verified environment variables from `scripts/soak/run_1000.py`:

### Control Plane (`apps/web/`, Next.js)
Command: `next dev --webpack -H 127.0.0.1 -p $PORT` (cwd: `apps/web`).

| Env Var | Purpose |
|---|---|
| `PORT` | HTTP port for the control plane (e.g. `3099` in soak) |
| `INSTABOX_CONTROL_PLANE_ADMIN_SECRET` | Admin bearer/header secret for fleet dispatch & drain |
| `INSTABOX_WORKER_SECRET_BOX2` … `INSTABOX_WORKER_SECRET_BOX7` | Per-node shared secrets for worker auth |
| `INSTABOX_STATE_FILE` | Path to fleet state JSON (e.g. `.tmp/soak-real/state/instabox_fleet_state.json`) |
| `INSTABOX_BREAKER_DB` | Path to circuit-breaker SQLite DB (e.g. `.tmp/soak-real/state/circuit_breaker.sqlite3`) |
| `NEXT_TELEMETRY_DISABLED` | Set to `"1"` |
| `NODE_ENV` | `"test"` (soak) or `"production"` |

### Render Worker (`services/rendering-engine/worker_daemon.py`)
Command: `python -u services/rendering-engine/worker_daemon.py` (cwd: `services/rendering-engine`).

| Env Var | Purpose |
|---|---|
| `CONTROL_PLANE_URL` | Control plane base URL (e.g. `http://127.0.0.1:3099`) |
| `RENDER_WORKER_SECRET` | Node secret matching `INSTABOX_WORKER_SECRET_<NODE>` |
| `WORKER_ID` | Worker identifier (e.g. `instabox-box2`, `instabox-box3`) |
| `WORKER_POOL` | Pool name (`"instabox"`) |
| `INSTABOX_API_MODE` | `"1"` |
| `STRICT_CREATE_SHORT` | `"1"` |
| `SHORTFORGE_LOCAL_STAGE_ONLY` | `"1"` (single-host staging) |
| `INSTABOX_STAGING_ROOT` | Staging directory (e.g. `apps/web/data/soak-staged`) |
| `SHORTFORGE_SCRATCH_ROOT` | Worker scratch directory (e.g. `.tmp/soak-real/scratch`) |
| `SHORTFORGE_SCRATCH_QUOTA_BYTES` | Scratch quota in bytes (e.g. `4294967296` / 4 GiB) |
| `IDLE_POLL_INTERVAL_SECONDS` | Idle poll interval (`"0.5"` in soak) |
| `ACTIVE_POLL_INTERVAL_SECONDS` | Active poll interval (`"0.2"` in soak) |
| `PYTHONIOENCODING` / `PYTHONUTF8` | `"utf-8"` / `"1"` |

---

## 2. Checking Fleet Health

Run `scripts/instabox/check_fleet_health.py` (queries `GET /api/rendering/instabox/dispatch` with `x-instabox-secret`):

```powershell
$env:INSTABOX_CONTROL_PLANE_ADMIN_SECRET = "<admin-secret>"
$env:INSTABOX_CONTROL_PLANE_URL = "http://127.0.0.1:3099/api/rendering/instabox/dispatch"
python scripts/instabox/check_fleet_health.py
```

Outputs `Status` and per-node `state`, `eligible`, `isDraining`, `lastHeartbeat`, and `failReason`.

---

## 3. Verifying TTS Health (`:8200`)

`services/rendering-engine/tts_api.py` (`kokoro-onnx` FastAPI service) exposes:

```bash
curl -s http://127.0.0.1:8200/health
```

- **Expected HTTP status:** `200 OK` (`503` with `"TTS engine not initialized"` if `_state.kokoro is None`).
- **Expected JSON fields:**
  - `status`: `"ok"`
  - `engine`: `"kokoro-onnx"`
  - `modelHash`: SHA-256 of `kokoro-v1.0.onnx` verified against `assets/tts/tts_manifest.json`
  - `voices`: sorted list of loaded voice IDs (54 voices for Kokoro v1.0)
  - `ortThreads`: integer (`ORT_INTRA_OP_THREADS`, default `4`)

---

## 4. Telemetry & DLQ Locations

- **Soak telemetry:**
  - `.tmp/soak-real/results.jsonl` — per-attempt JSONL records appended incrementally by `run_1000.py`
  - `.tmp/soak-real/soak_meta.json` — run metadata (`RUN_ID`, timestamps, configuration)
  - `.tmp/soak-real/state/next_server.log`, `worker_<node>.log` — process logs
- **DLQ bundles (`services/rendering-engine/core/recovery.py`):**
  - Location: `<dlq_dir>/<job_id>/bundle.json` (default `services/rendering-engine/.dlq/<job_id>/bundle.json`)
  - Written when a job/stage exhausts attempt budgets (`MAX_JOB_ATTEMPTS`, `MAX_GLOBAL_ATTEMPTS`) or hits a fatal error.
  - Contents (`payload` in `write_dlq_bundle`): `jobId`, `attemptId`, `toolchainHash`, and `forensic_context` (IRs, probe JSONs, input hashes, and `logs`).

---

## 5. Known Failure Modes Observed

1. **`599` client timeout** — HTTP client timeout waiting on control-plane or worker response under load.
2. **`500` / `503` no-provider** — Control-plane dispatch fails when no eligible healthy worker is available in the pool (`503 NO_PROVIDER` after `ea194621`).
3. **TTS unreachable** — `:8200` down or uninitialized (`503`); soak observed degraded fallback to `edge-tts` (e.g. `1/200` jobs in `SF-FLAGSHIP-soak-1000.md`).
4. **Disk quota `DRAIN` at ≥90%** — `DiskQuotaManager` triggers `GC` at ≥80% usage and `DRAIN` (`refuse_new_leases: true`, `status: DEGRADED`) at ≥90% usage (verified in `bounded_scratch_fill_90pct` chaos drill at `93.75%`).
5. **Kokoro memory leak → systemd `MemoryMax` restart** — Long-running `kokoro-onnx` workers exhibit RSS growth; systemd `MemoryMax` restarts the TTS service unit, causing brief `:8200` unavailability during reload.

---

## 6. Recovery Objectives & Restore Procedures

- **RPO (Recovery Point Objective):** `TODO — untested`
- **RTO (Recovery Time Objective):** `TODO — untested`
- **CAS / SQLite Restore Procedure:** `TODO — untested`
- **Multi-Node Fleet Failover Procedure:** `TODO — untested`
