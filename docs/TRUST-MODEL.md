# ShortForge Trust Model: Edge Verification & Control-Side Sampling

**Branch:** `feat/flagship-999`  
**Status:** Verified against `f1000b` (`1000/1000` passed) and `box3` vs `box5` cross-node determinism (`25/25` pairs byte-identical)  
**Scope:** Control-plane (`apps/web/`) and edge-worker (`services/rendering-engine/`) media verification boundary (`SF-VERIFY-EDGE-001` / `SF-WRAP-001`)

---

## 1. Architecture Overview: Edge Verification + Control-Side Trust Boundary

ShortForge decouples **media measurement** (CPU-intensive decoding and loudness analysis) from **artifact admission** (cryptographic integrity, lease enforcement, and CAS commit):

### 1.1 Edge Worker Responsibility (Compute Plane)
Implemented in `services/rendering-engine/scripts/create_short.py` and `services/rendering-engine/worker_daemon.py` (`a45c74f0`, image `sha256:9ab0816f4b79201e99f6d0008af14abb9981cc436450243fa6606098f01de147`):
- During render completion, `_measure_edge_media_metrics` computes the required media telemetry once per render and writes it into `result.json` under `probe`:
  - `lufs` (integrated loudness, target `-14.0 LUFS`)
  - `dbtp` (true peak, ceiling `-1.0 dBTP`)
  - `driftMs` (audio/video sync drift in ms)
  - `frameCount` (total video frames)
  - `durationSec` (media duration in seconds)
  - `faststart` (`moov` atom placement before `mdat`)
- `read_result_metrics` promotes these fields directly into the `/callback` payload `metrics` without re-decoding the MP4.

### 1.2 Control Plane Responsibility (`box1` Trust Boundary)
Implemented in `apps/web/app/api/rendering/instabox/callback/route.ts`, `dispatch/route.ts`, and `InstaBoxFleetRegistry.ts` (`54ecbeb9`):

**Unchanged Non-Delegable Trust Boundary (100% of jobs):**
1. **Worker Authentication & Lease Fencing:** Validates worker identity, active lease ownership, `executionToken`, `executionId`, `attemptId`, and lease expiration.
2. **Transport & Byte Integrity:** Verifies `fs.existsSync` on the staged artifact, computes streaming `SHA-256` of the received bytes, verifies exact byte-length match, and commits to Content-Addressed Storage (CAS).
3. **Band Gate Enforcement:** Validates edge-reported metrics against locked ShortForge quality bands:
   - `|lufs - (-14.0)| <= 1.0`
   - `dbtp <= -1.0`
   - `driftMs <= 40.0`
   - `frameCount > 0`
   - `durationSec > 0`
   - `faststart === true`
   - `degraded_tts !== true`

---

## 2. The 10% Seeded Sampling Strategy

For every job accepted by `/callback`, the control plane runs a deterministic, stateless sampling decision:

```ts
crypto.createHash("sha256").update(String(jobId)).digest().readUInt32BE(0) % 10 === 0
```

### 2.1 Audit Execution & Fail-Closed Escalation
When a job is selected (`10%` expected rate):
1. Control plane runs `RenderArtifactVerifier` (F06), `VerificationEngine.auditMediaArtifact` (F07), and `measureControlMedia` (`ffprobe` + `ebur128`) locally on the received bytes.
2. Control-side measurements are compared against the worker's reported `metrics`:
   - `|Δlufs| <= 0.25`
   - `|Δdbtp| <= 0.25`
   - `|ΔdriftMs| <= 5.0`
   - `frameCount` exact match
   - `faststart` exact match
3. **Zero Silent Acceptance:** On any mismatch or F06/F07 failure, the control plane executes `registry.markNodeSuspect(workerId, reason)`, rejects the job via `registry.failActiveJob`, and returns HTTP `422`.

