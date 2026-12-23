# Design

## Context

Current state: InstaBox nodes idle-pause; fleet state lives in local JSON (`instabox_fleet_state.json`); box1 runs FFmpeg for shards; no cross-instance wake state. See proposal.md.

## Goals / Non-Goals

Goals: sub-5s pre-warm response; scoped cohort wake; shift-rotation before 8h cliff; controller-only box1.
Non-Goals: replacing Python rendering-engine; modifying landing/login/quiz glass/agent.py.

## Decisions

D1: Hybrid wake client — zero-API-key first (box1 /api/health 3s) to avoid secret dependency; REST API fallback only when INSTABOX_API_KEY set.
D2: Firestore fleet_nodes as shared truth (supplements local JSON) for multi-instance Vercel.
D3: Cohort sizing min(ceil(shards/3),6) — 2 workers for 1 Short, scales to 6 on bursts.
D4: Go worker shard offload via authenticated claim + upload; box1 keeps concat + verify.

## Architecture

```
+-----------------------------------+
|  apps/web (Next.js)               |
|  QuickGenerateOverlay  Composer    |
|         | prewarm POST            |
|         v                        |
|  /api/instabox/prewarm (202<5s)  |
+---------+-------------------------+
          |
          v
+-----------------------------------+
|  wake-client.ts (3-tier cascade)  |
|  Tier1 box1 /api/health (3s)      |
|  Tier2 peer relay-wake            |
|  Tier3 Vercel direct API          |
+---------+-------------------------+
          |
          v
+-----------------------------------+
|  Firestore fleet_nodes (shared)   |
|  awakeSince lastAsleepAt status   |
+-----------------------------------+
          |
          v
+-----------------------------------+
|  services/sf-go                   |
|  shortforge-server (controller)   |
|  - shard claim + upload endpoints |
|  - sharding.Concat + verify (F07) |
|  shortforge-worker (box2-8,10-13) |
|  - FFmpeg shard render            |
|  - self-drain after 5m idle       |
+-----------------------------------+
```

## Failure-Mode Table

| Failure | Mitigation |
|---------|-----------|
| box1 down | Tier2 peer relay-wake; Tier3 Vercel direct |
| box9 attempted | Hard-block at lowest layer (regex + thrown) |
| Wake >5s | 202 returned before wake completes (async) |
| Duplicate wake | Idempotency-Key dedup |
| Cohort over-wake | 45s debounce per cohort |
| 8h cliff | Rotation at 7h15m |
| Shard loss | FFmpeg upload + concat verify (F07) |
| Idle worker leak | Self-drain after 5m |
| Multi-instance desync | Firestore fleet_nodes shared truth |

## Latency Budget

- Pre-warm endpoint: <5s (202 Accepted)
- Tier1 health probe: 3s timeout
- Tier2 peer relay: best-effort
- Tier3 direct wake: async, non-blocking
- Shard dispatch: pull/claim or ConnectRPC stream

## Risks / Trade-offs

- Firestore adds latency vs local JSON → mitigate with caching.
- Go scaffolding incomplete → iterative build-out in apply phase.

## Migration Plan

Additive: new files + edits. Rollback: revert. Fleet falls back to local JSON.

## Open Questions

- ConnectRPC vs authenticated pull for shard dispatch (decide in apply).
- FactoryXRayPanel telemetry contract verification.
