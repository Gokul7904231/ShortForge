# SF-OVERLAY-RELIABILITY — WARP Overlay Disconnects During 1,000-Job Soaks

## Evidence

During both `f1000a` and `f1000b`, multiple InstaBox worker nodes lost the Cloudflare WARP overlay route to the `box1` control plane (`100.96.0.1:3000`) while their `sf-worker` and `sf-tts` containers remained healthy (`OOMKilled=false`, `RestartCount=0`, `nr_throttled=0`):

```text
[Heartbeat] Heartbeat error: <urlopen error [Errno 113] No route to host>
[Worker] InstaBox claim error: <urlopen error [Errno 113] No route to host>
```

## Frequency Observed Across `f1000a` and `f1000b`

| Node | `f1000a` Completed | `f1000b` Completed | Status |
|---|---:|---:|---|
| `box7` | 163 | 4 | Dropped early in `f1000b` |
| `box11` | 17 | 7 | Dropped early in both runs (`[Errno 113]`) |
| `box12` | 14 | 34 | Dropped early in both runs (`[Errno 113]`) |
| Remaining 6 (`box3,5,6,8,10,13`) | 806 | 955 | Carried 95.5% of `f1000b` |

## Impact

- Nodes that lose the `100.96.0.x` overlay route silently stop heartbeating and claiming jobs.
- `InstaBoxFleetRegistry` marks them unhealthy/ineligible after heartbeat expiry, and `ComputeRouter` redistributes remaining jobs to the healthy nodes (6 of 9 in `f1000b`).
- Effective fleet concurrency drops from `9` to `6`, extending 1,000-job wall time from ~1.5 h to `2.38 h`.

## Recommendations

1. **WARP keepalive / reconnect watchdog:** Run a lightweight systemd timer/watchdog on each InstaBox node that pings `100.96.0.1:3000` and restarts `warp-svc` / re-registers the tunnel if `[Errno 113]` persists for >30s.
2. **Heartbeat-driven re-claim:** On reconnect, trigger an immediate heartbeat + claim cycle without waiting for backoff.
3. **Capacity planning baseline:** Until overlay stability is fixed, size fleet concurrency and wall-time SLAs assuming **6 of 9** active nodes rather than 9 of 9.
