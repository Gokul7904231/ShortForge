# SF-FLAGSHIP-SOAK-1000 — PHASE P6-REAL (SINGLE-HOST OPTION B) — EXECUTED 200/200 JOBS

- **Run ID:** s200a
- **Execution Topology:** Single host, loopback HTTP (`127.0.0.1:3099`), 2 worker processes (`instabox-box2`, `instabox-box3`)
- **Physical InstaBox Fleet Status:** OFFLINE since 2026-11-21/23 (cross-node determinism: **UNPROVEN**)
- **Unique Jobs Dispatched:** 200 (total attempt records: 200)
- **First-Pass Yield:** 200/200 (100.00%)
- **S1-host (Healed Final Yield):** 200/200 (100.00%)
- **DLQ (Exhausted 3 Attempts):** 0
- **S2-host (Escape Rate from 12 bad fixtures):** 0/12 (0.0000)
- **Degraded TTS Count (edge-tts fallback):** 0/200
- **TTS Engine (passed jobs):** {'kokoro': 200}
- **F06 / F07 (passed jobs):** f06={'PASS': 200} | f07={'PASSED': 200}
- **MTBF-host:** 200.0 jobs
- **Wall Time:** 7240.59s (expected=6837.75s, reconciled=True, drift=5.89%)
- **Latency (ms):** p50=66527.4ms | p95=85845.3ms | p99=99832.1ms
- **Measured Media (every passed job):** avg_lufs=-13.51 LUFS (range -13.9..-13.3) | avg_dbtp=-2.45 dBTP (max -1.9) | faststart=200/200
- **A/V Drift (ms):** max=0.0 | **Frame-count mismatches:** 0
- **Locked Invariant Failures (LUFS -14±1, dBTP <= -1.0, drift <= 40ms):** 0/200
- **Content Types:** {'facts': 50, 'quiz': 50, 'story': 50, 'motivational': 50}
- **Telemetry Log:** `C:\dev\ShortForge\.tmp\soak-real\results.jsonl`

## Chaos Drills
```json
[
  {
    "scenario": "provider_429_throttling_proxy",
    "httpCodes": [
      429,
      429,
      200
    ],
    "healedOnAttempt": 3
  },
  {
    "scenario": "bounded_scratch_fill_90pct",
    "scratchPath": "C:\\dev\\ShortForge\\.tmp\\soak-real\\scratch",
    "gc_7mb": {
      "action": "GC",
      "status": "GC",
      "refuse_new_leases": false,
      "usage_ratio": 0.875,
      "total_bytes": 8388608,
      "used_bytes": 7340032,
      "free_bytes": 1048576
    },
    "result": {
      "action": "DRAIN",
      "status": "DEGRADED",
      "refuse_new_leases": true,
      "usage_ratio": 0.9375,
      "total_bytes": 8388608,
      "used_bytes": 7864320,
      "free_bytes": 524288
    },
    "claim_job_returned_none": true
  },
  {
    "scenario": "tts_outage",
    "waitedSec": 6.3
  },
  {
    "scenario": "tts_outage",
    "waitedSec": 0.6
  },
  {
    "scenario": "subprocess_kill_worker",
    "worker": "instabox-box2",
    "killedPid": 33168
  },
  {
    "scenario": "tts_outage",
    "waitedSec": 0.5
  },
  {
    "scenario": "tts_outage",
    "waitedSec": 0.5
  },
  {
    "scenario": "nextjs_server_restart",
    "oldPid": 34604,
    "newPid": 20892
  },
  {
    "scenario": "tts_outage",
    "waitedSec": 2.9
  },
  {
    "scenario": "tts_outage",
    "waitedSec": 0.6
  },
  {
    "scenario": "tts_outage",
    "waitedSec": 0.6
  },
  {
    "scenario": "tts_outage",
    "waitedSec": 0.5
  }
]
```

## Sample Committed CAS Artifacts (SHA-256)
```json
[
  {
    "jobId": "soak-s200a-0001-facts",
    "sha256": "6168cde23c39858096d2b4d0763772750bb025607438486c08cf0b2b0ea70764"
  },
  {
    "jobId": "soak-s200a-0000-quiz",
    "sha256": "cb75f68754abf15824c0c80330cefcff9bfe1a55ffd09dcd58742fae9d066646"
  },
  {
    "jobId": "soak-s200a-0003-story",
    "sha256": "a92b0e801809941c523abe67d27bf27a570a7827047dff9c207011d2484a3cce"
  },
  {
    "jobId": "soak-s200a-0002-motivational",
    "sha256": "16d837e57dc2b0f0ce67ea462a3c082ff8a4d1b233976708ff026226b4b1e006"
  },
  {
    "jobId": "soak-s200a-0004-quiz",
    "sha256": "a63b31b6b234d0865238f3e58b939b2f1e36b799d32aef88e6ce2a62b591f6fa"
  },
  {
    "jobId": "soak-s200a-0005-facts",
    "sha256": "6e78e5a5b3cc098cde03d82e253c27716d9a2a4c56ab407aac4c8fc76b229fae"
  },
  {
    "jobId": "soak-s200a-0006-motivational",
    "sha256": "bcfc5b5ad8ad8adbfede4cbd174228ea514efce88e8d2bc467518b3e8e77a38d"
  },
  {
    "jobId": "soak-s200a-0007-story",
    "sha256": "16ca312bdbee4b02e558d0270fc4fa8cbe5e3213e4edb37d313a117b5cbc374d"
  },
  {
    "jobId": "soak-s200a-0008-quiz",
    "sha256": "ab2f6689455f77f5de8d495bb093924b605c11aaad1feeef9d32fd34e7c9a468"
  },
  {
    "jobId": "soak-s200a-0009-facts",
    "sha256": "dfe398db39950f035a93c5531aece9626d6c30add32b6dbfb614e5b934527e0f"
  }
]
```