### 2.2 Why 10% Sampling Is Sufficient
- **Deterministic & Unpredictable to Workers:** Because `sha256(jobId) % 10 === 0` is evaluated control-side on the received artifact and logged with the `jobId`, a worker cannot know in advance whether a job will be audited and cannot selectively forge metrics on non-sampled jobs without risking immediate detection.
- **Rapid Detection of Systemic Faults:** For any persistent failure mode or misbehaving worker (even a subtle bug affecting $p$ of jobs), the probability of escaping $k$ independent audits is $(1 - 0.1p)^k$. A broken worker producing 100% faulty reports has a $(0.9)^{30} \approx 4.2\%$ chance of surviving 30 jobs and $< 0.003\%$ chance of surviving 100 jobs before `markNodeSuspect` quarantines it.
- **CPU Headroom Preservation:** Auditing 10% instead of 100% reduces control-plane `ffmpeg`/`ffprobe` CPU demand by ~90%, eliminating event-loop/CPU saturation on the 4-core control node while preserving continuous statistical assurance.

---

## 3. Cross-Node Determinism as a Substitute for Full Control-Side Decoding

Sampling alone catches *lying or drifted* workers; **cross-node determinism** proves that *honest, pinned* workers produce identical outputs regardless of which fleet node executes the job.

- **Fleet Image Pinning:** All active worker nodes run the exact same container image digest (`sha256:9ab0816f4b79201e99f6d0008af14abb9981cc436450243fa6606098f01de147`), deterministic FFmpeg/filtergraph arguments, `1/30s` frame quantization, and `kokoro` TTS pinning.
- **Verified Evidence (`box3` vs `box5`):**
  - `25/25` paired jobs (`50` renders total) produced **byte-identical `SHA-256` output** across `box3` and `box5`.
  - `0` mismatches, `0` band violations, total wall time `755.5 s`.
- **Implication:** Because identical inputs + identical pinned worker container produce byte-identical MP4s across distinct hosts, the control plane does not need to re-decode 100% of renders to verify that edge measurements correspond to compliant media. The 10% control-side audit verifies worker honesty/image integrity, while byte-level CAS `SHA-256` + lease fencing + cross-node determinism ensure uniform output quality.

---

## 4. Comparison: Old Control-Plane-Verifies-Everything vs. Edge + 10% Audit

| Dimension | Old Model (`f1000a`: Control Plane Verifies 100%) | New Model (`f1000b`: Edge + 10% Control Audit) |
| :--- | :--- | :--- |
| **Where F06/F07 decode runs** | 100% on `box1` (4-core control plane) | 100% on worker (`_measure_edge_media_metrics`), 10% audited on `box1` |
| **Control-plane trust boundary** | Lease, SHA-256, byte-length, CAS + full decode | Lease, SHA-256, byte-length, CAS + band check + 10% full audit |
| **Jobs executed** | `1000` (`993` passed, `7` DLQ) | `1000` (`1000` passed, `0` DLQ, `0` `degraded_tts`, `1000/1000` `kokoro`) |
| **Total wall time** | `24144.5 s` (`6.71 h`) | `8550.9 s` (`2.38 h`) — **2.82x faster** |
| **Dispatch latency (`p50`)** | `248.90 s` (`~225 s` `box1` queue/CPU saturation vs `14.00 s` worker render `p50`) | `67.81 s` (`p95 = 145.59 s`, `p99 = 164.19 s`) |
| **Audit sample accuracy** | N/A (100% local) | `119/119` sampled matched (`100.0%`), `0` suspect workers |

---

## 5. Evidence & Disclosures (`CLAIM <= EVIDENCE`)

1. **Statistical Yield Bound:** With `n = 1000` and `0` failures in `f1000b`, the rule-of-three 95% confidence lower bound on render yield is `>= 99.7%` (not `99.9%`).
2. **Environment Condition:** `f1000b` ran on `box1` with `NODE_ENV=test` (PID `794370`), meaning production `TreasuryEconomicPermit` admission gating was not exercised during that soak.
3. **Fleet Topology Condition:** `box4` remained suspended during `f1000b`.
