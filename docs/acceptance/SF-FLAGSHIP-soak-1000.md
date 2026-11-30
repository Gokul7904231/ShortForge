# SF-FLAGSHIP-SOAK-1000 — PHASE P6-REAL (SINGLE-HOST OPTION B)

- **Execution Topology:** Single host, loopback HTTP (`127.0.0.1:3099`), 2 worker processes (`instabox-box2`, `instabox-box3`)
- **Physical InstaBox Fleet Status:** OFFLINE since 2026-11-21/23 (cross-node determinism: **UNPROVEN**)
- **Jobs Dispatched:** 1000
- **S1-host (Healed Final Yield):** 1000/1000 (100.00%)
- **S2-host (Escape Rate from 12 bad fixtures):** 0/12 (0.0000)
- **Degraded TTS Count (SAPI fallback):** 1000/1000
- **MTBF-host:** 1000.0 jobs
- **Wall Time:** 6720.27s
- **Latency (ms):** p50=117878.8ms | p95=143269.0ms | p99=153902.8ms
- **Measured Media (every passed job):** avg_lufs=-14.37 LUFS | avg_dbtp=-2.47 dBTP | faststart=1000/1000
- **Content Types:** {'quiz': 250, 'facts': 250, 'motivational': 250, 'story': 250}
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
    "result": {
      "action": "DRAIN",
      "status": "DEGRADED",
      "refuse_new_leases": true,
      "usage_ratio": 0.92,
      "total_bytes": 1000,
      "used_bytes": 920,
      "free_bytes": 80
    }
  },
  {
    "scenario": "subprocess_kill_worker",
    "worker": "instabox-box2",
    "killedPid": 2452
  },
  {
    "scenario": "nextjs_server_restart",
    "oldPid": 11448,
    "newPid": 19072
  }
]
```

## Sample Committed CAS Artifacts (SHA-256)
```json
[
  {
    "jobId": "soakreal-0000-quiz",
    "sha256": "3e90d73af8e2b4ea5fb6a288b45df14280f162fd1b73be45c909013bf8743295"
  },
  {
    "jobId": "soakreal-0001-facts",
    "sha256": "9f3770cf15016f8637c608c69d2b49bba0c87c526d0f07e4e200dc6b941e45e7"
  },
  {
    "jobId": "soakreal-0002-motivational",
    "sha256": "2311584a491d6c3a003fcc231c141f353a8a3c3448ce8b8752db42bf553b04c1"
  },
  {
    "jobId": "soakreal-0003-story",
    "sha256": "2cbc9e5a50569c20e52d87e68da86acc43a26655986e827dd23827770e8ca1ec"
  },
  {
    "jobId": "soakreal-0005-facts",
    "sha256": "7661188edf1a48c599ed416cc6f2fa8582f5fe98df7a24a5806df97651518f86"
  },
  {
    "jobId": "soakreal-0004-quiz",
    "sha256": "f9e3baa6f5615678bc8c4e4173c2b4dabd95c0717bb672ed60b359665f84e852"
  },
  {
    "jobId": "soakreal-0007-story",
    "sha256": "dfd99d6ca6a7e2097a7de2d9eeca6cc174e61708f347a9f686e701ca9889e8b6"
  },
  {
    "jobId": "soakreal-0006-motivational",
    "sha256": "372142f4643c05577c8faf9f4391991ad7c8e8957de5cfdb06d2050713dfe924"
  },
  {
    "jobId": "soakreal-0008-quiz",
    "sha256": "c7c48a43677c3f7a8f4f6eedc88d07f35b5af9729ab11f5fd1dd07ca49b964b1"
  },
  {
    "jobId": "soakreal-0009-facts",
    "sha256": "b8a6dafdcdc2e9c9c1cce0fd32cd31d77302b126c75abc2ebbf6b24c3175a1a4"
  }
]
```
